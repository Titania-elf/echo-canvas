import { smartHttpJson, smartHttpBinary, bytesToDataUrl } from './native-bridge.js';

function normalizeHost(url) {
  return (url || '').trim().replace(/\/+$/, '');
}

/**
 * 测试本地 ComfyUI 连通性并读取已安装的底模列表
 */
export async function testComfyConnection(serverUrl) {
  const host = normalizeHost(serverUrl);
  if (!host) {
    throw new Error('请先填写 ComfyUI 服务器地址（例如 http://192.168.1.100:8188）');
  }
  const stats = await smartHttpJson({
    url: `${host}/system_stats`,
    method: 'GET',
    timeoutMs: 8000,
  });

  let checkpoints = [];
  try {
    const info = await smartHttpJson({
      url: `${host}/object_info/CheckpointLoaderSimple`,
      method: 'GET',
      timeoutMs: 8000,
    });
    const list = info?.CheckpointLoaderSimple?.input?.required?.ckpt_name?.[0];
    if (Array.isArray(list)) {
      checkpoints = list;
    }
  } catch {
    // Checkpoint list optional if custom workflow is used
  }

  const deviceName = stats?.devices?.[0]?.name || 'ComfyUI 已在线';
  return { ok: true, deviceName, checkpoints };
}

/**
 * 内置标准 SDXL / 二次元底模 API 工作流
 */
export function buildDefaultComfyWorkflow({
  checkpoint,
  positive,
  negative,
  width,
  height,
  steps,
  cfg,
  seed,
  sampler,
  scheduler,
}) {
  return {
    '3': {
      class_type: 'KSampler',
      inputs: {
        seed,
        steps,
        cfg,
        sampler_name: sampler || 'euler_ancestral',
        scheduler: scheduler || 'normal',
        denoise: 1,
        model: ['4', 0],
        positive: ['6', 0],
        negative: ['7', 0],
        latent_image: ['5', 0],
      },
    },
    '4': {
      class_type: 'CheckpointLoaderSimple',
      inputs: {
        ckpt_name: checkpoint,
      },
    },
    '5': {
      class_type: 'EmptyLatentImage',
      inputs: {
        width,
        height,
        batch_size: 1,
      },
    },
    '6': {
      class_type: 'CLIPTextEncode',
      inputs: {
        text: positive,
        clip: ['4', 1],
      },
    },
    '7': {
      class_type: 'CLIPTextEncode',
      inputs: {
        text: negative,
        clip: ['4', 1],
      },
    },
    '8': {
      class_type: 'VAEDecode',
      inputs: {
        samples: ['3', 0],
        vae: ['4', 2],
      },
    },
    '9': {
      class_type: 'SaveImage',
      inputs: {
        filename_prefix: 'HuishengHuijing',
        images: ['8', 0],
      },
    },
  };
}

/**
 * 将提示词、尺寸与参数智能注入用户导入的自定义 ComfyUI API 工作流 JSON
 */
function injectCustomWorkflow(jsonText, params) {
  let workflow;
  try {
    workflow = JSON.parse(jsonText);
  } catch {
    throw new Error('自定义 ComfyUI 工作流 JSON 格式有误，请在 ComfyUI 中使用「导出 (API 格式)」');
  }

  let hasPlaceholder = false;
  const serialized = JSON.stringify(workflow);
  if (serialized.includes('{{positive}}') || serialized.includes('{{negative}}')) {
    hasPlaceholder = true;
  }

  const walkReplace = (obj) => {
    if (Array.isArray(obj)) return obj.map(walkReplace);
    if (obj && typeof obj === 'object') {
      const out = {};
      for (const [k, v] of Object.entries(obj)) {
        out[k] = walkReplace(v);
      }
      return out;
    }
    if (typeof obj === 'string') {
      if (obj === '{{width}}') return params.width;
      if (obj === '{{height}}') return params.height;
      if (obj === '{{steps}}') return params.steps;
      if (obj === '{{cfg}}') return params.cfg;
      if (obj === '{{seed}}') return params.seed;
      return obj
        .replaceAll('{{positive}}', params.positive)
        .replaceAll('{{negative}}', params.negative);
    }
    return obj;
  };

  if (hasPlaceholder) {
    return walkReplace(workflow);
  }

  // 智能节点识别注入（无占位符时自动定位 KSampler / CLIPTextEncode / EmptyLatentImage）
  const ksamplers = Object.values(workflow).filter(
    (n) => n && typeof n === 'object' && /KSampler/i.test(n.class_type || '')
  );

  for (const ks of ksamplers) {
    if (ks.inputs) {
      if ('seed' in ks.inputs) ks.inputs.seed = params.seed;
      if ('noise_seed' in ks.inputs) ks.inputs.noise_seed = params.seed;
      if ('steps' in ks.inputs) ks.inputs.steps = params.steps;
      if ('cfg' in ks.inputs) ks.inputs.cfg = params.cfg;

      // Locate connected positive/negative CLIPTextEncode nodes
      const posRef = Array.isArray(ks.inputs.positive) ? String(ks.inputs.positive[0]) : null;
      const negRef = Array.isArray(ks.inputs.negative) ? String(ks.inputs.negative[0]) : null;
      if (posRef && workflow[posRef]?.inputs && 'text' in workflow[posRef].inputs) {
        workflow[posRef].inputs.text = params.positive;
      }
      if (negRef && workflow[negRef]?.inputs && 'text' in workflow[negRef].inputs) {
        workflow[negRef].inputs.text = params.negative;
      }
    }
  }

  for (const node of Object.values(workflow)) {
    if (node && /Empty.*LatentImage/i.test(node.class_type || '') && node.inputs) {
      if ('width' in node.inputs) node.inputs.width = params.width;
      if ('height' in node.inputs) node.inputs.height = params.height;
    }
  }

  return workflow;
}

export async function generateWithComfyUI({
  comfyConfig,
  customWorkflowJson = '',
  positivePrompt,
  negativePrompt,
  seed,
  onProgress = () => {},
}) {
  const host = normalizeHost(comfyConfig.serverUrl);
  if (!host) {
    throw new Error('请先在右上角「设置」中填写本地 ComfyUI 地址');
  }

  const width = Number(comfyConfig.width) || 832;
  const height = Number(comfyConfig.height) || 1216;
  const steps = Math.min(80, Math.max(1, Number(comfyConfig.steps) || 26));
  const cfg = Number(comfyConfig.cfg) || 6.5;
  const finalSeed = seed && Number(seed) > 0 ? Number(seed) : Math.floor(Math.random() * 2147483647);

  let promptGraph;
  if (customWorkflowJson) {
    promptGraph = injectCustomWorkflow(customWorkflowJson, {
      positive: positivePrompt.trim(),
      negative: (negativePrompt || '').trim(),
      width,
      height,
      steps,
      cfg,
      seed: finalSeed,
    });
  } else {
    let ckpt = (comfyConfig.checkpoint || '').trim();
    if (!ckpt) {
      onProgress('正在读取本地 ComfyUI 可用底模...');
      const test = await testComfyConnection(host);
      if (!test.checkpoints.length) {
        throw new Error('未检测到 ComfyUI 底模，请在设置中手动填写模型名称或导入自定义工作流');
      }
      ckpt = test.checkpoints[0];
    }
    promptGraph = buildDefaultComfyWorkflow({
      checkpoint: ckpt,
      positive: positivePrompt.trim(),
      negative: (negativePrompt || 'lowres, bad anatomy, bad hands, worst quality, low quality, blurry').trim(),
      width,
      height,
      steps,
      cfg,
      seed: finalSeed,
      sampler: comfyConfig.sampler || 'euler_ancestral',
      scheduler: comfyConfig.scheduler || 'normal',
    });
  }

  onProgress('已提交生图任务至本地 ComfyUI...');
  const clientId = `huisheng_${Date.now()}`;
  const queueRes = await smartHttpJson({
    url: `${host}/prompt`,
    method: 'POST',
    body: { prompt: promptGraph, client_id: clientId },
    timeoutMs: 30000,
  });

  const promptId = queueRes?.prompt_id;
  if (!promptId) {
    throw new Error('ComfyUI 未返回任务编号，请检查工作流或模型名称');
  }

  // Poll /history/{prompt_id}
  let outputImageInfo = null;
  for (let attempt = 1; attempt <= 150; attempt++) {
    await new Promise((r) => setTimeout(r, 1500));
    onProgress(`本地 ComfyUI 渲染中（${Math.round(attempt * 1.5)}s）...`);

    const hist = await smartHttpJson({
      url: `${host}/history/${promptId}`,
      method: 'GET',
      timeoutMs: 15000,
    });
    const record = hist?.[promptId];
    if (record?.status?.status_str === 'error') {
      throw new Error('ComfyUI 执行出错，请查看电脑端控制台日志');
    }
    if (record?.outputs) {
      for (const nodeOut of Object.values(record.outputs)) {
        if (Array.isArray(nodeOut.images) && nodeOut.images.length > 0) {
          outputImageInfo = nodeOut.images[0];
          break;
        }
      }
      if (outputImageInfo) break;
    }
  }

  if (!outputImageInfo) {
    throw new Error('等待 ComfyUI 出图超时，请确认电脑端是否正在排队');
  }

  onProgress('正在拉取成图...');
  const query = new URLSearchParams({
    filename: outputImageInfo.filename,
    subfolder: outputImageInfo.subfolder || '',
    type: outputImageInfo.type || 'output',
  }).toString();

  const imgBytes = await smartHttpBinary({
    url: `${host}/view?${query}`,
    method: 'GET',
    timeoutMs: 60000,
  });

  return {
    imageDataUrl: bytesToDataUrl(imgBytes, 'image/png'),
    seed: finalSeed,
    model: customWorkflowJson ? 'ComfyUI 自定义工作流' : (comfyConfig.checkpoint || 'ComfyUI 默认底模'),
    width,
    height,
    steps,
    cfg,
    positivePrompt: positivePrompt.trim(),
    negativePrompt: (negativePrompt || '').trim(),
  };
}

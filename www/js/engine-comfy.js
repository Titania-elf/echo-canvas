import { smartHttpJson, smartHttpBinary, bytesToDataUrl } from './native-bridge.js';

function normalizeHost(url) {
  return (url || '').trim().replace(/\/+$/, '');
}

function resolveAssetUrl(host, rawUrl) {
  const u = (rawUrl || '').trim();
  if (!u) return '';
  if (/^https?:\/\//i.test(u) || u.startsWith('data:')) return u;
  return `${host}${u.startsWith('/') ? '' : '/'}${u}`;
}

function normalizeTriggerWords(raw) {
  if (Array.isArray(raw)) return raw.map((x) => String(x || '').trim()).filter(Boolean);
  if (typeof raw === 'string' && raw.trim()) return raw.split(/[,，\n]/).map((x) => x.trim()).filter(Boolean);
  return [];
}

function stripExt(name) {
  return String(name || '').replace(/\.(safetensors|ckpt|pt|pth|bin)$/i, '');
}

export function normalizeFolderPath(raw) {
  let s = String(raw ?? '').trim().replace(/\\/g, '/');
  s = s.replace(/^\.\/+/, '').replace(/^\/+|\/+$/g, '').replace(/\/{2,}/g, '/');
  if (s === '.' || s === 'root') return '';
  return s;
}

function getParentFolder(filePath) {
  const norm = normalizeFolderPath(filePath);
  const idx = norm.lastIndexOf('/');
  return idx >= 0 ? norm.slice(0, idx) : '';
}

function extractLoraFolder(item) {
  if (typeof item?.folder === 'string') return normalizeFolderPath(item.folder);
  const rel = item?.relative_path || item?.rel_path || item?.relPath;
  if (typeof rel === 'string' && rel.trim()) return getParentFolder(rel);
  const fn = item?.file_name || item?.filename || '';
  if (typeof fn === 'string' && /[\\/]/.test(fn)) return getParentFolder(fn);
  const fp = String(item?.file_path || '').replace(/\\/g, '/');
  const m = fp.match(/(?:^|\/)loras\/(.+)$/i);
  if (m) return getParentFolder(m[1]);
  return '';
}

function flattenFolderTreeObject(node, prefix = '', out = new Set()) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    node.forEach((entry) => {
      if (typeof entry === 'string') {
        const p = normalizeFolderPath(prefix ? `${prefix}/${entry}` : entry);
        if (p) out.add(p);
      } else if (entry && typeof entry === 'object') {
        const p = normalizeFolderPath(entry.path || entry.folder || (entry.name ? (prefix ? `${prefix}/${entry.name}` : entry.name) : ''));
        if (p) out.add(p);
        if (entry.children) flattenFolderTreeObject(entry.children, p || prefix, out);
      }
    });
    return out;
  }
  for (const [k, v] of Object.entries(node)) {
    if (k === 'count' || k === 'total' || k === 'files' || k === 'items' || k === 'models') continue;
    const seg = normalizeFolderPath(k);
    const next = normalizeFolderPath(prefix ? `${prefix}/${seg}` : seg);
    if (next) out.add(next);
    if (v && typeof v === 'object') {
      if (v.children) flattenFolderTreeObject(v.children, next, out);
      else flattenFolderTreeObject(v, next, out);
    }
  }
  return out;
}

function collectAncestorFolders(folderPaths = []) {
  const set = new Set();
  for (const raw of folderPaths) {
    const norm = normalizeFolderPath(raw);
    if (!norm) continue;
    const parts = norm.split('/');
    let cur = '';
    for (const part of parts) {
      cur = cur ? `${cur}/${part}` : part;
      set.add(cur);
    }
  }
  return [...set].sort((a, b) => a.localeCompare(b, 'zh-CN'));
}

export async function fetchComfyLoraFolders(serverUrl) {
  const host = normalizeHost(serverUrl);
  if (!host) throw new Error('请先填写 ComfyUI 服务器地址');
  const endpoints = [
    '/api/lm/loras/folders',
    '/api/lm/loras/unified-folder-tree',
    '/api/lm/loras/folder-tree',
  ];
  for (const ep of endpoints) {
    try {
      const data = await smartHttpJson({ url: `${host}${ep}`, method: 'GET', timeoutMs: 8000 });
      if (!data) continue;
      if (Array.isArray(data)) {
        const set = flattenFolderTreeObject(data);
        return { source: 'lora_manager', folders: collectAncestorFolders([...set]) };
      }
      if (Array.isArray(data.folders)) {
        const set = flattenFolderTreeObject(data.folders);
        return { source: 'lora_manager', folders: collectAncestorFolders([...set]) };
      }
      if (Array.isArray(data.data?.folders)) {
        const set = flattenFolderTreeObject(data.data.folders);
        return { source: 'lora_manager', folders: collectAncestorFolders([...set]) };
      }
      const treeRoot = data.tree || data.folder_tree || data.data?.tree || data.data?.folder_tree || (Array.isArray(data.data) ? data.data : null);
      if (treeRoot && typeof treeRoot === 'object') {
        const set = flattenFolderTreeObject(treeRoot);
        return { source: 'lora_manager', folders: collectAncestorFolders([...set]) };
      }
    } catch {}
  }
  return { source: 'none', folders: [] };
}

export async function syncComfyEnvironment(serverUrl) {
  const host = normalizeHost(serverUrl);
  if (!host) throw new Error('请先填写 ComfyUI 服务器地址（例如 http://192.168.1.100:8188）');
  const stats = await smartHttpJson({ url: `${host}/system_stats`, method: 'GET', timeoutMs: 8000 });
  const safeJson = async (path, timeoutMs = 8000) => {
    try { return await smartHttpJson({ url: `${host}${path}`, method: 'GET', timeoutMs }); } catch { return null; }
  };
  const [unetInfo, ckptInfo, ksamplerInfo, loraInfo, diffusionListApi, ckptListApi, lmProbe] = await Promise.all([
    safeJson('/object_info/UNETLoader'),
    safeJson('/object_info/CheckpointLoaderSimple'),
    safeJson('/object_info/KSampler'),
    safeJson('/object_info/LoraLoader'),
    safeJson('/models/diffusion_models'),
    safeJson('/models/checkpoints'),
    safeJson('/api/lm/loras/list?page=1&page_size=1'),
  ]);
  const diffusionSet = new Set();
  const unetList = unetInfo?.UNETLoader?.input?.required?.unet_name?.[0];
  if (Array.isArray(unetList)) unetList.forEach((m) => diffusionSet.add(String(m)));
  if (Array.isArray(diffusionListApi)) diffusionListApi.forEach((m) => diffusionSet.add(String(m)));
  const ckptSet = new Set();
  const ckptList = ckptInfo?.CheckpointLoaderSimple?.input?.required?.ckpt_name?.[0];
  if (Array.isArray(ckptList)) ckptList.forEach((m) => ckptSet.add(String(m)));
  if (Array.isArray(ckptListApi)) ckptListApi.forEach((m) => ckptSet.add(String(m)));
  const samplers = Array.isArray(ksamplerInfo?.KSampler?.input?.required?.sampler_name?.[0])
    ? ksamplerInfo.KSampler.input.required.sampler_name[0]
    : ['euler', 'euler_ancestral', 'dpmpp_2m', 'dpmpp_2m_sde', 'dpmpp_sde', 'res_multistep', 'uni_pc'];
  const schedulers = Array.isArray(ksamplerInfo?.KSampler?.input?.required?.scheduler?.[0])
    ? ksamplerInfo.KSampler.input.required.scheduler[0]
    : ['normal', 'karras', 'exponential', 'sgm_uniform', 'simple', 'beta'];
  const nativeLoras = Array.isArray(loraInfo?.LoraLoader?.input?.required?.lora_name?.[0]) ? loraInfo.LoraLoader.input.required.lora_name[0] : [];
  const hasLoraManager = Boolean(lmProbe && (Array.isArray(lmProbe.items) || Array.isArray(lmProbe.data) || Array.isArray(lmProbe)));
  return {
    ok: true,
    deviceName: stats?.devices?.[0]?.name || 'ComfyUI 已在线',
    diffusionModels: [...diffusionSet].sort((a, b) => a.localeCompare(b)),
    checkpoints: [...ckptSet].sort((a, b) => a.localeCompare(b)),
    samplers, schedulers, nativeLoras, hasLoraManager,
  };
}

export async function testComfyConnection(serverUrl) { return syncComfyEnvironment(serverUrl); }

export async function fetchComfyLoras(
  serverUrl,
  { search = '', baseModel = '', favoritesOnly = false, folder = '', recursive = true, page = 1, pageSize = 120 } = {},
) {
  const host = normalizeHost(serverUrl);
  if (!host) throw new Error('请先填写 ComfyUI 服务器地址');
  const normFolder = normalizeFolderPath(folder);
  const safePage = Math.max(1, Number(page) || 1);
  const safePageSize = Math.min(200, Math.max(20, Number(pageSize) || 120));
  const params = new URLSearchParams({ page: String(safePage), page_size: String(safePageSize) });
  if (search.trim()) params.set('search', search.trim());
  if (baseModel && baseModel !== 'all') params.set('base_model', baseModel);
  if (favoritesOnly) params.set('favorites_only', 'true');
  if (normFolder) {
    params.set('folder', normFolder);
    params.set('recursive', recursive ? 'true' : 'false');
  } else if (!recursive) {
    params.set('folder', '');
    params.set('recursive', 'false');
  }
  for (const ep of [`/api/lm/loras/list?${params}`, `/api/lm/loras?${params}`]) {
    try {
      const data = await smartHttpJson({ url: `${host}${ep}`, method: 'GET', timeoutMs: 12000 });
      const rawItems = Array.isArray(data?.items) ? data.items : Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : null;
      if (rawItems) {
        let items = rawItems.map((it) => {
          const fileName = String(it.file_name || it.filename || it.name || '').trim();
          const modelName = String(it.model_name || it.name || stripExt(fileName)).trim();
          const recStrength = Number(it.usage_tips_strength ?? it.strength ?? it.default_strength ?? 0.8);
          const itemFolder = extractLoraFolder(it);
          return {
            source: 'lora_manager',
            id: String(it.sha256 || fileName || modelName),
            name: modelName || stripExt(fileName),
            fileName: stripExt(fileName) || modelName,
            rawFileName: fileName,
            relPath: String(it.file_path || it.relative_path || '').trim(),
            folder: itemFolder,
            baseModel: String(it.base_model || it.baseModel || '').trim(),
            previewUrl: resolveAssetUrl(host, it.preview_url || it.previewUrl || it.file_url || ''),
            triggerWords: normalizeTriggerWords(it.civitai?.trainedWords || it.trainedWords || it.trigger_words || it.triggerWords),
            favorite: Boolean(it.favorite),
            strength: Number.isFinite(recStrength) && recStrength > 0 ? recStrength : 0.8,
            tags: Array.isArray(it.tags) ? it.tags : [],
          };
        });
        const discoveredFolders = collectAncestorFolders(items.map((x) => x.folder));
        const hasFolderInfo = items.some((x) => x.folder !== '');
        if ((normFolder || !recursive) && hasFolderInfo) {
          items = items.filter((x) => {
            if (!normFolder) return recursive ? true : x.folder === '';
            return recursive
              ? x.folder === normFolder || x.folder.startsWith(`${normFolder}/`)
              : x.folder === normFolder;
          });
        }
        const total = Number(data?.total ?? items.length);
        const totalPages = Number(data?.total_pages ?? Math.ceil(total / safePageSize));
        const hasMore = rawItems.length >= safePageSize && (safePage < totalPages || safePage * safePageSize < total);
        return {
          source: 'lora_manager',
          items,
          total,
          page: safePage,
          pageSize: safePageSize,
          hasMore,
          folders: discoveredFolders,
        };
      }
    } catch {}
  }
  const info = await smartHttpJson({ url: `${host}/object_info/LoraLoader`, method: 'GET', timeoutMs: 10000 });
  const list = info?.LoraLoader?.input?.required?.lora_name?.[0];
  const allItems = (Array.isArray(list) ? list : []).map((raw) => {
    const rawStr = String(raw);
    const itemFolder = getParentFolder(rawStr);
    return {
      source: 'native',
      id: rawStr,
      name: stripExt(rawStr.split(/[\\/]/).pop()),
      fileName: stripExt(rawStr),
      rawFileName: rawStr,
      relPath: rawStr,
      folder: itemFolder,
      baseModel: '',
      previewUrl: '',
      triggerWords: [],
      favorite: false,
      strength: 0.8,
      tags: [],
    };
  });
  const allFolders = collectAncestorFolders(allItems.map((x) => x.folder));
  let filtered = allItems;
  if (normFolder) {
    filtered = filtered.filter((x) => (
      recursive
        ? x.folder === normFolder || x.folder.startsWith(`${normFolder}/`)
        : x.folder === normFolder
    ));
  } else if (!recursive) {
    filtered = filtered.filter((x) => x.folder === '');
  }
  if (search.trim()) {
    const q = search.trim().toLowerCase();
    filtered = filtered.filter((x) => x.name.toLowerCase().includes(q) || x.rawFileName.toLowerCase().includes(q));
  }
  const start = (safePage - 1) * safePageSize;
  const paged = filtered.slice(start, start + safePageSize);
  return {
    source: 'native',
    items: paged,
    total: filtered.length,
    page: safePage,
    pageSize: safePageSize,
    hasMore: start + paged.length < filtered.length,
    folders: allFolders,
    allItemsCountByFolder: allItems.reduce((acc, it) => {
      acc[it.folder] = (acc[it.folder] || 0) + 1;
      return acc;
    }, {}),
  };
}

export async function fetchLoraManagerRecipes(serverUrl, { search = '', baseModel = '', pageSize = 80 } = {}) {
  const host = normalizeHost(serverUrl);
  if (!host) throw new Error('请先填写 ComfyUI 服务器地址');
  const params = new URLSearchParams({ page: '1', page_size: String(pageSize) });
  if (search.trim()) params.set('search', search.trim());
  if (baseModel && baseModel !== 'all') params.set('base_model', baseModel);
  let lastErr = null;
  for (const ep of [`/api/lm/recipes?${params}`, `/api/lm/recipes/list?${params}`]) {
    try {
      const data = await smartHttpJson({ url: `${host}${ep}`, method: 'GET', timeoutMs: 12000 });
      const rawItems = Array.isArray(data?.items) ? data.items : Array.isArray(data?.recipes) ? data.recipes : Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : null;
      if (rawItems) {
        const items = rawItems.map((r) => {
          const gen = r.gen_params || r.genParams || r.metadata || {};
          const loras = (Array.isArray(r.loras) ? r.loras : []).map((l) => {
            const fn = String(l.file_name || l.filename || l.name || '').trim();
            if (!fn) return null;
            const strength = Number(l.strength ?? l.weight ?? l.model_strength ?? 0.8);
            const clipStrength = Number(l.clip_strength ?? l.clipStrength ?? strength);
            const missing = l.inLibrary === false || l.in_library === false || l.isMissing === true || l.is_missing === true;
            return {
              name: String(l.modelName || l.model_name || stripExt(fn)).trim(),
              fileName: stripExt(fn), rawFileName: fn,
              strength: Number.isFinite(strength) ? strength : 0.8,
              clipStrength: Number.isFinite(clipStrength) ? clipStrength : (Number.isFinite(strength) ? strength : 0.8),
              enabled: l.active !== false, missing,
              triggerWords: normalizeTriggerWords(l.trigger_words || l.triggerWords),
              previewUrl: resolveAssetUrl(host, l.preview_url || ''),
            };
          }).filter(Boolean);
          return {
            id: String(r.id || r.fingerprint || r.title || Math.random().toString(36).slice(2)),
            title: String(r.title || r.name || '未命名配方').trim(),
            baseModel: String(r.base_model || r.baseModel || gen.base_model || '').trim(),
            previewUrl: resolveAssetUrl(host, r.file_url || r.preview_url || r.image_url || ''),
            loras,
            prompt: String(gen.prompt || r.prompt || '').trim(),
            negativePrompt: String(gen.negative_prompt || gen.negativePrompt || r.negative_prompt || '').trim(),
            steps: Number(gen.steps) || null,
            cfg: Number(gen.cfg_scale ?? gen.cfg) || null,
            ...normalizeComfySamplerAndScheduler(gen.sampler || gen.sampler_name || '', gen.scheduler || ''),
            checkpoint: String(r.checkpoint?.file_name || r.checkpoint?.name || gen.checkpoint || gen.model || '').trim(),
            tags: Array.isArray(r.tags) ? r.tags : [],
          };
        });
        return { items, total: Number(data?.total ?? items.length) };
      }
    } catch (err) { lastErr = err; }
  }
  throw new Error(lastErr ? `未能读取到 LoRA Manager 配方，请确认电脑端已安装并启用 ComfyUI-Lora-Manager（${lastErr.message}）` : '未能读取到 LoRA Manager 配方列表');
}

const COMFY_SCHEDULER_ALIASES = [
  ['sgm_uniform', /\s+(?:sgm[\s_-]*uniform)$/i],
  ['ddim_uniform', /\s+(?:ddim[\s_-]*uniform)$/i],
  ['kl_optimal', /\s+(?:kl[\s_-]*optimal)$/i],
  ['linear_quadratic', /\s+(?:linear[\s_-]*quadratic)$/i],
  ['karras', /\s+karras$/i],
  ['exponential', /\s+exponential$/i],
  ['simple', /\s+simple$/i],
  ['normal', /\s+normal$/i],
  ['beta', /\s+beta$/i],
];

const COMFY_SAMPLER_MAP = {
  'euler': 'euler',
  'euler a': 'euler_ancestral',
  'euler ancestral': 'euler_ancestral',
  'euler_a': 'euler_ancestral',
  'heun': 'heun',
  'heunpp2': 'heunpp2',
  'dpm2': 'dpm_2',
  'dpm2 a': 'dpm_2_ancestral',
  'dpm2 ancestral': 'dpm_2_ancestral',
  'lms': 'lms',
  'dpm fast': 'dpm_fast',
  'dpm adaptive': 'dpm_adaptive',
  'dpm++ 2s a': 'dpmpp_2s_ancestral',
  'dpm++ 2s ancestral': 'dpmpp_2s_ancestral',
  'dpm++ sde': 'dpmpp_sde',
  'dpm++ sde gpu': 'dpmpp_sde_gpu',
  'dpm++ 2m': 'dpmpp_2m',
  'dpm++ 2m sde': 'dpmpp_2m_sde',
  'dpm++ 2m sde gpu': 'dpmpp_2m_sde_gpu',
  'dpm++ 3m sde': 'dpmpp_3m_sde',
  'dpm++ 3m sde gpu': 'dpmpp_3m_sde_gpu',
  'ddim': 'ddim',
  'ddpm': 'ddpm',
  'lcm': 'lcm',
  'unipc': 'uni_pc',
  'uni pc': 'uni_pc',
  'uni_pc': 'uni_pc',
  'uni_pc_bh2': 'uni_pc_bh2',
  'ipndm': 'ipndm',
  'ipndm_v': 'ipndm_v',
  'deis': 'deis',
  'res multistep': 'res_multistep',
  'res_multistep': 'res_multistep',
  'er sde': 'er_sde',
  'er_sde': 'er_sde',
};

export function normalizeComfySamplerAndScheduler(rawSampler = '', rawScheduler = '', allowedSamplers = [], allowedSchedulers = []) {
  let s = String(rawSampler || '').trim();
  let sch = String(rawScheduler || '').trim();

  if (s) {
    for (const [schVal, re] of COMFY_SCHEDULER_ALIASES) {
      if (re.test(s)) {
        s = s.replace(re, '').trim();
        if (!sch) sch = schVal;
        break;
      }
    }
    const lower = s.toLowerCase().replace(/\s+/g, ' ');
    if (COMFY_SAMPLER_MAP[lower]) {
      s = COMFY_SAMPLER_MAP[lower];
    } else if (/^[A-Za-z0-9_+ -]+$/.test(s)) {
      s = lower.replace(/\+\+/g, 'pp').replace(/[\s-]+/g, '_');
    }
  }

  if (sch) {
    sch = sch.toLowerCase().replace(/[\s-]+/g, '_');
  }

  if (Array.isArray(allowedSamplers) && allowedSamplers.length && s && !allowedSamplers.includes(s)) {
    const ci = allowedSamplers.find((x) => x.toLowerCase() === s.toLowerCase());
    s = ci || '';
  }
  if (Array.isArray(allowedSchedulers) && allowedSchedulers.length && sch && !allowedSchedulers.includes(sch)) {
    const ci = allowedSchedulers.find((x) => x.toLowerCase() === sch.toLowerCase());
    sch = ci || '';
  }

  return { sampler: s, scheduler: sch };
}
export function formatLoraManagerSyntax(selectedLoras = []) {
  return selectedLoras.filter((l) => l && l.enabled !== false && (l.fileName || l.rawFileName || l.name)).map((l) => {
    const name = stripExt(l.fileName || l.rawFileName || l.name);
    const strength = Number(l.strength ?? 0.8);
    const s = Number.isFinite(strength) ? Number(strength.toFixed(2)) : 0.8;
    const clip = l.clipStrength != null ? Number(l.clipStrength) : s;
    return Number.isFinite(clip) && Math.abs(clip - s) > 0.001 ? `<lora:${name}:${s}:${Number(clip.toFixed(2))}>` : `<lora:${name}:${s}>`;
  }).join(' ');
}

export function buildDefaultComfyWorkflow({ checkpoint, selectedLoras = [], positive, negative, width, height, steps, cfg, seed, sampler, scheduler }) {
  const graph = {
    '4': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: checkpoint } },
    '5': { class_type: 'EmptyLatentImage', inputs: { width, height, batch_size: 1 } },
  };
  let modelRef = ['4', 0], clipRef = ['4', 1];
  (selectedLoras || []).filter((l) => l && l.enabled !== false && (l.rawFileName || l.fileName)).forEach((lora, idx) => {
    const nodeId = String(100 + idx);
    const loraFile = lora.rawFileName || (lora.fileName.endsWith('.safetensors') ? lora.fileName : `${lora.fileName}.safetensors`);
    const strength = Number(lora.strength ?? 0.8);
    graph[nodeId] = {
      class_type: 'LoraLoader',
      inputs: { lora_name: loraFile, strength_model: Number.isFinite(strength) ? strength : 0.8, strength_clip: Number.isFinite(lora.clipStrength) ? Number(lora.clipStrength) : (Number.isFinite(strength) ? strength : 0.8), model: modelRef, clip: clipRef },
    };
    modelRef = [nodeId, 0]; clipRef = [nodeId, 1];
  });
  graph['6'] = { class_type: 'CLIPTextEncode', inputs: { text: positive, clip: clipRef } };
  graph['7'] = { class_type: 'CLIPTextEncode', inputs: { text: negative, clip: clipRef } };
  graph['3'] = { class_type: 'KSampler', inputs: { seed, steps, cfg, sampler_name: sampler || 'euler_ancestral', scheduler: scheduler || 'normal', denoise: 1, model: modelRef, positive: ['6', 0], negative: ['7', 0], latent_image: ['5', 0] } };
  graph['8'] = { class_type: 'VAEDecode', inputs: { samples: ['3', 0], vae: ['4', 2] } };
  graph['9'] = { class_type: 'SaveImage', inputs: { filename_prefix: 'HuishengHuijing', images: ['8', 0] } };
  return graph;
}

export function normalizeComfyApiWorkflow(jsonText) {
  let parsed;
  try { parsed = JSON.parse(jsonText); } catch {
    throw new Error('工作流文件不是有效的 JSON，请在 ComfyUI 中使用「工作流 → 导出 (API)」');
  }
  if (parsed && typeof parsed === 'object' && parsed.prompt && typeof parsed.prompt === 'object' && !Array.isArray(parsed.prompt)) {
    parsed = parsed.prompt;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('工作流格式无效，请在 ComfyUI 中使用「工作流 → 导出 (API)」');
  }
  if (Array.isArray(parsed.nodes) || Array.isArray(parsed.links) || 'last_node_id' in parsed) {
    throw new Error('这是 ComfyUI 普通画布工作流，不是 API 格式！请在电脑 ComfyUI 左上角点「工作流 → 导出 (API)」（没看到的话先在 ComfyUI 设置里打开开发者模式），再重新导入');
  }
  const clean = {};
  for (const [k, v] of Object.entries(parsed)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && typeof v.class_type === 'string' && v.inputs && typeof v.inputs === 'object') {
      clean[k] = v;
    }
  }
  if (!Object.keys(clean).length) {
    throw new Error('未在工作流中找到有效节点，请确认是通过 ComfyUI「导出 (API)」生成的 JSON 文件');
  }
  return clean;
}

function injectCustomWorkflow(jsonText, params) {
  let workflow = normalizeComfyApiWorkflow(jsonText);
  const loraSyntax = formatLoraManagerSyntax(params.selectedLoras || []);
  const serialized = JSON.stringify(workflow);
  const hasPlaceholder = ['{{positive}}', '{{negative}}', '{{loras}}', '{{checkpoint}}', '{{model}}'].some((t) => serialized.includes(t));
  if (hasPlaceholder) {
    const walk = (obj) => {
      if (Array.isArray(obj)) return obj.map(walk);
      if (obj && typeof obj === 'object') { const out = {}; for (const [k, v] of Object.entries(obj)) out[k] = walk(v); return out; }
      if (typeof obj === 'string') {
        if (obj === '{{width}}') return params.width;
        if (obj === '{{height}}') return params.height;
        if (obj === '{{steps}}') return params.steps;
        if (obj === '{{cfg}}') return params.cfg;
        if (obj === '{{seed}}') return params.seed;
        return obj.replaceAll('{{positive}}', params.positive).replaceAll('{{negative}}', params.negative).replaceAll('{{loras}}', loraSyntax).replaceAll('{{checkpoint}}', params.baseModel || '').replaceAll('{{model}}', params.baseModel || '');
      }
      return obj;
    };
    workflow = walk(workflow);
  }
  const nodes = Object.values(workflow).filter((n) => n && typeof n === 'object');
  if (params.baseModel) {
    for (const node of nodes) {
      const ct = String(node.class_type || '');
      if (!node.inputs) continue;
      if (/UNET\s*Loader|DiffusionModelLoader|Anima.*Loader|LoadDiffusionModel/i.test(ct)) {
        if (params.baseModelType !== 'checkpoint' || !nodes.some((x) => /Checkpoint\s*Loader/i.test(x.class_type || ''))) {
          if ('unet_name' in node.inputs) node.inputs.unet_name = params.baseModel;
          else if ('model_name' in node.inputs) node.inputs.model_name = params.baseModel;
        }
      } else if (/Checkpoint\s*Loader/i.test(ct)) {
        if (params.baseModelType !== 'diffusion' || !nodes.some((x) => /UNETLoader|DiffusionModelLoader/i.test(x.class_type || ''))) {
          if ('ckpt_name' in node.inputs) node.inputs.ckpt_name = params.baseModel;
        }
      }
    }
  }
  const activeLoras = (params.selectedLoras || []).filter((l) => l && l.enabled !== false);
  if (activeLoras.length > 0 || params.overrideWorkflowLoras) {
    const lmNodes = nodes.filter((n) => /LoraManager/i.test(n.class_type || '') && /Lora/i.test(n.class_type || ''));
    if (lmNodes.length > 0 && lmNodes[0].inputs) {
      const target = lmNodes[0];
      if ('text' in target.inputs) target.inputs.text = loraSyntax;
      if ('lora_syntax' in target.inputs) target.inputs.lora_syntax = loraSyntax;
      if ('loras' in target.inputs) {
        const entries = activeLoras.map((l) => ({ name: stripExt(l.fileName || l.rawFileName || l.name), strength: Number(l.strength ?? 0.8), clipStrength: Number(l.clipStrength ?? l.strength ?? 0.8), active: true, expanded: false }));
        if (target.inputs.loras && typeof target.inputs.loras === 'object' && '__value__' in target.inputs.loras) target.inputs.loras.__value__ = entries;
        else target.inputs.loras = { __value__: entries };
      }
    }
  }
  if (!hasPlaceholder) {
    for (const ks of nodes.filter((n) => /KSampler/i.test(n.class_type || ''))) {
      if (!ks.inputs) continue;
      if ('seed' in ks.inputs) ks.inputs.seed = params.seed;
      if ('noise_seed' in ks.inputs) ks.inputs.noise_seed = params.seed;
      if ('steps' in ks.inputs) ks.inputs.steps = params.steps;
      if ('cfg' in ks.inputs) ks.inputs.cfg = params.cfg;
      if (params.sampler && 'sampler_name' in ks.inputs) ks.inputs.sampler_name = params.sampler;
      if (params.scheduler && 'scheduler' in ks.inputs) ks.inputs.scheduler = params.scheduler;
      const posRef = Array.isArray(ks.inputs.positive) ? String(ks.inputs.positive[0]) : null;
      const negRef = Array.isArray(ks.inputs.negative) ? String(ks.inputs.negative[0]) : null;
      if (posRef && workflow[posRef]?.inputs && 'text' in workflow[posRef].inputs) workflow[posRef].inputs.text = params.positive;
      if (negRef && workflow[negRef]?.inputs && 'text' in workflow[negRef].inputs) workflow[negRef].inputs.text = params.negative;
    }
    for (const node of nodes) {
      const ct = String(node.class_type || '');
      if (!node.inputs) continue;
      if (/RandomNoise/i.test(ct) && 'noise_seed' in node.inputs) node.inputs.noise_seed = params.seed;
      if (/BasicScheduler/i.test(ct)) { if ('steps' in node.inputs) node.inputs.steps = params.steps; if (params.scheduler && 'scheduler' in node.inputs) node.inputs.scheduler = params.scheduler; }
      if (/KSamplerSelect/i.test(ct) && params.sampler && 'sampler_name' in node.inputs) node.inputs.sampler_name = params.sampler;
      if (/Empty.*LatentImage/i.test(ct)) { if ('width' in node.inputs) node.inputs.width = params.width; if ('height' in node.inputs) node.inputs.height = params.height; }
    }
  }
  return workflow;
}

export async function generateWithComfyUI({ comfyConfig, customWorkflowJson = '', positivePrompt, negativePrompt, seed, onProgress = () => {} }) {
  const host = normalizeHost(comfyConfig.serverUrl);
  if (!host) throw new Error('请先在右上角「设置」中填写本地 ComfyUI 地址');
  const width = Math.min(4096, Math.max(64, Math.round(Number(comfyConfig.width) || 832)));
  const height = Math.min(4096, Math.max(64, Math.round(Number(comfyConfig.height) || 1216)));
  const steps = Math.min(80, Math.max(1, Number(comfyConfig.steps) || 26));
  const cfg = Number(comfyConfig.cfg) || 6.5;
  const finalSeed = seed && Number(seed) > 0 ? Number(seed) : Math.floor(Math.random() * 2147483647);
  const selectedLoras = Array.isArray(comfyConfig.selectedLoras) ? comfyConfig.selectedLoras : [];
  const normSample = normalizeComfySamplerAndScheduler(
    comfyConfig.sampler || '',
    comfyConfig.scheduler || '',
    comfyConfig.cachedSamplers || [],
    comfyConfig.cachedSchedulers || []
  );
  let promptGraph;
  if (customWorkflowJson) {
    promptGraph = injectCustomWorkflow(customWorkflowJson, {
      baseModel: (comfyConfig.checkpoint || '').trim(),
      baseModelType: comfyConfig.baseModelType || 'diffusion',
      selectedLoras, overrideWorkflowLoras: selectedLoras.length > 0,
      positive: positivePrompt.trim(), negative: (negativePrompt || '').trim(),
      width, height, steps, cfg, seed: finalSeed,
      sampler: normSample.sampler || '', scheduler: normSample.scheduler || '',
    });
  } else {
    let ckpt = (comfyConfig.checkpoint || '').trim();
    if (!ckpt) {
      onProgress('正在读取本地 ComfyUI 可用底模...');
      const sync = await syncComfyEnvironment(host);
      if (!sync.checkpoints.length) throw new Error('内置标准流仅支持传统底模；使用 Anima / Krea2 / Moss 请导入你的 API 工作流 JSON');
      ckpt = sync.checkpoints[0];
    }
    promptGraph = buildDefaultComfyWorkflow({
      checkpoint: ckpt, selectedLoras,
      positive: positivePrompt.trim(),
      negative: (negativePrompt || 'lowres, bad anatomy, bad hands, worst quality, low quality, blurry').trim(),
      width, height, steps, cfg, seed: finalSeed,
      sampler: normSample.sampler || 'euler_ancestral', scheduler: normSample.scheduler || 'normal',
    });
  }
  onProgress('已提交生图任务至本地 ComfyUI...');
  const queueRes = await smartHttpJson({ url: `${host}/prompt`, method: 'POST', body: { prompt: promptGraph, client_id: `huisheng_${Date.now()}` }, timeoutMs: 30000 });
  const promptId = queueRes?.prompt_id;
  if (!promptId) throw new Error('ComfyUI 未返回任务编号，请检查工作流或模型名称');
  let outputImageInfo = null;
  for (let attempt = 1; attempt <= 150; attempt++) {
    await new Promise((r) => setTimeout(r, 1500));
    onProgress(`本地 ComfyUI 渲染中（${Math.round(attempt * 1.5)}s）...`);
    const hist = await smartHttpJson({ url: `${host}/history/${promptId}`, method: 'GET', timeoutMs: 15000 });
    const record = hist?.[promptId];
    if (record?.status?.status_str === 'error') throw new Error('ComfyUI 执行出错，请查看电脑端控制台日志');
    if (record?.outputs) {
      for (const nodeOut of Object.values(record.outputs)) {
        if (Array.isArray(nodeOut.images) && nodeOut.images.length > 0) { outputImageInfo = nodeOut.images[0]; break; }
      }
      if (outputImageInfo) break;
    }
  }
  if (!outputImageInfo) throw new Error('等待 ComfyUI 出图超时，请确认电脑端是否正在排队');
  onProgress('正在拉取成图...');
  const query = new URLSearchParams({ filename: outputImageInfo.filename, subfolder: outputImageInfo.subfolder || '', type: outputImageInfo.type || 'output' }).toString();
  const imgBytes = await smartHttpBinary({ url: `${host}/view?${query}`, method: 'GET', timeoutMs: 60000 });
  return {
    imageDataUrl: bytesToDataUrl(imgBytes, 'image/png'),
    seed: finalSeed,
    model: comfyConfig.checkpoint || (customWorkflowJson ? 'ComfyUI 自定义工作流' : 'ComfyUI 默认底模'),
    loraSummary: selectedLoras.filter((l) => l && l.enabled !== false).map((l) => `${l.name || l.fileName}:${l.strength}`).join(', '),
    width, height, steps, cfg,
    positivePrompt: positivePrompt.trim(), negativePrompt: (negativePrompt || '').trim(),
  };
}

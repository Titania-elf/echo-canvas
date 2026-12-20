import { smartHttpJson } from './native-bridge.js';

function normalizeApiBase(rawUrl) {
  let base = (rawUrl || '').trim().replace(/\/+$/, '');
  base = base.replace(/\/chat\/completions$/i, '').replace(/\/models$/i, '');
  return base;
}

/**
 * 自动从 OpenAI 兼容接口拉取可用模型列表（GET /models）
 */
export async function fetchVisionModels({ baseUrl, apiKey }) {
  const base = normalizeApiBase(baseUrl);
  const key = (apiKey || '').trim();
  if (!base) throw new Error('请先填写 API 基础地址');
  if (!key) throw new Error('请先填写 API Key');
  const data = await smartHttpJson({
    url: `${base}/models`,
    method: 'GET',
    headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
    timeoutMs: 20000,
  });
  const rawList = Array.isArray(data?.data) ? data.data : Array.isArray(data?.models) ? data.models : Array.isArray(data) ? data : [];
  const ids = [...new Set(rawList.map((item) => (typeof item === 'string' ? item : item?.id || item?.name || '')).map((x) => String(x).trim()).filter(Boolean))];
  if (!ids.length) throw new Error('接口未返回可用模型列表，请检查地址和 Key 是否正确');
  const visionPriority = /(gemini|gpt-4o|gpt-4\.1|gpt-5|claude-3|claude-4|qwen.*vl|vl|vision|pixtral|glm-4v|grok-2-vision)/i;
  ids.sort((a, b) => {
    const pa = visionPriority.test(a) ? 0 : 1;
    const pb = visionPriority.test(b) ? 0 : 1;
    return pa !== pb ? pa - pb : a.localeCompare(b);
  });
  return ids;
}

/**
 * 视觉反推引擎（OpenAI 兼容接口）
 */
/**
 * 将任意来源图片（PNG/WebP/大图）统一压缩转为兼容度最高的标准 JPEG，避免视觉接口报 400
 */
async function ensureVisionCompatibleImage(dataUrl, maxSide = 1280, quality = 0.85) {
  const s = String(dataUrl || '');
  if (!s.startsWith('data:image/')) return s;
  const isJpeg = s.startsWith('data:image/jpeg;base64,');
  if (isJpeg && s.length < 900000) return s;
  if (typeof Image === 'undefined' || typeof document === 'undefined') return s;

  return await new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        let { width, height } = img;
        if (width > maxSide || height > maxSide) {
          if (width >= height) {
            height = Math.round((height * maxSide) / width);
            width = maxSide;
          } else {
            width = Math.round((width * maxSide) / height);
            height = maxSide;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, width);
        canvas.height = Math.max(1, height);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      } catch {
        resolve(s);
      }
    };
    img.onerror = () => resolve(s);
    img.src = s;
  });
}
function shouldUseGeminiNativeFallback(errMsg) {
  const m = String(errMsg || '').toLowerCase();
  return m.includes('use the gemini api') || m.includes('only text content is supported');
}

function buildGeminiNativeEndpoint(rawBaseUrl, model) {
  let root = normalizeApiBase(rawBaseUrl);
  root = root.replace(/\/v1beta\/openai$/i, '').replace(/\/v1\/openai$/i, '').replace(/\/openai$/i, '').replace(/\/v1beta$/i, '').replace(/\/v1$/i, '');
  const cleanModel = String(model || '').trim().replace(/^models\//i, '');
  return `${root}/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent`;
}

function dataUrlToInlineData(dataUrl) {
  const m = String(dataUrl || '').match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([\s\S]+)$/);
  if (!m) return null;
  return { mimeType: m[1], data: m[2] };
}

async function callGeminiNativeGenerateContent({ baseUrl, apiKey, model, systemPrompt = '', contents = [], temperature = undefined, maxOutputTokens = undefined }) {
  const endpoint = buildGeminiNativeEndpoint(baseUrl, model);
  const body = { contents };
  if (systemPrompt && systemPrompt.trim()) {
    body.systemInstruction = { parts: [{ text: systemPrompt.trim() }] };
  }
  const genCfg = {};
  if (typeof temperature === 'number') genCfg.temperature = temperature;
  if (typeof maxOutputTokens === 'number') genCfg.maxOutputTokens = maxOutputTokens;
  if (Object.keys(genCfg).length) body.generationConfig = genCfg;

  const urlWithKey = `${endpoint}?key=${encodeURIComponent(apiKey)}`;
  const data = await smartHttpJson({
    url: urlWithKey,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
      Authorization: `Bearer ${apiKey}`,
    },
    body,
    timeoutMs: 90000,
  });

  const parts = data?.candidates?.[0]?.content?.parts;
  const text = Array.isArray(parts) ? parts.map((p) => p?.text || '').join('\n').trim() : '';
  if (!text) {
    throw new Error('Gemini 原生接口未返回有效内容，请检查模型名称与配额');
  }
  return text;
}
export async function reversePromptImage({ imageDataUrl, visionConfig, keepRefOutfit = false, customSkillPrompt = '' }) {
  const base = normalizeApiBase(visionConfig.baseUrl);
  const apiKey = (visionConfig.apiKey || '').trim();
  const model = (visionConfig.model || '').trim();
  if (!base) throw new Error('请先在右上角「设置」中填写视觉反推 API 地址');
  if (!apiKey) throw new Error('请先在右上角「设置」中填写视觉反推 API Key');
  if (!model) throw new Error('请先在右上角「设置 → 视觉反推」中点「获取模型」并选择一个视觉模型');
  const endpoint = `${base}/chat/completions`;

  const outfitInstruction = keepRefOutfit
    ? '同时清晰提取画面中角色的服装款式、材质与配饰标签，便于让 OC 换上同款穿搭。'
    : '聚焦于场景、动作、神态、光影与氛围，服装细节留白给 OC 档案自身的穿搭设定来填充。';

  const systemPrompt = [
    '你是一位精通二次元插画构图与 NovelAI / Stable Diffusion 提示词体系的资深画面分析师。',
    '你的核心任务是观察参考图，将画面转化为可直接复用的纯场景与构图标签，让用户能够将自己的原创角色（OC）自然融入这个画面。',
    '请重点且细致地提炼以下维度的英文 Danbooru 风格标签（逗号分隔）：',
    '1. 镜头与构图（如 upper body, cowboy shot, from below, dutch angle, depth of field, cinematic composition）；',
    '2. 人物姿态、手势、视线方向与神情氛围（如 looking at viewer, gentle smile, hand on railing, wind blowing）；',
    '3. 环境背景、建筑/自然元素、道具与空间层次；',
    '4. 光影质感、时间段、色彩基调与画风笔触（如 volumetric lighting, sunset glow, bokeh, soft cel shading, detailed background）；',
    `5. ${outfitInstruction}`,
    '请保持角色外貌描述完全中性化，专注于非特定角色的通用画面元素，从而让用户的 OC 外貌词占据主导。',
    '请严格返回 JSON 对象（不要包含多余解释文字），格式如下：',
    '{"scene_tags":"英文逗号分隔的精选标签","summary_zh":"一句30字以内的中文画面概括","suggested_ratio":"portrait 或 landscape 或 square"}',
  ].join('\n');

  const finalSystemPrompt = (customSkillPrompt || '').trim()
    ? `${customSkillPrompt.trim()}\n\n${outfitInstruction}`
    : systemPrompt;

  const safeImageUrl = await ensureVisionCompatibleImage(imageDataUrl, 1280, 0.85);
  const messages = [
    { role: 'system', content: finalSystemPrompt },
    {
      role: 'user',
      content: [
        {
          type: 'text',
          text: (customSkillPrompt || '').trim() ? '请按照系统规则分析这张参考图并输出提示词。' : '请分析这张参考图，按要求输出 JSON 格式的反推结果。',
        },
        {
          type: 'image_url',
          image_url: {
            url: safeImageUrl,
          },
        },
      ],
    },
  ];

  const reqHeaders = {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  };

  let rawContent = '';
  try {
    const data = await smartHttpJson({
      url: endpoint,
      method: 'POST',
      headers: reqHeaders,
      body: { model, temperature: 0.35, max_tokens: 900, messages },
      timeoutMs: 90000,
    });
    rawContent = data?.choices?.[0]?.message?.content;
  } catch (err) {
    const msg = String(err?.message || '');
    if (shouldUseGeminiNativeFallback(msg)) {
      const inlineData = dataUrlToInlineData(safeImageUrl);
      const userParts = [
        { text: (customSkillPrompt || '').trim() ? '请按照系统规则分析这张参考图并输出提示词。' : '请分析这张参考图，按要求输出 JSON 格式的反推结果。' },
      ];
      if (inlineData) userParts.push({ inlineData });
      rawContent = await callGeminiNativeGenerateContent({
        baseUrl: base,
        apiKey,
        model,
        systemPrompt: finalSystemPrompt,
        contents: [{ role: 'user', parts: userParts }],
        temperature: 0.35,
        maxOutputTokens: 900,
      });
    } else if (msg.includes('(400)')) {
      const data = await smartHttpJson({
        url: endpoint,
        method: 'POST',
        headers: reqHeaders,
        body: { model, messages },
        timeoutMs: 90000,
      });
      rawContent = data?.choices?.[0]?.message?.content;
    } else {
      throw err;
    }
  }
  if (!rawContent) {
    throw new Error('视觉模型未返回有效内容，请检查模型是否支持看图');
  }

  return parseVisionResult(rawContent);
}

function parseVisionResult(rawContent) {
  const text = Array.isArray(rawContent)
    ? rawContent.map((p) => p.text || '').join('\n')
    : String(rawContent);

  const cleaned = text.replace(/```json\s*/gi, '').replace(/```\s*/g, '').trim();
  const jsonMatch = cleaned.match(/\{[\s\S]*\}/);

  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[0]);
      return {
        sceneTags: String(parsed.scene_tags || parsed.tags || '').trim(),
        summaryZh: String(parsed.summary_zh || parsed.summary || '已完成画面构图与氛围提取').trim(),
        suggestedRatio: ['portrait', 'landscape', 'square'].includes(parsed.suggested_ratio)
          ? parsed.suggested_ratio
          : 'portrait',
      };
    } catch {
      // Fall through to plain tag extraction
    }
  }

  return {
    sceneTags: cleaned.replace(/\n+/g, ', ').trim(),
    summaryZh: '已完成画面构图与氛围提取',
    suggestedRatio: 'portrait',
  };
}


/**
 * 提示词工坊多轮对话（支持图文混排 + 自定义技能系统提示词）
 */
export async function chatWithAI({ visionConfig, messages = [], systemPrompt = '' }) {
  const base = normalizeApiBase(visionConfig.baseUrl);
  const apiKey = (visionConfig.apiKey || '').trim();
  const model = (visionConfig.model || '').trim();
  if (!base) throw new Error('请先在「接口配置 → AI 接口」中填写 API 基础地址');
  if (!apiKey) throw new Error('请先在「接口配置 → AI 接口」中填写 API Key');
  if (!model) throw new Error('请先在「接口配置 → AI 接口」中点「获取模型」并选择一个模型');

  const apiMessages = [];
  if (systemPrompt && systemPrompt.trim()) {
    apiMessages.push({ role: 'system', content: systemPrompt.trim() });
  }
  for (const m of messages) {
    if (m.role === 'user' && m.imageDataUrl) {
      const parts = [];
      if (m.text && m.text.trim()) parts.push({ type: 'text', text: m.text.trim() });
      else parts.push({ type: 'text', text: '请结合这张参考图进行分析和回复。' });
      parts.push({ type: 'image_url', image_url: { url: await ensureVisionCompatibleImage(m.imageDataUrl, 1280, 0.85) } });
      apiMessages.push({ role: 'user', content: parts });
    } else {
      apiMessages.push({ role: m.role, content: String(m.text || '') });
    }
  }

  let rawContent = '';
  try {
    const data = await smartHttpJson({
      url: `${base}/chat/completions`,
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: {
        model,
        temperature: 0.6,
        max_tokens: 1800,
        messages: apiMessages,
      },
      timeoutMs: 90000,
    });
    rawContent = data?.choices?.[0]?.message?.content;
  } catch (err) {
    if (shouldUseGeminiNativeFallback(err?.message)) {
      const contents = [];
      for (const m of messages) {
        const parts = [];
        if (m.text && m.text.trim()) parts.push({ text: m.text.trim() });
        else if (m.role === 'user' && m.imageDataUrl) parts.push({ text: '请结合这张参考图进行分析和回复。' });
        if (m.role === 'user' && m.imageDataUrl) {
          const safeImg = await ensureVisionCompatibleImage(m.imageDataUrl, 1280, 0.85);
          const inlineData = dataUrlToInlineData(safeImg);
          if (inlineData) parts.push({ inlineData });
        }
        if (parts.length) {
          contents.push({ role: m.role === 'assistant' ? 'model' : 'user', parts });
        }
      }
      rawContent = await callGeminiNativeGenerateContent({
        baseUrl: base,
        apiKey,
        model,
        systemPrompt,
        contents,
        temperature: 0.6,
        maxOutputTokens: 1800,
      });
    } else {
      throw err;
    }
  }
  if (!rawContent) {
    throw new Error('模型未返回有效内容，请稍后重试或检查模型配置');
  }
  return Array.isArray(rawContent)
    ? rawContent.map((p) => p.text || '').join('\n').trim()
    : String(rawContent).trim();
}

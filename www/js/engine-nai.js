import { smartHttpBinaryWithMeta, bytesToDataUrl, base64ToUint8, detectMediaMime } from './native-bridge.js';
import { extractFirstImageFromZip } from './zip.js';

export const DEFAULT_NAI_BASE_URL = 'https://image.novelai.net';
const OFFICIAL_NAI_ENDPOINT = 'https://image.novelai.net/ai/generate-image';

const UC_PRESETS = {
  heavy: 'lowres, bad anatomy, bad hands, text, error, missing fingers, extra digit, fewer digits, cropped, worst quality, low quality, normal quality, jpeg artifacts, signature, watermark, username, blurry, artist name',
  light: 'lowres, jpeg artifacts, worst quality, watermark, blurry, very displeasing',
  none: '',
};

export const NAI_MODELS = [
  { id: 'nai-diffusion-5-full', label: 'NAI Diffusion V5 Full' },
  { id: 'nai-diffusion-5-curated', label: 'NAI Diffusion V5 Curated' },
  { id: 'nai-diffusion-4-5-full', label: 'NAI Diffusion V4.5 Full' },
  { id: 'nai-diffusion-4-5-curated', label: 'NAI Diffusion V4.5 Curated' },
  { id: 'nai-diffusion-4-full', label: 'NAI Diffusion V4 Full' },
  { id: 'nai-diffusion-3', label: 'NAI Diffusion V3' },
];

export function resolveNaiEndpoint(rawBaseUrl = '') {
  let raw = String(rawBaseUrl || '').trim();
  if (!raw) return OFFICIAL_NAI_ENDPOINT;
  if (!/^https?:\/\//i.test(raw)) {
    raw = `https://${raw}`;
  }
  try {
    const u = new URL(raw);
    const cleanPath = u.pathname.replace(/\/+$/, '');
    if (!cleanPath || cleanPath === '') {
      u.pathname = '/ai/generate-image';
    } else if (/^\/ai$/i.test(cleanPath)) {
      u.pathname = `${cleanPath}/generate-image`;
    } else if (/\/ai$/i.test(cleanPath) && !/generate/i.test(cleanPath)) {
      u.pathname = `${cleanPath}/generate-image`;
    } else {
      u.pathname = cleanPath;
    }
    return u.toString();
  } catch {
    const trimmed = raw.replace(/\/+$/, '');
    if (/\/generate-image(?:-stream)?$/i.test(trimmed)) return trimmed;
    return `${trimmed}/ai/generate-image`;
  }
}

export function isCustomNaiEndpoint(rawBaseUrl = '') {
  const s = String(rawBaseUrl || '').trim().toLowerCase();
  if (!s) return false;
  return !/^https?:\/\/(?:image|api)\.novelai\.net(?:\/(?:ai(?:\/generate-image)?)?)?\/?$/.test(s);
}

export function resolveNaiModelId(naiConfig = {}) {
  if (naiConfig.model === 'custom') {
    const custom = String(naiConfig.customModelId || '').trim();
    return custom || 'nai-diffusion-5-full';
  }
  return String(naiConfig.model || 'nai-diffusion-5-full').trim() || 'nai-diffusion-5-full';
}

export function isV4PlusNaiModel(modelId) {
  const m = String(modelId || '').toLowerCase();
  if (!m) return true;
  if (m.startsWith('nai-diffusion-3') || m.startsWith('nai-diffusion-2') || m === 'nai-diffusion' || m.startsWith('safe-diffusion')) {
    return false;
  }
  return true;
}

export function supportsDirectorCharRef(modelId) {
  const m = String(modelId || '').toLowerCase();
  return m.startsWith('nai-diffusion-4-5') || m.startsWith('nai-diffusion-5') || (isV4PlusNaiModel(m) && !m.startsWith('nai-diffusion-4-full') && !m.startsWith('nai-diffusion-4-curated'));
}

function decodeBase64Candidate(str) {
  const clean = String(str || '').trim();
  if (!clean || clean.length < 64) return '';
  if (/^data:image\/[a-zA-Z0-9.+-]+;base64,/i.test(clean)) {
    return clean;
  }
  try {
    const bytes = base64ToUint8(clean.replace(/\s+/g, ''));
    const mime = detectMediaMime(bytes);
    const finalMime = mime && mime.startsWith('image/') ? mime : 'image/png';
    return bytesToDataUrl(bytes, finalMime);
  } catch {
    return '';
  }
}

async function parseNaiResponseToDataUrl(bytes, contentType = '') {
  if (!bytes || !bytes.byteLength) {
    throw new Error('接口返回了空响应');
  }

  // 1. Standard NovelAI ZIP (PK\x03\x04)
  if (bytes.byteLength >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) {
    const extracted = await extractFirstImageFromZip(bytes);
    return bytesToDataUrl(extracted.bytes, extracted.mime);
  }

  // 2. Direct binary image (PNG / JPEG / WebP / GIF / AVIF) — common in NAI relay/public stations
  const detectedMime = detectMediaMime(bytes, contentType);
  if (detectedMime && detectedMime.startsWith('image/')) {
    return bytesToDataUrl(bytes, detectedMime);
  }

  // 3. Text-based responses: SSE stream (`event: newImage\ndata: <base64>`) or JSON wrapper / error
  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes).trim();
  if (!text) {
    throw new Error('无法识别接口返回的数据格式');
  }

  // Check SSE lines (`data: ...`)
  if (text.includes('data:')) {
    const lines = text.split(/\r?\n/);
    let lastImageCandidate = '';
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      if (payload.startsWith('{')) {
        try {
          const obj = JSON.parse(payload);
          const b64 = obj.image || obj.data || obj.b64_json || obj.base64 || '';
          if (b64) lastImageCandidate = b64;
        } catch {}
      } else if (payload.length > 128) {
        lastImageCandidate = payload;
      }
    }
    if (lastImageCandidate) {
      const url = decodeBase64Candidate(lastImageCandidate);
      if (url) return url;
    }
  }

  // Check JSON response (relay wrapper or error object)
  if (text.startsWith('{') || text.startsWith('[')) {
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
    if (parsed && typeof parsed === 'object') {
      const errMsg = parsed.message || parsed.error?.message || (typeof parsed.error === 'string' ? parsed.error : '') || parsed.detail;
      const candidates = [
        parsed.image,
        parsed.imageDataUrl,
        parsed.base64,
        parsed.b64_json,
        Array.isArray(parsed.images) ? parsed.images[0] : '',
        Array.isArray(parsed.data) ? (parsed.data[0]?.b64_json || parsed.data[0]?.image || parsed.data[0]?.url || '') : (typeof parsed.data === 'string' ? parsed.data : (parsed.data?.image || parsed.data?.b64_json || '')),
        parsed.output,
      ];
      for (const cand of candidates) {
        if (typeof cand !== 'string' || !cand.trim()) continue;
        if (/^https?:\/\/\S+$/i.test(cand.trim())) {
          const imgRes = await smartHttpBinaryWithMeta({ url: cand.trim(), method: 'GET', timeoutMs: 60000 });
          const m = detectMediaMime(imgRes.bytes, imgRes.contentType, cand.trim());
          return bytesToDataUrl(imgRes.bytes, m.startsWith('image/') ? m : 'image/png');
        }
        const decoded = decodeBase64Candidate(cand);
        if (decoded) return decoded;
      }
      if (errMsg) {
        throw new Error(`接口返回错误：${String(errMsg).slice(0, 200)}`);
      }
    }
  }

  // Raw base64 string fallback
  const rawDecoded = decodeBase64Candidate(text);
  if (rawDecoded) return rawDecoded;

  throw new Error(`接口未返回有效图片：${text.slice(0, 160)}`);
}

export async function generateWithNAI({
  naiConfig,
  positivePrompt,
  negativePrompt,
  seed,
  ocPortraitDataUrl = '',
  ocPortraitDataUrls = [],
  charPrompts = [],
}) {
  const rawBaseUrl = (naiConfig.baseUrl || '').trim();
  const endpoint = resolveNaiEndpoint(rawBaseUrl);
  const rawKey = (naiConfig.apiKey || '').trim().replace(/^Bearer\s+/i, '').trim();
  const isCustomSite = isCustomNaiEndpoint(rawBaseUrl);

  if (!rawKey && !isCustomSite) {
    throw new Error('请先在「设置 → NovelAI」中填写公益站地址与密钥（或官方 Token）');
  }

  const model = resolveNaiModelId(naiConfig);
  const isV4Plus = isV4PlusNaiModel(model);
  const rawWidth = Number(naiConfig.width) || 832;
  const rawHeight = Number(naiConfig.height) || 1216;
  const width = Math.min(4096, Math.max(64, Math.round(rawWidth / 64) * 64));
  const height = Math.min(4096, Math.max(64, Math.round(rawHeight / 64) * 64));
  const steps = Math.min(50, Math.max(1, Number(naiConfig.steps) || 28));
  const scale = Number(naiConfig.scale) || 5.5;
  const sampler = naiConfig.sampler || 'k_euler_ancestral';
  const finalSeed = seed && Number(seed) > 0 ? Number(seed) : Math.floor(Math.random() * 2147483647);

  const qualityTags = naiConfig.qualityToggle
    ? (isV4Plus ? 'very aesthetic, masterpiece, no text' : 'best quality, amazing quality, very aesthetic, absurdres')
    : '';
  const finalPos = [String(positivePrompt || '').trim(), qualityTags].filter(Boolean).join(', ');

  const presetUc = UC_PRESETS[naiConfig.ucPreset || 'heavy'] || '';
  const finalNeg = [presetUc, (negativePrompt || '').trim()].filter(Boolean).join(', ');

  const parameters = {
    params_version: 3,
    width,
    height,
    scale,
    sampler,
    steps,
    n_samples: 1,
    ucPreset: naiConfig.ucPreset === 'none' ? 2 : naiConfig.ucPreset === 'light' ? 1 : 0,
    qualityToggle: Boolean(naiConfig.qualityToggle),
    seed: finalSeed,
    negative_prompt: finalNeg,
    noise_schedule: isV4Plus ? 'karras' : 'native',
    cfg_rescale: 0,
  };

  const validCharPrompts = Array.isArray(charPrompts)
    ? charPrompts
        .map((c) => ({
          prompt: String(c?.prompt || '').trim(),
          uc: String(c?.uc || '').trim(),
        }))
        .filter((c) => c.prompt || c.uc)
    : [];

  if (isV4Plus) {
    const posCharCaptions = validCharPrompts.map((c) => ({
      char_caption: c.prompt,
      centers: [{ x: 0.5, y: 0.5 }],
    }));
    const negCharCaptions = validCharPrompts.map((c) => ({
      char_caption: c.uc,
      centers: [{ x: 0.5, y: 0.5 }],
    }));
    parameters.v4_prompt = {
      caption: {
        base_caption: finalPos,
        char_captions: posCharCaptions,
      },
      use_coords: false,
      use_order: true,
    };
    parameters.v4_negative_prompt = {
      caption: {
        base_caption: finalNeg,
        char_captions: negCharCaptions,
      },
    };
  }

  // Optional OC portrait references (V4.5 / V5 Character Reference / V3 Vibe Transfer)
  const rawPortraits = Array.isArray(ocPortraitDataUrls) && ocPortraitDataUrls.length
    ? ocPortraitDataUrls.filter(Boolean)
    : (ocPortraitDataUrl ? [ocPortraitDataUrl] : []);
  if (naiConfig.useCharRef && rawPortraits.length > 0) {
    const pureBase64List = rawPortraits.map((u) => (u.includes(',') ? u.split(',')[1] : u));
    const strength = Math.min(1, Math.max(0.1, Number(naiConfig.refStrength) || 0.6));
    if (supportsDirectorCharRef(model)) {
      parameters.director_reference_images = pureBase64List;
      parameters.director_reference_descriptions = pureBase64List.map(() => ({
        caption: { base_caption: 'character&style', char_captions: [] },
        legacy_uc: false,
      }));
      parameters.director_reference_information_extracted = pureBase64List.map(() => 1);
      parameters.director_reference_strength_values = pureBase64List.map(() => strength);
    } else if (!isV4Plus) {
      parameters.reference_image_multiple = pureBase64List;
      parameters.reference_information_extracted_multiple = pureBase64List.map(() => 1);
      parameters.reference_strength_multiple = pureBase64List.map(() => strength);
    }
  }

  const body = {
    input: finalPos,
    model,
    action: 'generate',
    parameters,
  };

  const headers = {
    'Content-Type': 'application/json',
    Accept: '*/*',
  };
  if (rawKey) {
    headers.Authorization = `Bearer ${rawKey}`;
  }

  const res = await smartHttpBinaryWithMeta({
    url: endpoint,
    method: 'POST',
    headers,
    body,
    timeoutMs: 120000,
  });

  const imageDataUrl = await parseNaiResponseToDataUrl(res.bytes, res.contentType);
  return {
    imageDataUrl,
    seed: finalSeed,
    model,
    width,
    height,
    steps,
    cfg: scale,
    positivePrompt: finalPos,
    negativePrompt: finalNeg,
  };
}

import { smartHttpBinary, bytesToDataUrl } from './native-bridge.js';
import { extractFirstImageFromZip } from './zip.js';

const NAI_ENDPOINT = 'https://image.novelai.net/ai/generate-image';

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

export function resolveNaiModelId(naiConfig = {}) {
  if (naiConfig.model === 'custom') {
    const custom = String(naiConfig.customModelId || '').trim();
    return custom || 'nai-diffusion-5-full';
  }
  return String(naiConfig.model || 'nai-diffusion-4-5-full').trim() || 'nai-diffusion-4-5-full';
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

export async function generateWithNAI({
  naiConfig,
  positivePrompt,
  negativePrompt,
  seed,
  ocPortraitDataUrl = '',
}) {
  const apiKey = (naiConfig.apiKey || '').trim();
  if (!apiKey) {
    throw new Error('请先在右上角「设置」中填写 NovelAI Persistent API Token');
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

  const qualitySuffix = naiConfig.qualityToggle
    ? (isV4Plus ? ', very aesthetic, masterpiece, no text' : ', best quality, amazing quality, very aesthetic, absurdres')
    : '';
  const finalPos = `${positivePrompt.trim()}${qualitySuffix}`;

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

  if (isV4Plus) {
    parameters.v4_prompt = {
      caption: {
        base_caption: finalPos,
        char_captions: [],
      },
      use_coords: false,
      use_order: true,
    };
    parameters.v4_negative_prompt = {
      caption: {
        base_caption: finalNeg,
        char_captions: [],
      },
    };
  }

  // Optional OC portrait reference (V4.5 / V5 Character Reference / V3 Vibe Transfer)
  if (naiConfig.useCharRef && ocPortraitDataUrl) {
    const pureBase64 = ocPortraitDataUrl.includes(',')
      ? ocPortraitDataUrl.split(',')[1]
      : ocPortraitDataUrl;
    const strength = Math.min(1, Math.max(0.1, Number(naiConfig.refStrength) || 0.6));
    if (supportsDirectorCharRef(model)) {
      parameters.director_reference_images = [pureBase64];
      parameters.director_reference_descriptions = [
        {
          caption: { base_caption: 'character&style', char_captions: [] },
          legacy_uc: false,
        },
      ];
      parameters.director_reference_information_extracted = [1];
      parameters.director_reference_strength_values = [strength];
    } else if (!isV4Plus) {
      parameters.reference_image_multiple = [pureBase64];
      parameters.reference_information_extracted_multiple = [1];
      parameters.reference_strength_multiple = [strength];
    }
  }

  const body = {
    input: finalPos,
    model,
    action: 'generate',
    parameters,
  };

  const zipBytes = await smartHttpBinary({
    url: NAI_ENDPOINT,
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      Accept: '*/*',
    },
    body,
    timeoutMs: 120000,
  });

  const extracted = await extractFirstImageFromZip(zipBytes);
  return {
    imageDataUrl: bytesToDataUrl(extracted.bytes, extracted.mime),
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

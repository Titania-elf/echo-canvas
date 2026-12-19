import { smartHttpJson } from './native-bridge.js';

/**
 * 视觉反推引擎（OpenAI 兼容接口）
 * 采用正面强化引导提示词：专注提炼构图、镜头、动作、神态、光影、氛围与环境细节，
 * 自动剥离原图人物的发色、瞳色、脸部与体态特征，使反推结果可直接与任意 OC 档案无缝融合。
 */
export async function reversePromptImage({ imageDataUrl, visionConfig, keepRefOutfit = false }) {
  const baseUrl = (visionConfig.baseUrl || '').trim().replace(/\/+$/, '');
  const apiKey = (visionConfig.apiKey || '').trim();
  const model = (visionConfig.model || 'gpt-4o-mini').trim();

  if (!baseUrl) {
    throw new Error('请先在右上角「设置」中填写视觉反推 API 地址');
  }
  if (!apiKey) {
    throw new Error('请先在右上角「设置」中填写视觉反推 API Key');
  }

  const endpoint = baseUrl.endsWith('/chat/completions')
    ? baseUrl
    : `${baseUrl}/chat/completions`;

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

  const payload = {
    model,
    temperature: 0.35,
    max_tokens: 900,
    messages: [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: [
          {
            type: 'text',
            text: '请分析这张参考图，按要求输出 JSON 格式的反推结果。',
          },
          {
            type: 'image_url',
            image_url: {
              url: imageDataUrl,
            },
          },
        ],
      },
    ],
  };

  const data = await smartHttpJson({
    url: endpoint,
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: payload,
    timeoutMs: 90000,
  });

  const rawContent = data?.choices?.[0]?.message?.content;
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

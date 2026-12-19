import { smartHttpJson, smartHttpBinary, bytesToDataUrl, isNativeAndroid } from './native-bridge.js';

const PIXIV_HEADERS = {
  Referer: 'https://www.pixiv.net/',
  'User-Agent': 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
  'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
};

// 外貌特征词过滤列表：用于在 Danbooru 一键提取纯场景/构图词时自动剥离原角色发色、瞳色与发型
const APPEARANCE_TAG_PATTERNS = [
  /_hair$/i,
  /_eyes$/i,
  /^hair_/i,
  /^long_hair$/i,
  /^short_hair$/i,
  /^medium_hair$/i,
  /^very_long_hair$/i,
  /^twintails$/i,
  /^ponytail$/i,
  /^braid$/i,
  /^bob_cut$/i,
  /^ahoge$/i,
  /^bangs$/i,
  /^blunt_bangs$/i,
  /^sidelocks$/i,
  /^heterochromia$/i,
  /^freckles$/i,
  /^mole/i,
  /^animal_ears$/i,
  /^cat_ears$/i,
  /^fox_ears$/i,
  /^elf$/i,
  /^pointy_ears$/i,
  /^breasts$/i,
  /_breasts$/i,
  /^flat_chest$/i,
  /^1girl$/i,
  /^1boy$/i,
  /^solo$/i,
  /^girl$/i,
  /^boy$/i,
  /^female$/i,
  /^male$/i,
];

/**
 * 从 Danbooru 通用标签中自动剥离角色外貌特征，保留构图、动作、光影、氛围与背景标签
 */
export function extractCleanSceneTags(rawGeneralTagString) {
  const tags = String(rawGeneralTagString || '')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const kept = tags.filter((tag) => !APPEARANCE_TAG_PATTERNS.some((re) => re.test(tag)));
  return kept.map((t) => t.replaceAll('_', ' ')).join(', ');
}

/**
 * 拉取 Danbooru 图集
 */
export async function fetchDanbooruPosts({
  query = '',
  rating = 'general',
  page = 1,
  limit = 20,
  sitesConfig = {},
}) {
  const tags = [];
  const trimmed = (query || '').trim();
  if (trimmed) {
    tags.push(trimmed);
  } else {
    tags.push('order:rank');
  }

  if (rating === 'general') {
    tags.push('rating:g');
  } else if (rating === 'sensitive') {
    tags.push('rating:g,s');
  }

  const params = new URLSearchParams({
    tags: tags.join(' '),
    page: String(page),
    limit: String(limit),
  });

  if (sitesConfig.danbooruUser && sitesConfig.danbooruKey) {
    params.set('login', sitesConfig.danbooruUser.trim());
    params.set('api_key', sitesConfig.danbooruKey.trim());
  }

  const url = `https://danbooru.donmai.us/posts.json?${params.toString()}`;
  const data = await smartHttpJson({
    url,
    method: 'GET',
    headers: { Accept: 'application/json' },
    timeoutMs: 20000,
  });

  if (!Array.isArray(data)) {
    throw new Error('Danbooru 返回数据异常，请稍后重试');
  }

  return data
    .filter((p) => p && (p.preview_file_url || p.large_file_url || p.file_url))
    .map((p) => {
      const thumb = p.preview_file_url || p.large_file_url || p.file_url;
      const full = p.large_file_url || p.file_url || thumb;
      return {
        source: 'danbooru',
        id: String(p.id),
        title: (p.tag_string_character || p.tag_string_copyright || `Danbooru #${p.id}`)
          .split(' ')[0]
          .replaceAll('_', ' '),
        artist: (p.tag_string_artist || '未知画师').split(' ')[0].replaceAll('_', ' '),
        width: p.image_width || 0,
        height: p.image_height || 0,
        score: p.score || 0,
        thumbUrl: thumb,
        fullUrl: full,
        generalTags: p.tag_string_general || '',
        cleanSceneTags: extractCleanSceneTags(p.tag_string_general || ''),
        allTagsDisplay: (p.tag_string_general || '').split(' ').slice(0, 18).map((t) => t.replaceAll('_', ' ')),
        pageUrl: `https://danbooru.donmai.us/posts/${p.id}`,
      };
    });
}

/**
 * 将 Pixiv i.pximg.net 链接转换为可加载的链接（网页预览时走反代域，安卓原生端走自带 Referer 拉取）
 */
export function resolvePixivImageUrl(pximgUrl, sitesConfig = {}) {
  if (!pximgUrl) return '';
  const mirror = (sitesConfig.pixivMirror || 'i.pixiv.re').trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
  if (!isNativeAndroid() && mirror) {
    return pximgUrl.replace('i.pximg.net', mirror);
  }
  return pximgUrl;
}

/**
 * 拉取图片并转为 DataURL（在安卓原生端自动附加 Pixiv Referer，彻底绕过 403）
 */
export async function fetchRemoteImageAsDataUrl(url, source = 'danbooru', sitesConfig = {}) {
  const headers = source === 'pixiv' ? { ...PIXIV_HEADERS } : {};
  const targetUrl = source === 'pixiv' && !isNativeAndroid()
    ? resolvePixivImageUrl(url, sitesConfig)
    : url;

  const bytes = await smartHttpBinary({
    url: targetUrl,
    method: 'GET',
    headers,
    timeoutMs: 30000,
  });

  const lower = targetUrl.toLowerCase();
  const mime = lower.endsWith('.jpg') || lower.endsWith('.jpeg')
    ? 'image/jpeg'
    : lower.endsWith('.webp')
      ? 'image/webp'
      : 'image/png';
  return bytesToDataUrl(bytes, mime);
}

function buildPixivHeaders(sitesConfig = {}) {
  const h = { ...PIXIV_HEADERS, Accept: 'application/json' };
  const cookie = (sitesConfig.pixivCookie || '').trim();
  if (cookie) {
    h.Cookie = cookie.includes('PHPSESSID=') ? cookie : `PHPSESSID=${cookie}`;
  }
  return h;
}

/**
 * 拉取 Pixiv (P站) 榜单 / 关键词搜索 / 指定 PID
 */
export async function fetchPixivArtworks({
  mode = 'daily',
  query = '',
  page = 1,
  sitesConfig = {},
}) {
  if (!isNativeAndroid() && !sitesConfig.pixivApiProxy) {
    throw new Error('Pixiv 官方接口在普通网页端会受浏览器跨域限制，请在已安装的安卓「回声绘境」APP 中直接浏览 P站，或在设置里填入自定义代理。');
  }

  const headers = buildPixivHeaders(sitesConfig);
  const apiBase = (sitesConfig.pixivApiProxy || 'https://www.pixiv.net').trim().replace(/\/+$/, '');

  // 模式 1：按作品 PID 精准查找
  const trimmed = (query || '').trim();
  const pidMatch = trimmed.match(/(?:artworks\/|^)(\d{5,12})$/);
  if (mode === 'pid' || pidMatch) {
    const pid = pidMatch ? pidMatch[1] : trimmed.replace(/\D/g, '');
    if (!pid) throw new Error('请输入有效的 P站作品 ID（纯数字）或作品链接');

    const res = await smartHttpJson({
      url: `${apiBase}/ajax/illust/${pid}`,
      method: 'GET',
      headers,
      timeoutMs: 20000,
    });
    const b = res?.body;
    if (!b || res?.error) {
      throw new Error(res?.message || '未找到该 P站作品，请检查 PID');
    }
    const tags = (b.tags?.tags || []).map((t) => t.translation?.en || t.tag).filter(Boolean);
    return [{
      source: 'pixiv',
      id: String(b.illustId || pid),
      title: b.illustTitle || `Pixiv #${pid}`,
      artist: b.userName || '未知画师',
      width: b.width || 0,
      height: b.height || 0,
      score: b.bookmarkCount || 0,
      thumbUrl: b.urls?.small || b.urls?.regular || b.urls?.original || '',
      fullUrl: b.urls?.regular || b.urls?.original || b.urls?.small || '',
      generalTags: tags.join(', '),
      cleanSceneTags: tags.join(', '),
      allTagsDisplay: tags.slice(0, 18),
      pageUrl: `https://www.pixiv.net/artworks/${pid}`,
    }];
  }

  // 模式 2：关键词搜索
  if (mode === 'search' && trimmed) {
    const encoded = encodeURIComponent(trimmed);
    const res = await smartHttpJson({
      url: `${apiBase}/ajax/search/artworks/${encoded}?word=${encoded}&order=date_d&mode=all&p=${page}&s_mode=s_tag&type=all`,
      method: 'GET',
      headers,
      timeoutMs: 20000,
    });
    const list = res?.body?.illustManga?.data || [];
    return list
      .filter((item) => item && item.id && item.url)
      .map((item) => {
        const tags = Array.isArray(item.tags) ? item.tags : [];
        return {
          source: 'pixiv',
          id: String(item.id),
          title: item.title || `Pixiv #${item.id}`,
          artist: item.userName || '未知画师',
          width: item.width || 0,
          height: item.height || 0,
          score: 0,
          thumbUrl: item.url,
          fullUrl: item.url.replace('/c/250x250_80_a2/', '/').replace('_square1200', '_master1200'),
          generalTags: tags.join(', '),
          cleanSceneTags: tags.join(', '),
          allTagsDisplay: tags.slice(0, 18),
          pageUrl: `https://www.pixiv.net/artworks/${item.id}`,
        };
      });
  }

  // 模式 3：日榜 / 周榜 / 月榜
  const rankMode = ['daily', 'weekly', 'monthly'].includes(mode) ? mode : 'daily';
  const res = await smartHttpJson({
    url: `${apiBase}/ranking.php?mode=${rankMode}&content=illust&p=${page}&format=json`,
    method: 'GET',
    headers,
    timeoutMs: 20000,
  });
  const contents = res?.contents || [];
  return contents.map((item) => {
    const tags = Array.isArray(item.tags) ? item.tags : [];
    const thumb = item.url || '';
    const regular = thumb.replace('/c/240x480/', '/').replace('_master1200', '_master1200');
    return {
      source: 'pixiv',
      id: String(item.illust_id),
      title: item.title || `Pixiv #${item.illust_id}`,
      artist: item.user_name || '未知画师',
      width: item.width || 0,
      height: item.height || 0,
      score: item.rank ? `#${item.rank}` : '',
      thumbUrl: thumb,
      fullUrl: regular || thumb,
      generalTags: tags.join(', '),
      cleanSceneTags: tags.join(', '),
      allTagsDisplay: tags.slice(0, 18),
      pageUrl: `https://www.pixiv.net/artworks/${item.illust_id}`,
    };
  });
}

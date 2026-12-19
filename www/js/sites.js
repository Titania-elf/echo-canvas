import { smartHttpJson, smartHttpBinary, smartHttpText, bytesToDataUrl, isNativeAndroid } from './native-bridge.js';

const PIXIV_HEADERS = {
  Referer: 'https://www.pixiv.net/',
  'User-Agent': 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
  'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
};

const APPEARANCE_TAG_PATTERNS = [
  /_hair$/i, /_eyes$/i, /^hair_/i, /^long_hair$/i, /^short_hair$/i, /^medium_hair$/i,
  /^very_long_hair$/i, /^twintails$/i, /^ponytail$/i, /^braid$/i, /^bob_cut$/i, /^ahoge$/i,
  /^bangs$/i, /^blunt_bangs$/i, /^sidelocks$/i, /^heterochromia$/i, /^freckles$/i, /^mole/i,
  /^animal_ears$/i, /^cat_ears$/i, /^fox_ears$/i, /^elf$/i, /^pointy_ears$/i, /^breasts$/i,
  /_breasts$/i, /^flat_chest$/i, /^1girl$/i, /^1boy$/i, /^solo$/i, /^girl$/i, /^boy$/i,
  /^female$/i, /^male$/i,
];

const COMIC_META_RE = /(?:^|\s)(?:comic|4koma|2koma|3koma|manga|speech_bubble|animated|ugoira|animated_gif|web_address|translation_request)(?:\s|$)/i;

export function extractCleanSceneTags(rawGeneralTagString) {
  const tags = String(rawGeneralTagString || '').split(/\s+/).map((t) => t.trim()).filter(Boolean);
  const kept = tags.filter((tag) => !APPEARANCE_TAG_PATTERNS.some((re) => re.test(tag)));
  return kept.map((t) => t.replaceAll('_', ' ')).join(', ');
}

function matchesOrientation(width, height, orientation) {
  if (!orientation || orientation === 'all') return true;
  if (!width || !height) return true;
  const ratio = width / height;
  if (orientation === 'portrait') return ratio < 0.92;
  if (orientation === 'landscape') return ratio > 1.08;
  if (orientation === 'square') return ratio >= 0.92 && ratio <= 1.08;
  return true;
}

export async function fetchDanbooruPosts({
  query = '',
  sort = 'rank',
  rating = 'general',
  orientation = 'all',
  minScore = 0,
  excludeComic = false,
  page = 1,
  limit = 24,
  sitesConfig = {},
}) {
  const userTokens = String(query || '').trim().split(/\s+/).filter(Boolean);
  const ratingTag = rating === 'general' ? 'rating:g' : rating === 'sensitive' ? 'rating:g,s' : '';
  const sortTagMap = { rank: 'order:rank', newest: '', score: 'order:score', favcount: 'order:favcount', random: 'order:random' };
  const orderTag = sortTagMap[sort] ?? 'order:rank';

  const serverTags = [...userTokens];
  if (orderTag && !serverTags.some((t) => /^order:/i.test(t)) && serverTags.length < 2) serverTags.push(orderTag);
  if (ratingTag && !serverTags.some((t) => /^rating:/i.test(t)) && serverTags.length < 2) serverTags.push(ratingTag);

  const hasClientFilter = orientation !== 'all' || minScore > 0 || excludeComic || serverTags.length >= 2;
  const params = new URLSearchParams({
    tags: serverTags.join(' '),
    page: String(page),
    limit: String(hasClientFilter ? Math.max(limit, 48) : limit),
  });
  if (sitesConfig.danbooruUser && sitesConfig.danbooruKey) {
    params.set('login', sitesConfig.danbooruUser.trim());
    params.set('api_key', sitesConfig.danbooruKey.trim());
  }

  const data = await smartHttpJson({
    url: `https://danbooru.donmai.us/posts.json?${params.toString()}`,
    method: 'GET',
    headers: { Accept: 'application/json' },
    timeoutMs: 20000,
  });
  if (!Array.isArray(data)) throw new Error(data?.message || 'Danbooru 返回数据异常，请稍后重试');

  const items = data
    .filter((p) => p && (p.preview_file_url || p.large_file_url || p.file_url))
    .filter((p) => {
      if (rating === 'general' && p.rating && p.rating !== 'g') return false;
      if (rating === 'sensitive' && p.rating && p.rating !== 'g' && p.rating !== 's') return false;
      if (!matchesOrientation(p.image_width, p.image_height, orientation)) return false;
      if (minScore > 0 && Math.max(Number(p.score || 0), Number(p.fav_count || 0)) < minScore) return false;
      if (excludeComic && COMIC_META_RE.test(`${p.tag_string_meta || ''} ${p.tag_string_general || ''}`)) return false;
      return true;
    })
    .map((p) => {
      const thumb = p.large_file_url || p.preview_file_url || p.file_url;
      const full = p.large_file_url || p.file_url || thumb;
      return {
        source: 'danbooru',
        id: String(p.id),
        title: (p.tag_string_character || p.tag_string_copyright || `Danbooru #${p.id}`).split(' ')[0].replaceAll('_', ' '),
        artist: (p.tag_string_artist || '未知画师').split(' ')[0].replaceAll('_', ' '),
        width: p.image_width || 0,
        height: p.image_height || 0,
        score: Number(p.score || 0),
        favCount: Number(p.fav_count || 0),
        pageCount: 1,
        thumbUrl: thumb,
        fullUrl: full,
        generalTags: p.tag_string_general || '',
        cleanSceneTags: extractCleanSceneTags(p.tag_string_general || ''),
        allTagsDisplay: (p.tag_string_general || '').split(' ').filter(Boolean).slice(0, 18).map((t) => t.replaceAll('_', ' ')),
        pageUrl: `https://danbooru.donmai.us/posts/${p.id}`,
      };
    });

  if (userTokens.length >= 2) {
    if (sort === 'score') items.sort((a, b) => b.score - a.score);
    else if (sort === 'favcount') items.sort((a, b) => b.favCount - a.favCount);
    else if (sort === 'random') items.sort(() => Math.random() - 0.5);
  }
  return items;
}
export function resolvePixivImageUrl(pximgUrl, sitesConfig = {}) {
  if (!pximgUrl) return '';
  const mirror = (sitesConfig.pixivMirror || 'i.pixiv.re').trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
  if (!isNativeAndroid() && mirror) return pximgUrl.replace('i.pximg.net', mirror);
  return pximgUrl;
}

export async function fetchRemoteImageAsDataUrl(url, source = 'danbooru', sitesConfig = {}) {
  const headers = source === 'pixiv' ? { ...PIXIV_HEADERS } : {};
  const targetUrl = source === 'pixiv' && !isNativeAndroid() ? resolvePixivImageUrl(url, sitesConfig) : url;
  let bytes;
  let finalUrl = targetUrl;
  try {
    bytes = await smartHttpBinary({ url: targetUrl, method: 'GET', headers, timeoutMs: 30000 });
  } catch (err) {
    if (source === 'pinterest' && targetUrl.includes('/originals/')) {
      finalUrl = targetUrl.replace('/originals/', '/736x/');
      bytes = await smartHttpBinary({ url: finalUrl, method: 'GET', headers, timeoutMs: 30000 });
    } else {
      throw err;
    }
  }
  const lower = finalUrl.toLowerCase();
  const mime = lower.endsWith('.jpg') || lower.endsWith('.jpeg') ? 'image/jpeg' : lower.endsWith('.webp') ? 'image/webp' : 'image/png';
  return bytesToDataUrl(bytes, mime);
}

function buildPixivHeaders(sitesConfig = {}) {
  const h = { ...PIXIV_HEADERS, Accept: 'application/json' };
  const cookie = (sitesConfig.pixivCookie || '').trim();
  if (cookie) h.Cookie = cookie.includes('PHPSESSID=') ? cookie : `PHPSESSID=${cookie}`;
  return h;
}

export function extractPixivPid(query) {
  const trimmed = String(query || '').trim();
  const m = trimmed.match(/(?:artworks\/|^)(\d{5,12})(?:[?#\/].*)?$/);
  return m ? m[1] : '';
}

export async function fetchPixivArtworks({
  rankMode = 'daily',
  searchSort = 'date_d',
  rating = 'general',
  orientation = 'all',
  minScore = 0,
  excludeComic = false,
  query = '',
  page = 1,
  sitesConfig = {},
}) {
  if (!isNativeAndroid() && !sitesConfig.pixivApiProxy) {
    throw new Error('Pixiv 官方接口在普通网页端会受浏览器跨域限制，请在安卓「回声绘境」APP 中直接浏览 P站，或在配置中填入自定义代理。');
  }
  const headers = buildPixivHeaders(sitesConfig);
  const apiBase = (sitesConfig.pixivApiProxy || 'https://www.pixiv.net').trim().replace(/\/+$/, '');
  const trimmed = String(query || '').trim();

  const pid = extractPixivPid(trimmed);
  if (pid) {
    const res = await smartHttpJson({ url: `${apiBase}/ajax/illust/${pid}`, method: 'GET', headers, timeoutMs: 20000 });
    const b = res?.body;
    if (!b || res?.error) throw new Error(res?.message || '未找到该 P站作品，请检查 PID');
    const tags = (b.tags?.tags || []).map((t) => t.translation?.en || t.tag).filter(Boolean);
    return [{
      source: 'pixiv',
      id: String(b.illustId || pid),
      title: b.illustTitle || `Pixiv #${pid}`,
      artist: b.userName || '未知画师',
      width: b.width || 0,
      height: b.height || 0,
      score: Number(b.bookmarkCount || 0),
      rankLabel: '',
      pageCount: Number(b.pageCount || 1),
      thumbUrl: b.urls?.small || b.urls?.regular || b.urls?.original || '',
      fullUrl: b.urls?.regular || b.urls?.original || b.urls?.small || '',
      generalTags: tags.join(', '),
      cleanSceneTags: tags.join(', '),
      allTagsDisplay: tags.slice(0, 18),
      pageUrl: `https://www.pixiv.net/artworks/${pid}`,
    }];
  }

  if (trimmed) {
    const encoded = encodeURIComponent(trimmed);
    const pMode = rating === 'general' ? 'safe' : rating === 'r18' ? 'r18' : 'all';
    const orderParam = searchSort === 'popular_d' ? 'popular_d' : 'date_d';
    const typeParam = excludeComic ? 'illust' : 'all';
    const res = await smartHttpJson({
      url: `${apiBase}/ajax/search/artworks/${encoded}?word=${encoded}&order=${orderParam}&mode=${pMode}&p=${page}&s_mode=s_tag&type=${typeParam}`,
      method: 'GET',
      headers,
      timeoutMs: 20000,
    });
    const list = res?.body?.illustManga?.data || res?.body?.illust?.data || [];
    return list
      .filter((item) => item && item.id && item.url)
      .filter((item) => {
        if (!matchesOrientation(item.width, item.height, orientation)) return false;
        if (excludeComic && (item.illustType === 1 || item.illustType === 2)) return false;
        return true;
      })
      .map((item) => {
        const tags = Array.isArray(item.tags) ? item.tags : [];
        return {
          source: 'pixiv',
          id: String(item.id),
          title: item.title || `Pixiv #${item.id}`,
          artist: item.userName || '未知画师',
          width: item.width || 0,
          height: item.height || 0,
          score: Number(item.bookmarkCount || 0),
          rankLabel: '',
          pageCount: Number(item.pageCount || 1),
          thumbUrl: item.url,
          fullUrl: item.url.replace('/c/250x250_80_a2/', '/').replace('_square1200', '_master1200'),
          generalTags: tags.join(', '),
          cleanSceneTags: tags.join(', '),
          allTagsDisplay: tags.slice(0, 18),
          pageUrl: `https://www.pixiv.net/artworks/${item.id}`,
        };
      });
  }

  const baseMode = ['daily', 'weekly', 'monthly', 'rookie'].includes(rankMode) ? rankMode : 'daily';
  const effectiveMode = rating === 'r18' && (baseMode === 'daily' || baseMode === 'weekly') ? `${baseMode}_r18` : baseMode;
  const res = await smartHttpJson({
    url: `${apiBase}/ranking.php?mode=${effectiveMode}&content=illust&p=${page}&format=json`,
    method: 'GET',
    headers,
    timeoutMs: 20000,
  });
  const contents = res?.contents || [];
  return contents
    .filter((item) => {
      if (!item || !item.illust_id) return false;
      if (!matchesOrientation(item.width, item.height, orientation)) return false;
      if (excludeComic && (String(item.illust_type) === '1' || String(item.illust_type) === '2')) return false;
      if (minScore > 0 && item.rating_count && Number(item.rating_count) < minScore) return false;
      return true;
    })
    .map((item) => {
      const tags = Array.isArray(item.tags) ? item.tags : [];
      const thumb = item.url || '';
      const regular = thumb.replace('/c/240x480/', '/');
      return {
        source: 'pixiv',
        id: String(item.illust_id),
        title: item.title || `Pixiv #${item.illust_id}`,
        artist: item.user_name || '未知画师',
        width: item.width || 0,
        height: item.height || 0,
        score: Number(item.rating_count || 0),
        rankLabel: item.rank ? `#${item.rank}` : '',
        pageCount: Number(item.illust_page_count || 1),
        thumbUrl: thumb,
        fullUrl: regular || thumb,
        generalTags: tags.join(', '),
        cleanSceneTags: tags.join(', '),
        allTagsDisplay: tags.slice(0, 18),
        pageUrl: `https://www.pixiv.net/artworks/${item.illust_id}`,
      };
    });
}


/* ==================== Pinterest 公开画板与单图链接解析 ==================== */
const PINTEREST_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
  'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
};

export function normalizePinterestBoardInput(raw, customName = '') {
  const s = String(raw || '').trim();
  if (!s) return null;

  let user = '';
  let board = '';
  const urlMatch = s.match(/https?:\/\/(?:[a-z0-9-]+\.)?pinterest\.[a-z.]+\/([^/?#\s]+)(?:\/([^/?#\s]+))?/i);
  if (urlMatch) {
    user = decodeURIComponent(urlMatch[1] || '').replace(/^@/, '');
    board = decodeURIComponent(urlMatch[2] || '').replace(/\.rss$/i, '');
    if (['pin', 'search', 'ideas', 'today', 'explore', '_'].includes(user.toLowerCase())) return null;
    if (board && ['_saved', '_created', 'pins', 'boards', 'feed'].includes(board.toLowerCase())) board = '';
  } else {
    const cleaned = s.replace(/^@/, '').replace(/\.rss$/i, '').replace(/^\/+|\/+$/g, '');
    const parts = cleaned.split('/').filter(Boolean);
    if (!parts.length || parts.length > 2) return null;
    if (!/^[a-zA-Z0-9_.-]+$/.test(parts[0])) return null;
    user = parts[0];
    board = parts[1] || '';
  }

  if (!user) return null;
  const slug = board ? `${user}/${board}` : user;
  const rssUrl = board
    ? `https://www.pinterest.com/${encodeURIComponent(user)}/${encodeURIComponent(board)}.rss`
    : `https://www.pinterest.com/${encodeURIComponent(user)}/feed.rss`;
  const pageUrl = board
    ? `https://www.pinterest.com/${encodeURIComponent(user)}/${encodeURIComponent(board)}/`
    : `https://www.pinterest.com/${encodeURIComponent(user)}/`;
  const defaultLabel = board ? `${user} / ${board.replaceAll('-', ' ')}` : `@${user}`;

  return {
    id: `pinb_${slug.toLowerCase()}`,
    label: (customName || '').trim() || defaultLabel,
    user,
    board,
    rssUrl,
    pageUrl,
  };
}

function upgradePinterestImageUrl(url, size = '736x') {
  if (!url) return '';
  return String(url).replace(/\/(?:236x|474x|564x|736x|originals)\//, `/${size}/`);
}

function parsePinterestRssXml(xmlText, boardInfo) {
  const items = [];
  const doc = new DOMParser().parseFromString(String(xmlText || ''), 'text/xml');
  const nodes = Array.from(doc.querySelectorAll('item'));

  for (const node of nodes) {
    const title = (node.querySelector('title')?.textContent || '').trim();
    const link = (node.querySelector('link')?.textContent || '').trim();
    const guid = (node.querySelector('guid')?.textContent || link).trim();
    const desc = (node.querySelector('description')?.textContent || '').trim();
    const imgMatch = desc.match(/src=["']([^"']*pinimg\.com[^"']+)["']/i);
    if (!imgMatch || !imgMatch[1]) continue;

    const rawImg = imgMatch[1].replace(/&amp;/g, '&');
    const pinIdMatch = (link || guid).match(/\/pin\/(\d+)/);
    const id = pinIdMatch ? pinIdMatch[1] : `p_${Math.abs(rawImg.split('').reduce((a, c) => ((a << 5) - a + c.charCodeAt(0)) | 0, 0))}`;
    const plainDesc = desc.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

    items.push({
      source: 'pinterest',
      id: String(id),
      title: title || plainDesc.slice(0, 48) || `Pinterest #${id}`,
      artist: boardInfo.label,
      boardId: boardInfo.id,
      boardLabel: boardInfo.label,
      width: 0,
      height: 0,
      score: 0,
      favCount: 0,
      pageCount: 1,
      thumbUrl: upgradePinterestImageUrl(rawImg, '736x'),
      fullUrl: upgradePinterestImageUrl(rawImg, 'originals'),
      fallbackUrl: upgradePinterestImageUrl(rawImg, '736x'),
      generalTags: plainDesc,
      cleanSceneTags: '',
      allTagsDisplay: [],
      pageUrl: link || boardInfo.pageUrl,
    });
  }
  return items;
}

export async function fetchPinterestBoardPins({ boards = [], activeBoardId = 'all', query = '' }) {
  const list = Array.isArray(boards) ? boards : [];
  if (!list.length) return [];

  if (!isNativeAndroid()) {
    throw new Error('Pinterest 画板在普通网页预览中受浏览器跨域限制，在安卓「回声绘境」APP 内可直接原生加载瀑布流。');
  }

  const targets = activeBoardId && activeBoardId !== 'all'
    ? list.filter((b) => b.id === activeBoardId)
    : list;

  const settled = await Promise.allSettled(
    targets.map(async (b) => {
      const xml = await smartHttpText({ url: b.rssUrl, headers: PINTEREST_HEADERS, timeoutMs: 20000 });
      return parsePinterestRssXml(xml, b);
    })
  );

  const seen = new Set();
  const merged = [];
  let succeeded = 0;
  for (const r of settled) {
    if (r.status === 'fulfilled') {
      succeeded += 1;
      for (const item of r.value) {
        if (!seen.has(item.id)) {
          seen.add(item.id);
          merged.push(item);
        }
      }
    }
  }
  if (succeeded === 0) {
    throw new Error('画板加载失败，请检查网络连接以及该画板是否为公开状态');
  }

  const q = String(query || '').trim().toLowerCase();
  if (!q) return merged;
  return merged.filter((it) =>
    `${it.title} ${it.generalTags} ${it.boardLabel}`.toLowerCase().includes(q)
  );
}

export function extractPinterestPinUrl(text) {
  const m = String(text || '').match(/https?:\/\/(?:pin\.it\/[^\s]+|(?:[a-z0-9-]+\.)?pinterest\.[a-z.]+\/pin\/[^\s]+)/i);
  return m ? m[0].replace(/[),.;!?]+$/, '') : '';
}

export async function resolvePinterestPinImage(pinUrl) {
  const html = await smartHttpText({ url: pinUrl, headers: PINTEREST_HEADERS, timeoutMs: 20000 });
  const ogMatch = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)
    || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i)
    || html.match(/https:\/\/i\.pinimg\.com\/(?:originals|736x|564x)\/[^\s"'<>]+?\.(?:jpg|jpeg|png|webp)/i);
  if (!ogMatch) throw new Error('未能从该 Pinterest 链接解析到图片');
  const rawUrl = (ogMatch[1] || ogMatch[0]).replace(/&amp;/g, '&');
  const bestUrl = upgradePinterestImageUrl(rawUrl, 'originals');
  const dataUrl = await fetchRemoteImageAsDataUrl(bestUrl, 'pinterest');
  return { dataUrl, imageUrl: bestUrl };
}

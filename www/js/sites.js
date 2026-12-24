import { smartHttpJson, smartHttpBinary, smartHttpText, smartHttpPage, bytesToDataUrl, isNativeAndroid } from './native-bridge.js';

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

export function extractFullDanbooruTags(post) {
  const parts = [
    post?.tag_string_character || '',
    post?.tag_string_copyright || '',
    post?.tag_string_general || '',
  ];
  const seen = new Set();
  const out = [];
  for (const part of parts) {
    for (const raw of String(part).split(/\s+/)) {
      const t = raw.trim();
      if (!t || seen.has(t)) continue;
      seen.add(t);
      out.push(t.replaceAll('_', ' '));
    }
  }
  return out.join(', ');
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
        fullPromptTags: extractFullDanbooruTags(p),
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

export function extractPinterestShortUrl(text) {
  const m = String(text || '').match(/https?:\/\/(?:www\.)?pin\.it\/[^\s]+/i);
  return m ? m[0].replace(/[),.;!?]+$/, '') : '';
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
}

function extractBoardTitleFromHtml(html) {
  const ogTitle = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)
    || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i)
    || html.match(/<title[^>]*>([^<]+)<\/title>/i);
  if (!ogTitle || !ogTitle[1]) return '';
  let title = decodeHtmlEntities(ogTitle[1]);
  title = title.replace(/\s*[|·\-–—]\s*Pinterest.*$/i, '').replace(/\s+on\s+Pinterest$/i, '').trim();
  if (!title || /^pinterest$/i.test(title)) return '';
  return title.slice(0, 40);
}

export function normalizePinterestBoardInput(raw, customName = '') {
  const s = String(raw || '').trim();
  if (!s) return null;

  let user = '';
  let board = '';
  const urlMatch = s.match(/https?:\/\/(?:[a-z0-9-]+\.)?pinterest\.[a-z.]+\/([^/?#\s]+)(?:\/([^/?#\s]+))?/i);
  if (urlMatch) {
    try { user = decodeURIComponent(urlMatch[1] || ''); } catch { user = urlMatch[1] || ''; }
    try { board = decodeURIComponent(urlMatch[2] || ''); } catch { board = urlMatch[2] || ''; }
    user = user.replace(/^@/, '');
    board = board.replace(/\.rss$/i, '');
    if (['pin', 'search', 'ideas', 'today', 'explore', '_', 'business', 'settings'].includes(user.toLowerCase())) return null;
    if (board && ['_saved', '_created', 'pins', 'boards', 'feed', '_tools'].includes(board.toLowerCase())) board = '';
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

export async function resolvePinterestBoardInput(raw, customName = '') {
  const direct = normalizePinterestBoardInput(raw, customName);
  if (direct) return { ok: true, board: direct };

  const shortUrl = extractPinterestShortUrl(raw);
  if (!shortUrl) {
    return { ok: false, error: '请输入有效的 Pinterest 公开画板链接、pin.it 短链或 用户名/画板名' };
  }
  if (!isNativeAndroid()) {
    return { ok: false, error: 'pin.it 短链需在安卓 APP 内自动展开；网页预览请粘贴完整画板链接' };
  }

  try {
    const page = await smartHttpPage({ url: shortUrl, headers: PINTEREST_HEADERS, timeoutMs: 20000 });
    const html = String(page.text || '');
    const candidates = [];
    if (page.url) candidates.push(page.url);
    const canon = html.match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i)
      || html.match(/<link[^>]+href=["']([^"']+)["'][^>]+rel=["']canonical["']/i);
    if (canon?.[1]) candidates.push(decodeHtmlEntities(canon[1]));
    const ogUrl = html.match(/<meta[^>]+property=["']og:url["'][^>]+content=["']([^"']+)["']/i)
      || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:url["']/i);
    if (ogUrl?.[1]) candidates.push(decodeHtmlEntities(ogUrl[1]));

    for (const c of candidates) {
      if (/pinterest\.[a-z.]+\/pin\/\d+/i.test(c)) {
        return { ok: false, isSinglePin: true, pinUrl: c, error: '这条短链指向单张图片而不是画板，请到画板页面点分享复制画板链接' };
      }
    }
    const pageTitle = extractBoardTitleFromHtml(html);
    for (const c of candidates) {
      const parsed = normalizePinterestBoardInput(c, customName || pageTitle);
      if (parsed) return { ok: true, board: parsed, resolvedUrl: c };
    }
    return { ok: false, error: '未能从该短链识别出公开画板，请确认画板已公开或粘贴完整链接' };
  } catch (err) {
    return { ok: false, error: `展开短链失败：${err?.message || '请检查网络后重试'}` };
  }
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
  if (!list.length) return { items: [], failedBoards: [], emptyBoards: [] };

  if (!isNativeAndroid()) {
    throw new Error('Pinterest 画板在普通网页预览中受浏览器跨域限制，在安卓「回声绘境」APP 内可直接原生加载瀑布流。');
  }

  const targets = activeBoardId && activeBoardId !== 'all'
    ? list.filter((b) => b.id === activeBoardId)
    : list;

  const settled = await Promise.allSettled(
    targets.map(async (b) => {
      const xml = await smartHttpText({ url: b.rssUrl, headers: PINTEREST_HEADERS, timeoutMs: 20000 });
      return { board: b, items: parsePinterestRssXml(xml, b) };
    })
  );

  const buckets = [];
  const failedBoards = [];
  const emptyBoards = [];
  let succeeded = 0;

  settled.forEach((r, idx) => {
    const board = targets[idx];
    if (r.status === 'fulfilled') {
      succeeded += 1;
      const arr = r.value.items || [];
      if (arr.length) buckets.push(arr);
      else emptyBoards.push(board);
    } else {
      failedBoards.push(board);
    }
  });

  if (succeeded === 0) {
    const names = failedBoards.map((b) => b.label).join('、');
    throw new Error(`画板加载失败${names ? `（${names}）` : ''}，请检查网络连接以及该画板是否为公开状态`);
  }

  const seen = new Set();
  const merged = [];
  const maxLen = buckets.reduce((m, arr) => Math.max(m, arr.length), 0);
  for (let i = 0; i < maxLen; i += 1) {
    for (const bucket of buckets) {
      const item = bucket[i];
      if (item && !seen.has(item.id)) {
        seen.add(item.id);
        merged.push(item);
      }
    }
  }

  const q = String(query || '').trim().toLowerCase();
  const filtered = !q
    ? merged
    : merged.filter((it) => `${it.title} ${it.generalTags} ${it.boardLabel}`.toLowerCase().includes(q));

  return { items: filtered, failedBoards, emptyBoards };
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


/* ==================== Civitai LoRA 浏览接口 ==================== */
const CIVITAI_API_BASE = 'https://civitai.com/api/v1';

function isCivitaiVideoUrl(url = '', type = '') {
  if (String(type || '').toLowerCase() === 'video') return true;
  return /\.(mp4|webm|mov)(?:[?#]|$)/i.test(String(url || ''));
}

function normalizeCivitaiImageUrl(url = '', width = 450) {
  const raw = String(url || '').trim();
  if (!raw) return '';
  if (isCivitaiVideoUrl(raw)) return raw;
  // Civitai CDN supports /width=NNN/ resize parameter for fast mobile browsing
  if (/image\.civitai\.com\//i.test(raw) && !/\/width=\d+/i.test(raw)) {
    return raw.replace(/\/(original=true|[^/]+)$/i, `/width=${width}/$1`);
  }
  return raw;
}

function normalizeCivitaiVersion(ver) {
  const rawImgs = Array.isArray(ver?.images) ? ver.images : [];
  const staticImgs = [];
  const allMedia = [];
  for (const img of rawImgs) {
    const url = String(img?.url || '').trim();
    if (!url) continue;
    const isVideo = isCivitaiVideoUrl(url, img?.type);
    const rawMeta = img?.meta && typeof img.meta === 'object' ? img.meta : null;
    const entry = {
      url,
      thumbUrl: isVideo ? url : normalizeCivitaiImageUrl(url, 450),
      fullUrl: url,
      width: Number(img?.width || 0),
      height: Number(img?.height || 0),
      isVideo,
      nsfwLevel: Number(img?.nsfwLevel || 0),
      meta: rawMeta ? {
        prompt: String(rawMeta.prompt || '').trim(),
        negativePrompt: String(rawMeta.negativePrompt || '').trim(),
        steps: rawMeta.steps ?? '',
        cfgScale: rawMeta.cfgScale ?? '',
        sampler: String(rawMeta.sampler || '').trim(),
        seed: rawMeta.seed ?? '',
        modelName: String(rawMeta.Model || rawMeta.model || '').trim(),
      } : null,
    };
    allMedia.push(entry);
    if (!isVideo) staticImgs.push(entry);
  }
  const files = Array.isArray(ver?.files) ? ver.files : [];
  const primaryFile = files.find((f) => f?.primary) || files[0] || null;
  const trainedWords = Array.isArray(ver?.trainedWords)
    ? ver.trainedWords.map((w) => String(w || '').trim()).filter(Boolean)
    : [];
  return {
    id: Number(ver?.id || 0),
    name: String(ver?.name || '默认版本').trim(),
    baseModel: String(ver?.baseModel || '').trim(),
    trainedWords,
    fileName: String(primaryFile?.name || '').trim(),
    fileSizeKB: Number(primaryFile?.sizeKB || 0),
    downloadUrl: String(ver?.downloadUrl || primaryFile?.downloadUrl || '').trim(),
    publishedAt: String(ver?.publishedAt || ver?.createdAt || '').trim(),
    images: staticImgs.length ? staticImgs : allMedia,
  };
}

function normalizeCivitaiModel(model) {
  const rawVersions = Array.isArray(model?.modelVersions) ? model.modelVersions : [];
  const versions = rawVersions.map(normalizeCivitaiVersion).filter((v) => v.id > 0);
  const firstVer = versions[0] || null;
  const cover = firstVer?.images?.find((i) => !i.isVideo) || firstVer?.images?.[0] || null;
  const downloadCount = Number(model?.stats?.downloadCount || 0);
  const thumbsUp = Number(model?.stats?.thumbsUpCount || model?.stats?.favoriteCount || 0);
  const modelId = Number(model?.id || 0);
  return {
    source: 'civitai',
    modelType: String(model?.type || 'LORA'),
    id: String(modelId),
    modelId,
    versionId: firstVer?.id || 0,
    title: String(model?.name || `LoRA #${modelId}`).trim(),
    artist: String(model?.creator?.username || '未知作者').trim(),
    baseModel: firstVer?.baseModel || '',
    nsfw: Boolean(model?.nsfw),
    downloadCount,
    score: thumbsUp,
    thumbUrl: cover?.thumbUrl || '',
    fullUrl: cover?.fullUrl || cover?.thumbUrl || '',
    isVideoCover: Boolean(cover?.isVideo),
    width: cover?.width || 768,
    height: cover?.height || 1024,
    tags: Array.isArray(model?.tags) ? model.tags : [],
    allTagsDisplay: firstVer?.trainedWords || [],
    versions,
    modelUrl: modelId ? `https://civitai.com/models/${modelId}` : '',
  };
}

export function extractCivitaiModelId(input) {
  const raw = String(input || '').trim();
  if (!raw) return null;
  if (/^\d{3,10}$/.test(raw)) return Number(raw);
  const m = raw.match(/civitai\.(?:com|red)\/models\/(\d+)/i);
  return m ? Number(m[1]) : null;
}

export const CIVITAI_DEFAULT_BASE_MODELS = ['Anima', 'Krea 2', 'MOSS Image'];

export async function fetchCivitaiModels({
  query = '',
  sort = 'Highest Rated',
  period = 'Month',
  baseModel = 'all',
  modelType = 'lora',
  tag = '',
  nsfw = false,
  page = 1,
  cursor = '',
  limit = 20,
  sitesConfig = {},
} = {}) {
  const headers = { Accept: 'application/json' };
  const apiKey = String(sitesConfig?.civitaiApiKey || '').trim();
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const directId = extractCivitaiModelId(query);
  if (directId) {
    const model = await smartHttpJson({
      url: `${CIVITAI_API_BASE}/models/${directId}`,
      method: 'GET',
      headers,
      timeoutMs: 20000,
    });
    if (!model || !model.id) return { items: [], nextCursor: '', hasMore: false };
    return { items: [normalizeCivitaiModel(model)], nextCursor: '', hasMore: false };
  }

  const params = new URLSearchParams();
  if (modelType === 'checkpoint') {
    params.append('types', 'Checkpoint');
  } else if (modelType === 'all') {
    params.append('types', 'LORA');
    params.append('types', 'LoCon');
    params.append('types', 'DoRA');
    params.append('types', 'Checkpoint');
  } else {
    params.append('types', 'LORA');
    params.append('types', 'LoCon');
    params.append('types', 'DoRA');
  }
  const cleanTag = String(tag || '').trim();
  const cleanQuery = String(query || '').trim();

  params.set('limit', String(limit));
  params.set('sort', sort || 'Highest Rated');
  // Civitai 关键词搜索接口在传入 Month/Week/Year 时间范围时会返回空结果，搜索时必须用 AllTime
  if (cleanQuery) {
    params.set('period', 'AllTime');
  } else if (period) {
    params.set('period', period);
  }
  params.set('nsfw', nsfw ? 'true' : 'false');

  if (baseModel && baseModel !== 'all') {
    params.append('baseModels', baseModel);
  } else {
    for (const bm of CIVITAI_DEFAULT_BASE_MODELS) {
      params.append('baseModels', bm);
    }
  }
  if (cleanTag) {
    params.set('tag', cleanTag);
  }
  if (cleanQuery) {
    params.set('query', cleanQuery);
    if (page > 1) params.set('page', String(page));
  } else if (cursor) {
    params.set('cursor', String(cursor));
  }

  let data = await smartHttpJson({
    url: `${CIVITAI_API_BASE}/models?${params.toString()}`,
    method: 'GET',
    headers,
    timeoutMs: 25000,
  });

  let rawItems = Array.isArray(data?.items) ? data.items : [];

  // 若关键词搜标题无结果且未指定用途标签，自动按同名标签兜底搜一次
  if (!rawItems.length && cleanQuery && !cleanTag && page === 1) {
    const tagParams = new URLSearchParams(params);
    tagParams.delete('query');
    tagParams.delete('page');
    tagParams.set('tag', cleanQuery.toLowerCase());
    data = await smartHttpJson({
      url: `${CIVITAI_API_BASE}/models?${tagParams.toString()}`,
      method: 'GET',
      headers,
      timeoutMs: 25000,
    });
    rawItems = Array.isArray(data?.items) ? data.items : [];
  }
  const items = rawItems.map(normalizeCivitaiModel).filter((it) => it.modelId > 0 && it.thumbUrl);
  const nextCursor = String(data?.metadata?.nextCursor || '');
  const hasMore = cleanQuery
    ? Boolean(data?.metadata?.nextPage) || rawItems.length >= limit
    : Boolean(nextCursor);
  return { items, nextCursor, hasMore };
}

export async function fetchCivitaiImages({
  sort = 'Most Reactions',
  period = 'Month',
  nsfw = false,
  modelId = '',
  modelVersionId = '',
  cursor = '',
  limit = 24,
  sitesConfig = {},
} = {}) {
  const headers = { Accept: 'application/json' };
  const apiKey = String(sitesConfig?.civitaiApiKey || '').trim();
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const params = new URLSearchParams();
  params.set('limit', String(limit));
  params.set('sort', sort || 'Most Reactions');
  if (period) params.set('period', period);
  params.set('nsfw', nsfw ? 'X' : 'None');
  const cleanMid = extractCivitaiModelId(modelId);
  if (cleanMid) params.set('modelId', String(cleanMid));
  if (modelVersionId) params.set('modelVersionId', String(modelVersionId));
  if (cursor) params.set('cursor', String(cursor));

  const data = await smartHttpJson({
    url: `${CIVITAI_API_BASE}/images?${params.toString()}`,
    method: 'GET',
    headers,
    timeoutMs: 25000,
  });

  const rawItems = Array.isArray(data?.items) ? data.items : [];
  const items = rawItems
    .filter((it) => it?.url && !isCivitaiVideoUrl(it.url, it.type))
    .map((it) => {
      const rawMeta = it?.meta && typeof it.meta === 'object' ? it.meta : null;
      const prompt = String(rawMeta?.prompt || '').trim();
      const negativePrompt = String(rawMeta?.negativePrompt || '').trim();
      const reactions = Number(it?.stats?.likeCount || 0)
        + Number(it?.stats?.heartCount || 0)
        + Number(it?.stats?.laughCount || 0)
        + Number(it?.stats?.cryCount || 0);
      return {
        source: 'civitai-image',
        id: String(it.id || ''),
        thumbUrl: normalizeCivitaiImageUrl(it.url, 450),
        fullUrl: String(it.url),
        width: Number(it.width || 768),
        height: Number(it.height || 1024),
        username: String(it.username || '未知作者').trim(),
        reactions,
        postId: it.postId || '',
        pageUrl: it.id ? `https://civitai.com/images/${it.id}` : '',
        hasPrompt: Boolean(prompt),
        meta: rawMeta ? {
          prompt,
          negativePrompt,
          steps: rawMeta.steps ?? '',
          cfgScale: rawMeta.cfgScale ?? '',
          sampler: String(rawMeta.sampler || '').trim(),
          seed: rawMeta.seed ?? '',
          modelName: String(rawMeta.Model || rawMeta.model || '').trim(),
        } : null,
      };
    });

  const nextCursor = String(data?.metadata?.nextCursor || '');
  return { items, nextCursor, hasMore: Boolean(nextCursor) };
}
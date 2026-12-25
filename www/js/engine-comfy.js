import { smartHttpJson, smartHttpBinary, smartHttpBinaryWithMeta, bytesToDataUrl, detectMediaMime, hasNativeHttp } from './native-bridge.js';

const MAX_COMFY_PREVIEW_CACHE = 240;
const comfyPreviewCache = new Map(); // url -> { src, mime, isVideo, isObjectUrl }
const comfyPreviewFailed = new Set(); // url
const comfyPreviewInFlight = new Map(); // url -> Promise

function normalizeHost(url) {
  return (url || '').trim().replace(/\/+$/, '');
}

function isLoopbackHostname(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  return h === 'localhost' || h === '0.0.0.0' || h === '::1' || h === '127.0.0.1' || /^127\.\d+\.\d+\.\d+$/.test(h);
}

function isPrivateLanHostname(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (isLoopbackHostname(h)) return true;
  if (/^10\.\d+\.\d+\.\d+$/.test(h)) return true;
  if (/^192\.168\.\d+\.\d+$/.test(h)) return true;
  const m172 = h.match(/^172\.(\d+)\.\d+\.\d+$/);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
  return false;
}

function extractAuthorityHostname(authority) {
  const clean = String(authority || '').replace(/^[^@]*@/, '');
  if (clean.startsWith('[')) {
    const end = clean.indexOf(']');
    return end >= 0 ? clean.slice(0, end + 1) : clean;
  }
  const colon = clean.lastIndexOf(':');
  return colon >= 0 ? clean.slice(0, colon) : clean;
}

function encodePathSegmentSafe(seg) {
  return String(seg).replace(/(%[0-9A-Fa-f]{2})|(%)|([^A-Za-z0-9\-._~!$&'()*+,;=:@%]+)/g, (m, esc, lonePct, unsafe) => {
    if (esc) return esc;
    if (lonePct) return '%25';
    return encodeURIComponent(unsafe);
  });
}

function encodeQuerySafe(query) {
  if (!query) return '';
  return query.split('&').map((pair) => {
    const eqIdx = pair.indexOf('=');
    const enc = (part) => String(part).replace(/(%[0-9A-Fa-f]{2})|(%)|([^A-Za-z0-9\-._~!$'()*+,;:@/?%]+)/g, (m, esc, lonePct, unsafe) => {
      if (esc) return esc;
      if (lonePct) return '%25';
      return encodeURIComponent(unsafe);
    });
    if (eqIdx < 0) return enc(pair);
    return `${enc(pair.slice(0, eqIdx))}=${enc(pair.slice(eqIdx + 1))}`;
  }).join('&');
}

function sanitizeRelativePathAndQuery(rawRest) {
  const qIdx = rawRest.indexOf('?');
  const rawPath = qIdx >= 0 ? rawRest.slice(0, qIdx) : rawRest;
  const rawQuery = qIdx >= 0 ? rawRest.slice(qIdx + 1) : '';
  let normPath = rawPath.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/{2,}/g, '/');
  if (!normPath.startsWith('/')) normPath = `/${normPath}`;
  const encodedPath = normPath.split('/').map((seg, idx) => (idx === 0 ? '' : encodePathSegmentSafe(seg))).join('/');
  const encodedQuery = rawQuery ? `?${encodeQuerySafe(rawQuery)}` : '';
  return `${encodedPath}${encodedQuery}`;
}

export function resolveAssetUrl(host, rawUrl) {
  const u = String(rawUrl || '').trim();
  if (!u) return '';
  if (u.startsWith('data:') || u.startsWith('blob:')) return u;
  // Ignore bare local filesystem paths (e.g. C:\foo\bar.png or file://...)
  if (/^[a-zA-Z]:[\\/]/.test(u) || /^file:\/\//i.test(u)) return '';

  const cleanHost = normalizeHost(host);
  const hostProto = cleanHost.startsWith('https://') ? 'https:' : 'http:';

  if (u.startsWith('//')) {
    return resolveAssetUrl(cleanHost, `${hostProto}${u}`);
  }

  const absMatch = u.match(/^(https?:)\/\/([^/?#]+)(.*)$/i);
  if (absMatch) {
    const [, proto, authority, rawRest] = absMatch;
    const hostname = extractAuthorityHostname(authority);
    const sanitizedRest = rawRest ? sanitizeRelativePathAndQuery(rawRest) : '';
    const isComfyStaticPath = /^\/(?:loras_static|recipes_static|checkpoints_static|embeddings_static|api\/lm\/|view(?:\?|$))/i.test(sanitizedRest);
    if (cleanHost && (isLoopbackHostname(hostname) || (isPrivateLanHostname(hostname) && isComfyStaticPath))) {
      return `${cleanHost}${sanitizedRest}`;
    }
    return `${proto.toLowerCase()}//${authority}${sanitizedRest}`;
  }

  if (!cleanHost) return sanitizeRelativePathAndQuery(u);
  return `${cleanHost}${sanitizeRelativePathAndQuery(u)}`;
}

function collectPreviewUrls(host, candidates = []) {
  const out = [];
  const seen = new Set();
  for (const raw of candidates) {
    const resolved = resolveAssetUrl(host, raw);
    if (!resolved || seen.has(resolved)) continue;
    seen.add(resolved);
    out.push(resolved);
  }
  return out;
}

export function isVideoPreviewUrl(url) {
  const clean = String(url || '').split(/[?#]/)[0].toLowerCase();
  return /\.(mp4|webm|mov|m4v)$/.test(clean);
}

export function getCachedComfyPreview(url) {
  if (!url) return null;
  const hit = comfyPreviewCache.get(url);
  if (!hit) return null;
  // Refresh LRU order
  comfyPreviewCache.delete(url);
  comfyPreviewCache.set(url, hit);
  return hit;
}

export function isComfyPreviewFailed(url) {
  return Boolean(url && comfyPreviewFailed.has(url));
}

export function clearComfyPreviewCache({ onlyFailed = false } = {}) {
  comfyPreviewFailed.clear();
  if (onlyFailed) return;
  for (const entry of comfyPreviewCache.values()) {
    if (entry?.isObjectUrl && entry.src && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      try { URL.revokeObjectURL(entry.src); } catch {}
    }
  }
  comfyPreviewCache.clear();
  comfyPreviewInFlight.clear();
}

function setComfyPreviewCache(url, entry) {
  if (!url || !entry) return;
  if (comfyPreviewCache.has(url)) {
    const prev = comfyPreviewCache.get(url);
    if (prev && prev !== entry && prev.isObjectUrl && prev.src && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      try { URL.revokeObjectURL(prev.src); } catch {}
    }
    comfyPreviewCache.delete(url);
  }
  comfyPreviewCache.set(url, entry);
  while (comfyPreviewCache.size > MAX_COMFY_PREVIEW_CACHE) {
    const oldestKey = comfyPreviewCache.keys().next().value;
    const oldest = comfyPreviewCache.get(oldestKey);
    comfyPreviewCache.delete(oldestKey);
    if (oldest?.isObjectUrl && oldest.src && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      try { URL.revokeObjectURL(oldest.src); } catch {}
    }
  }
}

async function fetchSinglePreviewCandidate(targetUrl) {
  if (!targetUrl) throw new Error('预览图地址为空');
  if (targetUrl.startsWith('data:') || targetUrl.startsWith('blob:')) {
    const isVideo = targetUrl.startsWith('data:video/') || isVideoPreviewUrl(targetUrl);
    return { src: targetUrl, mime: isVideo ? 'video/mp4' : 'image/png', isVideo, isObjectUrl: false };
  }
  const headers = hasNativeHttp()
    ? {
        Accept: 'image/avif,image/webp,image/apng,image/*,video/*,*/*;q=0.8',
        'ngrok-skip-browser-warning': '1',
      }
    : { Accept: 'image/*,video/*,*/*;q=0.8' };
  const { bytes, contentType } = await smartHttpBinaryWithMeta({
    url: targetUrl,
    method: 'GET',
    headers,
    timeoutMs: 15000,
  });
  if (!bytes || bytes.length === 0) {
    throw new Error('预览图响应为空');
  }
  const mime = detectMediaMime(bytes, contentType, targetUrl);
  if (!mime.startsWith('image/') && !mime.startsWith('video/')) {
    throw new Error(`返回内容不是图片或视频 (${mime || 'unknown'})`);
  }
  const isVideo = mime.startsWith('video/');
  if (typeof Blob !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    const blobUrl = URL.createObjectURL(new Blob([bytes], { type: mime }));
    return { src: blobUrl, mime, isVideo, isObjectUrl: true };
  }
  return { src: bytesToDataUrl(bytes, mime), mime, isVideo, isObjectUrl: false };
}

export async function fetchComfyPreviewMedia(primaryUrl, fallbackUrls = []) {
  const key = String(primaryUrl || '').trim();
  if (!key) throw new Error('预览图地址为空');
  const cached = getCachedComfyPreview(key);
  if (cached) return cached;
  if (comfyPreviewFailed.has(key)) throw new Error('预览图加载失败');
  if (comfyPreviewInFlight.has(key)) return comfyPreviewInFlight.get(key);

  const candidates = [key, ...(Array.isArray(fallbackUrls) ? fallbackUrls : [])].filter(Boolean);
  const task = (async () => {
    let lastErr = null;
    for (const candidate of candidates) {
      try {
        const media = await fetchSinglePreviewCandidate(candidate);
        comfyPreviewFailed.delete(key);
        setComfyPreviewCache(key, media);
        return media;
      } catch (err) {
        lastErr = err;
      }
    }
    comfyPreviewFailed.add(key);
    throw lastErr || new Error('预览图加载失败');
  })().finally(() => {
    comfyPreviewInFlight.delete(key);
  });

  comfyPreviewInFlight.set(key, task);
  return task;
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

export function parseTimestampMs(raw) {
  if (raw == null || raw === '') return 0;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0) return 0;
    return raw < 1e11 ? Math.round(raw * 1000) : Math.round(raw);
  }
  const s = String(raw).trim();
  if (!s) return 0;
  if (/^\d+(?:\.\d+)?$/.test(s)) {
    const n = Number(s);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return n < 1e11 ? Math.round(n * 1000) : Math.round(n);
  }
  const parsed = Date.parse(s);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function extractItemTimestampMs(item) {
  if (!item || typeof item !== 'object') return 0;
  const candidates = [
    item.modified,
    item.modified_at,
    item.modifiedAt,
    item.mtime,
    item.file_mtime,
    item.last_modified,
    item.updated_at,
    item.updatedAt,
    item.created_date,
    item.created_at,
    item.createdAt,
    item.date,
    item.timestamp,
    item.metadata?.modified,
    item.metadata?.created_date,
    item.gen_params?.created_date,
  ];
  for (const cand of candidates) {
    const ms = parseTimestampMs(cand);
    if (ms > 0) return ms;
  }
  return 0;
}

export function sortItemsByTime(items, sort = 'date_desc') {
  if (!Array.isArray(items) || items.length < 2) return items;
  if (sort !== 'date_desc' && sort !== 'date_asc') return items;
  let firstTs = 0;
  let hasDistinctTs = false;
  for (const it of items) {
    const ts = Number(it?.modifiedAt || 0);
    if (ts > 0) {
      if (!firstTs) firstTs = ts;
      else if (ts !== firstTs) { hasDistinctTs = true; break; }
    }
  }
  if (!hasDistinctTs) return items;
  const dir = sort === 'date_asc' ? 1 : -1;
  return items
    .map((item, idx) => ({ item, idx }))
    .sort((a, b) => {
      const ta = Number(a.item?.modifiedAt || 0);
      const tb = Number(b.item?.modifiedAt || 0);
      if (ta > 0 && tb > 0) {
        if (ta !== tb) return (ta - tb) * dir;
        return a.idx - b.idx;
      }
      if (ta > 0) return -1;
      if (tb > 0) return 1;
      return a.idx - b.idx;
    })
    .map((x) => x.item);
}

export async function fetchComfyLoras(
  serverUrl,
  { search = '', baseModel = '', favoritesOnly = false, folder = '', recursive = true, sort = 'date_desc', page = 1, pageSize = 120 } = {},
) {
  const host = normalizeHost(serverUrl);
  if (!host) throw new Error('请先填写 ComfyUI 服务器地址');
  const normFolder = normalizeFolderPath(folder);
  const safePage = Math.max(1, Number(page) || 1);
  const safePageSize = Math.min(200, Math.max(20, Number(pageSize) || 120));
  const baseParams = new URLSearchParams({ page: String(safePage), page_size: String(safePageSize) });
  if (search.trim()) baseParams.set('search', search.trim());
  if (baseModel && baseModel !== 'all') baseParams.set('base_model', baseModel);
  if (favoritesOnly) baseParams.set('favorites_only', 'true');
  if (normFolder) {
    baseParams.set('folder', normFolder);
    baseParams.set('recursive', recursive ? 'true' : 'false');
  } else if (!recursive) {
    baseParams.set('folder', '');
    baseParams.set('recursive', 'false');
  }
  const sortParam = sort === 'date_asc' ? 'date:asc' : sort === 'date_desc' ? 'date:desc' : '';
  const sortedParams = new URLSearchParams(baseParams);
  if (sortParam) sortedParams.set('sort_by', sortParam);
  const endpoints = sortParam
    ? [
        `/api/lm/loras/list?${sortedParams}`,
        `/api/lm/loras?${sortedParams}`,
        `/api/lm/loras/list?${baseParams}`,
        `/api/lm/loras?${baseParams}`,
      ]
    : [`/api/lm/loras/list?${baseParams}`, `/api/lm/loras?${baseParams}`];
  for (const ep of endpoints) {
    try {
      const data = await smartHttpJson({ url: `${host}${ep}`, method: 'GET', timeoutMs: 12000 });
      const rawItems = Array.isArray(data?.items) ? data.items : Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : null;
      if (rawItems) {
        let items = rawItems.map((it) => {
          const fileName = String(it.file_name || it.filename || it.name || '').trim();
          const modelName = String(it.model_name || it.name || stripExt(fileName)).trim();
          const recStrength = Number(it.usage_tips_strength ?? it.strength ?? it.default_strength ?? 0.8);
          const itemFolder = extractLoraFolder(it);
          const previewCandidates = collectPreviewUrls(host, [
            it.preview_url,
            it.previewUrl,
            it.thumbnail_url,
            it.thumb_url,
            it.image_url,
            it.file_url,
            typeof it.preview === 'string' ? it.preview : it.preview?.url,
            it.civitai?.images?.[0]?.url,
          ]);
          return {
            source: 'lora_manager',
            id: String(it.sha256 || fileName || modelName),
            name: modelName || stripExt(fileName),
            fileName: stripExt(fileName) || modelName,
            rawFileName: fileName,
            relPath: String(it.file_path || it.relative_path || '').trim(),
            folder: itemFolder,
            baseModel: String(it.base_model || it.baseModel || '').trim(),
            previewUrl: previewCandidates[0] || '',
            previewFallbacks: previewCandidates.slice(1),
            triggerWords: normalizeTriggerWords(it.civitai?.trainedWords || it.trainedWords || it.trigger_words || it.triggerWords),
            favorite: Boolean(it.favorite),
            strength: Number.isFinite(recStrength) && recStrength > 0 ? recStrength : 0.8,
            tags: Array.isArray(it.tags) ? it.tags : [],
            modifiedAt: extractItemTimestampMs(it),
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
        items = sortItemsByTime(items, sort);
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
      previewFallbacks: [],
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

function extractRecipeFolder(item) {
  if (typeof item?.folder === 'string') return normalizeFolderPath(item.folder);
  const sub = item?.subfolder || item?.sub_folder || item?.directory;
  if (typeof sub === 'string' && sub.trim()) return normalizeFolderPath(sub);
  const rel = item?.rel_path || item?.relative_path;
  if (typeof rel === 'string' && rel.trim()) return getParentFolder(rel);
  const fp = String(item?.file_path || item?.path || '').replace(/\\/g, '/');
  const m = fp.match(/(?:^|\/)recipes\/(.+)$/i);
  if (m) return getParentFolder(m[1]);
  return '';
}

export async function fetchComfyRecipeFolders(serverUrl) {
  const host = normalizeHost(serverUrl);
  if (!host) return { source: 'none', folders: [] };
  const endpoints = [
    '/api/lm/recipes/folders',
    '/api/lm/recipes/unified-folder-tree',
    '/api/lm/recipes/folder-tree',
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
      if (treeRoot) {
        const set = flattenFolderTreeObject(treeRoot);
        return { source: 'lora_manager', folders: collectAncestorFolders([...set]) };
      }
    } catch { /* fallback */ }
  }
  return { source: 'none', folders: [] };
}

export async function fetchLoraManagerRecipes(serverUrl, { search = '', folder = '', recursive = true, sort = 'date_desc', pageSize = 200 } = {}) {
  const host = normalizeHost(serverUrl);
  if (!host) throw new Error('请先填写 ComfyUI 服务器地址');
  const normFolder = normalizeFolderPath(folder);
  const baseParams = new URLSearchParams({ page: '1', page_size: String(pageSize) });
  if (search.trim()) baseParams.set('search', search.trim());
  if (normFolder) {
    baseParams.set('folder', normFolder);
    baseParams.set('recursive', recursive ? 'true' : 'false');
  } else if (!recursive) {
    baseParams.set('folder', '');
    baseParams.set('recursive', 'false');
  }
  const sortParam = sort === 'date_asc' ? 'date:asc' : sort === 'date_desc' ? 'date:desc' : '';
  const sortedParams = new URLSearchParams(baseParams);
  if (sortParam) sortedParams.set('sort_by', sortParam);
  const endpoints = sortParam
    ? [
        `/api/lm/recipes?${sortedParams}`,
        `/api/lm/recipes/list?${sortedParams}`,
        `/api/lm/recipes?${baseParams}`,
        `/api/lm/recipes/list?${baseParams}`,
      ]
    : [`/api/lm/recipes?${baseParams}`, `/api/lm/recipes/list?${baseParams}`];
  let lastErr = null;
  for (const ep of endpoints) {
    try {
      const data = await smartHttpJson({ url: `${host}${ep}`, method: 'GET', timeoutMs: 12000 });
      const rawItems = Array.isArray(data?.items) ? data.items : Array.isArray(data?.recipes) ? data.recipes : Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : null;
      if (rawItems) {
        const allItems = rawItems.map((r) => {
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
              previewUrl: resolveAssetUrl(host, l.preview_url || l.previewUrl || l.file_url || ''),
            };
          }).filter(Boolean);
          const previewCandidates = collectPreviewUrls(host, [
            r.file_url,
            r.preview_url,
            r.previewUrl,
            r.image_url,
            r.imageUrl,
            r.thumbnail_url,
            r.thumb_url,
            r.cover_url,
            r.coverUrl,
            typeof r.preview === 'string' ? r.preview : r.preview?.url,
          ]);
          return {
            id: String(r.id || r.fingerprint || r.title || Math.random().toString(36).slice(2)),
            title: String(r.title || r.name || '未命名配方').trim(),
            baseModel: String(r.base_model || r.baseModel || gen.base_model || '').trim(),
            folder: extractRecipeFolder(r),
            previewUrl: previewCandidates[0] || '',
            previewFallbacks: previewCandidates.slice(1),
            loras,
            prompt: String(gen.prompt || r.prompt || '').trim(),
            negativePrompt: String(gen.negative_prompt || gen.negativePrompt || r.negative_prompt || '').trim(),
            steps: Number(gen.steps) || null,
            cfg: Number(gen.cfg_scale ?? gen.cfg) || null,
            ...normalizeComfySamplerAndScheduler(gen.sampler || gen.sampler_name || '', gen.scheduler || ''),
            checkpoint: String(r.checkpoint?.file_name || r.checkpoint?.name || gen.checkpoint || gen.model || '').trim(),
            tags: Array.isArray(r.tags) ? r.tags : [],
            modifiedAt: extractItemTimestampMs(r),
          };
        });
        const discoveredFolders = collectAncestorFolders(allItems.map((x) => x.folder));
        const hasFolderInfo = allItems.some((x) => x.folder !== '');
        let items = allItems;
        if ((normFolder || !recursive) && hasFolderInfo) {
          items = allItems.filter((x) => {
            if (!normFolder) return recursive ? true : x.folder === '';
            return recursive
              ? x.folder === normFolder || x.folder.startsWith(`${normFolder}/`)
              : x.folder === normFolder;
          });
        }
        items = sortItemsByTime(items, sort);
        const counts = allItems.reduce((acc, it) => {
          acc[it.folder] = (acc[it.folder] || 0) + 1;
          return acc;
        }, {});
        return { items, total: Number(data?.total ?? items.length), folders: discoveredFolders, allItemsCountByFolder: counts };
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

function getLinkedNodeId(val) {
  if (Array.isArray(val) && val.length >= 1 && (typeof val[0] === 'string' || typeof val[0] === 'number')) {
    return String(val[0]);
  }
  return null;
}

function computeWorkflowDepthMap(workflow) {
  const memo = new Map();
  const visiting = new Set();
  const depthOf = (id) => {
    if (memo.has(id)) return memo.get(id);
    if (visiting.has(id)) return 0;
    const node = workflow[id];
    if (!node || !node.inputs) return 0;
    visiting.add(id);
    let maxParent = -1;
    for (const val of Object.values(node.inputs)) {
      const parentId = getLinkedNodeId(val);
      if (parentId && workflow[parentId]) {
        maxParent = Math.max(maxParent, depthOf(parentId));
      }
    }
    visiting.delete(id);
    const d = maxParent + 1;
    memo.set(id, d);
    return d;
  };
  for (const id of Object.keys(workflow)) depthOf(id);
  return memo;
}

function findUpstreamUpscaleNode(workflow, startNodeId, claimedIds) {
  const queue = [{ id: startNodeId, hops: 0 }];
  const seen = new Set([startNodeId]);
  while (queue.length) {
    const { id, hops } = queue.shift();
    if (hops > 4) continue;
    const node = workflow[id];
    if (!node || !node.inputs) continue;
    if (hops > 0 && !claimedIds.has(id)) {
      const ct = String(node.class_type || '');
      if (/LatentUpscaleBy|ImageScaleBy|UltimateSDUpscale/i.test(ct)) {
        if (typeof node.inputs.scale_by === 'number') {
          return { nodeId: id, key: 'scale_by', value: node.inputs.scale_by };
        }
        if (typeof node.inputs.upscale_by === 'number') {
          return { nodeId: id, key: 'upscale_by', value: node.inputs.upscale_by };
        }
      }
    }
    for (const k of ['latent_image', 'samples', 'image', 'pixels']) {
      const pid = getLinkedNodeId(node.inputs[k]);
      if (pid && !seen.has(pid) && workflow[pid]) {
        seen.add(pid);
        queue.push({ id: pid, hops: hops + 1 });
      }
    }
  }
  return null;
}

function findUpstreamModelLoader(workflow, startNodeId) {
  const queue = [{ id: startNodeId, hops: 0 }];
  const seen = new Set([startNodeId]);
  while (queue.length) {
    const { id, hops } = queue.shift();
    if (hops > 12) continue;
    const node = workflow[id];
    if (!node || !node.inputs) continue;
    if (hops > 0) {
      const ct = String(node.class_type || '');
      if (/UNET\s*Loader|DiffusionModelLoader|Anima.*Loader|LoadDiffusionModel/i.test(ct)) {
        if ('unet_name' in node.inputs && typeof node.inputs.unet_name === 'string') {
          return { nodeId: id, key: 'unet_name', value: node.inputs.unet_name, modelType: 'diffusion' };
        }
        if ('model_name' in node.inputs && typeof node.inputs.model_name === 'string') {
          return { nodeId: id, key: 'model_name', value: node.inputs.model_name, modelType: 'diffusion' };
        }
      } else if (/Checkpoint\s*Loader/i.test(ct)) {
        if ('ckpt_name' in node.inputs && typeof node.inputs.ckpt_name === 'string') {
          return { nodeId: id, key: 'ckpt_name', value: node.inputs.ckpt_name, modelType: 'checkpoint' };
        }
      }
    }
    for (const k of ['model', 'MODEL', 'guider', 'basic_guider', 'pipe', 'basic_pipe']) {
      const pid = getLinkedNodeId(node.inputs[k]);
      if (pid && !seen.has(pid) && workflow[pid]) {
        seen.add(pid);
        queue.push({ id: pid, hops: hops + 1 });
      }
    }
  }
  return null;
}

function findUpstreamLoraLoader(workflow, startNodeId) {
  const queue = [{ id: startNodeId, hops: 0 }];
  const seen = new Set([startNodeId]);
  while (queue.length) {
    const { id, hops } = queue.shift();
    if (hops > 12) continue;
    const node = workflow[id];
    if (!node || !node.inputs) continue;
    if (hops > 0) {
      const ct = String(node.class_type || '');
      if (/LoraManager/i.test(ct) && /Lora/i.test(ct)) {
        return { nodeId: id, title: String(node._meta?.title || ct) };
      }
    }
    for (const k of ['model', 'MODEL', 'guider', 'basic_guider', 'pipe', 'basic_pipe']) {
      const pid = getLinkedNodeId(node.inputs[k]);
      if (pid && !seen.has(pid) && workflow[pid]) {
        seen.add(pid);
        queue.push({ id: pid, hops: hops + 1 });
      }
    }
  }
  return null;
}

function resolvePromptTextTarget(workflow, startNodeId) {
  if (!startNodeId || !workflow[startNodeId]?.inputs) return null;
  const startNode = workflow[startNodeId];
  if (typeof startNode.inputs.text === 'string') {
    return { nodeId: startNodeId, key: 'text' };
  }
  const firstLink = getLinkedNodeId(startNode.inputs.text);
  if (!firstLink) return null;

  const queue = [{ id: firstLink, hops: 1 }];
  const seen = new Set([startNodeId, firstLink]);
  while (queue.length) {
    const { id, hops } = queue.shift();
    if (hops > 6) continue;
    const node = workflow[id];
    if (!node || !node.inputs) continue;
    const ct = String(node.class_type || '');
    if (/LoraManager/i.test(ct)) continue;

    if (/PrimitiveString|StringLiteral|CR Text|Text Multiline/i.test(ct)) {
      for (const k of ['value', 'text', 'string']) {
        if (typeof node.inputs[k] === 'string') return { nodeId: id, key: k };
      }
    }
    if (/StringConcatenate|JoinStrings|Concatenate/i.test(ct)) {
      const aId = getLinkedNodeId(node.inputs.string_a);
      const bId = getLinkedNodeId(node.inputs.string_b);
      const aIsLora = aId && /LoraManager/i.test(String(workflow[aId]?.class_type || ''));
      if (!aIsLora) {
        if (typeof node.inputs.string_a === 'string') return { nodeId: id, key: 'string_a' };
        if (aId && !seen.has(aId) && workflow[aId]) { seen.add(aId); queue.push({ id: aId, hops: hops + 1 }); continue; }
      }
      if (typeof node.inputs.string_b === 'string') return { nodeId: id, key: 'string_b' };
      if (bId && !seen.has(bId) && workflow[bId]) { seen.add(bId); queue.push({ id: bId, hops: hops + 1 }); continue; }
    }
    for (const k of ['value', 'text', 'string', 'string_a', 'input']) {
      if (typeof node.inputs[k] === 'string') return { nodeId: id, key: k };
      const pid = getLinkedNodeId(node.inputs[k]);
      if (pid && !seen.has(pid) && workflow[pid]) {
        seen.add(pid);
        queue.push({ id: pid, hops: hops + 1 });
      }
    }
  }
  return null;
}

function applyLorasToLmNode(target, lorasList = []) {
  if (!target?.inputs) return;
  const activeLoras = (lorasList || []).filter((l) => l && l.enabled !== false);
  const loraSyntax = formatLoraManagerSyntax(activeLoras);
  if ('text' in target.inputs) target.inputs.text = loraSyntax;
  if ('lora_syntax' in target.inputs) target.inputs.lora_syntax = loraSyntax;
  if ('loras' in target.inputs) {
    const entries = activeLoras.map((l) => ({
      name: stripExt(l.fileName || l.rawFileName || l.name),
      strength: Number(l.strength ?? 0.8),
      clipStrength: Number(l.clipStrength ?? l.strength ?? 0.8),
      active: true,
      expanded: false,
    }));
    if (target.inputs.loras && typeof target.inputs.loras === 'object' && '__value__' in target.inputs.loras) {
      target.inputs.loras.__value__ = entries;
    } else {
      target.inputs.loras = { __value__: entries };
    }
  }
}

function getComfyImageRefKey(img) {
  if (!img?.filename) return '';
  return `${img.type || 'output'}::${img.subfolder || ''}::${img.filename}`;
}

function pickComfyOutputImages(promptGraph, outputs) {
  if (!outputs || typeof outputs !== 'object') return { finalImg: null, firstPassImg: null };
  const depthMap = computeWorkflowDepthMap(promptGraph || {});
  const candidates = [];
  for (const [nodeId, nodeOut] of Object.entries(outputs)) {
    const ct = String(promptGraph?.[nodeId]?.class_type || '');
    const depth = depthMap.get(String(nodeId)) ?? 0;
    const isCompare = /ImageCompare|Image Comparer/i.test(ct);
    const isSave = /SaveImage|Save Image/i.test(ct);

    const groups = [];
    if (Array.isArray(nodeOut?.images) && nodeOut.images.length) {
      groups.push({ list: nodeOut.images, slotOffset: 0 });
    }
    if (Array.isArray(nodeOut?.a_images) && nodeOut.a_images.length) {
      groups.push({ list: nodeOut.a_images, slotOffset: 0 });
    }
    if (Array.isArray(nodeOut?.b_images) && nodeOut.b_images.length) {
      groups.push({ list: nodeOut.b_images, slotOffset: 100 });
    }

    for (const grp of groups) {
      for (let idx = 0; idx < grp.list.length; idx += 1) {
        const img = grp.list[idx];
        if (!img?.filename) continue;
        candidates.push({
          img,
          key: getComfyImageRefKey(img),
          nodeId: String(nodeId),
          depth,
          idx: grp.slotOffset + idx,
          isOutput: img.type === 'output',
          isSave,
          isCompare,
        });
      }
    }
  }
  if (!candidates.length) return { finalImg: null, firstPassImg: null };

  const sortedFinal = [...candidates].sort((a, b) => {
    if (a.isOutput !== b.isOutput) return a.isOutput ? -1 : 1;
    if (a.isSave !== b.isSave) return a.isSave ? -1 : 1;
    if (a.isCompare !== b.isCompare) return a.isCompare ? 1 : -1;
    if (a.depth !== b.depth) return b.depth - a.depth;
    if (a.isCompare && b.isCompare) return b.idx - a.idx;
    return (Number(b.nodeId) || 0) - (Number(a.nodeId) || 0);
  });

  const finalCand = sortedFinal[0];
  const finalKey = finalCand.key;

  // 优先从自带对比节点（ImageCompare / rgthree Image Comparer）提取一采图
  let firstPassCand = null;
  const compareByNode = new Map();
  for (const c of candidates) {
    if (!c.isCompare) continue;
    if (!compareByNode.has(c.nodeId)) compareByNode.set(c.nodeId, []);
    compareByNode.get(c.nodeId).push(c);
  }
  for (const list of compareByNode.values()) {
    const ordered = [...list].sort((a, b) => a.idx - b.idx);
    const distinct = [];
    const seen = new Set();
    for (const item of ordered) {
      if (!seen.has(item.key)) {
        seen.add(item.key);
        distinct.push(item);
      }
    }
    if (distinct.length >= 2) {
      const picked = distinct.find((x) => x.key !== finalKey) || null;
      if (picked) {
        firstPassCand = picked;
        break;
      }
    }
  }

  // 其次从更浅深度的其它输出/预览节点中提取一采图
  if (!firstPassCand) {
    const earlier = candidates.filter((c) => c.key !== finalKey && c.nodeId !== finalCand.nodeId && c.depth < finalCand.depth);
    if (earlier.length) {
      earlier.sort((a, b) => {
        if (a.depth !== b.depth) return a.depth - b.depth;
        if (a.isCompare !== b.isCompare) return a.isCompare ? 1 : -1;
        if (a.idx !== b.idx) return a.idx - b.idx;
        return (Number(a.nodeId) || 0) - (Number(b.nodeId) || 0);
      });
      firstPassCand = earlier[0];
    }
  }

  // 兜底：若同深度存在多个独立输出节点（例如分支保存/预览），取更早的节点作为一采图
  if (!firstPassCand) {
    const others = candidates.filter((c) => c.key !== finalKey && c.nodeId !== finalCand.nodeId);
    if (others.length) {
      others.sort((a, b) => {
        if (a.depth !== b.depth) return a.depth - b.depth;
        if (a.idx !== b.idx) return a.idx - b.idx;
        return (Number(a.nodeId) || 0) - (Number(b.nodeId) || 0);
      });
      firstPassCand = others[0];
    }
  }

  return {
    finalImg: finalCand.img,
    firstPassImg: firstPassCand ? firstPassCand.img : null,
  };
}

const GENERIC_SAMPLER_TITLES = new Set([
  'ksampler', 'ksampler (advanced)', 'ksampleradvanced', 'ksampler (efficient)',
  'samplercustom', 'samplercustomadvanced', 'clownsharksampler',
]);

/**
 * 自动识别 ComfyUI API 工作流中的单采/多采阶段及原参数（按执行先后排序）
 */
export function inspectComfyWorkflowStages(jsonText) {
  if (!jsonText) return [];
  let workflow;
  try {
    workflow = normalizeComfyApiWorkflow(jsonText);
  } catch {
    return [];
  }
  const depthMap = computeWorkflowDepthMap(workflow);
  const stageEntries = Object.entries(workflow).filter(([, node]) => {
    const ct = String(node?.class_type || '');
    return /KSampler(?!Select)|SamplerCustom|FaceDetailer|DetailerForEach/i.test(ct);
  });
  stageEntries.sort((a, b) => {
    const da = depthMap.get(a[0]) ?? 0;
    const db = depthMap.get(b[0]) ?? 0;
    if (da !== db) return da - db;
    return (Number(a[0]) || 0) - (Number(b[0]) || 0);
  });

  const claimedUpscalers = new Set();
  const cnOrder = ['一采', '二采', '三采', '四采', '五采', '六采'];
  let passIdx = 0;

  return stageEntries.map(([nodeId, node], idx) => {
    const ct = String(node.class_type || '');
    const inputs = node.inputs || {};
    const sigmasId = getLinkedNodeId(inputs.sigmas);
    const sigmasNode = sigmasId ? workflow[sigmasId] : null;
    const samplerId = getLinkedNodeId(inputs.sampler);
    const samplerNode = samplerId ? workflow[samplerId] : null;
    const guiderId = getLinkedNodeId(inputs.guider);
    const guiderNode = guiderId ? workflow[guiderId] : null;
    const noiseId = getLinkedNodeId(inputs.noise);
    const noiseNode = noiseId ? workflow[noiseId] : null;

    let steps = null;
    let stepsNodeId = null;
    if (typeof inputs.steps === 'number') { steps = inputs.steps; stepsNodeId = nodeId; }
    else if (sigmasNode?.inputs && typeof sigmasNode.inputs.steps === 'number') { steps = sigmasNode.inputs.steps; stepsNodeId = sigmasId; }

    let cfg = null;
    let cfgNodeId = null;
    if (typeof inputs.cfg === 'number') { cfg = inputs.cfg; cfgNodeId = nodeId; }
    else if (guiderNode?.inputs && typeof guiderNode.inputs.cfg === 'number') { cfg = guiderNode.inputs.cfg; cfgNodeId = guiderId; }

    let denoise = null;
    let denoiseNodeId = null;
    if (typeof inputs.denoise === 'number') { denoise = inputs.denoise; denoiseNodeId = nodeId; }
    else if (sigmasNode?.inputs && typeof sigmasNode.inputs.denoise === 'number') { denoise = sigmasNode.inputs.denoise; denoiseNodeId = sigmasId; }

    let sampler = '';
    let samplerNodeId = null;
    if (typeof inputs.sampler_name === 'string') { sampler = inputs.sampler_name; samplerNodeId = nodeId; }
    else if (samplerNode?.inputs && typeof samplerNode.inputs.sampler_name === 'string') { sampler = samplerNode.inputs.sampler_name; samplerNodeId = samplerId; }

    let scheduler = '';
    let schedulerNodeId = null;
    if (typeof inputs.scheduler === 'string') { scheduler = inputs.scheduler; schedulerNodeId = nodeId; }
    else if (sigmasNode?.inputs && typeof sigmasNode.inputs.scheduler === 'string') { scheduler = sigmasNode.inputs.scheduler; schedulerNodeId = sigmasId; }

    let seedNodeId = null;
    let seedKey = '';
    if ('seed' in inputs && typeof inputs.seed === 'number') { seedNodeId = nodeId; seedKey = 'seed'; }
    else if ('noise_seed' in inputs && typeof inputs.noise_seed === 'number') { seedNodeId = nodeId; seedKey = 'noise_seed'; }
    else if (noiseNode?.inputs && 'noise_seed' in noiseNode.inputs) { seedNodeId = noiseId; seedKey = 'noise_seed'; }

    const upscale = findUpstreamUpscaleNode(workflow, nodeId, claimedUpscalers);
    if (upscale) claimedUpscalers.add(upscale.nodeId);
    const modelLoader = findUpstreamModelLoader(workflow, nodeId);
    const loraLoader = findUpstreamLoraLoader(workflow, nodeId);

    const rawTitle = String(node._meta?.title || '').trim();
    const isGenericTitle = !rawTitle || GENERIC_SAMPLER_TITLES.has(rawTitle.toLowerCase()) || rawTitle.toLowerCase() === ct.toLowerCase();
    let label = rawTitle;
    if (isGenericTitle) {
      if (/FaceDetailer/i.test(ct)) label = '面部精修';
      else if (/Detailer/i.test(ct)) label = '局部精修';
      else if (stageEntries.length === 1) label = '单采';
      else {
        label = cnOrder[passIdx] || `阶段 ${idx + 1}`;
        passIdx += 1;
      }
    } else if (!/Detailer/i.test(ct)) {
      passIdx += 1;
    }

    return {
      nodeId,
      classType: ct,
      label,
      steps,
      stepsNodeId,
      cfg,
      cfgNodeId,
      denoise,
      denoiseNodeId,
      sampler,
      samplerNodeId,
      scheduler,
      schedulerNodeId,
      seedNodeId,
      seedKey,
      scaleBy: upscale ? upscale.value : null,
      scaleNodeId: upscale ? upscale.nodeId : null,
      scaleKey: upscale ? upscale.key : '',
      modelNodeId: modelLoader ? modelLoader.nodeId : null,
      modelKey: modelLoader ? modelLoader.key : '',
      modelName: modelLoader ? modelLoader.value : '',
      modelType: modelLoader ? modelLoader.modelType : 'diffusion',
      loraNodeId: loraLoader ? loraLoader.nodeId : null,
    };
  });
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
  const stageOverrides = (params.stageOverrides && typeof params.stageOverrides === 'object') ? params.stageOverrides : {};
  const stages = inspectComfyWorkflowStages(JSON.stringify(workflow));
  const distinctModelNodes = new Set(stages.map((s) => s.modelNodeId).filter(Boolean));
  const distinctLoraNodes = new Set(stages.map((s) => s.loraNodeId).filter(Boolean));

  // 底模注入：多模型工作流按阶段精准覆盖（默认沿用原模型）；单模型工作流兼容全局底模选择
  if (distinctModelNodes.size > 1) {
    for (const st of stages) {
      const ov = stageOverrides[st.nodeId];
      if (ov?.model && st.modelNodeId && st.modelKey && workflow[st.modelNodeId]?.inputs) {
        workflow[st.modelNodeId].inputs[st.modelKey] = ov.model;
      }
    }
  } else if (params.baseModel) {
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

  // LoRA 注入：多 LoRA 加载器工作流按阶段独立注入，未单独配置的阶段保留工作流原 LoRA
  if (distinctLoraNodes.size > 1) {
    for (const st of stages) {
      const ov = stageOverrides[st.nodeId];
      if (!st.loraNodeId || !workflow[st.loraNodeId] || !ov || !Array.isArray(ov.loras)) continue;
      const stageActive = ov.loras.filter((l) => l && l.enabled !== false);
      if (stageActive.length > 0 || ov.lorasEdited) {
        applyLorasToLmNode(workflow[st.loraNodeId], ov.loras);
      }
    }
  } else {
    const activeLoras = (params.selectedLoras || []).filter((l) => l && l.enabled !== false);
    if (activeLoras.length > 0 || params.overrideWorkflowLoras) {
      const lmNodes = nodes.filter((n) => /LoraManager/i.test(n.class_type || '') && /Lora/i.test(n.class_type || ''));
      if (lmNodes.length > 0 && lmNodes[0].inputs) {
        applyLorasToLmNode(lmNodes[0], params.selectedLoras || []);
      }
    }
  }

  if (!hasPlaceholder) {
    // 1. 提示词、画幅与随机种子始终注入（正面词自动溯源共用文本框，保留 LoRA 触发词拼接链路）
    const writtenPosTargets = new Set();
    const writtenNegTargets = new Set();
    const injectPromptFromPair = (posVal, negVal) => {
      const posRef = getLinkedNodeId(posVal);
      const negRef = getLinkedNodeId(negVal);
      if (posRef) {
        const target = resolvePromptTextTarget(workflow, posRef);
        const keyId = target ? `${target.nodeId}:${target.key}` : '';
        if (target && !writtenPosTargets.has(keyId) && workflow[target.nodeId]?.inputs) {
          workflow[target.nodeId].inputs[target.key] = params.positive;
          writtenPosTargets.add(keyId);
        }
      }
      if (negRef) {
        const target = resolvePromptTextTarget(workflow, negRef);
        const keyId = target ? `${target.nodeId}:${target.key}` : '';
        if (target && !writtenNegTargets.has(keyId) && workflow[target.nodeId]?.inputs) {
          workflow[target.nodeId].inputs[target.key] = params.negative;
          writtenNegTargets.add(keyId);
        }
      }
    };
    for (const node of nodes) {
      const ct = String(node.class_type || '');
      if (!node.inputs) continue;
      if (/KSampler(?!Select)|SamplerCustom|FaceDetailer|DetailerForEach/i.test(ct)) {
        if ('seed' in node.inputs && typeof node.inputs.seed === 'number') node.inputs.seed = params.seed;
        if ('noise_seed' in node.inputs && typeof node.inputs.noise_seed === 'number') node.inputs.noise_seed = params.seed;
        injectPromptFromPair(node.inputs.positive, node.inputs.negative);
      }
      if (/Guider/i.test(ct)) {
        injectPromptFromPair(node.inputs.positive ?? node.inputs.conditioning, node.inputs.negative);
      }
      if (/RandomNoise/i.test(ct) && 'noise_seed' in node.inputs) node.inputs.noise_seed = params.seed;
      if (/Empty.*LatentImage/i.test(ct)) {
        if ('width' in node.inputs) node.inputs.width = params.width;
        if ('height' in node.inputs) node.inputs.height = params.height;
      }
    }

    // 2. 若未开启「完全沿用工作流原参数」，按阶段精准写入采样参数
    if (!params.preserveWorkflowParams) {
      const isMulti = stages.length > 1;

      if (stages.length > 0) {
        for (const st of stages) {
          const ov = stageOverrides[st.nodeId] || {};
          const stepsVal = ov.steps != null ? Number(ov.steps) : (!isMulti ? params.steps : null);
          const cfgVal = ov.cfg != null ? Number(ov.cfg) : (!isMulti ? params.cfg : null);
          const denoiseVal = ov.denoise != null ? Number(ov.denoise) : null;
          const samplerVal = ov.sampler || (!isMulti ? params.sampler : '');
          const schedulerVal = ov.scheduler || (!isMulti ? params.scheduler : '');
          const scaleVal = ov.scaleBy != null ? Number(ov.scaleBy) : null;

          if (st.stepsNodeId && workflow[st.stepsNodeId]?.inputs && Number.isFinite(stepsVal)) {
            workflow[st.stepsNodeId].inputs.steps = Math.min(150, Math.max(1, Math.round(stepsVal)));
          }
          if (st.cfgNodeId && workflow[st.cfgNodeId]?.inputs && Number.isFinite(cfgVal)) {
            workflow[st.cfgNodeId].inputs.cfg = Math.min(30, Math.max(0, cfgVal));
          }
          if (st.denoiseNodeId && workflow[st.denoiseNodeId]?.inputs && Number.isFinite(denoiseVal)) {
            workflow[st.denoiseNodeId].inputs.denoise = Math.min(1, Math.max(0, Number(denoiseVal.toFixed(2))));
          }
          if (st.samplerNodeId && workflow[st.samplerNodeId]?.inputs && samplerVal) {
            workflow[st.samplerNodeId].inputs.sampler_name = samplerVal;
          }
          if (st.schedulerNodeId && workflow[st.schedulerNodeId]?.inputs && schedulerVal) {
            workflow[st.schedulerNodeId].inputs.scheduler = schedulerVal;
          }
          if (st.scaleNodeId && st.scaleKey && workflow[st.scaleNodeId]?.inputs && Number.isFinite(scaleVal)) {
            workflow[st.scaleNodeId].inputs[st.scaleKey] = Math.min(4, Math.max(1, Number(scaleVal.toFixed(2))));
          }
        }
      } else {
        for (const node of nodes) {
          const ct = String(node.class_type || '');
          if (!node.inputs) continue;
          if (/BasicScheduler/i.test(ct)) {
            if ('steps' in node.inputs) node.inputs.steps = params.steps;
            if (params.scheduler && 'scheduler' in node.inputs) node.inputs.scheduler = params.scheduler;
          }
          if (/KSamplerSelect/i.test(ct) && params.sampler && 'sampler_name' in node.inputs) {
            node.inputs.sampler_name = params.sampler;
          }
        }
      }
    }
  }
  return workflow;
}

function buildComfyWsUrl(host, clientId) {
  const wsHost = host.replace(/^https:\/\//i, 'wss://').replace(/^http:\/\//i, 'ws://');
  return `${wsHost}/ws?clientId=${encodeURIComponent(clientId)}`;
}

function openComfyReviewSocket(host, clientId, onReviewEvent) {
  if (typeof WebSocket !== 'function' || !onReviewEvent) {
    return Promise.resolve({ close: () => {} });
  }
  return new Promise((resolve) => {
    let ws = null;
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve({ close: () => { try { ws?.close(); } catch {} } });
    };
    const timer = setTimeout(finish, 400);
    try {
      ws = new WebSocket(buildComfyWsUrl(host, clientId));
      ws.addEventListener('open', () => { clearTimeout(timer); finish(); });
      ws.addEventListener('error', () => { clearTimeout(timer); finish(); });
      ws.addEventListener('message', (ev) => {
        if (typeof ev.data !== 'string') return;
        let msg;
        try { msg = JSON.parse(ev.data); } catch { return; }
        const { type, data } = msg || {};
        if (type === 'aaalice-image-picker-open' && data?.session_id) {
          onReviewEvent({
            provider: 'aaalice',
            key: `aaalice:${data.session_id}`,
            sessionId: String(data.session_id),
            nodeId: String(data.node_id || ''),
            images: Array.isArray(data.images) ? data.images : [],
            selectionMode: data.selection_mode === 'single' ? 'single' : 'multiple',
            instructions: String(data.instructions || ''),
            deadlineEpochMs: Number(data.deadline_epoch_ms) || 0,
            selected: Array.isArray(data.selected) ? data.selected : [],
          });
        } else if (type === 'easyuse-image-choose' && data?.id !== undefined) {
          const urls = Array.isArray(data.urls) ? data.urls : [];
          onReviewEvent({
            provider: 'easyuse',
            key: `easyuse:${data.id}:${Date.now()}`,
            sessionId: '',
            nodeId: String(data.id),
            images: urls,
            selectionMode: 'multiple',
            instructions: '',
            deadlineEpochMs: 0,
            selected: urls.length === 1 ? [0] : [],
          });
        }
      });
    } catch { clearTimeout(timer); finish(); }
  });
}

async function fetchComfyReviewImages(host, imageRefs) {
  const list = Array.isArray(imageRefs) ? imageRefs : [];
  const results = [];
  for (let i = 0; i < list.length; i++) {
    const ref = list[i] || {};
    const filename = ref.filename || '';
    if (!filename) continue;
    const query = new URLSearchParams({ filename, subfolder: ref.subfolder || '', type: ref.type || 'temp' }).toString();
    try {
      const bytes = await smartHttpBinary({ url: `${host}/view?${query}`, method: 'GET', timeoutMs: 30000 });
      const lower = filename.toLowerCase();
      const mime = lower.endsWith('.jpg') || lower.endsWith('.jpeg') ? 'image/jpeg' : lower.endsWith('.webp') ? 'image/webp' : 'image/png';
      results.push({ index: i, ...ref, dataUrl: bytesToDataUrl(bytes, mime) });
    } catch {
      results.push({ index: i, ...ref, dataUrl: `${host}/view?${query}` });
    }
  }
  return results;
}

async function submitComfyReviewDecision(host, clientId, review, decision) {
  const isConfirm = decision?.action === 'confirm';
  const selected = Array.isArray(decision?.selected) ? decision.selected : [];
  if (review.provider === 'aaalice') {
    await smartHttpJson({
      url: `${host}/aaalice/image-picker/respond`,
      method: 'POST',
      body: { session_id: review.sessionId, client_id: clientId, action: isConfirm ? 'confirm' : 'cancel', selected: isConfirm ? selected : [] },
      timeoutMs: 15000,
    }).catch(() => {});
  } else if (review.provider === 'easyuse') {
    await smartHttpJson({
      url: `${host}/easyuse/image_chooser_message`,
      method: 'POST',
      body: { node_id: review.nodeId, action: isConfirm ? 'select' : 'cancel', selected: isConfirm ? selected : [] },
      timeoutMs: 15000,
    }).catch(() => {});
  }
  if (!isConfirm) {
    await smartHttpJson({ url: `${host}/interrupt`, method: 'POST', body: {}, timeoutMs: 8000 }).catch(() => {});
  }
}
function createUserAbortError() {
  const err = new Error('已手动停止当前工作流');
  err.isUserAbort = true;
  return err;
}

function sleepWithSignal(ms, signal) {
  if (signal?.aborted) return Promise.reject(createUserAbortError());
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(tid);
      reject(createUserAbortError());
    };
    const tid = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

export async function pingEchoCanvasComfyHelper(serverUrl) {
  const host = normalizeHost(serverUrl);
  if (!host) return { ok: false };
  try {
    const res = await smartHttpJson({ url: `${host}/echo-canvas/ping`, method: 'GET', timeoutMs: 4000 });
    return res && res.ok ? res : { ok: false };
  } catch {
    return { ok: false };
  }
}

export async function deleteComfyOutputFiles(serverUrl, files = []) {
  const host = normalizeHost(serverUrl);
  if (!host) return { ok: false, error: '未配置 ComfyUI 地址' };
  const cleanFiles = (Array.isArray(files) ? files : [])
    .filter((f) => f && f.filename)
    .map((f) => ({
      filename: String(f.filename),
      subfolder: String(f.subfolder || ''),
      type: String(f.type || 'output'),
    }));
  if (!cleanFiles.length) return { ok: true, deleted: [], not_found: [], errors: [] };
  const res = await smartHttpJson({
    url: `${host}/echo-canvas/delete-output`,
    method: 'POST',
    body: { files: cleanFiles },
    timeoutMs: 10000,
  });
  return res || { ok: false };
}

export async function interruptComfyUI(serverUrl, promptId = '') {
  const host = normalizeHost(serverUrl);
  if (!host) return;
  const tasks = [];
  if (promptId) {
    tasks.push(
      smartHttpJson({
        url: `${host}/queue`,
        method: 'POST',
        body: { delete: [String(promptId)] },
        timeoutMs: 6000,
      }).catch(() => {})
    );
  }
  tasks.push(
    smartHttpJson({
      url: `${host}/interrupt`,
      method: 'POST',
      body: {},
      timeoutMs: 8000,
    }).catch(() => {})
  );
  await Promise.allSettled(tasks);
}

export async function generateWithComfyUI({ comfyConfig, customWorkflowJson = '', positivePrompt, negativePrompt, seed, onProgress = () => {}, onReviewPrompt = null, signal = null, onPromptQueued = null }) {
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
  if (!customWorkflowJson) {
    throw new Error('请先点「+ 导入」选择一个 ComfyUI 工作流 (API JSON) 后再生图');
  }
  const wfId = comfyConfig.workflowId || '';
  const allOverrides = (comfyConfig.workflowStageOverrides && typeof comfyConfig.workflowStageOverrides === 'object')
    ? comfyConfig.workflowStageOverrides
    : {};
  const promptGraph = injectCustomWorkflow(customWorkflowJson, {
    baseModel: (comfyConfig.checkpoint || '').trim(),
    baseModelType: comfyConfig.baseModelType || 'diffusion',
    selectedLoras, overrideWorkflowLoras: selectedLoras.length > 0,
    positive: positivePrompt.trim(), negative: (negativePrompt || '').trim(),
    width, height, steps, cfg, seed: finalSeed,
    sampler: normSample.sampler || '', scheduler: normSample.scheduler || '',
    preserveWorkflowParams: Boolean(comfyConfig.preserveWorkflowParams),
    stageOverrides: (wfId && allOverrides[wfId]) ? allOverrides[wfId] : {},
  });
  const clientId = `huisheng_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const pendingReviews = [];
  const handledReviewKeys = new Set();
  const enqueueReview = (rev) => {
    if (!rev?.key || handledReviewKeys.has(rev.key)) return;
    if (pendingReviews.some((r) => r.key === rev.key)) return;
    pendingReviews.push(rev);
  };
  const reviewSocket = typeof onReviewPrompt === 'function'
    ? await openComfyReviewSocket(host, clientId, enqueueReview)
    : { close: () => {} };
  let pausedMs = 0;
  let aaalicePollEnabled = typeof onReviewPrompt === 'function';
  let currentPromptId = '';
  let activeReview = null;
  const handleAbort = () => {
    if (activeReview) {
      submitComfyReviewDecision(host, clientId, activeReview, { action: 'cancel', selected: [] }).catch(() => {});
    }
    interruptComfyUI(host, currentPromptId).catch(() => {});
  };
  if (signal) {
    if (signal.aborted) {
      reviewSocket.close();
      throw createUserAbortError();
    }
    signal.addEventListener('abort', handleAbort, { once: true });
  }

  try {
    onProgress('已提交生图任务至本地 ComfyUI...');
    const queueRes = await smartHttpJson({ url: `${host}/prompt`, method: 'POST', body: { prompt: promptGraph, client_id: clientId }, timeoutMs: 30000, signal });
    const promptId = queueRes?.prompt_id;
    if (!promptId) throw new Error('ComfyUI 未返回任务编号，请检查工作流或模型名称');
    currentPromptId = String(promptId);
    if (typeof onPromptQueued === 'function') onPromptQueued(currentPromptId);
    if (signal?.aborted) {
      await interruptComfyUI(host, currentPromptId);
      throw createUserAbortError();
    }
    let outputImageInfo = null;
    let firstPassImageInfo = null;
    let reviewFirstPassDataUrl = '';
    let activeAttempts = 0;

    while (activeAttempts < 180) {
      await sleepWithSignal(1200, signal);

      if (aaalicePollEnabled && !pendingReviews.length) {
        try {
          const sessRes = await smartHttpJson({ url: `${host}/aaalice/image-picker/sessions?client_id=${encodeURIComponent(clientId)}`, method: 'GET', timeoutMs: 6000 });
          for (const s of (Array.isArray(sessRes?.sessions) ? sessRes.sessions : [])) {
            if (!s?.session_id) continue;
            enqueueReview({
              provider: 'aaalice',
              key: `aaalice:${s.session_id}`,
              sessionId: String(s.session_id),
              nodeId: String(s.node_id || ''),
              images: Array.isArray(s.images) ? s.images : [],
              selectionMode: s.selection_mode === 'single' ? 'single' : 'multiple',
              instructions: String(s.instructions || ''),
              deadlineEpochMs: Number(s.deadline_epoch_ms) || 0,
              selected: Array.isArray(s.selected) ? s.selected : [],
            });
          }
        } catch (pollErr) {
          const msg = String(pollErr?.message || '');
          if (msg.includes('404') || msg.includes('Not Found')) aaalicePollEnabled = false;
        }
      }

      if (pendingReviews.length && typeof onReviewPrompt === 'function') {
        const review = pendingReviews.shift();
        handledReviewKeys.add(review.key);
        onProgress('阶段出图完成，等待你确认是否继续...');
        activeReview = review;
        const loadedImages = await fetchComfyReviewImages(host, review.images);
        if (signal?.aborted) throw createUserAbortError();
        const pauseStart = performance.now();
        const decision = await onReviewPrompt({ ...review, images: loadedImages });
        pausedMs += Math.max(0, performance.now() - pauseStart);
        activeReview = null;
        await submitComfyReviewDecision(host, clientId, review, decision);
        if (signal?.aborted) throw createUserAbortError();
        if (decision?.action !== 'confirm') {
          const cancelErr = new Error(decision?.action === 'reroll' ? '已中止并准备重抽' : '已中止本次生图');
          cancelErr.isReviewCancel = true;
          cancelErr.reroll = decision?.action === 'reroll';
          throw cancelErr;
        }
        if (!reviewFirstPassDataUrl && loadedImages.length) {
          const chosenIdx = Array.isArray(decision.selected) && decision.selected.length ? decision.selected[0] : 0;
          const chosenImg = loadedImages.find((im) => im.index === chosenIdx) || loadedImages[0];
          if (chosenImg?.dataUrl) reviewFirstPassDataUrl = chosenImg.dataUrl;
        }
        onProgress('已确认，继续执行后续工作流...');
        continue;
      }

      activeAttempts += 1;
      if (signal?.aborted) throw createUserAbortError();
      onProgress(`本地 ComfyUI 渲染中（${Math.round(activeAttempts * 1.2)}s）...`);
      const hist = await smartHttpJson({ url: `${host}/history/${promptId}`, method: 'GET', timeoutMs: 15000, signal });
      if (signal?.aborted) throw createUserAbortError();
      const record = hist?.[promptId];
      if (record?.status?.status_str === 'error') throw new Error('ComfyUI 执行出错，请查看电脑端控制台日志');
      if (record?.outputs) {
        const { finalImg, firstPassImg } = pickComfyOutputImages(promptGraph, record.outputs);
        if (finalImg) {
          outputImageInfo = finalImg;
          firstPassImageInfo = firstPassImg;
          break;
        }
      }
    }

    if (!outputImageInfo) throw new Error('等待 ComfyUI 出图超时，请确认电脑端是否正在排队');
    onProgress('正在拉取成图...');
    const query = new URLSearchParams({ filename: outputImageInfo.filename, subfolder: outputImageInfo.subfolder || '', type: outputImageInfo.type || 'output' }).toString();
    const imgBytes = await smartHttpBinary({ url: `${host}/view?${query}`, method: 'GET', timeoutMs: 60000 });
    const finalMime = detectMediaMime(imgBytes, '', outputImageInfo.filename);
    const finalDataUrl = bytesToDataUrl(imgBytes, finalMime.startsWith('image/') ? finalMime : 'image/png');

    let firstPassDataUrl = reviewFirstPassDataUrl;
    if (!firstPassDataUrl && firstPassImageInfo?.filename) {
      try {
        const fpQuery = new URLSearchParams({
          filename: firstPassImageInfo.filename,
          subfolder: firstPassImageInfo.subfolder || '',
          type: firstPassImageInfo.type || 'temp',
        }).toString();
        const fpBytes = await smartHttpBinary({ url: `${host}/view?${fpQuery}`, method: 'GET', timeoutMs: 30000 });
        const fpMime = detectMediaMime(fpBytes, '', firstPassImageInfo.filename);
        firstPassDataUrl = bytesToDataUrl(fpBytes, fpMime.startsWith('image/') ? fpMime : 'image/png');
      } catch {
        // 一采预览拉取失败不影响二采主成图展示
      }
    }

    return {
      imageDataUrl: finalDataUrl,
      firstPassDataUrl,
      comfyOutput: {
        filename: String(outputImageInfo.filename || ''),
        subfolder: String(outputImageInfo.subfolder || ''),
        type: String(outputImageInfo.type || 'output'),
      },
      seed: finalSeed,
      model: comfyConfig.checkpoint || 'ComfyUI 工作流',
      loraSummary: selectedLoras.filter((l) => l && l.enabled !== false).map((l) => `${l.name || l.fileName}:${l.strength}`).join(', '),
      width, height, steps, cfg,
      pausedMs: Math.round(pausedMs),
      positivePrompt: positivePrompt.trim(), negative: (negativePrompt || '').trim(),
    };
  } finally {
    if (signal) signal.removeEventListener('abort', handleAbort);
    reviewSocket.close();
  }
}

function buildMultipartFormBody(fields, boundary) {
  const parts = [];
  for (const [key, val] of Object.entries(fields)) {
    if (val === undefined || val === null) continue;
    parts.push(`--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${String(val)}\r\n`);
  }
  parts.push(`--${boundary}--\r\n`);
  return parts.join('');
}

export async function saveLoraManagerRecipe(serverUrl, {
  name,
  tags = [],
  loras = [],
  baseModel = '',
  imageDataUrl = '',
  genParams = null,
} = {}) {
  const host = normalizeHost(serverUrl);
  if (!host) throw new Error('请先在「接口配置」中填写本地 ComfyUI 地址');
  const title = String(name || '').trim();
  if (!title) throw new Error('请填写配方名称');

  let rawBase64 = '';
  let ext = '.png';
  const dataUrl = String(imageDataUrl || '').trim();
  const dataMatch = dataUrl.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/);
  if (dataMatch) {
    const fmt = dataMatch[1].toLowerCase();
    ext = fmt === 'jpeg' || fmt === 'jpg' ? '.jpg' : fmt === 'webp' ? '.webp' : '.png';
    rawBase64 = dataMatch[2];
  } else if (dataUrl && !dataUrl.startsWith('http')) {
    rawBase64 = dataUrl;
  }

  const normalizedLoras = (Array.isArray(loras) ? loras : []).map((l) => {
    const rawFile = String(l.fileName || l.rawFileName || l.name || '').trim();
    const cleanFile = rawFile.replace(/\.[^.]+$/, '').split(/[\\/]/).pop() || rawFile;
    return {
      file_name: cleanFile,
      name: String(l.name || cleanFile).trim(),
      weight: Number.isFinite(Number(l.strength)) ? Number(l.strength) : 0.8,
      exclude: l.enabled === false,
    };
  });

  const metadata = {
    base_model: String(baseModel || '').trim(),
    loras: normalizedLoras,
  };
  if (genParams && typeof genParams === 'object') {
    metadata.gen_params = genParams;
  }

  const boundary = `----EchoCanvasRecipe${Date.now()}${Math.random().toString(36).slice(2, 8)}`;
  const body = buildMultipartFormBody({
    name: title,
    tags: JSON.stringify(Array.isArray(tags) ? tags : []),
    metadata: JSON.stringify(metadata),
    image_base64: rawBase64,
    extension: ext,
  }, boundary);

  const res = await smartHttpJson({
    url: `${host}/api/lm/recipes/save`,
    method: 'POST',
    headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
    body,
    timeoutMs: 30000,
  });
  if (res?.error) {
    throw new Error(String(res.error));
  }
  return res;
}

/**
 * 查询电脑端 LoRA Manager 是否已下载指定 Civitai 版本
 */
export async function checkComfyLoraDownloaded(serverUrl, modelVersionId, modelType = 'lora') {
  const host = normalizeHost(serverUrl);
  if (!host || !modelVersionId) return false;
  const lmType = String(modelType || '').toLowerCase() === 'checkpoint' ? 'checkpoint' : 'lora';
  try {
    const res = await smartHttpJson({
      url: `${host}/api/lm/model-version-download-status?modelType=${lmType}&modelVersionId=${encodeURIComponent(modelVersionId)}`,
      method: 'GET',
      timeoutMs: 4500,
    });
    return Boolean(res?.hasBeenDownloaded);
  } catch {
    return false;
  }
}

/**
 * 通知电脑端 LoRA Manager 直接从 Civitai 下载指定 LoRA 到电脑目录
 */
async function fetchComfyModelRoot(host, modelType = 'lora') {
  const prefix = String(modelType || '').toLowerCase() === 'checkpoint' ? 'checkpoints' : 'loras';
  try {
    const res = await smartHttpJson({
      url: `${host}/api/lm/${prefix}/roots`,
      method: 'GET',
      timeoutMs: 8000,
    });
    const roots = Array.isArray(res?.roots) ? res.roots.filter(Boolean) : [];
    return roots[0] || '';
  } catch {
    return '';
  }
}

export async function downloadCivitaiLoraToComfy(serverUrl, {
  modelId,
  modelVersionId,
  modelType = 'lora',
  relativePath = '',
  useDefaultPaths = true,
} = {}) {
  const host = normalizeHost(serverUrl);
  if (!host) throw new Error('请先在「接口配置 → ComfyUI」填写电脑端地址');
  if (!modelId && !modelVersionId) throw new Error('缺少模型或版本 ID');

  const cleanRel = String(relativePath || '').trim();
  const modelRoot = await fetchComfyModelRoot(host, modelType);

  const sendDownload = async (useDefault) => {
    const payload = {
      model_id: Number(modelId) || undefined,
      model_version_id: Number(modelVersionId) || undefined,
      use_default_paths: Boolean(useDefault && !cleanRel),
    };
    if (modelRoot) {
      payload.model_root = modelRoot;
    }
    if (cleanRel) {
      payload.relative_path = cleanRel;
    }
    const res = await smartHttpJson({
      url: `${host}/api/lm/download-model`,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      timeoutMs: 300000,
    });
    if (res && res.success === false) {
      throw new Error(String(res.error || '电脑端下载失败，请检查 LoRA Manager 日志'));
    }
    return res;
  };

  try {
    return await sendDownload(Boolean(useDefaultPaths && !cleanRel));
  } catch (err) {
    const msg = String(err?.message || '');
    if (useDefaultPaths && !cleanRel && modelRoot && /save directory|default.*path|destination folder/i.test(msg)) {
      return await sendDownload(false);
    }
    if (msg.includes('401') || /early access/i.test(msg)) {
      throw new Error('该模型为 Civitai 早鸟/需登录解锁内容，请确认电脑端 LoRA Manager 已配置 API Key 或先解锁');
    }
    if (msg.includes('429') || /rate.?limit/i.test(msg)) {
      throw new Error('Civitai 下载请求过于频繁，请稍后再试');
    }
    throw err;
  }
}
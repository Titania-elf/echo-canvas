/**
 * 原生能力桥接层：
 * 1. 自动识别安卓 Capacitor 环境，通过原生 Http 通道发请求（彻底绕开跨域限制，支持局域网 ComfyUI）
 * 2. 一键保存图片到手机系统相册「Pictures/回声绘境」
 * 3. 图片压缩与 Base64 转换工具
 */

function getCapHttp() {
  return window.Capacitor?.Plugins?.CapacitorHttp || null;
}

function getGallerySaver() {
  return window.Capacitor?.Plugins?.GallerySaver || null;
}

export function isNativeAndroid() {
  return Boolean(window.Capacitor?.isNativePlatform?.());
}

export function hasNativeHttp() {
  return Boolean(getCapHttp());
}

export function uint8ToBase64(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function base64ToUint8(base64) {
  const raw = String(base64 || '');
  const commaIdx = raw.indexOf(',');
  let pure = (commaIdx >= 0 ? raw.slice(commaIdx + 1) : raw).replace(/\s+/g, '');
  if (pure.includes('-') || pure.includes('_')) {
    pure = pure.replace(/-/g, '+').replace(/_/g, '/');
  }
  const pad = pure.length % 4;
  if (pad === 2) pure += '==';
  else if (pad === 3) pure += '=';
  const binary = atob(pure);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function bytesToDataUrl(bytes, mime = 'image/png') {
  return `data:${mime};base64,${uint8ToBase64(bytes)}`;
}

function getHeaderCaseInsensitive(headers, name) {
  if (!headers) return '';
  const target = String(name || '').toLowerCase();
  if (typeof headers.get === 'function') {
    return String(headers.get(name) || headers.get(target) || '');
  }
  if (typeof headers === 'object') {
    for (const [k, v] of Object.entries(headers)) {
      if (String(k).toLowerCase() === target) {
        return Array.isArray(v) ? String(v[0] || '') : String(v || '');
      }
    }
  }
  return '';
}

export function detectMediaMime(bytes, headerContentType = '', url = '') {
  if (bytes && bytes.length >= 4) {
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return 'image/gif';
    if (bytes[0] === 0x42 && bytes[1] === 0x4d) return 'image/bmp';
    if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'video/webm';
    if (
      bytes.length >= 12
      && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
      && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
    ) {
      return 'image/webp';
    }
    if (
      bytes.length >= 12
      && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70
    ) {
      const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]).toLowerCase();
      if (brand === 'avif' || brand === 'avis' || brand === 'mif1') return 'image/avif';
      return 'video/mp4';
    }
    const headLen = Math.min(bytes.length, 256);
    let headStr = '';
    for (let i = 0; i < headLen; i += 1) {
      const c = bytes[i];
      if (c === 0) { headStr = ''; break; }
      headStr += String.fromCharCode(c);
    }
    const trimmedHead = headStr.trimStart().toLowerCase();
    if (trimmedHead.startsWith('<svg') || (trimmedHead.startsWith('<?xml') && trimmedHead.includes('<svg'))) {
      return 'image/svg+xml';
    }
  }

  const cleanHeader = String(headerContentType || '').split(';')[0].trim().toLowerCase();
  if (cleanHeader && cleanHeader !== 'application/octet-stream') {
    return cleanHeader;
  }

  const cleanUrl = String(url || '').split(/[?#]/)[0].toLowerCase();
  if (cleanUrl.endsWith('.webp')) return 'image/webp';
  if (cleanUrl.endsWith('.jpg') || cleanUrl.endsWith('.jpeg')) return 'image/jpeg';
  if (cleanUrl.endsWith('.png')) return 'image/png';
  if (cleanUrl.endsWith('.gif')) return 'image/gif';
  if (cleanUrl.endsWith('.avif')) return 'image/avif';
  if (cleanUrl.endsWith('.bmp')) return 'image/bmp';
  if (cleanUrl.endsWith('.svg')) return 'image/svg+xml';
  if (cleanUrl.endsWith('.mp4') || cleanUrl.endsWith('.m4v') || cleanUrl.endsWith('.mov')) return 'video/mp4';
  if (cleanUrl.endsWith('.webm')) return 'video/webm';
  return cleanHeader || 'application/octet-stream';
}

function makeAbortError(msg = '已停止生成') {
  const err = new Error(msg);
  err.name = 'AbortError';
  return err;
}

/**
 * 获取支持真正流式传输与 AbortSignal 中断的 WebView 原生 fetch
 * CapacitorHttp 开启全局拦截时会把原始 fetch 保留在 window.CapacitorWebFetch
 */
export function getStreamingFetch() {
  if (typeof window !== 'undefined' && typeof window.CapacitorWebFetch === 'function') {
    return window.CapacitorWebFetch.bind(window);
  }
  return fetch.bind(globalThis);
}

/**
 * 发起 JSON 请求（自动适配安卓原生通道与浏览器通道，支持外部 AbortSignal）
 */
export async function smartHttpJson({ url, method = 'GET', headers = {}, body = undefined, timeoutMs = 60000, signal = null }) {
  if (signal?.aborted) {
    throw makeAbortError();
  }
  const capHttp = getCapHttp();
  if (capHttp) {
    const options = {
      url,
      method,
      headers: { ...headers },
      connectTimeout: timeoutMs,
      readTimeout: timeoutMs,
      responseType: 'json',
    };
    if (body !== undefined) {
      options.data = body;
      if (!options.headers['Content-Type'] && !options.headers['content-type']) {
        options.headers['Content-Type'] = 'application/json';
      }
    }
    let onAbort = null;
    const reqPromise = capHttp.request(options);
    const res = signal
      ? await Promise.race([
          reqPromise,
          new Promise((_, reject) => {
            onAbort = () => reject(makeAbortError());
            signal.addEventListener('abort', onAbort, { once: true });
          }),
        ]).finally(() => {
          if (onAbort) signal.removeEventListener('abort', onAbort);
        })
      : await reqPromise;
    if (signal?.aborted) {
      throw makeAbortError();
    }
    if (res.status < 200 || res.status >= 300) {
      const detail = typeof res.data === 'string' ? res.data : JSON.stringify(res.data || {});
      throw new Error(`请求失败 (${res.status})：${detail.slice(0, 220)}`);
    }
    if (typeof res.data === 'string') {
      try {
        return JSON.parse(res.data);
      } catch {
        return res.data;
      }
    }
    return res.data;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onExternalAbort = () => controller.abort();
  if (signal) {
    signal.addEventListener('abort', onExternalAbort, { once: true });
  }
  try {
    const fetchInit = {
      method,
      headers: { ...headers },
      signal: controller.signal,
    };
    if (body !== undefined) {
      fetchInit.body = typeof body === 'string' ? body : JSON.stringify(body);
      if (!fetchInit.headers['Content-Type'] && !fetchInit.headers['content-type']) {
        fetchInit.headers['Content-Type'] = 'application/json';
      }
    }
    const res = await fetch(url, fetchInit);
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`请求失败 (${res.status})：${text.slice(0, 220)}`);
    }
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onExternalAbort);
  }
}

/**
 * 发起二进制响应请求并返回元信息（字节数组 + Content-Type + 状态码）
 */
export async function smartHttpBinaryWithMeta({ url, method = 'GET', headers = {}, body = undefined, timeoutMs = 120000 }) {
  const capHttp = getCapHttp();
  if (capHttp) {
    const options = {
      url,
      method,
      headers: { ...headers },
      connectTimeout: timeoutMs,
      readTimeout: timeoutMs,
      responseType: 'arraybuffer',
    };
    if (body !== undefined) {
      options.data = body;
      if (!options.headers['Content-Type'] && !options.headers['content-type']) {
        options.headers['Content-Type'] = 'application/json';
      }
    }
    const res = await capHttp.request(options);
    if (res.status < 200 || res.status >= 300) {
      let msg = '';
      try {
        msg = typeof res.data === 'string' ? atob(res.data.replace(/\s+/g, '')).slice(0, 220) : JSON.stringify(res.data);
      } catch {
        msg = String(res.data || '').slice(0, 220);
      }
      throw new Error(`生图请求失败 (${res.status})：${msg}`);
    }
    const contentType = getHeaderCaseInsensitive(res.headers, 'content-type');
    if (typeof res.data === 'string') {
      return { bytes: base64ToUint8(res.data), contentType, status: res.status };
    }
    if (res.data instanceof ArrayBuffer) {
      return { bytes: new Uint8Array(res.data), contentType, status: res.status };
    }
    if (ArrayBuffer.isView(res.data)) {
      return { bytes: new Uint8Array(res.data.buffer, res.data.byteOffset, res.data.byteLength), contentType, status: res.status };
    }
    if (typeof Blob !== 'undefined' && res.data instanceof Blob) {
      const buf = await res.data.arrayBuffer();
      return { bytes: new Uint8Array(buf), contentType: contentType || res.data.type || '', status: res.status };
    }
    throw new Error('无法解析返回的二进制图片数据');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const fetchInit = {
      method,
      headers: { ...headers },
      signal: controller.signal,
    };
    if (body !== undefined) {
      fetchInit.body = typeof body === 'string' ? body : JSON.stringify(body);
      if (!fetchInit.headers['Content-Type'] && !fetchInit.headers['content-type']) {
        fetchInit.headers['Content-Type'] = 'application/json';
      }
    }
    const res = await fetch(url, fetchInit);
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`生图请求失败 (${res.status})：${errText.slice(0, 220)}`);
    }
    const buf = await res.arrayBuffer();
    return {
      bytes: new Uint8Array(buf),
      contentType: getHeaderCaseInsensitive(res.headers, 'content-type'),
      status: res.status,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 发起二进制响应请求（用于接收 NovelAI ZIP 或 ComfyUI PNG）
 */
export async function smartHttpBinary(params) {
  const { bytes } = await smartHttpBinaryWithMeta(params);
  return bytes;
}

/**
 * 保存图片到手机系统相册（安卓原生 MediaStore；浏览器环境自动触发下载）
 */
export async function saveImageToSystemGallery(dataUrl, fileName = `huisheng_${Date.now()}.png`) {
  const mimeMatch = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,/);
  const mimeType = mimeMatch ? mimeMatch[1] : 'image/png';
  const saver = getGallerySaver();

  if (saver) {
    return await saver.saveImage({
      base64: dataUrl,
      fileName,
      mimeType,
    });
  }

  // Fallback for browser preview
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  return { saved: true, album: '浏览器下载目录', fileName };
}

/**
 * 将用户选中的本地图片文件压缩为合适尺寸的 DataURL，节省内存与视觉 API 流量
 */
export function compressImageFile(file, maxSide = 1024, quality = 0.86) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('图片格式无法解析'));
      img.onload = () => {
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
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

/**
 * 将已有的图片 DataURL 压缩为较轻量的 JPEG，用于工坊对话历史持久化保存
 */
export function compressImageDataUrl(dataUrl, maxSide = 960, quality = 0.82) {
  return new Promise((resolve) => {
    const src = String(dataUrl || '');
    if (!src.startsWith('data:image/')) {
      resolve(src);
      return;
    }
    const img = new Image();
    img.onerror = () => resolve(src);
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
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const out = canvas.toDataURL('image/jpeg', quality);
        resolve(out && out.length < src.length ? out : src);
      } catch {
        resolve(src);
      }
    };
    img.src = src;
  });
}

function getExtFromMime(mime = '') {
  const m = String(mime || '').toLowerCase();
  if (m === 'image/jpeg' || m === 'image/jpg') return 'jpg';
  if (m === 'image/webp') return 'webp';
  if (m === 'image/gif') return 'gif';
  if (m === 'image/avif') return 'avif';
  return 'png';
}

/**
 * 转换分享图片的格式（original 保留原图与原始元数据；jpg / webp 通过 Canvas 重编码剥离 PNG 生图元数据）
 */
export function convertImageForShare(dataUrl, format = 'original', baseFileName = `huisheng_${Date.now()}`) {
  const src = String(dataUrl || '');
  const origMimeMatch = src.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,/i);
  const origMime = origMimeMatch ? origMimeMatch[1].toLowerCase() : 'image/png';
  const cleanBase = String(baseFileName || `huisheng_${Date.now()}`).replace(/\.[a-z0-9]+$/i, '');

  if (!format || format === 'original') {
    const ext = getExtFromMime(origMime);
    return Promise.resolve({
      dataUrl: src,
      mimeType: origMime,
      ext,
      fileName: `${cleanBase}.${ext}`,
    });
  }

  const targetMime = format === 'webp' ? 'image/webp' : 'image/jpeg';
  const targetExt = format === 'webp' ? 'webp' : 'jpg';
  const quality = format === 'webp' ? 0.92 : 0.94;

  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onerror = () => reject(new Error('图片解码失败，无法转换格式'));
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, img.naturalWidth || img.width);
        canvas.height = Math.max(1, img.naturalHeight || img.height);
        const ctx = canvas.getContext('2d');
        if (targetMime === 'image/jpeg') {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        let outUrl = canvas.toDataURL(targetMime, quality);
        let actualMime = targetMime;
        let actualExt = targetExt;
        // Fallback if WebView doesn't support encoding WebP
        if (targetMime === 'image/webp' && !outUrl.startsWith('data:image/webp')) {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          outUrl = canvas.toDataURL('image/jpeg', 0.94);
          actualMime = 'image/jpeg';
          actualExt = 'jpg';
        }
        resolve({
          dataUrl: outUrl,
          mimeType: actualMime,
          ext: actualExt,
          fileName: `${cleanBase}.${actualExt}`,
        });
      } catch (err) {
        reject(err);
      }
    };
    img.src = src;
  });
}

/**
 * 格式化 Discord 普通代码块提示词（自动截断在 1950 字符内，防止超限）
 */
export function formatDiscordPromptBlock(promptText) {
  const clean = String(promptText || '').trim().replaceAll('```', '`\u200b``');
  if (!clean) return '';
  const body = clean.length > 1940 ? `${clean.slice(0, 1937)}...` : clean;
  return `\`\`\`\n${body}\n\`\`\``;
}

/**
 * 通过 Discord Webhook 一键直发单张或多张图片（每条消息最多 10 张，超出自动分批；批量时不附带提示词）
 */
export async function shareImagesToDiscordWebhook({
  webhookUrl,
  items = [],
  promptText = '',
  includePrompt = false,
  onBatchProgress = null,
}) {
  const url = String(webhookUrl || '').trim();
  if (!/^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/api\/webhooks\//i.test(url)) {
    throw new Error('请输入有效的 Discord Webhook 链接');
  }
  const validItems = (Array.isArray(items) ? items : []).filter((it) => it && it.dataUrl);
  if (!validItems.length) {
    throw new Error('当前没有可分享的图片');
  }

  const BATCH_SIZE = 10;
  const totalBatches = Math.ceil(validItems.length / BATCH_SIZE);
  const allowPrompt = validItems.length === 1 && includePrompt;

  for (let b = 0; b < totalBatches; b++) {
    const batch = validItems.slice(b * BATCH_SIZE, (b + 1) * BATCH_SIZE);
    if (typeof onBatchProgress === 'function') {
      onBatchProgress(b + 1, totalBatches, batch.length);
    }
    const form = new FormData();
    batch.forEach((item, idx) => {
      const mimeMatch = String(item.dataUrl || '').match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,/);
      const mimeType = mimeMatch ? mimeMatch[1] : 'image/png';
      const bytes = base64ToUint8(item.dataUrl);
      const blob = new Blob([bytes], { type: mimeType });
      const fileName = item.fileName || `huisheng_${Date.now()}_${b * BATCH_SIZE + idx + 1}.png`;
      form.append(`files[${idx}]`, blob, fileName);
    });
    const content = allowPrompt ? formatDiscordPromptBlock(promptText) : '';
    form.append('payload_json', JSON.stringify(content ? { content } : {}));

    const res = await fetch(url, { method: 'POST', body: form });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      const batchNote = totalBatches > 1 ? `（第 ${b + 1}/${totalBatches} 批）` : '';
      throw new Error(`发送到 Discord 失败${batchNote} (${res.status})：${errText.slice(0, 180) || '请检查 Webhook 链接与网络'}`);
    }
  }

  return { sent: true, count: validItems.length, batches: totalBatches };
}

/**
 * 通过 Discord Webhook 一键直发图片（可选附带普通代码块提示词）
 */
export async function shareImageToDiscordWebhook({
  webhookUrl,
  dataUrl,
  fileName = `huisheng_${Date.now()}.png`,
  promptText = '',
  includePrompt = false,
}) {
  return await shareImagesToDiscordWebhook({
    webhookUrl,
    items: [{ dataUrl, fileName }],
    promptText,
    includePrompt,
  });
}

/**
 * 通过手机系统分享面板或浏览器原生分享发送单张或多张图片
 */
export async function shareImagesViaSystem({
  items = [],
  text = '',
}) {
  const validItems = (Array.isArray(items) ? items : []).filter((it) => it && it.dataUrl);
  if (!validItems.length) {
    throw new Error('当前没有可分享的图片');
  }
  if (validItems.length === 1) {
    return await shareImageViaSystem({
      dataUrl: validItems[0].dataUrl,
      fileName: validItems[0].fileName,
      text,
    });
  }

  const saver = getGallerySaver();
  const prepared = validItems.map((item, idx) => {
    const mimeMatch = String(item.dataUrl || '').match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,/);
    const mimeType = mimeMatch ? mimeMatch[1] : 'image/png';
    return {
      base64: item.dataUrl,
      fileName: item.fileName || `huisheng_${Date.now()}_${idx + 1}.png`,
      mimeType,
    };
  });

  if (saver && typeof saver.shareImages === 'function') {
    return await saver.shareImages({
      items: prepared,
      text: '',
    });
  }

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    const files = prepared.map((item) => new File([base64ToUint8(item.base64)], item.fileName, { type: item.mimeType }));
    const shareData = { files };
    if (!navigator.canShare || navigator.canShare(shareData)) {
      await navigator.share(shareData);
      return { shared: true, count: files.length };
    }
  }

  throw new Error('当前环境暂不支持系统批量分享多图，请使用 Discord Webhook 一键直发，或更新安卓 APP 后使用。');
}

/**
 * 通过手机系统分享面板或浏览器原生分享发送图片（可选附带提示词文本）
 */
export async function shareImageViaSystem({
  dataUrl,
  fileName = `huisheng_${Date.now()}.png`,
  text = '',
}) {
  const mimeMatch = String(dataUrl || '').match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,/);
  const mimeType = mimeMatch ? mimeMatch[1] : 'image/png';
  const saver = getGallerySaver();

  if (saver && typeof saver.shareImage === 'function') {
    return await saver.shareImage({
      base64: dataUrl,
      fileName,
      mimeType,
      text: text || '',
    });
  }

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    const bytes = base64ToUint8(dataUrl);
    const file = new File([bytes], fileName, { type: mimeType });
    const shareData = { files: [file] };
    if (text) shareData.text = text;
    if (!navigator.canShare || navigator.canShare(shareData)) {
      await navigator.share(shareData);
      return { shared: true };
    }
  }

  throw new Error('当前浏览器不支持系统分享图片，请配置 Discord Webhook 一键直发，或在安卓 APP 内使用系统分享。');
}


/**
 * 发起页面请求并返回正文与跳转后的最终地址（用于展开 pin.it 短链等）
 */
export async function smartHttpPage({ url, method = 'GET', headers = {}, timeoutMs = 20000 }) {
  const capHttp = getCapHttp();
  if (capHttp) {
    const res = await capHttp.request({
      url, method, headers: { ...headers },
      connectTimeout: timeoutMs, readTimeout: timeoutMs, responseType: 'text',
    });
    if (res.status < 200 || res.status >= 300) throw new Error(`请求失败 (${res.status})`);
    const text = typeof res.data === 'string' ? res.data : JSON.stringify(res.data || '');
    return { text, url: String(res.url || url), status: res.status };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { method, headers: { ...headers }, signal: controller.signal });
    const text = await res.text();
    if (!res.ok) throw new Error(`请求失败 (${res.status})`);
    return { text, url: String(res.url || url), status: res.status };
  } finally { clearTimeout(timer); }
}

/**
 * 发起纯文本/XML/HTML 请求（用于 Pinterest 公开画板与单图链接解析）
 */
export async function smartHttpText({ url, method = 'GET', headers = {}, timeoutMs = 20000 }) {
  const capHttp = getCapHttp();
  if (capHttp) {
    const res = await capHttp.request({
      url,
      method,
      headers: { ...headers },
      connectTimeout: timeoutMs,
      readTimeout: timeoutMs,
      responseType: 'text',
    });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`请求失败 (${res.status})`);
    }
    return typeof res.data === 'string' ? res.data : JSON.stringify(res.data || '');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { method, headers: { ...headers }, signal: controller.signal });
    const text = await res.text();
    if (!res.ok) throw new Error(`请求失败 (${res.status})`);
    return text;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 获取冷启动时通过系统「分享」或「送到绘境」传入的内容
 */
export async function consumePendingShare() {
  const saver = getGallerySaver();
  if (!saver || typeof saver.consumePendingShare !== 'function') return null;
  try {
    const res = await saver.consumePendingShare();
    return res?.hasShare ? res.payload : null;
  } catch {
    return null;
  }
}

/**
 * 监听热启动时通过系统「分享」或「送到绘境」实时传入的内容
 */
export function onIncomingShare(handler) {
  const saver = getGallerySaver();
  if (!saver || typeof saver.addListener !== 'function') return () => {};
  let handle = null;
  Promise.resolve(saver.addListener('incomingShare', (payload) => {
    if (payload) handler(payload);
  })).then((h) => { handle = h; }).catch(() => {});
  return () => {
    try { handle?.remove?.(); } catch {}
  };
}

/**
 * 读取系统剪贴板文本（优先安卓原生通道，网页端降级到浏览器剪贴板）
 */
export async function readClipboardText() {
  const saver = getGallerySaver();
  if (saver && typeof saver.readClipboardText === 'function') {
    try {
      const res = await saver.readClipboardText();
      return String(res?.text || '');
    } catch {
      return '';
    }
  }
  if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
    try {
      return String((await navigator.clipboard.readText()) || '');
    } catch {
      return '';
    }
  }
  return '';
}

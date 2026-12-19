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

export function uint8ToBase64(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function base64ToUint8(base64) {
  const pure = base64.includes(',') ? base64.split(',')[1] : base64;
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

/**
 * 发起 JSON 请求（自动适配安卓原生通道与浏览器通道）
 */
export async function smartHttpJson({ url, method = 'GET', headers = {}, body = undefined, timeoutMs = 60000 }) {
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
    const res = await capHttp.request(options);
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
  }
}

/**
 * 发起二进制响应请求（用于接收 NovelAI ZIP 或 ComfyUI PNG）
 */
export async function smartHttpBinary({ url, method = 'GET', headers = {}, body = undefined, timeoutMs = 120000 }) {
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
        msg = typeof res.data === 'string' ? atob(res.data).slice(0, 220) : JSON.stringify(res.data);
      } catch {
        msg = String(res.data || '').slice(0, 220);
      }
      throw new Error(`生图请求失败 (${res.status})：${msg}`);
    }
    if (typeof res.data === 'string') {
      return base64ToUint8(res.data);
    }
    if (res.data instanceof ArrayBuffer) {
      return new Uint8Array(res.data);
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
    return new Uint8Array(buf);
  } finally {
    clearTimeout(timer);
  }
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
 * 格式化 Discord 普通代码块提示词（自动截断在 1950 字符内，防止超限）
 */
export function formatDiscordPromptBlock(promptText) {
  const clean = String(promptText || '').trim().replaceAll('```', '`\u200b``');
  if (!clean) return '';
  const body = clean.length > 1940 ? `${clean.slice(0, 1937)}...` : clean;
  return `\`\`\`\n${body}\n\`\`\``;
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
  const url = String(webhookUrl || '').trim();
  if (!/^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/api\/webhooks\//i.test(url)) {
    throw new Error('请输入有效的 Discord Webhook 链接');
  }
  const mimeMatch = String(dataUrl || '').match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,/);
  const mimeType = mimeMatch ? mimeMatch[1] : 'image/png';
  const bytes = base64ToUint8(dataUrl);
  const blob = new Blob([bytes], { type: mimeType });

  const form = new FormData();
  form.append('files[0]', blob, fileName);
  const content = includePrompt ? formatDiscordPromptBlock(promptText) : '';
  form.append('payload_json', JSON.stringify(content ? { content } : {}));

  const res = await fetch(url, { method: 'POST', body: form });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`发送到 Discord 失败 (${res.status})：${errText.slice(0, 180) || '请检查 Webhook 链接与网络'}`);
  }
  return { sent: true };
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

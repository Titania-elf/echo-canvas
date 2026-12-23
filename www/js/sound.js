/**
 * 纯前端 Web Audio API 出图提示音模块（零外部音频文件，支持 OTA 热更新）
 * - 在用户点击「绘制」时通过 unlockAudio() 预先唤醒 AudioContext，绕过 WebView 自动播放限制
 * - 提供多种柔和合成音效，区分「最终出图完成」与「一采待确认」两种时机
 */

export const SOUND_PRESETS = [
  { id: 'chime', label: '清脆风铃' },
  { id: 'dingdong', label: '柔和叮咚' },
  { id: 'droplet', label: '水滴清音' },
  { id: 'marimba', label: '木琴轻敲' },
];

let sharedAudioCtx = null;

function getAudioContext() {
  if (typeof window === 'undefined') return null;
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx) {
    try {
      sharedAudioCtx = new AudioCtx();
    } catch {
      return null;
    }
  }
  return sharedAudioCtx;
}

/**
 * 必须在用户手势回调（如点击绘制、试听）中同步调用，解锁 WebView 音频上下文
 */
export function unlockAudio() {
  const ctx = getAudioContext();
  if (!ctx) return false;
  try {
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    const buf = ctx.createBuffer(1, 1, 22050);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    src.start(0);
    return true;
  } catch {
    return false;
  }
}

function scheduleTone(ctx, {
  freq,
  endFreq = null,
  startOffset = 0,
  duration = 0.35,
  type = 'sine',
  gainPeak = 0.25,
  attack = 0.012,
}) {
  const now = ctx.currentTime + startOffset;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  if (endFreq && endFreq !== freq) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration * 0.65);
  }

  const peak = Math.max(0.001, Math.min(0.9, gainPeak));
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(peak, now + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration + 0.02);
}

function renderPresetNotes(ctx, preset, vol, kind) {
  const isReview = kind === 'review';
  const v = Math.max(0.05, Math.min(1, Number(vol) || 0.75));

  if (preset === 'dingdong') {
    if (isReview) {
      scheduleTone(ctx, { freq: 659.25, startOffset: 0, duration: 0.32, type: 'sine', gainPeak: 0.28 * v });
      scheduleTone(ctx, { freq: 1318.5, startOffset: 0, duration: 0.2, type: 'sine', gainPeak: 0.08 * v });
    } else {
      scheduleTone(ctx, { freq: 659.25, startOffset: 0, duration: 0.36, type: 'sine', gainPeak: 0.28 * v });
      scheduleTone(ctx, { freq: 1318.5, startOffset: 0, duration: 0.22, type: 'sine', gainPeak: 0.07 * v });
      scheduleTone(ctx, { freq: 523.25, startOffset: 0.17, duration: 0.48, type: 'sine', gainPeak: 0.26 * v });
      scheduleTone(ctx, { freq: 1046.5, startOffset: 0.17, duration: 0.28, type: 'sine', gainPeak: 0.06 * v });
    }
    return;
  }

  if (preset === 'droplet') {
    if (isReview) {
      scheduleTone(ctx, { freq: 720, endFreq: 1180, startOffset: 0, duration: 0.22, type: 'sine', gainPeak: 0.26 * v, attack: 0.008 });
    } else {
      scheduleTone(ctx, { freq: 620, endFreq: 980, startOffset: 0, duration: 0.18, type: 'sine', gainPeak: 0.24 * v, attack: 0.008 });
      scheduleTone(ctx, { freq: 880, endFreq: 1480, startOffset: 0.13, duration: 0.28, type: 'sine', gainPeak: 0.28 * v, attack: 0.008 });
    }
    return;
  }

  if (preset === 'marimba') {
    if (isReview) {
      scheduleTone(ctx, { freq: 880, startOffset: 0, duration: 0.24, type: 'triangle', gainPeak: 0.24 * v, attack: 0.006 });
    } else {
      scheduleTone(ctx, { freq: 783.99, startOffset: 0, duration: 0.24, type: 'triangle', gainPeak: 0.24 * v, attack: 0.006 });
      scheduleTone(ctx, { freq: 1046.5, startOffset: 0.11, duration: 0.3, type: 'triangle', gainPeak: 0.24 * v, attack: 0.006 });
      scheduleTone(ctx, { freq: 1318.5, startOffset: 0.22, duration: 0.38, type: 'sine', gainPeak: 0.2 * v, attack: 0.008 });
    }
    return;
  }

  // 默认：chime（清脆风铃）
  if (isReview) {
    scheduleTone(ctx, { freq: 987.77, startOffset: 0, duration: 0.38, type: 'sine', gainPeak: 0.22 * v });
    scheduleTone(ctx, { freq: 1975.53, startOffset: 0, duration: 0.22, type: 'sine', gainPeak: 0.06 * v });
  } else {
    scheduleTone(ctx, { freq: 880.0, startOffset: 0, duration: 0.42, type: 'sine', gainPeak: 0.22 * v });
    scheduleTone(ctx, { freq: 1108.73, startOffset: 0.1, duration: 0.45, type: 'sine', gainPeak: 0.21 * v });
    scheduleTone(ctx, { freq: 1318.51, startOffset: 0.2, duration: 0.56, type: 'sine', gainPeak: 0.24 * v });
    scheduleTone(ctx, { freq: 2637.02, startOffset: 0.2, duration: 0.3, type: 'sine', gainPeak: 0.05 * v });
  }
}

/**
 * 播放提示音（可选触发轻震动）
 * @param {object} opts
 * @param {string} [opts.preset='chime']
 * @param {number} [opts.volume=0.75] 0..1
 * @param {'complete'|'review'} [opts.kind='complete']
 * @param {boolean} [opts.vibrate=false]
 */
export async function playNotificationSound({
  preset = 'chime',
  volume = 0.75,
  kind = 'complete',
  vibrate = false,
} = {}) {
  if (vibrate && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(kind === 'review' ? 45 : [50, 40, 70]);
    } catch {}
  }

  const ctx = getAudioContext();
  if (!ctx) return false;

  try {
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    renderPresetNotes(ctx, preset, volume, kind);
    return true;
  } catch {
    return false;
  }
}

import { BUILD_INFO } from './version.js';
import { isNativeAndroid, smartHttpJson } from './native-bridge.js';

function getUpdaterPlugin() {
  return window.Capacitor?.Plugins?.AppUpdater || null;
}

export function getLocalBuildInfo() {
  return BUILD_INFO;
}

export function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function appendCacheBust(url) {
  const raw = String(url || '').trim();
  if (!raw) return '';
  const sep = raw.includes('?') ? '&' : '?';
  return `${raw}${sep}_t=${Date.now()}`;
}

export async function confirmBundleReady() {
  const plugin = getUpdaterPlugin();
  if (!plugin || typeof plugin.confirmBundleReady !== 'function') {
    return { confirmed: true, rolledBackFrom: '' };
  }
  try {
    return await plugin.confirmBundleReady();
  } catch {
    return { confirmed: false, rolledBackFrom: '' };
  }
}

export async function getNativeUpdateState() {
  const plugin = getUpdaterPlugin();
  if (plugin && typeof plugin.getUpdateState === 'function') {
    try {
      const state = await plugin.getUpdateState();
      return {
        isNative: true,
        appVersion: state.appVersion || BUILD_INFO.appVersion,
        versionCode: Number(state.versionCode || 0),
        nativeVersion: Number(state.nativeVersion || BUILD_INFO.nativeVersion || 1),
        isUsingOta: Boolean(state.isUsingOta),
        activeBundleId: state.activeBundleId || '',
        hasStagedBundle: Boolean(state.hasStagedBundle),
        stagedBundleId: state.stagedBundleId || '',
        stagedAppVersion: state.stagedAppVersion || '',
        stagedChangelog: state.stagedChangelog || '',
        failedBundleId: state.failedBundleId || '',
        rolledBackFrom: state.rolledBackFrom || '',
        hasDownloadedApk: Boolean(state.hasDownloadedApk),
        downloadedApkVersion: state.downloadedApkVersion || '',
        canRequestPackageInstalls: state.canRequestPackageInstalls !== false,
      };
    } catch {
      // Fall through to default native state
    }
  }
  return {
    isNative: isNativeAndroid(),
    appVersion: BUILD_INFO.appVersion,
    versionCode: 0,
    nativeVersion: Number(BUILD_INFO.nativeVersion || 1),
    isUsingOta: false,
    activeBundleId: '',
    hasStagedBundle: false,
    stagedBundleId: '',
    stagedAppVersion: '',
    stagedChangelog: '',
    failedBundleId: '',
    rolledBackFrom: '',
    hasDownloadedApk: false,
    downloadedApkVersion: '',
    canRequestPackageInstalls: true,
  };
}

export function onUpdateProgress(handler) {
  const plugin = getUpdaterPlugin();
  if (!plugin || typeof plugin.addListener !== 'function') return () => {};
  let handle = null;
  Promise.resolve(plugin.addListener('updateProgress', (ev) => {
    if (ev) handler(ev);
  })).then((h) => {
    handle = h;
  }).catch(() => {});
  return () => {
    try { handle?.remove?.(); } catch {}
  };
}

export async function checkForUpdates({ customManifestUrl = '', ignoreFailed = false } = {}) {
  const nativeState = await getNativeUpdateState();
  const manifestUrl = String(customManifestUrl || '').trim() || BUILD_INFO.manifestUrl;
  const currentBundleId = nativeState.activeBundleId || BUILD_INFO.bundleId;
  const localNativeVersion = Number(nativeState.nativeVersion || BUILD_INFO.nativeVersion || 1);

  const remote = await smartHttpJson({
    url: appendCacheBust(manifestUrl),
    method: 'GET',
    timeoutMs: 15000,
  });

  if (!remote || typeof remote !== 'object' || !remote.bundleId) {
    throw new Error('更新清单格式无效，请稍后再试');
  }

  const remoteNativeVersion = Number(remote.nativeVersion || 1);
  const remoteMinNative = Number(remote.minNativeVersion || remoteNativeVersion);

  // 1. Check whether a native APK update is required / available
  if (remoteNativeVersion > localNativeVersion || remoteMinNative > localNativeVersion) {
    const apkMetaUrl = remote.apkMetaUrl || BUILD_INFO.apkMetaUrl;
    let apkMeta = null;
    if (apkMetaUrl) {
      try {
        apkMeta = await smartHttpJson({
          url: appendCacheBust(apkMetaUrl),
          method: 'GET',
          timeoutMs: 15000,
        });
      } catch {
        apkMeta = null;
      }
    }

    if (apkMeta && Number(apkMeta.nativeVersion || 0) > localNativeVersion && apkMeta.apkUrl) {
      return {
        status: 'apk_available',
        manifest: remote,
        apkMeta,
        nativeState,
        currentBundleId,
      };
    }

    if (remoteMinNative > localNativeVersion) {
      return {
        status: 'apk_building',
        manifest: remote,
        apkMeta,
        nativeState,
        currentBundleId,
      };
    }
  }

  // 2. Check if already staged locally for the same bundleId
  if (nativeState.hasStagedBundle && nativeState.stagedBundleId === remote.bundleId) {
    return {
      status: 'ota_ready',
      manifest: remote,
      nativeState,
      currentBundleId,
    };
  }

  // 3. Check if a newer Web OTA bundle is available
  if (remote.bundleId !== currentBundleId) {
    if (!ignoreFailed && nativeState.failedBundleId && nativeState.failedBundleId === remote.bundleId) {
      return {
        status: 'skipped_failed',
        manifest: remote,
        nativeState,
        currentBundleId,
      };
    }
    return {
      status: 'ota_available',
      manifest: remote,
      nativeState,
      currentBundleId,
    };
  }

  return {
    status: 'up_to_date',
    manifest: remote,
    nativeState,
    currentBundleId,
  };
}

export async function downloadOtaBundle(manifest) {
  const plugin = getUpdaterPlugin();
  if (!plugin || typeof plugin.downloadOtaBundle !== 'function') {
    throw new Error('仅安卓 APP 支持热更新下载');
  }
  return await plugin.downloadOtaBundle({
    url: manifest.bundleUrl,
    bundleId: manifest.bundleId,
    sha256: manifest.bundleSha256 || '',
    appVersion: manifest.appVersion || '',
    changelog: manifest.changelog || '',
  });
}

export async function applyStagedOta() {
  const plugin = getUpdaterPlugin();
  if (!plugin || typeof plugin.applyStagedBundle !== 'function') {
    window.location.reload();
    return { applied: true };
  }
  return await plugin.applyStagedBundle();
}

export async function resetToBuiltinBundle() {
  const plugin = getUpdaterPlugin();
  if (!plugin || typeof plugin.resetToBuiltin !== 'function') {
    throw new Error('仅安卓 APP 支持回退内置版本');
  }
  return await plugin.resetToBuiltin();
}

export async function downloadAndInstallApk(apkMeta) {
  const plugin = getUpdaterPlugin();
  if (!plugin || typeof plugin.downloadAndInstallApk !== 'function') {
    openReleasePage(apkMeta?.apkUrl || apkMeta?.releasePageUrl || BUILD_INFO.releasePageUrl);
    return { status: 'browser_download' };
  }
  return await plugin.downloadAndInstallApk({
    url: apkMeta.apkUrl,
    sha256: apkMeta.apkSha256 || '',
    fileName: apkMeta.apkFileName || 'huisheng-huijing-latest.apk',
    versionName: apkMeta.appVersion || '',
  });
}

export async function installDownloadedApk() {
  const plugin = getUpdaterPlugin();
  if (!plugin || typeof plugin.installDownloadedApk !== 'function') {
    throw new Error('仅安卓 APP 支持应用内安装');
  }
  return await plugin.installDownloadedApk();
}

export async function openReleasePage(url) {
  const target = String(url || '').trim() || BUILD_INFO.releasePageUrl;
  const plugin = getUpdaterPlugin();
  if (plugin && typeof plugin.openExternalUrl === 'function') {
    return await plugin.openExternalUrl({ url: target });
  }
  window.open(target, '_blank', 'noopener,noreferrer');
  return { opened: true };
}

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { execSync } from 'node:child_process';

const root = process.cwd();
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const updateCfg = pkg.echoUpdate || {};

function runGit(cmd, fallback = '') {
  try {
    return execSync(cmd, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString('utf8').trim();
  } catch {
    return fallback;
  }
}

function getBuildMeta() {
  const fullSha = (process.env.GITHUB_SHA || runGit('git rev-parse HEAD', 'local')).trim();
  const shortSha = fullSha === 'local' ? 'local' : fullSha.slice(0, 7);
  const changelog = (
    process.env.ECHO_CHANGELOG
    || runGit('git log -1 --pretty=%s', '')
    || `版本 ${pkg.version}`
  ).trim();
  const appVersion = String(pkg.version || '1.0.0');
  const nativeVersion = Number(updateCfg.nativeVersion || 1);
  const minNativeVersion = Number(updateCfg.minNativeVersion || nativeVersion);
  const runNumber = Math.max(1, Math.min(9999, Number(process.env.GITHUB_RUN_NUMBER || 1)));
  const versionCode = nativeVersion * 10000 + runNumber;
  const bundleId = `${appVersion}-${shortSha}`;
  const repo = String(updateCfg.repo || 'Titania-elf/echo-canvas');
  const manifestUrl = String(updateCfg.manifestUrl || `https://titania-elf.github.io/echo-canvas/ota/manifest.json`);
  const apkMetaUrl = String(updateCfg.apkMetaUrl || `https://github.com/${repo}/releases/download/latest/apk-meta.json`);
  const releasePageUrl = String(updateCfg.releasePageUrl || `https://github.com/${repo}/releases/tag/latest`);
  const apkDownloadUrl = `https://github.com/${repo}/releases/download/latest/huisheng-huijing-latest.apk`;
  const bundleUrl = manifestUrl.replace(/\/manifest\.json$/i, '/bundle.zip');

  return {
    appVersion,
    nativeVersion,
    minNativeVersion,
    versionCode,
    bundleId,
    commitSha: shortSha,
    changelog,
    builtAt: new Date().toISOString(),
    repo,
    manifestUrl,
    bundleUrl,
    apkMetaUrl,
    apkDownloadUrl,
    releasePageUrl,
  };
}

function renderVersionJs(meta) {
  const payload = {
    appVersion: meta.appVersion,
    nativeVersion: meta.nativeVersion,
    minNativeVersion: meta.minNativeVersion,
    bundleId: meta.bundleId,
    commitSha: meta.commitSha,
    changelog: meta.changelog,
    builtAt: meta.builtAt,
    manifestUrl: meta.manifestUrl,
    apkMetaUrl: meta.apkMetaUrl,
    releasePageUrl: meta.releasePageUrl,
  };
  return `// Auto-generated build metadata (stamped by scripts/build-ota.mjs)
export const BUILD_INFO = ${JSON.stringify(payload, null, 2)};
`;
}

function copyDirRecursive(src, dst, excludeTop = new Set()) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (excludeTop.has(entry.name)) continue;
    const srcPath = path.join(src, entry.name);
    const dstPath = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, dstPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

/* ==================== Pure Node.js ZIP builder (Standard PKZIP, compatible with Java ZipInputStream) ==================== */
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function collectFiles(dir, baseDir = dir, excludeTop = new Set()) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (dir === baseDir && excludeTop.has(entry.name)) continue;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectFiles(abs, baseDir, excludeTop));
    } else if (entry.isFile()) {
      const rel = path.relative(baseDir, abs).split(path.sep).join('/');
      files.push({ abs, rel });
    }
  }
  files.sort((a, b) => a.rel.localeCompare(b.rel));
  return files;
}

function createZipFromDir(sourceDir, outZipPath, excludeTop = new Set(['ota'])) {
  const entries = collectFiles(sourceDir, sourceDir, excludeTop);
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const item of entries) {
    const raw = fs.readFileSync(item.abs);
    const compressed = zlib.deflateRawSync(raw, { level: 9 });
    const useDeflate = compressed.length < raw.length;
    const data = useDeflate ? compressed : raw;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(raw);
    const nameBuf = Buffer.from(item.rel, 'utf8');

    // Local file header (30 bytes + name)
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4); // version needed
    lfh.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(0, 10); // mod time
    lfh.writeUInt16LE(0x5421, 12); // mod date
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(data.length, 18);
    lfh.writeUInt32LE(raw.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);

    localParts.push(lfh, nameBuf, data);

    // Central directory header (46 bytes + name)
    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4); // version made by
    cdh.writeUInt16LE(20, 6); // version needed
    cdh.writeUInt16LE(0x0800, 8); // UTF-8 flag
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt16LE(0, 12);
    cdh.writeUInt16LE(0x5421, 14);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(data.length, 20);
    cdh.writeUInt32LE(raw.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE(0, 38);
    cdh.writeUInt32LE(offset, 42);

    centralParts.push(cdh, nameBuf);
    offset += lfh.length + nameBuf.length + data.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  const zipBuffer = Buffer.concat([...localParts, centralDirBuf, eocd]);
  fs.mkdirSync(path.dirname(outZipPath), { recursive: true });
  fs.writeFileSync(outZipPath, zipBuffer);

  const sha256 = crypto.createHash('sha256').update(zipBuffer).digest('hex');
  return {
    fileCount: entries.length,
    size: zipBuffer.length,
    sha256,
  };
}

function sha256File(filePath) {
  const buf = fs.readFileSync(filePath);
  return {
    size: buf.length,
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
  };
}

/* ==================== CLI Entry ==================== */
const args = process.argv.slice(2);
const meta = getBuildMeta();

function getArgValue(flag) {
  const idx = args.indexOf(flag);
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : null;
}

if (args.includes('--stamp-only')) {
  const target = path.join(root, 'www', 'js', 'version.js');
  fs.writeFileSync(target, renderVersionJs(meta), 'utf8');
  console.log(`[OK] 已写入版本信息 ${target} (bundleId=${meta.bundleId}, nativeVersion=${meta.nativeVersion})`);
  process.exit(0);
}

const apkMetaTarget = getArgValue('--apk-meta');
if (apkMetaTarget) {
  const outPath = getArgValue('--out') || path.join(root, 'dist', 'apk-meta.json');
  const apkAbs = path.resolve(root, apkMetaTarget);
  if (!fs.existsSync(apkAbs)) {
    console.error(`找不到 APK 文件: ${apkAbs}`);
    process.exit(1);
  }
  const { size, sha256 } = sha256File(apkAbs);
  const apkMeta = {
    appVersion: meta.appVersion,
    nativeVersion: meta.nativeVersion,
    versionCode: meta.versionCode,
    bundleId: meta.bundleId,
    commitSha: meta.commitSha,
    changelog: meta.changelog,
    apkUrl: meta.apkDownloadUrl,
    releasePageUrl: meta.releasePageUrl,
    apkFileName: path.basename(apkAbs),
    apkSize: size,
    apkSha256: sha256,
    publishedAt: meta.builtAt,
  };
  fs.mkdirSync(path.dirname(path.resolve(root, outPath)), { recursive: true });
  fs.writeFileSync(path.resolve(root, outPath), JSON.stringify(apkMeta, null, 2), 'utf8');
  console.log(`[OK] 已生成 APK 元数据 ${outPath} (v${meta.appVersion}, nativeVersion=${meta.nativeVersion}, ${(size / 1024 / 1024).toFixed(2)} MB)`);
  process.exit(0);
}

const pagesDirArg = getArgValue('--build-pages-dir');
if (pagesDirArg) {
  const outDir = path.resolve(root, pagesDirArg);
  if (fs.existsSync(outDir)) {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
  copyDirRecursive(path.join(root, 'www'), outDir, new Set(['ota']));
  fs.writeFileSync(path.join(outDir, 'js', 'version.js'), renderVersionJs(meta), 'utf8');

  const otaDir = path.join(outDir, 'ota');
  const bundleZipPath = path.join(otaDir, 'bundle.zip');
  const zipInfo = createZipFromDir(outDir, bundleZipPath, new Set(['ota']));

  const manifest = {
    appVersion: meta.appVersion,
    nativeVersion: meta.nativeVersion,
    minNativeVersion: meta.minNativeVersion,
    bundleId: meta.bundleId,
    commitSha: meta.commitSha,
    changelog: meta.changelog,
    bundleUrl: meta.bundleUrl,
    bundleSize: zipInfo.size,
    bundleSha256: zipInfo.sha256,
    apkMetaUrl: meta.apkMetaUrl,
    apkUrl: meta.apkDownloadUrl,
    releasePageUrl: meta.releasePageUrl,
    publishedAt: meta.builtAt,
  };
  fs.writeFileSync(path.join(otaDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
  console.log(
    `[OK] 已构建 OTA 资源包 ${bundleZipPath} (${zipInfo.fileCount} 文件, ${(zipInfo.size / 1024).toFixed(1)} KB, bundleId=${meta.bundleId})`
  );
  process.exit(0);
}

console.log('用法:');
console.log('  node scripts/build-ota.mjs --stamp-only');
console.log('  node scripts/build-ota.mjs --build-pages-dir dist-pages');
console.log('  node scripts/build-ota.mjs --apk-meta dist/huisheng-huijing-latest.apk --out dist/apk-meta.json');

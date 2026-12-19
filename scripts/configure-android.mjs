import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const updateCfg = pkg.echoUpdate || {};
const appVersion = String(pkg.version || '1.0.0');
const nativeVersion = Number(updateCfg.nativeVersion || 1);
const runNumber = Math.max(1, Math.min(9999, Number(process.env.GITHUB_RUN_NUMBER || 1)));
const versionCode = nativeVersion * 10000 + runNumber;

const androidAppDir = path.join(root, 'android', 'app');
const androidMain = path.join(androidAppDir, 'src', 'main');
const resSrc = path.join(root, 'assets', 'android-res');
const resDst = path.join(androidMain, 'res');

function copyDirRecursive(src, dst) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const dstPath = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, dstPath);
    } else {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

if (!fs.existsSync(androidMain)) {
  console.error('android/ 目录不存在，请先运行 npx cap add android');
  process.exit(1);
}

// 1. Copy pre-generated adaptive icons & splash
copyDirRecursive(resSrc, resDst);
console.log('[OK] 已写入桌面图标与启动图资源');

// 2. Patch AndroidManifest.xml for LAN ComfyUI cleartext HTTP, permissions, APK install, and Share / Process-Text intents
const manifestPath = path.join(androidMain, 'AndroidManifest.xml');
let manifest = fs.readFileSync(manifestPath, 'utf8');
if (!manifest.includes('android:usesCleartextTraffic')) {
  manifest = manifest.replace(
    '<application',
    '<application\n        android:usesCleartextTraffic="true"'
  );
}
if (!manifest.includes('android.permission.ACCESS_NETWORK_STATE')) {
  manifest = manifest.replace(
    '<uses-permission android:name="android.permission.INTERNET" />',
    '<uses-permission android:name="android.permission.INTERNET" />\n    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />'
  );
}
if (!manifest.includes('android.permission.REQUEST_INSTALL_PACKAGES')) {
  manifest = manifest.replace(
    '<uses-permission android:name="android.permission.INTERNET" />',
    '<uses-permission android:name="android.permission.INTERNET" />\n    <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />'
  );
}
if (!manifest.includes('android.intent.action.SEND')) {
  const shareFilters = `
            <intent-filter>
                <action android:name="android.intent.action.SEND" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="text/plain" />
            </intent-filter>
            <intent-filter>
                <action android:name="android.intent.action.SEND" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="image/*" />
            </intent-filter>
            <intent-filter android:label="送到绘境">
                <action android:name="android.intent.action.PROCESS_TEXT" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="text/plain" />
            </intent-filter>
        </activity>`;
  manifest = manifest.replace('</activity>', shareFilters);
}
fs.writeFileSync(manifestPath, manifest, 'utf8');
console.log('[OK] 已开启局域网明文通信、应用内更新安装权限与系统分享直达支持');

// 2.5 Ensure FileProvider paths include cache-path and files-path for APK install & image sharing
const filePathsXml = path.join(resDst, 'xml', 'file_paths.xml');
fs.mkdirSync(path.dirname(filePathsXml), { recursive: true });
if (fs.existsSync(filePathsXml)) {
  let fp = fs.readFileSync(filePathsXml, 'utf8');
  if (!fp.includes('<cache-path')) {
    fp = fp.replace('</paths>', '    <cache-path name="my_cache_images" path="." />\n</paths>');
  }
  if (!fp.includes('<files-path')) {
    fp = fp.replace('</paths>', '    <files-path name="app_files" path="." />\n</paths>');
  }
  fs.writeFileSync(filePathsXml, fp, 'utf8');
} else {
  fs.writeFileSync(
    filePathsXml,
    `<?xml version="1.0" encoding="utf-8"?>
<paths xmlns:android="http://schemas.android.com/apk/res/android">
    <external-path name="my_images" path="." />
    <cache-path name="my_cache_images" path="." />
    <files-path name="app_files" path="." />
</paths>
`,
    'utf8'
  );
}
console.log('[OK] 已确认 FileProvider 共享目录配置');

// 3. Ensure strings.xml uses Chinese app name 回声绘境 and embeds echo_native_version
const stringsPath = path.join(resDst, 'values', 'strings.xml');
if (fs.existsSync(stringsPath)) {
  let stringsXml = fs.readFileSync(stringsPath, 'utf8');
  stringsXml = stringsXml
    .replace(/<string name="app_name">[^<]*<\/string>/, '<string name="app_name">回声绘境</string>')
    .replace(/<string name="title_activity_main">[^<]*<\/string>/, '<string name="title_activity_main">回声绘境</string>');
  if (stringsXml.includes('name="echo_native_version"')) {
    stringsXml = stringsXml.replace(
      /<string name="echo_native_version">[^<]*<\/string>/,
      `<string name="echo_native_version">${nativeVersion}</string>`
    );
  } else {
    stringsXml = stringsXml.replace(
      '</resources>',
      `    <string name="echo_native_version">${nativeVersion}</string>\n</resources>`
    );
  }
  fs.writeFileSync(stringsPath, stringsXml, 'utf8');
  console.log(`[OK] 已设置应用显示名称为「回声绘境」，原生底座版本 nativeVersion=${nativeVersion}`);
}

// 4. Patch android/app/build.gradle with versionCode/versionName and persistent signing config
const gradlePath = path.join(androidAppDir, 'build.gradle');
if (fs.existsSync(gradlePath)) {
  let gradle = fs.readFileSync(gradlePath, 'utf8');
  gradle = gradle
    .replace(/versionCode\s+\d+/, `versionCode ${versionCode}`)
    .replace(/versionName\s+"[^"]*"/, `versionName "${appVersion}"`);

  const defaultKeystore = path.join(root, 'scripts', 'android-signing', 'echo-canvas.keystore');
  const keystorePath = (process.env.ECHO_KEYSTORE_PATH || defaultKeystore).replace(/\\/g, '/');
  const storePassword = process.env.ECHO_KEYSTORE_PASS || 'echoCanvas2026';
  const keyAlias = process.env.ECHO_KEY_ALIAS || 'echo-canvas';
  const keyPassword = process.env.ECHO_KEY_PASS || 'echoCanvas2026';

  if (fs.existsSync(keystorePath) && !gradle.includes('signingConfigs {')) {
    const signingBlock = `    signingConfigs {
        echoRelease {
            storeFile file('${keystorePath}')
            storePassword '${storePassword}'
            keyAlias '${keyAlias}'
            keyPassword '${keyPassword}'
        }
    }
    buildTypes {`;
    gradle = gradle.replace('    buildTypes {', signingBlock);
    gradle = gradle.replace(
      /release\s*\{/,
      `debug {\n            signingConfig signingConfigs.echoRelease\n        }\n        release {\n            signingConfig signingConfigs.echoRelease`
    );
    console.log(`[OK] 已配置固定 APK 签名（覆盖安装保留数据），versionName=${appVersion}, versionCode=${versionCode}`);
  } else {
    console.log(`[OK] 已更新 build.gradle 版本号 versionName=${appVersion}, versionCode=${versionCode}`);
  }
  fs.writeFileSync(gradlePath, gradle, 'utf8');
}

// 5. Install native plugins and register them in MainActivity.java
const javaPkgDir = path.join(androidMain, 'java', 'com', 'huisheng', 'huijing');
fs.mkdirSync(javaPkgDir, { recursive: true });
fs.copyFileSync(
  path.join(root, 'scripts', 'native', 'GallerySaverPlugin.java'),
  path.join(javaPkgDir, 'GallerySaverPlugin.java')
);
fs.copyFileSync(
  path.join(root, 'scripts', 'native', 'AppUpdaterPlugin.java'),
  path.join(javaPkgDir, 'AppUpdaterPlugin.java')
);

const mainActivityPath = path.join(javaPkgDir, 'MainActivity.java');
const mainActivityCode = `package com.huisheng.huijing;

import android.content.Intent;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        AppUpdaterPlugin.prepareStartupOta(this);
        registerPlugin(GallerySaverPlugin.class);
        registerPlugin(AppUpdaterPlugin.class);
        super.onCreate(savedInstanceState);
        GallerySaverPlugin.handleIncomingIntent(this, getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        GallerySaverPlugin.handleIncomingIntent(this, intent);
    }
}
`;
fs.writeFileSync(mainActivityPath, mainActivityCode, 'utf8');
console.log('[OK] 已注册原生相册插件 GallerySaverPlugin 与双通道更新插件 AppUpdaterPlugin');

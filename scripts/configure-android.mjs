import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const androidMain = path.join(root, 'android', 'app', 'src', 'main');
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

// 2. Patch AndroidManifest.xml for LAN ComfyUI cleartext HTTP, permissions, and Share / Process-Text intents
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
console.log('[OK] 已开启局域网明文通信与系统分享/选中直达支持');

// 3. Ensure strings.xml uses Chinese app name 回声绘境
const stringsPath = path.join(resDst, 'values', 'strings.xml');
if (fs.existsSync(stringsPath)) {
  let stringsXml = fs.readFileSync(stringsPath, 'utf8');
  stringsXml = stringsXml
    .replace(/<string name="app_name">[^<]*<\/string>/, '<string name="app_name">回声绘境</string>')
    .replace(/<string name="title_activity_main">[^<]*<\/string>/, '<string name="title_activity_main">回声绘境</string>');
  fs.writeFileSync(stringsPath, stringsXml, 'utf8');
  console.log('[OK] 已设置应用显示名称为「回声绘境」');
}

// 4. Install GallerySaverPlugin.java and register it in MainActivity.java
const javaPkgDir = path.join(androidMain, 'java', 'com', 'huisheng', 'huijing');
fs.mkdirSync(javaPkgDir, { recursive: true });
fs.copyFileSync(
  path.join(root, 'scripts', 'native', 'GallerySaverPlugin.java'),
  path.join(javaPkgDir, 'GallerySaverPlugin.java')
);

const mainActivityPath = path.join(javaPkgDir, 'MainActivity.java');
const mainActivityCode = `package com.huisheng.huijing;

import android.content.Intent;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(GallerySaverPlugin.class);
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
console.log('[OK] 已注册原生相册、分享接收与选中直达插件 GallerySaverPlugin');

# 回声绘境（Echo Canvas）

**回声绘境**是一款面向二次元创作者的移动端 **OC 档案库 × 灵感图站 × 提示词工坊 × 双引擎（NovelAI / ComfyUI）生图工作台**。

应用采用「白瓷画廊 × 钴紫 × 樱粉」清爽风格，支持一键切换「暗室模式」，基于 Capacitor 构建为安卓原生应用，所有 OC 档案、本地画册与接口配置均保存在手机本地（IndexedDB），并支持在线网页预览与手机端双通道自动更新。

---

## 核心功能一览

### 1. 创作工作台（双引擎生图）
- **画布优先三栏工作台**：支持可伸缩导航侧边栏、右侧可收起参数抽屉、自定义画布宽高与一键对调横竖画幅，以及悬浮长文本提示词编辑器（支持正向词、补充细节/触发词、反向词编辑与最终融合词实时预览）。
- **NovelAI 引擎**：支持 NAI Diffusion V4.5 Full / V4.5 Curated / V4 Full / V3，支持步数、CFG、采样器、官方画质增强与反向词强度调节，并可将挂载的 OC 立绘启用为 NAI 角色参考图。
- **本地 ComfyUI 引擎**：
  - 支持同 Wi-Fi 局域网或内网穿透地址连接，一键同步电脑端双目录底模（Diffusion Models / Checkpoints）、采样器与调度器。
  - 支持内置标准文生图工作流与导入自定义 ComfyUI API 工作流 JSON。
  - 深度适配 **LoRA Manager**：支持按文件夹目录树与子目录递归浏览、搜索与分页挑选 LoRA，支持多 LoRA 叠戴与触发词管理，以及一键拉取配方库（「仅套用 LoRA」保留当前 OC，或「完整套用」）。
- **参考图视觉反推**：支持手机相册选图或从图站导入，接入任意 OpenAI 兼容的视觉大模型（支持自动拉取可用模型列表），提取构图、光影、动作与氛围并自动剥离原图角色外貌，可选是否保留服装。

### 2. 提示词工坊与自定义技能库
- **AI 对话写词与图文反推**：在工坊中与大模型多轮对话打磨画面描述，支持附带参考图并随时挂载 OC 与专属技能模板。
- **自定义技能库**：支持新建、编辑及导入 `.md` / `.txt` 技能提示词模板，并可将任意技能设为创作页参考图反推的默认规则。

### 3. OC 档案库
- 本地永久保存你的 OC 形象、立绘参考图、核心外貌提示词、专属反向词以及多套穿搭预设。
- 在创作工作台与提示词工坊中可随时按需挂载、切换角色与穿搭。

### 4. 灵感图站（Danbooru / Pixiv / Pinterest）
- **三站聚合浏览**：支持 **Danbooru**、**Pixiv**（安卓端原生直连，网页预览支持自定义反代域）以及 **Pinterest 公开画板**管理与拉取。
- **高效筛选与视图**：支持瀑布流 / 紧凑宫格视图切换、排序菜单、筛选抽屉（画幅方向、内容分级、热度门槛、过滤多格漫画与动图）。
- **灵感直通创作**：作品详情支持一键「提取纯场景词」或直接「送去视觉反推」。

### 5. 本地画册与一键分享到 Discord
- 成图自动归档到本地画册，支持全屏查看大图、复制完整提示词、一键复用参数继续绘制，以及一键存入手机系统相册（`Pictures/回声绘境`）。
- 支持配置多个 **Discord 频道 Webhook** 实现一键直发图片（可选以代码块附带提示词），也可随时调用安卓系统原生分享面板。

### 6. 跨应用直达、回声之桥与电脑遥控
- **系统分享 & 选中直达**：在手机任意应用选中提示词点击「送到绘境」，或在相册 / Pinterest / 浏览器中点「分享 → 回声绘境」，即可直接填入提示词、开画或送去视觉反推；同时支持剪贴板新提示词自动识别浮动条。
- **回声之桥双向联动**：一条链接即可自动同步 OC 档案与技能库，并实时接收网页 AI 推送的提示词（可选收到后直接自动生图）。
- **电脑遥控关机**：侧边栏一键打开「电脑遥控」，支持 15 / 30 / 60 分钟定时关机、立即关机（二次确认）、进入睡眠与取消定时关机。

### 7. 手机端双通道自动更新（v1.2.0 起）
- **Web 自动热更新（OTA）**：推送前端界面或功能更新后，GitHub Pages 自动生成最新资源包（`ota/manifest.json` + `ota/bundle.zip`）。手机打开 APP 自动后台静默下载与 SHA-256 校验，就绪后顶部轻提示「立即应用」（点击 2 秒生效，不点也在下次冷启动自动生效），**本地 OC 档案、画册与设置 100% 保留**，并内置启动异常自动回滚保护。
- **固定签名 APK 应用内覆盖更新**：当底层安卓原生代码或权限更新（`package.json` 中的 `echoUpdate.nativeVersion` 递增）时，APP 自动检测 GitHub Releases 中的最新固定签名 APK，支持应用内显示下载进度并一键调起系统覆盖安装，无需卸载重装。
- 可随时在「设置 → 更新」中查看当前版本、手动检查更新或一键回退到安装包内置版本。

---

## 下载安装与云端打包

### 直接下载安卓安装包（推荐）
- 前往本仓库 **Releases** 页面下载纯 `.apk` 安装包（无需解压）：  
  [最新正式签名安装包（Releases / latest）](https://github.com/Titania-elf/echo-canvas/releases/tag/latest) → 点击 `huisheng-huijing-latest.apk` 即可直接安装。
- 在线网页预览版（GitHub Pages）：  
  https://titania-elf.github.io/echo-canvas/

> 提示：从 **GitHub Actions → Artifacts** 下载的文件会被 GitHub 自动包装为 `.zip` 压缩包，解压后才是 `.apk`；直接从 **Releases** 下载则就是 `.apk` 本体。

### 自行 Fork 免费云端打包（无需本地安装 Android Studio）
1. Fork 或上传本项目全部文件（包含 `.github` 隐藏目录）到你的 GitHub 仓库主分支（`main`）。
2. 在仓库 **Settings → Pages** 中将 Source 设为 **GitHub Actions**，推送后自动运行两个工作流：
   - **自动打包「回声绘境」安卓安装包 (APK)**（[build-apk.yml](.github/workflows/build-apk.yml)）：编译固定签名 Release APK，上传至 Actions Artifacts 并自动发布到 **Releases → `latest`**。
   - **自动发布在线预览页与热更新包**（[deploy-preview.yml](.github/workflows/deploy-preview.yml)）：发布在线预览页以及 `ota/manifest.json`、`ota/bundle.zip`。
3. （可选）如需使用自己的私有签名密钥，可在仓库 Secrets 中配置 `ANDROID_KEYSTORE_BASE64`、`ANDROID_KEYSTORE_PASS`、`ANDROID_KEY_ALIAS`、`ANDROID_KEY_PASS`，工作流会优先使用 Secrets 签名。

---

## 首次使用配置指南

点左侧边栏底部齿轮图标打开「接口配置」：
- **AI 接口**：填入 OpenAI 兼容 API 基础地址与 API Key，自动拉取视觉/对话模型列表（同时供参考图反推与提示词工坊使用）。
- **NovelAI**：填入 NovelAI 官网 `Account → Get Persistent API Token`（`pst-` 开头）。
- **ComfyUI**：确保手机与电脑连在同一 Wi-Fi（或使用内网穿透），电脑端启动 ComfyUI 时加上 `--listen`，填入地址（如 `http://192.168.1.100:8188`）后点「连接并同步」。
- **图站**：Danbooru 与 Pixiv 均支持免登浏览；可选填 Pixiv `PHPSESSID` 或 Danbooru API Key 解锁更完整搜索结果。
- **Discord**：在频道设置 → 整合 → Webhook 中复制链接并添加，即可一键直发成图。
- **回声之桥**：粘贴回声之桥完整链接即可开启双向同步与远程推送生图。
- **更新**：默认开启启动静默检查与预下载，也可手动检查或配置自定义更新清单地址。

---

## 项目结构与本地脚本

```text
echo-canvas/
├── .github/workflows/
│   ├── build-apk.yml              # 云端自动编译固定签名 Release APK 并发布 GitHub Releases
│   └── deploy-preview.yml         # 云端自动发布 GitHub Pages 预览页与 OTA 热更新包
├── scripts/
│   ├── build-ota.mjs              # 版本信息写入、OTA bundle.zip/manifest.json 与 apk-meta.json 构建脚本
│   ├── configure-android.mjs      # 安卓工程自动化配置（图标、权限、签名、插件与 MainActivity 注册）
│   ├── android-signing/           # 固定签名密钥（保障 APK 覆盖安装保留本地数据）
│   └── native/
│       ├── GallerySaverPlugin.java # 系统相册保存、系统分享、剪贴板与外部直达原生插件
│       └── AppUpdaterPlugin.java   # Web 热更新（含异常回滚）与 APK 应用内下载安装原生插件
├── www/
│   ├── index.html                 # 主页面与全部弹窗结构
│   ├── css/app.css                # 白瓷画廊 / 暗室双主题样式
│   └── js/
│       ├── app.js                 # 主控逻辑与交互状态
│       ├── db.js                  # IndexedDB 本地持久化（OC / 画册 / 工作流 / 设置）
│       ├── engine-nai.js          # NovelAI 生图引擎
│       ├── engine-comfy.js        # ComfyUI 引擎与 LoRA Manager 深度集成
│       ├── sites.js               # Danbooru / Pixiv / Pinterest 图站接口
│       ├── vision.js              # 视觉反推与提示词工坊 AI 对话
│       ├── updater.js             # 双通道自动更新前端调度
│       ├── version.js             # 构建版本元数据（CI 自动更新）
│       ├── native-bridge.js       # Capacitor 原生网络、相册、分享与剪贴板桥接
│       └── zip.js                 # NovelAI 返回 ZIP 解包工具
├── capacitor.config.json
└── package.json
```

### 常用开发命令
```bash
npm install
npm run ota:build       # 本地构建 dist-pages（含预览页与 ota/manifest.json + ota/bundle.zip）
npm run android:init    # 首次初始化并配置本地 android/ 工程
npm run android:sync    # 同步最新前端与原生插件到 android/ 工程
```

import { db, DEFAULT_SETTINGS } from './db.js';
import { compressImageFile, saveImageToSystemGallery } from './native-bridge.js';
import { reversePromptImage } from './vision.js';
import { generateWithNAI } from './engine-nai.js';
import { generateWithComfyUI, testComfyConnection } from './engine-comfy.js';

const state = {
  theme: 'light',
  activeTab: 'studio',
  activeEngine: 'nai',
  settings: structuredClone(DEFAULT_SETTINGS),
  ocs: [],
  gallery: [],
  workflows: [],
  selectedOcId: null,
  selectedOutfitId: null,
  refImageDataUrl: '',
  editingOcId: null,
  editingPortraitDataUrl: '',
  editingOutfits: [],
  lastResult: null,
  viewingArtId: null,
  isGenerating: false,
};

const $ = (id) => document.getElementById(id);

function showToast(msg, duration = 2600) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => el.classList.remove('show'), duration);
}

function escapeHtml(str) {
  return String(str || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function applyTheme(theme) {
  state.theme = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', state.theme);
  const meta = $('meta-theme-color');
  if (meta) {
    meta.setAttribute('content', state.theme === 'dark' ? '#111319' : '#f6f7fb');
  }
  $('topbar-status').textContent = state.theme === 'dark' ? '暗室模式 · 回声绘境' : '白瓷画廊 · 回声绘境';
  $('icon-theme').innerHTML = state.theme === 'dark'
    ? '<circle cx="12" cy="12" r="5"></circle><line x1="12" y1="1" x2="12" y2="3"></line><line x1="12" y1="21" x2="12" y2="23"></line><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line><line x1="1" y1="12" x2="3" y2="12"></line><line x1="21" y1="12" x2="23" y2="12"></line><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line>'
    : '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>';
}

function switchTab(tabName) {
  state.activeTab = tabName;
  document.querySelectorAll('.tab-panel').forEach((el) => {
    el.classList.toggle('active', el.id === `tab-${tabName}`);
  });
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
}

function updateEngineUI() {
  document.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.engine === state.activeEngine);
  });

  const pill = $('btn-engine-pill');
  if (state.activeEngine === 'nai') {
    const ready = Boolean(state.settings.nai.apiKey?.trim());
    pill.textContent = ready ? 'NAI 已就绪' : '点此填 NAI Token';
    pill.classList.toggle('ok', ready);
  } else {
    const ready = Boolean(state.settings.comfy.serverUrl?.trim());
    pill.textContent = ready ? 'ComfyUI 本地通道' : '点此配 ComfyUI';
    pill.classList.toggle('ok', ready);
  }
  updateCharRefVisibility();
  updatePromptPreview();
}

function getSelectedOC() {
  return state.ocs.find((o) => o.id === state.selectedOcId) || null;
}

function getSelectedOutfit(oc) {
  if (!oc || !state.selectedOutfitId) return null;
  return (oc.outfits || []).find((f) => f.id === state.selectedOutfitId) || null;
}

function updateCharRefVisibility() {
  const oc = getSelectedOC();
  const show = state.activeEngine === 'nai' && Boolean(oc?.portraitDataUrl);
  $('nai-charref-row').style.display = show ? 'block' : 'none';
}

function assemblePrompts() {
  const oc = getSelectedOC();
  const outfit = getSelectedOutfit(oc);
  const sceneTags = $('input-scene-tags').value.trim();
  const extraTags = $('input-extra-tags').value.trim();

  const positiveParts = [];
  if (oc?.corePrompt?.trim()) positiveParts.push(oc.corePrompt.trim());
  if (outfit?.prompt?.trim()) positiveParts.push(outfit.prompt.trim());
  if (sceneTags) positiveParts.push(sceneTags);
  if (extraTags) positiveParts.push(extraTags);

  const negativeParts = [];
  if (oc?.negativePrompt?.trim()) negativeParts.push(oc.negativePrompt.trim());

  return {
    positive: positiveParts.join(', '),
    negative: negativeParts.join(', '),
  };
}

function updatePromptPreview() {
  const { positive } = assemblePrompts();
  $('prompt-preview-text').textContent = positive || '（请先选择 OC 或输入画面描述）';
}

/* ==================== OC 渲染与管理 ==================== */
function renderStudioOCs() {
  const strip = $('studio-oc-strip');
  if (!state.ocs.length) {
    strip.innerHTML = `<button class="oc-pill" id="btn-empty-oc-pill"><span class="oc-pill-avatar">+</span><span class="oc-pill-name">创建第一个 OC</span></button>`;
    $('btn-empty-oc-pill')?.addEventListener('click', () => openOcModal());
    $('studio-outfit-strip').style.display = 'none';
    updateCharRefVisibility();
    return;
  }

  const pillsHtml = [
    `<button class="oc-pill ${state.selectedOcId === null ? 'active' : ''}" data-oc-id="">
      <span class="oc-pill-avatar">无</span>
      <span class="oc-pill-name">自由创作</span>
    </button>`,
    ...state.ocs.map((oc) => {
      const avatar = oc.portraitDataUrl
        ? `<img class="oc-pill-avatar" src="${oc.portraitDataUrl}" alt="${escapeHtml(oc.name)}" />`
        : `<span class="oc-pill-avatar">${escapeHtml(oc.name.slice(0, 1))}</span>`;
      return `<button class="oc-pill ${state.selectedOcId === oc.id ? 'active' : ''}" data-oc-id="${oc.id}">
        ${avatar}
        <span class="oc-pill-name">${escapeHtml(oc.name)}</span>
      </button>`;
    }),
  ].join('');

  strip.innerHTML = pillsHtml;
  strip.querySelectorAll('.oc-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.ocId || null;
      state.selectedOcId = id;
      const oc = getSelectedOC();
      state.selectedOutfitId = oc?.outfits?.[0]?.id || null;
      renderStudioOCs();
      updatePromptPreview();
    });
  });

  const oc = getSelectedOC();
  const outfitStrip = $('studio-outfit-strip');
  if (oc && oc.outfits && oc.outfits.length > 0) {
    outfitStrip.style.display = 'flex';
    outfitStrip.innerHTML = [
      `<button class="chip ${state.selectedOutfitId === null ? 'active' : ''}" data-outfit-id="">不限服装</button>`,
      ...oc.outfits.map(
        (f) => `<button class="chip ${state.selectedOutfitId === f.id ? 'active' : ''}" data-outfit-id="${f.id}">${escapeHtml(f.name)}</button>`
      ),
    ].join('');
    outfitStrip.querySelectorAll('.chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        state.selectedOutfitId = chip.dataset.outfitId || null;
        renderStudioOCs();
        updatePromptPreview();
      });
    });
  } else {
    outfitStrip.style.display = 'none';
  }

  updateCharRefVisibility();
}

function renderOCLibrary() {
  const grid = $('oc-library-grid');
  if (!state.ocs.length) {
    grid.innerHTML = `<div class="empty-state">还没有保存任何 OC 档案。<br/>点击右上角「+ 新建 OC」，上传立绘并记下外貌词，之后每次画图都能一键调用。</div>`;
    return;
  }

  grid.innerHTML = state.ocs
    .map((oc) => {
      const cover = oc.portraitDataUrl
        ? `<img src="${oc.portraitDataUrl}" alt="${escapeHtml(oc.name)}" />`
        : `<span class="oc-card-initial">${escapeHtml(oc.name.slice(0, 1))}</span>`;
      const outfitCount = (oc.outfits || []).length;
      return `<div class="oc-card" data-edit-oc="${oc.id}">
        <div class="oc-card-cover">${cover}</div>
        <div class="oc-card-body">
          <div class="oc-card-name">${escapeHtml(oc.name)}</div>
          <div class="oc-card-sub">${escapeHtml(oc.subtitle || oc.corePrompt.slice(0, 28))}</div>
          <div class="oc-card-foot">
            <span>${outfitCount} 套穿搭</span>
            <span style="color:var(--accent);font-weight:600;">编辑</span>
          </div>
        </div>
      </div>`;
    })
    .join('');

  grid.querySelectorAll('.oc-card').forEach((card) => {
    card.addEventListener('click', () => openOcModal(card.dataset.editOc));
  });
}

function renderOutfitsEditor() {
  const wrap = $('oc-outfits-editor');
  if (!state.editingOutfits.length) {
    wrap.innerHTML = `<div class="hint-text">暂无穿搭预设，点上方「+ 添加穿搭」可为同一角色配常服、礼服等</div>`;
    return;
  }
  wrap.innerHTML = state.editingOutfits
    .map(
      (o, idx) => `<div class="outfit-row" data-idx="${idx}">
        <input type="text" class="input outfit-name" value="${escapeHtml(o.name)}" placeholder="如：常服" />
        <input type="text" class="input outfit-prompt" value="${escapeHtml(o.prompt)}" placeholder="英文服装标签" />
        <button class="outfit-del-btn" data-del-idx="${idx}" title="移除">✕</button>
      </div>`
    )
    .join('');

  wrap.querySelectorAll('.outfit-name').forEach((inp, idx) => {
    inp.addEventListener('input', (e) => { state.editingOutfits[idx].name = e.target.value; });
  });
  wrap.querySelectorAll('.outfit-prompt').forEach((inp, idx) => {
    inp.addEventListener('input', (e) => { state.editingOutfits[idx].prompt = e.target.value; });
  });
  wrap.querySelectorAll('.outfit-del-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.editingOutfits.splice(Number(btn.dataset.delIdx), 1);
      renderOutfitsEditor();
    });
  });
}

function openOcModal(ocId = null) {
  const oc = ocId ? state.ocs.find((o) => o.id === ocId) : null;
  state.editingOcId = oc ? oc.id : null;
  state.editingPortraitDataUrl = oc?.portraitDataUrl || '';
  state.editingOutfits = oc?.outfits ? oc.outfits.map((f) => ({ ...f })) : [];

  $('modal-oc-title').textContent = oc ? `编辑 OC · ${oc.name}` : '新建 OC 档案';
  $('oc-name').value = oc?.name || '';
  $('oc-subtitle').value = oc?.subtitle || '';
  $('oc-core-prompt').value = oc?.corePrompt || '';
  $('oc-neg-prompt').value = oc?.negativePrompt || '';
  $('btn-delete-oc').style.display = oc ? 'block' : 'none';

  const box = $('oc-portrait-preview');
  box.innerHTML = state.editingPortraitDataUrl
    ? `<img src="${state.editingPortraitDataUrl}" alt="立绘" />`
    : '<span>选择立绘</span>';

  renderOutfitsEditor();
  $('modal-oc').style.display = 'flex';
}

/* ==================== 画册渲染与查看 ==================== */
function renderGallery() {
  $('gallery-count-sub').textContent = `已收藏 ${state.gallery.length} 张作品`;
  const grid = $('gallery-grid');
  if (!state.gallery.length) {
    grid.innerHTML = `<div class="empty-state">画册还是空的。<br/>去「创作」页绘制你的第一张作品吧，成图会自动保存在这里。</div>`;
    return;
  }

  grid.innerHTML = state.gallery
    .map(
      (art) => `<div class="art-card" data-art-id="${art.id}">
        <img src="${art.imageDataUrl}" alt="${escapeHtml(art.ocName || '作品')}" loading="lazy" />
        <div class="art-card-overlay">
          <span>${escapeHtml(art.ocName || '自由创作')}</span>
          <span class="art-engine-tag">${art.engine === 'comfy' ? 'ComfyUI' : 'NAI'}</span>
        </div>
      </div>`
    )
    .join('');

  grid.querySelectorAll('.art-card').forEach((card) => {
    card.addEventListener('click', () => openViewerModal(card.dataset.artId));
  });
}

function openViewerModal(artId) {
  const art = state.gallery.find((a) => a.id === artId);
  if (!art) return;
  state.viewingArtId = art.id;
  $('viewer-title').textContent = art.ocName ? `${art.ocName} · 作品详情` : '作品详情';
  $('viewer-img').src = art.imageDataUrl;
  $('viewer-meta').innerHTML = [
    `<span class="meta-tag">${art.engine === 'comfy' ? '本地 ComfyUI' : 'NovelAI'}</span>`,
    `<span class="meta-tag">${escapeHtml(art.model || '')}</span>`,
    `<span class="meta-tag">${art.width}×${art.height}</span>`,
    `<span class="meta-tag">Seed: ${art.seed}</span>`,
    art.outfitName ? `<span class="meta-tag">穿搭: ${escapeHtml(art.outfitName)}</span>` : '',
  ].join('');
  $('viewer-prompt').textContent = art.positivePrompt || '';
  $('modal-viewer').style.display = 'flex';
}

/* ==================== 设置弹窗 ==================== */
function openSettingsModal(defaultSubTab = 'vision') {
  const s = state.settings;
  $('set-vision-url').value = s.vision.baseUrl || '';
  $('set-vision-key').value = s.vision.apiKey || '';
  $('set-vision-model').value = s.vision.model || '';

  $('set-nai-key').value = s.nai.apiKey || '';
  $('set-nai-model').value = s.nai.model || 'nai-diffusion-4-5-full';
  $('set-nai-steps').value = s.nai.steps ?? 28;
  $('set-nai-scale').value = s.nai.scale ?? 5.5;
  $('set-nai-sampler').value = s.nai.sampler || 'k_euler_ancestral';
  $('set-nai-uc').value = s.nai.ucPreset || 'heavy';
  $('set-nai-quality').checked = Boolean(s.nai.qualityToggle);

  $('set-comfy-url').value = s.comfy.serverUrl || '';
  $('set-comfy-ckpt').value = s.comfy.checkpoint || '';
  $('set-comfy-steps').value = s.comfy.steps ?? 26;
  $('set-comfy-cfg').value = s.comfy.cfg ?? 6.5;
  renderWorkflowSelect();
  $('set-comfy-workflow').value = s.comfy.workflowId || 'builtin_sdxl';

  switchSettingsTab(defaultSubTab);
  $('modal-settings').style.display = 'flex';
}

function switchSettingsTab(name) {
  document.querySelectorAll('.stab').forEach((b) => b.classList.toggle('active', b.dataset.stab === name));
  document.querySelectorAll('.stab-panel').forEach((p) => p.classList.toggle('active', p.id === `stab-${name}`));
}

function renderWorkflowSelect() {
  const sel = $('set-comfy-workflow');
  const current = sel.value || state.settings.comfy.workflowId || 'builtin_sdxl';
  sel.innerHTML = [
    `<option value="builtin_sdxl">内置标准文生图工作流</option>`,
    ...state.workflows.map((w) => `<option value="${w.id}">自定义：${escapeHtml(w.name)}</option>`),
  ].join('');
  sel.value = current;
}

/* ==================== 核心动作：视觉反推 & 双引擎生图 ==================== */
async function handleRunVision() {
  if (!state.refImageDataUrl) {
    showToast('请先从手机相册选择一张参考图');
    return;
  }
  const btn = $('btn-run-vision');
  btn.disabled = true;
  btn.textContent = '反推中...';
  $('ref-summary-text').textContent = '正在分析画面构图、光影与氛围，请稍候...';

  try {
    const res = await reversePromptImage({
      imageDataUrl: state.refImageDataUrl,
      visionConfig: state.settings.vision,
      keepRefOutfit: $('chk-keep-ref-outfit').checked,
    });
    $('input-scene-tags').value = res.sceneTags;
    $('ref-summary-text').textContent = res.summaryZh;

    // Auto-match suggested aspect ratio
    const ratioMap = {
      portrait: ['832', '1216'],
      landscape: ['1216', '832'],
      square: ['1024', '1024'],
    };
    const pair = ratioMap[res.suggestedRatio];
    if (pair) selectRatio(pair[0], pair[1]);

    updatePromptPreview();
    showToast('反推完成，已自动填入场景标签');
  } catch (err) {
    $('ref-summary-text').textContent = '反推未成功，请检查视觉 API 设置';
    showToast(err.message || '视觉反推失败', 3800);
  } finally {
    btn.disabled = false;
    btn.textContent = '开始反推';
  }
}

function selectRatio(w, h) {
  state.settings.nai.width = Number(w);
  state.settings.nai.height = Number(h);
  state.settings.comfy.width = Number(w);
  state.settings.comfy.height = Number(h);
  document.querySelectorAll('.ratio-chip').forEach((c) => {
    c.classList.toggle('active', c.dataset.w === String(w) && c.dataset.h === String(h));
  });
}

async function handleGenerate() {
  if (state.isGenerating) return;
  const { positive, negative } = assemblePrompts();
  if (!positive.trim()) {
    showToast('请先选择 OC 或填写画面场景描述');
    return;
  }

  state.isGenerating = true;
  const btn = $('btn-generate');
  const progress = $('gen-progress');
  btn.disabled = true;
  $('btn-generate-text').textContent = '绘制中...';
  progress.style.display = 'block';
  progress.textContent = state.activeEngine === 'nai'
    ? '正在连接 NovelAI 绘制中...'
    : '正在连接本地 ComfyUI...';

  const oc = getSelectedOC();
  const outfit = getSelectedOutfit(oc);
  const seedVal = $('input-seed').value.trim();

  try {
    let result;
    if (state.activeEngine === 'nai') {
      const naiCfg = {
        ...state.settings.nai,
        useCharRef: $('chk-nai-charref').checked,
      };
      result = await generateWithNAI({
        naiConfig: naiCfg,
        positivePrompt: positive,
        negativePrompt: negative,
        seed: seedVal,
        ocPortraitDataUrl: oc?.portraitDataUrl || '',
      });
    } else {
      const customWf = state.workflows.find((w) => w.id === state.settings.comfy.workflowId);
      result = await generateWithComfyUI({
        comfyConfig: state.settings.comfy,
        customWorkflowJson: customWf ? customWf.jsonText : '',
        positivePrompt: positive,
        negativePrompt: negative,
        seed: seedVal,
        onProgress: (msg) => { progress.textContent = msg; },
      });
    }

    const savedArt = await db.addGalleryItem({
      imageDataUrl: result.imageDataUrl,
      ocId: oc?.id || null,
      ocName: oc?.name || '',
      outfitName: outfit?.name || '',
      engine: state.activeEngine,
      model: result.model,
      width: result.width,
      height: result.height,
      steps: result.steps,
      cfg: result.cfg,
      seed: result.seed,
      positivePrompt: result.positivePrompt,
      negativePrompt: result.negativePrompt,
      scenePrompt: $('input-scene-tags').value.trim(),
    });

    state.gallery.unshift(savedArt);
    state.lastResult = savedArt;
    renderGallery();

    $('result-img').src = savedArt.imageDataUrl;
    $('result-meta-badge').textContent = `${savedArt.width}×${savedArt.height} · Seed ${savedArt.seed}`;
    $('studio-result-card').style.display = 'block';
    $('studio-result-card').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    showToast('绘制完成，已自动收入本地画册');
  } catch (err) {
    showToast(err.message || '绘制失败，请检查接口配置', 4200);
  } finally {
    state.isGenerating = false;
    btn.disabled = false;
    $('btn-generate-text').textContent = '开始绘制';
    progress.style.display = 'none';
  }
}

/* ==================== 事件绑定与初始化 ==================== */
function bindEvents() {
  // Bottom nav
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Theme toggle
  $('btn-theme').addEventListener('click', async () => {
    applyTheme(state.theme === 'light' ? 'dark' : 'light');
    await db.setSetting('theme', state.theme);
  });

  // Settings modal
  $('btn-settings').addEventListener('click', () => openSettingsModal(state.activeEngine === 'comfy' ? 'comfy' : 'vision'));
  $('btn-engine-pill').addEventListener('click', () => openSettingsModal(state.activeEngine));
  document.querySelectorAll('.stab').forEach((btn) => {
    btn.addEventListener('click', () => switchSettingsTab(btn.dataset.stab));
  });

  // Close modals
  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => {
      $(btn.dataset.close).style.display = 'none';
    });
  });
  document.querySelectorAll('.modal-backdrop').forEach((bg) => {
    bg.addEventListener('click', (e) => {
      if (e.target === bg) bg.style.display = 'none';
    });
  });

  // Engine switch
  document.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      state.activeEngine = btn.dataset.engine;
      await db.setSetting('activeEngine', state.activeEngine);
      updateEngineUI();
    });
  });

  // Ratio chips
  document.querySelectorAll('.ratio-chip').forEach((chip) => {
    chip.addEventListener('click', () => selectRatio(chip.dataset.w, chip.dataset.h));
  });

  // Prompt preview toggle
  $('btn-toggle-prompt-preview').addEventListener('click', () => {
    const box = $('prompt-preview-box');
    const show = box.style.display === 'none';
    box.style.display = show ? 'block' : 'none';
    $('btn-toggle-prompt-preview').textContent = show ? '收起融合词' : '查看融合词';
    if (show) updatePromptPreview();
  });
  $('input-scene-tags').addEventListener('input', updatePromptPreview);
  $('input-extra-tags').addEventListener('input', updatePromptPreview);

  // Reference image pick & vision reverse
  $('ref-empty-view').addEventListener('click', () => $('input-ref-file').click());
  $('btn-rechoose-ref').addEventListener('click', () => $('input-ref-file').click());
  $('btn-clear-ref').addEventListener('click', () => {
    state.refImageDataUrl = '';
    $('input-ref-file').value = '';
    $('ref-empty-view').style.display = 'block';
    $('ref-preview-view').style.display = 'none';
    $('btn-clear-ref').style.display = 'none';
  });
  $('input-ref-file').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      state.refImageDataUrl = await compressImageFile(file, 1024, 0.86);
      $('ref-preview-img').src = state.refImageDataUrl;
      $('ref-summary-text').textContent = '参考图已载入，点击「开始反推」自动提取构图与氛围';
      $('ref-empty-view').style.display = 'none';
      $('ref-preview-view').style.display = 'flex';
      $('btn-clear-ref').style.display = 'inline-block';
    } catch (err) {
      showToast(err.message || '图片读取失败');
    }
  });
  $('btn-run-vision').addEventListener('click', handleRunVision);

  // Generate
  $('btn-generate').addEventListener('click', handleGenerate);
  $('btn-result-again').addEventListener('click', () => {
    $('input-seed').value = '';
    handleGenerate();
  });
  $('btn-result-save').addEventListener('click', async () => {
    if (!state.lastResult) return;
    try {
      const res = await saveImageToSystemGallery(
        state.lastResult.imageDataUrl,
        `huisheng_${state.lastResult.seed || Date.now()}.png`
      );
      showToast(`已保存到 ${res.album || '系统相册'}`);
    } catch (err) {
      showToast(err.message || '保存失败');
    }
  });

  // OC modal actions
  $('btn-quick-new-oc').addEventListener('click', () => openOcModal());
  $('btn-add-oc').addEventListener('click', () => openOcModal());
  $('oc-portrait-preview').addEventListener('click', () => $('input-oc-portrait').click());
  $('btn-pick-oc-portrait').addEventListener('click', () => $('input-oc-portrait').click());
  $('input-oc-portrait').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      state.editingPortraitDataUrl = await compressImageFile(file, 768, 0.88);
      $('oc-portrait-preview').innerHTML = `<img src="${state.editingPortraitDataUrl}" alt="立绘" />`;
    } catch (err) {
      showToast(err.message || '立绘读取失败');
    }
  });

  $('btn-add-outfit-row').addEventListener('click', () => {
    state.editingOutfits.push({
      id: `of_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      name: '',
      prompt: '',
    });
    renderOutfitsEditor();
  });

  $('btn-save-oc').addEventListener('click', async () => {
    const name = $('oc-name').value.trim();
    const corePrompt = $('oc-core-prompt').value.trim();
    if (!name || !corePrompt) {
      showToast('请填写 OC 名称和核心外貌提示词');
      return;
    }
    const cleanOutfits = state.editingOutfits
      .filter((f) => f.name.trim() && f.prompt.trim())
      .map((f) => ({ id: f.id, name: f.name.trim(), prompt: f.prompt.trim() }));

    const saved = await db.saveOC({
      id: state.editingOcId,
      name,
      subtitle: $('oc-subtitle').value.trim(),
      portraitDataUrl: state.editingPortraitDataUrl,
      corePrompt,
      negativePrompt: $('oc-neg-prompt').value.trim(),
      outfits: cleanOutfits,
    });

    state.ocs = await db.listOCs();
    state.selectedOcId = saved.id;
    state.selectedOutfitId = saved.outfits?.[0]?.id || null;
    renderStudioOCs();
    renderOCLibrary();
    updatePromptPreview();
    $('modal-oc').style.display = 'none';
    showToast(`已保存 OC「${saved.name}」`);
  });

  $('btn-delete-oc').addEventListener('click', async () => {
    if (!state.editingOcId) return;
    await db.deleteOC(state.editingOcId);
    if (state.selectedOcId === state.editingOcId) {
      state.selectedOcId = null;
      state.selectedOutfitId = null;
    }
    state.ocs = await db.listOCs();
    renderStudioOCs();
    renderOCLibrary();
    updatePromptPreview();
    $('modal-oc').style.display = 'none';
    showToast('已删除该 OC 档案');
  });

  // Settings save & ComfyUI test / workflow import
  $('btn-test-comfy').addEventListener('click', async () => {
    const url = $('set-comfy-url').value.trim();
    $('comfy-test-result').textContent = '正在测试连接...';
    try {
      const res = await testComfyConnection(url);
      const dl = $('comfy-ckpt-datalist');
      dl.innerHTML = res.checkpoints.map((c) => `<option value="${escapeHtml(c)}"></option>`).join('');
      if (res.checkpoints.length && !$('set-comfy-ckpt').value.trim()) {
        $('set-comfy-ckpt').value = res.checkpoints[0];
      }
      $('comfy-test-result').textContent = `连接成功：${res.deviceName}（检测到 ${res.checkpoints.length} 个底模）`;
      showToast('本地 ComfyUI 连接成功');
    } catch (err) {
      $('comfy-test-result').textContent = `连接失败：${err.message}`;
      showToast('无法连接 ComfyUI，请检查地址与同 Wi-Fi 状态', 3400);
    }
  });

  $('btn-import-comfy-wf').addEventListener('click', () => $('input-comfy-wf-file').click());
  $('input-comfy-wf-file').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      JSON.parse(text);
      const saved = await db.saveWorkflow({
        name: file.name.replace(/\.json$/i, ''),
        jsonText: text,
      });
      state.workflows = await db.listWorkflows();
      renderWorkflowSelect();
      $('set-comfy-workflow').value = saved.id;
      showToast(`已导入工作流「${saved.name}」`);
    } catch {
      showToast('导入失败：请选择 ComfyUI 导出的有效 API JSON 文件');
    }
    e.target.value = '';
  });

  $('btn-save-settings').addEventListener('click', async () => {
    state.settings.vision = {
      baseUrl: $('set-vision-url').value.trim(),
      apiKey: $('set-vision-key').value.trim(),
      model: $('set-vision-model').value.trim() || 'gpt-4o-mini',
    };
    state.settings.nai = {
      ...state.settings.nai,
      apiKey: $('set-nai-key').value.trim(),
      model: $('set-nai-model').value,
      steps: Number($('set-nai-steps').value) || 28,
      scale: Number($('set-nai-scale').value) || 5.5,
      sampler: $('set-nai-sampler').value,
      ucPreset: $('set-nai-uc').value,
      qualityToggle: $('set-nai-quality').checked,
    };
    state.settings.comfy = {
      ...state.settings.comfy,
      serverUrl: $('set-comfy-url').value.trim(),
      workflowId: $('set-comfy-workflow').value,
      checkpoint: $('set-comfy-ckpt').value.trim(),
      steps: Number($('set-comfy-steps').value) || 26,
      cfg: Number($('set-comfy-cfg').value) || 6.5,
    };

    await db.setSetting('vision', state.settings.vision);
    await db.setSetting('nai', state.settings.nai);
    await db.setSetting('comfy', state.settings.comfy);
    updateEngineUI();
    $('modal-settings').style.display = 'none';
    showToast('设置已保存到手机本地');
  });

  // Phase 2 jump button
  $('btn-jump-to-ref').addEventListener('click', () => {
    switchTab('studio');
    setTimeout(() => $('input-ref-file').click(), 180);
  });

  // Viewer actions
  $('btn-viewer-save').addEventListener('click', async () => {
    const art = state.gallery.find((a) => a.id === state.viewingArtId);
    if (!art) return;
    try {
      const res = await saveImageToSystemGallery(art.imageDataUrl, `huisheng_${art.seed || Date.now()}.png`);
      showToast(`已保存到 ${res.album || '系统相册'}`);
    } catch (err) {
      showToast(err.message || '保存失败');
    }
  });

  $('btn-viewer-reuse').addEventListener('click', () => {
    const art = state.gallery.find((a) => a.id === state.viewingArtId);
    if (!art) return;
    state.activeEngine = art.engine || 'nai';
    if (art.ocId && state.ocs.some((o) => o.id === art.ocId)) {
      state.selectedOcId = art.ocId;
    }
    $('input-scene-tags').value = art.scenePrompt || '';
    $('input-seed').value = art.seed || '';
    selectRatio(art.width || 832, art.height || 1216);
    renderStudioOCs();
    updateEngineUI();
    $('modal-viewer').style.display = 'none';
    switchTab('studio');
    showToast('已一键复用该作品的全部参数');
  });

  $('btn-viewer-delete').addEventListener('click', async () => {
    if (!state.viewingArtId) return;
    await db.deleteGalleryItem(state.viewingArtId);
    state.gallery = state.gallery.filter((a) => a.id !== state.viewingArtId);
    renderGallery();
    $('modal-viewer').style.display = 'none';
    showToast('已从本地画册移除');
  });
}

async function init() {
  const savedTheme = await db.getSetting('theme', 'light');
  const savedEngine = await db.getSetting('activeEngine', 'nai');
  const savedVision = await db.getSetting('vision', null);
  const savedNai = await db.getSetting('nai', null);
  const savedComfy = await db.getSetting('comfy', null);

  if (savedVision) state.settings.vision = { ...state.settings.vision, ...savedVision };
  if (savedNai) state.settings.nai = { ...state.settings.nai, ...savedNai };
  if (savedComfy) state.settings.comfy = { ...state.settings.comfy, ...savedComfy };
  state.activeEngine = savedEngine || 'nai';

  state.ocs = await db.listOCs();
  state.gallery = await db.listGallery();
  state.workflows = await db.listWorkflows();

  if (state.ocs.length > 0) {
    state.selectedOcId = state.ocs[0].id;
    state.selectedOutfitId = state.ocs[0].outfits?.[0]?.id || null;
  }

  applyTheme(savedTheme);
  bindEvents();
  renderStudioOCs();
  renderOCLibrary();
  renderGallery();
  updateEngineUI();
}

init().catch((err) => {
  console.error('Init failed:', err);
  showToast('初始化本地存储失败');
});

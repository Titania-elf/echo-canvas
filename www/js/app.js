import { db, DEFAULT_SETTINGS } from './db.js';
import { createCivitaiController } from './civitai-view.js';
import { unlockAudio, playNotificationSound } from './sound.js';
import { compressImageFile, compressImageDataUrl, convertImageForShare, saveImageToSystemGallery, isNativeAndroid, hasNativeHttp, shareImageToDiscordWebhook, shareImagesToDiscordWebhook, shareImageViaSystem, shareImagesViaSystem, formatDiscordPromptBlock, consumePendingShare, onIncomingShare, readClipboardText, smartHttpJson } from './native-bridge.js';
import {
  confirmBundleReady,
  getNativeUpdateState,
  getLocalBuildInfo,
  onUpdateProgress,
  checkForUpdates,
  downloadOtaBundle,
  applyStagedOta,
  resetToBuiltinBundle,
  downloadAndInstallApk,
  installDownloadedApk,
  openReleasePage,
  formatBytes,
} from './updater.js';
import { reversePromptImage, fetchVisionModels, chatWithAI } from './vision.js';
import { generateWithNAI, isCustomNaiEndpoint, isV4PlusNaiModel, DEFAULT_NAI_BASE_URL } from './engine-nai.js';
import {
  generateWithComfyUI,
  syncComfyEnvironment,
  fetchComfyLoras,
  fetchComfyLoraFolders,
  fetchComfyRecipeFolders,
  fetchLoraManagerRecipes,
  saveLoraManagerRecipe,
  checkComfyLoraDownloaded,
  downloadCivitaiLoraToComfy,
  normalizeComfyApiWorkflow,
  inspectComfyWorkflowStages,
  normalizeFolderPath,
  fetchComfyPreviewMedia,
  getCachedComfyPreview,
  isComfyPreviewFailed,
  clearComfyPreviewCache,
  isVideoPreviewUrl,
  interruptComfyUI,
  pingEchoCanvasComfyHelper,
  deleteComfyOutputFiles,
} from './engine-comfy.js';
import {
  fetchDanbooruPosts,
  fetchPixivArtworks,
  fetchRemoteImageAsDataUrl,
  resolvePixivImageUrl,
  normalizePinterestBoardInput,
  resolvePinterestBoardInput,
  extractPinterestShortUrl,
  fetchPinterestBoardPins,
  fetchCivitaiModels,
  extractPinterestPinUrl,
  resolvePinterestPinImage,
} from './sites.js';

const state = {
  theme: 'light',
  activeTab: 'studio',
  activeEngine: 'nai',
  settings: structuredClone(DEFAULT_SETTINGS),
  ocs: [],
  gallery: [],
  workflows: [],
  selectedOcIds: [],
  selectedOutfitMap: {},
  refImageDataUrl: '',
  editingOcId: null,
  editingPortraitDataUrl: '',
  editingOutfits: [],
  lastResult: null,
  lastFirstPassDataUrl: '',
  viewingArtId: null,
  sharingArt: null,
  sharingArts: [],
  galleryBatchMode: false,
  gallerySelectedIds: new Set(),
  galleryBatchBusy: false,
  selectedDcWebhookId: '',
  promptSkills: [],
  defaultVisionSkillId: '',
  editingSkillId: null,
  workshopSkillId: '',
  workshopOcIds: [],
  workshopOutfitMap: {},
  workshopKeepRefOutfit: false,
  workshopMessages: [],
  workshopSessions: [],
  activeWorkshopSessionId: '',
  siteWorkshopPickMode: false,
  pendingDataCleanAction: '',
  workshopAttachImg: '',
  workshopAttachLabel: '',
  workshopSending: false,
  workshopAbortController: null,
  activeComfyStageIdx: 0,
  isGenerating: false,
  genAbortController: null,
  activeComfyPromptId: '',
  _cancelActiveReview: null,
  updater: {
    nativeState: null,
    checking: false,
    downloading: false,
    latestResult: null,
    barMode: '',
    needInstallPermission: false,
    statusMessage: '尚未检查更新',
  },

  // Phase 2: Sites state
  activeSite: 'danbooru',
  danbooruSort: 'rank',
  danbooruRating: 'general',
  pixivRankMode: 'daily',
  pixivSearchSort: 'date_d',
  pixivRating: 'general',
  siteOrientation: 'all',
  siteMinScore: 0,
  siteExcludeComic: false,
  siteLayout: 'masonry',
  siteDraftFilter: null,
  siteLastScrollTop: 0,
  siteModalScrollTop: 0,
  tabScrollTops: {},
  sitePage: 1,
  siteItems: [],
  siteLoadedOnce: false,
  siteLoading: false,
  viewingSiteItem: null,
  civitaiSort: 'Highest Rated',
  civitaiPeriod: 'Month',
  civitaiBaseModel: 'all',
  civitaiModelType: 'lora',
  civitaiTag: '',
  civitaiNsfw: false,
  civitaiNextCursor: '',
  civitaiHasMore: false,
  civitaiDownloadedIds: new Set(),
  viewingCivitaiModel: null,
  viewingCivitaiVersionIdx: 0,
  civitaiDownloading: false,  pinterestBoards: [],
  activePinterestBoardId: 'all',
  shareAutoGenerate: false,
  incomingShareImgDataUrl: '',
  incomingShareSourceLabel: '',
  pendingClipPrompt: '',
  lastSeenClipText: '',
  lastAppCopiedText: '',
  echoBridge: { url: '', autoGenerate: true },
  bridgePolling: false,
  pixivThumbCache: new Map(),
  loraCatalog: [],
  loraFolders: [],
  loraFolderCounts: null,
  loraFolder: '',
  loraRecursive: true,
  loraSort: 'date_desc',
  loraExpandedFolders: new Set(),
  loraStripScrollMap: new Map(),
  loraPendingReturn: null,
  loraLastVisitedChild: '',
  loraPage: 1,
  loraTotal: 0,
  loraHasMore: false,
  loraLoading: false,
  loraRequestSeq: 0,
  recipeRequestSeq: 0,
  loraTreeCollapsed: false,
  loraFoldersLoadedForHost: '',
  comfyPreviewHost: '',
  loraSource: '',
  recipeCatalog: [],
  recipeFilter: 'all',
  naiRecipes: [],
  editingNaiRecipeId: null,
  editingNaiRecipeCoverDataUrl: '',
  enginePresets: [],
  editingPresetId: null,
  editingPresetDraft: null,
  canvasSizePresets: [],
  customNegativePrompt: '',
  sidebarCollapsed: false,
  inspectorOpen: true,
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
  $('topbar-status').textContent = state.theme === 'dark' ? '暗室模式' : '白瓷画廊';
  $('icon-theme').innerHTML = state.theme === 'dark'
    ? '<path d="M20.2 14.2A8 8 0 1 1 9.8 3.8a6.3 6.3 0 0 0 10.4 10.4z" fill="currentColor" fill-opacity="0.2"></path><path d="M18 4.5l.5 1.3 1.3.5-1.3.5-.5 1.3-.5-1.3-1.3-.5 1.3-.5.5-1.3z" fill="currentColor" stroke="none"></path>'
    : '<circle cx="12" cy="12" r="4.5" fill="currentColor" fill-opacity="0.22"></circle><path d="M12 2.5v2.2M12 19.3v2.2M4.9 4.9l1.6 1.6M17.5 17.5l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.9 19.1l1.6-1.6M17.5 6.5l1.6-1.6"></path>';
}

const PAGE_TITLES = { studio: '创作', workshop: '提示词工坊', ocs: 'OC 档案', sites: '图站', civitai: 'Civitai', gallery: '画册', data: '数据管理' };
let civitaiController = null;
function isMobileViewport() { return window.innerWidth <= 820; }
function closeMobileSidebar() {
  $('app-sidebar')?.classList.remove('mobile-open');
  $('sidebar-backdrop')?.classList.remove('show');
}
function syncInspectorEdgeTab(isOpen) {
  const edgeBtn = $('btn-edge-inspector');
  if (!edgeBtn) return;
  edgeBtn.classList.toggle('is-open', Boolean(isOpen));
  edgeBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
}

function closeMobileInspector() {
  $('d-inspector')?.classList.remove('mobile-open');
  $('inspector-backdrop')?.classList.remove('show');
  syncInspectorEdgeTab(false);
}
function setSidebarCollapsed(collapsed) {
  state.sidebarCollapsed = Boolean(collapsed);
  $('app-sidebar')?.classList.toggle('collapsed', state.sidebarCollapsed);
  const btn = $('btn-toggle-sidebar');
  if (btn) btn.textContent = state.sidebarCollapsed ? '»' : '«';
}
function toggleInspector(forceOpen) {
  const ins = $('d-inspector');
  const bg = $('inspector-backdrop');
  if (!ins) return;
  if (isMobileViewport()) {
    const nextOpen = typeof forceOpen === 'boolean' ? forceOpen : !ins.classList.contains('mobile-open');
    ins.classList.toggle('mobile-open', nextOpen);
    bg?.classList.toggle('show', nextOpen);
    syncInspectorEdgeTab(nextOpen);
  } else {
    state.inspectorOpen = typeof forceOpen === 'boolean' ? forceOpen : !state.inspectorOpen;
    ins.classList.toggle('collapsed', !state.inspectorOpen);
  }
}
function renderSiteWorkshopPickBanner() {
  const banner = $('site-ws-pick-banner');
  if (banner) {
    banner.style.display = state.siteWorkshopPickMode ? 'flex' : 'none';
  }
}

function setSiteWorkshopPickMode(enabled) {
  const next = Boolean(enabled);
  if (state.siteWorkshopPickMode === next) {
    renderSiteWorkshopPickBanner();
    return;
  }
  state.siteWorkshopPickMode = next;
  renderSiteWorkshopPickBanner();
  if (state.siteItems.length) {
    renderSiteResults();
  }
}

function restoreMainScroll(y, { syncSiteBar = false } = {}) {
  const mainScroller = document.querySelector('.app-main');
  if (!mainScroller) return;
  const target = Math.max(0, Number(y) || 0);
  const apply = () => {
    if (syncSiteBar) state.siteLastScrollTop = target;
    mainScroller.scrollTop = target;
  };
  apply();
  requestAnimationFrame(() => {
    apply();
    requestAnimationFrame(apply);
  });
}

function switchTab(tabName, { preserveSitePickMode = false } = {}) {
  const prevTab = state.activeTab;
  const mainScroller = document.querySelector('.app-main');
  if (prevTab && prevTab !== tabName && mainScroller) {
    state.tabScrollTops[prevTab] = mainScroller.scrollTop;
  }
  if (tabName !== 'sites' && state.siteWorkshopPickMode) {
    state.siteWorkshopPickMode = false;
    renderSiteWorkshopPickBanner();
    if (state.siteItems.length) renderSiteResults();
  } else if (tabName === 'sites' && !preserveSitePickMode && state.siteWorkshopPickMode) {
    state.siteWorkshopPickMode = false;
    renderSiteWorkshopPickBanner();
    if (state.siteItems.length) renderSiteResults();
  }
  if (tabName !== 'gallery' && state.galleryBatchMode) {
    setGalleryBatchMode(false);
  }
  state.activeTab = tabName;
  document.querySelectorAll('.tab-panel').forEach((el) => {
    el.classList.toggle('active', el.id === `tab-${tabName}`);
  });
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
  const titleEl = $('d-page-title');
  if (titleEl) titleEl.textContent = PAGE_TITLES[tabName] || '创作';
  const insBtn = $('btn-toggle-inspector');
  if (insBtn) insBtn.style.display = tabName === 'studio' ? '' : 'none';
  const edgeBtn = $('btn-edge-inspector');
  if (edgeBtn) edgeBtn.classList.toggle('is-hidden', tabName !== 'studio');
  const engineSeg = $('topbar-engine-seg');
  if (engineSeg) engineSeg.style.display = tabName === 'studio' ? '' : 'none';
  closeMobileSidebar();
  if (tabName !== 'studio') closeMobileInspector();
  if (tabName === 'sites') {
    renderSiteWorkshopPickBanner();
    if (!state.siteLoadedOnce) loadSitePosts(true);
  }
  if (tabName === 'workshop') { renderWorkshopSelectors(); renderWorkshopMessages(); }
  if (tabName === 'civitai') {
    if (!civitaiController) {
      civitaiController = createCivitaiController({
        getState: () => state,
        showToast,
        copyText: (text) => copyPromptText(text),
        sendPromptToStudio: (prompt, negPrompt = '') => {
          const sceneInput = $('input-scene-tags');
          if (sceneInput && prompt) {
            const cur = sceneInput.value.trim();
            sceneInput.value = cur ? `${cur}, ${prompt}` : prompt;
          }
          if (negPrompt && $('input-neg-prompt')) {
            $('input-neg-prompt').value = negPrompt;
          }
          switchTab('studio');
          showToast('已将提示词填入创作页');
        },
        sendImageToWorkshop: (dataUrl, label) => {
          setWorkshopReferenceImage(dataUrl, label);
          switchTab('workshop');
          showToast('已选入提示词工坊，点「反推并融合」即可');
        },
        escapeHtml,
      });
    }
    civitaiController.onEnterTab();
  }
  if (tabName === 'data') renderDataManagement();
  if (prevTab !== tabName) {
    const savedY = state.tabScrollTops[tabName] || 0;
    restoreMainScroll(savedY, { syncSiteBar: tabName === 'sites' });
  }
}

function updateEngineUI() {
  document.querySelectorAll('#topbar-engine-seg .seg-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.engine === state.activeEngine);
  });
  const pill = $('btn-engine-pill');
  if (state.activeEngine === 'nai') {
    const ready = Boolean(state.settings.nai.apiKey?.trim()) || isCustomNaiEndpoint(state.settings.nai.baseUrl);
    pill.textContent = ready ? '已就绪' : '未配置';
    pill.classList.toggle('ok', ready);
  } else {
    const ready = Boolean(state.settings.comfy.serverUrl?.trim());
    pill.textContent = ready ? '已连接' : '未配置';
    pill.classList.toggle('ok', ready);
  }
  const isComfy = state.activeEngine === 'comfy';
  if ($('ins-nai-section')) $('ins-nai-section').style.display = isComfy ? 'none' : '';
  if ($('ins-nai-recipe-section')) $('ins-nai-recipe-section').style.display = isComfy ? 'none' : '';
  if ($('ins-nai-extra-wrap')) $('ins-nai-extra-wrap').style.display = isComfy ? 'none' : '';
  if ($('ins-comfy-section')) $('ins-comfy-section').style.display = isComfy ? '' : 'none';
  if ($('ins-lora-section')) $('ins-lora-section').style.display = isComfy ? '' : 'none';
  if ($('ins-comfy-extra-wrap')) $('ins-comfy-extra-wrap').style.display = isComfy ? '' : 'none';
  if (isComfy) renderComfyStudioPanel();
  else renderNaiStudioPanel();
  renderEnginePresetStrip();
  renderCanvasSizePresetStrip();
  updateCharRefVisibility();
  updatePromptPreview();
}

function getSelectedOCs() {
  const ids = Array.isArray(state.selectedOcIds) ? state.selectedOcIds : [];
  return ids.map((id) => state.ocs.find((o) => o.id === id)).filter(Boolean);
}

function getSelectedOC() {
  return getSelectedOCs()[0] || null;
}

function getSelectedOutfit(oc) {
  if (!oc) return null;
  const outfitId = state.selectedOutfitMap?.[oc.id];
  if (!outfitId) return null;
  return (oc.outfits || []).find((f) => f.id === outfitId) || null;
}

function clearStudioOCs() {
  state.selectedOcIds = [];
  state.selectedOutfitMap = {};
}

function setStudioSingleOC(ocId, outfitId) {
  if (!ocId) { clearStudioOCs(); return; }
  const oc = state.ocs.find((o) => o.id === ocId);
  if (!oc) { clearStudioOCs(); return; }
  state.selectedOcIds = [oc.id];
  const resolved = outfitId !== undefined
    ? (oc.outfits?.some((f) => f.id === outfitId) ? outfitId : null)
    : (oc.outfits?.[0]?.id || null);
  state.selectedOutfitMap = { [oc.id]: resolved };
}

function toggleStudioOC(ocId) {
  if (!ocId) { clearStudioOCs(); return; }
  const oc = state.ocs.find((o) => o.id === ocId);
  if (!oc) return;
  const idx = state.selectedOcIds.indexOf(ocId);
  if (idx >= 0) {
    state.selectedOcIds.splice(idx, 1);
    delete state.selectedOutfitMap[ocId];
  } else {
    state.selectedOcIds.push(ocId);
    if (!(ocId in state.selectedOutfitMap)) {
      state.selectedOutfitMap[ocId] = oc.outfits?.[0]?.id || null;
    }
  }
}

function pruneStudioOCs() {
  const validIds = new Set(state.ocs.map((o) => o.id));
  state.selectedOcIds = (state.selectedOcIds || []).filter((id) => validIds.has(id));
  const nextMap = {};
  state.selectedOcIds.forEach((id) => {
    const oc = state.ocs.find((o) => o.id === id);
    const cur = state.selectedOutfitMap?.[id] || null;
    nextMap[id] = cur && oc?.outfits?.some((f) => f.id === cur) ? cur : null;
  });
  state.selectedOutfitMap = nextMap;
}

function updatePromptEditorCharCount() {
  const el = $('pm-char-count');
  if (!el) return;
  const len = ($('pm-pos-input')?.value || '').length;
  el.textContent = `${len} 字符 · 支持自由滚动编辑长文本`;
}
function openPromptEditor() {
  const modal = $('modal-prompt-editor');
  if (!modal) return;
  const pos = $('pm-pos-input');
  const extra = $('pm-extra-input');
  const neg = $('pm-neg-input');
  if (pos) pos.value = $('input-scene-tags')?.value || '';
  if (extra) extra.value = $('input-extra-tags')?.value || '';
  if (neg) neg.value = state.customNegativePrompt || '';
  updatePromptEditorCharCount();
  updatePromptPreview();
  modal.style.display = 'flex';
  setTimeout(() => pos?.focus(), 40);
}
function closePromptEditor() {
  const modal = $('modal-prompt-editor');
  if (modal) modal.style.display = 'none';
}

function updateCharRefVisibility() {
  const selectedOCs = getSelectedOCs();
  const show = state.activeEngine === 'nai' && selectedOCs.some((o) => Boolean(o.portraitDataUrl));
  $('nai-charref-row').style.display = show ? 'block' : 'none';
}

function getSelectedNaiRecipe() {
  const id = state.settings.nai?.activeRecipeId || '';
  if (!id) return null;
  return (state.naiRecipes || []).find((r) => r.id === id) || null;
}

function dedupeCsvSegments(list) {
  const seen = new Set();
  const out = [];
  list.forEach((item) => {
    const text = String(item || '').trim();
    if (!text || seen.has(text)) return;
    seen.add(text);
    out.push(text);
  });
  return out;
}

function assemblePrompts() {
  const selectedOCs = getSelectedOCs();
  const naiRecipe = state.activeEngine === 'nai' ? getSelectedNaiRecipe() : null;
  const sceneTags = $('input-scene-tags').value.trim();
  const extraTags = $('input-extra-tags').value.trim();
  const isNaiMultiChar = state.activeEngine === 'nai'
    && isV4PlusNaiModel(state.settings.nai?.model)
    && selectedOCs.length >= 2;

  if (isNaiMultiChar) {
    const basePositiveParts = [];
    if (naiRecipe?.artistTags?.trim()) basePositiveParts.push(naiRecipe.artistTags.trim());
    if (naiRecipe?.positivePrompt?.trim()) basePositiveParts.push(naiRecipe.positivePrompt.trim());
    if (sceneTags) basePositiveParts.push(sceneTags);
    if (extraTags) basePositiveParts.push(extraTags);

    const baseNegativeParts = [];
    if (naiRecipe?.negativePrompt?.trim()) baseNegativeParts.push(naiRecipe.negativePrompt.trim());
    if (state.customNegativePrompt?.trim()) baseNegativeParts.push(state.customNegativePrompt.trim());

    const charPrompts = selectedOCs.map((oc) => {
      const outfit = getSelectedOutfit(oc);
      const pos = [oc.corePrompt?.trim(), outfit?.prompt?.trim()].filter(Boolean).join(', ');
      const uc = (oc.negativePrompt || '').trim();
      return { ocId: oc.id, ocName: oc.name, prompt: pos, uc };
    });

    const basePositive = basePositiveParts.join(', ');
    const previewLines = [];
    if (basePositive) previewLines.push(`[主画面] ${basePositive}`);
    charPrompts.forEach((c, idx) => {
      if (c.prompt) previewLines.push(`[角色${idx + 1} · ${c.ocName}] ${c.prompt}`);
    });
    const fullPositive = [basePositive, ...charPrompts.map((c) => c.prompt)].filter(Boolean).join(', ');

    return {
      positive: basePositive,
      negative: baseNegativeParts.join(', '),
      charPrompts,
      previewText: previewLines.join('\n'),
      fullPositive,
    };
  }

  const positiveParts = [];
  if (naiRecipe?.artistTags?.trim()) positiveParts.push(naiRecipe.artistTags.trim());
  if (naiRecipe?.positivePrompt?.trim()) positiveParts.push(naiRecipe.positivePrompt.trim());
  selectedOCs.forEach((oc) => {
    const outfit = getSelectedOutfit(oc);
    if (oc?.corePrompt?.trim()) positiveParts.push(oc.corePrompt.trim());
    if (outfit?.prompt?.trim()) positiveParts.push(outfit.prompt.trim());
  });
  if (sceneTags) positiveParts.push(sceneTags);
  if (extraTags) positiveParts.push(extraTags);

  const negativeParts = [];
  if (naiRecipe?.negativePrompt?.trim()) negativeParts.push(naiRecipe.negativePrompt.trim());
  if (state.customNegativePrompt?.trim()) negativeParts.push(state.customNegativePrompt.trim());
  selectedOCs.forEach((oc) => {
    if (oc?.negativePrompt?.trim()) negativeParts.push(oc.negativePrompt.trim());
  });

  const joinedPositive = positiveParts.join(', ');
  return {
    positive: joinedPositive,
    negative: dedupeCsvSegments(negativeParts).join(', '),
    charPrompts: [],
    previewText: joinedPositive,
    fullPositive: joinedPositive,
  };
}

function updatePromptPreview() {
  const { previewText } = assemblePrompts();
  const preview = $('prompt-preview-text');
  if (preview) preview.textContent = previewText || '（请先选择 OC 或输入画面描述）';
  updatePromptEditorCharCount();
}

function setWorkshopReferenceImage(dataUrl, label = '已附带参考图', { autoReverse = false } = {}) {
  if (!dataUrl) return;
  if (!state.workshopOcIds.length && state.selectedOcIds.length) {
    const validIds = state.selectedOcIds.filter((id) => state.ocs.some((o) => o.id === id));
    if (validIds.length) {
      state.workshopOcIds = [...validIds];
      state.workshopOutfitMap = {};
      validIds.forEach((id) => {
        const oc = state.ocs.find((o) => o.id === id);
        const stOutfit = state.selectedOutfitMap?.[id];
        state.workshopOutfitMap[id] = stOutfit || oc?.outfits?.[0]?.id || '';
      });
    }
  }
  state.workshopAttachImg = dataUrl;
  state.workshopAttachLabel = label || '已附带参考图';
  if ($('ws-attach-img')) $('ws-attach-img').src = dataUrl;
  if ($('ws-attach-name')) $('ws-attach-name').textContent = state.workshopAttachLabel;
  if ($('ws-attach-preview')) $('ws-attach-preview').style.display = 'flex';
  renderWorkshopSelectors();
  switchTab('workshop');
  if (autoReverse) {
    setTimeout(() => sendWorkshopMessage({ isReverse: true }), 80);
  }
}

function setStudioReferenceImage(dataUrl, summaryText) {
  setWorkshopReferenceImage(dataUrl, summaryText || '已附带参考图');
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

  pruneStudioOCs();
  const pillsHtml = [
    `<button class="oc-pill ${state.selectedOcIds.length === 0 ? 'active' : ''}" data-oc-id="">
      <span class="oc-pill-avatar">无</span>
      <span class="oc-pill-name">自由创作</span>
    </button>`,
    ...state.ocs.map((oc) => {
      const selIdx = state.selectedOcIds.indexOf(oc.id);
      const isSel = selIdx >= 0;
      const avatar = oc.portraitDataUrl
        ? `<img class="oc-pill-avatar" src="${oc.portraitDataUrl}" alt="${escapeHtml(oc.name)}" />`
        : `<span class="oc-pill-avatar">${escapeHtml(oc.name.slice(0, 1))}</span>`;
      const orderBadge = isSel && state.selectedOcIds.length >= 2
        ? `<span class="oc-pill-order">${selIdx + 1}</span>`
        : '';
      return `<button class="oc-pill ${isSel ? 'active' : ''}" data-oc-id="${oc.id}">
        ${avatar}
        <span class="oc-pill-name">${escapeHtml(oc.name)}</span>
        ${orderBadge}
      </button>`;
    }),
  ].join('');

  strip.innerHTML = pillsHtml;
  strip.querySelectorAll('.oc-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      toggleStudioOC(btn.dataset.ocId || '');
      renderStudioOCs();
      updatePromptPreview();
    });
  });

  const selectedOCs = getSelectedOCs();
  const ocsWithOutfits = selectedOCs
    .map((oc, idx) => ({ oc, idx }))
    .filter(({ oc }) => Array.isArray(oc.outfits) && oc.outfits.length > 0);
  const outfitStrip = $('studio-outfit-strip');

  if (ocsWithOutfits.length > 0) {
    outfitStrip.style.display = 'flex';
    if (selectedOCs.length === 1) {
      const oc = selectedOCs[0];
      const activeOutfitId = state.selectedOutfitMap?.[oc.id] || null;
      outfitStrip.classList.remove('multi-oc');
      outfitStrip.innerHTML = [
        `<button class="chip ${activeOutfitId === null ? 'active' : ''}" data-oc-id="${oc.id}" data-outfit-id="">不限服装</button>`,
        ...oc.outfits.map(
          (f) => `<button class="chip ${activeOutfitId === f.id ? 'active' : ''}" data-oc-id="${oc.id}" data-outfit-id="${f.id}">${escapeHtml(f.name)}</button>`
        ),
      ].join('');
    } else {
      outfitStrip.classList.add('multi-oc');
      outfitStrip.innerHTML = ocsWithOutfits.map(({ oc, idx }) => {
        const activeOutfitId = state.selectedOutfitMap?.[oc.id] || null;
        return `<div class="studio-outfit-group">
          <span class="studio-outfit-group-label">${idx + 1}. ${escapeHtml(oc.name)}</span>
          <div class="studio-outfit-group-chips">
            <button class="chip ${activeOutfitId === null ? 'active' : ''}" data-oc-id="${oc.id}" data-outfit-id="">不限服装</button>
            ${oc.outfits.map(
              (f) => `<button class="chip ${activeOutfitId === f.id ? 'active' : ''}" data-oc-id="${oc.id}" data-outfit-id="${f.id}">${escapeHtml(f.name)}</button>`
            ).join('')}
          </div>
        </div>`;
      }).join('');
    }
    outfitStrip.querySelectorAll('.chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const ocId = chip.dataset.ocId;
        if (!ocId) return;
        state.selectedOutfitMap[ocId] = chip.dataset.outfitId || null;
        renderStudioOCs();
        updatePromptPreview();
      });
    });
  } else {
    outfitStrip.classList.remove('multi-oc');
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

/* ==================== Phase 2：图站浏览（Danbooru & Pixiv） ==================== */
const DANBOORU_SORT_OPTIONS = [
  { id: 'rank', label: '热门趋势' },
  { id: 'newest', label: '最新发布' },
  { id: 'score', label: '最高评分' },
  { id: 'favcount', label: '最多收藏' },
  { id: 'random', label: '随机漫游' },
];
const PIXIV_RANK_OPTIONS = [
  { id: 'daily', label: '日榜' },
  { id: 'weekly', label: '周榜' },
  { id: 'monthly', label: '月榜' },
  { id: 'rookie', label: '新人榜' },
];
const PIXIV_SEARCH_SORT_OPTIONS = [
  { id: 'date_d', label: '最新优先' },
  { id: 'popular_d', label: '热度优先' },
];
const CIVITAI_SORT_OPTIONS = [
  { id: 'Highest Rated', label: '最热门' },
  { id: 'Most Downloaded', label: '最多下载' },
  { id: 'Newest', label: '最新发布' },
];

function getSiteSortContext() {
  const query = $('input-site-query')?.value.trim() || '';
  if (state.activeSite === 'danbooru') return { options: DANBOORU_SORT_OPTIONS, current: state.danbooruSort, kind: 'danbooru' };
  if (state.activeSite === 'civitai') return { options: CIVITAI_SORT_OPTIONS, current: state.civitaiSort, kind: 'civitai' };
  if (state.activeSite === 'pinterest') {
    const opts = [
      { id: 'all', label: state.pinterestBoards.length ? '全部画板' : '未添加画板' },
      ...state.pinterestBoards.map((b) => ({ id: b.id, label: b.label })),
    ];
    const cur = opts.some((o) => o.id === state.activePinterestBoardId) ? state.activePinterestBoardId : 'all';
    state.activePinterestBoardId = cur;
    return { options: opts, current: cur, kind: 'pinterest' };
  }
  if (query) return { options: PIXIV_SEARCH_SORT_OPTIONS, current: state.pixivSearchSort, kind: 'pixiv-search' };
  return { options: PIXIV_RANK_OPTIONS, current: state.pixivRankMode, kind: 'pixiv-rank' };
}

function getActiveFilterSummary() {
  const parts = [];
  if (state.activeSite === 'civitai') {
    if (state.civitaiModelType === 'checkpoint') parts.push('大模型');
    else if (state.civitaiModelType === 'all') parts.push('LoRA+大模型');
    if (state.civitaiBaseModel && state.civitaiBaseModel !== 'all') {
      parts.push(state.civitaiBaseModel === 'MOSS Image' ? 'MOSS' : state.civitaiBaseModel);
    }
    const tagMap = { style: '画风', character: '角色', clothing: '服装', pose: '姿势', concept: '概念', background: '场景' };
    if (state.civitaiTag) parts.push(tagMap[state.civitaiTag] || `#${state.civitaiTag}`);
    const periodMap = { Week: '本周', Month: '本月', Year: '今年', AllTime: '全部时间' };
    if (state.civitaiPeriod && state.civitaiPeriod !== 'Month') parts.push(periodMap[state.civitaiPeriod] || state.civitaiPeriod);
    if (state.civitaiNsfw) parts.push('含 NSFW');
    return parts;
  }
  const orientMap = { portrait: '竖图', landscape: '横图', square: '方图' };
  if (state.siteOrientation !== 'all') parts.push(orientMap[state.siteOrientation]);
  const rating = state.activeSite === 'danbooru' ? state.danbooruRating : state.pixivRating;
  if (rating !== 'general') parts.push({ sensitive: '含微露', r18: 'R-18', all: '全分级' }[rating] || rating);
  if (state.siteMinScore > 0) parts.push(`${state.siteMinScore}+`);
  if (state.siteExcludeComic) parts.push('纯插画');
  return parts;
}

function updateSiteTabUI() {
  if (state.activeSite === 'pinterest' || state.activeSite === 'civitai') state.activeSite = 'danbooru';
  document.querySelectorAll('.site-switcher .site-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.site === state.activeSite);
  });
  const isDan = state.activeSite === 'danbooru';
  const isPin = state.activeSite === 'pinterest';
  const isCiv = state.activeSite === 'civitai';
  const input = $('input-site-query');
  if (input) {
    input.placeholder = isDan
      ? '搜标签，如 scenery sunset'
      : isPin
        ? '筛选已订阅画板，或直接粘贴画板链接 / pin.it 短链添加'
        : isCiv
          ? '搜 LoRA 关键词，或直接粘贴 Civitai 模型链接 / ID'
          : '搜关键词，或直接贴作品 PID / 链接';
  }
  const clearBtn = $('btn-site-clear');
  if (clearBtn && input) clearBtn.style.display = input.value.trim() ? 'grid' : 'none';

  const sortCtx = getSiteSortContext();
  const activeSort = sortCtx.options.find((o) => o.id === sortCtx.current) || sortCtx.options[0];
  if ($('site-sort-label')) $('site-sort-label').textContent = activeSort.label;

  if ($('btn-pin-boards')) $('btn-pin-boards').style.display = isPin ? 'inline-flex' : 'none';
  if ($('btn-site-filter')) $('btn-site-filter').style.display = isPin ? 'none' : 'inline-flex';

  const filterParts = isPin ? [] : getActiveFilterSummary();
  if ($('site-filter-dot')) $('site-filter-dot').style.display = filterParts.length ? 'inline-block' : 'none';
  if ($('site-filter-label')) {
    $('site-filter-label').textContent = filterParts.length
      ? (filterParts.length === 1 ? `筛选 · ${filterParts[0]}` : `筛选 · ${filterParts.length}`)
      : '筛选';
  }
  if ($('btn-site-filter')) $('btn-site-filter').classList.toggle('active', filterParts.length > 0);
  const quickBar = $('civitai-quick-bar');
  if (quickBar) {
    quickBar.style.display = isCiv ? 'flex' : 'none';
    if (isCiv) {
      $('civitai-quick-base-group')?.querySelectorAll('.civitai-quick-pill').forEach((b) => {
        b.classList.toggle('active', b.dataset.civBase === (state.civitaiBaseModel || 'all'));
      });
      $('civitai-quick-type-group')?.querySelectorAll('.civitai-quick-pill').forEach((b) => {
        b.classList.toggle('active', b.dataset.civType === (state.civitaiModelType || 'lora'));
      });
    }
  }

  const isCompact = state.siteLayout === 'compact';
  if ($('site-layout-icon-masonry')) $('site-layout-icon-masonry').style.display = isCompact ? 'none' : 'block';
  if ($('site-layout-icon-compact')) $('site-layout-icon-compact').style.display = isCompact ? 'block' : 'none';
  const envHint = $('pixiv-env-hint');
  if (envHint) {
    if (isPin && !isNativeAndroid()) {
      envHint.textContent = 'Pinterest 公开画板在浏览器网页预览受跨域限制，在安卓 APP 内可直接原生加载瀑布流。';
      envHint.style.display = 'block';
    } else if (!isDan && !isPin && !isCiv && !isNativeAndroid() && !state.settings.sites?.pixivApiProxy) {
      envHint.textContent = 'P站接口在浏览器网页端受跨域限制，在安卓 APP 内可直接原生浏览榜单与原图。';
      envHint.style.display = 'block';
    } else {
      envHint.style.display = 'none';
    }
  }
}

function renderSiteSortMenu() {
  const menu = $('site-sort-menu');
  if (!menu) return;
  const ctx = getSiteSortContext();
  menu.innerHTML = ctx.options.map((opt) =>
    `<button type="button" class="site-sort-item ${opt.id === ctx.current ? 'active' : ''}" data-sort-id="${opt.id}"><span>${escapeHtml(opt.label)}</span>${opt.id === ctx.current ? '<span>✓</span>' : ''}</button>`
  ).join('');
  menu.querySelectorAll('.site-sort-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = btn.dataset.sortId;
      if (ctx.kind === 'danbooru') state.danbooruSort = val;
      else if (ctx.kind === 'civitai') state.civitaiSort = val;
      else if (ctx.kind === 'pinterest') state.activePinterestBoardId = val;
      else if (ctx.kind === 'pixiv-search') state.pixivSearchSort = val;
      else state.pixivRankMode = val;
      menu.style.display = 'none';
      updateSiteTabUI();
  renderWorkshopSelectors();
  renderWorkshopMessages();
      loadSitePosts(true);
    });
  });
}

function syncFilterSheetControls() {
  const d = state.siteDraftFilter;
  if (!d) return;
  if (state.activeSite === 'civitai') {
    $('sf-civitai-type-group')?.querySelectorAll('.sf-opt').forEach((b) => b.classList.toggle('active', b.dataset.val === d.civitaiModelType));
    $('sf-civitai-base-group')?.querySelectorAll('.sf-opt').forEach((b) => b.classList.toggle('active', b.dataset.val === d.civitaiBaseModel));
    $('sf-civitai-tag-group')?.querySelectorAll('.sf-opt').forEach((b) => b.classList.toggle('active', b.dataset.val === (d.civitaiTag || '')));
    $('sf-civitai-period-group')?.querySelectorAll('.sf-opt').forEach((b) => b.classList.toggle('active', b.dataset.val === d.civitaiPeriod));
    $('sf-civitai-nsfw-group')?.querySelectorAll('.sf-opt').forEach((b) => b.classList.toggle('active', b.dataset.val === String(Boolean(d.civitaiNsfw))));
    return;
  }
  $('sf-orientation-group').querySelectorAll('.sf-opt').forEach((b) => b.classList.toggle('active', b.dataset.val === d.orientation));
  $('sf-rating-group').querySelectorAll('.sf-opt').forEach((b) => b.classList.toggle('active', b.dataset.val === d.rating));
  $('sf-score-group').querySelectorAll('.sf-opt').forEach((b) => b.classList.toggle('active', Number(b.dataset.val) === Number(d.minScore)));
  $('sf-exclude-comic').checked = Boolean(d.excludeComic);
}

function openSiteFilterSheet() {
  const isCiv = state.activeSite === 'civitai';
  const isDan = state.activeSite === 'danbooru';
  if ($('sf-art-body')) $('sf-art-body').style.display = isCiv ? 'none' : '';
  if ($('sf-civitai-body')) $('sf-civitai-body').style.display = isCiv ? '' : 'none';
  if (isCiv) {
    state.siteDraftFilter = {
      civitaiModelType: state.civitaiModelType || 'lora',
      civitaiBaseModel: state.civitaiBaseModel || 'all',
      civitaiTag: state.civitaiTag || '',
      civitaiPeriod: state.civitaiPeriod || 'Month',
      civitaiNsfw: Boolean(state.civitaiNsfw),
    };
    syncFilterSheetControls();
    $('modal-site-filter').style.display = 'flex';
    return;
  }
  state.siteDraftFilter = {
    orientation: state.siteOrientation,
    rating: isDan ? state.danbooruRating : state.pixivRating,
    minScore: state.siteMinScore,
    excludeComic: state.siteExcludeComic,
  };
  const ratingGroup = $('sf-rating-group');
  const opts = isDan
    ? [{ val: 'general', label: '全年龄' }, { val: 'sensitive', label: '含微露' }, { val: 'all', label: '全部' }]
    : [{ val: 'general', label: '全年龄' }, { val: 'r18', label: '含 R-18' }, { val: 'all', label: '全部' }];
  ratingGroup.innerHTML = opts.map((o) => `<button type="button" class="sf-opt" data-val="${o.val}">${o.label}</button>`).join('');
  ratingGroup.querySelectorAll('.sf-opt').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.siteDraftFilter.rating = btn.dataset.val;
      syncFilterSheetControls();
    });
  });
  syncFilterSheetControls();
  $('modal-site-filter').style.display = 'flex';
}
async function loadSitePosts(reset = true) {
  if (state.siteLoading) return;
  state.siteLoading = true;
  updateSiteTabUI();
  renderWorkshopSelectors();
  renderWorkshopMessages();
  let query = $('input-site-query').value.trim();
  const siteTitle = state.activeSite === 'danbooru' ? 'Danbooru' : state.activeSite === 'pinterest' ? 'Pinterest' : state.activeSite === 'civitai' ? 'Civitai' : 'Pixiv';

  if (state.activeSite === 'pinterest' && query && (query.includes('pinterest.') || query.includes('pin.it/') || query.includes('/'))) {
    const isShort = Boolean(extractPinterestShortUrl(query));
    const directBoard = normalizePinterestBoardInput(query);
    if (directBoard || isShort) {
      const addedBoard = await addPinterestBoard(query, '');
      if (addedBoard) {
        $('input-site-query').value = '';
        query = '';
        state.activePinterestBoardId = addedBoard.id;
        updateSiteTabUI();
      } else if (isShort) {
        state.siteLoading = false;
        return;
      }
    }
  }

  if (state.activeSite === 'pinterest' && !state.pinterestBoards.length) {
    state.siteItems = [];
    $('site-status-bar').style.display = 'none';
    $('btn-site-more').style.display = 'none';
    $('site-results-grid').innerHTML = `
      <div class="pin-empty-box">
        <div>还没有订阅任何 Pinterest 公开画板</div>
        <div class="hint-text">添加公开画板链接即可在这里刷瀑布流；平时在官方 Pinterest 看到喜欢的图，也可以直接点「分享」→「回声绘境」送进反推。</div>
        <button class="btn-primary sm" id="btn-empty-add-pin" type="button">+ 添加公开画板</button>
      </div>`;
    $('btn-empty-add-pin')?.addEventListener('click', () => openPinterestBoardsModal());
    state.siteLoading = false;
    return;
  }

  if (reset) {
    state.sitePage = 1;
    state.civitaiNextCursor = '';
    state.civitaiHasMore = false;
    state.siteItems = [];
    $('site-results-grid').innerHTML = `<div class="empty-state">正在连接 ${siteTitle} 拉取${state.activeSite === 'civitai' ? ' LoRA 列表' : '图集'}...</div>`;
    $('btn-site-more').style.display = 'none';
  } else {
    $('btn-site-more').textContent = '加载中...';
  }

  try {
    let items = [];
    if (state.activeSite === 'danbooru') {
      items = await fetchDanbooruPosts({
        query,
        sort: state.danbooruSort,
        rating: state.danbooruRating,
        orientation: state.siteOrientation,
        minScore: state.siteMinScore,
        excludeComic: state.siteExcludeComic,
        page: state.sitePage,
        limit: 24,
        sitesConfig: state.settings.sites,
      });
    } else if (state.activeSite === 'pinterest') {
      const pinRes = await fetchPinterestBoardPins({
        boards: state.pinterestBoards,
        activeBoardId: state.activePinterestBoardId,
        query,
      });
      items = pinRes.items || [];
      const issueBoards = [...(pinRes.failedBoards || []), ...(pinRes.emptyBoards || [])];
      state._pinBoardWarning = issueBoards.length
        ? `未拉到图：${issueBoards.map((b) => b.label).join('、')}（可能为私密画板或链接失效）`
        : '';
      if (reset && state._pinBoardWarning) showToast(state._pinBoardWarning, 4200);
    } else if (state.activeSite === 'civitai') {
      const civRes = await fetchCivitaiModels({
        query,
        sort: state.civitaiSort,
        period: state.civitaiPeriod,
        baseModel: state.civitaiBaseModel,
        modelType: state.civitaiModelType,
        tag: state.civitaiTag,
        nsfw: state.civitaiNsfw,
        page: state.sitePage,
        cursor: reset ? '' : state.civitaiNextCursor,
        limit: 20,
        sitesConfig: state.settings.sites,
      });
      items = civRes.items || [];
      state.civitaiNextCursor = civRes.nextCursor || '';
      state.civitaiHasMore = Boolean(civRes.hasMore);
    } else {
      items = await fetchPixivArtworks({
        rankMode: state.pixivRankMode,
        searchSort: state.pixivSearchSort,
        rating: state.pixivRating,
        orientation: state.siteOrientation,
        minScore: state.siteMinScore,
        excludeComic: state.siteExcludeComic,
        query,
        page: state.sitePage,
        sitesConfig: state.settings.sites,
      });
    }

    const mainScroller = document.querySelector('.app-main');
    const prevScrollTop = (!reset && mainScroller) ? mainScroller.scrollTop : 0;
    state.siteLoadedOnce = true;
    state.siteItems = reset ? items : [...state.siteItems, ...items];
    renderSiteResults();
    if (reset) {
      state.tabScrollTops.sites = 0;
      state.siteModalScrollTop = 0;
      if (state.activeTab === 'sites') restoreMainScroll(0, { syncSiteBar: true });
    } else if (state.activeTab === 'sites' && prevScrollTop > 0) {
      restoreMainScroll(prevScrollTop, { syncSiteBar: true });
    }

    const bar = $('site-status-bar');
    bar.style.display = 'block';
    const filterParts = state.activeSite === 'pinterest' ? [] : getActiveFilterSummary();
    const pinWarn = state.activeSite === 'pinterest' && state._pinBoardWarning ? ` · ${state._pinBoardWarning}` : '';
    const unitLabel = state.activeSite === 'civitai' ? (state.civitaiModelType === 'checkpoint' ? '个大模型' : state.civitaiModelType === 'all' ? '个模型' : '个 LoRA') : '幅作品';
    bar.textContent = `${siteTitle} · ${state.siteItems.length} ${unitLabel}${filterParts.length ? ` · ${filterParts.join(' / ')}` : ''}${pinWarn}`;
    const canLoadMore = state.activeSite === 'civitai'
      ? state.civitaiHasMore
      : (state.activeSite !== 'pinterest' && items.length >= 8);
    $('btn-site-more').style.display = canLoadMore ? 'block' : 'none';
    $('btn-site-more').textContent = '加载下一页';
  } catch (err) {
    if (reset) {
      $('site-results-grid').innerHTML = `<div class="empty-state">${escapeHtml(err.message || '拉取失败，请检查网络连接')}</div>`;
    } else {
      showToast(err.message || '加载下一页失败', 3400);
      $('btn-site-more').textContent = '加载下一页';
    }
  } finally {
    state.siteLoading = false;
  }
}

function getMasonryColumnCount() {
  const w = window.innerWidth || 400;
  if (w >= 1040) return 4;
  if (w >= 720) return 3;
  return 2;
}

function formatCompactCount(n) {
  const num = Number(n || 0);
  if (num >= 10000) return `${(num / 10000).toFixed(1)}w`;
  if (num >= 1000) return `${(num / 1000).toFixed(1)}k`;
  return String(num);
}

function formatCivitaiSizeKB(kb) {
  const val = Number(kb || 0);
  if (!val) return '';
  if (val >= 1024 * 1024) return `${(val / (1024 * 1024)).toFixed(2)} GB`;
  if (val >= 1024) return `${(val / 1024).toFixed(1)} MB`;
  return `${Math.round(val)} KB`;
}

function buildSiteCardHtml(item, idx, isCompact) {
  if (item.source === 'civitai') {
    let ratioStyle = '';
    if (!isCompact) {
      const rawRatio = item.width && item.height ? item.width / item.height : 0.74;
      const clamped = Math.max(0.55, Math.min(1.6, rawRatio));
      ratioStyle = `style="aspect-ratio:${clamped.toFixed(3)}"`;
    }
    const isOwned = (item.versions || []).some((v) => state.civitaiDownloadedIds.has(v.id));
    const dlText = item.downloadCount > 0 ? `↓ ${formatCompactCount(item.downloadCount)}` : '';
    const mediaHtml = item.isVideoCover
      ? `<video src="${escapeHtml(item.thumbUrl)}" muted loop playsinline autoplay preload="metadata" style="width:100%;height:100%;object-fit:cover;display:block;"></video>`
      : `<img src="${escapeHtml(item.thumbUrl)}" alt="${escapeHtml(item.title)}" loading="lazy" />`;
    return `<div class="site-art-card civitai-card" data-site-idx="${idx}" ${ratioStyle}>
      ${mediaHtml}
      ${isOwned ? '<span class="civitai-dl-badge">已下载</span>' : ''}
      ${item.modelType === 'Checkpoint' ? '<span class="civitai-type-badge">大模型</span>' : ''}
      <div class="civitai-card-overlay">
        <div class="civitai-card-title">${escapeHtml(item.title)}</div>
        <div class="civitai-card-sub">
          <span class="civitai-base-pill">${escapeHtml(item.baseModel || 'LoRA')}</span>
          <span>${escapeHtml(dlText)}</span>
        </div>
      </div>
    </div>`;
  }
  const imgSrc = item.source === 'pixiv'
    ? (state.pixivThumbCache.get(item.thumbUrl) || resolvePixivImageUrl(item.thumbUrl, state.settings.sites))
    : item.thumbUrl;

  let ratioStyle = '';
  if (!isCompact) {
    const rawRatio = item.width && item.height ? item.width / item.height : 0.78;
    const clamped = Math.max(0.48, Math.min(2.1, rawRatio));
    ratioStyle = `style="aspect-ratio:${clamped.toFixed(3)}"`;
  }

  let corner = '';
  if (item.source === 'pixiv') {
    if (item.rankLabel) corner = item.rankLabel;
    else if (item.pageCount > 1) corner = `${item.pageCount}P`;
  } else if (item.score >= 30) {
    corner = `★ ${item.score}`;
  }

  const pickBtnHtml = state.siteWorkshopPickMode
    ? `<button type="button" class="site-art-pick-btn" data-site-pick="${idx}">选入</button>`
    : '';

  return `<div class="site-art-card ${state.siteWorkshopPickMode ? 'has-pick-btn' : ''}" data-site-idx="${idx}" ${ratioStyle}>
    <img src="${escapeHtml(imgSrc)}" data-px-url="${item.source === 'pixiv' ? escapeHtml(item.thumbUrl) : ''}" alt="${escapeHtml(item.title)}" loading="lazy" />
    ${corner ? `<span class="site-art-corner">${escapeHtml(corner)}</span>` : ''}
    ${pickBtnHtml}
  </div>`;
}

async function pickSiteItemForWorkshop(item, btnEl = null) {
  if (!item) return;
  const oldText = btnEl ? btnEl.textContent : '';
  if (btnEl) {
    btnEl.disabled = true;
    btnEl.textContent = '载入中…';
  }
  try {
    const dataUrl = item._cachedFullDataUrl
      || await fetchRemoteImageAsDataUrl(item.fullUrl || item.thumbUrl, item.source, state.settings.sites);
    item._cachedFullDataUrl = dataUrl;
    const srcLabel = item.source === 'pixiv' ? 'Pixiv' : item.source === 'pinterest' ? 'Pinterest' : 'Danbooru';
    setWorkshopReferenceImage(dataUrl, `${srcLabel} · ${item.title || '参考图'}`);
    showToast('已选入提示词工坊，点「反推并融合」即可');
  } catch (err) {
    showToast(`载入图片失败：${err.message || '请稍后重试'}`, 3600);
  } finally {
    if (btnEl) {
      btnEl.disabled = false;
      btnEl.textContent = oldText || '选入';
    }
  }
}

function renderSiteResults() {
  const stage = $('site-results-grid');
  if (!state.siteItems.length) {
    stage.innerHTML = `<div class="empty-state">当前条件下没有匹配的作品，试试放宽筛选或换个关键词。</div>`;
    return;
  }

  const isCompact = state.siteLayout === 'compact';
  if (isCompact) {
    stage.innerHTML = `<div class="site-compact-grid">${state.siteItems.map((item, idx) => buildSiteCardHtml(item, idx, true)).join('')}</div>`;
  } else {
    const colCount = getMasonryColumnCount();
    const cols = Array.from({ length: colCount }, () => ({ h: 0, html: [] }));
    state.siteItems.forEach((item, idx) => {
      const rawRatio = item.width && item.height ? item.width / item.height : 0.78;
      const clamped = Math.max(0.48, Math.min(2.1, rawRatio));
      let minCol = cols[0];
      for (let i = 1; i < cols.length; i += 1) {
        if (cols[i].h < minCol.h) minCol = cols[i];
      }
      minCol.html.push(buildSiteCardHtml(item, idx, false));
      minCol.h += 1 / clamped;
    });
    stage.innerHTML = `<div class="site-masonry">${cols.map((c) => `<div class="site-masonry-col">${c.html.join('')}</div>`).join('')}</div>`;
  }

  stage.querySelectorAll('.site-art-card').forEach((card) => {
    card.addEventListener('click', (e) => {
      const pickBtn = e.target.closest?.('.site-art-pick-btn');
      const item = state.siteItems[Number(card.dataset.siteIdx)];
      if (!item) return;
      if (pickBtn) {
        e.stopPropagation();
        pickSiteItemForWorkshop(item, pickBtn);
        return;
      }
      if (item.source === 'civitai') { openCivitaiDetailModal(item); return; }
      openSiteDetailModal(item);
    });
  });

  if (state.activeSite === 'pixiv' && isNativeAndroid()) {
    stage.querySelectorAll('img[data-px-url]').forEach(async (imgEl) => {
      const rawUrl = imgEl.dataset.pxUrl;
      if (!rawUrl) return;
      if (state.pixivThumbCache.has(rawUrl)) {
        imgEl.src = state.pixivThumbCache.get(rawUrl);
        return;
      }
      try {
        const dataUrl = await fetchRemoteImageAsDataUrl(rawUrl, 'pixiv', state.settings.sites);
        state.pixivThumbCache.set(rawUrl, dataUrl);
        imgEl.src = dataUrl;
      } catch {
        // Keep fallback
      }
    });
  }
}
function renderCivitaiMediaPreview(mediaItem) {
  const box = $('civitai-detail-media');
  if (!box) return;
  if (!mediaItem || !mediaItem.url) {
    box.innerHTML = '<div class="empty-state">暂无示例图</div>';
    return;
  }
  if (mediaItem.isVideo) {
    box.innerHTML = `<video src="${escapeHtml(mediaItem.fullUrl || mediaItem.url)}" controls muted loop playsinline autoplay></video>`;
  } else {
    box.innerHTML = `<img id="civitai-detail-img" src="${escapeHtml(mediaItem.fullUrl || mediaItem.url)}" alt="LoRA 示例图" />`;
  }
}

async function renderCivitaiDetailVersion(model, verIdx = 0) {
  const versions = Array.isArray(model?.versions) ? model.versions : [];
  const ver = versions[verIdx] || versions[0] || null;
  state.viewingCivitaiVersionIdx = ver ? versions.indexOf(ver) : 0;

  const imgs = ver?.images || [];
  renderCivitaiMediaPreview(imgs[0] || null);

  const thumbsEl = $('civitai-detail-thumbs');
  if (thumbsEl) {
    if (imgs.length > 1) {
      thumbsEl.style.display = 'flex';
      thumbsEl.innerHTML = imgs.slice(0, 10).map((im, i) => `
        <button type="button" class="civitai-thumb-btn ${i === 0 ? 'active' : ''}" data-civitai-thumb="${i}">
          ${im.isVideo ? '<span style="font-size:11px;display:grid;place-items:center;height:100%;">▶</span>' : `<img src="${escapeHtml(im.thumbUrl || im.url)}" alt="" loading="lazy" />`}
        </button>
      `).join('');
      thumbsEl.querySelectorAll('.civitai-thumb-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const i = Number(btn.dataset.civitaiThumb || 0);
          thumbsEl.querySelectorAll('.civitai-thumb-btn').forEach((b) => b.classList.toggle('active', b === btn));
          renderCivitaiMediaPreview(imgs[i]);
        });
      });
    } else {
      thumbsEl.style.display = 'none';
      thumbsEl.innerHTML = '';
    }
  }

  const isOwned = Boolean(ver?.id && state.civitaiDownloadedIds.has(ver.id));
  const sizeLabel = formatCivitaiSizeKB(ver?.fileSizeKB);
  const metaEl = $('civitai-detail-meta');
  if (metaEl) {
    const typeLabel = model.modelType === 'Checkpoint' ? '大模型' : (model.modelType || 'LoRA');
    metaEl.innerHTML = [
      `<span class="meta-tag">${escapeHtml(typeLabel)}</span>`,
      ver?.baseModel ? `<span class="meta-tag">${escapeHtml(ver.baseModel)}</span>` : '',
      `<span class="meta-tag">作者：${escapeHtml(model.artist || '未知')}</span>`,
      model.downloadCount ? `<span class="meta-tag">下载 ${formatCompactCount(model.downloadCount)}</span>` : '',
      sizeLabel ? `<span class="meta-tag">${escapeHtml(sizeLabel)}</span>` : '',
      isOwned ? `<span class="meta-tag civitai-owned">✓ 已在电脑中</span>` : '',
    ].filter(Boolean).join('');
  }

  const triggers = ver?.trainedWords || [];
  const trigEl = $('civitai-detail-triggers');
  if (trigEl) {
    trigEl.innerHTML = triggers.length
      ? triggers.map((t) => `<span class="tag-chip">${escapeHtml(t)}</span>`).join('')
      : '<span class="hint-text">该版本无需特定触发词</span>';
  }
  if ($('btn-civitai-copy-triggers')) $('btn-civitai-copy-triggers').disabled = !triggers.length;
  if ($('btn-civitai-use-triggers')) $('btn-civitai-use-triggers').disabled = !triggers.length;

  const dlBtn = $('btn-civitai-download-pc');
  if (dlBtn && !state.civitaiDownloading) {
    dlBtn.disabled = false;
    dlBtn.textContent = isOwned ? '重新下载到电脑' : '一键下载到电脑';
  }

  const comfyUrl = state.settings.comfy?.serverUrl || '';
  if (comfyUrl && ver?.id && !isOwned) {
    const ownedLive = await checkComfyLoraDownloaded(comfyUrl, ver.id, model.modelType);
    if (ownedLive && state.viewingCivitaiModel?.modelId === model.modelId) {
      state.civitaiDownloadedIds.add(ver.id);
      if (metaEl && !metaEl.querySelector('.civitai-owned')) {
        metaEl.insertAdjacentHTML('beforeend', '<span class="meta-tag civitai-owned">✓ 已在电脑中</span>');
      }
      if (dlBtn && !state.civitaiDownloading) dlBtn.textContent = '重新下载到电脑';
      renderSiteResults();
    }
  }
}

async function openCivitaiDetailModal(model) {
  if (!model) return;
  state.viewingCivitaiModel = model;
  state.viewingCivitaiVersionIdx = 0;
  if ($('civitai-detail-title')) $('civitai-detail-title').textContent = model.title || 'LoRA 详情';

  const verSelect = $('civitai-version-select');
  const versions = Array.isArray(model.versions) ? model.versions : [];
  if (verSelect) {
    verSelect.innerHTML = versions.map((v, idx) => {
      const sz = formatCivitaiSizeKB(v.fileSizeKB);
      const label = [v.name, v.baseModel ? `[${v.baseModel}]` : '', sz ? `(${sz})` : ''].filter(Boolean).join(' ');
      return `<option value="${idx}">${escapeHtml(label)}</option>`;
    }).join('');
    verSelect.value = '0';
  }

  const folderSelect = $('civitai-folder-select');
  if (folderSelect) {
    folderSelect.innerHTML = '<option value="">按 LoRA Manager 默认路径自动归类</option>';
    const comfyUrl = state.settings.comfy?.serverUrl || '';
    if (comfyUrl) {
      fetchComfyLoraFolders(comfyUrl).then((res) => {
        const folders = Array.isArray(res?.folders) ? res.folders : [];
        if (!folders.length || state.viewingCivitaiModel?.modelId !== model.modelId) return;
        folderSelect.innerHTML = '<option value="">按 LoRA Manager 默认路径自动归类</option>'
          + folders.map((f) => `<option value="${escapeHtml(f)}">${escapeHtml(f)}</option>`).join('');
      }).catch(() => {});
    }
  }

  const tagsRow = $('civitai-tags-row');
  const tagsEl = $('civitai-detail-tags');
  const modelTags = Array.isArray(model.tags) ? model.tags.slice(0, 12) : [];
  if (tagsRow && tagsEl) {
    if (modelTags.length) {
      tagsRow.style.display = 'flex';
      tagsEl.innerHTML = modelTags.map((t) => `<button type="button" class="tag-chip civitai-tag-btn" data-civ-tag="${escapeHtml(t)}">${escapeHtml(t)}</button>`).join('');
      tagsEl.querySelectorAll('.civitai-tag-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.civitaiTag = btn.dataset.civTag || '';
          $('modal-civitai-detail').style.display = 'none';
          updateSiteTabUI();
          loadSitePosts(true);
        });
      });
    } else {
      tagsRow.style.display = 'none';
      tagsEl.innerHTML = '';
    }
  }
  $('modal-civitai-detail').style.display = 'flex';
  await renderCivitaiDetailVersion(model, 0);
}

async function openSiteDetailModal(item) {
  const mainScroller = document.querySelector('.app-main');
  if (mainScroller) {
    state.siteModalScrollTop = mainScroller.scrollTop;
    state.tabScrollTops.sites = mainScroller.scrollTop;
  }
  state.viewingSiteItem = item;
  $('site-detail-title').textContent = item.title || '图站作品详情';
  const detailImgEl = $('site-detail-img');
  detailImgEl.onerror = item.source === 'pinterest' && item.fallbackUrl
    ? () => { detailImgEl.onerror = null; detailImgEl.src = item.fallbackUrl; }
    : null;
  detailImgEl.src = item.source === 'pixiv'
    ? (state.pixivThumbCache.get(item.thumbUrl) || resolvePixivImageUrl(item.fullUrl, state.settings.sites))
    : item.fullUrl;

  $('site-detail-meta').innerHTML = [
    `<span class="meta-tag">${item.source === 'pixiv' ? 'Pixiv (P站)' : item.source === 'pinterest' ? 'Pinterest' : 'Danbooru'}</span>`,
    `<span class="meta-tag">${item.source === 'pinterest' ? '画板' : '画师'}：${escapeHtml(item.artist)}</span>`,
    item.width && item.height ? `<span class="meta-tag">${item.width}×${item.height}</span>` : '',
    `<span class="meta-tag">ID: ${escapeHtml(item.id)}</span>`,
  ].join('');

  const tags = item.allTagsDisplay || [];
  $('site-detail-tags').innerHTML = tags.length
    ? tags.map((t) => `<span class="tag-chip">${escapeHtml(t)}</span>`).join('')
    : `<span class="hint-text">暂无标签，可直接点右下角「送去视觉反推」</span>`;

  const filterRow = $('site-extract-filter-row');
  const filterChk = $('chk-site-filter-appearance');
  const extractBtn = $('btn-site-extract-tags');
  const isDanbooru = item.source === 'danbooru';
  if (filterRow) filterRow.style.display = isDanbooru ? 'flex' : 'none';
  if (extractBtn) {
    extractBtn.textContent = isDanbooru && filterChk?.checked ? '提取纯场景词' : '提取全部标签';
  }

  $('modal-site-detail').style.display = 'flex';

  // 安卓端自动加载高清大图
  if (item.source === 'pixiv' && isNativeAndroid()) {
    try {
      const fullDataUrl = await fetchRemoteImageAsDataUrl(item.fullUrl, 'pixiv', state.settings.sites);
      if (state.viewingSiteItem?.id === item.id) {
        $('site-detail-img').src = fullDataUrl;
        item._cachedFullDataUrl = fullDataUrl;
      }
    } catch {
      // keep preview
    }
  }
}

async function handleSiteSendToVision() {
  const item = state.viewingSiteItem;
  if (!item) return;
  const btn = $('btn-site-send-vision');
  btn.disabled = true;
  btn.textContent = '载入原图中...';

  try {
    const dataUrl = item._cachedFullDataUrl
      || await fetchRemoteImageAsDataUrl(item.fullUrl || item.thumbUrl, item.source, state.settings.sites);

    $('modal-site-detail').style.display = 'none';
    setWorkshopReferenceImage(
      dataUrl,
      `${item.source === 'pixiv' ? 'Pixiv' : item.source === 'pinterest' ? 'Pinterest' : 'Danbooru'} · ${item.title || '参考图'}`
    );
    showToast('已送入提示词工坊，点「反推并融合」即可');
  } catch (err) {
    showToast(`载入图片失败：${err.message}`, 3600);
  } finally {
    btn.disabled = false;
    btn.textContent = '送去视觉反推';
  }
}

function handleSiteExtractCleanTags() {
  const item = state.viewingSiteItem;
  if (!item) return;
  const isDanbooru = item.source === 'danbooru';
  const filterAppearance = isDanbooru && Boolean($('chk-site-filter-appearance')?.checked);
  const tags = (filterAppearance
    ? (item.cleanSceneTags || item.generalTags || '')
    : (item.fullPromptTags || item.generalTags || item.cleanSceneTags || '')
  ).trim();
  if (!tags) {
    showToast('这张图没有可提取的官方标签，试试直接「送去视觉反推」');
    return;
  }
  $('input-scene-tags').value = tags;
  updatePromptPreview();
  $('modal-site-detail').style.display = 'none';
  switchTab('studio');
  showToast(filterAppearance
    ? '已过滤原角色外貌词并填入创作页'
    : (isDanbooru ? '已提取全部标签（不含画师名）并填入创作页' : '已提取标签并填入创作页'));
}

/* ==================== 画册渲染与查看 ==================== */
function hideGalleryBatchDeleteConfirm() {
  const actionsEl = $('gallery-batch-bar-actions');
  const confirmEl = $('gallery-batch-confirm');
  if (actionsEl) actionsEl.style.display = 'flex';
  if (confirmEl) confirmEl.style.display = 'none';
}

function updateGalleryBatchUi() {
  const hasItems = state.gallery.length > 0;
  const inBatch = state.galleryBatchMode && hasItems;
  const selectedCount = state.gallerySelectedIds.size;
  const allSelected = hasItems && selectedCount >= state.gallery.length;

  const toggleBtn = $('btn-gallery-batch-toggle');
  if (toggleBtn) toggleBtn.style.display = hasItems && !inBatch ? '' : 'none';

  const normalHead = $('gallery-normal-head');
  const normalActions = $('gallery-normal-actions');
  const batchHead = $('gallery-batch-head');
  const batchBar = $('gallery-batch-bar');
  const grid = $('gallery-grid');
  const tabPanel = $('tab-gallery');

  if (normalHead) normalHead.style.display = inBatch ? 'none' : '';
  if (normalActions) normalActions.style.display = inBatch ? 'none' : '';
  if (batchHead) batchHead.style.display = inBatch ? 'flex' : 'none';
  if (batchBar) batchBar.style.display = inBatch ? 'block' : 'none';
  if (grid) grid.classList.toggle('batch-mode', inBatch);
  if (tabPanel) tabPanel.classList.toggle('has-batch-bar', inBatch);

  const countEl = $('gallery-batch-count');
  if (countEl) countEl.textContent = `已选 ${selectedCount} 张`;

  const selectAllBtn = $('btn-gallery-select-all');
  if (selectAllBtn) selectAllBtn.textContent = allSelected ? '取消全选' : '全选';

  const disableActions = selectedCount === 0 || state.galleryBatchBusy;
  const delBtn = $('btn-gallery-batch-delete');
  const saveBtn = $('btn-gallery-batch-save');
  const dcBtn = $('btn-gallery-batch-dc');
  if (delBtn) delBtn.disabled = disableActions;
  if (saveBtn) saveBtn.disabled = disableActions;
  if (dcBtn) {
    dcBtn.disabled = disableActions;
    dcBtn.textContent = selectedCount > 0 ? `分享到 DC (${selectedCount})` : '分享到 DC';
  }
}

function setGalleryBatchMode(enabled) {
  const next = Boolean(enabled) && state.gallery.length > 0;
  state.galleryBatchMode = next;
  state.gallerySelectedIds.clear();
  hideGalleryBatchDeleteConfirm();
  const grid = $('gallery-grid');
  if (grid) {
    grid.querySelectorAll('.art-card.selected').forEach((card) => {
      card.classList.remove('selected');
    });
  }
  updateGalleryBatchUi();
}

function removeGalleryCardsByIds(ids) {
  const idSet = new Set(Array.isArray(ids) ? ids : []);
  if (!idSet.size) return;
  for (const id of idSet) state.gallerySelectedIds.delete(id);
  const countEl = $('gallery-count-sub');
  if (countEl) countEl.textContent = `已收藏 ${state.gallery.length} 张作品`;
  if (!state.gallery.length) {
    renderGallery();
    return;
  }
  const grid = $('gallery-grid');
  if (grid) {
    grid.querySelectorAll('.art-card').forEach((card) => {
      if (idSet.has(card.dataset.artId)) card.remove();
    });
  }
  updateGalleryBatchUi();
}

function toggleGalleryArtSelection(artId, cardEl) {
  if (!artId || state.galleryBatchBusy) return;
  if (state.gallerySelectedIds.has(artId)) {
    state.gallerySelectedIds.delete(artId);
  } else {
    state.gallerySelectedIds.add(artId);
  }
  if (cardEl) {
    cardEl.classList.toggle('selected', state.gallerySelectedIds.has(artId));
  }
  hideGalleryBatchDeleteConfirm();
  updateGalleryBatchUi();
}

function readImageDimensions(src) {
  return new Promise((resolve) => {
    if (!src) {
      resolve(null);
      return;
    }
    const img = new Image();
    img.onload = () => {
      const width = Number(img.naturalWidth) || 0;
      const height = Number(img.naturalHeight) || 0;
      resolve(width > 0 && height > 0 ? { width, height } : null);
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function formatGenerationDuration(ms) {
  const num = Number(ms);
  if (!Number.isFinite(num) || num <= 0) return '';
  if (num < 60000) {
    return `${Math.max(0.1, num / 1000).toFixed(1)}s`;
  }
  const totalSec = Math.round(num / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
}

function formatArtMetaSub(art) {
  const parts = [];
  if (art.width > 0 && art.height > 0) {
    parts.push(`${art.width}×${art.height}`);
  }
  const dur = formatGenerationDuration(art.durationMs);
  if (dur) {
    parts.push(dur);
  }
  return parts.join(' · ');
}

function syncArtActualDimensions(art, imgEl, sizeTargetEl, formatter) {
  if (!art || !imgEl) return;
  const nw = Number(imgEl.naturalWidth) || 0;
  const nh = Number(imgEl.naturalHeight) || 0;
  if (nw <= 0 || nh <= 0) return;
  if (art.width === nw && art.height === nh) return;
  if (!art.requestedWidth && art.width > 0) art.requestedWidth = art.width;
  if (!art.requestedHeight && art.height > 0) art.requestedHeight = art.height;
  art.width = nw;
  art.height = nh;
  if (sizeTargetEl) {
    sizeTargetEl.textContent = formatter ? formatter(art) : `${nw}×${nh}`;
  }
  db.addGalleryItem(art).catch(() => {});
}

function renderGallery() {
  $('gallery-count-sub').textContent = `已收藏 ${state.gallery.length} 张作品`;
  const grid = $('gallery-grid');

  const validIds = new Set(state.gallery.map((a) => a.id));
  for (const id of Array.from(state.gallerySelectedIds)) {
    if (!validIds.has(id)) state.gallerySelectedIds.delete(id);
  }

  if (!state.gallery.length) {
    state.galleryBatchMode = false;
    state.gallerySelectedIds.clear();
    hideGalleryBatchDeleteConfirm();
    grid.innerHTML = `<div class="empty-state">画册还是空的。<br/>去「创作」页绘制你的第一张作品吧，成图会自动保存在这里。</div>`;
    updateGalleryBatchUi();
    return;
  }

  grid.innerHTML = state.gallery
    .map((art) => {
      const selected = state.galleryBatchMode && state.gallerySelectedIds.has(art.id);
      const metaSub = formatArtMetaSub(art);
      return `<div class="art-card${selected ? ' selected' : ''}" data-art-id="${art.id}">
        <img src="${art.imageDataUrl}" alt="${escapeHtml(art.ocName || '作品')}" loading="lazy" />
        <span class="art-select-badge" aria-hidden="true">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
        </span>
        <div class="art-card-overlay">
          <div class="art-card-head">
            <span class="art-card-title">${escapeHtml(art.ocName || '自由创作')}</span>
            <span class="art-engine-tag">${art.engine === 'comfy' ? 'ComfyUI' : 'NAI'}</span>
          </div>
          ${metaSub ? `<div class="art-card-sub">${escapeHtml(metaSub)}</div>` : ''}
        </div>
      </div>`;
    })
    .join('');

  grid.querySelectorAll('.art-card').forEach((card) => {
    const art = state.gallery.find((a) => a.id === card.dataset.artId);
    const imgEl = card.querySelector('img');
    const subEl = card.querySelector('.art-card-sub');
    if (art && imgEl) {
      const onImgReady = () => syncArtActualDimensions(art, imgEl, subEl, formatArtMetaSub);
      if (imgEl.complete && imgEl.naturalWidth > 0) {
        onImgReady();
      } else {
        imgEl.addEventListener('load', onImgReady, { once: true });
      }
    }
    card.addEventListener('click', () => {
      if (state.galleryBatchMode) {
        toggleGalleryArtSelection(card.dataset.artId, card);
      } else {
        openViewerModal(card.dataset.artId);
      }
    });
  });

  updateGalleryBatchUi();
}

let viewerSuppressClickUntil = 0;

function updateViewerNavUI() {
  const total = state.gallery.length;
  const idx = state.gallery.findIndex((a) => a.id === state.viewingArtId);
  const prevBtn = $('btn-viewer-prev');
  const nextBtn = $('btn-viewer-next');
  const pill = $('viewer-index-pill');
  const zoomCounter = $('img-zoom-counter');
  const showNav = total > 1 && idx >= 0;
  if (prevBtn) prevBtn.style.display = showNav && idx > 0 ? 'inline-flex' : 'none';
  if (nextBtn) nextBtn.style.display = showNav && idx < total - 1 ? 'inline-flex' : 'none';
  if (pill) {
    pill.style.display = showNav ? 'inline-flex' : 'none';
    if (showNav) pill.textContent = `${idx + 1} / ${total}`;
  }
  if (zoomCounter) {
    const showZoomCounter = Boolean(imgZoom?.galleryMode && showNav && $('modal-img-zoom')?.style.display === 'flex');
    zoomCounter.style.display = showZoomCounter ? 'inline-flex' : 'none';
    if (showZoomCounter) zoomCounter.textContent = `${idx + 1} / ${total}`;
  }
}

function openViewerModal(artId, opts = {}) {
  const art = state.gallery.find((a) => a.id === artId);
  if (!art) return;
  state.viewingArtId = art.id;
  $('viewer-title').textContent = art.ocName ? `${art.ocName} · 作品详情` : '作品详情';
  const viewerImg = $('viewer-img');
  const slideDir = Number(opts.slideDir) || 0;
  if (slideDir !== 0 && viewerImg) {
    viewerImg.style.transition = 'none';
    viewerImg.style.transform = `translate3d(${slideDir > 0 ? 36 : -36}px, 0, 0)`;
    viewerImg.style.opacity = '0.35';
    viewerImg.src = art.imageDataUrl;
    requestAnimationFrame(() => {
      viewerImg.style.transition = 'transform 190ms cubic-bezier(0.22, 1, 0.36, 1), opacity 190ms ease-out';
      viewerImg.style.transform = 'translate3d(0, 0, 0)';
      viewerImg.style.opacity = '1';
    });
  } else if (viewerImg) {
    viewerImg.style.transition = 'none';
    viewerImg.style.transform = 'translate3d(0, 0, 0)';
    viewerImg.style.opacity = '1';
    viewerImg.src = art.imageDataUrl;
  }
  const durText = formatGenerationDuration(art.durationMs);
  $('viewer-meta').innerHTML = [
    `<span class="meta-tag">${art.engine === 'comfy' ? '本地 ComfyUI' : 'NovelAI'}</span>`,
    art.model ? `<span class="meta-tag">${escapeHtml(art.model)}</span>` : '',
    `<span class="meta-tag" id="viewer-meta-size">${art.width}×${art.height}</span>`,
    durText ? `<span class="meta-tag">耗时 ${escapeHtml(durText)}</span>` : '',
    `<span class="meta-tag">Seed: ${art.seed}</span>`,
    art.outfitName ? `<span class="meta-tag">穿搭: ${escapeHtml(art.outfitName)}</span>` : '',
  ].filter(Boolean).join('');
  const syncViewerSize = () => syncArtActualDimensions(art, viewerImg, $('viewer-meta-size'));
  if (viewerImg.complete && viewerImg.naturalWidth > 0) {
    syncViewerSize();
  } else {
    viewerImg.addEventListener('load', syncViewerSize, { once: true });
  }
  $('viewer-prompt').textContent = art.positivePrompt || '';
  $('modal-viewer').style.display = 'flex';
  updateViewerNavUI();
}

function navigateViewerGallery(step, opts = {}) {
  const total = state.gallery.length;
  if (total <= 1) return false;
  const idx = state.gallery.findIndex((a) => a.id === state.viewingArtId);
  if (idx < 0) return false;
  const nextIdx = idx + step;
  if (nextIdx < 0) {
    if (!opts.silentEdge) showToast('已经是第一张了', 1400);
    return false;
  }
  if (nextIdx >= total) {
    if (!opts.silentEdge) showToast('已经是最后一张了', 1400);
    return false;
  }
  const nextArt = state.gallery[nextIdx];
  openViewerModal(nextArt.id, { slideDir: step > 0 ? 1 : -1 });
  if (opts.syncZoom && $('modal-img-zoom')?.style.display === 'flex') {
    const zoomImg = $('img-zoom-target');
    if (zoomImg) {
      imgZoom.scale = 1;
      imgZoom.tx = 0;
      imgZoom.ty = 0;
      zoomImg.style.transition = 'none';
      zoomImg.style.transform = `translate3d(${step > 0 ? 44 : -44}px, 0, 0) scale(1)`;
      zoomImg.style.opacity = '0.35';
      zoomImg.src = nextArt.imageDataUrl;
      const pctEl = $('btn-img-zoom-reset');
      if (pctEl) pctEl.textContent = '100%';
      requestAnimationFrame(() => {
        zoomImg.style.transition = 'transform 190ms cubic-bezier(0.22, 1, 0.36, 1), opacity 190ms ease-out';
        zoomImg.style.transform = 'translate3d(0, 0, 0) scale(1)';
        zoomImg.style.opacity = '1';
      });
    }
    updateViewerNavUI();
  }
  return true;
}

function bindViewerSwipeEvents() {
  const modal = $('modal-viewer');
  const box = $('viewer-img-box');
  const img = $('viewer-img');
  if (!modal || !box || !img) return;

  $('btn-viewer-prev')?.addEventListener('click', (e) => {
    e.stopPropagation();
    navigateViewerGallery(-1);
  });
  $('btn-viewer-next')?.addEventListener('click', (e) => {
    e.stopPropagation();
    navigateViewerGallery(1);
  });

  const body = modal.querySelector('.modal-body') || box;
  let startX = 0;
  let startY = 0;
  let startAt = 0;
  let locked = ''; // '' | 'h' | 'v'
  let lastDx = 0;

  const resetImgPos = (smooth = true) => {
    img.style.transition = smooth ? 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease-out' : 'none';
    img.style.transform = 'translate3d(0, 0, 0)';
    img.style.opacity = '1';
  };

  body.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1 || state.gallery.length <= 1) {
      locked = '';
      return;
    }
    if (e.target.closest?.('.viewer-prompt, .viewer-nav-btn, button')) {
      locked = '';
      return;
    }
    const t = e.touches[0];
    startX = t.clientX;
    startY = t.clientY;
    startAt = Date.now();
    locked = '';
    lastDx = 0;
  }, { passive: true });

  body.addEventListener('touchmove', (e) => {
    if (e.touches.length !== 1 || !startAt || state.gallery.length <= 1) return;
    const t = e.touches[0];
    const dx = t.clientX - startX;
    const dy = t.clientY - startY;
    if (!locked) {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      if (Math.abs(dx) > Math.abs(dy) * 1.2) {
        locked = 'h';
      } else {
        locked = 'v';
        return;
      }
    }
    if (locked !== 'h') return;
    e.preventDefault();
    lastDx = dx;
    const idx = state.gallery.findIndex((a) => a.id === state.viewingArtId);
    const atEdge = (dx > 0 && idx <= 0) || (dx < 0 && idx >= state.gallery.length - 1);
    const damp = atEdge ? 0.28 : 0.85;
    const moveX = dx * damp;
    const fade = atEdge ? 1 : Math.max(0.55, 1 - Math.abs(dx) / 420);
    img.style.transition = 'none';
    img.style.transform = `translate3d(${moveX.toFixed(1)}px, 0, 0)`;
    img.style.opacity = fade.toFixed(3);
  }, { passive: false });

  const finishSwipe = () => {
    if (locked === 'h') {
      viewerSuppressClickUntil = Date.now() + 320;
      const elapsed = Date.now() - startAt;
      const triggered = Math.abs(lastDx) >= 48 || (Math.abs(lastDx) >= 24 && elapsed < 240);
      if (triggered) {
        const step = lastDx < 0 ? 1 : -1;
        const moved = navigateViewerGallery(step);
        if (!moved) resetImgPos(true);
      } else {
        resetImgPos(true);
      }
    }
    startAt = 0;
    locked = '';
    lastDx = 0;
  };

  body.addEventListener('touchend', finishSwipe);
  body.addEventListener('touchcancel', () => {
    if (locked === 'h') resetImgPos(true);
    startAt = 0;
    locked = '';
    lastDx = 0;
  });
}

async function persistSettings() {
  await db.setSetting('discord', ensureDiscordSettings()).catch(() => {});
}

async function persistPromptSkills() {
  await db.setSetting('prompt_skills', state.promptSkills).catch(() => {});
  await db.setSetting('default_vision_skill_id', state.defaultVisionSkillId || '').catch(() => {});
  syncToEchoBridge({ silent: true });
}

function getWorkshopOcs() {
  const ids = Array.isArray(state.workshopOcIds) ? state.workshopOcIds : [];
  return ids.map((id) => state.ocs.find((o) => o.id === id)).filter(Boolean);
}

function getWorkshopOc() {
  return getWorkshopOcs()[0] || null;
}

function getWorkshopOutfit(oc) {
  if (!oc || !oc.outfits?.length) return null;
  const chosenId = state.workshopOutfitMap?.[oc.id];
  return oc.outfits.find((f) => f.id === chosenId) || oc.outfits[0];
}

function pruneWorkshopOcs() {
  const validIds = new Set(state.ocs.map((o) => o.id));
  state.workshopOcIds = (state.workshopOcIds || []).filter((id) => validIds.has(id));
  const nextMap = {};
  state.workshopOcIds.forEach((id) => {
    const oc = state.ocs.find((o) => o.id === id);
    const curId = state.workshopOutfitMap?.[id] || '';
    const matched = oc?.outfits?.find((f) => f.id === curId) || oc?.outfits?.[0] || null;
    nextMap[id] = matched ? matched.id : '';
  });
  state.workshopOutfitMap = nextMap;
}

function openWorkshopOcShowcase() {
  renderWorkshopSelectors();
  const el = $('ws-oc-showcase');
  if (!el) return;
  el.classList.add('open');
  el.setAttribute('aria-hidden', 'false');
}

function closeWorkshopOcShowcase() {
  const el = $('ws-oc-showcase');
  if (!el) return;
  el.classList.remove('open');
  el.setAttribute('aria-hidden', 'true');
}

function selectWorkshopOc(ocId) {
  if (!ocId) {
    state.workshopOcIds = [];
    state.workshopOutfitMap = {};
  } else {
    const oc = state.ocs.find((o) => o.id === ocId);
    if (!oc) return;
    const idx = state.workshopOcIds.indexOf(ocId);
    if (idx >= 0) {
      state.workshopOcIds.splice(idx, 1);
      delete state.workshopOutfitMap[ocId];
    } else {
      state.workshopOcIds.push(ocId);
      state.workshopOutfitMap[ocId] = oc.outfits?.[0]?.id || '';
    }
  }
  renderWorkshopSelectors();
  renderWorkshopMessages();
}

function renderWorkshopSelectors() {
  if (state.workshopSkillId && !state.promptSkills.some((s) => s.id === state.workshopSkillId)) {
    state.workshopSkillId = '';
  }
  pruneWorkshopOcs();
  const ocs = getWorkshopOcs();
  const oc = ocs[0] || null;
  const outfit = getWorkshopOutfit(oc);
  const skill = state.promptSkills.find((s) => s.id === state.workshopSkillId) || null;

  // 1. Topbar OC trigger
  const avSlot = $('ws-topbar-oc-avatar');
  if (avSlot) {
    if (ocs.length === 0) {
      avSlot.innerHTML = `<span class="ws-oc-trigger-avatar">纯</span>`;
    } else if (ocs.length === 1) {
      avSlot.innerHTML = oc.portraitDataUrl
        ? `<img class="ws-oc-trigger-avatar" src="${oc.portraitDataUrl}" alt="${escapeHtml(oc.name)}" />`
        : `<span class="ws-oc-trigger-avatar">${escapeHtml(oc.name.slice(0, 1))}</span>`;
    } else {
      const stackHtml = ocs.slice(0, 3).map((item) => (item.portraitDataUrl
        ? `<img class="ws-oc-trigger-avatar" src="${item.portraitDataUrl}" alt="${escapeHtml(item.name)}" />`
        : `<span class="ws-oc-trigger-avatar">${escapeHtml(item.name.slice(0, 1))}</span>`
      )).join('');
      avSlot.innerHTML = `<span class="ws-oc-trigger-stack">${stackHtml}</span>`;
    }
  }
  if ($('ws-topbar-oc-name')) {
    if (ocs.length === 0) $('ws-topbar-oc-name').textContent = '未挂载角色';
    else if (ocs.length === 1) $('ws-topbar-oc-name').textContent = oc.name;
    else $('ws-topbar-oc-name').textContent = ocs.length <= 2 ? ocs.map((o) => o.name).join(' + ') : `${ocs[0].name} 等 ${ocs.length} 人`;
  }
  if ($('ws-topbar-oc-outfit')) {
    if (ocs.length === 0) $('ws-topbar-oc-outfit').textContent = '纯反推 / 自由创作';
    else if (ocs.length === 1) $('ws-topbar-oc-outfit').textContent = state.workshopKeepRefOutfit ? '沿用参考图服装' : (outfit?.name || '默认形象');
    else $('ws-topbar-oc-outfit').textContent = state.workshopKeepRefOutfit ? `${ocs.length} 位角色 · 沿用参考图服装` : `共挂载 ${ocs.length} 位角色`;
  }

  // 2. Compact Skill Pill & Popover
  if ($('ws-topbar-skill-label')) $('ws-topbar-skill-label').textContent = skill ? skill.name : '自由对话';
  const skillList = $('ws-skill-options-list');
  if (skillList) {
    const items = [
      { id: '', name: '自由对话', desc: '不固定技能；一键反推时自动使用「默认反推」技能', isDefaultReverse: false },
      ...state.promptSkills.map((s) => ({
        id: s.id,
        name: s.name,
        desc: (s.content || '').trim().slice(0, 48) || '自定义提示词技能',
        isDefaultReverse: s.id === state.defaultVisionSkillId,
      })),
    ];
    skillList.innerHTML = items.map((s) => `
      <button type="button" class="ws-skill-opt ${state.workshopSkillId === s.id ? 'active' : ''}" data-ws-skill="${escapeHtml(s.id)}">
        <span class="ws-skill-opt-top">
          <span class="ws-skill-opt-name">${escapeHtml(s.name)}${s.isDefaultReverse ? '<span class="ws-skill-def-tag">默认反推</span>' : ''}</span>
          ${state.workshopSkillId === s.id ? '<span>✓</span>' : ''}
        </span>
        <span class="ws-skill-opt-desc">${escapeHtml(s.desc)}</span>
      </button>`).join('');
    skillList.querySelectorAll('[data-ws-skill]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.workshopSkillId = btn.dataset.wsSkill || '';
        $('ws-skill-popover')?.classList.remove('open');
        renderWorkshopSelectors();
        renderWorkshopMessages();
        showToast(state.workshopSkillId ? `已切换技能：${state.promptSkills.find((x) => x.id === state.workshopSkillId)?.name || ''}` : '已切回自由对话');
      });
    });
  }

  // 3. Attach bar sync
  if ($('chk-ws-keep-ref-outfit')) $('chk-ws-keep-ref-outfit').checked = Boolean(state.workshopKeepRefOutfit);
  if ($('btn-ws-reverse-now')) $('btn-ws-reverse-now').textContent = oc ? '反推并融合' : '一键反推';

  // 4. Desktop Left OC Rail
  const rail = $('ws-desktop-oc-list');
  if (rail) {
    rail.innerHTML = [
      ...state.ocs.map((o) => {
        const selIdx = state.workshopOcIds.indexOf(o.id);
        const isSel = selIdx >= 0;
        const badgeHtml = isSel && state.workshopOcIds.length >= 2 ? ` <span class="oc-pill-order">${selIdx + 1}</span>` : '';
        return `<button type="button" class="ws-rail-card ${isSel ? 'selected' : ''}" data-ws-rail-oc="${escapeHtml(o.id)}">
          ${o.portraitDataUrl ? `<img class="ws-rail-thumb" src="${o.portraitDataUrl}" alt="${escapeHtml(o.name)}" />` : `<div class="ws-rail-thumb">${escapeHtml(o.name.slice(0, 1))}</div>`}
          <div class="ws-rail-info">
            <div class="ws-rail-name">${escapeHtml(o.name)}${badgeHtml}</div>
            <div class="ws-rail-meta">${escapeHtml(o.outfits?.length ? o.outfits.map((f) => f.name).join(' · ') : (o.corePrompt || '已建档角色'))}</div>
          </div>
        </button>`;
      }),
      `<button type="button" class="ws-rail-card ${ocs.length === 0 ? 'selected' : ''}" data-ws-rail-oc="">
        <div class="ws-rail-thumb">纯</div>
        <div class="ws-rail-info">
          <div class="ws-rail-name">不挂载角色</div>
          <div class="ws-rail-meta">纯反推或自由写词</div>
        </div>
      </button>`,
      `<button type="button" class="ws-rail-expand" id="btn-ws-rail-expand">展开完整角色画廊与衣装</button>`,
    ].join('');
    rail.querySelectorAll('[data-ws-rail-oc]').forEach((btn) => {
      btn.addEventListener('click', () => selectWorkshopOc(btn.dataset.wsRailOc || ''));
    });
    $('btn-ws-rail-expand')?.addEventListener('click', openWorkshopOcShowcase);
  }

  // 5. Full Visual OC Showcase Grid & Outfit Panel
  const grid = $('ws-oc-showcase-grid');
  if (grid) {
    const ocCards = state.ocs.map((o) => {
      const selIdx = state.workshopOcIds.indexOf(o.id);
      const isSel = selIdx >= 0;
      const badgeLabel = isSel ? (ocs.length >= 2 ? `角色 ${selIdx + 1}` : '当前挂载') : '可多选';
      const tags = (o.outfits || []).slice(0, 3).map((f) => `<span class="ws-oc-tag">${escapeHtml(f.name)}</span>`).join('') || '<span class="ws-oc-tag">默认档案</span>';
      return `<button type="button" class="ws-oc-card ${isSel ? 'selected' : ''}" data-ws-pick-oc="${escapeHtml(o.id)}">
        <div class="ws-oc-card-media">
          ${o.portraitDataUrl ? `<img src="${o.portraitDataUrl}" alt="${escapeHtml(o.name)}" />` : `<div class="ws-oc-card-monogram">${escapeHtml(o.name.slice(0, 1))}</div>`}
          <span class="ws-oc-card-badge">${badgeLabel}</span>
          <div class="ws-oc-card-scrim">
            <div class="ws-oc-card-name">${escapeHtml(o.name)}</div>
            <div class="ws-oc-card-sub">${escapeHtml(o.outfits?.length ? `${o.outfits.length} 套衣装` : '已保存外貌设定')}</div>
          </div>
        </div>
        <div class="ws-oc-card-foot">${tags}</div>
      </button>`;
    }).join('');
    const noneCard = `<button type="button" class="ws-oc-card ws-oc-card-none ${ocs.length === 0 ? 'selected' : ''}" data-ws-pick-oc="">
      <div class="ws-oc-none-body">
        <div class="ws-oc-none-icon">纯</div>
        <div style="font-size:13.5px;font-weight:700;color:var(--text);">清空挂载</div>
        <div style="font-size:11px;color:var(--muted);line-height:1.45;">纯反推参考图，或自由编写非 OC 提示词</div>
      </div>
      <div class="ws-oc-card-foot"><span class="ws-oc-tag">纯反推</span><span class="ws-oc-tag">自由创作</span></div>
    </button>`;
    grid.innerHTML = ocCards + noneCard;
    grid.querySelectorAll('[data-ws-pick-oc]').forEach((btn) => {
      btn.addEventListener('click', () => selectWorkshopOc(btn.dataset.wsPickOc || ''));
    });
  }

  const outfitPanel = $('ws-oc-outfit-panel');
  if (outfitPanel) {
    if (ocs.length > 0) {
      outfitPanel.style.display = 'flex';
      const bodyHtml = ocs.length >= 2
        ? ocs.map((item, idx) => {
          const activeId = state.workshopOutfitMap?.[item.id] || '';
          const pills = (item.outfits || []).length
            ? `<div class="ws-outfit-pills">${item.outfits.map((f) => `<button type="button" class="ws-outfit-pill ${!state.workshopKeepRefOutfit && activeId === f.id ? 'active' : ''}" data-ws-outfit-oc="${escapeHtml(item.id)}" data-ws-outfit="${escapeHtml(f.id)}">${escapeHtml(f.name)}</button>`).join('')}</div>`
            : `<div style="font-size:11.5px;color:var(--muted);">该角色暂未添加多套衣装，将使用默认外貌词</div>`;
          return `<div class="ws-outfit-group"><div class="ws-outfit-group-title">${idx + 1}. ${escapeHtml(item.name)}的衣装搭配</div>${pills}</div>`;
        }).join('')
        : ((oc.outfits || []).length
          ? `<div class="ws-outfit-pills">${oc.outfits.map((f) => `<button type="button" class="ws-outfit-pill ${!state.workshopKeepRefOutfit && state.workshopOutfitMap?.[oc.id] === f.id ? 'active' : ''}" data-ws-outfit-oc="${escapeHtml(oc.id)}" data-ws-outfit="${escapeHtml(f.id)}">${escapeHtml(f.name)}</button>`).join('')}</div>`
          : `<div style="font-size:11.5px;color:var(--muted);">该角色暂未添加多套衣装，将使用默认外貌词</div>`);
      outfitPanel.innerHTML = `
        <div class="ws-outfit-head">
          <span class="ws-outfit-title">${ocs.length >= 2 ? `已挂载 ${ocs.length} 位角色的衣装` : `${escapeHtml(oc.name)}的衣装搭配`}</span>
          <label class="ws-attach-toggle"><input type="checkbox" id="chk-ws-showcase-keep-ref" ${state.workshopKeepRefOutfit ? 'checked' : ''} /><span>反推时沿用参考图服装</span></label>
        </div>
        ${bodyHtml}`;
      outfitPanel.querySelectorAll('[data-ws-outfit]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const targetOcId = btn.dataset.wsOutfitOc || oc.id;
          state.workshopKeepRefOutfit = false;
          state.workshopOutfitMap[targetOcId] = btn.dataset.wsOutfit || '';
          renderWorkshopSelectors();
          renderWorkshopMessages();
        });
      });
      $('chk-ws-showcase-keep-ref')?.addEventListener('change', (e) => {
        state.workshopKeepRefOutfit = Boolean(e.target.checked);
        renderWorkshopSelectors();
        renderWorkshopMessages();
      });
    } else {
      outfitPanel.style.display = 'none';
    }
  }
  if ($('ws-oc-showcase-summary')) {
    if (ocs.length === 0) $('ws-oc-showcase-summary').textContent = '已选：不挂载角色（纯反推 / 自由创作）';
    else if (ocs.length === 1) $('ws-oc-showcase-summary').textContent = `已选：${oc.name} · ${state.workshopKeepRefOutfit ? '沿用参考图服装' : (outfit?.name || '默认形象')}`;
    else $('ws-oc-showcase-summary').textContent = `已选 ${ocs.length} 位角色：${ocs.map((o, i) => `${i + 1}.${o.name}`).join(' / ')}`;
  }
}

function cleanWorkshopPromptTitle(line) {
  let s = String(line || '').trim();
  if (!s) return '';
  s = s.replace(/^#{1,6}\s+/, '').replace(/^[-*•>]+\s+/, '');
  s = s.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/__([^_]+)__/g, '$1').replace(/`([^`]+)`/g, '$1');
  s = s.replace(/^[【\[]\s*/, '').replace(/\s*[】\]]$/, '').replace(/[:：\-—·\s]+$/, '').trim();
  if (!s) return '';
  if (s.length > 48) {
    if (/[。！？]$/.test(s) && !/^(?:图|画面|图片|方案|版本|场景|分镜|构图|造型|镜头|提示词|第|Prompt|Image|Scene|Option|Version|Shot)/i.test(s)) {
      return '';
    }
    s = s.slice(0, 46).trim() + '…';
  }
  return s;
}

function isWorkshopNegativeLabel(text) {
  const s = String(text || '').trim();
  if (!s) return false;
  return /(?:^|[\s:：\-—·【\[（(])(?:negative(?:\s+prompt)?|neg(?:\s+prompt)?|反向提示词|负面提示词|负向提示词|反向词|避坑词)(?:[\s:：\-—·】\]）)]|$)/i.test(s);
}

function isWorkshopGenericPositiveLabel(text) {
  const s = String(text || '').trim();
  if (!s) return false;
  return /^(?:positive(?:\s+prompt)?|pos(?:\s+prompt)?|正向提示词|正面提示词|正提示词|提示词|prompt|tags?|json|moss(?:\s*json)?)$/i.test(s);
}

function splitWorkshopInlinePosNeg(body) {
  const text = String(body || '').trim();
  if (!text) return { prompt: '', negativePrompt: '' };
  const negMatch = text.match(/(?:^|\n)\s*(?:\*\*)?(?:negative(?:\s+prompt)?|反向提示词|负面提示词|负向提示词)(?:\*\*)?\s*[:：]\s*([\s\S]+)$/i);
  let posPart = text;
  let negPart = '';
  if (negMatch && typeof negMatch.index === 'number') {
    posPart = text.slice(0, negMatch.index).trim();
    negPart = negMatch[1].trim();
  }
  posPart = posPart.replace(/^(?:\*\*)?(?:positive(?:\s+prompt)?|正向提示词|正面提示词)(?:\*\*)?\s*[:：]\s*/i, '').trim();
  return { prompt: posPart, negativePrompt: negPart };
}

function pickWorkshopTitleFromPrefix(prefix) {
  const lines = String(prefix || '').split('\n').map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return { title: '', isNegative: false };
  const lastRaw = lines[lines.length - 1];
  const lastClean = cleanWorkshopPromptTitle(lastRaw);
  if (isWorkshopNegativeLabel(lastClean) || isWorkshopNegativeLabel(lastRaw)) {
    return { title: '', isNegative: true };
  }
  if (isWorkshopGenericPositiveLabel(lastClean)) {
    if (lines.length >= 2) {
      const prevClean = cleanWorkshopPromptTitle(lines[lines.length - 2]);
      if (prevClean && !isWorkshopNegativeLabel(prevClean)) return { title: prevClean, isNegative: false };
    }
    return { title: '', isNegative: false };
  }
  return { title: lastClean, isNegative: false };
}

function extractStandaloneJsonObjects(raw) {
  const out = [];
  for (let i = 0; i < raw.length; i += 1) {
    if (raw[i] !== '{') continue;
    let depth = 0, inStr = false, escaped = false, end = -1;
    for (let j = i; j < raw.length; j += 1) {
      const ch = raw[j];
      if (inStr) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth === 0) { end = j + 1; break; }
      }
    }
    if (end > i) {
      const slice = raw.slice(i, end);
      try {
        const parsed = JSON.parse(slice);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          out.push({ start: i, end, text: slice.trim() });
        }
      } catch (_) {}
      i = end - 1;
    }
  }
  return out;
}

function extractPromptsFromReply(text) {
  const raw = String(text || '').trim();
  if (!raw) return [];

  // Pass 1: Fenced code blocks
  const fenceRe = /```(?:[a-zA-Z0-9_+-]+)?[ \t]*\n([\s\S]*?)```/g;
  const fences = [];
  let m;
  while ((m = fenceRe.exec(raw)) !== null) {
    const body = String(m[1] || '').trim();
    if (body) fences.push({ start: m.index, end: m.index + m[0].length, body });
  }
  if (fences.length >= 1) {
    const items = [];
    let lastEnd = 0;
    for (const f of fences) {
      const meta = pickWorkshopTitleFromPrefix(raw.slice(lastEnd, f.start));
      lastEnd = f.end;
      const bodyStartsNeg = /^(?:negative(?:\s+prompt)?|反向提示词|负面提示词|负向提示词)\s*[:：]/i.test(f.body);
      if ((meta.isNegative || bodyStartsNeg) && items.length > 0) {
        const negText = f.body.replace(/^(?:negative(?:\s+prompt)?|反向提示词|负面提示词|负向提示词)\s*[:：]\s*/i, '').trim();
        if (negText) {
          const prev = items[items.length - 1];
          prev.negativePrompt = prev.negativePrompt ? `${prev.negativePrompt}, ${negText}` : negText;
        }
        continue;
      }
      const split = splitWorkshopInlinePosNeg(f.body);
      if (!split.prompt && split.negativePrompt && items.length > 0) {
        const prev = items[items.length - 1];
        prev.negativePrompt = prev.negativePrompt ? `${prev.negativePrompt}, ${split.negativePrompt}` : split.negativePrompt;
        continue;
      }
      items.push({ title: meta.title, prompt: split.prompt || f.body, negativePrompt: split.negativePrompt || '' });
    }
    if (items.length >= 1) {
      return items.map((it, idx) => ({
        title: it.title || `提示词 ${idx + 1}`,
        prompt: it.prompt,
        negativePrompt: it.negativePrompt || '',
      }));
    }
  }

  // Pass 2: Multiple standalone JSON objects
  const jsonObjs = extractStandaloneJsonObjects(raw);
  if (jsonObjs.length >= 2) {
    let lastEnd = 0;
    return jsonObjs.map((obj, idx) => {
      const meta = pickWorkshopTitleFromPrefix(raw.slice(lastEnd, obj.start));
      lastEnd = obj.end;
      return { title: meta.title || `提示词 ${idx + 1}`, prompt: obj.text, negativePrompt: '' };
    });
  }

  // Pass 3: Unfenced multi-section headers (图1 / 方案一 / 场景2 / Prompt 1 ...)
  const sectionRe = /^(?:\s*(?:#{1,6}\s+|[-*•]\s+)?(?:\*\*|【|\[)?(?:(?:图|画面|图片|方案|版本|场景|分镜|构图|造型|镜头|提示词|Prompt|Image|Scene|Option|Version|Shot|Variation)\s*[#＃第]?\s*(?:\d+|[一二三四五六七八九十]+)|第\s*(?:\d+|[一二三四五六七八九十]+)\s*(?:张|幅|图|组|个|套|版|幕))[^\n]*)$/gim;
  const headers = [];
  let hm;
  while ((hm = sectionRe.exec(raw)) !== null) {
    headers.push({ start: hm.index, end: hm.index + hm[0].length, line: hm[0] });
  }
  if (headers.length >= 2) {
    const sections = [];
    for (let i = 0; i < headers.length; i += 1) {
      const h = headers[i];
      const nextStart = i + 1 < headers.length ? headers[i + 1].start : raw.length;
      const body = raw.slice(h.end, nextStart).trim();
      if (body.replace(/\s+/g, '').length < 16) continue;
      const split = splitWorkshopInlinePosNeg(body);
      if (!split.prompt) continue;
      sections.push({
        title: cleanWorkshopPromptTitle(h.line) || `提示词 ${sections.length + 1}`,
        prompt: split.prompt,
        negativePrompt: split.negativePrompt || '',
      });
    }
    if (sections.length >= 2) return sections;
  }

  const single = splitWorkshopInlinePosNeg(raw);
  return [{ title: '', prompt: single.prompt || raw, negativePrompt: single.negativePrompt || '' }];
}

function extractPromptFromReply(text) {
  const items = extractPromptsFromReply(text);
  if (items.length && items[0].prompt) return items[0].prompt;
  return String(text || '').trim();
}

function buildWorkshopAtelierHeroHtml() {
  const ocs = getWorkshopOcs();
  const skill = state.promptSkills.find((s) => s.id === state.workshopSkillId);
  const skillLabel = skill ? skill.name : '自由对话';
  if (ocs.length === 1) {
    const oc = ocs[0];
    const outfit = getWorkshopOutfit(oc);
    const outfitLabel = state.workshopKeepRefOutfit ? '沿用参考图服装' : (outfit?.name || '默认形象');
    const portraitHtml = oc.portraitDataUrl
      ? `<img class="ws-atelier-portrait" src="${oc.portraitDataUrl}" alt="${escapeHtml(oc.name)}" />`
      : `<div class="ws-atelier-portrait">${escapeHtml(oc.name.slice(0, 1))}</div>`;
    return `
      <div class="ws-atelier-hero">
        ${portraitHtml}
        <div class="ws-atelier-info">
          <div class="ws-atelier-top">
            <div class="ws-atelier-name">${escapeHtml(oc.name)}</div>
            <button type="button" class="ws-atelier-switch" id="btn-ws-hero-switch">切换/多选角色</button>
          </div>
          <div class="ws-atelier-desc">附带参考图点「反推并融合」，AI 会自然把构图与光影化用到 TA 身上。</div>
          <div class="ws-atelier-chips">
            <span class="ws-mini-chip oc">${escapeHtml(outfitLabel)}</span>
            <span class="ws-mini-chip">${escapeHtml(skillLabel)}</span>
          </div>
        </div>
      </div>`;
  }
  if (ocs.length >= 2) {
    const portraitsHtml = `<div class="ws-atelier-portraits-stack">${ocs.slice(0, 3).map((item) => (
      item.portraitDataUrl
        ? `<img class="ws-atelier-portrait" src="${item.portraitDataUrl}" alt="${escapeHtml(item.name)}" />`
        : `<div class="ws-atelier-portrait">${escapeHtml(item.name.slice(0, 1))}</div>`
    )).join('')}</div>`;
    const ocChips = ocs.map((item, idx) => {
      const f = getWorkshopOutfit(item);
      const label = state.workshopKeepRefOutfit ? `${idx + 1}.${item.name}` : `${idx + 1}.${item.name} · ${f?.name || '默认'}`;
      return `<span class="ws-mini-chip oc">${escapeHtml(label)}</span>`;
    }).join('');
    return `
      <div class="ws-atelier-hero">
        ${portraitsHtml}
        <div class="ws-atelier-info">
          <div class="ws-atelier-top">
            <div class="ws-atelier-name">${escapeHtml(ocs.map((o) => o.name).join(' × '))}</div>
            <button type="button" class="ws-atelier-switch" id="btn-ws-hero-switch">调整角色</button>
          </div>
          <div class="ws-atelier-desc">已同时挂载 ${ocs.length} 位角色，双人参考图反推或互动写词时，AI 会分别还原各位特征。</div>
          <div class="ws-atelier-chips">
            ${ocChips}
            <span class="ws-mini-chip">${escapeHtml(skillLabel)}</span>
          </div>
        </div>
      </div>`;
  }
  return `
    <div class="ws-atelier-hero">
      <div class="ws-atelier-portrait">纯</div>
      <div class="ws-atelier-info">
        <div class="ws-atelier-top">
          <div class="ws-atelier-name">未挂载角色</div>
          <button type="button" class="ws-atelier-switch" id="btn-ws-hero-switch">选择角色</button>
        </div>
        <div class="ws-atelier-desc">当前为纯反推与自由写词模式；点右侧按钮可打开角色画廊挂载 OC。</div>
        <div class="ws-atelier-chips">
          <span class="ws-mini-chip">${escapeHtml(skillLabel)}</span>
        </div>
      </div>
    </div>`;
}

function copyWorkshopText(text, toastMsg = '已复制提示词') {
  const clean = String(text || '').trim();
  if (!clean) {
    showToast('没有可复制的内容');
    return;
  }
  rememberAppCopiedText(clean);
  const fallbackCopy = () => {
    const ta = document.createElement('textarea');
    ta.value = clean;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    showToast(toastMsg);
  };
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(clean).then(() => showToast(toastMsg)).catch(fallbackCopy);
  } else {
    fallbackCopy();
  }
}

function applyWorkshopReplyToStudio(msg, autoGenerate = false, promptItem = null) {
  if (!msg) return;
  const targetItem = promptItem || extractPromptsFromReply(msg.text)[0] || null;
  const prompt = (targetItem?.prompt || extractPromptFromReply(msg.text) || '').trim();
  const negPrompt = (targetItem?.negativePrompt || '').trim();
  if (!prompt) {
    showToast('没有检测到有效的提示词内容');
    return;
  }
  $('input-scene-tags').value = prompt;
  if (negPrompt && $('input-neg-prompt')) {
    $('input-neg-prompt').value = negPrompt;
  }
  if (msg.fusedOc) {
    clearStudioOCs();
    renderStudioOCs();
  }
  updatePromptPreview();
  switchTab('studio');
  const cardTag = promptItem?.title ? `「${promptItem.title}」` : '';
  const negTag = negPrompt ? '（含反向词）' : '';
  if (autoGenerate) {
    if (state.isGenerating) {
      showToast(`已填入${cardTag || '提示词'}${negTag}，当前有生图任务进行中`, 3000);
    } else {
      showToast(msg.fusedOc
        ? `已携${cardTag}融合提示词开始绘制${negTag}`
        : `已填入${cardTag || '提示词'}并开始绘制${negTag}`);
      handleGenerate();
    }
  } else {
    showToast(msg.fusedOc
      ? `已将${cardTag || '融合提示词'}填入创作页${negTag}`
      : `已将${cardTag || '提示词'}填入创作页${negTag}，可直接点绘制`);
  }
}

function updateWorkshopSendButtonUI() {
  const btn = $('btn-ws-send');
  if (!btn) return;
  if (state.workshopSending) {
    btn.disabled = false;
    btn.textContent = '停止';
    btn.classList.add('ws-stop-mode');
    btn.title = '停止当前生成';
  } else {
    btn.disabled = false;
    btn.textContent = '发送';
    btn.classList.remove('ws-stop-mode');
    btn.title = '发送消息';
  }
}

function stopWorkshopStreaming() {
  if (state.workshopAbortController) {
    try {
      state.workshopAbortController.abort();
    } catch (_) {}
  }
}

function buildWorkshopThinkLabel(m) {
  const len = (m.reasoning || '').length;
  if (m.pending && !m.text) return len > 0 ? `正在思考…（已输出 ${len} 字）` : '正在思考…';
  return len > 0 ? `思考过程（${len} 字）` : '思考过程';
}

function renderWorkshopMessages({ keepScroll = false } = {}) {
  const box = $('workshop-messages');
  if (!box) return;
  const heroHtml = state.workshopMessages.length === 0 ? buildWorkshopAtelierHeroHtml() : '';

  const msgsHtml = state.workshopMessages.map((m, idx) => {
    const imgHtml = m.imageDataUrl ? `<img class="ws-msg-img" src="${escapeHtml(m.imageDataUrl)}" alt="参考图" />` : '';
    const hasReasoning = Boolean(m.reasoning && m.reasoning.trim());
    const thinkHtml = m.role === 'assistant' && hasReasoning ? `
      <details class="ws-think-box ${m.pending && !m.text ? 'thinking' : ''}" data-ws-think-idx="${idx}" ${m.thinkOpen ? 'open' : ''}>
        <summary class="ws-think-summary">
          <span class="ws-think-dot"></span>
          <span class="ws-think-label">${escapeHtml(buildWorkshopThinkLabel(m))}</span>
        </summary>
        <div class="ws-think-body">${escapeHtml(m.reasoning)}</div>
      </details>` : '';

    let bubbleHtml = '';
    if (m.role === 'assistant' && m.error && !m.text) {
      bubbleHtml = `
        <div class="ws-bubble ws-bubble-error">
          <div class="ws-err-title">请求未完成</div>
          <div class="ws-err-desc">${escapeHtml(m.errorText || '连接或接口异常，请检查配置后重试')}</div>
        </div>`;
    } else if (m.role === 'assistant' && m.pending && !m.text) {
      const waitText = hasReasoning
        ? '思考中，稍后输出正文…'
        : (m.isReverse ? '正在连接模型并反推融合…' : '正在连接模型…');
      bubbleHtml = `<div class="ws-bubble ws-bubble-pending"><span class="ws-stream-pulse"></span><span>${escapeHtml(waitText)}</span></div>`;
    } else if (m.role === 'assistant' && m.stopped && !m.text) {
      bubbleHtml = `<div class="ws-bubble ws-bubble-stopped">已停止生成</div>`;
    } else {
      const caret = m.role === 'assistant' && m.pending ? '<span class="ws-stream-caret"></span>' : '';
      bubbleHtml = `<div class="ws-bubble">${escapeHtml(m.text || '')}${caret}</div>`;
    }

    const noticeHtml = m.role === 'assistant' && !m.pending && m.text && (m.error || m.stopped)
      ? `<div class="ws-msg-notice ${m.error ? 'err' : ''}">${escapeHtml(m.error ? `中途异常：${m.errorText || '连接中断'}` : '已手动停止生成')}</div>`
      : '';

    let cardsHtml = '';
    let actionsHtml = '';
    if (m.role === 'assistant' && !m.pending) {
      const hasValidText = Boolean(m.text && !(m.error && !m.text));
      const extractedItems = hasValidText ? extractPromptsFromReply(m.text) : [];
      const isMulti = extractedItems.length >= 2;
      if (isMulti) {
        cardsHtml = `
          <div class="ws-prompt-cards">
            <div class="ws-prompt-cards-head">
              <span class="ws-prompt-cards-badge">已识别 ${extractedItems.length} 组提示词</span>
              <span class="ws-prompt-cards-tip">可按条复制、填入或直接生图</span>
            </div>
            ${extractedItems.map((item, cIdx) => {
              const titleText = item.title || `提示词 ${cIdx + 1}`;
              const negPill = item.negativePrompt ? '<span class="ws-prompt-card-neg">含反向词</span>' : '';
              return `
                <div class="ws-prompt-card">
                  <div class="ws-prompt-card-head">
                    <span class="ws-prompt-card-num">#${cIdx + 1}</span>
                    <span class="ws-prompt-card-title">${escapeHtml(titleText)}</span>
                    ${negPill}
                  </div>
                  <div class="ws-prompt-card-preview">${escapeHtml(item.prompt)}</div>
                  <div class="ws-prompt-card-actions">
                    <button type="button" class="ws-msg-btn" data-ws-card-copy="${idx}:${cIdx}">复制</button>
                    <button type="button" class="ws-msg-btn primary" data-ws-card-apply="${idx}:${cIdx}">填入绘境</button>
                    <button type="button" class="ws-msg-btn gen" data-ws-card-gen="${idx}:${cIdx}">直接生图</button>
                  </div>
                </div>`;
            }).join('')}
          </div>`;
      }
      const btns = [];
      if (hasValidText && !isMulti) {
        btns.push(`<button type="button" class="ws-msg-btn" data-ws-copy="${idx}">复制</button>`);
        btns.push(`<button type="button" class="ws-msg-btn primary" data-ws-apply="${idx}">填入绘境</button>`);
        btns.push(`<button type="button" class="ws-msg-btn gen" data-ws-gen="${idx}">直接生图</button>`);
      } else if (hasValidText && isMulti) {
        btns.push(`<button type="button" class="ws-msg-btn" data-ws-copy-full="${idx}">复制全文</button>`);
      }
      if (m.error || m.stopped) {
        btns.push(`<button type="button" class="ws-msg-btn retry" data-ws-retry="${idx}">重新发起</button>`);
      } else {
        btns.push(`<button type="button" class="ws-msg-btn" data-ws-retry="${idx}">重试</button>`);
      }
      actionsHtml = `<div class="ws-msg-actions">${btns.join('')}</div>`;
    }

    return `
      <div class="ws-msg ${m.role}" data-ws-msg-idx="${idx}">
        ${imgHtml}
        ${thinkHtml}
        ${bubbleHtml}
        ${noticeHtml}
        ${cardsHtml}
        ${actionsHtml}
      </div>`;
  }).join('');

  box.innerHTML = heroHtml + msgsHtml;
  $('btn-ws-hero-switch')?.addEventListener('click', openWorkshopOcShowcase);

  box.querySelectorAll('[data-ws-think-idx]').forEach((el) => {
    el.addEventListener('toggle', () => {
      const m = state.workshopMessages[Number(el.dataset.wsThinkIdx)];
      if (m) m.thinkOpen = el.open;
    });
  });

  box.querySelectorAll('[data-ws-copy]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const m = state.workshopMessages[Number(btn.dataset.wsCopy)];
      if (!m) return;
      copyWorkshopText(extractPromptFromReply(m.text), '已复制提示词');
    });
  });

  box.querySelectorAll('[data-ws-copy-full]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const m = state.workshopMessages[Number(btn.dataset.wsCopyFull)];
      if (!m) return;
      copyWorkshopText(m.text, '已复制完整回复');
    });
  });

  box.querySelectorAll('[data-ws-apply]').forEach((btn) => {
    btn.addEventListener('click', () => applyWorkshopReplyToStudio(state.workshopMessages[Number(btn.dataset.wsApply)], false));
  });

  box.querySelectorAll('[data-ws-gen]').forEach((btn) => {
    btn.addEventListener('click', () => applyWorkshopReplyToStudio(state.workshopMessages[Number(btn.dataset.wsGen)], true));
  });

  const resolveCardItem = (token) => {
    const [mStr, cStr] = String(token || '').split(':');
    const m = state.workshopMessages[Number(mStr)];
    if (!m) return null;
    const item = extractPromptsFromReply(m.text)[Number(cStr)];
    return item ? { m, item } : null;
  };

  box.querySelectorAll('[data-ws-card-copy]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const hit = resolveCardItem(btn.dataset.wsCardCopy);
      if (!hit) return;
      const label = hit.item.title ? `已复制「${hit.item.title}」` : '已复制该组提示词';
      copyWorkshopText(hit.item.prompt, label);
    });
  });

  box.querySelectorAll('[data-ws-card-apply]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const hit = resolveCardItem(btn.dataset.wsCardApply);
      if (!hit) return;
      applyWorkshopReplyToStudio(hit.m, false, hit.item);
    });
  });

  box.querySelectorAll('[data-ws-card-gen]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const hit = resolveCardItem(btn.dataset.wsCardGen);
      if (!hit) return;
      applyWorkshopReplyToStudio(hit.m, true, hit.item);
    });
  });

  box.querySelectorAll('[data-ws-retry]').forEach((btn) => {
    btn.addEventListener('click', () => retryWorkshopMessage(Number(btn.dataset.wsRetry)));
  });

  if (!keepScroll) {
    box.scrollTop = box.scrollHeight;
  }
}

let wsStreamRaf = 0;
function scheduleWorkshopStreamRender(targetMsg) {
  if (wsStreamRaf) return;
  wsStreamRaf = requestAnimationFrame(() => {
    wsStreamRaf = 0;
    const box = $('workshop-messages');
    if (!box) return;
    const idx = state.workshopMessages.indexOf(targetMsg);
    if (idx < 0) return;
    const nearBottom = (box.scrollHeight - box.scrollTop - box.clientHeight) < 120;
    const msgEl = box.querySelector(`[data-ws-msg-idx="${idx}"]`);
    if (!msgEl) {
      renderWorkshopMessages({ keepScroll: !nearBottom });
      return;
    }

    const hasReasoning = Boolean(targetMsg.reasoning && targetMsg.reasoning.trim());
    let thinkEl = msgEl.querySelector('.ws-think-box');
    if (hasReasoning) {
      if (!thinkEl) {
        renderWorkshopMessages({ keepScroll: !nearBottom });
        return;
      }
      thinkEl.classList.toggle('thinking', Boolean(targetMsg.pending && !targetMsg.text));
      const labelEl = thinkEl.querySelector('.ws-think-label');
      if (labelEl) labelEl.textContent = buildWorkshopThinkLabel(targetMsg);
      const bodyEl = thinkEl.querySelector('.ws-think-body');
      if (bodyEl) {
        bodyEl.textContent = targetMsg.reasoning;
        if (thinkEl.open) bodyEl.scrollTop = bodyEl.scrollHeight;
      }
    }

    const bubbleEl = msgEl.querySelector('.ws-bubble');
    if (bubbleEl) {
      if (targetMsg.text) {
        bubbleEl.classList.remove('ws-bubble-pending', 'ws-bubble-error', 'ws-bubble-stopped');
        bubbleEl.innerHTML = `${escapeHtml(targetMsg.text)}<span class="ws-stream-caret"></span>`;
      } else if (hasReasoning) {
        bubbleEl.classList.add('ws-bubble-pending');
        bubbleEl.innerHTML = '<span class="ws-stream-pulse"></span><span>思考中，稍后输出正文…</span>';
      }
    }

    if (nearBottom) {
      box.scrollTop = box.scrollHeight;
    }
  });
}

function buildWorkshopSystemPrompt({ isReverse = false } = {}) {
  const parts = [];
  const selectedSkill = state.promptSkills.find((s) => s.id === state.workshopSkillId);
  const defaultReverseSkill = state.promptSkills.find((s) => s.id === state.defaultVisionSkillId);

  const ocs = getWorkshopOcs();

  if (selectedSkill && selectedSkill.content?.trim()) {
    parts.push(selectedSkill.content.trim());
  } else if (isReverse) {
    if (defaultReverseSkill && defaultReverseSkill.content?.trim()) {
      parts.push(defaultReverseSkill.content.trim());
    } else {
      parts.push(ocs.length > 0 ? DEFAULT_WS_REVERSE_OC : DEFAULT_WS_REVERSE_PURE);
    }
  }

  if (ocs.length === 1) {
    const oc = ocs[0];
    const outfit = getWorkshopOutfit(oc);
    const ocLines = [
      `当前挂载的原创角色（OC）：${oc.name}`,
      oc.corePrompt ? `固定外貌特征词：${oc.corePrompt}` : '',
    ];
    if (state.workshopKeepRefOutfit) {
      ocLines.push('服装要求：反推参考图时请保留并沿用参考图里的服装穿搭，不要强行替换成角色默认衣服。');
    } else if (outfit?.prompt) {
      ocLines.push(`当前选定衣装（${outfit.name}）：${outfit.prompt}`);
    }
    parts.push(ocLines.filter(Boolean).join('\n'));
  } else if (ocs.length >= 2) {
    const multiLines = [
      `当前同时挂载了 ${ocs.length} 位原创角色（OC），请清晰区分每位角色的外貌与衣装，并在构图和互动描述中准确对应各自特征：`,
    ];
    ocs.forEach((oc, idx) => {
      const outfit = getWorkshopOutfit(oc);
      multiLines.push(`【角色 ${idx + 1}：${oc.name}】`);
      if (oc.corePrompt) multiLines.push(`固定外貌特征词：${oc.corePrompt}`);
      if (!state.workshopKeepRefOutfit && outfit?.prompt) {
        multiLines.push(`当前选定衣装（${outfit.name}）：${outfit.prompt}`);
      }
    });
    if (state.workshopKeepRefOutfit) {
      multiLines.push('服装要求：反推参考图时请保留并沿用参考图里各位角色的服装穿搭，让他们的衣装自然贴合原图风格。');
    }
    parts.push(multiLines.filter(Boolean).join('\n'));
  }

  return parts.join('\n\n');
}

function persistWorkshopSessions() {
  return Promise.all([
    db.setSetting('workshop_sessions', state.workshopSessions).catch(() => {}),
    db.setSetting('active_workshop_session_id', state.activeWorkshopSessionId || '').catch(() => {}),
  ]);
}

function saveSettings() {
  return db.setSetting('workshop_reverse_prompts', {
    oc: state.settings.workshopReverseOcPrompt || '',
    pure: state.settings.workshopReversePurePrompt || '',
  }).catch(() => {});
}

function deriveWorkshopSessionTitle(messages = []) {
  const firstUser = messages.find((m) => m && m.role === 'user');
  const firstText = String(firstUser?.text || '').replace(/\s+/g, ' ').trim();
  if (firstText && firstText !== '请分析这张参考图') {
    return firstText.length > 28 ? `${firstText.slice(0, 28)}…` : firstText;
  }
  const firstReply = messages.find((m) => m && m.role === 'assistant' && !m.pending);
  const replyText = extractPromptFromReply(firstReply?.text || '').replace(/\s+/g, ' ').trim();
  if (replyText) {
    return replyText.length > 28 ? `${replyText.slice(0, 28)}…` : replyText;
  }
  return firstUser?.imageDataUrl ? '图片反推记录' : '新对话';
}

function syncCurrentWorkshopSession({ persist = true } = {}) {
  const cleanMsgs = (state.workshopMessages || [])
    .filter((m) => m && !m.pending)
    .map((m) => ({
      role: m.role,
      text: String(m.text || ''),
      reasoning: String(m.reasoning || ''),
      imageDataUrl: m.imageDataUrl || '',
      fusedOc: Boolean(m.fusedOc),
      isReverse: Boolean(m.isReverse),
      error: Boolean(m.error),
      errorText: String(m.errorText || ''),
      stopped: Boolean(m.stopped),
      ts: m.ts || Date.now(),
    }));

  if (!cleanMsgs.length) return;

  const now = Date.now();
  let session = state.workshopSessions.find((s) => s.id === state.activeWorkshopSessionId);
  if (!session) {
    session = {
      id: `ws_${now}_${Math.random().toString(36).slice(2, 6)}`,
      title: deriveWorkshopSessionTitle(cleanMsgs),
      customTitle: false,
      createdAt: cleanMsgs[0]?.ts || now,
      updatedAt: now,
      ocIds: [...state.workshopOcIds],
      outfitMap: { ...state.workshopOutfitMap },
      ocId: state.workshopOcIds[0] || '',
      outfitId: state.workshopOutfitMap?.[state.workshopOcIds[0]] || '',
      skillId: state.workshopSkillId || '',
      keepRefOutfit: Boolean(state.workshopKeepRefOutfit),
      messages: cleanMsgs,
    };
    state.workshopSessions.unshift(session);
    state.activeWorkshopSessionId = session.id;
  } else {
    session.messages = cleanMsgs;
    session.updatedAt = now;
    session.ocIds = [...state.workshopOcIds];
    session.outfitMap = { ...state.workshopOutfitMap };
    session.ocId = state.workshopOcIds[0] || '';
    session.outfitId = state.workshopOutfitMap?.[state.workshopOcIds[0]] || '';
    session.skillId = state.workshopSkillId || '';
    session.keepRefOutfit = Boolean(state.workshopKeepRefOutfit);
    if (!session.customTitle) {
      session.title = deriveWorkshopSessionTitle(cleanMsgs);
    }
    state.workshopSessions = [
      session,
      ...state.workshopSessions.filter((s) => s.id !== session.id),
    ];
  }

  if (persist) persistWorkshopSessions();
}

function startNewWorkshopSession({ showFeedback = true } = {}) {
  if (state.workshopSending) {
    showToast('AI 正在回复中，请稍候再新建对话');
    return;
  }
  if (state.workshopMessages.some((m) => !m.pending)) {
    syncCurrentWorkshopSession({ persist: true });
  }
  state.activeWorkshopSessionId = '';
  state.workshopMessages = [];
  db.setSetting('active_workshop_session_id', '').catch(() => {});
  renderWorkshopMessages();
  if ($('modal-ws-history')?.style.display === 'flex') {
    $('modal-ws-history').style.display = 'none';
  }
  if (showFeedback) showToast('已归档并开启新对话');
}

function loadWorkshopSession(sessionId, { closeModal = true } = {}) {
  if (state.workshopSending) {
    showToast('AI 正在回复中，请稍候切换会话');
    return;
  }
  const target = state.workshopSessions.find((s) => s.id === sessionId);
  if (!target) return;
  if (state.workshopMessages.some((m) => !m.pending)) {
    syncCurrentWorkshopSession({ persist: false });
  }
  state.activeWorkshopSessionId = target.id;
  state.workshopMessages = Array.isArray(target.messages) ? structuredClone(target.messages) : [];
  const rawIds = Array.isArray(target.ocIds) && target.ocIds.length
    ? target.ocIds
    : (target.ocId ? [target.ocId] : []);
  state.workshopOcIds = rawIds.filter((id) => state.ocs.some((o) => o.id === id));
  state.workshopOutfitMap = {};
  state.workshopOcIds.forEach((id) => {
    const oc = state.ocs.find((o) => o.id === id);
    const savedFit = target.outfitMap?.[id] ?? (id === target.ocId ? target.outfitId : '');
    state.workshopOutfitMap[id] = oc?.outfits?.some((f) => f.id === savedFit)
      ? savedFit
      : (oc?.outfits?.[0]?.id || '');
  });
  state.workshopSkillId = target.skillId && state.promptSkills.some((s) => s.id === target.skillId) ? target.skillId : '';
  state.workshopKeepRefOutfit = Boolean(target.keepRefOutfit);
  if ($('chk-ws-keep-ref-outfit')) $('chk-ws-keep-ref-outfit').checked = state.workshopKeepRefOutfit;

  persistWorkshopSessions();
  renderWorkshopSelectors();
  renderWorkshopMessages();
  if (closeModal && $('modal-ws-history')) $('modal-ws-history').style.display = 'none';
}

function formatShortTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  const now = new Date();
  const sameYear = d.getFullYear() === now.getFullYear();
  return sameYear
    ? `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
    : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function openWorkshopHistoryModal() {
  if ($('ws-history-search')) $('ws-history-search').value = '';
  renderWorkshopHistoryModal();
  $('modal-ws-history').style.display = 'flex';
}

function renderWorkshopHistoryModal() {
  const listEl = $('ws-history-list');
  if (!listEl) return;
  const kw = ($('ws-history-search')?.value || '').trim().toLowerCase();
  const sessions = (state.workshopSessions || []).filter((s) => {
    if (!kw) return true;
    const inTitle = String(s.title || '').toLowerCase().includes(kw);
    const inMsgs = (s.messages || []).some((m) => String(m.text || '').toLowerCase().includes(kw));
    return inTitle || inMsgs;
  });

  if (!sessions.length) {
    listEl.innerHTML = `<div class="empty-state">${kw ? '没有匹配的历史记录' : '还没有保存的工坊对话，发送参考图反推或对话后会自动留档。'}</div>`;
    return;
  }

  listEl.innerHTML = sessions.map((s) => {
    const msgs = Array.isArray(s.messages) ? s.messages : [];
    const firstImg = msgs.find((m) => m.imageDataUrl)?.imageDataUrl || '';
    const imgCount = msgs.filter((m) => m.imageDataUrl).length;
    const lastReply = [...msgs].reverse().find((m) => m.role === 'assistant')?.text
      || [...msgs].reverse().find((m) => m.text)?.text
      || '';
    const snippet = extractPromptFromReply(lastReply).replace(/\s+/g, ' ').trim() || '暂无回复内容';
    const isAct = s.id === state.activeWorkshopSessionId;
    const ocName = s.ocId ? (state.ocs.find((o) => o.id === s.ocId)?.name || '') : '';
    const thumbHtml = firstImg
      ? `<img class="ws-history-thumb" src="${escapeHtml(firstImg)}" alt="参考图" />`
      : `<div class="ws-history-thumb placeholder">💬</div>`;
    return `<div class="ws-history-card ${isAct ? 'active' : ''}" data-ws-sid="${escapeHtml(s.id)}">
      ${thumbHtml}
      <div class="ws-history-main">
        <div class="ws-history-head">
          <div class="ws-history-title">${escapeHtml(s.title || '未命名会话')}</div>
          ${isAct ? '<span class="meta-tag">当前</span>' : ''}
        </div>
        <div class="ws-history-snippet">${escapeHtml(snippet)}</div>
        <div class="ws-history-meta">
          <span>${msgs.length} 条消息</span>
          ${imgCount ? `<span>· ${imgCount} 张参考图</span>` : ''}
          ${ocName ? `<span>· OC: ${escapeHtml(ocName)}</span>` : ''}
          <span>· ${escapeHtml(formatShortTime(s.updatedAt || s.createdAt))}</span>
        </div>
        <div class="ws-history-actions">
          <button type="button" class="btn-primary sm btn-ws-hist-open">${isAct ? '继续查看' : '打开'}</button>
          <button type="button" class="btn-soft sm btn-ws-hist-rename">重命名</button>
          <button type="button" class="btn-danger-ghost sm btn-ws-hist-del">删除</button>
        </div>
      </div>
    </div>`;
  }).join('');

  listEl.querySelectorAll('.ws-history-card').forEach((card) => {
    const sid = card.dataset.wsSid || '';
    const sess = state.workshopSessions.find((x) => x.id === sid);
    if (!sess) return;
    card.querySelector('.btn-ws-hist-open')?.addEventListener('click', () => loadWorkshopSession(sid, { closeModal: true }));
    card.querySelector('.btn-ws-hist-rename')?.addEventListener('click', async () => {
      const next = window.prompt('输入新的会话标题', sess.title || '');
      if (next === null) return;
      const trimmed = next.trim();
      if (!trimmed) return;
      sess.title = trimmed;
      sess.customTitle = true;
      await persistWorkshopSessions();
      renderWorkshopHistoryModal();
      showToast('已更新会话标题');
    });
    card.querySelector('.btn-ws-hist-del')?.addEventListener('click', async () => {
      state.workshopSessions = state.workshopSessions.filter((x) => x.id !== sid);
      if (state.activeWorkshopSessionId === sid) {
        state.activeWorkshopSessionId = '';
        state.workshopMessages = [];
        renderWorkshopMessages();
      }
      await persistWorkshopSessions();
      renderWorkshopHistoryModal();
      if (state.activeTab === 'data') renderDataManagement();
      showToast('已删除该历史会话');
    });
  });
}

async function executeWorkshopStream(targetMsg, history, { isReverse = false } = {}) {
  const controller = new AbortController();
  state.workshopAbortController = controller;
  state.workshopSending = true;
  updateWorkshopSendButtonUI();
  renderWorkshopMessages();

  try {
    const hasImg = history.some((m) => m.role === 'user' && m.imageDataUrl);
    const result = await chatWithAI({
      visionConfig: state.settings.vision,
      messages: history,
      systemPrompt: buildWorkshopSystemPrompt({ isReverse: isReverse || hasImg }),
      signal: controller.signal,
      onUpdate: ({ text, reasoning }) => {
        targetMsg.text = text || '';
        targetMsg.reasoning = reasoning || '';
        if (reasoning && targetMsg.thinkOpen === undefined) {
          targetMsg.thinkOpen = true;
        }
        scheduleWorkshopStreamRender(targetMsg);
      },
    });
    targetMsg.text = result.text || '';
    targetMsg.reasoning = result.reasoning || '';
    targetMsg.pending = false;
    targetMsg.error = false;
    targetMsg.errorText = '';
    targetMsg.stopped = false;
    targetMsg.ts = Date.now();
    syncCurrentWorkshopSession({ persist: true });
  } catch (err) {
    targetMsg.pending = false;
    targetMsg.ts = Date.now();
    if (err?.name === 'AbortError' || controller.signal.aborted) {
      targetMsg.stopped = true;
      targetMsg.error = false;
      targetMsg.errorText = '';
      showToast('已停止生成');
    } else {
      targetMsg.error = true;
      targetMsg.stopped = false;
      targetMsg.errorText = err?.message || '发送失败，请检查 AI 接口配置';
      showToast(targetMsg.errorText, 3800);
    }
    syncCurrentWorkshopSession({ persist: true });
  } finally {
    if (wsStreamRaf) {
      cancelAnimationFrame(wsStreamRaf);
      wsStreamRaf = 0;
    }
    state.workshopAbortController = null;
    state.workshopSending = false;
    updateWorkshopSendButtonUI();
    renderWorkshopMessages();
  }
}

async function retryWorkshopMessage(assistantIdx) {
  if (state.workshopSending) {
    showToast('AI 正在回复中，请先停止或等待完成');
    return;
  }
  const targetMsg = state.workshopMessages[assistantIdx];
  if (!targetMsg || targetMsg.role !== 'assistant') return;

  const history = state.workshopMessages
    .slice(0, assistantIdx)
    .filter((m) => m && !m.pending && !m.error && (m.text || m.imageDataUrl));
  if (!history.length) {
    showToast('没有可重新发起的提问内容');
    return;
  }

  const oc = getWorkshopOc();
  const prevUser = [...history].reverse().find((m) => m.role === 'user');
  const isReverse = Boolean(targetMsg.isReverse || prevUser?.imageDataUrl);

  targetMsg.text = '';
  targetMsg.reasoning = '';
  targetMsg.pending = true;
  targetMsg.error = false;
  targetMsg.errorText = '';
  targetMsg.stopped = false;
  targetMsg.thinkOpen = true;
  targetMsg.fusedOc = Boolean(oc);
  targetMsg.isReverse = isReverse;
  targetMsg.ts = Date.now();

  await executeWorkshopStream(targetMsg, history, { isReverse });
}

async function sendWorkshopMessage(opts = {}) {
  if (state.workshopSending) return;
  const isReverse = Boolean(opts && opts.isReverse);
  const input = $('input-ws-message');
  const rawText = (input?.value || '').trim();
  const rawImg = state.workshopAttachImg || '';
  if (!rawText && !rawImg) return;

  const ocs = getWorkshopOcs();
  const oc = ocs[0] || null;
  const ocNamesText = ocs.map((o) => `「${o.name}」`).join('与');
  const userText = rawText || (isReverse
    ? (ocs.length > 0 ? `请反推这张参考图，并自然融合到${ocNamesText}身上` : '请反推这张参考图的完整提示词')
    : '请分析这张参考图');

  const storedImg = rawImg ? await compressImageDataUrl(rawImg, 960, 0.82) : '';
  state.workshopMessages.push({ role: 'user', text: userText, imageDataUrl: storedImg, ts: Date.now() });
  if (input) { input.value = ''; input.style.height = ''; }
  state.workshopAttachImg = '';
  state.workshopAttachLabel = '';
  if ($('ws-attach-preview')) $('ws-attach-preview').style.display = 'none';

  syncCurrentWorkshopSession({ persist: true });

  const history = state.workshopMessages.filter((m) => m && !m.pending && !m.error && (m.text || m.imageDataUrl));
  const pendingMsg = {
    role: 'assistant',
    text: '',
    reasoning: '',
    pending: true,
    error: false,
    errorText: '',
    stopped: false,
    thinkOpen: true,
    fusedOc: Boolean(oc),
    isReverse: Boolean(isReverse || storedImg),
    ts: Date.now(),
  };
  state.workshopMessages.push(pendingMsg);

  await executeWorkshopStream(pendingMsg, history, { isReverse: Boolean(isReverse || storedImg) });
}

const DEFAULT_WS_REVERSE_OC = '任务：请分析用户发送的参考图，提取其构图、镜头角度、动作姿态、光影氛围与背景环境，并将画面主体自然替换为上述挂载的 OC（按服装要求处理衣装），直接融合输出一段完整、连贯、可直接用于 AI 绘图的英文提示词，并用 ```text 代码块包住最终提示词，代码块外可附 1-2 句简短中文说明。';
const DEFAULT_WS_REVERSE_PURE = '任务：请分析用户发送的参考图，提取其主体特征、服装、构图、镜头、动作、光影与背景氛围，输出一段完整、可直接用于 AI 绘图的英文提示词，并用 ```text 代码块包住最终提示词，代码块外可附 1-2 句简短中文说明。';
const pmState = { selectedId: '', mobileEditorOpen: false, skillSearch: '' };

function migrateLegacyReversePromptsToSkills(legacyOc = '', legacyPure = '') {
  const migrated = [];
  const cleanOc = String(legacyOc || '').trim();
  const cleanPure = String(legacyPure || '').trim();
  if (cleanOc && cleanOc !== DEFAULT_WS_REVERSE_OC && !state.promptSkills.some((s) => (s.content || '').trim() === cleanOc)) {
    const item = { id: `skill_rev_oc_${Date.now()}`, name: '原反推并融合规则', content: cleanOc };
    state.promptSkills.unshift(item);
    migrated.push(item);
  }
  if (cleanPure && cleanPure !== DEFAULT_WS_REVERSE_PURE && !state.promptSkills.some((s) => (s.content || '').trim() === cleanPure)) {
    const item = { id: `skill_rev_pure_${Date.now() + 1}`, name: '原纯画面反推规则', content: cleanPure };
    state.promptSkills.unshift(item);
    migrated.push(item);
  }
  if (migrated.length && !state.defaultVisionSkillId) {
    state.defaultVisionSkillId = migrated[0].id;
  }
  return migrated.length > 0;
}

function openPromptManager() {
  pmState.mobileEditorOpen = false;
  pmEnsureSelection();
  renderPromptManager();
  const el = $('ws-prompt-manager');
  if (el) { el.classList.add('open'); el.setAttribute('aria-hidden', 'false'); }
}
function closePromptManager() {
  const el = $('ws-prompt-manager');
  if (el) { el.classList.remove('open'); el.setAttribute('aria-hidden', 'true'); }
}
function pmGetFilteredSkills() {
  const q = pmState.skillSearch.trim().toLowerCase();
  return state.promptSkills.filter((s) => !q || (s.name || '').toLowerCase().includes(q) || (s.content || '').toLowerCase().includes(q));
}
function pmEnsureSelection() {
  const list = pmGetFilteredSkills();
  pmState.selectedId = list.some((s) => s.id === pmState.selectedId) ? pmState.selectedId : (list[0]?.id || '');
}
function renderPromptManager() {
  if ($('ws-pm-cnt-skills')) $('ws-pm-cnt-skills').textContent = String(state.promptSkills.length);
  pmRenderToolbar();
  pmRenderList();
  pmRenderEditor();
}
function pmRenderToolbar() {
  const bar = $('ws-pm-toolbar');
  if (!bar) return;
  bar.innerHTML = `<div class="ws-pm-toolbar-row"><input type="text" class="ws-pm-search" id="input-ws-pm-search" placeholder="搜索技能名称或规则…" value="${escapeHtml(pmState.skillSearch)}" /></div><div class="ws-pm-toolbar-row"><button type="button" class="btn-soft sm" id="btn-ws-pm-import-skill" style="flex:1;">+ 导入 .md / .txt</button><button type="button" class="btn-primary sm" id="btn-ws-pm-new-skill" style="flex:1;">+ 新建技能</button></div>`;
  $('input-ws-pm-search')?.addEventListener('input', (e) => { pmState.skillSearch = e.target.value; pmRenderList(); });
  $('btn-ws-pm-import-skill')?.addEventListener('click', () => $('input-ws-pm-import-skill')?.click());
  $('btn-ws-pm-new-skill')?.addEventListener('click', async () => {
    const item = { id: `skill_${Date.now()}`, name: '新工坊技能', content: '' };
    state.promptSkills.unshift(item);
    await persistPromptSkills();
    pmState.selectedId = item.id;
    pmState.mobileEditorOpen = true;
    renderWorkshopSelectors();
    renderPromptManager();
    showToast('已新建技能，可在编辑区填写规则');
  });
}
function pmRenderList() {
  const box = $('ws-pm-list');
  if (!box) return;
  const list = pmGetFilteredSkills();
  if (!list.length) {
    box.innerHTML = `<div class="empty-state" style="padding:36px 14px;">${state.promptSkills.length ? '没有匹配的技能' : '技能库还是空的。<br/>点上方「新建技能」或「导入 .md / .txt」添加你自己的写词或反推规则。'}</div>`;
    return;
  }
  box.innerHTML = list.map((s) => {
    const isDef = s.id === state.defaultVisionSkillId;
    return `
      <div class="ws-pm-card ${pmState.selectedId === s.id ? 'selected' : ''}" data-pm-select="${escapeHtml(s.id)}">
        <div class="ws-pm-card-head"><span class="ws-pm-card-title">${escapeHtml(s.name)}</span><span class="ws-pm-badge ${isDef ? 'ok' : 'neutral'}">${isDef ? '默认反推' : '技能'}</span></div>
        <div class="ws-pm-card-excerpt">${escapeHtml(s.content || '（尚未填写提示词内容）')}</div>
        <div class="ws-pm-card-foot">
          <span>${(s.content || '').length} 字</span>
          <div class="ws-pm-card-acts">
            <button type="button" class="ws-pm-mini" data-pm-use="${escapeHtml(s.id)}">立即使用</button>
            <button type="button" class="ws-pm-mini" data-pm-dup="${escapeHtml(s.id)}">复制</button>
            <span class="ws-pm-mini primary">编辑</span>
          </div>
        </div>
      </div>`;
  }).join('');
  box.querySelectorAll('[data-pm-select]').forEach((card) => {
    card.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      pmState.selectedId = card.dataset.pmSelect;
      pmState.mobileEditorOpen = true;
      pmRenderList();
      pmRenderEditor();
    });
  });
  box.querySelectorAll('[data-pm-use]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      state.workshopSkillId = btn.dataset.pmUse;
      renderWorkshopSelectors();
      renderWorkshopMessages();
      closePromptManager();
      showToast('已切换当前工坊技能');
    });
  });
  box.querySelectorAll('[data-pm-dup]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const orig = state.promptSkills.find((x) => x.id === btn.dataset.pmDup);
      if (!orig) return;
      const copy = { id: `skill_${Date.now()}`, name: `${orig.name}（副本）`, content: orig.content || '' };
      state.promptSkills.unshift(copy);
      await persistPromptSkills();
      pmState.selectedId = copy.id;
      renderWorkshopSelectors();
      renderPromptManager();
      showToast('已复制技能副本');
    });
  });
}
function pmRenderEditor() {
  const pane = $('ws-pm-editor-pane');
  const body = $('ws-pm-editor-body');
  const foot = $('ws-pm-editor-foot');
  if (!pane || !body || !foot) return;
  pane.classList.toggle('mobile-open', pmState.mobileEditorOpen);

  const skill = state.promptSkills.find((s) => s.id === pmState.selectedId);
  if (!skill) {
    $('ws-pm-editor-title').textContent = '工坊技能';
    $('ws-pm-editor-badge').textContent = '未选择';
    body.innerHTML = '<div class="empty-state" style="padding:40px 14px;">请先在左侧选择、新建或导入一个技能</div>';
    foot.innerHTML = '';
    return;
  }
  const isDef = skill.id === state.defaultVisionSkillId;
  $('ws-pm-editor-title').textContent = skill.name || '编辑技能';
  $('ws-pm-editor-badge').textContent = isDef ? '默认反推' : '自定义技能';
  body.innerHTML = `
    <div class="ws-pm-var-strip">
      <div class="ws-pm-var-title">挂载角色时会自动附带以下上下文（写反推或写词技能时无需重复手写）：</div>
      <span class="ws-pm-var-chip accent">当前挂载 OC 外貌词</span>
      <span class="ws-pm-var-chip accent">选定衣装设定</span>
      <span class="ws-pm-var-chip">沿用参考图服装开关</span>
    </div>
    <div class="field-group">
      <label class="field-label" for="ed-ws-pm-sk-name">技能名称</label>
      <input type="text" class="input" id="ed-ws-pm-sk-name" value="${escapeHtml(skill.name || '')}" placeholder="如：NAI 标签反推、Anima 自然语言写词" />
    </div>
    <div class="field-group">
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <label class="field-label" for="ed-ws-pm-sk-content">技能提示词规则</label>
        <span class="hint-text" id="ws-pm-char-cnt">${(skill.content || '').length} 字</span>
      </div>
      <textarea class="ws-pm-textarea" id="ed-ws-pm-sk-content" placeholder="写下你希望 AI 遵守的反推规则、标签格式或输出要求…">${escapeHtml(skill.content || '')}</textarea>
    </div>
    <label class="ws-pm-toggle">
      <div><strong>设为默认反推技能</strong><span>未手动选定技能时，点「一键反推」或从图站跳转反推将自动使用这套技能</span></div>
      <input type="checkbox" id="ed-ws-pm-sk-def" ${isDef ? 'checked' : ''} />
    </label>`;
  foot.innerHTML = `<button type="button" class="btn-danger sm" id="btn-ws-pm-sk-del">删除技能</button><button type="button" class="btn-primary sm" id="btn-ws-pm-sk-save">保存技能</button>`;
  $('ed-ws-pm-sk-content')?.addEventListener('input', (e) => { if ($('ws-pm-char-cnt')) $('ws-pm-char-cnt').textContent = `${e.target.value.length} 字`; });
  $('btn-ws-pm-sk-save')?.addEventListener('click', async () => {
    skill.name = ($('ed-ws-pm-sk-name')?.value || '').trim() || '未命名技能';
    skill.content = ($('ed-ws-pm-sk-content')?.value || '').trim();
    const setDef = Boolean($('ed-ws-pm-sk-def')?.checked);
    if (setDef) state.defaultVisionSkillId = skill.id;
    else if (state.defaultVisionSkillId === skill.id) state.defaultVisionSkillId = '';
    await persistPromptSkills();
    renderWorkshopSelectors();
    renderWorkshopMessages();
    renderPromptManager();
    showToast(`已保存技能「${skill.name}」`);
  });
  $('btn-ws-pm-sk-del')?.addEventListener('click', async () => {
    state.promptSkills = state.promptSkills.filter((s) => s.id !== skill.id);
    if (state.defaultVisionSkillId === skill.id) state.defaultVisionSkillId = '';
    if (state.workshopSkillId === skill.id) state.workshopSkillId = '';
    await persistPromptSkills();
    pmState.mobileEditorOpen = false;
    pmEnsureSelection();
    renderWorkshopSelectors();
    renderWorkshopMessages();
    renderPromptManager();
    showToast('已删除该技能');
  });
}
function parseImportedSkillFile(fileName, rawText) {
  const text = String(rawText || '').replace(/\r\n/g, '\n').trim();
  let name = fileName.replace(/\.(md|txt)$/i, '').trim() || '导入技能';
  let content = text;
  const fm = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (fm) {
    const nameLine = fm[1].match(/^name:\s*(.+)$/m);
    if (nameLine && nameLine[1].trim()) name = nameLine[1].trim().replace(/^["']|["']$/g, '');
    content = fm[2].trim() || text;
  }
  return { name, content };
}

function renderSkillList() {
  const box = $('skill-list-container');
  if (!box) return;
  if (!state.promptSkills.length) {
    box.innerHTML = `<div class="empty-state">技能库还是空的。<br/>点上方「新建技能」或「导入 .md / .txt」安装你常用的反推或写词模板。</div>`;
    return;
  }
  box.innerHTML = state.promptSkills.map((s) => {
    const isDef = s.id === state.defaultVisionSkillId;
    return `
      <div class="skill-item">
        <div class="skill-item-head">
          <div class="skill-item-title">
            <span>${escapeHtml(s.name)}</span>
            ${isDef ? '<span class="skill-default-tag">默认反推</span>' : ''}
          </div>
        </div>
        <div class="skill-item-preview">${escapeHtml(s.content)}</div>
        <div class="skill-item-actions">
          <button type="button" class="skill-action-link accent" data-skill-use="${escapeHtml(s.id)}">立即使用</button>
          <button type="button" class="skill-action-link" data-skill-def="${escapeHtml(s.id)}">${isDef ? '取消默认反推' : '设为反推默认'}</button>
          <button type="button" class="skill-action-link" data-skill-edit="${escapeHtml(s.id)}">编辑</button>
          <button type="button" class="skill-action-link danger" data-skill-del="${escapeHtml(s.id)}">删除</button>
        </div>
      </div>`;
  }).join('');

  box.querySelectorAll('[data-skill-use]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.workshopSkillId = btn.dataset.skillUse;
      renderWorkshopSelectors();
      $('modal-skills').style.display = 'none';
      showToast('已切换当前技能');
    });
  });
  box.querySelectorAll('[data-skill-def]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.skillDef;
      state.defaultVisionSkillId = state.defaultVisionSkillId === id ? '' : id;
      await persistPromptSkills();
      renderSkillList();
      showToast(state.defaultVisionSkillId ? '已设为创作页参考图反推默认技能' : '已恢复系统默认反推');
    });
  });
  box.querySelectorAll('[data-skill-edit]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const s = state.promptSkills.find((x) => x.id === btn.dataset.skillEdit);
      if (s) openSkillEditor(s);
    });
  });
  box.querySelectorAll('[data-skill-del]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.skillDel;
      state.promptSkills = state.promptSkills.filter((x) => x.id !== id);
      if (state.defaultVisionSkillId === id) state.defaultVisionSkillId = '';
      if (state.workshopSkillId === id) state.workshopSkillId = '';
      await persistPromptSkills();
      renderSkillList();
      renderWorkshopSelectors();
      showToast('已删除技能');
    });
  });
}

function showSkillListView() {
  $('skill-modal-title').textContent = '技能库';
  $('skill-list-view').style.display = 'block';
  $('skill-editor-view').style.display = 'none';
  $('skill-editor-foot').style.display = 'none';
  renderSkillList();
}

function openSkillEditor(skill = null) {
  state.editingSkillId = skill ? skill.id : null;
  $('skill-modal-title').textContent = skill ? '编辑技能' : '新建技能';
  $('input-skill-name').value = skill ? skill.name : '';
  $('input-skill-content').value = skill ? skill.content : '';
  $('chk-skill-default-vision').checked = Boolean(skill && skill.id === state.defaultVisionSkillId);
  $('skill-list-view').style.display = 'none';
  $('skill-editor-view').style.display = 'flex';
  $('skill-editor-foot').style.display = 'grid';
}
function ensureDiscordSettings() {
  if (!state.settings.discord || typeof state.settings.discord !== 'object') {
    state.settings.discord = { webhooks: [], lastWebhookId: '', includePrompt: true, imageFormat: 'original' };
  }
  if (!Array.isArray(state.settings.discord.webhooks)) state.settings.discord.webhooks = [];
  if (!['original', 'jpg', 'webp'].includes(state.settings.discord.imageFormat)) {
    state.settings.discord.imageFormat = 'original';
  }
  return state.settings.discord;
}

function renderDiscordFormatSelector() {
  const dc = ensureDiscordSettings();
  const fmt = dc.imageFormat || 'original';
  document.querySelectorAll('#dc-format-group [data-dc-fmt]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.dcFmt === fmt);
  });
  const hint = $('dc-format-hint');
  if (hint) {
    if (fmt === 'jpg') hint.textContent = '重编码为 JPG，自动剥离内嵌元数据';
    else if (fmt === 'webp') hint.textContent = '重编码为轻量 WebP，自动剥离内嵌元数据';
    else hint.textContent = '保留原始文件与内嵌生图元数据';
  }
}

function renderDiscordWebhooksSettings() {
  const listEl = $('dc-webhook-list');
  if (!listEl) return;
  const dc = ensureDiscordSettings();
  if (!dc.webhooks.length) {
    listEl.innerHTML = `<div class="hint-text">暂未添加频道 Webhook。</div>`;
    return;
  }
  listEl.innerHTML = dc.webhooks.map((wh) => `
    <div class="dc-webhook-item">
      <div class="dc-webhook-info">
        <div class="dc-webhook-name">${escapeHtml(wh.name)}</div>
        <div class="dc-webhook-url">${escapeHtml(wh.url.replace(/(webhooks\/\d+\/).+/, '$1••••••'))}</div>
      </div>
      <button type="button" class="dc-webhook-del" data-del-wh="${escapeHtml(wh.id)}">移除</button>
    </div>
  `).join('');
  listEl.querySelectorAll('[data-del-wh]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      dc.webhooks = dc.webhooks.filter((w) => w.id !== btn.dataset.delWh);
      if (dc.lastWebhookId === btn.dataset.delWh) dc.lastWebhookId = dc.webhooks[0]?.id || '';
      await persistSettings();
      renderDiscordWebhooksSettings();
      showToast('已移除该频道 Webhook');
    });
  });
}

function renderDiscordShareChannels() {
  const dc = ensureDiscordSettings();
  const sec = $('dc-channel-section');
  const tip = $('dc-no-webhook-tip');
  const list = $('dc-channel-list');
  const sendBtn = $('btn-dc-webhook-send');
  const foot = $('dc-share-foot');
  const sysBtn = $('btn-dc-system-share');

  if (!dc.webhooks.length) {
    sec.style.display = 'none';
    tip.style.display = 'block';
    sendBtn.style.display = 'none';
    foot.classList.add('single-action');
    sysBtn.className = 'btn-primary';
    sysBtn.textContent = '呼出系统分享（选 Discord）';
    return;
  }

  sec.style.display = 'flex';
  tip.style.display = 'none';
  sendBtn.style.display = 'inline-flex';
  foot.classList.remove('single-action');
  sysBtn.className = 'btn-soft';
  sysBtn.textContent = '系统分享';

  if (!dc.webhooks.some((w) => w.id === state.selectedDcWebhookId)) {
    state.selectedDcWebhookId = dc.webhooks.some((w) => w.id === dc.lastWebhookId)
      ? dc.lastWebhookId
      : dc.webhooks[0].id;
  }

  list.innerHTML = dc.webhooks.map((wh) => `
    <button type="button" class="dc-channel-btn ${wh.id === state.selectedDcWebhookId ? 'active' : ''}" data-wh-id="${escapeHtml(wh.id)}">
      # ${escapeHtml(wh.name)}
    </button>
  `).join('');
  list.querySelectorAll('.dc-channel-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedDcWebhookId = btn.dataset.whId;
      dc.lastWebhookId = state.selectedDcWebhookId;
      persistSettings();
      renderDiscordShareChannels();
    });
  });
}

function openDiscordShareModal(artOrList) {
  const list = (Array.isArray(artOrList) ? artOrList : [artOrList]).filter((a) => a && a.imageDataUrl);
  if (!list.length) {
    showToast('当前没有可分享的图片');
    return;
  }
  const dc = ensureDiscordSettings();
  const isBatch = list.length > 1;
  state.sharingArts = list;
  state.sharingArt = list[0];

  const singlePreview = $('dc-single-preview');
  const batchPreview = $('dc-batch-preview');
  const promptRow = $('dc-prompt-toggle-row');

  if (!isBatch) {
    const art = list[0];
    if (singlePreview) singlePreview.style.display = 'flex';
    if (batchPreview) batchPreview.style.display = 'none';
    if (promptRow) promptRow.style.display = '';
    $('dc-share-thumb').src = art.imageDataUrl;
    $('dc-share-title').textContent = art.ocName ? `${art.ocName} · 作品` : '当前生成作品';
    $('dc-share-meta').textContent = `${art.width || ''}×${art.height || ''} · ${art.engine === 'comfy' ? 'ComfyUI' : 'NovelAI'}`;
    $('dc-include-prompt').checked = dc.includePrompt !== false;
  } else {
    if (singlePreview) singlePreview.style.display = 'none';
    if (batchPreview) batchPreview.style.display = 'flex';
    if (promptRow) promptRow.style.display = 'none';
    $('dc-include-prompt').checked = false;

    const totalBatches = Math.ceil(list.length / 10);
    $('dc-batch-title').textContent = `共 ${list.length} 张作品`;
    $('dc-batch-sub').textContent = totalBatches > 1
      ? `超出单条上限，将按每条 10 张自动分 ${totalBatches} 批发送 · 批量分享不附带提示词`
      : '将合并在一条消息中发出 · 批量分享不附带提示词';

    const thumbsEl = $('dc-batch-thumbs');
    if (thumbsEl) {
      thumbsEl.innerHTML = list
        .map((a, idx) => `<img src="${a.imageDataUrl}" alt="待分享图片 ${idx + 1}" />`)
        .join('');
    }
  }

  const webhookBtn = $('btn-dc-webhook-send');
  const systemBtn = $('btn-dc-system-share');
  if (webhookBtn) webhookBtn.textContent = isBatch ? `一键发送 ${list.length} 张到 DC` : '一键发送到 DC';
  if (systemBtn) systemBtn.textContent = isBatch ? `系统分享 (${list.length}张)` : '系统分享';

  renderDiscordFormatSelector();
  renderDiscordShareChannels();
  $('modal-discord-share').style.display = 'flex';
}
/* ==================== 设置弹窗 ==================== */
const SETTINGS_PANEL_TITLES = {
  vision: 'AI 接口',
  nai: 'NovelAI',
  comfy: 'ComfyUI',
  sites: '图站来源',
  discord: 'Discord 分享',
  bridge: '回声之桥',
  sound: '出图提示音',
  update: '关于与更新',
};

function setSettingsStatusChip(id, text, tone = '') {
  const el = $(id);
  if (!el) return;
  el.className = 'settings-status-chip' + (tone ? ` ${tone}` : '');
  el.innerHTML = `<span class="dot"></span><span>${escapeHtml(text)}</span>`;
}

function refreshSettingsOverviewStatus() {
  const s = state.settings || {};
  const hasVision = Boolean(s.vision?.baseUrl?.trim() && s.vision?.apiKey?.trim());
  setSettingsStatusChip('settings-chip-vision', hasVision ? '已配置' : '未配置', hasVision ? 'ok' : '');

  const hasNai = Boolean(s.nai?.apiKey?.trim() || (s.nai?.baseUrl?.trim() && s.nai.baseUrl.trim() !== DEFAULT_NAI_BASE_URL));
  setSettingsStatusChip('settings-chip-nai', hasNai ? '已配置' : '未配置', hasNai ? 'ok' : '');

  const comfyUrl = s.comfy?.serverUrl?.trim();
  const comfySynced = Boolean(state.comfy?.connected || (state.comfy?.checkpoints?.length || 0) > 0 || (state.comfy?.unets?.length || 0) > 0);
  setSettingsStatusChip('settings-chip-comfy', comfySynced ? '已连接' : comfyUrl ? '已填写' : '未连接', comfySynced ? 'ok' : comfyUrl ? 'accent' : '');

  const bridgeUrl = state.echoBridge?.url?.trim();
  const bridgeStatusText = $('bridge-status-text')?.textContent || '';
  const bridgeOk = Boolean(bridgeUrl && (bridgeStatusText.includes('已连接') || bridgeStatusText.includes('同步')));
  setSettingsStatusChip('settings-chip-bridge', bridgeOk ? '已连接' : bridgeUrl ? '已配置' : '未连接', bridgeOk ? 'ok' : bridgeUrl ? 'accent' : '');

  const whCount = (s.discord?.webhooks || []).length;
  setSettingsStatusChip('settings-chip-discord', whCount > 0 ? `${whCount} 个频道` : '未添加', whCount > 0 ? 'accent' : '');

  const hasSites = Boolean(s.sites?.pixivCookie?.trim() || s.sites?.danbooruUser?.trim() || s.sites?.danbooruKey?.trim());
  setSettingsStatusChip('settings-chip-sites', hasSites ? '已配置' : '免登可用', hasSites ? 'ok' : '');

  const soundOn = Boolean(s.sound?.enabled !== false || s.sound?.onReview !== false);
  setSettingsStatusChip('settings-chip-sound', soundOn ? '已开启' : '已关闭', soundOn ? 'ok' : '');

  const buildInfo = getLocalBuildInfo();
  const ns = state.updater?.nativeState;
  const res = state.updater?.latestResult;
  const verText = `v${buildInfo.appVersion || ns?.appVersion || '1.2.0'}`;
  const modeText = !ns?.isNative ? '网页预览' : ns?.isUsingOta ? '热更新生效中' : '内置版本';
  const homeUpdateSub = $('settings-home-update-sub');
  if (homeUpdateSub) homeUpdateSub.textContent = `${verText} · ${modeText}`;

  const hasUpdate = Boolean(ns?.hasStagedBundle || ['apk_available', 'ota_ready', 'ota_available'].includes(res?.status));
  if (hasUpdate) {
    setSettingsStatusChip('settings-chip-update', '发现新版', 'update');
  } else if (res?.status === 'up_to_date') {
    setSettingsStatusChip('settings-chip-update', '已是最新', 'ok');
  } else {
    setSettingsStatusChip('settings-chip-update', verText, '');
  }
}

function openSettingsModal(defaultSubTab = 'home') {
  renderDiscordWebhooksSettings();
  const s = state.settings;
  $('set-vision-url').value = s.vision.baseUrl || '';
  $('set-vision-key').value = s.vision.apiKey || '';
  renderVisionModelSelect(s.vision.cachedModels || [], s.vision.model || '');

  if ($('set-nai-url')) $('set-nai-url').value = s.nai.baseUrl || DEFAULT_NAI_BASE_URL;
  $('set-nai-key').value = s.nai.apiKey || '';
  $('set-comfy-url').value = s.comfy.serverUrl || '';
  if ($('chk-comfy-sync-delete')) $('chk-comfy-sync-delete').checked = s.comfy.syncDeleteComputer !== false;

  $('set-pixiv-cookie').value = s.sites.pixivCookie || '';
  $('set-pixiv-mirror').value = s.sites.pixivMirror || 'i.pixiv.re';
  $('set-danbooru-user').value = s.sites.danbooruUser || '';
  $('set-danbooru-key').value = s.sites.danbooruKey || '';

  if ($('input-bridge-url')) $('input-bridge-url').value = state.echoBridge?.url || '';
  if ($('chk-bridge-autogen')) $('chk-bridge-autogen').checked = state.echoBridge?.autoGenerate !== false;

  if ($('chk-auto-update')) $('chk-auto-update').checked = s.updater?.autoCheck !== false;
  if ($('input-update-manifest-url')) $('input-update-manifest-url').value = s.updater?.customManifestUrl || '';
  const snd = { ...DEFAULT_SETTINGS.sound, ...(s.sound || {}) };
  if ($('chk-sound-enabled')) $('chk-sound-enabled').checked = snd.enabled !== false;
  if ($('chk-sound-review')) $('chk-sound-review').checked = snd.onReview !== false;
  if ($('chk-sound-vibrate')) $('chk-sound-vibrate').checked = Boolean(snd.vibrate);
  const volPct = Math.round(Math.max(0.1, Math.min(1, Number(snd.volume) || 0.75)) * 100);
  if ($('set-sound-volume')) $('set-sound-volume').value = String(volPct);
  if ($('sound-volume-label')) $('sound-volume-label').textContent = `${volPct}%`;
  document.querySelectorAll('#sound-preset-grid .sound-preset-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.soundPreset === (snd.preset || 'chime'));
  });
  renderUpdaterPanel();
  refreshSettingsOverviewStatus();

  switchSettingsTab(defaultSubTab);
  $('modal-settings').style.display = 'flex';
}

function switchSettingsTab(name = 'home') {
  const viewport = $('settings-viewport');
  const titleEl = $('settings-modal-title');
  const backBtn = $('btn-settings-back');
  const footEl = $('settings-modal-foot');
  const subView = $('settings-view-sub');

  if (!name || name === 'home') {
    if (viewport) viewport.classList.remove('in-sub');
    if (titleEl) titleEl.textContent = '接口配置';
    if (backBtn) backBtn.style.display = 'none';
    if (footEl) footEl.style.display = 'none';
    refreshSettingsOverviewStatus();
    return;
  }

  document.querySelectorAll('#settings-view-sub > .stab-panel').forEach((p) => {
    p.classList.toggle('active', p.id === `stab-${name}`);
  });
  if (titleEl) titleEl.textContent = SETTINGS_PANEL_TITLES[name] || '接口配置';
  if (backBtn) backBtn.style.display = 'grid';
  if (viewport) viewport.classList.add('in-sub');
  if (subView) subView.scrollTop = 0;
  if (footEl) footEl.style.display = name === 'update' ? 'none' : 'flex';
}

function renderVisionModelSelect(models = [], selectedModel = '') {
  const sel = $('set-vision-model');
  const list = Array.isArray(models) ? [...models] : [];
  if (selectedModel && !list.includes(selectedModel)) list.unshift(selectedModel);
  if (!list.length) {
    sel.innerHTML = '<option value="">请先填好地址和 Key 后点「获取模型」</option>';
    sel.value = '';
    return;
  }
  sel.innerHTML = list.map((m) => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join('');
  sel.value = selectedModel && list.includes(selectedModel) ? selectedModel : list[0];
}

async function handleFetchVisionModels(silent = false) {
  const baseUrl = $('set-vision-url').value.trim();
  const apiKey = $('set-vision-key').value.trim();
  if (!baseUrl || !apiKey) {
    if (!silent) showToast('请先填写 API 基础地址和 API Key');
    return;
  }
  const btn = $('btn-fetch-vision-models');
  const hint = $('vision-models-hint');
  btn.disabled = true;
  btn.textContent = '获取中...';
  hint.textContent = '正在从接口自动拉取可用模型列表...';
  try {
    const models = await fetchVisionModels({ baseUrl, apiKey });
    const current = $('set-vision-model').value || state.settings.vision.model || '';
    state.settings.vision.cachedModels = models;
    renderVisionModelSelect(models, current);
    hint.textContent = `已自动获取到 ${models.length} 个可用模型（支持看图的模型已优先靠前显示）`;
    if (!silent) showToast(`已获取 ${models.length} 个模型`);
  } catch (err) {
    hint.textContent = `获取失败：${err.message}`;
    if (!silent) showToast(err.message || '获取模型列表失败', 3600);
  } finally {
    btn.disabled = false;
    btn.textContent = '获取模型';
  }
}

function renderWorkflowSelect() {
  const workflows = Array.isArray(state.workflows) ? state.workflows : [];
  const opts = workflows.length
    ? workflows.map((w) => `<option value="${escapeHtml(w.id)}">${escapeHtml(w.name)}</option>`).join('')
    : '<option value="">请先点「+ 导入」添加工作流</option>';
  const curId = state.settings.comfy.workflowId || '';
  const validId = workflows.some((w) => w.id === curId) ? curId : (workflows[0]?.id || '');
  if (state.settings.comfy.workflowId !== validId) {
    state.settings.comfy.workflowId = validId;
  }
  const sel = $('studio-comfy-workflow');
  if (sel) {
    sel.innerHTML = opts;
    sel.value = validId;
  }
  updateDeleteWorkflowBtn();
}

function updateDeleteWorkflowBtn() {
  const btn = $('btn-delete-comfy-wf');
  const sel = $('studio-comfy-workflow');
  if (btn && sel) btn.style.display = sel.value ? '' : 'none';
}

const NAITAG_URL = 'https://naitag.com/';

function openNaitagSite() {
  openReleasePage(NAITAG_URL).catch(() => {
    window.open(NAITAG_URL, '_blank', 'noopener,noreferrer');
  });
}

function persistEnginePresets() {
  return db.setSetting('engine_presets', state.enginePresets).catch(() => {});
}

function persistCanvasSizePresets() {
  return db.setSetting('canvas_size_presets', state.canvasSizePresets).catch(() => {});
}

function getEngineLabel(engine) {
  return engine === 'comfy' ? 'ComfyUI' : 'NovelAI';
}

function countPresetComfyLoras(cfg = {}) {
  let count = Array.isArray(cfg.selectedLoras) ? cfg.selectedLoras.length : 0;
  if (cfg.stageLoras && typeof cfg.stageLoras === 'object') {
    Object.values(cfg.stageLoras).forEach((list) => {
      if (Array.isArray(list)) count += list.length;
    });
  }
  return count;
}

function captureCurrentEngineConfig(engine, { bindExtra = false } = {}) {
  if (engine === 'comfy') {
    const c = state.settings.comfy;
    const wf = state.workflows.find((w) => w.id === c.workflowId);
    const snap = {
      workflowId: wf ? wf.id : '',
      workflowName: wf?.name || '未选择工作流',
      checkpoint: c.checkpoint || '',
      baseModelType: c.baseModelType || 'diffusion',
      steps: Number(c.steps) || 26,
      cfg: Number(c.cfg) || 6.5,
      sampler: c.sampler || 'euler_ancestral',
      scheduler: c.scheduler || 'normal',
      bindExtra: Boolean(bindExtra),
    };
    if (bindExtra) {
      snap.selectedLoras = structuredClone(Array.isArray(c.selectedLoras) ? c.selectedLoras : []);
      const stageLoras = {};
      const wfOv = wf ? c.workflowStageOverrides?.[wf.id] : null;
      if (wfOv && typeof wfOv === 'object') {
        Object.entries(wfOv).forEach(([nodeId, ov]) => {
          if (Array.isArray(ov?.loras) && ov.loras.length) {
            stageLoras[nodeId] = structuredClone(ov.loras);
          }
        });
      }
      snap.stageLoras = stageLoras;
    }
    return snap;
  }
  const n = state.settings.nai;
  const activeRecipe = getSelectedNaiRecipe();
  const snap = {
    model: n.model || 'nai-diffusion-5-full',
    customModelId: n.customModelId || '',
    steps: Number(n.steps) || 28,
    scale: Number(n.scale) || 5.5,
    sampler: n.sampler || 'k_euler_ancestral',
    ucPreset: n.ucPreset || 'heavy',
    qualityToggle: Boolean(n.qualityToggle),
    bindExtra: Boolean(bindExtra),
  };
  if (bindExtra) {
    snap.activeRecipeId = n.activeRecipeId || '';
    snap.activeRecipeName = activeRecipe?.name || '';
  }
  return snap;
}

function formatNaiModelShort(model, customModelId = '') {
  const map = {
    'nai-diffusion-5-full': 'NAI V5 Full',
    'nai-diffusion-5-curated': 'NAI V5 Curated',
    'nai-diffusion-4-5-full': 'NAI V4.5 Full',
    'nai-diffusion-4-5-curated': 'NAI V4.5 Curated',
    'nai-diffusion-4-full': 'NAI V4 Full',
    'nai-diffusion-3': 'NAI V3',
  };
  if (model === 'custom') return customModelId ? `自定义(${customModelId})` : '自定义模型';
  return map[model] || model || 'NAI V5 Full';
}

function isEnginePresetMatchingCurrent(preset) {
  if (!preset || preset.engine !== state.activeEngine) return false;
  const cfg = preset.config || {};
  if (preset.engine === 'comfy') {
    const c = state.settings.comfy;
    return (cfg.workflowId || '') === (c.workflowId || '')
      && (cfg.checkpoint || '') === (c.checkpoint || '')
      && (cfg.baseModelType || 'diffusion') === (c.baseModelType || 'diffusion')
      && Number(cfg.steps || 26) === Number(c.steps || 26)
      && Math.abs(Number(cfg.cfg || 6.5) - Number(c.cfg || 6.5)) < 0.001
      && (cfg.sampler || 'euler_ancestral') === (c.sampler || 'euler_ancestral')
      && (cfg.scheduler || 'normal') === (c.scheduler || 'normal');
  }
  const n = state.settings.nai;
  const modelMatch = (cfg.model || 'nai-diffusion-5-full') === (n.model || 'nai-diffusion-5-full')
    && (cfg.model !== 'custom' || (cfg.customModelId || '') === (n.customModelId || ''));
  return modelMatch
    && Number(cfg.steps || 28) === Number(n.steps || 28)
    && Math.abs(Number(cfg.scale || 5.5) - Number(n.scale || 5.5)) < 0.001
    && (cfg.sampler || 'k_euler_ancestral') === (n.sampler || 'k_euler_ancestral')
    && (cfg.ucPreset || 'heavy') === (n.ucPreset || 'heavy')
    && Boolean(cfg.qualityToggle) === Boolean(n.qualityToggle);
}

function formatEnginePresetSummaryHtml(engine, cfg = {}) {
  if (engine === 'comfy') {
    const wfName = state.workflows.find((w) => w.id === cfg.workflowId)?.name || cfg.workflowName || '未选择工作流';
    const modelName = cfg.checkpoint || '不覆盖工作流自带底模';
    const boundLoraCount = countPresetComfyLoras(cfg);
    const extraLine = cfg.bindExtra
      ? `<div><strong>绑定 LoRA：</strong>${boundLoraCount ? `${boundLoraCount} 个` : '无（切换时清空）'}</div>`
      : '';
    return `
      <div><strong>工作流：</strong>${escapeHtml(wfName)}</div>
      <div><strong>底模：</strong>${escapeHtml(modelName)}</div>
      <div><strong>采样：</strong>${escapeHtml(cfg.sampler || 'euler_ancestral')} / ${escapeHtml(cfg.scheduler || 'normal')} · ${Number(cfg.steps || 26)} 步 · CFG ${Number(cfg.cfg || 6.5)}</div>
      ${extraLine}
    `;
  }
  const ucMap = { heavy: '强力净化', light: '轻度净化', none: '关闭' };
  const extraLine = cfg.bindExtra
    ? `<div><strong>绑定配方：</strong>${escapeHtml(cfg.activeRecipeName || (cfg.activeRecipeId ? '已绑定画风配方' : '不挂载配方'))}</div>`
    : '';
  return `
    <div><strong>模型：</strong>${escapeHtml(formatNaiModelShort(cfg.model, cfg.customModelId))}</div>
    <div><strong>采样：</strong>${escapeHtml(cfg.sampler || 'k_euler_ancestral')} · ${Number(cfg.steps || 28)} 步 · CFG ${Number(cfg.scale || 5.5)}</div>
    <div><strong>质量与净化：</strong>${cfg.qualityToggle ? '官方画质增强' : '关闭画质增强'} · 反向词${ucMap[cfg.ucPreset || 'heavy'] || '强力净化'}</div>
    ${extraLine}
  `;
}

function formatEnginePresetOneLine(engine, cfg = {}) {
  if (engine === 'comfy') {
    const wfName = state.workflows.find((w) => w.id === cfg.workflowId)?.name || cfg.workflowName || '未选择工作流';
    const modelShort = cfg.checkpoint ? cfg.checkpoint.split(/[\\/]/).pop() : '工作流默认底模';
    const base = `${wfName} · ${modelShort} · ${Number(cfg.steps || 26)}步 / CFG ${Number(cfg.cfg || 6.5)} · ${cfg.sampler || 'euler_ancestral'} / ${cfg.scheduler || 'normal'}`;
    return cfg.bindExtra ? `${base} · 含 LoRA(${countPresetComfyLoras(cfg)})` : base;
  }
  const base = `${formatNaiModelShort(cfg.model, cfg.customModelId)} · ${Number(cfg.steps || 28)}步 / CFG ${Number(cfg.scale || 5.5)} · ${cfg.sampler || 'k_euler_ancestral'}`;
  return cfg.bindExtra ? `${base} · 含画风配方` : base;
}

function renderEnginePresetStrip() {
  const strip = $('studio-preset-strip');
  const titleEl = $('studio-preset-title');
  if (!strip) return;
  const engine = state.activeEngine;
  if (titleEl) titleEl.textContent = engine === 'comfy' ? 'ComfyUI 常用方案' : 'NovelAI 常用方案';
  const list = (state.enginePresets || []).filter((p) => p.engine === engine);
  if (!list.length) {
    strip.innerHTML = `<span class="preset-empty-hint">调好下方模型与参数后点「+ 存当前」，即可一键切换</span>`;
    return;
  }
  strip.innerHTML = list.map((p) => {
    const active = isEnginePresetMatchingCurrent(p);
    return `<button type="button" class="preset-pill ${active ? 'active' : ''}" data-preset-id="${escapeHtml(p.id)}" title="${escapeHtml(formatEnginePresetOneLine(engine, p.config))}">
      <span class="preset-pill-name">${escapeHtml(p.name)}</span>
    </button>`;
  }).join('');
  strip.querySelectorAll('[data-preset-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = state.enginePresets.find((p) => p.id === btn.dataset.presetId);
      if (target) applyEnginePreset(target);
    });
  });
}

function clearAllComfyLoras(wfId = state.settings.comfy.workflowId) {
  const c = state.settings.comfy;
  c.selectedLoras = [];
  if (wfId && c.workflowStageOverrides?.[wfId]) {
    Object.values(c.workflowStageOverrides[wfId]).forEach((ov) => {
      if (ov && typeof ov === 'object' && 'loras' in ov) {
        delete ov.loras;
      }
    });
  }
}

function applyEnginePreset(preset) {
  if (!preset || !preset.config) return;
  const cfg = preset.config;
  const warnings = [];
  if (preset.engine === 'comfy') {
    const c = state.settings.comfy;
    let targetWfId = cfg.workflowId && cfg.workflowId !== 'builtin_sdxl' ? cfg.workflowId : '';
    if (targetWfId && !state.workflows.some((w) => w.id === targetWfId)) {
      targetWfId = state.workflows[0]?.id || '';
      warnings.push(targetWfId ? '原工作流已删除，已切换至首个可用工作流' : '原工作流已删除，请重新导入工作流');
    } else if (!targetWfId && state.workflows.length) {
      targetWfId = state.workflows[0].id;
    }
    c.workflowId = targetWfId;
    state.activeComfyStageIdx = 0;
    c.checkpoint = cfg.checkpoint || '';
    c.baseModelType = cfg.baseModelType || 'diffusion';
    c.steps = Math.min(80, Math.max(1, Number(cfg.steps) || 26));
    c.cfg = Math.min(20, Math.max(1, Number(cfg.cfg) || 6.5));
    c.sampler = cfg.sampler || 'euler_ancestral';
    c.scheduler = cfg.scheduler || 'normal';
    clearAllComfyLoras(targetWfId);
    if (cfg.bindExtra) {
      c.selectedLoras = structuredClone(Array.isArray(cfg.selectedLoras) ? cfg.selectedLoras : []);
      if (targetWfId && cfg.stageLoras && typeof cfg.stageLoras === 'object') {
        if (!c.workflowStageOverrides || typeof c.workflowStageOverrides !== 'object') c.workflowStageOverrides = {};
        if (!c.workflowStageOverrides[targetWfId] || typeof c.workflowStageOverrides[targetWfId] !== 'object') {
          c.workflowStageOverrides[targetWfId] = {};
        }
        Object.entries(cfg.stageLoras).forEach(([nodeId, list]) => {
          if (Array.isArray(list) && list.length) {
            c.workflowStageOverrides[targetWfId][nodeId] = {
              ...(c.workflowStageOverrides[targetWfId][nodeId] || {}),
              loras: structuredClone(list),
            };
          }
        });
      }
    }
    persistComfySettings();
    renderComfyStudioPanel();
  } else {
    const n = state.settings.nai;
    n.model = cfg.model || 'nai-diffusion-5-full';
    n.customModelId = cfg.customModelId || '';
    n.steps = Math.min(50, Math.max(1, Number(cfg.steps) || 28));
    n.scale = Math.min(15, Math.max(1, Number(cfg.scale) || 5.5));
    n.sampler = cfg.sampler || 'k_euler_ancestral';
    n.ucPreset = cfg.ucPreset || 'heavy';
    n.qualityToggle = Boolean(cfg.qualityToggle);
    if (cfg.bindExtra) {
      const targetRecId = cfg.activeRecipeId || '';
      if (targetRecId && !state.naiRecipes.some((r) => r.id === targetRecId)) {
        n.activeRecipeId = '';
        warnings.push('原绑定的画风配方已删除');
      } else {
        n.activeRecipeId = targetRecId;
      }
    }
    persistNaiSettings();
    renderNaiStudioPanel();
    updatePromptPreview();
  }
  renderEnginePresetStrip();
  if ($('modal-engine-presets')?.style.display === 'flex') renderEnginePresetsModal();
  const suffix = warnings.length ? `（${warnings.join('，')}）` : '';
  showToast(`已切换方案「${preset.name}」${suffix}`, warnings.length ? 3400 : 2200);
}

function openEnginePresetsModal() {
  renderEnginePresetsModal();
  $('modal-engine-presets').style.display = 'flex';
}

function renderEnginePresetsModal() {
  const engine = state.activeEngine;
  const titleEl = $('modal-engine-presets-title');
  const listEl = $('engine-presets-list');
  if (titleEl) titleEl.textContent = `${getEngineLabel(engine)} 常用方案管理`;
  if (!listEl) return;

  const list = (state.enginePresets || []).filter((p) => p.engine === engine);
  if (!list.length) {
    listEl.innerHTML = `<div class="empty-state">尚未保存 ${getEngineLabel(engine)} 常用方案，点右上角「+ 存当前为方案」即可快速保存当前模型、工作流与采样参数。</div>`;
    return;
  }

  listEl.innerHTML = list.map((p) => {
    const isAct = isEnginePresetMatchingCurrent(p);
    return `<div class="preset-manage-card ${isAct ? 'active' : ''}" data-pid="${escapeHtml(p.id)}">
      <div class="preset-manage-head">
        <div class="preset-manage-name">${escapeHtml(p.name)}</div>
        ${isAct ? '<span class="meta-tag">当前一致</span>' : ''}
      </div>
      <div class="preset-manage-meta">${escapeHtml(formatEnginePresetOneLine(engine, p.config))}</div>
      <div class="preset-manage-actions">
        <button type="button" class="btn-primary sm btn-preset-apply">套用</button>
        <button type="button" class="btn-soft sm btn-preset-overwrite" title="把此刻参数栏的设置覆盖写入该方案">用当前覆写</button>
        <button type="button" class="btn-soft sm btn-preset-edit">编辑</button>
        <button type="button" class="btn-danger-ghost sm btn-preset-del">删除</button>
      </div>
    </div>`;
  }).join('');

  listEl.querySelectorAll('.preset-manage-card').forEach((card) => {
    const id = card.dataset.pid || '';
    const preset = state.enginePresets.find((p) => p.id === id);
    if (!preset) return;
    card.querySelector('.btn-preset-apply')?.addEventListener('click', () => {
      applyEnginePreset(preset);
      $('modal-engine-presets').style.display = 'none';
    });
    card.querySelector('.btn-preset-overwrite')?.addEventListener('click', async () => {
      const bindExtra = Boolean(preset.config?.bindExtra);
      preset.config = captureCurrentEngineConfig(preset.engine, { bindExtra });
      preset.updatedAt = Date.now();
      await persistEnginePresets();
      renderEnginePresetStrip();
      renderEnginePresetsModal();
      showToast(`已用当前参数更新「${preset.name}」`);
    });
    card.querySelector('.btn-preset-edit')?.addEventListener('click', () => openEnginePresetEditor(preset));
    card.querySelector('.btn-preset-del')?.addEventListener('click', async () => {
      state.enginePresets = state.enginePresets.filter((p) => p.id !== id);
      await persistEnginePresets();
      renderEnginePresetStrip();
      renderEnginePresetsModal();
      showToast(`已删除方案「${preset.name}」`);
    });
  });
}

function updatePresetEditorSummary() {
  const box = $('preset-editor-summary');
  if (!box || !state.editingPresetDraft) return;
  const { engine, baseConfig } = state.editingPresetDraft;
  const bindExtra = Boolean($('preset-editor-bind-extra')?.checked);
  let previewCfg;
  if (state.editingPresetId) {
    previewCfg = { ...baseConfig, bindExtra };
    if (bindExtra && !baseConfig.bindExtra) {
      const curSnap = captureCurrentEngineConfig(engine, { bindExtra: true });
      if (engine === 'comfy') {
        previewCfg.selectedLoras = curSnap.selectedLoras;
        previewCfg.stageLoras = curSnap.stageLoras;
      }
      else {
        previewCfg.activeRecipeId = curSnap.activeRecipeId;
        previewCfg.activeRecipeName = curSnap.activeRecipeName;
      }
    }
  } else {
    previewCfg = captureCurrentEngineConfig(engine, { bindExtra });
  }
  box.innerHTML = formatEnginePresetSummaryHtml(engine, previewCfg);
}

function openEnginePresetEditor(preset = null) {
  const engine = preset?.engine || state.activeEngine;
  const bindExtra = Boolean(preset?.config?.bindExtra);
  state.editingPresetId = preset?.id || null;
  state.editingPresetDraft = {
    engine,
    baseConfig: preset ? structuredClone(preset.config) : captureCurrentEngineConfig(engine, { bindExtra: false }),
  };

  if ($('modal-preset-editor-title')) {
    $('modal-preset-editor-title').textContent = preset
      ? `编辑 ${getEngineLabel(engine)} 方案`
      : `保存当前为 ${getEngineLabel(engine)} 方案`;
  }
  if ($('preset-editor-name')) {
    const defaultName = preset?.name || (
      engine === 'comfy'
        ? (state.settings.comfy.checkpoint ? state.settings.comfy.checkpoint.split(/[\\/]/).pop().replace(/\.(safetensors|ckpt|gguf)$/i, '').slice(0, 22) : '')
        : formatNaiModelShort(state.settings.nai.model, state.settings.nai.customModelId)
    );
    $('preset-editor-name').value = defaultName;
  }
  if ($('preset-editor-bind-extra')) $('preset-editor-bind-extra').checked = bindExtra;
  if ($('preset-editor-bind-label')) {
    $('preset-editor-bind-label').textContent = engine === 'comfy'
      ? '同时绑定当前 LoRA 组合'
      : '同时绑定当前画风配方';
  }
  if ($('preset-editor-bind-hint')) {
    $('preset-editor-bind-hint').textContent = engine === 'comfy'
      ? '未勾选时切换方案会自动清空已选 LoRA；勾选后切换方案会自动恢复该方案保存的各阶段 LoRA 组合。'
      : '默认不勾选，切换方案时只切模型和采样参数，保留当前挂载的画风配方。';
  }
  if ($('btn-delete-engine-preset')) $('btn-delete-engine-preset').style.display = preset ? '' : 'none';
  if ($('btn-save-engine-preset')) $('btn-save-engine-preset').textContent = preset ? '保存修改' : '保存方案';
  updatePresetEditorSummary();
  $('modal-engine-preset-editor').style.display = 'flex';
  setTimeout(() => $('preset-editor-name')?.focus(), 40);
}

/* ==================== 画布尺寸模板（通用独立管理） ==================== */
function getCurrentCanvasDimensions() {
  return {
    width: clampCanvasDim(state.settings.nai.width, 832),
    height: clampCanvasDim(state.settings.nai.height, 1216),
  };
}

function renderCanvasSizePresetStrip() {
  const strip = $('studio-size-preset-strip');
  if (!strip) return;
  const list = Array.isArray(state.canvasSizePresets) ? state.canvasSizePresets : [];
  if (!list.length) {
    strip.innerHTML = '';
    return;
  }
  const { width: curW, height: curH } = getCurrentCanvasDimensions();
  strip.innerHTML = list.map((item) => {
    const isAct = Number(item.width) === curW && Number(item.height) === curH;
    const dimText = `${item.width}×${item.height}`;
    const showName = item.name && item.name.trim() && item.name.trim() !== dimText;
    return `<button type="button" class="preset-pill ${isAct ? 'active' : ''}" data-size-preset-id="${escapeHtml(item.id)}" title="${escapeHtml(showName ? `${item.name} (${dimText})` : dimText)}">
      ${showName ? `<span class="preset-pill-name">${escapeHtml(item.name)}</span><span class="preset-pill-sub">${dimText}</span>` : `<span class="preset-pill-name">${dimText}</span>`}
    </button>`;
  }).join('');
  strip.querySelectorAll('[data-size-preset-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = state.canvasSizePresets.find((x) => x.id === btn.dataset.sizePresetId);
      if (!target) return;
      setCanvasSize(target.width, target.height, { persist: true, syncInputs: true });
      showToast(`已切换画布尺寸：${target.name ? `${target.name} ` : ''}${target.width}×${target.height}`, 1800);
    });
  });
}

function openCanvasSizePresetsModal() {
  syncCanvasSizeFromInputs({ persist: false });
  const { width, height } = getCurrentCanvasDimensions();
  if ($('size-preset-name-input')) $('size-preset-name-input').value = '';
  if ($('size-preset-w-input')) $('size-preset-w-input').value = String(width);
  if ($('size-preset-h-input')) $('size-preset-h-input').value = String(height);
  renderCanvasSizePresetsModal();
  $('modal-size-presets').style.display = 'flex';
}

function renderCanvasSizePresetsModal() {
  const listEl = $('size-presets-list');
  if (!listEl) return;
  const list = Array.isArray(state.canvasSizePresets) ? state.canvasSizePresets : [];
  if (!list.length) {
    listEl.innerHTML = '<div class="empty-state">还没有保存画布尺寸模板，可在上方填好宽高直接添加（NAI 与 ComfyUI 通用）。</div>';
    return;
  }
  const { width: curW, height: curH } = getCurrentCanvasDimensions();
  listEl.innerHTML = list.map((item) => {
    const isAct = Number(item.width) === curW && Number(item.height) === curH;
    const ratioHint = formatCanvasSizeHint(item.width, item.height);
    const title = item.name?.trim() || `${item.width}×${item.height}`;
    return `<div class="size-manage-row ${isAct ? 'active' : ''}" data-spid="${escapeHtml(item.id)}">
      <div class="size-manage-info">
        <div class="size-manage-title">${escapeHtml(title)}</div>
        <div class="size-manage-dim">${item.width} × ${item.height} · ${escapeHtml(ratioHint)}</div>
      </div>
      <div class="head-inline-actions">
        <button type="button" class="btn-primary sm btn-size-preset-apply">套用</button>
        <button type="button" class="btn-danger-ghost sm btn-size-preset-del">删除</button>
      </div>
    </div>`;
  }).join('');

  listEl.querySelectorAll('.size-manage-row').forEach((row) => {
    const id = row.dataset.spid || '';
    const item = state.canvasSizePresets.find((x) => x.id === id);
    if (!item) return;
    row.querySelector('.btn-size-preset-apply')?.addEventListener('click', () => {
      setCanvasSize(item.width, item.height, { persist: true, syncInputs: true });
      $('modal-size-presets').style.display = 'none';
      showToast(`已切换画布尺寸：${item.width}×${item.height}`);
    });
    row.querySelector('.btn-size-preset-del')?.addEventListener('click', async () => {
      state.canvasSizePresets = state.canvasSizePresets.filter((x) => x.id !== id);
      await persistCanvasSizePresets();
      renderCanvasSizePresetStrip();
      renderCanvasSizePresetsModal();
      showToast('已删除该尺寸模板');
    });
  });
}

async function addCanvasSizePreset({ name = '', width, height } = {}) {
  const w = clampCanvasDim(width, 832);
  const h = clampCanvasDim(height, 1216);
  const cleanName = String(name || '').trim() || formatCanvasSizeHint(w, h).split('·')[0].trim();
  const duplicate = state.canvasSizePresets.find((x) => Number(x.width) === w && Number(x.height) === h);
  if (duplicate) {
    if (String(name || '').trim()) {
      duplicate.name = cleanName;
      duplicate.updatedAt = Date.now();
      await persistCanvasSizePresets();
      renderCanvasSizePresetStrip();
      if ($('modal-size-presets')?.style.display === 'flex') renderCanvasSizePresetsModal();
      showToast(`已更新尺寸模板「${cleanName}」(${w}×${h})`);
    } else {
      showToast(`尺寸模板 ${w}×${h} 已存在`);
    }
    return duplicate;
  }
  const item = {
    id: `sz_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
    name: cleanName,
    width: w,
    height: h,
    createdAt: Date.now(),
  };
  state.canvasSizePresets.push(item);
  await persistCanvasSizePresets();
  renderCanvasSizePresetStrip();
  if ($('modal-size-presets')?.style.display === 'flex') renderCanvasSizePresetsModal();
  showToast(`已保存尺寸模板：${cleanName} (${w}×${h})`);
  return item;
}

function persistNaiSettings() {
  return db.setSetting('nai', state.settings.nai).catch(() => {});
}

function persistNaiRecipes() {
  return db.setSetting('nai_recipes', state.naiRecipes).catch(() => {});
}

function setActiveNaiRecipe(recipeId, { silent = false } = {}) {
  const nextId = String(recipeId || '');
  state.settings.nai.activeRecipeId = nextId;
  persistNaiSettings();
  renderNaiRecipeStudioBox();
  if ($('modal-nai-recipe-list')?.style.display === 'flex') {
    renderNaiRecipeListModal();
  }
  updatePromptPreview();
  if (!silent) {
    if (nextId) {
      const target = state.naiRecipes.find((r) => r.id === nextId);
      if (target) showToast(`已挂载配方「${target.name}」`);
    } else {
      showToast('已取消挂载画风配方');
    }
  }
}

function renderNaiRecipeCoverPreview() {
  const box = $('nai-recipe-cover-preview');
  const clearBtn = $('btn-clear-nai-recipe-cover');
  if (box) {
    box.innerHTML = state.editingNaiRecipeCoverDataUrl
      ? `<img src="${state.editingNaiRecipeCoverDataUrl}" alt="参考封面" />`
      : '<span>参考封面</span>';
  }
  if (clearBtn) {
    clearBtn.style.display = state.editingNaiRecipeCoverDataUrl ? '' : 'none';
  }
}

function renderNaiRecipeStudioBox() {
  const box = $('studio-nai-recipe-box');
  const countEl = $('studio-nai-recipe-count');
  if (!box) return;
  const recipes = Array.isArray(state.naiRecipes) ? state.naiRecipes : [];
  const active = getSelectedNaiRecipe();

  if (countEl) {
    countEl.textContent = active
      ? `已挂载 · 共 ${recipes.length} 套`
      : (recipes.length ? `${recipes.length} 套配方` : '未挂载');
  }

  if (!recipes.length) {
    box.innerHTML = '<div class="hint-text">暂未创建画风配方，点「+ 新建配方」保存常用画师串与正/负面方案</div>';
    return;
  }

  const parts = [];
  if (active) {
    const thumbHtml = active.coverDataUrl
      ? `<img src="${active.coverDataUrl}" alt="${escapeHtml(active.name)}" />`
      : escapeHtml((active.name || '配').slice(0, 1));
    const subText = active.artistTags?.trim() || active.positivePrompt?.trim() || active.negativePrompt?.trim() || '未填写提示词';
    parts.push(`
      <div class="nai-active-recipe-card">
        <div class="nai-active-recipe-thumb">${thumbHtml}</div>
        <div class="nai-active-recipe-info">
          <div class="nai-active-recipe-name">${escapeHtml(active.name)}</div>
          <div class="nai-active-recipe-sub">${escapeHtml(subText)}</div>
        </div>
        <div class="nai-active-recipe-actions">
          <button type="button" class="nai-recipe-mini-btn" id="btn-studio-edit-nai-recipe">编辑</button>
          <button type="button" class="nai-recipe-mini-btn" id="btn-studio-clear-nai-recipe" title="取消挂载">✕</button>
        </div>
      </div>
    `);
  }

  const chipsHtml = recipes.slice(0, 12).map((r) => {
    const isAct = active && active.id === r.id;
    const avatar = r.coverDataUrl
      ? `<img class="nai-recipe-chip-avatar" src="${r.coverDataUrl}" alt="" />`
      : '';
    return `<button type="button" class="nai-recipe-chip ${isAct ? 'active' : ''}" data-nai-recipe-id="${escapeHtml(r.id)}" title="${escapeHtml(r.name)}">${avatar}<span>${escapeHtml(r.name)}</span></button>`;
  }).join('');
  parts.push(`<div class="nai-recipe-quick-strip no-bar">${chipsHtml}</div>`);

  box.innerHTML = parts.join('');
  $('btn-studio-edit-nai-recipe')?.addEventListener('click', () => {
    if (active) openNaiRecipeEditor(active);
  });
  $('btn-studio-clear-nai-recipe')?.addEventListener('click', () => setActiveNaiRecipe(''));
  box.querySelectorAll('[data-nai-recipe-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.naiRecipeId || '';
      setActiveNaiRecipe(active && active.id === id ? '' : id);
    });
  });
}

function openNaiRecipeListModal() {
  if ($('nai-recipe-search-input')) $('nai-recipe-search-input').value = '';
  renderNaiRecipeListModal();
  $('modal-nai-recipe-list').style.display = 'flex';
}

function renderNaiRecipeListModal() {
  const grid = $('nai-recipe-list-grid');
  const statusEl = $('nai-recipe-list-status');
  const clearBtn = $('btn-nai-recipe-clear-active');
  if (!grid) return;

  const query = ($('nai-recipe-search-input')?.value || '').trim().toLowerCase();
  const activeId = state.settings.nai?.activeRecipeId || '';
  if (clearBtn) clearBtn.style.display = activeId ? '' : 'none';

  const all = Array.isArray(state.naiRecipes) ? state.naiRecipes : [];
  const list = query
    ? all.filter((r) =>
        (r.name || '').toLowerCase().includes(query)
        || (r.artistTags || '').toLowerCase().includes(query)
        || (r.positivePrompt || '').toLowerCase().includes(query)
        || (r.negativePrompt || '').toLowerCase().includes(query))
    : all;

  if (statusEl) {
    statusEl.textContent = all.length
      ? `共 ${all.length} 套配方${query ? `（筛选出 ${list.length} 套）` : ''} · 挂载后自动将「画师串 + 正面方案」拼在画面词前面`
      : '尚未创建任何画风配方，可点右上角「+ 新建」添加，或先去 naitag 挑选画师串';
  }

  if (!list.length) {
    grid.innerHTML = `<div class="empty-state">${all.length ? '没有匹配当前搜索词的配方' : '还没有保存 NAI 画风配方，点右上角「+ 新建」创建你的第一套画师串配方吧'}</div>`;
    return;
  }

  grid.innerHTML = list.map((r) => {
    const isAct = r.id === activeId;
    const thumbHtml = r.coverDataUrl
      ? `<img src="${r.coverDataUrl}" alt="${escapeHtml(r.name)}" loading="lazy" />`
      : '<div class="lm-card-placeholder">无封面</div>';
    const snippets = [];
    if (r.artistTags?.trim()) {
      snippets.push(`<div class="nai-recipe-snippet"><strong>画师串：</strong>${escapeHtml(r.artistTags.trim())}</div>`);
    }
    if (r.positivePrompt?.trim()) {
      snippets.push(`<div class="nai-recipe-snippet"><strong>正面：</strong>${escapeHtml(r.positivePrompt.trim())}</div>`);
    }
    if (r.negativePrompt?.trim()) {
      snippets.push(`<div class="nai-recipe-snippet"><strong>负面：</strong>${escapeHtml(r.negativePrompt.trim())}</div>`);
    }
    return `<div class="recipe-card nai-recipe-card ${isAct ? 'active' : ''}" data-nrid="${escapeHtml(r.id)}">
      <div class="recipe-thumb">${thumbHtml}</div>
      <div class="recipe-info">
        <div class="recipe-title-row">
          <div class="recipe-title">${escapeHtml(r.name)}</div>
          ${isAct ? '<span class="meta-tag">使用中</span>' : ''}
        </div>
        ${snippets.join('') || '<div class="hint-text">尚未填写提示词内容</div>'}
        <div class="recipe-actions">
          <button type="button" class="${isAct ? 'btn-soft' : 'btn-primary'} sm btn-nai-recipe-toggle">${isAct ? '取消挂载' : '挂载使用'}</button>
          <button type="button" class="btn-soft sm btn-nai-recipe-edit">编辑</button>
          <button type="button" class="btn-soft sm btn-nai-recipe-copy">复制词</button>
        </div>
      </div>
    </div>`;
  }).join('');

  grid.querySelectorAll('.nai-recipe-card').forEach((card) => {
    const id = card.dataset.nrid || '';
    const recipe = state.naiRecipes.find((r) => r.id === id);
    if (!recipe) return;
    card.querySelector('.btn-nai-recipe-toggle')?.addEventListener('click', () => {
      const nextId = state.settings.nai.activeRecipeId === id ? '' : id;
      setActiveNaiRecipe(nextId);
      if (nextId) $('modal-nai-recipe-list').style.display = 'none';
    });
    card.querySelector('.btn-nai-recipe-edit')?.addEventListener('click', () => openNaiRecipeEditor(recipe));
    card.querySelector('.btn-nai-recipe-copy')?.addEventListener('click', () => {
      const merged = [recipe.artistTags?.trim(), recipe.positivePrompt?.trim()].filter(Boolean).join(', ');
      if (!merged) {
        showToast('该配方还没有可复制的画师串或正面词');
        return;
      }
      copyTextToClipboard(merged, `已复制「${recipe.name}」正向配方词`);
    });
  });
}

function openNaiRecipeEditor(recipe = null) {
  state.editingNaiRecipeId = recipe?.id || null;
  state.editingNaiRecipeCoverDataUrl = recipe?.coverDataUrl || '';
  if ($('modal-nai-recipe-title')) {
    $('modal-nai-recipe-title').textContent = recipe ? '编辑 NAI 画风配方' : '新建 NAI 画风配方';
  }
  if ($('nai-recipe-name')) $('nai-recipe-name').value = recipe?.name || '';
  if ($('nai-recipe-artist')) $('nai-recipe-artist').value = recipe?.artistTags || '';
  if ($('nai-recipe-positive')) $('nai-recipe-positive').value = recipe?.positivePrompt || '';
  if ($('nai-recipe-negative')) $('nai-recipe-negative').value = recipe?.negativePrompt || '';
  if ($('input-nai-recipe-cover')) $('input-nai-recipe-cover').value = '';
  if ($('btn-delete-nai-recipe')) $('btn-delete-nai-recipe').style.display = recipe ? '' : 'none';
  if ($('btn-save-nai-recipe')) $('btn-save-nai-recipe').textContent = recipe ? '保存修改' : '保存并挂载';
  renderNaiRecipeCoverPreview();
  $('modal-nai-recipe-editor').style.display = 'flex';
}

function openAppGalleryImagePicker({ title = '从 APP 画册选择图片', onPick }) {
  const grid = $('oc-gal-pick-grid');
  if (!grid) return;
  if ($('modal-oc-gal-title')) $('modal-oc-gal-title').textContent = title;
  if (!state.gallery.length) {
    grid.innerHTML = '<div class="empty-state" style="grid-column:1/-1;padding:36px 12px;">APP 画册里还没有收藏的作品，先去创作页生成并收藏一张吧。</div>';
  } else {
    grid.innerHTML = state.gallery.map((item, idx) => `
      <button type="button" class="oc-gal-pick-item" data-oc-gal-idx="${idx}" title="点击选择">
        <img src="${item.imageDataUrl}" alt="画册作品" loading="lazy" />
      </button>`).join('');
    grid.querySelectorAll('[data-oc-gal-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const picked = state.gallery[Number(btn.dataset.ocGalIdx)];
        if (!picked?.imageDataUrl) return;
        $('modal-oc-gallery-picker').style.display = 'none';
        onPick?.(picked.imageDataUrl);
      });
    });
  }
  $('modal-oc-gallery-picker').style.display = 'flex';
}

function renderNaiStudioPanel() {
  const n = state.settings.nai;
  const modelSel = $('studio-nai-model');
  const customInput = $('studio-nai-custom-model');
  const curModel = n.model || 'nai-diffusion-5-full';
  if (modelSel) {
    const knownVals = Array.from(modelSel.options).map((o) => o.value);
    if (knownVals.includes(curModel)) {
      modelSel.value = curModel;
    } else {
      modelSel.value = 'custom';
      if (!n.customModelId) n.customModelId = curModel;
    }
  }
  if (customInput) {
    const isCustom = modelSel ? modelSel.value === 'custom' : curModel === 'custom';
    customInput.style.display = isCustom ? '' : 'none';
    customInput.value = n.customModelId || '';
  }
  if ($('studio-nai-steps')) $('studio-nai-steps').value = n.steps ?? 28;
  if ($('studio-nai-scale')) $('studio-nai-scale').value = n.scale ?? 5.5;
  if ($('studio-nai-sampler')) $('studio-nai-sampler').value = n.sampler || 'k_euler_ancestral';
  if ($('studio-nai-uc')) $('studio-nai-uc').value = n.ucPreset || 'heavy';
  if ($('studio-nai-quality')) $('studio-nai-quality').checked = Boolean(n.qualityToggle);
  renderNaiRecipeStudioBox();
}

function persistComfySettings() {
  return db.setSetting('comfy', state.settings.comfy).catch(() => {});
}

function encodeComfyModelValue(type, name) { return name ? `${type || 'diffusion'}::${name}` : ''; }

function decodeComfyModelValue(val) {
  const raw = String(val || '');
  if (raw.includes('::')) {
    const idx = raw.indexOf('::');
    return { type: raw.slice(0, idx) || 'diffusion', name: raw.slice(idx + 2) };
  }
  return { type: state.settings.comfy.baseModelType || 'diffusion', name: raw };
}

function populateComfyModelSelect(sel, opts = {}) {
  if (!sel) return;
  const c = state.settings.comfy;
  const diffs = Array.isArray(c.cachedDiffusionModels) ? c.cachedDiffusionModels : [];
  const ckpts = Array.isArray(c.cachedCheckpoints) ? c.cachedCheckpoints : [];
  const curName = opts.curName !== undefined ? opts.curName : (c.checkpoint || '');
  const curType = opts.curType || c.baseModelType || 'diffusion';
  const curVal = curName ? encodeComfyModelValue(curType, curName) : '';
  const defaultLabel = opts.defaultLabel || '不覆盖工作流自带底模';
  const parts = [];
  if (!diffs.length && !ckpts.length) {
    parts.push(`<option value="">${escapeHtml(opts.defaultLabel || '点「同步电脑」自动拉取 Anima / Krea2 / Moss 等底模')}</option>`);
    if (curName) parts.push(`<option value="${escapeHtml(curVal)}">${escapeHtml(curName)}</option>`);
  } else {
    parts.push(`<option value="">${escapeHtml(defaultLabel)}</option>`);
    if (diffs.length) parts.push('<optgroup label="扩散模型 (Anima / Krea2 / Moss / UNET)">' + diffs.map((m) => `<option value="${escapeHtml(encodeComfyModelValue('diffusion', m))}">${escapeHtml(m)}</option>`).join('') + '</optgroup>');
    if (ckpts.length) parts.push('<optgroup label="传统底模 (Checkpoint)">' + ckpts.map((m) => `<option value="${escapeHtml(encodeComfyModelValue('checkpoint', m))}">${escapeHtml(m)}</option>`).join('') + '</optgroup>');
    if (curName && !diffs.includes(curName) && !ckpts.includes(curName)) parts.unshift(`<option value="${escapeHtml(curVal)}">当前：${escapeHtml(curName)}</option>`);
  }
  sel.innerHTML = parts.join('');
  sel.value = [...sel.options].some((o) => o.value === curVal) ? curVal : sel.options[0]?.value || '';
}

function getComfyWorkflowTopologyInfo() {
  const wf = getActiveComfyWorkflow();
  const stages = getActiveComfyWorkflowStages();
  const distinctModels = new Set(stages.map((s) => s.modelNodeId).filter(Boolean));
  const distinctLoras = new Set(stages.map((s) => s.loraNodeId).filter(Boolean));
  if (state.activeComfyStageIdx >= stages.length) state.activeComfyStageIdx = 0;
  const activeStage = stages[state.activeComfyStageIdx] || null;
  return {
    wf,
    stages,
    isMulti: stages.length > 1,
    isMultiModel: distinctModels.size > 1,
    isMultiLora: distinctLoras.size > 1,
    activeStage,
  };
}

function getActiveLoraList() {
  const c = state.settings.comfy;
  const topo = getComfyWorkflowTopologyInfo();
  if (topo.isMultiLora && topo.wf && topo.activeStage) {
    const ov = c.workflowStageOverrides?.[topo.wf.id]?.[topo.activeStage.nodeId];
    return Array.isArray(ov?.loras) ? ov.loras : [];
  }
  return Array.isArray(c.selectedLoras) ? c.selectedLoras : [];
}

function setActiveLoraList(nextList) {
  const c = state.settings.comfy;
  const topo = getComfyWorkflowTopologyInfo();
  if (topo.isMultiLora && topo.wf && topo.activeStage) {
    if (!c.workflowStageOverrides || typeof c.workflowStageOverrides !== 'object') c.workflowStageOverrides = {};
    if (!c.workflowStageOverrides[topo.wf.id]) c.workflowStageOverrides[topo.wf.id] = {};
    c.workflowStageOverrides[topo.wf.id][topo.activeStage.nodeId] = {
      ...(c.workflowStageOverrides[topo.wf.id][topo.activeStage.nodeId] || {}),
      loras: nextList,
      lorasEdited: nextList.length > 0,
    };
    return;
  }
  c.selectedLoras = nextList;
}

function populateComfySamplerSelects() {
  const c = state.settings.comfy;
  const samplers = c.cachedSamplers?.length ? c.cachedSamplers : ['euler', 'euler_ancestral', 'dpmpp_2m', 'dpmpp_2m_sde', 'dpmpp_sde', 'res_multistep', 'uni_pc'];
  const schedulers = c.cachedSchedulers?.length ? c.cachedSchedulers : ['normal', 'karras', 'exponential', 'sgm_uniform', 'simple', 'beta'];
  const sHtml = samplers.map((x) => `<option value="${escapeHtml(x)}">${escapeHtml(x)}</option>`).join('');
  const scHtml = schedulers.map((x) => `<option value="${escapeHtml(x)}">${escapeHtml(x)}</option>`).join('');
  for (const id of ['studio-comfy-sampler', 'set-comfy-sampler']) { const el = $(id); if (el) { el.innerHTML = sHtml; el.value = samplers.includes(c.sampler) ? c.sampler : samplers[0]; } }
  for (const id of ['studio-comfy-scheduler', 'set-comfy-scheduler']) { const el = $(id); if (el) { el.innerHTML = scHtml; el.value = schedulers.includes(c.scheduler) ? c.scheduler : schedulers[0]; } }
}

function renderStudioLoraList() {
  const listEl = $('studio-lora-list');
  const countEl = $('studio-lora-count');
  const stageTabsEl = $('studio-lora-stage-tabs');
  if (!listEl) return;
  const topo = getComfyWorkflowTopologyInfo();
  const c = state.settings.comfy;

  if (stageTabsEl) {
    if (topo.isMultiLora) {
      stageTabsEl.style.display = 'flex';
      stageTabsEl.innerHTML = topo.stages.map((st, idx) => {
        if (!st.loraNodeId) return '';
        const stLoras = c.workflowStageOverrides?.[topo.wf?.id]?.[st.nodeId]?.loras || [];
        const cnt = stLoras.filter((l) => l && l.enabled !== false).length;
        const badge = cnt > 0 ? ` (${cnt})` : '';
        return `<button type="button" class="comfy-stage-tab ${idx === state.activeComfyStageIdx ? 'active' : ''}" data-lora-stage-idx="${idx}">${escapeHtml(st.label)}${escapeHtml(badge)}</button>`;
      }).join('');
      stageTabsEl.querySelectorAll('[data-lora-stage-idx]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.activeComfyStageIdx = Number(btn.dataset.loraStageIdx) || 0;
          renderComfyStageControls();
          renderStudioLoraList();
        });
      });
    } else {
      stageTabsEl.style.display = 'none';
      stageTabsEl.innerHTML = '';
    }
  }

  const loras = getActiveLoraList();
  const activeCnt = loras.filter((l) => l.enabled !== false).length;
  if (countEl) {
    countEl.textContent = loras.length > 0 ? `${activeCnt} / ${loras.length}` : '0 个';
    countEl.classList.toggle('zero', activeCnt === 0);
  }
  const batchBar = $('studio-lora-batch-bar');
  if (batchBar) batchBar.style.display = loras.length > 0 ? 'flex' : 'none';
  const miniChk = $('studio-lora-mini-check');
  const toggleAllText = $('studio-lora-toggle-all-text');
  const allOn = loras.length > 0 && activeCnt === loras.length;
  const someOn = activeCnt > 0 && activeCnt < loras.length;
  if (miniChk) {
    miniChk.className = 'lora-mini-check' + (allOn ? ' all' : someOn ? ' partial' : '');
    miniChk.innerHTML = allOn
      ? '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>'
      : someOn
        ? '<svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round"><line x1="5" y1="12" x2="19" y2="12"></line></svg>'
        : '';
  }
  if (toggleAllText) toggleAllText.textContent = allOn ? '全部取消' : '全部勾选';
  if (!loras.length) {
    listEl.innerHTML = topo.isMultiLora && topo.activeStage
      ? `<div class="hint-text">尚未为「${escapeHtml(topo.activeStage.label)}」单独指定 LoRA，留空将沿用工作流原有配置</div>`
      : '<div class="hint-text">尚未添加 LoRA，可点上方挑选或直接从 LoRA Manager 导入整套配方</div>';
    return;
  }
  listEl.innerHTML = loras.map((l, idx) => {
    const enabled = l.enabled !== false;
    const val = Number(l.strength ?? 0.8);
    const triggers = Array.isArray(l.triggerWords) ? l.triggerWords.slice(0, 4) : [];
    return `<div class="lora-stack-item ${enabled ? '' : 'disabled'}" data-lora-idx="${idx}">
      <div class="lora-stack-top">
        <input type="checkbox" class="lora-enable-chk" ${enabled ? 'checked' : ''} />
        <button type="button" class="lora-stack-name" title="点击预览：${escapeHtml(l.name || l.fileName)}">${escapeHtml(l.name || l.fileName)}</button>
        <div class="lora-weight-ctrl">
          <button type="button" class="lora-weight-step" data-delta="-0.05" title="减少权重" aria-label="减少权重">−</button>
          <input type="number" inputmode="decimal" class="lora-weight-input" min="-2" max="3" step="0.05" value="${val.toFixed(2)}" aria-label="LoRA 权重" />
          <button type="button" class="lora-weight-step" data-delta="0.05" title="增加权重" aria-label="增加权重">+</button>
        </div>
        <button type="button" class="lora-stack-rm" title="移除">✕</button>
      </div>
      ${triggers.length ? '<div class="lora-trigger-row">' + triggers.map((tw) => `<button class="lora-trigger-chip" data-tw="${escapeHtml(tw)}">+ ${escapeHtml(tw)}</button>`).join('') + '</div>' : ''}
    </div>`;
  }).join('');
  listEl.querySelectorAll('.lora-stack-item').forEach((row) => {
    const idx = Number(row.dataset.loraIdx);
    const weightInput = row.querySelector('.lora-weight-input');
    const applyWeight = (rawVal, { formatInput = false, persist = false } = {}) => {
      const parsed = Number(rawVal);
      const nextList = [...getActiveLoraList()];
      const cur = nextList[idx];
      if (!cur) return;
      if (!Number.isFinite(parsed)) {
        if (formatInput && weightInput) weightInput.value = Number(cur.strength ?? 0.8).toFixed(2);
        return;
      }
      const clamped = Math.round(Math.max(-2, Math.min(3, parsed)) * 100) / 100;
      cur.strength = clamped;
      cur.clipStrength = clamped;
      setActiveLoraList(nextList);
      if (formatInput && weightInput) weightInput.value = clamped.toFixed(2);
      updateLoraPreviewPopoverWeight(idx, clamped);
      if (persist) persistComfySettings();
    };
    row.querySelector('.lora-enable-chk')?.addEventListener('change', (e) => {
      const next = [...getActiveLoraList()];
      if (next[idx]) next[idx].enabled = e.target.checked;
      setActiveLoraList(next);
      persistComfySettings();
      renderStudioLoraList();
    });
    weightInput?.addEventListener('focus', () => {
      weightInput.select();
    });
    weightInput?.addEventListener('input', (e) => {
      const raw = String(e.target.value || '').trim();
      if (raw === '' || raw === '-' || raw === '.' || raw === '-.') return;
      applyWeight(raw, { formatInput: false, persist: false });
    });
    weightInput?.addEventListener('change', (e) => {
      applyWeight(e.target.value, { formatInput: true, persist: true });
    });
    weightInput?.addEventListener('blur', (e) => {
      applyWeight(e.target.value, { formatInput: true, persist: true });
    });
    row.querySelectorAll('.lora-weight-step').forEach((stepBtn) => {
      stepBtn.addEventListener('click', () => {
        const delta = Number(stepBtn.dataset.delta || 0);
        const curList = getActiveLoraList();
        const base = Number(curList[idx]?.strength ?? 0.8);
        applyWeight(base + delta, { formatInput: true, persist: true });
      });
    });
    row.querySelector('.lora-stack-name')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const curList = getActiveLoraList();
      const targetLora = curList[idx];
      if (!targetLora) return;
      openLoraPreviewPopover(targetLora, idx, e.currentTarget);
    });
    row.querySelector('.lora-stack-rm')?.addEventListener('click', () => {
      closeLoraPreviewPopover();
      const next = [...getActiveLoraList()];
      next.splice(idx, 1);
      setActiveLoraList(next);
      persistComfySettings();
      renderStudioLoraList();
    });
    row.querySelectorAll('.lora-trigger-chip').forEach((chip) => chip.addEventListener('click', () => {
      const tw = chip.dataset.tw || '';
      const extra = $('input-extra-tags');
      const cur = extra.value.trim();
      if (!cur.toLowerCase().includes(tw.toLowerCase())) { extra.value = cur ? `${cur}, ${tw}` : tw; updatePromptPreview(); showToast(`已将触发词「${tw}」加入补充描述`); }
      else showToast('该触发词已在补充描述中');
    }));
  });
}

const loraPreviewPopoverState = {
  el: null,
  activeKey: '',
  activeIdx: -1,
  anchorEl: null,
  lookupToken: 0,
  globalBound: false,
};

function closeLoraPreviewPopover() {
  loraPreviewPopoverState.lookupToken += 1;
  loraPreviewPopoverState.activeKey = '';
  loraPreviewPopoverState.activeIdx = -1;
  loraPreviewPopoverState.anchorEl = null;
  document.querySelectorAll('.lora-stack-name.preview-active').forEach((el) => {
    el.classList.remove('preview-active');
  });
  if (loraPreviewPopoverState.el) {
    loraPreviewPopoverState.el.classList.remove('open');
    loraPreviewPopoverState.el.style.display = 'none';
  }
}

function updateLoraPreviewPopoverWeight(idx, weightVal) {
  if (loraPreviewPopoverState.activeIdx !== idx || !loraPreviewPopoverState.el) return;
  const wEl = loraPreviewPopoverState.el.querySelector('.lora-preview-weight');
  if (wEl) wEl.textContent = `权重 ${Number(weightVal ?? 0.8).toFixed(2)}`;
}

function positionLoraPreviewPopover(popEl, anchorEl) {
  if (!popEl || !anchorEl || !document.body.contains(anchorEl)) return;
  const rowEl = anchorEl.closest('.lora-stack-item') || anchorEl;
  const inspectorEl = anchorEl.closest('.d-inspector');
  const rowRect = rowEl.getBoundingClientRect();
  const insRect = inspectorEl ? inspectorEl.getBoundingClientRect() : rowRect;
  const popW = popEl.offsetWidth || 224;
  const popH = popEl.offsetHeight || 292;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const margin = 12;

  let left;
  let top;
  const spaceLeft = insRect.left - margin;
  if (spaceLeft >= popW + 10) {
    left = Math.max(margin, insRect.left - popW - 10);
    top = Math.min(Math.max(margin, rowRect.top - 12), Math.max(margin, vh - popH - margin));
  } else {
    left = Math.min(Math.max(margin, rowRect.left + (rowRect.width - popW) / 2), Math.max(margin, vw - popW - margin));
    const spaceAbove = rowRect.top - margin;
    const spaceBelow = vh - rowRect.bottom - margin;
    if (spaceAbove >= popH + 8 || spaceAbove >= spaceBelow) {
      top = Math.max(margin, rowRect.top - popH - 8);
    } else {
      top = Math.min(Math.max(margin, vh - popH - margin), rowRect.bottom + 8);
    }
  }
  popEl.style.left = `${Math.round(left)}px`;
  popEl.style.top = `${Math.round(top)}px`;
}

function ensureLoraPreviewPopoverEl() {
  if (!loraPreviewPopoverState.el) {
    const el = document.createElement('div');
    el.id = 'lora-preview-popover';
    el.className = 'lora-preview-popover';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'LoRA 预览图');
    el.style.display = 'none';
    document.body.appendChild(el);
    loraPreviewPopoverState.el = el;
  }
  if (!loraPreviewPopoverState.globalBound) {
    loraPreviewPopoverState.globalBound = true;
    document.addEventListener('pointerdown', (e) => {
      const pop = loraPreviewPopoverState.el;
      if (!pop || !pop.classList.contains('open')) return;
      const t = e.target;
      if (pop.contains(t)) return;
      if (t.closest && (t.closest('.lora-stack-name') || t.closest('.lora-weight-ctrl'))) return;
      closeLoraPreviewPopover();
    }, true);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && loraPreviewPopoverState.el?.classList.contains('open')) {
        closeLoraPreviewPopover();
      }
    });
    window.addEventListener('resize', () => {
      if (loraPreviewPopoverState.el?.classList.contains('open') && loraPreviewPopoverState.anchorEl) {
        positionLoraPreviewPopover(loraPreviewPopoverState.el, loraPreviewPopoverState.anchorEl);
      }
    });
  }
  return loraPreviewPopoverState.el;
}

function findLoraPreviewInCatalog(lora) {
  const catalog = Array.isArray(state.loraCatalog) ? state.loraCatalog : [];
  if (!catalog.length || !lora) return null;
  const targets = new Set([lora.fileName, lora.rawFileName, lora.name].filter(Boolean).map((s) => String(s).toLowerCase()));
  return catalog.find((it) => {
    const keys = [it.fileName, it.rawFileName, it.name].filter(Boolean).map((s) => String(s).toLowerCase());
    return keys.some((k) => targets.has(k));
  }) || null;
}

function renderLoraPreviewPopoverBody(popEl, lora, { searching = false } = {}) {
  const title = lora.name || lora.fileName || '未命名 LoRA';
  const weightText = `权重 ${Number(lora.strength ?? 0.8).toFixed(2)}`;
  const mediaHtml = searching
    ? '<div class="lm-card-placeholder">查找预览图中...</div>'
    : buildComfyPreviewHtml(lora.previewUrl, title, '暂无预览图', lora.previewFallbacks || []);
  popEl.innerHTML = `
    <div class="lora-preview-media-box">
      ${mediaHtml}
      ${lora.baseModel ? `<span class="lora-preview-base">${escapeHtml(lora.baseModel)}</span>` : ''}
      <button type="button" class="lora-preview-close" title="关闭预览" aria-label="关闭预览">✕</button>
    </div>
    <div class="lora-preview-info">
      <div class="lora-preview-title" title="${escapeHtml(title)}">${escapeHtml(title)}</div>
      <div class="lora-preview-meta">
        <span class="lora-preview-weight">${escapeHtml(weightText)}</span>
      </div>
    </div>
  `;
  popEl.querySelector('.lora-preview-close')?.addEventListener('click', (e) => {
    e.stopPropagation();
    closeLoraPreviewPopover();
  });
  if (!searching) {
    hydrateComfyPreviews(popEl);
  }
}

async function openLoraPreviewPopover(lora, idx, anchorEl) {
  if (!lora || !anchorEl) return;
  const key = `${idx}:${String(lora.fileName || lora.name || '').toLowerCase()}`;
  if (loraPreviewPopoverState.activeKey === key && loraPreviewPopoverState.el?.classList.contains('open')) {
    closeLoraPreviewPopover();
    return;
  }

  document.querySelectorAll('.lora-stack-name.preview-active').forEach((el) => el.classList.remove('preview-active'));
  anchorEl.classList.add('preview-active');

  const popEl = ensureLoraPreviewPopoverEl();
  const token = ++loraPreviewPopoverState.lookupToken;
  loraPreviewPopoverState.activeKey = key;
  loraPreviewPopoverState.activeIdx = idx;
  loraPreviewPopoverState.anchorEl = anchorEl;

  if (!lora.previewUrl) {
    const cachedHit = findLoraPreviewInCatalog(lora);
    if (cachedHit?.previewUrl) {
      lora.previewUrl = cachedHit.previewUrl;
      lora.previewFallbacks = Array.isArray(cachedHit.previewFallbacks) ? cachedHit.previewFallbacks : [];
      if (!lora.baseModel && cachedHit.baseModel) lora.baseModel = cachedHit.baseModel;
    }
  }

  const host = (state.settings?.comfy?.serverUrl || state.settings?.comfy?.host || '').trim();
  const needLookup = !lora.previewUrl && Boolean(host);

  renderLoraPreviewPopoverBody(popEl, lora, { searching: needLookup });
  popEl.style.display = 'flex';
  popEl.classList.add('open');
  positionLoraPreviewPopover(popEl, anchorEl);

  if (needLookup) {
    try {
      const searchName = String(lora.name || lora.fileName || '').replace(/\.[^.]+$/, '').split(/[\\/]/).pop().trim();
      if (searchName) {
        const res = await fetchComfyLoras(host, { search: searchName, page: 1, pageSize: 12 });
        if (loraPreviewPopoverState.lookupToken !== token) return;
        const items = Array.isArray(res?.items) ? res.items : [];
        const targets = new Set([lora.fileName, lora.rawFileName, lora.name, searchName].filter(Boolean).map((s) => String(s).toLowerCase()));
        const matched = items.find((it) => {
          const keys = [it.fileName, it.rawFileName, it.name].filter(Boolean).map((s) => String(s).toLowerCase());
          return keys.some((k) => targets.has(k));
        }) || items[0] || null;
        if (matched?.previewUrl) {
          lora.previewUrl = matched.previewUrl;
          lora.previewFallbacks = Array.isArray(matched.previewFallbacks) ? matched.previewFallbacks : [];
          if (!lora.baseModel && matched.baseModel) lora.baseModel = matched.baseModel;
          persistComfySettings();
        }
      }
    } catch {}
    if (loraPreviewPopoverState.lookupToken !== token) return;
    renderLoraPreviewPopoverBody(popEl, lora, { searching: false });
    positionLoraPreviewPopover(popEl, anchorEl);
  }
}
function getActiveComfyWorkflow() {
  const wfId = state.settings.comfy.workflowId || '';
  return state.workflows.find((w) => w.id === wfId) || null;
}

function getActiveComfyWorkflowStages() {
  const wf = getActiveComfyWorkflow();
  if (!wf?.jsonText) return [];
  return inspectComfyWorkflowStages(wf.jsonText);
}

function ensureSelectHasOption(sel, value) {
  if (!sel || !value) return;
  const exists = Array.from(sel.options).some((o) => o.value === value);
  if (!exists) {
    const opt = document.createElement('option');
    opt.value = value;
    opt.textContent = value;
    sel.appendChild(opt);
  }
}

function getEffectiveComfyStageParams(wfId, stage, isMulti) {
  const c = state.settings.comfy;
  const overridesMap = (c.workflowStageOverrides && typeof c.workflowStageOverrides === 'object')
    ? c.workflowStageOverrides
    : {};
  const ov = (wfId && stage && overridesMap[wfId] && overridesMap[wfId][stage.nodeId])
    ? overridesMap[wfId][stage.nodeId]
    : {};
  return {
    steps: ov.steps != null ? Number(ov.steps) : (stage?.steps != null ? stage.steps : (isMulti ? 20 : (c.steps ?? 26))),
    cfg: ov.cfg != null ? Number(ov.cfg) : (stage?.cfg != null ? stage.cfg : (isMulti ? 6.5 : (c.cfg ?? 6.5))),
    denoise: ov.denoise != null ? Number(ov.denoise) : (stage?.denoise != null ? stage.denoise : null),
    scaleBy: ov.scaleBy != null ? Number(ov.scaleBy) : (stage?.scaleBy != null ? stage.scaleBy : null),
    sampler: ov.sampler || stage?.sampler || c.sampler || 'euler_ancestral',
    scheduler: ov.scheduler || stage?.scheduler || c.scheduler || 'normal',
    hasOverride: Object.keys(ov).length > 0,
  };
}

function setActiveComfyStageOverride(patch) {
  const c = state.settings.comfy;
  const wf = getActiveComfyWorkflow();
  const stages = getActiveComfyWorkflowStages();
  if (!c.workflowStageOverrides || typeof c.workflowStageOverrides !== 'object') {
    c.workflowStageOverrides = {};
  }
  const idx = Math.min(Math.max(0, state.activeComfyStageIdx || 0), Math.max(0, stages.length - 1));
  const stage = stages[idx] || null;
  if (wf && stage) {
    if (!c.workflowStageOverrides[wf.id]) c.workflowStageOverrides[wf.id] = {};
    c.workflowStageOverrides[wf.id][stage.nodeId] = {
      ...(c.workflowStageOverrides[wf.id][stage.nodeId] || {}),
      ...patch,
    };
  }
  // 单采或第一阶段同步回基础字段，保持预设与历史显示一致
  if (stages.length <= 1 || idx === 0) {
    if (patch.steps != null) c.steps = patch.steps;
    if (patch.cfg != null) c.cfg = patch.cfg;
    if (patch.sampler) c.sampler = patch.sampler;
    if (patch.scheduler) c.scheduler = patch.scheduler;
  }
  persistComfySettings();
  renderComfyStageControls();
  renderEnginePresetStrip();
}

function renderComfyStageControls() {
  const c = state.settings.comfy;
  const preserve = Boolean(c.preserveWorkflowParams);
  const preserveChk = $('studio-comfy-preserve-params');
  const preserveHint = $('studio-comfy-preserve-hint');
  const fieldsWrap = $('studio-comfy-param-fields');
  if (preserveChk) preserveChk.checked = preserve;
  if (preserveHint) preserveHint.style.display = preserve ? '' : 'none';
  if (fieldsWrap) fieldsWrap.classList.toggle('locked', preserve);

  const topo = getComfyWorkflowTopologyInfo();
  const wf = topo.wf;
  const stages = topo.stages;
  const isMulti = topo.isMulti;

  const globalModelSel = $('studio-comfy-model');
  const multiModelNote = $('studio-comfy-multi-model-note');
  if (globalModelSel && multiModelNote) {
    if (topo.isMultiModel) {
      globalModelSel.style.display = 'none';
      multiModelNote.style.display = '';
      const modelSummary = stages
        .filter((s) => s.modelName)
        .map((s) => {
          const ovModel = c.workflowStageOverrides?.[wf?.id]?.[s.nodeId]?.model || s.modelName;
          const shortName = String(ovModel).split(/[\\/]/).pop().replace(/\.[^.]+$/, '');
          return `${s.label}：${shortName}`;
        })
        .join(' → ');
      multiModelNote.textContent = `多模型工作流（分阶段独立配置）· ${modelSummary}`;
    } else {
      globalModelSel.style.display = '';
      multiModelNote.style.display = 'none';
    }
  }

  const stageBar = $('studio-comfy-stage-bar');
  const tabsEl = $('studio-comfy-stage-tabs');
  const resetBtn = $('btn-comfy-reset-stages');
  const wfOverrides = (wf && c.workflowStageOverrides?.[wf.id]) ? c.workflowStageOverrides[wf.id] : null;
  const hasAnyOverride = Boolean(wfOverrides && Object.keys(wfOverrides).length > 0);

  if (stageBar && tabsEl) {
    if (isMulti) {
      stageBar.style.display = 'flex';
      tabsEl.innerHTML = stages.map((st, idx) => {
        const eff = getEffectiveComfyStageParams(wf?.id, st, true);
        const stepBadge = Number.isFinite(eff.steps) ? ` ${eff.steps}步` : '';
        return `<button type="button" class="comfy-stage-tab ${idx === state.activeComfyStageIdx ? 'active' : ''}" data-comfy-stage-idx="${idx}">${escapeHtml(st.label)}${escapeHtml(stepBadge)}</button>`;
      }).join('');
      tabsEl.querySelectorAll('[data-comfy-stage-idx]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.activeComfyStageIdx = Number(btn.dataset.comfyStageIdx) || 0;
          renderComfyStageControls();
          renderStudioLoraList();
        });
      });
      if (resetBtn) resetBtn.style.display = hasAnyOverride ? '' : 'none';
    } else {
      stageBar.style.display = hasAnyOverride ? 'flex' : 'none';
      tabsEl.innerHTML = hasAnyOverride ? '<span class="comfy-stage-single-hint">已微调当前工作流参数</span>' : '';
      if (resetBtn) resetBtn.style.display = hasAnyOverride ? '' : 'none';
    }
  }

  const activeStage = topo.activeStage;
  const stageModelRow = $('studio-comfy-stage-model-row');
  const stageModelSel = $('studio-comfy-stage-model');
  const stageModelLabel = $('studio-comfy-stage-model-label');
  if (stageModelRow && stageModelSel) {
    if (topo.isMultiModel && activeStage?.modelNodeId) {
      stageModelRow.style.display = '';
      const ov = (wf && c.workflowStageOverrides?.[wf.id]?.[activeStage.nodeId]) || {};
      const origShort = String(activeStage.modelName || '原模型').split(/[\\/]/).pop();
      if (stageModelLabel) stageModelLabel.textContent = `${activeStage.label}底模`;
      populateComfyModelSelect(stageModelSel, {
        curName: ov.model || '',
        curType: ov.modelType || activeStage.modelType || 'diffusion',
        defaultLabel: `沿用工作流原底模（${origShort}）`,
      });
    } else {
      stageModelRow.style.display = 'none';
    }
  }

  const eff = getEffectiveComfyStageParams(wf?.id, activeStage, isMulti);

  if ($('studio-comfy-steps')) $('studio-comfy-steps').value = eff.steps ?? 26;
  if ($('studio-comfy-cfg')) $('studio-comfy-cfg').value = eff.cfg ?? 6.5;

  const samplerSel = $('studio-comfy-sampler');
  const schedulerSel = $('studio-comfy-scheduler');
  if (samplerSel) {
    ensureSelectHasOption(samplerSel, eff.sampler);
    samplerSel.value = eff.sampler;
  }
  if (schedulerSel) {
    ensureSelectHasOption(schedulerSel, eff.scheduler);
    schedulerSel.value = eff.scheduler;
  }

  const denoiseRow = $('studio-comfy-denoise-row');
  const denoiseGroup = $('studio-comfy-denoise-group');
  const scaleGroup = $('studio-comfy-scale-group');
  const showDenoise = activeStage && activeStage.denoiseNodeId != null;
  const showScale = activeStage && activeStage.scaleNodeId != null;
  if (denoiseRow) denoiseRow.style.display = (showDenoise || showScale) ? '' : 'none';
  if (denoiseGroup) denoiseGroup.style.display = showDenoise ? '' : 'none';
  if (scaleGroup) scaleGroup.style.display = showScale ? '' : 'none';
  if ($('studio-comfy-denoise') && showDenoise) {
    $('studio-comfy-denoise').value = eff.denoise != null ? Number(eff.denoise.toFixed(2)) : 1;
  }
  if ($('studio-comfy-scale-by') && showScale) {
    $('studio-comfy-scale-by').value = eff.scaleBy != null ? Number(eff.scaleBy.toFixed(2)) : 1.5;
  }
}

function renderComfyStudioPanel() {
  renderWorkflowSelect();
  populateComfyModelSelect($('studio-comfy-model'));
  populateComfySamplerSelects();
  renderComfyStageControls();
  renderStudioLoraList();
}

async function handleSyncComfy(fromSettings = false) {
  const url = fromSettings ? $('set-comfy-url').value.trim() : (state.settings.comfy.serverUrl || '').trim();
  if (!url) { showToast('请先在设置中填写 ComfyUI 地址'); if (!fromSettings) openSettingsModal('comfy'); return; }
  const resultEl = $('comfy-test-result');
  const quickBtn = $('btn-comfy-quick-sync');
  if (fromSettings && resultEl) resultEl.textContent = '正在连接并同步电脑里的底模与插件...';
  if (quickBtn) { quickBtn.disabled = true; quickBtn.textContent = '同步中...'; }
  try {
    const res = await syncComfyEnvironment(url);
    Object.assign(state.settings.comfy, { serverUrl: url, cachedDiffusionModels: res.diffusionModels, cachedCheckpoints: res.checkpoints, cachedSamplers: res.samplers, cachedSchedulers: res.schedulers, hasLoraManager: res.hasLoraManager });
    if (!state.settings.comfy.checkpoint) {
      if (res.diffusionModels.length) { state.settings.comfy.checkpoint = res.diffusionModels[0]; state.settings.comfy.baseModelType = 'diffusion'; }
      else if (res.checkpoints.length) { state.settings.comfy.checkpoint = res.checkpoints[0]; state.settings.comfy.baseModelType = 'checkpoint'; }
    }
    await persistComfySettings();
    renderComfyStudioPanel();
    renderEnginePresetStrip();
    const helperRes = await pingEchoCanvasComfyHelper(url);
    const helperEl = $('comfy-helper-status');
    if (helperEl) {
      helperEl.textContent = helperRes?.ok
        ? `已检测到电脑端「回声绘境 ComfyUI 助手」v${helperRes.version || '1.0.0'}，删图时将同步直接删除电脑原图。`
        : '未检测到电脑端「回声绘境 ComfyUI 助手」插件（若刚放入插件目录，重启一次 ComfyUI 即可生效）。';
    }
    const lmText = res.hasLoraManager ? '已检测到 LoRA Manager' : '未检测到 LoRA Manager（仅使用原生 LoRA）';
    const helperText = helperRes?.ok ? '已检测到同步删图助手' : '未检测到同步删图助手';
    if (resultEl) resultEl.textContent = `连接成功：${res.deviceName}（扩散模型 ${res.diffusionModels.length} 个、传统底模 ${res.checkpoints.length} 个，${lmText}，${helperText}）`;
    showToast(`已同步 ${res.diffusionModels.length + res.checkpoints.length} 个底模`);
  } catch (err) {
    if (fromSettings && resultEl) resultEl.textContent = `连接失败：${err.message}`;
    showToast('无法连接 ComfyUI，请检查地址与同 Wi-Fi 状态', 3400);
  } finally {
    if (quickBtn) { quickBtn.disabled = false; quickBtn.textContent = '同步电脑'; }
  }
}

function mergeLoraFolders(folderList = []) {
  const set = new Set(state.loraFolders || []);
  for (const raw of folderList) {
    const norm = normalizeFolderPath(raw);
    if (!norm) continue;
    const parts = norm.split('/');
    let cur = '';
    for (const part of parts) {
      cur = cur ? `${cur}/${part}` : part;
      set.add(cur);
    }
  }
  state.loraFolders = [...set].sort((a, b) => a.localeCompare(b, 'zh-CN'));
}

function buildLoraFolderTree(folderPaths = [], countsMap = null) {
  const root = { name: '', path: '', childrenMap: new Map(), children: [], directCount: countsMap ? (countsMap[''] || 0) : null, totalCount: null };
  for (const raw of folderPaths) {
    const norm = normalizeFolderPath(raw);
    if (!norm) continue;
    const parts = norm.split('/');
    let node = root;
    let cur = '';
    for (const part of parts) {
      cur = cur ? `${cur}/${part}` : part;
      if (!node.childrenMap.has(part)) {
        node.childrenMap.set(part, {
          name: part,
          path: cur,
          childrenMap: new Map(),
          children: [],
          directCount: countsMap ? (countsMap[cur] || 0) : null,
          totalCount: null,
        });
      }
      node = node.childrenMap.get(part);
    }
  }
  const finalize = (node) => {
    node.children = [...node.childrenMap.values()].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
    let sum = node.directCount ?? 0;
    for (const child of node.children) {
      const childTotal = finalize(child);
      if (countsMap) sum += childTotal;
    }
    node.totalCount = countsMap ? sum : null;
    return sum;
  };
  finalize(root);
  return root;
}

function findFolderTreeNode(root, targetPath) {
  const norm = normalizeFolderPath(targetPath);
  if (!norm) return root;
  let cur = root;
  for (const seg of norm.split('/')) {
    cur = cur?.childrenMap?.get(seg);
    if (!cur) return null;
  }
  return cur;
}

function expandFolderAncestors(folderPath) {
  const norm = normalizeFolderPath(folderPath);
  if (!norm) return;
  const parts = norm.split('/');
  let cur = '';
  for (let i = 0; i < parts.length; i += 1) {
    cur = cur ? `${cur}/${parts[i]}` : parts[i];
    state.loraExpandedFolders.add(cur);
  }
}

function updateLoraDoneButton() {
  const btn = $('btn-lora-done');
  if (!btn) return;
  const count = getActiveLoraList().length;
  btn.textContent = count > 0 ? `选好了（已选 ${count} 个）` : '选好了';
}

function getDirectChildFolderPath(parentPath, descendantPath) {
  const parent = normalizeFolderPath(parentPath);
  const desc = normalizeFolderPath(descendantPath);
  if (!desc || parent === desc) return '';
  if (!parent) return desc.split('/')[0] || '';
  if (!desc.startsWith(`${parent}/`)) return '';
  const rest = desc.slice(parent.length + 1);
  const firstSeg = rest.split('/')[0];
  return firstSeg ? `${parent}/${firstSeg}` : '';
}

function restoreSubfolderStripScroll(stripEl, {
  currentFolder,
  sameFolder,
  prevStripScroll,
  scrollMap,
  pendingReturn,
  onPendingConsumed,
  chipSelector,
  folderAttr = 'folder',
}) {
  if (!stripEl) return;
  const maxScroll = Math.max(0, stripEl.scrollWidth - stripEl.clientWidth);

  if (pendingReturn && pendingReturn.targetFolder === currentFolder) {
    const chips = Array.from(stripEl.querySelectorAll(chipSelector));
    const targetChip = pendingReturn.focusChildPath
      ? chips.find((el) => !el.classList.contains('back') && (el.dataset[folderAttr] || '') === pendingReturn.focusChildPath)
      : null;

    if (targetChip) {
      const savedScroll = scrollMap?.has(currentFolder) ? scrollMap.get(currentFolder) : null;
      if (savedScroll != null) {
        stripEl.scrollLeft = Math.max(0, Math.min(maxScroll, savedScroll));
      }
      if (stripEl.clientWidth > 0) {
        const stripRect = stripEl.getBoundingClientRect();
        const chipRect = targetChip.getBoundingClientRect();
        const relLeft = chipRect.left - stripRect.left + stripEl.scrollLeft;
        const relRight = relLeft + chipRect.width;
        const viewLeft = stripEl.scrollLeft;
        const viewRight = viewLeft + stripEl.clientWidth;
        const visibleEnough = savedScroll != null && relLeft >= viewLeft - 2 && relRight <= viewRight + 2;
        if (!visibleEnough) {
          const centered = relLeft - Math.max(8, (stripEl.clientWidth - chipRect.width) / 2);
          stripEl.scrollLeft = Math.max(0, Math.min(maxScroll, centered));
        }
        scrollMap?.set(currentFolder, stripEl.scrollLeft);
      }
      onPendingConsumed?.();
      return;
    }

    if (chips.some((el) => !el.classList.contains('back'))) {
      if (scrollMap?.has(currentFolder)) {
        stripEl.scrollLeft = Math.max(0, Math.min(maxScroll, scrollMap.get(currentFolder)));
      }
      onPendingConsumed?.();
    }
    return;
  }

  if (sameFolder) {
    stripEl.scrollLeft = Math.max(0, Math.min(maxScroll, prevStripScroll));
  } else {
    stripEl.scrollLeft = 0;
  }
}

function renderLoraFolderNavigation() {
  const treeRoot = buildLoraFolderTree(state.loraFolders, state.loraFolderCounts);

  // 1) 面包屑路径与含子目录开关
  const crumbEl = $('lora-breadcrumb');
  if (crumbEl) {
    const parts = state.loraFolder ? state.loraFolder.split('/') : [];
    const crumbs = [
      `<button type="button" class="lora-crumb-btn ${state.loraFolder === '' ? 'active' : ''}" data-folder="">全部目录</button>`,
    ];
    let acc = '';
    parts.forEach((seg, idx) => {
      acc = acc ? `${acc}/${seg}` : seg;
      const isLast = idx === parts.length - 1;
      crumbs.push('<span class="lora-crumb-sep">/</span>');
      crumbs.push(`<button type="button" class="lora-crumb-btn ${isLast ? 'active' : ''}" data-folder="${escapeHtml(acc)}">${escapeHtml(seg)}</button>`);
    });
    crumbEl.innerHTML = crumbs.join('');
    crumbEl.querySelectorAll('.lora-crumb-btn').forEach((btn) => {
      btn.addEventListener('click', () => selectLoraFolder(btn.dataset.folder || ''));
    });
    crumbEl.scrollLeft = crumbEl.scrollWidth;
  }

  const sortBtn = $('btn-lora-sort');
  if (sortBtn) {
    const isOldest = state.loraSort === 'date_asc';
    sortBtn.classList.add('active');
    sortBtn.textContent = isOldest ? '↑ 最旧' : '↓ 最新';
    sortBtn.title = isOldest ? '当前按时间最旧排序，点击切换最新' : '当前按时间最新排序，点击切换最旧';
  }

  const recBtn = $('btn-lora-recursive');
  if (recBtn) {
    recBtn.classList.toggle('active', state.loraRecursive);
    recBtn.textContent = state.loraRecursive ? '含子目录' : '仅当前目录';
  }

  // 2) 移动端 / 折叠侧栏时的横向子目录胶囊条
  const stripEl = $('lora-subfolder-strip');
  if (stripEl) {
    const curNode = findFolderTreeNode(treeRoot, state.loraFolder);
    const children = curNode ? curNode.children : [];
    const sameFolder = stripEl.dataset.renderedFolder === state.loraFolder;
    const prevStripScroll = stripEl.scrollLeft;

    if (!state.loraFolder && !children.length) {
      stripEl.style.display = 'none';
      stripEl.innerHTML = '';
      stripEl._lastChipsHtml = '';
      stripEl.dataset.renderedFolder = state.loraFolder;
    } else {
      const chips = [];
      if (state.loraFolder) {
        const parentPath = state.loraFolder.includes('/') ? state.loraFolder.slice(0, state.loraFolder.lastIndexOf('/')) : '';
        chips.push(`<button type="button" class="lora-folder-chip back" data-folder="${escapeHtml(parentPath)}">↩ 返回上级</button>`);
      }
      children.forEach((child) => {
        const cnt = state.loraRecursive ? child.totalCount : child.directCount;
        const cntHtml = cnt != null ? `<span class="lora-folder-chip-count">${cnt}</span>` : '';
        const isLastVisited = Boolean(state.loraLastVisitedChild && child.path === state.loraLastVisitedChild);
        chips.push(`<button type="button" class="lora-folder-chip${isLastVisited ? ' last-visited' : ''}" data-folder="${escapeHtml(child.path)}"><span>📁</span><span>${escapeHtml(child.name)}</span>${cntHtml}</button>`);
      });
      const chipsHtml = chips.join('');
      const needRebuild = !sameFolder || stripEl._lastChipsHtml !== chipsHtml;
      if (needRebuild) {
        stripEl.innerHTML = chipsHtml;
        stripEl._lastChipsHtml = chipsHtml;
        stripEl.querySelectorAll('.lora-folder-chip').forEach((btn) => {
          btn.addEventListener('click', () => selectLoraFolder(btn.dataset.folder || ''));
        });
      }
      stripEl.style.display = chips.length ? 'flex' : 'none';
      stripEl.dataset.renderedFolder = state.loraFolder;
      if (needRebuild || (state.loraPendingReturn && state.loraPendingReturn.targetFolder === state.loraFolder)) {
        restoreSubfolderStripScroll(stripEl, {
          currentFolder: state.loraFolder,
          sameFolder,
          prevStripScroll,
          scrollMap: state.loraStripScrollMap,
          pendingReturn: state.loraPendingReturn,
          onPendingConsumed: () => { state.loraPendingReturn = null; },
          chipSelector: '.lora-folder-chip',
          folderAttr: 'folder',
        });
      }
    }
  }

  // 3) 宽屏左侧可折叠多级目录树
  const treeEl = $('lora-folder-tree');
  const treeCountEl = $('lora-tree-count');
  if (treeCountEl) {
    treeCountEl.textContent = state.loraFolders.length ? `${state.loraFolders.length} 个` : '';
  }
  if (treeEl) {
    const rows = [];
    const rootCount = state.loraRecursive ? treeRoot.totalCount : treeRoot.directCount;
    rows.push(`
      <div class="lora-tree-row ${state.loraFolder === '' ? 'active' : ''}" data-folder="" style="padding-left:8px;">
        <span class="lora-tree-caret leaf">▸</span>
        <span class="lora-tree-ico">🗂️</span>
        <span class="lora-tree-name">全部目录</span>
        ${rootCount != null ? `<span class="lora-tree-badge">${rootCount}</span>` : ''}
      </div>
    `);

    const renderNode = (node, depth) => {
      const hasChildren = node.children.length > 0;
      const expanded = state.loraExpandedFolders.has(node.path);
      const isActive = state.loraFolder === node.path;
      const cnt = state.loraRecursive ? node.totalCount : node.directCount;
      rows.push(`
        <div class="lora-tree-row ${isActive ? 'active' : ''}" data-folder="${escapeHtml(node.path)}" style="padding-left:${8 + depth * 14}px;" title="${escapeHtml(node.path)}">
          <span class="lora-tree-caret ${hasChildren ? (expanded ? 'expanded' : '') : 'leaf'}" data-toggle="${escapeHtml(node.path)}">▸</span>
          <span class="lora-tree-ico">${expanded && hasChildren ? '📂' : '📁'}</span>
          <span class="lora-tree-name">${escapeHtml(node.name)}</span>
          ${cnt != null ? `<span class="lora-tree-badge">${cnt}</span>` : ''}
        </div>
      `);
      if (hasChildren && expanded) {
        node.children.forEach((child) => renderNode(child, depth + 1));
      }
    };

    treeRoot.children.forEach((child) => renderNode(child, 1));
    if (!treeRoot.children.length) {
      rows.push('<div class="lora-tree-empty">暂无子文件夹，所有 LoRA 均在根目录</div>');
    }
    treeEl.innerHTML = rows.join('');

    treeEl.querySelectorAll('.lora-tree-caret:not(.leaf)').forEach((caret) => {
      caret.addEventListener('click', (e) => {
        e.stopPropagation();
        const p = caret.dataset.toggle || '';
        if (!p) return;
        if (state.loraExpandedFolders.has(p)) state.loraExpandedFolders.delete(p);
        else state.loraExpandedFolders.add(p);
        renderLoraFolderNavigation();
      });
    });
    treeEl.querySelectorAll('.lora-tree-row').forEach((row) => {
      row.addEventListener('click', () => {
        const p = row.dataset.folder || '';
        if (p) state.loraExpandedFolders.add(p);
        selectLoraFolder(p);
      });
    });
  }
}

function selectLoraFolder(folderPath) {
  const prevFolder = normalizeFolderPath(state.loraFolder || '');
  const norm = normalizeFolderPath(folderPath);
  const stripEl = $('lora-subfolder-strip');

  if (prevFolder !== norm) {
    if (stripEl && stripEl.clientWidth > 0) {
      state.loraStripScrollMap.set(prevFolder, stripEl.scrollLeft);
    }
    const returnChild = getDirectChildFolderPath(norm, prevFolder);
    if (returnChild) {
      state.loraPendingReturn = { targetFolder: norm, focusChildPath: returnChild };
      state.loraLastVisitedChild = returnChild;
    } else {
      state.loraPendingReturn = null;
      state.loraLastVisitedChild = '';
    }
  }

  state.loraFolder = norm;
  if (norm) expandFolderAncestors(norm);
  renderLoraFolderNavigation();
  loadLoraPickerList({ resetPage: true });
}

async function openLoraPicker() {
  if (!state.settings.comfy.serverUrl?.trim()) { showToast('请先在设置里填好本地 ComfyUI 地址'); openSettingsModal('comfy'); return; }
  const host = state.settings.comfy.serverUrl.trim();
  if (state.comfyPreviewHost && state.comfyPreviewHost !== host) {
    clearComfyPreviewCache();
  }
  state.comfyPreviewHost = host;
  const needFolders = state.loraFoldersLoadedForHost !== host || !state.loraFolders.length;
  if (state.loraFoldersLoadedForHost !== host) {
    state.loraFolders = [];
    state.loraFolderCounts = null;
    state.loraFolder = '';
    state.loraExpandedFolders = new Set();
    state.loraStripScrollMap = new Map();
    state.loraPendingReturn = null;
    state.loraLastVisitedChild = '';
  }
  $('modal-lora-picker').style.display = 'flex';
  updateLoraDoneButton();
  renderLoraFolderNavigation();
  await loadLoraPickerList({ resetPage: true, refreshFolders: needFolders });
}

async function loadLoraPickerList({ resetPage = true, refreshFolders = false } = {}) {
  const statusEl = $('lora-picker-status'), grid = $('lora-picker-grid'), moreWrap = $('lora-load-more-wrap'), moreBtn = $('btn-lora-load-more');
  const host = state.settings.comfy.serverUrl?.trim() || '';
  const seq = ++state.loraRequestSeq;
  const targetPage = resetPage ? 1 : state.loraPage + 1;

  state.loraLoading = true;
  if (resetPage) {
    statusEl.textContent = '正在从电脑拉取 LoRA 列表...';
    grid.innerHTML = '';
    if (moreWrap) moreWrap.style.display = 'none';
  } else if (moreBtn) {
    moreBtn.disabled = true;
    moreBtn.textContent = '正在加载下一页...';
  }

  try {
    const search = $('lora-search-input').value.trim();

    const [folderRes, res] = await Promise.all([
      refreshFolders ? fetchComfyLoraFolders(host).catch(() => ({ source: 'none', folders: [] })) : Promise.resolve(null),
      fetchComfyLoras(host, {
        search,
        folder: state.loraFolder,
        recursive: state.loraRecursive,
        sort: state.loraSort,
        page: targetPage,
        pageSize: 120,
      }),
    ]);
    if (seq !== state.loraRequestSeq) return;

    const hasAuthoritativeFolders = Boolean(folderRes?.folders?.length || res.allItemsCountByFolder);
    if (refreshFolders && hasAuthoritativeFolders) {
      state.loraFolders = [];
      state.loraFolderCounts = null;
    }
    if (refreshFolders) {
      state.loraFoldersLoadedForHost = host;
    }
    if (folderRes?.folders?.length) mergeLoraFolders(folderRes.folders);
    if (res.folders?.length) mergeLoraFolders(res.folders);
    if (res.allItemsCountByFolder) state.loraFolderCounts = res.allItemsCountByFolder;
    if (hasAuthoritativeFolders && state.loraFolder && !state.loraFolders.includes(state.loraFolder)) {
      state.loraFolder = '';
    }

    state.loraSource = res.source;
    state.loraPage = res.page || targetPage;
    state.loraTotal = Number(res.total ?? res.items.length);
    state.loraHasMore = Boolean(res.hasMore);
    state.loraCatalog = resetPage ? res.items : [...state.loraCatalog, ...res.items];

    const scopeLabel = state.loraFolder
      ? `目录「${state.loraFolder}」${state.loraRecursive ? '（含子目录）' : '（仅当前）'}`
      : (state.loraRecursive ? '全部目录' : '根目录');
    const sourceLabel = res.source === 'lora_manager' ? 'LoRA Manager' : 'ComfyUI 原生目录';
    const sortLabel = res.source === 'lora_manager' ? (state.loraSort === 'date_asc' ? ' · 时间最旧' : ' · 时间最新') : '';
    const countText = state.loraTotal > state.loraCatalog.length
      ? `${state.loraCatalog.length} / ${state.loraTotal} 个`
      : `${state.loraCatalog.length} 个`;
    statusEl.textContent = `${sourceLabel} · ${scopeLabel}${sortLabel} · 已加载 ${countText}`;

    renderLoraFolderNavigation();
    renderLoraPickerGrid();
  } catch (err) {
    if (seq !== state.loraRequestSeq) return;
    statusEl.textContent = `拉取失败：${err.message}`;
  } finally {
    if (seq === state.loraRequestSeq) {
      state.loraLoading = false;
      if (moreBtn) moreBtn.disabled = false;
    }
  }
}

const COMFY_PREVIEW_CONCURRENCY = 4;
const comfyPreviewContainers = new WeakMap(); // containerEl -> { observer, generation }
const comfyPreviewQueue = [];
const comfyPreviewEnqueued = new WeakSet();
const comfyPreviewVisible = new WeakSet();
let comfyPreviewActiveCount = 0;

function createComfyPreviewMediaEl({ src, isVideo, alt, emptyLabel }) {
  const showFallback = (el) => {
    const parent = el.parentElement;
    if (!parent) return;
    parent.classList.remove('loading');
    parent.innerHTML = `<div class="lm-card-placeholder">${escapeHtml(emptyLabel)}</div>`;
  };
  if (isVideo) {
    const video = document.createElement('video');
    video.className = 'comfy-preview-media loaded';
    video.src = src;
    video.autoplay = true;
    video.loop = true;
    video.muted = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');
    video.preload = 'metadata';
    video.addEventListener('error', () => showFallback(video), { once: true });
    return video;
  }
  const img = document.createElement('img');
  img.className = 'comfy-preview-media loaded';
  img.src = src;
  img.alt = alt || '';
  img.decoding = 'async';
  img.addEventListener('error', () => showFallback(img), { once: true });
  return img;
}

function parsePreviewFallbacks(raw) {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(Boolean) : [];
  } catch {
    return [];
  }
}

function buildComfyPreviewHtml(previewUrl, altText, emptyLabel = '暂无预览图', fallbackUrls = []) {
  const url = String(previewUrl || '').trim();
  if (!url) return `<div class="lm-card-placeholder">${escapeHtml(emptyLabel)}</div>`;

  const cached = getCachedComfyPreview(url);
  if (cached?.src) {
    if (cached.isVideo) {
      return `<video class="comfy-preview-media loaded" src="${escapeHtml(cached.src)}" autoplay loop muted playsinline webkit-playsinline preload="metadata" data-comfy-empty="${escapeHtml(emptyLabel)}"></video>`;
    }
    return `<img class="comfy-preview-media loaded" src="${escapeHtml(cached.src)}" alt="${escapeHtml(altText || '')}" decoding="async" data-comfy-empty="${escapeHtml(emptyLabel)}" />`;
  }

  if (hasNativeHttp()) {
    if (isComfyPreviewFailed(url)) {
      return `<div class="lm-card-placeholder">${escapeHtml(emptyLabel)}</div>`;
    }
    const fbJson = Array.isArray(fallbackUrls) && fallbackUrls.length ? JSON.stringify(fallbackUrls) : '';
    return `<div class="comfy-preview-slot loading" data-comfy-preview="${escapeHtml(url)}" data-comfy-fallbacks="${escapeHtml(fbJson)}" data-comfy-alt="${escapeHtml(altText || '')}" data-comfy-empty="${escapeHtml(emptyLabel)}"><div class="lm-card-placeholder">加载中...</div></div>`;
  }

  const fbJson = Array.isArray(fallbackUrls) && fallbackUrls.length ? JSON.stringify(fallbackUrls) : '';
  if (isVideoPreviewUrl(url)) {
    return `<video class="comfy-preview-media" src="${escapeHtml(url)}" autoplay loop muted playsinline webkit-playsinline preload="metadata" data-comfy-fallbacks="${escapeHtml(fbJson)}" data-comfy-alt="${escapeHtml(altText || '')}" data-comfy-empty="${escapeHtml(emptyLabel)}"></video>`;
  }
  return `<img class="comfy-preview-media" src="${escapeHtml(url)}" alt="${escapeHtml(altText || '')}" loading="lazy" decoding="async" data-comfy-fallbacks="${escapeHtml(fbJson)}" data-comfy-empty="${escapeHtml(emptyLabel)}" />`;
}

function pumpComfyPreviewQueue() {
  while (comfyPreviewActiveCount < COMFY_PREVIEW_CONCURRENCY && comfyPreviewQueue.length > 0) {
    let pickIdx = -1;
    for (let i = 0; i < comfyPreviewQueue.length; i += 1) {
      const item = comfyPreviewQueue[i];
      const ctl = comfyPreviewContainers.get(item.containerEl);
      if (!item.slotEl.isConnected || !ctl || ctl.generation !== item.gen) {
        comfyPreviewQueue.splice(i, 1);
        i -= 1;
        continue;
      }
      if (comfyPreviewVisible.has(item.slotEl)) {
        pickIdx = i;
        break;
      }
    }
    if (!comfyPreviewQueue.length) break;
    const job = comfyPreviewQueue.splice(pickIdx >= 0 ? pickIdx : 0, 1)[0];
    const ctl = comfyPreviewContainers.get(job.containerEl);
    if (!job || !job.slotEl.isConnected || !ctl || ctl.generation !== job.gen) continue;
    if (ctl.observer) {
      try { ctl.observer.unobserve(job.slotEl); } catch {}
    }

    comfyPreviewActiveCount += 1;
    fetchComfyPreviewMedia(job.url, job.fallbacks)
      .then((media) => {
        const curCtl = comfyPreviewContainers.get(job.containerEl);
        if (!job.slotEl.isConnected || !curCtl || curCtl.generation !== job.gen) return;
        job.slotEl.classList.remove('loading');
        job.slotEl.replaceChildren(createComfyPreviewMediaEl({
          src: media.src,
          isVideo: media.isVideo,
          alt: job.alt,
          emptyLabel: job.emptyLabel,
        }));
      })
      .catch(() => {
        const curCtl = comfyPreviewContainers.get(job.containerEl);
        if (!job.slotEl.isConnected || !curCtl || curCtl.generation !== job.gen) return;
        job.slotEl.classList.remove('loading');
        job.slotEl.innerHTML = `<div class="lm-card-placeholder">${escapeHtml(job.emptyLabel)}</div>`;
      })
      .finally(() => {
        comfyPreviewActiveCount = Math.max(0, comfyPreviewActiveCount - 1);
        pumpComfyPreviewQueue();
      });
  }
}

function hydrateComfyPreviews(containerEl, scrollRoot = null) {
  if (!containerEl) return;
  const prev = comfyPreviewContainers.get(containerEl);
  if (prev?.observer) {
    try { prev.observer.disconnect(); } catch {}
  }
  const gen = (prev?.generation || 0) + 1;
  const ctl = { observer: null, generation: gen };
  comfyPreviewContainers.set(containerEl, ctl);

  // Attach error fallback handlers for direct/cached media tags
  containerEl.querySelectorAll('.comfy-preview-media').forEach((mediaEl) => {
    if (mediaEl.dataset.boundErr === '1') return;
    mediaEl.dataset.boundErr = '1';
    const emptyLabel = mediaEl.dataset.comfyEmpty || '暂无预览图';
    const fallbacks = parsePreviewFallbacks(mediaEl.dataset.comfyFallbacks);
    let fbIdx = 0;
    mediaEl.addEventListener('error', () => {
      while (fbIdx < fallbacks.length) {
        const nextUrl = fallbacks[fbIdx++];
        if (!nextUrl || nextUrl === mediaEl.getAttribute('src')) continue;
        if (isVideoPreviewUrl(nextUrl) !== (mediaEl.tagName === 'VIDEO')) {
          const replacement = createComfyPreviewMediaEl({
            src: nextUrl,
            isVideo: isVideoPreviewUrl(nextUrl),
            alt: mediaEl.getAttribute('alt') || mediaEl.dataset.comfyAlt || '',
            emptyLabel,
          });
          mediaEl.replaceWith(replacement);
        } else {
          mediaEl.src = nextUrl;
        }
        return;
      }
      const placeholder = document.createElement('div');
      placeholder.className = 'lm-card-placeholder';
      placeholder.textContent = emptyLabel;
      mediaEl.replaceWith(placeholder);
    });
  });

  if (!hasNativeHttp()) return;

  const slots = Array.from(containerEl.querySelectorAll('.comfy-preview-slot[data-comfy-preview]'));
  if (!slots.length) return;

  const enqueueSlot = (slotEl) => {
    if (!slotEl || comfyPreviewEnqueued.has(slotEl)) return;
    const url = slotEl.dataset.comfyPreview || '';
    if (!url) return;
    comfyPreviewEnqueued.add(slotEl);
    comfyPreviewQueue.push({
      slotEl,
      containerEl,
      gen,
      url,
      fallbacks: parsePreviewFallbacks(slotEl.dataset.comfyFallbacks),
      alt: slotEl.dataset.comfyAlt || '',
      emptyLabel: slotEl.dataset.comfyEmpty || '暂无预览图',
    });
    pumpComfyPreviewQueue();
  };

  if (typeof IntersectionObserver === 'function') {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const slotEl = entry.target;
          if (entry.isIntersecting) {
            comfyPreviewVisible.add(slotEl);
            enqueueSlot(slotEl);
          } else {
            comfyPreviewVisible.delete(slotEl);
          }
        }
      },
      { root: scrollRoot || null, rootMargin: '320px 0px', threshold: 0.01 },
    );
    ctl.observer = observer;
    slots.forEach((slotEl) => observer.observe(slotEl));
  } else {
    slots.forEach((slotEl) => {
      comfyPreviewVisible.add(slotEl);
      enqueueSlot(slotEl);
    });
  }
}

function renderLoraPickerGrid() {
  const grid = $('lora-picker-grid'), moreWrap = $('lora-load-more-wrap'), moreBtn = $('btn-lora-load-more');
  if (!state.loraCatalog.length) {
    grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">${state.loraFolder ? `目录「${escapeHtml(state.loraFolder)}」下暂无匹配的 LoRA，试试开启「含子目录」或切换其他文件夹` : '没有找到匹配的 LoRA，试试切换筛选或清空搜索词'}</div>`;
    if (moreWrap) moreWrap.style.display = 'none';
    return;
  }
  const selectedKeys = new Set(getActiveLoraList().map((l) => (l.fileName || l.name || '').toLowerCase()));
  grid.innerHTML = state.loraCatalog.map((item, idx) => {
    const isSel = selectedKeys.has((item.fileName || item.name || '').toLowerCase());
    const showFolder = Boolean(item.folder) && (!state.loraFolder || (state.loraRecursive && item.folder !== state.loraFolder));
    return `<div class="lm-card ${isSel ? 'selected' : ''}" data-idx="${idx}">
      <div class="lm-card-thumb">
        ${buildComfyPreviewHtml(item.previewUrl, item.name, '暂无预览图', item.previewFallbacks)}
        ${item.baseModel ? `<span class="lm-card-badge">${escapeHtml(item.baseModel)}</span>` : ''}
        ${isSel ? '<span class="lm-card-check">✓</span>' : ''}
      </div>
      <div class="lm-card-body">
        <div class="lm-card-title">${item.favorite ? '★ ' : ''}${escapeHtml(item.name)}</div>
        ${showFolder ? `<div class="lm-card-folder" title="${escapeHtml(item.folder)}">📁 ${escapeHtml(item.folder)}</div>` : ''}
      </div>
    </div>`;
  }).join('');
  grid.querySelectorAll('.lm-card').forEach((card) => card.addEventListener('click', () => {
    const item = state.loraCatalog[Number(card.dataset.idx)]; if (!item) return;
    const key = (item.fileName || item.name || '').toLowerCase();
    const list = [...getActiveLoraList()];
    const existIdx = list.findIndex((l) => (l.fileName || l.name || '').toLowerCase() === key);
    let nowSelected = false;
    if (existIdx >= 0) {
      list.splice(existIdx, 1);
    } else {
      list.push({ name: item.name, fileName: item.fileName, rawFileName: item.rawFileName, strength: item.strength || 0.8, clipStrength: item.strength || 0.8, enabled: true, triggerWords: item.triggerWords || [], previewUrl: item.previewUrl || '', previewFallbacks: Array.isArray(item.previewFallbacks) ? item.previewFallbacks : [], baseModel: item.baseModel || '' });
      nowSelected = true;
    }
    setActiveLoraList(list);
    card.classList.toggle('selected', nowSelected);
    const thumb = card.querySelector('.lm-card-thumb');
    const existingCheck = thumb?.querySelector('.lm-card-check');
    if (nowSelected && thumb && !existingCheck) {
      const checkEl = document.createElement('span');
      checkEl.className = 'lm-card-check';
      checkEl.textContent = '✓';
      thumb.appendChild(checkEl);
    } else if (!nowSelected && existingCheck) {
      existingCheck.remove();
    }
    persistComfySettings(); renderStudioLoraList(); updateLoraDoneButton();
  }));

  hydrateComfyPreviews(grid, document.querySelector('#modal-lora-picker .lora-picker-main'));

  if (moreWrap && moreBtn) {
    if (state.loraHasMore) {
      moreWrap.style.display = 'block';
      moreBtn.textContent = `加载更多（已显示 ${state.loraCatalog.length} / ${state.loraTotal}）`;
    } else {
      moreWrap.style.display = 'none';
    }
  }
}

function ensureRecipeFolderState() {
  if (!Array.isArray(state.recipeFolders)) state.recipeFolders = [];
  if (!state.recipeFolderCounts || typeof state.recipeFolderCounts !== 'object') state.recipeFolderCounts = null;
  if (typeof state.recipeFolder !== 'string') state.recipeFolder = '';
  if (typeof state.recipeRecursive !== 'boolean') state.recipeRecursive = true;
  if (state.recipeSort !== 'date_asc' && state.recipeSort !== 'date_desc') state.recipeSort = 'date_desc';
  if (!(state.recipeExpandedFolders instanceof Set)) state.recipeExpandedFolders = new Set();
  if (!(state.recipeStripScrollMap instanceof Map)) state.recipeStripScrollMap = new Map();
  if (typeof state.recipeLastVisitedChild !== 'string') state.recipeLastVisitedChild = '';
  if (typeof state.recipeTreeOpen !== 'boolean') state.recipeTreeOpen = window.innerWidth >= 760;
}

function renderRecipeFolderNavigation() {
  ensureRecipeFolderState();
  const rootNode = buildLoraFolderTree(state.recipeFolders, state.recipeFolderCounts);
  const currentPath = normalizeFolderPath(state.recipeFolder || '');

  const sortBtn = $('btn-recipe-sort');
  if (sortBtn) {
    const isOldest = state.recipeSort === 'date_asc';
    sortBtn.classList.add('active');
    sortBtn.textContent = isOldest ? '↑ 最旧' : '↓ 最新';
    sortBtn.title = isOldest ? '当前按时间最旧排序，点击切换最新' : '当前按时间最新排序，点击切换最旧';
  }

  const recBtn = $('btn-recipe-recursive');
  if (recBtn) {
    recBtn.classList.toggle('active', Boolean(state.recipeRecursive));
    recBtn.textContent = state.recipeRecursive ? '含子目录' : '仅当前目录';
  }
  const sidebar = $('recipe-folder-sidebar');
  if (sidebar) sidebar.classList.toggle('open', Boolean(state.recipeTreeOpen));
  const toggleBtn = $('btn-toggle-recipe-tree');
  if (toggleBtn) toggleBtn.classList.toggle('active', Boolean(state.recipeTreeOpen));
  const countEl = $('recipe-tree-count');
  if (countEl) countEl.textContent = state.recipeFolders.length ? `${state.recipeFolders.length} 个目录` : '根目录';

  const bc = $('recipe-breadcrumb');
  if (bc) {
    const segs = currentPath ? currentPath.split('/') : [];
    const crumbs = [`<button type="button" class="lora-crumb ${!currentPath ? 'active' : ''}" data-rf="">全部配方</button>`];
    let acc = '';
    segs.forEach((seg, i) => {
      acc = acc ? `${acc}/${seg}` : seg;
      crumbs.push('<span class="lora-crumb-sep">/</span>');
      crumbs.push(`<button type="button" class="lora-crumb ${i === segs.length - 1 ? 'active' : ''}" data-rf="${escapeHtml(acc)}">${escapeHtml(seg)}</button>`);
    });
    bc.innerHTML = crumbs.join('');
    bc.querySelectorAll('[data-rf]').forEach((b) => b.addEventListener('click', () => selectRecipeFolder(b.dataset.rf || '')));
  }

  let curNode = rootNode;
  if (currentPath) {
    for (const seg of currentPath.split('/')) {
      const next = curNode.children.find((c) => c.name === seg);
      if (!next) { curNode = null; break; }
      curNode = next;
    }
  }
  const subStrip = $('recipe-subfolder-strip');
  if (subStrip) {
    const subs = curNode?.children || [];
    const sameFolder = subStrip.dataset.renderedFolder === currentPath;
    const prevStripScroll = subStrip.scrollLeft;
    if (!subs.length) {
      subStrip.style.display = 'none';
      subStrip.innerHTML = '';
      subStrip._lastChipsHtml = '';
      subStrip.dataset.renderedFolder = currentPath;
    } else {
      const chipsHtml = subs.map((c) => {
        const isLastVisited = Boolean(state.recipeLastVisitedChild && c.path === state.recipeLastVisitedChild);
        return `
        <button type="button" class="lora-subfolder-chip${isLastVisited ? ' last-visited' : ''}" data-rsub="${escapeHtml(c.path)}">
          <span>📁 ${escapeHtml(c.name)}</span>${c.totalCount ? `<span class="lora-subfolder-cnt">${c.totalCount}</span>` : ''}
        </button>`;
      }).join('');
      const needRebuild = !sameFolder || subStrip._lastChipsHtml !== chipsHtml;
      if (needRebuild) {
        subStrip.innerHTML = chipsHtml;
        subStrip._lastChipsHtml = chipsHtml;
        subStrip.querySelectorAll('[data-rsub]').forEach((b) => b.addEventListener('click', () => selectRecipeFolder(b.dataset.rsub || '')));
      }
      subStrip.style.display = 'flex';
      subStrip.dataset.renderedFolder = currentPath;
      if (needRebuild || (state.recipePendingReturn && state.recipePendingReturn.targetFolder === currentPath)) {
        restoreSubfolderStripScroll(subStrip, {
          currentFolder: currentPath,
          sameFolder,
          prevStripScroll,
          scrollMap: state.recipeStripScrollMap,
          pendingReturn: state.recipePendingReturn,
          onPendingConsumed: () => { state.recipePendingReturn = null; },
          chipSelector: '[data-rsub]',
          folderAttr: 'rsub',
        });
      }
    }
  }

  const treeBox = $('recipe-folder-tree');
  if (treeBox) {
    const renderNode = (node, depth = 0) => {
      const hasKids = node.children.length > 0;
      const expanded = node.path === '' || state.recipeExpandedFolders.has(node.path) || (currentPath && currentPath.startsWith(`${node.path}/`));
      const isAct = currentPath === node.path;
      const pad = 8 + depth * 14;
      const arrow = hasKids
        ? `<span class="lora-tree-arrow ${expanded ? 'open' : ''}" data-rexp="${escapeHtml(node.path)}">▸</span>`
        : '<span class="lora-tree-arrow leaf"></span>';
      const cnt = node.totalCount ? `<span class="lora-tree-node-cnt">${node.totalCount}</span>` : '';
      let html = `<div class="lora-tree-row ${isAct ? 'active' : ''}" style="padding-left:${pad}px" data-rtree="${escapeHtml(node.path)}">${arrow}<span class="lora-tree-label">${escapeHtml(node.path === '' ? '全部配方' : node.name)}</span>${cnt}</div>`;
      if (hasKids && expanded) html += node.children.map((ch) => renderNode(ch, depth + 1)).join('');
      return html;
    };
    treeBox.innerHTML = renderNode(rootNode, 0);
    treeBox.querySelectorAll('[data-rexp]').forEach((el) => el.addEventListener('click', (e) => {
      e.stopPropagation();
      const p = el.dataset.rexp || '';
      if (state.recipeExpandedFolders.has(p)) state.recipeExpandedFolders.delete(p);
      else state.recipeExpandedFolders.add(p);
      renderRecipeFolderNavigation();
    }));
    treeBox.querySelectorAll('[data-rtree]').forEach((row) => row.addEventListener('click', () => {
      const p = row.dataset.rtree || '';
      if (window.innerWidth < 760) state.recipeTreeOpen = false;
      selectRecipeFolder(p);
    }));
  }
}

function selectRecipeFolder(folderPath) {
  ensureRecipeFolderState();
  const prevFolder = normalizeFolderPath(state.recipeFolder || '');
  const norm = normalizeFolderPath(folderPath || '');
  const subStrip = $('recipe-subfolder-strip');

  if (prevFolder !== norm) {
    if (subStrip && subStrip.clientWidth > 0) {
      state.recipeStripScrollMap.set(prevFolder, subStrip.scrollLeft);
    }
    const returnChild = getDirectChildFolderPath(norm, prevFolder);
    if (returnChild) {
      state.recipePendingReturn = { targetFolder: norm, focusChildPath: returnChild };
      state.recipeLastVisitedChild = returnChild;
    } else {
      state.recipePendingReturn = null;
      state.recipeLastVisitedChild = '';
    }
  }

  state.recipeFolder = norm;
  renderRecipeFolderNavigation();
  loadRecipePickerList({ refreshFolders: false });
}

async function persistLocalComfyRecipes() {
  if (!Array.isArray(state.localComfyRecipes)) state.localComfyRecipes = [];
  await db.setSetting('local_comfy_recipes', state.localComfyRecipes).catch(() => {});
  updateRecipeSourceTabsUi();
}

function updateRecipeSourceTabsUi() {
  const src = state.recipeSource === 'local' ? 'local' : 'lm';
  const countEl = $('recipe-local-count');
  if (countEl) countEl.textContent = String(Array.isArray(state.localComfyRecipes) ? state.localComfyRecipes.length : 0);
  document.querySelectorAll('#recipe-source-tabs .recipe-source-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.recipeSrc === src);
  });
  const isLocal = src === 'local';
  const pathBar = $('recipe-path-bar');
  const subStrip = $('recipe-subfolder-strip');
  const sidebar = $('recipe-folder-sidebar');
  const treeToggle = $('btn-toggle-recipe-tree');
  const refreshBtn = $('btn-refresh-recipes');
  if (pathBar) pathBar.style.display = isLocal ? 'none' : '';
  if (subStrip && isLocal) subStrip.style.display = 'none';
  if (sidebar) sidebar.style.display = isLocal ? 'none' : '';
  if (treeToggle) treeToggle.style.display = isLocal ? 'none' : '';
  if (refreshBtn) refreshBtn.style.display = isLocal ? 'none' : '';
}

function setRecipePickerSource(src) {
  state.recipeSource = src === 'local' ? 'local' : 'lm';
  updateRecipeSourceTabsUi();
  if (state.recipeSource === 'local') {
    renderLocalRecipePickerGrid();
  } else {
    renderRecipeFolderNavigation();
    loadRecipePickerList({ refreshFolders: !state.recipeFolders?.length });
  }
}

function renderLocalRecipePickerGrid() {
  const statusEl = $('recipe-picker-status');
  const grid = $('recipe-picker-grid');
  const list = Array.isArray(state.localComfyRecipes) ? [...state.localComfyRecipes] : [];
  const q = ($('recipe-search-input')?.value || '').trim().toLowerCase();
  const filtered = q
    ? list.filter((r) => {
        const hay = [
          r.title,
          r.baseModel,
          ...(Array.isArray(r.tags) ? r.tags : []),
          ...(Array.isArray(r.loras) ? r.loras.map((l) => `${l.name || ''} ${l.fileName || ''}`) : []),
        ].join(' ').toLowerCase();
        return hay.includes(q);
      })
    : list;
  filtered.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  if (statusEl) {
    statusEl.textContent = `APP 本地配方 · 共 ${filtered.length} 套（离线可用，点「仅套用 LoRA」可保留当前 OC）`;
  }
  if (!filtered.length) {
    grid.innerHTML = `<div class="empty-state">${q ? '没有匹配搜索词的本地配方' : '还没有保存过 APP 本地配方。<br/>在右侧参数栏调好 LoRA 组合后，点「存为配方」即可收藏到这里。'}</div>`;
    return;
  }
  grid.innerHTML = filtered.map((r) => {
    const pills = (r.loras || []).map((l) => `<span class="recipe-lora-pill">${escapeHtml(l.name || l.fileName)} : ${Number(l.strength ?? 0.8).toFixed(2)}</span>`).join('');
    const tagPills = (Array.isArray(r.tags) ? r.tags : []).slice(0, 4).map((t) => `<span class="meta-tag">#${escapeHtml(t)}</span>`).join('');
    const thumbHtml = r.previewDataUrl
      ? `<img class="comfy-preview-media loaded" src="${r.previewDataUrl}" alt="${escapeHtml(r.title)}" />`
      : (r.previewUrl ? buildComfyPreviewHtml(r.previewUrl, r.title, '无图') : '<div class="lm-card-placeholder">无封面</div>');
    return `<div class="recipe-card" data-local-rid="${escapeHtml(r.id)}">
      <div class="recipe-thumb">${thumbHtml}</div>
      <div class="recipe-info">
        <div class="recipe-title-row">
          <div class="recipe-title">${escapeHtml(r.title)}</div>
          ${r.baseModel ? `<span class="meta-tag">${escapeHtml(r.baseModel)}</span>` : ''}
        </div>
        ${tagPills ? `<div class="recipe-loras">${tagPills}</div>` : ''}
        <div class="recipe-loras">${pills || '<span class="hint-text">无 LoRA 记录</span>'}</div>
        <div class="recipe-actions">
          <button class="btn-soft sm btn-apply-recipe-loras">仅套用 LoRA</button>
          <button class="btn-primary sm btn-apply-recipe-full">完整套用</button>
          <button type="button" class="recipe-card-local-del" title="删除此本地配方">删除</button>
        </div>
      </div>
    </div>`;
  }).join('');
  grid.querySelectorAll('.recipe-card').forEach((card) => {
    const rid = card.dataset.localRid;
    const recipe = (state.localComfyRecipes || []).find((r) => r.id === rid);
    if (!recipe) return;
    card.querySelector('.btn-apply-recipe-loras')?.addEventListener('click', () => applyRecipe(recipe, 'loras'));
    card.querySelector('.btn-apply-recipe-full')?.addEventListener('click', () => applyRecipe(recipe, 'full'));
    card.querySelector('.recipe-card-local-del')?.addEventListener('click', async (e) => {
      e.stopPropagation();
      state.localComfyRecipes = (state.localComfyRecipes || []).filter((r) => r.id !== rid);
      await persistLocalComfyRecipes();
      renderLocalRecipePickerGrid();
      showToast(`已删除本地配方「${recipe.title}」`);
    });
  });
  hydrateComfyPreviews(grid, document.querySelector('#modal-recipe-picker .lora-picker-main'));
}

async function openRecipePicker() {
  const hasHost = Boolean(state.settings.comfy.serverUrl?.trim());
  const hasLocal = Array.isArray(state.localComfyRecipes) && state.localComfyRecipes.length > 0;
  if (!hasHost && !hasLocal) {
    showToast('请先在设置里填好本地 ComfyUI 地址，或先保存一套 APP 本地配方');
    openSettingsModal('comfy');
    return;
  }
  if (hasHost) {
    const host = state.settings.comfy.serverUrl.trim();
    if (state.comfyPreviewHost && state.comfyPreviewHost !== host) {
      clearComfyPreviewCache();
    }
    state.comfyPreviewHost = host;
  }
  if (!hasHost) state.recipeSource = 'local';
  else if (state.recipeSource !== 'local') state.recipeSource = 'lm';
  ensureRecipeFolderState();
  $('modal-recipe-picker').style.display = 'flex';
  updateRecipeSourceTabsUi();
  if (state.recipeSource === 'local') {
    renderLocalRecipePickerGrid();
  } else {
    renderRecipeFolderNavigation();
    await loadRecipePickerList({ refreshFolders: true });
  }
}

async function loadRecipePickerList({ refreshFolders = false } = {}) {
  if (state.recipeSource === 'local') {
    renderLocalRecipePickerGrid();
    return;
  }
  ensureRecipeFolderState();
  const statusEl = $('recipe-picker-status'), grid = $('recipe-picker-grid');
  if (!state.settings.comfy.serverUrl?.trim()) {
    statusEl.textContent = '尚未配置本地 ComfyUI 地址，可切换到「APP 本地配方」查看离线收藏';
    grid.innerHTML = '<div class="empty-state">尚未配置本地 ComfyUI 地址</div>';
    return;
  }
  const seq = ++state.recipeRequestSeq;
  statusEl.textContent = '正在从 LoRA Manager 拉取你的配方...'; grid.innerHTML = '';
  try {
    const search = $('recipe-search-input').value.trim();
    if (refreshFolders || !state.recipeFolders.length) {
      const fRes = await fetchComfyRecipeFolders(state.settings.comfy.serverUrl);
      if (seq !== state.recipeRequestSeq) return;
      if (fRes.folders.length) state.recipeFolders = fRes.folders;
    }
    const res = await fetchLoraManagerRecipes(state.settings.comfy.serverUrl, {
      search,
      folder: state.recipeFolder,
      recursive: state.recipeRecursive,
      sort: state.recipeSort,
    });
    if (seq !== state.recipeRequestSeq) return;
    if (res.folders?.length) {
      state.recipeFolders = Array.from(new Set([...state.recipeFolders, ...res.folders])).sort((a, b) => a.localeCompare(b, 'zh-CN'));
    }
    if (res.allItemsCountByFolder && !state.recipeFolder && !search) {
      state.recipeFolderCounts = res.allItemsCountByFolder;
    }
    state.recipeCatalog = res.items;
    renderRecipeFolderNavigation();
    const loc = state.recipeFolder ? `「${state.recipeFolder}」` : '全部目录';
    const sortLabel = state.recipeSort === 'date_asc' ? '时间最旧' : '时间最新';
    statusEl.textContent = `${loc} · ${sortLabel} · 共 ${res.items.length} 套配方（点「仅套用 LoRA」可保留当前 OC）`;
    renderRecipePickerGrid();
  } catch (err) {
    if (seq !== state.recipeRequestSeq) return;
    statusEl.textContent = err.message;
  }
}

function renderRecipePickerGrid() {
  const grid = $('recipe-picker-grid');
  if (!state.recipeCatalog.length) { grid.innerHTML = '<div class="empty-state">暂未找到配方，请确认已在电脑的 LoRA Manager 中保存过配方</div>'; return; }
  grid.innerHTML = state.recipeCatalog.map((r, idx) => {
    const pills = (r.loras || []).map((l) => `<span class="recipe-lora-pill ${l.missing ? 'missing' : ''}">${l.missing ? '缺 ' : ''}${escapeHtml(l.name)} : ${Number(l.strength).toFixed(2)}</span>`).join('');
    return `<div class="recipe-card" data-ridx="${idx}">
      <div class="recipe-thumb">${buildComfyPreviewHtml(r.previewUrl, r.title, '无图', r.previewFallbacks)}</div>
      <div class="recipe-info">
        <div class="recipe-title-row"><div class="recipe-title">${escapeHtml(r.title)}</div>${r.baseModel ? `<span class="meta-tag">${escapeHtml(r.baseModel)}</span>` : ''}</div>
        <div class="recipe-loras">${pills || '<span class="hint-text">无 LoRA 记录</span>'}</div>
        <div class="recipe-actions"><button class="btn-soft sm btn-apply-recipe-loras">仅套用 LoRA</button><button class="btn-primary sm btn-apply-recipe-full">完整套用</button></div>
      </div>
    </div>`;
  }).join('');
  grid.querySelectorAll('.recipe-card').forEach((card) => {
    const recipe = state.recipeCatalog[Number(card.dataset.ridx)]; if (!recipe) return;
    card.querySelector('.btn-apply-recipe-loras')?.addEventListener('click', () => applyRecipe(recipe, 'loras'));
    card.querySelector('.btn-apply-recipe-full')?.addEventListener('click', () => applyRecipe(recipe, 'full'));
  });
  hydrateComfyPreviews(grid, document.querySelector('#modal-recipe-picker .lora-picker-main'));
}
function applyRecipe(recipe, mode = 'loras') {
  const validLoras = (recipe.loras || []).filter((l) => !l.missing);
  const missingCount = (recipe.loras || []).length - validLoras.length;
  setActiveLoraList(validLoras.map((l) => ({ name: l.name, fileName: l.fileName, rawFileName: l.rawFileName, strength: l.strength, clipStrength: l.clipStrength, enabled: l.enabled !== false, triggerWords: l.triggerWords || [], previewUrl: l.previewUrl || '', baseModel: recipe.baseModel || '' })));
  if (mode === 'full') {
    if (recipe.prompt) $('input-scene-tags').value = recipe.prompt;
    if (recipe.steps) state.settings.comfy.steps = recipe.steps;
    if (recipe.cfg) state.settings.comfy.cfg = recipe.cfg;
    if (recipe.sampler) state.settings.comfy.sampler = recipe.sampler;
    if (recipe.scheduler) state.settings.comfy.scheduler = recipe.scheduler;
    if (recipe.checkpoint) {
      const mDiff = (state.settings.comfy.cachedDiffusionModels || []).find((m) => m.toLowerCase().includes(recipe.checkpoint.toLowerCase()));
      const mCkpt = (state.settings.comfy.cachedCheckpoints || []).find((m) => m.toLowerCase().includes(recipe.checkpoint.toLowerCase()));
      if (mDiff) { state.settings.comfy.checkpoint = mDiff; state.settings.comfy.baseModelType = 'diffusion'; }
      else if (mCkpt) { state.settings.comfy.checkpoint = mCkpt; state.settings.comfy.baseModelType = 'checkpoint'; }
    }
    updatePromptPreview();
  }
  persistComfySettings(); renderComfyStudioPanel(); renderEnginePresetStrip(); $('modal-recipe-picker').style.display = 'none';
  const warn = missingCount > 0 ? `（跳过 ${missingCount} 个本地缺失 LoRA）` : '';
  showToast(mode === 'full' ? `已完整套用配方「${recipe.title}」${warn}` : `已套用配方中的 ${validLoras.length} 个 LoRA${warn}`, 3200);
}

const saveComfyRecipeDraft = {
  target: 'lm',
  coverDataUrl: '',
};

function generateFallbackRecipeCover(title, loras) {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 480;
    canvas.height = 640;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    const grad = ctx.createLinearGradient(0, 0, 480, 640);
    grad.addColorStop(0, '#5658e5');
    grad.addColorStop(1, '#1d2138');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 480, 640);
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.beginPath();
    ctx.arc(390, 120, 140, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 34px sans-serif';
    ctx.fillText(String(title || 'LoRA 配方').slice(0, 14), 36, 280);
    ctx.fillStyle = 'rgba(255,255,255,0.78)';
    ctx.font = '20px sans-serif';
    const names = (loras || []).slice(0, 5).map((l) => `${l.name || l.fileName} (${Number(l.strength ?? 0.8).toFixed(2)})`);
    names.forEach((line, i) => {
      ctx.fillText(line.slice(0, 26), 36, 340 + i * 34);
    });
    return canvas.toDataURL('image/png');
  } catch {
    return '';
  }
}

function getSaveRecipeTargetLoras() {
  const all = getActiveLoraList();
  const includeDisabled = Boolean($('chk-save-recipe-include-disabled')?.checked);
  return includeDisabled ? all : all.filter((l) => l.enabled !== false);
}

function renderSaveRecipeCoverBox() {
  const box = $('save-recipe-cover-preview');
  if (!box) return;
  if (saveComfyRecipeDraft.coverDataUrl) {
    box.innerHTML = `<img src="${saveComfyRecipeDraft.coverDataUrl}" alt="配方封面预览" />`;
  } else {
    box.innerHTML = '<span class="hint-text">默认封面</span>';
  }
}

function renderSaveRecipeLoraPreview() {
  const list = getSaveRecipeTargetLoras();
  const labelEl = $('save-recipe-lora-label');
  const box = $('save-recipe-lora-preview');
  if (labelEl) labelEl.textContent = `包含的 LoRA（${list.length} 个）`;
  if (!box) return;
  if (!list.length) {
    box.innerHTML = '<span class="hint-text">当前没有已勾选的 LoRA，可勾选右侧「含未勾选」或先启用至少一条 LoRA</span>';
    return;
  }
  box.innerHTML = list.map((l) => {
    const off = l.enabled === false;
    return `<span class="recipe-lora-pill ${off ? 'missing' : ''}">${escapeHtml(l.name || l.fileName)} : ${Number(l.strength ?? 0.8).toFixed(2)}</span>`;
  }).join('');
}

function setSaveRecipeTarget(target) {
  saveComfyRecipeDraft.target = target === 'local' || target === 'both' ? target : 'lm';
  document.querySelectorAll('#save-recipe-target-group .save-recipe-target-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.target === saveComfyRecipeDraft.target);
  });
}

function openSaveComfyRecipeModal() {
  const allLoras = getActiveLoraList();
  if (!allLoras.length) {
    showToast('当前列表还没有 LoRA，先挑几个再来存配方吧');
    return;
  }
  const topo = getComfyWorkflowTopologyInfo();
  const stageBadge = $('save-recipe-stage-badge');
  if (stageBadge) {
    if (topo.isMultiLora && topo.activeStage?.label) {
      stageBadge.textContent = topo.activeStage.label;
      stageBadge.style.display = 'inline-block';
    } else {
      stageBadge.style.display = 'none';
    }
  }
  const hasHost = Boolean(state.settings.comfy.serverUrl?.trim());
  setSaveRecipeTarget(hasHost ? 'lm' : 'local');

  const nameInput = $('input-save-recipe-name');
  const tagsInput = $('input-save-recipe-tags');
  const incChk = $('chk-save-recipe-include-disabled');
  if (incChk) incChk.checked = false;
  const enabledLoras = allLoras.filter((l) => l.enabled !== false);
  const firstLora = enabledLoras[0] || allLoras[0];
  if (nameInput) nameInput.value = firstLora ? `${firstLora.name || firstLora.fileName} 组合` : '';
  if (tagsInput) tagsInput.value = '';

  saveComfyRecipeDraft.coverDataUrl = state.lastResult?.imageDataUrl || state.gallery?.[0]?.imageDataUrl || '';
  const strip = $('save-recipe-gallery-strip');
  if (strip) strip.style.display = 'none';

  renderSaveRecipeCoverBox();
  renderSaveRecipeLoraPreview();
  $('modal-save-comfy-recipe').style.display = 'flex';
  setTimeout(() => nameInput?.select(), 60);
}

async function handleConfirmSaveComfyRecipe() {
  const name = ($('input-save-recipe-name')?.value || '').trim();
  if (!name) {
    showToast('请先填写配方名称');
    $('input-save-recipe-name')?.focus();
    return;
  }
  const loras = getSaveRecipeTargetLoras();
  if (!loras.length) {
    showToast('请至少包含 1 个 LoRA');
    return;
  }
  const target = saveComfyRecipeDraft.target;
  const host = (state.settings.comfy.serverUrl || '').trim();
  if ((target === 'lm' || target === 'both') && !host) {
    showToast('尚未配置本地 ComfyUI 地址，可改为存到「APP 本地」');
    return;
  }
  const rawTags = ($('input-save-recipe-tags')?.value || '').trim();
  const tags = rawTags ? rawTags.split(/[,，、\s]+/).map((t) => t.trim()).filter(Boolean) : [];
  const baseModel = loras.find((l) => l.baseModel)?.baseModel || state.settings.comfy.checkpoint || '';
  const coverDataUrl = saveComfyRecipeDraft.coverDataUrl || generateFallbackRecipeCover(name, loras);

  const btn = $('btn-confirm-save-recipe');
  if (btn) { btn.disabled = true; btn.textContent = '保存中...'; }

  const savedPlaces = [];
  let lmError = '';

  try {
    if (target === 'lm' || target === 'both') {
      try {
        await saveLoraManagerRecipe(host, {
          name,
          tags,
          loras,
          baseModel,
          imageDataUrl: coverDataUrl,
          genParams: {
            prompt: ($('input-scene-tags')?.value || '').trim(),
            steps: state.settings.comfy.steps,
            cfg_scale: state.settings.comfy.cfg,
            sampler: state.settings.comfy.sampler,
            size: `${state.settings.comfy.width || 832}x${state.settings.comfy.height || 1216}`,
          },
        });
        savedPlaces.push('LoRA Manager');
      } catch (err) {
        lmError = err?.message || '写入 LoRA Manager 失败';
      }
    }

    if (target === 'local' || target === 'both') {
      let thumbDataUrl = coverDataUrl;
      if (thumbDataUrl && thumbDataUrl.length > 260000) {
        try { thumbDataUrl = await compressImageDataUrl(thumbDataUrl, 540, 0.82); } catch {}
      }
      const localRecord = {
        id: `local_recipe_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        title: name,
        tags,
        baseModel,
        checkpoint: state.settings.comfy.checkpoint || '',
        prompt: ($('input-scene-tags')?.value || '').trim(),
        steps: state.settings.comfy.steps,
        cfg: state.settings.comfy.cfg,
        sampler: state.settings.comfy.sampler,
        scheduler: state.settings.comfy.scheduler,
        previewDataUrl: thumbDataUrl,
        previewUrl: '',
        loras: loras.map((l) => ({
          name: l.name || l.fileName,
          fileName: l.fileName,
          rawFileName: l.rawFileName,
          strength: Number(l.strength ?? 0.8),
          clipStrength: Number(l.clipStrength ?? l.strength ?? 0.8),
          enabled: l.enabled !== false,
          triggerWords: Array.isArray(l.triggerWords) ? l.triggerWords : [],
          previewUrl: l.previewUrl || '',
        })),
        createdAt: Date.now(),
      };
      state.localComfyRecipes = [localRecord, ...(Array.isArray(state.localComfyRecipes) ? state.localComfyRecipes : [])];
      await persistLocalComfyRecipes();
      savedPlaces.push('APP 本地配方');
    }

    if (savedPlaces.length) {
      $('modal-save-comfy-recipe').style.display = 'none';
      const msg = lmError
        ? `已存到 ${savedPlaces.join('、')}（LoRA Manager 写入失败：${lmError}）`
        : `已将配方「${name}」保存到 ${savedPlaces.join(' 与 ')}`;
      showToast(msg, lmError ? 4200 : 2800);
    } else {
      showToast(lmError || '保存配方失败', 4000);
    }
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '保存配方'; }
  }
}
/* ==================== 核心动作：视觉反推 & 双引擎生图 ==================== */
async function handleRunVision() {
  if (!state.refImageDataUrl) {
    showToast('请先选择一张参考图');
    return;
  }
  const btn = $('btn-run-vision');
  btn.disabled = true;
  btn.textContent = '反推中...';
  $('ref-summary-text').textContent = '正在分析画面构图、光影与氛围，请稍候...';

  try {
    const defSkill = state.promptSkills.find((s) => s.id === state.defaultVisionSkillId);
    const res = await reversePromptImage({
      imageDataUrl: state.refImageDataUrl,
      visionConfig: state.settings.vision,
      keepRefOutfit: $('chk-keep-ref-outfit').checked,
      customSkillPrompt: defSkill ? defSkill.content : '',
    });
    $('input-scene-tags').value = res.sceneTags;
    $('ref-summary-text').textContent = res.summaryZh;

    const ratioMap = {
      portrait: [832, 1216],
      landscape: [1216, 832],
      square: [1024, 1024],
    };
    const pair = ratioMap[res.suggestedRatio];
    if (pair) setCanvasSize(pair[0], pair[1]);

    updatePromptPreview();
    showToast('反推完成，已自动填入场景标签');
  } catch (err) {
    $('ref-summary-text').textContent = `反推失败：${err.message || '请检查 AI 接口与所选模型是否支持看图'}`;
    showToast(err.message || '视觉反推失败', 5200);
  } finally {
    btn.disabled = false;
    btn.textContent = '开始反推';
  }
}

const MIN_CANVAS_SIZE = 64;
const MAX_CANVAS_SIZE = 4096;

function clampCanvasDim(val, fallback) {
  const num = Math.round(Number(val));
  if (!Number.isFinite(num) || num <= 0) return fallback;
  return Math.min(MAX_CANVAS_SIZE, Math.max(MIN_CANVAS_SIZE, num));
}

function formatCanvasSizeHint(w, h) {
  if (!w || !h) return '';
  const gcd = (a, b) => (b === 0 ? a : gcd(b, a % b));
  const d = gcd(w, h);
  const rw = Math.round(w / d);
  const rh = Math.round(h / d);
  const orientation = w === h ? '方图' : w > h ? '横图' : '竖图';
  if (rw <= 21 && rh <= 21) return `${orientation} · ${rw}:${rh}`;
  const ratio = w >= h
    ? (w / h).toFixed(2).replace(/\.?0+$/, '')
    : (h / w).toFixed(2).replace(/\.?0+$/, '');
  return w >= h ? `${orientation} · ${ratio}:1` : `${orientation} · 1:${ratio}`;
}

function persistCanvasSize() {
  return Promise.all([
    db.setSetting('nai', state.settings.nai).catch(() => {}),
    db.setSetting('comfy', state.settings.comfy).catch(() => {}),
  ]);
}

function setCanvasSize(w, h, { persist = true, syncInputs = true } = {}) {
  const fallbackW = clampCanvasDim(state.settings.nai.width, 832);
  const fallbackH = clampCanvasDim(state.settings.nai.height, 1216);
  const width = clampCanvasDim(w, fallbackW);
  const height = clampCanvasDim(h, fallbackH);

  state.settings.nai.width = width;
  state.settings.nai.height = height;
  state.settings.comfy.width = width;
  state.settings.comfy.height = height;

  if (syncInputs) {
    const wInput = $('input-size-width');
    const hInput = $('input-size-height');
    if (wInput) wInput.value = String(width);
    if (hInput) hInput.value = String(height);
  }
  const hint = $('ins-ratio-hint');
  if (hint) hint.textContent = formatCanvasSizeHint(width, height);
  renderCanvasSizePresetStrip();
  if (persist) persistCanvasSize();
  return { width, height };
}

function syncCanvasSizeFromInputs({ persist = true } = {}) {
  const wVal = $('input-size-width')?.value;
  const hVal = $('input-size-height')?.value;
  return setCanvasSize(wVal, hVal, { persist, syncInputs: true });
}

function swapCanvasSize() {
  const curW = clampCanvasDim($('input-size-width')?.value, state.settings.nai.width || 832);
  const curH = clampCanvasDim($('input-size-height')?.value, state.settings.nai.height || 1216);
  const swapBtn = $('btn-swap-size');
  if (swapBtn) swapBtn.classList.toggle('swapped');
  setCanvasSize(curH, curW, { persist: true, syncInputs: true });
}

function openComfyReviewModal(review) {
  return new Promise((resolve) => {
    const modal = $('modal-comfy-review');
    const badgeEl = $('comfy-review-badge');
    const timerEl = $('comfy-review-timer');
    const instEl = $('comfy-review-instructions');
    const stageEl = $('comfy-review-stage');
    const hintEl = $('comfy-review-hint');
    const cancelBtn = $('btn-comfy-review-cancel');
    const rerollBtn = $('btn-comfy-review-reroll');
    const confirmBtn = $('btn-comfy-review-confirm');
    const minBtn = $('btn-comfy-review-minimize');
    const reopenPill = $('comfy-review-reopen-pill');
    const reopenText = $('comfy-review-reopen-text');

    if (!modal || !stageEl || !confirmBtn) {
      resolve({ action: 'confirm', selected: [0] });
      return;
    }

    const images = Array.isArray(review?.images) ? review.images : [];
    const isSingleMode = review?.selectionMode === 'single';
    const selectedSet = new Set(
      Array.isArray(review?.selected) && review.selected.length
        ? review.selected.filter((i) => i >= 0 && i < images.length)
        : (images.length === 1 ? [0] : [0])
    );

    if (badgeEl) {
      badgeEl.textContent = review?.provider === 'easyuse' ? 'Easy-Use 选图' : 'Aaalice 选图';
    }
    if (instEl) {
      if (review?.instructions) {
        instEl.textContent = review.instructions;
        instEl.style.display = 'block';
      } else {
        instEl.style.display = 'none';
      }
    }

    const updateSelectionUi = () => {
      const count = selectedSet.size;
      confirmBtn.disabled = images.length > 0 && count === 0;
      if (images.length <= 1) {
        confirmBtn.textContent = '满意，继续';
        if (hintEl) hintEl.textContent = '确认满意后将继续执行后续放大 / 精修节点';
      } else {
        confirmBtn.textContent = count > 0 ? `继续 (${count})` : '请先选图';
        if (hintEl) hintEl.textContent = isSingleMode
          ? `共 ${images.length} 张候选图，点击选择 1 张继续后续流程`
          : `共 ${images.length} 张候选图，已选 ${count} 张（点击可多选或取消）`;
      }
      stageEl.querySelectorAll('.comfy-review-card').forEach((card) => {
        const idx = Number(card.dataset.idx);
        const on = selectedSet.has(idx);
        card.classList.toggle('selected', on);
        const chk = card.querySelector('.comfy-review-card-chk');
        if (chk) chk.textContent = on ? '✓' : '';
      });
    };

    if (images.length <= 1) {
      const first = images[0];
      stageEl.innerHTML = first
        ? `<div class="comfy-review-single">
            <img src="${first.dataUrl}" alt="阶段预览图" />
            <span class="comfy-review-dim" style="display:none;"></span>
          </div>`
        : '<div class="empty-state">未收到预览图，可直接确认继续或中止</div>';
      const imgEl = stageEl.querySelector('.comfy-review-single img');
      const dimEl = stageEl.querySelector('.comfy-review-dim');
      if (imgEl && dimEl) {
        const showDim = () => {
          if (imgEl.naturalWidth > 0 && imgEl.naturalHeight > 0) {
            dimEl.textContent = `${imgEl.naturalWidth}×${imgEl.naturalHeight}`;
            dimEl.style.display = 'block';
          }
        };
        if (imgEl.complete) showDim();
        else imgEl.addEventListener('load', showDim, { once: true });
      }
    } else {
      stageEl.innerHTML = `<div class="comfy-review-grid">${images.map((im, i) => `
        <button type="button" class="comfy-review-card ${selectedSet.has(i) ? 'selected' : ''}" data-idx="${i}">
          <img src="${im.dataUrl}" alt="候选图 ${i + 1}" />
          <span class="comfy-review-card-idx">#${i + 1}</span>
          <span class="comfy-review-card-chk">${selectedSet.has(i) ? '✓' : ''}</span>
        </button>`).join('')}</div>`;
      stageEl.querySelectorAll('.comfy-review-card').forEach((card) => {
        card.addEventListener('click', () => {
          const idx = Number(card.dataset.idx);
          if (isSingleMode) {
            selectedSet.clear();
            selectedSet.add(idx);
          } else if (selectedSet.has(idx)) {
            selectedSet.delete(idx);
          } else {
            selectedSet.add(idx);
          }
          updateSelectionUi();
        });
      });
    }

    updateSelectionUi();

    let countdownTimer = null;
    if (timerEl) {
      const deadline = Number(review?.deadlineEpochMs) || 0;
      if (deadline > Date.now()) {
        const tick = () => {
          const remSec = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
          const m = Math.floor(remSec / 60);
          const s = String(remSec % 60).padStart(2, '0');
          timerEl.textContent = `剩余 ${m}:${s}`;
          if (reopenText) reopenText.textContent = `有待选图 · 点此继续 (${m}:${s})`;
        };
        tick();
        timerEl.style.display = 'inline-block';
        countdownTimer = setInterval(tick, 1000);
      } else {
        timerEl.style.display = 'none';
      }
    }

    let finished = false;
    const cleanupAndResolve = (action) => {
      if (finished) return;
      finished = true;
      if (countdownTimer) clearInterval(countdownTimer);
      cancelBtn.onclick = null;
      rerollBtn.onclick = null;
      confirmBtn.onclick = null;
      if (minBtn) minBtn.onclick = null;
      state._cancelActiveReview = null;
      if (reopenPill) {
        reopenPill.onclick = null;
        reopenPill.style.display = 'none';
      }
      modal.style.display = 'none';
      const sorted = Array.from(selectedSet).sort((a, b) => a - b);
      resolve({ action, selected: sorted });
    };

    if (minBtn) {
      minBtn.onclick = () => {
        if (finished) return;
        modal.style.display = 'none';
        if (reopenPill) reopenPill.style.display = 'inline-flex';
      };
    }
    if (reopenPill) {
      reopenPill.style.display = 'none';
      if (reopenText && !(Number(review?.deadlineEpochMs) > Date.now())) {
        reopenText.textContent = '有待选图 · 点此继续';
      }
      reopenPill.onclick = () => {
        if (finished) return;
        reopenPill.style.display = 'none';
        modal.style.display = 'flex';
      };
    }
    state._cancelActiveReview = (act = 'cancel') => cleanupAndResolve(act);
    cancelBtn.onclick = () => cleanupAndResolve('cancel');
    rerollBtn.onclick = () => cleanupAndResolve('reroll');
    confirmBtn.onclick = () => cleanupAndResolve('confirm');
    modal.style.display = 'flex';
    triggerGenNotificationSound('review');
  });
}

function getEffectiveSoundConfig() {
  return { ...DEFAULT_SETTINGS.sound, ...(state.settings.sound || {}) };
}

function triggerGenNotificationSound(kind = 'complete') {
  const snd = getEffectiveSoundConfig();
  if (kind === 'review') {
    if (snd.onReview === false) return;
  } else {
    if (snd.enabled === false) return;
  }
  playNotificationSound({
    preset: snd.preset || 'chime',
    volume: snd.volume ?? 0.75,
    kind,
    vibrate: Boolean(snd.vibrate),
  }).catch(() => {});
}

const compareUiState = {
  mode: 'slider', // 'slider' | 'hold'
  splitPct: 50,
  scale: 1,
  tx: 0,
  ty: 0,
  peeking: false,
  draggingSlider: false,
  pinchActive: false,
  pinchStartDist: 0,
  pinchStartScale: 1,
  pinchStartMidX: 0,
  pinchStartMidY: 0,
  pinchStartTx: 0,
  pinchStartTy: 0,
  naturalW: 0,
  naturalH: 0,
};

function fitCompareFrameToStage() {
  const stage = $('compare-stage');
  const frame = $('compare-frame');
  const afterImg = $('compare-img-after');
  if (!stage || !frame || !afterImg) return;
  const nw = afterImg.naturalWidth || compareUiState.naturalW;
  const nh = afterImg.naturalHeight || compareUiState.naturalH;
  if (!nw || !nh) return;
  compareUiState.naturalW = nw;
  compareUiState.naturalH = nh;
  const rect = stage.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const ratio = Math.min(rect.width / nw, rect.height / nh);
  const w = Math.max(1, Math.round(nw * ratio));
  const h = Math.max(1, Math.round(nh * ratio));
  frame.style.width = `${w}px`;
  frame.style.height = `${h}px`;
}

function applyCompareTransform() {
  const vp = $('compare-viewport');
  const zoomBtn = $('btn-compare-zoom-toggle');
  const resetBtn = $('btn-compare-reset');
  if (vp) {
    vp.style.transform = `translate3d(${compareUiState.tx}px, ${compareUiState.ty}px, 0) scale(${compareUiState.scale})`;
  }
  const zoomed = compareUiState.scale > 1.04 || Math.abs(compareUiState.tx) > 2 || Math.abs(compareUiState.ty) > 2;
  if (zoomBtn) zoomBtn.textContent = compareUiState.scale > 1.04 ? '1× 适配' : '2× 细节';
  if (resetBtn) resetBtn.style.display = zoomed ? 'inline-flex' : 'none';
}

function setCompareSplit(pct) {
  const clamped = Math.max(0, Math.min(100, pct));
  compareUiState.splitPct = clamped;
  const frame = $('compare-frame');
  if (frame) frame.style.setProperty('--split', `${clamped.toFixed(2)}%`);
}

function setComparePeeking(on) {
  compareUiState.peeking = Boolean(on);
  const frame = $('compare-frame');
  const pill = $('compare-hold-pill');
  if (frame) frame.classList.toggle('peeking', compareUiState.peeking);
  if (pill) pill.textContent = compareUiState.peeking ? '一采原图 · 松手回二采' : '二采成图 · 按住看一采';
}

function setCompareMode(mode) {
  compareUiState.mode = mode === 'hold' ? 'hold' : 'slider';
  const frame = $('compare-frame');
  const pill = $('compare-hold-pill');
  const hint = $('compare-hint');
  const isHold = compareUiState.mode === 'hold';
  if (frame) {
    frame.classList.toggle('mode-hold', isHold);
    if (!isHold) frame.classList.remove('peeking');
  }
  if (pill) {
    pill.style.display = isHold ? 'block' : 'none';
    pill.textContent = '二采成图 · 按住看一采';
  }
  if (hint) {
    hint.textContent = isHold
      ? '按住画面瞬切一采，松手切回二采 · 支持双指缩放'
      : '左右拖动分割线对比 · 支持双指缩放';
  }
  document.querySelectorAll('#compare-mode-seg .compare-seg-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.compareMode === compareUiState.mode);
  });
  setComparePeeking(false);
}

function resetCompareView() {
  compareUiState.scale = 1;
  compareUiState.tx = 0;
  compareUiState.ty = 0;
  applyCompareTransform();
}

function openPassCompareModal(beforeUrl, afterUrl) {
  if (!beforeUrl || !afterUrl) {
    showToast('当前成图没有可对比的一采预览图');
    return;
  }
  const modal = $('modal-pass-compare');
  const beforeImg = $('compare-img-before');
  const afterImg = $('compare-img-after');
  const tagBefore = $('compare-tag-before');
  const tagAfter = $('compare-tag-after');
  if (!modal || !beforeImg || !afterImg) return;

  compareUiState.naturalW = 0;
  compareUiState.naturalH = 0;
  resetCompareView();
  setCompareSplit(50);
  setCompareMode(compareUiState.mode || 'slider');

  if (tagBefore) tagBefore.textContent = '一采';
  if (tagAfter) tagAfter.textContent = '二采';

  beforeImg.onload = () => {
    if (tagBefore && beforeImg.naturalWidth > 0) {
      tagBefore.textContent = `一采 ${beforeImg.naturalWidth}×${beforeImg.naturalHeight}`;
    }
  };
  afterImg.onload = () => {
    if (tagAfter && afterImg.naturalWidth > 0) {
      tagAfter.textContent = `二采 ${afterImg.naturalWidth}×${afterImg.naturalHeight}`;
    }
    fitCompareFrameToStage();
  };

  beforeImg.src = beforeUrl;
  afterImg.src = afterUrl;
  modal.style.display = 'flex';
  requestAnimationFrame(() => fitCompareFrameToStage());
}

function bindSoundAndCompareEvents() {
  const getFormSoundConfig = () => {
    const activeBtn = document.querySelector('#sound-preset-grid .sound-preset-btn.active');
    const volNum = Number($('set-sound-volume')?.value || 75);
    return {
      preset: activeBtn?.dataset.soundPreset || 'chime',
      volume: Math.max(0.1, Math.min(1, volNum / 100)),
      vibrate: Boolean($('chk-sound-vibrate')?.checked),
    };
  };

  document.querySelectorAll('#sound-preset-grid .sound-preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#sound-preset-grid .sound-preset-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      unlockAudio();
      const cfg = getFormSoundConfig();
      playNotificationSound({ ...cfg, kind: 'complete' }).catch(() => {});
    });
  });

  $('set-sound-volume')?.addEventListener('input', (e) => {
    const val = Math.max(10, Math.min(100, Number(e.target.value) || 75));
    if ($('sound-volume-label')) $('sound-volume-label').textContent = `${val}%`;
  });

  $('btn-sound-test-complete')?.addEventListener('click', () => {
    unlockAudio();
    playNotificationSound({ ...getFormSoundConfig(), kind: 'complete' }).catch(() => {});
  });

  $('btn-sound-test-review')?.addEventListener('click', () => {
    unlockAudio();
    playNotificationSound({ ...getFormSoundConfig(), kind: 'review' }).catch(() => {});
  });

  $('btn-result-compare')?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!state.lastResult?.imageDataUrl || !state.lastFirstPassDataUrl) return;
    openPassCompareModal(state.lastFirstPassDataUrl, state.lastResult.imageDataUrl);
  });

  document.querySelectorAll('#compare-mode-seg .compare-seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => setCompareMode(btn.dataset.compareMode));
  });

  $('btn-compare-zoom-toggle')?.addEventListener('click', () => {
    if (compareUiState.scale > 1.04) {
      resetCompareView();
    } else {
      compareUiState.scale = 2;
      compareUiState.tx = 0;
      compareUiState.ty = 0;
      applyCompareTransform();
    }
  });

  $('btn-compare-reset')?.addEventListener('click', () => {
    resetCompareView();
    setCompareSplit(50);
  });

  window.addEventListener('resize', () => {
    if ($('modal-pass-compare')?.style.display === 'flex') {
      fitCompareFrameToStage();
    }
  });

  const stage = $('compare-stage');
  const frame = $('compare-frame');
  if (!stage || !frame) return;

  const updateSplitFromClientX = (clientX) => {
    const rect = frame.getBoundingClientRect();
    if (!rect.width) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setCompareSplit(pct);
  };

  // 触屏手势：双指缩放/平移 + 单指滑块或按住闪切
  stage.addEventListener('touchstart', (e) => {
    if (e.touches.length === 2) {
      e.preventDefault();
      compareUiState.draggingSlider = false;
      setComparePeeking(false);
      const [t1, t2] = e.touches;
      compareUiState.pinchActive = true;
      compareUiState.pinchStartDist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY) || 1;
      compareUiState.pinchStartScale = compareUiState.scale;
      compareUiState.pinchStartMidX = (t1.clientX + t2.clientX) / 2;
      compareUiState.pinchStartMidY = (t1.clientY + t2.clientY) / 2;
      compareUiState.pinchStartTx = compareUiState.tx;
      compareUiState.pinchStartTy = compareUiState.ty;
      return;
    }
    if (e.touches.length === 1 && !compareUiState.pinchActive) {
      e.preventDefault();
      if (compareUiState.mode === 'hold') {
        setComparePeeking(true);
      } else {
        compareUiState.draggingSlider = true;
        updateSplitFromClientX(e.touches[0].clientX);
      }
    }
  }, { passive: false });

  stage.addEventListener('touchmove', (e) => {
    if (e.touches.length === 2 && compareUiState.pinchActive) {
      e.preventDefault();
      const [t1, t2] = e.touches;
      const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY) || 1;
      const nextScale = Math.max(1, Math.min(4, compareUiState.pinchStartScale * (dist / compareUiState.pinchStartDist)));
      const midX = (t1.clientX + t2.clientX) / 2;
      const midY = (t1.clientY + t2.clientY) / 2;
      compareUiState.scale = nextScale;
      if (nextScale <= 1.02) {
        compareUiState.tx = 0;
        compareUiState.ty = 0;
      } else {
        const maxPan = 240 * nextScale;
        compareUiState.tx = Math.max(-maxPan, Math.min(maxPan, compareUiState.pinchStartTx + (midX - compareUiState.pinchStartMidX)));
        compareUiState.ty = Math.max(-maxPan, Math.min(maxPan, compareUiState.pinchStartTy + (midY - compareUiState.pinchStartMidY)));
      }
      applyCompareTransform();
      return;
    }
    if (e.touches.length === 1 && compareUiState.draggingSlider && compareUiState.mode === 'slider') {
      e.preventDefault();
      updateSplitFromClientX(e.touches[0].clientX);
    }
  }, { passive: false });

  const endTouch = (e) => {
    if (e.touches.length < 2) {
      compareUiState.pinchActive = false;
    }
    if (e.touches.length === 0) {
      compareUiState.draggingSlider = false;
      setComparePeeking(false);
    }
  };
  stage.addEventListener('touchend', endTouch);
  stage.addEventListener('touchcancel', endTouch);

  // 鼠标/桌面端兼容
  stage.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    if (compareUiState.mode === 'hold') {
      setComparePeeking(true);
    } else {
      compareUiState.draggingSlider = true;
      updateSplitFromClientX(e.clientX);
    }
  });
  window.addEventListener('mousemove', (e) => {
    if (!compareUiState.draggingSlider || compareUiState.mode !== 'slider') return;
    updateSplitFromClientX(e.clientX);
  });
  window.addEventListener('mouseup', () => {
    compareUiState.draggingSlider = false;
    if (compareUiState.peeking) setComparePeeking(false);
  });
}
function stopActiveGeneration() {
  if (!state.isGenerating) return;
  const btn = $('btn-generate');
  const progress = $('gen-progress');
  if (btn) btn.disabled = true;
  if ($('btn-generate-text')) $('btn-generate-text').textContent = '停止中...';
  if (progress) {
    progress.style.display = 'flex';
    progress.textContent = '正在停止当前工作流...';
  }
  state._pendingReroll = false;
  if (typeof state._cancelActiveReview === 'function') {
    state._cancelActiveReview('cancel');
  }
  if (state.genAbortController && !state.genAbortController.signal.aborted) {
    state.genAbortController.abort();
  }
  if (state.activeEngine === 'comfy' && state.settings.comfy?.serverUrl) {
    interruptComfyUI(state.settings.comfy.serverUrl, state.activeComfyPromptId).catch(() => {});
  }
}

async function handleGenerate() {
  if (state.isGenerating) {
    stopActiveGeneration();
    return;
  }
  const sndCfg = getEffectiveSoundConfig();
  if (sndCfg.enabled !== false || sndCfg.onReview !== false) {
    unlockAudio();
  }
  syncCanvasSizeFromInputs({ persist: true });
  const { positive, negative, charPrompts, previewText } = assemblePrompts();
  const hasCharPrompts = Array.isArray(charPrompts) && charPrompts.some((c) => c.prompt);
  if (!positive.trim() && !hasCharPrompts) {
    showToast('请先选择 OC 或填写画面场景描述');
    return;
  }

  state.isGenerating = true;
  const abortCtrl = new AbortController();
  state.genAbortController = abortCtrl;
  state.activeComfyPromptId = '';
  const genStartedAt = performance.now();
  const btn = $('btn-generate');
  const progress = $('gen-progress');
  btn.disabled = false;
  btn.classList.add('is-stopping');
  $('btn-generate-text').textContent = '停止';
  progress.style.display = 'flex';
  progress.textContent = state.activeEngine === 'nai'
    ? '正在连接 NovelAI 绘制中...'
    : '正在连接本地 ComfyUI...';

  const selectedOCs = getSelectedOCs();
  const oc = selectedOCs[0] || null;
  const outfit = getSelectedOutfit(oc);
  const portraitUrls = selectedOCs.map((o) => o.portraitDataUrl).filter(Boolean);
  const seedVal = $('input-seed').value.trim();

  try {
    let result;
    if (state.activeEngine === 'nai') {
      const naiCfg = {
        ...state.settings.nai,
        useCharRef: $('chk-nai-charref').checked,
      };
      result = await Promise.race([
        generateWithNAI({
          naiConfig: naiCfg,
          positivePrompt: positive,
          negativePrompt: negative,
          seed: seedVal,
          ocPortraitDataUrl: portraitUrls[0] || '',
          ocPortraitDataUrls: portraitUrls,
          charPrompts,
        }),
        new Promise((_, reject) => {
          const onAbort = () => {
            const e = new Error('已手动停止当前任务');
            e.isUserAbort = true;
            reject(e);
          };
          if (abortCtrl.signal.aborted) onAbort();
          else abortCtrl.signal.addEventListener('abort', onAbort, { once: true });
        }),
      ]);
    } else {
      const customWf = state.workflows.find((w) => w.id === state.settings.comfy.workflowId);
      result = await generateWithComfyUI({
        comfyConfig: state.settings.comfy,
        customWorkflowJson: customWf ? customWf.jsonText : '',
        positivePrompt: positive,
        negativePrompt: negative,
        seed: seedVal,
        onProgress: (msg) => { progress.textContent = msg; },
        onReviewPrompt: (review) => openComfyReviewModal(review),
        signal: abortCtrl.signal,
        onPromptQueued: (pid) => { state.activeComfyPromptId = pid || ''; },
      });
    }

    const pausedMs = Math.max(0, Number(result.pausedMs) || 0);
    const durationMs = Math.max(1, Math.round(performance.now() - genStartedAt - pausedMs));
    const actualDims = await readImageDimensions(result.imageDataUrl);
    const requestedWidth = Number(result.width) || 0;
    const requestedHeight = Number(result.height) || 0;
    const finalWidth = actualDims?.width || requestedWidth;
    const finalHeight = actualDims?.height || requestedHeight;

    const savedArt = await db.addGalleryItem({
      imageDataUrl: result.imageDataUrl,
      comfyOutput: (state.activeEngine === 'comfy' && result.comfyOutput?.filename) ? result.comfyOutput : null,
      ocId: oc?.id || null,
      ocIds: selectedOCs.map((o) => o.id),
      ocName: selectedOCs.map((o) => o.name).join(' + '),
      outfitName: selectedOCs.length <= 1 ? (outfit?.name || '') : selectedOCs.map((o) => getSelectedOutfit(o)?.name || '默认').join(' + '),
      outfitMap: { ...state.selectedOutfitMap },
      engine: state.activeEngine,
      model: result.model,
      width: finalWidth,
      height: finalHeight,
      requestedWidth: requestedWidth || finalWidth,
      requestedHeight: requestedHeight || finalHeight,
      durationMs,
      steps: result.steps,
      cfg: result.cfg,
      seed: result.seed,
      positivePrompt: hasCharPrompts ? previewText : result.positivePrompt,
      negativePrompt: result.negativePrompt,
      scenePrompt: $('input-scene-tags').value.trim(),
    });

    state.gallery.unshift(savedArt);
    state.lastResult = savedArt;
    state.lastFirstPassDataUrl = (state.activeEngine === 'comfy' && result.firstPassDataUrl)
      ? result.firstPassDataUrl
      : '';
    renderGallery();

    $('stage-empty').style.display = 'none';
    $('result-img').src = savedArt.imageDataUrl;
    $('result-img').style.display = 'block';
    if ($('stage-top-actions')) $('stage-top-actions').style.display = 'flex';
    if ($('btn-result-compare')) {
      $('btn-result-compare').style.display = state.lastFirstPassDataUrl ? 'grid' : 'none';
    }
    const metaBadge = $('result-meta-badge');
    if (metaBadge) {
      const durText = formatGenerationDuration(savedArt.durationMs);
      metaBadge.textContent = [
        `${savedArt.width}×${savedArt.height}`,
        durText ? `耗时 ${durText}` : '',
        savedArt.seed !== undefined && savedArt.seed !== '' ? `Seed ${savedArt.seed}` : '',
      ].filter(Boolean).join(' · ');
      metaBadge.style.display = 'block';
    }
    if ($('btn-result-again')) $('btn-result-again').style.display = 'block';
    triggerGenNotificationSound('complete');
    showToast('绘制完成，已自动收入本地画册');
  } catch (err) {
    if (err?.isUserAbort || err?.name === 'AbortError' || abortCtrl.signal.aborted) {
      state._pendingReroll = false;
      showToast('已停止当前工作流');
    } else if (err?.isReviewCancel) {
      if (err.reroll) {
        if ($('input-seed')) $('input-seed').value = '';
        showToast('已中止当前出图，正在重新抽卡...');
        state._pendingReroll = true;
      } else {
        showToast('已中止本次生图');
      }
    } else {
      showToast(err.message || '绘制失败，请检查接口配置', 4200);
    }
  } finally {
    state.isGenerating = false;
    state.genAbortController = null;
    state.activeComfyPromptId = '';
    btn.disabled = false;
    btn.classList.remove('is-stopping');
    $('btn-generate-text').textContent = '绘制';
    progress.style.display = 'none';
    if (state._pendingReroll) {
      state._pendingReroll = false;
      setTimeout(() => { handleGenerate(); }, 150);
    }
  }
}

/* ==================== 事件绑定与初始化 ==================== */
function bindEvents() {
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });
  $('btn-toggle-sidebar')?.addEventListener('click', async () => {
    setSidebarCollapsed(!state.sidebarCollapsed);
    await db.setSetting('sidebarCollapsed', state.sidebarCollapsed).catch(() => {});
  });
  $('btn-mobile-menu')?.addEventListener('click', () => {
    $('app-sidebar')?.classList.add('mobile-open');
    $('sidebar-backdrop')?.classList.add('show');
  });
  $('sidebar-backdrop')?.addEventListener('click', closeMobileSidebar);
  $('btn-toggle-inspector')?.addEventListener('click', () => toggleInspector());
  $('btn-close-inspector')?.addEventListener('click', closeMobileInspector);
  $('inspector-backdrop')?.addEventListener('click', closeMobileInspector);

  const edgeInsBtn = $('btn-edge-inspector');
  if (edgeInsBtn) {
    const EDGE_POS_KEY = 'echo_canvas_edge_tab_y';
    try {
      const savedY = Number(localStorage.getItem(EDGE_POS_KEY));
      if (savedY >= 15 && savedY <= 85) {
        edgeInsBtn.style.setProperty('--edge-tab-top', `${savedY}%`);
      }
    } catch {}
    let dragging = false;
    let moved = false;
    let startY = 0;
    let currentPct = 56;
    edgeInsBtn.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      dragging = true;
      moved = false;
      startY = e.clientY;
      const rect = edgeInsBtn.getBoundingClientRect();
      currentPct = ((rect.top + rect.height / 2) / Math.max(1, window.innerHeight)) * 100;
      edgeInsBtn.setPointerCapture?.(e.pointerId);
    });
    edgeInsBtn.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dy = e.clientY - startY;
      if (!moved && Math.abs(dy) >= 8) {
        moved = true;
        edgeInsBtn.classList.add('is-dragging');
      }
      if (moved) {
        const pct = Math.min(85, Math.max(15, (e.clientY / Math.max(1, window.innerHeight)) * 100));
        currentPct = Math.round(pct * 10) / 10;
        edgeInsBtn.style.setProperty('--edge-tab-top', `${currentPct}%`);
      }
    });
    const finishEdgePointer = (e, cancelled = false) => {
      if (!dragging) return;
      dragging = false;
      edgeInsBtn.classList.remove('is-dragging');
      try { edgeInsBtn.releasePointerCapture?.(e.pointerId); } catch {}
      if (moved) {
        try { localStorage.setItem(EDGE_POS_KEY, String(currentPct)); } catch {}
      } else if (!cancelled) {
        toggleInspector();
      }
    };
    edgeInsBtn.addEventListener('pointerup', (e) => finishEdgePointer(e, false));
    edgeInsBtn.addEventListener('pointercancel', (e) => finishEdgePointer(e, true));
  }

  $('btn-theme').addEventListener('click', async () => {
    applyTheme(state.theme === 'light' ? 'dark' : 'light');
    await db.setSetting('theme', state.theme);
  });

  $('btn-settings').addEventListener('click', () => openSettingsModal('home'));
  $('btn-engine-pill').addEventListener('click', () => openSettingsModal(state.activeEngine));
  $('btn-site-settings').addEventListener('click', () => openSettingsModal('sites'));
  $('btn-dev-about')?.addEventListener('click', () => {
    closeMobileSidebar();
    openSettingsModal('update');
  });
  $('btn-settings-back')?.addEventListener('click', () => switchSettingsTab('home'));
  document.querySelectorAll('[data-open-stab]').forEach((btn) => {
    btn.addEventListener('click', () => switchSettingsTab(btn.dataset.openStab));
  });

  const EYE_OPEN_SVG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>';
  const EYE_OFF_SVG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"></path><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"></path><line x1="1" y1="1" x2="23" y2="23"></line></svg>';
  document.querySelectorAll('[data-toggle-eye]').forEach((btn) => {
    btn.innerHTML = EYE_OPEN_SVG;
    btn.addEventListener('click', () => {
      const inp = $(btn.dataset.toggleEye);
      if (!inp) return;
      const isPass = inp.type === 'password';
      inp.type = isPass ? 'text' : 'password';
      btn.innerHTML = isPass ? EYE_OFF_SVG : EYE_OPEN_SVG;
    });
  });

  const devDcLink = $('link-dev-dc');
  if (devDcLink) {
    let dcPressTimer = null;
    let dcLongPressed = false;
    const copyDevDcUrl = async () => {
      const dcUrl = devDcLink.href;
      try {
        await navigator.clipboard.writeText(dcUrl);
      } catch {
        const ta = document.createElement('textarea');
        ta.value = dcUrl;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      showToast('已复制 Titania 的 Discord 个人主页链接');
    };
    const startPress = () => {
      dcLongPressed = false;
      clearTimeout(dcPressTimer);
      dcPressTimer = setTimeout(() => { dcLongPressed = true; copyDevDcUrl(); }, 480);
    };
    const cancelPress = () => clearTimeout(dcPressTimer);
    devDcLink.addEventListener('pointerdown', startPress);
    devDcLink.addEventListener('pointerup', cancelPress);
    devDcLink.addEventListener('pointerleave', cancelPress);
    devDcLink.addEventListener('pointercancel', cancelPress);
    devDcLink.addEventListener('click', (e) => {
      if (dcLongPressed) { e.preventDefault(); dcLongPressed = false; }
    });
  }

  const persistUpdaterSettings = async () => {
    state.settings.updater = {
      autoCheck: Boolean($('chk-auto-update')?.checked ?? true),
      customManifestUrl: ($('input-update-manifest-url')?.value || '').trim(),
    };
    await db.setSetting('updater', state.settings.updater);
    const activeSoundPresetBtn = document.querySelector('#sound-preset-grid .sound-preset-btn.active');
    const soundVolPct = Number($('set-sound-volume')?.value || 75);
    state.settings.sound = {
      enabled: Boolean($('chk-sound-enabled')?.checked ?? true),
      onReview: Boolean($('chk-sound-review')?.checked ?? true),
      vibrate: Boolean($('chk-sound-vibrate')?.checked ?? false),
      preset: activeSoundPresetBtn?.dataset.soundPreset || state.settings.sound?.preset || 'chime',
      volume: Math.max(0.1, Math.min(1, soundVolPct / 100)),
    };
    await db.setSetting('sound', state.settings.sound);
  };
  $('chk-auto-update')?.addEventListener('change', async () => {
    await persistUpdaterSettings();
    showToast($('chk-auto-update').checked ? '已开启启动自动检查更新' : '已关闭启动自动检查更新');
  });
  $('input-update-manifest-url')?.addEventListener('change', async () => {
    await persistUpdaterSettings();
    showToast('已保存自定义更新清单地址');
  });

  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetId = btn.dataset.close;
      $(targetId).style.display = 'none';
      if (targetId === 'modal-site-detail' && state.activeTab === 'sites') {
        restoreMainScroll(state.siteModalScrollTop || 0, { syncSiteBar: true });
      }
    });
  });
  document.querySelectorAll('.modal-backdrop').forEach((bg) => {
    bg.addEventListener('click', (e) => {
      if (e.target === bg) {
        if (bg.dataset.noBackdropClose === 'true' || bg.id === 'modal-comfy-review') return;
        bg.style.display = 'none';
        if (bg.id === 'modal-site-detail' && state.activeTab === 'sites') {
          restoreMainScroll(state.siteModalScrollTop || 0, { syncSiteBar: true });
        }
      }
    });
  });

  document.querySelectorAll('#topbar-engine-seg .seg-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      state.activeEngine = btn.dataset.engine;
      await db.setSetting('activeEngine', state.activeEngine);
      updateEngineUI();
    });
  });

  const handleSizeInput = () => {
    const rawW = Math.round(Number($('input-size-width')?.value));
    const rawH = Math.round(Number($('input-size-height')?.value));
    const nextW = Number.isFinite(rawW) && rawW >= MIN_CANVAS_SIZE && rawW <= MAX_CANVAS_SIZE
      ? rawW
      : state.settings.nai.width;
    const nextH = Number.isFinite(rawH) && rawH >= MIN_CANVAS_SIZE && rawH <= MAX_CANVAS_SIZE
      ? rawH
      : state.settings.nai.height;
    setCanvasSize(nextW, nextH, { persist: false, syncInputs: false });
  };
  const handleSizeCommit = () => syncCanvasSizeFromInputs({ persist: true });
  ['input-size-width', 'input-size-height'].forEach((id) => {
    const el = $(id);
    if (!el) return;
    el.addEventListener('input', handleSizeInput);
    el.addEventListener('change', handleSizeCommit);
    el.addEventListener('blur', handleSizeCommit);
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleSizeCommit();
        el.blur();
      }
    });
  });
  $('btn-swap-size')?.addEventListener('click', swapCanvasSize);

  $('btn-expand-prompt')?.addEventListener('click', openPromptEditor);
  $('btn-pm-close')?.addEventListener('click', closePromptEditor);
  $('btn-pm-done')?.addEventListener('click', closePromptEditor);
  $('btn-pm-clear')?.addEventListener('click', () => {
    if ($('pm-pos-input')) $('pm-pos-input').value = '';
    if ($('input-scene-tags')) $('input-scene-tags').value = '';
    if ($('pm-extra-input')) $('pm-extra-input').value = '';
    if ($('input-extra-tags')) $('input-extra-tags').value = '';
    updatePromptPreview();
    $('pm-pos-input')?.focus();
    showToast('已清空正向提示词');
  });
  $('btn-pm-generate')?.addEventListener('click', () => {
    closePromptEditor();
    handleGenerate();
  });
  $('pm-pos-input')?.addEventListener('input', (e) => {
    if ($('input-scene-tags')) $('input-scene-tags').value = e.target.value;
    updatePromptPreview();
  });
  $('pm-extra-input')?.addEventListener('input', (e) => {
    if ($('input-extra-tags')) $('input-extra-tags').value = e.target.value;
    updatePromptPreview();
  });
  $('pm-neg-input')?.addEventListener('input', (e) => {
    state.customNegativePrompt = e.target.value;
    updatePromptPreview();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && $('modal-prompt-editor')?.style.display !== 'none') closePromptEditor();
  });

  $('input-scene-tags').addEventListener('input', (e) => {
    if ($('pm-pos-input') && $('modal-prompt-editor')?.style.display !== 'none') $('pm-pos-input').value = e.target.value;
    updatePromptPreview();
  });
  $('input-scene-tags').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleGenerate();
    }
  });
  $('input-extra-tags').addEventListener('input', (e) => {
    if ($('pm-extra-input') && $('modal-prompt-editor')?.style.display !== 'none') $('pm-extra-input').value = e.target.value;
    updatePromptPreview();
  });



  $('result-img')?.addEventListener('click', () => {
    const imgSrc = $('result-img')?.src || state.lastResult?.imageDataUrl;
    if (imgSrc) openImageZoomModal(imgSrc);
  });
  // 参考图反推已迁移至提示词工坊

  $('btn-generate').addEventListener('click', handleGenerate);
  $('btn-result-again').addEventListener('click', () => {
    $('input-seed').value = '';
    handleGenerate();
  });
  async function copyPromptText(text) {
    const clean = String(text || '').trim();
    if (!clean) {
      showToast('当前没有可复制的提示词');
      return;
    }
    try {
      rememberAppCopiedText(clean);
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(clean);
      } else {
        throw new Error('fallback');
      }
    } catch {
      const ta = document.createElement('textarea');
      ta.value = clean;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    showToast('已复制完整提示词');
  }

  // 提示词工坊 + 视觉角色画廊 + 技能库事件
  $('btn-ws-open-oc-showcase')?.addEventListener('click', openWorkshopOcShowcase);
  $('btn-ws-close-oc-showcase')?.addEventListener('click', closeWorkshopOcShowcase);
  $('btn-ws-confirm-oc')?.addEventListener('click', () => {
    closeWorkshopOcShowcase();
    const ocs = getWorkshopOcs();
    showToast(ocs.length > 0 ? `已挂载角色：${ocs.map((o) => o.name).join(' + ')}` : '已切换为不挂载角色');
  });
  $('btn-ws-skill-trigger')?.addEventListener('click', (e) => {
    e.stopPropagation();
    $('ws-skill-popover')?.classList.toggle('open');
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.ws-skill-wrap')) {
      $('ws-skill-popover')?.classList.remove('open');
    }
    if (!e.target.closest('#ws-attach-anchor')) {
      $('ws-attach-anchor')?.classList.remove('open');
    }
  });
  $('btn-workshop-clear')?.addEventListener('click', () => startNewWorkshopSession({ showFeedback: true }));
  $('btn-ws-open-history')?.addEventListener('click', openWorkshopHistoryModal);
  $('btn-ws-history-new')?.addEventListener('click', () => startNewWorkshopSession({ showFeedback: true }));
  $('ws-history-search')?.addEventListener('input', renderWorkshopHistoryModal);
  $('btn-ws-attach-img')?.addEventListener('click', (e) => {
    e.stopPropagation();
    $('ws-attach-anchor')?.classList.toggle('open');
  });
  $('btn-ws-pick-local')?.addEventListener('click', () => {
    $('ws-attach-anchor')?.classList.remove('open');
    $('input-ws-image')?.click();
  });
  $('btn-ws-pick-sites')?.addEventListener('click', () => {
    $('ws-attach-anchor')?.classList.remove('open');
    state.siteWorkshopPickMode = true;
    switchTab('sites', { preserveSitePickMode: true });
    if (state.siteItems.length) renderSiteResults();
  });
  $('btn-ws-pick-gallery')?.addEventListener('click', () => {
    $('ws-attach-anchor')?.classList.remove('open');
    openAppGalleryImagePicker({
      title: '从 APP 画册选择参考图',
      onPick: (dataUrl) => {
        setWorkshopReferenceImage(dataUrl, '来自 APP 画册的参考图');
        showToast('已附带画册参考图');
      },
    });
  });
  $('btn-site-ws-pick-back')?.addEventListener('click', () => {
    setSiteWorkshopPickMode(false);
    switchTab('workshop');
  });
  $('input-ws-image')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      state.workshopAttachImg = await compressImageFile(file, 1024, 0.86);
      state.workshopAttachLabel = file.name || '已附带参考图';
      if ($('ws-attach-img')) $('ws-attach-img').src = state.workshopAttachImg;
      if ($('ws-attach-name')) $('ws-attach-name').textContent = state.workshopAttachLabel;
      if ($('ws-attach-preview')) $('ws-attach-preview').style.display = 'flex';
      renderWorkshopSelectors();
    } catch (err) {
      showToast(err.message || '读取图片失败');
    }
    e.target.value = '';
  });
  $('chk-ws-keep-ref-outfit')?.addEventListener('change', (e) => {
    state.workshopKeepRefOutfit = Boolean(e.target.checked);
    renderWorkshopSelectors();
    renderWorkshopMessages();
  });
  $('btn-ws-reverse-now')?.addEventListener('click', () => {
    if (!state.workshopAttachImg) return;
    sendWorkshopMessage({ isReverse: true });
  });
  $('btn-ws-clear-img')?.addEventListener('click', () => {
    state.workshopAttachImg = '';
    state.workshopAttachLabel = '';
    if ($('ws-attach-preview')) $('ws-attach-preview').style.display = 'none';
  });
  $('input-ws-message')?.addEventListener('input', (e) => {
    e.target.style.height = 'auto';
    e.target.style.height = `${Math.min(120, e.target.scrollHeight)}px`;
  });
  $('input-ws-message')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !isMobileViewport()) {
      e.preventDefault();
      sendWorkshopMessage();
    }
  });
  $('btn-ws-send')?.addEventListener('click', () => {
    if (state.workshopSending) {
      stopWorkshopStreaming();
    } else {
      sendWorkshopMessage();
    }
  });

  $('btn-ws-open-prompt-manager')?.addEventListener('click', () => {
    $('ws-skill-popover')?.classList.remove('open');
    openPromptManager();
  });
  $('btn-open-skill-manager')?.addEventListener('click', () => {
    $('ws-skill-popover')?.classList.remove('open');
    openPromptManager();
  });
  $('btn-ws-close-pm')?.addEventListener('click', closePromptManager);
  $('btn-ws-pm-back')?.addEventListener('click', () => {
    pmState.mobileEditorOpen = false;
    pmRenderEditor();
  });
  $('input-ws-pm-import-skill')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const raw = await file.text();
      const parsed = parseImportedSkillFile(file.name, raw);
      const item = { id: `skill_${Date.now()}`, name: parsed.name, content: parsed.content };
      state.promptSkills.unshift(item);
      await persistPromptSkills();
      pmState.selectedId = item.id;
      pmState.mobileEditorOpen = true;
      renderWorkshopSelectors();
      renderPromptManager();
      showToast(`已导入技能「${item.name}」`);
    } catch (err) {
      showToast(err.message || '导入技能失败');
    }
    e.target.value = '';
  });
  $('btn-ws-pm-export-backup')?.addEventListener('click', () => {
    const payload = JSON.stringify({
      promptSkills: state.promptSkills,
      defaultVisionSkillId: state.defaultVisionSkillId || '',
    }, null, 2);
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'echo-canvas-skills-backup.json';
    a.click();
    URL.revokeObjectURL(url);
    showToast('已导出全部技能配置');
  });
  $('btn-ws-pm-import-backup')?.addEventListener('click', () => $('input-ws-pm-import-backup')?.click());
  $('input-ws-pm-import-backup')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (Array.isArray(data.promptSkills)) state.promptSkills = data.promptSkills;
      if (typeof data.defaultVisionSkillId === 'string') state.defaultVisionSkillId = data.defaultVisionSkillId;
      migrateLegacyReversePromptsToSkills(data.workshopReverseOcPrompt, data.workshopReversePurePrompt);
      await persistPromptSkills();
      pmEnsureSelection();
      renderWorkshopSelectors();
      renderWorkshopMessages();
      renderPromptManager();
      showToast('已导入技能库备份');
    } catch {
      showToast('备份文件格式不正确');
    }
    e.target.value = '';
  });
  $('btn-new-skill')?.addEventListener('click', () => openSkillEditor(null));
  $('btn-skill-cancel-edit')?.addEventListener('click', showSkillListView);
  $('btn-import-skill-file')?.addEventListener('click', () => $('input-skill-file')?.click());
  $('input-skill-file')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const raw = await file.text();
      const parsed = parseImportedSkillFile(file.name, raw);
      if (!parsed.content) throw new Error('文件内容为空');
      const id = `skill_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      state.promptSkills.unshift({ id, name: parsed.name, content: parsed.content, updatedAt: Date.now() });
      await persistPromptSkills();
      renderSkillList();
      renderWorkshopSelectors();
      showToast(`已导入技能「${parsed.name}」`);
    } catch (err) {
      showToast(err.message || '导入失败');
    }
    e.target.value = '';
  });
  $('btn-skill-save')?.addEventListener('click', async () => {
    const name = ($('input-skill-name')?.value || '').trim();
    const content = ($('input-skill-content')?.value || '').trim();
    if (!name) { showToast('请填写技能名称'); return; }
    if (!content) { showToast('请填写技能提示词内容'); return; }
    let skillId = state.editingSkillId;
    if (skillId) {
      const target = state.promptSkills.find((s) => s.id === skillId);
      if (target) { target.name = name; target.content = content; target.updatedAt = Date.now(); }
    } else {
      skillId = `skill_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      state.promptSkills.unshift({ id: skillId, name, content, updatedAt: Date.now() });
    }
    const asDefault = Boolean($('chk-skill-default-vision')?.checked);
    if (asDefault) state.defaultVisionSkillId = skillId;
    else if (state.defaultVisionSkillId === skillId) state.defaultVisionSkillId = '';
    await persistPromptSkills();
    renderWorkshopSelectors();
    showSkillListView();
    showToast(`已保存技能「${name}」`);
  });
  $('btn-result-share-dc')?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (state.lastResult) openDiscordShareModal(state.lastResult);
  });

  $('btn-viewer-share-dc')?.addEventListener('click', () => {
    const art = state.gallery.find((a) => a.id === state.viewingArtId);
    if (art) openDiscordShareModal(art);
  });

  $('dc-include-prompt')?.addEventListener('change', (e) => {
    const dc = ensureDiscordSettings();
    dc.includePrompt = e.target.checked;
    persistSettings();
  });

  document.querySelectorAll('#dc-format-group [data-dc-fmt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const dc = ensureDiscordSettings();
      dc.imageFormat = btn.dataset.dcFmt || 'original';
      renderDiscordFormatSelector();
      persistSettings();
    });
  });

  $('btn-dc-goto-settings')?.addEventListener('click', () => {
    $('modal-discord-share').style.display = 'none';
    openSettingsModal('discord');
  });

  $('btn-dc-add-webhook')?.addEventListener('click', async () => {
    const nameEl = $('input-dc-name');
    const urlEl = $('input-dc-url');
    const name = (nameEl?.value || '').trim() || 'DC 频道';
    const url = (urlEl?.value || '').trim();
    if (!/^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/api\/webhooks\//i.test(url)) {
      showToast('请粘贴有效的 Discord Webhook 链接', 3200);
      return;
    }
    const dc = ensureDiscordSettings();
    const id = `dc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    dc.webhooks.push({ id, name, url });
    dc.lastWebhookId = id;
    state.selectedDcWebhookId = id;
    await persistSettings();
    if (nameEl) nameEl.value = '';
    if (urlEl) urlEl.value = '';
    renderDiscordWebhooksSettings();
    showToast(`已添加频道「${name}」`);
  });

  $('btn-dc-webhook-send')?.addEventListener('click', async () => {
    const arts = state.sharingArts.length ? state.sharingArts : (state.sharingArt ? [state.sharingArt] : []);
    if (!arts.length) return;
    const dc = ensureDiscordSettings();
    const wh = dc.webhooks.find((w) => w.id === state.selectedDcWebhookId) || dc.webhooks[0];
    if (!wh) {
      showToast('请先添加 Discord 频道 Webhook');
      return;
    }
    const btn = $('btn-dc-webhook-send');
    const sysBtn = $('btn-dc-system-share');
    const isBatch = arts.length > 1;
    const includePrompt = !isBatch && Boolean($('dc-include-prompt')?.checked);
    const promptText = isBatch ? '' : (arts[0].positivePrompt || arts[0].scenePrompt || '');
    const fmt = dc.imageFormat || 'original';
    btn.disabled = true;
    if (sysBtn) sysBtn.disabled = true;
    const oldText = btn.textContent;
    btn.textContent = fmt === 'original' ? '发送中...' : '转换并发送中...';
    try {
      const convertedItems = [];
      let lastExt = 'png';
      const stamp = Date.now();
      for (let i = 0; i < arts.length; i++) {
        const art = arts[i];
        if (isBatch && fmt !== 'original') {
          btn.textContent = `转换中 (${i + 1}/${arts.length})...`;
        }
        const baseName = `huisheng_${art.seed || stamp}_${i + 1}`;
        const converted = await convertImageForShare(art.imageDataUrl, fmt, baseName);
        lastExt = converted.ext || lastExt;
        convertedItems.push({
          dataUrl: converted.dataUrl,
          fileName: converted.fileName,
        });
      }

      const result = await shareImagesToDiscordWebhook({
        webhookUrl: wh.url,
        items: convertedItems,
        promptText,
        includePrompt,
        onBatchProgress: (batchIdx, totalBatches) => {
          btn.textContent = totalBatches > 1 ? `发送中 (${batchIdx}/${totalBatches} 批)...` : '发送中...';
        },
      });
      $('modal-discord-share').style.display = 'none';
      if (isBatch && state.galleryBatchMode) {
        setGalleryBatchMode(false);
      }
      const fmtTag = fmt === 'original' ? '' : ` · ${lastExt.toUpperCase()}`;
      if (isBatch) {
        const batchNote = result.batches > 1 ? `分 ${result.batches} 批` : '';
        showToast(`已${batchNote}发送 ${arts.length} 张作品到 #${wh.name}${fmtTag}`);
      } else {
        showToast(`已发送到 #${wh.name}${fmtTag}${includePrompt ? '（含提示词）' : ''}`);
      }
    } catch (err) {
      showToast(err.message || '发送到 Discord 失败', 3800);
    } finally {
      btn.disabled = false;
      if (sysBtn) sysBtn.disabled = false;
      btn.textContent = oldText;
    }
  });

  $('btn-dc-system-share')?.addEventListener('click', async () => {
    const arts = state.sharingArts.length ? state.sharingArts : (state.sharingArt ? [state.sharingArt] : []);
    if (!arts.length) return;
    const dc = ensureDiscordSettings();
    const fmt = dc.imageFormat || 'original';
    const isBatch = arts.length > 1;
    const includePrompt = !isBatch && Boolean($('dc-include-prompt')?.checked);
    const promptText = isBatch ? '' : (arts[0].positivePrompt || arts[0].scenePrompt || '');
    const block = includePrompt ? formatDiscordPromptBlock(promptText) : '';
    const btn = $('btn-dc-system-share');
    const whBtn = $('btn-dc-webhook-send');
    const oldText = btn.textContent;
    btn.disabled = true;
    if (whBtn) whBtn.disabled = true;

    if (block) {
      rememberAppCopiedText(block);
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(block);
        }
      } catch {
        // Ignore clipboard errors in non-focused contexts
      }
    }
    try {
      const convertedItems = [];
      let lastExt = 'png';
      const stamp = Date.now();
      for (let i = 0; i < arts.length; i++) {
        const art = arts[i];
        if (isBatch && fmt !== 'original') {
          btn.textContent = `准备中 (${i + 1}/${arts.length})...`;
        }
        const baseName = `huisheng_${art.seed || stamp}_${i + 1}`;
        const converted = await convertImageForShare(art.imageDataUrl, fmt, baseName);
        lastExt = converted.ext || lastExt;
        convertedItems.push({
          dataUrl: converted.dataUrl,
          fileName: converted.fileName,
        });
      }

      await shareImagesViaSystem({
        items: convertedItems,
        text: isBatch ? '' : block,
      });
      $('modal-discord-share').style.display = 'none';
      if (isBatch && state.galleryBatchMode) {
        setGalleryBatchMode(false);
      }
      const fmtTag = fmt === 'original' ? '' : `（${lastExt.toUpperCase()} 去元数据）`;
      if (isBatch) {
        showToast(`已呼出系统分享（共 ${arts.length} 张${fmt === 'original' ? '' : ` · ${lastExt.toUpperCase()}`}）`);
      } else {
        showToast(block ? `已呼出系统分享${fmtTag}，提示词已顺手复制` : `已呼出系统分享${fmtTag}`);
      }
    } catch (err) {
      if (err?.name === 'AbortError') return;
      showToast(err.message || '呼出系统分享失败', 3600);
    } finally {
      btn.disabled = false;
      if (whBtn) whBtn.disabled = false;
      btn.textContent = oldText;
    }
  });
  async function syncDeleteComfyOutputs(artItems = []) {
    if (state.settings.comfy?.syncDeleteComputer === false) return { attempted: false };
    const serverUrl = (state.settings.comfy?.serverUrl || '').trim();
    if (!serverUrl) return { attempted: false };
    const files = (Array.isArray(artItems) ? artItems : [])
      .filter((a) => a && a.engine === 'comfy' && a.comfyOutput?.filename)
      .map((a) => a.comfyOutput);
    if (!files.length) return { attempted: false };
    try {
      const res = await deleteComfyOutputFiles(serverUrl, files);
      if (res && res.ok) {
        return {
          attempted: true,
          ok: true,
          deletedCount: Array.isArray(res.deleted) ? res.deleted.length : 0,
          notFoundCount: Array.isArray(res.not_found) ? res.not_found.length : 0,
        };
      }
      return { attempted: true, ok: false };
    } catch {
      return { attempted: true, ok: false };
    }
  }

  $('btn-result-delete')?.addEventListener('click', async (e) => {
    e.stopPropagation();
    if (!state.lastResult) return;
    const targetArt = state.lastResult;
    const targetId = targetArt.id;
    try {
      if (targetId) {
        await db.deleteGalleryItem(targetId);
        state.gallery = state.gallery.filter((a) => a.id !== targetId);
        removeGalleryCardsByIds([targetId]);
      }
      state.lastResult = null;
      state.lastFirstPassDataUrl = '';
      const imgEl = $('result-img');
      if (imgEl) {
        imgEl.style.display = 'none';
        imgEl.removeAttribute('src');
      }
      if ($('stage-top-actions')) $('stage-top-actions').style.display = 'none';
      if ($('btn-result-compare')) $('btn-result-compare').style.display = 'none';
      if ($('result-meta-badge')) $('result-meta-badge').style.display = 'none';
      if ($('btn-result-again')) $('btn-result-again').style.display = 'none';
      if ($('stage-empty')) $('stage-empty').style.display = '';
      const pcRes = await syncDeleteComfyOutputs([targetArt]);
      if (pcRes.attempted && pcRes.ok && pcRes.deletedCount > 0) {
        showToast('已删除当前成图，并同步删除电脑原图');
      } else if (pcRes.attempted && !pcRes.ok) {
        showToast('已从手机画册删除（电脑端未连接或未重启助手）', 3200);
      } else {
        showToast('已删除当前成图并从画册移除');
      }
    } catch (err) {
      showToast(err?.message || '删除失败');
    }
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

  // Phase 2: Sites events（极简眉栏 + 排序菜单 + 筛选抽屉 + 视图切换 + 下滑收起）
  document.querySelectorAll('.site-switcher .site-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (state.activeSite === btn.dataset.site) return;
      state.activeSite = btn.dataset.site;
      $('site-sort-menu').style.display = 'none';
      $('site-browser-bar')?.classList.remove('is-collapsed');
      updateSiteTabUI();
  renderWorkshopSelectors();
  renderWorkshopMessages();
      loadSitePosts(true);
    });
  });

  const siteInput = $('input-site-query');
  document.querySelector('.site-search-icon')?.addEventListener('click', () => loadSitePosts(true));
  siteInput.addEventListener('input', () => {
    $('btn-site-clear').style.display = siteInput.value.trim() ? 'grid' : 'none';
    updateSiteTabUI();
  renderWorkshopSelectors();
  renderWorkshopMessages();
  });
  siteInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      siteInput.blur();
      loadSitePosts(true);
    }
  });
  $('btn-site-clear').addEventListener('click', () => {
    siteInput.value = '';
    $('btn-site-clear').style.display = 'none';
    updateSiteTabUI();
  renderWorkshopSelectors();
  renderWorkshopMessages();
    loadSitePosts(true);
  });

  $('btn-site-sort').addEventListener('click', (e) => {
    e.stopPropagation();
    const menu = $('site-sort-menu');
    const willOpen = menu.style.display === 'none';
    if (willOpen) {
      renderSiteSortMenu();
      menu.style.display = 'flex';
    } else {
      menu.style.display = 'none';
    }
  });
  document.addEventListener('click', (e) => {
    const menu = $('site-sort-menu');
    if (menu && menu.style.display !== 'none' && !e.target.closest('.site-sort-anchor')) {
      menu.style.display = 'none';
    }
  });

  $('btn-site-filter').addEventListener('click', () => {
    $('site-sort-menu').style.display = 'none';
    openSiteFilterSheet();
  });

  $('sf-orientation-group').querySelectorAll('.sf-opt').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!state.siteDraftFilter) return;
      state.siteDraftFilter.orientation = btn.dataset.val;
      syncFilterSheetControls();
    });
  });
  $('sf-score-group').querySelectorAll('.sf-opt').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!state.siteDraftFilter) return;
      state.siteDraftFilter.minScore = Number(btn.dataset.val || 0);
      syncFilterSheetControls();
    });
  });
  $('sf-exclude-comic').addEventListener('change', (e) => {
    if (!state.siteDraftFilter) return;
    state.siteDraftFilter.excludeComic = e.target.checked;
  });
  $('civitai-quick-base-group')?.querySelectorAll('.civitai-quick-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = btn.dataset.civBase || 'all';
      if (state.civitaiBaseModel === val && state.activeSite === 'civitai') return;
      state.civitaiBaseModel = val;
      updateSiteTabUI();
      loadSitePosts(true);
    });
  });
  $('civitai-quick-type-group')?.querySelectorAll('.civitai-quick-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = btn.dataset.civType || 'lora';
      if (state.civitaiModelType === val && state.activeSite === 'civitai') return;
      state.civitaiModelType = val;
      updateSiteTabUI();
      loadSitePosts(true);
    });
  });
  $('sf-civitai-type-group')?.querySelectorAll('.sf-opt').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!state.siteDraftFilter) return;
      state.siteDraftFilter.civitaiModelType = btn.dataset.val || 'lora';
      syncFilterSheetControls();
    });
  });
  $('sf-civitai-tag-group')?.querySelectorAll('.sf-opt').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!state.siteDraftFilter) return;
      state.siteDraftFilter.civitaiTag = btn.dataset.val || '';
      syncFilterSheetControls();
    });
  });
  $('sf-civitai-base-group')?.querySelectorAll('.sf-opt').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!state.siteDraftFilter) return;
      state.siteDraftFilter.civitaiBaseModel = btn.dataset.val || 'all';
      syncFilterSheetControls();
    });
  });
  $('sf-civitai-period-group')?.querySelectorAll('.sf-opt').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!state.siteDraftFilter) return;
      state.siteDraftFilter.civitaiPeriod = btn.dataset.val || 'Month';
      syncFilterSheetControls();
    });
  });
  $('sf-civitai-nsfw-group')?.querySelectorAll('.sf-opt').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!state.siteDraftFilter) return;
      state.siteDraftFilter.civitaiNsfw = btn.dataset.val === 'true';
      syncFilterSheetControls();
    });
  });
  $('btn-sf-reset').addEventListener('click', () => {
    if (state.activeSite === 'civitai') {
      state.siteDraftFilter = { civitaiModelType: 'lora', civitaiBaseModel: 'all', civitaiTag: '', civitaiPeriod: 'Month', civitaiNsfw: false };
    } else {
      state.siteDraftFilter = { orientation: 'all', rating: 'general', minScore: 0, excludeComic: false };
    }
    syncFilterSheetControls();
  });
  $('btn-sf-apply').addEventListener('click', () => {
    if (state.siteDraftFilter) {
      if (state.activeSite === 'civitai') {
        state.civitaiModelType = state.siteDraftFilter.civitaiModelType || 'lora';
        state.civitaiBaseModel = state.siteDraftFilter.civitaiBaseModel || 'all';
        state.civitaiTag = state.siteDraftFilter.civitaiTag || '';
        state.civitaiPeriod = state.siteDraftFilter.civitaiPeriod || 'Month';
        state.civitaiNsfw = Boolean(state.siteDraftFilter.civitaiNsfw);
      } else {
        state.siteOrientation = state.siteDraftFilter.orientation;
        if (state.activeSite === 'danbooru') state.danbooruRating = state.siteDraftFilter.rating;
        else state.pixivRating = state.siteDraftFilter.rating;
        state.siteMinScore = state.siteDraftFilter.minScore;
        state.siteExcludeComic = state.siteDraftFilter.excludeComic;
      }
    }
    $('modal-site-filter').style.display = 'none';
    updateSiteTabUI();
    renderWorkshopSelectors();
    renderWorkshopMessages();
    loadSitePosts(true);
  });

  $('civitai-version-select')?.addEventListener('change', (e) => {
    const model = state.viewingCivitaiModel;
    if (!model) return;
    renderCivitaiDetailVersion(model, Number(e.target.value || 0));
  });
  $('btn-civitai-copy-triggers')?.addEventListener('click', () => {
    const ver = state.viewingCivitaiModel?.versions?.[state.viewingCivitaiVersionIdx];
    const text = (ver?.trainedWords || []).join(', ');
    if (!text) return;
    copyPromptText(text);
  });
  $('btn-civitai-use-triggers')?.addEventListener('click', () => {
    const ver = state.viewingCivitaiModel?.versions?.[state.viewingCivitaiVersionIdx];
    const text = (ver?.trainedWords || []).join(', ');
    if (!text) return;
    const sceneInput = $('input-scene-tags');
    if (sceneInput) {
      const cur = sceneInput.value.trim();
      sceneInput.value = cur ? `${cur}, ${text}` : text;
    }
    $('modal-civitai-detail').style.display = 'none';
    switchTab('studio');
    showToast('已将触发词追加到创作页提示词');
  });
  $('btn-civitai-copy-url')?.addEventListener('click', () => {
    const url = state.viewingCivitaiModel?.modelUrl || '';
    if (!url) return;
    copyPromptText(url);
  });
  $('btn-civitai-download-pc')?.addEventListener('click', async () => {
    const model = state.viewingCivitaiModel;
    const ver = model?.versions?.[state.viewingCivitaiVersionIdx];
    if (!model || !ver || state.civitaiDownloading) return;
    const comfyUrl = state.settings.comfy?.serverUrl || '';
    if (!comfyUrl) {
      showToast('请先在「接口配置 → ComfyUI」填写电脑端地址', 3600);
      return;
    }
    const btn = $('btn-civitai-download-pc');
    const relPath = $('civitai-folder-select')?.value || '';
    state.civitaiDownloading = true;
    if (btn) {
      btn.disabled = true;
      btn.textContent = '正在下载到电脑…';
    }
    try {
      await downloadCivitaiLoraToComfy(comfyUrl, {
        modelId: model.modelId,
        modelVersionId: ver.id,
        modelType: model.modelType || 'lora',
        relativePath: relPath,
        useDefaultPaths: !relPath,
      });
      state.civitaiDownloadedIds.add(ver.id);
      showToast(`「${model.title}」已下载到电脑 ComfyUI！`, 3600);
      if (btn) btn.textContent = '✓ 已下载到电脑';
      const metaEl = $('civitai-detail-meta');
      if (metaEl && !metaEl.querySelector('.civitai-owned')) {
        metaEl.insertAdjacentHTML('beforeend', '<span class="meta-tag civitai-owned">✓ 已在电脑中</span>');
      }
      renderSiteResults();
      fetchComfyLoras(comfyUrl, { page: 1, pageSize: 60 }).catch(() => {});
    } catch (err) {
      showToast(err?.message || '下载到电脑失败，请检查 ComfyUI 连接', 4200);
      if (btn) btn.textContent = '一键下载到电脑';
    } finally {
      state.civitaiDownloading = false;
      if (btn) btn.disabled = false;
    }
  });

  $('btn-site-layout').addEventListener('click', () => {
    state.siteLayout = state.siteLayout === 'masonry' ? 'compact' : 'masonry';
    updateSiteTabUI();
  renderWorkshopSelectors();
  renderWorkshopMessages();
    renderSiteResults();
  });

  let lastMasonryCols = getMasonryColumnCount();
  window.addEventListener('resize', () => {
    if (state.activeTab !== 'sites' || state.siteLayout !== 'masonry' || !state.siteItems.length) return;
    const cols = getMasonryColumnCount();
    if (cols !== lastMasonryCols) {
      lastMasonryCols = cols;
      renderSiteResults();
    }
  });

  const mainScroller = document.querySelector('.app-main');
  if (mainScroller) {
    mainScroller.addEventListener('scroll', () => {
      if (state.activeTab !== 'sites') return;
      const bar = $('site-browser-bar');
      if (!bar) return;
      const st = mainScroller.scrollTop;
      const delta = st - state.siteLastScrollTop;
      if (st > 56 && delta > 8) {
        bar.classList.add('is-collapsed');
        $('site-sort-menu').style.display = 'none';
      } else if (delta < -6 || st <= 24) {
        bar.classList.remove('is-collapsed');
      }
      state.siteLastScrollTop = st;
    }, { passive: true });
  }

  $('btn-site-more').addEventListener('click', () => {
    state.sitePage += 1;
    loadSitePosts(false);
  });
  $('btn-site-send-vision').addEventListener('click', handleSiteSendToVision);
  $('btn-site-extract-tags').addEventListener('click', handleSiteExtractCleanTags);
  $('chk-site-filter-appearance')?.addEventListener('change', (e) => {
    const btn = $('btn-site-extract-tags');
    if (btn && state.viewingSiteItem?.source === 'danbooru') {
      btn.textContent = e.target.checked ? '提取纯场景词' : '提取全部标签';
    }
  });

  // OC modal actions
  $('btn-quick-new-oc').addEventListener('click', () => openOcModal());
  $('btn-add-oc').addEventListener('click', () => openOcModal());
  $('oc-portrait-preview').addEventListener('click', () => $('input-oc-portrait').click());
  $('btn-pick-oc-portrait').addEventListener('click', () => $('input-oc-portrait').click());
  $('btn-pick-oc-portrait-gallery')?.addEventListener('click', () => {
    openAppGalleryImagePicker({
      title: '从 APP 画册选择立绘',
      onPick: (dataUrl) => {
        state.editingPortraitDataUrl = dataUrl;
        $('oc-portrait-preview').innerHTML = `<img src="${state.editingPortraitDataUrl}" alt="立绘" />`;
        showToast('已从 APP 画册选为 OC 立绘');
      },
    });
  });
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
    if (!state.selectedOcIds.includes(saved.id) && (state.selectedOcIds.length === 0 || !state.editingOcId)) {
      setStudioSingleOC(saved.id);
    }
    pruneStudioOCs();
    renderStudioOCs();
    renderWorkshopSelectors();
    renderOCLibrary();
    updatePromptPreview();
    $('modal-oc').style.display = 'none';
    showToast(`已保存 OC「${saved.name}」`);
  });

  $('btn-delete-oc').addEventListener('click', async () => {
    if (!state.editingOcId) return;
    await db.deleteOC(state.editingOcId);
    state.selectedOcIds = state.selectedOcIds.filter((id) => id !== state.editingOcId);
    delete state.selectedOutfitMap[state.editingOcId];
    state.workshopOcIds = state.workshopOcIds.filter((id) => id !== state.editingOcId);
    delete state.workshopOutfitMap[state.editingOcId];
    state.ocs = await db.listOCs();
    renderStudioOCs();
    renderWorkshopSelectors();
    renderOCLibrary();
    updatePromptPreview();
    $('modal-oc').style.display = 'none';
    showToast('已删除该 OC 档案');
  });

  $('btn-fetch-vision-models').addEventListener('click', () => handleFetchVisionModels(false));
  const maybeAutoFetchVisionModels = () => {
    const url = $('set-vision-url').value.trim();
    const key = $('set-vision-key').value.trim();
    if (url && key && !(state.settings.vision.cachedModels || []).length) handleFetchVisionModels(true);
  };
  $('set-vision-key').addEventListener('blur', maybeAutoFetchVisionModels);
  $('set-vision-url').addEventListener('blur', maybeAutoFetchVisionModels);

  $('btn-test-comfy').addEventListener('click', () => handleSyncComfy(true));
  $('btn-comfy-quick-sync').addEventListener('click', () => handleSyncComfy(false));
  $('btn-studio-import-wf').addEventListener('click', () => $('input-comfy-wf-file').click());
  $('studio-nai-model')?.addEventListener('change', (e) => {
    state.settings.nai.model = e.target.value;
    const customInput = $('studio-nai-custom-model');
    if (customInput) {
      const isCustom = e.target.value === 'custom';
      customInput.style.display = isCustom ? '' : 'none';
      if (isCustom) setTimeout(() => customInput.focus(), 30);
    }
    persistNaiSettings();
    renderEnginePresetStrip();
  });
  $('studio-nai-custom-model')?.addEventListener('change', (e) => {
    state.settings.nai.customModelId = e.target.value.trim();
    persistNaiSettings();
    renderEnginePresetStrip();
  });
  $('studio-nai-custom-model')?.addEventListener('input', (e) => {
    state.settings.nai.customModelId = e.target.value.trim();
  });
  $('btn-open-naitag')?.addEventListener('click', openNaitagSite);
  $('btn-nai-recipe-list-naitag')?.addEventListener('click', openNaitagSite);
  $('btn-nai-recipe-editor-naitag')?.addEventListener('click', openNaitagSite);
  $('btn-open-nai-recipe-manager')?.addEventListener('click', openNaiRecipeListModal);
  $('btn-new-nai-recipe')?.addEventListener('click', () => openNaiRecipeEditor(null));
  $('btn-nai-recipe-list-new')?.addEventListener('click', () => openNaiRecipeEditor(null));
  $('btn-nai-recipe-clear-active')?.addEventListener('click', () => setActiveNaiRecipe(''));
  $('nai-recipe-search-input')?.addEventListener('input', renderNaiRecipeListModal);
  $('nai-recipe-cover-preview')?.addEventListener('click', () => $('input-nai-recipe-cover')?.click());
  $('btn-pick-nai-recipe-cover')?.addEventListener('click', () => $('input-nai-recipe-cover')?.click());
  $('btn-pick-nai-recipe-cover-gallery')?.addEventListener('click', () => {
    openAppGalleryImagePicker({
      title: '从 APP 画册选择配方封面',
      onPick: (dataUrl) => {
        state.editingNaiRecipeCoverDataUrl = dataUrl;
        renderNaiRecipeCoverPreview();
        showToast('已从 APP 画册选为配方封面');
      },
    });
  });
  $('btn-clear-nai-recipe-cover')?.addEventListener('click', () => {
    state.editingNaiRecipeCoverDataUrl = '';
    if ($('input-nai-recipe-cover')) $('input-nai-recipe-cover').value = '';
    renderNaiRecipeCoverPreview();
  });
  $('input-nai-recipe-cover')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      state.editingNaiRecipeCoverDataUrl = await compressImageFile(file, 640, 0.85);
      renderNaiRecipeCoverPreview();
    } catch (err) {
      showToast(err.message || '封面图读取失败');
    }
  });
  $('btn-save-nai-recipe')?.addEventListener('click', async () => {
    const name = ($('nai-recipe-name')?.value || '').trim();
    const artistTags = ($('nai-recipe-artist')?.value || '').trim();
    const positivePrompt = ($('nai-recipe-positive')?.value || '').trim();
    const negativePrompt = ($('nai-recipe-negative')?.value || '').trim();
    if (!name) {
      showToast('请填写配方名称');
      return;
    }
    if (!artistTags && !positivePrompt && !negativePrompt) {
      showToast('画师串、正面方案和负面方案请至少填写一项');
      return;
    }
    const now = Date.now();
    const isEdit = Boolean(state.editingNaiRecipeId);
    let savedId = state.editingNaiRecipeId;
    if (isEdit) {
      const idx = state.naiRecipes.findIndex((r) => r.id === state.editingNaiRecipeId);
      if (idx >= 0) {
        state.naiRecipes[idx] = {
          ...state.naiRecipes[idx],
          name,
          artistTags,
          positivePrompt,
          negativePrompt,
          coverDataUrl: state.editingNaiRecipeCoverDataUrl || '',
          updatedAt: now,
        };
      }
    } else {
      savedId = `nr_${now}_${Math.random().toString(36).slice(2, 6)}`;
      state.naiRecipes.unshift({
        id: savedId,
        name,
        artistTags,
        positivePrompt,
        negativePrompt,
        coverDataUrl: state.editingNaiRecipeCoverDataUrl || '',
        createdAt: now,
        updatedAt: now,
      });
    }
    await persistNaiRecipes();
    if (!isEdit) {
      state.settings.nai.activeRecipeId = savedId;
      await persistNaiSettings();
    }
    $('modal-nai-recipe-editor').style.display = 'none';
    renderNaiRecipeStudioBox();
    if ($('modal-nai-recipe-list')?.style.display === 'flex') {
      renderNaiRecipeListModal();
    }
    updatePromptPreview();
    showToast(isEdit ? `已更新配方「${name}」` : `已保存并挂载配方「${name}」`);
  });
  $('btn-delete-nai-recipe')?.addEventListener('click', async () => {
    const id = state.editingNaiRecipeId;
    if (!id) return;
    state.naiRecipes = state.naiRecipes.filter((r) => r.id !== id);
    await persistNaiRecipes();
    if (state.settings.nai.activeRecipeId === id) {
      state.settings.nai.activeRecipeId = '';
      await persistNaiSettings();
    }
    $('modal-nai-recipe-editor').style.display = 'none';
    renderNaiRecipeStudioBox();
    if ($('modal-nai-recipe-list')?.style.display === 'flex') {
      renderNaiRecipeListModal();
    }
    updatePromptPreview();
    showToast('已删除该 NAI 配方');
  });
  $('btn-save-current-preset')?.addEventListener('click', () => openEnginePresetEditor(null));
  $('btn-modal-save-current-preset')?.addEventListener('click', () => openEnginePresetEditor(null));
  $('btn-manage-presets')?.addEventListener('click', openEnginePresetsModal);
  $('preset-editor-bind-extra')?.addEventListener('change', updatePresetEditorSummary);
  $('btn-save-engine-preset')?.addEventListener('click', async () => {
    const name = ($('preset-editor-name')?.value || '').trim();
    if (!name) {
      showToast('请填写方案名称');
      return;
    }
    if (!state.editingPresetDraft) return;
    const { engine, baseConfig } = state.editingPresetDraft;
    const bindExtra = Boolean($('preset-editor-bind-extra')?.checked);
    const now = Date.now();
    if (state.editingPresetId) {
      const idx = state.enginePresets.findIndex((p) => p.id === state.editingPresetId);
      if (idx >= 0) {
        const nextCfg = { ...baseConfig, bindExtra };
        if (bindExtra && !baseConfig.bindExtra) {
          const curSnap = captureCurrentEngineConfig(engine, { bindExtra: true });
          if (engine === 'comfy') {
            nextCfg.selectedLoras = curSnap.selectedLoras;
            nextCfg.stageLoras = curSnap.stageLoras;
          } else {
            nextCfg.activeRecipeId = curSnap.activeRecipeId;
            nextCfg.activeRecipeName = curSnap.activeRecipeName;
          }
        } else if (!bindExtra) {
          delete nextCfg.selectedLoras;
          delete nextCfg.stageLoras;
          delete nextCfg.activeRecipeId;
          delete nextCfg.activeRecipeName;
        }
        state.enginePresets[idx] = {
          ...state.enginePresets[idx],
          name,
          config: nextCfg,
          updatedAt: now,
        };
      }
      await persistEnginePresets();
      $('modal-engine-preset-editor').style.display = 'none';
      renderEnginePresetStrip();
      if ($('modal-engine-presets')?.style.display === 'flex') renderEnginePresetsModal();
      showToast(`已更新方案「${name}」`);
    } else {
      const newPreset = {
        id: `ep_${now}_${Math.random().toString(36).slice(2, 6)}`,
        engine,
        name,
        config: captureCurrentEngineConfig(engine, { bindExtra }),
        createdAt: now,
        updatedAt: now,
      };
      state.enginePresets.unshift(newPreset);
      await persistEnginePresets();
      $('modal-engine-preset-editor').style.display = 'none';
      renderEnginePresetStrip();
      if ($('modal-engine-presets')?.style.display === 'flex') renderEnginePresetsModal();
      showToast(`已保存常用方案「${name}」`);
    }
  });
  $('btn-delete-engine-preset')?.addEventListener('click', async () => {
    const id = state.editingPresetId;
    if (!id) return;
    state.enginePresets = state.enginePresets.filter((p) => p.id !== id);
    await persistEnginePresets();
    $('modal-engine-preset-editor').style.display = 'none';
    renderEnginePresetStrip();
    if ($('modal-engine-presets')?.style.display === 'flex') renderEnginePresetsModal();
    showToast('已删除该常用方案');
  });

  $('btn-save-current-size')?.addEventListener('click', async () => {
    const { width, height } = syncCanvasSizeFromInputs({ persist: true });
    await addCanvasSizePreset({ width, height });
  });
  $('btn-manage-size-presets')?.addEventListener('click', openCanvasSizePresetsModal);
  $('btn-add-size-preset')?.addEventListener('click', async () => {
    const name = ($('size-preset-name-input')?.value || '').trim();
    const w = $('size-preset-w-input')?.value;
    const h = $('size-preset-h-input')?.value;
    await addCanvasSizePreset({ name, width: w, height: h });
    if ($('size-preset-name-input')) $('size-preset-name-input').value = '';
  });

  $('studio-nai-steps')?.addEventListener('change', (e) => { state.settings.nai.steps = Math.min(50, Math.max(1, Number(e.target.value) || 28)); e.target.value = state.settings.nai.steps; persistNaiSettings(); renderEnginePresetStrip(); });
  $('studio-nai-scale')?.addEventListener('change', (e) => { state.settings.nai.scale = Math.min(15, Math.max(1, Number(e.target.value) || 5.5)); e.target.value = state.settings.nai.scale; persistNaiSettings(); renderEnginePresetStrip(); });
  $('studio-nai-sampler')?.addEventListener('change', (e) => { state.settings.nai.sampler = e.target.value; persistNaiSettings(); renderEnginePresetStrip(); });
  $('studio-nai-uc')?.addEventListener('change', (e) => { state.settings.nai.ucPreset = e.target.value; persistNaiSettings(); renderEnginePresetStrip(); });
  $('studio-nai-quality')?.addEventListener('change', (e) => { state.settings.nai.qualityToggle = e.target.checked; persistNaiSettings(); renderEnginePresetStrip(); });

  $('studio-comfy-workflow').addEventListener('change', (e) => {
    state.settings.comfy.workflowId = e.target.value;
    state.activeComfyStageIdx = 0;
    clearAllComfyLoras(e.target.value);
    updateDeleteWorkflowBtn();
    persistComfySettings();
    renderComfyStageControls();
    renderStudioLoraList();
    renderEnginePresetStrip();
  });
  $('btn-delete-comfy-wf').addEventListener('click', async () => {
    const id = $('studio-comfy-workflow').value;
    if (!id) return;
    await db.deleteWorkflow(id);
    state.workflows = await db.listWorkflows();
    state.settings.comfy.workflowId = state.workflows[0]?.id || '';
    state.activeComfyStageIdx = 0;
    if (state.settings.comfy.workflowStageOverrides?.[id]) {
      delete state.settings.comfy.workflowStageOverrides[id];
    }
    await persistComfySettings();
    renderWorkflowSelect();
    renderComfyStageControls();
    renderStudioLoraList();
    renderEnginePresetStrip();
    showToast('已删除该工作流');
  });
  $('studio-comfy-preserve-params')?.addEventListener('change', (e) => {
    state.settings.comfy.preserveWorkflowParams = e.target.checked;
    persistComfySettings();
    renderComfyStageControls();
  });
  $('btn-comfy-reset-stages')?.addEventListener('click', () => {
    const wf = getActiveComfyWorkflow();
    if (wf && state.settings.comfy.workflowStageOverrides?.[wf.id]) {
      delete state.settings.comfy.workflowStageOverrides[wf.id];
      persistComfySettings();
      renderComfyStageControls();
      renderStudioLoraList();
      renderEnginePresetStrip();
      showToast('已恢复工作流原始阶段配置');
    }
  });
  $('studio-comfy-model').addEventListener('change', (e) => { const { type, name } = decodeComfyModelValue(e.target.value); state.settings.comfy.checkpoint = name; state.settings.comfy.baseModelType = type; persistComfySettings(); renderEnginePresetStrip(); });
  $('studio-comfy-stage-model')?.addEventListener('change', (e) => {
    const { type, name } = decodeComfyModelValue(e.target.value);
    setActiveComfyStageOverride({ model: name || '', modelType: type || 'diffusion' });
  });
  $('studio-comfy-sampler').addEventListener('change', (e) => { setActiveComfyStageOverride({ sampler: e.target.value }); });
  $('studio-comfy-scheduler').addEventListener('change', (e) => { setActiveComfyStageOverride({ scheduler: e.target.value }); });
  $('studio-comfy-steps').addEventListener('change', (e) => {
    const val = Math.min(150, Math.max(1, Math.round(Number(e.target.value) || 26)));
    e.target.value = val;
    setActiveComfyStageOverride({ steps: val });
  });
  $('studio-comfy-cfg').addEventListener('change', (e) => {
    const val = Math.min(30, Math.max(0, Number(e.target.value) || 0));
    e.target.value = val;
    setActiveComfyStageOverride({ cfg: val });
  });
  $('studio-comfy-denoise')?.addEventListener('change', (e) => {
    const val = Math.min(1, Math.max(0, Number(e.target.value)));
    const safe = Number.isFinite(val) ? Number(val.toFixed(2)) : 1;
    e.target.value = safe;
    setActiveComfyStageOverride({ denoise: safe });
  });
  $('studio-comfy-scale-by')?.addEventListener('change', (e) => {
    const val = Math.min(4, Math.max(1, Number(e.target.value) || 1.5));
    const safe = Number(val.toFixed(2));
    e.target.value = safe;
    setActiveComfyStageOverride({ scaleBy: safe });
  });
  $('btn-open-lora-picker').addEventListener('click', openLoraPicker);
  $('btn-toggle-all-comfy-loras')?.addEventListener('click', () => {
    const cur = getActiveLoraList();
    if (!cur.length) return;
    const allOn = cur.every((l) => l && l.enabled !== false);
    const nextEnabled = !allOn;
    const nextList = cur.map((l) => ({ ...l, enabled: nextEnabled }));
    const topo = getComfyWorkflowTopologyInfo();
    setActiveLoraList(nextList);
    persistComfySettings();
    renderStudioLoraList();
    const scope = topo.isMultiLora && topo.activeStage ? `「${topo.activeStage.label}」` : '当前';
    showToast(nextEnabled ? `已全部勾选${scope} LoRA` : `已取消勾选${scope}全部 LoRA`);
  });
  $('btn-clear-comfy-loras')?.addEventListener('click', () => {
    const cur = getActiveLoraList();
    if (!cur.length) return;
    const topo = getComfyWorkflowTopologyInfo();
    setActiveLoraList([]);
    persistComfySettings();
    renderStudioLoraList();
    showToast(topo.isMultiLora && topo.activeStage ? `已清空「${topo.activeStage.label}」LoRA` : '已清空当前 LoRA');
  });
  $('btn-refresh-loras').addEventListener('click', () => {
    clearComfyPreviewCache({ onlyFailed: true });
    loadLoraPickerList({ resetPage: true, refreshFolders: true });
  });
  $('lora-search-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') loadLoraPickerList({ resetPage: true }); });
  $('lora-search-input').addEventListener('search', () => loadLoraPickerList({ resetPage: true }));
  $('btn-lora-sort')?.addEventListener('click', () => {
    if (state.loraSource === 'native') {
      showToast('原生 ComfyUI 接口不含时间信息，需安装 LoRA Manager 才能按时间排序', 3000);
      return;
    }
    state.loraSort = state.loraSort === 'date_asc' ? 'date_desc' : 'date_asc';
    renderLoraFolderNavigation();
    loadLoraPickerList({ resetPage: true });
  });
  $('btn-lora-recursive')?.addEventListener('click', () => {
    state.loraRecursive = !state.loraRecursive;
    renderLoraFolderNavigation();
    loadLoraPickerList({ resetPage: true });
  });
  $('btn-toggle-lora-tree')?.addEventListener('click', () => {
    state.loraTreeCollapsed = !state.loraTreeCollapsed;
    document.querySelector('.lora-picker-sheet')?.classList.toggle('tree-collapsed', state.loraTreeCollapsed);
  });
  $('btn-lora-load-more')?.addEventListener('click', () => {
    if (!state.loraLoading && state.loraHasMore) loadLoraPickerList({ resetPage: false });
  });
  $('btn-open-recipe-picker').addEventListener('click', openRecipePicker);
  $('btn-save-comfy-recipe')?.addEventListener('click', openSaveComfyRecipeModal);
  document.querySelectorAll('#recipe-source-tabs .recipe-source-tab').forEach((btn) => {
    btn.addEventListener('click', () => setRecipePickerSource(btn.dataset.recipeSrc));
  });
  document.querySelectorAll('#save-recipe-target-group .save-recipe-target-btn').forEach((btn) => {
    btn.addEventListener('click', () => setSaveRecipeTarget(btn.dataset.target));
  });
  $('chk-save-recipe-include-disabled')?.addEventListener('change', renderSaveRecipeLoraPreview);
  $('btn-save-recipe-cover-latest')?.addEventListener('click', () => {
    const latest = state.lastResult?.imageDataUrl || state.gallery?.[0]?.imageDataUrl || '';
    if (!latest) { showToast('当前还没有生成过图片'); return; }
    saveComfyRecipeDraft.coverDataUrl = latest;
    renderSaveRecipeCoverBox();
  });
  $('btn-save-recipe-cover-gallery')?.addEventListener('click', () => {
    const strip = $('save-recipe-gallery-strip');
    if (!strip) return;
    if (strip.style.display === 'flex') { strip.style.display = 'none'; return; }
    const recent = (state.gallery || []).slice(0, 18);
    if (!recent.length) { showToast('画册里还没有图片'); return; }
    strip.innerHTML = recent.map((art) => `
      <button type="button" class="save-recipe-gallery-thumb ${saveComfyRecipeDraft.coverDataUrl === art.imageDataUrl ? 'active' : ''}" data-art-id="${escapeHtml(art.id)}">
        <img src="${art.imageDataUrl}" alt="画册选图" loading="lazy" />
      </button>`).join('');
    strip.querySelectorAll('.save-recipe-gallery-thumb').forEach((thumbBtn) => {
      thumbBtn.addEventListener('click', () => {
        const hit = (state.gallery || []).find((a) => a.id === thumbBtn.dataset.artId);
        if (!hit) return;
        saveComfyRecipeDraft.coverDataUrl = hit.imageDataUrl;
        strip.querySelectorAll('.save-recipe-gallery-thumb').forEach((b) => b.classList.toggle('active', b === thumbBtn));
        renderSaveRecipeCoverBox();
      });
    });
    strip.style.display = 'flex';
  });
  $('btn-save-recipe-cover-upload')?.addEventListener('click', () => $('input-save-recipe-cover-file')?.click());
  $('input-save-recipe-cover-file')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      saveComfyRecipeDraft.coverDataUrl = await compressImageFile(file, 720, 0.86);
      renderSaveRecipeCoverBox();
    } catch {
      showToast('读取封面图片失败');
    }
  });
  $('btn-confirm-save-recipe')?.addEventListener('click', handleConfirmSaveComfyRecipe);
  $('btn-refresh-recipes').addEventListener('click', () => {
    clearComfyPreviewCache({ onlyFailed: true });
    loadRecipePickerList({ refreshFolders: true });
  });
  $('recipe-search-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') loadRecipePickerList(); });
  $('recipe-search-input').addEventListener('search', () => loadRecipePickerList());
  $('btn-recipe-sort')?.addEventListener('click', () => {
    ensureRecipeFolderState();
    state.recipeSort = state.recipeSort === 'date_asc' ? 'date_desc' : 'date_asc';
    renderRecipeFolderNavigation();
    loadRecipePickerList({ refreshFolders: false });
  });
  $('btn-toggle-recipe-tree')?.addEventListener('click', () => {
    ensureRecipeFolderState();
    state.recipeTreeOpen = !state.recipeTreeOpen;
    renderRecipeFolderNavigation();
  });
  $('btn-recipe-recursive')?.addEventListener('click', () => {
    ensureRecipeFolderState();
    state.recipeRecursive = !state.recipeRecursive;
    renderRecipeFolderNavigation();
    loadRecipePickerList({ refreshFolders: false });
  });

  $('input-comfy-wf-file').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const normalized = normalizeComfyApiWorkflow(text);
      const saved = await db.saveWorkflow({
        name: file.name.replace(/\.json$/i, ''),
        jsonText: JSON.stringify(normalized),
      });
      state.workflows = await db.listWorkflows();
      state.settings.comfy.workflowId = saved.id;
      state.activeComfyStageIdx = 0;
      await persistComfySettings();
      renderWorkflowSelect();
      renderComfyStageControls();
      renderStudioLoraList();
      renderEnginePresetStrip();
      const importedStages = inspectComfyWorkflowStages(saved.jsonText);
      const stageNote = importedStages.length > 1 ? `（已识别 ${importedStages.length} 个采样阶段）` : '';
      showToast(`已导入并切换到工作流「${saved.name}」${stageNote}`);
    } catch (err) {
      showToast(err?.message || '导入失败：请选择 ComfyUI 导出的有效 API JSON 文件', 5200);
    }
    e.target.value = '';
  });

  $('btn-save-settings').addEventListener('click', async () => {
    state.settings.vision = {
      ...state.settings.vision,
      baseUrl: $('set-vision-url').value.trim(),
      apiKey: $('set-vision-key').value.trim(),
      model: $('set-vision-model').value.trim(),
      cachedModels: state.settings.vision.cachedModels || [],
    };
    state.settings.nai = {
      ...state.settings.nai,
      baseUrl: ($('set-nai-url')?.value || '').trim() || DEFAULT_NAI_BASE_URL,
      apiKey: $('set-nai-key').value.trim(),
    };
    state.settings.comfy = {
      ...state.settings.comfy,
      serverUrl: $('set-comfy-url').value.trim(),
      syncDeleteComputer: Boolean($('chk-comfy-sync-delete')?.checked ?? true),
    };
    state.settings.sites = {
      ...state.settings.sites,
      pixivCookie: $('set-pixiv-cookie').value.trim(),
      pixivMirror: $('set-pixiv-mirror').value.trim() || 'i.pixiv.re',
      danbooruUser: $('set-danbooru-user').value.trim(),
      danbooruKey: $('set-danbooru-key').value.trim(),
    };

    await db.setSetting('vision', state.settings.vision);
    await db.setSetting('nai', state.settings.nai);
    await db.setSetting('comfy', state.settings.comfy);
    await db.setSetting('sites', state.settings.sites);
    state.settings.updater = {
      autoCheck: Boolean($('chk-auto-update')?.checked ?? true),
      customManifestUrl: ($('input-update-manifest-url')?.value || '').trim(),
    };
    await db.setSetting('updater', state.settings.updater);
    const activeSoundPresetBtn = document.querySelector('#sound-preset-grid .sound-preset-btn.active');
    const soundVolPct = Number($('set-sound-volume')?.value || 75);
    state.settings.sound = {
      enabled: Boolean($('chk-sound-enabled')?.checked ?? true),
      onReview: Boolean($('chk-sound-review')?.checked ?? true),
      vibrate: Boolean($('chk-sound-vibrate')?.checked ?? false),
      preset: activeSoundPresetBtn?.dataset.soundPreset || state.settings.sound?.preset || 'chime',
      volume: Math.max(0.1, Math.min(1, soundVolPct / 100)),
    };
    await db.setSetting('sound', state.settings.sound);
    const bridgeUrlInput = $('input-bridge-url');
    const bridgeAutoGenInput = $('chk-bridge-autogen');
    if (bridgeUrlInput) {
      state.echoBridge = { url: bridgeUrlInput.value.trim(), autoGenerate: Boolean(bridgeAutoGenInput?.checked ?? true) };
      await db.setSetting('echo_bridge', state.echoBridge);
      if (state.echoBridge.url) syncToEchoBridge({ silent: true });
    }
    updateEngineUI();
    refreshSettingsOverviewStatus();
    $('modal-settings').style.display = 'none';
    showToast('设置已保存到手机本地');
  });

  $('btn-viewer-copy-prompt')?.addEventListener('click', () => {
    const art = state.gallery.find((a) => a.id === state.viewingArtId);
    if (!art) return;
    copyPromptText(art.positivePrompt || art.scenePrompt || '');
  });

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
    const reuseIds = Array.isArray(art.ocIds) && art.ocIds.length
      ? art.ocIds.filter((id) => state.ocs.some((o) => o.id === id))
      : (art.ocId && state.ocs.some((o) => o.id === art.ocId) ? [art.ocId] : []);
    if (reuseIds.length) {
      state.selectedOcIds = reuseIds;
      state.selectedOutfitMap = {};
      reuseIds.forEach((id) => {
        const o = state.ocs.find((x) => x.id === id);
        const savedFit = art.outfitMap?.[id];
        state.selectedOutfitMap[id] = savedFit && o?.outfits?.some((f) => f.id === savedFit)
          ? savedFit
          : (o?.outfits?.[0]?.id || null);
      });
    }
    $('input-scene-tags').value = art.scenePrompt || '';
    $('input-seed').value = art.seed || '';
    setCanvasSize(art.requestedWidth || art.width || 832, art.requestedHeight || art.height || 1216);
    renderStudioOCs();
    updateEngineUI();
    $('modal-viewer').style.display = 'none';
    switchTab('studio');
    showToast('已一键复用该作品的全部参数');
  });

  $('btn-viewer-delete').addEventListener('click', async () => {
    if (!state.viewingArtId) return;
    const targetId = state.viewingArtId;
    const targetArt = state.gallery.find((a) => a.id === targetId) || null;
    await db.deleteGalleryItem(targetId);
    state.gallery = state.gallery.filter((a) => a.id !== targetId);
    removeGalleryCardsByIds([targetId]);
    $('modal-viewer').style.display = 'none';
    const pcRes = await syncDeleteComfyOutputs(targetArt ? [targetArt] : []);
    if (pcRes.attempted && pcRes.ok && pcRes.deletedCount > 0) {
      showToast('已从画册移除，并同步删除电脑原图');
    } else if (pcRes.attempted && !pcRes.ok) {
      showToast('已从手机画册移除（电脑端未连接或未重启助手）', 3200);
    } else {
      showToast('已从本地画册移除');
    }
  });

  // 画册批量管理
  $('btn-gallery-batch-toggle')?.addEventListener('click', () => {
    setGalleryBatchMode(true);
  });

  $('btn-gallery-batch-done')?.addEventListener('click', () => {
    if (state.galleryBatchBusy) return;
    setGalleryBatchMode(false);
  });

  $('btn-gallery-select-all')?.addEventListener('click', () => {
    if (!state.galleryBatchMode || state.galleryBatchBusy) return;
    const allSelected = state.gallery.length > 0 && state.gallerySelectedIds.size >= state.gallery.length;
    if (allSelected) {
      state.gallerySelectedIds.clear();
    } else {
      state.gallery.forEach((a) => state.gallerySelectedIds.add(a.id));
    }
    $('gallery-grid')?.querySelectorAll('.art-card').forEach((card) => {
      card.classList.toggle('selected', state.gallerySelectedIds.has(card.dataset.artId));
    });
    hideGalleryBatchDeleteConfirm();
    updateGalleryBatchUi();
  });

  $('btn-gallery-batch-dc')?.addEventListener('click', () => {
    if (state.galleryBatchBusy) return;
    const selected = state.gallery.filter((a) => state.gallerySelectedIds.has(a.id));
    if (!selected.length) return;
    openDiscordShareModal(selected);
  });

  $('btn-gallery-batch-save')?.addEventListener('click', async () => {
    if (state.galleryBatchBusy) return;
    const selected = state.gallery.filter((a) => state.gallerySelectedIds.has(a.id));
    if (!selected.length) return;
    state.galleryBatchBusy = true;
    const saveBtn = $('btn-gallery-batch-save');
    const oldText = saveBtn ? saveBtn.textContent : '存到相册';
    updateGalleryBatchUi();
    let okCount = 0;
    let failCount = 0;
    const stamp = Date.now();
    try {
      for (let i = 0; i < selected.length; i++) {
        const art = selected[i];
        if (saveBtn) saveBtn.textContent = `保存中 (${i + 1}/${selected.length})...`;
        try {
          await saveImageToSystemGallery(art.imageDataUrl, `huisheng_${art.seed || stamp}_${i + 1}.png`);
          okCount++;
        } catch {
          failCount++;
        }
      }
      if (failCount === 0) {
        showToast(`已将 ${okCount} 张作品保存到系统相册`);
      } else {
        showToast(`已保存 ${okCount} 张，${failCount} 张保存失败`, 3600);
      }
    } finally {
      state.galleryBatchBusy = false;
      if (saveBtn) saveBtn.textContent = oldText;
      setGalleryBatchMode(false);
    }
  });

  $('btn-gallery-batch-delete')?.addEventListener('click', () => {
    if (state.galleryBatchBusy || !state.gallerySelectedIds.size) return;
    const count = state.gallerySelectedIds.size;
    const txt = $('gallery-batch-confirm-text');
    if (txt) txt.textContent = `确认删除选中的 ${count} 张作品？`;
    const actionsEl = $('gallery-batch-bar-actions');
    const confirmEl = $('gallery-batch-confirm');
    if (actionsEl) actionsEl.style.display = 'none';
    if (confirmEl) confirmEl.style.display = 'flex';
  });

  $('btn-gallery-batch-delete-cancel')?.addEventListener('click', () => {
    hideGalleryBatchDeleteConfirm();
  });

  $('btn-gallery-batch-delete-ok')?.addEventListener('click', async () => {
    if (state.galleryBatchBusy) return;
    const ids = Array.from(state.gallerySelectedIds);
    if (!ids.length) return;
    state.galleryBatchBusy = true;
    const okBtn = $('btn-gallery-batch-delete-ok');
    if (okBtn) okBtn.disabled = true;
    try {
      const idSet = new Set(ids);
      const removedItems = state.gallery.filter((a) => idSet.has(a.id));
      for (const id of ids) {
        await db.deleteGalleryItem(id);
      }
      state.gallery = state.gallery.filter((a) => !idSet.has(a.id));
      removeGalleryCardsByIds(ids);
      const pcRes = await syncDeleteComfyOutputs(removedItems);
      if (pcRes.attempted && pcRes.ok && pcRes.deletedCount > 0) {
        showToast(`已移除 ${ids.length} 张作品，并同步删除电脑原图 ${pcRes.deletedCount} 张`);
      } else if (pcRes.attempted && !pcRes.ok) {
        showToast(`已从手机画册移除 ${ids.length} 张（电脑端未同步）`, 3200);
      } else {
        showToast(`已从本地画册移除 ${ids.length} 张作品`);
      }
    } finally {
      state.galleryBatchBusy = false;
      if (okBtn) okBtn.disabled = false;
      setGalleryBatchMode(false);
    }
  });
}

/* ==================== 外部直达（系统分享 / 选中 / 剪贴板）与 Pinterest 画板管理 ==================== */
async function persistPinterestBoards() {
  await db.setSetting('pinterest_boards', state.pinterestBoards).catch(() => {});
}

function renderPinterestBoardsModal() {
  const listEl = $('pin-board-list');
  if (!listEl) return;
  if (!state.pinterestBoards.length) {
    listEl.innerHTML = '<div class="hint-text" style="padding:8px 0;">暂无已订阅画板，在上方粘贴公开画板链接即可添加。</div>';
    return;
  }
  listEl.innerHTML = state.pinterestBoards.map((b) => `
    <div class="pin-board-item">
      <div class="pin-board-info">
        <div class="pin-board-name">${escapeHtml(b.label)}</div>
        <div class="pin-board-sub">${escapeHtml(b.board ? `${b.user}/${b.board}` : `@${b.user}`)}</div>
      </div>
      <button class="btn-soft xs" data-del-pin-board="${escapeHtml(b.id)}" type="button">移除</button>
    </div>
  `).join('');
  listEl.querySelectorAll('[data-del-pin-board]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.delPinBoard;
      state.pinterestBoards = state.pinterestBoards.filter((b) => b.id !== id);
      if (state.activePinterestBoardId === id) state.activePinterestBoardId = 'all';
      await persistPinterestBoards();
      renderPinterestBoardsModal();
      updateSiteTabUI();
      if (state.activeSite === 'pinterest') loadSitePosts(true);
    });
  });
}

function openPinterestBoardsModal() {
  renderPinterestBoardsModal();
  $('modal-pin-boards').style.display = 'flex';
}

async function addPinterestBoard(rawInput, customName = '') {
  const isShort = Boolean(extractPinterestShortUrl(rawInput));
  if (isShort) showToast('正在展开 pin.it 短链...', 2600);
  const res = await resolvePinterestBoardInput(rawInput, customName);
  if (!res?.ok || !res.board) {
    showToast(res?.error || '请输入有效的 Pinterest 公开画板链接、pin.it 短链或 用户名/画板名', 3800);
    return null;
  }
  const parsed = res.board;
  const exists = state.pinterestBoards.find((b) => b.id === parsed.id);
  if (exists) {
    if (customName.trim()) exists.label = customName.trim();
  } else {
    state.pinterestBoards.unshift(parsed);
  }
  await persistPinterestBoards();
  renderPinterestBoardsModal();
  updateSiteTabUI();
  showToast(`已添加画板「${parsed.label}」`);
  return parsed;
}

function applyPromptToStudio(promptText, { autoGenerate = false, toastMsg = '' } = {}) {
  const clean = extractPromptFromReply(promptText);
  if (!clean) {
    showToast('没有检测到有效的提示词内容');
    return;
  }
  const input = $('input-scene-tags');
  if (input) input.value = clean;
  updatePromptPreview();
  switchTab('studio');
  if (toastMsg) showToast(toastMsg);
  if (autoGenerate) {
    if (state.isGenerating) {
      showToast('已填入提示词，当前有生图任务进行中，完成后点「绘制」即可', 3000);
    } else {
      handleGenerate();
    }
  }
}

function openIncomingShareTextModal(cleanText) {
  $('incoming-share-title').textContent = '收到来自外部的提示词';
  $('incoming-share-text-view').style.display = 'block';
  $('incoming-share-img-view').style.display = 'none';
  $('incoming-share-foot-text').style.display = 'flex';
  $('incoming-share-foot-img').style.display = 'none';
  $('incoming-share-textarea').value = cleanText;
  if ($('chk-share-autogen')) $('chk-share-autogen').checked = Boolean(state.shareAutoGenerate);
  $('modal-incoming-share').style.display = 'flex';
}

function openIncomingShareImageModal(dataUrl, sourceLabel = '外部图片') {
  state.incomingShareImgDataUrl = dataUrl;
  state.incomingShareSourceLabel = sourceLabel;
  $('incoming-share-title').textContent = `收到来自${sourceLabel}的图片`;
  $('incoming-share-text-view').style.display = 'none';
  $('incoming-share-img-view').style.display = 'block';
  $('incoming-share-foot-text').style.display = 'none';
  $('incoming-share-foot-img').style.display = 'flex';
  $('incoming-share-img').src = dataUrl;
  $('incoming-share-img-hint').textContent = '可直接反推提示词，或先载入为绘境参考图';
  $('modal-incoming-share').style.display = 'flex';
}

const LAST_SEEN_CLIP_KEY = 'echo_last_seen_clip_v1';
const LAST_HANDLED_SHARE_KEY = 'echo_last_handled_share_v1';
const activeShareSignatures = new Set();

function loadLastSeenClipText() {
  try {
    return localStorage.getItem(LAST_SEEN_CLIP_KEY) || '';
  } catch {
    return '';
  }
}

function rememberSeenClipboardText(text) {
  const val = String(text || '').trim();
  if (!val) return;
  state.lastSeenClipText = val;
  try {
    localStorage.setItem(LAST_SEEN_CLIP_KEY, val.slice(0, 4000));
  } catch {}
}

function rememberAppCopiedText(text) {
  const val = String(text || '').trim();
  if (!val) return;
  state.lastAppCopiedText = val;
  rememberSeenClipboardText(val);
}

function computeIncomingShareSignature(payload) {
  if (!payload || !payload.type) return '';
  if (payload.type === 'text') {
    const raw = String(payload.text || '').trim();
    const pinUrl = extractPinterestPinUrl(raw);
    return pinUrl ? `pin:${pinUrl}` : `text:${raw.slice(0, 400)}`;
  }
  if (payload.type === 'image') {
    const d = String(payload.dataUrl || '');
    return `img:${d.length}:${d.slice(0, 96)}:${d.slice(-64)}`;
  }
  return '';
}

function readLastHandledShare() {
  try {
    const raw = localStorage.getItem(LAST_HANDLED_SHARE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeLastHandledShare(sig) {
  if (!sig) return;
  try {
    localStorage.setItem(LAST_HANDLED_SHARE_KEY, JSON.stringify({ sig, ts: Date.now() }));
  } catch {}
}

function looksLikeImagePrompt(raw, clean) {
  if (!clean || clean.length < 10) return false;
  if (/https?:\/\/\S+/i.test(clean)) return false;
  if (/```(?:[a-zA-Z0-9_-]+)?\s*\n[\s\S]*?```/.test(raw)) return true;
  if (/<lora:[^>]+>/i.test(clean)) return true;
  if (/\b(?:masterpiece|best quality|highres|1girl|1boy|solo|artist:|amazing quality|very aesthetic)\b/i.test(clean)) return true;
  const commaParts = clean.split(',').map((s) => s.trim()).filter(Boolean);
  if (commaParts.length >= 3) {
    const asciiTagged = commaParts.filter((p) => /[a-zA-Z]{2,}/.test(p) && p.length <= 60).length;
    if (asciiTagged >= 3) return true;
  }
  return false;
}

async function handleIncomingSharePayload(payload, { fromPending = false } = {}) {
  if (!payload || !payload.type) return;
  const sig = computeIncomingShareSignature(payload);
  if (sig) {
    if (activeShareSignatures.has(sig)) return;
    const last = readLastHandledShare();
    if (last && last.sig === sig) {
      if (fromPending) return;
      if (Date.now() - Number(last.ts || 0) < 6000) return;
    }
    activeShareSignatures.add(sig);
    writeLastHandledShare(sig);
  }

  try {
    if (payload.type === 'image' && payload.dataUrl) {
      openIncomingShareImageModal(payload.dataUrl, '外部应用');
      return;
    }
    if (payload.type === 'text' && payload.text) {
      const raw = String(payload.text).trim();
      rememberSeenClipboardText(raw);
      const pinUrl = extractPinterestPinUrl(raw);
      if (pinUrl) {
        showToast('正在解析 Pinterest 图片...', 3000);
        try {
          const res = await resolvePinterestPinImage(pinUrl);
          openIncomingShareImageModal(res.dataUrl, ' Pinterest ');
        } catch (err) {
          showToast(`解析 Pinterest 图片失败：${err.message || '请稍后重试'}`, 3800);
        }
        return;
      }

      const clean = extractPromptFromReply(raw);
      if (!clean) return;
      if (state.shareAutoGenerate) {
        applyPromptToStudio(clean, { autoGenerate: true, toastMsg: '已收到提示词并开始绘制' });
      } else {
        openIncomingShareTextModal(clean);
      }
    }
  } finally {
    if (sig) activeShareSignatures.delete(sig);
  }
}

function hideClipboardPromptBar() {
  const bar = $('clipboard-prompt-bar');
  if (bar) bar.style.display = 'none';
  if (state.pendingClipPrompt) rememberSeenClipboardText(state.pendingClipPrompt);
  state.pendingClipPrompt = '';
}

let clipCheckTimer = null;
function scheduleClipboardCheck() {
  clearTimeout(clipCheckTimer);
  clipCheckTimer = setTimeout(async () => {
    const modalOpen = $('modal-incoming-share')?.style.display === 'flex';
    if (modalOpen) return;
    const raw = (await readClipboardText()).trim();
    if (!raw || raw.length < 12) return;
    const persistedSeen = state.lastSeenClipText || loadLastSeenClipText();
    if (raw === persistedSeen || raw === state.lastAppCopiedText) {
      state.lastSeenClipText = raw;
      return;
    }

    const clean = extractPromptFromReply(raw);
    if (!looksLikeImagePrompt(raw, clean)) {
      rememberSeenClipboardText(raw);
      return;
    }
    if (clean === state.lastAppCopiedText || clean === ($('input-scene-tags')?.value || '').trim()) {
      rememberSeenClipboardText(raw);
      return;
    }

    rememberSeenClipboardText(raw);
    state.pendingClipPrompt = clean;
    const previewEl = $('clip-prompt-preview');
    if (previewEl) previewEl.textContent = clean.replace(/\s+/g, ' ');
    const bar = $('clipboard-prompt-bar');
    if (bar) bar.style.display = 'flex';
  }, 450);
}

function bindQuickShareAndPinterestEvents() {
  $('btn-pin-boards')?.addEventListener('click', () => openPinterestBoardsModal());
  $('btn-add-pin-board')?.addEventListener('click', async () => {
    const btn = $('btn-add-pin-board');
    const urlInput = $('input-pin-board-url');
    const nameInput = $('input-pin-board-name');
    if (btn) { btn.disabled = true; btn.textContent = '解析中...'; }
    try {
      const added = await addPinterestBoard(urlInput?.value || '', nameInput?.value || '');
      if (added) {
        if (urlInput) urlInput.value = '';
        if (nameInput) nameInput.value = '';
        if (state.activeSite === 'pinterest') loadSitePosts(true);
      }
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '添加'; }
    }
  });

  $('chk-share-autogen')?.addEventListener('change', async (e) => {
    state.shareAutoGenerate = Boolean(e.target.checked);
    await db.setSetting('share_auto_generate', state.shareAutoGenerate).catch(() => {});
  });

  $('btn-share-fill-only')?.addEventListener('click', () => {
    const text = $('incoming-share-textarea')?.value || '';
    $('modal-incoming-share').style.display = 'none';
    applyPromptToStudio(text, { autoGenerate: false, toastMsg: '已填入绘境提示词' });
  });

  $('btn-share-fill-gen')?.addEventListener('click', () => {
    const text = $('incoming-share-textarea')?.value || '';
    $('modal-incoming-share').style.display = 'none';
    applyPromptToStudio(text, { autoGenerate: true, toastMsg: '已填入提示词并开始绘制' });
  });

  $('btn-share-as-ref')?.addEventListener('click', () => {
    if (!state.incomingShareImgDataUrl) return;
    $('modal-incoming-share').style.display = 'none';
    setWorkshopReferenceImage(state.incomingShareImgDataUrl, `来自${state.incomingShareSourceLabel}的参考图`);
    showToast('已送入提示词工坊');
  });

  $('btn-share-reverse')?.addEventListener('click', () => {
    if (!state.incomingShareImgDataUrl) return;
    $('modal-incoming-share').style.display = 'none';
    setWorkshopReferenceImage(state.incomingShareImgDataUrl, `来自${state.incomingShareSourceLabel}的参考图`, { autoReverse: true });
  });

  $('btn-clip-fill')?.addEventListener('click', () => {
    const text = state.pendingClipPrompt;
    hideClipboardPromptBar();
    applyPromptToStudio(text, { autoGenerate: false, toastMsg: '已填入绘境提示词' });
  });

  $('btn-clip-gen')?.addEventListener('click', () => {
    const text = state.pendingClipPrompt;
    hideClipboardPromptBar();
    applyPromptToStudio(text, { autoGenerate: true, toastMsg: '已填入提示词并开始绘制' });
  });

  $('btn-clip-dismiss')?.addEventListener('click', () => hideClipboardPromptBar());

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') scheduleClipboardCheck();
  });
  window.addEventListener('focus', () => scheduleClipboardCheck());
}

/* ==================== 回声之桥（Echo Bridge MCP）双向联动 ==================== */
const BRIDGE_HEADERS = { 'ngrok-skip-browser-warning': '1' };

function resolveBridgeCanvasBase(rawUrl) {
  const s = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!s || !/^https?:\/\//i.test(s)) return '';
  if (/\/canvas(?:\/[^/?#]+)?$/i.test(s)) return s;
  if (/\/mcp(\/[^/?#]+)?$/i.test(s)) return s.replace(/\/mcp(\/[^/?#]+)?$/i, '/canvas$1');
  return `${s}/canvas`;
}

function setBridgeStatusText(msg) {
  const el = $('bridge-status-text');
  if (el) el.textContent = msg;
}

async function syncToEchoBridge({ silent = false } = {}) {
  const base = resolveBridgeCanvasBase(state.echoBridge?.url);
  if (!base) {
    if (!silent) showToast('请先粘贴有效的回声之桥链接');
    setBridgeStatusText('未连接');
    return false;
  }
  const payload = {
    ocs: state.ocs.map((o) => ({
      id: o.id,
      name: o.name,
      subtitle: o.subtitle || '',
      corePrompt: o.corePrompt || '',
      outfits: (o.outfits || []).map((f) => ({ id: f.id, name: f.name, prompt: f.prompt || '' })),
    })),
    skills: state.promptSkills.map((s) => ({
      id: s.id,
      name: s.name,
      content: s.content || '',
      isDefaultVision: s.id === state.defaultVisionSkillId,
    })),
  };
  try {
    const res = await smartHttpJson({
      url: `${base}/sync`,
      method: 'POST',
      headers: BRIDGE_HEADERS,
      body: payload,
      timeoutMs: 12000,
    });
    const t = new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    setBridgeStatusText(`已连接 · 已同步 ${res.ocsCount ?? payload.ocs.length} 个 OC、${res.skillsCount ?? payload.skills.length} 个技能（${t}）`);
    if (!silent) showToast(`已连上回声之桥并同步 ${payload.ocs.length} 个 OC、${payload.skills.length} 个技能`);
    return true;
  } catch (err) {
    setBridgeStatusText(`连接失败：${err.message || '请确认回声之桥正在运行'}`);
    if (!silent) showToast(`连接回声之桥失败：${err.message || '请检查链接和网络'}`, 3600);
    return false;
  }
}

function applyBridgeJobToStudio(job) {
  if (!job || !job.positivePrompt) return;

  const rawBridgeNames = Array.isArray(job.ocNames) && job.ocNames.length
    ? job.ocNames
    : (job.ocName ? String(job.ocName).split(/[,，+、]/).map((s) => s.trim()).filter(Boolean) : []);
  if (rawBridgeNames.length) {
    if (rawBridgeNames.length === 1 && ['无', 'none', '自由创作', 'free'].includes(rawBridgeNames[0].toLowerCase())) {
      clearStudioOCs();
      renderStudioOCs();
    } else {
      const matchedOcs = [];
      rawBridgeNames.forEach((rawN) => {
        const tn = String(rawN).trim().toLowerCase();
        const oc = state.ocs.find((o) => o.name.trim().toLowerCase() === tn)
          || state.ocs.find((o) => o.name.trim().toLowerCase().includes(tn));
        if (oc && !matchedOcs.some((m) => m.id === oc.id)) matchedOcs.push(oc);
      });
      if (matchedOcs.length) {
        state.selectedOcIds = matchedOcs.map((o) => o.id);
        state.selectedOutfitMap = {};
        matchedOcs.forEach((oc, idx) => {
          const outfitHint = Array.isArray(job.outfitNames) ? job.outfitNames[idx] : (idx === 0 ? job.outfitName : '');
          if (outfitHint && Array.isArray(oc.outfits) && oc.outfits.length) {
            const on = String(outfitHint).trim().toLowerCase();
            const matchedOutfit = oc.outfits.find((f) => f.name.trim().toLowerCase() === on)
              || oc.outfits.find((f) => f.name.trim().toLowerCase().includes(on));
            state.selectedOutfitMap[oc.id] = matchedOutfit ? matchedOutfit.id : (oc.outfits[0]?.id || null);
          } else {
            state.selectedOutfitMap[oc.id] = oc.outfits?.[0]?.id || null;
          }
        });
        renderStudioOCs();
      }
    }
  }

  if (job.ratio) {
    const r = String(job.ratio).trim().toLowerCase();
    const dimMatch = r.match(/^(\d{3,4})\s*[x×*]\s*(\d{3,4})$/);
    if (dimMatch) {
      setCanvasSize(Number(dimMatch[1]), Number(dimMatch[2]));
    } else if (r === 'portrait' || r === '竖图') {
      setCanvasSize(832, 1216);
    } else if (r === 'landscape' || r === '横图') {
      setCanvasSize(1216, 832);
    } else if (r === 'square' || r === '方图') {
      setCanvasSize(1024, 1024);
    }
  }

  if (job.negativePrompt) {
    state.customNegativePrompt = job.negativePrompt;
    if ($('pm-neg-input')) $('pm-neg-input').value = job.negativePrompt;
  }

  const willAutoGen = Boolean(job.autoGenerate) && (state.echoBridge?.autoGenerate !== false);
  const noteSuffix = job.note ? `：${job.note}` : '';
  applyPromptToStudio(job.positivePrompt, {
    autoGenerate: willAutoGen,
    toastMsg: willAutoGen ? `收到网页 AI 推送${noteSuffix}，已开始绘制` : `已收到网页 AI 提示词${noteSuffix}`,
  });
}

async function pollEchoBridge() {
  if (state.bridgePolling || document.visibilityState !== 'visible') return;
  const base = resolveBridgeCanvasBase(state.echoBridge?.url);
  if (!base) return;
  state.bridgePolling = true;
  try {
    const res = await smartHttpJson({
      url: `${base}/poll`,
      method: 'GET',
      headers: BRIDGE_HEADERS,
      timeoutMs: 8000,
    });
    const jobs = Array.isArray(res?.jobs) ? res.jobs : [];
    if (jobs.length > 0) {
      const latest = jobs[jobs.length - 1];
      const willAutoGen = Boolean(latest.autoGenerate) && (state.echoBridge?.autoGenerate !== false);
      await smartHttpJson({
        url: `${base}/ack`,
        method: 'POST',
        headers: BRIDGE_HEADERS,
        body: { ids: jobs.map((j) => j.id), status: willAutoGen ? 'started' : 'filled', detail: latest.note || '' },
        timeoutMs: 8000,
      }).catch(() => {});
      applyBridgeJobToStudio(latest);
    }
  } catch {
    // silent background poll
  } finally {
    state.bridgePolling = false;
  }
}

let bridgePollTimer = null;
function startEchoBridgePolling() {
  clearInterval(bridgePollTimer);
  bridgePollTimer = setInterval(() => {
    if (state.echoBridge?.url && document.visibilityState === 'visible') {
      pollEchoBridge();
    }
  }, 5000);
}

function bindEchoBridgeEvents() {
  $('btn-bridge-sync-now')?.addEventListener('click', async () => {
    const url = ($('input-bridge-url')?.value || '').trim();
    const autoGenerate = Boolean($('chk-bridge-autogen')?.checked ?? true);
    state.echoBridge = { url, autoGenerate };
    await db.setSetting('echo_bridge', state.echoBridge);
    const ok = await syncToEchoBridge({ silent: false });
    if (ok) pollEchoBridge();
  });

  $('btn-bridge-disconnect')?.addEventListener('click', async () => {
    state.echoBridge = { url: '', autoGenerate: Boolean($('chk-bridge-autogen')?.checked ?? true) };
    if ($('input-bridge-url')) $('input-bridge-url').value = '';
    await db.setSetting('echo_bridge', state.echoBridge);
    setBridgeStatusText('已断开回声之桥连接');
    showToast('已断开回声之桥');
  });

  $('chk-bridge-autogen')?.addEventListener('change', async (e) => {
    state.echoBridge = { ...(state.echoBridge || { url: '' }), autoGenerate: Boolean(e.target.checked) };
    await db.setSetting('echo_bridge', state.echoBridge);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.echoBridge?.url) pollEchoBridge();
  });
  window.addEventListener('focus', () => {
    if (state.echoBridge?.url) pollEchoBridge();
  });
}

/* ==================== 电脑电源遥控（通过回声之桥） ==================== */
let pcPowerTargetAt = 0;
let pcPowerTicker = null;

function formatPowerCountdown(sec) {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return `${h} 小时 ${m} 分 ${r} 秒`;
  if (m > 0) return `${m} 分 ${r} 秒`;
  return `${r} 秒`;
}

function renderPcPowerCountdown() {
  const box = $('pc-power-countdown');
  const cancelBtn = $('btn-power-cancel');
  if (!box || !cancelBtn) return;
  if (!pcPowerTargetAt || pcPowerTargetAt <= Date.now()) {
    pcPowerTargetAt = 0;
    box.style.display = 'none';
    cancelBtn.style.display = 'none';
    clearInterval(pcPowerTicker);
    pcPowerTicker = null;
    return;
  }
  const remain = Math.max(0, Math.round((pcPowerTargetAt - Date.now()) / 1000));
  box.textContent = `倒计时关机中：还剩 ${formatPowerCountdown(remain)}`;
  box.style.display = 'block';
  cancelBtn.style.display = 'block';
}

function startPcPowerCountdown(ts) {
  pcPowerTargetAt = ts ? Number(ts) : 0;
  clearInterval(pcPowerTicker);
  pcPowerTicker = null;
  renderPcPowerCountdown();
  if (pcPowerTargetAt > Date.now()) {
    pcPowerTicker = setInterval(renderPcPowerCountdown, 1000);
  }
}

async function refreshPcPowerStatus() {
  const statusEl = $('pc-power-status');
  const base = resolveBridgeCanvasBase(state.echoBridge?.url);
  if (!base) {
    if (statusEl) statusEl.textContent = '请先在「接口配置 → 回声之桥」填入链接';
    startPcPowerCountdown(0);
    return;
  }
  if (statusEl) statusEl.textContent = '正在连接电脑...';
  try {
    const res = await smartHttpJson({
      url: `${base}/power`,
      method: 'GET',
      headers: BRIDGE_HEADERS,
      timeoutMs: 8000,
    });
    if (res.supported === false) {
      if (statusEl) statusEl.textContent = '当前回声之桥未运行在 Windows 电脑上，不支持关机遥控';
    } else if (statusEl) {
      statusEl.textContent = '电脑在线 · 可随时远程关机或睡眠';
    }
    startPcPowerCountdown(res.scheduledShutdownAt || 0);
  } catch {
    if (statusEl) statusEl.textContent = '暂时无法连上电脑，请确认回声之桥正在运行';
    startPcPowerCountdown(0);
  }
}

async function sendPcPowerAction(action, minutes) {
  const base = resolveBridgeCanvasBase(state.echoBridge?.url);
  if (!base) {
    $('modal-pc-power').style.display = 'none';
    openSettingsModal('bridge');
    showToast('请先连接回声之桥');
    return;
  }
  try {
    const res = await smartHttpJson({
      url: `${base}/power`,
      method: 'POST',
      headers: BRIDGE_HEADERS,
      body: minutes ? { action, minutes } : { action },
      timeoutMs: 10000,
    });
    startPcPowerCountdown(res.scheduledShutdownAt || 0);
    if ($('pc-power-confirm')) $('pc-power-confirm').style.display = 'none';
    showToast(res.message || '指令已发送', 3200);
  } catch (err) {
    showToast(err.message || '操作失败，请检查回声之桥连接', 3400);
  }
}

function openPcPowerModal() {
  if ($('pc-power-confirm')) $('pc-power-confirm').style.display = 'none';
  $('modal-pc-power').style.display = 'flex';
  refreshPcPowerStatus();
}

function bindPcPowerEvents() {
  $('btn-pc-power')?.addEventListener('click', () => openPcPowerModal());

  document.querySelectorAll('[data-power-action="shutdown_delay"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mins = Number(btn.dataset.powerMin) || 30;
      sendPcPowerAction('shutdown_delay', mins);
    });
  });

  $('btn-power-sleep')?.addEventListener('click', () => sendPcPowerAction('sleep'));
  $('btn-power-now')?.addEventListener('click', () => {
    const box = $('pc-power-confirm');
    if (box) box.style.display = 'block';
  });
  $('btn-power-confirm-cancel')?.addEventListener('click', () => {
    const box = $('pc-power-confirm');
    if (box) box.style.display = 'none';
  });
  $('btn-power-confirm-ok')?.addEventListener('click', () => sendPcPowerAction('shutdown_now'));
  $('btn-power-cancel')?.addEventListener('click', () => sendPcPowerAction('cancel'));
}

/* ==================== 双通道自动更新（Web 热更新 + APK 覆盖更新） ==================== */
function setUpdateBadgeDot(visible) {
  const dot = $('settings-update-dot');
  if (dot) dot.style.display = visible ? 'block' : 'none';
}

function showOtaUpdateBar({ mode, label, desc, actionText }) {
  const bar = $('ota-update-bar');
  if (!bar) return;
  state.updater.barMode = mode;
  if ($('ota-bar-label')) $('ota-bar-label').textContent = label || '发现新版本';
  if ($('ota-bar-desc')) $('ota-bar-desc').textContent = desc || '新版本已就绪';
  if ($('btn-ota-bar-action')) $('btn-ota-bar-action').textContent = actionText || '立即应用';
  bar.style.display = 'flex';
  setUpdateBadgeDot(true);
}

function hideOtaUpdateBar() {
  const bar = $('ota-update-bar');
  if (bar) bar.style.display = 'none';
}

function setUpdateProgressUI({ visible, percent = 0, label = '' }) {
  const wrap = $('update-progress-wrap');
  const fill = $('update-progress-fill');
  const text = $('update-progress-label');
  if (!wrap) return;
  wrap.style.display = visible ? 'block' : 'none';
  if (fill) {
    const pct = Math.max(0, Math.min(100, Number(percent) || 0));
    fill.style.width = `${pct}%`;
  }
  if (text && label) text.textContent = label;
}

function renderUpdaterPanel() {
  const buildInfo = getLocalBuildInfo();
  const ns = state.updater.nativeState || {
    isNative: isNativeAndroid(),
    appVersion: buildInfo.appVersion,
    nativeVersion: buildInfo.nativeVersion,
    isUsingOta: false,
    activeBundleId: '',
    hasStagedBundle: false,
    stagedBundleId: '',
    stagedAppVersion: '',
    stagedChangelog: '',
    hasDownloadedApk: false,
  };
  const res = state.updater.latestResult;

  const verEl = $('update-version-badge');
  const modeEl = $('update-mode-badge');
  const metaEl = $('update-meta-line');
  const statusEl = $('update-status-text');
  const changelogEl = $('update-changelog-box');
  const btnCheck = $('btn-check-update');
  const btnApplyOta = $('btn-apply-ota');
  const btnDownloadApk = $('btn-download-apk');
  const btnInstallAgain = $('btn-install-apk-again');
  const btnResetBuiltin = $('btn-reset-builtin');

  const currentBundleId = ns.activeBundleId || buildInfo.bundleId || 'local';
  if (verEl) verEl.textContent = `v${buildInfo.appVersion || ns.appVersion}`;
  if (modeEl) {
    if (!ns.isNative) {
      modeEl.textContent = '网页预览';
      modeEl.classList.remove('ota');
    } else if (ns.isUsingOta) {
      modeEl.textContent = '热更新生效中';
      modeEl.classList.add('ota');
    } else {
      modeEl.textContent = '安装包内置';
      modeEl.classList.remove('ota');
    }
  }
  if (metaEl) {
    metaEl.textContent = `资源包：${currentBundleId} · 原生底座：v${ns.nativeVersion || buildInfo.nativeVersion}`;
  }
  if (statusEl) {
    statusEl.textContent = state.updater.statusMessage || '尚未检查更新';
  }

  const changelogText = res?.apkMeta?.changelog || res?.manifest?.changelog || ns.stagedChangelog || '';
  if (changelogEl) {
    if (changelogText && (ns.hasStagedBundle || res?.status === 'apk_available' || res?.status === 'ota_ready' || res?.status === 'ota_available')) {
      const targetVer = res?.apkMeta?.appVersion || res?.manifest?.appVersion || ns.stagedAppVersion || '';
      const sizeHint = res?.status === 'apk_available' && res?.apkMeta?.apkSize
        ? `（安装包 ${formatBytes(res.apkMeta.apkSize)}）`
        : (res?.manifest?.bundleSize ? `（热更包 ${formatBytes(res.manifest.bundleSize)}）` : '');
      changelogEl.textContent = `${targetVer ? `新版 v${targetVer}${sizeHint}\n` : ''}${changelogText}`;
      changelogEl.style.display = 'block';
    } else {
      changelogEl.style.display = 'none';
    }
  }

  if (btnCheck) {
    btnCheck.disabled = state.updater.checking || state.updater.downloading;
    btnCheck.textContent = state.updater.checking ? '正在检查更新…' : '立即检查更新';
  }
  if (btnApplyOta) {
    btnApplyOta.style.display = ns.isNative && ns.hasStagedBundle ? 'inline-flex' : 'none';
    btnApplyOta.disabled = state.updater.downloading;
  }
  if (btnDownloadApk) {
    const showApkBtn = res?.status === 'apk_available' && Boolean(res?.apkMeta?.apkUrl);
    btnDownloadApk.style.display = showApkBtn ? 'inline-flex' : 'none';
    btnDownloadApk.disabled = state.updater.downloading;
    btnDownloadApk.textContent = state.updater.downloading
      ? '正在下载安装包…'
      : `下载并安装新版 APK（v${res?.apkMeta?.appVersion || ''}）`;
  }
  if (btnInstallAgain) {
    btnInstallAgain.style.display = ns.isNative && (state.updater.needInstallPermission || ns.hasDownloadedApk) && res?.status === 'apk_available'
      ? 'inline-flex'
      : 'none';
  }
  if (btnResetBuiltin) {
    btnResetBuiltin.style.display = ns.isNative && ns.isUsingOta ? 'inline-flex' : 'none';
  }
}

async function handleApplyStagedOta() {
  try {
    hideOtaUpdateBar();
    showToast('正在切换到新版本…');
    await applyStagedOta();
  } catch (err) {
    showToast(err?.message || '应用新版本失败');
  }
}

async function handleDownloadApk() {
  const apkMeta = state.updater.latestResult?.apkMeta;
  if (!apkMeta?.apkUrl) {
    openReleasePage(state.updater.latestResult?.manifest?.releasePageUrl);
    return;
  }
  if (state.updater.downloading) return;
  state.updater.downloading = true;
  state.updater.needInstallPermission = false;
  state.updater.statusMessage = `正在下载新版安装包 v${apkMeta.appVersion || ''}…`;
  setUpdateProgressUI({ visible: true, percent: 2, label: '正在连接下载服务器…' });
  renderUpdaterPanel();

  try {
    const res = await downloadAndInstallApk(apkMeta);
    state.updater.nativeState = await getNativeUpdateState();
    if (res?.status === 'need_permission') {
      state.updater.needInstallPermission = true;
      state.updater.statusMessage = '安装包已下好，请在系统设置中允许「回声绘境」安装应用，返回后点下方「继续安装」即可（数据完整保留）。';
      showToast('请先允许「回声绘境」安装未知应用，返回后点继续安装');
    } else if (res?.status === 'installing') {
      state.updater.statusMessage = '已调起安卓系统安装界面，请点击「安装」完成覆盖升级（OC 档案与画册不会丢失）。';
      hideOtaUpdateBar();
    } else {
      state.updater.statusMessage = '已在浏览器中打开安装包下载。';
    }
  } catch (err) {
    state.updater.statusMessage = err?.message || '下载安装包失败，可点下方前往 Releases 手动下载';
    showToast(state.updater.statusMessage);
  } finally {
    state.updater.downloading = false;
    setUpdateProgressUI({ visible: false });
    renderUpdaterPanel();
  }
}

async function runUpdateCheck({ silent = false } = {}) {
  if (state.updater.checking || state.updater.downloading) return;
  state.updater.checking = true;
  if (!silent) {
    state.updater.statusMessage = '正在连接云端检查新版本…';
    renderUpdaterPanel();
  }

  try {
    const customManifestUrl = state.settings.updater?.customManifestUrl || '';
    const res = await checkForUpdates({ customManifestUrl, ignoreFailed: !silent });
    state.updater.latestResult = res;
    state.updater.nativeState = res.nativeState;

    if (res.status === 'up_to_date') {
      state.updater.statusMessage = `当前已是最新版本（${res.currentBundleId}）`;
      setUpdateBadgeDot(Boolean(res.nativeState?.hasStagedBundle));
      if (!silent) showToast('当前已是最新版本');
      return;
    }

    if (res.status === 'skipped_failed') {
      state.updater.statusMessage = `检测到版本 ${res.manifest.bundleId}，但该版本上次启动异常已跳过；可手动点击检查重试。`;
      return;
    }

    if (res.status === 'apk_building') {
      state.updater.statusMessage = `发现底层更新 v${res.manifest.appVersion}，云端正在编译新版 APK，请 2～3 分钟后再检查。`;
      if (!silent) showToast('新版 APK 正在云端编译，请稍后再试');
      return;
    }

    if (res.status === 'apk_available') {
      const ver = res.apkMeta?.appVersion || res.manifest?.appVersion || '';
      const sizeStr = res.apkMeta?.apkSize ? ` · ${formatBytes(res.apkMeta.apkSize)}` : '';
      state.updater.statusMessage = `发现新版安装包 v${ver}${sizeStr}（包含底层能力更新，覆盖安装保留全部数据）`;
      showOtaUpdateBar({
        mode: 'apk',
        label: `发现新安装包 · v${ver}`,
        desc: res.apkMeta?.changelog || '包含底层原生升级，点此下载并覆盖安装',
        actionText: '下载更新',
      });
      if (!silent) showToast(`发现新版安装包 v${ver}`);
      return;
    }

    if (res.status === 'ota_ready') {
      const ver = res.manifest?.appVersion || res.nativeState?.stagedAppVersion || '';
      state.updater.statusMessage = `新版本 v${ver} 热更新包已就绪，点击下方按钮立即生效（或下次启动自动生效）。`;
      showOtaUpdateBar({
        mode: 'ota',
        label: `新版本已就绪 · v${ver}`,
        desc: res.manifest?.changelog || '点此立即刷新应用，所有数据完整保留',
        actionText: '立即应用',
      });
      if (!silent) showToast('新版本已就绪，点「立即应用」即可生效');
      return;
    }

    if (res.status === 'ota_available') {
      if (!res.nativeState?.isNative) {
        state.updater.statusMessage = `云端已有新版 v${res.manifest.appVersion}（${res.manifest.bundleId}），网页预览刷新页面即可使用最新前端。`;
        if (!silent) showToast('发现新版本，刷新网页即可生效');
        return;
      }

      // Native Android: silently download and verify OTA bundle in background
      state.updater.downloading = true;
      state.updater.statusMessage = `发现新版本 v${res.manifest.appVersion}，正在后台下载热更新包…`;
      if (!silent) {
        setUpdateProgressUI({ visible: true, percent: 5, label: '正在下载热更新资源包…' });
        renderUpdaterPanel();
      }
      try {
        await downloadOtaBundle(res.manifest);
        state.updater.nativeState = await getNativeUpdateState();
        state.updater.latestResult = { ...res, status: 'ota_ready', nativeState: state.updater.nativeState };
        state.updater.statusMessage = `新版本 v${res.manifest.appVersion} 已下载并校验完成，点下方按钮立即应用（或下次启动自动生效）。`;
        showOtaUpdateBar({
          mode: 'ota',
          label: `新版本已就绪 · v${res.manifest.appVersion}`,
          desc: res.manifest.changelog || '热更新已准备完毕，点此立即应用',
          actionText: '立即应用',
        });
        if (!silent) showToast('热更新下载完成，点「立即应用」即可生效');
      } finally {
        state.updater.downloading = false;
        setUpdateProgressUI({ visible: false });
      }
    }
  } catch (err) {
    state.updater.statusMessage = `检查更新失败：${err?.message || '请检查网络连接'}`;
    if (!silent) showToast(state.updater.statusMessage);
  } finally {
    state.updater.checking = false;
    renderUpdaterPanel();
  }
}

function bindUpdaterEvents() {
  $('btn-check-update')?.addEventListener('click', () => runUpdateCheck({ silent: false }));
  $('btn-apply-ota')?.addEventListener('click', () => handleApplyStagedOta());
  $('btn-download-apk')?.addEventListener('click', () => handleDownloadApk());
  $('btn-install-apk-again')?.addEventListener('click', async () => {
    try {
      const res = await installDownloadedApk();
      if (res?.status === 'need_permission') {
        showToast('请先在系统设置中开启「允许安装未知应用」');
      } else {
        state.updater.needInstallPermission = false;
        hideOtaUpdateBar();
        renderUpdaterPanel();
      }
    } catch (err) {
      showToast(err?.message || '无法调起安装界面');
    }
  });
  $('btn-open-release-page')?.addEventListener('click', () => {
    openReleasePage(state.updater.latestResult?.manifest?.releasePageUrl);
  });
  $('btn-reset-builtin')?.addEventListener('click', async () => {
    try {
      showToast('正在回退到安装包内置版本…');
      await resetToBuiltinBundle();
    } catch (err) {
      showToast(err?.message || '回退失败');
    }
  });

  $('btn-ota-bar-later')?.addEventListener('click', () => {
    hideOtaUpdateBar();
    if (state.updater.barMode === 'ota') {
      showToast('已暂存新版本，下次打开 APP 会自动生效');
    }
  });
  $('btn-ota-bar-close')?.addEventListener('click', () => hideOtaUpdateBar());
  $('btn-ota-bar-action')?.addEventListener('click', () => {
    if (state.updater.barMode === 'ota') {
      handleApplyStagedOta();
    } else if (state.updater.barMode === 'apk') {
      hideOtaUpdateBar();
      openSettingsModal('update');
      handleDownloadApk();
    }
  });
}

async function initAutoUpdater() {
  const ready = await confirmBundleReady();
  if (ready?.rolledBackFrom) {
    showToast('上次热更新启动异常，已自动回退到稳定版本');
  }

  state.updater.nativeState = await getNativeUpdateState();
  onUpdateProgress((ev) => {
    const pct = ev.percent >= 0 ? ev.percent : 0;
    const label = ev.total > 0
      ? `正在下载${ev.type === 'apk' ? '安装包' : '热更新包'} ${pct}%（${formatBytes(ev.downloaded)} / ${formatBytes(ev.total)}）`
      : `正在下载${ev.type === 'apk' ? '安装包' : '热更新包'}（已下载 ${formatBytes(ev.downloaded)}）`;
    setUpdateProgressUI({ visible: true, percent: pct, label });
  });

  if (state.updater.nativeState?.hasStagedBundle) {
    const ver = state.updater.nativeState.stagedAppVersion || '';
    state.updater.statusMessage = `新版本${ver ? ` v${ver}` : ''} 已准备就绪，点此立即应用。`;
    showOtaUpdateBar({
      mode: 'ota',
      label: `新版本已就绪${ver ? ` · v${ver}` : ''}`,
      desc: state.updater.nativeState.stagedChangelog || '点此立即应用新版本',
      actionText: '立即应用',
    });
  }

  renderUpdaterPanel();

  if (state.settings.updater?.autoCheck !== false) {
    setTimeout(() => {
      runUpdateCheck({ silent: true });
    }, 2200);
  }
}

/* ==================== 全屏自由放大缩小看图灯箱 ==================== */
const imgZoom = {
  scale: 1,
  tx: 0,
  ty: 0,
  min: 1,
  max: 8,
  dragging: false,
  dragStartX: 0,
  dragStartY: 0,
  dragBaseTx: 0,
  dragBaseTy: 0,
  pinchDist: 0,
  pinchStartScale: 1,
  pinchMidX: 0,
  pinchMidY: 0,
  pinchBaseTx: 0,
  pinchBaseTy: 0,
  lastTapAt: 0,
  moved: false,
  galleryMode: false,
  swipeStartAt: 0,
  swipeDx: 0,
  swipingGallery: false,
};

function clampZoomTranslate() {
  const stage = $('img-zoom-stage');
  const img = $('img-zoom-target');
  if (!stage || !img) return;
  if (imgZoom.scale <= 1.001) {
    imgZoom.tx = 0;
    imgZoom.ty = 0;
    return;
  }
  const rect = stage.getBoundingClientRect();
  const baseW = img.offsetWidth || rect.width * 0.9;
  const baseH = img.offsetHeight || rect.height * 0.9;
  const maxTx = Math.max(0, (baseW * imgZoom.scale - rect.width) / 2 + 48);
  const maxTy = Math.max(0, (baseH * imgZoom.scale - rect.height) / 2 + 48);
  imgZoom.tx = Math.max(-maxTx, Math.min(maxTx, imgZoom.tx));
  imgZoom.ty = Math.max(-maxTy, Math.min(maxTy, imgZoom.ty));
}

function applyImageZoomTransform(smooth = false) {
  const img = $('img-zoom-target');
  if (!img) return;
  clampZoomTranslate();
  img.style.transition = smooth ? 'transform 160ms ease-out' : 'none';
  img.style.transform = `translate3d(${imgZoom.tx.toFixed(1)}px, ${imgZoom.ty.toFixed(1)}px, 0) scale(${imgZoom.scale.toFixed(3)})`;
  const pctEl = $('btn-img-zoom-reset');
  if (pctEl) pctEl.textContent = `${Math.round(imgZoom.scale * 100)}%`;
}

function setZoomAroundPoint(nextScale, clientX, clientY, smooth = false) {
  const stage = $('img-zoom-stage');
  const clamped = Math.max(imgZoom.min, Math.min(imgZoom.max, nextScale));
  if (stage && clamped > 1) {
    const rect = stage.getBoundingClientRect();
    const ox = clientX - (rect.left + rect.width / 2);
    const oy = clientY - (rect.top + rect.height / 2);
    const ratio = clamped / imgZoom.scale;
    imgZoom.tx = ox - (ox - imgZoom.tx) * ratio;
    imgZoom.ty = oy - (oy - imgZoom.ty) * ratio;
  } else {
    imgZoom.tx = 0;
    imgZoom.ty = 0;
  }
  imgZoom.scale = clamped;
  applyImageZoomTransform(smooth);
}

function resetImageZoom(smooth = false) {
  imgZoom.scale = 1;
  imgZoom.tx = 0;
  imgZoom.ty = 0;
  applyImageZoomTransform(smooth);
}

function openImageZoomModal(imgSrc, opts = {}) {
  if (!imgSrc) return;
  const modal = $('modal-img-zoom');
  const img = $('img-zoom-target');
  if (!modal || !img) return;
  imgZoom.galleryMode = Boolean(opts.galleryMode);
  img.style.opacity = '1';
  img.src = imgSrc;
  resetImageZoom(false);
  modal.style.display = 'flex';
  updateViewerNavUI();
}

function closeImageZoomModal() {
  const modal = $('modal-img-zoom');
  if (modal) modal.style.display = 'none';
  imgZoom.galleryMode = false;
  imgZoom.swipingGallery = false;
  updateViewerNavUI();
}

function bindImageZoomEvents() {
  const stage = $('img-zoom-stage');
  if (!stage) return;

  $('btn-img-zoom-close')?.addEventListener('click', closeImageZoomModal);
  $('btn-img-zoom-reset')?.addEventListener('click', () => resetImageZoom(true));
  $('btn-img-zoom-in')?.addEventListener('click', () => {
    const r = stage.getBoundingClientRect();
    setZoomAroundPoint(imgZoom.scale * 1.4, r.left + r.width / 2, r.top + r.height / 2, true);
  });
  $('btn-img-zoom-out')?.addEventListener('click', () => {
    const r = stage.getBoundingClientRect();
    setZoomAroundPoint(imgZoom.scale / 1.4, r.left + r.width / 2, r.top + r.height / 2, true);
  });

  // 触屏双指缩放 + 单指拖拽 + 双击快速放大/还原
  stage.addEventListener('touchstart', (e) => {
    imgZoom.moved = false;
    if (e.touches.length === 2) {
      e.preventDefault();
      imgZoom.dragging = false;
      const [a, b] = e.touches;
      imgZoom.pinchDist = Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY) || 1;
      imgZoom.pinchStartScale = imgZoom.scale;
      imgZoom.pinchMidX = (a.clientX + b.clientX) / 2;
      imgZoom.pinchMidY = (a.clientY + b.clientY) / 2;
      imgZoom.pinchBaseTx = imgZoom.tx;
      imgZoom.pinchBaseTy = imgZoom.ty;
    } else if (e.touches.length === 1) {
      const t = e.touches[0];
      imgZoom.dragging = true;
      imgZoom.dragStartX = t.clientX;
      imgZoom.dragStartY = t.clientY;
      imgZoom.dragBaseTx = imgZoom.tx;
      imgZoom.dragBaseTy = imgZoom.ty;
      imgZoom.swipeStartAt = Date.now();
      imgZoom.swipeDx = 0;
      imgZoom.swipingGallery = false;
    }
  }, { passive: false });

  stage.addEventListener('touchmove', (e) => {
    if (e.touches.length === 2) {
      e.preventDefault();
      imgZoom.moved = true;
      imgZoom.swipingGallery = false;
      const [a, b] = e.touches;
      const dist = Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY) || 1;
      const midX = (a.clientX + b.clientX) / 2;
      const midY = (a.clientY + b.clientY) / 2;
      const nextScale = Math.max(imgZoom.min, Math.min(imgZoom.max, imgZoom.pinchStartScale * (dist / imgZoom.pinchDist)));
      const rect = stage.getBoundingClientRect();
      const ox = imgZoom.pinchMidX - (rect.left + rect.width / 2);
      const oy = imgZoom.pinchMidY - (rect.top + rect.height / 2);
      const ratio = nextScale / imgZoom.pinchStartScale;
      imgZoom.scale = nextScale;
      imgZoom.tx = ox - (ox - imgZoom.pinchBaseTx) * ratio + (midX - imgZoom.pinchMidX);
      imgZoom.ty = oy - (oy - imgZoom.pinchBaseTy) * ratio + (midY - imgZoom.pinchMidY);
      applyImageZoomTransform(false);
    } else if (e.touches.length === 1 && imgZoom.dragging && imgZoom.scale > 1.01) {
      e.preventDefault();
      const t = e.touches[0];
      const dx = t.clientX - imgZoom.dragStartX;
      const dy = t.clientY - imgZoom.dragStartY;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) imgZoom.moved = true;
      imgZoom.tx = imgZoom.dragBaseTx + dx;
      imgZoom.ty = imgZoom.dragBaseTy + dy;
      applyImageZoomTransform(false);
    } else if (e.touches.length === 1 && imgZoom.dragging && imgZoom.galleryMode && state.gallery.length > 1) {
      const t = e.touches[0];
      const dx = t.clientX - imgZoom.dragStartX;
      const dy = t.clientY - imgZoom.dragStartY;
      if (!imgZoom.swipingGallery && Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.2) {
        imgZoom.swipingGallery = true;
        imgZoom.moved = true;
      }
      if (imgZoom.swipingGallery) {
        e.preventDefault();
        imgZoom.swipeDx = dx;
        const idx = state.gallery.findIndex((a) => a.id === state.viewingArtId);
        const atEdge = (dx > 0 && idx <= 0) || (dx < 0 && idx >= state.gallery.length - 1);
        const damp = atEdge ? 0.28 : 0.85;
        const zoomImg = $('img-zoom-target');
        if (zoomImg) {
          zoomImg.style.transition = 'none';
          zoomImg.style.transform = `translate3d(${(dx * damp).toFixed(1)}px, 0, 0) scale(1)`;
          zoomImg.style.opacity = atEdge ? '1' : Math.max(0.55, 1 - Math.abs(dx) / 460).toFixed(3);
        }
      }
    }
  }, { passive: false });

  stage.addEventListener('touchend', (e) => {
    if (e.touches.length === 0) {
      imgZoom.dragging = false;
      if (imgZoom.swipingGallery) {
        const dx = imgZoom.swipeDx;
        const elapsed = Date.now() - imgZoom.swipeStartAt;
        imgZoom.swipingGallery = false;
        imgZoom.swipeDx = 0;
        const triggered = Math.abs(dx) >= 48 || (Math.abs(dx) >= 24 && elapsed < 240);
        const moved = triggered ? navigateViewerGallery(dx < 0 ? 1 : -1, { syncZoom: true }) : false;
        if (!moved) {
          const zoomImg = $('img-zoom-target');
          if (zoomImg) {
            zoomImg.style.transition = 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease-out';
            zoomImg.style.transform = 'translate3d(0, 0, 0) scale(1)';
            zoomImg.style.opacity = '1';
          }
        }
        return;
      }
      if (!imgZoom.moved && e.changedTouches.length === 1) {
        const now = Date.now();
        const t = e.changedTouches[0];
        if (now - imgZoom.lastTapAt < 280) {
          imgZoom.lastTapAt = 0;
          if (imgZoom.scale > 1.15) resetImageZoom(true);
          else setZoomAroundPoint(2.6, t.clientX, t.clientY, true);
        } else {
          imgZoom.lastTapAt = now;
        }
      }
    }
  });

  // 电脑端滚轮缩放 + 左键拖拽 + 双击切换
  stage.addEventListener('wheel', (e) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
    setZoomAroundPoint(imgZoom.scale * factor, e.clientX, e.clientY, false);
  }, { passive: false });

  stage.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    imgZoom.dragging = true;
    imgZoom.moved = false;
    imgZoom.dragStartX = e.clientX;
    imgZoom.dragStartY = e.clientY;
    imgZoom.dragBaseTx = imgZoom.tx;
    imgZoom.dragBaseTy = imgZoom.ty;
  });

  window.addEventListener('mousemove', (e) => {
    if (!imgZoom.dragging || $('modal-img-zoom')?.style.display !== 'flex') return;
    if (imgZoom.scale <= 1.01) return;
    const dx = e.clientX - imgZoom.dragStartX;
    const dy = e.clientY - imgZoom.dragStartY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) imgZoom.moved = true;
    imgZoom.tx = imgZoom.dragBaseTx + dx;
    imgZoom.ty = imgZoom.dragBaseTy + dy;
    applyImageZoomTransform(false);
  });

  window.addEventListener('mouseup', () => { imgZoom.dragging = false; });

  stage.addEventListener('dblclick', (e) => {
    if (imgZoom.scale > 1.15) resetImageZoom(true);
    else setZoomAroundPoint(2.6, e.clientX, e.clientY, true);
  });

  document.addEventListener('keydown', (e) => {
    const zoomOpen = $('modal-img-zoom')?.style.display === 'flex';
    const viewerOpen = $('modal-viewer')?.style.display === 'flex';
    if (e.key === 'Escape' && zoomOpen) {
      closeImageZoomModal();
    } else if (e.key === 'ArrowLeft' && (viewerOpen || (zoomOpen && imgZoom.galleryMode))) {
      e.preventDefault();
      navigateViewerGallery(-1, { syncZoom: zoomOpen && imgZoom.galleryMode });
    } else if (e.key === 'ArrowRight' && (viewerOpen || (zoomOpen && imgZoom.galleryMode))) {
      e.preventDefault();
      navigateViewerGallery(1, { syncZoom: zoomOpen && imgZoom.galleryMode });
    }
  });

  bindViewerSwipeEvents();

  // 全站主要图片点击直接进入放大查看
  ['viewer-img', 'site-detail-img', 'ref-preview-img', 'incoming-share-img'].forEach((id) => {
    $(id)?.addEventListener('click', (e) => {
      if (id === 'viewer-img' && Date.now() < viewerSuppressClickUntil) return;
      const s = e.currentTarget?.src;
      if (s) openImageZoomModal(s, { galleryMode: id === 'viewer-img' });
    });
  });

  $('workshop-messages')?.addEventListener('click', (e) => {
    const img = e.target.closest?.('.ws-msg-img');
    if (img?.src) openImageZoomModal(img.src);
  });
}

/* ==================== 数据管理中心（存储统计 / 备份恢复 / 分类清理） ==================== */
function estimateJsonBytes(value) {
  try {
    const str = JSON.stringify(value ?? null);
    return new Blob([str]).size;
  } catch {
    return 0;
  }
}

function mergeById(existing = [], incoming = []) {
  const map = new Map();
  for (const item of existing) {
    if (item && item.id) map.set(item.id, item);
  }
  for (const item of incoming) {
    if (!item) continue;
    const id = item.id || `imp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    map.set(id, { ...item, id });
  }
  return [...map.values()];
}

function computeDataStats() {
  const galleryBytes = estimateJsonBytes(state.gallery);
  const wsBytes = estimateJsonBytes(state.workshopSessions);
  const wsMsgCount = (state.workshopSessions || []).reduce((acc, s) => acc + (Array.isArray(s.messages) ? s.messages.length : 0), 0);
  const wsImgCount = (state.workshopSessions || []).reduce((acc, s) => acc + (Array.isArray(s.messages) ? s.messages.filter((m) => m.imageDataUrl).length : 0), 0);
  const ocBytes = estimateJsonBytes(state.ocs);
  const presetBundle = {
    naiRecipes: state.naiRecipes,
    enginePresets: state.enginePresets,
    canvasSizePresets: state.canvasSizePresets,
  };
  const presetBytes = estimateJsonBytes(presetBundle);
  const wfSkillBundle = {
    workflows: state.workflows,
    promptSkills: state.promptSkills,
    reverseOc: state.settings.workshopReverseOcPrompt || '',
    reversePure: state.settings.workshopReversePurePrompt || '',
  };
  const wfSkillBytes = estimateJsonBytes(wfSkillBundle);
  const configBundle = {
    vision: state.settings.vision,
    nai: state.settings.nai,
    comfy: state.settings.comfy,
    sites: state.settings.sites,
    discord: state.settings.discord,
    pinterestBoards: state.pinterestBoards,
    echoBridge: state.echoBridge,
  };
  const configBytes = estimateJsonBytes(configBundle);

  const items = [
    {
      key: 'gallery',
      label: '画册成图',
      detail: `${state.gallery.length} 张作品`,
      bytes: galleryBytes,
    },
    {
      key: 'workshop',
      label: '工坊对话历史',
      detail: `${state.workshopSessions.length} 条会话 · ${wsMsgCount} 条消息${wsImgCount ? ` / ${wsImgCount} 张图` : ''}`,
      bytes: wsBytes,
    },
    {
      key: 'ocs',
      label: 'OC 档案库',
      detail: `${state.ocs.length} 个角色`,
      bytes: ocBytes,
    },
    {
      key: 'presets',
      label: '配方、方案与尺寸模板',
      detail: `${state.naiRecipes.length} 配方 · ${state.enginePresets.length} 方案 · ${state.canvasSizePresets.length} 尺寸`,
      bytes: presetBytes,
    },
    {
      key: 'workflows',
      label: '工作流与提示词技能',
      detail: `${state.workflows.length} 工作流 · ${state.promptSkills.length} 技能`,
      bytes: wfSkillBytes,
    },
    {
      key: 'config',
      label: '接口、图站与联动配置',
      detail: `${(state.settings.discord?.webhooks || []).length} DC 频道`,
      bytes: configBytes,
    },
  ];
  const totalBytes = items.reduce((sum, x) => sum + x.bytes, 0);
  return { items, totalBytes, wsImgCount };
}

function renderDataManagement() {
  const listEl = $('data-stat-list');
  if (!listEl) return;
  const { items, totalBytes, wsImgCount } = computeDataStats();

  if ($('data-total-badge')) $('data-total-badge').textContent = `总计 ${formatBytes(totalBytes)}`;
  if ($('data-total-sub')) $('data-total-sub').textContent = `当前本地核心数据约占用 ${formatBytes(totalBytes)}，可随时导出备份或手动清理`;
  if ($('data-storage-summary')) {
    $('data-storage-summary').textContent = `共统计 6 类本地数据，约占 ${formatBytes(totalBytes)}`;
  }

  const maxBytes = Math.max(1, totalBytes);
  listEl.innerHTML = items.map((item) => {
    const pct = Math.min(100, Math.max(item.bytes > 0 ? 4 : 0, Math.round((item.bytes / maxBytes) * 100)));
    return `<div class="data-stat-item">
      <div class="data-stat-top">
        <span class="data-stat-label">${escapeHtml(item.label)}</span>
        <span class="data-stat-size">${escapeHtml(formatBytes(item.bytes))}</span>
      </div>
      <div class="data-stat-detail">${escapeHtml(item.detail)}</div>
      <div class="data-stat-bar"><div class="data-stat-bar-fill" style="width:${pct}%;"></div></div>
    </div>`;
  }).join('');

  if ($('data-clean-ws-meta')) {
    const wsItem = items.find((x) => x.key === 'workshop');
    $('data-clean-ws-meta').textContent = `${state.workshopSessions.length} 条会话${wsImgCount ? `（含 ${wsImgCount} 张参考图）` : ''} · ${formatBytes(wsItem?.bytes || 0)}`;
  }
  if ($('data-clean-gal-meta')) {
    const galItem = items.find((x) => x.key === 'gallery');
    $('data-clean-gal-meta').textContent = `${state.gallery.length} 张作品 · ${formatBytes(galItem?.bytes || 0)}`;
  }

  if (navigator.storage?.estimate) {
    navigator.storage.estimate().then((est) => {
      if (!$('data-storage-summary') || !est?.quota) return;
      const used = Number(est.usage || totalBytes);
      $('data-storage-summary').textContent = `数据约 ${formatBytes(totalBytes)} · 浏览器容器已用 ${formatBytes(used)} / 可用上限 ${formatBytes(est.quota)}`;
    }).catch(() => {});
  }
}

function buildBackupPayload() {
  const incOcs = Boolean($('chk-exp-ocs')?.checked);
  const incPresets = Boolean($('chk-exp-presets')?.checked);
  const incWorkflows = Boolean($('chk-exp-workflows')?.checked);
  const incBoards = Boolean($('chk-exp-boards')?.checked);
  const incWorkshop = Boolean($('chk-exp-workshop')?.checked);
  const incGallery = Boolean($('chk-exp-gallery')?.checked);
  const incSecrets = Boolean($('chk-exp-secrets')?.checked);

  const categories = [];
  const data = {};

  if (incOcs) {
    categories.push('ocs');
    data.ocs = state.ocs;
  }
  if (incPresets) {
    categories.push('presets');
    data.naiRecipes = state.naiRecipes;
    data.enginePresets = state.enginePresets;
    data.canvasSizePresets = state.canvasSizePresets;
  }
  if (incWorkflows) {
    categories.push('workflows');
    data.workflows = state.workflows;
    data.promptSkills = state.promptSkills;
    data.defaultVisionSkillId = state.defaultVisionSkillId || '';
    data.workshopReverseOcPrompt = state.settings.workshopReverseOcPrompt || '';
    data.workshopReversePurePrompt = state.settings.workshopReversePurePrompt || '';
  }
  if (incBoards) {
    categories.push('boards');
    data.pinterestBoards = state.pinterestBoards;
  }
  if (incWorkshop) {
    categories.push('workshop');
    data.workshopSessions = state.workshopSessions;
  }
  if (incGallery) {
    categories.push('gallery');
    data.gallery = state.gallery;
  }
  if (incSecrets) {
    categories.push('secrets');
    data.secrets = {
      vision: state.settings.vision,
      naiBaseUrl: state.settings.nai.baseUrl || DEFAULT_NAI_BASE_URL,
      naiApiKey: state.settings.nai.apiKey || '',
      comfyServerUrl: state.settings.comfy.serverUrl || '',
      sites: state.settings.sites,
      discord: state.settings.discord,
      echoBridge: state.echoBridge,
    };
  }

  return {
    app: 'echo-canvas',
    version: 1,
    exportedAt: new Date().toISOString(),
    categories,
    data,
  };
}

async function exportJsonFile(fileName, jsonText) {
  const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
  if (isNativeAndroid() && typeof navigator.share === 'function' && typeof File !== 'undefined') {
    try {
      const file = new File([blob], fileName, { type: 'application/json' });
      if (!navigator.canShare || navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: fileName });
        return 'shared';
      }
    } catch (err) {
      if (err?.name === 'AbortError') return 'cancelled';
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  return 'downloaded';
}

async function importBackupData(rawObj, mode = 'merge') {
  if (!rawObj || typeof rawObj !== 'object') {
    throw new Error('备份文件格式无效');
  }
  const isOverwrite = mode === 'overwrite';
  const payload = rawObj.app === 'echo-canvas' && rawObj.data && typeof rawObj.data === 'object'
    ? rawObj.data
    : rawObj;
  const restored = [];

  if (Array.isArray(payload.ocs)) {
    if (isOverwrite) await db.clearOCs();
    for (const oc of payload.ocs) {
      if (oc && typeof oc === 'object') await db.saveOC(oc);
    }
    state.ocs = await db.listOCs();
    pruneStudioOCs();
    if (state.selectedOcIds.length === 0 && state.ocs.length > 0) setStudioSingleOC(state.ocs[0].id);
    pruneWorkshopOcs();
    restored.push(`OC ${payload.ocs.length} 个`);
  }

  if (Array.isArray(payload.naiRecipes)) {
    state.naiRecipes = isOverwrite ? structuredClone(payload.naiRecipes) : mergeById(state.naiRecipes, payload.naiRecipes);
    await persistNaiRecipes();
    restored.push(`NAI 配方 ${payload.naiRecipes.length} 个`);
  }

  if (Array.isArray(payload.enginePresets)) {
    state.enginePresets = isOverwrite ? structuredClone(payload.enginePresets) : mergeById(state.enginePresets, payload.enginePresets);
    await persistEnginePresets();
    restored.push(`常用方案 ${payload.enginePresets.length} 个`);
  }

  if (Array.isArray(payload.canvasSizePresets)) {
    state.canvasSizePresets = isOverwrite ? structuredClone(payload.canvasSizePresets) : mergeById(state.canvasSizePresets, payload.canvasSizePresets);
    await persistCanvasSizePresets();
    restored.push(`尺寸模板 ${payload.canvasSizePresets.length} 个`);
  }

  if (Array.isArray(payload.workflows)) {
    if (isOverwrite) await db.clearWorkflows();
    for (const wf of payload.workflows) {
      if (wf && wf.jsonText) await db.saveWorkflow(wf);
    }
    state.workflows = await db.listWorkflows();
    if (!state.workflows.some((w) => w.id === state.settings.comfy.workflowId)) {
      state.settings.comfy.workflowId = state.workflows[0]?.id || '';
      await persistComfySettings();
    }
    restored.push(`工作流 ${payload.workflows.length} 个`);
  }

  let promptTouched = false;
  if (Array.isArray(payload.promptSkills)) {
    state.promptSkills = isOverwrite ? structuredClone(payload.promptSkills) : mergeById(state.promptSkills, payload.promptSkills);
    promptTouched = true;
    restored.push(`技能 ${payload.promptSkills.length} 个`);
  }
  if (typeof payload.defaultVisionSkillId === 'string') {
    state.defaultVisionSkillId = payload.defaultVisionSkillId;
    promptTouched = true;
  }
  if (typeof payload.workshopReverseOcPrompt === 'string') {
    state.settings.workshopReverseOcPrompt = payload.workshopReverseOcPrompt;
    promptTouched = true;
  }
  if (typeof payload.workshopReversePurePrompt === 'string') {
    state.settings.workshopReversePurePrompt = payload.workshopReversePurePrompt;
    promptTouched = true;
  }
  if (promptTouched) {
    await persistPromptSkills();
    await saveSettings();
  }

  if (Array.isArray(payload.pinterestBoards)) {
    state.pinterestBoards = isOverwrite ? structuredClone(payload.pinterestBoards) : mergeById(state.pinterestBoards, payload.pinterestBoards);
    await db.setSetting('pinterest_boards', state.pinterestBoards).catch(() => {});
    restored.push(`画板 ${payload.pinterestBoards.length} 个`);
  }

  if (Array.isArray(payload.workshopSessions)) {
    const merged = isOverwrite
      ? structuredClone(payload.workshopSessions)
      : mergeById(state.workshopSessions, payload.workshopSessions);
    state.workshopSessions = merged.sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
    if (state.activeWorkshopSessionId && !state.workshopSessions.some((s) => s.id === state.activeWorkshopSessionId)) {
      state.activeWorkshopSessionId = state.workshopSessions[0]?.id || '';
      state.workshopMessages = state.workshopSessions[0]?.messages ? structuredClone(state.workshopSessions[0].messages) : [];
    } else if (!state.workshopMessages.length && state.workshopSessions.length) {
      state.activeWorkshopSessionId = state.workshopSessions[0].id;
      state.workshopMessages = structuredClone(state.workshopSessions[0].messages || []);
    }
    await persistWorkshopSessions();
    restored.push(`工坊历史 ${payload.workshopSessions.length} 条`);
  }

  if (Array.isArray(payload.gallery)) {
    if (isOverwrite) await db.clearGallery();
    for (const art of payload.gallery) {
      if (art && art.imageDataUrl) await db.addGalleryItem(art);
    }
    state.gallery = await db.listGallery();
    restored.push(`画册 ${payload.gallery.length} 张`);
  }

  if (payload.secrets && typeof payload.secrets === 'object') {
    const sec = payload.secrets;
    if (sec.vision && typeof sec.vision === 'object') {
      state.settings.vision = { ...state.settings.vision, ...sec.vision };
      await db.setSetting('vision', state.settings.vision).catch(() => {});
    }
    if (typeof sec.naiBaseUrl === 'string') {
      state.settings.nai.baseUrl = sec.naiBaseUrl.trim() || DEFAULT_NAI_BASE_URL;
      await persistNaiSettings();
    }
    if (typeof sec.naiApiKey === 'string') {
      state.settings.nai.apiKey = sec.naiApiKey;
      await persistNaiSettings();
    }
    if (typeof sec.comfyServerUrl === 'string') {
      state.settings.comfy.serverUrl = sec.comfyServerUrl;
      await persistComfySettings();
    }
    if (sec.sites && typeof sec.sites === 'object') {
      state.settings.sites = { ...state.settings.sites, ...sec.sites };
      await db.setSetting('sites', state.settings.sites).catch(() => {});
    }
    if (sec.discord && typeof sec.discord === 'object') {
      state.settings.discord = { ...state.settings.discord, ...sec.discord };
      await db.setSetting('discord', state.settings.discord).catch(() => {});
    }
    if (sec.echoBridge && typeof sec.echoBridge === 'object') {
      state.echoBridge = { url: sec.echoBridge.url || '', autoGenerate: sec.echoBridge.autoGenerate !== false };
      await db.setSetting('echo_bridge', state.echoBridge).catch(() => {});
    }
    restored.push('接口密钥配置');
  }

  if (!restored.length) {
    throw new Error('该备份文件中未找到可恢复的数据分类');
  }

  renderStudioOCs();
  renderOCLibrary();
  renderGallery();
  renderNaiStudioPanel();
  renderComfyStudioPanel();
  renderEnginePresetStrip();
  renderCanvasSizePresetStrip();
  updateEngineUI();
  updatePromptPreview();
  renderWorkshopSelectors();
  renderWorkshopMessages();
  renderDataManagement();
  return restored;
}

function hideDataCleanConfirm() {
  state.pendingDataCleanAction = '';
  const box = $('data-clean-confirm');
  if (box) box.style.display = 'none';
}

function requestDataCleanConfirm(action) {
  let msg = '';
  if (action === 'ws_keep10') {
    const removeCount = Math.max(0, state.workshopSessions.length - 10);
    if (!removeCount) {
      showToast('当前工坊会话不超过 10 条，无需清理');
      return;
    }
    msg = `确定删除较早的 ${removeCount} 条工坊对话历史（仅保留最近 10 条）吗？删除后无法恢复。`;
  } else if (action === 'ws_all') {
    if (!state.workshopSessions.length && !state.workshopMessages.length) {
      showToast('工坊对话历史已经是空的');
      return;
    }
    msg = `确定清空全部 ${state.workshopSessions.length} 条工坊对话历史（含所有反推参考图）吗？删除后无法恢复。`;
  } else if (action === 'gal_old30') {
    const cutoff = Date.now() - 30 * 24 * 3600 * 1000;
    const oldItems = state.gallery.filter((g) => (g.createdAt || 0) < cutoff);
    if (!oldItems.length) {
      showToast('没有超过 30 天的画册作品');
      return;
    }
    msg = `确定删除 30 天前的 ${oldItems.length} 张画册成图吗？已保存到手机相册的图片不受影响。`;
  } else if (action === 'gal_all') {
    if (!state.gallery.length) {
      showToast('本地画册已经是空的');
      return;
    }
    msg = `确定清空本地画册全部 ${state.gallery.length} 张成图吗？已保存到手机相册的图片不受影响。`;
  } else if (action === 'cache_all') {
    msg = '确定清理 ComfyUI 模型同步缓存、图站缩略图缓存及剪贴板/分享去重状态吗？（不会删除 OC、配方、画册或工作流）';
  } else {
    return;
  }

  state.pendingDataCleanAction = action;
  if ($('data-clean-confirm-text')) $('data-clean-confirm-text').textContent = msg;
  const box = $('data-clean-confirm');
  if (box) {
    box.style.display = 'flex';
    box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
}

async function executeDataCleanAction(action) {
  hideDataCleanConfirm();
  if (action === 'ws_keep10') {
    const before = state.workshopSessions.length;
    state.workshopSessions = state.workshopSessions.slice(0, 10);
    if (state.activeWorkshopSessionId && !state.workshopSessions.some((s) => s.id === state.activeWorkshopSessionId)) {
      state.activeWorkshopSessionId = state.workshopSessions[0]?.id || '';
      state.workshopMessages = state.workshopSessions[0]?.messages ? structuredClone(state.workshopSessions[0].messages) : [];
      renderWorkshopMessages();
    }
    await persistWorkshopSessions();
    renderDataManagement();
    showToast(`已清理 ${Math.max(0, before - state.workshopSessions.length)} 条较早的工坊会话`);
  } else if (action === 'ws_all') {
    state.workshopSessions = [];
    state.activeWorkshopSessionId = '';
    state.workshopMessages = [];
    await persistWorkshopSessions();
    renderWorkshopMessages();
    renderDataManagement();
    showToast('已清空全部工坊对话历史');
  } else if (action === 'gal_old30') {
    const cutoff = Date.now() - 30 * 24 * 3600 * 1000;
    const oldItems = state.gallery.filter((g) => (g.createdAt || 0) < cutoff);
    for (const item of oldItems) {
      await db.deleteGalleryItem(item.id);
    }
    state.gallery = await db.listGallery();
    renderGallery();
    renderDataManagement();
    showToast(`已清理 ${oldItems.length} 张 30 天前的画册作品`);
  } else if (action === 'gal_all') {
    await db.clearGallery();
    state.gallery = [];
    state.lastResult = null;
    state.lastFirstPassDataUrl = '';
    if ($('btn-result-compare')) $('btn-result-compare').style.display = 'none';
    renderGallery();
    renderDataManagement();
    showToast('已清空本地画册');
  } else if (action === 'cache_all') {
    state.settings.comfy.cachedDiffusionModels = [];
    state.settings.comfy.cachedCheckpoints = [];
    state.settings.comfy.cachedSamplers = [];
    state.settings.comfy.cachedSchedulers = [];
    await persistComfySettings();
    state.pixivThumbCache.clear();
    clearComfyPreviewCache({ onlyFailed: false });
    try {
      localStorage.removeItem(LAST_SEEN_CLIP_KEY);
      localStorage.removeItem(LAST_HANDLED_SHARE_KEY);
    } catch {}
    state.lastSeenClipText = '';
    renderComfyStudioPanel();
    renderDataManagement();
    showToast('已清理临时缓存与状态');
  }
}

function bindDataManagementEvents() {
  $('btn-data-refresh')?.addEventListener('click', () => {
    renderDataManagement();
    showToast('已刷新存储统计', 1500);
  });

  $('btn-data-export-file')?.addEventListener('click', async () => {
    const backup = buildBackupPayload();
    if (!backup.categories.length) {
      showToast('请至少勾选一项要导出的数据');
      return;
    }
    const jsonText = JSON.stringify(backup, null, 2);
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
    const fileName = `echo-canvas-backup-${stamp}.json`;
    const res = await exportJsonFile(fileName, jsonText);
    if (res === 'cancelled') return;
    showToast(res === 'shared'
      ? `已调起系统分享导出备份（${formatBytes(new Blob([jsonText]).size)}）`
      : `已导出备份文件 ${fileName}（${formatBytes(new Blob([jsonText]).size)}）`, 3200);
  });

  $('btn-data-import-trigger')?.addEventListener('click', () => $('input-data-import-file')?.click());
  $('input-data-import-file')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const mode = document.querySelector('input[name="data-import-mode"]:checked')?.value || 'merge';
      const restored = await importBackupData(parsed, mode);
      showToast(`已恢复：${restored.join('、')}`, 3600);
    } catch (err) {
      showToast(err?.message || '读取或解析备份文件失败', 3800);
    }
    e.target.value = '';
  });

  document.querySelectorAll('[data-clean-action]').forEach((btn) => {
    btn.addEventListener('click', () => requestDataCleanConfirm(btn.dataset.cleanAction));
  });
  $('btn-data-clean-cancel')?.addEventListener('click', hideDataCleanConfirm);
  $('btn-data-clean-ok')?.addEventListener('click', () => {
    if (state.pendingDataCleanAction) executeDataCleanAction(state.pendingDataCleanAction);
  });
}

async function init() {
  const savedTheme = await db.getSetting('theme', 'light');
  const savedEngine = await db.getSetting('activeEngine', 'nai');
  const savedSidebarCollapsed = await db.getSetting('sidebarCollapsed', false);
  const savedVision = await db.getSetting('vision', null);
  const savedNai = await db.getSetting('nai', null);
  const savedComfy = await db.getSetting('comfy', null);
  const savedSites = await db.getSetting('sites', null);
  const savedDiscord = await db.getSetting('discord', null);
  const savedUpdater = await db.getSetting('updater', null);
  const savedSound = await db.getSetting('sound', null);
  const savedSkills = await db.getSetting('prompt_skills', []);
  const savedLocalComfyRecipes = await db.getSetting('local_comfy_recipes', []);
  state.localComfyRecipes = Array.isArray(savedLocalComfyRecipes) ? savedLocalComfyRecipes : [];
  const savedDefVisionSkill = await db.getSetting('default_vision_skill_id', '');
  const savedNaiRecipes = await db.getSetting('nai_recipes', []);
  const savedEnginePresets = await db.getSetting('engine_presets', []);
  const savedCanvasSizePresets = await db.getSetting('canvas_size_presets', []);
  const savedPinBoards = await db.getSetting('pinterest_boards', []);
  const savedShareAutoGen = await db.getSetting('share_auto_generate', false);
  const savedBridge = await db.getSetting('echo_bridge', null);
  const savedReversePrompts = await db.getSetting('workshop_reverse_prompts', null);
  const savedWorkshopSessions = await db.getSetting('workshop_sessions', []);
  const savedActiveWorkshopId = await db.getSetting('active_workshop_session_id', '');

  if (savedVision) state.settings.vision = { ...state.settings.vision, ...savedVision };
  if (savedNai) state.settings.nai = { ...state.settings.nai, ...savedNai };
  if (savedComfy) state.settings.comfy = { ...state.settings.comfy, ...savedComfy };
  if (savedSites) state.settings.sites = { ...state.settings.sites, ...savedSites };
  if (savedDiscord) state.settings.discord = { ...state.settings.discord, ...savedDiscord };
  if (savedUpdater) state.settings.updater = { ...state.settings.updater, ...savedUpdater };
  if (savedSound) state.settings.sound = { ...state.settings.sound, ...savedSound };
  state.promptSkills = Array.isArray(savedSkills) ? savedSkills : [];
  state.defaultVisionSkillId = savedDefVisionSkill || '';
  state.naiRecipes = Array.isArray(savedNaiRecipes) ? savedNaiRecipes : [];
  if (state.settings.nai.activeRecipeId && !state.naiRecipes.some((r) => r.id === state.settings.nai.activeRecipeId)) {
    state.settings.nai.activeRecipeId = '';
  }
  state.enginePresets = Array.isArray(savedEnginePresets) ? savedEnginePresets : [];
  state.canvasSizePresets = Array.isArray(savedCanvasSizePresets) ? savedCanvasSizePresets : [];
  state.pinterestBoards = Array.isArray(savedPinBoards) ? savedPinBoards : [];
  state.shareAutoGenerate = Boolean(savedShareAutoGen);
  if (savedBridge && typeof savedBridge === 'object') state.echoBridge = { url: savedBridge.url || '', autoGenerate: savedBridge.autoGenerate !== false };
  if (savedReversePrompts && typeof savedReversePrompts === 'object') {
    const didMigrate = migrateLegacyReversePromptsToSkills(savedReversePrompts.oc, savedReversePrompts.pure);
    if (didMigrate) {
      await persistPromptSkills();
    }
    await db.setSetting('workshop_reverse_prompts', null).catch(() => {});
  }
  state.workshopSessions = Array.isArray(savedWorkshopSessions)
    ? savedWorkshopSessions.sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0))
    : [];
  const initWsSession = state.workshopSessions.find((s) => s.id === savedActiveWorkshopId) || state.workshopSessions[0] || null;
  if (initWsSession) {
    state.activeWorkshopSessionId = initWsSession.id;
    state.workshopMessages = Array.isArray(initWsSession.messages) ? structuredClone(initWsSession.messages) : [];
    state.workshopOcIds = Array.isArray(initWsSession.ocIds) && initWsSession.ocIds.length
      ? [...initWsSession.ocIds]
      : (initWsSession.ocId ? [initWsSession.ocId] : []);
    state.workshopOutfitMap = initWsSession.outfitMap && typeof initWsSession.outfitMap === 'object'
      ? { ...initWsSession.outfitMap }
      : (initWsSession.ocId ? { [initWsSession.ocId]: initWsSession.outfitId || '' } : {});
    state.workshopSkillId = initWsSession.skillId || '';
    state.workshopKeepRefOutfit = Boolean(initWsSession.keepRefOutfit);
  }
  state.activeEngine = savedEngine || 'nai';

  state.ocs = await db.listOCs();
  state.gallery = await db.listGallery();
  state.workflows = await db.listWorkflows();
  if (!state.workflows.some((w) => w.id === state.settings.comfy.workflowId)) {
    state.settings.comfy.workflowId = state.workflows[0]?.id || '';
  }

  if (state.ocs.length > 0) setStudioSingleOC(state.ocs[0].id);
  pruneWorkshopOcs();
  if (state.workshopSkillId && !state.promptSkills.some((s) => s.id === state.workshopSkillId)) {
    state.workshopSkillId = '';
  }
  if ($('chk-ws-keep-ref-outfit')) $('chk-ws-keep-ref-outfit').checked = Boolean(state.workshopKeepRefOutfit);

  applyTheme(savedTheme);
  setSidebarCollapsed(savedSidebarCollapsed);
  const initSizeCfg = state.activeEngine === 'comfy' ? state.settings.comfy : state.settings.nai;
  setCanvasSize(initSizeCfg.width || 832, initSizeCfg.height || 1216, { persist: false, syncInputs: true });
  bindEvents();
  renderStudioOCs();
  renderOCLibrary();
  renderGallery();
  updateEngineUI();
  updateSiteTabUI();
  renderWorkshopSelectors();
  renderWorkshopMessages();
  bindQuickShareAndPinterestEvents();
  bindEchoBridgeEvents();
  bindPcPowerEvents();
  bindImageZoomEvents();
  bindSoundAndCompareEvents();
  bindUpdaterEvents();
  bindDataManagementEvents();
  startEchoBridgePolling();
  if (state.echoBridge?.url) { syncToEchoBridge({ silent: true }).then((ok) => { if (ok) pollEchoBridge(); }); }
  state.lastSeenClipText = loadLastSeenClipText();
  const pendingShare = await consumePendingShare();
  if (pendingShare) handleIncomingSharePayload(pendingShare, { fromPending: true });
  onIncomingShare((payload) => {
    consumePendingShare().catch(() => {});
    handleIncomingSharePayload(payload, { fromPending: false });
  });
  initAutoUpdater();
}

init().catch((err) => {
  console.error('Init failed:', err);
  showToast('初始化本地存储失败');
});

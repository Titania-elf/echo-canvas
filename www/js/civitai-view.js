import { fetchCivitaiModels, fetchCivitaiImages, fetchRemoteImageAsDataUrl } from './sites.js';
import { fetchComfyLoraFolders, fetchComfyLoras, checkComfyLoraDownloaded, downloadCivitaiLoraToComfy } from './engine-comfy.js';

const $ = (id) => document.getElementById(id);

function fmtCount(n) {
  const num = Number(n || 0);
  if (num >= 10000) return `${(num / 10000).toFixed(1)}w`;
  if (num >= 1000) return `${(num / 1000).toFixed(1)}k`;
  return String(num);
}

function fmtSizeKB(kb) {
  const val = Number(kb || 0);
  if (!val) return '';
  if (val >= 1024 * 1024) return `${(val / (1024 * 1024)).toFixed(2)} GB`;
  if (val >= 1024) return `${(val / 1024).toFixed(1)} MB`;
  return `${Math.round(val)} KB`;
}

function getCols() {
  const w = window.innerWidth || 400;
  if (w >= 1100) return 4;
  if (w >= 720) return 3;
  return 2;
}

export function createCivitaiController(ctx) {
  const { getState, showToast, copyText, sendPromptToStudio, sendImageToWorkshop, escapeHtml } = ctx;

  const cv = {
    channel: 'models', // 'models' | 'images'
    baseModel: 'all',  // 'all' | 'Anima' | 'Krea 2' | 'MOSS Image'
    modelType: 'lora', // 'lora' | 'checkpoint' | 'all'
    tag: '',
    modelSort: 'Highest Rated',
    imageSort: 'Most Reactions',
    period: 'Month',
    nsfw: false,
    onlyWithPrompt: false,
    query: '',
    page: 1,
    nextCursor: '',
    hasMore: false,
    loading: false,
    loadedOnce: false,
    items: [],
    downloadedIds: new Set(),
    detailMode: null, // null | 'model' | 'image'
    activeModel: null,
    activeVerIdx: 0,
    activeSlideIdx: 0,
    activeImage: null,
    downloading: false,
    savedScrollTop: 0,
  };

  function syncTopControls() {
    const isModels = cv.channel === 'models';
    document.querySelectorAll('#civ-channel-seg .seg-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.civChannel === cv.channel);
    });
    if ($('civ-models-filters')) $('civ-models-filters').style.display = isModels ? 'flex' : 'none';
    if ($('civ-images-filters')) $('civ-images-filters').style.display = isModels ? 'none' : 'flex';
    const inp = $('input-civ-query');
    if (inp) {
      inp.placeholder = isModels
        ? '搜模型关键词，或粘贴 Civitai 链接 / ID'
        : '输入模型 ID 筛返图（留空逛全站作品）';
    }
    if ($('btn-civ-clear') && inp) {
      $('btn-civ-clear').style.display = inp.value.trim() ? 'grid' : 'none';
    }
    document.querySelectorAll('#civ-base-group .civitai-quick-pill').forEach((b) => {
      b.classList.toggle('active', b.dataset.civBase === cv.baseModel);
    });
    document.querySelectorAll('#civ-type-group .civitai-quick-pill').forEach((b) => {
      b.classList.toggle('active', b.dataset.civType === cv.modelType);
    });
    if ($('civ-tag-select')) $('civ-tag-select').value = cv.tag;
    if ($('civ-model-sort')) $('civ-model-sort').value = cv.modelSort;
    if ($('civ-image-sort')) $('civ-image-sort').value = cv.imageSort;
    if ($('civ-period-select')) $('civ-period-select').value = cv.period;
    if ($('civ-img-period-select')) $('civ-img-period-select').value = cv.period;
    if ($('btn-civ-nsfw')) $('btn-civ-nsfw').classList.toggle('active', cv.nsfw);
    if ($('btn-civ-img-nsfw')) $('btn-civ-img-nsfw').classList.toggle('active', cv.nsfw);
    if ($('btn-civ-only-prompt')) $('btn-civ-only-prompt').classList.toggle('active', cv.onlyWithPrompt);
  }

  function getDisplayedItems() {
    if (cv.channel === 'images' && cv.onlyWithPrompt) {
      return cv.items.filter((it) => it.hasPrompt);
    }
    return cv.items;
  }

  function renderGrid() {
    const grid = $('civ-results-grid');
    if (!grid) return;
    const list = getDisplayedItems();
    if (!list.length) {
      grid.innerHTML = `<div class="empty-state">${cv.channel === 'images' && cv.onlyWithPrompt ? '当前页暂无附带提示词的作品，可以点下方「加载下一页」或关闭「仅看带提示词」。' : '当前条件下没有匹配结果，试试换个关键词或放宽筛选。'}</div>`;
      return;
    }
    const cols = Array.from({ length: getCols() }, () => ({ h: 0, html: [] }));
    list.forEach((item, idx) => {
      const rawRatio = item.width && item.height ? item.width / item.height : 0.75;
      const clamped = Math.max(0.54, Math.min(1.65, rawRatio));
      let minCol = cols[0];
      for (let i = 1; i < cols.length; i += 1) {
        if (cols[i].h < minCol.h) minCol = cols[i];
      }
      if (cv.channel === 'models') {
        const isOwned = (item.versions || []).some((v) => cv.downloadedIds.has(v.id));
        const dlText = item.downloadCount > 0 ? `↓ ${fmtCount(item.downloadCount)}` : '';
        const imgCount = item.versions?.[0]?.images?.length || 0;
        const mediaHtml = item.isVideoCover
          ? `<video src="${escapeHtml(item.thumbUrl)}" muted loop playsinline autoplay preload="metadata" style="width:100%;height:100%;object-fit:cover;display:block;"></video>`
          : `<img src="${escapeHtml(item.thumbUrl)}" alt="${escapeHtml(item.title)}" loading="lazy" />`;
        minCol.html.push(`<div class="site-art-card civitai-card" data-civ-idx="${idx}" style="aspect-ratio:${clamped.toFixed(3)}">
          ${mediaHtml}
          ${isOwned ? '<span class="civitai-dl-badge">已下载</span>' : ''}
          ${item.modelType === 'Checkpoint' ? '<span class="civitai-type-badge">大模型</span>' : (imgCount > 1 ? `<span class="civitai-count-badge">${imgCount}图</span>` : '')}
          <div class="civitai-card-overlay">
            <div class="civitai-card-title">${escapeHtml(item.title)}</div>
            <div class="civitai-card-sub">
              <span class="civitai-base-pill">${escapeHtml(item.baseModel === 'MOSS Image' ? 'MOSS' : (item.baseModel || 'LoRA'))}</span>
              <span>${escapeHtml(dlText)}</span>
            </div>
          </div>
        </div>`);
      } else {
        minCol.html.push(`<div class="site-art-card civitai-card" data-civ-idx="${idx}" style="aspect-ratio:${clamped.toFixed(3)}">
          <img src="${escapeHtml(item.thumbUrl)}" alt="Civitai 作品" loading="lazy" />
          ${item.hasPrompt ? '<span class="civitai-dl-badge">有提示词</span>' : ''}
          <div class="civitai-card-overlay">
            <div class="civitai-card-sub">
              <span class="civitai-base-pill">${escapeHtml(item.username || '作者')}</span>
              <span>${item.reactions > 0 ? `♥ ${fmtCount(item.reactions)}` : ''}</span>
            </div>
          </div>
        </div>`);
      }
      minCol.h += 1 / clamped;
    });

    grid.innerHTML = `<div class="site-masonry">${cols.map((c) => `<div class="site-masonry-col">${c.html.join('')}</div>`).join('')}</div>`;
    grid.querySelectorAll('.site-art-card').forEach((card) => {
      card.addEventListener('click', () => {
        const item = list[Number(card.dataset.civIdx)];
        if (!item) return;
        if (cv.channel === 'models') openModelDetail(item);
        else openImageDetail(item);
      });
    });
  }

  function updateStatusBar() {
    const bar = $('civ-status-bar');
    if (!bar) return;
    const list = getDisplayedItems();
    bar.style.display = 'block';
    if (cv.channel === 'models') {
      const unit = cv.modelType === 'checkpoint' ? '个大模型' : cv.modelType === 'all' ? '个模型' : '个 LoRA';
      const bmLabel = cv.baseModel === 'all' ? 'Anima / Krea 2 / MOSS' : (cv.baseModel === 'MOSS Image' ? 'MOSS' : cv.baseModel);
      const tagPart = cv.tag ? ` · #${cv.tag}` : '';
      bar.textContent = `Civitai 模型库 · ${list.length} ${unit} · ${bmLabel}${tagPart}`;
    } else {
      bar.textContent = `Civitai 图片广场 · ${list.length} 张作品${cv.onlyWithPrompt ? '（仅带提示词）' : ''}`;
    }
  }

  async function loadFeed(reset = true) {
    if (cv.loading) return;
    cv.loading = true;
    syncTopControls();
    cv.query = ($('input-civ-query')?.value || '').trim();
    const grid = $('civ-results-grid');
    const moreBtn = $('btn-civ-more');

    if (reset) {
      cv.page = 1;
      cv.nextCursor = '';
      cv.hasMore = false;
      cv.items = [];
      if (grid) grid.innerHTML = `<div class="empty-state">正在连接 Civitai 拉取${cv.channel === 'models' ? '模型列表' : '社区作品'}...</div>`;
      if (moreBtn) moreBtn.style.display = 'none';
    } else if (moreBtn) {
      moreBtn.textContent = '加载中...';
    }

    try {
      const sitesConfig = getState().settings?.sites || {};
      let res;
      if (cv.channel === 'models') {
        res = await fetchCivitaiModels({
          query: cv.query,
          sort: cv.modelSort,
          period: cv.period,
          baseModel: cv.baseModel,
          modelType: cv.modelType,
          tag: cv.tag,
          nsfw: cv.nsfw,
          page: cv.page,
          cursor: reset ? '' : cv.nextCursor,
          limit: 20,
          sitesConfig,
        });
      } else {
        res = await fetchCivitaiImages({
          sort: cv.imageSort,
          period: cv.period,
          nsfw: cv.nsfw,
          modelId: cv.query,
          cursor: reset ? '' : cv.nextCursor,
          limit: 24,
          sitesConfig,
        });
      }
      cv.loadedOnce = true;
      const scroller = getScrollContainer();
      const prevScrollTop = (!reset && scroller) ? scroller.scrollTop : 0;
      const newItems = res.items || [];
      cv.items = reset ? newItems : [...cv.items, ...newItems];
      cv.nextCursor = res.nextCursor || '';
      cv.hasMore = Boolean(res.hasMore);
      renderGrid();
      if (reset) {
        cv.savedScrollTop = 0;
        if (cv.detailMode === null) restoreScrollPosition(0);
      } else if (cv.detailMode === null && prevScrollTop > 0) {
        restoreScrollPosition(prevScrollTop);
      }
      updateStatusBar();
      if (moreBtn) {
        moreBtn.style.display = cv.hasMore ? 'block' : 'none';
        moreBtn.textContent = '加载下一页';
      }
    } catch (err) {
      if (reset && grid) {
        grid.innerHTML = `<div class="empty-state">${escapeHtml(err?.message || '拉取失败，请检查网络连接')}</div>`;
      } else {
        showToast(err?.message || '加载下一页失败', 3400);
        if (moreBtn) moreBtn.textContent = '加载下一页';
      }
    } finally {
      cv.loading = false;
    }
  }

  function openLightbox(url) {
    const lb = $('civ-lightbox');
    const img = $('civ-lightbox-img');
    if (!lb || !img || !url) return;
    img.src = url;
    lb.style.display = 'flex';
  }

  function getScrollContainer() {
    return document.querySelector('.app-main') || $('tab-civitai');
  }

  function restoreScrollPosition(y) {
    const scroller = getScrollContainer();
    if (!scroller) return;
    const target = Math.max(0, Number(y) || 0);
    scroller.scrollTop = target;
    requestAnimationFrame(() => {
      scroller.scrollTop = target;
      requestAnimationFrame(() => {
        scroller.scrollTop = target;
      });
    });
  }

  function showDetailShell(title) {
    const scroller = getScrollContainer();
    const browseEl = $('civ-browse-view');
    if (browseEl && browseEl.style.display !== 'none') {
      cv.savedScrollTop = scroller ? scroller.scrollTop : 0;
    }
    if (browseEl) browseEl.style.display = 'none';
    if ($('civ-detail-view')) $('civ-detail-view').style.display = 'flex';
    if ($('civ-detail-title')) $('civ-detail-title').textContent = title || '详情';
    if (scroller) scroller.scrollTop = 0;
  }

  function closeDetail({ restoreScroll = true } = {}) {
    cv.detailMode = null;
    if ($('civ-detail-view')) $('civ-detail-view').style.display = 'none';
    if ($('civ-browse-view')) $('civ-browse-view').style.display = '';
    if (restoreScroll) {
      restoreScrollPosition(cv.savedScrollTop || 0);
    } else {
      cv.savedScrollTop = 0;
      restoreScrollPosition(0);
    }
  }

  function renderPromptBlockHtml(meta, prefix = 'civ') {
    if (!meta || (!meta.prompt && !meta.negativePrompt)) return '';
    const chips = [
      meta.modelName ? `模型：${meta.modelName}` : '',
      meta.sampler ? `采样器：${meta.sampler}` : '',
      meta.steps ? `步数：${meta.steps}` : '',
      meta.cfgScale ? `CFG：${meta.cfgScale}` : '',
      meta.seed ? `Seed：${meta.seed}` : '',
    ].filter(Boolean);
    return `<div class="civ-prompt-card">
      <div class="civ-prompt-head">
        <span class="civitai-field-label">出图提示词与参数</span>
        <div class="civitai-trigger-actions">
          ${meta.prompt ? `<button type="button" class="btn-soft sm" data-${prefix}-copy-prompt="1">复制提示词</button>` : ''}
          ${meta.prompt ? `<button type="button" class="btn-primary sm" data-${prefix}-send-studio="1">填入创作页</button>` : ''}
        </div>
      </div>
      ${chips.length ? `<div class="viewer-meta">${chips.map((c) => `<span class="meta-tag">${escapeHtml(c)}</span>`).join('')}</div>` : ''}
      ${meta.prompt ? `<div class="civ-prompt-text">${escapeHtml(meta.prompt)}</div>` : ''}
      ${meta.negativePrompt ? `<div class="civ-neg-wrap"><div class="civ-neg-label">负向提示词</div><div class="civ-prompt-text neg">${escapeHtml(meta.negativePrompt)}</div></div>` : ''}
    </div>`;
  }

  function bindPromptBlockActions(container, meta, prefix = 'civ') {
    if (!container || !meta) return;
    container.querySelector(`[data-${prefix}-copy-prompt]`)?.addEventListener('click', () => {
      if (meta.prompt) copyText(meta.prompt);
    });
    container.querySelector(`[data-${prefix}-send-studio]`)?.addEventListener('click', () => {
      if (meta.prompt) sendPromptToStudio(meta.prompt, meta.negativePrompt || '');
    });
  }

  function updateActiveSlide(imgs, idx) {
    const total = imgs.length;
    if (!total) return;
    const clamped = Math.max(0, Math.min(total - 1, idx));
    cv.activeSlideIdx = clamped;
    const counter = $('civ-gallery-counter');
    if (counter) counter.textContent = `${clamped + 1} / ${total}`;
    const thumbs = $('civ-detail-thumbs');
    if (thumbs) {
      thumbs.querySelectorAll('.civitai-thumb-btn').forEach((b, i) => {
        b.classList.toggle('active', i === clamped);
        if (i === clamped) b.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
      });
    }
    const metaBox = $('civ-slide-meta-box');
    const curImg = imgs[clamped];
    if (metaBox) {
      const html = renderPromptBlockHtml(curImg?.meta, 'slide');
      metaBox.innerHTML = html;
      metaBox.style.display = html ? 'block' : 'none';
      if (html) bindPromptBlockActions(metaBox, curImg.meta, 'slide');
    }
  }

  async function renderModelVersion(model, verIdx = 0) {
    const versions = Array.isArray(model?.versions) ? model.versions : [];
    const ver = versions[verIdx] || versions[0] || null;
    cv.activeVerIdx = ver ? versions.indexOf(ver) : 0;
    cv.activeSlideIdx = 0;

    const imgs = ver?.images || [];
    const track = $('civ-gallery-track');
    const thumbs = $('civ-detail-thumbs');
    const prevBtn = $('btn-civ-slide-prev');
    const nextBtn = $('btn-civ-slide-next');
    const counter = $('civ-gallery-counter');

    if (track) {
      if (!imgs.length) {
        track.innerHTML = '<div class="civ-gallery-slide"><div class="empty-state">暂无示例图</div></div>';
      } else {
        track.innerHTML = imgs.map((im, i) => `
          <div class="civ-gallery-slide" data-slide-idx="${i}">
            ${im.isVideo
              ? `<video src="${escapeHtml(im.fullUrl || im.url)}" controls muted loop playsinline></video>`
              : `<img src="${escapeHtml(im.fullUrl || im.url)}" alt="示例图 ${i + 1}" loading="${i < 2 ? 'eager' : 'lazy'}" data-zoom-url="${escapeHtml(im.fullUrl || im.url)}" />`}
          </div>
        `).join('');
        track.scrollLeft = 0;
        track.querySelectorAll('img[data-zoom-url]').forEach((imgEl) => {
          imgEl.addEventListener('click', () => openLightbox(imgEl.dataset.zoomUrl));
        });
      }
      track.onscroll = () => {
        if (!imgs.length || !track.clientWidth) return;
        const i = Math.round(track.scrollLeft / track.clientWidth);
        if (i !== cv.activeSlideIdx) updateActiveSlide(imgs, i);
      };
    }

    if (prevBtn) {
      prevBtn.style.display = imgs.length > 1 ? 'grid' : 'none';
      prevBtn.onclick = () => {
        if (!track) return;
        const next = Math.max(0, cv.activeSlideIdx - 1);
        track.scrollTo({ left: next * track.clientWidth, behavior: 'smooth' });
        updateActiveSlide(imgs, next);
      };
    }
    if (nextBtn) {
      nextBtn.style.display = imgs.length > 1 ? 'grid' : 'none';
      nextBtn.onclick = () => {
        if (!track) return;
        const next = Math.min(imgs.length - 1, cv.activeSlideIdx + 1);
        track.scrollTo({ left: next * track.clientWidth, behavior: 'smooth' });
        updateActiveSlide(imgs, next);
      };
    }
    if (counter) counter.style.display = imgs.length > 1 ? 'inline-flex' : 'none';

    if (thumbs) {
      if (imgs.length > 1) {
        thumbs.style.display = 'flex';
        thumbs.innerHTML = imgs.map((im, i) => `
          <button type="button" class="civitai-thumb-btn ${i === 0 ? 'active' : ''}" data-thumb-idx="${i}">
            ${im.isVideo ? '<span style="font-size:12px;display:grid;place-items:center;height:100%;">▶</span>' : `<img src="${escapeHtml(im.thumbUrl || im.url)}" alt="" loading="lazy" />`}
          </button>
        `).join('');
        thumbs.querySelectorAll('.civitai-thumb-btn').forEach((btn) => {
          btn.addEventListener('click', () => {
            const i = Number(btn.dataset.thumbIdx || 0);
            if (track) track.scrollTo({ left: i * track.clientWidth, behavior: 'smooth' });
            updateActiveSlide(imgs, i);
          });
        });
      } else {
        thumbs.style.display = 'none';
        thumbs.innerHTML = '';
      }
    }

    updateActiveSlide(imgs, 0);

    const isOwned = Boolean(ver?.id && cv.downloadedIds.has(ver.id));
    const sizeLabel = fmtSizeKB(ver?.fileSizeKB);
    const typeLabel = model.modelType === 'Checkpoint' ? '大模型' : (model.modelType || 'LoRA');
    const metaEl = $('civ-model-meta');
    if (metaEl) {
      metaEl.innerHTML = [
        `<span class="meta-tag">${escapeHtml(typeLabel)}</span>`,
        ver?.baseModel ? `<span class="meta-tag">${escapeHtml(ver.baseModel)}</span>` : '',
        `<span class="meta-tag">作者：${escapeHtml(model.artist || '未知')}</span>`,
        model.downloadCount ? `<span class="meta-tag">下载 ${fmtCount(model.downloadCount)}</span>` : '',
        sizeLabel ? `<span class="meta-tag">${escapeHtml(sizeLabel)}</span>` : '',
        isOwned ? `<span class="meta-tag civitai-owned">✓ 已在电脑中</span>` : '',
      ].filter(Boolean).join('');
    }

    const triggers = ver?.trainedWords || [];
    const trigEl = $('civ-model-triggers');
    if (trigEl) {
      trigEl.innerHTML = triggers.length
        ? triggers.map((t) => `<span class="tag-chip">${escapeHtml(t)}</span>`).join('')
        : '<span class="hint-text">该版本无需特定触发词</span>';
    }
    if ($('btn-civ-copy-triggers')) $('btn-civ-copy-triggers').disabled = !triggers.length;
    if ($('btn-civ-use-triggers')) $('btn-civ-use-triggers').disabled = !triggers.length;

    const dlBtn = $('btn-civ-download-pc');
    if (dlBtn && !cv.downloading) {
      dlBtn.disabled = false;
      dlBtn.textContent = isOwned ? '重新下载到电脑' : '一键下载到电脑';
    }

    const comfyUrl = getState().settings?.comfy?.serverUrl || '';
    if (comfyUrl && ver?.id && !isOwned) {
      const ownedLive = await checkComfyLoraDownloaded(comfyUrl, ver.id, model.modelType);
      if (ownedLive && cv.activeModel?.modelId === model.modelId) {
        cv.downloadedIds.add(ver.id);
        if (metaEl && !metaEl.querySelector('.civitai-owned')) {
          metaEl.insertAdjacentHTML('beforeend', '<span class="meta-tag civitai-owned">✓ 已在电脑中</span>');
        }
        if (dlBtn && !cv.downloading) dlBtn.textContent = '重新下载到电脑';
        renderGrid();
      }
    }
  }

  async function openModelDetail(model) {
    if (!model) return;
    cv.detailMode = 'model';
    cv.activeModel = model;
    cv.activeImage = null;
    if ($('civ-detail-model-body')) $('civ-detail-model-body').style.display = 'flex';
    if ($('civ-detail-image-body')) $('civ-detail-image-body').style.display = 'none';
    showDetailShell(model.title || '模型详情');

    const verSelect = $('civ-version-select');
    const versions = Array.isArray(model.versions) ? model.versions : [];
    if (verSelect) {
      verSelect.innerHTML = versions.map((v, idx) => {
        const sz = fmtSizeKB(v.fileSizeKB);
        const label = [v.name, v.baseModel ? `[${v.baseModel}]` : '', sz ? `(${sz})` : ''].filter(Boolean).join(' ');
        return `<option value="${idx}">${escapeHtml(label)}</option>`;
      }).join('');
      verSelect.value = '0';
    }

    const tagsRow = $('civ-model-tags-row');
    const tagsEl = $('civ-model-tags');
    const modelTags = Array.isArray(model.tags) ? model.tags.slice(0, 14) : [];
    if (tagsRow && tagsEl) {
      if (modelTags.length) {
        tagsRow.style.display = 'flex';
        tagsEl.innerHTML = modelTags.map((t) => `<button type="button" class="tag-chip civitai-tag-btn" data-civ-tag="${escapeHtml(t)}">${escapeHtml(t)}</button>`).join('');
        tagsEl.querySelectorAll('.civitai-tag-btn').forEach((btn) => {
          btn.addEventListener('click', () => {
            cv.channel = 'models';
            cv.tag = btn.dataset.civTag || '';
            closeDetail({ restoreScroll: false });
            loadFeed(true);
          });
        });
      } else {
        tagsRow.style.display = 'none';
        tagsEl.innerHTML = '';
      }
    }

    const folderSelect = $('civ-folder-select');
    if (folderSelect) {
      folderSelect.innerHTML = '<option value="">按 LoRA Manager 默认路径自动归类</option>';
      const comfyUrl = getState().settings?.comfy?.serverUrl || '';
      if (comfyUrl && model.modelType !== 'Checkpoint') {
        fetchComfyLoraFolders(comfyUrl).then((res) => {
          const folders = Array.isArray(res?.folders) ? res.folders : [];
          if (!folders.length || cv.activeModel?.modelId !== model.modelId) return;
          folderSelect.innerHTML = '<option value="">按 LoRA Manager 默认路径自动归类</option>'
            + folders.map((f) => `<option value="${escapeHtml(f)}">${escapeHtml(f)}</option>`).join('');
        }).catch(() => {});
      }
    }

    await renderModelVersion(model, 0);
  }

  function openImageDetail(imgItem) {
    if (!imgItem) return;
    cv.detailMode = 'image';
    cv.activeImage = imgItem;
    cv.activeModel = null;
    if ($('civ-detail-model-body')) $('civ-detail-model-body').style.display = 'none';
    if ($('civ-detail-image-body')) $('civ-detail-image-body').style.display = 'flex';
    showDetailShell(`${imgItem.username || 'Civitai'} 的作品`);

    const imgEl = $('civ-img-detail-preview');
    if (imgEl) {
      imgEl.src = imgItem.fullUrl || imgItem.thumbUrl;
      imgEl.onclick = () => openLightbox(imgItem.fullUrl || imgItem.thumbUrl);
    }
    const metaEl = $('civ-img-detail-meta');
    if (metaEl) {
      metaEl.innerHTML = [
        `<span class="meta-tag">作者：${escapeHtml(imgItem.username || '未知')}</span>`,
        imgItem.width && imgItem.height ? `<span class="meta-tag">${imgItem.width}×${imgItem.height}</span>` : '',
        imgItem.reactions ? `<span class="meta-tag">♥ ${fmtCount(imgItem.reactions)}</span>` : '',
      ].filter(Boolean).join('');
    }
    const promptWrap = $('civ-img-detail-prompt');
    if (promptWrap) {
      const html = renderPromptBlockHtml(imgItem.meta, 'img');
      promptWrap.innerHTML = html || '<div class="civ-prompt-empty">该作品未公开出图提示词，可以点下方按钮送去提示词工坊视觉反推。</div>';
      if (html) bindPromptBlockActions(promptWrap, imgItem.meta, 'img');
    }
  }

  function bindEvents() {
    document.querySelectorAll('#civ-channel-seg .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const ch = btn.dataset.civChannel;
        if (!ch || ch === cv.channel) return;
        cv.channel = ch;
        if ($('input-civ-query')) $('input-civ-query').value = '';
        cv.query = '';
        closeDetail({ restoreScroll: false });
        loadFeed(true);
      });
    });

    const inp = $('input-civ-query');
    if (inp) {
      inp.addEventListener('input', () => {
        if ($('btn-civ-clear')) $('btn-civ-clear').style.display = inp.value.trim() ? 'grid' : 'none';
      });
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          loadFeed(true);
        }
      });
    }
    $('btn-civ-clear')?.addEventListener('click', () => {
      if (inp) inp.value = '';
      if ($('btn-civ-clear')) $('btn-civ-clear').style.display = 'none';
      loadFeed(true);
    });

    document.querySelectorAll('#civ-base-group .civitai-quick-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.dataset.civBase || 'all';
        if (cv.baseModel === val) return;
        cv.baseModel = val;
        loadFeed(true);
      });
    });
    document.querySelectorAll('#civ-type-group .civitai-quick-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.dataset.civType || 'lora';
        if (cv.modelType === val) return;
        cv.modelType = val;
        loadFeed(true);
      });
    });
    $('civ-tag-select')?.addEventListener('change', (e) => {
      cv.tag = e.target.value || '';
      loadFeed(true);
    });
    $('civ-model-sort')?.addEventListener('change', (e) => {
      cv.modelSort = e.target.value || 'Highest Rated';
      loadFeed(true);
    });
    $('civ-image-sort')?.addEventListener('change', (e) => {
      cv.imageSort = e.target.value || 'Most Reactions';
      loadFeed(true);
    });
    const onPeriodChange = (e) => {
      cv.period = e.target.value || 'Month';
      loadFeed(true);
    };
    $('civ-period-select')?.addEventListener('change', onPeriodChange);
    $('civ-img-period-select')?.addEventListener('change', onPeriodChange);

    const onToggleNsfw = () => {
      cv.nsfw = !cv.nsfw;
      loadFeed(true);
    };
    $('btn-civ-nsfw')?.addEventListener('click', onToggleNsfw);
    $('btn-civ-img-nsfw')?.addEventListener('click', onToggleNsfw);
    $('btn-civ-only-prompt')?.addEventListener('click', () => {
      cv.onlyWithPrompt = !cv.onlyWithPrompt;
      syncTopControls();
      renderGrid();
      updateStatusBar();
    });

    $('btn-civ-more')?.addEventListener('click', () => {
      cv.page += 1;
      loadFeed(false);
    });

    $('btn-civ-detail-back')?.addEventListener('click', () => closeDetail());
    $('btn-civ-detail-copy-url')?.addEventListener('click', () => {
      const url = cv.detailMode === 'model' ? cv.activeModel?.modelUrl : cv.activeImage?.pageUrl;
      if (url) copyText(url);
    });
    $('civ-version-select')?.addEventListener('change', (e) => {
      if (cv.activeModel) renderModelVersion(cv.activeModel, Number(e.target.value || 0));
    });
    $('btn-civ-copy-triggers')?.addEventListener('click', () => {
      const ver = cv.activeModel?.versions?.[cv.activeVerIdx];
      const text = (ver?.trainedWords || []).join(', ');
      if (text) copyText(text);
    });
    $('btn-civ-use-triggers')?.addEventListener('click', () => {
      const ver = cv.activeModel?.versions?.[cv.activeVerIdx];
      const text = (ver?.trainedWords || []).join(', ');
      if (text) sendPromptToStudio(text, '');
    });
    $('btn-civ-download-pc')?.addEventListener('click', async () => {
      const model = cv.activeModel;
      const ver = model?.versions?.[cv.activeVerIdx];
      if (!model || !ver || cv.downloading) return;
      const comfyUrl = getState().settings?.comfy?.serverUrl || '';
      if (!comfyUrl) {
        showToast('请先在「接口配置 → ComfyUI」填写电脑端地址', 3600);
        return;
      }
      const btn = $('btn-civ-download-pc');
      const relPath = $('civ-folder-select')?.value || '';
      cv.downloading = true;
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
        cv.downloadedIds.add(ver.id);
        showToast(`「${model.title}」已下载到电脑 ComfyUI！`, 3600);
        if (btn) btn.textContent = '✓ 已下载到电脑';
        const metaEl = $('civ-model-meta');
        if (metaEl && !metaEl.querySelector('.civitai-owned')) {
          metaEl.insertAdjacentHTML('beforeend', '<span class="meta-tag civitai-owned">✓ 已在电脑中</span>');
        }
        renderGrid();
        fetchComfyLoras(comfyUrl, { page: 1, pageSize: 60 }).catch(() => {});
      } catch (err) {
        showToast(err?.message || '下载到电脑失败，请检查 ComfyUI 连接', 4200);
        if (btn) btn.textContent = '一键下载到电脑';
      } finally {
        cv.downloading = false;
        if (btn) btn.disabled = false;
      }
    });

    $('btn-civ-img-to-workshop')?.addEventListener('click', async () => {
      const item = cv.activeImage;
      if (!item) return;
      const btn = $('btn-civ-img-to-workshop');
      if (btn) { btn.disabled = true; btn.textContent = '载入图片中…'; }
      try {
        const dataUrl = await fetchRemoteImageAsDataUrl(item.fullUrl || item.thumbUrl, 'civitai', getState().settings?.sites || {});
        sendImageToWorkshop(dataUrl, `Civitai · ${item.username || '社区作品'}`);
      } catch (err) {
        showToast(`载入图片失败：${err?.message || '请稍后重试'}`, 3600);
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = '送去提示词工坊反推融合'; }
      }
    });

    $('civ-lightbox')?.addEventListener('click', () => {
      $('civ-lightbox').style.display = 'none';
    });
  }

  bindEvents();

  return {
    onEnterTab() {
      syncTopControls();
      if (!cv.loadedOnce && !cv.loading) {
        loadFeed(true);
      }
    },
    closeDetail,
  };
}
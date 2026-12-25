const DB_NAME = 'HuishengHuijingDB';
const DB_VERSION = 1;

let dbPromise = null;

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains('ocs')) {
        db.createObjectStore('ocs', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('gallery')) {
        const gStore = db.createObjectStore('gallery', { keyPath: 'id' });
        gStore.createIndex('createdAt', 'createdAt', { unique: false });
      }
      if (!db.objectStoreNames.contains('workflows')) {
        db.createObjectStore('workflows', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('settings')) {
        db.createObjectStore('settings', { keyPath: 'key' });
      }
    };
    req.onsuccess = () => {
      if (navigator.storage && navigator.storage.persist) {
        navigator.storage.persist().catch(() => {});
      }
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function runTx(storeName, mode, fn) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    const req = fn(store);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export const db = {
  async listOCs() {
    const rows = await runTx('ocs', 'readonly', (s) => s.getAll());
    return rows.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  },
  async saveOC(oc) {
    const now = Date.now();
    const record = {
      id: oc.id || `oc_${now}_${Math.random().toString(36).slice(2, 7)}`,
      name: oc.name || '未命名 OC',
      subtitle: oc.subtitle || '',
      portraitDataUrl: oc.portraitDataUrl || '',
      corePrompt: oc.corePrompt || '',
      negativePrompt: oc.negativePrompt || '',
      outfits: Array.isArray(oc.outfits) ? oc.outfits : [],
      createdAt: oc.createdAt || now,
      updatedAt: now,
    };
    await runTx('ocs', 'readwrite', (s) => s.put(record));
    return record;
  },
  async deleteOC(id) {
    await runTx('ocs', 'readwrite', (s) => s.delete(id));
  },
  async clearOCs() {
    await runTx('ocs', 'readwrite', (s) => s.clear());
  },

  async listGallery() {
    const rows = await runTx('gallery', 'readonly', (s) => s.getAll());
    return rows.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  },
  async addGalleryItem(item) {
    const now = Date.now();
    const record = {
      id: item.id || `art_${now}_${Math.random().toString(36).slice(2, 7)}`,
      createdAt: item.createdAt || now,
      ...item,
    };
    await runTx('gallery', 'readwrite', (s) => s.put(record));
    return record;
  },
  async deleteGalleryItem(id) {
    await runTx('gallery', 'readwrite', (s) => s.delete(id));
  },
  async clearGallery() {
    await runTx('gallery', 'readwrite', (s) => s.clear());
  },

  async listWorkflows() {
    const rows = await runTx('workflows', 'readonly', (s) => s.getAll());
    return rows.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  },
  async saveWorkflow(wf) {
    const now = Date.now();
    const record = {
      id: wf.id || `wf_${now}_${Math.random().toString(36).slice(2, 6)}`,
      name: wf.name || '自定义工作流',
      jsonText: wf.jsonText || '',
      updatedAt: wf.updatedAt || now,
    };
    await runTx('workflows', 'readwrite', (s) => s.put(record));
    return record;
  },
  async deleteWorkflow(id) {
    await runTx('workflows', 'readwrite', (s) => s.delete(id));
  },
  async clearWorkflows() {
    await runTx('workflows', 'readwrite', (s) => s.clear());
  },

  async getSetting(key, fallback = null) {
    const row = await runTx('settings', 'readonly', (s) => s.get(key));
    return row ? row.value : fallback;
  },
  async setSetting(key, value) {
    await runTx('settings', 'readwrite', (s) => s.put({ key, value }));
  },
};

export const DEFAULT_SETTINGS = {
  theme: 'light',
  activeEngine: 'nai',
  vision: {
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    model: 'gpt-4o-mini',
    keepRefOutfit: false,
  },
  nai: {
    baseUrl: 'https://image.novelai.net',
    apiKey: '',
    model: 'nai-diffusion-5-full',
    customModelId: '',
    sampler: 'k_euler_ancestral',
    steps: 28,
    scale: 5.5,
    width: 832,
    height: 1216,
    useCharRef: false,
    refStrength: 0.6,
    qualityToggle: true,
    ucPreset: 'heavy',
    activeRecipeId: '',
  },
  comfy: {
    serverUrl: 'http://192.168.1.100:8188',
    checkpoint: '',
    baseModelType: 'diffusion',
    workflowId: '',
    steps: 26,
    cfg: 6.5,
    width: 832,
    height: 1216,
    sampler: 'euler_ancestral',
    scheduler: 'normal',
    preserveWorkflowParams: false,
    syncDeleteComputer: true,
    workflowStageOverrides: {},
    selectedLoras: [],
    cachedDiffusionModels: [],
    cachedCheckpoints: [],
    cachedSamplers: [],
    cachedSchedulers: [],
    hasLoraManager: false,
  },
  sites: {
    danbooruUser: '',
    danbooruKey: '',
    pixivCookie: '',
    pixivMirror: 'i.pixiv.re',
    pixivApiProxy: '',
  },
  discord: {
    webhooks: [],
    lastWebhookId: '',
    includePrompt: true,
    imageFormat: 'original',
  },
  updater: {
    autoCheck: true,
    customManifestUrl: '',
  },
  sound: {
    enabled: true,
    onReview: true,
    vibrate: false,
    preset: 'chime',
    volume: 0.75,
  },
};

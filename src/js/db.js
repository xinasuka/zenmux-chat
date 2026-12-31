// js/db.js
// High-performance asynchronous IndexedDB persistence layer for conversations and generated image assets.

const DB_NAME = 'ZenMuxChatDB';
const DB_VERSION = 4;
const STORE_CONV = 'conversations';
const STORE_IMAGES = 'images';
const STORE_TOOL_CACHE = 'tool_cache';
const STORE_ARTIFACTS = 'artifacts';
const TOOL_CACHE_MAX_ENTRIES = 200;

export const ZenMuxDB = {
  _db: null,

  init() {
    if (this._db) return Promise.resolve(this._db);
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) {
        return reject(new Error('当前浏览器不支持 IndexedDB'));
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_CONV)) {
          const store = db.createObjectStore(STORE_CONV, { keyPath: 'id' });
          store.createIndex('updatedAt', 'updatedAt', { unique: false });
          store.createIndex('createdAt', 'createdAt', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_IMAGES)) {
          const imgStore = db.createObjectStore(STORE_IMAGES, { keyPath: 'id' });
          imgStore.createIndex('createdAt', 'createdAt', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_TOOL_CACHE)) {
          const cacheStore = db.createObjectStore(STORE_TOOL_CACHE, { keyPath: 'key' });
          cacheStore.createIndex('expiresAt', 'expiresAt', { unique: false });
          cacheStore.createIndex('cachedAt', 'cachedAt', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_ARTIFACTS)) {
          const artStore = db.createObjectStore(STORE_ARTIFACTS, { keyPath: 'id' });
          artStore.createIndex('convId', 'convId', { unique: false });
          artStore.createIndex('createdAt', 'createdAt', { unique: false });
        }
      };
      req.onsuccess = (e) => {
        this._db = e.target.result;
        resolve(this._db);
      };
      req.onerror = (e) => {
        reject(e.target.error || new Error('打开 IndexedDB 数据库失败'));
      };
    });
  },

  getAllConversations() {
    return this.init().then((db) => {
      return new Promise((resolve, reject) => {
        const tx = db.transaction([STORE_CONV], 'readonly');
        const store = tx.objectStore(STORE_CONV);
        const req = store.getAll();
        req.onsuccess = () => {
          const list = req.result || [];
          list.sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
          resolve(list);
        };
        req.onerror = (e) => reject(e.target.error);
      });
    });
  },

  getConversation(id) {
    return this.init().then((db) => {
      return new Promise((resolve, reject) => {
        const tx = db.transaction([STORE_CONV], 'readonly');
        const store = tx.objectStore(STORE_CONV);
        const req = store.get(id);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = (e) => reject(e.target.error);
      });
    });
  },

  putConversation(conv) {
    return this.init().then((db) => {
      return new Promise((resolve, reject) => {
        const tx = db.transaction([STORE_CONV], 'readwrite');
        const store = tx.objectStore(STORE_CONV);
        const req = store.put(conv);
        req.onsuccess = () => resolve(conv);
        req.onerror = (e) => reject(e.target.error);
      });
    });
  },

  deleteConversation(id) {
    return this.init().then((db) => {
      return new Promise((resolve, reject) => {
        const tx = db.transaction([STORE_CONV], 'readwrite');
        const store = tx.objectStore(STORE_CONV);
        const req = store.delete(id);
        req.onsuccess = () => {
          this.deleteArtifactsByConv(id).catch(() => {});
          resolve();
        };
        req.onerror = (e) => reject(e.target.error);
      });
    });
  },

  // Binary Sandbox artifact storage in IndexedDB (never stored inside conversation JSON)
  putArtifact(record) {
    if (!record || !record.id) return Promise.resolve(null);
    const entry = {
      id: record.id,
      convId: record.convId || '',
      name: record.name || 'file',
      mime: record.mime || 'application/octet-stream',
      size: typeof record.size === 'number' ? record.size : (record.blob ? record.blob.size : 0),
      blob: record.blob || null,
      createdAt: record.createdAt || Date.now(),
    };
    return this.init().then((db) => {
      return new Promise((resolve, reject) => {
        const tx = db.transaction([STORE_ARTIFACTS], 'readwrite');
        const store = tx.objectStore(STORE_ARTIFACTS);
        const req = store.put(entry);
        req.onsuccess = () => resolve(entry);
        req.onerror = (e) => reject(e.target.error);
      });
    });
  },

  getArtifact(id) {
    if (!id) return Promise.resolve(null);
    return this.init().then((db) => {
      return new Promise((resolve, reject) => {
        const tx = db.transaction([STORE_ARTIFACTS], 'readonly');
        const store = tx.objectStore(STORE_ARTIFACTS);
        const req = store.get(id);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = (e) => reject(e.target.error);
      });
    });
  },

  deleteArtifact(id) {
    if (!id) return Promise.resolve();
    return this.init().then((db) => {
      return new Promise((resolve, reject) => {
        const tx = db.transaction([STORE_ARTIFACTS], 'readwrite');
        const store = tx.objectStore(STORE_ARTIFACTS);
        const req = store.delete(id);
        req.onsuccess = () => resolve();
        req.onerror = (e) => reject(e.target.error);
      });
    });
  },

  deleteArtifactsByConv(convId) {
    if (!convId) return Promise.resolve();
    return this.init().then((db) => {
      return new Promise((resolve) => {
        try {
          const tx = db.transaction([STORE_ARTIFACTS], 'readwrite');
          const store = tx.objectStore(STORE_ARTIFACTS);
          const idx = store.index('convId');
          const req = idx.openCursor(IDBKeyRange.only(convId));
          req.onsuccess = (e) => {
            const cursor = e.target.result;
            if (cursor) {
              cursor.delete();
              cursor.continue();
            }
          };
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
          req.onerror = () => resolve();
        } catch (_) {
          resolve();
        }
      });
    }).catch(() => {});
  },

  // Binary Image asset storage in IndexedDB (zero remote server footprint)
  putImage(id, blob, meta = {}) {
    return this.init().then((db) => {
      return new Promise((resolve, reject) => {
        const tx = db.transaction([STORE_IMAGES], 'readwrite');
        const store = tx.objectStore(STORE_IMAGES);
        const record = {
          id,
          blob: blob || null,
          url: meta.url || '',
          prompt: meta.prompt || '',
          revisedPrompt: meta.revisedPrompt || '',
          model: meta.model || '',
          size: meta.size || '',
          quality: meta.quality || '',
          createdAt: meta.createdAt || Date.now()
        };
        const req = store.put(record);
        req.onsuccess = () => resolve(record);
        req.onerror = (e) => reject(e.target.error);
      });
    });
  },

  getImage(id) {
    return this.init().then((db) => {
      return new Promise((resolve, reject) => {
        const tx = db.transaction([STORE_IMAGES], 'readonly');
        const store = tx.objectStore(STORE_IMAGES);
        const req = store.get(id);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = (e) => reject(e.target.error);
      });
    });
  },

  deleteImage(id) {
    return this.init().then((db) => {
      return new Promise((resolve, reject) => {
        const tx = db.transaction([STORE_IMAGES], 'readwrite');
        const store = tx.objectStore(STORE_IMAGES);
        const req = store.delete(id);
        req.onsuccess = () => resolve();
        req.onerror = (e) => reject(e.target.error);
      });
    });
  },

  // Isolated TTL-governed tool result cache (never modifies conversations store)
  getToolCache(key, now = Date.now()) {
    if (!key) return Promise.resolve(null);
    return this.init().then((db) => {
      return new Promise((resolve) => {
        try {
          const tx = db.transaction([STORE_TOOL_CACHE], 'readonly');
          const store = tx.objectStore(STORE_TOOL_CACHE);
          const req = store.get(key);
          req.onsuccess = () => {
            const entry = req.result || null;
            if (!entry) return resolve(null);
            if (typeof entry.expiresAt !== 'number' || entry.expiresAt <= now) {
              this.deleteToolCache(key).catch(() => {});
              return resolve(null);
            }
            resolve(entry);
          };
          req.onerror = () => resolve(null);
        } catch (_) {
          resolve(null);
        }
      });
    }).catch(() => null);
  },

  putToolCache(key, toolName, result, ttlMs, maxEntries = TOOL_CACHE_MAX_ENTRIES) {
    if (!key || !ttlMs || ttlMs <= 0) return Promise.resolve(null);
    const now = Date.now();
    const record = {
      key,
      toolName: toolName || '',
      result,
      cachedAt: now,
      expiresAt: now + ttlMs,
    };
    return this.init().then((db) => {
      return new Promise((resolve) => {
        try {
          const tx = db.transaction([STORE_TOOL_CACHE], 'readwrite');
          const store = tx.objectStore(STORE_TOOL_CACHE);
          const req = store.put(record);
          req.onsuccess = () => {
            this.pruneToolCache(maxEntries, now).catch(() => {});
            resolve(record);
          };
          req.onerror = () => resolve(null);
        } catch (_) {
          resolve(null);
        }
      });
    }).catch(() => null);
  },

  deleteToolCache(key) {
    if (!key) return Promise.resolve();
    return this.init().then((db) => {
      return new Promise((resolve) => {
        try {
          const tx = db.transaction([STORE_TOOL_CACHE], 'readwrite');
          const store = tx.objectStore(STORE_TOOL_CACHE);
          const req = store.delete(key);
          req.onsuccess = () => resolve();
          req.onerror = () => resolve();
        } catch (_) {
          resolve();
        }
      });
    }).catch(() => {});
  },

  pruneToolCache(maxEntries = TOOL_CACHE_MAX_ENTRIES, now = Date.now()) {
    return this.init().then((db) => {
      return new Promise((resolve) => {
        try {
          const tx = db.transaction([STORE_TOOL_CACHE], 'readwrite');
          const store = tx.objectStore(STORE_TOOL_CACHE);
          const req = store.getAll();
          req.onsuccess = () => {
            const entries = Array.isArray(req.result) ? req.result : [];
            const live = [];
            for (const entry of entries) {
              if (!entry || typeof entry.expiresAt !== 'number' || entry.expiresAt <= now) {
                if (entry && entry.key) store.delete(entry.key);
              } else {
                live.push(entry);
              }
            }
            if (live.length > maxEntries) {
              live.sort((a, b) => (a.cachedAt || 0) - (b.cachedAt || 0));
              const excess = live.length - maxEntries;
              for (let i = 0; i < excess; i++) {
                if (live[i] && live[i].key) store.delete(live[i].key);
              }
            }
          };
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
          req.onerror = () => resolve();
        } catch (_) {
          resolve();
        }
      });
    }).catch(() => {});
  },

  clearToolCache() {
    return this.init().then((db) => {
      return new Promise((resolve) => {
        try {
          const tx = db.transaction([STORE_TOOL_CACHE], 'readwrite');
          const store = tx.objectStore(STORE_TOOL_CACHE);
          const req = store.clear();
          req.onsuccess = () => resolve();
          req.onerror = () => resolve();
        } catch (_) {
          resolve();
        }
      });
    }).catch(() => {});
  }
};


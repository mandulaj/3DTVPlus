// Lightweight browser-native IndexedDB wrapper (100% client-side, zero backend).
// Shared by saved tracks (tracks.ts) and upcoming custom user layers (Phase 4).

const DB_NAME = 'terrain-viewer';
const DB_VERSION = 1;
export type StoreName = 'kv' | 'customLayers';

let dbPromise: Promise<IDBDatabase | null> | null = null;
const memoryFallback = new Map<string, unknown>();

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  dbPromise ??= new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      let blocked = false;
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
        if (!db.objectStoreNames.contains('customLayers')) db.createObjectStore('customLayers', { keyPath: 'id' });
      };
      req.onsuccess = () => {
        const db = req.result;
        // Another tab upgrading the schema: let go so it can proceed; the next call reopens.
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        // Opened after an earlier `blocked`: later calls use this connection.
        if (blocked) dbPromise = Promise.resolve(db);
        resolve(db);
      };
      req.onerror = () => resolve(null);
      // Blocked by another tab: use memory for now but try a real open again next time.
      req.onblocked = () => {
        blocked = true;
        dbPromise = null;
        resolve(null);
      };
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

/** True once a real IndexedDB is open (false: memory fallback, nothing survives a reload). */
export async function isPersistent(): Promise<boolean> {
  return (await openDb()) !== null;
}

export async function idbGet<T>(store: StoreName, key: string): Promise<T | undefined> {
  const db = await openDb();
  if (!db) return memoryFallback.get(`${store}:${key}`) as T | undefined;
  return new Promise<T | undefined>((resolve, reject) => {
    const tx = db.transaction(store, 'readonly');
    const req = tx.objectStore(store).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

export async function idbPut<T>(store: StoreName, key: string, value: T): Promise<void> {
  const db = await openDb();
  if (!db) {
    memoryFallback.set(`${store}:${key}`, value);
    return;
  }
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    if (store === 'customLayers') tx.objectStore(store).put(value);
    else tx.objectStore(store).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export async function idbDelete(store: StoreName, key: string): Promise<void> {
  const db = await openDb();
  if (!db) {
    memoryFallback.delete(`${store}:${key}`);
    return;
  }
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export async function idbGetAll<T>(store: StoreName): Promise<T[]> {
  const db = await openDb();
  if (!db) {
    const prefix = `${store}:`;
    return [...memoryFallback.entries()].filter(([k]) => k.startsWith(prefix)).map(([, v]) => v as T);
  }
  return new Promise<T[]>((resolve, reject) => {
    const tx = db.transaction(store, 'readonly');
    const req = tx.objectStore(store).getAll();
    req.onsuccess = () => resolve((req.result ?? []) as T[]);
    req.onerror = () => reject(req.error);
  });
}

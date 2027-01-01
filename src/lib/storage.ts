import type { IrAnalysis, IrUserMeta, LibrarySnapshot } from "./types.ts";

const META_STORAGE_KEY = "cabscope.userMeta.v1";
const IDB_NAME = "cabscope-cache-v1";
const IDB_STORE = "library";

export const DEFAULT_USER_META: IrUserMeta = {
  starred: false,
  shortlisted: false,
  rating: 0,
  tags: [],
  notes: "",
};

export function loadUserMetaMap(): Record<string, IrUserMeta> {
  try {
    const raw = localStorage.getItem(META_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null ? parsed : {};
  } catch {
    return {};
  }
}

export function saveUserMetaMap(map: Record<string, IrUserMeta>): void {
  try {
    localStorage.setItem(META_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function createLibrarySnapshot(
  userMeta: Record<string, IrUserMeta>
): string {
  const snapshot: LibrarySnapshot = {
    version: 1,
    exportedAt: new Date().toISOString(),
    userMeta,
  };
  return JSON.stringify(snapshot, null, 2);
}

export function parseLibrarySnapshot(
  jsonText: string
): Record<string, IrUserMeta> {
  const parsed = JSON.parse(jsonText) as Partial<LibrarySnapshot>;
  if (
    parsed.version !== 1 ||
    typeof parsed.userMeta !== "object" ||
    !parsed.userMeta
  ) {
    throw new Error("Invalid CabScope library snapshot format");
  }
  return parsed.userMeta;
}

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: "key" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export interface CachedLibraryState {
  rootFolder: string | null;
  items: IrAnalysis[];
  cachedAt: string;
}

export async function saveLibraryCache(
  items: IrAnalysis[],
  rootFolder: string | null
): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).put({
        key: "lastSession",
        rootFolder,
        items,
        cachedAt: new Date().toISOString(),
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function loadLibraryCache(): Promise<CachedLibraryState | null> {
  const db = await openCacheDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).get("lastSession");
      req.onsuccess = () => {
        const res = req.result as (CachedLibraryState & { key: string }) | undefined;
        if (res && Array.isArray(res.items) && res.items.length > 0) {
          resolve({
            rootFolder: res.rootFolder ?? null,
            items: res.items,
            cachedAt: res.cachedAt,
          });
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

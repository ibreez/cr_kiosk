import type { DeviceManifestPayload, ManifestMediaItem } from '../services/manifest';

const DB_NAME = 'bistroscreen_kiosk_db';
const DB_VERSION = 1;
const STORE_KV = 'kv';
const CACHE_NAME = 'bistroscreen-media-v1';

export interface KioskCredentials {
  deviceId: string;
  deviceCode: string;
  deviceName: string;
  deviceToken: string;
}

function openKioskDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_KV)) {
        db.createObjectStore(STORE_KV);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function kvGet<T>(key: string): Promise<T | null> {
  const db = await openKioskDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_KV, 'readonly');
    const req = tx.objectStore(STORE_KV).get(key);
    req.onsuccess = () => resolve((req.result as T) ?? null);
    req.onerror = () => reject(req.error);
  });
}

async function kvSet<T>(key: string, value: T): Promise<void> {
  const db = await openKioskDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_KV, 'readwrite');
    tx.objectStore(STORE_KV).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function kvDel(key: string): Promise<void> {
  const db = await openKioskDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_KV, 'readwrite');
    tx.objectStore(STORE_KV).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getStoredDeviceCode(): Promise<string> {
  let code = await kvGet<string>('deviceCode');
  if (!code) {
    const bytes = new Uint8Array(3);
    crypto.getRandomValues(bytes);
    const hex = Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase();
    code = `KSK-${hex}`;
    await kvSet('deviceCode', code);
  }
  return code;
}

export async function setStoredDeviceCode(code: string): Promise<void> {
  await kvSet('deviceCode', code.toUpperCase());
}

export async function getKioskCredentials(): Promise<KioskCredentials | null> {
  return kvGet<KioskCredentials>('credentials');
}

export async function saveKioskCredentials(creds: KioskCredentials): Promise<void> {
  await kvSet('credentials', creds);
}

export async function clearKioskCredentials(): Promise<void> {
  await kvDel('credentials');
}

export async function getCachedManifest(): Promise<DeviceManifestPayload | null> {
  return kvGet<DeviceManifestPayload>('manifest');
}

export async function clearAllKioskMediaCache(): Promise<void> {
  await kvSet('checksums', {});
  await kvDel('manifest');
  if ('caches' in window) {
    await caches.delete(CACHE_NAME);
  }
}

export async function sha256HexFromBuffer(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function mediaCacheKey(mediaId: string): string {
  return `/__kiosk_media/${mediaId}`;
}

export async function getCachedMediaObjectUrl(mediaId: string): Promise<string | null> {
  if (!('caches' in window)) return null;
  const cache = await caches.open(CACHE_NAME);
  const res = await cache.match(mediaCacheKey(mediaId));
  if (!res) return null;
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

async function downloadWithRetry(
  item: ManifestMediaItem,
  maxRetries = 3
): Promise<{ buffer: ArrayBuffer; mimeType: string }> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const response = await fetch(item.downloadUrl, { cache: 'no-store' });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const buffer = await response.arrayBuffer();
      const computedSha = await sha256HexFromBuffer(buffer);
      if (computedSha !== item.checksumSha256) {
        throw new Error(`Checksum mismatch for ${item.title}`);
      }
      return { buffer, mimeType: item.mimeType };
    } catch (err) {
      lastErr = err;
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 800 * attempt));
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(`Download failed for ${item.title}`);
}

export async function synchronizeManifestAtomically(
  manifest: DeviceManifestPayload,
  onProgress?: (stats: {
    filesTotal: number;
    filesDownloaded: number;
    bytesDownloaded: number;
  }) => void
): Promise<{ filesTotal: number; filesDownloaded: number; bytesDownloaded: number }> {
  const checksumMap = (await kvGet<Record<string, string>>('checksums')) || {};
  const cache = 'caches' in window ? await caches.open(CACHE_NAME) : null;

  // Deduplicate all unique media items referenced across assigned + scheduled playlists
  const uniqueItemsMap = new Map<string, ManifestMediaItem>();
  for (const pl of Object.values(manifest.playlistsById)) {
    for (const item of pl.items) {
      uniqueItemsMap.set(item.mediaId, item);
    }
  }
  const allItems = Array.from(uniqueItemsMap.values());

  // Determine which items are missing or modified
  const needed: ManifestMediaItem[] = [];
  for (const item of allItems) {
    const cachedSha = checksumMap[item.mediaId];
    const hasInCache = cache ? Boolean(await cache.match(mediaCacheKey(item.mediaId))) : false;
    if (!hasInCache || cachedSha !== item.checksumSha256) {
      needed.push(item);
    }
  }

  let filesDownloaded = 0;
  let bytesDownloaded = 0;
  const filesTotal = needed.length;
  onProgress?.({ filesTotal, filesDownloaded, bytesDownloaded });

  // Download missing/modified files with bounded concurrency
  const concurrency = Math.max(1, Math.min(4, manifest.security.maxDownloadConcurrency || 2));
  let cursor = 0;

  async function worker() {
    while (cursor < needed.length) {
      const idx = cursor++;
      const item = needed[idx];
      const { buffer, mimeType } = await downloadWithRetry(item);
      if (cache) {
        const res = new Response(buffer, {
          status: 200,
          headers: { 'Content-Type': mimeType, 'Content-Length': String(buffer.byteLength) },
        });
        await cache.put(mediaCacheKey(item.mediaId), res);
      }
      checksumMap[item.mediaId] = item.checksumSha256;
      filesDownloaded++;
      bytesDownloaded += buffer.byteLength;
      onProgress?.({ filesTotal, filesDownloaded, bytesDownloaded });
    }
  }

  if (needed.length > 0) {
    await Promise.all(Array.from({ length: Math.min(concurrency, needed.length) }, () => worker()));
  }

  // Garbage-collect obsolete media assets no longer referenced in any active/scheduled playlist
  if (cache) {
    const activeIds = new Set(allItems.map((i) => i.mediaId));
    for (const oldId of Object.keys(checksumMap)) {
      if (!activeIds.has(oldId)) {
        await cache.delete(mediaCacheKey(oldId));
        delete checksumMap[oldId];
      }
    }
  }

  // Commit checksums and manifest atomically ONLY after all downloads & SHA-256 checks succeed
  await kvSet('checksums', checksumMap);
  await kvSet('manifest', manifest);

  return { filesTotal, filesDownloaded, bytesDownloaded };
}

export async function estimateStorageUsageMb(): Promise<{ usedMb: number; availableMb: number } | null> {
  try {
    if (navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      const used = Math.round((est.usage || 0) / (1024 * 1024));
      const quota = Math.round((est.quota || 0) / (1024 * 1024));
      return { usedMb: used, availableMb: Math.max(0, quota - used) };
    }
  } catch {
    return null;
  }
  return null;
}

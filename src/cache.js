// GlyphLab Client-Side IndexedDB Image Cache & History
// Pure zero-dependency IndexedDB wrapper with graceful fallback when IndexedDB is unavailable.

const DB_NAME = "glyphlab-cache";
const DB_VERSION = 1;
const STORE_NAME = "images";

const MAX_CACHE_ITEMS = 24;
const MAX_CACHE_BYTES = 80 * 1024 * 1024; // ~80 MB
const DIRECT_STORE_MAX_BYTES = 6 * 1024 * 1024; // 6 MB
const MAX_ENCODED_DIM = 2048;
const THUMB_WIDTH = 144;
const THUMB_HEIGHT = 108;

const NATIVE_CACHE_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);

let dbPromise = null;
let lastMonotonicTs = 0;

function nextTimestamp() {
  const now = Date.now();
  lastMonotonicTs = now > lastMonotonicTs ? now : lastMonotonicTs + 1;
  return lastMonotonicTs;
}

function generateRecordId() {
  return `img-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function sanitizeName(name, fallback = "Image") {
  if (typeof name !== "string") return fallback;
  const trimmed = name.trim().slice(0, 120);
  return trimmed || fallback;
}

function toMetadata(record) {
  if (!record || typeof record !== "object") return null;
  return {
    id: record.id,
    name: record.name,
    width: record.width,
    height: record.height,
    mimeType: record.mimeType,
    thumbDataUrl: record.thumbDataUrl,
    byteSize: record.byteSize,
    createdAt: record.createdAt,
    lastUsedAt: record.lastUsedAt,
  };
}

export function formatCacheBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${Math.max(0, Math.round(n))} B`;
  if (n < 1024 * 1024) {
    const kb = n / 1024;
    return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  }
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function isCacheAvailable() {
  try {
    return typeof indexedDB !== "undefined" && indexedDB !== null;
  } catch {
    return false;
  }
}

function openCacheDb() {
  if (!isCacheAvailable()) return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: "id" });
          store.createIndex("lastUsedAt", "lastUsedAt", { unique: false });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        dbPromise = null;
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

function runRequest(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("IndexedDB request failed"));
  });
}

function waitTransaction(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error("IndexedDB transaction failed"));
    tx.onabort = () => reject(tx.error || new Error("IndexedDB transaction aborted"));
  });
}

function createCanvas(width, height) {
  if (typeof document !== "undefined" && typeof document.createElement === "function") {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }
  if (typeof OffscreenCanvas !== "undefined") {
    return new OffscreenCanvas(width, height);
  }
  return null;
}

function canvasToBlob(canvas, mimeType, quality) {
  if (!canvas) return Promise.resolve(null);
  if (typeof canvas.convertToBlob === "function") {
    return canvas.convertToBlob({ type: mimeType, quality });
  }
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Canvas toBlob returned null"));
      },
      mimeType,
      quality
    );
  });
}

function hasCanvasTransparency(ctx, width, height) {
  try {
    const imgData = ctx.getImageData(0, 0, width, height).data;
    for (let i = 3; i < imgData.length; i += 4) {
      if (imgData[i] < 255) return true;
    }
    return false;
  } catch {
    return false;
  }
}

function generateThumbnailDataUrl(img) {
  if (!img) return "";
  const sw = img.naturalWidth || img.videoWidth || img.width || 0;
  const sh = img.naturalHeight || img.videoHeight || img.height || 0;
  if (sw < 1 || sh < 1) return "";

  const canvas = createCanvas(THUMB_WIDTH, THUMB_HEIGHT);
  if (!canvas || typeof canvas.toDataURL !== "function") return "";

  const ctx = canvas.getContext("2d");
  if (!ctx) return "";

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  const coverScale = Math.max(THUMB_WIDTH / sw, THUMB_HEIGHT / sh);
  const dw = sw * coverScale;
  const dh = sh * coverScale;
  const dx = (THUMB_WIDTH - dw) / 2;
  const dy = (THUMB_HEIGHT - dh) / 2;

  ctx.clearRect(0, 0, THUMB_WIDTH, THUMB_HEIGHT);
  ctx.drawImage(img, dx, dy, dw, dh);

  try {
    const webp = canvas.toDataURL("image/webp", 0.84);
    if (webp && webp.startsWith("data:image/webp")) {
      return webp;
    }
  } catch {
    // Fallback to JPEG below
  }

  // JPEG fallback: composite on dark studio surface so transparent edges stay clean
  ctx.save();
  ctx.globalCompositeOperation = "destination-over";
  ctx.fillStyle = "#141417";
  ctx.fillRect(0, 0, THUMB_WIDTH, THUMB_HEIGHT);
  ctx.restore();

  try {
    return canvas.toDataURL("image/jpeg", 0.84);
  } catch {
    return "";
  }
}

export function decodeCachedBlobToImage(blob) {
  return new Promise((resolve, reject) => {
    if (!blob || typeof URL === "undefined" || typeof Image === "undefined") {
      reject(new Error("Image decoding unavailable in this environment"));
      return;
    }
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err || new Error("Failed to decode cached image blob"));
    };
    img.src = url;
  });
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    if (typeof FileReader !== "undefined") {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(reader.error || new Error("Failed to read blob"));
      reader.readAsDataURL(blob);
      return;
    }
    blob
      .arrayBuffer()
      .then((buf) => {
        const bytes = new Uint8Array(buf);
        let binary = "";
        const chunk = 0x8000;
        for (let i = 0; i < bytes.length; i += chunk) {
          binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
        }
        const mime = blob.type || "application/octet-stream";
        resolve(`data:${mime};base64,${btoa(binary)}`);
      })
      .catch(reject);
  });
}

function dataUrlToBlob(dataUrl) {
  if (typeof dataUrl !== "string") {
    throw new Error("Invalid dataUrl");
  }
  const match = dataUrl.match(/^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) {
    throw new Error("Unsupported or malformed image dataUrl");
  }
  const mimeType = match[1].toLowerCase();
  const base64 = match[2].replace(/\s+/g, "");
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

/**
 * Encodes an image & optional original Blob for fast IndexedDB caching.
 * - If originalBlob is already browser-native (png/jpeg/webp/gif) and <= 6MB, keeps it directly.
 * - Otherwise (e.g. decoded HEIC or >6MB image), draws to an offscreen canvas (max 2048px)
 *   and exports PNG (if transparent) or JPEG 0.92 (if opaque).
 * - Always generates a crisp 144x108 WebP/JPEG thumbnail data URL.
 */
export async function encodeImageForCache(img, originalBlob = null) {
  const srcW = Math.max(1, img?.naturalWidth || img?.videoWidth || img?.width || 1);
  const srcH = Math.max(1, img?.naturalHeight || img?.videoHeight || img?.height || 1);
  const thumbDataUrl = generateThumbnailDataUrl(img);

  const origMime = typeof originalBlob?.type === "string" ? originalBlob.type.toLowerCase() : "";
  const isNativeBlob =
    originalBlob instanceof Blob &&
    NATIVE_CACHE_MIMES.has(origMime) &&
    originalBlob.size > 0 &&
    originalBlob.size <= DIRECT_STORE_MAX_BYTES;

  if (isNativeBlob) {
    return {
      blob: originalBlob,
      mimeType: origMime,
      width: srcW,
      height: srcH,
      byteSize: originalBlob.size,
      thumbDataUrl,
    };
  }

  // Re-encode (decoded HEIC, oversized >6MB photo, or raw canvas) onto a max-2048px canvas
  const scale = Math.min(1, MAX_ENCODED_DIM / Math.max(srcW, srcH));
  const outW = Math.max(1, Math.round(srcW * scale));
  const outH = Math.max(1, Math.round(srcH * scale));

  const canvas = createCanvas(outW, outH);
  if (!canvas) {
    throw new Error("Canvas unavailable for cache encoding");
  }
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    throw new Error("2D context unavailable for cache encoding");
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.clearRect(0, 0, outW, outH);
  ctx.drawImage(img, 0, 0, outW, outH);

  const hasAlpha = hasCanvasTransparency(ctx, outW, outH);
  const mimeType = hasAlpha ? "image/png" : "image/jpeg";
  const quality = hasAlpha ? undefined : 0.92;
  const blob = await canvasToBlob(canvas, mimeType, quality);

  return {
    blob,
    mimeType,
    width: outW,
    height: outH,
    byteSize: blob.size,
    thumbDataUrl,
  };
}

async function enforceLruCap(db, pinnedId = null) {
  try {
    const readTx = db.transaction(STORE_NAME, "readonly");
    const all = await runRequest(readTx.objectStore(STORE_NAME).getAll());
    if (!Array.isArray(all) || all.length <= 1) return;

    all.sort((a, b) => {
      const diff = (b.lastUsedAt || 0) - (a.lastUsedAt || 0);
      if (diff !== 0) return diff;
      return (b.createdAt || 0) - (a.createdAt || 0);
    });

    const toDelete = [];
    let keptCount = 0;
    let keptBytes = 0;

    for (const rec of all) {
      const recBytes = Number(rec.byteSize) || rec.blob?.size || 0;
      const isPinned = pinnedId && rec.id === pinnedId;

      if (keptCount === 0 || isPinned) {
        keptCount += 1;
        keptBytes += recBytes;
        continue;
      }

      if (keptCount + 1 > MAX_CACHE_ITEMS || keptBytes + recBytes > MAX_CACHE_BYTES) {
        toDelete.push(rec.id);
      } else {
        keptCount += 1;
        keptBytes += recBytes;
      }
    }

    if (toDelete.length === 0) return;

    const delTx = db.transaction(STORE_NAME, "readwrite");
    const store = delTx.objectStore(STORE_NAME);
    for (const id of toDelete) {
      store.delete(id);
    }
    await waitTransaction(delTx);
  } catch {
    // Best-effort LRU pruning
  }
}

/**
 * Encodes and saves an image record into IndexedDB, enforcing LRU caps.
 * Returns lightweight metadata (without blob), or null if IndexedDB is unavailable.
 */
export async function saveCachedImage({ image, originalBlob = null, name = "Image" }) {
  const db = await openCacheDb();
  if (!db) return null;

  try {
    const encoded = await encodeImageForCache(image, originalBlob);
    const now = nextTimestamp();
    const record = {
      id: generateRecordId(),
      name: sanitizeName(name),
      width: encoded.width,
      height: encoded.height,
      mimeType: encoded.mimeType,
      blob: encoded.blob,
      thumbDataUrl: encoded.thumbDataUrl,
      byteSize: encoded.byteSize,
      createdAt: now,
      lastUsedAt: now,
    };

    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put(record);
    await waitTransaction(tx);

    await enforceLruCap(db, record.id);
    return toMetadata(record);
  } catch {
    return null;
  }
}

/**
 * Lists all cached images sorted by lastUsedAt descending (omitting heavy blobs).
 */
export async function listCachedImages() {
  const db = await openCacheDb();
  if (!db) return [];

  try {
    const tx = db.transaction(STORE_NAME, "readonly");
    const records = await runRequest(tx.objectStore(STORE_NAME).getAll());
    if (!Array.isArray(records)) return [];

    return records
      .map(toMetadata)
      .filter(Boolean)
      .sort((a, b) => {
        const diff = (b.lastUsedAt || 0) - (a.lastUsedAt || 0);
        if (diff !== 0) return diff;
        return (b.createdAt || 0) - (a.createdAt || 0);
      });
  } catch {
    return [];
  }
}

/**
 * Fetches a full cached image record (including blob) and bumps its lastUsedAt timestamp.
 */
export async function getCachedImageBlob(id) {
  if (!id || typeof id !== "string") return null;
  const db = await openCacheDb();
  if (!db) return null;

  try {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const record = await runRequest(store.get(id));
    if (!record) return null;

    record.lastUsedAt = nextTimestamp();
    store.put(record);
    await waitTransaction(tx);
    return record;
  } catch {
    return null;
  }
}

export async function deleteCachedImage(id) {
  if (!id || typeof id !== "string") return false;
  const db = await openCacheDb();
  if (!db) return false;

  try {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).delete(id);
    await waitTransaction(tx);
    return true;
  } catch {
    return false;
  }
}

export async function clearCachedImages() {
  const db = await openCacheDb();
  if (!db) return false;

  try {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).clear();
    await waitTransaction(tx);
    return true;
  } catch {
    return false;
  }
}

export async function getCacheStats() {
  const db = await openCacheDb();
  if (!db) return { count: 0, totalBytes: 0 };

  try {
    const tx = db.transaction(STORE_NAME, "readonly");
    const records = await runRequest(tx.objectStore(STORE_NAME).getAll());
    if (!Array.isArray(records)) return { count: 0, totalBytes: 0 };

    let totalBytes = 0;
    for (const rec of records) {
      totalBytes += Number(rec.byteSize) || rec.blob?.size || 0;
    }
    return { count: records.length, totalBytes };
  } catch {
    return { count: 0, totalBytes: 0 };
  }
}

/**
 * Exports all cached images as a portable JSON Blob archive.
 */
export async function exportCacheArchive() {
  const db = await openCacheDb();
  const payload = {
    version: 1,
    app: "GlyphLab",
    exportedAt: new Date().toISOString(),
    items: [],
  };

  if (!db) {
    return new Blob([JSON.stringify(payload)], { type: "application/json;charset=utf-8" });
  }

  try {
    const tx = db.transaction(STORE_NAME, "readonly");
    const records = await runRequest(tx.objectStore(STORE_NAME).getAll());
    const sorted = Array.isArray(records)
      ? records.sort((a, b) => (b.lastUsedAt || 0) - (a.lastUsedAt || 0))
      : [];

    for (const rec of sorted) {
      if (!(rec?.blob instanceof Blob)) continue;
      const dataUrl = await blobToDataUrl(rec.blob);
      payload.items.push({
        id: rec.id,
        name: rec.name,
        width: rec.width,
        height: rec.height,
        mimeType: rec.mimeType || rec.blob.type || "image/png",
        dataUrl,
        createdAt: rec.createdAt,
        lastUsedAt: rec.lastUsedAt,
      });
    }
  } catch {
    // Return whatever items were serialized cleanly
  }

  return new Blob([JSON.stringify(payload)], { type: "application/json;charset=utf-8" });
}

/**
 * Validates and imports a GlyphLab JSON cache archive into IndexedDB.
 * Returns { importedCount, lastId }.
 */
export async function importCacheArchive(file) {
  let rawText = "";
  if (typeof file === "string") {
    rawText = file;
  } else if (file && typeof file.text === "function") {
    rawText = await file.text();
  } else {
    const err = new Error("Invalid archive file");
    err.code = "INVALID_ARCHIVE";
    throw err;
  }

  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    const err = new Error("Archive file is not valid JSON");
    err.code = "INVALID_ARCHIVE";
    throw err;
  }

  if (
    !parsed ||
    typeof parsed !== "object" ||
    parsed.version !== 1 ||
    parsed.app !== "GlyphLab" ||
    !Array.isArray(parsed.items)
  ) {
    const err = new Error("Not a valid GlyphLab history archive");
    err.code = "INVALID_ARCHIVE";
    throw err;
  }

  const db = await openCacheDb();
  if (!db) {
    return { importedCount: 0, lastId: null };
  }

  let importedCount = 0;
  let lastId = null;
  let newestLastUsedAt = -1;

  const itemsToImport = parsed.items.slice(0, MAX_CACHE_ITEMS);
  const preparedRecords = [];

  for (const item of itemsToImport) {
    if (!item || typeof item !== "object") continue;
    if (typeof item.dataUrl !== "string" || !item.dataUrl.startsWith("data:image/")) continue;

    let blob;
    try {
      blob = dataUrlToBlob(item.dataUrl);
    } catch {
      continue;
    }
    if (!blob || blob.size === 0) continue;

    let width = Number.isFinite(Number(item.width)) && Number(item.width) > 0 ? Math.round(Number(item.width)) : 0;
    let height = Number.isFinite(Number(item.height)) && Number(item.height) > 0 ? Math.round(Number(item.height)) : 0;
    let thumbDataUrl = "";

    try {
      const img = await decodeCachedBlobToImage(blob);
      width = img.naturalWidth || img.width || width || 1;
      height = img.naturalHeight || img.height || height || 1;
      thumbDataUrl = generateThumbnailDataUrl(img);
    } catch {
      width = width || 1;
      height = height || 1;
      thumbDataUrl = item.dataUrl;
    }

    const id =
      typeof item.id === "string" && item.id.trim().length > 0 && item.id.trim().length <= 96
        ? item.id.trim()
        : generateRecordId();
    const createdAt =
      Number.isFinite(Number(item.createdAt)) && Number(item.createdAt) > 0
        ? Number(item.createdAt)
        : nextTimestamp();
    const lastUsedAt =
      Number.isFinite(Number(item.lastUsedAt)) && Number(item.lastUsedAt) > 0
        ? Number(item.lastUsedAt)
        : createdAt;

    preparedRecords.push({
      id,
      name: sanitizeName(item.name, "Imported image"),
      width,
      height,
      mimeType: blob.type || (typeof item.mimeType === "string" ? item.mimeType : "image/png"),
      blob,
      thumbDataUrl,
      byteSize: blob.size,
      createdAt,
      lastUsedAt,
    });
  }

  if (preparedRecords.length > 0) {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    for (const rec of preparedRecords) {
      store.put(rec);
      importedCount += 1;
      if (rec.lastUsedAt >= newestLastUsedAt) {
        newestLastUsedAt = rec.lastUsedAt;
        lastId = rec.id;
      }
    }
    await waitTransaction(tx);
    await enforceLruCap(db, lastId);
  }

  return { importedCount, lastId };
}

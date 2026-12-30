// GlyphLab Persistent Workspace & Custom Presets Storage
// Strictly validates every restored value against safe bounds so corrupt or
// legacy localStorage entries never throw or break rendering.

import { CHARSETS } from "./presets.js";

const WORKSPACE_KEY = "glyphlab.workspace.v1";
const CUSTOM_PRESETS_KEY = "glyphlab.customPresets.v1";

const VALID_CHARSETS = new Set(Object.keys(CHARSETS));

const VALID_DITHERS = new Set(["none", "atkinson", "floyd", "bayer"]);

const VALID_THEMES = new Set([
  "truecolor",
  "monochrome",
  "phosphor",
  "amber",
  "paper",
  "cobalt",
]);

const VALID_VIEW_MODES = new Set(["studio", "terminal"]);
const VALID_SHELLS = new Set(["bash", "ps", "plain"]);
const VALID_WIDTH_MODES = new Set(["match", "fit"]);
const VALID_PNG_SCALES = new Set([1, 2, 4, 8]);

const NUMERIC_BOUNDS = {
  columns: [32, 1000],
  aspectRatio: [0.4, 0.76],
  ditherStrength: [0, 100],
  detailBoost: [0, 100],
  edgeStrength: [0, 100],
  contrast: [-60, 80],
  brightness: [-60, 60],
  gamma: [0.4, 2.2],
  saturation: [0, 200],
  blackFloor: [0, 30],
  fontSize: [4, 24],
  lineHeight: [0.85, 1.35],
  letterSpacing: [-2, 8],
};

const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;

function safeReadJson(key) {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(key);
    if (!raw || typeof raw !== "string") return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function safeWriteJson(key, value) {
  try {
    if (typeof localStorage === "undefined") return false;
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function clampFinite(val, min, max, fallback) {
  const n = typeof val === "number" ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function sanitizeSettings(raw, defaults) {
  const base = { ...defaults };
  if (!raw || typeof raw !== "object") return base;

  for (const [key, [min, max]] of Object.entries(NUMERIC_BOUNDS)) {
    if (key in raw) {
      base[key] = clampFinite(raw[key], min, max, base[key] ?? min);
    }
  }

  if (typeof raw.charsetId === "string" && VALID_CHARSETS.has(raw.charsetId)) {
    base.charsetId = raw.charsetId;
  }

  if (typeof raw.customChars === "string" && raw.customChars.length >= 2 && raw.customChars.length <= 256) {
    base.customChars = raw.customChars;
  }

  if (typeof raw.ditherMode === "string" && VALID_DITHERS.has(raw.ditherMode)) {
    base.ditherMode = raw.ditherMode;
  }

  if (typeof raw.themeId === "string" && VALID_THEMES.has(raw.themeId)) {
    base.themeId = raw.themeId;
  }

  if (typeof raw.customFg === "string" && HEX_COLOR_RE.test(raw.customFg)) {
    base.customFg = raw.customFg;
  }

  if (typeof raw.customBg === "string" && HEX_COLOR_RE.test(raw.customBg)) {
    base.customBg = raw.customBg;
  }

  if (typeof raw.invert === "boolean") base.invert = raw.invert;
  if (typeof raw.transparentBg === "boolean") base.transparentBg = raw.transparentBg;
  if (typeof raw.colorBoost === "boolean") base.colorBoost = raw.colorBoost;

  return base;
}

export function loadWorkspaceState(defaultSettings) {
  const data = safeReadJson(WORKSPACE_KEY);
  if (!data || typeof data !== "object") return null;

  const result = {};

  if (data.settings && typeof data.settings === "object") {
    result.settings = sanitizeSettings(data.settings, defaultSettings);
  }

  if (typeof data.viewMode === "string" && VALID_VIEW_MODES.has(data.viewMode)) {
    result.viewMode = data.viewMode;
  }

  if (typeof data.terminalShell === "string" && VALID_SHELLS.has(data.terminalShell)) {
    result.terminalShell = data.terminalShell;
  }

  if (typeof data.terminalWidthMode === "string" && VALID_WIDTH_MODES.has(data.terminalWidthMode)) {
    result.terminalWidthMode = data.terminalWidthMode;
  }

  const parsedScale = Number(data.pngScale);
  if (VALID_PNG_SCALES.has(parsedScale)) {
    result.pngScale = parsedScale;
  }

  if (typeof data.activePresetId === "string" && data.activePresetId.length <= 64) {
    result.activePresetId = data.activePresetId;
  } else if (data.activePresetId === null) {
    result.activePresetId = null;
  }

  if (typeof data.cacheEnabled === "boolean") {
    result.cacheEnabled = data.cacheEnabled;
  } else {
    result.cacheEnabled = true;
  }

  if (
    typeof data.lastCachedImageId === "string" &&
    data.lastCachedImageId.length > 0 &&
    data.lastCachedImageId.length <= 96
  ) {
    result.lastCachedImageId = data.lastCachedImageId;
  } else {
    result.lastCachedImageId = null;
  }

  return result;
}

export function saveWorkspaceState({
  settings,
  viewMode,
  terminalShell,
  terminalWidthMode,
  pngScale,
  activePresetId,
  cacheEnabled = true,
  lastCachedImageId = null,
}) {
  return safeWriteJson(WORKSPACE_KEY, {
    v: 1,
    settings,
    viewMode: VALID_VIEW_MODES.has(viewMode) ? viewMode : "studio",
    terminalShell: VALID_SHELLS.has(terminalShell) ? terminalShell : "bash",
    terminalWidthMode: VALID_WIDTH_MODES.has(terminalWidthMode) ? terminalWidthMode : "match",
    pngScale: VALID_PNG_SCALES.has(pngScale) ? pngScale : 2,
    activePresetId: typeof activePresetId === "string" ? activePresetId : null,
    cacheEnabled: typeof cacheEnabled === "boolean" ? cacheEnabled : true,
    lastCachedImageId:
      typeof lastCachedImageId === "string" &&
      lastCachedImageId.length > 0 &&
      lastCachedImageId.length <= 96
        ? lastCachedImageId
        : null,
  });
}

export function createDebouncedSaver(saveFn, delayMs = 240) {
  let timer = null;
  const trigger = (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      saveFn(...args);
    }, delayMs);
  };
  trigger.flush = (...args) => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    saveFn(...args);
  };
  trigger.cancel = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };
  return trigger;
}

function buildPresetMeta(settings) {
  const cols = Math.round(settings.columns || 112);
  const charsetLabel =
    settings.charsetId === "halfblock"
      ? "Half-Block 2x"
      : settings.charsetId === "braille"
      ? "Braille 2×4"
      : settings.charsetId === "smooth"
      ? "Smooth"
      : settings.charsetId === "full95"
      ? "Full 95"
      : settings.charsetId === "shape95"
      ? "Shape 95"
      : settings.charsetId === "unicodeMax"
      ? "Max Unicode"
      : settings.charsetId === "portrait"
      ? "Portrait"
      : settings.charsetId === "blocks"
      ? "Blocks"
      : settings.charsetId === "classic"
      ? "Classic"
      : settings.charsetId === "geometric"
      ? "Swiss"
      : settings.charsetId === "binary"
      ? "Binary"
      : "Custom";
  return `${cols} cols · ${charsetLabel}`;
}

export function loadCustomPresets(defaultSettings) {
  const raw = safeReadJson(CUSTOM_PRESETS_KEY);
  if (!Array.isArray(raw)) return [];

  const valid = [];
  const seenIds = new Set();

  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    if (typeof item.id !== "string" || !item.id.startsWith("custom-")) continue;
    if (seenIds.has(item.id)) continue;

    const cleanName = typeof item.name === "string" ? item.name.trim().slice(0, 36) : "";
    if (!cleanName) continue;

    const patch = sanitizeSettings(item.patch, defaultSettings);
    const meta =
      typeof item.meta === "string" && item.meta.trim()
        ? item.meta.trim().slice(0, 64)
        : buildPresetMeta(patch);

    seenIds.add(item.id);
    valid.push({
      id: item.id,
      name: cleanName,
      meta,
      patch,
      isCustom: true,
    });
    if (valid.length >= 24) break;
  }

  return valid;
}

export function saveCustomPreset({ name, settings }, defaultSettings) {
  const cleanName = (typeof name === "string" ? name : "").trim().slice(0, 36);
  if (!cleanName) return null;

  const existing = loadCustomPresets(defaultSettings);
  const patch = sanitizeSettings(settings, defaultSettings);
  const id = `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const preset = {
    id,
    name: cleanName,
    meta: buildPresetMeta(patch),
    patch,
    isCustom: true,
  };

  const next = [preset, ...existing].slice(0, 24);
  safeWriteJson(CUSTOM_PRESETS_KEY, next);
  return { preset, presets: next };
}

export function deleteCustomPreset(id, defaultSettings) {
  const existing = loadCustomPresets(defaultSettings);
  const next = existing.filter((p) => p.id !== id);
  safeWriteJson(CUSTOM_PRESETS_KEY, next);
  return next;
}

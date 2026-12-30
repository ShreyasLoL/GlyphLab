// GlyphLab Studio Controller — direct manipulation viewport, live ASCII/Braille/Half-Block rendering,
// drag-drop / Ctrl+V paste / Video & Webcam capture, source transforms, split comparison curtain,
// persistent workspace & custom presets, and Zoom-Independent Terminal/SVG/PNG exports.

import { COLOR_THEMES, DEFAULT_SETTINGS, PRESETS } from "./presets.js";
import {
  clearRampCalibrationCache,
  extractSourcePixels,
  generateAsciiFrame,
  renderFrameToCanvas,
} from "./engine.js";
import { applySourceTransform, DEFAULT_TRANSFORM } from "./transforms.js";
import { SAMPLES } from "./samples.js";
import {
  exportAnsWithRunner,
  exportFramePng,
  frameToBashCommand,
  frameToHtml,
  frameToPlainText,
  frameToPowerShellCommand,
  frameToSvg,
  triggerDownload,
} from "./exporters.js";
import {
  createLoadToken,
  createVideoController,
  isHeicByNameOrType,
  isVideoFile,
  loadImageFromFile,
} from "./media.js";
import {
  createDebouncedSaver,
  deleteCustomPreset,
  loadCustomPresets,
  loadWorkspaceState,
  saveCustomPreset,
  saveWorkspaceState,
} from "./storage.js";
import {
  clearCachedImages,
  decodeCachedBlobToImage,
  deleteCachedImage,
  exportCacheArchive,
  formatCacheBytes,
  getCachedImageBlob,
  getCacheStats,
  importCacheArchive,
  listCachedImages,
  saveCachedImage,
} from "./cache.js";

const isWindowsPlatform =
  typeof navigator !== "undefined" &&
  (/Win/i.test(navigator.platform || "") || /Windows/i.test(navigator.userAgent || ""));

const SCRUB_THRESHOLD_COLS = 160;
const SCRUB_PREVIEW_COLS = 140;
const SCRUB_SETTLE_MS = 120;
const FIT_TERMINAL_COLS = 100;

const state = {
  settings: { ...DEFAULT_SETTINGS },
  viewMode: "studio", // "studio" | "terminal"
  terminalShell: isWindowsPlatform ? "ps" : "bash", // "bash" | "ps" | "plain"
  terminalWidthMode: "match", // "match" | "fit"
  pngScale: 2,
  sourceName: "Studio Portrait",
  sourceId: "portrait",
  activePresetId: "portrait-pro",
  customPresets: [],
  rawSource: null,
  sourceTransform: { ...DEFAULT_TRANSFORM },
  sourceCanvas: null,
  sourcePixels: null,
  frame: null,
  artLayout: { cssW: 800, cssH: 600 },
  // Viewport transform (direct 1:1 pan & zoom)
  zoom: 1,
  panX: 0,
  panY: 0,
  // Interactive overlays & adaptive scrubbing
  isComparing: false,
  compareRatio: 0.5,
  isPeeking: false,
  renderQueued: false,
  scrubPreviewActive: false,
  scrubSettleTimer: null,
  // Local IndexedDB image cache & history state
  cacheEnabled: true,
  lastCachedImageId: null,
  cachedImages: [],
  cacheStats: { count: 0, totalBytes: 0 },
  // Live video / webcam state
  mediaActive: false,
  mediaMode: "idle",
  mediaPlaying: false,
  needsVideoFit: false,
  videoFrameCounter: 0,
};

// DOM references
const el = {
  shell: document.getElementById("app"),
  toggleLeftBtn: document.getElementById("toggle-left-btn"),
  toggleRightBtn: document.getElementById("toggle-right-btn"),
  leftRail: document.getElementById("left-rail"),
  rightRail: document.getElementById("right-rail"),
  docName: document.getElementById("doc-name"),
  docMeta: document.getElementById("doc-meta"),
  viewModeSwitch: document.getElementById("view-mode-switch"),
  copyPlainBtn: document.getElementById("copy-plain-btn"),
  copyTerminalBtn: document.getElementById("copy-terminal-btn"),
  exportTriggerBtn: document.getElementById("export-trigger-btn"),
  exportPopover: document.getElementById("export-popover"),
  pngScaleSeg: document.getElementById("png-scale-seg"),
  pngSizeHint: document.getElementById("png-size-hint"),
  exportTransparentChk: document.getElementById("export-transparent-chk"),
  exportFrameChk: document.getElementById("export-frame-chk"),
  exportPngBtn: document.getElementById("export-png-btn"),
  exportSvgBtn: document.getElementById("export-svg-btn"),
  exportBashBtn: document.getElementById("export-bash-btn"),
  exportPsBtn: document.getElementById("export-ps-btn"),
  exportAnsBtn: document.getElementById("export-ans-btn"),
  exportTxtBtn: document.getElementById("export-txt-btn"),
  exportHtmlBtn: document.getElementById("export-html-btn"),
  webcamToggleBtn: document.getElementById("webcam-toggle-btn"),
  uploadTriggerBtn: document.getElementById("upload-trigger-btn"),
  dropCard: document.getElementById("drop-card"),
  fileInput: document.getElementById("file-input"),
  sourceThumb: document.getElementById("source-thumb"),
  sourceFilename: document.getElementById("source-filename"),
  sourceDims: document.getElementById("source-dims"),
  transformRotCcw: document.getElementById("transform-rot-ccw"),
  transformRotCw: document.getElementById("transform-rot-cw"),
  transformFlipH: document.getElementById("transform-flip-h"),
  transformFlipV: document.getElementById("transform-flip-v"),
  transformCrop: document.getElementById("transform-crop"),
  historyMeta: document.getElementById("history-meta"),
  ctrlCacheEnabled: document.getElementById("ctrl-cache-enabled"),
  historyImportBtn: document.getElementById("history-import-btn"),
  historyExportBtn: document.getElementById("history-export-btn"),
  historyClearBtn: document.getElementById("history-clear-btn"),
  historyImportInput: document.getElementById("history-import-input"),
  historyEmpty: document.getElementById("history-empty"),
  historyGrid: document.getElementById("history-grid"),
  sampleGrid: document.getElementById("sample-grid"),
  presetList: document.getElementById("preset-list"),
  savePresetBtn: document.getElementById("save-preset-btn"),
  savePresetForm: document.getElementById("save-preset-form"),
  presetNameInput: document.getElementById("preset-name-input"),
  savePresetCancel: document.getElementById("save-preset-cancel"),
  resetAllBtn: document.getElementById("reset-all-btn"),
  stage: document.getElementById("stage"),
  stageTransform: document.getElementById("stage-transform"),
  artboardLabelRow: document.getElementById("artboard-label-row"),
  artboardLabel: document.getElementById("artboard-label"),
  artboardDims: document.getElementById("artboard-dims"),
  artboard: document.getElementById("artboard"),
  terminalTitle: document.getElementById("terminal-title"),
  terminalDock: document.getElementById("terminal-dock"),
  terminalCmdPreview: document.getElementById("terminal-cmd-preview"),
  terminalUhdHint: document.getElementById("terminal-uhd-hint"),
  terminalShellSeg: document.getElementById("terminal-shell-seg"),
  terminalWidthSeg: document.getElementById("terminal-width-seg"),
  terminalBarAnsBtn: document.getElementById("terminal-bar-ans-btn"),
  terminalBarCopyBtn: document.getElementById("terminal-bar-copy-btn"),
  canvasStack: document.getElementById("canvas-stack"),
  asciiCanvas: document.getElementById("ascii-canvas"),
  originalCanvas: document.getElementById("original-canvas"),
  compareDivider: document.getElementById("compare-divider"),
  peekPill: document.getElementById("peek-pill"),
  hudMediaControls: document.getElementById("hud-media-controls"),
  hudMediaPlayBtn: document.getElementById("hud-media-play-btn"),
  hudMediaPlayLabel: document.getElementById("hud-media-play-label"),
  hudMediaStopBtn: document.getElementById("hud-media-stop-btn"),
  hudPeekBtn: document.getElementById("hud-peek-btn"),
  hudCompareBtn: document.getElementById("hud-compare-btn"),
  hudZoomOut: document.getElementById("hud-zoom-out"),
  hudZoomIn: document.getElementById("hud-zoom-in"),
  hudZoomReset: document.getElementById("hud-zoom-reset"),
  hudFitBtn: document.getElementById("hud-fit-btn"),
  renderTime: document.getElementById("render-time"),
  resetGlyphsBtn: document.getElementById("reset-glyphs-btn"),
  resetToneBtn: document.getElementById("reset-tone-btn"),
  resetColorBtn: document.getElementById("reset-color-btn"),
  columnsQuickPills: document.getElementById("columns-quick-pills"),
  charsetSelect: document.getElementById("charset-select"),
  customCharsWrap: document.getElementById("custom-chars-wrap"),
  customCharsInput: document.getElementById("custom-chars-input"),
  ditherModeSeg: document.getElementById("dither-mode-seg"),
  themeSwatches: document.getElementById("theme-swatches"),
  customColorsRow: document.getElementById("custom-colors-row"),
  ctrlCustomFg: document.getElementById("ctrl-customFg"),
  ctrlCustomBg: document.getElementById("ctrl-customBg"),
  ctrlInvert: document.getElementById("ctrl-invert"),
  ctrlColorBoost: document.getElementById("ctrl-colorBoost"),
  dropOverlay: document.getElementById("drop-overlay"),
  toastRegion: document.getElementById("toast-region"),
};

// Slider formatting specs
const SLIDER_SPECS = {
  columns: { format: (v) => `${Math.round(v)}` },
  aspectRatio: { format: (v) => Number(v).toFixed(2) },
  ditherStrength: { format: (v) => `${Math.round(v)}%` },
  detailBoost: { format: (v) => `${Math.round(v)}%` },
  edgeStrength: { format: (v) => `${Math.round(v)}%` },
  contrast: { format: (v) => (v > 0 ? `+${Math.round(v)}` : `${Math.round(v)}`) },
  brightness: { format: (v) => (v > 0 ? `+${Math.round(v)}` : `${Math.round(v)}`) },
  gamma: { format: (v) => Number(v).toFixed(2) },
  saturation: { format: (v) => `${Math.round(v)}%` },
  blackFloor: { format: (v) => `${Math.round(v)}%` },
  fontSize: { format: (v) => `${Number(v).toFixed(1)} px` },
  lineHeight: { format: (v) => Number(v).toFixed(2) },
};

const sampleCanvases = new Map();
const imageLoadToken = createLoadToken();

const videoController = createVideoController({
  fps: 20,
  onFrame: handleLiveVideoFrame,
  onStateChange: handleVideoStateChange,
});

const persistWorkspace = createDebouncedSaver(() => {
  saveWorkspaceState({
    settings: state.settings,
    viewMode: state.viewMode,
    terminalShell: state.terminalShell,
    terminalWidthMode: state.terminalWidthMode,
    pngScale: state.pngScale,
    activePresetId: state.activePresetId,
    cacheEnabled: state.cacheEnabled,
    lastCachedImageId: state.lastCachedImageId,
  });
}, 220);

function init() {
  state.customPresets = loadCustomPresets(DEFAULT_SETTINGS);

  buildSampleGallery();
  buildPresetList();
  buildThemeSwatches();
  bindControls();
  bindTransformControls();
  bindHistoryControls();
  bindCustomPresetControls();
  bindMediaControls();
  bindViewportGestures();
  bindFileAndPaste();
  bindKeyboardShortcuts();

  // Default to responsive rail state on narrow screens
  if (window.innerWidth <= 1080) {
    setRailCollapsed("left", true);
    setRailCollapsed("right", true);
  }

  // Restore saved workspace if present; otherwise apply Portrait Pro default
  const restored = loadWorkspaceState(DEFAULT_SETTINGS);
  if (restored) {
    if (restored.settings) {
      state.settings = { ...DEFAULT_SETTINGS, ...restored.settings };
    }
    if (restored.viewMode) state.viewMode = restored.viewMode;
    if (restored.terminalShell) state.terminalShell = restored.terminalShell;
    if (restored.terminalWidthMode) state.terminalWidthMode = restored.terminalWidthMode;
    if (restored.pngScale) state.pngScale = restored.pngScale;
    if (typeof restored.cacheEnabled === "boolean") state.cacheEnabled = restored.cacheEnabled;
    if (typeof restored.lastCachedImageId === "string" || restored.lastCachedImageId === null) {
      state.lastCachedImageId = restored.lastCachedImageId;
    }

    if (restored.activePresetId && findPresetById(restored.activePresetId)) {
      state.activePresetId = restored.activePresetId;
    } else {
      state.activePresetId = null;
    }
  } else {
    applyPreset("portrait-pro", false, false);
  }

  syncControlsFromState();
  syncViewModeUI();
  syncTerminalShellUI();
  syncTerminalWidthUI();
  syncPngScaleUI();
  syncTransformUI();
  syncCacheToggleUI();
  updateActivePresetHighlight();

  if (state.cacheEnabled && state.lastCachedImageId) {
    restoreCachedImageOnBoot(state.lastCachedImageId);
  } else {
    loadSample("portrait", true, false);
    refreshHistoryUI();
  }

  // Flush any pending debounced workspace save before page unload
  window.addEventListener("pagehide", () => {
    persistWorkspace.flush();
    videoController.destroy();
  });

  // Re-render crisply once JetBrains Mono finishes loading
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => {
      clearRampCalibrationCache();
      if (state.sourcePixels) {
        renderNow();
        fitViewport();
      }
    });
  }
}

/* ==================== Sample Gallery, Transforms & Media Loading ==================== */

function buildSampleGallery() {
  el.sampleGrid.innerHTML = "";
  for (const sample of SAMPLES) {
    const canvas = sample.build();
    sampleCanvases.set(sample.id, canvas);

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "sample-card";
    btn.dataset.sampleId = sample.id;

    const thumb = document.createElement("img");
    thumb.className = "sample-preview";
    thumb.alt = sample.name;
    thumb.src = canvas.toDataURL("image/jpeg", 0.85);

    const label = document.createElement("span");
    label.className = "sample-label";
    label.textContent = sample.name;

    const tag = document.createElement("span");
    tag.className = "sample-tag";
    tag.textContent = sample.tag;

    btn.append(thumb, label, tag);
    btn.addEventListener("click", () => loadSample(sample.id, true));
    el.sampleGrid.appendChild(btn);
  }
}

function loadSample(sampleId, shouldFit = false, clearCachedSelection = true) {
  const sample = SAMPLES.find((s) => s.id === sampleId);
  const canvas = sampleCanvases.get(sampleId);
  if (!sample || !canvas) return;

  if (state.mediaActive) {
    videoController.stop();
  }
  imageLoadToken.cancel();

  state.sourceId = sampleId;
  if (clearCachedSelection && state.lastCachedImageId !== null) {
    state.lastCachedImageId = null;
    persistWorkspace.flush();
  }
  resetSourceTransform(false);
  setSourceMedia(canvas, sample.name, shouldFit);

  for (const node of el.sampleGrid.querySelectorAll(".sample-card")) {
    node.classList.toggle("is-active", node.dataset.sampleId === sampleId);
  }
  updateActiveHistoryHighlight();
}

function isIdentityTransform(t) {
  const rot = ((t.rotateDeg % 360) + 360) % 360;
  return rot === 0 && !t.flipH && !t.flipV && (!t.cropAspect || t.cropAspect === "original");
}

function resetSourceTransform(rerender = false) {
  state.sourceTransform = { ...DEFAULT_TRANSFORM };
  syncTransformUI();
  if (rerender && state.rawSource) {
    applyCurrentTransform({ shouldFit: true });
  }
}

function syncTransformUI() {
  const t = state.sourceTransform;
  el.transformFlipH.setAttribute("aria-pressed", String(Boolean(t.flipH)));
  el.transformFlipV.setAttribute("aria-pressed", String(Boolean(t.flipV)));
  el.transformCrop.value = t.cropAspect || "original";
}

function updateSourceThumbAndMeta(source, name, natW, natH) {
  const tCtx = el.sourceThumb.getContext("2d");
  tCtx.clearRect(0, 0, 64, 64);
  const sw = source.videoWidth || source.naturalWidth || source.width || 1;
  const sh = source.videoHeight || source.naturalHeight || source.height || 1;
  const coverScale = Math.max(64 / sw, 64 / sh);
  const dw = sw * coverScale;
  const dh = sh * coverScale;
  tCtx.drawImage(source, (64 - dw) / 2, (64 - dh) / 2, dw, dh);

  el.sourceFilename.textContent = name;
  el.sourceDims.textContent = `${natW} × ${natH} px`;
  el.docName.textContent = name;
  el.artboardLabel.textContent = name;
}

function applyCurrentTransform({ shouldFit = false, maxDim = 4096, skipThumb = false } = {}) {
  if (!state.rawSource) return;

  const transformed = isIdentityTransform(state.sourceTransform)
    ? state.rawSource
    : applySourceTransform(state.rawSource, state.sourceTransform);

  state.sourceCanvas = transformed;
  state.sourcePixels = extractSourcePixels(transformed, maxDim);

  if (!skipThumb) {
    updateSourceThumbAndMeta(
      transformed,
      state.sourceName,
      state.sourcePixels.naturalWidth,
      state.sourcePixels.naturalHeight
    );
  }

  renderNow();
  if (shouldFit) fitViewport();
}

function setSourceMedia(source, name, shouldFit = true) {
  state.rawSource = source;
  state.sourceName = name;
  applyCurrentTransform({ shouldFit });
}

function bindTransformControls() {
  el.transformRotCcw.addEventListener("click", () => {
    state.sourceTransform.rotateDeg = (state.sourceTransform.rotateDeg + 270) % 360;
    syncTransformUI();
    applyCurrentTransform({ shouldFit: true });
  });

  el.transformRotCw.addEventListener("click", () => {
    state.sourceTransform.rotateDeg = (state.sourceTransform.rotateDeg + 90) % 360;
    syncTransformUI();
    applyCurrentTransform({ shouldFit: true });
  });

  el.transformFlipH.addEventListener("click", () => {
    state.sourceTransform.flipH = !state.sourceTransform.flipH;
    syncTransformUI();
    applyCurrentTransform({ shouldFit: false });
  });

  el.transformFlipV.addEventListener("click", () => {
    state.sourceTransform.flipV = !state.sourceTransform.flipV;
    syncTransformUI();
    applyCurrentTransform({ shouldFit: false });
  });

  el.transformCrop.addEventListener("change", (e) => {
    state.sourceTransform.cropAspect = e.target.value;
    syncTransformUI();
    applyCurrentTransform({ shouldFit: true });
  });
}

function snapshotVideoElement(videoEl) {
  const w = videoEl?.videoWidth || 0;
  const h = videoEl?.videoHeight || 0;
  if (w < 1 || h < 1) return null;
  const snap = document.createElement("canvas");
  snap.width = w;
  snap.height = h;
  const ctx = snap.getContext("2d");
  if (ctx) ctx.drawImage(videoEl, 0, 0, w, h);
  return snap;
}

function handleLiveVideoFrame(videoEl, meta) {
  if (!videoEl || videoEl.videoWidth < 1 || videoEl.videoHeight < 1) return;
  state.rawSource = videoEl;
  if (meta?.label) state.sourceName = meta.label;

  state.videoFrameCounter++;
  const shouldFit = state.needsVideoFit;
  state.needsVideoFit = false;
  const skipThumb = !shouldFit && state.videoFrameCounter % 6 !== 0;

  applyCurrentTransform({ shouldFit, maxDim: 1024, skipThumb });
}

function handleVideoStateChange(vState) {
  state.mediaActive = Boolean(vState.active);
  state.mediaMode = vState.mode || "idle";
  state.mediaPlaying = Boolean(vState.playing);

  el.hudMediaControls.classList.toggle("is-hidden", !state.mediaActive);
  el.hudMediaPlayLabel.textContent = state.mediaPlaying ? "Pause" : "Play";
  el.hudMediaPlayBtn.classList.toggle("is-active", state.mediaPlaying);
  el.webcamToggleBtn.setAttribute(
    "aria-pressed",
    String(state.mediaActive && state.mediaMode === "webcam")
  );
}

function freezeCurrentVideoFrame() {
  const videoEl = videoController.getVideoElement();
  const snap = snapshotVideoElement(videoEl);
  if (snap) {
    state.rawSource = snap;
    applyCurrentTransform({ shouldFit: false });
  }
}

function bindMediaControls() {
  el.webcamToggleBtn.addEventListener("click", async () => {
    if (state.mediaActive && state.mediaMode === "webcam") {
      freezeCurrentVideoFrame();
      videoController.stop();
      showToast("Webcam stopped — frame frozen");
      return;
    }

    imageLoadToken.cancel();
    state.sourceId = null;
    state.lastCachedImageId = null;
    persistWorkspace.flush();
    for (const node of el.sampleGrid.querySelectorAll(".sample-card")) {
      node.classList.remove("is-active");
    }
    updateActiveHistoryHighlight();
    resetSourceTransform(false);
    state.needsVideoFit = true;
    state.videoFrameCounter = 0;

    try {
      await videoController.startWebcam();
      showToast("Live webcam active — click Pause to freeze any frame");
    } catch (err) {
      state.needsVideoFit = false;
      const msg =
        err?.name === "NotAllowedError"
          ? "Webcam permission denied"
          : "Webcam unavailable on this device";
      showToast(msg);
    }
  });

  el.hudMediaPlayBtn.addEventListener("click", async () => {
    if (!state.mediaActive) return;
    if (state.mediaPlaying) {
      videoController.pause();
      freezeCurrentVideoFrame();
      showToast("Frame frozen — ready to export or copy");
    } else {
      try {
        await videoController.play();
      } catch {
        showToast("Could not resume playback");
      }
    }
  });

  el.hudMediaStopBtn.addEventListener("click", () => {
    if (!state.mediaActive) return;
    freezeCurrentVideoFrame();
    videoController.stop();
    showToast("Live feed stopped — frame kept on canvas");
  });
}

async function loadMediaFile(file) {
  if (!file) return;

  if (isVideoFile(file)) {
    imageLoadToken.cancel();
    state.sourceId = null;
    state.lastCachedImageId = null;
    persistWorkspace.flush();
    for (const node of el.sampleGrid.querySelectorAll(".sample-card")) {
      node.classList.remove("is-active");
    }
    updateActiveHistoryHighlight();
    resetSourceTransform(false);
    state.needsVideoFit = true;
    state.videoFrameCounter = 0;

    try {
      const info = await videoController.loadVideoFile(file);
      showToast(`Playing "${info.label}" — Pause anytime to freeze`);
    } catch {
      state.needsVideoFit = false;
      showToast("Could not load video file");
    }
    return;
  }

  if (state.mediaActive) {
    videoController.stop();
  }

  const token = imageLoadToken.next();
  try {
    const res = await loadImageFromFile(file, {
      token,
      onStatus: (msg) => showToast(msg, 10000),
    });
    if (res.aborted) return;

    state.sourceId = null;
    for (const node of el.sampleGrid.querySelectorAll(".sample-card")) {
      node.classList.remove("is-active");
    }
    resetSourceTransform(false);
    setSourceMedia(res.image, res.name, true);

    if (state.cacheEnabled) {
      const saved = await saveCachedImage({
        image: res.image,
        originalBlob: file,
        name: res.name,
      });
      if (!token.isStale() && saved) {
        state.lastCachedImageId = saved.id;
        persistWorkspace.flush();
      }
      await refreshHistoryUI();
    } else {
      state.lastCachedImageId = null;
      persistWorkspace.flush();
      updateActiveHistoryHighlight();
    }

    showToast(`Loaded "${res.name}"`);
  } catch (err) {
    if (err?.code === "UNSUPPORTED_TYPE") {
      showToast("Unsupported file — drop PNG, JPG, WebP, GIF, HEIC, MP4, or WebM");
    } else if (err?.code === "HEIC_DECODE_FAILED") {
      showToast("Could not decode HEIC file");
    } else {
      showToast("Could not decode media file");
    }
  }
}

/* ==================== IndexedDB Image Cache & History ==================== */

function syncCacheToggleUI() {
  if (el.ctrlCacheEnabled) {
    el.ctrlCacheEnabled.checked = Boolean(state.cacheEnabled);
  }
}

function updateActiveHistoryHighlight() {
  if (!el.historyGrid) return;
  for (const card of el.historyGrid.querySelectorAll(".history-card")) {
    card.classList.toggle("is-active", card.dataset.cacheId === state.lastCachedImageId);
  }
}

function renderHistoryUI() {
  const items = state.cachedImages;
  const { count, totalBytes } = state.cacheStats;

  if (el.historyMeta) {
    el.historyMeta.textContent = count > 0 ? `${count} · ${formatCacheBytes(totalBytes)}` : "0";
  }

  if (el.historyExportBtn) el.historyExportBtn.disabled = count === 0;
  if (el.historyClearBtn) el.historyClearBtn.disabled = count === 0;

  if (!el.historyGrid || !el.historyEmpty) return;

  if (items.length === 0) {
    el.historyGrid.innerHTML = "";
    el.historyGrid.classList.add("is-hidden");
    el.historyEmpty.classList.remove("is-hidden");
    return;
  }

  el.historyEmpty.classList.add("is-hidden");
  el.historyGrid.classList.remove("is-hidden");
  el.historyGrid.innerHTML = "";

  for (const item of items) {
    const wrap = document.createElement("div");
    wrap.className = "history-item";
    wrap.setAttribute("role", "listitem");

    const card = document.createElement("button");
    card.type = "button";
    card.className = "history-card";
    card.dataset.cacheId = item.id;
    if (item.id === state.lastCachedImageId) {
      card.classList.add("is-active");
    }

    const thumb = document.createElement("img");
    thumb.className = "history-preview";
    thumb.alt = item.name;
    thumb.loading = "lazy";
    thumb.src = item.thumbDataUrl || "";

    const label = document.createElement("span");
    label.className = "history-label";
    label.textContent = item.name;
    label.title = item.name;

    const dims = document.createElement("span");
    dims.className = "history-dims";
    dims.textContent = `${item.width} × ${item.height}`;

    card.append(thumb, label, dims);
    card.addEventListener("click", () => {
      loadCachedImageById(item.id, { shouldFit: true, silent: false });
    });

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "history-delete-btn";
    delBtn.dataset.deleteId = item.id;
    delBtn.title = `Remove "${item.name}" from history`;
    delBtn.setAttribute("aria-label", `Remove ${item.name} from history`);
    delBtn.textContent = "×";
    delBtn.addEventListener("click", async (e) => {
      e.stopPropagation();
      await deleteCachedImage(item.id);
      if (state.lastCachedImageId === item.id) {
        state.lastCachedImageId = null;
        persistWorkspace.flush();
      }
      await refreshHistoryUI();
      showToast(`Removed "${item.name}" from history`);
    });

    wrap.append(card, delBtn);
    el.historyGrid.appendChild(wrap);
  }
}

async function refreshHistoryUI() {
  const [items, stats] = await Promise.all([listCachedImages(), getCacheStats()]);
  state.cachedImages = items;
  state.cacheStats = stats;
  renderHistoryUI();
}

async function loadCachedImageById(id, { shouldFit = true, silent = false } = {}) {
  if (!id) return false;
  if (state.mediaActive) {
    videoController.stop();
  }

  const token = imageLoadToken.next();
  const record = await getCachedImageBlob(id);
  if (token.isStale() || !record || !record.blob) {
    return false;
  }

  let img;
  try {
    img = await decodeCachedBlobToImage(record.blob);
  } catch {
    return false;
  }
  if (token.isStale()) return false;

  state.sourceId = null;
  state.lastCachedImageId = record.id;
  for (const node of el.sampleGrid.querySelectorAll(".sample-card")) {
    node.classList.remove("is-active");
  }
  resetSourceTransform(false);
  setSourceMedia(img, record.name, shouldFit);
  persistWorkspace.flush();
  await refreshHistoryUI();

  if (!silent) {
    showToast(`Loaded "${record.name}"`);
  }
  return true;
}

async function restoreCachedImageOnBoot(id) {
  await refreshHistoryUI();
  const restored = await loadCachedImageById(id, { shouldFit: true, silent: true });
  if (!restored && !state.sourcePixels) {
    state.lastCachedImageId = null;
    persistWorkspace.flush();
    loadSample("portrait", true, false);
  }
}

function bindHistoryControls() {
  el.ctrlCacheEnabled.addEventListener("change", (e) => {
    state.cacheEnabled = e.target.checked;
    persistWorkspace.flush();
    showToast(state.cacheEnabled ? "Local image caching enabled" : "Local image caching paused");
  });

  el.historyImportBtn.addEventListener("click", () => {
    el.historyImportInput.click();
  });

  el.historyImportInput.addEventListener("change", async (e) => {
    const files = Array.from(e.target.files || []);
    el.historyImportInput.value = "";
    if (files.length === 0) return;

    let totalImported = 0;
    let lastImportedId = null;
    let hadError = false;

    for (const file of files) {
      const lowerName = (file.name || "").toLowerCase();
      const isJsonArchive =
        lowerName.endsWith(".json") || (file.type || "").toLowerCase() === "application/json";

      if (isJsonArchive) {
        try {
          const res = await importCacheArchive(file);
          totalImported += res.importedCount;
          if (res.lastId) lastImportedId = res.lastId;
        } catch {
          hadError = true;
        }
      } else {
        try {
          const decoded = await loadImageFromFile(file, {
            onStatus: (msg) => showToast(msg, 10000),
          });
          if (!decoded.aborted && decoded.image) {
            const saved = await saveCachedImage({
              image: decoded.image,
              originalBlob: file,
              name: decoded.name,
            });
            if (saved) {
              totalImported += 1;
              lastImportedId = saved.id;
            }
          }
        } catch {
          hadError = true;
        }
      }
    }

    await refreshHistoryUI();
    if (lastImportedId) {
      await loadCachedImageById(lastImportedId, { shouldFit: true, silent: true });
    }

    if (totalImported > 0) {
      showToast(
        `Imported ${totalImported} ${totalImported === 1 ? "image" : "images"} into history`
      );
    } else if (hadError) {
      showToast("Could not import selected file");
    } else {
      showToast("No valid images found to import");
    }
  });

  el.historyExportBtn.addEventListener("click", async () => {
    if (state.cachedImages.length === 0) {
      showToast("No cached images to export");
      return;
    }
    const blob = await exportCacheArchive();
    triggerDownload(blob, "glyphlab-history.json", "application/json;charset=utf-8");
    const n = state.cachedImages.length;
    showToast(`Exported ${n} cached ${n === 1 ? "image" : "images"}`);
  });

  el.historyClearBtn.addEventListener("click", async () => {
    if (state.cachedImages.length === 0) return;
    await clearCachedImages();
    state.lastCachedImageId = null;
    persistWorkspace.flush();
    await refreshHistoryUI();
    showToast("Cleared image history");
  });
}

/* ==================== Presets, Custom Saved Presets & Themes ==================== */

function findPresetById(presetId) {
  return (
    state.customPresets.find((p) => p.id === presetId) ||
    PRESETS.find((p) => p.id === presetId) ||
    null
  );
}

function buildPresetList() {
  el.presetList.innerHTML = "";
  const allPresets = [...state.customPresets, ...PRESETS];

  for (const preset of allPresets) {
    const row = document.createElement("div");
    row.className = preset.isCustom ? "preset-row is-custom" : "preset-row";

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "preset-item";
    btn.dataset.presetId = preset.id;

    const name = document.createElement("span");
    name.className = "preset-name";
    name.textContent = preset.name;

    const meta = document.createElement("span");
    meta.className = "preset-meta";
    meta.textContent = preset.meta;

    btn.append(name, meta);
    btn.addEventListener("click", () => {
      applyPreset(preset.id, true, true);
      showToast(`Applied ${preset.name}`);
    });

    row.appendChild(btn);

    if (preset.isCustom) {
      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "preset-delete-btn";
      delBtn.title = `Delete "${preset.name}"`;
      delBtn.setAttribute("aria-label", `Delete preset ${preset.name}`);
      delBtn.textContent = "×";
      delBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        state.customPresets = deleteCustomPreset(preset.id, DEFAULT_SETTINGS);
        if (state.activePresetId === preset.id) {
          state.activePresetId = null;
          persistWorkspace();
        }
        buildPresetList();
        updateActivePresetHighlight();
        showToast(`Deleted "${preset.name}"`);
      });
      row.appendChild(delBtn);
    }

    el.presetList.appendChild(row);
  }
}

function bindCustomPresetControls() {
  const openForm = () => {
    el.savePresetForm.classList.remove("is-hidden");
    el.savePresetBtn.setAttribute("aria-expanded", "true");
    el.presetNameInput.value = "";
    el.presetNameInput.focus();
  };

  const closeForm = () => {
    el.savePresetForm.classList.add("is-hidden");
    el.savePresetBtn.setAttribute("aria-expanded", "false");
    el.presetNameInput.value = "";
  };

  el.savePresetBtn.addEventListener("click", () => {
    const isHidden = el.savePresetForm.classList.contains("is-hidden");
    if (isHidden) openForm();
    else closeForm();
  });

  el.savePresetCancel.addEventListener("click", closeForm);

  el.savePresetForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const rawName = el.presetNameInput.value.trim();
    if (!rawName) {
      el.presetNameInput.focus();
      showToast("Enter a preset name");
      return;
    }

    const result = saveCustomPreset(
      { name: rawName, settings: state.settings },
      DEFAULT_SETTINGS
    );
    if (!result) return;

    state.customPresets = result.presets;
    state.activePresetId = result.preset.id;
    buildPresetList();
    updateActivePresetHighlight();
    persistWorkspace.flush();
    closeForm();
    showToast(`Saved preset "${result.preset.name}"`);
  });

  el.presetNameInput.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      closeForm();
    }
  });
}

function applyPreset(presetId, triggerRender = true, shouldPersist = true) {
  const preset = findPresetById(presetId);
  if (!preset) return;
  state.activePresetId = presetId;
  state.settings = { ...DEFAULT_SETTINGS, ...preset.patch };
  syncControlsFromState();
  updateActivePresetHighlight();
  if (shouldPersist) persistWorkspace();
  if (triggerRender && state.sourcePixels) {
    renderNow();
    fitViewport();
  }
}

function updateActivePresetHighlight() {
  for (const node of el.presetList.querySelectorAll(".preset-item")) {
    node.classList.toggle("is-active", node.dataset.presetId === state.activePresetId);
  }
}

function buildThemeSwatches() {
  el.themeSwatches.innerHTML = "";
  for (const theme of Object.values(COLOR_THEMES)) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "theme-chip";
    btn.dataset.themeId = theme.id;

    const dot = document.createElement("span");
    dot.className = "theme-dot";
    dot.style.background = theme.swatch;

    const name = document.createElement("span");
    name.className = "theme-name";
    name.textContent = theme.name;

    btn.append(dot, name);
    btn.addEventListener("click", () => {
      state.settings.themeId = theme.id;
      state.activePresetId = null;
      syncControlsFromState();
      updateActivePresetHighlight();
      persistWorkspace();
      scheduleRender();
    });
    el.themeSwatches.appendChild(btn);
  }
}

/* ==================== Rendering Pipeline ==================== */

function scheduleRender() {
  if (state.renderQueued) return;
  state.renderQueued = true;
  requestAnimationFrame(() => {
    state.renderQueued = false;
    renderNow();
  });
}

function renderNow() {
  if (!state.sourcePixels) return;
  const t0 = performance.now();

  const useFastPreview =
    state.scrubPreviewActive && state.settings.columns > SCRUB_THRESHOLD_COLS;

  const frame = useFastPreview
    ? generateAsciiFrame(state.sourcePixels, state.settings, {
        overrideColumns: SCRUB_PREVIEW_COLS,
      })
    : generateAsciiFrame(state.sourcePixels, state.settings);

  state.frame = frame;

  // Keep canvas CSS dimensions steady during adaptive preview so artboard never jumps
  const renderSettings = useFastPreview
    ? {
        ...state.settings,
        fontSize:
          state.settings.fontSize *
          (state.settings.columns / Math.max(1, frame.cols)),
      }
    : state.settings;

  const padding = state.viewMode === "terminal" ? 20 : 24;
  const layout = renderFrameToCanvas(el.asciiCanvas, frame, renderSettings, {
    scale: Math.min(2, window.devicePixelRatio || 1),
    padding,
    transparentBg: false,
    terminalChrome: false,
  });
  state.artLayout = layout;
  el.artboard.style.backgroundColor = frame.theme.bg;

  // Keep original reference canvas aligned pixel-for-pixel with the ASCII art region
  drawAlignedOriginalCanvas(layout, frame.theme.bg);

  const elapsed = Math.max(1, Math.round(performance.now() - t0));
  const dimsText = `${frame.cols} × ${frame.rows}`;
  el.docMeta.textContent = dimsText;
  el.artboardDims.textContent = dimsText;
  el.terminalTitle.textContent = `${slugify(state.sourceName)} — zsh — ${frame.cols}×${frame.rows}`;
  el.renderTime.textContent = `${elapsed} ms`;

  updateTerminalCommandPreview();
  updatePngDimensionHint();
  updateCompareClip();
  positionArtboardLabel();
}

function updatePngDimensionHint() {
  if (!state.artLayout) return;
  const maxDim = 16000;
  const withChrome = el.exportFrameChk.checked;
  const padX = withChrome ? 22 : 28;
  const padY = withChrome ? 18 : 28;
  const chromeH = withChrome ? 36 : 0;
  const footerH = withChrome ? 26 : 0;
  const rawW = (state.artLayout.artW || state.artLayout.cssW) + padX * 2;
  const rawH = (state.artLayout.artH || state.artLayout.cssH) + padY * 2 + chromeH + footerH;
  const effScale = Math.min(state.pngScale, maxDim / Math.max(1, rawW, rawH));
  const outW = Math.round(rawW * effScale);
  const outH = Math.round(rawH * effScale);
  el.pngSizeHint.textContent = `${outW.toLocaleString()} × ${outH.toLocaleString()} px`;
}

function drawAlignedOriginalCanvas(layout, bgColor) {
  const baseScale = Math.min(2, window.devicePixelRatio || 1);
  const scale = Math.min(baseScale, 8192 / Math.max(1, layout.cssW, layout.cssH));
  const c = el.originalCanvas;
  c.width = Math.max(1, Math.round(layout.cssW * scale));
  c.height = Math.max(1, Math.round(layout.cssH * scale));
  c.style.width = `${layout.cssW}px`;
  c.style.height = `${layout.cssH}px`;

  const ctx = c.getContext("2d");
  ctx.save();
  ctx.scale(scale, scale);
  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, layout.cssW, layout.cssH);
  if (state.sourceCanvas) {
    ctx.drawImage(
      state.sourceCanvas,
      layout.padX,
      layout.padY,
      layout.artW,
      layout.artH
    );
  }
  ctx.restore();
}

function syncTerminalShellUI() {
  for (const b of el.terminalShellSeg.querySelectorAll(".mini-seg-btn")) {
    b.classList.toggle("is-active", b.dataset.shell === state.terminalShell);
  }
  const label =
    state.terminalShell === "ps"
      ? "PowerShell"
      : state.terminalShell === "plain"
      ? "plain text"
      : "Bash/Zsh";
  el.copyTerminalBtn.title = `Copy single-line TrueColor ${label} command`;
}

function syncTerminalWidthUI() {
  for (const b of el.terminalWidthSeg.querySelectorAll(".mini-seg-btn")) {
    b.classList.toggle("is-active", b.dataset.width === state.terminalWidthMode);
  }
}

function syncPngScaleUI() {
  for (const b of el.pngScaleSeg.querySelectorAll(".mini-seg-btn")) {
    b.classList.toggle("is-active", parseInt(b.dataset.scale, 10) === state.pngScale);
  }
}

function syncViewModeUI() {
  el.shell.dataset.view = state.viewMode;
  el.viewModeSwitch.dataset.active = state.viewMode;
  for (const btn of el.viewModeSwitch.querySelectorAll(".segmented-btn")) {
    const active = btn.dataset.view === state.viewMode;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-selected", String(active));
  }
}

function updateTerminalCommandPreview() {
  if (!state.frame) return;
  const slug = slugify(state.sourceName);
  const cols = state.frame.cols;
  const rows = state.frame.rows;
  const useFit = state.terminalWidthMode === "fit" && cols > FIT_TERMINAL_COLS;
  const dimLabel = useFit ? `Fit ${FIT_TERMINAL_COLS}c` : `${cols}×${rows}`;

  if (state.terminalShell === "bash") {
    el.terminalCmdPreview.textContent = `echo 'H4sI...' | base64 -d | gunzip  # ${dimLabel} (${slug})`;
  } else if (state.terminalShell === "ps") {
    el.terminalCmdPreview.textContent = `[Console]::Write(...)  # PowerShell 1-liner (${dimLabel})`;
  } else {
    el.terminalCmdPreview.textContent = `cat ${slug}.txt  # Plain UTF-8 (${dimLabel})`;
  }

  // Show compact UHD zoom hint when Match UHD is active on wide canvases (> 140 cols)
  if (state.terminalWidthMode === "match" && cols > 140) {
    el.terminalUhdHint.textContent = `UHD ${cols}c · Ctrl+- in terminal`;
    el.terminalUhdHint.classList.remove("is-hidden");
  } else if (useFit) {
    el.terminalUhdHint.textContent = `Auto-fit ${FIT_TERMINAL_COLS}c`;
    el.terminalUhdHint.classList.remove("is-hidden");
  } else {
    el.terminalUhdHint.textContent = "";
    el.terminalUhdHint.classList.add("is-hidden");
  }
}

function getTerminalExportFrame() {
  if (!state.frame) return null;
  if (
    state.terminalWidthMode === "fit" &&
    state.frame.cols > FIT_TERMINAL_COLS &&
    state.sourcePixels
  ) {
    return generateAsciiFrame(state.sourcePixels, state.settings, {
      overrideColumns: FIT_TERMINAL_COLS,
    });
  }
  return state.frame;
}

/* ==================== Controls Binding ==================== */

function syncControlsFromState() {
  const s = state.settings;

  el.charsetSelect.value = s.charsetId;
  el.customCharsInput.value = s.customChars;
  el.customCharsWrap.classList.toggle("is-hidden", s.charsetId !== "custom");

  for (const [key, spec] of Object.entries(SLIDER_SPECS)) {
    const input = document.getElementById(`ctrl-${key}`);
    const out = document.getElementById(`val-${key}`);
    if (!input || !out) continue;
    const val = s[key] ?? DEFAULT_SETTINGS[key];
    input.value = val;
    out.textContent = spec.format(val);
    updateSliderFill(input);
  }

  for (const pill of el.columnsQuickPills.querySelectorAll(".quick-pill")) {
    pill.classList.toggle(
      "is-active",
      parseInt(pill.dataset.cols, 10) === Math.round(s.columns)
    );
  }

  for (const btn of el.ditherModeSeg.querySelectorAll(".seg-cell")) {
    btn.classList.toggle("is-active", btn.dataset.dither === s.ditherMode);
  }

  for (const chip of el.themeSwatches.querySelectorAll(".theme-chip")) {
    chip.classList.toggle("is-active", chip.dataset.themeId === s.themeId);
  }

  el.customColorsRow.classList.toggle("is-hidden", s.themeId !== "monochrome");
  el.ctrlCustomFg.value = s.customFg;
  el.ctrlCustomBg.value = s.customBg;
  el.ctrlInvert.checked = Boolean(s.invert);
  el.ctrlColorBoost.checked = Boolean(s.colorBoost);
}

function updateSliderFill(input) {
  const min = parseFloat(input.min);
  const max = parseFloat(input.max);
  const val = parseFloat(input.value);
  const pct = max > min ? ((val - min) / (max - min)) * 100 : 0;
  input.style.setProperty("--fill", `${pct.toFixed(1)}%`);
}

function bindControls() {
  // Collapsible rails
  el.toggleLeftBtn.addEventListener("click", () => {
    setRailCollapsed("left", !el.leftRail.classList.contains("is-collapsed"));
  });
  el.toggleRightBtn.addEventListener("click", () => {
    setRailCollapsed("right", !el.rightRail.classList.contains("is-collapsed"));
  });

  // View mode switch (Studio / Terminal)
  for (const btn of el.viewModeSwitch.querySelectorAll(".segmented-btn")) {
    btn.addEventListener("click", () => setViewMode(btn.dataset.view));
  }

  // Charset selector & custom ramp
  el.charsetSelect.addEventListener("change", (e) => {
    state.settings.charsetId = e.target.value;
    state.activePresetId = null;
    el.customCharsWrap.classList.toggle("is-hidden", e.target.value !== "custom");
    updateActivePresetHighlight();
    persistWorkspace();
    scheduleRender();
  });

  el.customCharsInput.addEventListener("input", (e) => {
    state.settings.customChars = e.target.value;
    state.activePresetId = null;
    updateActivePresetHighlight();
    persistWorkspace();
    scheduleRender();
  });

  // Dithering mode buttons
  for (const btn of el.ditherModeSeg.querySelectorAll(".seg-cell")) {
    btn.addEventListener("click", () => {
      state.settings.ditherMode = btn.dataset.dither;
      state.activePresetId = null;
      syncControlsFromState();
      updateActivePresetHighlight();
      persistWorkspace();
      scheduleRender();
    });
  }

  // Quick column resolution pills (100 / 240 / 480 / 720 / 1000 MAX)
  for (const pill of el.columnsQuickPills.querySelectorAll(".quick-pill")) {
    pill.addEventListener("click", () => {
      const cols = parseInt(pill.dataset.cols, 10);
      clearTimeout(state.scrubSettleTimer);
      state.scrubPreviewActive = false;
      state.settings.columns = cols;
      state.activePresetId = null;
      syncControlsFromState();
      updateActivePresetHighlight();
      persistWorkspace();
      renderNow();
      fitViewport();
    });
  }

  // Sliders (adaptive 60fps preview above 160 cols + instant full HD settle on change / 120ms debounce)
  for (const key of Object.keys(SLIDER_SPECS)) {
    const input = document.getElementById(`ctrl-${key}`);
    const out = document.getElementById(`val-${key}`);
    if (!input || !out) continue;

    input.addEventListener("input", () => {
      const val = parseFloat(input.value);
      state.settings[key] = val;
      state.activePresetId = null;
      out.textContent = SLIDER_SPECS[key].format(val);
      updateSliderFill(input);
      if (key === "columns") {
        for (const pill of el.columnsQuickPills.querySelectorAll(".quick-pill")) {
          pill.classList.toggle(
            "is-active",
            parseInt(pill.dataset.cols, 10) === Math.round(val)
          );
        }
      }
      updateActivePresetHighlight();
      persistWorkspace();

      if (state.settings.columns > SCRUB_THRESHOLD_COLS) {
        state.scrubPreviewActive = true;
        scheduleRender();
        clearTimeout(state.scrubSettleTimer);
        state.scrubSettleTimer = setTimeout(() => {
          state.scrubPreviewActive = false;
          renderNow();
        }, SCRUB_SETTLE_MS);
      } else {
        clearTimeout(state.scrubSettleTimer);
        state.scrubPreviewActive = false;
        scheduleRender();
      }
    });

    input.addEventListener("change", () => {
      clearTimeout(state.scrubSettleTimer);
      if (state.scrubPreviewActive) {
        state.scrubPreviewActive = false;
        renderNow();
      }
      persistWorkspace();
    });

    const row = input.closest(".slider-row");
    const resetSingle = () => {
      const def = parseFloat(row.dataset.default);
      clearTimeout(state.scrubSettleTimer);
      state.scrubPreviewActive = false;
      state.settings[key] = def;
      input.value = def;
      out.textContent = SLIDER_SPECS[key].format(def);
      updateSliderFill(input);
      persistWorkspace();
      renderNow();
    };
    input.addEventListener("dblclick", resetSingle);
    row.querySelector(".control-label")?.addEventListener("dblclick", resetSingle);
  }

  // Switches & custom colors
  el.ctrlInvert.addEventListener("change", (e) => {
    state.settings.invert = e.target.checked;
    state.activePresetId = null;
    updateActivePresetHighlight();
    persistWorkspace();
    scheduleRender();
  });

  el.ctrlColorBoost.addEventListener("change", (e) => {
    state.settings.colorBoost = e.target.checked;
    persistWorkspace();
    scheduleRender();
  });

  el.ctrlCustomFg.addEventListener("input", (e) => {
    state.settings.customFg = e.target.value;
    persistWorkspace();
    scheduleRender();
  });

  el.ctrlCustomBg.addEventListener("input", (e) => {
    state.settings.customBg = e.target.value;
    persistWorkspace();
    scheduleRender();
  });

  el.resetAllBtn.addEventListener("click", () => {
    applyPreset("portrait-pro", true, true);
    showToast("Reset to Portrait Pro defaults");
  });

  const resetInspectorSection = (keys, { shouldFit = false, toastMessage }) => {
    clearTimeout(state.scrubSettleTimer);
    state.scrubPreviewActive = false;
    for (const key of keys) {
      state.settings[key] = DEFAULT_SETTINGS[key];
    }
    state.activePresetId = null;
    syncControlsFromState();
    updateActivePresetHighlight();
    persistWorkspace.flush();
    if (state.sourcePixels) {
      renderNow();
      if (shouldFit) fitViewport();
    }
    showToast(toastMessage);
  };

  el.resetGlyphsBtn.addEventListener("click", () => {
    resetInspectorSection(
      ["charsetId", "customChars", "columns", "aspectRatio"],
      { shouldFit: true, toastMessage: "Reset glyph settings" }
    );
  });

  el.resetToneBtn.addEventListener("click", () => {
    resetInspectorSection(
      [
        "ditherMode",
        "ditherStrength",
        "detailBoost",
        "edgeStrength",
        "contrast",
        "brightness",
        "gamma",
        "saturation",
        "blackFloor",
        "invert",
      ],
      { shouldFit: false, toastMessage: "Reset tone & face settings" }
    );
  });

  el.resetColorBtn.addEventListener("click", () => {
    resetInspectorSection(
      ["themeId", "customFg", "customBg", "fontSize", "lineHeight", "colorBoost"],
      { shouldFit: true, toastMessage: "Reset color & typography" }
    );
  });

  // Topbar copy buttons
  el.copyPlainBtn.addEventListener("click", () => copyPlainText(el.copyPlainBtn));
  el.copyTerminalBtn.addEventListener("click", () => copyTerminalSnippet(el.copyTerminalBtn));

  // Terminal dock shell selector, width mode selector & copy
  for (const btn of el.terminalShellSeg.querySelectorAll(".mini-seg-btn")) {
    btn.addEventListener("click", () => {
      state.terminalShell = btn.dataset.shell;
      syncTerminalShellUI();
      updateTerminalCommandPreview();
      persistWorkspace();
    });
  }

  for (const btn of el.terminalWidthSeg.querySelectorAll(".mini-seg-btn")) {
    btn.addEventListener("click", () => {
      state.terminalWidthMode = btn.dataset.width;
      syncTerminalWidthUI();
      updateTerminalCommandPreview();
      persistWorkspace();
    });
  }

  el.terminalBarAnsBtn.addEventListener("click", () => {
    downloadAnsFile();
  });

  el.terminalBarCopyBtn.addEventListener("click", () => {
    copyTerminalSnippet(el.terminalBarCopyBtn);
  });

  // Export popover
  el.exportTriggerBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleExportPopover();
  });

  document.addEventListener("click", (e) => {
    if (
      el.exportPopover.classList.contains("is-open") &&
      !el.exportPopover.contains(e.target) &&
      e.target !== el.exportTriggerBtn
    ) {
      closeExportPopover();
    }
  });

  for (const btn of el.pngScaleSeg.querySelectorAll(".mini-seg-btn")) {
    btn.addEventListener("click", () => {
      state.pngScale = parseInt(btn.dataset.scale, 10);
      syncPngScaleUI();
      updatePngDimensionHint();
      persistWorkspace();
    });
  }

  el.exportFrameChk.addEventListener("change", updatePngDimensionHint);

  el.exportPngBtn.addEventListener("click", async () => {
    if (!state.frame) return;
    const blob = await exportFramePng(state.frame, state.settings, {
      scale: state.pngScale,
      transparentBg: el.exportTransparentChk.checked,
      terminalChrome: el.exportFrameChk.checked,
      title: slugify(state.sourceName),
      maxBacking: 16000,
    });
    if (blob) {
      triggerDownload(
        blob,
        `${slugify(state.sourceName)}-glyphlab-${state.pngScale}x.png`,
        "image/png"
      );
      showToast(`Exported ${state.pngScale}x PNG`);
    }
    closeExportPopover();
  });

  el.exportSvgBtn.addEventListener("click", () => {
    if (!state.frame) return;
    const svg = frameToSvg(state.frame, state.settings, {
      transparentBg: el.exportTransparentChk.checked,
      padding: 24,
      title: state.sourceName,
    });
    triggerDownload(
      svg,
      `${slugify(state.sourceName)}-glyphlab.svg`,
      "image/svg+xml;charset=utf-8"
    );
    showToast("Exported SVG vector");
    closeExportPopover();
  });

  el.exportBashBtn.addEventListener("click", async () => {
    const targetFrame = getTerminalExportFrame();
    if (!targetFrame) return;
    const cmd = await frameToBashCommand(targetFrame);
    await writeClipboard(cmd);
    const dims = `${targetFrame.cols}×${targetFrame.rows}`;
    const size = formatCmdSize(cmd);
    const suffix = targetFrame.cols > 140 ? " — Ctrl+- in terminal" : "";
    showToast(`Copied Bash / Zsh 1-line command (${dims} · ${size})${suffix}`);
    closeExportPopover();
  });

  el.exportPsBtn.addEventListener("click", async () => {
    const targetFrame = getTerminalExportFrame();
    if (!targetFrame) return;
    const cmd = await frameToPowerShellCommand(targetFrame);
    await writeClipboard(cmd);
    const dims = `${targetFrame.cols}×${targetFrame.rows}`;
    const size = formatCmdSize(cmd);
    const suffix = targetFrame.cols > 140 ? " — Ctrl+- in terminal" : "";
    showToast(`Copied PowerShell 1-line command (${dims} · ${size})${suffix}`);
    closeExportPopover();
  });

  el.exportAnsBtn.addEventListener("click", () => {
    downloadAnsFile();
    closeExportPopover();
  });

  el.exportTxtBtn.addEventListener("click", () => {
    if (!state.frame) return;
    triggerDownload(
      frameToPlainText(state.frame) + "\n",
      `${slugify(state.sourceName)}.txt`,
      "text/plain;charset=utf-8"
    );
    showToast("Downloaded plain ASCII .txt");
    closeExportPopover();
  });

  el.exportHtmlBtn.addEventListener("click", () => {
    if (!state.frame) return;
    triggerDownload(
      frameToHtml(state.frame, state.settings, state.sourceName),
      `${slugify(state.sourceName)}.html`,
      "text/html;charset=utf-8"
    );
    showToast("Downloaded colored HTML");
    closeExportPopover();
  });
}

function setRailCollapsed(side, collapsed) {
  const rail = side === "left" ? el.leftRail : el.rightRail;
  const btn = side === "left" ? el.toggleLeftBtn : el.toggleRightBtn;
  rail.classList.toggle("is-collapsed", collapsed);
  btn.setAttribute("aria-pressed", String(!collapsed));
  setTimeout(fitViewport, 230);
}

function setViewMode(mode) {
  state.viewMode = mode;
  syncViewModeUI();
  if (mode === "terminal") {
    el.exportFrameChk.checked = true;
  }
  persistWorkspace();
  renderNow();
  fitViewport();
}

function toggleExportPopover() {
  const open = !el.exportPopover.classList.contains("is-open");
  el.exportPopover.classList.toggle("is-open", open);
  el.exportPopover.setAttribute("aria-hidden", String(!open));
  el.exportTriggerBtn.setAttribute("aria-expanded", String(open));
}

function closeExportPopover() {
  el.exportPopover.classList.remove("is-open");
  el.exportPopover.setAttribute("aria-hidden", "true");
  el.exportTriggerBtn.setAttribute("aria-expanded", "false");
}

/* ==================== Clipboard Helpers ==================== */

async function writeClipboard(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  document.execCommand("copy");
  ta.remove();
  return true;
}

async function copyPlainText(btn) {
  if (!state.frame) return;
  await writeClipboard(frameToPlainText(state.frame));
  flashCopiedButton(btn, "Copied");
  showToast("Copied plain ASCII to clipboard");
}

function formatCmdSize(str) {
  const bytes = new TextEncoder().encode(str).length;
  if (bytes < 1024) return `${bytes} B`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function downloadAnsFile() {
  const targetFrame = getTerminalExportFrame();
  if (!targetFrame) return;
  const ans = exportAnsWithRunner(targetFrame, {
    filename: slugify(state.sourceName),
  });
  triggerDownload(ans.content, ans.filename, "text/plain;charset=utf-8");
  const size = ans.bytes < 1024 ? `${ans.bytes} B` : `${Math.max(1, Math.round(ans.bytes / 1024))} KB`;
  showToast(`Saved ${ans.filename} (${size}) — Get-Content -Raw ${ans.filename}`, 3200);
}

async function copyTerminalSnippet(btn) {
  const targetFrame = getTerminalExportFrame();
  if (!targetFrame) return;

  let text = "";
  let msg = "";
  const dims = `${targetFrame.cols}×${targetFrame.rows}`;
  const isWide = targetFrame.cols > 140;

  if (state.terminalShell === "ps") {
    text = await frameToPowerShellCommand(targetFrame);
    const size = formatCmdSize(text);
    msg = isWide
      ? `Copied PowerShell 1-line command (${dims} · ${size}) — Ctrl+- in terminal`
      : `Copied PowerShell 1-line command (${dims} · ${size}) — paste & press Enter`;
  } else if (state.terminalShell === "plain") {
    text = frameToPlainText(targetFrame);
    msg = `Copied plain ASCII text (${dims})`;
  } else {
    text = await frameToBashCommand(targetFrame);
    const size = formatCmdSize(text);
    msg = isWide
      ? `Copied Bash / Zsh 1-line command (${dims} · ${size}) — Ctrl+- in terminal`
      : `Copied Bash / Zsh 1-line command (${dims} · ${size}) — paste & press Enter`;
  }

  await writeClipboard(text);
  flashCopiedButton(btn, "Copied");
  showToast(msg);
}

function flashCopiedButton(btn, copiedText) {
  const label = btn.querySelector(".btn-label") || btn;
  if (!btn.dataset.origLabel) btn.dataset.origLabel = label.textContent;
  label.textContent = copiedText;
  btn.classList.add("is-copied");
  clearTimeout(btn._copyTimer);
  btn._copyTimer = setTimeout(() => {
    label.textContent = btn.dataset.origLabel;
    btn.classList.remove("is-copied");
  }, 1400);
}

/* ==================== Direct-Manipulation Viewport (Pan, Zoom, Compare, Peek) ==================== */

function positionArtboardLabel() {
  if (!el.artboardLabelRow) return;
  const artW = (el.artboard.offsetWidth || state.artLayout.cssW) * state.zoom;
  const labelY = state.panY - 24;
  el.artboardLabelRow.style.transform = `translate3d(${state.panX.toFixed(1)}px, ${labelY.toFixed(1)}px, 0)`;
  el.artboardLabelRow.style.width = `${Math.max(148, artW).toFixed(1)}px`;
}

function applyStageTransform() {
  el.stageTransform.style.transform = `translate3d(${state.panX.toFixed(1)}px, ${state.panY.toFixed(1)}px, 0) scale(${state.zoom.toFixed(4)})`;
  el.hudZoomReset.textContent = `${Math.round(state.zoom * 100)}%`;
  positionArtboardLabel();
}

function fitViewport() {
  const rect = el.stage.getBoundingClientRect();
  if (rect.width < 10 || rect.height < 10) return;

  const boardW = el.artboard.offsetWidth || state.artLayout.cssW;
  const boardH = el.artboard.offsetHeight || state.artLayout.cssH;

  const padX = 48;
  const padTop = 44; // room for zoom-independent Figma frame label
  const padBottom = state.viewMode === "terminal" ? 116 : 74; // room for dock + HUD
  const availW = Math.max(120, rect.width - padX * 2);
  const availH = Math.max(120, rect.height - padTop - padBottom);

  state.zoom = Math.min(1.35, Math.max(0.03, Math.min(availW / boardW, availH / boardH)));
  state.panX = (rect.width - boardW * state.zoom) / 2;
  state.panY = padTop + (availH - boardH * state.zoom) / 2;
  applyStageTransform();
}

function zoomAroundPoint(factor, clientX, clientY) {
  const rect = el.stage.getBoundingClientRect();
  const px = (clientX ?? rect.left + rect.width / 2) - rect.left;
  const py = (clientY ?? rect.top + rect.height / 2) - rect.top;

  const prevZoom = state.zoom;
  const nextZoom = Math.min(8.0, Math.max(0.03, prevZoom * factor));
  const ratio = nextZoom / prevZoom;

  state.panX = px - (px - state.panX) * ratio;
  state.panY = py - (py - state.panY) * ratio;
  state.zoom = nextZoom;
  applyStageTransform();
}

function bindViewportGestures() {
  // Direct 1:1 pointer pan with pointer capture
  let panning = false;
  let startX = 0;
  let startY = 0;
  let basePanX = 0;
  let basePanY = 0;

  el.stage.addEventListener("pointerdown", (e) => {
    if (
      e.target.closest(".stage-hud") ||
      e.target.closest(".stage-bottom-chrome") ||
      e.target.closest(".terminal-dock") ||
      e.target.closest(".compare-divider")
    ) {
      return;
    }
    if (e.button !== 0 && e.button !== 1) return;
    panning = true;
    startX = e.clientX;
    startY = e.clientY;
    basePanX = state.panX;
    basePanY = state.panY;
    el.stage.classList.add("is-panning");
    el.stage.setPointerCapture(e.pointerId);
  });

  el.stage.addEventListener("pointermove", (e) => {
    if (!panning) return;
    state.panX = basePanX + (e.clientX - startX);
    state.panY = basePanY + (e.clientY - startY);
    applyStageTransform();
  });

  const endPan = () => {
    if (!panning) return;
    panning = false;
    el.stage.classList.remove("is-panning");
  };
  el.stage.addEventListener("pointerup", endPan);
  el.stage.addEventListener("pointercancel", endPan);

  // Wheel zoom around cursor (or trackpad pinch)
  el.stage.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const delta = -e.deltaY;
      const factor = delta > 0 ? 1.09 : 1 / 1.09;
      zoomAroundPoint(factor, e.clientX, e.clientY);
    },
    { passive: false }
  );

  // Draggable before/after comparison handle (clip-path)
  let draggingCompare = false;
  el.compareDivider.addEventListener("pointerdown", (e) => {
    e.stopPropagation();
    draggingCompare = true;
    el.compareDivider.setPointerCapture(e.pointerId);
  });
  el.compareDivider.addEventListener("pointermove", (e) => {
    if (!draggingCompare) return;
    const rect = el.canvasStack.getBoundingClientRect();
    const ratio = (e.clientX - rect.left) / Math.max(1, rect.width);
    state.compareRatio = Math.min(0.98, Math.max(0.02, ratio));
    updateCompareClip();
  });
  const endCompare = () => {
    draggingCompare = false;
  };
  el.compareDivider.addEventListener("pointerup", endCompare);
  el.compareDivider.addEventListener("pointercancel", endCompare);

  // HUD buttons
  el.hudZoomIn.addEventListener("click", () => zoomAroundPoint(1.2));
  el.hudZoomOut.addEventListener("click", () => zoomAroundPoint(1 / 1.2));
  el.hudZoomReset.addEventListener("click", () => {
    state.zoom = 1;
    const rect = el.stage.getBoundingClientRect();
    const boardW = el.artboard.offsetWidth || state.artLayout.cssW;
    const boardH = el.artboard.offsetHeight || state.artLayout.cssH;
    state.panX = (rect.width - boardW) / 2;
    state.panY = (rect.height - boardH) / 2;
    applyStageTransform();
  });
  el.hudFitBtn.addEventListener("click", fitViewport);

  el.hudCompareBtn.addEventListener("click", toggleCompare);

  // Hold-to-peek on HUD button
  el.hudPeekBtn.addEventListener("pointerdown", () => setPeeking(true));
  const stopPeek = () => setPeeking(false);
  el.hudPeekBtn.addEventListener("pointerup", stopPeek);
  el.hudPeekBtn.addEventListener("pointerleave", stopPeek);
  el.hudPeekBtn.addEventListener("pointercancel", stopPeek);

  window.addEventListener("resize", () => fitViewport());
}

function toggleCompare() {
  state.isComparing = !state.isComparing;
  el.canvasStack.classList.toggle("is-comparing", state.isComparing);
  el.hudCompareBtn.setAttribute("aria-pressed", String(state.isComparing));
  updateCompareClip();
}

function updateCompareClip() {
  if (!state.isComparing) {
    el.originalCanvas.style.clipPath = state.isPeeking ? "inset(0 0 0 0)" : "inset(0 100% 0 0)";
    return;
  }
  const pct = (state.compareRatio * 100).toFixed(2);
  const rightInset = (100 - state.compareRatio * 100).toFixed(2);
  el.originalCanvas.style.clipPath = `inset(0 ${rightInset}% 0 0)`;
  el.compareDivider.style.left = `${pct}%`;
}

function setPeeking(active) {
  if (state.isPeeking === active) return;
  state.isPeeking = active;
  el.canvasStack.classList.toggle("is-peeking", active);
  el.hudPeekBtn.classList.toggle("is-active", active);
  el.peekPill.classList.toggle("is-visible", active);
  updateCompareClip();
}

/* ==================== File Upload, Drag & Drop, Ctrl+V Paste ==================== */

function bindFileAndPaste() {
  const openPicker = () => el.fileInput.click();
  el.uploadTriggerBtn.addEventListener("click", openPicker);
  el.dropCard.addEventListener("click", openPicker);
  el.dropCard.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openPicker();
    }
  });

  el.fileInput.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (file) loadMediaFile(file);
    el.fileInput.value = "";
  });

  // Full-window drag-and-drop
  let dragDepth = 0;
  window.addEventListener("dragenter", (e) => {
    e.preventDefault();
    dragDepth++;
    el.dropOverlay.classList.add("is-visible");
    el.dropOverlay.setAttribute("aria-hidden", "false");
  });
  window.addEventListener("dragover", (e) => {
    e.preventDefault();
  });
  window.addEventListener("dragleave", (e) => {
    e.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) {
      el.dropOverlay.classList.remove("is-visible");
      el.dropOverlay.setAttribute("aria-hidden", "true");
    }
  });
  window.addEventListener("drop", (e) => {
    e.preventDefault();
    dragDepth = 0;
    el.dropOverlay.classList.remove("is-visible");
    el.dropOverlay.setAttribute("aria-hidden", "true");
    const file = e.dataTransfer?.files?.[0];
    if (file) loadMediaFile(file);
  });

  // Clipboard image paste (Ctrl+V / Cmd+V)
  window.addEventListener("paste", (e) => {
    if (isTypingTarget(e.target)) return;
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.kind === "file") {
        const file = item.getAsFile();
        if (
          file &&
          ((file.type || "").startsWith("image/") ||
            isHeicByNameOrType(file) ||
            isVideoFile(file))
        ) {
          e.preventDefault();
          loadMediaFile(file);
          return;
        }
      }
    }
  });
}

/* ==================== Keyboard Shortcuts (Instant — zero animation) ==================== */

function bindKeyboardShortcuts() {
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeExportPopover();
      if (!el.savePresetForm.classList.contains("is-hidden")) {
        el.savePresetForm.classList.add("is-hidden");
        el.savePresetBtn.setAttribute("aria-expanded", "false");
      }
      return;
    }
    if (isTypingTarget(e.target)) return;

    if (e.code === "Space") {
      e.preventDefault();
      setPeeking(true);
    } else if (e.key === "0") {
      e.preventDefault();
      fitViewport();
    } else if (e.key === "=" || e.key === "+") {
      e.preventDefault();
      zoomAroundPoint(1.2);
    } else if (e.key === "-") {
      e.preventDefault();
      zoomAroundPoint(1 / 1.2);
    } else if (e.key === "s" || e.key === "S") {
      e.preventDefault();
      toggleCompare();
    } else if (e.key === "[") {
      e.preventDefault();
      setRailCollapsed("left", !el.leftRail.classList.contains("is-collapsed"));
    } else if (e.key === "]") {
      e.preventDefault();
      setRailCollapsed("right", !el.rightRail.classList.contains("is-collapsed"));
    } else if ((e.key === "c" || e.key === "C") && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      copyPlainText(el.copyPlainBtn);
    }
  });

  window.addEventListener("keyup", (e) => {
    if (e.code === "Space") {
      setPeeking(false);
    }
  });
}

function isTypingTarget(target) {
  if (!target) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

/* ==================== Toast & Utilities ==================== */

function showToast(message, durationMs = 2000) {
  el.toastRegion.innerHTML = "";
  const node = document.createElement("div");
  node.className = "toast";
  node.textContent = message;
  el.toastRegion.appendChild(node);

  requestAnimationFrame(() => node.classList.add("is-shown"));
  setTimeout(() => {
    node.classList.remove("is-shown");
    setTimeout(() => node.remove(), 260);
  }, durationMs);
}

function slugify(str) {
  return (
    (str || "glyphlab")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "glyphlab"
  );
}

init();

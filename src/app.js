// GlyphLab Studio Controller — direct manipulation viewport, live ASCII rendering,
// drag-drop / Ctrl+V paste, split comparison curtain, and Terminal/PNG exports.

import { COLOR_THEMES, DEFAULT_SETTINGS, PRESETS } from "./presets.js";
import {
  clearRampCalibrationCache,
  extractSourcePixels,
  generateAsciiFrame,
  renderFrameToCanvas,
} from "./engine.js";
import { SAMPLES } from "./samples.js";
import {
  exportFramePng,
  frameToAnsi,
  frameToBashCommand,
  frameToHtml,
  frameToPlainText,
  frameToPowerShellCommand,
  triggerDownload,
} from "./exporters.js";

const isWindowsPlatform =
  typeof navigator !== "undefined" &&
  (/Win/i.test(navigator.platform || "") || /Windows/i.test(navigator.userAgent || ""));

const state = {
  settings: { ...DEFAULT_SETTINGS },
  viewMode: "studio", // "studio" | "terminal"
  terminalShell: isWindowsPlatform ? "ps" : "bash", // auto-detect OS shell
  pngScale: 2,
  sourceName: "Studio Portrait",
  sourceId: "portrait",
  activePresetId: "portrait-pro",
  sourceCanvas: null,
  sourcePixels: null,
  frame: null,
  artLayout: { cssW: 800, cssH: 600 },
  // Viewport transform (direct 1:1 pan & zoom)
  zoom: 1,
  panX: 0,
  panY: 0,
  // Interactive overlays
  isComparing: false,
  compareRatio: 0.5,
  isPeeking: false,
  renderQueued: false,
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
  exportBashBtn: document.getElementById("export-bash-btn"),
  exportPsBtn: document.getElementById("export-ps-btn"),
  exportAnsBtn: document.getElementById("export-ans-btn"),
  exportTxtBtn: document.getElementById("export-txt-btn"),
  exportHtmlBtn: document.getElementById("export-html-btn"),
  uploadTriggerBtn: document.getElementById("upload-trigger-btn"),
  dropCard: document.getElementById("drop-card"),
  fileInput: document.getElementById("file-input"),
  sourceThumb: document.getElementById("source-thumb"),
  sourceFilename: document.getElementById("source-filename"),
  sourceDims: document.getElementById("source-dims"),
  sampleGrid: document.getElementById("sample-grid"),
  presetList: document.getElementById("preset-list"),
  resetAllBtn: document.getElementById("reset-all-btn"),
  stage: document.getElementById("stage"),
  stageTransform: document.getElementById("stage-transform"),
  artboardLabel: document.getElementById("artboard-label"),
  artboardDims: document.getElementById("artboard-dims"),
  artboard: document.getElementById("artboard"),
  terminalTitle: document.getElementById("terminal-title"),
  terminalCmdPreview: document.getElementById("terminal-cmd-preview"),
  terminalShellSeg: document.getElementById("terminal-shell-seg"),
  terminalBarCopyBtn: document.getElementById("terminal-bar-copy-btn"),
  canvasStack: document.getElementById("canvas-stack"),
  asciiCanvas: document.getElementById("ascii-canvas"),
  originalCanvas: document.getElementById("original-canvas"),
  compareDivider: document.getElementById("compare-divider"),
  peekPill: document.getElementById("peek-pill"),
  hudPeekBtn: document.getElementById("hud-peek-btn"),
  hudCompareBtn: document.getElementById("hud-compare-btn"),
  hudZoomOut: document.getElementById("hud-zoom-out"),
  hudZoomIn: document.getElementById("hud-zoom-in"),
  hudZoomReset: document.getElementById("hud-zoom-reset"),
  hudFitBtn: document.getElementById("hud-fit-btn"),
  renderTime: document.getElementById("render-time"),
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
  contrast: { format: (v) => (v > 0 ? `+${Math.round(v)}` : `${Math.round(v)}`) },
  brightness: { format: (v) => (v > 0 ? `+${Math.round(v)}` : `${Math.round(v)}`) },
  gamma: { format: (v) => Number(v).toFixed(2) },
  saturation: { format: (v) => `${Math.round(v)}%` },
  blackFloor: { format: (v) => `${Math.round(v)}%` },
  fontSize: { format: (v) => `${Number(v).toFixed(1)} px` },
  lineHeight: { format: (v) => Number(v).toFixed(2) },
};

const sampleCanvases = new Map();

function init() {
  buildSampleGallery();
  buildPresetList();
  buildThemeSwatches();
  bindControls();
  bindViewportGestures();
  bindFileAndPaste();
  bindKeyboardShortcuts();

  // Default to responsive rail state on narrow screens
  if (window.innerWidth <= 1080) {
    setRailCollapsed("left", true);
    setRailCollapsed("right", true);
  }

  // Sync initial shell selector highlight to detected OS (PowerShell on Windows, Bash/Zsh on macOS/Linux)
  syncTerminalShellUI();

  // Load default Portrait Pro preset + Studio Portrait sample
  applyPreset("portrait-pro", false);
  loadSample("portrait", true);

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

/* ==================== Sample Gallery & Image Loading ==================== */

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

function loadSample(sampleId, shouldFit = false) {
  const sample = SAMPLES.find((s) => s.id === sampleId);
  const canvas = sampleCanvases.get(sampleId);
  if (!sample || !canvas) return;

  state.sourceId = sampleId;
  setSourceMedia(canvas, sample.name, shouldFit);

  for (const node of el.sampleGrid.querySelectorAll(".sample-card")) {
    node.classList.toggle("is-active", node.dataset.sampleId === sampleId);
  }
}

function setSourceMedia(source, name, shouldFit = true) {
  state.sourceCanvas = source;
  state.sourceName = name;
  state.sourcePixels = extractSourcePixels(source, 2048);

  // Update left rail thumbnail
  const tCtx = el.sourceThumb.getContext("2d");
  tCtx.clearRect(0, 0, 64, 64);
  const sw = source.naturalWidth || source.width;
  const sh = source.naturalHeight || source.height;
  const coverScale = Math.max(64 / sw, 64 / sh);
  const dw = sw * coverScale;
  const dh = sh * coverScale;
  tCtx.drawImage(source, (64 - dw) / 2, (64 - dh) / 2, dw, dh);

  el.sourceFilename.textContent = name;
  el.sourceDims.textContent = `${state.sourcePixels.naturalWidth} × ${state.sourcePixels.naturalHeight} px`;
  el.docName.textContent = name;
  el.artboardLabel.textContent = name;

  renderNow();
  if (shouldFit) fitViewport();
}

let heicDecoderPromise = null;

function isHeicByNameOrType(file) {
  const type = (file.type || "").toLowerCase();
  const name = (file.name || "").toLowerCase();
  return (
    type === "image/heic" ||
    type === "image/heif" ||
    type === "image/heic-sequence" ||
    type === "image/heif-sequence" ||
    /\.(heic|heif)$/i.test(name)
  );
}

async function hasHeicMagicBytes(file) {
  try {
    const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
    if (head.length < 12) return false;
    const ftyp = String.fromCharCode(head[4], head[5], head[6], head[7]);
    if (ftyp !== "ftyp") return false;
    const brand = String.fromCharCode(head[8], head[9], head[10], head[11]).toLowerCase();
    return ["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1"].includes(brand);
  } catch {
    return false;
  }
}

function decodeBlobToImage(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err);
    };
    img.src = url;
  });
}

async function loadHeicDecoder() {
  if (!heicDecoderPromise) {
    heicDecoderPromise = import("https://cdn.jsdelivr.net/npm/heic-to@1/+esm").catch((err) => {
      heicDecoderPromise = null;
      throw err;
    });
  }
  return heicDecoderPromise;
}

async function loadImageFile(file) {
  if (!file) return;
  const heicDetected = isHeicByNameOrType(file) || (await hasHeicMagicBytes(file));
  const isStandardImage = (file.type || "").startsWith("image/");

  if (!isStandardImage && !heicDetected) {
    showToast("Unsupported file — drop PNG, JPG, WebP, GIF, or HEIC");
    return;
  }

  const cleanName = (file.name || "Pasted image").replace(/\.[^.]+$/, "");

  const applyDecodedImage = (img) => {
    state.sourceId = null;
    for (const node of el.sampleGrid.querySelectorAll(".sample-card")) {
      node.classList.remove("is-active");
    }
    setSourceMedia(img, cleanName, true);
    showToast(`Loaded "${cleanName}"`);
  };

  if (heicDetected) {
    // Try native browser HEIC decode first (e.g. Safari on macOS/iOS)
    try {
      const nativeImg = await decodeBlobToImage(file);
      applyDecodedImage(nativeImg);
      return;
    } catch {
      // Fall through to client-side libheif WASM decoder (Chrome/Edge/Firefox)
    }

    showToast("Decoding HEIC image…", 10000);
    try {
      const { heicTo } = await loadHeicDecoder();
      const converted = await heicTo({
        blob: file,
        type: "image/jpeg",
        quality: 0.94,
      });
      const decodedImg = await decodeBlobToImage(converted);
      applyDecodedImage(decodedImg);
    } catch (err) {
      console.error("HEIC decode failed:", err);
      showToast("Could not decode HEIC file");
    }
    return;
  }

  try {
    const img = await decodeBlobToImage(file);
    applyDecodedImage(img);
  } catch {
    showToast("Could not decode image");
  }
}

/* ==================== Presets & Themes ==================== */

function buildPresetList() {
  el.presetList.innerHTML = "";
  for (const preset of PRESETS) {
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
      applyPreset(preset.id, true);
      showToast(`Applied ${preset.name}`);
    });
    el.presetList.appendChild(btn);
  }
}

function applyPreset(presetId, triggerRender = true) {
  const preset = PRESETS.find((p) => p.id === presetId);
  if (!preset) return;
  state.activePresetId = presetId;
  Object.assign(state.settings, preset.patch);
  syncControlsFromState();
  updateActivePresetHighlight();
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

  const frame = generateAsciiFrame(state.sourcePixels, state.settings);
  state.frame = frame;

  const padding = state.viewMode === "terminal" ? 20 : 24;
  const layout = renderFrameToCanvas(el.asciiCanvas, frame, state.settings, {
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
}

function updatePngDimensionHint() {
  if (!state.artLayout) return;
  const maxDim = 12000;
  const rawW = state.artLayout.cssW + 8; // export padding delta
  const rawH = state.artLayout.cssH + 8 + (el.exportFrameChk.checked ? 62 : 0);
  const effScale = Math.min(state.pngScale, maxDim / Math.max(1, rawW, rawH));
  const outW = Math.round(rawW * effScale);
  const outH = Math.round(rawH * effScale);
  el.pngSizeHint.textContent = `${outW.toLocaleString()} × ${outH.toLocaleString()} px`;
}

function drawAlignedOriginalCanvas(layout, bgColor) {
  const scale = Math.min(2, window.devicePixelRatio || 1);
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

function updateTerminalCommandPreview() {
  if (!state.frame) return;
  const slug = slugify(state.sourceName);
  if (state.terminalShell === "bash") {
    el.terminalCmdPreview.textContent = `echo 'H4sI...' | base64 -d | gunzip  # ${state.frame.cols}×${state.frame.rows} TrueColor (${slug})`;
  } else if (state.terminalShell === "ps") {
    el.terminalCmdPreview.textContent = `[Console]::OutputEncoding=...FromBase64String('H4sI...')  # PowerShell 1-liner (${state.frame.cols}×${state.frame.rows})`;
  } else {
    el.terminalCmdPreview.textContent = `cat ${slug}.txt  # Plain UTF-8 (${state.frame.cols}×${state.frame.rows})`;
  }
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
    input.value = s[key];
    out.textContent = spec.format(s[key]);
    updateSliderFill(input);
  }

  for (const pill of el.columnsQuickPills.querySelectorAll(".quick-pill")) {
    pill.classList.toggle("is-active", parseInt(pill.dataset.cols, 10) === Math.round(s.columns));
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
  el.ctrlInvert.checked = s.invert;
  el.ctrlColorBoost.checked = s.colorBoost;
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
    scheduleRender();
  });

  el.customCharsInput.addEventListener("input", (e) => {
    state.settings.customChars = e.target.value;
    state.activePresetId = null;
    updateActivePresetHighlight();
    scheduleRender();
  });

  // Dithering mode buttons
  for (const btn of el.ditherModeSeg.querySelectorAll(".seg-cell")) {
    btn.addEventListener("click", () => {
      state.settings.ditherMode = btn.dataset.dither;
      state.activePresetId = null;
      syncControlsFromState();
      updateActivePresetHighlight();
      scheduleRender();
    });
  }

  // Quick column resolution pills (80 / 140 / 240 / 360 / 480 HD)
  for (const pill of el.columnsQuickPills.querySelectorAll(".quick-pill")) {
    pill.addEventListener("click", () => {
      const cols = parseInt(pill.dataset.cols, 10);
      state.settings.columns = cols;
      state.activePresetId = null;
      syncControlsFromState();
      updateActivePresetHighlight();
      renderNow();
      fitViewport();
    });
  }

  // Sliders (live 60fps updates + double-click to reset single parameter)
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
          pill.classList.toggle("is-active", parseInt(pill.dataset.cols, 10) === Math.round(val));
        }
      }
      updateActivePresetHighlight();
      scheduleRender();
    });

    const row = input.closest(".slider-row");
    const resetSingle = () => {
      const def = parseFloat(row.dataset.default);
      state.settings[key] = def;
      input.value = def;
      out.textContent = SLIDER_SPECS[key].format(def);
      updateSliderFill(input);
      scheduleRender();
    };
    input.addEventListener("dblclick", resetSingle);
    row.querySelector(".control-label")?.addEventListener("dblclick", resetSingle);
  }

  // Switches & custom colors
  el.ctrlInvert.addEventListener("change", (e) => {
    state.settings.invert = e.target.checked;
    state.activePresetId = null;
    updateActivePresetHighlight();
    scheduleRender();
  });

  el.ctrlColorBoost.addEventListener("change", (e) => {
    state.settings.colorBoost = e.target.checked;
    scheduleRender();
  });

  el.ctrlCustomFg.addEventListener("input", (e) => {
    state.settings.customFg = e.target.value;
    scheduleRender();
  });

  el.ctrlCustomBg.addEventListener("input", (e) => {
    state.settings.customBg = e.target.value;
    scheduleRender();
  });

  el.resetAllBtn.addEventListener("click", () => {
    applyPreset("portrait-pro", true);
    showToast("Reset to Portrait Pro defaults");
  });

  // Topbar copy buttons
  el.copyPlainBtn.addEventListener("click", () => copyPlainText(el.copyPlainBtn));
  el.copyTerminalBtn.addEventListener("click", () => copyTerminalSnippet(el.copyTerminalBtn));

  // Terminal footer shell selector & copy
  for (const btn of el.terminalShellSeg.querySelectorAll(".mini-seg-btn")) {
    btn.addEventListener("click", () => {
      state.terminalShell = btn.dataset.shell;
      syncTerminalShellUI();
      updateTerminalCommandPreview();
    });
  }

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
      for (const b of el.pngScaleSeg.querySelectorAll(".mini-seg-btn")) {
        b.classList.toggle("is-active", b === btn);
      }
      updatePngDimensionHint();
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
    });
    if (blob) {
      triggerDownload(blob, `${slugify(state.sourceName)}-glyphlab-${state.pngScale}x.png`, "image/png");
      showToast(`Exported ${state.pngScale}x PNG`);
    }
    closeExportPopover();
  });

  el.exportBashBtn.addEventListener("click", async () => {
    if (!state.frame) return;
    await writeClipboard(await frameToBashCommand(state.frame));
    showToast("Copied Bash / Zsh 1-line TrueColor command");
    closeExportPopover();
  });

  el.exportPsBtn.addEventListener("click", async () => {
    if (!state.frame) return;
    await writeClipboard(await frameToPowerShellCommand(state.frame));
    showToast("Copied PowerShell 1-line TrueColor command");
    closeExportPopover();
  });

  el.exportAnsBtn.addEventListener("click", () => {
    if (!state.frame) return;
    triggerDownload(
      frameToAnsi(state.frame, "\x1b") + "\n",
      `${slugify(state.sourceName)}.ans`,
      "text/plain;charset=utf-8"
    );
    showToast("Downloaded raw 24-bit .ans file");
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
  el.shell.dataset.view = mode;
  el.viewModeSwitch.dataset.active = mode;
  for (const btn of el.viewModeSwitch.querySelectorAll(".segmented-btn")) {
    const active = btn.dataset.view === mode;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-selected", String(active));
  }
  if (mode === "terminal") {
    el.exportFrameChk.checked = true;
  }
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

async function copyTerminalSnippet(btn) {
  if (!state.frame) return;
  let text = "";
  let msg = "";
  if (state.terminalShell === "ps") {
    text = await frameToPowerShellCommand(state.frame);
    msg = "Copied PowerShell 1-line TrueColor command — paste & press Enter";
  } else if (state.terminalShell === "plain") {
    text = frameToPlainText(state.frame);
    msg = "Copied plain ASCII text";
  } else {
    text = await frameToBashCommand(state.frame);
    msg = "Copied Bash / Zsh 1-line TrueColor command — paste & press Enter";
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

function applyStageTransform() {
  el.stageTransform.style.transform = `translate3d(${state.panX.toFixed(1)}px, ${state.panY.toFixed(1)}px, 0) scale(${state.zoom.toFixed(4)})`;
  el.hudZoomReset.textContent = `${Math.round(state.zoom * 100)}%`;
}

function fitViewport() {
  const rect = el.stage.getBoundingClientRect();
  if (rect.width < 10 || rect.height < 10) return;

  const boardW = el.artboard.offsetWidth || state.artLayout.cssW;
  const boardH = (el.artboard.offsetHeight || state.artLayout.cssH) + 28; // include Figma frame label

  const padX = 56;
  const padY = 94;
  const availW = Math.max(120, rect.width - padX * 2);
  const availH = Math.max(120, rect.height - padY * 2);

  state.zoom = Math.min(1.35, Math.max(0.06, Math.min(availW / boardW, availH / boardH)));
  state.panX = (rect.width - boardW * state.zoom) / 2;
  state.panY = (rect.height - boardH * state.zoom) / 2 - 14;
  applyStageTransform();
}

function zoomAroundPoint(factor, clientX, clientY) {
  const rect = el.stage.getBoundingClientRect();
  const px = (clientX ?? rect.left + rect.width / 2) - rect.left;
  const py = (clientY ?? rect.top + rect.height / 2) - rect.top;

  const prevZoom = state.zoom;
  const nextZoom = Math.min(6.0, Math.max(0.06, prevZoom * factor));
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
    if (e.target.closest(".stage-hud") || e.target.closest(".compare-divider") || e.target.closest(".terminal-footer")) {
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
    const boardH = (el.artboard.offsetHeight || state.artLayout.cssH) + 28;
    state.panX = (rect.width - boardW) / 2;
    state.panY = (rect.height - boardH) / 2 - 10;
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
    if (file) loadImageFile(file);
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
    if (file) loadImageFile(file);
  });

  // Clipboard image paste (Ctrl+V / Cmd+V)
  window.addEventListener("paste", (e) => {
    if (isTypingTarget(e.target)) return;
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.kind === "file") {
        const file = item.getAsFile();
        if (file && ((file.type || "").startsWith("image/") || isHeicByNameOrType(file))) {
          e.preventDefault();
          loadImageFile(file);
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
  return (str || "glyphlab")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "glyphlab";
}

init();

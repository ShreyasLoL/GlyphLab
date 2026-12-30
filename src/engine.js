// Pure high-precision image-to-ASCII engine
// Features: area-averaged box downsampling, unsharp mask face clarity,
// Atkinson / Floyd-Steinberg / Bayer 4x4 dithering, Half-Block 2x,
// Braille 2x4 dot-matrix, and directional Sobel edge strokes.

import { CHARSETS, COLOR_THEMES } from "./presets.js";

const BAYER_4X4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];

const BRAILLE_BITS = [
  [0x01, 0x08], // row 0: (0,0)->0x01, (1,0)->0x08
  [0x02, 0x10], // row 1: (0,1)->0x02, (1,1)->0x10
  [0x04, 0x20], // row 2: (0,2)->0x04, (1,2)->0x20
  [0x40, 0x80], // row 3: (0,3)->0x40, (1,3)->0x80
];

const ALPHA_CUTOFF = 0.08;
const MAX_ROWS = 800;
const MIN_ROWS = 1;
const MAX_COLS = 1000;
const MIN_COLS = 1;

// Cache of optically sorted character ramps measured against active monospace font
// Values: { chars: string[], weights: Float32Array | null }
const calibratedRampCache = new Map();

// Cache of precomputed 2x3 (6-region) ink vectors for all 95 printable ASCII glyphs
const shapeMatchCache = new Map();

// Directional half/quadrant blocks that look jagged if chosen over isotropic shades at equal weight
const DIRECTIONAL_BLOCK_CHARS = new Set(["▀", "▄", "▌", "▐", "▛", "▜", "▙", "▟"]);

/**
 * Measures each character's actual rendered pixel ink coverage in JetBrains Mono
 * and returns `{ chars, weights }` sorted strictly monotonically from lightest ink (' ')
 * to heaviest ink.
 * For `unicodeMax`, filters out any glyph whose rendered advance differs by >15% from 'M'
 * and exposes normalized [0..1] optical ink weights so quantization/dithering maps
 * linearly across 0..100% brightness without a highlight cliff.
 */
function getCalibratedRampData(rampId, rawChars, fontFamily = '"JetBrains Mono", Consolas, monospace') {
  if (
    rampId === "custom" ||
    rampId === "blocks" ||
    rampId === "binary" ||
    rampId === "geometric" ||
    typeof document === "undefined"
  ) {
    return { chars: Array.from(rawChars), weights: null };
  }
  const cacheKey = `${rampId}:${rawChars}:${fontFamily}`;
  if (calibratedRampCache.has(cacheKey)) {
    return calibratedRampCache.get(cacheKey);
  }

  const chars = Array.from(new Set(Array.from(rawChars)));
  const cellW = 24;
  const cellH = 36;
  const off = document.createElement("canvas");
  off.width = cellW;
  off.height = cellH;
  const ctx = off.getContext("2d", { willReadFrequently: true });
  if (!ctx) return { chars: Array.from(rawChars), weights: null };
  ctx.font = `500 24px ${fontFamily}`;
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";

  const isUnicodeMax = rampId === "unicodeMax";
  const refWidth = isUnicodeMax ? ctx.measureText("M").width : 0;

  const measured = [];
  let maxWeight = 0;
  for (const ch of chars) {
    if (ch === " ") {
      measured.push({ ch, weight: 0 });
      continue;
    }
    if (isUnicodeMax && refWidth > 0) {
      const chWidth = ctx.measureText(ch).width;
      if (Math.abs(chWidth - refWidth) / refWidth > 0.15) {
        continue;
      }
    }
    ctx.clearRect(0, 0, cellW, cellH);
    ctx.fillStyle = "#ffffff";
    ctx.fillText(ch, cellW / 2, cellH / 2);
    const data = ctx.getImageData(0, 0, cellW, cellH).data;
    let alphaSum = 0;
    for (let i = 3; i < data.length; i += 4) alphaSum += data[i];
    const weight = alphaSum / (cellW * cellH * 255);
    if (weight > maxWeight) maxWeight = weight;
    measured.push({ ch, weight });
  }

  // Ensure full block '█' always anchors the exact 100% top end of the optical scale
  if (isUnicodeMax && maxWeight > 1e-6) {
    for (const m of measured) {
      if (m.ch === "█") m.weight = maxWeight;
    }
  }

  // Sort ascending by measured ink coverage; break ties preferring isotropic glyphs over directional blocks
  measured.sort((a, b) => {
    const diff = a.weight - b.weight;
    if (Math.abs(diff) > 1e-5) return diff;
    const aDir = DIRECTIONAL_BLOCK_CHARS.has(a.ch) ? 1 : 0;
    const bDir = DIRECTIONAL_BLOCK_CHARS.has(b.ch) ? 1 : 0;
    return aDir - bDir;
  });

  if (measured.length < 2) {
    const fallback = { chars: Array.from(rawChars), weights: null };
    calibratedRampCache.set(cacheKey, fallback);
    return fallback;
  }

  const sortedChars = measured.map((m) => m.ch);
  let normalizedWeights = null;
  if (isUnicodeMax && maxWeight > 1e-6) {
    normalizedWeights = new Float32Array(measured.length);
    const invMax = 1 / maxWeight;
    for (let i = 0; i < measured.length; i++) {
      normalizedWeights[i] = clamp01(measured[i].weight * invMax);
    }
    normalizedWeights[0] = 0;
    normalizedWeights[measured.length - 1] = 1;
  }

  const entry = { chars: sortedChars, weights: normalizedWeights };
  calibratedRampCache.set(cacheKey, entry);
  return entry;
}

/**
 * Measures each character's actual rendered pixel ink coverage in JetBrains Mono
 * and returns a strictly monotonic array from lightest ink (' ') to heaviest ink.
 * Eliminates luminance inversions/ringing on smooth gradients and facial skin tones.
 */
export function getCalibratedRamp(rampId, rawChars, fontFamily = '"JetBrains Mono", Consolas, monospace') {
  return getCalibratedRampData(rampId, rawChars, fontFamily).chars;
}

/**
 * Pure-Node deterministic fallback for 2x3 shape vectors when DOM canvas is unavailable.
 * Maps the 95 optically ordered ASCII chars into per-region normalized [0..1] 6-region ink vectors.
 */
function fillFallbackShapeVectors(chars, vectors) {
  const maxIdx = Math.max(1, chars.length - 1);
  const regionMax = new Float32Array(6);

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const base = i * 6;
    if (ch === " ") continue;

    const d = i / maxIdx;
    let w0 = 1, w1 = 1, w2 = 1, w3 = 1, w4 = 1, w5 = 1;

    if (ch === "`" || ch === "'" || ch === "^" || ch === '"') {
      w0 = 1.35; w1 = 1.35; w2 = 0.2; w3 = 0.2; w4 = 0.05; w5 = 0.05;
    } else if (ch === "." || ch === "," || ch === "_") {
      w0 = 0.05; w1 = 0.05; w2 = 0.2; w3 = 0.2; w4 = 1.35; w5 = 1.35;
    } else if (ch === "-" || ch === "~" || ch === "=") {
      w0 = 0.15; w1 = 0.15; w2 = 1.35; w3 = 1.35; w4 = 0.15; w5 = 0.15;
    } else if (ch === "/") {
      w0 = 0.2; w1 = 1.4; w2 = 0.85; w3 = 0.85; w4 = 1.4; w5 = 0.2;
    } else if (ch === "\\") {
      w0 = 1.4; w1 = 0.2; w2 = 0.85; w3 = 0.85; w4 = 0.2; w5 = 1.4;
    } else if (ch === "(" || ch === "[" || ch === "{" || ch === "L" || ch === "<") {
      w0 = 1.25; w1 = 0.35; w2 = 1.3; w3 = 0.3; w4 = 1.25; w5 = 0.45;
    } else if (ch === ")" || ch === "]" || ch === "}" || ch === "J" || ch === ">") {
      w0 = 0.35; w1 = 1.25; w2 = 0.3; w3 = 1.3; w4 = 0.45; w5 = 1.25;
    } else if (ch === "T" || ch === "7" || ch === "F" || ch === "P" || ch === "?") {
      w0 = 1.3; w1 = 1.3; w2 = 0.8; w3 = 0.65; w4 = 0.55; w5 = 0.3;
    } else if ("acemnorsuvwxz".includes(ch)) {
      w0 = 0.35; w1 = 0.35; w2 = 1.15; w3 = 1.15; w4 = 1.15; w5 = 1.15;
    } else if ("gjpqy".includes(ch)) {
      w0 = 0.3; w1 = 0.3; w2 = 1.1; w3 = 1.1; w4 = 1.3; w5 = 1.2;
    }

    const vals = [
      clamp01(d * w0),
      clamp01(d * w1),
      clamp01(d * w2),
      clamp01(d * w3),
      clamp01(d * w4),
      clamp01(d * w5),
    ];

    for (let reg = 0; reg < 6; reg++) {
      vectors[base + reg] = vals[reg];
      if (vals[reg] > regionMax[reg]) regionMax[reg] = vals[reg];
    }
  }

  for (let reg = 0; reg < 6; reg++) {
    if (regionMax[reg] > 1e-6) {
      const inv = 1 / regionMax[reg];
      for (let i = 0; i < chars.length; i++) {
        vectors[i * 6 + reg] *= inv;
      }
    }
  }
}

/**
 * Precomputes and caches a flat Float32Array(95 * 6) of per-region normalized [tl, tr, ml, mr, bl, br]
 * sub-cell ink coverage vectors for all 95 printable ASCII characters rendered in JetBrains Mono.
 * Measures over the tight active glyph ink bounding box (eliminating empty canvas margin padding)
 * with gentle sub-region center weighting and independent per-region max normalization so all 6
 * dimensions span [0..1] evenly and thin seam-straddling strokes ('|') don't mimic uniform fills.
 */
export function getShapeMatchTable(fontFamily = '"JetBrains Mono", Consolas, monospace') {
  if (shapeMatchCache.has(fontFamily)) {
    return shapeMatchCache.get(fontFamily);
  }

  const chars = Array.from(CHARSETS.full95.chars);
  const count = chars.length;
  const vectors = new Float32Array(count * 6);

  if (typeof document === "undefined") {
    fillFallbackShapeVectors(chars, vectors);
    const table = { chars, vectors };
    shapeMatchCache.set(fontFamily, table);
    return table;
  }

  const cellW = 24;
  const cellH = 36;
  const cellPixels = cellW * cellH;

  const off = document.createElement("canvas");
  off.width = cellW;
  off.height = cellH;
  const ctx = off.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    fillFallbackShapeVectors(chars, vectors);
    const table = { chars, vectors };
    shapeMatchCache.set(fontFamily, table);
    return table;
  }

  ctx.font = `500 24px ${fontFamily}`;
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";

  // Pass 1: rasterize all 95 glyphs and locate the tight core ink bounding box (cap-height to baseline)
  const alphaBuf = new Uint8Array(count * cellPixels);
  const rowHits = new Uint16Array(cellH);
  const colHits = new Uint16Array(cellW);
  let inkGlyphs = 0;

  for (let i = 0; i < count; i++) {
    const ch = chars[i];
    if (ch === " ") continue;

    ctx.clearRect(0, 0, cellW, cellH);
    ctx.fillStyle = "#ffffff";
    ctx.fillText(ch, cellW / 2, cellH / 2);
    const data = ctx.getImageData(0, 0, cellW, cellH).data;
    const dstOff = i * cellPixels;
    let glyphHasInk = false;
    const colSeen = new Uint8Array(cellW);

    for (let y = 0; y < cellH; y++) {
      const rowOff = y * cellW;
      let rowHasInk = false;
      for (let x = 0; x < cellW; x++) {
        const a = data[((rowOff + x) << 2) + 3];
        alphaBuf[dstOff + rowOff + x] = a;
        if (a > 16) {
          glyphHasInk = true;
          rowHasInk = true;
          colSeen[x] = 1;
        }
      }
      if (rowHasInk) rowHits[y]++;
    }
    if (glyphHasInk) {
      inkGlyphs++;
      for (let x = 0; x < cellW; x++) {
        if (colSeen[x]) colHits[x]++;
      }
    }
  }

  const findSpan = (hits, minThreshold) => {
    let lo = -1;
    let hi = -1;
    for (let idx = 0; idx < hits.length; idx++) {
      if (hits[idx] >= minThreshold) {
        if (lo === -1) lo = idx;
        hi = idx;
      }
    }
    return [lo, hi];
  };

  // Prefer core cap-to-baseline ink rows (>=16% of glyphs) + 2px below baseline for _, comma, descenders
  const rowThresh = Math.min(14, Math.max(1, Math.floor(inkGlyphs * 0.16)));
  const colThresh = Math.min(8, Math.max(1, Math.floor(inkGlyphs * 0.08)));
  let [minY, maxY] = findSpan(rowHits, rowThresh);
  let [minX, maxX] = findSpan(colHits, colThresh);

  if (minY === -1 || maxY - minY < 6) [minY, maxY] = findSpan(rowHits, 1);
  if (minX === -1 || maxX - minX < 4) [minX, maxX] = findSpan(colHits, 1);

  if (minY === -1 || maxY <= minY || minX === -1 || maxX <= minX) {
    minX = 0;
    maxX = cellW - 1;
    minY = 0;
    maxY = cellH - 1;
  } else {
    // Include up to 2px below baseline if actual ink exists there (captures '_' & ',' cleanly)
    const [unionMinY, unionMaxY] = findSpan(rowHits, 1);
    if (unionMaxY > maxY) {
      maxY = Math.min(unionMaxY, maxY + 2);
    }
    if (unionMinY >= 0 && unionMinY < minY) {
      minY = Math.max(unionMinY, minY - 1);
    }
  }

  const boxW = maxX - minX + 1;
  const boxH = maxY - minY + 1;

  // Precompute sub-region index (0..5) and smooth sub-region center weight for each bbox pixel
  const boxPixels = boxW * boxH;
  const pixelReg = new Uint8Array(boxPixels);
  const pixelWeight = new Float32Array(boxPixels);
  const regWeightSum = new Float32Array(6);

  for (let by = 0; by < boxH; by++) {
    const v = (by + 0.5) / boxH;
    const r = v < 1 / 3 ? 0 : v < 2 / 3 ? 1 : 2;
    const vCenter = (r + 0.5) / 3;
    const dv = Math.min(1, Math.abs(v - vCenter) / (1 / 6));
    const wy = 1 - 0.25 * dv;

    for (let bx = 0; bx < boxW; bx++) {
      const u = (bx + 0.5) / boxW;
      const c = u < 0.5 ? 0 : 1;
      const uCenter = c * 0.5 + 0.25;
      const du = Math.min(1, Math.abs(u - uCenter) / 0.25);
      const wx = 1 - 0.35 * du;

      const reg = r * 2 + c;
      const w = wx * wy;
      const pIdx = by * boxW + bx;
      pixelReg[pIdx] = reg;
      pixelWeight[pIdx] = w;
      regWeightSum[reg] += w * 255;
    }
  }

  // Pass 2: sample each glyph's 6 sub-regions inside the tight active ink bbox
  const regionMax = new Float32Array(6);
  const acc = new Float32Array(6);

  for (let i = 0; i < count; i++) {
    const ch = chars[i];
    if (ch === " ") continue;

    acc.fill(0);
    const srcOff = i * cellPixels;
    for (let by = 0; by < boxH; by++) {
      const srcRow = srcOff + (minY + by) * cellW + minX;
      const pRow = by * boxW;
      for (let bx = 0; bx < boxW; bx++) {
        const a = alphaBuf[srcRow + bx];
        if (a > 0) {
          const pIdx = pRow + bx;
          acc[pixelReg[pIdx]] += a * pixelWeight[pIdx];
        }
      }
    }

    const base = i * 6;
    for (let reg = 0; reg < 6; reg++) {
      const density = regWeightSum[reg] > 1e-6 ? acc[reg] / regWeightSum[reg] : 0;
      vectors[base + reg] = density;
      if (density > regionMax[reg]) regionMax[reg] = density;
    }
  }

  // Normalize each of the 6 sub-regions independently so every dimension spans [0..1]
  for (let reg = 0; reg < 6; reg++) {
    if (regionMax[reg] > 1e-6) {
      const inv = 1 / regionMax[reg];
      for (let i = 0; i < count; i++) {
        vectors[i * 6 + reg] *= inv;
      }
    }
  }

  const table = { chars, vectors };
  shapeMatchCache.set(fontFamily, table);
  return table;
}

export function clearRampCalibrationCache() {
  calibratedRampCache.clear();
  shapeMatchCache.clear();
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clamp255(v) {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

export function hexToRgb(hex) {
  const clean = (hex || "#ffffff").replace("#", "").trim();
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean.padEnd(6, "0").slice(0, 6);
  const num = parseInt(full, 16);
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

export function rgbToHex(r, g, b) {
  return (
    "#" +
    ((1 << 24) | (clamp255(r) << 16) | (clamp255(g) << 8) | clamp255(b))
      .toString(16)
      .slice(1)
  );
}

/**
 * Extracts raw RGBA ImageData from any HTMLImageElement / HTMLCanvasElement,
 * capped cleanly at maxDim to keep box-averaging fast and memory-light.
 */
export function extractSourcePixels(source, maxDim = 4096) {
  const rawW = Number(source?.naturalWidth || source?.videoWidth || source?.width || 1);
  const rawH = Number(source?.naturalHeight || source?.videoHeight || source?.height || 1);
  const natW = Number.isFinite(rawW) && rawW > 0 ? Math.max(1, Math.round(rawW)) : 1;
  const natH = Number.isFinite(rawH) && rawH > 0 ? Math.max(1, Math.round(rawH)) : 1;
  const scale = Math.min(1, maxDim / Math.max(natW, natH));
  const w = Math.max(1, Math.round(natW * scale));
  const h = Math.max(1, Math.round(natH * scale));

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, w, h);

  const imgData = ctx.getImageData(0, 0, w, h);
  return {
    data: imgData.data,
    width: w,
    height: h,
    naturalWidth: natW,
    naturalHeight: natH,
  };
}

/**
 * Exact fractional area-averaged box downsampler.
 * Eliminates aliasing and moire on portraits and smooth gradients.
 */
function boxDownsample(src, targetCols, targetRows) {
  const data = src?.data;
  const sw = Math.max(1, Math.round(Number(src?.width) || 1));
  const sh = Math.max(1, Math.round(Number(src?.height) || 1));
  const total = targetCols * targetRows;
  const outR = new Float32Array(total);
  const outG = new Float32Array(total);
  const outB = new Float32Array(total);
  const outA = new Float32Array(total);

  if (!data || data.length < 4) {
    return { r: outR, g: outG, b: outB, a: outA, cols: targetCols, rows: targetRows };
  }

  const scaleX = sw / targetCols;
  const scaleY = sh / targetRows;

  for (let ty = 0; ty < targetRows; ty++) {
    const sy0 = ty * scaleY;
    const sy1 = (ty + 1) * scaleY;
    const iy0 = Math.floor(sy0);
    const iy1 = Math.min(sh - 1, Math.ceil(sy1) - 1);

    for (let tx = 0; tx < targetCols; tx++) {
      const sx0 = tx * scaleX;
      const sx1 = (tx + 1) * scaleX;
      const ix0 = Math.floor(sx0);
      const ix1 = Math.min(sw - 1, Math.ceil(sx1) - 1);

      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumA = 0;
      let weightSum = 0;

      for (let sy = iy0; sy <= iy1; sy++) {
        const wy = Math.min(sy + 1, sy1) - Math.max(sy, sy0);
        if (wy <= 0) continue;
        const rowOff = sy * sw;
        for (let sx = ix0; sx <= ix1; sx++) {
          const wx = Math.min(sx + 1, sx1) - Math.max(sx, sx0);
          if (wx <= 0) continue;
          const w = wx * wy;
          const idx = (rowOff + sx) << 2;
          const a = data[idx + 3] / 255;
          sumR += data[idx] * w * a;
          sumG += data[idx + 1] * w * a;
          sumB += data[idx + 2] * w * a;
          sumA += a * w;
          weightSum += w;
        }
      }

      const outIdx = ty * targetCols + tx;
      if (sumA > 1e-6) {
        outR[outIdx] = sumR / sumA;
        outG[outIdx] = sumG / sumA;
        outB[outIdx] = sumB / sumA;
        outA[outIdx] = sumA / weightSum;
      } else {
        outR[outIdx] = 0;
        outG[outIdx] = 0;
        outB[outIdx] = 0;
        outA[outIdx] = 0;
      }
    }
  }

  return { r: outR, g: outG, b: outB, a: outA, cols: targetCols, rows: targetRows };
}

/**
 * Applies brightness, contrast, gamma, saturation, and black floor in-place,
 * and computes perceptual Rec. 709 luminance [0..1].
 */
function applyToneAdjustments(buf, settings) {
  const { r, g, b, a } = buf;
  const n = r.length;
  const luma = new Float32Array(n);

  const bright = settings.brightness / 100;
  const cVal = settings.contrast;
  const contrastFactor = (100 + cVal) / 100;
  const contrastPow = contrastFactor * contrastFactor;
  const gammaInv = 1 / Math.max(0.25, settings.gamma);
  const sat = settings.saturation / 100;
  const floor = settings.blackFloor / 100;
  const floorScale = floor < 0.99 ? 1 / (1 - floor) : 1;

  for (let i = 0; i < n; i++) {
    let rf = r[i] / 255;
    let gf = g[i] / 255;
    let bf = b[i] / 255;

    // Brightness + Contrast around midpoint
    rf = (rf - 0.5) * contrastPow + 0.5 + bright;
    gf = (gf - 0.5) * contrastPow + 0.5 + bright;
    bf = (bf - 0.5) * contrastPow + 0.5 + bright;

    rf = clamp01(rf);
    gf = clamp01(gf);
    bf = clamp01(bf);

    // Gamma
    if (gammaInv !== 1) {
      rf = Math.pow(rf, gammaInv);
      gf = Math.pow(gf, gammaInv);
      bf = Math.pow(bf, gammaInv);
    }

    // Saturation around perceptual luma
    let y = 0.2126 * rf + 0.7152 * gf + 0.0722 * bf;
    if (sat !== 1) {
      rf = clamp01(y + (rf - y) * sat);
      gf = clamp01(y + (gf - y) * sat);
      bf = clamp01(y + (bf - y) * sat);
      y = 0.2126 * rf + 0.7152 * gf + 0.0722 * bf;
    }

    // Subtle black floor cleanup so dark backdrops resolve to clean spaces
    if (floor > 0) {
      y = clamp01((y - floor) * floorScale);
    }

    r[i] = clamp255(rf * 255);
    g[i] = clamp255(gf * 255);
    b[i] = clamp255(bf * 255);
    luma[i] = y * a[i];
  }

  return luma;
}

/**
 * 3x3 Gaussian unsharp mask on the luminance grid.
 * Brings out eyes, brows, lips, glasses, and edge geometry in ASCII portraits.
 */
function applyUnsharpMask(luma, cols, rows, amountPercent) {
  if (amountPercent <= 0) return luma;
  const amount = (amountPercent / 100) * 1.35;
  const out = new Float32Array(luma.length);

  for (let y = 0; y < rows; y++) {
    const ym = y > 0 ? y - 1 : 0;
    const yp = y < rows - 1 ? y + 1 : rows - 1;
    for (let x = 0; x < cols; x++) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x < cols - 1 ? x + 1 : cols - 1;

      const blur =
        (luma[ym * cols + xm] +
          luma[ym * cols + x] * 2 +
          luma[ym * cols + xp] +
          luma[y * cols + xm] * 2 +
          luma[y * cols + x] * 4 +
          luma[y * cols + xp] * 2 +
          luma[yp * cols + xm] +
          luma[yp * cols + x] * 2 +
          luma[yp * cols + xp]) /
        16;

      const center = luma[y * cols + x];
      out[y * cols + x] = clamp01(center + amount * (center - blur));
    }
  }
  return out;
}

/**
 * Maps luminance [0..1] to character indices [0..levels-1] with chosen dithering.
 * Skips transparent cells (alphaMask[i] === 0) so error diffusion never bleeds across cutouts.
 */
function quantizeWithDither(luma, cols, rows, levels, mode, strengthPercent, alphaMask = null) {
  const indices = new Uint16Array(luma.length);
  const maxIdx = Math.max(1, levels - 1);
  const strength = clamp01(strengthPercent / 100);

  if (mode === "none" || strength <= 0.001) {
    for (let i = 0; i < luma.length; i++) {
      if (alphaMask && alphaMask[i] === 0) {
        indices[i] = 0;
        continue;
      }
      indices[i] = Math.min(maxIdx, Math.max(0, Math.round(luma[i] * maxIdx)));
    }
    return indices;
  }

  if (mode === "bayer") {
    const spread = (1 / maxIdx) * strength;
    for (let y = 0; y < rows; y++) {
      const bRow = BAYER_4X4[y & 3];
      for (let x = 0; x < cols; x++) {
        const i = y * cols + x;
        if (alphaMask && alphaMask[i] === 0) {
          indices[i] = 0;
          continue;
        }
        const threshold = bRow[x & 3] / 16 - 0.5;
        const v = clamp01(luma[i] + threshold * spread);
        indices[i] = Math.min(maxIdx, Math.max(0, Math.round(v * maxIdx)));
      }
    }
    return indices;
  }

  // Error diffusion (Atkinson or Floyd-Steinberg)
  const work = new Float32Array(luma);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i = y * cols + x;
      if (alphaMask && alphaMask[i] === 0) {
        indices[i] = 0;
        continue;
      }
      const oldVal = clamp01(work[i]);
      const qIdx = Math.min(maxIdx, Math.max(0, Math.round(oldVal * maxIdx)));
      indices[i] = qIdx;
      const newVal = qIdx / maxIdx;
      const err = (oldVal - newVal) * strength;

      if (mode === "atkinson") {
        const e = err / 8;
        if (x + 1 < cols) work[i + 1] += e;
        if (x + 2 < cols) work[i + 2] += e;
        if (y + 1 < rows) {
          if (x > 0) work[i + cols - 1] += e;
          work[i + cols] += e;
          if (x + 1 < cols) work[i + cols + 1] += e;
        }
        if (y + 2 < rows) {
          work[i + cols * 2] += e;
        }
      } else {
        // Floyd-Steinberg
        if (x + 1 < cols) work[i + 1] += (err * 7) / 16;
        if (y + 1 < rows) {
          if (x > 0) work[i + cols - 1] += (err * 3) / 16;
          work[i + cols] += (err * 5) / 16;
          if (x + 1 < cols) work[i + cols + 1] += (err * 1) / 16;
        }
      }
    }
  }

  return indices;
}

/**
 * Weight-aware optical luminance quantization & dithering for non-uniform ramps (`unicodeMax`).
 * Maps target luminance [0..1] against each glyph's actual measured ink weight [0..1]
 * using a fast 1025-entry nearest-weight LUT and true-weight error diffusion so smooth
 * highlights transition linearly through ASCII -> ▒ -> ▓ -> █ with zero brightness cliff.
 */
function quantizeWithDitherWeights(
  luma,
  cols,
  rows,
  chars,
  weights,
  mode,
  strengthPercent,
  alphaMask = null,
  shouldInvert = false
) {
  const n = luma.length;
  const indices = new Uint16Array(n);
  const strength = clamp01(strengthPercent / 100);

  // Exclude directional half/quadrant blocks (▀▄▌▐▛▜▙▟) from 1D tonal LUT when isotropic
  // shade glyphs exist, preventing jagged half-cell teeth on smooth highlights
  const eligibleIdx = [];
  for (let i = 0; i < weights.length; i++) {
    if (!DIRECTIONAL_BLOCK_CHARS.has(chars[i])) {
      eligibleIdx.push(i);
    }
  }
  const activeIdx = eligibleIdx.length >= 2 ? eligibleIdx : weights.map((_, i) => i);
  const lastActive = activeIdx.length - 1;

  // Build O(1) nearest-weight LUT over [0..1]
  const LUT_SIZE = 1024;
  const lut = new Uint16Array(LUT_SIZE + 1);
  for (let k = 0; k <= LUT_SIZE; k++) {
    const t = k / LUT_SIZE;
    let lo = 0;
    let hi = lastActive;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (weights[activeIdx[mid]] < t) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0 && t - weights[activeIdx[lo - 1]] <= weights[activeIdx[lo]] - t) {
      lo--;
    }
    lut[k] = activeIdx[lo];
  }

  if (mode === "none" || strength <= 0.001) {
    for (let i = 0; i < n; i++) {
      if (alphaMask && alphaMask[i] === 0) {
        indices[i] = 0;
        continue;
      }
      const target = shouldInvert ? 1 - luma[i] : luma[i];
      indices[i] = lut[Math.round(clamp01(target) * LUT_SIZE)];
    }
    return indices;
  }

  if (mode === "bayer") {
    const minStep = 1 / Math.max(1, lastActive);
    const lastW = weights.length - 1;
    for (let y = 0; y < rows; y++) {
      const bRow = BAYER_4X4[y & 3];
      for (let x = 0; x < cols; x++) {
        const i = y * cols + x;
        if (alphaMask && alphaMask[i] === 0) {
          indices[i] = 0;
          continue;
        }
        const target = clamp01(shouldInvert ? 1 - luma[i] : luma[i]);
        const baseIdx = lut[Math.round(target * LUT_SIZE)];
        const prevW = weights[baseIdx > 0 ? baseIdx - 1 : 0];
        const nextW = weights[baseIdx < lastW ? baseIdx + 1 : lastW];
        const localGap = Math.max(minStep, (nextW - prevW) * 0.65);
        const threshold = bRow[x & 3] / 16 - 0.5;
        const v = clamp01(target + threshold * localGap * strength);
        indices[i] = lut[Math.round(v * LUT_SIZE)];
      }
    }
    return indices;
  }

  // True-weight error diffusion (Atkinson or Floyd-Steinberg)
  const work = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    work[i] = alphaMask && alphaMask[i] === 0 ? 0 : shouldInvert ? 1 - luma[i] : luma[i];
  }

  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i = y * cols + x;
      if (alphaMask && alphaMask[i] === 0) {
        indices[i] = 0;
        continue;
      }
      const oldVal = clamp01(work[i]);
      const qIdx = lut[Math.round(oldVal * LUT_SIZE)];
      indices[i] = qIdx;
      const newVal = weights[qIdx];
      const err = (oldVal - newVal) * strength;

      if (mode === "atkinson") {
        const e = err / 8;
        if (x + 1 < cols) work[i + 1] += e;
        if (x + 2 < cols) work[i + 2] += e;
        if (y + 1 < rows) {
          if (x > 0) work[i + cols - 1] += e;
          work[i + cols] += e;
          if (x + 1 < cols) work[i + cols + 1] += e;
        }
        if (y + 2 < rows) {
          work[i + cols * 2] += e;
        }
      } else {
        if (x + 1 < cols) work[i + 1] += (err * 7) / 16;
        if (y + 1 < rows) {
          if (x > 0) work[i + cols - 1] += (err * 3) / 16;
          work[i + cols] += (err * 5) / 16;
          if (x + 1 < cols) work[i + cols + 1] += (err * 1) / 16;
        }
      }
    }
  }

  return indices;
}

/**
 * 3x3 Sobel directional edge detection on sharpened luminance.
 * Replaces strong edges with tangent-aligned strokes ('|', '_', '/', '\\').
 */
function applyDirectionalSobelEdges(chars, sharpLuma, alphaMask, cols, rows, edgeStrength, aspectRatio) {
  const strength = clamp01((Number(edgeStrength) || 0) / 100);
  if (strength <= 0 || cols < 2 || rows < 2) return;

  // Threshold scales smoothly from 0.78 (subtle) down to 0.14 (expressive)
  const threshold = 0.78 - strength * 0.64;
  const aspect = Number.isFinite(aspectRatio) && aspectRatio > 0 ? aspectRatio : 0.59;

  for (let y = 0; y < rows; y++) {
    const ym = y > 0 ? y - 1 : 0;
    const yp = y < rows - 1 ? y + 1 : rows - 1;
    const rM = ym * cols;
    const r0 = y * cols;
    const rP = yp * cols;

    for (let x = 0; x < cols; x++) {
      const i = r0 + x;
      if (alphaMask && alphaMask[i] === 0) continue;

      const xm = x > 0 ? x - 1 : 0;
      const xp = x < cols - 1 ? x + 1 : cols - 1;

      const tl = sharpLuma[rM + xm];
      const tc = sharpLuma[rM + x];
      const tr = sharpLuma[rM + xp];
      const ml = sharpLuma[r0 + xm];
      const mr = sharpLuma[r0 + xp];
      const bl = sharpLuma[rP + xm];
      const bc = sharpLuma[rP + x];
      const br = sharpLuma[rP + xp];

      const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
      const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
      const mag = Math.hypot(gx, gy) / 4;

      if (mag <= threshold) continue;

      // Compensate cell aspect ratio so 45 deg image edges map to 45 deg screen strokes
      const deg = ((Math.atan2(gy * aspect, gx) * 180) / Math.PI + 180) % 180;
      if (deg < 22.5 || deg >= 157.5) {
        chars[i] = "|";
      } else if (deg < 67.5) {
        chars[i] = "/";
      } else if (deg < 112.5) {
        chars[i] = "_";
      } else {
        chars[i] = "\\";
      }
    }
  }
}

/**
 * Resolves theme background & ink colors.
 */
export function resolveThemeColors(settings) {
  const theme = COLOR_THEMES[settings.themeId] || COLOR_THEMES.truecolor;
  if (settings.themeId === "monochrome") {
    const bgRgb = hexToRgb(settings.customBg);
    const bgLuma = (0.2126 * bgRgb.r + 0.7152 * bgRgb.g + 0.0722 * bgRgb.b) / 255;
    return {
      ...theme,
      bg: settings.customBg,
      fg: settings.customFg,
      bgRgb,
      fgRgb: hexToRgb(settings.customFg),
      dimRgb: hexToRgb(settings.customFg),
      lightBg: bgLuma > 0.55,
    };
  }
  return {
    ...theme,
    bgRgb: hexToRgb(theme.bg),
    fgRgb: hexToRgb(theme.fg),
    dimRgb: hexToRgb(theme.dimFg || theme.fg),
  };
}

/**
 * Computes the complete ASCII / Braille / Half-Block frame model from source pixels and settings.
 * Supports optional `{ overrideColumns }` for fast live preview during slider dragging.
 */
export function generateAsciiFrame(src, settings, { overrideColumns } = {}) {
  const charsetDef = CHARSETS[settings.charsetId] || CHARSETS.smooth;
  const isHalfBlock = Boolean(charsetDef.isHalfBlock);
  const isBraille = Boolean(charsetDef.isBraille);
  const isShapeMatch = Boolean(charsetDef.isShapeMatch);

  const requestedCols =
    overrideColumns != null && Number.isFinite(Number(overrideColumns)) && Number(overrideColumns) > 0
      ? Number(overrideColumns)
      : Number(settings.columns);
  const safeCols = Number.isFinite(requestedCols) && requestedCols > 0 ? requestedCols : 112;
  const cols = Math.max(MIN_COLS, Math.min(MAX_COLS, Math.round(safeCols)));

  const natW = Math.max(1, Number(src?.naturalWidth || src?.width) || 1);
  const natH = Math.max(1, Number(src?.naturalHeight || src?.height) || 1);
  const aspectRatio =
    Number.isFinite(Number(settings.aspectRatio)) && Number(settings.aspectRatio) > 0
      ? Number(settings.aspectRatio)
      : 0.59;
  const imgAspect = natH / natW;
  const rawRows = cols * imgAspect * aspectRatio;
  const rows = Math.max(
    MIN_ROWS,
    Math.min(MAX_ROWS, Math.round(Number.isFinite(rawRows) ? rawRows : MIN_ROWS))
  );

  const theme = resolveThemeColors(settings);

  if (isHalfBlock) {
    const sampleRows = rows * 2;
    const buf = boxDownsample(src, cols, sampleRows);
    const luma = applyToneAdjustments(buf, settings);
    const sharpLuma = applyUnsharpMask(luma, cols, sampleRows, settings.detailBoost);

    // Optional subtle tonal shaping onto RGB from unsharp mask
    const totalSub = cols * sampleRows;
    const outR = new Uint8Array(totalSub);
    const outG = new Uint8Array(totalSub);
    const outB = new Uint8Array(totalSub);
    const outA = new Uint8Array(totalSub);

    for (let i = 0; i < totalSub; i++) {
      if (buf.a[i] < ALPHA_CUTOFF) {
        outR[i] = 0;
        outG[i] = 0;
        outB[i] = 0;
        outA[i] = 0;
        continue;
      }

      outA[i] = Math.max(20, clamp255(buf.a[i] * 255));
      const baseL = Math.max(0.004, luma[i]);
      const ratio = settings.detailBoost > 0 ? Math.min(1.6, sharpLuma[i] / baseL) : 1;
      let rr = clamp255(buf.r[i] * ratio);
      let gg = clamp255(buf.g[i] * ratio);
      let bb = clamp255(buf.b[i] * ratio);

      if (settings.invert) {
        rr = 255 - rr;
        gg = 255 - gg;
        bb = 255 - bb;
      }

      if (theme.mode === "truecolor") {
        outR[i] = rr;
        outG[i] = gg;
        outB[i] = bb;
      } else if (theme.mode === "monochrome") {
        const y = clamp01((0.2126 * rr + 0.7152 * gg + 0.0722 * bb) / 255);
        const k = theme.lightBg ? 1 - y : y;
        outR[i] = clamp255(theme.bgRgb.r + (theme.fgRgb.r - theme.bgRgb.r) * k);
        outG[i] = clamp255(theme.bgRgb.g + (theme.fgRgb.g - theme.bgRgb.g) * k);
        outB[i] = clamp255(theme.bgRgb.b + (theme.fgRgb.b - theme.bgRgb.b) * k);
      } else {
        const y = clamp01((0.2126 * rr + 0.7152 * gg + 0.0722 * bb) / 255);
        const c = mapThemeColor(y, theme);
        outR[i] = c.r;
        outG[i] = c.g;
        outB[i] = c.b;
      }
    }

    return {
      isHalfBlock: true,
      isBraille: false,
      cols,
      rows,
      theme,
      topR: outR,
      topG: outG,
      topB: outB,
      topA: outA,
      sampleRows,
    };
  }

  if (isBraille) {
    const subCols = cols * 2;
    const subRows = rows * 4;
    const buf = boxDownsample(src, subCols, subRows);
    const rawLuma = applyToneAdjustments(buf, settings);
    const sharpLuma = applyUnsharpMask(rawLuma, subCols, subRows, settings.detailBoost);

    const subTotal = subCols * subRows;
    const subAlphaMask = new Uint8Array(subTotal);
    const dotInput = new Float32Array(subTotal);
    const shouldInvertDots = Boolean(settings.invert) !== Boolean(theme.lightBg);

    for (let k = 0; k < subTotal; k++) {
      if (buf.a[k] < ALPHA_CUTOFF) {
        subAlphaMask[k] = 0;
        dotInput[k] = 0;
      } else {
        subAlphaMask[k] = 1;
        dotInput[k] = shouldInvertDots ? 1 - sharpLuma[k] : sharpLuma[k];
      }
    }

    const dotBits = quantizeWithDither(
      dotInput,
      subCols,
      subRows,
      2,
      settings.ditherMode,
      settings.ditherStrength,
      subAlphaMask
    );

    const total = cols * rows;
    const chars = new Array(total);
    const fgR = new Uint8Array(total);
    const fgG = new Uint8Array(total);
    const fgB = new Uint8Array(total);
    const alphaMask = new Uint8Array(total);
    const boostLow = settings.colorBoost && !theme.lightBg;

    for (let y = 0; y < rows; y++) {
      const baseSubY = y * 4;
      for (let x = 0; x < cols; x++) {
        const baseSubX = x * 2;
        const cellIdx = y * cols + x;

        let mask = 0;
        let alphaSum = 0;
        let actR = 0;
        let actG = 0;
        let actB = 0;
        let actLuma = 0;
        let actCount = 0;
        let opqR = 0;
        let opqG = 0;
        let opqB = 0;
        let opqLuma = 0;
        let opqCount = 0;

        for (let dy = 0; dy < 4; dy++) {
          const rowOff = (baseSubY + dy) * subCols + baseSubX;
          for (let dx = 0; dx < 2; dx++) {
            const si = rowOff + dx;
            alphaSum += buf.a[si];
            if (subAlphaMask[si] === 1) {
              opqR += buf.r[si];
              opqG += buf.g[si];
              opqB += buf.b[si];
              opqLuma += sharpLuma[si];
              opqCount++;
              if (dotBits[si] === 1) {
                mask |= BRAILLE_BITS[dy][dx];
                actR += buf.r[si];
                actG += buf.g[si];
                actB += buf.b[si];
                actLuma += sharpLuma[si];
                actCount++;
              }
            }
          }
        }

        const cellAlpha = alphaSum / 8;
        if (cellAlpha < ALPHA_CUTOFF || opqCount === 0) {
          alphaMask[cellIdx] = 0;
          chars[cellIdx] = "\u2800";
          fgR[cellIdx] = 0;
          fgG[cellIdx] = 0;
          fgB[cellIdx] = 0;
          continue;
        }

        alphaMask[cellIdx] = 1;
        chars[cellIdx] = String.fromCharCode(0x2800 | mask);

        const cellLuma = actCount > 0 ? actLuma / actCount : opqLuma / opqCount;
        if (theme.mode === "truecolor") {
          let rr = actCount > 0 ? actR / actCount : opqR / opqCount;
          let gg = actCount > 0 ? actG / actCount : opqG / opqCount;
          let bb = actCount > 0 ? actB / actCount : opqB / opqCount;
          if (settings.invert) {
            rr = 255 - rr;
            gg = 255 - gg;
            bb = 255 - bb;
          }
          if (boostLow) {
            const lift = 18;
            rr = rr + (255 - rr) * (lift / 255) * cellLuma;
            gg = gg + (255 - gg) * (lift / 255) * cellLuma;
            bb = bb + (255 - bb) * (lift / 255) * cellLuma;
          }
          fgR[cellIdx] = clamp255(rr);
          fgG[cellIdx] = clamp255(gg);
          fgB[cellIdx] = clamp255(bb);
        } else if (theme.mode === "monochrome") {
          fgR[cellIdx] = theme.fgRgb.r;
          fgG[cellIdx] = theme.fgRgb.g;
          fgB[cellIdx] = theme.fgRgb.b;
        } else {
          const t = settings.invert ? 1 - cellLuma : cellLuma;
          const c = mapThemeColor(t, theme);
          fgR[cellIdx] = c.r;
          fgG[cellIdx] = c.g;
          fgB[cellIdx] = c.b;
        }
      }
    }

    return {
      isHalfBlock: false,
      isBraille: true,
      isShapeMatch: false,
      cols,
      rows,
      theme,
      chars,
      fgR,
      fgG,
      fgB,
      alphaMask,
    };
  }

  if (isShapeMatch) {
    const subCols = cols * 2;
    const subRows = rows * 3;
    const buf = boxDownsample(src, subCols, subRows);
    const rawLuma = applyToneAdjustments(buf, settings);
    const sharpLuma = applyUnsharpMask(rawLuma, subCols, subRows, settings.detailBoost);

    const { chars: shapeChars, vectors } = getShapeMatchTable();
    const glyphCount = shapeChars.length;
    const shouldInvertRamp = Boolean(settings.invert) !== Boolean(theme.lightBg);
    const edgeBoost = clamp01((Number(settings.edgeStrength) || 0) / 100);
    const contrastGain = 1 + edgeBoost * 0.9;
    const ditherMode = settings.ditherMode || "none";
    const ditherStrength = clamp01((Number(settings.ditherStrength) || 0) / 100);
    const useErrorDither =
      (ditherMode === "atkinson" || ditherMode === "floyd") && ditherStrength > 0.001;
    const useBayerDither = ditherMode === "bayer" && ditherStrength > 0.001;

    const total = cols * rows;
    const chars = new Array(total);
    const fgR = new Uint8Array(total);
    const fgG = new Uint8Array(total);
    const fgB = new Uint8Array(total);
    const alphaMask = new Uint8Array(total);
    const errBuf = useErrorDither ? new Float32Array(total) : null;
    const boostLow = settings.colorBoost && !theme.lightBg;

    for (let cy = 0; cy < rows; cy++) {
      const r0 = cy * 3 * subCols;
      const r1 = (cy * 3 + 1) * subCols;
      const r2 = (cy * 3 + 2) * subCols;
      const cellRowOff = cy * cols;
      const bRow = useBayerDither ? BAYER_4X4[cy & 3] : null;

      for (let cx = 0; cx < cols; cx++) {
        const sx = cx * 2;
        const cellIdx = cellRowOff + cx;

        const i0 = r0 + sx;
        const i1 = i0 + 1;
        const i2 = r1 + sx;
        const i3 = i2 + 1;
        const i4 = r2 + sx;
        const i5 = i4 + 1;

        const a0 = buf.a[i0];
        const a1 = buf.a[i1];
        const a2 = buf.a[i2];
        const a3 = buf.a[i3];
        const a4 = buf.a[i4];
        const a5 = buf.a[i5];
        const avgAlpha = (a0 + a1 + a2 + a3 + a4 + a5) / 6;

        if (avgAlpha < ALPHA_CUTOFF) {
          alphaMask[cellIdx] = 0;
          chars[cellIdx] = " ";
          fgR[cellIdx] = 0;
          fgG[cellIdx] = 0;
          fgB[cellIdx] = 0;
          continue;
        }

        alphaMask[cellIdx] = 1;

        let v0 = a0 < ALPHA_CUTOFF ? 0 : shouldInvertRamp ? 1 - sharpLuma[i0] : sharpLuma[i0];
        let v1 = a1 < ALPHA_CUTOFF ? 0 : shouldInvertRamp ? 1 - sharpLuma[i1] : sharpLuma[i1];
        let v2 = a2 < ALPHA_CUTOFF ? 0 : shouldInvertRamp ? 1 - sharpLuma[i2] : sharpLuma[i2];
        let v3 = a3 < ALPHA_CUTOFF ? 0 : shouldInvertRamp ? 1 - sharpLuma[i3] : sharpLuma[i3];
        let v4 = a4 < ALPHA_CUTOFF ? 0 : shouldInvertRamp ? 1 - sharpLuma[i4] : sharpLuma[i4];
        let v5 = a5 < ALPHA_CUTOFF ? 0 : shouldInvertRamp ? 1 - sharpLuma[i5] : sharpLuma[i5];

        const rawMean = (v0 + v1 + v2 + v3 + v4 + v5) / 6;
        if (useErrorDither && (rawMean > 1e-4 || errBuf[cellIdx] > 0.02)) {
          const bias = errBuf[cellIdx];
          v0 = clamp01(v0 + bias);
          v1 = clamp01(v1 + bias);
          v2 = clamp01(v2 + bias);
          v3 = clamp01(v3 + bias);
          v4 = clamp01(v4 + bias);
          v5 = clamp01(v5 + bias);
        } else if (useBayerDither && rawMean > 1e-4) {
          const bias = (bRow[cx & 3] / 16 - 0.5) * 0.16 * ditherStrength;
          v0 = clamp01(v0 + bias);
          v1 = clamp01(v1 + bias);
          v2 = clamp01(v2 + bias);
          v3 = clamp01(v3 + bias);
          v4 = clamp01(v4 + bias);
          v5 = clamp01(v5 + bias);
        }

        if (edgeBoost > 0) {
          const mean = (v0 + v1 + v2 + v3 + v4 + v5) / 6;
          v0 = clamp01(mean + (v0 - mean) * contrastGain);
          v1 = clamp01(mean + (v1 - mean) * contrastGain);
          v2 = clamp01(mean + (v2 - mean) * contrastGain);
          v3 = clamp01(mean + (v3 - mean) * contrastGain);
          v4 = clamp01(mean + (v4 - mean) * contrastGain);
          v5 = clamp01(mean + (v5 - mean) * contrastGain);
        }

        let bestIdx = 0;
        let bestDist = Infinity;
        for (let g = 0, off = 0; g < glyphCount; g++, off += 6) {
          const d0 = v0 - vectors[off];
          const d1 = v1 - vectors[off + 1];
          const d2 = v2 - vectors[off + 2];
          const d3 = v3 - vectors[off + 3];
          const d4 = v4 - vectors[off + 4];
          const d5 = v5 - vectors[off + 5];
          const dist = d0 * d0 + d1 * d1 + d2 * d2 + d3 * d3 + d4 * d4 + d5 * d5;
          if (dist < bestDist) {
            bestDist = dist;
            bestIdx = g;
          }
        }

        chars[cellIdx] = shapeChars[bestIdx];

        if (useErrorDither) {
          const bestOff = bestIdx * 6;
          const targetMean = (v0 + v1 + v2 + v3 + v4 + v5) / 6;
          const glyphMean =
            (vectors[bestOff] +
              vectors[bestOff + 1] +
              vectors[bestOff + 2] +
              vectors[bestOff + 3] +
              vectors[bestOff + 4] +
              vectors[bestOff + 5]) /
            6;
          let err = (targetMean - glyphMean) * ditherStrength * 0.72;
          if (err > 0.32) err = 0.32;
          else if (err < -0.32) err = -0.32;

          if (ditherMode === "atkinson") {
            const e = err / 8;
            if (cx + 1 < cols) errBuf[cellIdx + 1] += e;
            if (cx + 2 < cols) errBuf[cellIdx + 2] += e;
            if (cy + 1 < rows) {
              if (cx > 0) errBuf[cellIdx + cols - 1] += e;
              errBuf[cellIdx + cols] += e;
              if (cx + 1 < cols) errBuf[cellIdx + cols + 1] += e;
            }
            if (cy + 2 < rows) {
              errBuf[cellIdx + cols * 2] += e;
            }
          } else {
            if (cx + 1 < cols) errBuf[cellIdx + 1] += (err * 7) / 16;
            if (cy + 1 < rows) {
              if (cx > 0) errBuf[cellIdx + cols - 1] += (err * 3) / 16;
              errBuf[cellIdx + cols] += (err * 5) / 16;
              if (cx + 1 < cols) errBuf[cellIdx + cols + 1] += (err * 1) / 16;
            }
          }
        }

        const aSum = a0 + a1 + a2 + a3 + a4 + a5;
        const invA = aSum > 1e-6 ? 1 / aSum : 1 / 6;
        const cellLuma =
          (sharpLuma[i0] * a0 +
            sharpLuma[i1] * a1 +
            sharpLuma[i2] * a2 +
            sharpLuma[i3] * a3 +
            sharpLuma[i4] * a4 +
            sharpLuma[i5] * a5) *
          invA;

        if (theme.mode === "truecolor") {
          let rr =
            (buf.r[i0] * a0 +
              buf.r[i1] * a1 +
              buf.r[i2] * a2 +
              buf.r[i3] * a3 +
              buf.r[i4] * a4 +
              buf.r[i5] * a5) *
            invA;
          let gg =
            (buf.g[i0] * a0 +
              buf.g[i1] * a1 +
              buf.g[i2] * a2 +
              buf.g[i3] * a3 +
              buf.g[i4] * a4 +
              buf.g[i5] * a5) *
            invA;
          let bb =
            (buf.b[i0] * a0 +
              buf.b[i1] * a1 +
              buf.b[i2] * a2 +
              buf.b[i3] * a3 +
              buf.b[i4] * a4 +
              buf.b[i5] * a5) *
            invA;
          if (settings.invert) {
            rr = 255 - rr;
            gg = 255 - gg;
            bb = 255 - bb;
          }
          if (boostLow) {
            const lift = 18;
            rr = rr + (255 - rr) * (lift / 255) * cellLuma;
            gg = gg + (255 - gg) * (lift / 255) * cellLuma;
            bb = bb + (255 - bb) * (lift / 255) * cellLuma;
          }
          fgR[cellIdx] = clamp255(rr);
          fgG[cellIdx] = clamp255(gg);
          fgB[cellIdx] = clamp255(bb);
        } else if (theme.mode === "monochrome") {
          fgR[cellIdx] = theme.fgRgb.r;
          fgG[cellIdx] = theme.fgRgb.g;
          fgB[cellIdx] = theme.fgRgb.b;
        } else {
          const t = settings.invert ? 1 - cellLuma : cellLuma;
          const c = mapThemeColor(t, theme);
          fgR[cellIdx] = c.r;
          fgG[cellIdx] = c.g;
          fgB[cellIdx] = c.b;
        }
      }
    }

    return {
      isHalfBlock: false,
      isBraille: false,
      isShapeMatch: true,
      cols,
      rows,
      theme,
      chars,
      fgR,
      fgG,
      fgB,
      alphaMask,
    };
  }

  // Standard character ASCII pipeline
  let ramp =
    settings.charsetId === "custom"
      ? settings.customChars || " .:-=+*#%@"
      : charsetDef.chars;
  if (ramp.length < 2) ramp = " #";

  // Automatically invert density polarity on light paper backgrounds so dark image areas get dense ink
  const shouldInvertRamp = Boolean(settings.invert) !== Boolean(theme.lightBg);
  const rampData = getCalibratedRampData(settings.charsetId, ramp);
  const useWeightMap = Boolean(rampData.weights && rampData.weights.length === rampData.chars.length);
  const rampArr = useWeightMap ? rampData.chars : [...rampData.chars];
  if (!useWeightMap && shouldInvertRamp) rampArr.reverse();

  const buf = boxDownsample(src, cols, rows);
  const total = cols * rows;
  const alphaMask = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    alphaMask[i] = buf.a[i] >= ALPHA_CUTOFF ? 1 : 0;
  }

  const rawLuma = applyToneAdjustments(buf, settings);
  const sharpLuma = applyUnsharpMask(rawLuma, cols, rows, settings.detailBoost);
  const indices = useWeightMap
    ? quantizeWithDitherWeights(
        sharpLuma,
        cols,
        rows,
        rampArr,
        rampData.weights,
        settings.ditherMode,
        settings.ditherStrength,
        alphaMask,
        shouldInvertRamp
      )
    : quantizeWithDither(
        sharpLuma,
        cols,
        rows,
        rampArr.length,
        settings.ditherMode,
        settings.ditherStrength,
        alphaMask
      );

  const chars = new Array(total);
  const fgR = new Uint8Array(total);
  const fgG = new Uint8Array(total);
  const fgB = new Uint8Array(total);

  const boostLow = settings.colorBoost && !theme.lightBg;

  for (let i = 0; i < total; i++) {
    if (alphaMask[i] === 0) {
      chars[i] = " ";
      fgR[i] = 0;
      fgG[i] = 0;
      fgB[i] = 0;
      continue;
    }

    const ch = rampArr[indices[i]];
    chars[i] = ch;

    if (theme.mode === "truecolor") {
      let rr = buf.r[i];
      let gg = buf.g[i];
      let bb = buf.b[i];
      if (settings.invert) {
        rr = 255 - rr;
        gg = 255 - gg;
        bb = 255 - bb;
      }
      // Lift very dark ink colors slightly so colored glyphs remain legible on dark terminals
      if (boostLow) {
        const lift = 18;
        rr = clamp255(rr + (255 - rr) * (lift / 255) * sharpLuma[i]);
        gg = clamp255(gg + (255 - gg) * (lift / 255) * sharpLuma[i]);
        bb = clamp255(bb + (255 - bb) * (lift / 255) * sharpLuma[i]);
      }
      fgR[i] = rr;
      fgG[i] = gg;
      fgB[i] = bb;
    } else if (theme.mode === "monochrome") {
      fgR[i] = theme.fgRgb.r;
      fgG[i] = theme.fgRgb.g;
      fgB[i] = theme.fgRgb.b;
    } else {
      const t = settings.invert ? 1 - sharpLuma[i] : sharpLuma[i];
      const c = mapThemeColor(t, theme);
      fgR[i] = c.r;
      fgG[i] = c.g;
      fgB[i] = c.b;
    }
  }

  // Optional directional Sobel edge strokes (skipped for halfblock/braille/transparent cells)
  if ((Number(settings.edgeStrength) || 0) > 0) {
    applyDirectionalSobelEdges(
      chars,
      sharpLuma,
      alphaMask,
      cols,
      rows,
      settings.edgeStrength,
      aspectRatio
    );
  }

  return {
    isHalfBlock: false,
    isBraille: false,
    isShapeMatch: false,
    cols,
    rows,
    theme,
    chars,
    fgR,
    fgG,
    fgB,
    alphaMask,
  };
}

function mapThemeColor(t, theme) {
  const k = clamp01(t);
  if (theme.mode === "duotone") {
    // Interpolate dim -> fg for vivid cobalt-to-bone highlight response
    return {
      r: clamp255(theme.dimRgb.r + (theme.fgRgb.r - theme.dimRgb.r) * Math.pow(k, 0.85)),
      g: clamp255(theme.dimRgb.g + (theme.fgRgb.g - theme.dimRgb.g) * Math.pow(k, 0.85)),
      b: clamp255(theme.dimRgb.b + (theme.fgRgb.b - theme.dimRgb.b) * Math.pow(k, 0.85)),
    };
  }
  if (theme.mode === "tinted") {
    const p = Math.pow(k, 0.65);
    return {
      r: clamp255(theme.dimRgb.r + (theme.fgRgb.r - theme.dimRgb.r) * p),
      g: clamp255(theme.dimRgb.g + (theme.fgRgb.g - theme.dimRgb.g) * p),
      b: clamp255(theme.dimRgb.b + (theme.fgRgb.b - theme.dimRgb.b) * p),
    };
  }
  return theme.fgRgb;
}

/**
 * Renders the computed ASCII frame onto a Canvas 2D context at exact crisp resolution.
 */
export function renderFrameToCanvas(canvas, frame, settings, options = {}) {
  const {
    scale = (typeof window !== "undefined" && window.devicePixelRatio) || 1,
    padding = 24,
    transparentBg = settings.transparentBg,
    terminalChrome = false,
    title = "glyphlab — zsh",
    maxBacking = 8192,
  } = options;

  const fontSize = settings.fontSize;
  const lineHeightPx = Math.max(4, fontSize * settings.lineHeight);
  const fontFamily = '"JetBrains Mono", "Cascadia Code", Consolas, monospace';

  const ctx = canvas.getContext("2d");
  ctx.font = `500 ${fontSize}px ${fontFamily}`;
  const charAdvance = ctx.measureText("M").width + settings.letterSpacing;

  const artW = Math.ceil(frame.cols * charAdvance);
  const artH = Math.ceil(frame.rows * lineHeightPx);
  const chromeH = terminalChrome ? 36 : 0;
  const footerH = terminalChrome ? 26 : 0;
  const padX = terminalChrome ? 22 : padding;
  const padY = terminalChrome ? 18 : padding;

  const cssW = artW + padX * 2;
  const cssH = artH + padY * 2 + chromeH + footerH;

  // Safely clamp backing store (default 8192px live preview; 16000px for 16K PNG export)
  const MAX_BACKING = Math.max(256, Number(maxBacking) || 8192);
  const effectiveScale = Math.min(scale, MAX_BACKING / Math.max(1, cssW, cssH));

  canvas.width = Math.max(1, Math.round(cssW * effectiveScale));
  canvas.height = Math.max(1, Math.round(cssH * effectiveScale));
  canvas.style.width = `${cssW}px`;
  canvas.style.height = `${cssH}px`;

  ctx.save();
  ctx.scale(effectiveScale, effectiveScale);

  // Background
  if (terminalChrome) {
    // Rounded macOS-style terminal window for PNG export
    const r = 12;
    drawRoundedRect(ctx, 0, 0, cssW, cssH, r);
    ctx.fillStyle = frame.theme.bg;
    ctx.fill();
    ctx.clip();

    // Title bar
    ctx.fillStyle = frame.theme.lightBg ? "#e7e3da" : "#16161b";
    ctx.fillRect(0, 0, cssW, chromeH);

    // Subtle divider under title bar
    ctx.fillStyle = frame.theme.lightBg ? "rgba(0,0,0,0.08)" : "rgba(255,255,255,0.07)";
    ctx.fillRect(0, chromeH - 1, cssW, 1);

    // Traffic lights
    const dots = [
      { x: 18, c: "#ff5f57" },
      { x: 36, c: "#febc2e" },
      { x: 54, c: "#28c840" },
    ];
    for (const d of dots) {
      ctx.beginPath();
      ctx.arc(d.x, chromeH / 2, 5.5, 0, Math.PI * 2);
      ctx.fillStyle = d.c;
      ctx.fill();
    }

    // Window title
    ctx.font = `500 11px "Inter", system-ui, sans-serif`;
    ctx.fillStyle = frame.theme.lightBg ? "rgba(20,20,22,0.55)" : "rgba(244,244,246,0.55)";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(`${title} — ${frame.cols}×${frame.rows}`, cssW / 2, chromeH / 2);
    ctx.textAlign = "left";
  } else if (!transparentBg) {
    ctx.fillStyle = frame.theme.bg;
    ctx.fillRect(0, 0, cssW, cssH);
  } else {
    ctx.clearRect(0, 0, cssW, cssH);
  }

  const originX = padX;
  const originY = chromeH + padY;

  if (frame.isHalfBlock) {
    const subH = lineHeightPx / 2;
    const drawH = subH + 0.35; // overlap 0.35px to avoid hairline subpixel seams
    const hasTopA = Boolean(frame.topA);
    const sampleRows = frame.sampleRows || frame.rows * 2;
    const topR = frame.topR;
    const topG = frame.topG;
    const topB = frame.topB;
    const topA = frame.topA;
    const cols = frame.cols;

    for (let sy = 0; sy < sampleRows; sy++) {
      const rowOff = sy * cols;
      const py = originY + (sy >> 1) * lineHeightPx + ((sy & 1) ? subH : 0);
      let x = 0;
      while (x < cols) {
        const i = rowOff + x;
        const a = hasTopA ? topA[i] : 255;
        if (a < 20) {
          x++;
          continue;
        }
        const r = topR[i];
        const g = topG[i];
        const b = topB[i];
        const runStart = x;
        x++;
        while (x < cols) {
          const ni = rowOff + x;
          const na = hasTopA ? topA[ni] : 255;
          if (na !== a || topR[ni] !== r || topG[ni] !== g || topB[ni] !== b) {
            break;
          }
          x++;
        }
        ctx.fillStyle =
          a < 255
            ? `rgba(${r},${g},${b},${(a / 255).toFixed(3)})`
            : `rgb(${r},${g},${b})`;
        ctx.fillRect(
          originX + runStart * charAdvance,
          py,
          (x - runStart) * charAdvance + 0.35,
          drawH
        );
      }
    }
  } else {
    ctx.font = `500 ${fontSize}px ${fontFamily}`;
    ctx.textBaseline = "top";
    ctx.textAlign = "left";
    const alphaMask = frame.alphaMask;

    // Fast path for monochrome non-Braille themes (batch row strings)
    if (frame.theme.mode === "monochrome" && !frame.isBraille && settings.letterSpacing === 0) {
      ctx.fillStyle = frame.theme.fg;
      for (let y = 0; y < frame.rows; y++) {
        const rowStart = y * frame.cols;
        const py = originY + y * lineHeightPx;
        let line = "";
        for (let x = 0; x < frame.cols; x++) {
          const idx = rowStart + x;
          line += alphaMask && alphaMask[idx] === 0 ? " " : frame.chars[idx];
        }
        ctx.fillText(line, originX, py);
      }
    } else if (frame.theme.mode === "monochrome") {
      ctx.fillStyle = frame.theme.fg;
      const cols = frame.cols;
      const chars = frame.chars;
      if (settings.letterSpacing === 0) {
        for (let y = 0; y < frame.rows; y++) {
          const rowStart = y * cols;
          const py = originY + y * lineHeightPx;
          let x = 0;
          while (x < cols) {
            const idx = rowStart + x;
            if (alphaMask && alphaMask[idx] === 0) {
              x++;
              continue;
            }
            const ch = chars[idx];
            if (ch === " " || ch === "\u2800") {
              x++;
              continue;
            }
            const runStart = x;
            let runStr = ch;
            x++;
            while (x < cols) {
              const ni = rowStart + x;
              if (alphaMask && alphaMask[ni] === 0) break;
              const nch = chars[ni];
              if (nch === " " || nch === "\u2800") break;
              runStr += nch;
              x++;
            }
            ctx.fillText(runStr, originX + runStart * charAdvance, py);
          }
        }
      } else {
        for (let y = 0; y < frame.rows; y++) {
          const rowStart = y * cols;
          const py = originY + y * lineHeightPx;
          for (let x = 0; x < cols; x++) {
            const idx = rowStart + x;
            if (alphaMask && alphaMask[idx] === 0) continue;
            const ch = chars[idx];
            if (ch === " " || ch === "\u2800") continue;
            ctx.fillText(ch, originX + x * charAdvance, py);
          }
        }
      }
    } else if (settings.letterSpacing === 0) {
      // Colored run-batched path: batch consecutive non-space glyphs with identical RGB
      const fgR = frame.fgR;
      const fgG = frame.fgG;
      const fgB = frame.fgB;
      const chars = frame.chars;
      const cols = frame.cols;
      let lastR = -1;
      let lastG = -1;
      let lastB = -1;

      for (let y = 0; y < frame.rows; y++) {
        const rowStart = y * cols;
        const py = originY + y * lineHeightPx;
        let x = 0;
        while (x < cols) {
          const i = rowStart + x;
          if (alphaMask && alphaMask[i] === 0) {
            x++;
            continue;
          }
          const ch = chars[i];
          if (ch === " " || ch === "\u2800") {
            x++;
            continue;
          }
          const r = fgR[i];
          const g = fgG[i];
          const b = fgB[i];
          const runStart = x;
          let runStr = ch;
          x++;
          while (x < cols) {
            const ni = rowStart + x;
            if (alphaMask && alphaMask[ni] === 0) break;
            const nch = chars[ni];
            if (nch === " " || nch === "\u2800") break;
            if (fgR[ni] !== r || fgG[ni] !== g || fgB[ni] !== b) break;
            runStr += nch;
            x++;
          }
          if (r !== lastR || g !== lastG || b !== lastB) {
            ctx.fillStyle = `rgb(${r},${g},${b})`;
            lastR = r;
            lastG = g;
            lastB = b;
          }
          ctx.fillText(runStr, originX + runStart * charAdvance, py);
        }
      }
    } else {
      // Colored per-glyph path when letterSpacing !== 0
      let lastColor = "";
      for (let y = 0; y < frame.rows; y++) {
        const rowStart = y * frame.cols;
        const py = originY + y * lineHeightPx;
        for (let x = 0; x < frame.cols; x++) {
          const i = rowStart + x;
          if (alphaMask && alphaMask[i] === 0) continue;
          const ch = frame.chars[i];
          if (ch === " " || ch === "\u2800") continue;
          const color = `rgb(${frame.fgR[i]},${frame.fgG[i]},${frame.fgB[i]})`;
          if (color !== lastColor) {
            ctx.fillStyle = color;
            lastColor = color;
          }
          ctx.fillText(ch, originX + x * charAdvance, py);
        }
      }
    }
  }

  if (terminalChrome) {
    ctx.font = `400 10.5px ${fontFamily}`;
    ctx.fillStyle = frame.theme.lightBg ? "rgba(20,20,22,0.45)" : "rgba(244,244,246,0.42)";
    ctx.textBaseline = "middle";
    ctx.fillText(
      `$ cat ${title.replace(/[^a-z0-9._-]/gi, "_").toLowerCase()}.ans`,
      padX,
      cssH - footerH / 2
    );
  }

  ctx.restore();

  return {
    cssW,
    cssH,
    artW,
    artH,
    padX,
    padY,
    chromeH,
    pixelW: canvas.width,
    pixelH: canvas.height,
    effectiveScale,
  };
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

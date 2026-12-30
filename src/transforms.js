// Pure source image transformation helper (rotate, flip, center-crop)
// Produces a clean HTMLCanvasElement (or OffscreenCanvas fallback) with safe degenerate dimension guards.

export const CROP_ASPECTS = {
  original: null,
  "1:1": 1,
  "4:5": 4 / 5,
  "16:9": 16 / 9,
  "9:16": 9 / 16,
};

export const DEFAULT_TRANSFORM = {
  rotateDeg: 0,
  flipH: false,
  flipV: false,
  cropAspect: "original",
};

function parseCropAspect(cropAspect) {
  if (!cropAspect || cropAspect === "original") return null;
  if (Object.prototype.hasOwnProperty.call(CROP_ASPECTS, cropAspect)) {
    return CROP_ASPECTS[cropAspect];
  }
  if (typeof cropAspect === "string" && cropAspect.includes(":")) {
    const [wStr, hStr] = cropAspect.split(":");
    const w = Number(wStr);
    const h = Number(hStr);
    if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
      return w / h;
    }
  }
  return null;
}

function createCanvas(width, height) {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  if (typeof document !== "undefined" && typeof document.createElement === "function") {
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    return canvas;
  }
  if (typeof OffscreenCanvas !== "undefined") {
    return new OffscreenCanvas(w, h);
  }
  throw new Error("Canvas environment unavailable for applySourceTransform");
}

/**
 * Applies 0/90/180/270 deg rotation, horizontal/vertical flip, and optional center aspect-ratio crop.
 * Safely handles 1x1 or degenerate source dimensions without throwing or producing 0x0 / NaN output.
 */
export function applySourceTransform(
  source,
  { rotateDeg = 0, flipH = false, flipV = false, cropAspect = "original" } = {}
) {
  if (!source) {
    return createCanvas(1, 1);
  }

  const rawW = Number(source.naturalWidth || source.videoWidth || source.width || 0);
  const rawH = Number(source.naturalHeight || source.videoHeight || source.height || 0);
  const hasValidDims = Number.isFinite(rawW) && Number.isFinite(rawH) && rawW > 0 && rawH > 0;
  if (!hasValidDims) {
    return createCanvas(1, 1);
  }

  const srcW = Math.max(1, Math.round(rawW));
  const srcH = Math.max(1, Math.round(rawH));

  // Normalize rotation to 0, 90, 180, or 270 degrees clockwise
  const degNum = Number(rotateDeg);
  const normDeg = Number.isFinite(degNum) ? (((Math.round(degNum) % 360) + 360) % 360) : 0;
  const rot = (Math.round(normDeg / 90) * 90) % 360;

  const swapped = rot === 90 || rot === 270;
  const rotW = swapped ? srcH : srcW;
  const rotH = swapped ? srcW : srcH;

  // Compute center-crop target dimensions in rotated screen space
  let outW = rotW;
  let outH = rotH;
  const targetAspect = parseCropAspect(cropAspect);

  if (targetAspect !== null && targetAspect > 0) {
    const curAspect = rotW / rotH;
    if (curAspect > targetAspect) {
      outH = rotH;
      outW = Math.max(1, Math.min(rotW, Math.round(rotH * targetAspect)));
    } else if (curAspect < targetAspect) {
      outW = rotW;
      outH = Math.max(1, Math.min(rotH, Math.round(rotW / targetAspect)));
    }
  }

  const canvas = createCanvas(outW, outH);
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  ctx.imageSmoothingEnabled = true;
  if ("imageSmoothingQuality" in ctx) {
    ctx.imageSmoothingQuality = "high";
  }

  ctx.save();
  ctx.translate(outW / 2, outH / 2);
  if (flipH || flipV) {
    ctx.scale(flipH ? -1 : 1, flipV ? -1 : 1);
  }
  if (rot !== 0) {
    ctx.rotate((rot * Math.PI) / 180);
  }
  ctx.drawImage(source, -srcW / 2, -srcH / 2, srcW, srcH);
  ctx.restore();

  return canvas;
}

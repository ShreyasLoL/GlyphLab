// GlyphLab Automated Node + PowerShell 7 / 5.1 Fixture & Exporter Verification Suite
// Runs directly in pure Node.js (zero DOM shims) and executes generated commands
// live in both `pwsh` (PowerShell 7+) and `powershell` (Windows PowerShell 5.1).

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import zlib from "node:zlib";
import { CHARSETS, COLOR_THEMES, DEFAULT_SETTINGS, PRESETS } from "../src/presets.js";
import { generateAsciiFrame, renderFrameToCanvas } from "../src/engine.js";
import { sanitizeSettings } from "../src/storage.js";
import {
  exportAnsWithRunner,
  frameToAnsi,
  frameToBashCommand,
  frameToHtml,
  frameToPlainText,
  frameToPowerShellCommand,
  frameToSvg,
} from "../src/exporters.js";

let passed = 0;
let failed = 0;
const failures = [];

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed++;
    failures.push({ name, err });
    console.error(`  FAIL  ${name}`);
    console.error(`        ${err?.stack || err}`);
  }
}

/**
 * Helper to create a synthetic source pixel buffer matching extractSourcePixels() shape.
 */
function makeSrc(width, height, fillFn) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const [r, g, b, a = 255] = fillFn(x, y, width, height);
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = a;
    }
  }
  return {
    data,
    width,
    height,
    naturalWidth: width,
    naturalHeight: height,
  };
}

function makeSettings(patch = {}) {
  return { ...DEFAULT_SETTINGS, ...patch };
}

function stripAnsi(str) {
  // Strip all CSI escape sequences (SGR colors + DEC private modes like DECAWM ?7l/?7h)
  return str.replace(/\x1b\[[?0-9;]*[a-zA-Z]/g, "");
}

function assertValidFrameStructure(frame, label) {
  assert.ok(frame && typeof frame === "object", `${label}: frame must be an object`);
  assert.ok(Number.isFinite(frame.cols) && frame.cols >= 1 && frame.cols <= 1000, `${label}: finite cols in [1, 1000], got ${frame.cols}`);
  assert.ok(Number.isFinite(frame.rows) && frame.rows >= 1, `${label}: finite rows >= 1, got ${frame.rows}`);
  assert.ok(frame.rows <= 800, `${label}: rows should be clamped <= 800, got ${frame.rows}`);

  if (frame.isHalfBlock) {
    const subLen = frame.cols * frame.rows * 2;
    assert.equal(frame.topR.length, subLen, `${label}: topR length`);
    assert.equal(frame.topG.length, subLen, `${label}: topG length`);
    assert.equal(frame.topB.length, subLen, `${label}: topB length`);
    if (frame.topA) {
      assert.equal(frame.topA.length, subLen, `${label}: topA length`);
    }
  } else {
    const len = frame.cols * frame.rows;
    assert.equal(frame.chars.length, len, `${label}: chars length`);
    assert.equal(frame.fgR.length, len, `${label}: fgR length`);
    assert.equal(frame.fgG.length, len, `${label}: fgG length`);
    assert.equal(frame.fgB.length, len, `${label}: fgB length`);
    if (frame.alphaMask) {
      assert.equal(frame.alphaMask.length, len, `${label}: alphaMask length`);
    }
    for (let i = 0; i < len; i++) {
      assert.equal(typeof frame.chars[i], "string", `${label}: char[${i}] must be string`);
      assert.ok(frame.chars[i].length >= 1, `${label}: char[${i}] non-empty`);
      assert.ok(!Number.isNaN(frame.fgR[i]), `${label}: fgR[${i}] not NaN`);
    }
  }
}

function runShell(exe, psCmd) {
  // Windows CreateProcess limits command-line arguments to 32,767 chars (ENAMETOOLONG).
  // For large UHD single-line commands (>28 KB), feed via stdin (`-Command -`), matching
  // interactive terminal paste in both PowerShell 7 (pwsh) and Windows PowerShell 5.1.
  const useStdin = psCmd.length > 28000;
  const args = useStdin
    ? ["-NoProfile", "-NonInteractive", "-Command", "-"]
    : ["-NoProfile", "-NonInteractive", "-Command", psCmd];
  const res = spawnSync(exe, args, {
    encoding: "utf8",
    input: useStdin ? `${psCmd}\n` : undefined,
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
  if (res.error) {
    throw new Error(`Failed to spawn ${exe}: ${res.error.message}`);
  }
  return res;
}

function assertValidSvg(svg, label) {
  assert.equal(typeof svg, "string", `${label}: SVG must be string`);
  assert.ok(svg.trim().startsWith("<svg"), `${label}: starts with <svg`);
  assert.ok(svg.includes('xmlns="http://www.w3.org/2000/svg"'), `${label}: xmlns present`);
  assert.ok(svg.trim().endsWith("</svg>"), `${label}: ends with </svg>`);

  const vbMatch = svg.match(/viewBox="([^"]+)"/);
  assert.ok(vbMatch, `${label}: viewBox attribute present`);
  const nums = vbMatch[1].trim().split(/\s+/).map(Number);
  assert.equal(nums.length, 4, `${label}: viewBox has 4 numbers`);
  assert.ok(nums.every(Number.isFinite), `${label}: viewBox numbers finite`);
  assert.ok(nums[2] > 0 && nums[3] > 0, `${label}: viewBox width & height > 0`);

  // Verify no unescaped raw & inside XML (every & must be part of a valid XML entity)
  const badAmp = svg.match(/&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[0-9a-fA-F]+;)/g);
  assert.equal(badAmp, null, `${label}: found unescaped '&' in SVG: ${JSON.stringify(badAmp)}`);

  // Basic balanced tag check for <svg>, <text>, <tspan>
  const openText = (svg.match(/<text\b/g) || []).length;
  const closeText = (svg.match(/<\/text>/g) || []).length;
  assert.equal(openText, closeText, `${label}: balanced <text> tags`);
  const openTspan = (svg.match(/<tspan\b/g) || []).length;
  const closeTspan = (svg.match(/<\/tspan>/g) || []).length;
  assert.equal(openTspan, closeTspan, `${label}: balanced <tspan> tags`);
}

// ============================================================================
// 1. SYNTHETIC EDGE-CASE FIXTURES
// ============================================================================
console.log("\n[1] Synthetic Edge-Case Fixtures");

await test("1x1 single pixel image (all modes)", () => {
  const src1x1 = makeSrc(1, 1, () => [200, 120, 60, 255]);
  for (const charsetId of ["classic", "smooth", "full95", "shape95", "unicodeMax", "halfblock", "braille", "custom"]) {
    const frame = generateAsciiFrame(src1x1, makeSettings({ charsetId, columns: 40 }));
    assertValidFrameStructure(frame, `1x1:${charsetId}`);
  }
});

await test("Pure black & pure white images", () => {
  const blackSrc = makeSrc(64, 64, () => [0, 0, 0, 255]);
  const whiteSrc = makeSrc(64, 64, () => [255, 255, 255, 255]);

  // Dark theme: pure black should produce spaces, pure white should produce heavy ink
  const blackDark = generateAsciiFrame(blackSrc, makeSettings({ charsetId: "classic", themeId: "truecolor", columns: 40, ditherMode: "none" }));
  const whiteDark = generateAsciiFrame(whiteSrc, makeSettings({ charsetId: "classic", themeId: "truecolor", columns: 40, ditherMode: "none" }));
  assertValidFrameStructure(blackDark, "blackDark");
  assertValidFrameStructure(whiteDark, "whiteDark");
  assert.ok(blackDark.chars.every((c) => c === " "), "Pure black on dark theme should be all spaces");
  assert.ok(whiteDark.chars.every((c) => c !== " "), "Pure white on dark theme should be all non-space ink");

  // Braille pure black -> U+2800 (empty), pure white -> U+28FF (full 8 dots)
  const blackBraille = generateAsciiFrame(blackSrc, makeSettings({ charsetId: "braille", themeId: "truecolor", columns: 40, ditherMode: "none" }));
  const whiteBraille = generateAsciiFrame(whiteSrc, makeSettings({ charsetId: "braille", themeId: "truecolor", columns: 40, ditherMode: "none" }));
  assertValidFrameStructure(blackBraille, "blackBraille");
  assertValidFrameStructure(whiteBraille, "whiteBraille");
  assert.ok(blackBraille.chars.every((c) => c === "\u2800"), "Pure black in dark Braille should be U+2800");
  assert.ok(whiteBraille.chars.every((c) => c === "\u28ff"), "Pure white in dark Braille should be U+28FF");
});

await test("Ultra-wide 20:1 panorama (2000x100) and ultra-tall 1:5 screenshot (200x1000)", () => {
  const pano = makeSrc(2000, 100, (x, y, w) => [Math.round((x / w) * 255), 140, 200, 255]);
  const tall = makeSrc(200, 1000, (x, y, _w, h) => [80, Math.round((y / h) * 255), 220, 255]);

  for (const charsetId of ["smooth", "full95", "shape95", "unicodeMax", "halfblock", "braille"]) {
    const fPano = generateAsciiFrame(pano, makeSettings({ charsetId, columns: 240 }));
    assertValidFrameStructure(fPano, `pano:${charsetId}`);
    assert.ok(fPano.rows >= 1 && fPano.rows <= 40, `pano rows finite & reasonable, got ${fPano.rows}`);

    const fTall = generateAsciiFrame(tall, makeSettings({ charsetId, columns: 480 }));
    assertValidFrameStructure(fTall, `tall:${charsetId}`);
    assert.ok(fTall.rows <= 800, `tall 480-col rows clamped <= 800, got ${fTall.rows}`);
  }
});

await test("Transparent PNG alpha cutout (half a=0, half opaque) on Dark TrueColor, Editorial Paper, and Invert=true", () => {
  // Left half: fully transparent a=0 (even with white RGB underneath to test alpha gating!)
  // Right half: opaque mid-bright coral RGB(210, 95, 75, 255)
  const cutout = makeSrc(120, 80, (x, _y, w) => {
    if (x < w / 2) return [255, 255, 255, 0];
    return [210, 95, 75, 255];
  });

  const combos = [
    { name: "dark-truecolor", themeId: "truecolor", invert: false },
    { name: "dark-truecolor-invert", themeId: "truecolor", invert: true },
    { name: "editorial-paper", themeId: "paper", invert: false },
    { name: "editorial-paper-invert", themeId: "paper", invert: true },
  ];

  // ASCII classic, smooth, full95, shape95, unicodeMax
  for (const charsetId of ["classic", "smooth", "full95", "shape95", "unicodeMax"]) {
    for (const combo of combos) {
      const f = generateAsciiFrame(
        cutout,
        makeSettings({
          charsetId,
          columns: 60,
          themeId: combo.themeId,
          invert: combo.invert,
          edgeStrength: 60, // ensure Sobel does NOT draw strokes on transparent cells
        })
      );
      assertValidFrameStructure(f, `cutout:${charsetId}:${combo.name}`);
      assert.ok(f.alphaMask instanceof Uint8Array, `alphaMask missing for ${charsetId}:${combo.name}`);

      // Check safely inside left transparent half (x in 0..cols/2 - 2)
      const safeLeftEnd = Math.floor(f.cols / 2) - 2;
      const safeRightStart = Math.ceil(f.cols / 2) + 2;
      let rightNonSpace = 0;

      for (let y = 0; y < f.rows; y++) {
        for (let x = 0; x < safeLeftEnd; x++) {
          const i = y * f.cols + x;
          assert.equal(f.alphaMask[i], 0, `${charsetId}:${combo.name} transparent cell (${x},${y}) alphaMask must be 0`);
          assert.equal(f.chars[i], " ", `${charsetId}:${combo.name} transparent cell (${x},${y}) MUST be space, got "${f.chars[i]}"`);
        }
        for (let x = safeRightStart; x < f.cols; x++) {
          const i = y * f.cols + x;
          assert.equal(f.alphaMask[i], 1, `${charsetId}:${combo.name} opaque cell (${x},${y}) alphaMask must be 1`);
          if (f.chars[i] !== " ") rightNonSpace++;
        }
      }
      assert.ok(rightNonSpace > 0, `${charsetId}:${combo.name} opaque half should contain visible ink`);
    }
  }

  // Braille 2x4
  for (const combo of combos) {
    const f = generateAsciiFrame(
      cutout,
      makeSettings({
        charsetId: "braille",
        columns: 60,
        themeId: combo.themeId,
        invert: combo.invert,
      })
    );
    assertValidFrameStructure(f, `cutout:braille:${combo.name}`);
    assert.equal(f.isBraille, true, "Braille frame must set isBraille=true");
    assert.ok(f.alphaMask instanceof Uint8Array, `Braille alphaMask missing for ${combo.name}`);

    const safeLeftEnd = Math.floor(f.cols / 2) - 2;
    const safeRightStart = Math.ceil(f.cols / 2) + 2;
    let rightDots = 0;

    for (let y = 0; y < f.rows; y++) {
      for (let x = 0; x < safeLeftEnd; x++) {
        const i = y * f.cols + x;
        assert.equal(f.alphaMask[i], 0, `braille:${combo.name} transparent (${x},${y}) alphaMask=0`);
        assert.equal(f.chars[i], "\u2800", `braille:${combo.name} transparent (${x},${y}) MUST be U+2800, got U+${f.chars[i].charCodeAt(0).toString(16)}`);
      }
      for (let x = safeRightStart; x < f.cols; x++) {
        const i = y * f.cols + x;
        if (f.chars[i] !== "\u2800") rightDots++;
      }
    }
    assert.ok(rightDots > 0, `braille:${combo.name} opaque half should have active Braille dots`);
  }

  // Half-Block 2x
  for (const combo of combos) {
    const f = generateAsciiFrame(
      cutout,
      makeSettings({
        charsetId: "halfblock",
        columns: 60,
        themeId: combo.themeId,
        invert: combo.invert,
      })
    );
    assertValidFrameStructure(f, `cutout:halfblock:${combo.name}`);
    assert.ok(f.topA instanceof Uint8Array, `halfblock:${combo.name} must expose topA Uint8Array`);
    const safeLeftEnd = Math.floor(f.cols / 2) - 2;
    const safeRightStart = Math.ceil(f.cols / 2) + 2;
    for (let sy = 0; sy < f.rows * 2; sy++) {
      for (let x = 0; x < safeLeftEnd; x++) {
        assert.ok(f.topA[sy * f.cols + x] < 20, `halfblock:${combo.name} transparent subpixel (${x},${sy}) topA < 20`);
      }
      for (let x = safeRightStart; x < f.cols; x++) {
        assert.ok(f.topA[sy * f.cols + x] >= 200, `halfblock:${combo.name} opaque subpixel (${x},${sy}) topA >= 200`);
      }
    }
  }
});

// ============================================================================
// 2. MODE MATRIX & ENGINE FEATURES
// ============================================================================
console.log("\n[2] Mode Matrix, Braille, Sobel Edges, Preview Override, Presets");

// Rich synthetic portrait/geometric test card
const testCard = makeSrc(240, 180, (x, y, w, h) => {
  const cx = x - w * 0.5;
  const cy = y - h * 0.5;
  const dist = Math.hypot(cx, cy);
  if (Math.abs(x - w * 0.25) < 4) return [245, 245, 250, 255]; // vertical bright bar
  if (Math.abs(y - h * 0.22) < 4) return [240, 210, 80, 255]; // horizontal bright bar
  if (Math.abs(cx - cy) < 5 && dist < 70) return [80, 220, 255, 255]; // diagonal \ bar
  if (dist < 42) {
    const t = 1 - dist / 42;
    return [Math.round(60 + t * 195), Math.round(90 + t * 140), Math.round(180 + t * 70), 255];
  }
  return [Math.round((x / w) * 90), Math.round((y / h) * 70), 40, 255];
});

await test("Mode matrix: Standard ASCII, Studio Smooth, Half-Block 2x, Braille 2x4, Custom charset", () => {
  const fClassic = generateAsciiFrame(testCard, makeSettings({ charsetId: "classic", columns: 80 }));
  assertValidFrameStructure(fClassic, "classic");
  assert.equal(fClassic.isHalfBlock, false);
  assert.equal(Boolean(fClassic.isBraille), false);

  const fSmooth = generateAsciiFrame(testCard, makeSettings({ charsetId: "smooth", columns: 80 }));
  assertValidFrameStructure(fSmooth, "smooth");
  assert.ok(new Set(fSmooth.chars).size > 8, "Studio Smooth should use diverse glyphs");

  const fHalf = generateAsciiFrame(testCard, makeSettings({ charsetId: "halfblock", columns: 80 }));
  assertValidFrameStructure(fHalf, "halfblock");
  assert.equal(fHalf.isHalfBlock, true);

  const fBraille = generateAsciiFrame(testCard, makeSettings({ charsetId: "braille", columns: 80 }));
  assertValidFrameStructure(fBraille, "braille");
  assert.equal(fBraille.isBraille, true);
  let nonEmptyBraille = 0;
  for (const ch of fBraille.chars) {
    const cp = ch.codePointAt(0);
    assert.ok(cp >= 0x2800 && cp <= 0x28ff, `Braille char out of range: U+${cp.toString(16)}`);
    if (cp > 0x2800) nonEmptyBraille++;
  }
  assert.ok(nonEmptyBraille > fBraille.chars.length * 0.2, "Braille frame should contain active dot patterns");

  const customChars = " .:+*#";
  const allowed = new Set(Array.from(customChars));
  const fCustom = generateAsciiFrame(testCard, makeSettings({ charsetId: "custom", customChars, columns: 80 }));
  assertValidFrameStructure(fCustom, "custom");
  for (const ch of fCustom.chars) {
    assert.ok(allowed.has(ch), `Custom charset emitted unexpected char: "${ch}"`);
  }
});

await test("Directional Sobel edge strokes (edgeStrength=60)", () => {
  // High-contrast white rectangle + diagonal triangle on pure black background
  const edgeSrc = makeSrc(240, 180, (x, y) => {
    const inRect = x >= 30 && x <= 110 && y >= 30 && y <= 140;
    const inDiag = x >= 135 && x <= 215 && y >= 40 && y <= 140 && (x - 135) > (y - 40);
    return inRect || inDiag ? [255, 255, 255, 255] : [0, 0, 0, 255];
  });

  // Use custom charset WITHOUT | _ / \ so any directional stroke MUST come from Sobel!
  const baseSettings = makeSettings({
    charsetId: "custom",
    customChars: " .:+*#@",
    columns: 90,
    ditherMode: "none",
    edgeStrength: 0,
  });
  const fNoEdge = generateAsciiFrame(edgeSrc, baseSettings);
  const fEdge = generateAsciiFrame(edgeSrc, { ...baseSettings, edgeStrength: 60 });

  assertValidFrameStructure(fEdge, "sobel60");
  const edgeGlyphs = new Set(["|", "_", "/", "\\"]);
  const noEdgeCount = fNoEdge.chars.filter((c) => edgeGlyphs.has(c)).length;
  const edgeCounts = { "|": 0, _: 0, "/": 0, "\\": 0 };
  for (const c of fEdge.chars) {
    if (c in edgeCounts) edgeCounts[c]++;
  }
  const totalEdges = edgeCounts["|"] + edgeCounts._ + edgeCounts["/"] + edgeCounts["\\"];
  assert.equal(noEdgeCount, 0, "edgeStrength=0 should emit zero directional edge strokes");
  assert.ok(totalEdges >= 20, `edgeStrength=60 should emit directional edge strokes, got ${JSON.stringify(edgeCounts)}`);
  assert.ok(edgeCounts["|"] > 0 && edgeCounts._ > 0, `Expected both vertical | and horizontal _ strokes, got ${JSON.stringify(edgeCounts)}`);
});

await test("Fast preview overrideColumns option & curated presets", () => {
  const fPreview = generateAsciiFrame(testCard, makeSettings({ columns: 360 }), { overrideColumns: 140 });
  assertValidFrameStructure(fPreview, "preview-140");
  assert.equal(fPreview.cols, 140, "overrideColumns=140 must produce 140 columns");

  assert.ok(CHARSETS.braille && CHARSETS.braille.isBraille, "CHARSETS.braille must exist with isBraille=true");
  assert.ok(CHARSETS.full95, "CHARSETS.full95 must exist");
  assert.ok(CHARSETS.shape95 && CHARSETS.shape95.isShapeMatch, "CHARSETS.shape95 must exist with isShapeMatch=true");
  assert.ok(CHARSETS.unicodeMax, "CHARSETS.unicodeMax must exist");
  const presetIds = new Set(PRESETS.map((p) => p.id));
  assert.ok(presetIds.has("max-browser"), "PRESETS must include max-browser");
  assert.ok(presetIds.has("max-powershell"), "PRESETS must include max-powershell");
  assert.ok(presetIds.has("terminal-uhd"), "PRESETS must include terminal-uhd");
  assert.ok(presetIds.has("braille-hd"), "PRESETS must include braille-hd");
  assert.ok(presetIds.has("shape-95"), "PRESETS must include shape-95");
  assert.ok("edgeStrength" in DEFAULT_SETTINGS, "DEFAULT_SETTINGS must include edgeStrength");

  for (const id of ["full95", "shape95", "unicodeMax"]) {
    const clean = sanitizeSettings({ charsetId: id }, DEFAULT_SETTINGS);
    assert.equal(clean.charsetId, id, `sanitizeSettings must preserve charsetId="${id}"`);
  }
  assert.equal(sanitizeSettings({ columns: 1000 }, DEFAULT_SETTINGS).columns, 1000, "sanitizeSettings must preserve columns=1000");
  assert.equal(sanitizeSettings({ columns: 2500 }, DEFAULT_SETTINGS).columns, 1000, "sanitizeSettings must clamp columns > 1000 to 1000");
});

await test("full95: exact 95 unique printable ASCII chars (32..126) & works across all themes", () => {
  const chars = Array.from(CHARSETS.full95.chars);
  assert.equal(chars.length, 95, `full95 must have exact 95 chars, got ${chars.length}`);
  const unique = new Set(chars);
  assert.equal(unique.size, 95, `full95 must have 95 unique chars, got ${unique.size}`);

  const codes = new Set(chars.map((c) => c.charCodeAt(0)));
  for (let code = 32; code <= 126; code++) {
    assert.ok(codes.has(code), `full95 missing printable ASCII char code ${code} (${String.fromCharCode(code)})`);
  }

  // Full 0..255 horizontal ramp to ensure wide dynamic coverage across all themes
  const rampSrc = makeSrc(256, 32, (x) => [x, x, x, 255]);
  for (const themeId of Object.keys(COLOR_THEMES)) {
    const frame = generateAsciiFrame(
      rampSrc,
      makeSettings({
        charsetId: "full95",
        themeId,
        columns: 120,
        ditherMode: "none",
        blackFloor: 0,
        contrast: 0,
      })
    );
    assertValidFrameStructure(frame, `full95:${themeId}`);
    for (const ch of frame.chars) {
      const code = ch.charCodeAt(0);
      assert.ok(code >= 32 && code <= 126, `full95:${themeId} emitted non-printable-ASCII char code ${code}`);
    }
    assert.ok(new Set(frame.chars).size >= 60, `full95:${themeId} should span >=60 unique chars on full ramp`);
  }
});

await test("shape95 (2x3 sub-cell): pure 7-bit ASCII (32..126), shape contract, all themes, extreme ratios", () => {
  const fShape = generateAsciiFrame(
    testCard,
    makeSettings({
      charsetId: "shape95",
      columns: 124,
      ditherMode: "none",
      edgeStrength: 24,
      detailBoost: 36,
    })
  );
  assertValidFrameStructure(fShape, "shape95:testCard");
  assert.equal(fShape.isShapeMatch, true, "shape95 must set isShapeMatch=true");
  assert.equal(fShape.isHalfBlock, false, "shape95 must set isHalfBlock=false");
  assert.equal(fShape.isBraille, false, "shape95 must set isBraille=false");

  for (const ch of fShape.chars) {
    assert.equal(ch.length, 1, `shape95 char must be single UTF-16 code unit, got "${ch}"`);
    const code = ch.charCodeAt(0);
    assert.ok(code >= 32 && code <= 126, `shape95 emitted non-7-bit-ASCII code ${code}`);
  }
  assert.ok(new Set(fShape.chars).size >= 15, `shape95 should match diverse ASCII shapes, got ${new Set(fShape.chars).size}`);

  // All themes
  for (const themeId of Object.keys(COLOR_THEMES)) {
    const fTheme = generateAsciiFrame(testCard, makeSettings({ charsetId: "shape95", themeId, columns: 80 }));
    assertValidFrameStructure(fTheme, `shape95:${themeId}`);
    for (const ch of fTheme.chars) {
      const code = ch.charCodeAt(0);
      assert.ok(code >= 32 && code <= 126, `shape95:${themeId} char out of 32..126: ${code}`);
    }
  }

  // Pure black -> all spaces, pure white -> heavy non-space ink on dark theme
  const blackSrc = makeSrc(64, 64, () => [0, 0, 0, 255]);
  const whiteSrc = makeSrc(64, 64, () => [255, 255, 255, 255]);
  const fBlack = generateAsciiFrame(blackSrc, makeSettings({ charsetId: "shape95", themeId: "truecolor", columns: 40 }));
  const fWhite = generateAsciiFrame(whiteSrc, makeSettings({ charsetId: "shape95", themeId: "truecolor", columns: 40 }));
  assert.ok(fBlack.chars.every((c) => c === " "), "shape95 pure black on dark theme must be all spaces");
  assert.ok(fWhite.chars.every((c) => c !== " "), "shape95 pure white on dark theme must be non-space");
});

await test("unicodeMax: >130 unique single-width glyphs reaching solid block density", () => {
  const chars = Array.from(CHARSETS.unicodeMax.chars);
  const unique = new Set(chars);
  assert.ok(unique.size > 130, `unicodeMax must contain >130 unique glyphs, got ${unique.size}`);
  assert.equal(chars.length, unique.size, "unicodeMax ramp must not contain duplicate characters");
  assert.equal(chars[0], " ", "unicodeMax must start with space (0% density)");
  assert.equal(chars[chars.length - 1], "█", "unicodeMax must end with solid full block █ (100% density)");

  // Ensure no astral/emoji characters (all BMP single-width glyphs)
  for (const ch of chars) {
    assert.equal(ch.length, 1, `unicodeMax glyph "${ch}" must be single BMP code unit (no surrogate pairs/emoji)`);
    const cp = ch.codePointAt(0);
    assert.ok(cp >= 0x20 && cp <= 0xffff, `unicodeMax glyph out of BMP range: U+${cp.toString(16)}`);
  }

  // Sweep a 0..255 full-range luminance gradient at 200 cols with no dither/blackFloor/contrast
  const gradSrc = makeSrc(400, 40, (x, _y, w) => {
    const v = Math.round((x / (w - 1)) * 255);
    return [v, v, v, 255];
  });
  const fGrad = generateAsciiFrame(
    gradSrc,
    makeSettings({
      charsetId: "unicodeMax",
      themeId: "truecolor",
      columns: 200,
      ditherMode: "none",
      blackFloor: 0,
      contrast: 0,
      detailBoost: 0,
    })
  );
  assertValidFrameStructure(fGrad, "unicodeMax:gradient");
  const used = new Set(fGrad.chars);
  assert.ok(used.size > 130, `unicodeMax gradient should span >130 unique glyphs, got ${used.size}`);
  assert.ok(used.has(" "), "unicodeMax gradient should reach 0% space");
  assert.ok(used.has("█"), "unicodeMax gradient should reach 100% solid block █");
});

// ============================================================================
// 3. EXPORTER VERIFICATION (SVG, BASH, POWERSHELL 7 + 5.1, COLOR-MERGE)
// ============================================================================
console.log("\n[3] Exporters (SVG, Bash, PowerShell 7 & 5.1, UHD Color-Merge)");

await test("frameToSvg: valid XML/SVG, viewBox, escaping <>&\", non-empty tspan/rect across ASCII, Braille, Half-Block", () => {
  // Custom charset containing XML-hostile characters < > & "
  const hostileSettings = makeSettings({
    charsetId: "custom",
    customChars: ' .<>&"#@',
    columns: 48,
    ditherMode: "none",
  });
  const fAscii = generateAsciiFrame(testCard, hostileSettings);
  const svgAscii = frameToSvg(fAscii, hostileSettings, {
    transparentBg: false,
    padding: 24,
    title: 'Test <Art> & "Quotes"',
  });
  assertValidSvg(svgAscii, "svg:ascii-hostile");
  assert.ok(svgAscii.includes("<tspan"), "ASCII SVG must contain <tspan> elements");
  // Verify at least one escaped entity from the custom ramp or title
  assert.ok(
    svgAscii.includes("&lt;") || svgAscii.includes("&gt;") || svgAscii.includes("&amp;") || svgAscii.includes("&quot;"),
    "SVG must properly XML-escape special characters"
  );

  // Braille SVG
  const brailleSettings = makeSettings({ charsetId: "braille", columns: 48 });
  const fBraille = generateAsciiFrame(testCard, brailleSettings);
  const svgBraille = frameToSvg(fBraille, brailleSettings, { transparentBg: true });
  assertValidSvg(svgBraille, "svg:braille");
  assert.ok(svgBraille.includes("<tspan"), "Braille SVG must contain <tspan> elements");

  // Half-Block SVG
  const halfSettings = makeSettings({ charsetId: "halfblock", columns: 48 });
  const fHalf = generateAsciiFrame(testCard, halfSettings);
  const svgHalf = frameToSvg(fHalf, halfSettings, { transparentBg: false });
  assertValidSvg(svgHalf, "svg:halfblock");
  assert.ok(svgHalf.includes("<rect"), "Half-Block SVG must contain <rect> elements");
  const rectCount = (svgHalf.match(/<rect\b/g) || []).length;
  assert.ok(rectCount > 10, `Half-Block SVG should emit multiple <rect> cells, got ${rectCount}`);

  // Full ASCII 95, Shape-Matched 95, and Max Unicode SVGs (contain < > & " XML chars!)
  for (const charsetId of ["full95", "shape95", "unicodeMax"]) {
    const s = makeSettings({ charsetId, columns: 64, ditherMode: "none" });
    const f = generateAsciiFrame(testCard, s);
    const svg = frameToSvg(f, s, { transparentBg: false, padding: 20, title: `SVG ${charsetId}` });
    assertValidSvg(svg, `svg:${charsetId}`);
    assert.ok(svg.includes("<tspan"), `${charsetId} SVG must contain <tspan> elements`);
  }

  // Also ensure frameToHtml & frameToPlainText work on Braille and Half-Block
  const htmlBraille = frameToHtml(fBraille, brailleSettings, "Braille");
  assert.ok(htmlBraille.includes("<!doctype html>"));
  const plainBraille = frameToPlainText(fBraille);
  assert.ok(plainBraille.length > 0);
});

await test("frameToBashCommand: single-line command, zero unescaped newlines, valid gzip+base64 round-trip", async () => {
  for (const [label, patch] of [
    ["ascii", { charsetId: "classic", columns: 64 }],
    ["full95", { charsetId: "full95", columns: 64 }],
    ["shape95", { charsetId: "shape95", columns: 64 }],
    ["unicodeMax", { charsetId: "unicodeMax", columns: 64 }],
    ["braille", { charsetId: "braille", columns: 64 }],
    ["uhd-halfblock", { charsetId: "halfblock", columns: 240 }],
  ]) {
    const f = generateAsciiFrame(testCard, makeSettings(patch));
    const bashCmd = await frameToBashCommand(f);
    assert.equal(typeof bashCmd, "string", `${label}: bashCmd string`);
    assert.ok(!bashCmd.includes("\n") && !bashCmd.includes("\r"), `${label}: bash command must be single-line`);
    assert.ok(bashCmd.includes("base64 -d"), `${label}: bash command decodes base64`);

    const m = bashCmd.match(/echo '([A-Za-z0-9+/=]+)'/);
    assert.ok(m, `${label}: bash command contains clean base64 payload`);
    const rawBuf = Buffer.from(m[1], "base64");
    const decoded = bashCmd.includes("gunzip") ? zlib.gunzipSync(rawBuf).toString("utf8") : rawBuf.toString("utf8");
    assert.ok(decoded.includes("\x1b["), `${label}: decoded ANSI contains escape sequences`);
    assert.equal(decoded.trimEnd().split("\n").length, f.rows, `${label}: decoded line count equals frame.rows`);
  }
});

await test("UHD ANSI color-merge optimization significantly reduces byte length on wide gradients", async () => {
  // Smooth horizontal 24-bit color gradient ideal for color-merge testing
  const gradientSrc = makeSrc(480, 120, (x, y, w, h) => [
    Math.round((x / w) * 255),
    Math.round((y / h) * 180 + 40),
    Math.round(((w - x) / w) * 255),
    255,
  ]);

  for (const charsetId of ["halfblock", "smooth"]) {
    const f = generateAsciiFrame(gradientSrc, makeSettings({ charsetId, columns: 240, ditherMode: "none" }));
    const rawNoMerge = frameToAnsi(f, "\x1b", { colorMergeDelta: 0 });
    const merged8 = frameToAnsi(f, "\x1b", { colorMergeDelta: 8 });
    const merged12 = frameToAnsi(f, "\x1b", { colorMergeDelta: 12 });

    const d8Savings = 1 - merged8.length / rawNoMerge.length;
    const d12Savings = 1 - merged12.length / rawNoMerge.length;

    // Also verify auto color-merge in frameToBashCommand & frameToPowerShellCommand at 240 cols
    const bashNoMerge = await frameToBashCommand(f, { colorMergeDelta: 0 });
    const bashAuto = await frameToBashCommand(f);
    const psNoMerge = await frameToPowerShellCommand(f, { colorMergeDelta: 0 });
    const psAuto = await frameToPowerShellCommand(f);
    const cmdSavings = 1 - bashAuto.length / bashNoMerge.length;

    console.log(
      `        [${charsetId} 240c] raw=${rawNoMerge.length}B, d8=${merged8.length}B (${(d8Savings * 100).toFixed(1)}% saved), d12=${merged12.length}B (${(d12Savings * 100).toFixed(1)}% saved), bashAuto=${bashAuto.length}B vs ${bashNoMerge.length}B (${(cmdSavings * 100).toFixed(1)}% saved)`
    );

    assert.ok(
      merged8.length < rawNoMerge.length * 0.75,
      `${charsetId}: colorMergeDelta=8 should cut ANSI size >25%, got ${(d8Savings * 100).toFixed(1)}%`
    );
    assert.ok(
      merged12.length < rawNoMerge.length * 0.65,
      `${charsetId}: colorMergeDelta=12 should cut ANSI size >35%, got ${(d12Savings * 100).toFixed(1)}%`
    );
    assert.ok(
      bashAuto.length < bashNoMerge.length * 0.75 && psAuto.length < psNoMerge.length * 0.75,
      `${charsetId}: auto UHD command should be >25% smaller than colorMergeDelta=0`
    );
    // Stripped text must remain identical!
    assert.equal(stripAnsi(merged8), stripAnsi(rawNoMerge), `${charsetId}: stripped text must be identical after color-merge`);
  }
});

await test("frameToPowerShellCommand live execution in BOTH PowerShell 7 (pwsh) and Windows PowerShell 5.1 (powershell)", async () => {
  const cases = [
    { name: "ASCII-64", src: testCard, patch: { charsetId: "classic", columns: 64 } },
    { name: "Full95-64", src: testCard, patch: { charsetId: "full95", columns: 64 } },
    { name: "Shape95-64", src: testCard, patch: { charsetId: "shape95", columns: 64 } },
    { name: "UnicodeMax-64", src: testCard, patch: { charsetId: "unicodeMax", columns: 64 } },
    { name: "Braille-80", src: testCard, patch: { charsetId: "braille", columns: 80 } },
    { name: "HalfBlock-UHD-240", src: testCard, patch: { charsetId: "halfblock", columns: 240 } },
    {
      name: "HalfBlock-AlphaCutout",
      src: makeSrc(80, 40, (x, _y, w) => (x < w / 2 ? [0, 0, 0, 0] : [220, 120, 60, 255])),
      patch: { charsetId: "halfblock", columns: 40 },
    },
  ];

  for (const tc of cases) {
    const frame = generateAsciiFrame(tc.src, makeSettings(tc.patch));
    const expectedAnsi = frameToAnsi(frame, "\x1b") + "\n";
    const expectedStripped = stripAnsi(expectedAnsi);
    const psCmd = await frameToPowerShellCommand(frame);

    assert.ok(!psCmd.includes("\n") && !psCmd.includes("\r"), `${tc.name}: PS command must be single-line`);

    for (const exe of ["pwsh", "powershell"]) {
      const res = runShell(exe, psCmd);
      assert.equal(res.status, 0, `${tc.name} in ${exe}: exit code ${res.status}, stderr: ${res.stderr}`);
      assert.ok(res.stdout.includes("\x1b["), `${tc.name} in ${exe}: stdout must contain ANSI escape codes`);

      // Normalize \r\n -> \n just in case Windows console translates newlines
      const actualNormalized = res.stdout.replace(/\r\n/g, "\n");
      const actualStripped = stripAnsi(actualNormalized);

      assert.equal(
        actualStripped,
        expectedStripped,
        `${tc.name} in ${exe}: stripped stdout text mismatch (expected len=${expectedStripped.length}, got len=${actualStripped.length})`
      );
    }
  }
});

// ============================================================================
// 4. MAX RESOLUTION (1000-COL, DECAWM, ADAPTIVE COMPRESSION, 16K EXPORT CAP)
// ============================================================================
console.log("\n[4] Max Resolution (1000-Col, DECAWM, Adaptive Compression, 16K Export Cap)");

await test("1000-col Standard ASCII, 1000-col Half-Block 2x (1000x1400+ px), and max-browser / max-powershell presets", () => {
  // Portrait aspect matching Studio Portrait (640x760 -> 1000 * 1.1875 * 0.59 = 701 rows -> 1000x1402 half-block px)
  const portraitSrc = makeSrc(640, 760, (x, y, w, h) => {
    const dx = (x - w * 0.5) / (w * 0.45);
    const dy = (y - h * 0.46) / (h * 0.42);
    const d = Math.hypot(dx, dy);
    const lum = Math.max(0, Math.min(255, Math.round((1 - d * 0.65) * 240)));
    return [lum, Math.round(lum * 0.85), Math.min(255, Math.round(lum * 0.72 + 40)), 255];
  });
  // Ultra-tall 1:3 portrait to verify rows clamp cleanly to <= 800 even at 1000 cols
  const tallSrc = makeSrc(300, 900, (x, y, w, h) => [
    Math.round((x / w) * 255),
    Math.round((y / h) * 255),
    160,
    255,
  ]);

  const t0 = performance.now();
  const fAscii1000 = generateAsciiFrame(portraitSrc, makeSettings({ charsetId: "smooth", columns: 1000 }));
  const tAsciiMs = performance.now() - t0;
  assertValidFrameStructure(fAscii1000, "1000c:smooth");
  assert.equal(fAscii1000.cols, 1000, "1000-col ASCII should produce exact 1000 cols");
  assert.ok(fAscii1000.rows >= 650 && fAscii1000.rows <= 800, `1000c portrait rows expected in [650,800], got ${fAscii1000.rows}`);

  const t1 = performance.now();
  const fHalf1000 = generateAsciiFrame(portraitSrc, makeSettings({ charsetId: "halfblock", columns: 1000 }));
  const tHalfMs = performance.now() - t1;
  assertValidFrameStructure(fHalf1000, "1000c:halfblock");
  assert.equal(fHalf1000.cols, 1000, "1000-col Half-Block should produce exact 1000 cols");
  const effHeight = fHalf1000.sampleRows || fHalf1000.rows * 2;
  assert.ok(effHeight >= 1400, `1000-col Half-Block portrait must exceed 1400 effective vertical pixels, got ${effHeight}`);
  assert.ok(fHalf1000.rows <= 800, `1000-col Half-Block rows clamped <= 800, got ${fHalf1000.rows}`);

  // Clamp enforcement: columns > 1000 and ultra-tall rows > 800
  const fClamped = generateAsciiFrame(tallSrc, makeSettings({ charsetId: "classic", columns: 1400 }));
  assertValidFrameStructure(fClamped, "1400c:clamped");
  assert.equal(fClamped.cols, 1000, "columns > 1000 must clamp to 1000");
  assert.equal(fClamped.rows, 800, "ultra-tall 1000-col rows must clamp cleanly to 800");

  // Curated max-browser & max-powershell presets
  const maxBrowserPreset = PRESETS.find((p) => p.id === "max-browser");
  const maxPsPreset = PRESETS.find((p) => p.id === "max-powershell");
  assert.ok(maxBrowserPreset, "max-browser preset must exist");
  assert.ok(maxPsPreset, "max-powershell preset must exist");

  const fMaxBrowser = generateAsciiFrame(portraitSrc, makeSettings(maxBrowserPreset.patch));
  assertValidFrameStructure(fMaxBrowser, "preset:max-browser");
  assert.equal(fMaxBrowser.cols, 800, "max-browser preset must render 800 cols");

  const fMaxPs = generateAsciiFrame(portraitSrc, makeSettings(maxPsPreset.patch));
  assertValidFrameStructure(fMaxPs, "preset:max-powershell");
  assert.equal(fMaxPs.cols, 400, "max-powershell preset must render 400 cols");
  assert.equal(fMaxPs.isHalfBlock, true, "max-powershell preset must use Half-Block 2x");
  assert.ok((fMaxPs.sampleRows || fMaxPs.rows * 2) >= 540, `max-powershell effective height >= 540, got ${fMaxPs.sampleRows || fMaxPs.rows * 2}`);

  console.log(
    `        [1000-col] smooth=${fAscii1000.cols}x${fAscii1000.rows} (${tAsciiMs.toFixed(1)}ms), halfblock=${fHalf1000.cols}x${effHeight}px (${tHalfMs.toFixed(1)}ms), max-browser=${fMaxBrowser.cols}x${fMaxBrowser.rows}, max-powershell=${fMaxPs.cols}x${fMaxPs.rows * 2}px`
  );
});

await test("16K PNG export backing cap (maxBacking=16000) vs 8192 live preview cap + run-batching", () => {
  const portraitSrc = makeSrc(320, 380, (x, y, w, h) => [
    Math.round((x / w) * 200) & 0xf0,
    Math.round((y / h) * 200) & 0xf0,
    128,
    255,
  ]);
  const settings = makeSettings({ charsetId: "smooth", columns: 1000, fontSize: 10, lineHeight: 1.02, letterSpacing: 0 });
  const frame = generateAsciiFrame(portraitSrc, settings);

  function makeMockCanvas() {
    let fillRectCalls = 0;
    let fillTextCalls = 0;
    const ctx = {
      save() {},
      restore() {},
      scale() {},
      clip() {},
      setTransform() {},
      clearRect() {},
      fillRect() { fillRectCalls++; },
      fillText() { fillTextCalls++; },
      beginPath() {},
      closePath() {},
      moveTo() {},
      lineTo() {},
      quadraticCurveTo() {},
      arc() {},
      fill() {},
      measureText: () => ({ width: 6 }),
      font: "",
      fillStyle: "",
      textBaseline: "",
      textAlign: "",
    };
    return {
      width: 0,
      height: 0,
      style: {},
      getContext: () => ctx,
      getStats: () => ({ fillRectCalls, fillTextCalls }),
    };
  }

  // Live preview default maxBacking = 8192
  const liveCanvas = makeMockCanvas();
  const liveLayout = renderFrameToCanvas(liveCanvas, frame, settings, { scale: 2 });
  assert.ok(Number.isFinite(liveCanvas.width) && Number.isFinite(liveCanvas.height), "live canvas dims finite");
  assert.equal(Math.max(liveCanvas.width, liveCanvas.height), 8192, `live preview backing should clamp to 8192px, got ${liveCanvas.width}x${liveCanvas.height}`);
  assert.ok(liveLayout.artW > 0 && liveLayout.artH > 0, "liveLayout artW/artH > 0");
  // Verify colored fillText run-batching reduces calls well below cols*rows
  const liveStats = liveCanvas.getStats();
  assert.ok(liveStats.fillTextCalls < frame.cols * frame.rows * 0.6, `Expected fillText run-batching <60% of cells, got ${liveStats.fillTextCalls} vs ${frame.cols * frame.rows}`);

  // 16K export maxBacking = 16000 at 8x
  const exportCanvas = makeMockCanvas();
  renderFrameToCanvas(exportCanvas, frame, settings, { scale: 8, padding: 28, maxBacking: 16000 });
  assert.equal(Math.max(exportCanvas.width, exportCanvas.height), 16000, `16K export backing should clamp to exact 16000px, got ${exportCanvas.width}x${exportCanvas.height}`);
  assert.ok(exportCanvas.width <= 16384 && exportCanvas.height <= 16384, "16K backing stays inside Chrome 16,384px limit");

  // Half-Block 2x fillRect run-batching check
  const hbSettings = makeSettings({ charsetId: "halfblock", columns: 400, ditherMode: "none" });
  const hbFrame = generateAsciiFrame(portraitSrc, hbSettings);
  const hbCanvas = makeMockCanvas();
  renderFrameToCanvas(hbCanvas, hbFrame, hbSettings, { scale: 2 });
  const hbStats = hbCanvas.getStats();
  const totalSubPixels = hbFrame.cols * hbFrame.rows * 2;
  assert.ok(hbStats.fillRectCalls < totalSubPixels * 0.5, `Expected Half-Block fillRect batching <50% of subpixels, got ${hbStats.fillRectCalls} vs ${totalSubPixels}`);
});

await test("DECAWM no-wrap guard (?7l/?7h), exportAnsWithRunner, and live pwsh + powershell 5.1 at 400c Half-Block & 600c ASCII", async () => {
  // Narrow <=120 cols should omit DECAWM by default
  const narrowFrame = generateAsciiFrame(testCard, makeSettings({ charsetId: "classic", columns: 100 }));
  const narrowAnsi = frameToAnsi(narrowFrame, "\x1b");
  assert.ok(!narrowAnsi.includes("\x1b[?7l") && !narrowAnsi.includes("\x1b[?7h"), "cols<=120 should omit DECAWM by default");

  // Wide >120 cols should emit DECAWM unless noWrapGuard: false
  const wideFrame = generateAsciiFrame(testCard, makeSettings({ charsetId: "classic", columns: 200 }));
  const wideAnsi = frameToAnsi(wideFrame, "\x1b");
  assert.ok(wideAnsi.startsWith("\x1b[?7l") && wideAnsi.endsWith("\x1b[?7h"), "cols>120 must wrap in DECAWM ?7l / ?7h");
  const wideNoGuard = frameToAnsi(wideFrame, "\x1b", { noWrapGuard: false });
  assert.ok(!wideNoGuard.includes("\x1b[?7l") && !wideNoGuard.includes("\x1b[?7h"), "noWrapGuard:false must omit DECAWM");

  // exportAnsWithRunner helper check on 400c Max PowerShell preset
  const maxPsPreset = PRESETS.find((p) => p.id === "max-powershell");
  const f400Hb = generateAsciiFrame(testCard, makeSettings(maxPsPreset.patch));
  const ansPkg = exportAnsWithRunner(f400Hb, { filename: "Studio Portrait" });
  assert.equal(ansPkg.filename, "Studio-Portrait.ans");
  assert.ok(ansPkg.bytes > 1000, "exportAnsWithRunner bytes > 1000");
  assert.ok(ansPkg.content.startsWith("\x1b[?7l") && ansPkg.content.includes("\x1b[?7h"), ".ans content must include DECAWM guards");
  assert.ok(ansPkg.psRunner.includes("Get-Content -Raw"), "exportAnsWithRunner psRunner uses Get-Content -Raw");
  assert.ok(ansPkg.bashRunner.includes("cat "), "exportAnsWithRunner bashRunner uses cat");

  // Live PowerShell 7 (pwsh) + Windows PowerShell 5.1 (powershell) verification on:
  // 1) 400-col max-powershell Half-Block 2x frame
  // 2) 600-col Standard ASCII frame
  const f600Ascii = generateAsciiFrame(testCard, makeSettings({ charsetId: "smooth", columns: 600 }));
  const liveCases = [
    { name: "MaxPowerShell-400-HalfBlock", frame: f400Hb },
    { name: "ASCII-600-Smooth", frame: f600Ascii },
  ];

  for (const tc of liveCases) {
    const expectedAnsi = frameToAnsi(tc.frame, "\x1b") + "\n";
    const expectedStripped = stripAnsi(expectedAnsi);
    const psCmd = await frameToPowerShellCommand(tc.frame);
    assert.ok(!psCmd.includes("\n") && !psCmd.includes("\r"), `${tc.name}: PS command single-line`);

    for (const exe of ["pwsh", "powershell"]) {
      const res = runShell(exe, psCmd);
      assert.equal(res.status, 0, `${tc.name} in ${exe}: exit code ${res.status}, stderr: ${res.stderr}`);
      assert.ok(res.stdout.includes("\x1b[?7l"), `${tc.name} in ${exe}: stdout must emit DECAWM disable \\x1b[?7l`);
      assert.ok(res.stdout.includes("\x1b[?7h"), `${tc.name} in ${exe}: stdout must emit DECAWM restore \\x1b[?7h`);

      const actualNormalized = res.stdout.replace(/\r\n/g, "\n");
      const actualStripped = stripAnsi(actualNormalized);
      assert.equal(
        actualStripped,
        expectedStripped,
        `${tc.name} in ${exe}: stripped text mismatch (expected=${expectedStripped.length}, got=${actualStripped.length})`
      );
    }
    console.log(
      `        [${tc.name}] ${tc.frame.cols}x${tc.frame.rows}, psCmd=${(psCmd.length / 1024).toFixed(1)} KB, pwsh+powershell exit 0 + DECAWM + exact text OK`
    );
  }
});

await test("Adaptive colorMergeDelta drastically compresses 400-col Half-Block and 800-col Smooth UHD terminal commands", async () => {
  const uhdGrad = makeSrc(960, 240, (x, y, w, h) => [
    Math.round((x / w) * 255),
    Math.round((y / h) * 200 + 30),
    Math.round(((w - x) / w) * 255),
    255,
  ]);

  const cases = [
    { name: "400c-HalfBlock", patch: { charsetId: "halfblock", columns: 400, ditherMode: "none" } },
    { name: "800c-Smooth", patch: { charsetId: "smooth", columns: 800, ditherMode: "none" } },
  ];

  for (const tc of cases) {
    const f = generateAsciiFrame(uhdGrad, makeSettings(tc.patch));
    const psRaw = await frameToPowerShellCommand(f, { colorMergeDelta: 0 });
    const psAuto = await frameToPowerShellCommand(f);
    const bashRaw = await frameToBashCommand(f, { colorMergeDelta: 0 });
    const bashAuto = await frameToBashCommand(f);

    const psSavings = 1 - psAuto.length / psRaw.length;
    const bashSavings = 1 - bashAuto.length / bashRaw.length;

    console.log(
      `        [${tc.name}] PS: ${(psRaw.length / 1024).toFixed(1)}KB -> ${(psAuto.length / 1024).toFixed(1)}KB (${(psSavings * 100).toFixed(1)}% saved) | Bash: ${(bashRaw.length / 1024).toFixed(1)}KB -> ${(bashAuto.length / 1024).toFixed(1)}KB (${(bashSavings * 100).toFixed(1)}% saved)`
    );

    assert.ok(
      psAuto.length < psRaw.length * 0.5,
      `${tc.name}: adaptive PS command must compress >50% vs delta=0, got ${(psSavings * 100).toFixed(1)}%`
    );
    assert.ok(
      bashAuto.length < bashRaw.length * 0.5,
      `${tc.name}: adaptive Bash command must compress >50% vs delta=0, got ${(bashSavings * 100).toFixed(1)}%`
    );

    // Verify exact stripped text fidelity between delta=0 and adaptive auto-merged ANSI
    const ansiRaw = frameToAnsi(f, "\x1b", { colorMergeDelta: 0 });
    const ansiMerged = frameToAnsi(f, "\x1b", { colorMergeDelta: f.cols > 700 ? 26 : 16 });
    assert.equal(stripAnsi(ansiMerged), stripAnsi(ansiRaw), `${tc.name}: stripped text must match identically`);
  }
});

// ============================================================================
// SUMMARY
// ============================================================================
console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
if (failed > 0) {
  process.exitCode = 1;
}

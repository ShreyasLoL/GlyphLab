// Exporters: Plain Text, 24-bit TrueColor ANSI (Raw / Bash-Zsh / PowerShell),
// Scalable SVG Vector, Standalone Styled HTML, and High-Res 16K PNG (1x/2x/4x/8x).

import { renderFrameToCanvas } from "./engine.js";

const HALFBLOCK_ALPHA_THRESHOLD = 20;
const JETBRAINS_MONO_ADVANCE_RATIO = 0.6; // Exact JetBrains Mono advance (600 / 1000 UPM)
const JETBRAINS_MONO_ASCENT_RATIO = 0.82;

function isHalfBlockTransparent(frame, idx) {
  return Boolean(frame.topA && frame.topA[idx] < HALFBLOCK_ALPHA_THRESHOLD);
}

function isCellTransparent(frame, idx) {
  return Boolean(frame.alphaMask && frame.alphaMask[idx] === 0);
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

function colorDistL1(r1, g1, b1, r2, g2, b2) {
  return Math.abs(r1 - r2) + Math.abs(g1 - g2) + Math.abs(b1 - b2);
}

/**
 * Plain UTF-8 text (ideal for Discord, README, Notes, or plain terminal output).
 */
export function frameToPlainText(frame) {
  const lines = [];
  if (frame.isHalfBlock) {
    // Fallback luminance-based blocks for plain text when in half-block mode
    const ramp = " ░▒▓█";
    for (let y = 0; y < frame.rows; y++) {
      let line = "";
      const topRow = y * 2 * frame.cols;
      const botRow = (y * 2 + 1) * frame.cols;
      for (let x = 0; x < frame.cols; x++) {
        const ti = topRow + x;
        const bi = botRow + x;
        const topT = isHalfBlockTransparent(frame, ti);
        const botT = isHalfBlockTransparent(frame, bi);
        if (topT && botT) {
          line += " ";
          continue;
        }
        let r, g, b;
        if (topT) {
          r = frame.topR[bi];
          g = frame.topG[bi];
          b = frame.topB[bi];
        } else if (botT) {
          r = frame.topR[ti];
          g = frame.topG[ti];
          b = frame.topB[ti];
        } else {
          r = (frame.topR[ti] + frame.topR[bi]) / 2;
          g = (frame.topG[ti] + frame.topG[bi]) / 2;
          b = (frame.topB[ti] + frame.topB[bi]) / 2;
        }
        const l = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
        line += ramp[Math.min(4, Math.floor(l * 5))];
      }
      lines.push(line.replace(/[ \t]+$/, ""));
    }
    return lines.join("\n");
  }

  for (let y = 0; y < frame.rows; y++) {
    const start = y * frame.cols;
    let line = "";
    for (let x = 0; x < frame.cols; x++) {
      const i = start + x;
      if (isCellTransparent(frame, i)) {
        line += frame.isBraille ? "\u2800" : " ";
      } else {
        line += frame.chars[i];
      }
    }
    lines.push(line.replace(/[ \t]+$/, ""));
  }
  return lines.join("\n");
}

/**
 * Builds compact 24-bit TrueColor ANSI escape sequence string.
 * Supports UHD color-merge quantization (`colorMergeDelta > 0`) to cut escape overhead 3-5x
 * while preserving perceptual fidelity, DECAWM no-wrap guard (`frame.cols > 120` unless
 * `noWrapGuard: false`) so wide art never wraps in narrow terminals, and clean transparency.
 * escPrefix: "\x1b" for raw .ans files, "\\033" for bash printf, or "$e" for PowerShell.
 */
export function frameToAnsi(
  frame,
  escPrefix = "\x1b",
  { colorMergeDelta = 0, noWrapGuard } = {}
) {
  const delta = Math.max(0, Number(colorMergeDelta) || 0);
  const useNoWrap =
    noWrapGuard !== undefined ? Boolean(noWrapGuard) : frame.cols > 120;
  const reset = `${escPrefix}[0m`;
  const lines = [];

  if (frame.isHalfBlock) {
    for (let y = 0; y < frame.rows; y++) {
      const topRow = y * 2 * frame.cols;
      const botRow = (y * 2 + 1) * frame.cols;

      // Trim trailing fully-transparent cells
      let endCol = frame.cols - 1;
      if (frame.topA) {
        while (
          endCol >= 0 &&
          isHalfBlockTransparent(frame, topRow + endCol) &&
          isHalfBlockTransparent(frame, botRow + endCol)
        ) {
          endCol--;
        }
      }

      let line = "";
      let hasFg = false;
      let hasBg = false;
      let lfr = 0, lfg = 0, lfb = 0;
      let lbr = 0, lbg = 0, lbb = 0;

      for (let x = 0; x <= endCol; x++) {
        const ti = topRow + x;
        const bi = botRow + x;
        const topT = isHalfBlockTransparent(frame, ti);
        const botT = isHalfBlockTransparent(frame, bi);

        if (topT && botT) {
          if (hasFg || hasBg) {
            line += reset;
            hasFg = false;
            hasBg = false;
          }
          line += " ";
          continue;
        }

        if (!topT && botT) {
          const tr = frame.topR[ti], tg = frame.topG[ti], tb = frame.topB[ti];
          if (hasBg) {
            line += `${escPrefix}[0;38;2;${tr};${tg};${tb}m`;
            hasFg = true;
            hasBg = false;
            lfr = tr; lfg = tg; lfb = tb;
          } else if (!hasFg || colorDistL1(tr, tg, tb, lfr, lfg, lfb) > delta) {
            line += `${escPrefix}[38;2;${tr};${tg};${tb}m`;
            hasFg = true;
            lfr = tr; lfg = tg; lfb = tb;
          }
          line += "▀";
          continue;
        }

        if (topT && !botT) {
          const br = frame.topR[bi], bg = frame.topG[bi], bb = frame.topB[bi];
          if (hasBg) {
            line += `${escPrefix}[0;38;2;${br};${bg};${bb}m`;
            hasFg = true;
            hasBg = false;
            lfr = br; lfg = bg; lfb = bb;
          } else if (!hasFg || colorDistL1(br, bg, bb, lfr, lfg, lfb) > delta) {
            line += `${escPrefix}[38;2;${br};${bg};${bb}m`;
            hasFg = true;
            lfr = br; lfg = bg; lfb = bb;
          }
          line += "▄";
          continue;
        }

        const tr = frame.topR[ti], tg = frame.topG[ti], tb = frame.topB[ti];
        const br = frame.topR[bi], bg = frame.topG[bi], bb = frame.topB[bi];
        const fgChanged = !hasFg || colorDistL1(tr, tg, tb, lfr, lfg, lfb) > delta;
        const bgChanged = !hasBg || colorDistL1(br, bg, bb, lbr, lbg, lbb) > delta;

        if (fgChanged && bgChanged) {
          line += `${escPrefix}[38;2;${tr};${tg};${tb};48;2;${br};${bg};${bb}m`;
          hasFg = true;
          hasBg = true;
          lfr = tr; lfg = tg; lfb = tb;
          lbr = br; lbg = bg; lbb = bb;
        } else if (fgChanged) {
          line += `${escPrefix}[38;2;${tr};${tg};${tb}m`;
          hasFg = true;
          lfr = tr; lfg = tg; lfb = tb;
        } else if (bgChanged) {
          line += `${escPrefix}[48;2;${br};${bg};${bb}m`;
          hasBg = true;
          lbr = br; lbg = bg; lbb = bb;
        }
        line += "▀";
      }

      lines.push(line + reset);
    }
    const body = lines.join("\n");
    return useNoWrap ? `${escPrefix}[?7l${body}${escPrefix}[?7h` : body;
  }

  for (let y = 0; y < frame.rows; y++) {
    const start = y * frame.cols;
    let line = "";
    let hasFg = false;
    let lr = 0, lg = 0, lb = 0;

    // Trim trailing spaces and transparent cells to keep ANSI compact
    let endCol = frame.cols - 1;
    while (
      endCol >= 0 &&
      (isCellTransparent(frame, start + endCol) || frame.chars[start + endCol] === " ")
    ) {
      endCol--;
    }

    for (let x = 0; x <= endCol; x++) {
      const i = start + x;
      if (isCellTransparent(frame, i)) {
        if (hasFg) {
          line += reset;
          hasFg = false;
        }
        line += " ";
        continue;
      }

      const ch = frame.chars[i];
      if (ch === " " || (frame.isBraille && ch === "\u2800")) {
        line += ch;
        continue;
      }

      const r = frame.fgR[i], g = frame.fgG[i], b = frame.fgB[i];
      if (!hasFg || colorDistL1(r, g, b, lr, lg, lb) > delta) {
        line += `${escPrefix}[38;2;${r};${g};${b}m`;
        hasFg = true;
        lr = r; lg = g; lb = b;
      }
      line += ch;
    }

    lines.push(line + reset);
  }

  const body = lines.join("\n");
  return useNoWrap ? `${escPrefix}[?7l${body}${escPrefix}[?7h` : body;
}

function resolveAutoColorMergeDelta(frame, options) {
  if (options && options.colorMergeDelta !== undefined) {
    return Math.max(0, Number(options.colorMergeDelta) || 0);
  }
  if (frame.cols > 700) return 26;
  if (frame.cols > 450) return 20;
  if (frame.cols > 300) return 16;
  if (frame.cols > 200) return 12;
  if (frame.cols > 140) return 8;
  return 0;
}

/**
 * Compresses UTF-8 text with gzip and returns a single-line Base64 string.
 * Shrinks 24-bit TrueColor ANSI art by ~85-90% and eliminates all shell escaping issues.
 */
async function compressToBase64(text) {
  const bytes = new TextEncoder().encode(text);
  if (typeof CompressionStream === "function") {
    const cs = new CompressionStream("gzip");
    const writer = cs.writable.getWriter();
    const readPromise = new Response(cs.readable).arrayBuffer();
    writer.write(bytes);
    writer.close();
    const buf = await readPromise;
    return { compressed: true, b64: uint8ToBase64(new Uint8Array(buf)) };
  }
  return { compressed: false, b64: uint8ToBase64(bytes) };
}

function uint8ToBase64(bytes) {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/**
 * Single-line paste-ready Bash / Zsh / Fish command (zero quoting or newline bugs).
 * Automatically engages adaptive UHD color-merge (>140 cols) and DECAWM no-wrap guard (>120 cols)
 * unless overridden in options.
 */
export async function frameToBashCommand(frame, options = {}) {
  const colorMergeDelta = resolveAutoColorMergeDelta(frame, options);
  const raw =
    frameToAnsi(frame, "\x1b", {
      colorMergeDelta,
      noWrapGuard: options.noWrapGuard,
    }) + "\n";
  const { compressed, b64 } = await compressToBase64(raw);
  return compressed
    ? `echo '${b64}' | base64 -d | gunzip`
    : `echo '${b64}' | base64 -d`;
}

/**
 * Single-line paste-ready PowerShell command (works in PowerShell 5.1, PowerShell 7+, and Windows Terminal).
 * Zero multi-line prompt issues, zero escaping bugs, full 24-bit TrueColor + UTF-8 Half-Block/Braille support.
 * Automatically engages adaptive UHD color-merge (>140 cols) and DECAWM no-wrap guard (>120 cols)
 * unless overridden in options.
 */
export async function frameToPowerShellCommand(frame, options = {}) {
  const colorMergeDelta = resolveAutoColorMergeDelta(frame, options);
  const raw =
    frameToAnsi(frame, "\x1b", {
      colorMergeDelta,
      noWrapGuard: options.noWrapGuard,
    }) + "\n";
  const { compressed, b64 } = await compressToBase64(raw);
  if (compressed) {
    return `[Console]::OutputEncoding=[Text.Encoding]::UTF8;$m=[IO.MemoryStream]::new([Convert]::FromBase64String('${b64}'));[Console]::Write([IO.StreamReader]::new([IO.Compression.GZipStream]::new($m,[IO.Compression.CompressionMode]::Decompress)).ReadToEnd())`;
  }
  return `[Console]::OutputEncoding=[Text.Encoding]::UTF8;[Console]::Write([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}')))`;
}

/**
 * Builds a raw 24-bit TrueColor .ans file payload (with DECAWM no-wrap guard for >120 cols)
 * alongside zero-lag PowerShell and Bash runner commands for unlimited-size 1000-col art.
 */
export function exportAnsWithRunner(frame, options = {}) {
  const cleanBase =
    String(options.filename || "glyphlab")
      .replace(/\.ans$/i, "")
      .replace(/[^a-z0-9._-]+/gi, "-")
      .replace(/^-+|-+$/g, "") || "glyphlab";
  const filename = `${cleanBase}.ans`;
  const colorMergeDelta =
    options.colorMergeDelta !== undefined
      ? Math.max(0, Number(options.colorMergeDelta) || 0)
      : 0;
  const content =
    frameToAnsi(frame, "\x1b", {
      colorMergeDelta,
      noWrapGuard: options.noWrapGuard,
    }) + "\n";
  const bytes = new TextEncoder().encode(content).length;
  return {
    filename,
    content,
    bytes,
    psRunner: `Get-Content -Raw -Encoding UTF8 '${filename}'`,
    bashRunner: `cat '${filename}'`,
  };
}

/**
 * Clean, valid, Figma-importable standalone SVG vector export with exact JetBrains Mono metrics.
 * - Standard ASCII & Braille: run-batched `<tspan fill="rgb(...)">` inside `<text xml:space="preserve">`, skipping transparent cells.
 * - Half-Block 2x: horizontally run-merged crisp `<rect>` cells, skipping transparent sub-pixels.
 */
export function frameToSvg(
  frame,
  settings = {},
  { transparentBg = false, padding = 24, title = "GlyphLab Art" } = {}
) {
  const fontSize = Number.isFinite(settings?.fontSize) ? settings.fontSize : 10;
  const lineHeight = Number.isFinite(settings?.lineHeight) ? settings.lineHeight : 1.02;
  const letterSpacing = Number.isFinite(settings?.letterSpacing) ? settings.letterSpacing : 0;
  const pad = Math.max(0, Number(padding) || 0);

  const lineHeightPx = Math.max(4, fontSize * lineHeight);
  const charAdvance = Math.max(1, fontSize * JETBRAINS_MONO_ADVANCE_RATIO + letterSpacing);
  const artW = frame.cols * charAdvance;
  const artH = frame.rows * lineHeightPx;
  const svgW = round2(Math.max(1, artW + pad * 2));
  const svgH = round2(Math.max(1, artH + pad * 2));
  const bg = frame.theme?.bg || "#0b0b0e";

  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${svgW} ${svgH}" width="${svgW}" height="${svgH}">`,
    `<title>${escapeXml(title)}</title>`,
  ];

  if (!transparentBg) {
    parts.push(`<rect width="${svgW}" height="${svgH}" fill="${escapeXml(bg)}"/>`);
  }

  if (frame.isHalfBlock) {
    const sampleRows = frame.sampleRows || frame.rows * 2;
    const subH = lineHeightPx / 2;
    const hStr = round2(subH);
    parts.push(`<g shape-rendering="crispEdges">`);

    for (let sy = 0; sy < sampleRows; sy++) {
      const rowOff = sy * frame.cols;
      const py = round2(pad + sy * subH);
      let x = 0;

      while (x < frame.cols) {
        const idx = rowOff + x;
        if (isHalfBlockTransparent(frame, idx)) {
          x++;
          continue;
        }
        const r = frame.topR[idx];
        const g = frame.topG[idx];
        const b = frame.topB[idx];
        const runStart = x;
        x++;

        while (x < frame.cols) {
          const nextIdx = rowOff + x;
          if (
            isHalfBlockTransparent(frame, nextIdx) ||
            frame.topR[nextIdx] !== r ||
            frame.topG[nextIdx] !== g ||
            frame.topB[nextIdx] !== b
          ) {
            break;
          }
          x++;
        }

        const rx = round2(pad + runStart * charAdvance);
        const rw = round2((x - runStart) * charAdvance);
        parts.push(
          `<rect x="${rx}" y="${py}" width="${rw}" height="${hStr}" fill="rgb(${r},${g},${b})"/>`
        );
      }
    }

    parts.push(`</g>`);
  } else {
    const ascent = fontSize * JETBRAINS_MONO_ASCENT_RATIO;
    const letterSpacingAttr =
      letterSpacing !== 0 ? ` letter-spacing="${round2(letterSpacing)}"` : "";
    parts.push(
      `<g font-family="'JetBrains Mono', 'Cascadia Code', Consolas, monospace" font-size="${round2(fontSize)}" font-weight="500"${letterSpacingAttr}>`
    );

    for (let y = 0; y < frame.rows; y++) {
      const start = y * frame.cols;

      // Trim leading & trailing empty/transparent cells on this line
      let firstCol = 0;
      while (firstCol < frame.cols) {
        const idx = start + firstCol;
        const ch = frame.chars[idx];
        if (
          !isCellTransparent(frame, idx) &&
          ch !== " " &&
          !(frame.isBraille && ch === "\u2800")
        ) {
          break;
        }
        firstCol++;
      }
      if (firstCol >= frame.cols) continue;

      let lastCol = frame.cols - 1;
      while (lastCol > firstCol) {
        const idx = start + lastCol;
        const ch = frame.chars[idx];
        if (
          !isCellTransparent(frame, idx) &&
          ch !== " " &&
          !(frame.isBraille && ch === "\u2800")
        ) {
          break;
        }
        lastCol--;
      }

      const py = round2(pad + y * lineHeightPx + ascent);
      const lineX = round2(pad + firstCol * charAdvance);
      let spans = "";
      let runColor = "";
      let runText = "";
      let runStartCol = firstCol;
      let runNeedsX = false;

      const flush = () => {
        if (!runText) return;
        const xAttr = runNeedsX ? ` x="${round2(pad + runStartCol * charAdvance)}"` : "";
        spans += `<tspan${xAttr} fill="${runColor}">${escapeXml(runText)}</tspan>`;
        runText = "";
        runColor = "";
        runNeedsX = false;
      };

      let hadGap = false;
      for (let x = firstCol; x <= lastCol; x++) {
        const i = start + x;
        const ch = frame.chars[i];
        const transparent = isCellTransparent(frame, i);
        const blankBraille = Boolean(frame.isBraille && ch === "\u2800");

        if (transparent || blankBraille) {
          flush();
          hadGap = true;
          continue;
        }

        if (ch === " ") {
          // Preserve opaque inline spaces inside an active run; skip across transparent gaps
          if (runText) {
            runText += " ";
          } else {
            hadGap = true;
          }
          continue;
        }

        const color = `rgb(${frame.fgR[i]},${frame.fgG[i]},${frame.fgB[i]})`;
        if (runText && !hadGap && color === runColor) {
          runText += ch;
        } else {
          flush();
          runColor = color;
          runText = ch;
          runStartCol = x;
          runNeedsX = hadGap;
          hadGap = false;
        }
      }
      flush();

      if (spans) {
        parts.push(`<text x="${lineX}" y="${py}" xml:space="preserve">${spans}</text>`);
      }
    }

    parts.push(`</g>`);
  }

  parts.push(`</svg>`);
  return parts.join("\n");
}

/**
 * Self-contained standalone HTML page preserving exact colors and typography.
 */
export function frameToHtml(frame, settings, title = "GlyphLab Art") {
  const safeTitle = escapeXml(title);
  const bg = frame.theme.bg;
  const rowsHtml = [];

  if (frame.isHalfBlock) {
    for (let y = 0; y < frame.rows; y++) {
      const topRow = y * 2 * frame.cols;
      const botRow = (y * 2 + 1) * frame.cols;
      let row = "";
      for (let x = 0; x < frame.cols; x++) {
        const ti = topRow + x;
        const bi = botRow + x;
        const topT = isHalfBlockTransparent(frame, ti);
        const botT = isHalfBlockTransparent(frame, bi);
        if (topT && botT) {
          row += " ";
        } else if (!topT && botT) {
          const fg = `rgb(${frame.topR[ti]},${frame.topG[ti]},${frame.topB[ti]})`;
          row += `<span style="color:${fg}">▀</span>`;
        } else if (topT && !botT) {
          const bgg = `rgb(${frame.topR[bi]},${frame.topG[bi]},${frame.topB[bi]})`;
          row += `<span style="color:${bgg}">▄</span>`;
        } else {
          const fg = `rgb(${frame.topR[ti]},${frame.topG[ti]},${frame.topB[ti]})`;
          const bgg = `rgb(${frame.topR[bi]},${frame.topG[bi]},${frame.topB[bi]})`;
          row += `<span style="color:${fg};background:${bgg}">▀</span>`;
        }
      }
      rowsHtml.push(row);
    }
  } else {
    for (let y = 0; y < frame.rows; y++) {
      const start = y * frame.cols;
      let row = "";
      let runColor = "";
      let runText = "";
      const flush = () => {
        if (!runText) return;
        row += `<span style="color:${runColor}">${escapeXml(runText)}</span>`;
        runText = "";
      };
      for (let x = 0; x < frame.cols; x++) {
        const i = start + x;
        if (isCellTransparent(frame, i)) {
          flush();
          row += frame.isBraille ? "\u2800" : " ";
          continue;
        }
        const ch = frame.chars[i];
        const col = `rgb(${frame.fgR[i]},${frame.fgG[i]},${frame.fgB[i]})`;
        if (ch === " ") {
          runText += " ";
        } else if (col === runColor) {
          runText += ch;
        } else {
          flush();
          runColor = col;
          runText = ch;
        }
      }
      flush();
      rowsHtml.push(row);
    }
  }

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${safeTitle} — GlyphLab</title>
<style>
  html,body{margin:0;min-height:100vh;background:${bg};display:grid;place-items:center;padding:24px;box-sizing:border-box;}
  pre{margin:0;font-family:"JetBrains Mono","Cascadia Code",Consolas,monospace;font-size:${settings.fontSize}px;line-height:${settings.lineHeight};letter-spacing:${settings.letterSpacing}px;white-space:pre;}
</style>
</head>
<body>
<pre>${rowsHtml.join("\n")}</pre>
</body>
</html>`;
}

/**
 * Exports a crisp high-resolution PNG Blob (1x, 2x, 4x, or 8x scale, up to 16,000px 16K).
 */
export function exportFramePng(
  frame,
  settings,
  {
    scale = 2,
    transparentBg = false,
    terminalChrome = false,
    title = "glyphlab",
    maxBacking = 16000,
  } = {}
) {
  const off = document.createElement("canvas");
  renderFrameToCanvas(off, frame, settings, {
    scale,
    padding: 28,
    transparentBg,
    terminalChrome,
    title,
    maxBacking,
  });
  return new Promise((resolve) => {
    off.toBlob((blob) => resolve(blob), "image/png");
  });
}

export function triggerDownload(content, filename, mimeType = "text/plain;charset=utf-8") {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function escapeXml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Exporters: Plain Text, 24-bit TrueColor ANSI (Raw / Bash-Zsh / PowerShell),
// Standalone Styled HTML, and High-Res PNG (1x/2x/3x, optional transparent or terminal frame).

import { renderFrameToCanvas } from "./engine.js";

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
        const r = (frame.topR[ti] + frame.topR[bi]) / 2;
        const g = (frame.topG[ti] + frame.topG[bi]) / 2;
        const b = (frame.topB[ti] + frame.topB[bi]) / 2;
        const l = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
        line += ramp[Math.min(4, Math.floor(l * 5))];
      }
      lines.push(line.replace(/\s+$/, ""));
    }
    return lines.join("\n");
  }

  for (let y = 0; y < frame.rows; y++) {
    const start = y * frame.cols;
    let line = "";
    for (let x = 0; x < frame.cols; x++) {
      line += frame.chars[start + x];
    }
    lines.push(line.replace(/\s+$/, ""));
  }
  return lines.join("\n");
}

/**
 * Builds compact 24-bit TrueColor ANSI escape sequence string.
 * escPrefix: "\x1b" for raw .ans files, "\\033" for bash printf, or "$e" for PowerShell.
 */
export function frameToAnsi(frame, escPrefix = "\x1b") {
  const reset = `${escPrefix}[0m`;
  const lines = [];

  if (frame.isHalfBlock) {
    for (let y = 0; y < frame.rows; y++) {
      const topRow = y * 2 * frame.cols;
      const botRow = (y * 2 + 1) * frame.cols;
      let line = "";
      let lastKey = "";
      for (let x = 0; x < frame.cols; x++) {
        const ti = topRow + x;
        const bi = botRow + x;
        const tr = frame.topR[ti], tg = frame.topG[ti], tb = frame.topB[ti];
        const br = frame.topR[bi], bg = frame.topG[bi], bb = frame.topB[bi];
        const key = `${tr},${tg},${tb};${br},${bg},${bb}`;
        if (key !== lastKey) {
          line += `${escPrefix}[38;2;${tr};${tg};${tb};48;2;${br};${bg};${bb}m`;
          lastKey = key;
        }
        line += "▀";
      }
      lines.push(line + reset);
    }
    return lines.join("\n");
  }

  for (let y = 0; y < frame.rows; y++) {
    const start = y * frame.cols;
    let line = "";
    let lastKey = "";
    // Trim trailing spaces to keep ANSI compact
    let endCol = frame.cols - 1;
    while (endCol >= 0 && frame.chars[start + endCol] === " ") endCol--;

    for (let x = 0; x <= endCol; x++) {
      const i = start + x;
      const ch = frame.chars[i];
      if (ch === " ") {
        line += " ";
        continue;
      }
      const r = frame.fgR[i], g = frame.fgG[i], b = frame.fgB[i];
      const key = `${r},${g},${b}`;
      if (key !== lastKey) {
        line += `${escPrefix}[38;2;${r};${g};${b}m`;
        lastKey = key;
      }
      line += ch;
    }
    lines.push(line + reset);
  }

  return lines.join("\n");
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
    writer.write(bytes);
    writer.close();
    const buf = await new Response(cs.readable).arrayBuffer();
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
 */
export async function frameToBashCommand(frame) {
  const raw = frameToAnsi(frame, "\x1b") + "\n";
  const { compressed, b64 } = await compressToBase64(raw);
  return compressed
    ? `echo '${b64}' | base64 -d | gunzip`
    : `echo '${b64}' | base64 -d`;
}

/**
 * Single-line paste-ready PowerShell command (works in PowerShell 5.1, PowerShell 7+, and Windows Terminal).
 * Zero multi-line prompt issues, zero escaping bugs, full 24-bit TrueColor + UTF-8 Half-Block support.
 */
export async function frameToPowerShellCommand(frame) {
  const raw = frameToAnsi(frame, "\x1b") + "\n";
  const { compressed, b64 } = await compressToBase64(raw);
  if (compressed) {
    return `[Console]::OutputEncoding=[Text.Encoding]::UTF8;$m=[IO.MemoryStream]::new([Convert]::FromBase64String('${b64}'));[Console]::Write([IO.StreamReader]::new([IO.Compression.GZipStream]::new($m,[IO.Compression.CompressionMode]::Decompress)).ReadToEnd())`;
  }
  return `[Console]::OutputEncoding=[Text.Encoding]::UTF8;[Console]::Write([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}')))`;
}

/**
 * Self-contained standalone HTML page preserving exact colors and typography.
 */
export function frameToHtml(frame, settings, title = "GlyphLab Art") {
  const safeTitle = escapeHtml(title);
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
        const fg = `rgb(${frame.topR[ti]},${frame.topG[ti]},${frame.topB[ti]})`;
        const bgg = `rgb(${frame.topR[bi]},${frame.topG[bi]},${frame.topB[bi]})`;
        row += `<span style="color:${fg};background:${bgg}">▀</span>`;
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
        row += `<span style="color:${runColor}">${escapeHtml(runText)}</span>`;
        runText = "";
      };
      for (let x = 0; x < frame.cols; x++) {
        const i = start + x;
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
 * Exports a crisp high-resolution PNG Blob (1x, 2x, or 3x scale).
 */
export function exportFramePng(frame, settings, { scale = 2, transparentBg = false, terminalChrome = false, title = "glyphlab" } = {}) {
  const off = document.createElement("canvas");
  renderFrameToCanvas(off, frame, settings, {
    scale,
    padding: 28,
    transparentBg,
    terminalChrome,
    title,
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

function escapeHtml(str) {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

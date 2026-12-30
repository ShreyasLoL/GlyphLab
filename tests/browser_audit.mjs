// GlyphLab Headless Chrome (CDP) Visual, Layout & Interactive Audit
// Launches Chrome at 1440x900 @ 2x DPR, drives the live app at http://localhost:4173,
// verifies zero console/page errors, zero layout shift, zoom-independent Terminal dock &
// artboard frame label at 480 HD (~25% zoom), Source transforms, Braille, Sobel,
// Terminal UHD, Custom Preset localStorage persistence across reload, and Export popover.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const CHROME_PATH = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const TARGET_URL = process.env.GLYPHLAB_URL || "http://localhost:4173/";
const SCREENSHOT_DIR =
  process.env.SCREENSHOT_DIR ||
  "C:\\Users\\Shreyas\\.gemini\\antigravity\\brain\\f31ccc65-f667-4b15-bc41-ab957e20f50b";
const CDP_PORT = 9222 + Math.floor(Math.random() * 400);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
  }

  async connect() {
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      ws.addEventListener("open", () => resolve());
      ws.addEventListener("error", (err) => reject(new Error(`CDP WebSocket error: ${err.message || err}`)));
      ws.addEventListener("message", (ev) => {
        const msg = JSON.parse(typeof ev.data === "string" ? ev.data : ev.data.toString());
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve: res, reject: rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) rej(new Error(`CDP ${msg.error.code}: ${msg.error.message}`));
          else res(msg.result);
        } else if (msg.method) {
          const handlers = this.listeners.get(msg.method);
          if (handlers) {
            for (const h of handlers) h(msg.params);
          }
        }
      });
    });
  }

  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      const detail = res.exceptionDetails.exception?.description || res.exceptionDetails.text;
      throw new Error(`Page eval exception: ${detail}`);
    }
    return res.result?.value;
  }

  async screenshot(filename) {
    const { data } = await this.send("Page.captureScreenshot", {
      format: "png",
      fromSurface: true,
    });
    const outPath = path.join(SCREENSHOT_DIR, filename);
    fs.writeFileSync(outPath, Buffer.from(data, "base64"));
    return outPath;
  }

  close() {
    if (this.ws) {
      try {
        this.ws.close();
      } catch {}
    }
  }
}

async function waitForCdpTarget(port, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (res.ok) {
        const list = await res.json();
        const page = list.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
        if (page) return page;
      }
    } catch {}
    await sleep(150);
  }
  throw new Error(`Timed out waiting for Chrome CDP on port ${port}`);
}

async function main() {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "glyphlab-cdp-"));

  const chrome = spawn(
    CHROME_PATH,
    [
      "--headless=new",
      "--disable-gpu-sandbox",
      "--no-first-run",
      "--no-default-browser-check",
      "--window-size=1440,900",
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${userDataDir}`,
      "about:blank",
    ],
    { stdio: "ignore", windowsHide: true }
  );

  let client = null;
  const consoleErrors = [];
  const uncaughtExceptions = [];
  const screenshots = [];
  let passed = 0;
  let failed = 0;

  async function test(name, fn) {
    try {
      await fn();
      passed++;
      console.log(`  PASS  ${name}`);
    } catch (err) {
      failed++;
      console.error(`  FAIL  ${name}`);
      console.error(`        ${err?.stack || err}`);
    }
  }

  try {
    const target = await waitForCdpTarget(CDP_PORT);
    client = new CDPClient(target.webSocketDebuggerUrl);
    await client.connect();

    await client.send("Page.enable");
    await client.send("Runtime.enable");
    await client.send("Emulation.setDeviceMetricsOverride", {
      width: 1440,
      height: 900,
      deviceScaleFactor: 2,
      mobile: false,
    });
    await client.send("Browser.grantPermissions", {
      origin: new URL(TARGET_URL).origin,
      permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"],
    });

    client.on("Runtime.consoleAPICalled", (params) => {
      if (params.type === "error") {
        const text = (params.args || []).map((a) => a.value ?? a.description ?? "").join(" ");
        consoleErrors.push(text);
      }
    });
    client.on("Runtime.exceptionThrown", (params) => {
      const desc = params.exceptionDetails?.exception?.description || params.exceptionDetails?.text || "Unknown exception";
      uncaughtExceptions.push(desc);
    });

    // Load GlyphLab with fresh clean localStorage
    await client.send("Page.navigate", { url: TARGET_URL });
    await sleep(600);
    await client.eval(`(async () => {
      localStorage.clear();
      await document.fonts.ready;
    })()`);
    await client.send("Page.reload", { ignoreCache: true });
    await sleep(900);
    await client.eval(`(async () => {
      await document.fonts.ready;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    })()`);

    // Screenshot 1: Default Studio view
    screenshots.push({
      path: await client.screenshot("audit_01_studio_default.png"),
      caption: "Default Studio 1440x900 view with transforms and presets",
    });

    // ------------------------------------------------------------------------
    // TEST 1: Initial render & Zero Layout Shift on Copy text / Copy terminal
    // ------------------------------------------------------------------------
    await test("Zero layout shift (delta === 0) on Copy text and Copy terminal", async () => {
      const measure = async () =>
        client.eval(`(() => {
          const ids = ["copy-plain-btn", "copy-terminal-btn", "export-trigger-btn"];
          const out = {};
          for (const id of ids) {
            const r = document.getElementById(id).getBoundingClientRect();
            out[id] = { x: r.x, y: r.y, w: r.width, h: r.height };
          }
          return out;
        })()`);

      const beforePlain = await measure();
      await client.eval(`document.getElementById("copy-plain-btn").click()`);
      await sleep(120);
      const afterPlain = await measure();

      for (const id of Object.keys(beforePlain)) {
        for (const k of ["x", "y", "w", "h"]) {
          const delta = Math.abs(afterPlain[id][k] - beforePlain[id][k]);
          assert.equal(delta, 0, `Copy text caused layout shift on #${id}.${k}: delta=${delta}`);
        }
      }

      const beforeTerm = await measure();
      await client.eval(`document.getElementById("copy-terminal-btn").click()`);
      await sleep(220);
      const afterTerm = await measure();

      for (const id of Object.keys(beforeTerm)) {
        for (const k of ["x", "y", "w", "h"]) {
          const delta = Math.abs(afterTerm[id][k] - beforeTerm[id][k]);
          assert.equal(delta, 0, `Copy terminal caused layout shift on #${id}.${k}: delta=${delta}`);
        }
      }
    });

    // ------------------------------------------------------------------------
    // TEST 2: CRITICAL ZOOM-INDEPENDENCE CHECK (Terminal mode + 480 HD ~25%)
    // ------------------------------------------------------------------------
    await test("CRITICAL: Terminal mode + 480 HD (~25% zoom) keeps Terminal dock & artboard label full-size and in-viewport", async () => {
      await client.eval(`(() => {
        document.querySelector('button[data-view="terminal"]').click();
        document.querySelector('button[data-cols="480"]').click();
      })()`);
      await sleep(700);
      await client.eval(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))`);

      const metrics = await client.eval(`(() => {
        const rect = (el) => {
          const r = el.getBoundingClientRect();
          return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
        };
        const dock = document.getElementById("terminal-dock");
        const ansBtn = document.getElementById("terminal-bar-ans-btn");
        const copyBtn = document.getElementById("terminal-bar-copy-btn");
        const shellSeg = document.getElementById("terminal-shell-seg");
        const widthSeg = document.getElementById("terminal-width-seg");
        const uhdHint = document.getElementById("terminal-uhd-hint");
        const hud = document.querySelector(".stage-hud");
        const labelRow = document.getElementById("artboard-label-row");
        const labelText = document.getElementById("artboard-label");
        const zoomText = document.getElementById("hud-zoom-reset").textContent.trim();
        const labelStyle = getComputedStyle(labelText);
        const dockStyle = getComputedStyle(dock);
        return {
          zoomText,
          dockVisible: dockStyle.display !== "none" && parseFloat(dockStyle.opacity) > 0.5,
          dock: rect(dock),
          ansBtn: rect(ansBtn),
          copyBtn: rect(copyBtn),
          shellSeg: rect(shellSeg),
          widthSeg: rect(widthSeg),
          uhdHintText: uhdHint ? uhdHint.textContent.trim() : "",
          uhdHintHidden: uhdHint ? uhdHint.classList.contains("is-hidden") : true,
          hud: rect(hud),
          labelRow: rect(labelRow),
          labelText: rect(labelText),
          labelFontSize: parseFloat(labelStyle.fontSize),
          labelVisible: getComputedStyle(labelRow).display !== "none" && parseFloat(getComputedStyle(labelRow).opacity) > 0.5,
        };
      })()`);

      console.log(
        `        [480 HD Terminal] zoom=${metrics.zoomText}, copyBtn=${metrics.copyBtn.width.toFixed(1)}x${metrics.copyBtn.height.toFixed(1)}, shellSeg=${metrics.shellSeg.width.toFixed(1)}x${metrics.shellSeg.height.toFixed(1)}, labelRow=${metrics.labelRow.width.toFixed(1)}x${metrics.labelRow.height.toFixed(1)} (font=${metrics.labelFontSize}px), hint="${metrics.uhdHintText}"`
      );

      const zoomPct = parseInt(metrics.zoomText, 10);
      assert.ok(zoomPct > 0 && zoomPct <= 45, `Expected zoomed-out 480 HD view <=45%, got ${metrics.zoomText}`);
      assert.equal(metrics.dockVisible, true, "Terminal dock must be visible in Terminal mode");

      // Terminal Save .ans & Copy Command buttons full-size & inside viewport
      assert.ok(metrics.ansBtn.height >= 22, `Save .ans button height must be >= 22px, got ${metrics.ansBtn.height}`);
      assert.ok(metrics.ansBtn.width >= 76, `Save .ans button width must be >= 76px, got ${metrics.ansBtn.width}`);
      assert.ok(
        metrics.ansBtn.left >= 0 && metrics.ansBtn.top >= 0 && metrics.ansBtn.right <= 1440 && metrics.ansBtn.bottom <= 900,
        `Save .ans button must be 100% inside 1440x900 viewport: ${JSON.stringify(metrics.ansBtn)}`
      );
      assert.ok(metrics.ansBtn.right <= metrics.copyBtn.left + 1, "Save .ans and Copy command must not overlap");

      assert.ok(metrics.copyBtn.height >= 22, `Copy command button height must be >= 22px, got ${metrics.copyBtn.height}`);
      assert.ok(metrics.copyBtn.width >= 80, `Copy command button width must be >= 80px, got ${metrics.copyBtn.width}`);
      assert.ok(
        metrics.copyBtn.left >= 0 && metrics.copyBtn.top >= 0 && metrics.copyBtn.right <= 1440 && metrics.copyBtn.bottom <= 900,
        `Copy command button must be 100% inside 1440x900 viewport: ${JSON.stringify(metrics.copyBtn)}`
      );

      // Shell selector full-size & inside viewport
      assert.ok(metrics.shellSeg.height >= 22, `Shell selector height must be >= 22px, got ${metrics.shellSeg.height}`);
      assert.ok(metrics.shellSeg.width >= 100, `Shell selector width must be >= 100px, got ${metrics.shellSeg.width}`);
      assert.ok(
        metrics.shellSeg.left >= 0 && metrics.shellSeg.top >= 0 && metrics.shellSeg.right <= 1440 && metrics.shellSeg.bottom <= 900,
        `Shell selector must be 100% inside 1440x900 viewport: ${JSON.stringify(metrics.shellSeg)}`
      );

      // Width selector & UHD hint
      assert.ok(metrics.widthSeg.height >= 22, `Width selector height must be >= 22px, got ${metrics.widthSeg.height}`);
      assert.equal(metrics.uhdHintHidden, false, "UHD hint should be visible at 480 cols Match UHD");
      assert.ok(metrics.uhdHintText.includes("480"), `UHD hint should mention 480c, got "${metrics.uhdHintText}"`);

      // Must not overlap stage HUD
      assert.ok(
        metrics.dock.bottom <= metrics.hud.top + 1,
        `Terminal dock (bottom=${metrics.dock.bottom}) overlaps stage HUD (top=${metrics.hud.top})`
      );

      // Artboard label row must remain readable full-size at ~25% zoom!
      assert.equal(metrics.labelVisible, true, ".artboard-label-row must be visible");
      assert.ok(metrics.labelRow.height >= 12, `.artboard-label-row height must remain readable >=12px at 25% zoom, got ${metrics.labelRow.height}`);
      assert.ok(metrics.labelFontSize >= 10, `#artboard-label fontSize must be >=10px, got ${metrics.labelFontSize}`);
      assert.ok(
        metrics.labelRow.top >= 40 && metrics.labelRow.bottom <= 900,
        `.artboard-label-row must remain visible inside stage viewport: ${JSON.stringify(metrics.labelRow)}`
      );

      // Also check zero layout shift on dock Copy command button
      const beforeDockBtn = await client.eval(`(() => {
        const r = document.getElementById("terminal-bar-copy-btn").getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width, h: r.height };
      })()`);
      await client.eval(`document.getElementById("terminal-bar-copy-btn").click()`);
      await sleep(200);
      const afterDockBtn = await client.eval(`(() => {
        const r = document.getElementById("terminal-bar-copy-btn").getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width, h: r.height };
      })()`);
      assert.equal(Math.abs(afterDockBtn.w - beforeDockBtn.w), 0, "Dock Copy command button must have 0px width shift");

      screenshots.push({
        path: await client.screenshot("audit_02_terminal_480hd.png"),
        caption: "Terminal mode at 480 HD with full-size dock and label",
      });
    });

    // ------------------------------------------------------------------------
    // TEST 3: 1000 MAX Columns + Export Popover (SVG Vector + exact 16,000 px 16K PNG Readout at 8x)
    // ------------------------------------------------------------------------
    await test("1000 MAX on Studio Portrait renders cleanly (<=8192 live backing) and Export popover 8x shows exact 16,000 px (16K)", async () => {
      await client.eval(`(() => {
        document.querySelector('button[data-view="studio"]').click();
        document.querySelector('button[data-cols="1000"]').click();
      })()`);
      await sleep(900);
      await client.eval(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))`);

      await client.eval(`(() => {
        document.getElementById("export-trigger-btn").click();
        document.querySelector('#png-scale-seg button[data-scale="8"]').click();
      })()`);
      await sleep(250);

      const exportState = await client.eval(`(() => {
        const pop = document.getElementById("export-popover");
        const svgBtn = document.getElementById("export-svg-btn");
        const pngHint = document.getElementById("png-size-hint").textContent.trim();
        const canvas = document.getElementById("ascii-canvas");
        const rPop = pop.getBoundingClientRect();
        const rSvg = svgBtn.getBoundingClientRect();
        const pills = [...document.querySelectorAll("#columns-quick-pills .quick-pill")].map((b) => {
          const r = b.getBoundingClientRect();
          return { text: b.textContent.trim(), w: r.width, h: r.height, overflow: b.scrollWidth > b.clientWidth + 1 };
        });
        return {
          cols: document.getElementById("val-columns").textContent.trim(),
          renderTime: document.getElementById("render-time").textContent.trim(),
          zoomText: document.getElementById("hud-zoom-reset").textContent.trim(),
          canvasW: canvas.width,
          canvasH: canvas.height,
          open: pop.getAttribute("aria-hidden") === "false",
          popRect: { left: rPop.left, top: rPop.top, right: rPop.right, bottom: rPop.bottom },
          svgText: svgBtn.textContent.trim(),
          svgHeight: rSvg.height,
          pngHint,
          pills,
        };
      })()`);

      console.log(
        `        [1000 MAX + 8x Export] cols=${exportState.cols}, render=${exportState.renderTime}, zoom=${exportState.zoomText}, liveBacking=${exportState.canvasW}x${exportState.canvasH}, pngHint="${exportState.pngHint}"`
      );
      assert.equal(exportState.cols, "1000", `Expected 1000 cols, got ${exportState.cols}`);
      assert.ok(
        Math.max(exportState.canvasW, exportState.canvasH) <= 8192,
        `Live backing canvas must clamp <= 8192px, got ${exportState.canvasW}x${exportState.canvasH}`
      );
      assert.equal(exportState.pills.length, 5, "Expected 5 quick resolution pills");
      for (const p of exportState.pills) {
        assert.equal(p.overflow, false, `Quick pill "${p.text}" must not clip/overflow`);
      }
      assert.equal(exportState.open, true, "Export popover should be open");
      assert.ok(exportState.svgText.includes("Download SVG"), "Export popover must include Download SVG");
      assert.ok(exportState.svgHeight >= 24, "Download SVG button must be visible");
      assert.ok(
        /16,000\s*px|16,000\s*[×x]/i.test(exportState.pngHint),
        `Expected exact 16,000 px (16K) readout at 1000 MAX 8x, got "${exportState.pngHint}"`
      );

      screenshots.push({
        path: await client.screenshot("audit_03_1000max_export_16k.png"),
        caption: "1000 MAX Studio Portrait with 8x 16,000 px export popover",
      });

      // Close popover
      await client.eval(`document.getElementById("export-trigger-btn").click()`);
      await sleep(150);
    });

    // ------------------------------------------------------------------------
    // TEST 4: Max PowerShell Preset in Terminal Mode + Max 16K Studio check
    // ------------------------------------------------------------------------
    await test("Max PowerShell preset in Terminal mode keeps Save .ans + Copy command full-size with zero clipping", async () => {
      await client.eval(`document.querySelector('button[data-view="terminal"]').click()`);
      await sleep(200);

      const ok = await client.eval(`(() => {
        const items = [...document.querySelectorAll("#preset-list [data-preset-id], #preset-list button")];
        const btn = items.find((el) => el.dataset.presetId === "max-powershell" || el.textContent.includes("Max PowerShell"));
        if (!btn) return false;
        btn.click();
        return true;
      })()`);
      assert.equal(ok, true, "Max PowerShell preset button must exist in #preset-list");
      await sleep(550);
      await client.eval(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))`);

      // Switch shell pill to PowerShell for authentic Max PowerShell verification
      await client.eval(`document.querySelector('#terminal-shell-seg button[data-shell="ps"]').click()`);
      await sleep(150);

      const state = await client.eval(`(() => {
        const rect = (el) => {
          const r = el.getBoundingClientRect();
          return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
        };
        const dock = document.getElementById("terminal-dock");
        const ansBtn = document.getElementById("terminal-bar-ans-btn");
        const copyBtn = document.getElementById("terminal-bar-copy-btn");
        const hud = document.querySelector(".stage-hud");
        return {
          cols: document.getElementById("val-columns").textContent.trim(),
          charset: document.getElementById("charset-select").value,
          renderTime: document.getElementById("render-time").textContent.trim(),
          zoomText: document.getElementById("hud-zoom-reset").textContent.trim(),
          uhdHint: document.getElementById("terminal-uhd-hint").textContent.trim(),
          dock: rect(dock),
          dockOverflowX: dock.scrollWidth > dock.clientWidth + 1,
          ansBtn: rect(ansBtn),
          ansOverflow: ansBtn.scrollWidth > ansBtn.clientWidth + 1,
          copyBtn: rect(copyBtn),
          copyOverflow: copyBtn.scrollWidth > copyBtn.clientWidth + 1,
          hud: rect(hud),
          hasMaxBrowserPreset: Boolean(document.querySelector('#preset-list [data-preset-id="max-browser"]')),
        };
      })()`);

      console.log(
        `        [Max PowerShell] cols=${state.cols}, charset=${state.charset}, render=${state.renderTime}, zoom=${state.zoomText}, ansBtn=${state.ansBtn.width.toFixed(1)}x${state.ansBtn.height.toFixed(1)}, copyBtn=${state.copyBtn.width.toFixed(1)}x${state.copyBtn.height.toFixed(1)}, hint="${state.uhdHint}"`
      );
      assert.equal(state.cols, "400", `Expected 400 cols for Max PowerShell, got ${state.cols}`);
      assert.equal(state.charset, "halfblock", `Expected halfblock charset, got ${state.charset}`);
      assert.equal(state.hasMaxBrowserPreset, true, "Max 16K Studio preset must exist in #preset-list");
      assert.ok(state.uhdHint.includes("400"), `Expected 400c UHD hint, got "${state.uhdHint}"`);
      assert.equal(state.dockOverflowX, false, "Terminal dock must have zero horizontal overflow");
      assert.equal(state.ansOverflow, false, "Save .ans button text must not clip");
      assert.equal(state.copyOverflow, false, "Copy command button text must not clip");
      assert.ok(state.ansBtn.height >= 22 && state.ansBtn.width >= 76, `Save .ans must be full-size: ${JSON.stringify(state.ansBtn)}`);
      assert.ok(state.copyBtn.height >= 22 && state.copyBtn.width >= 100, `Copy command must be full-size: ${JSON.stringify(state.copyBtn)}`);
      assert.ok(state.dock.right <= 1440 && state.dock.left >= 0, `Terminal dock inside viewport: ${JSON.stringify(state.dock)}`);
      assert.ok(state.dock.bottom <= state.hud.top + 1, "Terminal dock must not overlap stage HUD");

      // Click Copy command and verify compressed KB toast + 0px layout shift
      const beforeW = state.copyBtn.width;
      await client.eval(`document.getElementById("terminal-bar-copy-btn").click()`);
      await sleep(350);
      const afterCopy = await client.eval(`(() => ({
        w: document.getElementById("terminal-bar-copy-btn").getBoundingClientRect().width,
        toast: document.getElementById("toast-region").textContent.trim(),
      }))()`);
      assert.equal(Math.abs(afterCopy.w - beforeW), 0, "Copy command button must have 0px layout shift");
      assert.ok(/KB|B/.test(afterCopy.toast), `UHD copy toast should display compressed command size, got "${afterCopy.toast}"`);

      screenshots.push({
        path: await client.screenshot("audit_04_max_powershell_terminal.png"),
        caption: "Max PowerShell preset with zoom-independent Terminal Dock",
      });
    });

    // ------------------------------------------------------------------------
    // TEST 5: Source Rotate / Flip / Crop + applySourceTransform edge cases
    // ------------------------------------------------------------------------
    await test("Source Rotate/Flip/Crop toolbar and applySourceTransform edge cases", async () => {
      // Switch back to Studio mode for clear visual verification
      await client.eval(`document.querySelector('button[data-view="studio"]').click()`);
      await sleep(250);

      const initialDims = await client.eval(`document.getElementById("source-dims").textContent.trim()`);
      await client.eval(`document.getElementById("transform-rot-cw").click()`);
      await sleep(250);
      const rotatedDims = await client.eval(`document.getElementById("source-dims").textContent.trim()`);
      assert.notEqual(rotatedDims, initialDims, `Rotate 90 CW should swap dims (${initialDims} -> ${rotatedDims})`);

      await client.eval(`(() => {
        document.getElementById("transform-flip-h").click();
        document.getElementById("transform-flip-v").click();
        const crop = document.getElementById("transform-crop");
        crop.value = "1:1";
        crop.dispatchEvent(new Event("change", { bubbles: true }));
      })()`);
      await sleep(250);

      const cropState = await client.eval(`(() => ({
        flipH: document.getElementById("transform-flip-h").getAttribute("aria-pressed"),
        flipV: document.getElementById("transform-flip-v").getAttribute("aria-pressed"),
        dims: document.getElementById("source-dims").textContent.trim(),
      }))()`);
      assert.equal(cropState.flipH, "true", "Flip H should set aria-pressed=true");
      assert.equal(cropState.flipV, "true", "Flip V should set aria-pressed=true");
      const m = cropState.dims.match(/(\d+)\s*[×x]\s*(\d+)/);
      assert.ok(m && m[1] === m[2], `1:1 crop should produce square dims, got "${cropState.dims}"`);

      // Direct module edge-case verification for src/transforms.js in real browser DOM
      const edgeTransform = await client.eval(`(async () => {
        const { applySourceTransform } = await import("/src/transforms.js");
        const c1 = document.createElement("canvas");
        c1.width = 1; c1.height = 1;
        const r1 = applySourceTransform(c1, { rotateDeg: 90, flipH: true, cropAspect: "16:9" });
        const rNull = applySourceTransform(null, { rotateDeg: 270 });
        const cRect = document.createElement("canvas");
        cRect.width = 200; cRect.height = 100;
        const r90 = applySourceTransform(cRect, { rotateDeg: 90 });
        const rCrop = applySourceTransform(cRect, { cropAspect: "1:1" });
        return {
          r1: [r1.width, r1.height],
          rNull: [rNull.width, rNull.height],
          r90: [r90.width, r90.height],
          rCrop: [rCrop.width, rCrop.height],
        };
      })()`);
      assert.deepEqual(edgeTransform.r1, [1, 1], "1x1 source transform must produce 1x1");
      assert.deepEqual(edgeTransform.rNull, [1, 1], "null source transform must safely produce 1x1");
      assert.deepEqual(edgeTransform.r90, [100, 200], "200x100 rotated 90 deg must be 100x200");
      assert.deepEqual(edgeTransform.rCrop, [100, 100], "200x100 cropped 1:1 must be 100x100");

      // Restore original orientation
      await client.eval(`(() => {
        document.getElementById("transform-rot-ccw").click();
        document.getElementById("transform-flip-h").click();
        document.getElementById("transform-flip-v").click();
        const crop = document.getElementById("transform-crop");
        crop.value = "original";
        crop.dispatchEvent(new Event("change", { bubbles: true }));
      })()`);
      await sleep(250);
    });

    // ------------------------------------------------------------------------
    // TEST 6: Braille Mode & Sobel Edge Strokes
    // ------------------------------------------------------------------------
    await test("Braille 2x4 mode and Sobel Edge strokes slider render cleanly", async () => {
      // First test Sobel on Studio Smooth (since Sobel applies to ASCII ramps)
      await client.eval(`(() => {
        const sel = document.getElementById("charset-select");
        sel.value = "smooth";
        sel.dispatchEvent(new Event("change", { bubbles: true }));
        document.querySelector('button[data-cols="240"]').click();
        const edge = document.getElementById("ctrl-edgeStrength");
        edge.value = "60";
        edge.dispatchEvent(new Event("input", { bubbles: true }));
        edge.dispatchEvent(new Event("change", { bubbles: true }));
      })()`);
      await sleep(300);

      const sobelVal = await client.eval(`document.getElementById("val-edgeStrength").textContent.trim()`);
      assert.equal(sobelVal, "60%", `Expected Sobel readout 60%, got "${sobelVal}"`);

      // Switch to Braille 2x4 mode
      await client.eval(`(() => {
        const sel = document.getElementById("charset-select");
        sel.value = "braille";
        sel.dispatchEvent(new Event("change", { bubbles: true }));
      })()`);
      await sleep(350);

      const canvasInfo = await client.eval(`(() => {
        const c = document.getElementById("ascii-canvas");
        const ctx = c.getContext("2d");
        const sw = Math.min(c.width, 600);
        const sh = Math.min(c.height, 600);
        const sx = Math.max(0, Math.floor((c.width - sw) / 2));
        const sy = Math.max(0, Math.floor((c.height - sh) / 2));
        const data = ctx.getImageData(sx, sy, sw, sh).data;
        let bright = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i] + data[i + 1] + data[i + 2] > 90) bright++;
        }
        return { w: c.width, h: c.height, bright };
      })()`);
      assert.ok(canvasInfo.w > 100 && canvasInfo.h > 100 && canvasInfo.bright > 200, `Braille canvas should render visible dots: ${JSON.stringify(canvasInfo)}`);

      screenshots.push({
        path: await client.screenshot("audit_05_braille_sobel.png"),
        caption: "Braille 2x4 mode with Sobel edge slider in Studio view",
      });
    });

    // ------------------------------------------------------------------------
    // TEST 7: Custom Preset Save + Reload Persistence (localStorage) + Delete
    // ------------------------------------------------------------------------
    await test("Custom Preset save, workspace persistence across reload (incl. 8x scale), and delete", async () => {
      // Pick distinct Amber CRT theme + Braille + 240 cols (and 8x PNG scale from TEST 3)
      await client.eval(`(() => {
        const amberBtn = document.querySelector('#theme-swatches [data-theme-id="amber"]');
        if (amberBtn) amberBtn.click();
        document.getElementById("save-preset-btn").click();
        const input = document.getElementById("preset-name-input");
        input.value = "QA Neon Braille";
        document.getElementById("save-preset-confirm").click();
      })()`);
      await sleep(450); // wait for debounced workspace saver

      const beforeReload = await client.eval(`(() => ({
        hasPresetItem: document.getElementById("preset-list").textContent.includes("QA Neon Braille"),
        wsRaw: localStorage.getItem("glyphlab.workspace.v1"),
        cpRaw: localStorage.getItem("glyphlab.customPresets.v1"),
      }))()`);
      assert.equal(beforeReload.hasPresetItem, true, "Saved custom preset should appear in #preset-list");
      assert.ok(beforeReload.wsRaw && beforeReload.wsRaw.includes('"braille"'), "Workspace state should be saved in localStorage");
      assert.ok(beforeReload.wsRaw && beforeReload.wsRaw.includes('"pngScale":8'), "8x PNG scale should be saved in localStorage");
      assert.ok(beforeReload.cpRaw && beforeReload.cpRaw.includes("QA Neon Braille"), "Custom presets should be saved in localStorage");

      // Reload the page and verify full restoration!
      await client.send("Page.reload", { ignoreCache: false });
      await sleep(900);
      await client.eval(`document.fonts.ready`);

      const afterReload = await client.eval(`(() => ({
        charset: document.getElementById("charset-select").value,
        cols: document.getElementById("val-columns").textContent.trim(),
        edge: document.getElementById("val-edgeStrength").textContent.trim(),
        pngScale8Active: document.querySelector('#png-scale-seg button[data-scale="8"]')?.classList.contains("is-active"),
        hasPresetItem: document.getElementById("preset-list").textContent.includes("QA Neon Braille"),
      }))()`);

      assert.equal(afterReload.charset, "braille", `Braille charset must persist after reload, got ${afterReload.charset}`);
      assert.equal(afterReload.cols, "240", `240 cols must persist after reload, got ${afterReload.cols}`);
      assert.equal(afterReload.edge, "60%", `60% edgeStrength must persist after reload, got ${afterReload.edge}`);
      assert.equal(afterReload.pngScale8Active, true, "8x PNG scale must persist after reload");
      assert.equal(afterReload.hasPresetItem, true, "Custom preset must persist in #preset-list after reload");

      // Delete the custom preset and verify cleanup
      const deleted = await client.eval(`(() => {
        const delBtn = document.querySelector('#preset-list .preset-delete-btn, #preset-list [data-delete-preset], #preset-list button[aria-label*="Delete"]');
        if (!delBtn) return false;
        delBtn.click();
        return !document.getElementById("preset-list").textContent.includes("QA Neon Braille");
      })()`);
      assert.equal(deleted, true, "Custom preset delete button should remove preset cleanly");
    });

    // ------------------------------------------------------------------------
    // TEST 8: Right Inspector per-section Reset buttons (Glyphs / Tone / Color)
    // ------------------------------------------------------------------------
    await test("Right Inspector per-section Reset buttons reset only their own section cleanly", async () => {
      // Configure distinct non-default values across all 3 sections
      await client.eval(`(() => {
        document.querySelector('button[data-view="studio"]').click();
        document.querySelector('button[data-cols="1000"]').click();
        const contrast = document.getElementById("ctrl-contrast");
        contrast.value = "50";
        contrast.dispatchEvent(new Event("input", { bubbles: true }));
        contrast.dispatchEvent(new Event("change", { bubbles: true }));
        const amberBtn = document.querySelector('#theme-swatches [data-theme-id="amber"]');
        if (amberBtn) amberBtn.click();
      })()`);
      await sleep(750);
      await client.eval(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))`);

      // Verify layout alignment of all 3 per-section Reset buttons & #render-time
      const headerLayout = await client.eval(`(() => {
        const rect = (el) => {
          const r = el.getBoundingClientRect();
          return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
        };
        const rt = rect(document.getElementById("render-time"));
        const rg = rect(document.getElementById("reset-glyphs-btn"));
        const rto = rect(document.getElementById("reset-tone-btn"));
        const rc = rect(document.getElementById("reset-color-btn"));
        return {
          rt,
          rg,
          rto,
          rc,
          cols: Number(document.getElementById("ctrl-columns").value),
          contrast: Number(document.getElementById("ctrl-contrast").value),
          activeTheme: document.querySelector("#theme-swatches .theme-chip.is-active")?.dataset.themeId,
        };
      })()`);

      assert.equal(headerLayout.cols, 1000, `Expected columns=1000 before reset, got ${headerLayout.cols}`);
      assert.equal(headerLayout.contrast, 50, `Expected contrast=50 before reset, got ${headerLayout.contrast}`);
      assert.equal(headerLayout.activeTheme, "amber", `Expected themeId="amber" before reset, got ${headerLayout.activeTheme}`);
      assert.ok(headerLayout.rt.right <= headerLayout.rg.left + 1, "Render time must not overlap #reset-glyphs-btn");
      assert.ok(
        Math.abs((headerLayout.rt.top + headerLayout.rt.height / 2) - (headerLayout.rg.top + headerLayout.rg.height / 2)) <= 2,
        "Render time and #reset-glyphs-btn must align vertically"
      );
      assert.ok(headerLayout.rg.width >= 32 && headerLayout.rto.width >= 32 && headerLayout.rc.width >= 32, "All 3 Reset buttons must be visible");

      screenshots.push({
        path: await client.screenshot("audit_06_inspector_resets.png"),
        caption: "Right Inspector showing per-section Glyphs, Tone, and Color resets",
      });

      // 1) Click #reset-glyphs-btn -> columns resets to 112 while contrast stays 50 & theme stays amber
      await client.eval(`document.getElementById("reset-glyphs-btn").click()`);
      await sleep(300);
      const afterGlyphReset = await client.eval(`(() => ({
        columns: Number(document.getElementById("ctrl-columns").value),
        charsetId: document.getElementById("charset-select").value,
        contrast: Number(document.getElementById("ctrl-contrast").value),
        activeTheme: document.querySelector("#theme-swatches .theme-chip.is-active")?.dataset.themeId,
      }))()`);
      assert.equal(afterGlyphReset.columns, 112, `Glyphs reset must restore columns=112, got ${afterGlyphReset.columns}`);
      assert.equal(afterGlyphReset.charsetId, "smooth", `Glyphs reset must restore charsetId="smooth", got ${afterGlyphReset.charsetId}`);
      assert.equal(afterGlyphReset.contrast, 50, `Glyphs reset must leave contrast=50 untouched, got ${afterGlyphReset.contrast}`);
      assert.equal(afterGlyphReset.activeTheme, "amber", `Glyphs reset must leave themeId="amber" untouched, got ${afterGlyphReset.activeTheme}`);

      // 2) Click #reset-tone-btn -> contrast resets to 12 while theme stays amber & columns stays 112
      await client.eval(`document.getElementById("reset-tone-btn").click()`);
      await sleep(250);
      const afterToneReset = await client.eval(`(() => ({
        columns: Number(document.getElementById("ctrl-columns").value),
        contrast: Number(document.getElementById("ctrl-contrast").value),
        edgeStrength: Number(document.getElementById("ctrl-edgeStrength").value),
        activeTheme: document.querySelector("#theme-swatches .theme-chip.is-active")?.dataset.themeId,
      }))()`);
      assert.equal(afterToneReset.contrast, 12, `Tone reset must restore contrast=12, got ${afterToneReset.contrast}`);
      assert.equal(afterToneReset.edgeStrength, 0, `Tone reset must restore edgeStrength=0, got ${afterToneReset.edgeStrength}`);
      assert.equal(afterToneReset.columns, 112, `Tone reset must keep columns=112, got ${afterToneReset.columns}`);
      assert.equal(afterToneReset.activeTheme, "amber", `Tone reset must leave themeId="amber" untouched, got ${afterToneReset.activeTheme}`);

      // 3) Click #reset-color-btn -> themeId resets to truecolor
      await client.eval(`document.getElementById("reset-color-btn").click()`);
      await sleep(250);
      const afterColorReset = await client.eval(`(() => ({
        columns: Number(document.getElementById("ctrl-columns").value),
        contrast: Number(document.getElementById("ctrl-contrast").value),
        activeTheme: document.querySelector("#theme-swatches .theme-chip.is-active")?.dataset.themeId,
        fontSize: Number(document.getElementById("ctrl-fontSize").value),
        lineHeight: Number(document.getElementById("ctrl-lineHeight").value),
        colorBoost: document.getElementById("ctrl-colorBoost").checked,
      }))()`);
      assert.equal(afterColorReset.activeTheme, "truecolor", `Color reset must restore themeId="truecolor", got ${afterColorReset.activeTheme}`);
      assert.equal(afterColorReset.fontSize, 10, `Color reset must restore fontSize=10, got ${afterColorReset.fontSize}`);
      assert.equal(afterColorReset.lineHeight, 1.02, `Color reset must restore lineHeight=1.02, got ${afterColorReset.lineHeight}`);
      assert.equal(afterColorReset.colorBoost, true, "Color reset must restore colorBoost=true");
      assert.equal(afterColorReset.columns, 112, "Color reset must keep columns=112");
      assert.equal(afterColorReset.contrast, 12, "Color reset must keep contrast=12");
    });

    // ------------------------------------------------------------------------
    // TEST 9: Zero Console Errors & Zero Uncaught Exceptions
    // ------------------------------------------------------------------------
    await test("Zero console errors and zero uncaught page exceptions", () => {
      assert.deepEqual(consoleErrors, [], `Console errors encountered: ${JSON.stringify(consoleErrors)}`);
      assert.deepEqual(uncaughtExceptions, [], `Uncaught exceptions encountered: ${JSON.stringify(uncaughtExceptions)}`);
    });

    console.log("\nScreenshots saved:");
    for (const s of screenshots) {
      console.log(`  Screenshot: ${s.path} | ${s.caption}`);
    }
    console.log(`\nBrowser Audit Summary: ${passed} passed, ${failed} failed.`);
    if (failed > 0) process.exitCode = 1;
  } finally {
    if (client) client.close();
    try {
      chrome.kill("SIGKILL");
    } catch {}
    await sleep(250);
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {}
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

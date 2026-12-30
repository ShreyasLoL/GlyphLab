// GlyphLab Headless Chrome (CDP) IndexedDB Image Cache & History End-to-End Audit
// Launches Chrome at 1440x900 @ 2x DPR, drives the live app at http://localhost:4173,
// verifies synthetic transparent PNG caching, Editorial Paper alpha preservation,
// hard Page.reload automatic restoration, Cache ON/OFF toggle, History card reload,
// Export -> Clear -> Import JSON archive round-trip, single-item delete, layout hygiene,
// and zero console/page errors.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const CHROME_PATH = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const TARGET_URL = process.env.GLYPHLAB_URL || "http://localhost:4173/";
const SCREENSHOT_DIR =
  process.env.SCREENSHOT_DIR ||
  "C:\\Users\\Shreyas\\.gemini\\antigravity\\brain\\c45b254c-ecbb-412c-8469-6dd4428d05c5";
const CDP_PORT = 9622 + Math.floor(Math.random() * 300);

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

  async waitFor(predicateExpr, { timeoutMs = 6000, intervalMs = 80, label = "condition" } = {}) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const ok = await this.eval(predicateExpr);
      if (ok) return;
      await sleep(intervalMs);
    }
    throw new Error(`Timed out waiting for ${label}`);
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

/**
 * Generates a synthetic PNG File inside the page and delivers it either via
 * window DragEvent("drop") or #file-input change event.
 */
function buildSyntheticUploadScript({ width, height, filename, variant, delivery = "fileInput" }) {
  return `(async () => {
    const c = document.createElement("canvas");
    c.width = ${width};
    c.height = ${height};
    const ctx = c.getContext("2d");
    ctx.clearRect(0, 0, ${width}, ${height});

    if (${JSON.stringify(variant)} === "alpha-cutout") {
      // Left half stays 100% transparent (alpha = 0)
      // Right half has high-contrast dark + vibrant geometric composition (alpha = 255)
      const grad = ctx.createLinearGradient(${width * 0.5}, 0, ${width}, ${height});
      grad.addColorStop(0, "#1d4ed8");
      grad.addColorStop(0.5, "#0f172a");
      grad.addColorStop(1, "#be185d");
      ctx.fillStyle = grad;
      ctx.fillRect(${Math.floor(width * 0.52)}, 0, ${Math.ceil(width * 0.48)}, ${height});

      ctx.fillStyle = "#111827";
      ctx.beginPath();
      ctx.arc(${Math.round(width * 0.76)}, ${Math.round(height * 0.5)}, ${Math.round(Math.min(width, height) * 0.28)}, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#f97316";
      ctx.fillRect(${Math.round(width * 0.62)}, ${Math.round(height * 0.34)}, ${Math.round(width * 0.28)}, ${Math.round(height * 0.14)});
    } else if (${JSON.stringify(variant)} === "amber-rings") {
      const grad = ctx.createLinearGradient(0, 0, ${width}, ${height});
      grad.addColorStop(0, "#0b1120");
      grad.addColorStop(1, "#7c2d12");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, ${width}, ${height});
      ctx.strokeStyle = "#f59e0b";
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.arc(${width / 2}, ${height / 2}, ${Math.min(width, height) * 0.34}, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = "#fde68a";
      ctx.fillRect(${Math.round(width * 0.35)}, ${Math.round(height * 0.44)}, ${Math.round(width * 0.3)}, ${Math.round(height * 0.12)});
    } else {
      const grad = ctx.createLinearGradient(0, 0, ${width}, ${height});
      grad.addColorStop(0, "#064e3b");
      grad.addColorStop(0.5, "#0f766e");
      grad.addColorStop(1, "#1e3a8a");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, ${width}, ${height});
      ctx.fillStyle = "#34d399";
      for (let i = 0; i < 4; i++) {
        ctx.fillRect(28 + i * 90, 36, 56, ${height - 72});
      }
      ctx.fillStyle = "#f8fafc";
      ctx.beginPath();
      ctx.arc(${width / 2}, ${height / 2}, 48, 0, Math.PI * 2);
      ctx.fill();
    }

    const blob = await new Promise((resolve) => c.toBlob(resolve, "image/png"));
    const file = new File([blob], ${JSON.stringify(filename)}, { type: "image/png" });
    const dt = new DataTransfer();
    dt.items.add(file);

    if (${JSON.stringify(delivery)} === "drop") {
      const ev = new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true });
      window.dispatchEvent(ev);
    } else {
      const input = document.getElementById("file-input");
      input.files = dt.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }
    return { size: blob.size, type: blob.type };
  })()`;
}

async function main() {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "glyphlab-cache-cdp-"));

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

    // Load GlyphLab and reset localStorage + IndexedDB for deterministic start
    await client.send("Page.navigate", { url: TARGET_URL });
    await sleep(600);
    await client.eval(`(async () => {
      localStorage.clear();
      const cache = await import("/src/cache.js");
      await cache.clearCachedImages();
      await document.fonts.ready;
    })()`);
    await client.send("Page.reload", { ignoreCache: true });
    await sleep(800);
    await client.eval(`(async () => {
      await document.fonts.ready;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    })()`);

    // ------------------------------------------------------------------------
    // TEST 1: Drop synthetic 320x200 transparent PNG -> caches in IndexedDB,
    // renders in History grid with count/size badge, preserves alpha on Paper!
    // ------------------------------------------------------------------------
    await test("1. Drop 320x200 transparent PNG -> IndexedDB cache, History grid badge, Editorial Paper alpha", async () => {
      // Verify clean initial empty History state first
      const initHistory = await client.eval(`(() => ({
        meta: document.getElementById("history-meta").textContent.trim(),
        emptyVisible: !document.getElementById("history-empty").classList.contains("is-hidden"),
        gridHidden: document.getElementById("history-grid").classList.contains("is-hidden"),
        cacheChecked: document.getElementById("ctrl-cache-enabled").checked,
        exportDisabled: document.getElementById("history-export-btn").disabled,
        clearDisabled: document.getElementById("history-clear-btn").disabled,
      }))()`);
      assert.equal(initHistory.meta, "0", "Initial #history-meta should be '0'");
      assert.equal(initHistory.emptyVisible, true, "Initial #history-empty should be visible");
      assert.equal(initHistory.gridHidden, true, "Initial #history-grid should be hidden");
      assert.equal(initHistory.cacheChecked, true, "Cache toggle should default ON");
      assert.equal(initHistory.exportDisabled, true, "Export should be disabled when empty");
      assert.equal(initHistory.clearDisabled, true, "Clear should be disabled when empty");

      // Drop synthetic 320x200 transparent PNG via DragEvent("drop")
      await client.eval(
        buildSyntheticUploadScript({
          width: 320,
          height: 200,
          filename: "alpha-badge.png",
          variant: "alpha-cutout",
          delivery: "drop",
        })
      );

      await client.waitFor(
        `document.getElementById("source-dims").textContent.trim() === "320 × 200 px" && document.querySelectorAll("#history-grid .history-card.is-active").length === 1`,
        { label: "320x200 PNG drop and History cache" }
      );

      // Switch to Editorial Paper theme to verify transparent alpha renders cleanly as empty paper
      await client.eval(`(() => {
        const paperBtn = document.querySelector('#theme-swatches .theme-chip[data-theme-id="paper"]');
        if (!paperBtn) throw new Error("Editorial Paper theme button not found");
        paperBtn.click();
      })()`);
      await sleep(350);
      await client.eval(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))`);

      const state1 = await client.eval(`(async () => {
        const cache = await import("/src/cache.js");
        const items = await cache.listCachedImages();
        const stats = await cache.getCacheStats();
        const full = items[0] ? await cache.getCachedImageBlob(items[0].id) : null;

        // Inspect ASCII canvas pixels on Editorial Paper:
        // Left transparent half should be pure bright paper (no dark ink); right opaque half should have dark ink.
        const c = document.getElementById("ascii-canvas");
        const ctx = c.getContext("2d");
        const w = c.width;
        const h = c.height;
        const sampleRegion = (x0Frac, x1Frac) => {
          const sx = Math.floor(w * x0Frac);
          const sw = Math.max(1, Math.floor(w * (x1Frac - x0Frac)));
          const sy = Math.floor(h * 0.2);
          const sh = Math.max(1, Math.floor(h * 0.6));
          const data = ctx.getImageData(sx, sy, sw, sh).data;
          let darkInk = 0;
          let lightPaper = 0;
          const total = sw * sh;
          for (let i = 0; i < data.length; i += 4) {
            const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
            if (lum < 170) darkInk++;
            else if (lum > 220) lightPaper++;
          }
          return { darkInk, lightPaper, total };
        };

        const card = document.querySelector("#history-grid .history-card");
        return {
          sourceDims: document.getElementById("source-dims").textContent.trim(),
          sourceName: document.getElementById("source-filename").textContent.trim(),
          historyMeta: document.getElementById("history-meta").textContent.trim(),
          cardCount: document.querySelectorAll("#history-grid .history-card").length,
          activeCount: document.querySelectorAll("#history-grid .history-card.is-active").length,
          cardDims: card?.querySelector(".history-dims")?.textContent.trim() || "",
          cardLabel: card?.querySelector(".history-label")?.textContent.trim() || "",
          exportDisabled: document.getElementById("history-export-btn").disabled,
          clearDisabled: document.getElementById("history-clear-btn").disabled,
          idbCount: items.length,
          idbTotalBytes: stats.totalBytes,
          idbFirst: items[0] ? { width: items[0].width, height: items[0].height, mimeType: items[0].mimeType, hasThumb: Boolean(items[0].thumbDataUrl) } : null,
          hasBlob: Boolean(full?.blob && full.blob.size > 0),
          leftRegion: sampleRegion(0.08, 0.42),
          rightRegion: sampleRegion(0.58, 0.92),
        };
      })()`);

      console.log(
        `        [Drop 320x200] meta="${state1.historyMeta}", idb=${JSON.stringify(state1.idbFirst)}, paperLeftDark=${state1.leftRegion.darkInk}, paperRightDark=${state1.rightRegion.darkInk}`
      );

      assert.equal(state1.sourceDims, "320 × 200 px");
      assert.equal(state1.sourceName, "alpha-badge");
      assert.equal(state1.idbCount, 1, "IndexedDB must have 1 cached image");
      assert.ok(state1.idbTotalBytes > 0, "IndexedDB totalBytes must be > 0");
      assert.deepEqual(state1.idbFirst, { width: 320, height: 200, mimeType: "image/png", hasThumb: true });
      assert.equal(state1.hasBlob, true, "IndexedDB record must store non-empty Blob");
      assert.equal(state1.cardCount, 1, "History grid should show 1 card");
      assert.equal(state1.activeCount, 1, "History card should be active");
      assert.equal(state1.cardDims, "320 × 200");
      assert.match(state1.historyMeta, /^1\s*·\s*\d+(\.\d+)?\s*(B|KB|MB)$/, `Live count/size badge invalid: "${state1.historyMeta}"`);
      assert.equal(state1.exportDisabled, false);
      assert.equal(state1.clearDisabled, false);

      // Editorial Paper transparent alpha preservation check:
      assert.equal(
        state1.leftRegion.darkInk,
        0,
        `Transparent left half on Editorial Paper must have 0 dark ink pixels, got ${state1.leftRegion.darkInk}`
      );
      assert.ok(
        state1.rightRegion.darkInk > 150,
        `Opaque right half on Editorial Paper must have visible dark ink pixels, got ${state1.rightRegion.darkInk}`
      );

      screenshots.push({
        path: await client.screenshot("cache_01_alpha_paper.png"),
        caption: "Cached 320x200 transparent PNG on Editorial Paper theme",
      });
    });

    // ------------------------------------------------------------------------
    // TEST 2: Hard Page Reload (Page.reload) -> auto-restores 320x200 image!
    // ------------------------------------------------------------------------
    await test("2. Hard Page Reload automatically restores cached 320x200 image without re-dropping", async () => {
      // Wait for debounced workspace saver to settle before reload
      await sleep(320);
      await client.send("Page.reload", { ignoreCache: true });

      await client.waitFor(
        `document.getElementById("source-dims")?.textContent.trim() === "320 × 200 px" && document.querySelectorAll("#history-grid .history-card.is-active").length === 1`,
        { timeoutMs: 8000, label: "auto-restore cached 320x200 image after hard reload" }
      );
      await client.eval(`(async () => {
        await document.fonts.ready;
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      })()`);
      await sleep(250);

      const restored = await client.eval(`(() => {
        const c = document.getElementById("ascii-canvas");
        const ctx = c.getContext("2d");
        const sampleDark = (x0Frac, x1Frac) => {
          const sx = Math.floor(c.width * x0Frac);
          const sw = Math.max(1, Math.floor(c.width * (x1Frac - x0Frac)));
          const sy = Math.floor(c.height * 0.2);
          const sh = Math.max(1, Math.floor(c.height * 0.6));
          const data = ctx.getImageData(sx, sy, sw, sh).data;
          let dark = 0;
          for (let i = 0; i < data.length; i += 4) {
            if (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2] < 170) dark++;
          }
          return dark;
        };
        return {
          sourceDims: document.getElementById("source-dims").textContent.trim(),
          sourceName: document.getElementById("source-filename").textContent.trim(),
          historyMeta: document.getElementById("history-meta").textContent.trim(),
          activeCards: document.querySelectorAll("#history-grid .history-card.is-active").length,
          activeSamples: document.querySelectorAll("#sample-grid .sample-card.is-active").length,
          leftDark: sampleDark(0.08, 0.42),
          rightDark: sampleDark(0.58, 0.92),
        };
      })()`);

      console.log(`        [After Hard Reload] dims="${restored.sourceDims}", name="${restored.sourceName}", meta="${restored.historyMeta}", leftDark=${restored.leftDark}, rightDark=${restored.rightDark}`);
      assert.equal(restored.sourceDims, "320 × 200 px");
      assert.equal(restored.sourceName, "alpha-badge");
      assert.equal(restored.activeCards, 1, "Restored History card must be active");
      assert.equal(restored.activeSamples, 0, "Built-in Sample must not be active when cached image restored");
      assert.match(restored.historyMeta, /^1\s*·\s*/);
      assert.equal(restored.leftDark, 0, "Restored transparent PNG must keep clean transparent alpha on Paper");
      assert.ok(restored.rightDark > 150, "Restored opaque half must render ASCII ink on Paper");

      screenshots.push({
        path: await client.screenshot("cache_02_after_hard_reload.png"),
        caption: "Automatic restoration of 320x200 image after hard reload",
      });
    });

    // ------------------------------------------------------------------------
    // TEST 3: Toggle Cache OFF -> load 240x180 -> loads on canvas, NOT cached!
    // ------------------------------------------------------------------------
    await test("3. Cache OFF loads 240x180 image onto canvas without adding to IndexedDB History", async () => {
      await client.eval(`(() => {
        const chk = document.getElementById("ctrl-cache-enabled");
        chk.click();
      })()`);
      await sleep(150);

      const cacheOffState = await client.eval(`(() => ({
        checked: document.getElementById("ctrl-cache-enabled").checked,
        ws: JSON.parse(localStorage.getItem("glyphlab.workspace.v1") || "{}"),
      }))()`);
      assert.equal(cacheOffState.checked, false, "#ctrl-cache-enabled should be unchecked");
      assert.equal(cacheOffState.ws.cacheEnabled, false, "localStorage should persist cacheEnabled: false");

      // Load a 240x180 image via file input while Cache is OFF
      await client.eval(
        buildSyntheticUploadScript({
          width: 240,
          height: 180,
          filename: "uncached-240.png",
          variant: "amber-rings",
          delivery: "fileInput",
        })
      );

      await client.waitFor(
        `document.getElementById("source-dims").textContent.trim() === "240 × 180 px"`,
        { label: "240x180 image load while Cache OFF" }
      );
      await sleep(250);

      const afterUncached = await client.eval(`(async () => {
        const cache = await import("/src/cache.js");
        const items = await cache.listCachedImages();
        return {
          sourceDims: document.getElementById("source-dims").textContent.trim(),
          sourceName: document.getElementById("source-filename").textContent.trim(),
          idbCount: items.length,
          cardCount: document.querySelectorAll("#history-grid .history-card").length,
          activeCardCount: document.querySelectorAll("#history-grid .history-card.is-active").length,
          historyMeta: document.getElementById("history-meta").textContent.trim(),
        };
      })()`);

      assert.equal(afterUncached.sourceDims, "240 × 180 px");
      assert.equal(afterUncached.sourceName, "uncached-240");
      assert.equal(afterUncached.idbCount, 1, "IndexedDB count must stay 1 when Cache is OFF");
      assert.equal(afterUncached.cardCount, 1, "History grid must stay at 1 card when Cache is OFF");
      assert.equal(afterUncached.activeCardCount, 0, "No History card should be active when uncached image is loaded");
      assert.match(afterUncached.historyMeta, /^1\s*·\s*/);

      // Toggle Cache back ON
      await client.eval(`document.getElementById("ctrl-cache-enabled").click()`);
      await sleep(150);
      const backOn = await client.eval(`document.getElementById("ctrl-cache-enabled").checked`);
      assert.equal(backOn, true, "#ctrl-cache-enabled should be toggled back ON");
    });

    // ------------------------------------------------------------------------
    // TEST 4: Load 400x300 (History = 2 items) -> click first card -> instant 320x200!
    // ------------------------------------------------------------------------
    await test("4. Load 400x300 image (2 items in History) and click first card to reload 320x200", async () => {
      // Switch to TrueColor Dark theme for crisp dark-studio visual verification too
      await client.eval(`(() => {
        const tcBtn = document.querySelector('#theme-swatches .theme-chip[data-theme-id="truecolor"]');
        if (tcBtn) tcBtn.click();
      })()`);
      await sleep(200);

      await client.eval(
        buildSyntheticUploadScript({
          width: 400,
          height: 300,
          filename: "studio-grid-400.png",
          variant: "emerald-bars",
          delivery: "fileInput",
        })
      );

      await client.waitFor(
        `document.getElementById("source-dims").textContent.trim() === "400 × 300 px" && document.querySelectorAll("#history-grid .history-card").length === 2`,
        { label: "400x300 image cached as 2nd History item" }
      );
      await sleep(250);

      // Verify layout geometry & zero clipping inside #left-rail
      const layoutCheck = await client.eval(`(() => {
        const rail = document.getElementById("left-rail").getBoundingClientRect();
        const panel = document.getElementById("history-panel").getBoundingClientRect();
        const grid = document.getElementById("history-grid");
        const gridRect = grid.getBoundingClientRect();
        const cards = [...document.querySelectorAll("#history-grid .history-card")].map((el) => {
          const r = el.getBoundingClientRect();
          return {
            id: el.dataset.cacheId,
            active: el.classList.contains("is-active"),
            label: el.querySelector(".history-label")?.textContent.trim(),
            dims: el.querySelector(".history-dims")?.textContent.trim(),
            left: r.left,
            right: r.right,
            width: r.width,
            height: r.height,
          };
        });
        const actions = [...document.querySelectorAll(".history-action-btn")].map((el) => {
          const r = el.getBoundingClientRect();
          return { text: el.textContent.trim(), w: r.width, h: r.height, right: r.right };
        });
        return {
          railRight: rail.right,
          panelWidth: panel.width,
          gridOverflowX: grid.scrollWidth > grid.clientWidth + 1,
          gridHeight: gridRect.height,
          historyMeta: document.getElementById("history-meta").textContent.trim(),
          cards,
          actions,
        };
      })()`);

      console.log(`        [2 Items] meta="${layoutCheck.historyMeta}", cards=${JSON.stringify(layoutCheck.cards.map((c) => `${c.label}(${c.dims},active=${c.active})`))}`);
      assert.equal(layoutCheck.cards.length, 2, "History grid should have 2 cards");
      assert.match(layoutCheck.historyMeta, /^2\s*·\s*/);
      assert.equal(layoutCheck.gridOverflowX, false, "History grid must have zero horizontal overflow");
      for (const c of layoutCheck.cards) {
        assert.ok(c.right <= layoutCheck.railRight + 1, `History card clipped past left rail: ${JSON.stringify(c)}`);
        assert.ok(c.width >= 85 && c.height >= 85, `History card too small/collapsed: ${JSON.stringify(c)}`);
      }
      for (const a of layoutCheck.actions) {
        assert.ok(a.w >= 50 && a.h >= 22 && a.right <= layoutCheck.railRight + 1, `Action button layout issue: ${JSON.stringify(a)}`);
      }
      assert.equal(layoutCheck.cards[0].dims, "400 × 300", "Most recent card should be sorted first");
      assert.equal(layoutCheck.cards[0].active, true, "400x300 card should be active");
      assert.equal(layoutCheck.cards[1].dims, "320 × 200", "Earlier 320x200 card should be second");

      screenshots.push({
        path: await client.screenshot("cache_03_history_two_items.png"),
        caption: "Dark studio view with 2 cached items in History grid",
      });

      // Click the 320x200 card -> instant reload back to 320x200!
      await client.eval(`(() => {
        const cards = [...document.querySelectorAll("#history-grid .history-card")];
        const target = cards.find((c) => c.querySelector(".history-dims")?.textContent.trim() === "320 × 200");
        if (!target) throw new Error("320x200 History card not found");
        target.click();
      })()`);

      await client.waitFor(
        `document.getElementById("source-dims").textContent.trim() === "320 × 200 px" && document.querySelector("#history-grid .history-card.is-active .history-dims")?.textContent.trim() === "320 × 200"`,
        { label: "instant History card reload back to 320x200" }
      );

      const reloaded = await client.eval(`(() => ({
        sourceDims: document.getElementById("source-dims").textContent.trim(),
        sourceName: document.getElementById("source-filename").textContent.trim(),
        activeDims: document.querySelector("#history-grid .history-card.is-active .history-dims")?.textContent.trim(),
      }))()`);
      assert.equal(reloaded.sourceDims, "320 × 200 px");
      assert.equal(reloaded.sourceName, "alpha-badge");
      assert.equal(reloaded.activeDims, "320 × 200");
    });

    // ------------------------------------------------------------------------
    // TEST 5: Export History (exportCacheArchive) -> Clear Cache -> Import Archive
    // ------------------------------------------------------------------------
    await test("5. Export History -> Clear Cache -> Import History archive round-trip restores both images", async () => {
      // 1) Export archive via exportCacheArchive() and verify JSON schema
      const exported = await client.eval(`(async () => {
        const cache = await import("/src/cache.js");
        const blob = await cache.exportCacheArchive();
        const text = await blob.text();
        window.__qaExportedArchive = text;
        const parsed = JSON.parse(text);
        return {
          byteLength: blob.size,
          version: parsed.version,
          app: parsed.app,
          count: parsed.items?.length || 0,
          dims: (parsed.items || []).map((i) => [i.width, i.height]).sort((a, b) => a[0] - b[0]),
          allHaveDataUrl: (parsed.items || []).every((i) => typeof i.dataUrl === "string" && i.dataUrl.startsWith("data:image/")),
        };
      })()`);

      console.log(`        [Export Archive] size=${exported.byteLength}B, items=${exported.count}, dims=${JSON.stringify(exported.dims)}`);
      assert.equal(exported.version, 1);
      assert.equal(exported.app, "GlyphLab");
      assert.equal(exported.count, 2);
      assert.deepEqual(exported.dims, [[320, 200], [400, 300]]);
      assert.equal(exported.allHaveDataUrl, true);

      // 2) Click Clear button -> verify empty state
      await client.eval(`document.getElementById("history-clear-btn").click()`);
      await client.waitFor(
        `document.getElementById("history-meta").textContent.trim() === "0" && document.querySelectorAll("#history-grid .history-card").length === 0`,
        { label: "Clear Cache completes" }
      );

      const cleared = await client.eval(`(async () => {
        const cache = await import("/src/cache.js");
        const stats = await cache.getCacheStats();
        return {
          idbCount: stats.count,
          meta: document.getElementById("history-meta").textContent.trim(),
          emptyVisible: !document.getElementById("history-empty").classList.contains("is-hidden"),
          gridHidden: document.getElementById("history-grid").classList.contains("is-hidden"),
          exportDisabled: document.getElementById("history-export-btn").disabled,
          clearDisabled: document.getElementById("history-clear-btn").disabled,
        };
      })()`);
      assert.equal(cleared.idbCount, 0);
      assert.equal(cleared.meta, "0");
      assert.equal(cleared.emptyVisible, true);
      assert.equal(cleared.gridHidden, true);
      assert.equal(cleared.exportDisabled, true);
      assert.equal(cleared.clearDisabled, true);

      screenshots.push({
        path: await client.screenshot("cache_04_empty_state.png"),
        caption: "Clean quiet empty state after clearing cached history",
      });

      // 3) Import archive JSON back via #history-import-input
      await client.eval(`(() => {
        const file = new File([window.__qaExportedArchive], "glyphlab-history.json", {
          type: "application/json",
        });
        const dt = new DataTransfer();
        dt.items.add(file);
        const input = document.getElementById("history-import-input");
        input.files = dt.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      })()`);

      await client.waitFor(
        `document.querySelectorAll("#history-grid .history-card").length === 2 && !document.getElementById("history-export-btn").disabled`,
        { timeoutMs: 8000, label: "Import History archive restores 2 items" }
      );
      await sleep(250);

      const imported = await client.eval(`(async () => {
        const cache = await import("/src/cache.js");
        const items = await cache.listCachedImages();
        const cardDims = [...document.querySelectorAll("#history-grid .history-card .history-dims")]
          .map((el) => el.textContent.trim())
          .sort();
        return {
          idbCount: items.length,
          idbDims: items.map((i) => [i.width, i.height]).sort((a, b) => a[0] - b[0]),
          cardDims,
          meta: document.getElementById("history-meta").textContent.trim(),
          sourceDims: document.getElementById("source-dims").textContent.trim(),
        };
      })()`);

      console.log(`        [Import Round-Trip] idbDims=${JSON.stringify(imported.idbDims)}, meta="${imported.meta}", activeCanvas="${imported.sourceDims}"`);
      assert.equal(imported.idbCount, 2);
      assert.deepEqual(imported.idbDims, [[320, 200], [400, 300]]);
      assert.deepEqual(imported.cardDims, ["320 × 200", "400 × 300"]);
      assert.match(imported.meta, /^2\s*·\s*/);
      assert.equal(imported.sourceDims, "320 × 200 px", "Most recently used imported image should load onto canvas");
    });

    // ------------------------------------------------------------------------
    // TEST 6: Delete single History item (× button) + Sample clears lastCachedImageId
    // ------------------------------------------------------------------------
    await test("6. Delete single History item decrements count cleanly and Sample clears active cache selection", async () => {
      await client.eval(`(() => {
        const delBtn = document.querySelector("#history-grid .history-delete-btn");
        if (!delBtn) throw new Error("History delete button not found");
        delBtn.click();
      })()`);

      await client.waitFor(
        `document.querySelectorAll("#history-grid .history-card").length === 1`,
        { label: "single History delete decrements grid to 1" }
      );
      await sleep(150);

      const afterDelete = await client.eval(`(async () => {
        const cache = await import("/src/cache.js");
        const items = await cache.listCachedImages();
        return {
          idbCount: items.length,
          cardCount: document.querySelectorAll("#history-grid .history-card").length,
          meta: document.getElementById("history-meta").textContent.trim(),
          exportDisabled: document.getElementById("history-export-btn").disabled,
        };
      })()`);

      assert.equal(afterDelete.idbCount, 1, "IndexedDB count should decrement to 1");
      assert.equal(afterDelete.cardCount, 1, "History grid count should decrement to 1");
      assert.match(afterDelete.meta, /^1\s*·\s*/);
      assert.equal(afterDelete.exportDisabled, false);

      // Selecting a built-in Sample should clear lastCachedImageId so reload respects the Sample choice
      await client.eval(`(() => {
        const sample = document.querySelector('#sample-grid .sample-card[data-sample-id="portrait"]');
        if (!sample) throw new Error("Portrait sample card not found");
        sample.click();
      })()`);
      await sleep(200);

      const afterSample = await client.eval(`(() => {
        const ws = JSON.parse(localStorage.getItem("glyphlab.workspace.v1") || "{}");
        return {
          lastCachedImageId: ws.lastCachedImageId,
          activeHistoryCards: document.querySelectorAll("#history-grid .history-card.is-active").length,
          activeSample: document.querySelector("#sample-grid .sample-card.is-active")?.dataset.sampleId || null,
        };
      })()`);
      assert.equal(afterSample.lastCachedImageId, null, "Selecting a Sample must clear lastCachedImageId");
      assert.equal(afterSample.activeHistoryCards, 0, "No History card should remain active when Sample is chosen");
      assert.equal(afterSample.activeSample, "portrait");
    });

    // ------------------------------------------------------------------------
    // TEST 7: Zero Console Errors & Zero Uncaught Page Exceptions
    // ------------------------------------------------------------------------
    await test("7. Zero console errors and zero uncaught page exceptions", () => {
      assert.deepEqual(consoleErrors, [], `Console errors encountered: ${JSON.stringify(consoleErrors)}`);
      assert.deepEqual(uncaughtExceptions, [], `Uncaught exceptions encountered: ${JSON.stringify(uncaughtExceptions)}`);
    });

    console.log("\nScreenshots saved:");
    for (const s of screenshots) {
      console.log(`  Screenshot: ${s.path} | ${s.caption}`);
    }
    console.log(`\nCache Audit Summary: ${passed} passed, ${failed} failed.`);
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

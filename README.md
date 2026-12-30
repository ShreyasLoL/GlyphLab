# GlyphLab

Precision browser-based ASCII & terminal art studio built with zero runtime dependencies.

## Highlights

- **Figma-inspired dark drafting studio** — collapsible left assets/history/presets rail, live zoomable & pannable dot-grid viewport with zoom-independent artboard frame labels, draggable split before/after comparison curtain, floating HUD, and precision right inspector with independent per-section `Reset` controls (`Glyphs`, `Tone & face clarity`, and `Color & typography`).
- **1000-col Max & 16K PNG studio resolution** — scale smoothly from 32 to **1,000 columns** (`100` / `240` / `480` / `720` / `1000 MAX` quick pills) with adaptive 60 fps scrubbing, clamped live canvas backing (`<= 8192 px`), and **1× / 2× / 4× / 8× PNG export up to 16,000 px (16K)** with optional transparent background or terminal window chrome.
- **Full character ramps & sub-cell geometry modes** — **Studio Smooth (68 chars)**, **Full ASCII 95** (optically calibrated), **Shape-Matched 95 (2×3 sub-cell geometry)**, **Max Unicode (157 chars · 0–100% density)**, **Braille 2×4 (`⠀-⣿`)**, **Half-Block 2× (`▀`)**, **Portrait Sculpt**, **Terminal Classic**, **Unicode Shade**, **Swiss Minimal**, **Binary Matrix**, and **Custom Charset**.
- **Built for smooth gradients, crisp faces & structure** — exact fractional area-averaged box downsampling, 3×3 unsharp mask facial detail boost, directional **Sobel edge strokes**, plus **Atkinson**, **Floyd-Steinberg**, and **Bayer 4×4** dithering.
- **Zoom-independent Terminal UHD Dock** — live Terminal preview frame with a full-size docked command bar even when zoomed out to ~25%, one-click compressed **Bash / Zsh** and **PowerShell** 1-liners with **DECAWM** auto-wrap guards, **Match UHD** vs **Fit 100c** width toggle, and one-click **Save `.ans`** (`Get-Content -Raw`) for zero-lag 24-bit color playback.
- **Vector & code exports** — **SVG Vector** export (Figma / print ready), Hi-DPI / 16K **PNG**, raw 24-bit **`.ans`**, plain UTF-8 **`.txt`**, and standalone colored **`.html`**.
- **Local media, live Webcam & Source Transforms** — drag-and-drop or paste (`Ctrl+V`) PNG, JPG, WebP, GIF, iPhone **HEIC / HEIF**, **MP4 / WebM / MOV** video, or capture a **live Webcam** feed with Pause/Freeze, plus non-destructive **Rotate 90° CCW/CW**, **Flip H/V**, and **Aspect Crop** (`1:1`, `4:5`, `16:9`, `9:16`).
- **IndexedDB Image Cache & History** — automatically caches dropped and pasted images locally with a toggleable History thumbnail grid, one-click restore across reloads, multi-image or `glyphlab-history.json` archive **Import / Export**, and **Clear**.
- **Curated & Custom Saved Presets** — 12 built-in presets (including *Max 16K Studio*, *Max PowerShell*, *Ultra HD Poster*, *Terminal UHD*, *Braille Hi-Res*, *Shape-Matched 95*, and *Portrait Pro*) plus custom saved presets and workspace settings persisted in `localStorage`.

## Run locally

Because GlyphLab uses native ES modules (`<script type="module">`), serve the folder with any static HTTP server:

```bash
# Python 3
python -m http.server 4173

# or Node
npx serve -l 4173
```

Then open `http://localhost:4173`.

## Verification suites

With a local server running on `http://localhost:4173`:

```bash
# Pure engine, charsets, DECAWM & exporter fixtures
node tests/fixtures.mjs

# Headless Chrome (CDP) layout, Terminal UHD, 16K export & inspector reset audit
node tests/browser_audit.mjs

# Headless Chrome IndexedDB cache & archive import/export audit
node tests/cache_audit.mjs
```

## Keyboard shortcuts

| Key | Action |
|---|---|
| `Space` (hold) | Peek original source image |
| `S` | Toggle split before/after comparison |
| `+` / `-` | Zoom in / out |
| `0` | Fit artboard to viewport |
| `[` / `]` | Toggle left / right panels |
| `C` | Copy plain ASCII text |
| `Ctrl+V` | Paste image or video from clipboard |
| Double-click slider | Reset single parameter to default |
| Section `Reset` button | Reset only `Glyphs`, `Tone & face clarity`, or `Color & typography` |

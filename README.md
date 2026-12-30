# GlyphLab

Precision browser-based ASCII & terminal art studio built with zero runtime dependencies.

## Highlights

- **Figma-inspired dark drafting studio** — collapsible left assets/presets rail, live zoomable & pannable dot-grid viewport, floating HUD, and precision right inspector.
- **Built for smooth gradients and crisp faces** — exact fractional area-averaged box downsampling, 3×3 unsharp mask detail clarity for facial features, 68-step calibrated character ramp, plus **Atkinson**, **Floyd-Steinberg**, and **Bayer 4×4** dithering.
- **Paste directly into your terminal** — live Terminal preview frame with one-click **Bash / Zsh (`printf`)**, **PowerShell (Windows Terminal)**, **Raw 24-bit `.ans`**, and **Half-Block 2× (`▀`)** high-resolution mode.
- **Studio exports** — 1× / 2× / 3× Hi-DPI PNG (optional transparent background or terminal window chrome), plain UTF-8 `.txt`, and standalone colored `.html`.
- **100% local & offline-ready** — drag-and-drop PNG, JPG, WebP, GIF, or iPhone **HEIC / HEIF** photos, paste straight from clipboard (`Ctrl+V`), or test with 4 built-in procedural studio samples.

## Run locally

Because GlyphLab uses native ES modules (`<script type="module">`), serve the folder with any static HTTP server:

```bash
# Python 3
python -m http.server 4173

# or Node
npx serve -l 4173
```

Then open `http://localhost:4173`.

## Keyboard shortcuts

| Key | Action |
|---|---|
| `Space` (hold) | Peek original source image |
| `S` | Toggle split before/after comparison |
| `+` / `-` | Zoom in / out |
| `0` | Fit artboard to viewport |
| `[` / `]` | Toggle left / right panels |
| `C` | Copy plain ASCII text |
| `Ctrl+V` | Paste image from clipboard |
| Double-click slider | Reset parameter to default |

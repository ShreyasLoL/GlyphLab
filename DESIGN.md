# GlyphLab — Design System

## Identity

**Product:** GlyphLab — Image-to-ASCII & Terminal Art Studio.
**Direction:** Figma-inspired dark precision creative studio. Quiet, tactile, zero visual clutter — the artwork on the canvas is always the hero.

## Color tokens

Defined exclusively in `styles/tokens.css`:

| Token | Value | Role |
|---|---|---|
| `--bg-stage` | `#101012` | Infinite drafting viewport behind the artboard |
| `--bg-panel` | `#18181B` | Top bar, left rail, right inspector chrome |
| `--bg-well` | `#222226` | Recessed inputs, segmented tracks, slider wells |
| `--bg-elevated` | `#27272C` | Floating HUD pills, menus, popovers |
| `--border-subtle` | `rgba(255, 255, 255, 0.08)` | 1px architectural panel dividers |
| `--border-strong` | `rgba(255, 255, 255, 0.14)` | Interactive control outlines & active wells |
| `--specular-top` | `rgba(255, 255, 255, 0.06)` | 1px top catch-light on floating surfaces |
| `--ink-primary` | `#F4F4F6` | Primary labels, values, active states |
| `--ink-secondary` | `#9E9EA8` | Section titles, secondary controls |
| `--ink-muted` | `#6A6A75` | Keyboard hints, inactive icons, metadata |
| `--accent` | `#4F8BFF` | Precision cobalt — active mode, slider fill, primary export CTA (< 5% of pixels) |
| `--accent-hover` | `#3B74E8` | Hover state for primary cobalt actions |
| `--accent-soft` | `rgba(79, 139, 255, 0.14)` | Active swatch/preset selection wash |
| `--success` | `#34D399` | Copy & export confirmation state |

## Typography

- **UI Sans:** `Inter` (`system-ui` fallback), sentence case everywhere (never ALL-CAPS eyebrows), weights 400 / 500 / 600.
- **Mono:** `JetBrains Mono` (`Consolas`, `SFMono-Regular` fallback), used for the ASCII canvas, terminal view, keyboard shortcut badges, and all numeric slider readouts (`font-variant-numeric: tabular-nums`).
- **Scale:** Top bar & titles `13px`, panel controls `12px`, compact metadata/hints `11px`.

## Layout

- Viewport-locked studio shell (`100dvh`, `overflow: hidden`) with zero page scroll jump:
  - **Top Toolbar (`44px`)**: Brand mark + filename, Studio / Terminal view switch, quick terminal copy + Export menu trigger.
  - **Left Rail (`236px`, collapsible)**: Source drop/paste zone with live thumbnail, built-in procedural sample gallery, curated presets.
  - **Center Drafting Stage (`1fr`)**: Subtle dot grid, direct 1:1 pointer pan & wheel zoom, artboard or authentic terminal frame, draggable split before/after comparison curtain (`clip-path`), and bottom floating zoom/view HUD pill.
  - **Right Inspector (`280px`, collapsible)**: Grouped precision controls — Glyphs & Density, Tone & Face Clarity (dithering + unsharp detail + tonal curve), Color & Paper/Terminal themes.
- Below `1024px`, rails convert smoothly into toggleable drawers without clipping the artboard.

## Motion

- **Primary lens:** Emil Kowalski (fast, restrained productivity studio) + Jakub Krehel (quiet specular polish).
- **Easings:** `--ease-out: cubic-bezier(0.22, 1, 0.36, 1)` for UI enter/press/hover, `--ease-in-out: cubic-bezier(0.77, 0, 0.175, 1)` for segmented thumb glide.
- **Durations:** Press `120ms`, hover/state `160ms`, popovers `160ms` enter / `120ms` exit, toast `240ms`.
- **Rules:**
  - Press feedback `transform: scale(0.97)` on `:active`.
  - Popovers enter from `scale(0.96); opacity: 0` with explicit trigger-anchored `transform-origin`.
  - Zero animation on keyboard-driven shortcuts (`Space` peek, `+/-` zoom, `0` fit).
  - Animate `transform`, `opacity`, and `clip-path` only; honor `prefers-reduced-motion: reduce`.

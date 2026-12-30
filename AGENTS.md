# AGENTS.md: rules for coding agents on GlyphLab

Read `DESIGN.md` before any UI or rendering task. Precedence: `DESIGN.md` > installed skills in `.agents/skills/`.

## Hard rules

1. Colors, radii, spacing, easing, and durations live in `styles/tokens.css` only. Never hard-code theme colors in component CSS.
2. Pure image processing (`src/engine.js`) has zero DOM dependencies outside OffscreenCanvas / Canvas 2D pixel buffers so algorithms remain testable and fast.
3. Never use `transition: all`, never use `ease-in` for UI interactions, never animate from `scale(0)`, and never animate keyboard-initiated actions (`Space` peek, `+/-` zoom, `0` fit, `Ctrl+V` paste).
4. Keep every numeric readout on `font-variant-numeric: tabular-nums` with reserved width so scrubbing sliders or switching Copy → Copied causes zero layout shift.
5. Gate all hover transforms/highlights behind `@media (hover: hover) and (pointer: fine)` and respect `@media (prefers-reduced-motion: reduce)`.
6. Maintain a live browser visual audit before shipping UI changes.

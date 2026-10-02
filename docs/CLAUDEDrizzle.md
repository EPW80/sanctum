# Drizzle Animation

Single-file canvas animation. No build tools, no dependencies.

## Stack

- Vanilla JS + HTML5 Canvas
- No frameworks, no bundler

## Architecture

- IIFE wraps all code (no global leaks)
- `Raindrop` class: owns position, speed, opacity, length
- `animate()` loop via `requestAnimationFrame`
- Canvas auto-resizes on window resize

## Conventions

- Don't add dependencies. This is intentionally zero-dependency.
- Don't extract into multiple files. Single-file is the design constraint.
- Do keep the IIFE pattern — no globals.
- Do use `class` for particle types (Raindrop, or future additions like snow/fog).

## Key Parameters

- Drop count: 300 (tune for density)
- Speed range: 1–3 (tune for intensity)
- Length range: 5–20px
- Color: `rgba(173, 216, 230, opacity)` — light blue
- Background: `#0a0a0a`

IMPORTANT: Always test resize behavior after canvas changes — drops must redistribute correctly.

## Extending

For new weather effects, follow the Raindrop pattern: class with `reset()`, `update()`, `draw()` methods. Add to the same animation loop.

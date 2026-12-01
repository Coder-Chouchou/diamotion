# Contributing to DiaMotion

Thanks for your interest in improving **DiaMotion**!

## 6-Layer Acyclic Architecture

All source modules under `src/` follow a strict, acyclic 6-layer dependency graph (`test/architecture.test.mjs` enforces these rules automatically on every `npm run verify`):

```text
  [1] src/core/*          Pure zero-dep scalar/text/shape/SVG-path/wave/validation primitives
       ├──► [2] src/lint/*     Pure in-memory structural, provenance & ADHD budget rules
       ├──► [3] src/player/*   Zero-dep <dg-player> Web Component, SVG renderer & animations
       └──► [4] src/layout/*   Shared bounds/wave/contour/ortho-router helpers + 6 engines
                 └──► [5] src/audit/*     Headless Shadow DOM redline checks & clean SVG export
                           └──► [6] src/pipeline/* + src/adapters/*   Node CLI/FS/browser orchestration
```

### Hard Architectural Invariants

1. **Zero-dependency browser trees (`src/core/*`, `src/player/*`, `src/audit/dom-*.mjs`, `src/audit/svg-export.mjs`)**:
   - Zero `node:*` imports, zero external npm packages (`elkjs`, `@viz-js/viz`, `svgo`).
   - Static named ESM imports/exports only (`import { a } from './b.mjs'`, `export function ...`, `export { a } from './b.mjs'`) — **never** `export default`, `export *`, or dynamic `import()`, because `src/adapters/esm-bundle.mjs` bundles `src/player/component.mjs` into `player/dg-player.js` and `src/audit/dom-checks.mjs` into the browser audit probe.
2. **Pure static linter (`src/lint/*`)**:
   - Imports only `src/core/*` and `src/lint/*` (in-memory objects only, zero filesystem or layout-engine dependencies).
3. **Clean engine isolation (`src/layout/engines/*`)**:
   - Each of the 6 layout engines (`faithful`, `graphviz`, `elk`, `grid`, `sequence`, `manual`) imports shared algorithms from `src/core/*` and `src/layout/*.mjs` — **never** sideways from another file in `src/layout/engines/`.
   - Heavy third-party layout runtimes (`elkjs` in `elk.mjs`, `@viz-js/viz` in `graphviz.mjs`) are loaded lazily on first invocation only.
4. **Cohesive module size discipline**:
   - Keep every `src/**/*.mjs` module focused on a single cohesive responsibility (`<= 900` lines max). Split new subsystems into clean acyclic helpers rather than growing monolith files.
5. **Theme-agnostic data contract**:
   - `diagram.json` / `static.json` / `story.json` must never contain raw colors, fonts, or inline CSS; express semantics via `kinds` slots (`1..6` or `"neutral"`), styled through `--dg-*` CSS custom properties.

## Coding Standards

- **Encoding & Formatting** (`.editorconfig`): UTF-8, LF (`\n`) line endings, 2-space indentation, final newline, and zero trailing whitespace on `.mjs`, `.json`, and `.css` files.
- **Player Bundle Sync**: After editing anything under `src/core/` or `src/player/`, rebuild and verify:
  ```bash
  npm run build:player
  npm run verify
  ```

## Development Workflow

```bash
npm install
npm run verify            # checks player bundle freshness + runs all node:test suites (incl. architecture checks)
node tools/check.mjs examples/ualink-dl-fsm/diagram.json --no-shots --no-compare
```

## Pull Request Checklist

- [ ] `npm run verify` passes with zero failures (`check:player` + `npm test`).
- [ ] Representative examples across all 6 engines pass `node tools/lint.mjs` / `node tools/check.mjs`.
- [ ] New JSON schema fields are documented in `schema/diagram.schema.json`, `skills/diamotion/SKILL.md`, `README.md`, and `README.zh-CN.md`.
- [ ] Line endings are LF and zero trailing whitespace exists across source files.

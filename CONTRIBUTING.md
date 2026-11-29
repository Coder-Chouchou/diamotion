# Contributing to DiaMotion

Thanks for your interest in improving **DiaMotion**!

## Architecture Rules

Please keep these module boundaries intact:

1. **Zero-dependency browser core (`src/core/*`, `src/player/*`)**:
   - No `node:*` imports, no `elkjs`, no external packages.
   - Static named ESM imports/exports only (`import { a } from './b.mjs'`, `export function ...`), because `tools/bundle-player.mjs` bundles `src/player/component.mjs` directly into `player/dg-player.js`.
2. **Pure static linter (`src/lint/*`)**:
   - Keep lint rules pure (in-memory objects only, no filesystem I/O).
3. **Theme-agnostic data contract**:
   - `diagram.json` / `static.json` / `story.json` must never contain raw colors, fonts, or inline CSS; express semantics via `kinds` slots (`1..6` or `"neutral"`), styled through `--dg-*` CSS custom properties.
4. **Always keep `player/dg-player.js` in sync**:
   - After editing anything under `src/core/` or `src/player/`, run:
     ```bash
     npm run build:player
     npm run verify
     ```

## Development Workflow

```bash
npm install
npm run verify            # checks player bundle freshness + runs all node:test suites
node tools/check.mjs examples/ualink-dl-fsm/diagram.json --no-shots --no-compare
```

## Pull Request Checklist

- [ ] `npm run verify` passes with zero failures (`check:player` + `npm test`).
- [ ] All examples pass `node tools/lint.mjs`.
- [ ] New JSON schema fields are documented in `schema/diagram.schema.json`, `skills/diamotion/SKILL.md`, `README.md`, and `README.zh-CN.md`.
- [ ] Line endings are LF (`.gitattributes` enforces this automatically).

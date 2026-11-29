<div align="center">

# DiaMotion

**Turn static technical diagrams into theme-agnostic, step-by-step animated visual narratives.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js >= 24](https://img.shields.io/badge/Node.js-%E2%89%A524-339933.svg)](package.json)
[![Player Bundle](https://img.shields.io/badge/Player-Zero--Dep%20Web%20Component-blueviolet.svg)](player/dg-player.js)
[![Agent Skill](https://img.shields.io/badge/AI%20Agent%20Skill-Ready-orange.svg)](skills/diamotion/SKILL.md)

**English** · [简体中文](README.zh-CN.md)

</div>

---

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/fsm-trace-paper.png" alt="DiaMotion Paper Light Theme" />
      <br /><sub><b>Paper (Light)</b> — Decoupled <code>static.json</code> + <code>story.json</code> with single-pass <code>trace</code>, translucent <code>regions</code> &amp; reading-order <code>badges</code></sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/fsm-trace-midnight.png" alt="DiaMotion Midnight Dark Theme" />
      <br /><sub><b>Midnight (Dark)</b> — Identical JSON, zero data edits: theme switches via CSS custom properties with <code>trail: "auto"</code> memory</sub>
    </td>
  </tr>
</table>

## What is DiaMotion?

Dense protocol specifications, hardware architectures, state machines, timing waveforms, and research-paper figures are notoriously hard to read all at once — especially for readers with mild ADHD or anyone scanning a 300-page spec.

**DiaMotion** transforms a static figure (screenshot or PDF figure + surrounding spec text) into an **interactive, step-by-step animated HTML diagram**:

- **Two-Stage Static × Story Decoupling** — Lock a figure's topology and geometry once in `static.json` (assisted by pure-Python PDF vector geometry extraction), then attach any number of lightweight `story.json` walkthroughs (`"base": "./static.json"`) without ever touching layout coordinates again. Single-file `diagram.json` is equally supported.
- **Original-Faithful + ELK Dual Layout Engines** — Mirror a real specification figure's exact alignment, symmetry, vertical pipeline strips, curved arcs, and timing tracks with `layout: "faithful"`, or generate clean coordinate-free layouts from text alone via `layout: { engine: "elk" }`.
- **Theme-Agnostic Semantic Data** — JSON files never contain colors, fonts, or inline CSS (strictly enforced by `lint`). Semantic `kinds` bind to palette slots (`1..6` or `neutral`), and any `--dg-*` CSS theme re-skins the entire `<dg-player>` Web Component instantly.
- **Rich, Restraint-Driven Motion Grammar** — Single-pass stroke draw-in (`trace`), semantic moving `tokens` with synchronized relay chains (`after`) and finite settling (`once`/`repeat`), continuous `flow`, 3-tier history memory (`trail: "auto"`), dynamic `regions` bands, collision-avoidant reading-order `badges`, persistent state diffs (`set`), and declarative `wave` timing rails.
- **Zero-Dep Vector Zoom & Pan Player** — Built-in `- | 100% | +` toolbar, `Ctrl/Cmd + Wheel`, double-click `100% ↔ 200%`, drag-to-pan, and `+ / - / 0` shortcuts powered by crisp SVG `viewBox` zooming (no raster blur).
- **4-Stage Automated Quality Gate** — One command (`node tools/check.mjs`) runs static `lint` (cognitive budgets + verbatim spec quote verification + source inventory), `layout + build` (self-contained offline HTML), live headless-browser Shadow DOM geometry audit (text overflow, overlaps, leader crossings, clipping), and side-by-side `Original | Redraw` visual comparison.

---

## Architecture

```text
  PDF / Screenshot + Spec Text
               │
               ├── (optional) python tools/crop_figure.py   ──▶ original.png + source.txt
               ├── (optional) python tools/pdf_geom.py      ──▶ raw_geometry.json (vector anchors)
               ▼
   ┌───────────────────────────┐        ┌──────────────────────────────────────────┐
   │  static.json (The Stage)  │◀─base──│  story.json (The Script — 1..N stories)  │
   │  elements · kinds · layout│        │  scenes · steps · trace · tokens · notes │
   └───────────────────────────┘        │  regions · badges · trail · verbatim ref │
               │                        └──────────────────────────────────────────┘
               └───────────────────────────┬───────────────────────────────────────┘
                                           ▼
                         node tools/check.mjs <story.json>
                   ┌──────────────────────────────────────────────┐
                   │ 1. lint        Strict budgets, quotes, rules │
                   │ 2. layout+html faithful / ELK → offline HTML │
                   │ 3. CDP audit   Live Shadow DOM check + PNGs  │
                   │ 4. compare     Original | Redraw compare.png │
                   └──────────────────────────────────────────────┘
                                           │
                                           ▼
                 Self-contained offline HTML / <dg-player> Web Component
```

---

## Showcase Gallery

All examples below are built from semantic JSON only (`0 errors / 0 warnings` in `tools/check.mjs`) and rendered by the shared `<dg-player>` component:

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/stack-paper.png" alt="Layered Protocol Stack" />
      <br /><sub><b>Layered Protocol Stack</b> (<code>examples/ualink-fig-1-3-stack</code>)<br />Symmetric stacks, dashed interface guides, moving 64B Flit tokens</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/credits-midnight.png" alt="Chiplet Credits Pipeline" />
      <br /><sub><b>Nested Pipeline &amp; Credit Loops</b> (<code>examples/ualink-chiplet-credits</code>)<br />Vertical strips, nested die groups, multi-scene retrain walkthrough</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/credits-zoom-200.png" alt="200% Crisp SVG Vector Zoom" />
      <br /><sub><b>200% Vector Zoom &amp; Pan</b> (built into <code>&lt;dg-player&gt;</code>)<br />Crisp SVG <code>viewBox</code> zoom on dense pipelines with clean viewport clipping</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/flowchart-paper.png" alt="Decision Flowchart" />
      <br /><sub><b>Decision Flowchart</b> (<code>examples/ualink-flit-flow</code>)<br />Diamond decisions, orthogonal feedback rails, collision-free callout notes</sub>
    </td>
  </tr>
</table>

---

## Quick Start

### Prerequisites

- **Node.js ≥ 24** (native `WebSocket` & `fetch` power headless CDP auditing with zero browser-driver packages)
- **Microsoft Edge or Google Chrome** (auto-detected for `check.mjs` / `shot.mjs`; override via `DG_BROWSER=/path/to/browser`)
- **Python 3** *(optional)* — `pip install pillow` for `tools/compare.py`; `pip install pymupdf` for `tools/crop_figure.py` & `tools/pdf_geom.py`

### Install & Run

```bash
git clone https://github.com/Coder-Chouchou/diamotion.git
cd diamotion
npm install
npm run verify
```

Build and verify the decoupled Route 3 example end-to-end:

```bash
# 1. Verify the reusable static diagram stage alone
node tools/check.mjs examples/ualink-dl-fsm-route3/static.json --static --no-shots

# 2. Build & audit the animated story layered on top of static.json
node tools/check.mjs examples/ualink-dl-fsm-route3/story-trace.json --out examples/ualink-dl-fsm-route3/out-trace
```

Open `examples/ualink-dl-fsm-route3/out-trace/index.html` directly in any browser (works completely offline over `file://`). Use `←`/`→` to step, `Space` to play, `+`/`-`/`0` or `Ctrl + Wheel` to zoom, and `O` to toggle the original figure overlay.

---

## Use as an AI Agent Skill

DiaMotion ships a ready-to-use Agent Skill at [`skills/diamotion/SKILL.md`](skills/diamotion/SKILL.md) following the standard Agent Skills layout.

### Install

- **Agent Skills CLI (`npx skills`)**:
  ```bash
  npx skills add Coder-Chouchou/diamotion
  ```
- **Claude Code / Codex / Antigravity / Cursor (manual install)**:
  1. Clone this repo locally and run `npm install`.
  2. Copy `skills/diamotion/` into your agent's skills directory (e.g. `~/.claude/skills/diamotion/`, `~/.codex/skills/diamotion/`, or your workspace `.cursor/skills/diamotion/`).
  3. Ask your agent to animate any diagram, screenshot, or PDF figure!

### Example Prompts

- *"Animate Figure 2-24 on page 57 of `spec.pdf` using DiaMotion — explain the link bring-up path step by step."*
- *"Pre-generate a reusable `static.json` from this protocol diagram screenshot, verify it with `--static`, then write two separate stories: normal ACK flow and NAK replay recovery."*
- *"Turn these three architecture paragraphs into an ELK auto-laid-out animated diagram."*

---

## Minimal Decoupled Example (Route 3)

**1. `static.json`** — locked topology & layout (authored once, reused across stories):

```json
{
  "$schema": "../../schema/diagram.schema.json",
  "version": 1,
  "id": "tx-rx-static",
  "title": "Simple Handshake",
  "layout": "faithful",
  "kinds": {
    "ctrl": { "slot": 1, "name": "Control" },
    "data": { "slot": 3, "name": "Payload" }
  },
  "elements": [
    { "id": "tx",  "type": "node", "kind": "ctrl", "label": "Sender",   "x": 60,  "y": 100, "w": 120, "h": 54 },
    { "id": "rx",  "type": "node", "kind": "data", "label": "Receiver", "x": 340, "y": 100, "w": 120, "h": 54 },
    { "id": "req", "type": "link", "kind": "ctrl", "from": "tx.right:0.35", "to": "rx.left:0.35", "label": "REQ" },
    { "id": "ack", "type": "link", "kind": "data", "from": "rx.left:0.65",  "to": "tx.right:0.65", "label": "ACK", "dashed": true }
  ]
}
```

**2. `story.json`** — lightweight animation narrative referencing `static.json`:

```json
{
  "$schema": "../../schema/diagram.schema.json",
  "base": "./static.json",
  "id": "tx-rx-story",
  "summary": "Sender issues REQ and waits for a single-pass ACK confirmation.",
  "scenes": [
    {
      "id": "handshake",
      "trail": "auto",
      "steps": [
        { "title": "Overview: Two-Way Handshake", "say": "Sender drives **REQ**; Receiver returns **ACK** on commit." },
        {
          "title": "1. Issue Request",
          "say": "A request token travels across `REQ` to **Receiver**.",
          "focus": ["tx", "rx"],
          "tokens": [{ "via": ["req"], "text": "REQ", "tone": "accent", "once": true }],
          "badges": [{ "at": "tx", "text": "1" }, { "at": "rx", "text": "2" }]
        },
        {
          "title": "2. Confirm with ACK",
          "say": "Receiver draws back a green `trace` along `ACK` without breaking the dashed wire.",
          "focus": ["rx", "tx"],
          "trace": ["ack"],
          "mark": { "rx": "ok", "ack": "ok" },
          "regions": [{ "of": ["tx", "rx"], "tone": "ok", "pad": 12, "dashed": true }],
          "notes": [{ "at": "rx", "text": "Committed", "tone": "ok" }]
        }
      ]
    }
  ]
}
```

---

## Reference Examples

| Folder | Archetype | Key Features Shown |
|---|---|---|
| [`examples/ualink-dl-fsm-route3/`](examples/ualink-dl-fsm-route3/) | Decoupled FSM (`static.json` + `story-trace.json`) | Route 3 `base` reuse, `step.trace`, `regions`, `badges`, `trail: "auto"`, zoom UI |
| [`examples/ualink-fig-1-2/`](examples/ualink-fig-1-2/) | Topology / Hierarchical Block Diagram | Nested `group.contains`, multi-kind topology, faithful alignment |
| [`examples/ualink-fig-1-3-stack/`](examples/ualink-fig-1-3-stack/) | Layered Protocol Stack | Symmetric stacks, dashed interface `guide` rails, `tokens` + `flow` |
| [`examples/ualink-dl-fsm/`](examples/ualink-dl-fsm/) | State Machine (FSM) | Smooth centripetal Catmull-Rom `curve: true` arcs, dual scenes |
| [`examples/ualink-flit-flow/`](examples/ualink-flit-flow/) | Flowchart / Decision Logic | `diamond` decisions, orthogonal feedback channels, `set` state updates |
| [`examples/ualink-chiplet-credits/`](examples/ualink-chiplet-credits/) | Nested Pipeline & Credit Loops | `vertical: true` strips, nested die groups, 5 credit loops, 200% zoom showcase |

---

## CLI Reference

| Command | Purpose |
|---|---|
| `node tools/check.mjs <file> [--themes paper,midnight] [--out <dir>] [--loose] [--static] [--no-shots] [--no-compare]` | Unified 4-stage quality gate (`lint` → `layout+build` → CDP Shadow DOM audit + shots → `compare.png`) |
| `node tools/lint.mjs <file> [--source text.txt] [--loose] [--static]` | Strict static validator (schema, theme-agnostic guard, budgets, geometry, verbatim quotes) |
| `node tools/layout.mjs <file> [-o resolved.json]` | Run `faithful`, `elk`, or `manual` layout and emit resolved coordinates |
| `node tools/build.mjs <file> [-o index.html] [--theme paper] [--no-switcher] [--static]` | Build self-contained offline HTML (works directly over `file://`) |
| `node tools/shot.mjs <file> [--themes paper,midnight] [--out <dir>] [--size 1280x1000]` | Fast headless CDP screenshots across themes × scenes × steps |
| `python tools/crop_figure.py <spec.pdf> --page N --figure "x-y" --out <dir>` | Auto-crop a PDF figure into `original.png` + `source.txt` (PyMuPDF) |
| `python tools/pdf_geom.py <spec.pdf> --page N --figure "x-y" -o raw_geometry.json` | Extract normalized PDF vector boxes/lines/text anchors for `static.json` |
| `python tools/compare.py <orig.png> <redraw.png> -o compare.png` | Compose side-by-side `Original \| Redraw` visual verification image (Pillow) |
| `npm run build:player` / `npm run verify` | Rebuild `player/dg-player.js` from `src/player/*` + `src/core/*` and run full test suite |

---

## Embedding `<dg-player>` & Theme Contract

Embed the zero-dependency Web Component in any static site, Markdown doc, slide deck, or video recorder:

```html
<link rel="stylesheet" href="themes/midnight.css">
<script src="player/dg-player.js"></script>

<section class="dg-theme-midnight">
  <!-- Load pre-resolved JSON over HTTP -->
  <dg-player src="resolved.json"></dg-player>

  <!-- Or inline JSON (works over file:// with zero server) -->
  <dg-player><script type="application/json">{ ... }</script></dg-player>
</section>

<style>
  /* Override any token without touching diagram data */
  dg-player.brand { --dg-accent: #ff3366; --dg-c1: #0057ff; --dg-radius: 2px; }
</style>
```

- **Attributes**: `scene`, `step`, `keyboard="global"`, `chrome="full | minimal | static | none"`, `still`
- **JS API**: `el.data = obj`, `next()`, `prev()`, `goto(scene, step)`, `play()`, `pause()`, `zoom`, `setZoom(level, fx?, fy?)`, `zoomIn()`, `zoomOut()`, `resetZoom()`, plus the `dg-step` custom event (`detail: { scene, step, total, data }`) for narration/video sync
- **Shortcuts**: `←` / `→` step · `Space` play/pause · `Home` / `End` · `+` / `-` / `0` (or `Ctrl+Wheel` / double-click + drag) zoom & pan · `O` toggle original overlay · `Esc` close overlay

<details>
<summary><b>Full CSS Custom Property Contract (<code>--dg-*</code>)</b></summary>

| Token | Role |
|---|---|
| `--dg-page`, `--dg-bg`, `--dg-surface`, `--dg-surface-2`, `--dg-border` | Page, canvas, panel surfaces, borders |
| `--dg-ink`, `--dg-ink-2`, `--dg-ink-3`, `--dg-on-solid` | Primary/secondary/muted ink and text on solid fills |
| `--dg-c1` … `--dg-c6`, `--dg-neutral` | Semantic palette slots mapped from `kinds` |
| `--dg-accent`, `--dg-danger`, `--dg-ok` | Active focus/trace/changed, fault/error, success/commit colors |
| `--dg-dim`, `--dg-visited` | Non-focused dim opacity & `trail: "auto"` visited opacity |
| `--dg-fill-mix`, `--dg-stroke-mix`, `--dg-chip-mix` | Color-mix tint strengths for shapes and chips |
| `--dg-radius`, `--dg-stroke-w`, `--dg-link-w`, `--dg-focus-w`, `--dg-focus-shadow` | Corner radius, line weights, focus glow |
| `--dg-font`, `--dg-font-mono`, `--dg-label-weight` | Typography overrides |
| `--dg-dur`, `--dg-ease`, `--dg-trace-dur`, `--dg-flow` | Transition timing, trace sweep duration, flow dash color |
| `--dg-token-bg`, `--dg-token-ink`, `--dg-note-bg`, `--dg-note-ink`, `--dg-group-stroke` | Token, note, and group frame styling |
| `--dg-max-h`, `--dg-tall-max-h` | Stage maximum height caps (`72vh` / `88vh` defaults) |

</details>

---

## Repository Structure

```text
diamotion/
├── src/
│   ├── core/            Pure isomorphic model, CJK-aware text, geometry & validation (zero Node/DOM/elkjs)
│   ├── player/          Modular <dg-player> source (component, styles, svg-renderer, svg-primitives, svg-wave, notes, overlays, tokens)
│   ├── layout/          Pluggable layout registry (faithful, elk + elk-postroute, manual, shared)
│   ├── lint/            Pure rule-based static linter (structure, pedagogy, verbatim quote verifier)
│   ├── audit/           Headless CDP Shadow DOM live geometry auditor
│   ├── pipeline/        Offline HTML builder & unified 4-stage check runner
│   └── adapters/        Zero-dep CDP browser driver, CLI parser, ESM bundler, filesystem loader, compare bridge
├── player/dg-player.js  Pre-built zero-dependency Web Component bundle
├── themes/              Built-in CSS themes (paper.css, midnight.css)
├── schema/              JSON Schema (Draft 2020-12) for diagram.json, static.json & story.json
├── skills/diamotion/    Portable AI Agent Skill (SKILL.md)
├── tools/               Thin Node & Python CLI entrypoints
├── examples/            6 verified UALink reference diagrams (single-file & Route 3 decoupled)
├── docs/assets/         Curated visual showcase screenshots
└── test/                Zero-dep node:test suite (87 tests)
```

---

## Contributing & License

Contributions are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md) for architecture boundaries and PR checks.

Licensed under the [MIT License](LICENSE).

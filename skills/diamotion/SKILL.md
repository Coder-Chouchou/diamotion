---
name: diamotion
description: >-
  Turns either a static technical diagram (screenshot, or PDF page + figure number)
  OR pure text / spec clauses / one-line prompts (no reference figure) into a crisp
  standalone SVG vector diagram plus a step-by-step animated Web Component (<dg-player>)
  that a reader with mild ADHD can grasp quickly. Supports 6 hardware protocol diagram
  archetypes via deterministic engines (faithful, graphviz, elk, grid, sequence, manual),
  smooth cubic-Bezier FSM splines, crisp 90-degree rectilinear rounded contours for
  cross-cutting/intersecting sets, declarative cinema camera framing, and zero-distortion
  standalone .svg export.
---

# DiaMotion Skill v3.9

> **Tool Home**: The root of your local `diamotion` clone (denoted `<diamotion>` below; run CLI commands from `<diamotion>` or set `$DIAMOTION_HOME`). Read `<diamotion>/README.md` (or `README.zh-CN.md`) for setup (`npm install`, Node ≥ 24, Edge/Chrome, optional Python + Pillow/PyMuPDF) and the `--dg-*` theme contract.
> **Schema**: `<diamotion>/schema/diagram.schema.json`.
> **Reference examples** (all 34 passing `tools/check.mjs` with `0 errors / 0 warnings`):
> - **Flagship Showcase Suite (neat textbook proportions — copy this style first! Gallery at `examples/showcase-gallery.html`)**:
>   - `examples/showcase-01-link-training-fsm/` (`graphviz`) · `examples/showcase-02-crypto-cutthrough-rtl/` (`elk` + 90° contour) · `examples/showcase-03-mesh-noc-routing/` (`grid` 3×3 Mesh + L-contour) · `examples/showcase-04-flit-header-register/` (`grid colGap:0` 128b bit-fields) · `examples/showcase-05-axi-burst-wavedrom/` (`grid + wave` + `@cycle` S-curves) · `examples/showcase-06-chi-coherency-seq/` (`sequence` 4-actor DCT) · `examples/showcase-07-dual-pod-fabric/` (`grid` Dual-Plane × Pod) · `examples/showcase-08-cdc-fifo-hybrid/` (`elk + wave` CDC FIFO hybrid)
> - **Cinema Camera Tutorial Walkthrough (v3.9)**:
>   - `examples/cinema-camera-demo/` (`elk` 8-stage pipeline + 12-step `camera: "focus"`/`{ target, zoom, pad }` + `pulse` + `trace` + `tokens[].once` + `trail: "auto"`)
> - **With original figure (`faithful`)**:
>   - `examples/ualink-fig-1-2/` — Topology / Hierarchical Block Diagram
>   - `examples/ualink-fig-1-3-stack/` — Layered Protocol Stack
>   - `examples/ualink-dl-fsm/` — State Machine (FSM)
>   - `examples/ualink-dl-fsm-route3/` — Decoupled `static.json` + `story-trace.json` (`trace` + `regions` + `badges` + `trail: "auto"`)
>   - `examples/ualink-flit-flow/` — Flowchart / Decision Logic
>   - `examples/ualink-chiplet-credits/` — Nested Pipeline & Credit Loops
>   - `examples/pcie-fig-1-12-type1-header/` — Nested Subdiagram PCIe Bridge + Zero-Gap Type 1 Header (`group.layout` + `bar` + `solid`/`surface` + `routing: "straight"`)
> - **Compiler Stress & High-Density Regression Suites**:
>   - `examples/text-*`, `examples/stress-01..10` (`examples/stress-gallery.html`), and `examples/extreme-01..06` (`examples/extreme-gallery.html`)

## Two goals (nothing else matters)
1. **The reader understands the figure fast.** One idea per step. Show cause and effect with motion and smooth camera framing. Keep text short and anchored on the diagram.
2. **The output is accurate, crisp, and theme-agnostic.** Author **semantic data only**: no HTML, CSS, JS, colors, or fonts. Every `tools/check.mjs` run produces **both** standalone full-canvas vector `.svg` files (`diagram.svg` + `diagram.<theme>.svg`, ready for PPT/Figma/Illustrator/Visio/Docs) **and** a self-contained interactive `index.html`.

## Iron Law #1 for Text-Only / Spec-Clause Generation: ZERO HALLUCINATION (第一铁律：零脑补)
When generating a diagram from pure text, spec clauses, or a conversational prompt without `original.png`:
- **Draw ONLY the modules, ports, fields, signals, and groups explicitly stated in the user's text/prompt.** Never invent "helpful" background blocks (no unmentioned Host CPU, PCIe Root Complex, Memory Controller, Management NIC, Clock PLL, etc.).
- **Put the user's prompt or spec clause into root `"prompt": "..."`** and list **every** key entity/port/group from that text in `"sourceItems": [...]`. `lint` enforces 100% coverage in `sourceItems`, suppresses missing-`sourceText` warnings when `prompt` is set, and rejects fabricated `step.quote`s when `sourceText` is absent.
- **Deterministic Spatial Conventions**:
  - Upstream → downstream hierarchy / topology: default `direction: "DOWN"` (`elk`) or top-to-bottom `row: 0..N` (`grid`).
  - Dataflow pipeline / state transitions / time progression: default `direction: "RIGHT"` (`elk`).
  - Numbered sibling modules / ports (`Acc 0..3`, `P0..P7`, `Lane 0..3`): strictly preserve ascending order left-to-right / top-to-bottom (`preserveOrder: true` is on by default in `elk`; integer `col` / `row` in `grid` & `sequence`).
  - Cross-cutting / intersecting / union sets (`group`): list exact `contains: [...]` on every group (add `overlay: true` on secondary cross-cutting groups when helpful). Never drop members to force a tree: the layout engine automatically emits clean rounded rectangles when no foreign node intrudes, or crisp **90° rectilinear rounded polygon contours (`group.contour`)** that detour around foreign nodes (never organic blob/BubbleSets curves).

## Deterministic Engine Selection Table (6 Hardware Protocol Archetypes)

| Archetype | When to Use | Exact `layout` Config |
|---|---|---|
| **0. Original-Faithful (`faithful`)** | Reference screenshot or PDF figure (`original.png`) exists | `"layout": "faithful"` (mirror exact rows/cols/symmetry/arcs; **zero topology invention** — never turn braces, collector bars, or annotations into fake `dot` hubs or split wires just to animate tokens) |
| **1. State Machine / Cyclic Control Graph (`graphviz`)** | Protocol FSMs (LTSSM, DL/PL, Cache Coherency), dense back-edges, bidirectional shuttle pairs, self-loops | `"layout": { "engine": "graphviz", "direction": "DOWN"\|"RIGHT", "splines": "spline" }` + `"layer": "FIRST"` on initial state (smooth cubic-Bezier splines, auto shuttle lenses & teardrop self-loops) |
| **2. Hardware RTL / Block Topology / Pipeline (`elk`)** | Multi-shape RTL block diagrams, cross-layer pipelines, decision flowcharts, explicit orthogonal ports, intersecting sets | `"layout": { "engine": "elk", "direction": "DOWN"\|"RIGHT", "routing": "ORTHOGONAL", "preserveOrder": true }` (prefer pure node `id` or semantic `id.side`; omit `:frac` so `elkjs` optimizes port order & straight alignment) |
| **3. 2D Matrix / Symmetric Stack / Cross-Plane Fabric (`grid`)** | Symmetric protocol stacks, crossbar fabrics, horizontal plane × vertical pod slices | `"layout": { "engine": "grid", "colGap": 48, "rowGap": 56, "uniformCols": true }` + integer `row`, `col`, `rowSpan`, `colSpan` |
| **4. Register / Packet Bit-Field Strip (`grid`, `colGap: 0`)** | 32b/64b/Flit header bit fields touching edge-to-edge | `"layout": { "engine": "grid", "colGap": 0, "rowGap": 20, "stretchCells": true }` + `sharp: true` on bit-field `box` nodes |
| **5. Multi-Track Aligned Timing Waveforms (`grid` + `wave`)** | Clock/bus/handshake signal timing rails aligned at `t = 0` | `"layout": { "engine": "grid", "rowGap": 20 }` + `type: "wave"` using compact WaveDrom `wave` + `data` strings (prefer over manual `segments`; `t = 0` & uniform `cycleW` auto-align across all tracks, with top cycle `ticks` & vertical sampling grid) |
| **6. Protocol Handshake / Sequence Diagram (`sequence`)** | Multi-actor request/response transactions, snoop flows, self-call checks | `"layout": { "engine": "sequence", "actorGap": 76, "stepGap": 58 }` (Actor `node`s auto-spawn dashed lifelines; `link`s slot top-to-bottom) |

## Hard rules
- **Never hand-write a per-diagram HTML/SVG/JS page.** Author `diagram.json` (or `static.json` + `story.json`) and build/verify it with `tools/check.mjs`.
- **Zero colors or fonts in data.** Express meaning only via `kinds` (`{ "ualink": { "slot": 1, "name": "UALink" } }` using slots `1..6` or `"neutral"`). `lint` always rejects raw style keys (`color`, `fill`, `stroke`, `bg`, `background`, `backgroundColor`, `font`, `fontFamily`, `css`, `theme`, and `style` on non-links).
- **Do not edit `player/` or `themes/` for one diagram.** If a capability is genuinely missing, extend the toolkit *generically*, run `npm run build:player && npm run verify`, and document it in `schema/diagram.schema.json` and the READMEs.
- **Tri-state provenance & grounding**:
  - **With `sourceText`**: ≥ 50% of main-scene non-overview steps must carry verified verbatim `quote`s; every other non-overview step needs a non-verbatim `tag` (`推断|非原文|示意|假设|通用知识`). Keep modal verbs exact (`shall` ≠ `may`).
  - **Without `sourceText`, with `prompt`**: omit `step.quote` (forbidden without `sourceText`); populate `sourceItems` with every entity from `prompt`.

## Workflow

1. **Prepare inputs** in a working folder (e.g., `diagrams/<slug>/`, or a user-specified path):
   - **From a PDF**:
     ```bash
     python tools/crop_figure.py <spec.pdf> --page N --figure "x-y" --out <dir> [--pages-text a-b] [--clip x0,y0,x1,y1]
     python tools/pdf_geom.py <spec.pdf> --page N --figure "x-y" -o <dir>/raw_geometry.json [--canvas-w 1100] [--clip x0,y0,x1,y1]
     ```
     **Always visually inspect `original.png`**; re-run with `--clip` if needed.
   - **From a screenshot**: save as `<dir>/original.png` and accompanying text as `<dir>/source.txt`.
   - **From pure text / spec clauses / one-sentence prompt (no image)**: no `original.png` needed — record the exact user text in `"prompt"` inside `<dir>/diagram.json`, extract the complete entity list into `"sourceItems"`, and pick the matching deterministic engine from the table above.
   - **Two-stage decoupled workflow (Route 3)**: lock geometry in `<dir>/static.json` (`node tools/check.mjs <dir>/static.json --static`), then author `<dir>/story-*.json` referencing `"base": "./static.json"`.

2. **Author theme-agnostic `diagram.json` (or `static.json` + `story.json`).**
   - Root metadata: `"$schema"`, `"version": 1`, `"id"`, `"title"`, `"source"`, `"summary"` (≤ 40 visual chars), `"prompt"` (when text-only) or `"original"` + `"sourceText"`, `"sourceItems": [...]`, `"glossary": { ... }`.
   - **Rich inline text**: use `_{...}` for subscript and `^{...}` for superscript (e.g. `T_{HS-PREPARE}`, `2^{16}`, `D_{0}`).
   - Elements:
     - `node`: `id`, `label` (`\n` for multi-line), optional `sub`, `kind`, `shape`: `box | round | pill | circle | diamond | chip | tag | mux | cylinder | hexagon | xor | dot | brace | bar` (use `bar` for thick bus rails with external `labelPos`: `top|bottom|left|right`; use `brace` + `orient` for range/span curly brackets with auto-placed outer `label`), `fill` (`tint|surface|solid`), `orient` (`right|left|down|up`), `sharp`, `dashed`, `double`, `stack`, `vertical` + `verticalDir`, `row`/`col`/`rowSpan`/`colSpan` (for `grid`/`sequence`/`graphviz`), `order`/`partition`/`layer`/`layerConstraint` (for `graphviz`/`elk`).
     - `group`: `type: "group"`, `label`, `kind`, `border` (`dashed|solid|none`), `fill` (`none|tint|surface|solid` — nested `-outside` labels over `solid` parents auto-apply contrast styling), `sharp` (`true` for 0px architectural/register corners), `contentAlign` (`center|left|right|top|bottom`), `layout` (recursive independent sub-diagram engine/config without manual internal coordinates), `labelPos`, `contains: [childIds...]`, optional `overlay: true` (for cross-cutting sets), `pad`.
     - `wave`: `type: "wave"`, `row` (in `grid`, omitting `x, y` for auto-aligned `t = 0`), optional `h`, `kind`, `label`, and **preferred WaveDrom compact syntax**: `wave` string (`'p'/'P'` posedge square clock with optional `↑` sampling arrows, `'n'/'N'` negedge clock, `'0'/'l'/'L'` low, `'1'/'h'/'H'` high with pulse tint, `'='` or `'2'..'9'` semantic slot-colored bus data beats (`'3'`=ok, `'4'`=warn/hold, `'5'`=danger/error), `'x'` invalid hatch, `'z'` high-Z dashed mid-rail, `'.'` repeat/extend previous cycle, `'|'` gap break), `data: ["Beat0", ...]`, optional `period`, `phase`, `ticks` (`true` or prefix `"C"`), `tickStart` (e.g. `1`), `nodes` (e.g. `".a..b"`). Legacy `segments: [{ type, w, label?, cycles?, highlight? }]` remains 100% supported.
     - `link`: `type: "link"`, `from`, `to` (`"id"`, `"id.side"`, `"id.side:frac"`, OR **cross-track timing anchor** `"<waveId>@<cycle>[:top|bottom|mid]"` / `"<waveId>@<nodeChar>"` which auto-routes smooth WaveDrom causal S-curves, outward hop arcs, or `arrow: "both"` horizontal dimension spans), `routing: "auto"|"straight"|"orthogonal"` (`"straight"` enforces direct 2-point point-to-point projection/bus stems), `style: "line"|"bus"|"guide"|"block"`, `z: "auto"|"top"`, `dashed`, `arrow` (`none|end|start|both`), `label`, `labelBg`, `row` (optional slot override in `sequence`), `constraint: false` (lateral/non-ranking link in `elk`/`graphviz`).
     - `label`: `type: "label"`, `text`, `anchor`, `strong`, optional `attach: "<id>"` (`side`, `labelAt`, `gap`, `dx`/`dy`/`labelOffset`) or `row`/`col`.

3. **Design steps for ADHD readers & smooth tutorial pacing** (strict budgets enforced as errors by `lint`):
   - `3–24` steps per scene (adaptive `.dots` progress bar fits 12–24 steps cleanly on a single line); main scene step 1 is an overview (**no `focus`**); ≥ 1 focused step (`focus` ≤ 6 ids).
   - **Cinema Camera (`camera`) & Trail (`trail`)**:
     - `scene.camera`: `"fit"` (default) or `"focus"` (auto-zooms each focused step to frame `focus` + current-step `notes`/`regions`/`badges` without clipping; empty `focus` falls back to `"fit"`).
     - `step.camera`: `"fit"` | `"focus"` | `{ target?, pad?, maxZoom?, zoom?, dur? }` (`pad` default `44`, `maxZoom` `1..4` default `2.2`, `zoom` `1..4|null`, `dur` `0..2000` ms default `460`, `easeInOutCubic` rAF; yields on manual zoom/pan and restores on step change; instant settle in `still` / `prefers-reduced-motion`).
     - **Recommended tutorial combo**: `scene.trail: "auto"` + `scene.camera: "focus"` + `step.trace` (single-pass draw-in) + `step.tokens[].once: true` + `step.pulse` (single 680ms zero-displacement glow/stroke entry pulse, no `transform: scale`).
   - Motion & overlays: `tokens` (`via`, `tone`, `after`, `once`, `repeat`), `flow`, `trace`, `pulse`, `set`, `mark` (`danger|ok|off`), `show`/`hide`, `regions` (≤ 3), `badges` (≤ 6, ≤ 2 chars), `notes` (≤ 2, ≤ 12 visual chars).
   - Captions: `title` ≤ 18 visual chars; `say` ≤ 70 visual chars (≤ 2 `**bold**` pairs).

4. **Verify and export with one command** (run from `<diamotion>`):
   ```bash
   node tools/check.mjs <dir>/diagram.json [--themes paper,midnight] [--out <dir>] [--svg-steps] [--svg-bg solid|transparent] [--no-svg] [--no-shots] [--no-compare]
   ```
   `check.mjs` runs 4 stages and writes `<dir>/check-report.json`:
   1. `lint` — structure, forbidden style keys, tri-state `sourceText`/`prompt` + `sourceItems` completeness, strict ADHD budgets (`3–24` steps, `camera`, `pulse`).
   2. `layout + build` — `faithful` / `graphviz` / `elk` / `grid` / `sequence` / `manual` resolution → `<dir>/index.html`.
   3. `audit + shots + svg` — live headless Shadow DOM audit enforcing all hard redlines (`wire-node-pierce`, `wire-collinear-overlap`, `wire-text-cross`, `group-border-clash`, `group-member-outside`, `camera-focus-clipped`, full-viewBox clip & text overlap) across every `theme × scene × step`, capturing `<dir>/shots/*.png` **and** exporting SVGO-cleaned, computed-style-baked full-canvas standalone `<dir>/diagram.svg` (paper) + `<dir>/diagram.midnight.svg` (zero `var(--*)` or `color-mix()`, ready for PPT/Figma/Visio; `--svg-steps` preserves each step's camera viewBox).
   4. `compare` — side-by-side `<dir>/compare.png` when `original.png` is present (`SKIP` for text-only diagrams).

   **Loop until `RESULT: PASS` (`0 errors / 0 warnings`), AND visually inspect rendered shots (`paper` & `midnight`) PLUS `compare.png` side-by-side whenever `original.png` exists (verify connector topology, arrowheads, braces/brackets, and labels match the original — fix any structural drift before delivering)!**

5. **Deliver.**
   - Always deliver **both** the standalone vector diagrams (`<dir>/diagram.svg`, `<dir>/diagram.midnight.svg`) **and** the interactive walkthrough (`<dir>/index.html`), plus `<dir>/diagram.json` (and `<dir>/compare.png` when an original figure exists).

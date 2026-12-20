<div align="center">

# DiaMotion

**Turn static technical diagrams or protocol text into crisp standalone SVGs and step-by-step animated visual narratives.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Version: 3.8.0](https://img.shields.io/badge/Version-3.8.0-0ea5e9.svg)](package.json)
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

**DiaMotion** transforms either a static figure (screenshot / PDF figure + spec text) **or** a pure natural-language / spec-clause prompt into **crisp standalone `.svg` vector diagrams** and an **interactive, step-by-step animated HTML walkthrough**:

- **Two-Stage Static × Story Decoupling** — Lock a figure's topology and geometry once in `static.json` (assisted by pure-Python PDF vector geometry extraction), then attach any number of lightweight `story.json` walkthroughs (`"base": "./static.json"`) without ever touching layout coordinates again. Single-file `diagram.json` is equally supported.
- **Original-Faithful + 6-Archetype Auto-Layout Suite (with Recursive Subdiagrams)** — Mirror a real specification figure's exact alignment, symmetry, vertical pipeline strips, curved arcs, and timing tracks with `layout: "faithful"`, or generate clean coordinate-free hardware diagrams directly from spec text / prompts via `graphviz` (smooth cubic-Bezier FSM splines, bidirectional shuttle lenses & teardrop self-loops), `elk` (multi-shape RTL pipelines, explicit ports & crisp 90° rectilinear rounded `group.contour` envelopes for intersecting sets), `grid` (2D protocol stacks, `colGap: 0` register bit-field strips, `shape: "bar"` bus rails, and WaveDrom-grade `wave` + `data` timing diagrams), and `sequence` (actor lifelines, time-slotted handshakes & self-calls). Any group can declare an independent nested `group.layout` sub-diagram with semantic `fill: "surface"|"solid"`, `sharp: true`, `contentAlign`, and direct per-link `routing: "straight"` projections.
- **Dual Standalone `.svg` + Interactive HTML Delivery** — Every `node tools/check.mjs` run automatically bakes computed theme colors into zero-CSS-variable, SVGO-optimized standalone vector files (`diagram.svg` + `diagram.<theme>.svg`, directly editable in PowerPoint, Figma, Illustrator, and Visio) alongside the offline `<dg-player>` HTML walkthrough.
- **Theme-Agnostic Semantic Data** — JSON files never contain colors, fonts, or inline CSS (strictly enforced by `lint`). Semantic `kinds` bind to palette slots (`1..6` or `neutral`), and any `--dg-*` CSS theme re-skins the entire `<dg-player>` Web Component instantly.
- **Rich, Restraint-Driven Motion Grammar** — Single-pass stroke draw-in (`trace`), semantic moving `tokens` with synchronized relay chains (`after`) and finite settling (`once`/`repeat`), continuous `flow`, 3-tier history memory (`trail: "auto"`), dynamic `regions` bands, collision-avoidant reading-order `badges`, persistent state diffs (`set`), and declarative `wave` timing rails.
- **Zero-Dep Vector Zoom & Pan Player** — Built-in `- | 100% | +` toolbar, `Ctrl/Cmd + Wheel`, double-click `100% ↔ 200%`, drag-to-pan, and `+ / - / 0` shortcuts powered by crisp SVG `viewBox` zooming (no raster blur).
- **4-Stage Automated Quality Gate** — One command (`node tools/check.mjs`) runs static `lint` (cognitive budgets + verbatim spec quote verification + source inventory), `layout + build` (self-contained offline HTML), live headless-browser Shadow DOM geometry audit (`wire-node-pierce`, `wire-collinear-overlap`, `wire-text-cross`, `group-border-clash`, `group-member-outside`, text overflow/overlap, clipping), and side-by-side `Original | Redraw` visual comparison.

---

## Architecture

```text
  PDF / Screenshot + Spec Text                    Pure Spec Clauses / Natural-Language Prompt
                │                                                      │
                ├── (optional) python tools/crop_figure.py             │  (Zero Hallucination:
                ├── (optional) python tools/pdf_geom.py                │   prompt + sourceItems)
                ▼                                                      ▼
   ┌───────────────────────────┐        ┌───────────────────────────────────────────────────┐
   │  static.json (The Stage)  │◀─base──│  diagram.json / story.json                        │
   │  elements · kinds · layout│        │  scenes · steps · trace · tokens · regions · wave │
   └───────────────────────────┘        └───────────────────────────────────────────────────┘
                │                                                      │
                └──────────────────────────┬───────────────────────────┘
                                           ▼
                         node tools/check.mjs <diagram.json>
                   ┌────────────────────────────────────────────────────────┐
                   │ 1. lint        Budgets, tri-state provenance, rules    │
                   │ 2. layout+html faithful|graphviz|elk|grid|sequence     │
                   │ 3. CDP audit   Shadow DOM redlines + PNGs + clean SVGs │
                   │ 4. compare     Original | Redraw compare.png (if orig) │
                   └────────────────────────────────────────────────────────┘
                                           │
                      ┌────────────────────┴────────────────────┐
                      ▼                                         ▼
        Standalone Vector Diagrams                Offline Interactive Player
     diagram.svg · diagram.midnight.svg          index.html (<dg-player> WC)
```

---

## Showcase Gallery

All 34 built-in examples are generated from pure semantic JSON (`0 errors / 0 warnings` in `tools/check.mjs`) and rendered by the shared `<dg-player>` Web Component.

### 1. Flagship Hardware & Protocol Archetypes ([Interactive Showcase Gallery](examples/showcase-gallery.html))

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/showcase-01-fsm-paper.png" alt="PCIe / UALink Link Training & Power FSM" />
      <br /><sub><b>Smooth Cubic-Bezier FSM (<code>graphviz</code>)</b> — <a href="examples/showcase-01-link-training-fsm/"><code>showcase-01-link-training-fsm</code></a> · <a href="examples/showcase-01-link-training-fsm/diagram.svg">SVG</a><br />6-state bring-up, clustered <code>Active &amp; Power Domain</code>, <code>L0 ⇄ L0s</code> shuttle &amp; <code>Recovery</code> loop</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/showcase-02-rtl-midnight.png" alt="SmartNIC Crypto & Cut-Through Packet Pipeline" />
      <br /><sub><b>Multi-Shape RTL + 90° Contour (<code>elk</code>)</b> — <a href="examples/showcase-02-crypto-cutthrough-rtl/"><code>showcase-02-crypto-cutthrough-rtl</code></a> · <a href="examples/showcase-02-crypto-cutthrough-rtl/diagram.midnight.svg">SVG</a><br />Hexagon / diamond / cylinder / mux / chip datapath + stepped 90° <code>Cut-Through</code> contour</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/showcase-03-noc-paper.png" alt="3x3 2D Mesh NoC with L-Quarantine" />
      <br /><sub><b>2D Mesh NoC + L-Quarantine (<code>grid</code>)</b> — <a href="examples/showcase-03-mesh-noc-routing/"><code>showcase-03-mesh-noc-routing</code></a> · <a href="examples/showcase-03-mesh-noc-routing/diagram.svg">SVG</a><br />Symmetric 3×3 full-duplex router matrix detouring around a 90° L-shaped hotspot zone</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/showcase-04-bitfield-midnight.png" alt="128-bit UALink / CXL Flit Header Register Table" />
      <br /><sub><b>Zero-Gap 128-bit Header Table (<code>grid, colGap: 0</code>)</b> — <a href="examples/showcase-04-flit-header-register/"><code>showcase-04-flit-header-register</code></a> · <a href="examples/showcase-04-flit-header-register/diagram.midnight.svg">SVG</a><br />Four 32-bit DWords across 4 byte lanes with multi-span cells &amp; dual <code>CRC / Address</code> braces</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/showcase-05-wave-paper.png" alt="AXI4 Burst Read Timing & Backpressure Waveforms" />
      <br /><sub><b>WaveDrom Digital Timing (<code>grid + wave</code>)</b> — <a href="examples/showcase-05-axi-burst-wavedrom/"><code>showcase-05-axi-burst-wavedrom</code></a> · <a href="examples/showcase-05-axi-burst-wavedrom/diagram.svg">SVG</a><br />7 cycle-aligned square-wave &amp; bus tracks with <code>@cycle</code> causal S-curves &amp; stall window</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/showcase-06-seq-midnight.png" alt="AMBA CHI Direct Cache Transfer Sequence" />
      <br /><sub><b>Protocol Coherency Sequence (<code>sequence</code>)</b> — <a href="examples/showcase-06-chi-coherency-seq/"><code>showcase-06-chi-coherency-seq</code></a> · <a href="examples/showcase-06-chi-coherency-seq/diagram.midnight.svg">SVG</a><br />4 heterogeneous lifelines, directory hit self-loop &amp; cross-lifeline 64B Direct Cache Transfer</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/showcase-07-fabric-paper.png" alt="Dual-Plane Rail Switch & Virtual Pod Slicing" />
      <br /><sub><b>Orthogonal Dual-Plane × Pod Matrix (<code>grid</code>)</b> — <a href="examples/showcase-07-dual-pod-fabric/"><code>showcase-07-dual-pod-fabric</code></a> · <a href="examples/showcase-07-dual-pod-fabric/diagram.svg">SVG</a><br />Horizontal <code>Plane A / Plane B</code> rail switches intersected by vertical tenant <code>Virtual Pods</code></sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/showcase-08-cdc-midnight.png" alt="Async Dual-Clock CDC FIFO Hybrid" />
      <br /><sub><b>Coupled RTL + Waveform Hybrid (<code>elk + wave</code>)</b> — <a href="examples/showcase-08-cdc-fifo-hybrid/"><code>showcase-08-cdc-fifo-hybrid</code></a> · <a href="examples/showcase-08-cdc-fifo-hybrid/diagram.midnight.svg">SVG</a><br />Dual-clock Gray-pointer FIFO + 2-FF guard band synchronized with live <code>wfull</code> waveforms</sub>
    </td>
  </tr>
</table>

### 2. Original-Faithful Spec Redraws & Interactive `<dg-player>` Stage

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/stack-paper.png" alt="Layered Protocol Stack" />
      <br /><sub><b>Layered Protocol Stack</b> (<a href="examples/ualink-fig-1-3-stack/"><code>ualink-fig-1-3-stack</code></a>)<br />Symmetric stacks, dashed interface guides, moving 64B Flit tokens</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/credits-midnight.png" alt="Chiplet Credits Pipeline" />
      <br /><sub><b>Nested Pipeline &amp; Credit Loops</b> (<a href="examples/ualink-chiplet-credits/"><code>ualink-chiplet-credits</code></a>)<br />Vertical strips, nested die groups, multi-scene retrain walkthrough</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/credits-zoom-200.png" alt="200% Crisp SVG Vector Zoom" />
      <br /><sub><b>200% Vector Zoom &amp; Pan</b> (built into <code>&lt;dg-player&gt;</code>)<br />Crisp SVG <code>viewBox</code> zoom on dense pipelines with clean viewport clipping</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/flowchart-paper.png" alt="Decision Flowchart" />
      <br /><sub><b>Decision Flowchart</b> (<a href="examples/ualink-flit-flow/"><code>ualink-flit-flow</code></a>)<br />Diamond decisions, orthogonal feedback rails, collision-free callout notes</sub>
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

Build and verify representative examples end-to-end:

```bash
# 1. Verify a decoupled Route 3 example (static stage + animated story)
node tools/check.mjs examples/ualink-dl-fsm-route3/static.json --static --no-shots
node tools/check.mjs examples/ualink-dl-fsm-route3/story-trace.json --out examples/ualink-dl-fsm-route3/out-trace

# 2. Build & audit a coordinate-free Hybrid RTL + WaveDrom diagram (emits diagram.svg + index.html)
node tools/check.mjs examples/stress-10-cdc-fifo-hybrid/diagram.json
```

Open any generated `index.html` (or [`examples/extreme-gallery.html`](examples/extreme-gallery.html) / [`examples/stress-gallery.html`](examples/stress-gallery.html)) directly in a browser over `file://`. Use `←`/`→` to step, `Space` to play, `+`/`-`/`0` or `Ctrl + Wheel` to zoom, and `O` to toggle the original figure overlay.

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
  2. Copy `skills/diamotion/` into your agent's skills directory (e.g. `~/.claude/skills/diamotion/`, `~/.codex/skills/diamotion/`, or your workspace `.agents/skills/diamotion/`).
  3. Ask your agent to animate any PDF figure, screenshot, or pure specification clause!

### Example Prompts

- *"Animate Figure 2-24 on page 57 of `spec.pdf` using DiaMotion — explain the link bring-up path step by step."*
- *"Draw a PCIe Gen6 LTSSM state machine with smooth Bezier transitions, L0s/L1 low-power cluster, bidirectional Recovery shuttles, and a step-by-step trace walkthrough."*
- *"Generate a 14-track CXL.mem timing waveform diagram with 2GHz/1GHz clocks, backpressure stall, poison alert, and cross-track `@cycle` retry S-curves."*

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

## Reference Examples (34 Verified Diagrams)

Every folder below passes `node tools/check.mjs` with **`0 errors / 0 warnings`** and includes pre-exported `diagram.svg` (Paper) and `diagram.midnight.svg` (Midnight) vector files.

### A. Flagship Showcase Suite (`examples/showcase-01..08` · [Gallery](examples/showcase-gallery.html))

| Folder | Engine | Key Features Shown |
|---|---|---|
| [`examples/pcie-fig-1-12-type1-header/`](examples/pcie-fig-1-12-type1-header/) | Nested `grid` | Recursive `group.layout` subdiagrams, `solid`/`surface` sharp containers, `contentAlign: "right"`, `shape: "bar"` bus rails, `routing: "straight"` projections & 16-row PCIe Type 1 config header |
| [`examples/showcase-01-link-training-fsm/`](examples/showcase-01-link-training-fsm/) | `graphviz` | 6-state PCIe/UALink link training FSM, clustered `Active & Power Domain`, `L0 ⇄ L0s` shuttle & `Recovery` loop |
| [`examples/showcase-02-crypto-cutthrough-rtl/`](examples/showcase-02-crypto-cutthrough-rtl/) | `elk` | Multi-shape SmartNIC datapath (`hexagon`/`diamond`/`cylinder`/`mux`/`chip`) + 90° stepped `Cut-Through` contour |
| [`examples/showcase-03-mesh-noc-routing/`](examples/showcase-03-mesh-noc-routing/) | `grid` | Symmetric 3×3 full-duplex 2D Mesh NoC with 90° L-shaped `Thermal Quarantine Zone` & South-East detour |
| [`examples/showcase-04-flit-header-register/`](examples/showcase-04-flit-header-register/) | `grid` (`colGap: 0`) | 128-bit 4-DWord UALink/CXL Flit header across 4 byte lanes with multi-span cells & dual `CRC / Address` braces |
| [`examples/showcase-05-axi-burst-wavedrom/`](examples/showcase-05-axi-burst-wavedrom/) | `grid` + `wave` | 7 cycle-aligned AXI4 burst read tracks, `RREADY=0` stall window, single-cycle CRC retry & `@cycle` S-curves |
| [`examples/showcase-06-chi-coherency-seq/`](examples/showcase-06-chi-coherency-seq/) | `sequence` | 4 heterogeneous lifelines executing AMBA CHI `ReadUnique` + Direct Cache Transfer (`0 DRAM Reads`) |
| [`examples/showcase-07-dual-pod-fabric/`](examples/showcase-07-dual-pod-fabric/) | `grid` | Orthogonal horizontal `Plane A / Plane B` rail switches × vertical `Virtual Pod Alpha / Beta` tenant slices |
| [`examples/showcase-08-cdc-fifo-hybrid/`](examples/showcase-08-cdc-fifo-hybrid/) | `elk` + `wave` | Coupled dual-clock Gray-pointer async FIFO + 2-FF guard band synchronized with 8-cycle `wfull` waveforms |

### B. Original-Faithful & Route 3 Decoupled (`examples/ualink-*`)

| Folder | Engine | Key Features Shown |
|---|---|---|
| [`examples/ualink-dl-fsm-route3/`](examples/ualink-dl-fsm-route3/) | `faithful` (Route 3) | Decoupled `static.json` + `story-trace.json`, `trace`, `regions`, `badges`, `trail: "auto"` |
| [`examples/ualink-fig-1-2/`](examples/ualink-fig-1-2/) | `faithful` | Multi-accelerator switch topology, nested `group.contains`, verbatim spec grounding |
| [`examples/ualink-fig-1-3-stack/`](examples/ualink-fig-1-3-stack/) | `faithful` | Symmetric protocol stacks, dashed interface `guide` rails, moving 64B Flit `tokens` |
| [`examples/ualink-dl-fsm/`](examples/ualink-dl-fsm/) | `faithful` | Centripetal Catmull-Rom `curve: true` arcs, dual-scene link bring-up & fault recovery |
| [`examples/ualink-flit-flow/`](examples/ualink-flit-flow/) | `faithful` | `diamond` decision logic, orthogonal feedback channels, `set` live state updates |
| [`examples/ualink-chiplet-credits/`](examples/ualink-chiplet-credits/) | `faithful` | `vertical: true` pipeline strips, nested die groups, 5 credit loops, 200% zoom showcase |

<details>
<summary><b>C. Compiler Stress &amp; High-Density Regression Suites (19 benchmarks: <code>text-*</code>, <code>stress-01..10</code>, <code>extreme-01..06</code>)</b></summary>

<br />

#### Text-Only Baselines (`examples/text-*`)

| Folder | Engine | Key Features Shown |
|---|---|---|
| [`examples/text-8port-pod-switch/`](examples/text-8port-pod-switch/) | `grid` | Horizontal `Switch 1/2` planes × vertical `Virtual Pod 1/2` cross-cutting groups |
| [`examples/text-mixed-sets-topology/`](examples/text-mixed-sets-topology/) | `elk` | 7 hardware shapes + crisp 90° rectilinear rounded `group.contour` detouring foreign nodes |
| [`examples/text-axi-sequence/`](examples/text-axi-sequence/) | `sequence` | Auto vertical dashed lifelines, self-call loop, span `labelBg`, `tokens` + `trace` |

#### Protocol & Microarchitecture Stress Suite (`examples/stress-01..10` · [Gallery](examples/stress-gallery.html))

| Folder | Engine | Key Features Shown |
|---|---|---|
| [`examples/stress-01-3d-fabric-slicing/`](examples/stress-01-3d-fabric-slicing/) | `grid` | 8-GPU 3-plane fabric (Port A/B + OOB BMC) with fragmented non-contiguous tenant contours |
| [`examples/stress-02-ualink-dual-stack/`](examples/stress-02-ualink-dual-stack/) | `grid` | Dual 5-layer initiator/target stacks, peer protocol guides, side retry/credit loop & subset overlay |
| [`examples/stress-03-ooo-pipeline-domains/`](examples/stress-03-ooo-pipeline-domains/) | `elk` | 10-stage out-of-order CPU pipeline (`pill`/`cylinder`/`hexagon`/`mux`/`xor`/`diamond`/`chip`) + 3 intersecting domains |
| [`examples/stress-04-pcie-ltssm-fsm/`](examples/stress-04-pcie-ltssm-fsm/) | `graphviz` | 10-state PCIe LTSSM, `Low-Power` cluster, bidirectional `L0↔L0s`/`Recovery` shuttles & self-loop |
| [`examples/stress-05-flit-header-bitfields/`](examples/stress-05-flit-header-bitfields/) | `grid` (`colGap: 0`) | 64-bit dual-DWord control packet header, multi-span fields, bit rulers & `HdrCRC` brace |
| [`examples/stress-06-axi-burst-backpressure-wave/`](examples/stress-06-axi-burst-backpressure-wave/) | `grid` + `wave` | 7-track AXI burst read timing, `RREADY=0` stall, `SLVERR` retry & `<waveId>@<cycle>` S-curves |
| [`examples/stress-07-chi-mesi-snoop-seq/`](examples/stress-07-chi-mesi-snoop-seq/) | `sequence` | 5-actor AMBA CHI `ReadUnique` + Direct Cache Transfer (DCT) dirty-line bypass & directory self-calls |
| [`examples/stress-08-noc-mesh-fault-detour/`](examples/stress-08-noc-mesh-fault-detour/) | `grid` | 3×3 2D Mesh NoC with 24 bidirectional E/W/N/S links, L-shaped fault quarantine contour & 2 scenes |
| [`examples/stress-09-crossbar-dma-fanout/`](examples/stress-09-crossbar-dma-fanout/) | `elk` | 4×4 high-fan-in/out QoS Crossbar, top `Arbiter`, HBM/SRAM banks & bottom `RespReorder` return |
| [`examples/stress-10-cdc-fifo-hybrid/`](examples/stress-10-cdc-fifo-hybrid/) | `elk` + `wave` | Upper dual-clock async FIFO + 2-FF synchronizer diagram paired with 5 aligned bottom waveforms |

#### Extreme High-Density Compiler Torture Benchmarks (`examples/extreme-01..06` · [Gallery](examples/extreme-gallery.html))

| Folder | Engine | Key Features Shown |
|---|---|---|
| [`examples/extreme-01-fsm-pcie6-pam4-ltssm/`](examples/extreme-01-fsm-pcie6-pam4-ltssm/) | `graphviz` | 20 states, 3 clusters & 45 cubic-Bezier splines (4 bidirectional pairs, 3 self-loops, 5 long reset arcs) |
| [`examples/extreme-02-elk-rdma-crypto-dpu/`](examples/extreme-02-elk-rdma-crypto-dpu/) | `elk` | 28 heterogeneous DPU offload modules across 3 subsystems + 4 intersecting security/clock/cut-through contours |
| [`examples/extreme-03-grid-rail-clos-cluster/`](examples/extreme-03-grid-rail-clos-cluster/) | `grid` | 4×8 Rail-Optimized Clos cluster, 44 links (incl. 16-wire odd/even butterfly) + 3 tenant overlays |
| [`examples/extreme-04-bitfield-128b-sec-flit/`](examples/extreme-04-bitfield-128b-sec-flit/) | `grid` (`colGap: 0`) | 128-bit encrypted fabric header (16 uniform 2-bit cols × 4 DWords, 24 fields, hex offsets & 3 braces) |
| [`examples/extreme-05-wave-cxl-14track-timing/`](examples/extreme-05-wave-cxl-14track-timing/) | `grid` + `wave` | 14-track CXL.mem timing (`C1..C14`), 2GHz/1GHz clocks, `Δt = 3 clk` span, poison alert & 8 `@cycle` arcs |
| [`examples/extreme-06-seq-8actor-cxl-coherency/`](examples/extreme-06-seq-8actor-cxl-coherency/) | `sequence` | 8-actor CXL 3.0 cross-rack coherency, 20 messages, same-row dual-broadcast & dual-scene ACL viral isolation |

</details>

---

## CLI Reference

| Command | Purpose |
|---|---|
| `node tools/check.mjs <file> [--themes paper,midnight] [--out <dir>] [--svg-steps] [--svg-bg solid\|transparent] [--no-svg] [--no-shots] [--no-compare]` | Unified 4-stage quality gate (`lint` → `layout+build` → CDP Shadow DOM audit + shots + standalone `.svg` → `compare.png`) |
| `node tools/lint.mjs <file> [--source text.txt] [--loose] [--static]` | Strict static validator (schema, theme-agnostic guard, budgets, geometry, tri-state provenance) |
| `node tools/layout.mjs <file> [-o resolved.json]` | Run `faithful`, `graphviz`, `elk`, `grid`, `sequence`, or `manual` layout and emit resolved coordinates |
| `node tools/build.mjs <file> [-o index.html] [--theme paper] [--no-switcher] [--static]` | Build self-contained offline HTML (works directly over `file://`) |
| `node tools/shot.mjs <file> [--themes paper,midnight] [--out <dir>] [--size 1280x1000]` | Fast headless CDP screenshots across themes × scenes × steps |
| `python tools/crop_figure.py <spec.pdf> --page N --figure "x-y" --out <dir>` | Auto-crop a PDF figure into `original.png` + `source.txt` (PyMuPDF) |
| `python tools/pdf_geom.py <spec.pdf> --page N --figure "x-y" -o raw_geometry.json` | Extract normalized PDF vector boxes/lines/text anchors for `static.json` |
| `python tools/compare.py <orig.png> <redraw.png> -o compare.png` | Compose side-by-side `Original \| Redraw` visual verification image (Pillow) |
| `npm run build:player` / `npm run verify` | Rebuild `player/dg-player.js` from `src/player/*` + `src/core/*` and run full test + architecture suite |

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

## Repository Structure (6-Layer Acyclic Architecture)

```text
diamotion/
├── src/
│   ├── core/            [1] Pure zero-dep primitives (model, text, geometry, shapes, svg-path, wave, validate)
│   ├── lint/            [2] Pure static linter (rules-structure, rules-pedagogy, quotes)
│   ├── player/          [3] Modular <dg-player> Web Component (component, styles, svg-renderer, svg-primitives, svg-wave, notes, overlays, tokens)
│   ├── layout/          [4] Shared layout substrate (bounds, wave-layout, group-hierarchy, contour-grid, contours, ortho-channel, ortho-router, edge-labels)
│   │   └── engines/         6 isolated layout engines (faithful, graphviz, elk, grid, sequence, manual)
│   ├── audit/           [5] Headless Shadow DOM auditor & SVG baker (dom-helpers, dom-redlines, dom-checks, svg-export)
│   ├── pipeline/        [6] Offline HTML builder & unified 4-stage check runner
│   └── adapters/        [6] Zero-dep CDP browser driver, ESM bundler, CLI parser, FS loader & compare bridge
├── player/dg-player.js  Pre-built zero-dependency Web Component bundle
├── themes/              Built-in CSS themes (paper.css, midnight.css)
├── schema/              JSON Schema (Draft 2020-12) for diagram.json, static.json & story.json
├── skills/diamotion/    Portable AI Agent Skill (SKILL.md v3.8)
├── tools/               Thin Node & Python CLI entrypoints
├── examples/            25 verified diagrams (ualink-*, text-*, stress-01..10, extreme-01..06 + galleries)
├── docs/assets/         Curated visual showcase screenshots
└── test/                Zero-dep node:test suite (109 unit, bundle & architecture guardrail tests)
```

---

## Contributing & License

Contributions are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md) for the 6-layer architecture rules and PR checklist.

Licensed under the [MIT License](LICENSE).

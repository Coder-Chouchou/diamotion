<div align="center">

# DiaMotion

**让静态技术图谱动起来 —— 主题无关、分步可交互的工程图动态讲解工具链与 AI Agent Skill。**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js >= 24](https://img.shields.io/badge/Node.js-%E2%89%A524-339933.svg)](package.json)
[![Player Bundle](https://img.shields.io/badge/Player-Zero--Dep%20Web%20Component-blueviolet.svg)](player/dg-player.js)
[![Agent Skill](https://img.shields.io/badge/AI%20Agent%20Skill-Ready-orange.svg)](skills/diamotion/SKILL.md)

[English](README.md) · **简体中文**

</div>

---

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/fsm-trace-paper.png" alt="DiaMotion 浅色主题" />
      <br /><sub><b>Paper（浅色主题）</b> — 静动解耦 <code>static.json</code> + <code>story.json</code>，支持单次描边 <code>trace</code>、区域遮罩 <code>regions</code> 与序号角标 <code>badges</code></sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/fsm-trace-midnight.png" alt="DiaMotion 深色主题" />
      <br /><sub><b>Midnight（深色主题）</b> — 同一份 JSON 零修改切换主题，配合 <code>trail: "auto"</code> 三层视觉记忆保留走过路径</sub>
    </td>
  </tr>
</table>

## DiaMotion 是什么？

协议规范（UALink / PCIe / CXL / MIPI / Ethernet）、芯片微架构、状态机、时序波形与论文结构图往往信息密度极高，一眼扫过去很难抓住主线——对轻度 ADHD 读者或速读几百页 Spec 的工程师尤其不友好。

**DiaMotion**（*Diagram + Motion*）可以将任意静态技术图（截图或 PDF 图表 + 配套说明文字）转化为**离线可交互、分步动态讲解的矢量 HTML 页面**：

- **静动双阶段解耦（Route 3）** — 先将底图拓扑与版式一次锁定为可复用的 `static.json`（向量 PDF 可借助纯 Python `pdf_geom.py` 提取精确几何锚点），之后按需挂载多份轻量 `story.json`（`"base": "./static.json"`）讲不同分支/场景，**无需反复重画底图**；同时 100% 兼容单文件 `diagram.json`。
- **保真复刻 + ELK 自动布局双引擎** — 有原图时用 `layout: "faithful"` 忠实还原原图行列对齐、对称结构、竖排流水条、平滑状态机弧线与时序波形轨；纯文本无原图时用 `layout: { engine: "elk" }` 自动计算无碰撞正交布线。
- **数据与皮肤彻底分离（Theme-Agnostic）** — JSON 中**严禁出现颜色、字体与内联 CSS**（由 `lint` 强校验）。语义 `kinds` 仅映射到色槽 `1..6` 或 `neutral`，通过 `--dg-*` CSS 变量一键切换任意浅/深色主题。
- **克制且高效的动效语法** — 单次描边画入（`trace`，不破坏底层虚线）、带语义配色/接力串联（`after`）/有限定格（`once`/`repeat`）的移动 `tokens`、持续流动 `flow`、三层视觉记忆轨迹（`trail: "auto"`）、动态区域高亮带（`regions`）、防遮挡序号角标（`badges`）、持久值变更标注（`set`）与声明式协议时序轨（`wave`）。
- **零依赖矢量缩放/平移播放器** — `<dg-player>` 内置顶栏 `− | 100% | +`、`Ctrl/Cmd+滚轮`、双击 `100%↔200%`、放大拖拽与 `+ / - / 0` 快捷键，基于 SVG `viewBox` 无损放大，超密图放大看细节依然锐利。
- **四阶段自动化质量门禁** — 一条命令 `node tools/check.mjs` 自动完成：静态 `lint`（ADHD 认知预算 + 规范原文逐字校对 + 元素清单覆盖）→ 布局与离线 HTML 构建 → 无头浏览器 Shadow DOM 活体几何审计（文字溢出、重叠、引线穿越、裁切）→ `原图 | 重绘图` 左右对照图生成。

---

## 工作流与架构

```text
  PDF 规范 / 静态图截图 + 说明文本
               │
               ├── (可选) python tools/crop_figure.py   ──▶ original.png + source.txt
               ├── (可选) python tools/pdf_geom.py      ──▶ raw_geometry.json（矢量几何锚点）
               ▼
   ┌───────────────────────────┐        ┌──────────────────────────────────────────┐
   │  static.json（固定舞台）  │◀─base──│  story.json（动态剧本，一图可配 N 份）   │
   │  elements · kinds · layout│        │  scenes · steps · trace · tokens · notes │
   └───────────────────────────┘        │  regions · badges · trail · 原文引用     │
               │                        └──────────────────────────────────────────┘
               └───────────────────────────┬───────────────────────────────────────┘
                                           ▼
                         node tools/check.mjs <story.json>
                   ┌──────────────────────────────────────────────┐
                   │ 1. lint        结构、认知预算、原文逐字校对  │
                   │ 2. layout+html faithful / ELK → 离线 HTML    │
                   │ 3. CDP audit   Shadow DOM 活体审计 + 截图    │
                   │ 4. compare     生成 原图 | 重绘图 compare.png│
                   └──────────────────────────────────────────────┘
                                           │
                                           ▼
                      单文件离线 HTML / 零依赖 <dg-player> Web Component
```

---

## 效果示例画廊

以下全部由纯语义 JSON 驱动（均通过 `tools/check.mjs` **0 Error / 0 Warning**），共用同一个 `<dg-player>` 组件渲染：

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/stack-paper.png" alt="分层协议栈示例" />
      <br /><sub><b>分层协议栈</b>（<code>examples/ualink-fig-1-3-stack</code>）<br />左右对称栈、接口虚线分隔轨、64B Flit 移动令牌</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/credits-midnight.png" alt="Chiplet 流控环示例" />
      <br /><sub><b>嵌套流水线与流控环</b>（<code>examples/ualink-chiplet-credits</code>）<br />竖排功能块、多层 Die 嵌套、多场景（流控环 + 重训级联）</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/credits-zoom-200.png" alt="200% 无损矢量缩放" />
      <br /><sub><b>200% 无损矢量缩放与平移</b>（<code>&lt;dg-player&gt;</code> 内置）<br />基于 SVG <code>viewBox</code> 局部放大，自动视口裁剪不遮挡顶栏与字幕</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/flowchart-paper.png" alt="决策流程图示例" />
      <br /><sub><b>决策流程图</b>（<code>examples/ualink-flit-flow</code>）<br />菱形分支判断、正交回退总线、防碰撞自动避让气泡注记</sub>
    </td>
  </tr>
</table>

---

## 快速开始

### 环境依赖

- **Node.js ≥ 24**（内置原生 `WebSocket` 与 `fetch`，零 Puppeteer/Playwright 依赖驱动 CDP 审计）
- **Microsoft Edge 或 Google Chrome**（`check.mjs` / `shot.mjs` 自动检测，或通过 `DG_BROWSER=<路径>` 指定）
- **Python 3** *（可选）* — `pip install pillow`（用于 `tools/compare.py`），`pip install pymupdf`（用于 `tools/crop_figure.py` 与 `tools/pdf_geom.py`）

### 安装与运行

```bash
git clone https://github.com/Coder-Chouchou/diamotion.git
cd diamotion
npm install
npm run verify
```

一键运行静动解耦（Route 3）示例：

```bash
# 1. 单独验证可复用的静态底图（static.json）
node tools/check.mjs examples/ualink-dl-fsm-route3/static.json --static --no-shots

# 2. 基于 static.json 构建并审计动态讲解剧本（story-trace.json）
node tools/check.mjs examples/ualink-dl-fsm-route3/story-trace.json --out examples/ualink-dl-fsm-route3/out-trace
```

直接用浏览器双击打开 `examples/ualink-dl-fsm-route3/out-trace/index.html`（完全离线可用）：
- `←` / `→` 分步切换 · `Space` 自动播放 · `+` / `-` / `0` 或 `Ctrl+滚轮` / 双击缩放与拖拽 · `O` 键对照原图。

---

## 作为 AI Agent Skill 使用

仓库已按标准 Agent Skills 目录结构内置完整技能文件 [`skills/diamotion/SKILL.md`](skills/diamotion/SKILL.md)，可无缝接入主流编程 Agent：

### 安装方式

- **使用 Agent Skills CLI（`npx skills`）**：
  ```bash
  npx skills add Coder-Chouchou/diamotion
  ```
- **Claude Code / Codex / Antigravity / Cursor 手动安装**：
  1. 克隆本仓库并执行 `npm install`。
  2. 将 `skills/diamotion/` 复制到你的 Agent 技能目录（例如 `~/.claude/skills/diamotion/`、`~/.codex/skills/diamotion/` 或项目内 `.cursor/skills/diamotion/`）。
  3. 在对话中直接把架构图截图或 PDF 页码交给 AI 即可自动生成并完成四阶段验收！

### 常用对话指令示例

- *「用 DiaMotion 把 `spec.pdf` 第 57 页的 Figure 2-24 做成分步动画讲解，重点讲清楚建链与异常回退。」*
- *「先把这张协议框图预生成并锁定为 `static.json`（用 `--static` 验证），再基于它分别写两份讲解故事：正常 ACK 路径和 NAK 重传恢复。」*
- *「把下面这段系统架构说明直接用 ELK 自动布局做成交互式分步讲解图。」*

---

## 极简示例（Route 3 静动解耦）

**1. `static.json`** — 静态底图（一次锁定，跨剧本复用）：

```json
{
  "$schema": "../../schema/diagram.schema.json",
  "version": 1,
  "id": "tx-rx-static",
  "title": "极简握手示意",
  "layout": "faithful",
  "kinds": {
    "ctrl": { "slot": 1, "name": "控制通道" },
    "data": { "slot": 3, "name": "应答通道" }
  },
  "elements": [
    { "id": "tx",  "type": "node", "kind": "ctrl", "label": "Sender",   "x": 60,  "y": 100, "w": 120, "h": 54 },
    { "id": "rx",  "type": "node", "kind": "data", "label": "Receiver", "x": 340, "y": 100, "w": 120, "h": 54 },
    { "id": "req", "type": "link", "kind": "ctrl", "from": "tx.right:0.35", "to": "rx.left:0.35", "label": "REQ" },
    { "id": "ack", "type": "link", "kind": "data", "from": "rx.left:0.65",  "to": "tx.right:0.65", "label": "ACK", "dashed": true }
  ]
}
```

**2. `story.json`** — 轻量动态讲解剧本（仅引用 `base` + 写分步动效）：

```json
{
  "$schema": "../../schema/diagram.schema.json",
  "base": "./static.json",
  "id": "tx-rx-story",
  "summary": "发送端发起 REQ，接收端确认后沿 ACK 虚线单次描边回传。",
  "scenes": [
    {
      "id": "handshake",
      "trail": "auto",
      "steps": [
        { "title": "全貌：双向握手机制", "say": "上方 **REQ** 发起请求，下方虚线 **ACK** 返回确认。" },
        {
          "title": "1. 发起请求",
          "say": "请求令牌沿 `REQ` 送到 **Receiver**。",
          "focus": ["tx", "rx"],
          "tokens": [{ "via": ["req"], "text": "REQ", "tone": "accent", "once": true }],
          "badges": [{ "at": "tx", "text": "1" }, { "at": "rx", "text": "2" }]
        },
        {
          "title": "2. 单次描边回传 ACK",
          "say": "接收端沿 `ACK` 画出绿色单次 `trace`（独立叠加层不破坏底层虚线）。",
          "focus": ["rx", "tx"],
          "trace": ["ack"],
          "mark": { "rx": "ok", "ack": "ok" },
          "regions": [{ "of": ["tx", "rx"], "tone": "ok", "pad": 12, "dashed": true }],
          "notes": [{ "at": "rx", "text": "已确认", "tone": "ok" }]
        }
      ]
    }
  ]
}
```

---

## 内置参考示例

| 目录 | 图表类型 | 展示特性 |
|---|---|---|
| [`examples/ualink-dl-fsm-route3/`](examples/ualink-dl-fsm-route3/) | 静动解耦状态机（`static.json` + `story-trace.json`） | Route 3 `base` 复用、`step.trace`、`regions`、`badges`、`trail: "auto"`、缩放控件 |
| [`examples/ualink-fig-1-2/`](examples/ualink-fig-1-2/) | 拓扑 / 层级框图 | 多层 `group.contains` 自动包框、多色槽分类、原图保真对齐 |
| [`examples/ualink-fig-1-3-stack/`](examples/ualink-fig-1-3-stack/) | 分层协议栈 | 左右对称栈、虚线接口分隔轨 `guide`、`tokens` + `flow` |
| [`examples/ualink-dl-fsm/`](examples/ualink-dl-fsm/) | 状态机（FSM） | 平滑无过冲 Catmull-Rom 弧线（`curve: true`）、双场景切换 |
| [`examples/ualink-flit-flow/`](examples/ualink-flit-flow/) | 决策流程图 | 菱形判断节点、正交回退总线、`set` 动态值变更 |
| [`examples/ualink-chiplet-credits/`](examples/ualink-chiplet-credits/) | 嵌套流水线与流控环 | 竖排模块（`vertical: true`）、多层 Die 嵌套、5 条流控环、200% 缩放展示 |

---

## 命令行工具速查

| 命令 | 说明 |
|---|---|
| `node tools/check.mjs <file> [--themes paper,midnight] [--out <dir>] [--loose] [--static] [--no-shots] [--no-compare]` | 统一四阶段质量门禁（`lint` → `layout+build` → CDP 活体审计+截图 → `compare.png`） |
| `node tools/lint.mjs <file> [--source text.txt] [--loose] [--static]` | 静态规则校验（Schema、禁写样式、认知预算、静态几何、原文引用） |
| `node tools/layout.mjs <file> [-o resolved.json]` | 运行 `faithful` / `elk` / `manual` 布局引擎并输出解析后坐标 |
| `node tools/build.mjs <file> [-o index.html] [--theme paper] [--no-switcher] [--static]` | 构建单文件离线 HTML（支持直接 `file://` 打开） |
| `node tools/shot.mjs <file> [--themes paper,midnight] [--out <dir>] [--size 1280x1000]` | 跨主题 × 场景 × 步骤快速无头截图 |
| `python tools/crop_figure.py <spec.pdf> --page N --figure "x-y" --out <dir>` | 从 PDF 自动裁剪插图生成 `original.png` 与 `source.txt`（需 PyMuPDF） |
| `python tools/pdf_geom.py <spec.pdf> --page N --figure "x-y" -o raw_geometry.json` | 提取矢量 PDF 的归一化框/线/文字锚点辅助生成 `static.json` |
| `python tools/compare.py <orig.png> <redraw.png> -o compare.png` | 合成左右并排 `原图 \| 重绘图` 对比图（需 Pillow） |
| `npm run build:player` / `npm run verify` | 从 `src/player/*` + `src/core/*` 重新打包 `player/dg-player.js` 并跑全套单测 |

---

## 嵌入 `<dg-player>` 与主题换肤

零依赖 Web Component，可直接嵌入文档站、博客、PPT 或视频录制流程：

```html
<link rel="stylesheet" href="themes/midnight.css">
<script src="player/dg-player.js"></script>

<section class="dg-theme-midnight">
  <!-- HTTP 环境加载已解析 JSON -->
  <dg-player src="resolved.json"></dg-player>

  <!-- 或直接内联 JSON（纯 file:// 离线生效） -->
  <dg-player><script type="application/json">{ ... }</script></dg-player>
</section>

<style>
  /* 覆盖单个 CSS 变量即可定制品牌配色，无需改动数据 */
  dg-player.brand { --dg-accent: #ff3366; --dg-c1: #0057ff; --dg-radius: 2px; }
</style>
```

- **标签属性**：`scene`、`step`、`keyboard="global"`、`chrome="full | minimal | static | none"`、`still`
- **JS API**：`el.data = obj`、`next()`、`prev()`、`goto(scene, step)`、`play()`、`pause()`、`zoom`、`setZoom(level, fx?, fy?)`、`zoomIn()`、`zoomOut()`、`resetZoom()`，以及 `dg-step` 自定义事件（`detail: { scene, step, total, data }`，便于与配音/视频时间轴同步）
- **快捷键**：`←` / `→` 步进 · `Space` 播放/暂停 · `Home` / `End` · `+` / `-` / `0`（或 `Ctrl+滚轮` / 双击 + 拖拽）缩放与平移 · `O` 对照原图 · `Esc` 关闭浮层

<details>
<summary><b>完整 CSS 主题变量契约（<code>--dg-*</code>）</b></summary>

| 变量 | 用途 |
|---|---|
| `--dg-page`, `--dg-bg`, `--dg-surface`, `--dg-surface-2`, `--dg-border` | 页面背景、画布底色、卡片面板与边框 |
| `--dg-ink`, `--dg-ink-2`, `--dg-ink-3`, `--dg-on-solid` | 主文字、次要文字、弱化文字与深色底反白字 |
| `--dg-c1` … `--dg-c6`, `--dg-neutral` | 对应 `kinds` 槽位的 6 组语义主色 + 中性色 |
| `--dg-accent`, `--dg-danger`, `--dg-ok` | 聚焦/描边/变更强调色、故障危险色、成功就绪色 |
| `--dg-dim`, `--dg-visited` | 非焦点暗化透明度与 `trail: "auto"` 历史轨迹透明度 |
| `--dg-fill-mix`, `--dg-stroke-mix`, `--dg-chip-mix` | 节点填充与边框混色比例 |
| `--dg-radius`, `--dg-stroke-w`, `--dg-link-w`, `--dg-focus-w`, `--dg-focus-shadow` | 圆角、线宽、聚焦高亮粗细与光晕 |
| `--dg-font`, `--dg-font-mono`, `--dg-label-weight` | 正文与等宽字体设置 |
| `--dg-dur`, `--dg-ease`, `--dg-trace-dur`, `--dg-flow` | 过渡时长、描边画入时长、流动虚线颜色 |
| `--dg-token-bg`, `--dg-token-ink`, `--dg-note-bg`, `--dg-note-ink`, `--dg-group-stroke` | 令牌胶囊、气泡注记与分组框样式 |
| `--dg-max-h`, `--dg-tall-max-h` | 舞台最大高度限制（默认 `72vh` / `88vh`） |

</details>

---

## 目录结构

```text
diamotion/
├── src/
│   ├── core/            纯同构核心模型、中英文宽度估算、几何运算与校验（零 Node/DOM/elkjs 依赖）
│   ├── player/          模块化 <dg-player> 源码（component、styles、svg-renderer、svg-primitives、svg-wave、notes、overlays、tokens）
│   ├── layout/          可插拔布局注册表（faithful、elk + elk-postroute、manual、shared）
│   ├── lint/            纯静态规则校验器（结构、教学预算、规范原文逐字校对）
│   ├── audit/           无头浏览器 Shadow DOM 活体几何审计器
│   ├── pipeline/        离线 HTML 构建与四阶段 check 编排管线
│   └── adapters/        零依赖 CDP 浏览器驱动、CLI 解析、ESM 打包器、文件系统与对比图桥接
├── player/dg-player.js  预构建单文件零依赖 Web Component 产物
├── themes/              内置 CSS 主题（paper.css、midnight.css）
├── schema/              JSON Schema（Draft 2020-12），覆盖 diagram.json / static.json / story.json
├── skills/diamotion/    可移植 AI Agent Skill（SKILL.md）
├── tools/               轻量 Node / Python 命令行入口
├── examples/            6 套通过门禁的 UALink 参考示例（含单文件与 Route 3 静动解耦）
├── docs/assets/         中英文 README 精选展示截图
└── test/                零外部测试框架依赖的 node:test 单元测试集（87 项）
```

---

## 贡献与开源协议

欢迎提交 Issue 或 Pull Request，架构边界与提交流程请见 [CONTRIBUTING.md](CONTRIBUTING.md)。

本项目基于 [MIT License](LICENSE) 开源。

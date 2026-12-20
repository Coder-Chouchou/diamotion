<div align="center">

# DiaMotion

**让技术规范与硬件架构动起来 —— 支持原图复刻与零坐标自动布局的独立矢量图（`.svg`）及分步交互动图（`<dg-player>`）工具链。**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Version: 3.8.0](https://img.shields.io/badge/Version-3.8.0-0ea5e9.svg)](package.json)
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

协议规范（UALink / PCIe / CXL / AMBA CHI / Ethernet）、芯片微架构、状态机、时序波形与论文结构图往往信息密度极高，一眼扫过去很难抓住主线——对轻度 ADHD 读者或速读几百页 Spec 的工程师尤其不友好。

**DiaMotion**（*Diagram + Motion*）既能将现有静态技术图（截图 / PDF 插图 + 规范原文）高保真复刻，也能直接从**纯自然语言描述或协议条款（无原图、零手写坐标）**生成**可编辑独立 `.svg` 矢量图**与**单文件离线分步交互 HTML 页面**：

- **静动双阶段解耦（Route 3）** — 先将底图拓扑与版式一次锁定为可复用的 `static.json`（向量 PDF 可借助纯 Python `pdf_geom.py` 提取精确几何锚点），之后按需挂载多份轻量 `story.json`（`"base": "./static.json"`）讲不同分支/场景，**无需反复重画底图**；同时 100% 兼容单文件 `diagram.json`。
- **保真复刻 + 硬件协议 6 大图种嵌套自动布局引擎** — 有原图时用 `layout: "faithful"` 忠实还原；支持任意 `group.layout` 递归独立子图、容器语义实心/反白填充（`fill: "solid"|"surface"`）、锐角 `sharp: true`、`contentAlign` 停靠对齐、`shape: "bar"` 总线母线与逐连线 `routing: "straight"` 直连投影；并内置 `graphviz`、`elk`、`grid`、`sequence` 确定性引擎。
- **纯净独立 `.svg` 矢量图 + 分步交互动图双产物交付** — 每次执行 `node tools/check.mjs` 默认同步导出经浏览器计算样式烘烤与 `svgo` 精简的独立矢量图（`diagram.svg` + `diagram.<theme>.svg`，零 CSS 变量、零 `color-mix()`，可直接拖入 PPT / Figma / Illustrator / Visio 编辑）与单文件离线 `index.html`。
- **数据与皮肤彻底分离（Theme-Agnostic）** — JSON 中**严禁出现颜色、字体与内联 CSS**（由 `lint` 强校验）。语义 `kinds` 仅映射到色槽 `1..6` 或 `neutral`，通过 `--dg-*` CSS 变量一键切换任意浅/深色主题。
- **克制且高效的动效语法** — 单次描边画入（`trace`，不破坏底层虚线）、带语义配色/接力串联（`after`）/有限定格（`once`/`repeat`）的移动 `tokens`、持续流动 `flow`、三层视觉记忆轨迹（`trail: "auto"`）、动态区域高亮带（`regions`）、防遮挡序号角标（`badges`）、持久值变更标注（`set`）与声明式协议时序轨（`wave`）。
- **零依赖矢量缩放/平移播放器** — `<dg-player>` 内置顶栏 `− | 100% | +`、`Ctrl/Cmd+滚轮`、双击 `100%↔200%`、放大拖拽与 `+ / - / 0` 快捷键，基于 SVG `viewBox` 无损放大，超密图放大看细节依然锐利。
- **四阶段自动化质量门禁** — 一条命令 `node tools/check.mjs` 自动完成：静态 `lint`（ADHD 认知预算 + 三态溯源门禁 + 元素清单覆盖）→ 布局与离线 HTML 构建 → 无头浏览器 Shadow DOM 活体红线审计（穿模、共线重叠、压字、边框冲突、越界与裁切）→ `原图 | 重绘图` 左右对照图生成。

---

## 工作流与架构

```text
  PDF 规范 / 静态图截图 + 说明文本                  纯文本协议条款 / 一句话架构描述
                │                                              │
                ├── (可选) python tools/crop_figure.py          │（第一铁律：零脑补，
                ├── (可选) python tools/pdf_geom.py             │  prompt + sourceItems 强校验）
                ▼                                              ▼
   ┌───────────────────────────┐        ┌───────────────────────────────────────────────────┐
   │  static.json（固定舞台）  │◀─base──│  diagram.json / story.json                        │
   │  elements · kinds · layout│        │  scenes · steps · trace · tokens · regions · wave │
   └───────────────────────────┘        └───────────────────────────────────────────────────┘
                │                                              │
                └───────────────────────┬──────────────────────┘
                                        ▼
                         node tools/check.mjs <diagram.json>
                   ┌────────────────────────────────────────────────────────┐
                   │ 1. lint        结构、认知预算、三态溯源与原文逐字校对  │
                   │ 2. layout+html faithful|graphviz|elk|grid|sequence     │
                   │ 3. CDP audit   Shadow DOM 红线审计 + 截图 + 纯净 SVG   │
                   │ 4. compare     生成 原图 | 重绘图 compare.png（有原图）│
                   └────────────────────────────────────────────────────────┘
                                        │
                     ┌──────────────────┴──────────────────┐
                     ▼                                     ▼
            独立可编辑矢量图产物                    单文件离线交互播放器
     diagram.svg · diagram.midnight.svg          index.html (<dg-player> WC)
```

---

## 效果示例画廊

仓库内置全部 **34 组示例**均由纯语义 JSON 驱动（100% 通过 `tools/check.mjs` **0 Error / 0 Warning**），共用同一个 `<dg-player>` 组件渲染。

### 1. 八大硬件与协议图种旗舰精修示例（[打开交互画廊](examples/showcase-gallery.html)）

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/showcase-01-fsm-paper.png" alt="PCIe / UALink 链路训练与低功耗状态机" />
      <br /><sub><b>光滑三次贝塞尔状态机（<code>graphviz</code>）</b> — <a href="examples/showcase-01-link-training-fsm/"><code>showcase-01-link-training-fsm</code></a> · <a href="examples/showcase-01-link-training-fsm/diagram.svg">SVG</a><br />6 态均衡排布、<code>Active &amp; Power</code> 簇、<code>L0 ⇄ L0s</code> 双向快切与 <code>Recovery</code> 重均衡环</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/showcase-02-rtl-midnight.png" alt="SmartNIC 线速加解密与直通旁路流水线" />
      <br /><sub><b>多形状 RTL 流水线 + 90° 正交包络（<code>elk</code>）</b> — <a href="examples/showcase-02-crypto-cutthrough-rtl/"><code>showcase-02-crypto-cutthrough-rtl</code></a> · <a href="examples/showcase-02-crypto-cutthrough-rtl/diagram.midnight.svg">SVG</a><br />六边形 / 菱形 / 圆柱 / 选通器 / 芯片异构混排 + 90° 阶梯式 <code>Cut-Through</code> 跨层包络</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/showcase-03-noc-paper.png" alt="3x3 2D Mesh NoC 与 L 形热隔离绕障" />
      <br /><sub><b>对称 2D Mesh 路由 + L 形隔离域（<code>grid</code>）</b> — <a href="examples/showcase-03-mesh-noc-routing/"><code>showcase-03-mesh-noc-routing</code></a> · <a href="examples/showcase-03-mesh-noc-routing/diagram.svg">SVG</a><br />3×3 全双工对称阵列与 90° L 形热点隔离框，展示自适应东南向无损绕行</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/showcase-04-bitfield-midnight.png" alt="128-bit UALink / CXL 控制头寄存器位域表" />
      <br /><sub><b>零间距 128-bit 寄存器位域表（<code>grid, colGap: 0</code>）</b> — <a href="examples/showcase-04-flit-header-register/"><code>showcase-04-flit-header-register</code></a> · <a href="examples/showcase-04-flit-header-register/diagram.midnight.svg">SVG</a><br />4 双字 × 4 字节通道等宽无缝拼接、跨列字段与右侧/底部双向花括号保护域</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/showcase-05-wave-paper.png" alt="AXI4 突发读时序、反压冻结与快重传波形" />
      <br /><sub><b>WaveDrom 数字时序波形（<code>grid + wave</code>）</b> — <a href="examples/showcase-05-axi-burst-wavedrom/"><code>showcase-05-axi-burst-wavedrom</code></a> · <a href="examples/showcase-05-axi-burst-wavedrom/diagram.svg">SVG</a><br />7 轨周期严格对齐方波与总线、<code>@cycle</code> 跨轨因果弧线及反压驻留时间窗</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/showcase-06-seq-midnight.png" alt="AMBA CHI 缓存脏行直传握手序列图" />
      <br /><sub><b>多角色协议握手序列（<code>sequence</code>）</b> — <a href="examples/showcase-06-chi-coherency-seq/"><code>showcase-06-chi-coherency-seq</code></a> · <a href="examples/showcase-06-chi-coherency-seq/diagram.midnight.svg">SVG</a><br />4 类异构参与方生命线、目录命中自环与跨生命线 64B 脏行直传（0 次访存）</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/showcase-07-fabric-paper.png" alt="双平面轨交换与多租户虚拟 Pod 正交切分" />
      <br /><sub><b>横纵正交双平面 × 租户 Pod 矩阵（<code>grid</code>）</b> — <a href="examples/showcase-07-dual-pod-fabric/"><code>showcase-07-dual-pod-fabric</code></a> · <a href="examples/showcase-07-dual-pod-fabric/diagram.svg">SVG</a><br />横向 <code>Plane A / Plane B</code> 冗余交换平面与纵向 <code>Virtual Pod</code> 租户域十字正交切分</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/showcase-08-cdc-midnight.png" alt="异步双时钟域 CDC FIFO 电路与满标志波形混合图" />
      <br /><sub><b>RTL 电路框图 + 时序波形联动（<code>elk + wave</code>）</b> — <a href="examples/showcase-08-cdc-fifo-hybrid/"><code>showcase-08-cdc-fifo-hybrid</code></a> · <a href="examples/showcase-08-cdc-fifo-hybrid/diagram.midnight.svg">SVG</a><br />上半部格雷码双时钟域 FIFO + 两级同步防护带与下半部 <code>wfull</code> 满标志波形同步高亮</sub>
    </td>
  </tr>
</table>

### 2. 规范原图保真复刻与 `<dg-player>` 矢量交互舞台

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/stack-paper.png" alt="分层协议栈示例" />
      <br /><sub><b>分层协议栈</b>（<a href="examples/ualink-fig-1-3-stack/"><code>ualink-fig-1-3-stack</code></a>）<br />左右对称栈、接口虚线分隔轨、64B Flit 移动令牌</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/credits-midnight.png" alt="Chiplet 流控环示例" />
      <br /><sub><b>嵌套流水线与流控环</b>（<a href="examples/ualink-chiplet-credits/"><code>ualink-chiplet-credits</code></a>）<br />竖排功能块、多层 Die 嵌套、多场景（流控环 + 重训级联）</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/assets/credits-zoom-200.png" alt="200% 无损矢量缩放" />
      <br /><sub><b>200% 无损矢量缩放与平移</b>（<code>&lt;dg-player&gt;</code> 内置）<br />基于 SVG <code>viewBox</code> 局部放大，自动视口裁剪不遮挡顶栏与字幕</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/assets/flowchart-paper.png" alt="决策流程图示例" />
      <br /><sub><b>决策流程图</b>（<a href="examples/ualink-flit-flow/"><code>ualink-flit-flow</code></a>）<br />菱形分支判断、正交回退总线、防碰撞自动避让气泡注记</sub>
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

一键运行代表性示例：

```bash
# 1. 运行静动解耦（Route 3）示例（先验底图 static.json，再构建动态剧本）
node tools/check.mjs examples/ualink-dl-fsm-route3/static.json --static --no-shots
node tools/check.mjs examples/ualink-dl-fsm-route3/story-trace.json --out examples/ualink-dl-fsm-route3/out-trace

# 2. 运行零坐标框图+波形混合示例（同时导出 diagram.svg、diagram.midnight.svg 与 index.html）
node tools/check.mjs examples/stress-10-cdc-fifo-hybrid/diagram.json
```

直接用浏览器双击打开任意生成的 `index.html`（或画廊总览 [`examples/extreme-gallery.html`](examples/extreme-gallery.html) / [`examples/stress-gallery.html`](examples/stress-gallery.html)，完全离线可用）：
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
  2. 将 `skills/diamotion/` 复制到你的 Agent 技能目录（例如 `~/.claude/skills/diamotion/`、`~/.codex/skills/diamotion/` 或工作区内 `.agents/skills/diamotion/`）。
  3. 在对话中直接把架构图截图、PDF 页码或纯文字协议描述交给 AI，即可自动完成生成与四阶段门禁验收！

### 常用对话指令示例

- *「用 DiaMotion 把 `spec.pdf` 第 57 页的 Figure 2-24 做成分步动画讲解，重点讲清楚建链与异常回退。」*
- *「用 Graphviz 引擎画一张 PCIe Gen6 LTSSM 状态机，包含 L0s/L1 低功耗簇、L0↔Recovery 双向切换弧与自环，并做分步 trace 动画。」*
- *「生成一张 CXL.mem 14 轨时序波形图，展示 2GHz/1GHz 分频时钟、反压停顿、Poison 告警及跨轨 `@cycle` 重传因果弧线。」*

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

## 内置参考示例总览（共 34 组）

以下全部目录均通过 `node tools/check.mjs`（**0 Error / 0 Warning**），并预置浅色 `diagram.svg` 与深色 `diagram.midnight.svg` 独立矢量图。

### A. 八大图种旗舰精修示例（`examples/showcase-01..08` · [查看画廊](examples/showcase-gallery.html)）

| 目录 | 布局引擎 | 展示特性 |
|---|---|---|
| [`examples/pcie-fig-1-12-type1-header/`](examples/pcie-fig-1-12-type1-header/) | 嵌套 `grid` | `group.layout` 递归子图、`solid`/`surface` 锐角容器、`contentAlign: "right"`、`shape: "bar"` 母线、`routing: "straight"` 投影线与 16 行 PCIe Type 1 配置头 |
| [`examples/showcase-01-link-training-fsm/`](examples/showcase-01-link-training-fsm/) | `graphviz` | 6 态 PCIe/UALink 链路训练状态机、`Active & Power` 簇、`L0 ⇄ L0s` 双向快切与 `Recovery` 自环 |
| [`examples/showcase-02-crypto-cutthrough-rtl/`](examples/showcase-02-crypto-cutthrough-rtl/) | `elk` | 多形状异构 SmartNIC 流水线（`hexagon`/`diamond`/`cylinder`/`mux`/`chip`）+ 90° 阶梯式 `Cut-Through` 包络 |
| [`examples/showcase-03-mesh-noc-routing/`](examples/showcase-03-mesh-noc-routing/) | `grid` | 对称 3×3 全双工 2D Mesh NoC、90° L 形 `Thermal Quarantine Zone` 热点隔离与东南向绕障 |
| [`examples/showcase-04-flit-header-register/`](examples/showcase-04-flit-header-register/) | `grid`（`colGap: 0`） | 128-bit 4 双字 UALink/CXL 控制头等宽无缝位域表、跨列字段与右侧/底部双向花括号保护域 |
| [`examples/showcase-05-axi-burst-wavedrom/`](examples/showcase-05-axi-burst-wavedrom/) | `grid` + `wave` | 7 轨严格周期对齐 AXI4 突发读时序、`RREADY=0` 反压驻留、单拍快重传与 `@cycle` 因果弧线 |
| [`examples/showcase-06-chi-coherency-seq/`](examples/showcase-06-chi-coherency-seq/) | `sequence` | 4 类异构参与方生命线、AMBA CHI `ReadUnique` 目录命中自环与跨生命线 64B 脏行直传 |
| [`examples/showcase-07-dual-pod-fabric/`](examples/showcase-07-dual-pod-fabric/) | `grid` | 横向 `Plane A / Plane B` 双轨交换面 × 纵向 `Virtual Pod Alpha / Beta` 租户域十字正交切分 |
| [`examples/showcase-08-cdc-fifo-hybrid/`](examples/showcase-08-cdc-fifo-hybrid/) | `elk` + `wave` | 上半部双时钟域格雷码异步 FIFO + 两级同步防护带与下半部 8 周期 `wfull` 满标志波形同步高亮 |

### B. 规范原图保真复刻与静动解耦（`examples/ualink-*`）

| 目录 | 布局引擎 | 展示特性 |
|---|---|---|
| [`examples/ualink-dl-fsm-route3/`](examples/ualink-dl-fsm-route3/) | `faithful`（Route 3） | `static.json` + `story-trace.json` 解耦复用、`trace`、`regions`、`badges`、`trail: "auto"` |
| [`examples/ualink-fig-1-2/`](examples/ualink-fig-1-2/) | `faithful` | 多加速器交换拓扑、多层 `group.contains` 包框、规范原文逐字溯源 |
| [`examples/ualink-fig-1-3-stack/`](examples/ualink-fig-1-3-stack/) | `faithful` | 左右对称协议栈、虚线接口分隔轨 `guide`、64B Flit 移动 `tokens` |
| [`examples/ualink-dl-fsm/`](examples/ualink-dl-fsm/) | `faithful` | 向心 Catmull-Rom 平滑弧线（`curve: true`）、建链与故障双场景切换 |
| [`examples/ualink-flit-flow/`](examples/ualink-flit-flow/) | `faithful` | `diamond` 菱形分支判断、正交回退总线、`set` 动态状态更新 |
| [`examples/ualink-chiplet-credits/`](examples/ualink-chiplet-credits/) | `faithful` | `vertical: true` 竖排流水条、多层 Die 嵌套、5 条流控环、200% 矢量缩放展示 |

<details>
<summary><b>C. 编译器压力与高密度回归基准集（共 19 组：<code>text-*</code>、<code>stress-01..10</code>、<code>extreme-01..06</code>）</b></summary>

<br />

#### 纯文本基线示例（`examples/text-*`）

| 目录 | 布局引擎 | 展示特性 |
|---|---|---|
| [`examples/text-8port-pod-switch/`](examples/text-8port-pod-switch/) | `grid` | 横向双交换平面 `Switch 1/2` × 纵向租户域 `Virtual Pod 1/2` 十字正交切分 |
| [`examples/text-mixed-sets-topology/`](examples/text-mixed-sets-topology/) | `elk` | 7 种硬件形状混排 + 90° 圆角正交折线包络 `group.contour` 自动绕开外部节点 |
| [`examples/text-axi-sequence/`](examples/text-axi-sequence/) | `sequence` | 自动垂直虚线生命线、本地自检回环、跨生命线消隐胶囊、`tokens` + `trace` |

#### 协议与微架构综合压测集（`examples/stress-01..10` · [查看画廊](examples/stress-gallery.html)）

| 目录 | 布局引擎 | 展示特性 |
|---|---|---|
| [`examples/stress-01-3d-fabric-slicing/`](examples/stress-01-3d-fabric-slicing/) | `grid` | 8 卡三平面交换网（Port A/B + OOB BMC）与碎裂跳选非连续多租户域包络 |
| [`examples/stress-02-ualink-dual-stack/`](examples/stress-02-ualink-dual-stack/) | `grid` | 双端 5 层互连协议栈、同层逻辑帧虚线对等轨、旁路重传流控环与跨层遥测子集 |
| [`examples/stress-03-ooo-pipeline-domains/`](examples/stress-03-ooo-pipeline-domains/) | `elk` | 乱序处理器异构流水线（`pill`/`cylinder`/`hexagon`/`mux`/`xor`/`diamond`/`chip`）+ 三域交集包络 |
| [`examples/stress-04-pcie-ltssm-fsm/`](examples/stress-04-pcie-ltssm-fsm/) | `graphviz` | PCIe LTSSM 10 态链路训练状态机、`Low-Power` 簇、双向梭形切换弧与重训自环 |
| [`examples/stress-05-flit-header-bitfields/`](examples/stress-05-flit-header-bitfields/) | `grid`（`colGap: 0`） | 64-bit 双字控制包头紧凑无缝位域结构、跨列字段、位号标尺与 `HdrCRC` 花括号 |
| [`examples/stress-06-axi-burst-backpressure-wave/`](examples/stress-06-axi-burst-backpressure-wave/) | `grid` + `wave` | 7 轨 AXI 突发读波形、`RREADY=0` 反压停顿、`SLVERR` 重传与 `<waveId>@<cycle>` 因果弧 |
| [`examples/stress-07-chi-mesi-snoop-seq/`](examples/stress-07-chi-mesi-snoop-seq/) | `sequence` | 5 角色 AMBA CHI `ReadUnique` + DCT 脏行直传握手序列与目录自环更新 |
| [`examples/stress-08-noc-mesh-fault-detour/`](examples/stress-08-noc-mesh-fault-detour/) | `grid` | 3×3 2D Mesh NoC（24 条双向独立链路）、L 形故障隔离轮廓与双场景绕障对比 |
| [`examples/stress-09-crossbar-dma-fanout/`](examples/stress-09-crossbar-dma-fanout/) | `elk` | 4×4 高扇入扇出 QoS Crossbar、顶部仲裁器、多存储体与底部乱序响应重排回环 |
| [`examples/stress-10-cdc-fifo-hybrid/`](examples/stress-10-cdc-fifo-hybrid/) | `elk` + `wave` | 上半部双时钟域异步 FIFO + 两级同步器框图与下半部 5 轨满标志时序联动 |

#### 高密度单原型编译器极限压测集（`examples/extreme-01..06` · [查看画廊](examples/extreme-gallery.html)）

| 目录 | 布局引擎 | 展示特性 |
|---|---|---|
| [`examples/extreme-01-fsm-pcie6-pam4-ltssm/`](examples/extreme-01-fsm-pcie6-pam4-ltssm/) | `graphviz` | 20 状态、3 功能簇、45 条三次贝塞尔迁移边（4 对双向边、3 自环、5 条跨全图复位长弧） |
| [`examples/extreme-02-elk-rdma-crypto-dpu/`](examples/extreme-02-elk-rdma-crypto-dpu/) | `elk` | 400G DPU 28 个全形状异构卸载单元、3 主子系统 + 4 重交集安全/快钟/直通包络域 |
| [`examples/extreme-03-grid-rail-clos-cluster/`](examples/extreme-03-grid-rail-clos-cluster/) | `grid` | 8×GPU 轨优化双平面 Clos 集群（4×8 矩阵、16 线奇偶蝶形交叉等共 44 线 + 3 租户域） |
| [`examples/extreme-04-bitfield-128b-sec-flit/`](examples/extreme-04-bitfield-128b-sec-flit/) | `grid`（`colGap: 0`） | 128-bit 加密认证交换头（16 等宽列 × 4 行双字、24 位域、十六进制偏移与三向花括号） |
| [`examples/extreme-05-wave-cxl-14track-timing/`](examples/extreme-05-wave-cxl-14track-timing/) | `grid` + `wave` | CXL.mem 14 轨双倍频时序（`C1..C14`、`Δt = 3 clk` 延时尺、Poison 毒化与 8 条跨轨弧） |
| [`examples/extreme-06-seq-8actor-cxl-coherency/`](examples/extreme-06-seq-8actor-cxl-coherency/) | `sequence` | 8 角色 CXL 3.0 跨机架一致性（20 条消息、同行左右并发双广播与 ACL 熔断双分支场景） |

</details>

---

## 命令行工具速查

| 命令 | 说明 |
|---|---|
| `node tools/check.mjs <file> [--themes paper,midnight] [--out <dir>] [--svg-steps] [--svg-bg solid\|transparent] [--no-svg] [--no-shots] [--no-compare]` | 统一四阶段质量门禁（`lint` → `layout+build` → CDP 活体审计+截图+独立 `.svg` 导出 → `compare.png`） |
| `node tools/lint.mjs <file> [--source text.txt] [--loose] [--static]` | 静态规则校验（Schema、禁写样式、认知预算、静态几何、三态溯源门禁） |
| `node tools/layout.mjs <file> [-o resolved.json]` | 运行 `faithful` / `graphviz` / `elk` / `grid` / `sequence` / `manual` 布局引擎并输出解析后坐标 |
| `node tools/build.mjs <file> [-o index.html] [--theme paper] [--no-switcher] [--static]` | 构建单文件离线 HTML（支持直接 `file://` 打开） |
| `node tools/shot.mjs <file> [--themes paper,midnight] [--out <dir>] [--size 1280x1000]` | 跨主题 × 场景 × 步骤快速无头截图 |
| `python tools/crop_figure.py <spec.pdf> --page N --figure "x-y" --out <dir>` | 从 PDF 自动裁剪插图生成 `original.png` 与 `source.txt`（需 PyMuPDF） |
| `python tools/pdf_geom.py <spec.pdf> --page N --figure "x-y" -o raw_geometry.json` | 提取矢量 PDF 的归一化框/线/文字锚点辅助生成 `static.json` |
| `python tools/compare.py <orig.png> <redraw.png> -o compare.png` | 合成左右并排 `原图 \| 重绘图` 对比图（需 Pillow） |
| `npm run build:player` / `npm run verify` | 从 `src/player/*` + `src/core/*` 重新打包 `player/dg-player.js` 并跑全套单测与架构守卫 |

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

## 目录结构（六层单向无环架构）

```text
diamotion/
├── src/
│   ├── core/            [1] 纯零依赖核心原语（model、text、geometry、shapes、svg-path、wave、validate）
│   ├── lint/            [2] 纯静态规则校验器（rules-structure、rules-pedagogy、quotes）
│   ├── player/          [3] 模块化 <dg-player> Web Component（component、styles、svg-renderer、svg-primitives、svg-wave、notes、overlays、tokens）
│   ├── layout/          [4] 公共几何与路由层（bounds、wave-layout、group-hierarchy、contour-grid、contours、ortho-channel、ortho-router、edge-labels）
│   │   └── engines/         6 大正交解耦布局引擎（faithful、graphviz、elk、grid、sequence、manual）
│   ├── audit/           [5] 无头浏览器 Shadow DOM 红线审计与 SVG 烘焙（dom-helpers、dom-redlines、dom-checks、svg-export）
│   ├── pipeline/        [6] 离线 HTML 构建与四阶段 check 编排管线
│   └── adapters/        [6] 零依赖 CDP 浏览器驱动、ESM 打包器、CLI 解析、文件系统与对比图桥接
├── player/dg-player.js  预构建单文件零依赖 Web Component 产物
├── themes/              内置 CSS 主题（paper.css、midnight.css）
├── schema/              JSON Schema（Draft 2020-12），覆盖 diagram.json / static.json / story.json
├── skills/diamotion/    可移植 AI Agent Skill（SKILL.md v3.8）
├── tools/               轻量 Node / Python 命令行入口
├── examples/            25 组通过门禁的示例库（ualink-*、text-*、stress-01..10、extreme-01..06 及双画廊）
├── docs/assets/         中英文 README 精选展示截图
└── test/                零外部测试框架依赖的 node:test 单元与架构守卫测试集（109 项）
```

---

## 贡献与开源协议

欢迎提交 Issue 或 Pull Request，六层无环架构边界与提交流程请见 [CONTRIBUTING.md](CONTRIBUTING.md)。

本项目基于 [MIT License](LICENSE) 开源。

/*!
 * dg-player v1 — theme-agnostic, step-by-step diagram player (Web Component, zero dependencies).
 *
 *   <dg-player src="diagram.json"></dg-player>
 *   <dg-player><script type="application/json">{...}</script></dg-player>   (works from file://)
 *
 * The diagram data only describes WHAT things are (geometry + semantic "kind" + steps).
 * HOW they look is decided entirely by CSS custom properties (--dg-*), see README "Theme contract".
 * Custom properties inherit through Shadow DOM, so any ancestor can re-theme the player.
 *
 * Attributes : src, scene, step, keyboard="global", chrome="full|minimal|none"
 * Methods    : next(), prev(), goto(scene, step), play(), pause()
 * Event      : "dg-step"  detail = { scene, step, total, data }
 */
(function () {
'use strict';
const __mods = Object.create(null);
const __cache = Object.create(null);
function __req(id) {
  if (__cache[id]) return __cache[id].exports;
  const fn = __mods[id];
  if (!fn) throw new Error('Unknown module: ' + id);
  const mod = { exports: Object.create(null) };
  __cache[id] = mod;
  fn(mod.exports, __req);
  return mod.exports;
}
__mods["core/model.mjs"] = function(__exports, __req) {
// Pure isomorphic core model constants and semantic helpers.
// ZERO node:* imports, ZERO elkjs, ZERO DOM globals.

const SIDES = new Set(['top', 'bottom', 'left', 'right', 'center']);
const LABEL_SIDES = new Set(['top', 'bottom', 'left', 'right']);
const SHAPES = new Set([
  'box', 'round', 'pill', 'circle', 'diamond', 'chip', 'tag',
  'mux', 'cylinder', 'hexagon', 'xor', 'dot', 'brace', 'bar',
]);
const ORIENTS = new Set(['right', 'left', 'down', 'up']);
const GROUP_BORDERS = new Set(['dashed', 'solid', 'none']);
const GROUP_FILLS = new Set(['none', 'tint', 'surface', 'solid']);
const NODE_FILLS = new Set(['tint', 'surface', 'solid']);
const GROUP_CONTENT_ALIGNS = new Set(['center', 'left', 'right', 'top', 'bottom']);
const LINK_ROUTING_MODES = new Set(['auto', 'straight', 'orthogonal']);
const BAR_LABEL_POS = new Set(['top', 'bottom', 'left', 'right']);
const GROUP_LABEL_POS = new Set([
  'top', 'bottom', 'top-left', 'top-right', 'bottom-left', 'bottom-right',
  'top-outside', 'bottom-outside',
  'top-left-outside', 'top-right-outside', 'bottom-left-outside', 'bottom-right-outside',
]);
const VERTICAL_DIRS = new Set(['up', 'down']);
const WAVE_SEG_TYPES = new Set(['high', 'low', 'mid', 'data', 'clk', 'x', 'gap', 'ramp']);
const MARKS = new Set(['danger', 'ok', 'off']);
const TOKEN_TONES = new Set(['accent', 'ok', 'danger', 'kind']);
const BADGE_CORNERS = new Set(['tl', 'tr', 'bl', 'br']);
const SCENE_TRAILS = new Set(['off', 'auto']);
const SCENE_CAMERAS = new Set(['fit', 'focus']);
const STEP_CAMERA_MODES = new Set(['fit', 'focus']);
const CAMERA_DEFAULTS = {
  pad: 44,
  maxZoom: 2.2,
  dur: 460,
  minZoom: 1,
  maxZoomLimit: 4,
  maxDur: 2000,
};
const LINK_STYLES = new Set(['line', 'bus', 'guide', 'block']);
const LINK_Z_LAYERS = new Set(['auto', 'top']);
const LAYOUT_ENGINES = new Set(['faithful', 'elk', 'grid', 'sequence', 'graphviz', 'manual']);
const AUTO_LAYOUT_ENGINES = new Set(['elk', 'grid', 'sequence', 'graphviz']);
const GV_ENGINES = new Set(['dot', 'circo', 'neato', 'fdp']);
const GV_SPLINES = new Set(['spline', 'curved', 'polyline', 'ortho', 'line']);
const LAYOUT_DIRS = new Set(['DOWN', 'RIGHT', 'UP', 'LEFT']);
const LAYOUT_ROUTING = new Set(['ORTHOGONAL', 'POLYLINE']);
const LAYOUT_WRAPPING = new Set(['OFF', 'SINGLE_EDGE', 'MULTI_EDGE']);
const LAYER_CONSTRAINTS = new Set(['FIRST', 'LAST', 'FIRST_SEPARATE', 'LAST_SEPARATE', 'NONE']);
const ELEMENT_TYPES = new Set(['node', 'group', 'link', 'label', 'wave']);

const FORBIDDEN_STYLE_KEYS = new Set([
  'color', 'fill', 'stroke', 'bg', 'background', 'backgroundColor',
  'font', 'fontFamily', 'css', 'theme',
]);

const NON_VERBATIM_TAG_RE = /推断|非原文|示意|假设|通用知识/;

const BUDGET = {
  steps: [3, 24],
  say: 70,
  title: 18,
  note: 12,
  notes: 2,
  focus: 6,
  summary: 40,
};

const OVERLAY_BUDGET = {
  regions: 3,
  badges: 6,
  badgeText: 2,
};

const STRICT_NUM_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;

const isFinNum = v => typeof v === 'number' && Number.isFinite(v);

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

const round1 = n => Math.round(n * 10) / 10;

const arr = v => (v == null ? [] : Array.isArray(v) ? v : [v]);

function escHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
  }[c]));
}

/**
 * Parse a link endpoint spec:
 * - Node/Group: 'id', 'id.side', or 'id.side:frac' -> `{ id, side, at }`
 * - Wave cycle/node anchor: 'waveId@cycle', 'waveId@cycle:top|bottom|mid',
 *   'waveId.top@cycle', or 'waveId@a' -> `{ id, side, at: null, cycle }`
 * Rejects empty or malformed fractions/cycles as NaN so lint catches malformed specs.
 */
function parseEndpoint(spec) {
  const s = String(spec == null ? '' : spec);
  const atIdx = s.indexOf('@');
  if (atIdx >= 0) {
    const leftPart = s.slice(0, atIdx);
    const rightPart = s.slice(atIdx + 1);
    const dotIdx = leftPart.indexOf('.');
    const id = dotIdx >= 0 ? leftPart.slice(0, dotIdx) : leftPart;
    let side = dotIdx >= 0 ? (leftPart.slice(dotIdx + 1) || null) : null;
    const colonIdx = rightPart.indexOf(':');
    const cycStr = colonIdx >= 0 ? rightPart.slice(0, colonIdx) : rightPart;
    if (colonIdx >= 0) {
      const modStr = rightPart.slice(colonIdx + 1);
      if (!modStr || side !== null) {
        return { id, side: modStr || side, at: null, cycle: NaN };
      }
      side = modStr;
    }
    let cycle = NaN;
    if (/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(cycStr)) {
      cycle = Number(cycStr);
    } else if (/^[A-Za-z]$/.test(cycStr)) {
      cycle = cycStr;
    }
    return { id, side, at: null, cycle };
  }
  const colonIdx = s.indexOf(':');
  const idPart = colonIdx >= 0 ? s.slice(0, colonIdx) : s;
  const atStr = colonIdx >= 0 ? s.slice(colonIdx + 1) : null;
  const dotIdx = idPart.indexOf('.');
  const id = dotIdx >= 0 ? idPart.slice(0, dotIdx) : idPart;
  const side = dotIdx >= 0 ? (idPart.slice(dotIdx + 1) || null) : null;
  let at = null;
  if (atStr !== null) {
    at = STRICT_NUM_RE.test(atStr) ? Number(atStr) : NaN;
  }
  return { id, side, at };
}

/**
 * Single source of truth for resolved layout mode: 'faithful' | 'elk' | 'grid' | 'sequence' | 'manual'.
 */
function getLayoutMode(d) {
  if (!d || typeof d !== 'object') return 'manual';
  if (
    d.layout === 'faithful' ||
    (typeof d.layout === 'object' && d.layout !== null && d.layout.engine === 'faithful')
  ) {
    return 'faithful';
  }
  if (
    d.layout === 'grid' ||
    (typeof d.layout === 'object' && d.layout !== null && d.layout.engine === 'grid')
  ) {
    return 'grid';
  }
  if (
    d.layout === 'sequence' ||
    (typeof d.layout === 'object' && d.layout !== null && d.layout.engine === 'sequence')
  ) {
    return 'sequence';
  }
  if (
    d.layout === 'graphviz' ||
    (typeof d.layout === 'object' && d.layout !== null && d.layout.engine === 'graphviz')
  ) {
    return 'graphviz';
  }
  if (
    d.layout === false ||
    d.layout === 'manual' ||
    (typeof d.layout === 'object' && d.layout !== null && d.layout.engine === 'manual')
  ) {
    return 'manual';
  }
  if (d.layout) return 'elk';
  if (!Array.isArray(d.elements)) return 'manual';
  const missingCoords = d.elements.some(e => {
    if (!e || typeof e !== 'object') return false;
    const t = e.type || 'node';
    if (t !== 'node' && t !== 'group') return false;
    return !isFinNum(e.x) || !isFinNum(e.y);
  });
  return missingCoords ? 'elk' : 'manual';
}

/**
 * Returns true when the diagram uses an automatic coordinate-free layout engine ('elk' | 'grid' | 'sequence').
 */
function needsLayout(d) {
  return AUTO_LAYOUT_ENGINES.has(getLayoutMode(d));
}

/**
 * Parse a step `flow` item: either a link id string ("lnk1") or `{ id: "lnk1", reverse?: boolean }`.
 * Returns `{ id: string | null, reverse: boolean }`.
 */
function parseFlowItem(item) {
  if (typeof item === 'string') {
    return { id: item || null, reverse: false };
  }
  if (item && typeof item === 'object' && !Array.isArray(item)) {
    const id = typeof item.id === 'string' && item.id ? item.id : null;
    if (!id) return { id: null, reverse: false };
    return { id, reverse: Boolean(item.reverse) };
  }
  return { id: null, reverse: false };
}

/**
 * Resolve traversal order and direction across a chain of link objects for a token.
 * Shared by both static lint validation and runtime player token path construction.
 *
 * Supports:
 * - Connected links (`from`/`to` node IDs)
 * - Half-open links (one endpoint ID + `route`)
 * - Standalone `route`-only links & touching links without a shared node ID when
 *   resolved geometric endpoints (`routesById`, `link._pts`, `link.route`, or standalone
 *   `link.points`) touch within `tol` canvas units (default 8).
 */
function resolveTokenChain(viaLinks, fromId = null, { reverse = false, routesById = null, tol = 8 } = {}) {
  if (!Array.isArray(viaLinks) || viaLinks.length === 0) {
    return { ok: false, start: null, end: null, brokenAt: null, reason: 'empty', segments: [] };
  }

  const maxTol = isFinNum(tol) && tol >= 0 ? tol : 8;
  const isPt = p => Array.isArray(p) && p.length >= 2 && isFinNum(p[0]) && isFinNum(p[1]);
  const ptDist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);

  const getEnds = l => {
    if (!l || typeof l !== 'object') return [null, null];
    const a = l._from !== undefined ? l._from : (l.from != null ? parseEndpoint(l.from).id : null);
    const b = l._to !== undefined ? l._to : (l.to != null ? parseEndpoint(l.to).id : null);
    return [a || null, b || null];
  };

  const extractPtPair = pts => {
    if (!Array.isArray(pts) || pts.length < 2) return null;
    const first = pts[0];
    const last = pts[pts.length - 1];
    return isPt(first) && isPt(last) ? [first, last] : null;
  };

  const getRouteEndpoints = (l, a, b) => {
    if (!l || typeof l !== 'object') return null;
    if (routesById != null && l.id != null) {
      const looked = typeof routesById.get === 'function'
        ? routesById.get(l.id)
        : (Object.hasOwn(routesById, l.id) ? routesById[l.id] : null);
      const pair = extractPtPair(looked);
      if (pair) return pair;
    }
    const fromRendered = extractPtPair(l._pts);
    if (fromRendered) return fromRendered;
    const fromRoute = extractPtPair(l.route);
    if (fromRoute) return fromRoute;
    // Standalone points fallback only when no node endpoints exist
    if (a == null && b == null) {
      const fromPoints = extractPtPair(l.points);
      if (fromPoints) return fromPoints;
    }
    return null;
  };

  if (viaLinks.length === 1) {
    const l0 = viaLinks[0];
    const [a, b] = getEnds(l0);
    const ends = [a, b].filter(Boolean);
    if (fromId != null) {
      if (ends.length > 0 && !ends.includes(fromId)) {
        return {
          ok: false,
          start: fromId,
          end: null,
          brokenAt: l0 && l0.id != null ? l0.id : null,
          reason: 'from_not_endpoint',
          segments: [{ link: l0, id: l0 && l0.id != null ? l0.id : null, reverse: Boolean(reverse), from: a, to: b }],
        };
      }
      if (a === b) {
        const rev = Boolean(reverse);
        return {
          ok: true,
          start: fromId,
          end: fromId,
          brokenAt: null,
          reason: null,
          segments: [{ link: l0, id: l0 && l0.id != null ? l0.id : null, reverse: rev, from: a, to: b }],
        };
      }
      const rev = fromId === b;
      const end = rev ? a : b;
      return {
        ok: true,
        start: fromId,
        end,
        brokenAt: null,
        reason: null,
        segments: [{ link: l0, id: l0 && l0.id != null ? l0.id : null, reverse: rev, from: fromId, to: end }],
      };
    }
    const rev = Boolean(reverse);
    const start = rev ? b : a;
    const end = rev ? a : b;
    return {
      ok: true,
      start,
      end,
      brokenAt: null,
      reason: null,
      segments: [{ link: l0, id: l0 && l0.id != null ? l0.id : null, reverse: rev, from: start, to: end }],
    };
  }

  // Multi-link chain resolution via 2-state orientation DP (dir 0 = forward, dir 1 = reverse).
  // Exact endpoint-ID matches take priority (cost 0); geometric endpoint touch within `maxTol`
  // bridges standalone `route`-only links, half-open links, lifelines, and T-junction splits.
  const n = viaLinks.length;
  const ends = viaLinks.map(getEnds);
  const pts = viaLinks.map((l, i) => getRouteEndpoints(l, ends[i][0], ends[i][1]));

  const enterId = (i, d) => (d === 0 ? ends[i][0] : ends[i][1]);
  const exitId = (i, d) => (d === 0 ? ends[i][1] : ends[i][0]);
  const enterPt = (i, d) => (pts[i] ? (d === 0 ? pts[i][0] : pts[i][1]) : null);
  const exitPt = (i, d) => (pts[i] ? (d === 0 ? pts[i][1] : pts[i][0]) : null);

  const transitionCost = (i, dPrev, dNext) => {
    const exId = exitId(i, dPrev);
    const enId = enterId(i + 1, dNext);
    if (exId != null && enId != null && exId === enId) {
      return 0;
    }
    const exPt = exitPt(i, dPrev);
    const enPt = enterPt(i + 1, dNext);
    if (exPt && enPt) {
      const dist = ptDist(exPt, enPt);
      if (dist <= maxTol) {
        return 1 + dist / (maxTol + 1);
      }
    }
    return Infinity;
  };

  const dp = Array.from({ length: n }, () => [Infinity, Infinity]);
  const parent = Array.from({ length: n }, () => [-1, -1]);
  const prefFirst = reverse ? 1 : 0;
  const firstHasId = ends[0][0] != null || ends[0][1] != null;

  for (let d = 0; d < 2; d++) {
    if (fromId != null && firstHasId) {
      if (enterId(0, d) === fromId) {
        dp[0][d] = d === prefFirst ? 0 : 0.001;
      }
    } else {
      dp[0][d] = d === prefFirst ? 0 : 0.001;
    }
  }

  for (let i = 0; i < n - 1; i++) {
    for (let dNext = 0; dNext < 2; dNext++) {
      let bestCost = Infinity;
      let bestPrev = -1;
      for (let dPrev = 0; dPrev < 2; dPrev++) {
        if (!Number.isFinite(dp[i][dPrev])) continue;
        const step = transitionCost(i, dPrev, dNext);
        if (!Number.isFinite(step)) continue;
        const cand = dp[i][dPrev] + step + (dNext === 0 ? 0 : 1e-5);
        if (cand < bestCost) {
          bestCost = cand;
          bestPrev = dPrev;
        }
      }
      dp[i + 1][dNext] = bestCost;
      parent[i + 1][dNext] = bestPrev;
    }
  }

  const bestLast = dp[n - 1][0] <= dp[n - 1][1] ? 0 : 1;
  if (Number.isFinite(dp[n - 1][bestLast])) {
    const dirs = new Array(n);
    let curD = bestLast;
    for (let i = n - 1; i >= 0; i--) {
      dirs[i] = curD;
      curD = parent[i][curD];
    }
    const segments = viaLinks.map((l, i) => ({
      link: l,
      id: l && l.id != null ? l.id : null,
      reverse: dirs[i] === 1,
      from: enterId(i, dirs[i]),
      to: exitId(i, dirs[i]),
    }));
    const start = fromId != null && !firstHasId ? fromId : enterId(0, dirs[0]);
    const end = exitId(n - 1, dirs[n - 1]);
    return { ok: true, start, end, brokenAt: null, reason: null, segments };
  }

  // Chain broke: locate earliest unreachable index while matching legacy brokenAt semantics
  let failIdx = n - 1;
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(dp[i][0]) && !Number.isFinite(dp[i][1])) {
      failIdx = i;
      break;
    }
  }
  const brokenIdx = (failIdx === 1 && fromId == null) ? 0 : failIdx;
  const brokenLink = viaLinks[brokenIdx];
  const brokenAt = brokenLink && brokenLink.id != null ? brokenLink.id : null;

  const dirs = new Array(n).fill(0);
  if (failIdx > 0 && (failIdx > 1 || fromId != null)) {
    let curD = dp[failIdx - 1][0] <= dp[failIdx - 1][1] ? 0 : 1;
    for (let i = failIdx - 1; i >= 0; i--) {
      dirs[i] = curD;
      curD = parent[i][curD];
    }
  }
  const segments = viaLinks.map((l, i) => ({
    link: l,
    id: l && l.id != null ? l.id : null,
    reverse: dirs[i] === 1,
    from: enterId(i, dirs[i]),
    to: exitId(i, dirs[i]),
  }));
  const start = fromId != null ? fromId : (failIdx > 1 ? enterId(0, dirs[0]) : null);
  return { ok: false, start, end: null, brokenAt, reason: 'broken_chain', segments };
}

function cloneJson(v) {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(cloneJson);
  const out = {};
  for (const k of Object.keys(v)) out[k] = cloneJson(v[k]);
  return out;
}

/**
 * Pure two-stage Route 3 composer: merges a reusable static diagram (geometry/topology/kinds)
 * with a story overlay (scenes, summary, optional overlayElements, extra kinds/glossary)
 * into a canonical diagram object without mutating either input.
 */
function composeDiagram(staticObj, storyObj) {
  if (!staticObj || typeof staticObj !== 'object' || Array.isArray(staticObj)) {
    throw new Error('composeDiagram: staticObj must be a plain object');
  }
  const base = cloneJson(staticObj);
  delete base.base;
  delete base.overlayElements;

  if (storyObj == null) return base;
  if (typeof storyObj !== 'object' || Array.isArray(storyObj)) {
    throw new Error('composeDiagram: storyObj must be a plain object');
  }

  const story = cloneJson(storyObj);
  const out = { ...base };

  for (const k of Object.keys(story)) {
    if (k === 'base' || k === 'overlayElements' || k === 'kinds' || k === 'glossary' || k === 'elements') {
      continue;
    }
    if (story[k] !== undefined) out[k] = story[k];
  }

  if (base.kinds || story.kinds) {
    out.kinds = {
      ...(base.kinds && typeof base.kinds === 'object' && !Array.isArray(base.kinds) ? base.kinds : {}),
      ...(story.kinds && typeof story.kinds === 'object' && !Array.isArray(story.kinds) ? story.kinds : {}),
    };
  }
  if (base.glossary || story.glossary) {
    out.glossary = {
      ...(base.glossary && typeof base.glossary === 'object' && !Array.isArray(base.glossary) ? base.glossary : {}),
      ...(story.glossary && typeof story.glossary === 'object' && !Array.isArray(story.glossary) ? story.glossary : {}),
    };
  }

  const baseEls = Array.isArray(story.elements)
    ? story.elements
    : (Array.isArray(base.elements) ? base.elements : []);
  const overlayEls = Array.isArray(story.overlayElements) ? story.overlayElements : [];
  out.elements = [...baseEls, ...overlayEls];

  return out;
}

/**
 * Wrap a static diagram (without scenes, or when forcing a static-only preview)
 * with a single overview scene so <dg-player>, buildHtml, and auditAndShot can render it cleanly.
 */
function toStaticPreviewDiagram(d, { force = false } = {}) {
  if (!d || typeof d !== 'object' || Array.isArray(d)) return d;
  const out = cloneJson(d);
  if (force || !Array.isArray(out.scenes) || !out.scenes.length) {
    out.scenes = [
      {
        id: 'static',
        label: 'Static',
        steps: [
          {
            title: out.title || out.id || 'Static View',
            say: out.summary || '',
          },
        ],
      },
    ];
  }
  return out;
}

/**
 * Compute extra left/top box expansion offsets when a group expands from its wrapped
 * content dimensions to satisfy `minW`/`minH` under `group.contentAlign`.
 */
function computeAlignedOffsets(slackW, slackH, contentAlign = 'center') {
  const sw = isFinNum(slackW) && slackW > 0 ? slackW : 0;
  const sh = isFinNum(slackH) && slackH > 0 ? slackH : 0;
  let leftExtend = sw / 2;
  let topExtend = sh / 2;
  if (contentAlign === 'left') leftExtend = 0;
  else if (contentAlign === 'right') leftExtend = sw;
  if (contentAlign === 'top') topExtend = 0;
  else if (contentAlign === 'bottom') topExtend = sh;
  return { leftExtend, topExtend };
}

/**
 * Collect IDs of all elements recursively contained inside groups that declare their
 * own nested `group.layout` engine (excluding the rootmost layout-owning groups
 * unless they themselves sit inside another layout-owning group).
 */
function collectSubdiagramMemberIds(elements) {
  const byId = new Map();
  for (const e of arr(elements)) {
    if (e && e.id) byId.set(e.id, e);
  }
  const memberIds = new Set();
  const visitChildren = (groupEl, visited) => {
    for (const cid of arr(groupEl.contains)) {
      if (!cid || visited.has(cid)) continue;
      visited.add(cid);
      memberIds.add(cid);
      const child = byId.get(cid);
      if (child && child.type === 'group') {
        visitChildren(child, visited);
      }
    }
  };
  for (const e of arr(elements)) {
    if (e && e.type === 'group' && e.layout != null) {
      visitChildren(e, new Set([e.id]));
    }
  }
  return memberIds;
}
__exports.SIDES = SIDES;
__exports.LABEL_SIDES = LABEL_SIDES;
__exports.SHAPES = SHAPES;
__exports.ORIENTS = ORIENTS;
__exports.GROUP_BORDERS = GROUP_BORDERS;
__exports.GROUP_FILLS = GROUP_FILLS;
__exports.NODE_FILLS = NODE_FILLS;
__exports.GROUP_CONTENT_ALIGNS = GROUP_CONTENT_ALIGNS;
__exports.LINK_ROUTING_MODES = LINK_ROUTING_MODES;
__exports.BAR_LABEL_POS = BAR_LABEL_POS;
__exports.GROUP_LABEL_POS = GROUP_LABEL_POS;
__exports.VERTICAL_DIRS = VERTICAL_DIRS;
__exports.WAVE_SEG_TYPES = WAVE_SEG_TYPES;
__exports.MARKS = MARKS;
__exports.TOKEN_TONES = TOKEN_TONES;
__exports.BADGE_CORNERS = BADGE_CORNERS;
__exports.SCENE_TRAILS = SCENE_TRAILS;
__exports.SCENE_CAMERAS = SCENE_CAMERAS;
__exports.STEP_CAMERA_MODES = STEP_CAMERA_MODES;
__exports.CAMERA_DEFAULTS = CAMERA_DEFAULTS;
__exports.LINK_STYLES = LINK_STYLES;
__exports.LINK_Z_LAYERS = LINK_Z_LAYERS;
__exports.LAYOUT_ENGINES = LAYOUT_ENGINES;
__exports.AUTO_LAYOUT_ENGINES = AUTO_LAYOUT_ENGINES;
__exports.GV_ENGINES = GV_ENGINES;
__exports.GV_SPLINES = GV_SPLINES;
__exports.LAYOUT_DIRS = LAYOUT_DIRS;
__exports.LAYOUT_ROUTING = LAYOUT_ROUTING;
__exports.LAYOUT_WRAPPING = LAYOUT_WRAPPING;
__exports.LAYER_CONSTRAINTS = LAYER_CONSTRAINTS;
__exports.ELEMENT_TYPES = ELEMENT_TYPES;
__exports.FORBIDDEN_STYLE_KEYS = FORBIDDEN_STYLE_KEYS;
__exports.NON_VERBATIM_TAG_RE = NON_VERBATIM_TAG_RE;
__exports.BUDGET = BUDGET;
__exports.OVERLAY_BUDGET = OVERLAY_BUDGET;
__exports.isFinNum = isFinNum;
__exports.clamp = clamp;
__exports.round1 = round1;
__exports.arr = arr;
__exports.escHtml = escHtml;
__exports.parseEndpoint = parseEndpoint;
__exports.getLayoutMode = getLayoutMode;
__exports.needsLayout = needsLayout;
__exports.parseFlowItem = parseFlowItem;
__exports.resolveTokenChain = resolveTokenChain;
__exports.composeDiagram = composeDiagram;
__exports.toStaticPreviewDiagram = toStaticPreviewDiagram;
__exports.computeAlignedOffsets = computeAlignedOffsets;
__exports.collectSubdiagramMemberIds = collectSubdiagramMemberIds;
};
__mods["core/text.mjs"] = function(__exports, __req) {
// Pure isomorphic text metrics, normalization, and inline markdown rendering.
// ZERO node:* imports, ZERO elkjs, ZERO DOM globals.
const { escHtml, isFinNum } = __req("core/model.mjs");

const isCJK = ch => /[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/.test(ch);

/**
 * Parse inline subscript `_{...}` and superscript `^{...}` markers into flat tokens:
 * `[{ text: string, script: null | 'sub' | 'sup' }]`.
 * Plain text (including bare `_` / `^`, escaped `\_{` / `\^{`, or unmatched braces)
 * is preserved literally without throwing.
 */
function parseRichText(str) {
  const s = String(str == null ? '' : str);
  if (!s) return [];
  const tokens = [];
  let buf = '';
  const flushPlain = () => {
    if (!buf) return;
    if (tokens.length && tokens[tokens.length - 1].script === null) {
      tokens[tokens.length - 1].text += buf;
    } else {
      tokens.push({ text: buf, script: null });
    }
    buf = '';
  };

  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    // Escaped \_{ or \^{ -> literal _{ or ^{
    if (ch === '\\' && (s[i + 1] === '_' || s[i + 1] === '^') && s[i + 2] === '{') {
      buf += s[i + 1] + '{';
      i += 3;
      continue;
    }
    if ((ch === '_' || ch === '^') && s[i + 1] === '{') {
      const script = ch === '_' ? 'sub' : 'sup';
      let j = i + 2;
      let depth = 1;
      let inner = '';
      while (j < s.length && depth > 0) {
        if (s[j] === '\\' && (s[j + 1] === '}' || s[j + 1] === '{' || s[j + 1] === '\\')) {
          inner += s[j + 1];
          j += 2;
          continue;
        }
        if (s[j] === '{') {
          depth++;
          inner += '{';
        } else if (s[j] === '}') {
          depth--;
          if (depth > 0) inner += '}';
        } else {
          inner += s[j];
        }
        j++;
      }
      if (depth === 0 && inner.length > 0) {
        flushPlain();
        tokens.push({ text: inner, script });
        i = j;
        continue;
      }
      // Unmatched or empty braces -> treat literally
      buf += ch;
      i++;
      continue;
    }
    buf += ch;
    i++;
  }
  flushPlain();
  return tokens;
}

/**
 * Strip `_{...}` / `^{...}` rich-text markers, returning only visible characters.
 */
function stripRichMarkers(str) {
  const tokens = parseRichText(str);
  if (!tokens.length) return '';
  let out = '';
  for (const tok of tokens) out += tok.text;
  return out;
}

function plainText(s) {
  return stripRichMarkers(String(s || '').replace(/\*\*|`/g, ''));
}

/** Visual length: CJK char = 1, other = 0.5 (markdown & rich-script markers stripped). */
function vlen(s) {
  let n = 0;
  for (const ch of plainText(s)) {
    n += isCJK(ch) ? 1 : 0.5;
  }
  return n;
}

function renderInlineMd(s) {
  const html = parseRichText(s)
    .map(tok => {
      const escaped = escHtml(tok.text);
      if (tok.script === 'sub') return `<sub>${escaped}</sub>`;
      if (tok.script === 'sup') return `<sup>${escaped}</sup>`;
      return escaped;
    })
    .join('');
  return html
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
}

function normText(s) {
  return stripRichMarkers(String(s))
    .normalize('NFKC')
    .replace(/\u00AD/g, '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2010-\u2015]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/(\S)-\s+(\S)/g, '$1-$2')
    .trim()
    .toLowerCase();
}

function normInv(s) {
  return stripRichMarkers(String(s == null ? '' : s))
    .normalize('NFKC')
    .replace(/\u00AD/g, '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2010-\u2015]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Compact inventory normalizer: like `normInv(s)`, but collapses line breaks (`\r?\n`)
 * directly to `""` so stacked letters (`T\nH` -> `"th"`) and tight slash wraps
 * (`Write/\nAtomic` -> `"write/atomic"`) match `sourceItems` reliably.
 */
function normInvCompact(s) {
  return stripRichMarkers(String(s == null ? '' : s))
    .normalize('NFKC')
    .replace(/\u00AD/g, '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2010-\u2015]/g, '-')
    .replace(/\r?\n/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Uniform text width estimator (1.0 CJK / 0.58 ASCII, 0.72x for sub/sup tokens).
 * Matches dg-player.js and lint.mjs estW().
 */
function estimateTextWidth(str, size) {
  let w = 0;
  for (const tok of parseRichText(str)) {
    const sz = tok.script ? size * 0.72 : size;
    for (const ch of tok.text) {
      w += isCJK(ch) ? sz : sz * 0.58;
    }
  }
  return w;
}

/**
 * Conservative bold-font text width estimator (per-glyph class weights * 1.08,
 * 0.72x for sub/sup tokens). Matches layout.mjs estLineW() so rendered SVG text
 * never overflows containers.
 */
function estimateBoldWidth(str, size) {
  let w = 0;
  for (const tok of parseRichText(str)) {
    const sz = tok.script ? size * 0.72 : size;
    for (const ch of tok.text) {
      if (isCJK(ch)) w += sz * 1.06;
      else if (/[WM@%—…]/.test(ch)) w += sz * 0.95;
      else if (/[A-Z]/.test(ch)) w += sz * 0.74;
      else if (/[ilI1tfjr.,:;|'! ]/.test(ch)) w += sz * 0.40;
      else w += sz * 0.62;
    }
  }
  return w * 1.08;
}

function measureTextBlock(label, sub, size) {
  const lines = label != null && String(label) !== '' ? String(label).split('\n') : [''];
  const subSize = size * 0.72;
  const subLines = sub != null && String(sub) !== '' ? String(sub).split('\n') : [];
  let maxW = 0;
  for (const l of lines) maxW = Math.max(maxW, estimateBoldWidth(l, size));
  for (const l of subLines) maxW = Math.max(maxW, estimateBoldWidth(l, subSize));
  const totalLines = lines.length + subLines.length;
  const gap = size * 0.22;
  const textH =
    lines.length * size +
    subLines.length * subSize +
    Math.max(0, totalLines - 1) * gap +
    size * 0.35;
  return { textW: maxW, textH };
}

function labelCoordsToBox(e, baseFontSize) {
  const size = isFinNum(e.size) && e.size > 0 ? e.size : baseFontSize * 0.9;
  const text = e.text != null ? String(e.text) : String(e.label || '');
  const lines = text.split('\n');
  let w = 0;
  for (const l of lines) w = Math.max(w, estimateBoldWidth(l, size));
  const ax = e.anchor === 'start' ? e.x : e.anchor === 'end' ? e.x - w : e.x - w / 2;
  if (lines.length > 1) {
    const h = lines.length * size + (lines.length - 1) * size * 0.22 + size * 0.3;
    return { x: ax, y: e.y - h / 2, w, h };
  }
  return { x: ax, y: e.y - size, w, h: size * 1.35 };
}

function estimateFreeLabelBox(e, baseFontSize) {
  const size = isFinNum(e.size) && e.size > 0 ? e.size : baseFontSize * 0.9;
  const text = e.text != null ? String(e.text) : String(e.label || '');
  const lines = text.split('\n');
  let maxW = 0;
  for (const l of lines) maxW = Math.max(maxW, estimateBoldWidth(l, size));
  const multiLine = lines.length > 1;
  const h = multiLine
    ? Math.ceil(lines.length * size + (lines.length - 1) * size * 0.22 + size * 0.35 + 4)
    : Math.ceil(size * 1.35 + 4);
  return { w: Math.ceil(maxW + 8), h, size, text, multiLine };
}

function groupLabelBox(e, baseFontSize) {
  if (!e || e.type !== 'group' || !e.label || !isFinNum(e.x) || !isFinNum(e.y)) return null;
  const gSize = isFinNum(e.size) && e.size > 0 ? e.size : baseFontSize * 0.95;
  const lines = String(e.label).split('\n');
  const gw = Math.max(...lines.map(l => estimateBoldWidth(l, gSize))) + 6;
  const totalLinesH = lines.length > 1
    ? lines.length * gSize + (lines.length - 1) * gSize * 0.22
    : gSize;
  const gh = lines.length > 1 ? totalLinesH + gSize * 0.25 : gSize * 1.35;
  if (Array.isArray(e.labelPos) && e.labelPos.length === 2 && isFinNum(e.labelPos[0]) && isFinNum(e.labelPos[1])) {
    return { x: e.labelPos[0] - gw / 2, y: e.labelPos[1] - gh / 2, w: gw, h: gh };
  }
  const p = gSize * 0.7;
  const pos = typeof e.labelPos === 'string' ? e.labelPos : 'bottom-left';
  const left = !/right/.test(pos);
  const top = /top/.test(pos);
  const outside = /-outside$/.test(pos);
  const mid = /^(top|bottom)(-outside)?$/.test(pos);
  const lx = mid ? e.x + e.w / 2 : left ? e.x + p : e.x + e.w - p;
  const gx = mid ? lx - gw / 2 : left ? lx - 3 : lx - gw + 3;
  let gy;
  if (lines.length > 1) {
    const cy = outside
      ? (top ? e.y - p - lines.length * gSize * 0.6 : e.y + e.h + p + lines.length * gSize * 0.6)
      : (top ? e.y + p + lines.length * gSize * 0.55 : e.y + e.h - p - (lines.length - 1) * gSize * 0.6);
    gy = cy - gh / 2;
  } else {
    gy = outside
      ? (top ? e.y - p - gh : e.y + e.h + p)
      : (top ? e.y + p - 2 : e.y + e.h - p - gSize - 2);
  }
  return { x: gx, y: gy, w: gw, h: gh };
}

/**
 * Compute placement and bounding box for an external label of a `shape: "bar"` node.
 */
function resolveBarLabelGeom(e, baseFontSize) {
  if (!e || (e.type && e.type !== 'node') || e.shape !== 'bar') return null;
  if (e.label == null || String(e.label).trim() === '') return null;
  if (!isFinNum(e.x) || !isFinNum(e.y) || !isFinNum(e.w) || !isFinNum(e.h)) return null;
  const size = isFinNum(e.size) && e.size > 0 ? e.size : baseFontSize;
  const lines = String(e.label).split('\n');
  let maxW = 0;
  for (const l of lines) maxW = Math.max(maxW, estimateBoldWidth(l, size));
  const w = Math.ceil(maxW + 4);
  const multiLine = lines.length > 1;
  const totalLinesH = multiLine
    ? lines.length * size + (lines.length - 1) * size * 0.22
    : size;
  const h = multiLine ? Math.ceil(totalLinesH + size * 0.25) : Math.ceil(size * 1.32);
  const gap = Math.max(6, size * 0.45);
  const isVert = e.h > e.w;
  const pos = e.labelPos === 'top' || e.labelPos === 'bottom' || e.labelPos === 'left' || e.labelPos === 'right'
    ? e.labelPos
    : 'top';
  let anchor;
  let lx;
  let bx;
  let cy;
  if (pos === 'left') {
    anchor = 'end';
    lx = e.x - gap;
    bx = lx - w;
    cy = e.y + e.h / 2;
  } else if (pos === 'right') {
    anchor = 'start';
    lx = e.x + e.w + gap;
    bx = lx;
    cy = e.y + e.h / 2;
  } else {
    anchor = e.anchor === 'start' || e.anchor === 'middle' || e.anchor === 'end'
      ? e.anchor
      : (isVert ? 'middle' : 'start');
    lx = anchor === 'middle' ? e.x + e.w / 2 : anchor === 'end' ? e.x + e.w - 2 : e.x + 2;
    bx = anchor === 'middle' ? lx - w / 2 : anchor === 'end' ? lx - w : lx;
    cy = pos === 'top' ? e.y - gap - h / 2 : e.y + e.h + gap + h / 2;
  }
  const by = cy - h / 2;
  const baselineY = cy + size * 0.35;
  return {
    pos,
    anchor,
    size,
    lx,
    cy,
    baselineY,
    multiLine,
    box: { x: bx, y: by, w, h },
  };
}

function barLabelBox(e, baseFontSize) {
  const g = resolveBarLabelGeom(e, baseFontSize);
  return g ? g.box : null;
}
__exports.isCJK = isCJK;
__exports.parseRichText = parseRichText;
__exports.stripRichMarkers = stripRichMarkers;
__exports.plainText = plainText;
__exports.vlen = vlen;
__exports.renderInlineMd = renderInlineMd;
__exports.normText = normText;
__exports.normInv = normInv;
__exports.normInvCompact = normInvCompact;
__exports.estimateTextWidth = estimateTextWidth;
__exports.estimateBoldWidth = estimateBoldWidth;
__exports.measureTextBlock = measureTextBlock;
__exports.labelCoordsToBox = labelCoordsToBox;
__exports.estimateFreeLabelBox = estimateFreeLabelBox;
__exports.groupLabelBox = groupLabelBox;
__exports.resolveBarLabelGeom = resolveBarLabelGeom;
__exports.barLabelBox = barLabelBox;
};
__mods["core/wave.mjs"] = function(__exports, __req) {
// Pure isomorphic WaveDrom-compatible waveform parser, uniform cycle sizing,
// and cross-track causal timing link (`<waveId>@<cycle>`) geometry.
// ZERO node:* imports, ZERO elkjs, ZERO DOM globals.

const { arr, clamp, isFinNum, round1 } = __req("core/model.mjs");
const { estimateBoldWidth } = __req("core/text.mjs");

const VALID_WAVE_RE = /^[pPnN01lhLH=2-9xz.|]+$/;
const WAVE_ENDPOINT_SIDES = new Set(['top', 'bottom', 'mid', 'center']);
const WAVE_TICK_BAND_H = 20;
const DEFAULT_WAVE_CYCLE_W = 80;

/**
 * Parse a WaveDrom-style compact `wave` string + optional `data` array into normalized
 * time-ordered token runs in cycle units.
 *
 * Character semantics (1 char = `period` cycles, default 1):
 * - `'p'` / `'P'`: posedge digital square-wave clock (50% duty high-then-low; `'P'` draws ↑ arrow on posedge)
 * - `'n'` / `'N'`: negedge digital square-wave clock (50% duty low-then-high; `'N'` draws ↓ arrow on negedge)
 * - `'0'` / `'l'` / `'L'`: low level (`yBot`)
 * - `'1'` / `'h'` / `'H'`: high level (`yTop`, with translucent high-fill underneath)
 * - `'='` / `'2'`..`'9'`: multi-bit data bus envelope (`'='` uses track `--k`; `'2'..'9'` map to semantic slots)
 * - `'x'`: invalid / unknown bus envelope (diagonal hatch)
 * - `'z'`: high-Z tri-state (`yMid` dashed line)
 * - `'.'`: extend / repeat previous state (`"P..."` = 4 clock pulses; `"=."` = 2-cycle wide data beat)
 * - `'|'`: time-compression gap break (cross-track aligned double-wave break)
 */
function parseWaveTokens(waveStr, dataArr = [], period = 1, phase = 0) {
  const s = typeof waveStr === 'string' ? waveStr : '';
  if (!s.length) return [];
  const per = isFinNum(period) && period > 0 ? period : 1;
  const ph = isFinNum(phase) ? phase : 0;
  const data = Array.isArray(dataArr) ? dataArr : [];
  let dataIdx = 0;

  const tokens = [];
  let lastSignalCh = 'x';
  let i = 0;
  while (i < s.length) {
    const isRepeat = s[i] === '.';
    let ch = isRepeat ? lastSignalCh : s[i];
    let spanChars = 1;
    // '|' is always a single-cycle time-compression break; '.' after '|' repeats the pre-gap signal state!
    if (ch !== '|') {
      if (!isRepeat) lastSignalCh = ch;
      while (i + spanChars < s.length && s[i + spanChars] === '.') {
        spanChars++;
      }
    }

    const rawT0 = i * per - ph;
    const rawT1 = (i + spanChars) * per - ph;
    const t0 = Math.max(0, rawT0);
    const t1 = Math.max(t0, rawT1);
    const spanCycles = t1 - t0;

    if (spanCycles > 1e-6) {
      if (ch === 'p' || ch === 'P' || ch === 'n' || ch === 'N') {
        tokens.push({
          kind: 'clk',
          char: ch,
          posedge: ch === 'p' || ch === 'P',
          arrowEdge: ch === 'P' || ch === 'N',
          pulses: spanChars,
          period: per,
          rawT0,
          t0,
          t1,
          spanCycles,
        });
      } else if (ch === '0' || ch === 'l' || ch === 'L') {
        tokens.push({
          kind: 'level',
          level: 'low',
          char: ch,
          arrowEdge: ch === 'L',
          t0,
          t1,
          spanCycles,
        });
      } else if (ch === '1' || ch === 'h' || ch === 'H') {
        tokens.push({
          kind: 'level',
          level: 'high',
          char: ch,
          arrowEdge: ch === 'H',
          t0,
          t1,
          spanCycles,
        });
      } else if (ch === '=' || (ch >= '2' && ch <= '9')) {
        const label = !isRepeat && dataIdx < data.length && data[dataIdx] != null ? String(data[dataIdx]) : '';
        if (!isRepeat) dataIdx++;
        tokens.push({
          kind: 'data',
          char: ch,
          slotCode: ch === '=' ? null : Number(ch),
          label,
          t0,
          t1,
          spanCycles,
        });
      } else if (ch === 'x') {
        tokens.push({
          kind: 'x',
          char: ch,
          t0,
          t1,
          spanCycles,
        });
      } else if (ch === 'z') {
        tokens.push({
          kind: 'z',
          char: ch,
          t0,
          t1,
          spanCycles,
        });
      } else if (ch === '|') {
        tokens.push({
          kind: 'gap',
          char: ch,
          t0,
          t1,
          spanCycles,
        });
      }
    }

    i += spanChars;
  }

  return tokens;
}

/**
 * Total cycle count covered by a `type: "wave"` element.
 */
function waveTotalCycles(e) {
  if (!e || typeof e !== 'object') return 0;
  if (typeof e.wave === 'string' && e.wave.length > 0) {
    const per = isFinNum(e.period) && e.period > 0 ? e.period : 1;
    const ph = isFinNum(e.phase) ? e.phase : 0;
    return Math.max(0.5, e.wave.length * per - Math.max(0, ph));
  }
  if (Array.isArray(e.segments) && e.segments.length > 0) {
    let clkCycles = 0;
    let totalW = 0;
    for (const seg of e.segments) {
      if (!seg || !isFinNum(seg.w) || !(seg.w > 0)) continue;
      totalW += seg.w;
      if (seg.type === 'clk' && isFinNum(seg.cycles) && seg.cycles > 0) {
        clkCycles += seg.cycles;
      }
    }
    if (clkCycles > 0) return clkCycles;
    const cw = isFinNum(e.cycleW) && e.cycleW > 0 ? e.cycleW : DEFAULT_WAVE_CYCLE_W;
    return totalW > 0 ? totalW / cw : 0;
  }
  return 0;
}

/**
 * Effective pixel width per cycle (`cycleW`) for a single wave element.
 */
function effectiveWaveCycleW(e, baseFontSize = 16) {
  if (e && isFinNum(e.cycleW) && e.cycleW > 0) return e.cycleW;
  if (e && typeof e.wave === 'string' && e.wave.length > 0) {
    return computeUniformCycleWidth([e], baseFontSize);
  }
  return DEFAULT_WAVE_CYCLE_W;
}

/**
 * Compute a shared, strictly uniform `cycleW` across a co-aligned group of `wave` elements
 * so every single-cycle and multi-cycle `data` label fits with crisp breathing room inside its
 * hexagonal envelope, while all tracks share exact 0.0px cycle-edge alignment.
 */
function computeUniformCycleWidth(waves, baseFontSize = 16, opts = {}) {
  const minCycleW = isFinNum(opts.minCycleW) && opts.minCycleW > 0 ? opts.minCycleW : 68;
  const defaultCycleW = isFinNum(opts.defaultCycleW) && opts.defaultCycleW > 0 ? opts.defaultCycleW : DEFAULT_WAVE_CYCLE_W;
  const targetTrackW = isFinNum(opts.targetTrackW) && opts.targetTrackW > 0 ? opts.targetTrackW : 0;

  let needCycleW = defaultCycleW;
  let maxCycles = 0;

  for (const e of arr(waves)) {
    if (!e || e.type !== 'wave') continue;
    if (isFinNum(e.cycleW) && e.cycleW > 0 && opts.respectExisting !== false) {
      needCycleW = Math.max(needCycleW, e.cycleW);
    }
    if (typeof e.wave !== 'string' || !e.wave.length) continue;

    const totalCyc = waveTotalCycles(e);
    if (totalCyc > maxCycles) maxCycles = totalCyc;

    const size = isFinNum(e.size) && e.size > 0 ? e.size : baseFontSize;
    const segLabelSize = size * 0.84;
    const tokens = parseWaveTokens(e.wave, arr(e.data), e.period, e.phase);
    for (const tok of tokens) {
      if (tok.kind === 'data' && tok.label) {
        const textW = estimateBoldWidth(tok.label, segLabelSize) + 24;
        const perCycle = textW / Math.max(0.25, tok.spanCycles);
        if (perCycle > needCycleW) needCycleW = perCycle;
      }
    }
  }

  if (targetTrackW > 0 && maxCycles > 0) {
    const fitted = clamp(targetTrackW / maxCycles, minCycleW, 185);
    if (fitted > needCycleW) needCycleW = fitted;
  }

  return round1(Math.max(minCycleW, Math.ceil(needCycleW)));
}

/**
 * Whether a top wave track in a wave band should render a cycle ruler (`.wave-tick`) above it.
 */
function shouldShowWaveTicks(topWave, groupWaveCount = 1) {
  if (!topWave || topWave.type !== 'wave') return false;
  if (topWave.ticks === false) return false;
  if (topWave.ticks === true || typeof topWave.ticks === 'string') return true;
  if (typeof topWave.wave === 'string' && topWave.wave.length > 0 && groupWaveCount >= 2) {
    return true;
  }
  return false;
}

/**
 * Format a cycle index `c` (0-based) for `.wave-tick` ruler rendering.
 */
function formatWaveTickLabel(topWave, c) {
  const start = Number.isInteger(topWave?.tickStart) ? topWave.tickStart : 0;
  const num = start + c;
  if (typeof topWave?.ticks === 'string' && topWave.ticks.length > 0) {
    return `${topWave.ticks}${num}`;
  }
  return String(num);
}

/**
 * Map WaveDrom data slot code `'2'..'9'` to theme-agnostic CSS variable reference.
 * - `2`: slot 1 (primary accent / info)
 * - `3`: ok / success (`--_ok`, e.g. valid retry / pass beat)
 * - `4`: slot 2 (amber / backpressure / wait state)
 * - `5`: danger / error (`--_danger`, e.g. `SLVERR` / parity error)
 * - `6`: slot 5 (purple / control)
 * - `7`: slot 6 (cyan / aux)
 * - `8`: slot 3 (emerald / alt)
 * - `9`: neutral (`--_neutral`)
 */
function waveDataSlotVar(slotCode) {
  switch (slotCode) {
    case 2: return 'var(--_c1)';
    case 3: return 'var(--_ok)';
    case 4: return 'var(--_c2)';
    case 5: return 'var(--_danger)';
    case 6: return 'var(--_c5)';
    case 7: return 'var(--_c6)';
    case 8: return 'var(--_c3)';
    case 9: return 'var(--_neutral)';
    default: return null;
  }
}

/**
 * Resolve numeric cycle offset on `waveEl` from an endpoint's `cycle` field
 * (supports numeric `@2`, `@4.5` OR WaveDrom single-letter `nodes` anchor `@a`).
 * Returns finite cycle `>= 0` or `NaN` if unresolvable.
 */
function resolveWaveCycleValue(waveEl, cycleOrNode) {
  if (isFinNum(cycleOrNode) && cycleOrNode >= 0) return cycleOrNode;
  if (typeof cycleOrNode === 'string' && /^[A-Za-z]$/.test(cycleOrNode) && typeof waveEl?.nodes === 'string') {
    const idx = waveEl.nodes.indexOf(cycleOrNode);
    if (idx >= 0) {
      const per = isFinNum(waveEl.period) && waveEl.period > 0 ? waveEl.period : 1;
      const ph = isFinNum(waveEl.phase) ? waveEl.phase : 0;
      const wStr = typeof waveEl.wave === 'string' ? waveEl.wave : '';
      // If `idx` sits on a transition character (`!= '.'`), anchor right on the cycle boundary;
      // if `idx` sits on a continuation `'.'`, anchor at the cycle center `(idx + 0.5)`.
      const ch = wStr[idx];
      const frac = (idx > 0 && ch && ch !== '.') ? 0 : 0.5;
      return Math.max(0, (idx + frac) * per - ph);
    }
  }
  return NaN;
}

/**
 * Inspect `waveEl` at `cycle` to classify local waveform state for smart anchor Y placement.
 * Returns `{ kind: 'high'|'low'|'mid'|'edge'|'envelope'|'clk', hasTextAtMid: boolean }`.
 */
function inspectWaveAtCycle(waveEl, cycle) {
  if (!waveEl || !isFinNum(cycle)) return { kind: 'mid', hasTextAtMid: false };

  if (typeof waveEl.wave === 'string' && waveEl.wave.length > 0) {
    const tokens = parseWaveTokens(waveEl.wave, arr(waveEl.data), waveEl.period, waveEl.phase);
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      const nearStart = Math.abs(cycle - tok.t0) <= 0.14;
      const nearEnd = Math.abs(cycle - tok.t1) <= 0.14;
      if (cycle >= tok.t0 - 1e-6 && cycle <= tok.t1 + 1e-6) {
        if (tok.kind === 'clk') {
          return { kind: 'clk', hasTextAtMid: false };
        }
        if (tok.kind === 'data' || tok.kind === 'x') {
          if ((nearStart && i > 0) || (nearEnd && i < tokens.length - 1)) {
            return { kind: 'edge', hasTextAtMid: false };
          }
          return { kind: 'envelope', hasTextAtMid: Boolean(tok.label) };
        }
        if (tok.kind === 'level') {
          if ((nearStart && i > 0) || (nearEnd && i < tokens.length - 1)) {
            return { kind: 'edge', hasTextAtMid: false };
          }
          return { kind: tok.level, hasTextAtMid: false };
        }
        if (tok.kind === 'z' || tok.kind === 'gap') {
          return { kind: 'mid', hasTextAtMid: false };
        }
      }
    }
  }

  return { kind: 'mid', hasTextAtMid: false };
}

/**
 * Resolve exact `[x, y]` canvas point on a `wave` element for a link endpoint `{ id, side, cycle }`.
 */
function resolveWaveAnchorPoint(waveEl, ep, peerY = null, baseFontSize = 16) {
  if (!waveEl) return [0, 0];
  const box = waveEl._box || {
    x: isFinNum(waveEl.x) ? waveEl.x : 0,
    y: isFinNum(waveEl.y) ? waveEl.y : 0,
    w: isFinNum(waveEl.w) && waveEl.w > 0 ? waveEl.w : 240,
    h: isFinNum(waveEl.h) && waveEl.h > 0 ? waveEl.h : round1(baseFontSize * 2.2),
  };
  const cw = effectiveWaveCycleW(waveEl, baseFontSize);
  const cyc = ep && ep.cycle !== undefined ? resolveWaveCycleValue(waveEl, ep.cycle) : 0;
  const safeCyc = isFinNum(cyc) ? cyc : 0;

  let x;
  if (typeof waveEl.wave === 'string' && waveEl.wave.length > 0) {
    x = box.x + safeCyc * cw;
  } else if (Array.isArray(waveEl.segments) && waveEl.segments.length > 0) {
    const totalCyc = waveTotalCycles(waveEl);
    const totalW = waveEl.segments.reduce((acc, s) => acc + (s && isFinNum(s.w) ? s.w : 0), 0);
    x = totalCyc > 0 ? box.x + (safeCyc / totalCyc) * totalW : box.x + safeCyc * cw;
  } else {
    x = box.x + safeCyc * cw;
  }

  const padY = Math.max(2, box.h * 0.14);
  const yTop = box.y + padY;
  const yBot = box.y + box.h - padY;
  const yMid = box.y + box.h / 2;

  const side = ep?.side || null;
  if (side === 'top') return [round1(x), round1(yTop - 2)];
  if (side === 'bottom') return [round1(x), round1(yBot + 2)];
  if (side === 'mid' || side === 'center') return [round1(x), round1(yMid)];

  const info = inspectWaveAtCycle(waveEl, safeCyc);
  const peerBelow = isFinNum(peerY) ? peerY > yMid + 2 : true;
  const peerAbove = isFinNum(peerY) ? peerY < yMid - 2 : false;

  let y = yMid;
  if (info.kind === 'high') {
    y = peerBelow ? yTop + 1.5 : yTop - 1;
  } else if (info.kind === 'low') {
    y = peerAbove ? yBot - 1.5 : yBot;
  } else if (info.kind === 'envelope' || info.kind === 'clk') {
    // Anchor on outer top/bottom edge of data envelope so arrows NEVER cover centered `.wave-lbl` text
    y = peerAbove ? yTop - 1 : yBot + 1;
    if (isFinNum(peerY)) {
      y = peerY < yMid ? yTop - 1 : yBot + 1;
    }
  } else if (info.kind === 'edge') {
    y = peerAbove ? yMid - 2 : peerBelow ? yMid + 2 : yMid;
  }

  return [round1(x), round1(y)];
}

/**
 * Collect exact bounding boxes of all text rendered inside/around `waves`
 * (`.wave-rail-lbl`, `.wave-tick` ruler band, and `.wave-lbl` bus data strings)
 * so causal S-curves and `.llbl` timing callouts never slice through signal text.
 */
function collectWaveTextBoxes(waves, baseFontSize = 16) {
  const boxes = [];
  for (const wv of arr(waves)) {
    if (!wv || wv.type !== 'wave') continue;
    const x = isFinNum(wv.x) ? wv.x : (wv._box ? wv._box.x : null);
    const y = isFinNum(wv.y) ? wv.y : (wv._box ? wv._box.y : null);
    if (!isFinNum(x) || !isFinNum(y)) continue;
    const h = isFinNum(wv.h) && wv.h > 0 ? wv.h : (wv._box ? wv._box.h : round1(baseFontSize * 2.2));
    const size = isFinNum(wv.size) && wv.size > 0 ? wv.size : baseFontSize;
    const cw = effectiveWaveCycleW(wv, baseFontSize);

    // Left rail label
    if (wv.label) {
      const rSize = isFinNum(wv.size) && wv.size > 0 ? wv.size : baseFontSize * 0.9;
      const lines = String(wv.label).split('\n');
      const lw = Math.max(...lines.map(l => estimateBoldWidth(l, rSize)));
      const lh = lines.length * rSize * 1.3;
      boxes.push({ x: x - 10 - lw, y: y + h / 2 - lh / 2, w: lw, h: lh, kind: 'rail', waveId: wv.id });
    }

    // Top cycle ruler band
    const totalW = typeof wv.wave === 'string' && wv.wave.length > 0
      ? waveTotalCycles(wv) * cw
      : (Array.isArray(wv.segments) ? wv.segments.reduce((s, sg) => s + (sg && isFinNum(sg.w) ? sg.w : 0), 0) : 0);
    if (wv._showTicks || wv.ticks === true || typeof wv.ticks === 'string') {
      boxes.push({ x, y: y - WAVE_TICK_BAND_H, w: Math.max(40, totalW), h: WAVE_TICK_BAND_H - 2, kind: 'ticks', waveId: wv.id });
    }

    // Data beat labels inside wave track
    const segLblSize = size * 0.84;
    if (typeof wv.wave === 'string' && wv.wave.length > 0) {
      const tokens = parseWaveTokens(wv.wave, arr(wv.data), wv.period, wv.phase);
      for (const tok of tokens) {
        if (tok.kind === 'data' && tok.label) {
          const cx = x + (tok.t0 + tok.spanCycles / 2) * cw;
          const lw = estimateBoldWidth(tok.label, segLblSize);
          const lh = segLblSize * 1.25;
          boxes.push({
            x: cx - lw / 2 - 4,
            y: y + h / 2 - lh / 2 - 2,
            w: lw + 8,
            h: lh + 4,
            kind: 'data',
            waveId: wv.id,
          });
        }
      }
    } else if (Array.isArray(wv.segments)) {
      let curX = x;
      for (const seg of wv.segments) {
        if (!seg || !isFinNum(seg.w) || !(seg.w > 0)) continue;
        if (seg.label != null && String(seg.label).trim() !== '') {
          const cx = curX + seg.w / 2;
          const lw = estimateBoldWidth(String(seg.label), segLblSize);
          const lh = segLblSize * 1.25;
          boxes.push({
            x: cx - lw / 2 - 4,
            y: y + h / 2 - lh / 2 - 2,
            w: lw + 8,
            h: lh + 4,
            kind: 'data',
            waveId: wv.id,
          });
        }
        curX += seg.w;
      }
    }
  }
  return boxes;
}

function segIntersectsBox(ax, ay, bx, by, box, pad = 0) {
  const minX = box.x - pad;
  const maxX = box.x + box.w + pad;
  const minY = box.y - pad;
  const maxY = box.y + box.h + pad;
  let t0 = 0;
  let t1 = 1;
  const dx = bx - ax;
  const dy = by - ay;
  const checks = [
    [-dx, ax - minX],
    [dx, maxX - ax],
    [-dy, ay - minY],
    [dy, maxY - ay],
  ];
  for (const [p, q] of checks) {
    if (Math.abs(p) < 1e-9) {
      if (q < 0) return false;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return false;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return false;
        if (r < t1) t1 = r;
      }
    }
  }
  return t0 <= t1;
}

function sampleCubicPoints(p0, c1, c2, p3, steps = 16) {
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    pts.push(evalCubicAt(p0, c1, c2, p3, i / steps));
  }
  return pts;
}

/**
 * Evaluate cubic Bezier `B(t)` at `t` in `[0, 1]`.
 */
function evalCubicAt(p0, c1, c2, p3, t) {
  const u = 1 - t;
  const b0 = u * u * u;
  const b1 = 3 * u * u * t;
  const b2 = 3 * u * t * t;
  const b3 = t * t * t;
  return [
    b0 * p0[0] + b1 * c1[0] + b2 * c2[0] + b3 * p3[0],
    b0 * p0[1] + b1 * c1[1] + b2 * c2[1] + b3 * p3[1],
  ];
}

/**
 * Build smooth WaveDrom-grade timing link geometry (`path` cubic-Bezier S-curve or horizontal `route`)
 * for a link where at least one endpoint is a `type: "wave"` element.
 */
function buildWaveTimingLinkGeometry(linkEl, srcEl, fSpec, tgtEl, tSpec, {
  baseFontSize = 16,
  allWaves = [],
  shapePortFn = null,
} = {}) {
  const srcIsWave = srcEl?.type === 'wave';
  const tgtIsWave = tgtEl?.type === 'wave';
  if (!srcIsWave && !tgtIsWave) return null;

  const srcBox = srcEl._box || {
    x: srcEl.x || 0,
    y: srcEl.y || 0,
    w: srcEl.w || 120,
    h: srcEl.h || round1(baseFontSize * 2.2),
  };
  const tgtBox = tgtEl._box || {
    x: tgtEl.x || 0,
    y: tgtEl.y || 0,
    w: tgtEl.w || 120,
    h: tgtEl.h || round1(baseFontSize * 2.2),
  };

  const srcCenterY = srcBox.y + srcBox.h / 2;
  const tgtCenterY = tgtBox.y + tgtBox.h / 2;

  // Same-track timing link (`w_x@... -> w_x@...`)
  if (srcIsWave && tgtIsWave && srcEl.id === tgtEl.id) {
    const padY = Math.max(2, srcBox.h * 0.14);
    const yTop = srcBox.y + padY;
    const yBot = srcBox.y + srcBox.h - padY;
    const isDimSpan = linkEl.arrow === 'both' || linkEl.style === 'guide';

    // Determine whether this track is closer to the bottom or top of its wave band
    const bandWaves = allWaves.filter(w => w && isFinNum(w.y));
    const maxBandY = bandWaves.length ? Math.max(...bandWaves.map(w => w.y)) : srcBox.y;
    const minBandY = bandWaves.length ? Math.min(...bandWaves.map(w => w.y)) : srcBox.y;
    const preferBottom =
      fSpec?.side === 'bottom' ||
      tSpec?.side === 'bottom' ||
      (fSpec?.side !== 'top' && tSpec?.side !== 'top' && srcBox.y >= (minBandY + maxBandY) / 2);

    const p0 = resolveWaveAnchorPoint(
      srcEl,
      { ...fSpec, side: fSpec?.side || (preferBottom ? 'bottom' : 'top') },
      preferBottom ? yBot + 24 : yTop - 24,
      baseFontSize
    );
    const p3 = resolveWaveAnchorPoint(
      tgtEl,
      { ...tSpec, side: tSpec?.side || (preferBottom ? 'bottom' : 'top') },
      preferBottom ? yBot + 24 : yTop - 24,
      baseFontSize
    );

    if (isDimSpan) {
      const ySpan = round1(preferBottom ? Math.max(p0[1], p3[1]) + 6 : Math.min(p0[1], p3[1]) - 6);
      const route = [[p0[0], ySpan], [p3[0], ySpan]];
      const labelPos = [round1((p0[0] + p3[0]) / 2), round1(preferBottom ? ySpan + 13 : ySpan - 11)];
      return { route, path: null, labelPos };
    }

    // Causal hop arc along same track (e.g. Beat2 SLVERR -> Beat2_Retry)
    const dx = p3[0] - p0[0];
    const sign = preferBottom ? 1 : -1;
    const arch = clamp(Math.abs(dx) * 0.18, 22, 34);
    const c1 = [round1(p0[0] + dx * 0.24), round1(p0[1] + sign * arch)];
    const c2 = [round1(p3[0] - dx * 0.24), round1(p3[1] + sign * arch)];
    const mid = evalCubicAt(p0, c1, c2, p3, 0.5);
    const path = `M ${p0[0]} ${p0[1]} C ${c1[0]} ${c1[1]}, ${c2[0]} ${c2[1]}, ${p3[0]} ${p3[1]}`;
    const labelPos = [round1(mid[0]), round1(mid[1] + sign * 11)];
    return { path, route: null, labelPos };
  }

  // Cross-track (`wave -> wave`) or Hybrid (`node/group <-> wave`)
  let p0;
  let p3;
  if (srcIsWave) {
    p0 = resolveWaveAnchorPoint(srcEl, fSpec, tgtCenterY, baseFontSize);
  } else if (typeof shapePortFn === 'function') {
    const side = fSpec?.side || (tgtCenterY >= srcCenterY ? 'bottom' : 'top');
    const at = isFinNum(fSpec?.at) ? fSpec.at : 0.5;
    p0 = shapePortFn(srcBox, side, at, srcEl.shape, srcEl.orient ? { orient: srcEl.orient } : undefined).map(round1);
  } else {
    p0 = [round1(srcBox.x + srcBox.w / 2), round1(tgtCenterY >= srcCenterY ? srcBox.y + srcBox.h : srcBox.y)];
  }

  if (tgtIsWave) {
    p3 = resolveWaveAnchorPoint(tgtEl, tSpec, srcCenterY, baseFontSize);
  } else if (typeof shapePortFn === 'function') {
    const side = tSpec?.side || (srcCenterY <= tgtCenterY ? 'top' : 'bottom');
    const at = isFinNum(tSpec?.at) ? tSpec.at : 0.5;
    p3 = shapePortFn(tgtBox, side, at, tgtEl.shape, tgtEl.orient ? { orient: tgtEl.orient } : undefined).map(round1);
  } else {
    p3 = [round1(tgtBox.x + tgtBox.w / 2), round1(srcCenterY <= tgtCenterY ? tgtBox.y : tgtBox.y + tgtBox.h)];
  }

  const dx = p3[0] - p0[0];
  const dy = p3[1] - p0[1];
  const dataTextBoxes = collectWaveTextBoxes(allWaves, baseFontSize).filter(b => b.kind === 'data');

  const candidateProfiles = [];
  if (Math.abs(dx) <= 10) {
    const bow = 16;
    candidateProfiles.push(
      {
        c1: [round1(p0[0] + bow), round1(p0[1] + dy * 0.32)],
        c2: [round1(p3[0] + bow), round1(p3[1] - dy * 0.32)],
        pref: 0,
      },
      {
        c1: [round1(p0[0] - bow), round1(p0[1] + dy * 0.32)],
        c2: [round1(p3[0] - bow), round1(p3[1] - dy * 0.32)],
        pref: 4,
      },
      {
        c1: [round1(p0[0] + 34), round1(p0[1] + dy * 0.26)],
        c2: [round1(p3[0] + 34), round1(p3[1] - dy * 0.26)],
        pref: 12,
      }
    );
  } else if (dx > 10) {
    const hLead = clamp(dx * 0.24, 14, 68);
    const hTrail = clamp(dx * 0.46, 18, 92);
    candidateProfiles.push(
      // 0: Classic WaveDrom `~>` S-curve
      {
        c1: [round1(p0[0] + hLead), round1(p0[1] + dy * 0.48)],
        c2: [round1(p3[0] - hTrail), round1(p3[1] - dy * 0.08)],
        pref: 0,
      },
      // 1: Horizontal-first glide then drop (dodges intermediate bus text near source cycle)
      {
        c1: [round1(p0[0] + dx * 0.78), round1(p0[1] + dy * 0.06)],
        c2: [round1(p3[0] - Math.min(28, dx * 0.22)), round1(p3[1] - dy * 0.52)],
        pref: 8,
      },
      // 2: Vertical-first drop then horizontal glide (dodges intermediate bus text near target cycle)
      {
        c1: [round1(p0[0] + Math.min(24, dx * 0.14)), round1(p0[1] + dy * 0.78)],
        c2: [round1(p3[0] - dx * 0.72), round1(p3[1] - dy * 0.04)],
        pref: 10,
      },
      // 3: Wide right bow around crowded intermediate beats
      {
        c1: [round1(Math.max(p0[0], p3[0]) + 28), round1(p0[1] + dy * 0.2)],
        c2: [round1(Math.max(p0[0], p3[0]) + 28), round1(p3[1] - dy * 0.2)],
        pref: 22,
      }
    );
  } else {
    const hSpan = clamp(Math.abs(dx) * 0.36, 18, 84);
    candidateProfiles.push(
      {
        c1: [round1(p0[0] - hSpan), round1(p0[1] + dy * 0.42)],
        c2: [round1(p3[0] + hSpan), round1(p3[1] - dy * 0.14)],
        pref: 0,
      },
      {
        c1: [round1(p0[0] - Math.abs(dx) * 0.76), round1(p0[1] + dy * 0.06)],
        c2: [round1(p3[0] + Math.min(28, Math.abs(dx) * 0.22)), round1(p3[1] - dy * 0.52)],
        pref: 8,
      },
      {
        c1: [round1(Math.min(p0[0], p3[0]) - 28), round1(p0[1] + dy * 0.2)],
        c2: [round1(Math.min(p0[0], p3[0]) - 28), round1(p3[1] - dy * 0.2)],
        pref: 22,
      }
    );
  }

  let bestProf = candidateProfiles[0];
  let bestScore = Infinity;
  for (const prof of candidateProfiles) {
    const pts = sampleCubicPoints(p0, prof.c1, prof.c2, p3, 16);
    let hits = 0;
    for (const tb of dataTextBoxes) {
      for (let i = 0; i < pts.length - 1; i++) {
        if (segIntersectsBox(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], tb, 2)) {
          hits++;
          break;
        }
      }
    }
    const score = hits * 500 + prof.pref;
    if (score < bestScore) {
      bestScore = score;
      bestProf = prof;
      if (hits === 0) break;
    }
  }

  const { c1, c2 } = bestProf;
  const path = `M ${p0[0]} ${p0[1]} C ${c1[0]} ${c1[1]}, ${c2[0]} ${c2[1]}, ${p3[0]} ${p3[1]}`;
  const mid = evalCubicAt(p0, c1, c2, p3, 0.48);
  const labelPos = [round1(mid[0]), round1(mid[1] - 9)];
  return { path, route: null, labelPos };
}
__exports.VALID_WAVE_RE = VALID_WAVE_RE;
__exports.WAVE_ENDPOINT_SIDES = WAVE_ENDPOINT_SIDES;
__exports.WAVE_TICK_BAND_H = WAVE_TICK_BAND_H;
__exports.DEFAULT_WAVE_CYCLE_W = DEFAULT_WAVE_CYCLE_W;
__exports.parseWaveTokens = parseWaveTokens;
__exports.waveTotalCycles = waveTotalCycles;
__exports.effectiveWaveCycleW = effectiveWaveCycleW;
__exports.computeUniformCycleWidth = computeUniformCycleWidth;
__exports.shouldShowWaveTicks = shouldShowWaveTicks;
__exports.formatWaveTickLabel = formatWaveTickLabel;
__exports.waveDataSlotVar = waveDataSlotVar;
__exports.resolveWaveCycleValue = resolveWaveCycleValue;
__exports.inspectWaveAtCycle = inspectWaveAtCycle;
__exports.resolveWaveAnchorPoint = resolveWaveAnchorPoint;
__exports.collectWaveTextBoxes = collectWaveTextBoxes;
__exports.buildWaveTimingLinkGeometry = buildWaveTimingLinkGeometry;
};
__mods["core/validate.mjs"] = function(__exports, __req) {
// Lightweight runtime structural validator used by DgPlayer.check.
// ZERO node:* imports, ZERO elkjs, ZERO DOM globals.
const { arr, BADGE_CORNERS, CAMERA_DEFAULTS, collectSubdiagramMemberIds, GROUP_CONTENT_ALIGNS, GROUP_FILLS, isFinNum, LAYOUT_ENGINES, LINK_ROUTING_MODES, needsLayout, NODE_FILLS, parseEndpoint, parseFlowItem, SCENE_CAMERAS, SCENE_TRAILS, STEP_CAMERA_MODES, TOKEN_TONES, WAVE_SEG_TYPES } = __req("core/model.mjs");
const { resolveWaveCycleValue, VALID_WAVE_RE, WAVE_ENDPOINT_SIDES } = __req("core/wave.mjs");

function validateDiagramRuntime(d, { staticOnly = false } = {}) {
  const errs = [];
  if (!d || typeof d !== 'object' || Array.isArray(d)) return ['数据不是对象'];
  if (
    d.canvas != null &&
    (typeof d.canvas !== 'object' || !isFinNum(d.canvas.w) || !(d.canvas.w > 0) || !isFinNum(d.canvas.h) || !(d.canvas.h > 0))
  ) {
    errs.push('canvas.w / canvas.h 必须为正数');
  }
  if (!Array.isArray(d.elements)) {
    errs.push('elements 必须是数组');
    return errs;
  }
  const ids = {};
  for (const e of d.elements) {
    if (!e || typeof e !== 'object' || !e.id) {
      errs.push('有元素缺少 id');
      continue;
    }
    if (ids[e.id]) errs.push(`重复 id: ${e.id}`);
    ids[e.id] = e;
  }
  const subMemberIds = collectSubdiagramMemberIds(d.elements);
  for (const e of d.elements) {
    if (!e || typeof e !== 'object') continue;
    const etype = e.type || 'node';
    if (etype === 'node') {
      if (e.fill != null && !NODE_FILLS.has(e.fill)) {
        errs.push(`node ${e.id}.fill 无效: ${e.fill}`);
      }
    } else if (etype === 'link') {
      if (e.routing != null && !LINK_ROUTING_MODES.has(e.routing)) {
        errs.push(`link ${e.id}.routing 无效: ${e.routing}`);
      }
      const hasRoute = Array.isArray(e.route) && e.route.length >= 2;
      const hasPath = typeof e.path === 'string' && e.path.trim().length > 0;
      if (e.path != null && !hasPath) {
        errs.push(`link ${e.id}.path 必须是非空 SVG 路径字符串`);
      }
      for (const k of ['from', 'to']) {
        if (e[k] == null && (hasRoute || hasPath)) continue;
        const p = e[k] != null ? parseEndpoint(e[k]) : { id: null };
        const t = p.id ? ids[p.id] : null;
        if (!t) {
          errs.push(`link ${e.id}.${k} 指向不存在的节点: ${e[k]}`);
        } else if (t.type === 'wave') {
          if (p.cycle === undefined) {
            errs.push(`link ${e.id}.${k} 指向波形轨时需指定 @<cycle> 锚点: ${e[k]}`);
          } else {
            const cyc = resolveWaveCycleValue(t, p.cycle);
            if (!isFinNum(cyc) || cyc < 0) {
              errs.push(`link ${e.id}.${k} 波形周期锚点无效: ${e[k]}`);
            }
            if (p.side != null && !WAVE_ENDPOINT_SIDES.has(p.side)) {
              errs.push(`link ${e.id}.${k} 波形侧向修饰无效: ${p.side}`);
            }
          }
        } else if (p.cycle !== undefined || (t.type !== 'node' && t.type !== 'group' && t.type)) {
          errs.push(`link ${e.id}.${k} 指向不存在的节点: ${e[k]}`);
        }
      }
    } else if (etype === 'group') {
      if (Array.isArray(e.contains)) {
        for (const cid of e.contains) {
          if (!ids[cid]) errs.push(`group ${e.id}.contains 引用了不存在的 id: ${cid}`);
        }
      }
      if (e.contour != null && (typeof e.contour !== 'string' || !e.contour.trim())) {
        errs.push(`group ${e.id}.contour 必须是非空字符串`);
      }
      if (e.fill != null && !GROUP_FILLS.has(e.fill)) {
        errs.push(`group ${e.id}.fill 无效: ${e.fill}`);
      }
      if (e.sharp != null && typeof e.sharp !== 'boolean') {
        errs.push(`group ${e.id}.sharp 必须是布尔值`);
      }
      if (e.contentAlign != null && !GROUP_CONTENT_ALIGNS.has(e.contentAlign)) {
        errs.push(`group ${e.id}.contentAlign 无效: ${e.contentAlign}`);
      }
      if (e.layout != null) {
        const eng = typeof e.layout === 'string'
          ? e.layout
          : (e.layout && typeof e.layout === 'object' && !Array.isArray(e.layout) ? (e.layout.engine || 'elk') : null);
        if (!eng || !LAYOUT_ENGINES.has(eng)) {
          errs.push(`group ${e.id}.layout 无效`);
        }
      }
    } else if (etype === 'wave') {
      const autoMode = needsLayout(d) || subMemberIds.has(e.id);
      if (autoMode) {
        if ((e.x != null && !isFinNum(e.x)) || (e.y != null && !isFinNum(e.y))) {
          errs.push(`wave ${e.id} 需要数字坐标 x, y`);
        }
      } else if (!isFinNum(e.x) || !isFinNum(e.y)) {
        errs.push(`wave ${e.id} 需要数字坐标 x, y`);
      }
      if (e.h != null && (!isFinNum(e.h) || !(e.h > 0))) {
        errs.push(`wave ${e.id}.h 必须为正数`);
      }
      if (e.wave != null) {
        if (typeof e.wave !== 'string' || e.wave.length === 0 || !VALID_WAVE_RE.test(e.wave)) {
          errs.push(`wave ${e.id}.wave 必须是非空合法 WaveDrom 字符序列`);
        }
        if (e.data != null && (!Array.isArray(e.data) || e.data.some(v => typeof v !== 'string'))) {
          errs.push(`wave ${e.id}.data 必须是字符串数组`);
        }
        if (e.period != null && (!isFinNum(e.period) || !(e.period > 0))) {
          errs.push(`wave ${e.id}.period 必须为正数`);
        }
        if (e.phase != null && !isFinNum(e.phase)) {
          errs.push(`wave ${e.id}.phase 必须为数字`);
        }
        if (e.cycleW != null && (!isFinNum(e.cycleW) || !(e.cycleW > 0))) {
          errs.push(`wave ${e.id}.cycleW 必须为正数`);
        }
      } else if (!Array.isArray(e.segments) || e.segments.length === 0) {
        errs.push(`wave ${e.id}.segments 必须是非空数组`);
      } else {
        e.segments.forEach((seg, si) => {
          if (!seg || typeof seg !== 'object' || !isFinNum(seg.w) || !(seg.w > 0)) {
            errs.push(`wave ${e.id}.segments[${si}].w 必须为正数`);
          }
          if (seg && seg.type != null && !WAVE_SEG_TYPES.has(seg.type)) {
            errs.push(`wave ${e.id}.segments[${si}].type 无效: ${seg.type}`);
          }
        });
      }
    }
  }
  if (!Array.isArray(d.scenes) || !d.scenes.length) {
    if (!staticOnly) errs.push('scenes 至少要有一个');
    return errs;
  }
  d.scenes.forEach((sc, si) => {
    if (sc && sc.trail != null && !SCENE_TRAILS.has(sc.trail)) {
      errs.push(`scenes[${si}].trail 无效: ${sc.trail}`);
    }
    if (sc && sc.camera != null && !SCENE_CAMERAS.has(sc.camera)) {
      errs.push(`scenes[${si}].camera 无效: ${sc.camera}`);
    }
    (sc.steps || []).forEach((st, i) => {
      const where = `scenes[${si}].steps[${i}]`;
      const flowItems = arr(st.flow).map(parseFlowItem);
      const flowIds = [];
      for (const fi of flowItems) {
        if (!fi.id) {
          errs.push(`${where}.flow 包含无效条目`);
        } else {
          flowIds.push(fi.id);
        }
      }
      const traceItems = arr(st.trace).map(parseFlowItem);
      const traceIds = [];
      for (const ti of traceItems) {
        if (!ti.id) {
          errs.push(`${where}.trace 包含无效条目`);
        } else {
          traceIds.push(ti.id);
        }
      }
      const refs = [
        ...arr(st.focus), ...arr(st.context), ...arr(st.visited), ...arr(st.show), ...arr(st.hide), ...flowIds, ...traceIds,
        ...Object.keys(st.set || {}), ...Object.keys(st.mark || {}), ...arr(st.notes).map(n => n && n.at),
      ];
      if (st.pulse != null) {
        if (typeof st.pulse !== 'string' && !Array.isArray(st.pulse)) {
          errs.push(`${where}.pulse 必须是元素 id 字符串或数组`);
        } else {
          for (const pid of arr(st.pulse)) {
            if (typeof pid !== 'string' || !pid) {
              errs.push(`${where}.pulse 包含无效元素 id`);
            } else {
              refs.push(pid);
            }
          }
        }
      }
      if (st.camera != null) {
        const cam = st.camera;
        if (typeof cam === 'string') {
          if (!STEP_CAMERA_MODES.has(cam)) {
            errs.push(`${where}.camera 无效: ${cam}`);
          }
        } else if (cam && typeof cam === 'object' && !Array.isArray(cam)) {
          if (cam.target != null) {
            if (typeof cam.target !== 'string' && !Array.isArray(cam.target)) {
              errs.push(`${where}.camera.target 必须是元素 id 字符串或数组`);
            } else {
              const tList = arr(cam.target);
              if (Array.isArray(cam.target) && !tList.length) {
                errs.push(`${where}.camera.target 不能为空数组`);
              }
              for (const tid of tList) {
                if (typeof tid !== 'string' || !tid) {
                  errs.push(`${where}.camera.target 包含无效元素 id`);
                } else {
                  refs.push(tid);
                }
              }
            }
          }
          if (cam.pad != null && (!isFinNum(cam.pad) || !(cam.pad > 0))) {
            errs.push(`${where}.camera.pad 必须为正数`);
          }
          if (cam.maxZoom != null && (!isFinNum(cam.maxZoom) || cam.maxZoom < CAMERA_DEFAULTS.minZoom || cam.maxZoom > CAMERA_DEFAULTS.maxZoomLimit)) {
            errs.push(`${where}.camera.maxZoom 必须是 1..4 之间的数字`);
          }
          if (cam.zoom != null && (!isFinNum(cam.zoom) || cam.zoom < CAMERA_DEFAULTS.minZoom || cam.zoom > CAMERA_DEFAULTS.maxZoomLimit)) {
            errs.push(`${where}.camera.zoom 必须是 1..4 之间的数字`);
          }
          if (cam.dur != null && (!isFinNum(cam.dur) || cam.dur < 0 || cam.dur > CAMERA_DEFAULTS.maxDur)) {
            errs.push(`${where}.camera.dur 必须是 0..2000 之间的数字`);
          }
        } else {
          errs.push(`${where}.camera 必须是 "fit"|"focus" 或对象`);
        }
      }
      arr(st.regions).forEach((reg, ri) => {
        if (!reg || typeof reg !== 'object' || Array.isArray(reg)) {
          errs.push(`${where}.regions[${ri}] 必须是对象`);
          return;
        }
        const ofIds = arr(reg.of);
        if (!ofIds.length) {
          errs.push(`${where}.regions[${ri}].of 不能为空`);
        } else {
          refs.push(...ofIds);
        }
        if (reg.tone != null && !TOKEN_TONES.has(reg.tone)) {
          errs.push(`${where}.regions[${ri}].tone 无效: ${reg.tone}`);
        }
        if (reg.pad != null && (!isFinNum(reg.pad) || reg.pad < 0)) {
          errs.push(`${where}.regions[${ri}].pad 必须是非负数`);
        }
        if (reg.dashed != null && typeof reg.dashed !== 'boolean') {
          errs.push(`${where}.regions[${ri}].dashed 必须是布尔值`);
        }
        if (reg.t0 != null && (!isFinNum(reg.t0) || reg.t0 < 0 || reg.t0 > 1)) {
          errs.push(`${where}.regions[${ri}].t0 必须是 0..1 之间的数字`);
        }
        if (reg.t1 != null && (!isFinNum(reg.t1) || reg.t1 < 0 || reg.t1 > 1)) {
          errs.push(`${where}.regions[${ri}].t1 必须是 0..1 之间的数字`);
        }
      });
      arr(st.badges).forEach((b, bi) => {
        if (!b || typeof b !== 'object' || Array.isArray(b)) {
          errs.push(`${where}.badges[${bi}] 必须是对象`);
          return;
        }
        if (!b.at) {
          errs.push(`${where}.badges[${bi}].at 不能为空`);
        } else {
          refs.push(b.at);
        }
        if (b.corner != null && !BADGE_CORNERS.has(b.corner)) {
          errs.push(`${where}.badges[${bi}].corner 无效: ${b.corner}`);
        }
        if (b.tone != null && !TOKEN_TONES.has(b.tone)) {
          errs.push(`${where}.badges[${bi}].tone 无效: ${b.tone}`);
        }
      });
      const toks = arr(st.tokens);
      toks.forEach((t, ti) => {
        if (!t) return;
        const via = arr(t.via || t.on);
        refs.push(...via);
        for (const vid of via) {
          if (ids[vid] && ids[vid].type !== 'link') {
            errs.push(`${where}.tokens.via 只能是 link: ${vid}`);
          }
        }
        if (t.from) refs.push(t.from);
        if (t.tone != null && !TOKEN_TONES.has(t.tone)) {
          errs.push(`${where}.tokens[${ti}].tone 无效: ${t.tone}`);
        }
        if (t.once != null && typeof t.once !== 'boolean') {
          errs.push(`${where}.tokens[${ti}].once 必须是布尔值`);
        }
        if (t.repeat != null && (!Number.isInteger(t.repeat) || t.repeat < 1)) {
          errs.push(`${where}.tokens[${ti}].repeat 必须是正整数`);
        }
        if (t.after != null) {
          if (!Number.isInteger(t.after) || t.after < 0 || t.after >= toks.length || t.after === ti) {
            errs.push(`${where}.tokens[${ti}].after 索引无效: ${t.after}`);
          }
        }
      });
      // Detect cycles in token `after` dependencies
      const state = new Array(toks.length).fill(0);
      const hasAfterCycle = idx => {
        if (state[idx] === 1) return true;
        if (state[idx] === 2) return false;
        state[idx] = 1;
        const t = toks[idx];
        const next = t && Number.isInteger(t.after) && t.after >= 0 && t.after < toks.length && t.after !== idx
          ? t.after
          : -1;
        if (next >= 0 && hasAfterCycle(next)) return true;
        state[idx] = 2;
        return false;
      };
      for (let ti = 0; ti < toks.length; ti++) {
        if (state[ti] === 0 && hasAfterCycle(ti)) {
          errs.push(`${where}.tokens 存在循环 after 依赖`);
          break;
        }
      }
      for (const r of refs) if (!ids[r]) errs.push(`${where} 引用了不存在的 id: ${r}`);
      for (const r of flowIds) if (ids[r] && ids[r].type !== 'link') errs.push(`${where}.flow 只能是 link: ${r}`);
      for (const r of traceIds) if (ids[r] && ids[r].type !== 'link') errs.push(`${where}.trace 只能是 link: ${r}`);
    });
  });
  return errs;
}
__exports.validateDiagramRuntime = validateDiagramRuntime;
};
__mods["player/styles.mjs"] = function(__exports, __req) {
// Shadow DOM stylesheet for <dg-player>. Pure CSS string with --dg-* theme contract.

const PLAYER_STYLES = `
:host{
  --_font: var(--dg-font, system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif);
  --_mono: var(--dg-font-mono, ui-monospace, "Cascadia Mono", Consolas, monospace);
  --_page: var(--dg-page, transparent);
  --_bg: var(--dg-bg, #ffffff);
  --_surface: var(--dg-surface, #ffffff);
  --_surface2: var(--dg-surface-2, #f6f7f9);
  --_border: var(--dg-border, #e4e6ea);
  --_ink: var(--dg-ink, #15181d);
  --_ink2: var(--dg-ink-2, #5b6270);
  --_ink3: var(--dg-ink-3, #9aa1ad);
  --_neutral: var(--dg-neutral, #8a919c);
  --_c1: var(--dg-c1, #3b6fd8);
  --_c2: var(--dg-c2, #e07b2a);
  --_c3: var(--dg-c3, #5aa83c);
  --_c4: var(--dg-c4, #d4473f);
  --_c5: var(--dg-c5, #8a5cd0);
  --_c6: var(--dg-c6, #2f7d73);
  --_accent: var(--dg-accent, #2563eb);
  --_danger: var(--dg-danger, #dc2626);
  --_ok: var(--dg-ok, #16a34a);
  --_on-solid: var(--dg-on-solid, #ffffff);
  --_fm: var(--dg-fill-mix, 14%);
  --_sm: var(--dg-stroke-mix, 70%);
  --_chip-mix: var(--dg-chip-mix, 45%);
  --_dim: var(--dg-dim, 0.22);
  --_visited: var(--dg-visited, 0.56);
  --_radius: var(--dg-radius, 6px);
  --_sw: var(--dg-stroke-w, 1.6);
  --_lw: var(--dg-link-w, 3.5);
  --_fw: var(--dg-focus-w, 3.5);
  --_focus-fx: var(--dg-focus-shadow, none);
  --_label-weight: var(--dg-label-weight, 600);
  --_dur: var(--dg-dur, 320ms);
  --_ease: var(--dg-ease, cubic-bezier(.22,1,.36,1));
  --_token-bg: var(--dg-token-bg, var(--_accent));
  --_token-ink: var(--dg-token-ink, #ffffff);
  --_note-bg: var(--dg-note-bg, var(--_bg));
  --_note-ink: var(--dg-note-ink, var(--_ink));
  --_group: var(--dg-group-stroke, var(--_ink2));
  --_maxh: var(--dg-max-h, 72vh);
  display:block; font-family:var(--_font); color:var(--_ink); outline:none;
}
:host(:focus-visible) .wrap{ box-shadow:0 0 0 2px var(--_accent); }
*{ box-sizing:border-box; }
.wrap{ background:var(--_surface); border:1px solid var(--_border); border-radius:calc(var(--_radius) * 1.6); overflow:hidden; }
.head{ display:flex; align-items:center; justify-content:space-between; gap:12px; padding:10px 16px; border-bottom:1px solid var(--_border); flex-wrap:wrap; }
.ttl{ display:flex; align-items:baseline; gap:10px; flex-wrap:wrap; min-width:0; }
.title{ font-size:14px; font-weight:600; }
.src{ font-size:12px; color:var(--_ink3); }
.tools{ display:flex; align-items:center; gap:8px; }
.seg{ display:inline-flex; gap:2px; padding:2px; border-radius:7px; background:var(--_surface2); }
.seg:empty{ display:none; }
.seg button{ border:0; background:transparent; color:var(--_ink2); padding:4px 10px; border-radius:5px; font-size:12px; }
.seg button.on{ background:var(--_surface); color:var(--_ink); font-weight:600; box-shadow:0 1px 2px rgba(0,0,0,.12); }
.zoom-ctl{ display:inline-flex; align-items:center; gap:2px; padding:2px; border-radius:7px; background:var(--_surface2); }
.zoom-ctl button{ border:0; background:transparent; color:var(--_ink2); padding:3px 7px; border-radius:5px; font-size:12px; min-width:24px; line-height:1.2; }
.zoom-ctl button:hover:not(:disabled){ background:var(--_surface); color:var(--_ink); }
.zoom-ctl .z-reset{ min-width:44px; font-family:var(--_mono); font-size:11px; font-variant-numeric:tabular-nums; }
.stage.is-zoomed{ overflow:hidden; }
.stage.is-zoomed svg.dg{ overflow:hidden; cursor:grab; touch-action:none; }
.stage.is-zoomed.is-panning svg.dg{ cursor:grabbing; }
.summary{ padding:7px 16px; font-size:13px; color:var(--_ink2); background:var(--_surface2); border-bottom:1px solid var(--_border); }
.summary b{ color:var(--_ink); font-weight:600; }
.legend{ display:flex; flex-wrap:wrap; gap:6px 16px; padding:6px 16px; font-size:12px; color:var(--_ink2); border-bottom:1px solid var(--_border); }
.legend span{ display:inline-flex; align-items:center; gap:6px; }
.legend i{ display:inline-block; width:18px; height:4px; border-radius:2px; background:var(--k); }
.legend i.box{ width:12px; height:12px; border-radius:3px; background:color-mix(in srgb, var(--k) 35%, var(--_bg)); border:1.5px solid var(--k); }
.stage{ position:relative; background:var(--_bg); padding:10px; }
svg.dg{ display:block; width:100%; height:auto; max-height:var(--_maxh); margin:0 auto; user-select:none; overflow:visible; }
svg.dg.is-tall{ max-height:var(--dg-tall-max-h, 88vh); }
.cap{ padding:10px 16px 6px; border-top:1px solid var(--_border); min-height:84px; }
.cap-head{ display:flex; align-items:baseline; gap:10px; flex-wrap:wrap; }
.idx{ font:600 12px var(--_mono); color:var(--_ink3); font-variant-numeric:tabular-nums; }
.ctitle{ font-size:15px; font-weight:600; }
.tag{ font-size:11px; color:var(--_ink2); border:1px solid var(--_border); border-radius:99px; padding:0 8px; }
.say{ font-size:14px; line-height:1.65; margin-top:3px; }
.say strong{ color:var(--_accent); font-weight:600; }
.say code, .ref code{ font-family:var(--_mono); font-size:.92em; background:var(--_surface2); padding:0 4px; border-radius:4px; }
.ref{ font-size:12px; color:var(--_ink3); margin-top:4px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.ctl{ display:flex; align-items:center; gap:8px; padding:8px 16px 12px; flex-wrap:wrap; }
button{ font:inherit; font-size:13px; padding:5px 12px; border-radius:6px; border:1px solid var(--_border); background:var(--_surface); color:var(--_ink); cursor:pointer; }
button:hover:not(:disabled){ border-color:var(--_ink3); }
button:disabled{ opacity:.35; cursor:default; }
button.primary{ background:var(--_ink); color:var(--_surface); border-color:var(--_ink); font-weight:600; min-width:64px; }
.dots{ display:flex; align-items:center; gap:clamp(2px, 0.5vw, 5px); flex:1 1 120px; justify-content:center; min-width:0; overflow:hidden; }
.dots button{ flex:0 1 22px; min-width:6px; width:auto; height:6px; padding:0; border:0; border-radius:3px; background:var(--_border); }
.dots button.done{ background:var(--_ink3); }
.dots button.on{ background:var(--_accent); }
.hint{ font-size:11px; color:var(--_ink3); }
:host([chrome=none]) .head, :host([chrome=none]) .summary, :host([chrome=none]) .legend,
:host([chrome=none]) .cap, :host([chrome=none]) .ctl{ display:none; }
:host([chrome=none]) .wrap{ border:0; border-radius:0; }
:host([chrome=none]) .stage{ padding:0; }
:host([chrome=minimal]) .head, :host([chrome=minimal]) .summary, :host([chrome=minimal]) .legend, :host([chrome=minimal]) .hint{ display:none; }
:host([chrome=static]) .cap, :host([chrome=static]) .ctl{ display:none; }

.tip{ position:absolute; z-index:5; max-width:280px; padding:7px 10px; border-radius:6px; background:var(--_ink); color:var(--_surface);
  font-size:12px; line-height:1.45; pointer-events:none; opacity:0; transform:translateY(3px); transition:opacity .14s, transform .14s; }
.tip.show{ opacity:1; transform:none; }
.tip b{ display:block; font-weight:600; }
.orig{ position:absolute; inset:0; z-index:8; display:none; align-items:center; justify-content:center; padding:10px; background:rgba(0,0,0,.6); }
.orig.show{ display:flex; }
.orig img{ max-width:100%; max-height:100%; object-fit:contain; background:#fff; border-radius:4px; }
.err{ margin:10px; padding:10px 14px; border:1.5px solid var(--_danger); border-radius:6px; color:var(--_danger); font:12px/1.6 var(--_mono); white-space:pre-wrap; }

/* ---------- diagram ---------- */
.el{ transition:opacity var(--_dur) var(--_ease); }
.el.is-dim{ opacity:var(--_dim); }
.el.is-visited{ opacity:var(--_visited); }
.el.is-hidden{ opacity:0; pointer-events:none; }
.el.is-pulse{ animation:dgpulse var(--dg-pulse-dur, 680ms) var(--_ease) 1; }
.node.is-pulse .shape, .group.is-pulse .frame{ animation:dgpulse-stroke var(--dg-pulse-dur, 680ms) var(--_ease) 1; }
.link.is-pulse .wire:not(.lane){ animation:dgpulse-wire var(--dg-pulse-dur, 680ms) var(--_ease) 1; }
.el[data-tip]{ cursor:help; }
text{ font-family:var(--_font); }

.node .shape{ fill:color-mix(in srgb, var(--k) var(--_fm), var(--_bg)); stroke:color-mix(in srgb, var(--k) var(--_sm), var(--_ink));
  stroke-width:var(--_sw); transition:stroke var(--_dur), stroke-width var(--_dur), fill var(--_dur); }
.node rect.shape{ rx:var(--_radius); }
.node.s-round rect.shape{ rx:calc(var(--_radius) * 3); }
.node.s-chip .shape{ fill:color-mix(in srgb, var(--k) var(--_chip-mix), var(--_bg)); }
.node .solid{ fill:var(--k); rx:calc(var(--_radius) * .6); }
.node.s-tag .shape{ fill:var(--_surface2); stroke:none; }
.node .stack-card{ fill:color-mix(in srgb, var(--k) calc(var(--_fm) * .75), var(--_bg));
  stroke:color-mix(in srgb, var(--k) var(--_sm), var(--_ink)); stroke-width:calc(var(--_sw) * .85);
  transition:stroke var(--_dur), fill var(--_dur); }
.node rect.stack-card{ rx:var(--_radius); }
.node.s-round rect.stack-card{ rx:calc(var(--_radius) * 3); }
.node .inner-ring{ fill:none; stroke:color-mix(in srgb, var(--k) var(--_sm), var(--_ink));
  stroke-width:calc(var(--_sw) * .85); pointer-events:none; transition:stroke var(--_dur); }
.node rect.inner-ring{ rx:max(0px, calc(var(--_radius) - 2px)); }
.node.s-round rect.inner-ring{ rx:max(0px, calc(var(--_radius) * 3 - 4px)); }
.node.is-sharp rect.shape, .node.is-sharp .solid, .node.is-sharp rect.inner-ring, .node.is-sharp rect.stack-card{ rx:0; }
.node.f-surface .shape{ fill:var(--_bg); }
.node.f-solid .shape{ fill:var(--k); stroke:var(--k); }
.node.f-solid .lbl{ fill:var(--_on-solid); }
.node.f-solid .lbl .sub{ fill:var(--_on-solid); fill-opacity:.86; }
.node.s-bar .shape{ fill:var(--_ink); stroke:none; rx:0; ry:0; }
.node.s-bar.has-kind .shape{ fill:var(--k); }
.node.s-bar .lbl{ fill:var(--_ink); font-weight:700; }
.node.s-bar.is-focus .shape{ fill:var(--_accent); stroke:none; filter:var(--_focus-fx); }
.node.s-bar.is-focus .lbl{ fill:var(--_accent); }
.node.is-dashed .shape, .node.is-dashed .cyl-cap, .node.is-dashed .stack-card{ stroke-dasharray:6 4; }
.node.is-dashed .inner-ring{ stroke-dasharray:5 3; }
.node .cyl-cap{ fill:color-mix(in srgb, var(--k) calc(var(--_fm) * 1.55), var(--_bg));
  stroke:color-mix(in srgb, var(--k) var(--_sm), var(--_ink)); stroke-width:var(--_sw); pointer-events:none;
  transition:stroke var(--_dur), stroke-width var(--_dur), fill var(--_dur); }
.node .xor-cross{ fill:none; stroke:color-mix(in srgb, var(--k) var(--_sm), var(--_ink));
  stroke-width:var(--_sw); stroke-linecap:round; pointer-events:none; transition:stroke var(--_dur), stroke-width var(--_dur); }
.node .shape.dot-fill{ fill:var(--k); stroke:var(--k); }
.node .shape.brace-path{ fill:none; stroke:var(--k); stroke-width:calc(var(--_sw) * 1.15); stroke-linecap:round; stroke-linejoin:round; }
.node .lbl{ fill:var(--_ink); font-weight:var(--_label-weight); }
.node .lbl.on-solid{ fill:var(--_on-solid); }
.node .sub{ fill:var(--_ink2); font-weight:400; }
.node .lbl.on-solid .sub{ fill:var(--_on-solid); fill-opacity:.86; }
.node .xmark{ stroke:var(--_danger); stroke-width:calc(var(--_fw) * 1.2); stroke-linecap:round; opacity:0; transition:opacity var(--_dur); }
.node.is-changed .shape{ fill:color-mix(in srgb, var(--_accent) 22%, var(--_bg)); stroke:var(--_accent); stroke-width:calc(var(--_sw) * 1.6); }
.node.is-changed .cyl-cap, .node.is-changed .xor-cross{ stroke:var(--_accent); }
.node.is-changed .inner-ring{ stroke:var(--_accent); }
.node.is-changed .lbl:not(.on-solid){ fill:var(--_accent); font-weight:700; }
.el.is-changed .label{ fill:var(--_accent); font-weight:700; }
.node.is-focus .shape{ stroke:var(--_accent); stroke-width:var(--_fw); filter:var(--_focus-fx); }
.node.is-focus .cyl-cap, .node.is-focus .xor-cross{ stroke:var(--_accent); stroke-width:var(--_fw); }
.node.is-focus .inner-ring{ stroke:var(--_accent); }
.node.is-focus .stack-card{ stroke:color-mix(in srgb, var(--_accent) 70%, var(--_bg)); }
.node.is-focus .shape.dot-fill{ fill:var(--_accent); stroke:var(--_accent); filter:var(--_focus-fx); }
.node.is-focus .shape.brace-path{ stroke:var(--_accent); stroke-width:var(--_fw); filter:var(--_focus-fx); }
.node.s-tag.is-focus .shape{ stroke:var(--_accent); }

.group .frame{ fill:transparent; stroke:var(--_group); stroke-width:var(--_sw); stroke-dasharray:7 5; stroke-linejoin:round; rx:var(--_radius); transition:stroke var(--_dur), fill var(--_dur); }
.group.has-kind .frame{ stroke:var(--k); }
.group.is-sharp .frame{ rx:0; ry:0; }
.group.b-solid .frame{ stroke-dasharray:none; }
.group.b-none .frame{ stroke:none; stroke-dasharray:none; fill:transparent; rx:2px; }
.group.f-tint .frame{ fill:color-mix(in srgb, var(--k) 10%, transparent); }
.group.f-surface .frame{ fill:var(--_bg); }
.group.f-solid .frame{ fill:var(--k); stroke:var(--k); }
.group .glbl{ fill:var(--_ink2); }
.group .glbl.on-solid{ fill:var(--_on-solid); font-weight:600; }
.group.is-focus .frame{ stroke:var(--_accent); stroke-width:var(--_fw); fill:color-mix(in srgb, var(--_accent) 6%, transparent); }
.group.f-tint.is-focus .frame{ fill:color-mix(in srgb, var(--k) 14%, transparent); }
.group.f-surface.is-focus .frame{ fill:var(--_bg); }
.group.f-solid.is-focus .frame{ fill:var(--k); stroke:var(--_accent); }
.group.is-focus .glbl{ fill:var(--_accent); font-weight:600; }
.group.is-focus .glbl.on-solid{ fill:var(--_on-solid); font-weight:700; }

.L-wave-grid .wave-grid{ stroke:color-mix(in srgb, var(--_ink3) 34%, transparent); stroke-width:1; stroke-dasharray:3 3; pointer-events:none; }
.L-wave-grid .wave-tick{ fill:var(--_ink3); font-family:var(--dg-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace); font-weight:500; font-variant-numeric:tabular-nums; pointer-events:none; }

.wave .wave-stroke{ fill:none; stroke:var(--k); stroke-width:calc(var(--_sw) * 1.25); stroke-linecap:round; stroke-linejoin:round; transition:stroke var(--_dur), stroke-width var(--_dur); }
.wave .wave-stroke.wave-z{ stroke:var(--_ink3); stroke-dasharray:4 3; stroke-width:calc(var(--_sw) * 1.05); }
.wave .wave-clk{ fill:none; stroke:var(--k); stroke-width:calc(var(--_sw) * 1.25); stroke-linecap:round; stroke-linejoin:round; transition:stroke var(--_dur), stroke-width var(--_dur); }
.wave .wave-clk.is-hi{ stroke-width:calc(var(--_sw) * 1.5); }
.wave .wave-edge-arr{ fill:var(--k); stroke:none; pointer-events:none; transition:fill var(--_dur); }
.wave .wave-hi-fill{ fill:color-mix(in srgb, var(--k) calc(var(--_fm) * .58), transparent); stroke:none; pointer-events:none; }
.wave .wave-data{ fill:color-mix(in srgb, var(--k) var(--_fm), var(--_bg)); stroke:var(--k); stroke-width:calc(var(--_sw) * 1.15); stroke-linejoin:round; transition:stroke var(--_dur), fill var(--_dur), stroke-width var(--_dur); }
.wave .wave-data.is-hi{ fill:color-mix(in srgb, var(--k) calc(var(--_fm) * 2.2), var(--_bg)); stroke-width:calc(var(--_sw) * 1.45); }
.wave .wave-hi{ fill:color-mix(in srgb, var(--k) calc(var(--_fm) * 1.6), transparent); stroke:none; }
.wave .wave-x{ fill:color-mix(in srgb, var(--_neutral) 14%, var(--_bg)); stroke:var(--k); stroke-width:calc(var(--_sw) * 1.1); stroke-linejoin:round; }
.wave .wave-hatch{ fill:none; stroke:color-mix(in srgb, var(--k) 45%, var(--_ink3)); stroke-width:1; }
.wave .wave-gap{ fill:none; stroke:var(--_ink2); stroke-width:calc(var(--_sw) * 1.15); stroke-linecap:round; }
.wave .wave-rail-lbl{ fill:var(--_ink); font-weight:var(--_label-weight); }
.wave .wave-lbl{ fill:var(--_ink); font-weight:600; paint-order:stroke; stroke:var(--_bg); stroke-width:3px; stroke-linejoin:round; }
.wave.is-focus .wave-stroke, .wave.is-focus .wave-data, .wave.is-focus .wave-clk, .wave.is-focus .wave-x{ stroke:var(--_accent); stroke-width:calc(var(--_fw) * .85); filter:var(--_focus-fx); }
.wave.is-focus .wave-edge-arr{ fill:var(--_accent); }
.wave.is-focus .wave-rail-lbl{ fill:var(--_accent); }

.link .wire{ fill:none; stroke:var(--k); stroke-width:var(--_lw); stroke-linecap:round; stroke-linejoin:round; transition:stroke-width var(--_dur), stroke var(--_dur), fill var(--_dur); }
.link .wire.lane{ stroke-width:calc(var(--_lw) * .5); stroke-linecap:butt; }
.link .wire.guide{ stroke-width:var(--_sw); }
.link .wire.block{ fill:color-mix(in srgb, var(--k) var(--_fm), var(--_bg)); stroke:var(--k); stroke-width:var(--_sw); stroke-linejoin:round; }
.link .wire.dashed{ stroke-dasharray:8 6; }
.link .wire.guide.dashed{ stroke-dasharray:7 5; }
.link .arrow{ fill:var(--k); }
.link .hit{ fill:none; stroke:transparent; stroke-width:18; }
.link .flow{ fill:none; stroke:var(--dg-flow, var(--_bg)); stroke-width:calc(var(--_lw) * .55); stroke-dasharray:6 14; stroke-linecap:round; opacity:0; }
.link.s-guide .flow{ stroke-width:calc(var(--_sw) * .7); }
.link.s-block .flow{ stroke:var(--k); }
.link.is-flow .flow{ opacity:.9; animation:dgflow .8s linear infinite; }
.link.is-flow.is-flow-rev .flow{ animation-name:dgflow-rev; }
.link .trace{ fill:none; stroke:var(--_accent); stroke-width:calc(var(--_lw) * 1.45); stroke-linecap:round; stroke-linejoin:round; opacity:0; pointer-events:none; }
.link.s-guide .trace{ stroke-width:calc(var(--_sw) * 1.75); }
.link.is-trace .trace{ opacity:1; stroke-dasharray:var(--_tl, 400); stroke-dashoffset:0; animation:dgtrace var(--dg-trace-dur, 650ms) var(--_ease) both; }
.link.is-trace.is-trace-rev .trace{ animation-name:dgtrace-rev; }
.link.is-focus .wire:not(.lane):not(.guide):not(.block){ stroke-width:calc(var(--_lw) * 1.7); filter:var(--_focus-fx); }
.link.is-focus .wire.guide{ stroke-width:calc(var(--_sw) * 1.8); filter:var(--_focus-fx); }
.link.is-focus .wire.block{ stroke:var(--_accent); stroke-width:calc(var(--_fw) * .85); fill:color-mix(in srgb, var(--_accent) 18%, var(--_bg)); filter:var(--_focus-fx); }
.link.is-focus .arrow{ filter:var(--_focus-fx); }
.link.is-focus.is-flow .flow{ stroke-width:calc(var(--_lw) * .8); }
.link.s-guide.is-focus.is-flow .flow{ stroke-width:calc(var(--_sw) * .9); }
.link .llbl-bg{ fill:var(--_bg); stroke:color-mix(in srgb, var(--k) 22%, transparent); stroke-width:.8; }
.llbl, .label{ fill:var(--_ink2); paint-order:stroke; stroke:var(--_bg); stroke-width:4px; stroke-linejoin:round; }
.label.strong{ fill:var(--_ink); font-weight:600; }

.el.m-danger .shape, .el.m-danger .frame, .el.m-danger .cyl-cap, .el.m-danger .xor-cross{ stroke:var(--_danger); stroke-width:var(--_fw); }
.el.m-danger .inner-ring{ stroke:var(--_danger); }
.el.m-danger .shape.dot-fill{ fill:var(--_danger); stroke:var(--_danger); }
.el.m-danger .wire{ stroke:var(--_danger); }
.el.m-danger .trace{ stroke:var(--_danger); }
.el.m-danger .wire.block{ fill:color-mix(in srgb, var(--_danger) 16%, var(--_bg)); }
.el.m-danger .arrow{ fill:var(--_danger); }
.el.m-danger.wave .wave-stroke, .el.m-danger.wave .wave-data, .el.m-danger.wave .wave-clk, .el.m-danger.wave .wave-x{ stroke:var(--_danger); }
.el.m-ok .shape, .el.m-ok .frame, .el.m-ok .cyl-cap, .el.m-ok .xor-cross{ stroke:var(--_ok); stroke-width:var(--_fw); }
.el.m-ok .inner-ring{ stroke:var(--_ok); }
.el.m-ok .shape.dot-fill{ fill:var(--_ok); stroke:var(--_ok); }
.el.m-ok .wire{ stroke:var(--_ok); }
.el.m-ok .trace{ stroke:var(--_ok); }
.el.m-ok .wire.block{ fill:color-mix(in srgb, var(--_ok) 16%, var(--_bg)); }
.el.m-ok .arrow{ fill:var(--_ok); }
.el.m-ok.wave .wave-stroke, .el.m-ok.wave .wave-data, .el.m-ok.wave .wave-clk, .el.m-ok.wave .wave-x{ stroke:var(--_ok); }
.el.m-off.is-dim{ opacity:calc(var(--_dim) * 1.6); }
.el.m-off:not(.is-dim):not(.is-focus){ opacity:0.82; }
.el.m-off.is-visited:not(.is-focus){ opacity:var(--_visited); }
.el.m-off.is-focus{ opacity:0.92; }
.el.m-off.is-hidden{ opacity:0 !important; }
.el.m-off .shape, .el.m-off .wire, .el.m-off .frame, .el.m-off .wave-stroke{ stroke-dasharray:5 4; }
.el.m-off .xmark{ opacity:1; }

.lbl.chg, .label.chg{ animation:dgchg .5s var(--_ease); }
.note{ animation:dgpop .38s var(--_ease) both; pointer-events:none; }
.note rect{ fill:var(--_note-bg); stroke:var(--_accent); stroke-width:1.8; }
.note text{ fill:var(--_note-ink); font-weight:600; }
.note .lead{ stroke:var(--_accent); stroke-width:1.6; stroke-dasharray:3 3; }
.note.t-danger rect, .note.t-danger .lead{ stroke:var(--_danger); }
.note.t-ok rect, .note.t-ok .lead{ stroke:var(--_ok); }
.token{ pointer-events:none; }
.token rect, .token circle{ fill:var(--_token-bg); stroke:var(--_bg); stroke-width:2; }
.token text{ fill:var(--_token-ink); font-weight:600; }
.token.t-ok rect, .token.t-ok circle{ fill:var(--_ok); }
.token.t-danger rect, .token.t-danger circle{ fill:var(--_danger); }
.token.t-kind rect, .token.t-kind circle{ fill:var(--k); }
.token.t-ok text, .token.t-danger text, .token.t-kind text{ fill:var(--_on-solid); }
.region{ pointer-events:none; animation:dgreg .32s var(--_ease) both; }
.region rect{ fill:color-mix(in srgb, var(--_accent) 11%, transparent); stroke:color-mix(in srgb, var(--_accent) 55%, transparent); stroke-width:calc(var(--_sw) * 1.15); rx:calc(var(--_radius) * 1.2); }
.region.is-dashed rect{ stroke-dasharray:6 4; }
.region.t-ok rect{ fill:color-mix(in srgb, var(--_ok) 12%, transparent); stroke:color-mix(in srgb, var(--_ok) 58%, transparent); }
.region.t-danger rect{ fill:color-mix(in srgb, var(--_danger) 12%, transparent); stroke:color-mix(in srgb, var(--_danger) 60%, transparent); }
.region.t-kind rect{ fill:color-mix(in srgb, var(--k) 13%, transparent); stroke:color-mix(in srgb, var(--k) 60%, transparent); }
.badge{ pointer-events:none; animation:dgpop .32s var(--_ease) both; }
.badge rect{ fill:var(--_token-bg); stroke:var(--_bg); stroke-width:2; }
.badge text{ fill:var(--_token-ink); font-weight:700; }
.badge.t-ok rect{ fill:var(--_ok); }
.badge.t-danger rect{ fill:var(--_danger); }
.badge.t-kind rect{ fill:var(--k); }
.badge.t-ok text, .badge.t-danger text, .badge.t-kind text{ fill:var(--_on-solid); }
@keyframes dgflow{ to{ stroke-dashoffset:-20; } }
@keyframes dgflow-rev{ to{ stroke-dashoffset:20; } }
@keyframes dgtrace{ from{ stroke-dashoffset:var(--_tl, 400); } to{ stroke-dashoffset:0; } }
@keyframes dgtrace-rev{ from{ stroke-dashoffset:calc(var(--_tl, 400) * -1); } to{ stroke-dashoffset:0; } }
@keyframes dgpop{ from{ opacity:0; transform:translateY(6px); } to{ opacity:1; transform:none; } }
@keyframes dgreg{ from{ opacity:0; } to{ opacity:1; } }
@keyframes dgchg{ 0%{ opacity:0; } 100%{ opacity:1; } }
@keyframes dgpulse{
  0%{ opacity:.78; filter:drop-shadow(0 0 0 transparent); }
  38%{ opacity:1; filter:drop-shadow(0 0 9px color-mix(in srgb, var(--_accent) 78%, transparent)); }
  100%{ opacity:1; filter:drop-shadow(0 0 0 transparent); }
}
@keyframes dgpulse-stroke{ 38%{ stroke-width:calc(var(--_fw) * 1.5); } }
@keyframes dgpulse-wire{ 38%{ stroke-width:calc(var(--_lw) * 2.2); } }
@media (prefers-reduced-motion: reduce){
  .el, .node .shape, .link .wire{ transition:none; }
  .link.is-flow .flow, .link.is-flow.is-flow-rev .flow{ animation:none; }
  .link.is-trace .trace, .link.is-trace.is-trace-rev .trace{ animation:none; }
  .el.is-pulse, .node.is-pulse .shape, .group.is-pulse .frame, .link.is-pulse .wire{ animation:none; }
  .note, .region, .badge, .lbl.chg, .label.chg{ animation:none; }
}
:host([still]) *{ transition:none !important; animation:none !important; }`;
__exports.PLAYER_STYLES = PLAYER_STYLES;
};
__mods["core/shapes.mjs"] = function(__exports, __req) {
// Schematic shape vertices, perimeter port/ray anchors, self-loops, and waveform bounding boxes.
// ZERO node:* imports, ZERO elkjs, ZERO DOM globals.
const { clamp, isFinNum, round1 } = __req("core/model.mjs");
const { estimateBoldWidth } = __req("core/text.mjs");
const { effectiveWaveCycleW, WAVE_TICK_BAND_H, waveTotalCycles } = __req("core/wave.mjs");

const lerpPt = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/* ---------- Waveform bounding boxes ---------- */

/**
 * Bounding box of a `type: "wave"` element's waveform track itself.
 * Contract: `(e.x, e.y)` is top-left of the track, `w = sum(seg.w)` (or `cycles * cycleW`),
 * `h = e.h || baseFontSize * 2.2`.
 */
function waveTrackBox(e, baseFontSize = 16) {
  if (!e || !isFinNum(e.x) || !isFinNum(e.y)) return null;
  const h = isFinNum(e.h) && e.h > 0 ? e.h : round1(baseFontSize * 2.2);
  let w = 0;
  if (typeof e.wave === 'string' && e.wave.length > 0) {
    w = waveTotalCycles(e) * effectiveWaveCycleW(e, baseFontSize);
  } else if (Array.isArray(e.segments)) {
    for (const seg of e.segments) {
      if (seg && isFinNum(seg.w) && seg.w > 0) w += seg.w;
    }
  }
  return { x: e.x, y: e.y, w: round1(w), h: round1(h) };
}

/**
 * Bounding box of a `type: "wave"` element's optional left-rail label.
 * Contract: renders to the left of `e.x` (`text-anchor="end"`, offset `-10`, vertically centered).
 */
function waveLabelBox(e, baseFontSize = 16) {
  if (!e || !e.label || !isFinNum(e.x) || !isFinNum(e.y)) return null;
  const track = waveTrackBox(e, baseFontSize);
  if (!track) return null;
  const size = isFinNum(e.size) && e.size > 0 ? e.size : baseFontSize * 0.9;
  const lines = String(e.label).split('\n');
  let lw = 0;
  for (const l of lines) lw = Math.max(lw, estimateBoldWidth(l, size));
  const lh = lines.length > 1
    ? lines.length * size + (lines.length - 1) * size * 0.22 + size * 0.3
    : size * 1.35;
  const lx = track.x - 10 - lw;
  const ly = track.y + track.h / 2 - lh / 2;
  return { x: round1(lx), y: round1(ly), w: round1(lw), h: round1(lh) };
}

/**
 * Full bounding box of a `type: "wave"` element (union of track box, optional left-rail label box,
 * and optional top `.wave-tick` cycle ruler band).
 */
function waveBox(e, baseFontSize = 16) {
  const track = waveTrackBox(e, baseFontSize);
  if (!track) return null;
  const lbl = waveLabelBox(e, baseFontSize);
  const showTicks = Boolean(e._showTicks || e.ticks === true || typeof e.ticks === 'string');
  const tickTopY = showTicks ? track.y - WAVE_TICK_BAND_H : track.y;
  if (!lbl && !showTicks) return track;
  const minX = lbl ? Math.min(track.x, lbl.x) : track.x;
  const minY = lbl ? Math.min(tickTopY, lbl.y) : tickTopY;
  const maxX = lbl ? Math.max(track.x + track.w, lbl.x + lbl.w) : track.x + track.w;
  const maxY = lbl ? Math.max(track.y + track.h, lbl.y + lbl.h) : track.y + track.h;
  return { x: round1(minX), y: round1(minY), w: round1(maxX - minX), h: round1(maxY - minY) };
}

/* ---------- Shape-aware polygon vertices, ports, rays & self-loops ---------- */

/**
 * 6-vertex hexagon perimeter inscribed in `box`.
 * Default horizontal (pointed left & right, taper `min(w * 0.18, h * 0.45)`);
 * vertical (pointed top & bottom) when `opts.orient` is `'up'` or `'down'`.
 */
function hexagonPoints(box, opts = {}) {
  const { x, y, w, h } = box;
  const orient = opts && opts.orient;
  if (orient === 'up' || orient === 'down') {
    const k = Math.min(h * 0.18, w * 0.45);
    return [
      [x + w / 2, y],
      [x + w, y + k],
      [x + w, y + h - k],
      [x + w / 2, y + h],
      [x, y + h - k],
      [x, y + k],
    ];
  }
  const k = Math.min(w * 0.18, h * 0.45);
  return [
    [x, y + h / 2],
    [x + k, y],
    [x + w - k, y],
    [x + w, y + h / 2],
    [x + w - k, y + h],
    [x + k, y + h],
  ];
}

/**
 * 4-vertex trapezoid (`mux`) perimeter inscribed in `box`, ordered `[topLeft, topRight, bottomRight, bottomLeft]`.
 * Narrow face is `0.55` of perpendicular span, wide face is `1.0` (`orient`: `'right'` default, `'left'`, `'down'`, `'up'`).
 */
function muxPoints(box, opts = {}) {
  const { x, y, w, h } = box;
  const orient = (opts && opts.orient) || 'right';
  if (orient === 'left') {
    const ins = h * 0.225;
    return [
      [x, y + ins],
      [x + w, y],
      [x + w, y + h],
      [x, y + h - ins],
    ];
  }
  if (orient === 'down') {
    const ins = w * 0.225;
    return [
      [x, y],
      [x + w, y],
      [x + w - ins, y + h],
      [x + ins, y + h],
    ];
  }
  if (orient === 'up') {
    const ins = w * 0.225;
    return [
      [x + ins, y],
      [x + w - ins, y],
      [x + w, y + h],
      [x, y + h],
    ];
  }
  const ins = h * 0.225;
  return [
    [x, y],
    [x + w, y + ins],
    [x + w, y + h - ins],
    [x, y + h],
  ];
}

function rayConvexPolygonPoint(cx, cy, dx, dy, verts) {
  let bestT = Infinity;
  const n = verts.length;
  for (let i = 0; i < n; i++) {
    const p1 = verts[i];
    const p2 = verts[(i + 1) % n];
    const ex = p2[0] - p1[0];
    const ey = p2[1] - p1[1];
    const denom = dx * ey - dy * ex;
    if (Math.abs(denom) < 1e-9) continue;
    const qx = p1[0] - cx;
    const qy = p1[1] - cy;
    const t = (qx * ey - qy * ex) / denom;
    const u = (qx * dy - qy * dx) / denom;
    if (t >= 0 && u >= -1e-6 && u <= 1 + 1e-6 && t < bestT) {
      bestT = t;
    }
  }
  const k = Math.min(bestT, 1);
  return [cx + dx * k, cy + dy * k];
}

/**
 * Compute an anchor point on a node/group perimeter for a given side, fraction `at`, and `shape`.
 * Pass `{ clamp: true }` (defaults to [0.08, 0.92]) or `{ clamp: [lo, hi] }` for post-routing,
 * and `{ orient: 'right'|'left'|'down'|'up' }` for oriented shapes (`mux`, `hexagon`).
 */
function shapePortPoint(box, side, at = 0.5, shape = 'box', opts = {}) {
  let t = isFinNum(at) ? at : 0.5;
  if (opts && opts.clamp) {
    const [lo, hi] = Array.isArray(opts.clamp) ? opts.clamp : [0.08, 0.92];
    t = clamp(t, lo, hi);
  }
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;

  if (shape === 'pill') {
    const r = Math.min(box.w, box.h) / 2;
    if (side === 'left' || side === 'right') {
      const py = box.y + box.h * t;
      let inset = 0;
      if (py < box.y + r) {
        const dy = (box.y + r) - py;
        inset = r - Math.sqrt(Math.max(0, r * r - dy * dy));
      } else if (py > box.y + box.h - r) {
        const dy = py - (box.y + box.h - r);
        inset = r - Math.sqrt(Math.max(0, r * r - dy * dy));
      }
      return [side === 'left' ? box.x + inset : box.x + box.w - inset, py];
    }
    if (side === 'top' || side === 'bottom') {
      const px = box.x + box.w * t;
      let inset = 0;
      if (px < box.x + r) {
        const dx = (box.x + r) - px;
        inset = r - Math.sqrt(Math.max(0, r * r - dx * dx));
      } else if (px > box.x + box.w - r) {
        const dx = px - (box.x + box.w - r);
        inset = r - Math.sqrt(Math.max(0, r * r - dx * dx));
      }
      return [px, side === 'top' ? box.y + inset : box.y + box.h - inset];
    }
    return [cx, cy];
  }

  if (shape === 'circle' || shape === 'xor' || shape === 'dot') {
    const rx = box.w / 2;
    const ry = box.h / 2;
    const u = clamp(2 * t - 1, -1, 1);
    if (side === 'left' || side === 'right') {
      const dx = rx * Math.sqrt(Math.max(0, 1 - u * u));
      return [cx + (side === 'right' ? dx : -dx), cy + u * ry];
    }
    if (side === 'top' || side === 'bottom') {
      const dy = ry * Math.sqrt(Math.max(0, 1 - u * u));
      return [cx + u * rx, cy + (side === 'bottom' ? dy : -dy)];
    }
    return [cx, cy];
  }

  if (shape === 'diamond') {
    const u = Math.min(1, Math.abs(2 * t - 1));
    if (side === 'left') return [box.x + (box.w / 2) * u, box.y + box.h * t];
    if (side === 'right') return [box.x + box.w - (box.w / 2) * u, box.y + box.h * t];
    if (side === 'top') return [box.x + box.w * t, box.y + (box.h / 2) * u];
    if (side === 'bottom') return [box.x + box.w * t, box.y + box.h - (box.h / 2) * u];
    return [cx, cy];
  }

  if (shape === 'hexagon') {
    const orient = opts && opts.orient;
    if (orient === 'up' || orient === 'down') {
      const k = Math.min(box.h * 0.18, box.w * 0.45);
      const u = Math.min(1, Math.abs(2 * t - 1));
      if (side === 'top') return [box.x + box.w * t, box.y + k * u];
      if (side === 'bottom') return [box.x + box.w * t, box.y + box.h - k * u];
      if (side === 'left' || side === 'right') {
        const py = box.y + box.h * t;
        let inset = 0;
        if (k > 1e-6) {
          if (py < box.y + k) inset = (box.w / 2) * ((box.y + k - py) / k);
          else if (py > box.y + box.h - k) inset = (box.w / 2) * ((py - (box.y + box.h - k)) / k);
        }
        return [side === 'left' ? box.x + inset : box.x + box.w - inset, py];
      }
      return [cx, cy];
    }
    const k = Math.min(box.w * 0.18, box.h * 0.45);
    const u = Math.min(1, Math.abs(2 * t - 1));
    if (side === 'left') return [box.x + k * u, box.y + box.h * t];
    if (side === 'right') return [box.x + box.w - k * u, box.y + box.h * t];
    if (side === 'top' || side === 'bottom') {
      const px = box.x + box.w * t;
      let inset = 0;
      if (k > 1e-6) {
        if (px < box.x + k) inset = (box.h / 2) * ((box.x + k - px) / k);
        else if (px > box.x + box.w - k) inset = (box.h / 2) * ((px - (box.x + box.w - k)) / k);
      }
      return [px, side === 'top' ? box.y + inset : box.y + box.h - inset];
    }
    return [cx, cy];
  }

  if (shape === 'mux') {
    const v = muxPoints(box, opts);
    if (side === 'top') return lerpPt(v[0], v[1], t);
    if (side === 'right') return lerpPt(v[1], v[2], t);
    if (side === 'bottom') return lerpPt(v[3], v[2], t);
    if (side === 'left') return lerpPt(v[0], v[3], t);
    return [cx, cy];
  }

  // box, round, chip, tag, cylinder, brace, bar
  switch (side) {
    case 'top': return [box.x + box.w * t, box.y];
    case 'bottom': return [box.x + box.w * t, box.y + box.h];
    case 'left': return [box.x, box.y + box.h * t];
    case 'right': return [box.x + box.w, box.y + box.h * t];
    default: return [cx, cy];
  }
}

function shapeRayPoint(box, toward, shape = 'box', opts = {}) {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const dx = toward[0] - cx;
  const dy = toward[1] - cy;
  if (!dx && !dy) return [cx, cy];
  const rx = box.w / 2;
  const ry = box.h / 2;

  if (shape === 'circle' || shape === 'xor' || shape === 'dot') {
    const k = 1 / (Math.hypot(dx / rx, dy / ry) || 1);
    const t = Math.min(k, 1);
    return [cx + dx * t, cy + dy * t];
  }
  if (shape === 'diamond') {
    const k = 1 / ((Math.abs(dx) / rx + Math.abs(dy) / ry) || 1);
    const t = Math.min(k, 1);
    return [cx + dx * t, cy + dy * t];
  }
  if (shape === 'hexagon') {
    return rayConvexPolygonPoint(cx, cy, dx, dy, hexagonPoints(box, opts));
  }
  if (shape === 'mux') {
    return rayConvexPolygonPoint(cx, cy, dx, dy, muxPoints(box, opts));
  }

  const tx = dx ? rx / Math.abs(dx) : Infinity;
  const ty = dy ? ry / Math.abs(dy) : Infinity;
  let t = Math.min(tx, ty, 1);
  if (shape === 'pill') {
    const r = Math.min(rx, ry);
    const hx = rx - r;
    const hy = ry - r;
    const adx = Math.abs(dx);
    const ady = Math.abs(dy);
    if (adx * t > hx && ady * t > hy) {
      const a = adx * adx + ady * ady;
      const bq = -2 * (adx * hx + ady * hy);
      const c = hx * hx + hy * hy - r * r;
      const tc = (-bq + Math.sqrt(Math.max(0, bq * bq - 4 * a * c))) / (2 * a);
      if (tc > 0 && tc < t) t = Math.min(tc, 1);
    }
  }
  return [cx + dx * t, cy + dy * t];
}

function selfLoopPoints(box, A, B, base, shape = 'box', opts = {}) {
  const sideNorm = s => (s === 'top' ? [0, -1] : s === 'bottom' ? [0, 1] : s === 'left' ? [-1, 0] : [1, 0]);
  let sA = A.side;
  let sB = B.side;
  let atA = A.at;
  let atB = B.at;
  if (!sA && !sB) {
    sA = 'right';
    sB = 'right';
    atA = 0.28;
    atB = 0.72;
  } else if (sA && !sB) {
    sB = sA;
    if (atA == null) atA = 0.28;
    atB = atA > 0.5 ? Math.max(0.15, atA - 0.36) : Math.min(0.85, atA + 0.36);
  } else if (!sA && sB) {
    sA = sB;
    if (atB == null) atB = 0.72;
    atA = atB > 0.5 ? Math.max(0.15, atB - 0.36) : Math.min(0.85, atB + 0.36);
  } else if (sA === sB && atA == null && atB == null) {
    atA = 0.28;
    atB = 0.72;
  }
  const pa = shapePortPoint(box, sA, atA, shape, opts);
  const pb = shapePortPoint(box, sB, atB, shape, opts);
  const d = Math.max(28, base * 2);
  const na = sideNorm(sA);
  const nb = sideNorm(sB);
  const p1 = [pa[0] + na[0] * d, pa[1] + na[1] * d];
  const p2 = [pb[0] + nb[0] * d, pb[1] + nb[1] * d];
  if (sA === sB) return [pa, p1, p2, pb];
  if (na[0] === -nb[0] && na[1] === -nb[1]) {
    if (na[0] !== 0) {
      const topY = box.y - d;
      return [pa, p1, [p1[0], topY], [p2[0], topY], p2, pb];
    }
    const rightX = box.x + box.w + d;
    return [pa, p1, [rightX, p1[1]], [rightX, p2[1]], p2, pb];
  }
  const corner = [na[0] ? p1[0] : p2[0], na[1] ? p1[1] : p2[1]];
  return [pa, p1, corner, p2, pb];
}
__exports.waveTrackBox = waveTrackBox;
__exports.waveLabelBox = waveLabelBox;
__exports.waveBox = waveBox;
__exports.hexagonPoints = hexagonPoints;
__exports.muxPoints = muxPoints;
__exports.shapePortPoint = shapePortPoint;
__exports.shapeRayPoint = shapeRayPoint;
__exports.selfLoopPoints = selfLoopPoints;
};
__mods["core/svg-path.mjs"] = function(__exports, __req) {
// Isomorphic Catmull-Rom splines, rounded orthogonal polylines, cubic-Bezier trimming,
// and SVG `<path d="...">` lexical parsing & coordinate translation.
// ZERO node:* imports, ZERO elkjs, ZERO DOM globals.
const { clamp, isFinNum, round1 } = __req("core/model.mjs");

const f1 = n => +n.toFixed(1);
const lerpPt = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

const SVG_PATH_TOKEN_RE = /([MmLlHhVvCcSsQqTtAaZz])|([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/g;

const CMD_ARITY = {
  M: 2, m: 2, L: 2, l: 2, H: 1, h: 1, V: 1, v: 1,
  C: 6, c: 6, S: 4, s: 4, Q: 4, q: 4, T: 2, t: 2, A: 7, a: 7, Z: 0, z: 0,
};

function tokenizeSvgPath(d) {
  if (typeof d !== 'string' || !d.trim()) return [];
  const raw = [];
  SVG_PATH_TOKEN_RE.lastIndex = 0;
  let m;
  while ((m = SVG_PATH_TOKEN_RE.exec(d)) !== null) {
    if (m[1]) raw.push({ cmd: m[1] });
    else raw.push({ num: Number(m[2]) });
  }
  const cmds = [];
  let i = 0;
  let curCmd = null;
  while (i < raw.length) {
    if (raw[i].cmd) {
      curCmd = raw[i].cmd;
      i++;
      if (curCmd === 'Z' || curCmd === 'z') {
        cmds.push({ cmd: curCmd, args: [] });
        curCmd = null;
        continue;
      }
    }
    if (!curCmd) break;
    const arity = CMD_ARITY[curCmd];
    if (!arity || i + arity > raw.length) break;
    const args = [];
    let ok = true;
    for (let k = 0; k < arity; k++) {
      if (raw[i + k].num === undefined) {
        ok = false;
        break;
      }
      args.push(raw[i + k].num);
    }
    if (!ok) break;
    cmds.push({ cmd: curCmd, args });
    i += arity;
    if (curCmd === 'M') curCmd = 'L';
    else if (curCmd === 'm') curCmd = 'l';
  }
  return cmds;
}

function evalCubic(s, t) {
  const u = 1 - t;
  return [
    u * u * u * s.p0[0] + 3 * u * u * t * s.c1[0] + 3 * u * t * t * s.c2[0] + t * t * t * s.p3[0],
    u * u * u * s.p0[1] + 3 * u * u * t * s.c1[1] + 3 * u * t * t * s.c2[1] + t * t * t * s.p3[1],
  ];
}

function splitCubic(s, t) {
  const q0 = lerpPt(s.p0, s.c1, t);
  const q1 = lerpPt(s.c1, s.c2, t);
  const q2 = lerpPt(s.c2, s.p3, t);
  const r0 = lerpPt(q0, q1, t);
  const r1 = lerpPt(q1, q2, t);
  const m = lerpPt(r0, r1, t);
  return [{ p0: s.p0, c1: q0, c2: r0, p3: m }, { p0: m, c1: r1, c2: q2, p3: s.p3 }];
}

function beziersToD(segs) {
  if (!segs.length) return '';
  let d = `M${f1(segs[0].p0[0])} ${f1(segs[0].p0[1])}`;
  for (const s of segs) {
    d += ` C${f1(s.c1[0])} ${f1(s.c1[1])} ${f1(s.c2[0])} ${f1(s.c2[1])} ${f1(s.p3[0])} ${f1(s.p3[1])}`;
  }
  return d;
}

function cubicArcParam(seg, targetDist, fromEnd) {
  const N = 32;
  let acc = 0;
  let prev = evalCubic(seg, fromEnd ? 1 : 0);
  for (let i = 1; i <= N; i++) {
    const t = fromEnd ? 1 - i / N : i / N;
    const cur = evalCubic(seg, t);
    const step = Math.hypot(cur[0] - prev[0], cur[1] - prev[1]);
    if (acc + step >= targetDist && step > 1e-6) {
      const frac = (targetDist - acc) / step;
      const prevT = fromEnd ? 1 - (i - 1) / N : (i - 1) / N;
      return prevT + (t - prevT) * frac;
    }
    acc += step;
    prev = cur;
  }
  return fromEnd ? 0.55 : 0.45;
}

function cubicSegLength(seg, steps = 20) {
  let len = 0;
  let prev = seg.p0;
  for (let i = 1; i <= steps; i++) {
    const cur = evalCubic(seg, i / steps);
    len += Math.hypot(cur[0] - prev[0], cur[1] - prev[1]);
    prev = cur;
  }
  return len;
}

/**
 * Parse an SVG path `d` (`M ... C ...` and optional straight `L/H/V` commands)
 * into an ordered chain of cubic Bezier segments `Array<{ p0, c1, c2, p3 }>`.
 */
function parseCubicBezierSegments(d) {
  if (typeof d !== 'string' || !d.trim()) return [];
  const cmds = tokenizeSvgPath(d);
  if (!cmds.length) return [];
  const segs = [];
  let cx = 0;
  let cy = 0;
  let prevCtrlX = 0;
  let prevCtrlY = 0;
  let prevUp = null;
  for (const { cmd, args } of cmds) {
    const rel = cmd >= 'a' && cmd <= 'z';
    const up = cmd.toUpperCase();
    if (up === 'M') {
      cx = rel ? cx + args[0] : args[0];
      cy = rel ? cy + args[1] : args[1];
    } else if (up === 'C') {
      const x1 = rel ? cx + args[0] : args[0];
      const y1 = rel ? cy + args[1] : args[1];
      const x2 = rel ? cx + args[2] : args[2];
      const y2 = rel ? cy + args[3] : args[3];
      const x3 = rel ? cx + args[4] : args[4];
      const y3 = rel ? cy + args[5] : args[5];
      segs.push({ p0: [cx, cy], c1: [x1, y1], c2: [x2, y2], p3: [x3, y3] });
      prevCtrlX = x2;
      prevCtrlY = y2;
      cx = x3;
      cy = y3;
    } else if (up === 'S') {
      const x1 = (prevUp === 'C' || prevUp === 'S') ? 2 * cx - prevCtrlX : cx;
      const y1 = (prevUp === 'C' || prevUp === 'S') ? 2 * cy - prevCtrlY : cy;
      const x2 = rel ? cx + args[0] : args[0];
      const y2 = rel ? cy + args[1] : args[1];
      const x3 = rel ? cx + args[2] : args[2];
      const y3 = rel ? cy + args[3] : args[3];
      segs.push({ p0: [cx, cy], c1: [x1, y1], c2: [x2, y2], p3: [x3, y3] });
      prevCtrlX = x2;
      prevCtrlY = y2;
      cx = x3;
      cy = y3;
    } else if (up === 'L' || up === 'H' || up === 'V') {
      const x3 = up === 'V' ? cx : (rel ? cx + args[0] : args[0]);
      const y3 = up === 'H' ? cy : (up === 'V' ? (rel ? cy + args[0] : args[0]) : (rel ? cy + args[1] : args[1]));
      const p0 = [cx, cy];
      const p3 = [x3, y3];
      if (Math.hypot(x3 - cx, y3 - cy) > 1e-4) {
        segs.push({ p0, c1: lerpPt(p0, p3, 1 / 3), c2: lerpPt(p0, p3, 2 / 3), p3 });
      }
      cx = x3;
      cy = y3;
    }
    prevUp = up;
  }
  return segs;
}

/**
 * Trim exact arc length `trimStart` and/or `trimEnd` off a cubic-Bezier SVG path `d` (`M ... C ...`)
 * using De Casteljau `splitCubic` so `.wire` stops cleanly inside arrowheads without piercing tips.
 */
function trimBezierPathD(d, trimStart = 0, trimEnd = 0) {
  if (typeof d !== 'string' || !d.trim()) return '';
  if (!(trimStart > 0) && !(trimEnd > 0)) return d.trim();
  const segs = parseCubicBezierSegments(d);
  if (!segs.length) return d.trim();

  let totalLen = 0;
  const lens = segs.map(s => {
    const l = cubicSegLength(s);
    totalLen += l;
    return l;
  });
  if (!(totalLen > 1)) return d.trim();

  let remStart = Math.min(Math.max(0, trimStart), totalLen * 0.42);
  let remEnd = Math.min(Math.max(0, trimEnd), totalLen * 0.42);

  while (remStart > 0 && segs.length > 0) {
    const l0 = lens[0];
    if (segs.length > 1 && remStart >= l0 - 0.25) {
      remStart -= l0;
      segs.shift();
      lens.shift();
    } else {
      const t = clamp(cubicArcParam(segs[0], remStart, false), 0, segs.length === 1 ? 0.45 : 0.96);
      segs[0] = splitCubic(segs[0], t)[1];
      lens[0] = cubicSegLength(segs[0]);
      remStart = 0;
    }
  }

  while (remEnd > 0 && segs.length > 0) {
    const last = segs.length - 1;
    const lLast = lens[last];
    if (segs.length > 1 && remEnd >= lLast - 0.25) {
      remEnd -= lLast;
      segs.pop();
      lens.pop();
    } else {
      const t = clamp(cubicArcParam(segs[last], remEnd, true), segs.length === 1 ? 0.55 : 0.04, 1);
      segs[last] = splitCubic(segs[last], t)[0];
      lens[last] = cubicSegLength(segs[last]);
      remEnd = 0;
    }
  }

  return segs.length ? beziersToD(segs) : d.trim();
}

function curveBeziers(pts) {
  if (!Array.isArray(pts) || pts.length < 2) return [];
  const n = pts.length;
  const dt = [];
  for (let i = 0; i < n - 1; i++) {
    dt.push(Math.max(1e-3, Math.sqrt(Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]))));
  }
  const m = new Array(n).fill(null);
  for (let i = 1; i < n - 1; i++) {
    const p0 = pts[i - 1];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const dt0 = dt[i - 1];
    const dt1 = dt[i];
    const sum = dt0 + dt1;
    m[i] = [
      (p1[0] - p0[0]) / dt0 - (p2[0] - p0[0]) / sum + (p2[0] - p1[0]) / dt1,
      (p1[1] - p0[1]) / dt0 - (p2[1] - p0[1]) / sum + (p2[1] - p1[1]) / dt1,
    ];
  }
  const segs = [];
  for (let i = 0; i < n - 1; i++) {
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const maxH = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) * 0.45;
    const clampH = (base, vec) => {
      const L = Math.hypot(vec[0], vec[1]);
      const sc = L > maxH && L > 1e-6 ? maxH / L : 1;
      return [base[0] + vec[0] * sc, base[1] + vec[1] * sc];
    };
    let c1 = m[i] ? clampH(p1, [m[i][0] * dt[i] / 3, m[i][1] * dt[i] / 3]) : null;
    let c2 = m[i + 1] ? clampH(p2, [-m[i + 1][0] * dt[i] / 3, -m[i + 1][1] * dt[i] / 3]) : null;
    if (!c1 && c2) c1 = [(p1[0] + c2[0]) / 2, (p1[1] + c2[1]) / 2];
    if (!c2 && c1) c2 = [(p2[0] + c1[0]) / 2, (p2[1] + c1[1]) / 2];
    if (!c1) c1 = lerpPt(p1, p2, 1 / 3);
    if (!c2) c2 = lerpPt(p1, p2, 2 / 3);
    segs.push({ p0: p1, c1, c2, p3: p2 });
  }
  return segs;
}

/**
 * Sample a centripetal Catmull-Rom spline through `pts` with `perSeg` subdivisions per segment.
 * Returns `pts` unchanged when `pts.length < 3`.
 */
function sampleCurvePts(pts, perSeg = 12) {
  if (!Array.isArray(pts) || pts.length < 3) return pts || [];
  const segs = curveBeziers(pts);
  const out = [segs[0].p0];
  for (const s of segs) {
    for (let k = 1; k <= perSeg; k++) {
      out.push(evalCubic(s, k / perSeg));
    }
  }
  return out;
}

function roundedOrthoD(pts, maxRadius = 6) {
  const n = pts.length;
  if (n === 0) return '';
  if (n < 3 || !(maxRadius > 0)) {
    return 'M' + pts.map(p => f1(p[0]) + ' ' + f1(p[1])).join(' L');
  }
  const cmds = [`M${f1(pts[0][0])} ${f1(pts[0][1])}`];
  for (let i = 1; i < n - 1; i++) {
    const prev = pts[i - 1];
    const cur = pts[i];
    const next = pts[i + 1];
    const dx1 = cur[0] - prev[0];
    const dy1 = cur[1] - prev[1];
    const dx2 = next[0] - cur[0];
    const dy2 = next[1] - cur[1];
    const len1 = Math.hypot(dx1, dy1);
    const len2 = Math.hypot(dx2, dy2);
    const isOrthoTurn =
      (Math.abs(dx1) <= 1.2 && Math.abs(dy2) <= 1.2 && Math.abs(dy1) > 10 && Math.abs(dx2) > 10) ||
      (Math.abs(dy1) <= 1.2 && Math.abs(dx2) <= 1.2 && Math.abs(dx1) > 10 && Math.abs(dy2) > 10);
    if (isOrthoTurn && len1 > 10 && len2 > 10) {
      const r = Math.min(maxRadius, len1 * 0.35, len2 * 0.35);
      if (r >= 1.5) {
        const u1x = dx1 / len1;
        const u1y = dy1 / len1;
        const u2x = dx2 / len2;
        const u2y = dy2 / len2;
        const pIn = [cur[0] - u1x * r, cur[1] - u1y * r];
        const pOut = [cur[0] + u2x * r, cur[1] + u2y * r];
        cmds.push(`L${f1(pIn[0])} ${f1(pIn[1])} Q${f1(cur[0])} ${f1(cur[1])} ${f1(pOut[0])} ${f1(pOut[1])}`);
        continue;
      }
    }
    cmds.push(`L${f1(cur[0])} ${f1(cur[1])}`);
  }
  cmds.push(`L${f1(pts[n - 1][0])} ${f1(pts[n - 1][1])}`);
  return cmds.join(' ');
}

function pathD(pts, curve, cornerRadius = 0) {
  if (!Array.isArray(pts) || pts.length === 0) return '';
  if (!curve || pts.length < 3) {
    return cornerRadius > 0 ? roundedOrthoD(pts, cornerRadius) : 'M' + pts.map(p => f1(p[0]) + ' ' + f1(p[1])).join(' L');
  }
  return beziersToD(curveBeziers(pts));
}

function trimPathD(pts, curve, trimStart, trimEnd, cornerRadius = 0) {
  if (!(trimStart > 0) && !(trimEnd > 0)) return pathD(pts, curve, cornerRadius);
  if (!curve || pts.length < 3) {
    let arrPts = pts.map(p => [p[0], p[1]]);
    const trimFront = (list, dist) => {
      let rem = dist;
      while (list.length > 2 && rem > 0) {
        const L = Math.hypot(list[1][0] - list[0][0], list[1][1] - list[0][1]);
        if (rem >= L - 0.5) {
          rem -= L;
          list.shift();
        } else {
          list[0] = lerpPt(list[0], list[1], rem / L);
          rem = 0;
        }
      }
      if (list.length === 2 && rem > 0) {
        const L = Math.hypot(list[1][0] - list[0][0], list[1][1] - list[0][1]);
        if (L > 1) list[0] = lerpPt(list[0], list[1], Math.min(0.45, rem / L));
      }
      return list;
    };
    if (trimStart > 0) arrPts = trimFront(arrPts, trimStart);
    if (trimEnd > 0) arrPts = trimFront(arrPts.reverse(), trimEnd).reverse();
    return pathD(arrPts, false, cornerRadius);
  }
  const segs = curveBeziers(pts);
  if (trimStart > 0) {
    const t = clamp(cubicArcParam(segs[0], trimStart, false), 0, segs.length === 1 ? 0.4 : 0.7);
    segs[0] = splitCubic(segs[0], t)[1];
  }
  if (trimEnd > 0) {
    const last = segs.length - 1;
    const t = clamp(cubicArcParam(segs[last], trimEnd, true), segs.length === 1 ? 0.6 : 0.3, 1);
    segs[last] = splitCubic(segs[last], t)[0];
  }
  return beziersToD(segs);
}

/**
 * Translate all absolute coordinates in an SVG `d` path string by `(dx, dy)`.
 */
function translateSvgPath(d, dx, dy) {
  if (typeof d !== 'string' || !d.trim()) return d;
  if ((!dx && !dy) || (!isFinNum(dx) && !isFinNum(dy))) return d;
  const cmds = tokenizeSvgPath(d);
  if (!cmds.length) return d;
  const out = [];
  let isFirst = true;
  for (const { cmd, args } of cmds) {
    if (cmd === 'Z' || cmd === 'z') {
      out.push('Z');
      isFirst = false;
      continue;
    }
    const a = [...args];
    if (cmd === 'M' || cmd === 'L' || cmd === 'T') {
      a[0] = round1(a[0] + dx);
      a[1] = round1(a[1] + dy);
    } else if (cmd === 'm' && isFirst) {
      a[0] = round1(a[0] + dx);
      a[1] = round1(a[1] + dy);
    } else if (cmd === 'H') {
      a[0] = round1(a[0] + dx);
    } else if (cmd === 'V') {
      a[0] = round1(a[0] + dy);
    } else if (cmd === 'C') {
      a[0] = round1(a[0] + dx); a[1] = round1(a[1] + dy);
      a[2] = round1(a[2] + dx); a[3] = round1(a[3] + dy);
      a[4] = round1(a[4] + dx); a[5] = round1(a[5] + dy);
    } else if (cmd === 'S' || cmd === 'Q') {
      a[0] = round1(a[0] + dx); a[1] = round1(a[1] + dy);
      a[2] = round1(a[2] + dx); a[3] = round1(a[3] + dy);
    } else if (cmd === 'A') {
      a[0] = round1(a[0]);
      a[1] = round1(a[1]);
      a[5] = round1(a[5] + dx);
      a[6] = round1(a[6] + dy);
    }
    out.push(`${cmd}${a.join(' ')}`);
    isFirst = false;
  }
  return out.join(' ');
}

function shiftSvgPathD(d, dx, dy) {
  return translateSvgPath(d, dx, dy);
}

/**
 * Parse an SVG `d` path string into an array of sampled polylines `Array<Array<[number, number]>>`.
 * Exact on M/L/H/V/Z segments and subdivides C/Q/A curves for accurate geometry/audit checks.
 */
function parseSvgPathPolylines(d, curveSamples = 8) {
  const cmds = tokenizeSvgPath(d);
  if (!cmds.length) return [];
  const polys = [];
  let cur = null;
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let prevCtrlX = 0;
  let prevCtrlY = 0;
  let prevCmd = '';

  const ensureSub = () => {
    if (!cur) {
      cur = [[cx, cy]];
      polys.push(cur);
    }
  };

  for (const { cmd, args } of cmds) {
    const rel = cmd === cmd.toLowerCase() && cmd !== 'Z' && cmd !== 'z';
    const up = cmd.toUpperCase();
    if (up === 'M') {
      cx = rel ? cx + args[0] : args[0];
      cy = rel ? cy + args[1] : args[1];
      sx = cx;
      sy = cy;
      cur = [[cx, cy]];
      polys.push(cur);
    } else if (up === 'L') {
      ensureSub();
      cx = rel ? cx + args[0] : args[0];
      cy = rel ? cy + args[1] : args[1];
      cur.push([cx, cy]);
    } else if (up === 'H') {
      ensureSub();
      cx = rel ? cx + args[0] : args[0];
      cur.push([cx, cy]);
    } else if (up === 'V') {
      ensureSub();
      cy = rel ? cy + args[0] : args[0];
      cur.push([cx, cy]);
    } else if (up === 'C') {
      ensureSub();
      const x1 = rel ? cx + args[0] : args[0];
      const y1 = rel ? cy + args[1] : args[1];
      const x2 = rel ? cx + args[2] : args[2];
      const y2 = rel ? cy + args[3] : args[3];
      const x3 = rel ? cx + args[4] : args[4];
      const y3 = rel ? cy + args[5] : args[5];
      const p0 = [cx, cy];
      const seg = { p0, c1: [x1, y1], c2: [x2, y2], p3: [x3, y3] };
      for (let k = 1; k <= curveSamples; k++) {
        cur.push(evalCubic(seg, k / curveSamples));
      }
      prevCtrlX = x2;
      prevCtrlY = y2;
      cx = x3;
      cy = y3;
    } else if (up === 'S') {
      ensureSub();
      const x1 = (prevCmd === 'C' || prevCmd === 'S') ? 2 * cx - prevCtrlX : cx;
      const y1 = (prevCmd === 'C' || prevCmd === 'S') ? 2 * cy - prevCtrlY : cy;
      const x2 = rel ? cx + args[0] : args[0];
      const y2 = rel ? cy + args[1] : args[1];
      const x3 = rel ? cx + args[2] : args[2];
      const y3 = rel ? cy + args[3] : args[3];
      const seg = { p0: [cx, cy], c1: [x1, y1], c2: [x2, y2], p3: [x3, y3] };
      for (let k = 1; k <= curveSamples; k++) {
        cur.push(evalCubic(seg, k / curveSamples));
      }
      prevCtrlX = x2;
      prevCtrlY = y2;
      cx = x3;
      cy = y3;
    } else if (up === 'Q') {
      ensureSub();
      const qx = rel ? cx + args[0] : args[0];
      const qy = rel ? cy + args[1] : args[1];
      const x3 = rel ? cx + args[2] : args[2];
      const y3 = rel ? cy + args[3] : args[3];
      const p0x = cx;
      const p0y = cy;
      for (let k = 1; k <= curveSamples; k++) {
        const t = k / curveSamples;
        const u = 1 - t;
        cur.push([
          u * u * p0x + 2 * u * t * qx + t * t * x3,
          u * u * p0y + 2 * u * t * qy + t * t * y3,
        ]);
      }
      prevCtrlX = qx;
      prevCtrlY = qy;
      cx = x3;
      cy = y3;
    } else if (up === 'T') {
      ensureSub();
      const qx = (prevCmd === 'Q' || prevCmd === 'T') ? 2 * cx - prevCtrlX : cx;
      const qy = (prevCmd === 'Q' || prevCmd === 'T') ? 2 * cy - prevCtrlY : cy;
      const x3 = rel ? cx + args[0] : args[0];
      const y3 = rel ? cy + args[1] : args[1];
      const p0x = cx;
      const p0y = cy;
      for (let k = 1; k <= curveSamples; k++) {
        const t = k / curveSamples;
        const u = 1 - t;
        cur.push([
          u * u * p0x + 2 * u * t * qx + t * t * x3,
          u * u * p0y + 2 * u * t * qy + t * t * y3,
        ]);
      }
      prevCtrlX = qx;
      prevCtrlY = qy;
      cx = x3;
      cy = y3;
    } else if (up === 'A') {
      ensureSub();
      const ex = rel ? cx + args[5] : args[5];
      const ey = rel ? cy + args[6] : args[6];
      const rx = Math.abs(args[0]);
      const ry = Math.abs(args[1]);
      const sweep = args[4] ? 1 : 0;
      if (rx > 1e-4 && ry > 1e-4 && (Math.hypot(ex - cx, ey - cy) > 1e-4)) {
        const dx = ex - cx;
        const dy = ey - cy;
        if (Math.abs(Math.abs(dx) - rx) < 1.5 && Math.abs(Math.abs(dy) - ry) < 1.5) {
          const c1 = [cx, ey];
          const c2 = [ex, cy];
          const cross1 = (cx - c1[0]) * (ey - c1[1]) - (cy - c1[1]) * (ex - c1[0]);
          const center = ((cross1 > 0 ? 1 : 0) === sweep) ? c1 : c2;
          const a0 = Math.atan2(cy - center[1], cx - center[0]);
          let da = Math.atan2(ey - center[1], ex - center[0]) - a0;
          if (sweep && da < 0) da += Math.PI * 2;
          if (!sweep && da > 0) da -= Math.PI * 2;
          const steps = Math.max(3, Math.min(8, curveSamples));
          for (let k = 1; k <= steps; k++) {
            const ang = a0 + da * (k / steps);
            cur.push([center[0] + rx * Math.cos(ang), center[1] + ry * Math.sin(ang)]);
          }
        } else {
          cur.push([ex, ey]);
        }
      } else {
        cur.push([ex, ey]);
      }
      cx = ex;
      cy = ey;
    } else if (up === 'Z') {
      if (cur && cur.length > 0) {
        if (Math.hypot(cx - sx, cy - sy) > 1e-4) cur.push([sx, sy]);
        cx = sx;
        cy = sy;
      }
    }
    prevCmd = up;
  }
  return polys.filter(p => p.length >= 2);
}
__exports.parseCubicBezierSegments = parseCubicBezierSegments;
__exports.trimBezierPathD = trimBezierPathD;
__exports.curveBeziers = curveBeziers;
__exports.sampleCurvePts = sampleCurvePts;
__exports.pathD = pathD;
__exports.trimPathD = trimPathD;
__exports.translateSvgPath = translateSvgPath;
__exports.shiftSvgPathD = shiftSvgPathD;
__exports.parseSvgPathPolylines = parseSvgPathPolylines;
};
__mods["core/geometry.mjs"] = function(__exports, __req) {
// Pure isomorphic 2D box, CTM projection, segment/polygon intersection, and polyline math.
// Re-exports schematic shape & SVG path helpers for backward compatibility.
// ZERO node:* imports, ZERO elkjs, ZERO DOM globals.
const { clamp, isFinNum, round1 } = __req("core/model.mjs");

const __re_0 = __req("core/shapes.mjs");
__exports.waveTrackBox = __re_0.waveTrackBox;
__exports.waveLabelBox = __re_0.waveLabelBox;
__exports.waveBox = __re_0.waveBox;
__exports.hexagonPoints = __re_0.hexagonPoints;
__exports.muxPoints = __re_0.muxPoints;
__exports.shapePortPoint = __re_0.shapePortPoint;
__exports.shapeRayPoint = __re_0.shapeRayPoint;
__exports.selfLoopPoints = __re_0.selfLoopPoints;

const __re_1 = __req("core/svg-path.mjs");
__exports.parseCubicBezierSegments = __re_1.parseCubicBezierSegments;
__exports.trimBezierPathD = __re_1.trimBezierPathD;
__exports.curveBeziers = __re_1.curveBeziers;
__exports.sampleCurvePts = __re_1.sampleCurvePts;
__exports.pathD = __re_1.pathD;
__exports.trimPathD = __re_1.trimPathD;
__exports.translateSvgPath = __re_1.translateSvgPath;
__exports.shiftSvgPathD = __re_1.shiftSvgPathD;
__exports.parseSvgPathPolylines = __re_1.parseSvgPathPolylines;

/* ---------- Box operations ---------- */

function boxCenter(b) {
  return [b.x + b.w / 2, b.y + b.h / 2];
}

function boxesOverlap(a, b, margin = 0) {
  return (
    a.x - margin < b.x + b.w &&
    b.x - margin < a.x + a.w &&
    a.y - margin < b.y + b.h &&
    b.y - margin < a.y + a.h
  );
}

function boxOverlapDims(a, b) {
  const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return { ox, oy };
}

function interArea(a, b) {
  const { ox, oy } = boxOverlapDims(a, b);
  return (ox > 0 && oy > 0) ? ox * oy : 0;
}

function expandBox(b, pad) {
  return { x: b.x - pad, y: b.y - pad, w: b.w + pad * 2, h: b.h + pad * 2 };
}

function overflowOutside(inner, outer) {
  return Math.max(
    outer.x - inner.x,
    (inner.x + inner.w) - (outer.x + outer.w),
    outer.y - inner.y,
    (inner.y + inner.h) - (outer.y + outer.h)
  );
}

/**
 * Conservative overflow distance of `inner` box outside a diamond polygon inscribed in `outer`.
 */
function diamondEdgeOverflow(inner, outer) {
  let over = overflowOutside(inner, outer);
  if (outer.w > 0 && outer.h > 0) {
    const cx = outer.x + outer.w / 2;
    const cy = outer.y + outer.h / 2;
    const rx = outer.w / 2;
    const ry = outer.h / 2;
    const norm = Math.hypot(rx, ry) || 1;
    const corners = [
      [inner.x, inner.y],
      [inner.x + inner.w, inner.y],
      [inner.x, inner.y + inner.h],
      [inner.x + inner.w, inner.y + inner.h],
    ];
    for (const [px, py] of corners) {
      const d = (Math.abs(px - cx) * ry + Math.abs(py - cy) * rx - rx * ry) / norm;
      if (d > over) over = d;
    }
  }
  return over;
}

/* ---------- Shared SVG CTM BBox projection ---------- */

/**
 * Project a bounding box through a 2D affine SVGMatrix `{ a, b, c, d, e, f }`.
 * Accepts `{ x, y, width, height }` (SVGRect) or `{ x, y, w, h }`.
 */
function projectBBox(bb, m) {
  const w = bb.width != null ? bb.width : bb.w;
  const h = bb.height != null ? bb.height : bb.h;
  if (
    !m ||
    (
      Math.abs(m.a - 1) < 1e-4 && Math.abs(m.d - 1) < 1e-4 &&
      Math.abs(m.b) < 1e-4 && Math.abs(m.c) < 1e-4 &&
      Math.abs(m.e) < 1e-4 && Math.abs(m.f) < 1e-4
    )
  ) {
    return { x: bb.x, y: bb.y, w, h };
  }
  const corners = [
    [bb.x, bb.y],
    [bb.x + w, bb.y],
    [bb.x, bb.y + h],
    [bb.x + w, bb.y + h],
  ].map(([px, py]) => [m.a * px + m.c * py + m.e, m.b * px + m.d * py + m.f]);
  const xs = corners.map(c => c[0]);
  const ys = corners.map(c => c[1]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

/**
 * Compute an SVG element's axis-aligned bounding box in `svg` viewBox coordinates,
 * accounting for element transforms (e.g. rotated vertical text) via CTM projection.
 */
function getSvgBBox(svg, svgInv, el) {
  if (!el) return null;
  let bb;
  try { bb = el.getBBox(); } catch { return null; }
  if (
    !bb ||
    !Number.isFinite(bb.x) || !Number.isFinite(bb.y) ||
    !Number.isFinite(bb.width) || !Number.isFinite(bb.height)
  ) {
    return null;
  }
  if (bb.width === 0 && bb.height === 0) return null;

  let inv = svgInv;
  if (!inv && svg && typeof svg.getScreenCTM === 'function') {
    try {
      const sc = svg.getScreenCTM();
      if (sc && typeof sc.inverse === 'function') inv = sc.inverse();
    } catch { inv = null; }
  }
  if (!inv) return { x: bb.x, y: bb.y, w: bb.width, h: bb.height };

  let ctm = null;
  try { ctm = typeof el.getScreenCTM === 'function' ? el.getScreenCTM() : null; } catch { ctm = null; }
  if (!ctm) return { x: bb.x, y: bb.y, w: bb.width, h: bb.height };

  const m = inv.multiply(ctm);
  return projectBBox(bb, m);
}

/* ---------- Segment / polygon / obstacle tests ---------- */

/**
 * Exact Liang-Barsky line-segment vs axis-aligned box intersection test.
 */
function segHitsBox(ax, ay, bx, by, rect, margin = 0) {
  const rx0 = rect.x - margin;
  const ry0 = rect.y - margin;
  const rx1 = rect.x + rect.w + margin;
  const ry1 = rect.y + rect.h + margin;
  if (
    Math.max(ax, bx) < rx0 || Math.min(ax, bx) > rx1 ||
    Math.max(ay, by) < ry0 || Math.min(ay, by) > ry1
  ) {
    return false;
  }
  let t0 = 0;
  let t1 = 1;
  const dx = bx - ax;
  const dy = by - ay;
  const clip = (p, q) => {
    if (Math.abs(p) < 1e-9) return q >= 0;
    const t = q / p;
    if (p < 0) {
      if (t > t1) return false;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return false;
      if (t < t1) t1 = t;
    }
    return true;
  };
  return (
    clip(-dx, ax - rx0) &&
    clip(dx, rx1 - ax) &&
    clip(-dy, ay - ry0) &&
    clip(dy, ry1 - ay) &&
    t0 <= t1
  );
}

/**
 * Exact 2D closed line-segment intersection test between [a1, a2] and [b1, b2].
 */
function segmentHitsSegment(a1, a2, b1, b2, eps = 1e-9) {
  const [ax1, ay1] = a1;
  const [ax2, ay2] = a2;
  const [bx1, by1] = b1;
  const [bx2, by2] = b2;
  if (
    Math.max(ax1, ax2) + eps < Math.min(bx1, bx2) ||
    Math.max(bx1, bx2) + eps < Math.min(ax1, ax2) ||
    Math.max(ay1, ay2) + eps < Math.min(by1, by2) ||
    Math.max(by1, by2) + eps < Math.min(ay1, ay2)
  ) {
    return false;
  }
  const cross = (ox, oy, px, py, qx, qy) => (px - ox) * (qy - oy) - (py - oy) * (qx - ox);
  const d1 = cross(ax1, ay1, ax2, ay2, bx1, by1);
  const d2 = cross(ax1, ay1, ax2, ay2, bx2, by2);
  const d3 = cross(bx1, by1, bx2, by2, ax1, ay1);
  const d4 = cross(bx1, by1, bx2, by2, ax2, ay2);
  if (
    ((d1 > eps && d2 < -eps) || (d1 < -eps && d2 > eps)) &&
    ((d3 > eps && d4 < -eps) || (d3 < -eps && d4 > eps))
  ) {
    return true;
  }
  const onSeg = (px, py, qx, qy, rx, ry) =>
    rx >= Math.min(px, qx) - eps && rx <= Math.max(px, qx) + eps &&
    ry >= Math.min(py, qy) - eps && ry <= Math.max(py, qy) + eps;
  if (Math.abs(d1) <= eps && onSeg(ax1, ay1, ax2, ay2, bx1, by1)) return true;
  if (Math.abs(d2) <= eps && onSeg(ax1, ay1, ax2, ay2, bx2, by2)) return true;
  if (Math.abs(d3) <= eps && onSeg(bx1, by1, bx2, by2, ax1, ay1)) return true;
  if (Math.abs(d4) <= eps && onSeg(bx1, by1, bx2, by2, ax2, ay2)) return true;
  return false;
}

/**
 * Even-odd ray-casting point-in-polygon test for closed or open vertex ring `poly`.
 */
function pointInPolygon(px, py, poly) {
  if (!Array.isArray(poly) || poly.length < 3) return false;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (((yi > py) !== (yj > py)) && (px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-12) + xi)) {
      inside = !inside;
    }
  }
  return inside;
}

function routeHitsObstacles(pts, obstacles, ignoreIds, margin = 3) {
  if (!Array.isArray(pts) || pts.length < 2) return false;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    for (const ob of obstacles) {
      if (ignoreIds && ignoreIds.has(ob.id)) continue;
      if (segHitsBox(a[0], a[1], b[0], b[1], ob, margin)) return true;
    }
  }
  return false;
}

function pointOnBoxBorder(pt, box, tol = 3.0) {
  if (!pt || !box || !isFinNum(box.x) || !isFinNum(box.y)) return true;
  const [x, y] = pt;
  const inX = x >= box.x - tol && x <= box.x + box.w + tol;
  const inY = y >= box.y - tol && y <= box.y + box.h + tol;
  const onLeft = Math.abs(x - box.x) <= tol && inY;
  const onRight = Math.abs(x - (box.x + box.w)) <= tol && inY;
  const onTop = Math.abs(y - box.y) <= tol && inX;
  const onBottom = Math.abs(y - (box.y + box.h)) <= tol && inX;
  return onLeft || onRight || onTop || onBottom;
}

/* ---------- Polyline operations, metrics & distance helpers ---------- */

function offsetPts(pts, off) {
  const n = pts.length;
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(n - 1, i + 1)];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const L = Math.hypot(dx, dy) || 1;
    out.push([pts[i][0] - (dy / L) * off, pts[i][1] + (dx / L) * off]);
  }
  return out;
}

function dedupePoints(pts, { minDist = 0.05, round = false } = {}) {
  if (!Array.isArray(pts) || pts.length === 0) return [];
  const mapped = round ? pts.map(p => [round1(p[0]), round1(p[1])]) : pts.map(p => [p[0], p[1]]);
  const out = [mapped[0]];
  for (let i = 1; i < mapped.length; i++) {
    const prev = out[out.length - 1];
    if (Math.hypot(mapped[i][0] - prev[0], mapped[i][1] - prev[1]) > minDist) {
      out.push(mapped[i]);
    }
  }
  if (!round && out.length < 2 && mapped.length >= 2) {
    return mapped.slice(0, 2);
  }
  return out;
}

function polylineLength(pts) {
  let total = 0;
  for (let i = 0; i < (pts ? pts.length : 0) - 1; i++) {
    total += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
  }
  return total;
}

function polylinePointAndNormal(pts, t = 0.5) {
  if (!pts || pts.length === 0) return { x: 0, y: 0, nx: 0, ny: -1 };
  if (pts.length === 1) return { x: pts[0][0], y: pts[0][1], nx: 0, ny: -1 };
  const segs = [];
  let total = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const dx = pts[i + 1][0] - pts[i][0];
    const dy = pts[i + 1][1] - pts[i][1];
    const len = Math.hypot(dx, dy);
    segs.push({ a: pts[i], b: pts[i + 1], dx, dy, len });
    total += len;
  }
  if (total < 1e-6) return { x: pts[0][0], y: pts[0][1], nx: 0, ny: -1 };
  const target = clamp(t, 0, 1) * total;
  let acc = 0;
  for (const s of segs) {
    if (acc + s.len >= target || s === segs[segs.length - 1]) {
      const localT = s.len > 1e-6 ? (target - acc) / s.len : 0.5;
      const x = s.a[0] + s.dx * localT;
      const y = s.a[1] + s.dy * localT;
      const L = s.len || 1;
      return { x, y, nx: -s.dy / L, ny: s.dx / L };
    }
    acc += s.len;
  }
  return { x: pts[0][0], y: pts[0][1], nx: 0, ny: -1 };
}

function pointAtArcDist(pts, dist) {
  if (!pts || pts.length === 0) return { x: 0, y: 0, nx: 0, ny: -1, segIdx: 0 };
  if (pts.length === 1) return { x: pts[0][0], y: pts[0][1], nx: 0, ny: -1, segIdx: 0 };
  let remaining = Math.max(0, dist);
  for (let i = 0; i < pts.length - 1; i++) {
    const dx = pts[i + 1][0] - pts[i][0];
    const dy = pts[i + 1][1] - pts[i][1];
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) continue;
    if (remaining <= len || i === pts.length - 2) {
      const t = clamp(remaining / len, 0, 1);
      return {
        x: pts[i][0] + dx * t,
        y: pts[i][1] + dy * t,
        nx: -dy / len,
        ny: dx / len,
        segIdx: i,
      };
    }
    remaining -= len;
  }
  const a = pts[0];
  const b = pts[1];
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  return { x: a[0], y: a[1], nx: -(b[1] - a[1]) / L, ny: (b[0] - a[0]) / L, segIdx: 0 };
}

function distPointToSegment(px, py, a, b) {
  const vx = b[0] - a[0];
  const vy = b[1] - a[1];
  const wx = px - a[0];
  const wy = py - a[1];
  const len2 = vx * vx + vy * vy;
  if (len2 < 1e-6) return Math.hypot(wx, wy);
  const t = clamp((wx * vx + wy * vy) / len2, 0, 1);
  return Math.hypot(px - (a[0] + t * vx), py - (a[1] + t * vy));
}

function distPointToPolyline(pt, route) {
  if (!pt || !Array.isArray(route) || route.length < 2) return Infinity;
  let best = Infinity;
  for (let i = 0; i < route.length - 1; i++) {
    best = Math.min(best, distPointToSegment(pt[0], pt[1], route[i], route[i + 1]));
  }
  return best;
}
__exports.boxCenter = boxCenter;
__exports.boxesOverlap = boxesOverlap;
__exports.boxOverlapDims = boxOverlapDims;
__exports.interArea = interArea;
__exports.expandBox = expandBox;
__exports.overflowOutside = overflowOutside;
__exports.diamondEdgeOverflow = diamondEdgeOverflow;
__exports.projectBBox = projectBBox;
__exports.getSvgBBox = getSvgBBox;
__exports.segHitsBox = segHitsBox;
__exports.segmentHitsSegment = segmentHitsSegment;
__exports.pointInPolygon = pointInPolygon;
__exports.routeHitsObstacles = routeHitsObstacles;
__exports.pointOnBoxBorder = pointOnBoxBorder;
__exports.offsetPts = offsetPts;
__exports.dedupePoints = dedupePoints;
__exports.polylineLength = polylineLength;
__exports.polylinePointAndNormal = polylinePointAndNormal;
__exports.pointAtArcDist = pointAtArcDist;
__exports.distPointToSegment = distPointToSegment;
__exports.distPointToPolyline = distPointToPolyline;
};
__mods["player/svg-primitives.mjs"] = function(__exports, __req) {
// Low-level SVG DOM primitives, rich text writers, schematic shapes, and block-arrow geometry.
const { clamp, isFinNum, round1 } = __req("core/model.mjs");
const { parseRichText } = __req("core/text.mjs");
const { dedupePoints, hexagonPoints, muxPoints, polylineLength } = __req("core/geometry.mjs");

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs, parent) {
  const n = document.createElementNS(SVG_NS, tag);
  if (attrs) {
    for (const k in attrs) {
      if (attrs[k] != null) n.setAttribute(k, attrs[k]);
    }
  }
  if (parent) parent.appendChild(n);
  return n;
}

function kindVar(kinds, kind) {
  const k = kind != null ? kinds[kind] : null;
  const slot = k ? k.slot : null;
  return slot == null || slot === 'neutral' ? 'var(--_neutral)' : `var(--_c${slot})`;
}

function hasRichScripts(tokens) {
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].script) return true;
  }
  return false;
}

/**
 * Populate a `<text>` or line `<tspan>` with inline `_{sub}` and `^{sup}` `<tspan>` spans.
 * Plain text without sub/sup scripts writes directly to `textContent` for 100% DOM parity.
 */
function writeRichSpanContent(parentEl, str, lineSize) {
  const tokens = parseRichText(str);
  if (!tokens.length) {
    parentEl.textContent = '';
    return;
  }
  if (!hasRichScripts(tokens)) {
    parentEl.textContent = tokens.map(tk => tk.text).join('');
    return;
  }
  parentEl.textContent = '';
  const sz = isFinNum(lineSize) && lineSize > 0 ? lineSize : 14;
  const subShift = round1(sz * 0.25);
  const supShift = round1(-sz * 0.34);
  let curShift = 0;
  for (const tok of tokens) {
    const wantShift = tok.script === 'sub' ? subShift : tok.script === 'sup' ? supShift : 0;
    const delta = round1(wantShift - curShift);
    const attrs = {};
    if (tok.script) attrs['font-size'] = '72%';
    if (delta !== 0) attrs.dy = delta;
    const sp = svgEl('tspan', attrs, parentEl);
    sp.textContent = tok.text;
    curShift = wantShift;
  }
}

function writeSvgLines(t, text, cx, cy, size, subText) {
  t.textContent = '';
  const lines = String(text == null ? '' : text).split('\n');
  const subSize = size * 0.72;
  const items = lines.map(s => ({ s, size, cls: null }));
  if (subText != null && String(subText) !== '') {
    for (const sl of String(subText).split('\n')) {
      items.push({ s: sl, size: subSize, cls: 'sub' });
    }
  }
  const gap = size * 0.22;
  const total = items.reduce((a, it) => a + it.size, 0) + gap * (items.length - 1);
  let y = cy - total / 2;
  for (const it of items) {
    y += it.size;
    const ts = svgEl('tspan', { x: cx, y: round1(y - it.size * 0.14), 'font-size': round1(it.size) }, t);
    if (it.cls) ts.setAttribute('class', it.cls);
    writeRichSpanContent(ts, it.s, it.size);
    y += gap;
  }
}

function ptsAttr(pts) {
  return pts.map(p => `${round1(p[0])},${round1(p[1])}`).join(' ');
}

function buildBracePath(box, orient) {
  const { x, y, w, h } = box;
  const dir = orient || (h >= w ? 'right' : 'down');
  if (dir === 'right' || dir === 'left') {
    const xm = x + w * 0.5;
    const armX = dir === 'right' ? x : x + w;
    const tipX = dir === 'right' ? x + w : x;
    const cy = y + h * 0.5;
    const r = Math.min(w * 0.55, h * 0.22);
    const d1 = r * 0.3;
    return [
      `M${round1(armX)} ${round1(y)}`,
      `C${round1(xm)} ${round1(y)} ${round1(xm)} ${round1(y + d1)} ${round1(xm)} ${round1(y + r)}`,
      `L${round1(xm)} ${round1(cy - r)}`,
      `C${round1(xm)} ${round1(cy - d1)} ${round1(xm)} ${round1(cy)} ${round1(tipX)} ${round1(cy)}`,
      `C${round1(xm)} ${round1(cy)} ${round1(xm)} ${round1(cy + d1)} ${round1(xm)} ${round1(cy + r)}`,
      `L${round1(xm)} ${round1(y + h - r)}`,
      `C${round1(xm)} ${round1(y + h - d1)} ${round1(xm)} ${round1(y + h)} ${round1(armX)} ${round1(y + h)}`,
    ].join(' ');
  }
  const ym = y + h * 0.5;
  const isDown = dir === 'down' || dir === 'bottom';
  const armY = isDown ? y : y + h;
  const tipY = isDown ? y + h : y;
  const cx = x + w * 0.5;
  const r = Math.min(h * 0.55, w * 0.22);
  const d1 = r * 0.3;
  return [
    `M${round1(x)} ${round1(armY)}`,
    `C${round1(x)} ${round1(ym)} ${round1(x + d1)} ${round1(ym)} ${round1(x + r)} ${round1(ym)}`,
    `L${round1(cx - r)} ${round1(ym)}`,
    `C${round1(cx - d1)} ${round1(ym)} ${round1(cx)} ${round1(ym)} ${round1(cx)} ${round1(tipY)}`,
    `C${round1(cx)} ${round1(ym)} ${round1(cx + d1)} ${round1(ym)} ${round1(cx + r)} ${round1(ym)}`,
    `L${round1(x + w - r)} ${round1(ym)}`,
    `C${round1(x + w - d1)} ${round1(ym)} ${round1(x + w)} ${round1(ym)} ${round1(x + w)} ${round1(armY)}`,
  ].join(' ');
}

function buildCylinderGeom(box, orient) {
  const { x, y, w, h } = box;
  const dir = orient || (w >= h ? 'right' : 'down');
  if (dir === 'down' || dir === 'up') {
    const rx = w / 2;
    const ry = clamp(Math.min(h * 0.16, w * 0.22), 5, 16);
    const bodyD = [
      `M${round1(x)} ${round1(y + ry)}`,
      `A${round1(rx)} ${round1(ry)} 0 0 1 ${round1(x + w)} ${round1(y + ry)}`,
      `L${round1(x + w)} ${round1(y + h - ry)}`,
      `A${round1(rx)} ${round1(ry)} 0 0 1 ${round1(x)} ${round1(y + h - ry)} Z`,
    ].join(' ');
    const capCy = dir === 'down' ? y + ry : y + h - ry;
    const tyShift = h > ry * 3.2 ? (dir === 'down' ? ry * 0.35 : -ry * 0.35) : 0;
    return { bodyD, capCx: x + rx, capCy, capRx: rx, capRy: ry, txShift: 0, tyShift };
  }
  const rx = clamp(Math.min(w * 0.14, h * 0.24), 5, 16);
  const ry = h / 2;
  const bodyD = [
    `M${round1(x + rx)} ${round1(y)}`,
    `L${round1(x + w - rx)} ${round1(y)}`,
    `A${round1(rx)} ${round1(ry)} 0 0 1 ${round1(x + w - rx)} ${round1(y + h)}`,
    `L${round1(x + rx)} ${round1(y + h)}`,
    `A${round1(rx)} ${round1(ry)} 0 0 1 ${round1(x + rx)} ${round1(y)} Z`,
  ].join(' ');
  const capCx = dir === 'right' ? x + w - rx : x + rx;
  const txShift = w > rx * 3.5 ? (dir === 'right' ? -rx * 0.35 : rx * 0.35) : 0;
  return { bodyD, capCx, capCy: y + ry, capRx: rx, capRy: ry, txShift, tyShift: 0 };
}

function drawShapePrimitive(parent, sh, box, e, clsName) {
  const { x, y, w, h } = box;
  if (sh === 'circle' || sh === 'xor' || sh === 'dot') {
    const cls = sh === 'dot' && clsName === 'shape' ? 'shape dot-fill' : clsName;
    return svgEl('ellipse', {
      class: cls,
      cx: round1(x + w / 2),
      cy: round1(y + h / 2),
      rx: round1(w / 2),
      ry: round1(h / 2),
    }, parent);
  }
  if (sh === 'diamond') {
    return svgEl('polygon', {
      class: clsName,
      points: `${round1(x + w / 2)},${round1(y)} ${round1(x + w)},${round1(y + h / 2)} ${round1(x + w / 2)},${round1(y + h)} ${round1(x)},${round1(y + h / 2)}`,
    }, parent);
  }
  if (sh === 'hexagon') {
    return svgEl('polygon', {
      class: clsName,
      points: ptsAttr(hexagonPoints(box, { orient: e.orient })),
    }, parent);
  }
  if (sh === 'mux') {
    return svgEl('polygon', {
      class: clsName,
      points: ptsAttr(muxPoints(box, { orient: e.orient })),
    }, parent);
  }
  if (sh === 'cylinder') {
    const cyl = buildCylinderGeom(box, e.orient);
    return svgEl('path', { class: clsName, d: cyl.bodyD }, parent);
  }
  if (sh === 'brace') {
    const cls = clsName === 'shape' ? 'shape brace-path' : clsName;
    return svgEl('path', { class: cls, d: buildBracePath(box, e.orient) }, parent);
  }
  if (sh === 'bar') {
    return svgEl('rect', { class: clsName, x: round1(x), y: round1(y), width: round1(w), height: round1(h), rx: 0, ry: 0 }, parent);
  }
  const r = svgEl('rect', { class: clsName, x: round1(x), y: round1(y), width: round1(w), height: round1(h) }, parent);
  if (sh === 'pill' && !e.sharp) r.style.rx = round1(h / 2) + 'px';
  return r;
}

function slicePolyline(pts, trimStart, trimEnd) {
  let arrPts = pts.map(p => [p[0], p[1]]);
  const trimFront = (list, dist) => {
    let rem = dist;
    while (list.length > 2 && rem > 0) {
      const L = Math.hypot(list[1][0] - list[0][0], list[1][1] - list[0][1]);
      if (rem >= L - 0.2) {
        rem -= L;
        list.shift();
      } else {
        const k = rem / L;
        list[0] = [list[0][0] + (list[1][0] - list[0][0]) * k, list[0][1] + (list[1][1] - list[0][1]) * k];
        rem = 0;
      }
    }
    if (list.length === 2 && rem > 0) {
      const L = Math.hypot(list[1][0] - list[0][0], list[1][1] - list[0][1]);
      if (L > 0.5) {
        const k = Math.min(0.48, rem / L);
        list[0] = [list[0][0] + (list[1][0] - list[0][0]) * k, list[0][1] + (list[1][1] - list[0][1]) * k];
      }
    }
    return list;
  };
  if (trimStart > 0) arrPts = trimFront(arrPts, trimStart);
  if (trimEnd > 0) arrPts = trimFront(arrPts.reverse(), trimEnd).reverse();
  return arrPts;
}

function miterOffsetPts(pts, off) {
  const n = pts.length;
  if (n < 2) return pts.map(p => [p[0], p[1]]);
  const segNorm = [];
  for (let i = 0; i < n - 1; i++) {
    const dx = pts[i + 1][0] - pts[i][0];
    const dy = pts[i + 1][1] - pts[i][1];
    const L = Math.hypot(dx, dy) || 1;
    segNorm.push([-dy / L, dx / L]);
  }
  const out = [];
  for (let i = 0; i < n; i++) {
    if (i === 0) {
      const [nx, ny] = segNorm[0];
      out.push([pts[0][0] + nx * off, pts[0][1] + ny * off]);
    } else if (i === n - 1) {
      const [nx, ny] = segNorm[n - 2];
      out.push([pts[i][0] + nx * off, pts[i][1] + ny * off]);
    } else {
      const n0 = segNorm[i - 1];
      const n1 = segNorm[i];
      const bx = n0[0] + n1[0];
      const by = n0[1] + n1[1];
      const bLen = Math.hypot(bx, by);
      if (bLen < 1e-4) {
        out.push([pts[i][0] + n0[0] * off, pts[i][1] + n0[1] * off]);
      } else {
        const ux = bx / bLen;
        const uy = by / bLen;
        const dot = ux * n0[0] + uy * n0[1];
        const scale = dot > 0.35 ? Math.min(2.0, 1 / dot) : 1;
        out.push([pts[i][0] + ux * off * scale, pts[i][1] + uy * off * scale]);
      }
    }
  }
  return out;
}

function buildBlockArrowD(wirePts, halfW, headHalfW, headLen, hasStart, hasEnd) {
  const clean = dedupePoints(wirePts, { minDist: 0.25 });
  if (clean.length < 2) return '';
  const total = polylineLength(clean);
  if (!(total > 0.5)) return '';

  const maxHead = hasStart && hasEnd ? total * 0.28 : total * 0.38;
  const hLen = Math.min(headLen, maxHead);
  const shaft = slicePolyline(clean, hasStart ? hLen : 0, hasEnd ? hLen : 0);
  const left = miterOffsetPts(shaft, -halfW);
  const right = miterOffsetPts(shaft, halfW);

  const startTip = clean[0];
  const endTip = clean[clean.length - 1];
  const sDx = shaft[1][0] - shaft[0][0];
  const sDy = shaft[1][1] - shaft[0][1];
  const sL = Math.hypot(sDx, sDy) || 1;
  const sNx = -sDy / sL;
  const sNy = sDx / sL;

  const eIdx = shaft.length - 1;
  const eDx = shaft[eIdx][0] - shaft[eIdx - 1][0];
  const eDy = shaft[eIdx][1] - shaft[eIdx - 1][1];
  const eL = Math.hypot(eDx, eDy) || 1;
  const eNx = -eDy / eL;
  const eNy = eDx / eL;

  const poly = [];
  if (hasStart) {
    poly.push(startTip);
    poly.push([shaft[0][0] - sNx * headHalfW, shaft[0][1] - sNy * headHalfW]);
  }
  for (const p of left) poly.push(p);
  if (hasEnd) {
    poly.push([shaft[eIdx][0] - eNx * headHalfW, shaft[eIdx][1] - eNy * headHalfW]);
    poly.push(endTip);
    poly.push([shaft[eIdx][0] + eNx * headHalfW, shaft[eIdx][1] + eNy * headHalfW]);
  }
  for (let i = right.length - 1; i >= 0; i--) poly.push(right[i]);
  if (hasStart) {
    poly.push([shaft[0][0] + sNx * headHalfW, shaft[0][1] + sNy * headHalfW]);
  }
  return 'M' + poly.map(p => `${round1(p[0])} ${round1(p[1])}`).join(' L') + ' Z';
}
__exports.SVG_NS = SVG_NS;
__exports.svgEl = svgEl;
__exports.kindVar = kindVar;
__exports.writeRichSpanContent = writeRichSpanContent;
__exports.writeSvgLines = writeSvgLines;
__exports.ptsAttr = ptsAttr;
__exports.buildBracePath = buildBracePath;
__exports.buildCylinderGeom = buildCylinderGeom;
__exports.drawShapePrimitive = drawShapePrimitive;
__exports.buildBlockArrowD = buildBlockArrowD;
};
__mods["player/svg-wave.mjs"] = function(__exports, __req) {
// Declarative protocol timing waveform track & cycle-grid renderer
// (<g class="L-wave-grid"> + <g class="el wave">).
// Supports both WaveDrom compact character strings (`wave` + `data` + `period` + `phase` + `ticks`)
// and legacy `segments` arrays with 100% backward compatibility.

const { arr, clamp, isFinNum, round1 } = __req("core/model.mjs");
const { estimateTextWidth } = __req("core/text.mjs");
const { waveLabelBox, waveTrackBox } = __req("core/geometry.mjs");
const { effectiveWaveCycleW, formatWaveTickLabel, parseWaveTokens, shouldShowWaveTicks, waveDataSlotVar, waveTotalCycles } = __req("core/wave.mjs");
const { kindVar, ptsAttr, svgEl, writeRichSpanContent, writeSvgLines } = __req("player/svg-primitives.mjs");

/**
 * Render background vertical sampling grid lines (`.wave-grid`) and top cycle rulers (`.wave-tick`)
 * across co-aligned bands of `wave` tracks in `layers.waveGrid` (behind `.wave` strokes & envelopes).
 */
function drawWaveBandsGrid(ctx, waves) {
  const { layers, base } = ctx;
  const hostLayer = layers.waveGrid || layers.groups;
  if (!hostLayer || !Array.isArray(waves) || !waves.length) return;
  let gridGroup = null;
  const ensureGridGroup = () => {
    if (!gridGroup) gridGroup = svgEl('g', { class: 'L-wave-grid' }, hostLayer);
    return gridGroup;
  };

  // Group co-aligned wave tracks sharing the same t=0 X origin
  const bands = [];
  for (const wv of waves) {
    if (!wv || wv.hidden) continue;
    const tb = wv._box || waveTrackBox(wv, base);
    if (!tb || !(tb.w > 0)) continue;
    const found = bands.find(b => Math.abs(b.x - tb.x) <= 2);
    if (found) {
      found.items.push({ wv, tb });
    } else {
      bands.push({ x: tb.x, items: [{ wv, tb }] });
    }
  }

  for (const band of bands) {
    band.items.sort((a, b) => a.tb.y - b.tb.y);
    const orderedWaves = band.items.map(it => it.wv);
    const topItem = band.items[0];
    const botItem = band.items[band.items.length - 1];
    const topWave = topItem.wv;

    const hasWaveStr = orderedWaves.some(w => typeof w.wave === 'string' && w.wave.length > 0);
    const hasClkSeg = orderedWaves.some(w => Array.isArray(w.segments) && w.segments.some(s => s && s.type === 'clk'));
    const showTicks = Boolean(topWave._showTicks || shouldShowWaveTicks(topWave, orderedWaves.length));
    const showGrid = topWave.ticks !== false && (hasWaveStr || hasClkSeg || showTicks);
    if (!showGrid && !showTicks) continue;

    const cw = effectiveWaveCycleW(topWave, base);
    if (!(cw > 4)) continue;

    let maxCycles = 0;
    for (const it of band.items) {
      const c = waveTotalCycles(it.wv);
      if (c > maxCycles) maxCycles = c;
    }
    const intCycles = Math.max(1, Math.round(maxCycles));
    const x0 = topItem.tb.x;
    const maxRightX = Math.max(...band.items.map(it => it.tb.x + it.tb.w));

    if (showGrid) {
      const yGridTop = round1(topItem.tb.y - 3);
      const yGridBot = round1(botItem.tb.y + botItem.tb.h + 3);
      for (let c = 0; c <= intCycles; c++) {
        const gx = round1(x0 + c * cw);
        if (gx > maxRightX + 2) break;
        svgEl('line', {
          class: 'wave-grid',
          x1: gx,
          y1: yGridTop,
          x2: gx,
          y2: yGridBot,
        }, ensureGridGroup());
      }
    }

    if (showTicks) {
      const tickSize = round1(clamp(base * 0.72, 10, 12.5));
      const ty = round1(topItem.tb.y - 7);
      for (let c = 0; c < intCycles; c++) {
        const tx = round1(x0 + (c + 0.5) * cw);
        if (tx > maxRightX + cw * 0.45) break;
        const t = svgEl('text', {
          class: 'wave-tick',
          x: tx,
          y: ty,
          'font-size': tickSize,
          'text-anchor': 'middle',
        }, ensureGridGroup());
        t.textContent = formatWaveTickLabel(topWave, c);
      }
    }
  }
}

function appendHatchLines(g, lx0, lx1, yTop, yBot, innerH) {
  if (!(lx1 > lx0 + 2)) return;
  const pitch = Math.max(6, Math.round(innerH * 0.42));
  const dxSpan = innerH * 0.48;
  const hCmds = [];
  for (let sx = lx0 - dxSpan; sx < lx1; sx += pitch) {
    const ax = sx;
    const bx = sx + dxSpan;
    const u0 = Math.max(0, (lx0 - ax) / dxSpan);
    const u1 = Math.min(1, (lx1 - ax) / dxSpan);
    if (u1 > u0 + 0.02) {
      const px0 = ax + (bx - ax) * u0;
      const py0 = yBot + (yTop - yBot) * u0;
      const px1 = ax + (bx - ax) * u1;
      const py1 = yBot + (yTop - yBot) * u1;
      hCmds.push(`M${round1(px0)} ${round1(py0)} L${round1(px1)} ${round1(py1)}`);
    }
  }
  if (hCmds.length) svgEl('path', { class: 'wave-hatch', d: hCmds.join(' ') }, g);
}

function appendClockSquareWave(g, {
  x0,
  pulses,
  cw,
  yTop,
  yBot,
  yMid,
  innerH,
  posedge = true,
  arrowEdge = false,
  highlight = false,
}) {
  const hiFillCmds = [];
  const clkCmds = [];
  const arrCmds = [];
  const aw = clamp(innerH * 0.14, 2.2, 3.3);
  const ah = clamp(innerH * 0.19, 2.8, 4.2);

  for (let i = 0; i < pulses; i++) {
    const cx0 = x0 + i * cw;
    const cx1 = cx0 + cw;
    const cm = cx0 + cw * 0.5;

    if (posedge) {
      hiFillCmds.push(
        `M${round1(cx0)} ${round1(yBot)} L${round1(cx0)} ${round1(yTop)} L${round1(cm)} ${round1(yTop)} L${round1(cm)} ${round1(yBot)} Z`
      );
      if (i === 0) {
        clkCmds.push(`M${round1(cx0)} ${round1(yBot)}`);
      }
      clkCmds.push(
        `L${round1(cx0)} ${round1(yTop)} L${round1(cm)} ${round1(yTop)} L${round1(cm)} ${round1(yBot)} L${round1(cx1)} ${round1(yBot)}`
      );
      if (arrowEdge) {
        arrCmds.push(
          `M${round1(cx0)} ${round1(yMid - ah)} L${round1(cx0 - aw)} ${round1(yMid + ah * 0.72)} L${round1(cx0 + aw)} ${round1(yMid + ah * 0.72)} Z`
        );
      }
    } else {
      hiFillCmds.push(
        `M${round1(cm)} ${round1(yBot)} L${round1(cm)} ${round1(yTop)} L${round1(cx1)} ${round1(yTop)} L${round1(cx1)} ${round1(yBot)} Z`
      );
      if (i === 0) {
        clkCmds.push(`M${round1(cx0)} ${round1(yTop)}`);
      }
      clkCmds.push(
        `L${round1(cx0)} ${round1(yBot)} L${round1(cm)} ${round1(yBot)} L${round1(cm)} ${round1(yTop)} L${round1(cx1)} ${round1(yTop)}`
      );
      if (arrowEdge) {
        arrCmds.push(
          `M${round1(cx0)} ${round1(yMid + ah)} L${round1(cx0 - aw)} ${round1(yMid - ah * 0.72)} L${round1(cx0 + aw)} ${round1(yMid - ah * 0.72)} Z`
        );
      }
    }
  }

  if (hiFillCmds.length) {
    svgEl('path', { class: 'wave-hi-fill', d: hiFillCmds.join(' ') }, g);
  }
  svgEl('path', {
    class: 'wave-clk' + (highlight ? ' is-hi' : ''),
    d: clkCmds.join(' '),
  }, g);
  if (arrCmds.length) {
    svgEl('path', { class: 'wave-edge-arr', d: arrCmds.join(' ') }, g);
  }
}

function appendGapBreak(g, mx, sw, yTop, yBot, innerH) {
  const sGap = Math.min(sw * 0.16, 3.8);
  const amp = Math.min(sw * 0.12, 2.8);
  const y0 = yTop - 2.5;
  const y1 = yBot + 2.5;
  const ym = (y0 + y1) / 2;
  const waveBreak = cx =>
    `M${round1(cx)} ${round1(y0)} Q${round1(cx + amp)} ${round1((y0 + ym) / 2)} ${round1(cx)} ${round1(ym)} Q${round1(cx - amp)} ${round1((ym + y1) / 2)} ${round1(cx)} ${round1(y1)}`;
  svgEl('path', {
    class: 'wave-gap',
    d: `${waveBreak(mx - sGap)} ${waveBreak(mx + sGap)}`,
  }, g);
}

/**
 * Render WaveDrom compact string (`e.wave`) into `<g class="el wave">` with slew-matched
 * single-bit & multi-bit transitions, breathing high-fills, and slot-colored data beats.
 */
function renderWaveDromStringTrack(g, e, { x, yTop, yBot, yMid, innerH, base, queueSegLabel }) {
  const cw = effectiveWaveCycleW(e, base);
  const tokens = parseWaveTokens(e.wave, arr(e.data), e.period, e.phase);
  if (!tokens.length) return;

  const halfSlew = clamp(cw * 0.045, 2.2, 3.8);
  const isSingleBit = tok => tok && (tok.kind === 'level' || tok.kind === 'z');
  const singleBitY = tok => {
    if (!tok) return null;
    if (tok.kind === 'level') return tok.level === 'high' ? yTop : yBot;
    if (tok.kind === 'z') return yMid;
    return null;
  };

  let strokeCmds = [];
  const flushStroke = () => {
    if (!strokeCmds.length) return;
    svgEl('path', { class: 'wave-stroke', d: strokeCmds.join(' ') }, g);
    strokeCmds = [];
  };

  const hiFillCmds = [];
  const edgeArrCmds = [];
  const zCmds = [];
  const aw = clamp(innerH * 0.14, 2.2, 3.2);
  const ah = clamp(innerH * 0.18, 2.6, 4.0);

  // First pass for background high-level fills so `.wave-hi-fill` always renders behind `.wave-stroke`
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok.kind !== 'level' || tok.level !== 'high') continue;
    const x0 = x + tok.t0 * cw;
    const x1 = x + tok.t1 * cw;
    const prev = i > 0 ? tokens[i - 1] : null;
    const next = i < tokens.length - 1 ? tokens[i + 1] : null;
    const prevFromLow = prev && prev.kind === 'level' && prev.level === 'low';
    const nextToLow = next && next.kind === 'level' && next.level === 'low';
    const prevSlew = isSingleBit(prev) && singleBitY(prev) !== yTop;
    const nextSlew = isSingleBit(next) && singleBitY(next) !== yTop;
    const topL = prevSlew ? x0 + halfSlew : x0;
    const botL = prevFromLow ? x0 - halfSlew : topL;
    const topR = nextSlew ? x1 - halfSlew : x1;
    const botR = nextToLow ? x1 + halfSlew : topR;
    if (topR > topL) {
      hiFillCmds.push(
        `M${round1(botL)} ${round1(yBot)} L${round1(topL)} ${round1(yTop)} L${round1(topR)} ${round1(yTop)} L${round1(botR)} ${round1(yBot)} Z`
      );
    }
  }
  if (hiFillCmds.length) {
    svgEl('path', { class: 'wave-hi-fill', d: hiFillCmds.join(' ') }, g);
  }

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const x0 = x + tok.t0 * cw;
    const x1 = x + tok.t1 * cw;
    const sw = Math.max(1, x1 - x0);
    const prev = i > 0 ? tokens[i - 1] : null;
    const next = i < tokens.length - 1 ? tokens[i + 1] : null;

    if (tok.kind === 'clk') {
      flushStroke();
      appendClockSquareWave(g, {
        x0,
        pulses: tok.pulses,
        cw: cw * tok.period,
        yTop,
        yBot,
        yMid,
        innerH,
        posedge: tok.posedge,
        arrowEdge: tok.arrowEdge,
        highlight: false,
      });
    } else if (tok.kind === 'level' || tok.kind === 'z') {
      const sy = singleBitY(tok);
      const prevY = isSingleBit(prev) ? singleBitY(prev) : null;
      const nextY = isSingleBit(next) ? singleBitY(next) : null;
      const hasStartSlew = prevY != null && Math.abs(prevY - sy) > 0.5;
      const hasEndSlew = nextY != null && Math.abs(nextY - sy) > 0.5;

      const flatStart = hasStartSlew ? Math.min(x1, x0 + halfSlew) : x0;
      const flatEnd = hasEndSlew ? Math.max(flatStart, x1 - halfSlew) : x1;

      if (tok.kind === 'z') {
        if (hasStartSlew) {
          strokeCmds.push(`L${round1(flatStart)} ${round1(sy)}`);
        }
        flushStroke();
        zCmds.push(`M${round1(flatStart)} ${round1(sy)} L${round1(flatEnd)} ${round1(sy)}`);
        if (hasEndSlew) {
          strokeCmds.push(`M${round1(flatEnd)} ${round1(sy)}`);
        }
      } else {
        if (!strokeCmds.length) {
          if (hasStartSlew) {
            strokeCmds.push(`M${round1(x0 - halfSlew)} ${round1(prevY)} L${round1(flatStart)} ${round1(sy)}`);
          } else if (prev && (prev.kind === 'data' || prev.kind === 'x')) {
            strokeCmds.push(`M${round1(x0)} ${round1(yMid)} L${round1(Math.min(x1, x0 + halfSlew))} ${round1(sy)}`);
          } else {
            strokeCmds.push(`M${round1(flatStart)} ${round1(sy)}`);
          }
        } else if (hasStartSlew) {
          strokeCmds.push(`L${round1(flatStart)} ${round1(sy)}`);
        }

        const endTargetX = (next && (next.kind === 'data' || next.kind === 'x'))
          ? Math.max(flatStart, x1 - halfSlew)
          : flatEnd;
        strokeCmds.push(`L${round1(endTargetX)} ${round1(sy)}`);
        if (next && (next.kind === 'data' || next.kind === 'x')) {
          strokeCmds.push(`L${round1(x1)} ${round1(yMid)}`);
        }

        if (tok.arrowEdge && hasStartSlew) {
          const isRise = sy < prevY;
          edgeArrCmds.push(
            isRise
              ? `M${round1(x0)} ${round1(yMid - ah)} L${round1(x0 - aw)} ${round1(yMid + ah * 0.72)} L${round1(x0 + aw)} ${round1(yMid + ah * 0.72)} Z`
              : `M${round1(x0)} ${round1(yMid + ah)} L${round1(x0 - aw)} ${round1(yMid - ah * 0.72)} L${round1(x0 + aw)} ${round1(yMid - ah * 0.72)} Z`
          );
        }
      }
    } else if (tok.kind === 'data') {
      flushStroke();
      const taper = Math.min(sw * 0.22, halfSlew * 1.45, 6);
      const poly = [
        [x0, yMid],
        [x0 + taper, yTop],
        [x1 - taper, yTop],
        [x1, yMid],
        [x1 - taper, yBot],
        [x0 + taper, yBot],
      ];
      const polyEl = svgEl('polygon', {
        class: 'wave-data',
        points: ptsAttr(poly),
      }, g);
      const slotVar = waveDataSlotVar(tok.slotCode);
      if (slotVar) {
        polyEl.style.setProperty('--k', slotVar);
      }
      if (tok.label) {
        queueSegLabel(tok.label, (x0 + x1) / 2, yMid);
      }
    } else if (tok.kind === 'x') {
      flushStroke();
      const taper = Math.min(sw * 0.22, halfSlew * 1.45, 6);
      const poly = [
        [x0, yMid],
        [x0 + taper, yTop],
        [x1 - taper, yTop],
        [x1, yMid],
        [x1 - taper, yBot],
        [x0 + taper, yBot],
      ];
      svgEl('polygon', { class: 'wave-x', points: ptsAttr(poly) }, g);
      appendHatchLines(g, x0 + taper, x1 - taper, yTop, yBot, innerH);
    } else if (tok.kind === 'gap') {
      flushStroke();
      const mx = (x0 + x1) / 2;
      const prevY = isSingleBit(prev) ? singleBitY(prev) : null;
      const nextY = isSingleBit(next) ? singleBitY(next) : null;
      if (prevY != null) {
        svgEl('path', { class: 'wave-stroke', d: `M${round1(x0)} ${round1(prevY)} L${round1(mx - 4)} ${round1(prevY)}` }, g);
      }
      if (nextY != null) {
        svgEl('path', { class: 'wave-stroke', d: `M${round1(mx + 4)} ${round1(nextY)} L${round1(x1)} ${round1(nextY)}` }, g);
      }
      appendGapBreak(g, mx, sw, yTop, yBot, innerH);
    }
  }

  flushStroke();
  if (zCmds.length) {
    svgEl('path', { class: 'wave-stroke wave-z', d: zCmds.join(' ') }, g);
  }
  if (edgeArrCmds.length) {
    svgEl('path', { class: 'wave-edge-arr', d: edgeArrCmds.join(' ') }, g);
  }
}

function drawWave(ctx, e) {
  const { layers, kinds, base, gMap } = ctx;
  const tb = e._box || waveTrackBox(e, base);
  const { x, y, w, h } = tb;
  const g = svgEl('g', { class: 'el wave', 'data-id': e.id }, layers.nodes);
  g.style.setProperty('--k', kindVar(kinds, e.kind));

  // Invisible bounds rect
  svgEl('rect', {
    class: 'wave-track',
    x: round1(x),
    y: round1(y),
    width: round1(w),
    height: round1(h),
    fill: 'none',
    stroke: 'none',
  }, g);

  const waveLbls = [];
  const railSize = isFinNum(e.size) && e.size > 0 ? e.size : base * 0.9;
  if (e.label) {
    const lx = x - 10;
    const cy = y + h / 2;
    const t = svgEl('text', {
      class: 'lbl wave-rail-lbl',
      'font-size': round1(railSize),
      'text-anchor': 'end',
    }, g);
    const lines = String(e.label).split('\n');
    if (lines.length > 1) {
      writeSvgLines(t, e.label, round1(lx), round1(cy), railSize);
    } else {
      t.setAttribute('x', round1(lx));
      t.setAttribute('y', round1(cy + railSize * 0.35));
      writeRichSpanContent(t, e.label, railSize);
    }
    waveLbls.push({ el: t, fallback: waveLabelBox(e, base) });
  }

  const padY = Math.max(2, h * 0.14);
  const yTop = y + padY;
  const yBot = y + h - padY;
  const yMid = y + h / 2;
  const innerH = Math.max(4, yBot - yTop);
  const segLabelSize = Math.min(railSize * 0.92, innerH * 0.64);

  const pendingLabels = [];
  const queueSegLabel = (label, lx, ly) => {
    if (label == null || String(label) === '') return;
    pendingLabels.push({ label, lx, ly });
  };

  if (typeof e.wave === 'string' && e.wave.length > 0) {
    renderWaveDromStringTrack(g, e, { x, yTop, yBot, yMid, innerH, base, queueSegLabel });
  } else {
    const levelToY = (lv, fallbackY) => {
      if (lv === 'high') return yTop;
      if (lv === 'low') return yBot;
      if (lv === 'mid') return yMid;
      if (isFinNum(lv)) return yBot - clamp(lv, 0, 1) * (yBot - yTop);
      return fallbackY;
    };

    let cx = x;
    let prevSingleY = null;
    let strokeCmds = [];
    const flushStroke = () => {
      if (!strokeCmds.length) return;
      svgEl('path', { class: 'wave-stroke', d: strokeCmds.join(' ') }, g);
      strokeCmds = [];
    };

    for (const seg of arr(e.segments)) {
      if (!seg || !isFinNum(seg.w) || !(seg.w > 0)) continue;
      const sw = seg.w;
      const x0 = cx;
      const x1 = cx + sw;
      const st = seg.type || 'mid';

      if (st === 'high' || st === 'low' || st === 'mid') {
        const sy = st === 'high' ? yTop : st === 'low' ? yBot : yMid;
        if (seg.highlight) {
          svgEl('rect', {
            class: 'wave-hi',
            x: round1(x0),
            y: round1(yTop),
            width: round1(sw),
            height: round1(innerH),
          }, g);
        } else if (st === 'high') {
          svgEl('rect', {
            class: 'wave-hi-fill',
            x: round1(x0),
            y: round1(yTop),
            width: round1(sw),
            height: round1(innerH),
          }, g);
        }
        const slew = Math.min(3.2, sw * 0.14);
        if (prevSingleY == null) {
          strokeCmds.push(`M${round1(x0)} ${round1(sy)} L${round1(x1)} ${round1(sy)}`);
        } else {
          if (Math.abs(prevSingleY - sy) > 0.5) {
            strokeCmds.push(`L${round1(x0 + slew)} ${round1(sy)}`);
          }
          strokeCmds.push(`L${round1(x1)} ${round1(sy)}`);
        }
        prevSingleY = sy;
        if (seg.label) {
          const ly = st === 'high' ? yMid + innerH * 0.08 : st === 'low' ? yMid - innerH * 0.08 : yTop + innerH * 0.25;
          queueSegLabel(seg.label, x0 + sw / 2, ly);
        }
      } else if (st === 'ramp') {
        const yFrom = levelToY(seg.from, prevSingleY != null ? prevSingleY : yMid);
        const yTo = levelToY(seg.to, yMid);
        if (seg.highlight) {
          svgEl('rect', {
            class: 'wave-hi',
            x: round1(x0),
            y: round1(yTop),
            width: round1(sw),
            height: round1(innerH),
          }, g);
        }
        if (prevSingleY == null) {
          strokeCmds.push(`M${round1(x0)} ${round1(yFrom)} L${round1(x1)} ${round1(yTo)}`);
        } else {
          if (Math.abs(prevSingleY - yFrom) > 0.5) {
            strokeCmds.push(`L${round1(x0)} ${round1(yFrom)}`);
          }
          strokeCmds.push(`L${round1(x1)} ${round1(yTo)}`);
        }
        prevSingleY = yTo;
        if (seg.label) queueSegLabel(seg.label, x0 + sw / 2, yMid);
      } else if (st === 'data') {
        flushStroke();
        const taper = Math.min(sw * 0.22, innerH * 0.34, 7);
        const poly = [
          [x0, yMid],
          [x0 + taper, yTop],
          [x1 - taper, yTop],
          [x1, yMid],
          [x1 - taper, yBot],
          [x0 + taper, yBot],
        ];
        svgEl('polygon', {
          class: 'wave-data' + (seg.highlight ? ' is-hi' : ''),
          points: ptsAttr(poly),
        }, g);
        if (seg.label) queueSegLabel(seg.label, x0 + sw / 2, yMid);
        prevSingleY = null;
      } else if (st === 'clk') {
        flushStroke();
        const count = isFinNum(seg.cycles) && seg.cycles > 0
          ? Math.max(1, Math.round(seg.cycles))
          : Math.max(1, Math.round(sw / (h * 0.85)));
        appendClockSquareWave(g, {
          x0,
          pulses: count,
          cw: sw / count,
          yTop,
          yBot,
          yMid,
          innerH,
          posedge: true,
          arrowEdge: false,
          highlight: Boolean(seg.highlight),
        });
        if (seg.label) queueSegLabel(seg.label, x0 + sw / 2, yMid);
        prevSingleY = null;
      } else if (st === 'x') {
        flushStroke();
        const taper = Math.min(sw * 0.22, innerH * 0.34, 7);
        const poly = [
          [x0, yMid],
          [x0 + taper, yTop],
          [x1 - taper, yTop],
          [x1, yMid],
          [x1 - taper, yBot],
          [x0 + taper, yBot],
        ];
        svgEl('polygon', { class: 'wave-x', points: ptsAttr(poly) }, g);
        appendHatchLines(g, x0 + taper, x1 - taper, yTop, yBot, innerH);
        if (seg.label) queueSegLabel(seg.label, x0 + sw / 2, yMid);
        prevSingleY = null;
      } else if (st === 'gap') {
        flushStroke();
        const mx = x0 + sw / 2;
        appendGapBreak(g, mx, sw, yTop, yBot, innerH);
        if (seg.label) queueSegLabel(seg.label, mx, yMid);
        prevSingleY = null;
      }

      cx = x1;
    }
    flushStroke();
  }

  for (const pl of pendingLabels) {
    const t = svgEl('text', {
      class: 'wave-lbl',
      'font-size': round1(segLabelSize),
      'text-anchor': 'middle',
    }, g);
    const lines = String(pl.label).split('\n');
    if (lines.length > 1) {
      writeSvgLines(t, pl.label, round1(pl.lx), round1(pl.ly), segLabelSize);
    } else {
      t.setAttribute('x', round1(pl.lx));
      t.setAttribute('y', round1(pl.ly + segLabelSize * 0.34));
      writeRichSpanContent(t, pl.label, segLabelSize);
    }
    const lw = Math.max(...lines.map(s => estimateTextWidth(s, segLabelSize)));
    const lh = lines.length * segLabelSize * 1.25;
    waveLbls.push({ el: t, fallback: { x: pl.lx - lw / 2, y: pl.ly - lh / 2, w: lw, h: lh } });
  }

  e._waveLbls = waveLbls;
  gMap[e.id] = g;
}
__exports.drawWaveBandsGrid = drawWaveBandsGrid;
__exports.drawWave = drawWave;
};
__mods["player/svg-groups.mjs"] = function(__exports, __req) {
// SVG group rendering, containment-depth paint sorting, ancestor on-solid detection, and memberships.
// ZERO node:* imports, ZERO runtime dependencies, ZERO layout imports.
const { arr, isFinNum, round1 } = __req("core/model.mjs");
const { estimateTextWidth, groupLabelBox } = __req("core/text.mjs");
const { kindVar, svgEl, writeRichSpanContent, writeSvgLines } = __req("player/svg-primitives.mjs");

const EPS = 1e-6;

function isStrictlyContained(inner, outer, outerArea) {
  return Boolean(
    inner &&
    outer &&
    inner.x >= outer.x - EPS &&
    inner.y >= outer.y - EPS &&
    inner.x + inner.w <= outer.x + outer.w + EPS &&
    inner.y + inner.h <= outer.y + outer.h + EPS &&
    inner.w * inner.h < outerArea - EPS
  );
}

/**
 * Sort groups in SVG paint order so container ancestors always paint BEFORE nested children
 * regardless of exact areas or overlay ordering:
 *   1. Containment depth ascending (root groups -> inner subgroups)
 *   2. Bounding-box area descending (larger backdrop groups first at equal depth)
 *   3. Original element order ascending
 */
function sortGroupsForPaint(groups) {
  if (!Array.isArray(groups) || groups.length <= 1) return [...arr(groups)];

  const groupById = new Map();
  const origIdx = new Map();
  groups.forEach((g, i) => {
    if (g && g.id) groupById.set(g.id, g);
    origIdx.set(g, i);
  });

  const parentsOf = new Map();
  for (const g of groups) {
    if (g && g.id) parentsOf.set(g.id, new Set());
  }

  for (const p of groups) {
    if (!p || !p.id) continue;
    if (Array.isArray(p.contains)) {
      for (const cid of p.contains) {
        if (cid !== p.id && groupById.has(cid)) {
          parentsOf.get(cid).add(p.id);
        }
      }
    } else if (p._box) {
      const pArea = p._box.w * p._box.h;
      for (const c of groups) {
        if (!c || c === p || !c.id || !c._box) continue;
        if (isStrictlyContained(c._box, p._box, pArea)) {
          parentsOf.get(c.id).add(p.id);
        }
      }
    }
  }

  const depthCache = new Map();
  const depthOf = (gid, seen = new Set()) => {
    if (depthCache.has(gid)) return depthCache.get(gid);
    if (seen.has(gid)) return 0;
    seen.add(gid);
    let maxParentDepth = -1;
    for (const pid of parentsOf.get(gid) || []) {
      maxParentDepth = Math.max(maxParentDepth, depthOf(pid, seen));
    }
    seen.delete(gid);
    const d = maxParentDepth + 1;
    depthCache.set(gid, d);
    return d;
  };

  return [...groups].sort((a, b) => {
    const da = a && a.id ? depthOf(a.id) : 0;
    const db = b && b.id ? depthOf(b.id) : 0;
    if (da !== db) return da - db;
    const areaA = a?._box ? a._box.w * a._box.h : 0;
    const areaB = b?._box ? b._box.w * b._box.h : 0;
    if (Math.abs(areaB - areaA) > EPS) return areaB - areaA;
    return (origIdx.get(a) ?? 0) - (origIdx.get(b) ?? 0);
  });
}

function pointInBox(px, py, box) {
  return Boolean(
    box &&
    px >= box.x - EPS &&
    px <= box.x + box.w + EPS &&
    py >= box.y - EPS &&
    py <= box.y + box.h + EPS
  );
}

function resolveGroupLabelOnSolid(ctx, e, pos, hasExactLabelPt, box, size) {
  const isOutside = hasExactLabelPt || /-outside$/.test(pos);
  if (!isOutside) {
    return e.fill === 'solid';
  }
  const allGroups = Array.isArray(ctx.allGroups) ? ctx.allGroups : [];
  if (!allGroups.length) return false;

  const gb = groupLabelBox({ ...e, ...box, size }, size);
  if (!gb) return false;
  const cx = gb.x + gb.w / 2;
  const cy = gb.y + gb.h / 2;

  const myPos = allGroups.indexOf(e);
  const candidates = [];
  for (let i = 0; i < allGroups.length; i++) {
    const g = allGroups[i];
    if (!g || g === e || !g._box) continue;
    if (myPos >= 0 && i > myPos) continue;
    if (g.fill !== 'solid' && g.fill !== 'surface') continue;
    if (pointInBox(cx, cy, g._box)) {
      candidates.push({ g, i });
    }
  }
  if (!candidates.length) return false;
  // Paint index descending (innermost painted container wins; break ties by smaller area)
  candidates.sort((a, b) => {
    if (b.i !== a.i) return b.i - a.i;
    return (a.g._box.w * a.g._box.h) - (b.g._box.w * b.g._box.h);
  });
  return candidates[0].g.fill === 'solid';
}

function drawGroup(ctx, e) {
  const { layers, kinds, base, gMap } = ctx;
  const kDef = e.kind != null ? kinds[e.kind] : null;
  const hasColorKind = Boolean(kDef && kDef.slot != null && kDef.slot !== 'neutral');
  const cls = ['el', 'group'];
  if (hasColorKind) cls.push('has-kind');
  if (e.sharp) cls.push('is-sharp');
  if (e.border === 'solid') cls.push('b-solid');
  else if (e.border === 'none') cls.push('b-none');
  if (e.fill === 'tint' || e.fill === 'surface' || e.fill === 'solid') {
    cls.push(`f-${e.fill}`);
  }

  const hasExactLabelPt = Array.isArray(e.labelPos) && e.labelPos.length === 2 && isFinNum(e.labelPos[0]) && isFinNum(e.labelPos[1]);
  const pos = typeof e.labelPos === 'string' ? e.labelPos : 'bottom-left';
  const containsCsv = Array.isArray(e.contains) && e.contains.length ? e.contains.join(',') : null;
  const g = svgEl('g', {
    class: cls.join(' '),
    'data-id': e.id,
    'data-label-pos': hasExactLabelPt ? 'point-outside' : pos,
    'data-contains': containsCsv,
    'data-overlay': e.overlay ? '1' : null,
    'data-fill': e.fill || null,
  }, layers.groups);
  g.style.setProperty('--k', kindVar(kinds, e.kind));
  const { x, y, w, h } = e._box;
  if (typeof e.contour === 'string' && e.contour.trim()) {
    svgEl('path', { class: 'frame', d: e.contour.trim() }, g);
  } else {
    svgEl('rect', {
      class: 'frame',
      x: round1(x),
      y: round1(y),
      width: round1(w),
      height: round1(h),
      ...(e.sharp ? { rx: 0, ry: 0 } : {}),
    }, g);
  }
  e._glbl = null;
  e._glblFallback = null;
  if (e.label) {
    const size = e.size || base * 0.95;
    const lines = String(e.label).split('\n');
    const gw = Math.max(...lines.map(s => estimateTextWidth(s, size)));
    const gh = lines.length > 1
      ? lines.length * size + (lines.length - 1) * size * 0.22 + size * 0.25
      : size * 1.35;
    const onSolid = resolveGroupLabelOnSolid(ctx, e, pos, hasExactLabelPt, { x, y, w, h }, size);
    const lblCls = onSolid ? 'glbl on-solid' : 'glbl';

    if (hasExactLabelPt) {
      const lx = e.labelPos[0];
      const cy = e.labelPos[1];
      const ly = cy + size * 0.34;
      const t = svgEl('text', {
        class: lblCls,
        'font-size': round1(size),
        'text-anchor': 'middle',
      }, g);
      if (lines.length > 1) {
        writeSvgLines(t, e.label, round1(lx), round1(cy), size);
      } else {
        t.setAttribute('x', round1(lx));
        t.setAttribute('y', round1(ly));
        writeRichSpanContent(t, e.label, size);
      }
      e._glbl = t;
      e._glblFallback = { x: lx - gw / 2, y: cy - gh / 2, w: gw, h: gh };
    } else {
      const p = size * 0.7;
      const left = !/right/.test(pos);
      const top = /top/.test(pos);
      const outside = /-outside$/.test(pos);
      const mid = /^(top|bottom)(-outside)?$/.test(pos);
      const lx = mid ? x + w / 2 : left ? x + p : x + w - p;
      const ly = outside
        ? (top ? y - p - size * 0.25 : y + h + p + size * 0.95)
        : (top ? y + p + size * 0.8 : y + h - p);
      const anchor = mid ? 'middle' : left ? 'start' : 'end';
      const t = svgEl('text', {
        class: lblCls,
        'font-size': round1(size),
        'text-anchor': anchor,
      }, g);
      let fy;
      if (lines.length > 1) {
        const cy = outside
          ? (top ? y - p - (lines.length * size * 0.6) : y + h + p + (lines.length * size * 0.6))
          : (top ? y + p + (lines.length * size * 0.55) : y + h - p - (lines.length - 1) * size * 0.6);
        writeSvgLines(t, e.label, round1(lx), round1(cy), size);
        fy = cy - gh / 2;
      } else {
        t.setAttribute('x', round1(lx));
        t.setAttribute('y', round1(ly));
        writeRichSpanContent(t, e.label, size);
        fy = outside
          ? (top ? y - p - gh : y + h + p)
          : (top ? y + p - 2 : y + h - p - size - 2);
      }
      const gx = anchor === 'start' ? lx : anchor === 'end' ? lx - gw : lx - gw / 2;
      e._glbl = t;
      e._glblFallback = { x: gx, y: fy, w: gw, h: gh };
    }
  }
  gMap[e.id] = g;
}

function computeGroupMemberships(data, idx, groups) {
  for (const g of groups) {
    const m = new Set();
    if (Array.isArray(g.contains)) {
      for (const cid of g.contains) {
        if (cid !== g.id && idx[cid]) m.add(cid);
      }
    } else if (g._box) {
      const gb = g._box;
      const gArea = gb.w * gb.h;
      for (const e of data.elements) {
        if (e === g) continue;
        if (e.type === 'node' || e.type === 'group' || e.type === 'wave') {
          if (isStrictlyContained(e._box, gb, gArea)) m.add(e.id);
        } else if (e.type === 'label' && !e.attach) {
          if (isStrictlyContained(e._box, gb, gArea)) m.add(e.id);
        }
      }
    }
    g._members = m;
  }

  const expandMembers = (g, seen) => {
    const res = new Set(g._members);
    seen.add(g.id);
    for (const mid of [...res]) {
      const sub = idx[mid];
      if (sub && sub.type === 'group' && !seen.has(sub.id)) {
        for (const dm of expandMembers(sub, seen)) res.add(dm);
      }
    }
    seen.delete(g.id);
    return res;
  };

  for (const g of groups) {
    g._members = expandMembers(g, new Set());
    for (const e of data.elements) {
      if (e.type === 'link' && e._from && e._to && g._members.has(e._from) && g._members.has(e._to)) {
        g._members.add(e.id);
      }
    }
  }
}
__exports.sortGroupsForPaint = sortGroupsForPaint;
__exports.drawGroup = drawGroup;
__exports.computeGroupMemberships = computeGroupMemberships;
};
__mods["player/svg-renderer.mjs"] = function(__exports, __req) {
// Static SVG rendering, fallback geometry resolution, group memberships, and tooltips.
const { arr, clamp, computeAlignedOffsets, isFinNum, parseEndpoint, round1 } = __req("core/model.mjs");
const { barLabelBox, estimateTextWidth, groupLabelBox, resolveBarLabelGeom, stripRichMarkers } = __req("core/text.mjs");
const { boxCenter, dedupePoints, offsetPts, parseSvgPathPolylines, pathD, pointAtArcDist, polylineLength, polylinePointAndNormal, sampleCurvePts, selfLoopPoints, shapePortPoint, shapeRayPoint, trimBezierPathD, trimPathD, waveBox, waveTrackBox } = __req("core/geometry.mjs");
const { SVG_NS, svgEl, kindVar, writeRichSpanContent, writeSvgLines, buildCylinderGeom, drawShapePrimitive, buildBlockArrowD } = __req("player/svg-primitives.mjs");
const { buildWaveTimingLinkGeometry, computeUniformCycleWidth, shouldShowWaveTicks } = __req("core/wave.mjs");
const { drawWave, drawWaveBandsGrid } = __req("player/svg-wave.mjs");
const { computeGroupMemberships, drawGroup, sortGroupsForPaint } = __req("player/svg-groups.mjs");



function resolveFallbackGeometry(data, idx) {
  const hasCanvas =
    data.canvas &&
    isFinNum(data.canvas.w) && data.canvas.w > 0 &&
    isFinNum(data.canvas.h) && data.canvas.h > 0;
  const estBase = data.fontSize || (hasCanvas ? Math.round(data.canvas.w / 68) : 16);

  // Pre-compute uniform `cycleW` & top `_showTicks` across co-aligned `wave` bands
  const rawWaves = data.elements.filter(e => e && e.type === 'wave');
  const waveBands = [];
  for (const wv of rawWaves) {
    const wx = isFinNum(wv.x) ? wv.x : 0;
    const band = waveBands.find(b => Math.abs((isFinNum(b[0].x) ? b[0].x : 0) - wx) <= 2);
    if (band) band.push(wv);
    else waveBands.push([wv]);
  }
  for (const band of waveBands) {
    band.sort((a, b) => (isFinNum(a.y) ? a.y : 0) - (isFinNum(b.y) ? b.y : 0));
    if (band.some(w => typeof w.wave === 'string' && w.wave.length > 0)) {
      const uCw = computeUniformCycleWidth(band, estBase);
      for (const w of band) {
        if (typeof w.wave === 'string' && w.wave.length > 0 && !(isFinNum(w.cycleW) && w.cycleW > 0)) {
          w.cycleW = uCw;
        }
      }
    }
    if (band.length > 0 && band[0]._showTicks == null) {
      band[0]._showTicks = shouldShowWaveTicks(band[0], band.length);
    }
  }

  for (const e of data.elements) {
    if (e.type === 'node') {
      const sh = e.shape || 'box';
      const isHorizBrace = e.orient === 'up' || e.orient === 'down' || e.orient === 'top' || e.orient === 'bottom';
      const isVertBar = sh === 'bar' && (Boolean(e.vertical) || (isFinNum(e.h) && isFinNum(e.w) && e.h > e.w));
      const defW = sh === 'dot' ? 10 : sh === 'xor' ? Math.max(estBase * 2, 28) : sh === 'brace' ? (isHorizBrace ? 64 : 18) : sh === 'bar' ? (isVertBar ? 6 : 180) : (e.vertical ? 44 : 120);
      const defH = sh === 'dot' ? 10 : sh === 'xor' ? Math.max(estBase * 2, 28) : sh === 'brace' ? (isHorizBrace ? 18 : 64) : sh === 'bar' ? (isVertBar ? 120 : 6) : (e.vertical ? 140 : 48);
      e._box = {
        x: isFinNum(e.x) ? e.x : 0,
        y: isFinNum(e.y) ? e.y : 0,
        w: isFinNum(e.w) && e.w > 0 ? e.w : defW,
        h: isFinNum(e.h) && e.h > 0 ? e.h : defH,
      };
    } else if (e.type === 'wave') {
      e._box = waveTrackBox(e, estBase) || { x: 0, y: 0, w: 120, h: round1(estBase * 2.2) };
      e._fullBox = waveBox(e, estBase) || e._box;
    } else if (e.type === 'label') {
      const size = e.size || estBase * 0.9;
      const text = e.text != null ? e.text : (e.label != null ? e.label : '');
      const lx = isFinNum(e.x) ? e.x : 0;
      const ly = isFinNum(e.y) ? e.y : 0;
      const lines = String(text).split('\n');
      const w = Math.max(0, ...lines.map(s => estimateTextWidth(s, size)));
      const ax = e.anchor === 'start' ? lx : e.anchor === 'end' ? lx - w : lx - w / 2;
      if (lines.length > 1) {
        const h = lines.length * size + (lines.length - 1) * size * 0.22;
        e._box = { x: ax, y: ly - h / 2, w, h };
      } else {
        e._box = { x: ax, y: ly - size, w, h: size * 1.2 };
      }
    } else if (e.type === 'group') {
      e._box = (
        isFinNum(e.x) && isFinNum(e.y) &&
        isFinNum(e.w) && e.w > 0 &&
        isFinNum(e.h) && e.h > 0
      )
        ? { x: e.x, y: e.y, w: e.w, h: e.h }
        : null;
    }
  }

  const resolveGroupBox = (g, visiting) => {
    if (g._box) return g._box;
    if (visiting.has(g.id)) return null;
    visiting.add(g.id);
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const cid of arr(g.contains)) {
      const child = idx[cid];
      if (!child || child === g) continue;
      let cb = child.type === 'group' ? resolveGroupBox(child, visiting) : (child._fullBox || child._box);
      if (cb && child.type === 'group' && child.label && (
        Array.isArray(child.labelPos) ||
        (typeof child.labelPos === 'string' && /-outside$/.test(child.labelPos))
      )) {
        const cgb = groupLabelBox({ ...child, ...cb }, estBase);
        if (cgb) {
          const ux = Math.min(cb.x, cgb.x);
          const uy = Math.min(cb.y, cgb.y);
          cb = {
            x: ux,
            y: uy,
            w: Math.max(cb.x + cb.w, cgb.x + cgb.w) - ux,
            h: Math.max(cb.y + cb.h, cgb.y + cgb.h) - uy,
          };
        }
      } else if (cb && child.type === 'node' && child.shape === 'bar') {
        const bbb = barLabelBox({ ...child, ...cb }, estBase);
        if (bbb) {
          const ux = Math.min(cb.x, bbb.x);
          const uy = Math.min(cb.y, bbb.y);
          cb = {
            x: ux,
            y: uy,
            w: Math.max(cb.x + cb.w, bbb.x + bbb.w) - ux,
            h: Math.max(cb.y + cb.h, bbb.y + bbb.h) - uy,
          };
        }
      }
      if (!cb) continue;
      if (cb.x < minX) minX = cb.x;
      if (cb.y < minY) minY = cb.y;
      if (cb.x + cb.w > maxX) maxX = cb.x + cb.w;
      if (cb.y + cb.h > maxY) maxY = cb.y + cb.h;
    }
    visiting.delete(g.id);
    if (!Number.isFinite(minX)) {
      g._box = { x: 0, y: 0, w: 160, h: 100 };
      return g._box;
    }
    const defPad = g.border === 'none' ? 0 : 24;
    let padT = defPad;
    let padR = defPad;
    let padB = defPad;
    let padL = defPad;
    if (isFinNum(g.pad)) {
      padT = padR = padB = padL = g.pad;
    } else if (g.pad && typeof g.pad === 'object') {
      if (isFinNum(g.pad.top)) padT = g.pad.top;
      if (isFinNum(g.pad.right)) padR = g.pad.right;
      if (isFinNum(g.pad.bottom)) padB = g.pad.bottom;
      if (isFinNum(g.pad.left)) padL = g.pad.left;
    }
    const size = g.size || estBase * 0.95;
    const p = size * 0.7;
    const pos = g.labelPos || 'bottom-left';
    const isTop = /top/.test(pos);
    const isOutside = Array.isArray(pos) || (typeof pos === 'string' && /-outside$/.test(pos));
    const lines = g.label ? String(g.label).split('\n') : [];
    const labelBlockH = lines.length > 0
      ? lines.length * size + Math.max(0, lines.length - 1) * size * 0.22
      : 0;
    const widestLbl = lines.length > 0 ? Math.max(...lines.map(l => estimateTextWidth(l, size))) : 0;
    const labelBand = (g.label && !isOutside) ? Math.ceil(Math.max(size * 2.0 + 10, p + labelBlockH + 8)) : 0;
    const topPad = isTop ? Math.max(padT, labelBand) : padT;
    const botPad = !isTop ? Math.max(padB, labelBand) : padB;
    let x = minX - padL;
    let y = minY - topPad;
    let w = (maxX - minX) + padL + padR;
    let h = (maxY - minY) + topPad + botPad;
    const needW = Math.max(
      (g.label && !isOutside) ? widestLbl + p * 2 + 12 : 0,
      isFinNum(g.minW) ? g.minW : 0
    );
    const needH = isFinNum(g.minH) ? g.minH : 0;
    const slackW = w < needW ? needW - w : 0;
    const slackH = h < needH ? needH - h : 0;
    if (slackW > 0 || slackH > 0) {
      const { leftExtend, topExtend } = computeAlignedOffsets(slackW, slackH, g.contentAlign || 'center');
      if (slackW > 0) { x -= leftExtend; w = needW; }
      if (slackH > 0) { y -= topExtend; h = needH; }
    }
    g._box = { x: round1(x), y: round1(y), w: round1(w), h: round1(h) };
    return g._box;
  };

  for (const e of data.elements) {
    if (e.type === 'group' && !e._box) resolveGroupBox(e, new Set());
  }

  if (hasCanvas) {
    const pad = data.canvas.pad != null ? data.canvas.pad : 16;
    const vb = { x: -pad, y: -pad, w: data.canvas.w + 2 * pad, h: data.canvas.h + 2 * pad };
    const base = data.fontSize || Math.round(data.canvas.w / 68);
    return { vb, base };
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const addBox = b => {
    if (!b) return;
    if (b.x < minX) minX = b.x;
    if (b.y < minY) minY = b.y;
    if (b.x + b.w > maxX) maxX = b.x + b.w;
    if (b.y + b.h > maxY) maxY = b.y + b.h;
  };
  const addPt = pt => {
    if (!Array.isArray(pt) || pt.length < 2 || !isFinNum(pt[0]) || !isFinNum(pt[1])) return;
    if (pt[0] < minX) minX = pt[0];
    if (pt[1] < minY) minY = pt[1];
    if (pt[0] > maxX) maxX = pt[0];
    if (pt[1] > maxY) maxY = pt[1];
  };
  for (const e of data.elements) {
    if (e.type === 'node' || e.type === 'label') {
      addBox(e._box);
      if (e.type === 'node' && e.shape === 'bar' && e._box) {
        addBox(barLabelBox({ ...e, ...e._box }, estBase));
      }
    } else if (e.type === 'wave') {
      addBox(e._fullBox || e._box);
    } else if (e.type === 'group') {
      addBox(e._box);
      if (e.label && e._box && (Array.isArray(e.labelPos) || /-outside$/.test(e.labelPos || ''))) {
        addBox(groupLabelBox({ ...e, ...e._box }, estBase));
      }
    } else if (e.type === 'link') {
      if (typeof e.path === 'string' && e.path.trim()) {
        parseSvgPathPolylines(e.path.trim(), 10).forEach(pl => pl.forEach(addPt));
      }
      if (Array.isArray(e.route)) {
        (e.curve ? sampleCurvePts(e.route, 10) : e.route).forEach(addPt);
      }
      if (Array.isArray(e.points)) e.points.forEach(addPt);
      if (Array.isArray(e.labelPos) && e.labelPos.length === 2 && e.label) {
        const sz = e.labelSize || estBase * 0.9;
        const lines = String(e.label).split('\n');
        const lw = Math.max(...lines.map(l => estimateTextWidth(l, sz)));
        const lh = lines.length * sz * 1.25;
        addBox({ x: e.labelPos[0] - lw / 2, y: e.labelPos[1] - lh / 2, w: lw, h: lh });
      }
    }
  }
  if (!Number.isFinite(minX)) {
    minX = 0; minY = 0; maxX = 800; maxY = 600;
  }
  const pad = (data.canvas && isFinNum(data.canvas.pad)) ? data.canvas.pad : 24;
  const w = Math.max(100, round1(maxX - minX));
  const h = Math.max(100, round1(maxY - minY));
  const vb = { x: round1(minX - pad), y: round1(minY - pad), w: round1(w + 2 * pad), h: round1(h + 2 * pad) };
  const base = data.fontSize || clamp(Math.round(vb.w / 68), 12, 22);
  return { vb, base };
}

function drawNode(ctx, e) {
  const { layers, kinds, base, gMap, txtMap } = ctx;
  const sh = e.shape || 'box';
  const kDef = e.kind != null ? kinds[e.kind] : null;
  const hasColorKind = Boolean(kDef && kDef.slot != null && kDef.slot !== 'neutral');
  const cls = ['el', 'node', `s-${sh}`];
  if (hasColorKind) cls.push('has-kind');
  if (e.fill === 'tint' || e.fill === 'surface' || e.fill === 'solid') cls.push(`f-${e.fill}`);
  if (e.sharp) cls.push('is-sharp');
  if (e.dashed) cls.push('is-dashed');
  if (e.double) cls.push('is-double');
  if (e.stack) cls.push('is-stack');

  const g = svgEl('g', { class: cls.join(' '), 'data-id': e.id }, layers.nodes);
  g.style.setProperty('--k', kindVar(kinds, e.kind));
  const { x, y, w, h } = e._box;

  // Multi-instance stacked rear cards behind main shape
  if (e.stack && sh !== 'dot' && sh !== 'brace' && sh !== 'bar') {
    const step = clamp(Math.min(w, h) * 0.08, 3, 5);
    for (const k of [2, 1]) {
      drawShapePrimitive(g, sh, { x: x + step * k, y: y - step * k, w, h }, e, 'stack-card');
    }
  }

  // Primary shape
  drawShapePrimitive(g, sh, e._box, e, 'shape');

  let tx = x + w / 2;
  let ty = y + h / 2;
  let solid = e.fill === 'solid';
  let anchor = 'middle';

  if (sh === 'cylinder') {
    const cyl = buildCylinderGeom(e._box, e.orient);
    svgEl('ellipse', {
      class: 'cyl-cap',
      cx: round1(cyl.capCx),
      cy: round1(cyl.capCy),
      rx: round1(cyl.capRx),
      ry: round1(cyl.capRy),
    }, g);
    tx += cyl.txShift;
    ty += cyl.tyShift;
  } else if (sh === 'xor') {
    const cx = x + w / 2;
    const cy = y + h / 2;
    const rx = w / 2;
    const ry = h / 2;
    const hasInnerLbl = (e.label != null && String(e.label).trim() !== '') || (e.sub != null && String(e.sub).trim() !== '');
    if (!hasInnerLbl) {
      svgEl('path', {
        class: 'xor-cross',
        d: `M${round1(cx - rx)} ${round1(cy)} L${round1(cx + rx)} ${round1(cy)} M${round1(cx)} ${round1(cy - ry)} L${round1(cx)} ${round1(cy + ry)}`,
      }, g);
    } else {
      const sz = e.size || base;
      const lines = String(e.label || '').split('\n');
      const subLines = e.sub != null && String(e.sub) !== '' ? String(e.sub).split('\n') : [];
      const tw = Math.max(
        ...lines.map(l => estimateTextWidth(l, sz)),
        ...(subLines.length ? subLines.map(l => estimateTextWidth(l, sz * 0.72)) : [0])
      );
      const th = lines.length * sz * 1.15 + (subLines.length ? subLines.length * sz * 0.88 : 0);
      const gx = e.vertical ? th / 2 + 5 : tw / 2 + 6;
      const gy = e.vertical ? tw / 2 + 6 : th / 2 + 5;
      const cmds = [];
      if (rx - gx >= 3) {
        cmds.push(`M${round1(cx - rx)} ${round1(cy)} L${round1(cx - gx)} ${round1(cy)}`);
        cmds.push(`M${round1(cx + gx)} ${round1(cy)} L${round1(cx + rx)} ${round1(cy)}`);
      }
      if (ry - gy >= 3) {
        cmds.push(`M${round1(cx)} ${round1(cy - ry)} L${round1(cx)} ${round1(cy - gy)}`);
        cmds.push(`M${round1(cx)} ${round1(cy + gy)} L${round1(cx)} ${round1(cy + ry)}`);
      }
      if (cmds.length) {
        svgEl('path', { class: 'xor-cross', d: cmds.join(' ') }, g);
      }
    }
  } else if (sh === 'chip') {
    const ins = e.inset != null ? e.inset : Math.min(w, h) * 0.17;
    svgEl('rect', { class: 'solid', x: round1(x + ins), y: round1(y + ins), width: round1(w - 2 * ins), height: round1(h - 2 * ins) }, g);
    solid = true;
  }

  // Concentric double border
  if (e.double && sh !== 'dot' && sh !== 'brace') {
    const ins = clamp(Math.min(w, h) * 0.1, 3.5, 6);
    if (w - 2 * ins > 4 && h - 2 * ins > 4) {
      drawShapePrimitive(g, sh, { x: x + ins, y: y + ins, w: w - 2 * ins, h: h - 2 * ins }, e, 'inner-ring');
    }
  }

  const lp = e.labelPos || 'center';
  const size = e.size || base;
  if (sh === 'brace') {
    const dir = e.orient || (h >= w ? 'right' : 'down');
    const lines = e.label != null && String(e.label).trim() !== '' ? String(e.label).split('\n') : [];
    const blockH = lines.length ? lines.length * size + Math.max(0, lines.length - 1) * size * 0.22 : size;
    if (dir === 'right') { tx = x + w + 8; ty = y + h / 2; anchor = 'start'; }
    else if (dir === 'left') { tx = x - 8; ty = y + h / 2; anchor = 'end'; }
    else if (dir === 'down' || dir === 'bottom') { tx = x + w / 2; ty = y + h + 6 + blockH / 2; anchor = 'middle'; }
    else { tx = x + w / 2; ty = y - 6 - blockH / 2; anchor = 'middle'; }
  } else if (sh === 'dot') {
    if (w <= 20 && h <= 20) {
      if (lp === 'bottom') ty = y + h + size * 0.9;
      else ty = y - size * 0.65;
    } else {
      solid = true;
    }
  } else if (sh === 'bar') {
    const bg = resolveBarLabelGeom({ ...e, ...e._box }, base);
    if (bg) {
      tx = bg.lx;
      ty = bg.cy;
      anchor = bg.anchor;
    }
    solid = false;
  } else {
    if (lp === 'top') ty = y + size * 1.1;
    else if (lp === 'bottom') ty = y + h - size * 0.9;
  }

  const t = svgEl('text', { class: 'lbl' + (solid ? ' on-solid' : ''), 'text-anchor': anchor }, g);
  if (e.vertical && sh !== 'bar') {
    const deg = e.verticalDir === 'down' ? 90 : -90;
    t.setAttribute('transform', `rotate(${deg} ${round1(tx)} ${round1(ty)})`);
  }
  const hasLabel = (e.label != null && String(e.label) !== '') || (e.sub != null && String(e.sub) !== '');
  if (hasLabel) {
    writeSvgLines(t, e.label, round1(tx), round1(ty), size, e.sub);
  }
  txtMap[e.id] = { t, cur: e.label, size, x: round1(tx), y: round1(ty), sub: e.sub, vertical: Boolean(e.vertical) };

  const m = Math.min(w, h) * 0.18;
  svgEl('line', { class: 'xmark', x1: round1(x + m), y1: round1(y + m), x2: round1(x + w - m), y2: round1(y + h - m) }, g);
  svgEl('line', { class: 'xmark', x1: round1(x + w - m), y1: round1(y + m), x2: round1(x + m), y2: round1(y + h - m) }, g);
  gMap[e.id] = g;
}

function drawLink(ctx, e) {
  const { layers, idx, kinds, base, gMap, wireMap } = ctx;
  const A = e.from != null ? parseEndpoint(e.from) : null;
  const B = e.to != null ? parseEndpoint(e.to) : null;
  const ea = A ? idx[A.id] : null;
  const eb = B ? idx[B.id] : null;
  const ba = ea ? ea._box : null;
  const bb = eb ? eb._box : null;
  const isWaveLink = Boolean((ea && ea.type === 'wave') || (eb && eb.type === 'wave'));

  let rawPath = typeof e.path === 'string' && e.path.trim().length > 0 ? e.path.trim() : null;
  let fallbackWaveGeom = null;
  if (!rawPath && !(Array.isArray(e.route) && e.route.length >= 2) && isWaveLink && ea && eb) {
    fallbackWaveGeom = buildWaveTimingLinkGeometry(e, ea, A, eb, B, {
      baseFontSize: base,
      allWaves: ctx.waves || [],
      shapePortFn: shapePortPoint,
    });
    if (fallbackWaveGeom?.path) rawPath = fallbackWaveGeom.path;
  }

  const hasExactPath = Boolean(rawPath);
  let pts;
  if (hasExactPath) {
    const polys = parseSvgPathPolylines(rawPath, 12);
    pts = polys.length ? polys[0] : [[0, 0], [0, 0]];
  } else if (Array.isArray(e.route) && e.route.length >= 2) {
    pts = dedupePoints(e.route.map(p => [p[0], p[1]]));
  } else if (fallbackWaveGeom?.route) {
    pts = dedupePoints(fallbackWaveGeom.route);
  } else if (ba && bb) {
    const wps = (e.points || []).map(p => [p[0], p[1]]);
    if (A.id === B.id && !wps.length) {
      pts = selfLoopPoints(ba, A, B, base, ea.shape, { orient: ea.orient });
    } else {
      const sa = ea.shape;
      const sb = eb.shape;
      const oa = { orient: ea.orient };
      const ob = { orient: eb.orient };
      const pa = A.side
        ? shapePortPoint(ba, A.side, A.at, sa, oa)
        : shapeRayPoint(ba, wps[0] || (B.side ? shapePortPoint(bb, B.side, B.at, sb, ob) : boxCenter(bb)), sa, oa);
      const pb = B.side
        ? shapePortPoint(bb, B.side, B.at, sb, ob)
        : shapeRayPoint(bb, wps[wps.length - 1] || pa, sb, ob);
      pts = dedupePoints([pa, ...wps, pb]);
    }
  } else {
    pts = [[0, 0], [0, 0]];
  }
  e._from = A ? A.id : null;
  e._to = B ? B.id : null;
  e._pts = pts;
  e._wirePts = hasExactPath ? pts : (e.curve ? sampleCurvePts(pts, 10) : pts);

  const effZ = e.z || (isWaveLink ? 'top' : 'auto');
  const linkLayer = effZ === 'top' && layers.linksTop ? layers.linksTop : layers.links;
  const stName = e.style || 'line';
  const g = svgEl('g', {
    class: `el link s-${stName}`,
    'data-id': e.id,
    ...(e._from ? { 'data-from': e._from } : {}),
    ...(e._to ? { 'data-to': e._to } : {}),
  }, linkLayer);
  g.style.setProperty('--k', kindVar(kinds, e.kind));
  const orthoR = (!hasExactPath && !e.curve && stName !== 'block') ? 6 : 0;
  const d = hasExactPath ? rawPath : pathD(pts, e.curve, orthoR);
  const basePath = svgEl('path', { d, fill: 'none', stroke: 'none' }, g);
  wireMap[e.id] = basePath;
  const exactLen = hasExactPath && e._wirePts.length >= 2 ? polylineLength(e._wirePts) : 0;
  const Lt = exactLen > 0.5 ? exactLen : basePath.getTotalLength();
  const arrowS = base * 0.72;
  const effArrow = e.arrow != null ? e.arrow : (stName === 'block' || isWaveLink ? 'end' : 'none');
  const hasEndArrow = effArrow === 'end' || effArrow === 'both';
  const hasStartArrow = effArrow === 'start' || effArrow === 'both';
  const trimAmt = Lt > 1 ? Math.min(arrowS * 0.62, Lt * 0.25) : 0;
  const dWire = (stName === 'bus' || stName === 'block' || (!hasEndArrow && !hasStartArrow))
    ? d
    : hasExactPath
      ? trimBezierPathD(d, hasStartArrow ? trimAmt : 0, hasEndArrow ? trimAmt : 0)
      : trimPathD(pts, e.curve, hasStartArrow ? trimAmt : 0, hasEndArrow ? trimAmt : 0, orthoR);

  svgEl('path', { class: 'hit', d }, g);
  if (stName === 'bus') {
    const n = e.lanes || 5;
    const gap = e.laneGap || base * 0.25;
    for (let i = 0; i < n; i++) {
      svgEl('path', { class: 'wire lane', d: pathD(offsetPts(pts, (i - (n - 1) / 2) * gap), hasExactPath || e.curve, orthoR) }, g);
    }
  } else if (stName === 'block') {
    const halfW = Math.max(4, e.laneGap || base * 0.36);
    const headHalfW = halfW * 1.95;
    const headLen = halfW * 2.4;
    const blockD = buildBlockArrowD(e._wirePts, halfW, headHalfW, headLen, hasStartArrow, hasEndArrow);
    svgEl('path', { class: 'wire block' + (e.dashed ? ' dashed' : ''), d: blockD || d }, g);
  } else if (stName === 'guide') {
    svgEl('path', { class: 'wire guide' + (e.dashed ? ' dashed' : ''), d: dWire }, g);
  } else {
    svgEl('path', { class: 'wire' + (e.dashed ? ' dashed' : ''), d: dWire }, g);
  }
  svgEl('path', { class: 'flow', d: dWire }, g);
  svgEl('path', { class: 'trace', d: dWire }, g);

  const arrowAt = atEnd => {
    if (!(Lt > 0.5)) return;
    const step = Math.min(arrowS * 0.65, Lt * 0.35);
    let p;
    let q;
    if (exactLen > 0.5) {
      const endPt = atEnd ? e._wirePts[e._wirePts.length - 1] : e._wirePts[0];
      p = { x: endPt[0], y: endPt[1] };
      q = pointAtArcDist(e._wirePts, atEnd ? Math.max(0, exactLen - step) : Math.min(exactLen, step));
    } else {
      p = basePath.getPointAtLength(atEnd ? Lt : 0);
      q = basePath.getPointAtLength(atEnd ? Math.max(0, Lt - step) : Math.min(Lt, step));
    }
    const ang = Math.atan2(p.y - q.y, p.x - q.x);
    const P = (a, r) => `${round1(p.x + Math.cos(a) * r)},${round1(p.y + Math.sin(a) * r)}`;
    svgEl('polygon', {
      class: 'arrow',
      points: `${round1(p.x)},${round1(p.y)} ${P(ang + Math.PI * 0.84, arrowS)} ${P(ang - Math.PI * 0.84, arrowS)}`,
    }, g);
  };
  if (stName !== 'block') {
    if (hasEndArrow) arrowAt(true);
    if (hasStartArrow) arrowAt(false);
  }

  e._llbl = null;
  e._llblFallback = null;
  if (e.label) {
    const size = e.labelSize || base * 0.9;
    const tPos = e.labelAt != null ? e.labelAt : 0.5;
    const effLabelPos =
      (Array.isArray(e.labelPos) && e.labelPos.length === 2 && isFinNum(e.labelPos[0]) && isFinNum(e.labelPos[1]))
        ? e.labelPos
        : (fallbackWaveGeom?.labelPos || null);
    const hasPos = Boolean(effLabelPos);
    let lx;
    let cy;
    let ly;
    if (hasPos) {
      lx = effLabelPos[0];
      cy = effLabelPos[1];
      ly = cy + size * 0.35;
    } else {
      const p = basePath.getPointAtLength(Lt * tPos);
      const off = e.labelOffset || [0, -base * 0.8];
      lx = p.x + off[0];
      cy = p.y + off[1];
      ly = cy + size * 0.35;
    }

    let rotAttr = null;
    if (e.labelRotate) {
      let dx = 0;
      let dy = 0;
      if (hasPos && e.labelAt == null && Array.isArray(e._wirePts) && e._wirePts.length >= 2) {
        let bestD2 = Infinity;
        for (let i = 0; i < e._wirePts.length - 1; i++) {
          const a = e._wirePts[i];
          const b = e._wirePts[i + 1];
          const vx = b[0] - a[0];
          const vy = b[1] - a[1];
          const l2 = vx * vx + vy * vy;
          if (l2 < 1e-6) continue;
          const u = clamp(((lx - a[0]) * vx + (cy - a[1]) * vy) / l2, 0, 1);
          const px = a[0] + vx * u;
          const py = a[1] + vy * u;
          const d2 = (lx - px) * (lx - px) + (cy - py) * (cy - py);
          if (d2 < bestD2) {
            bestD2 = d2;
            dx = vx;
            dy = vy;
          }
        }
      }
      if (Math.hypot(dx, dy) < 1e-4 && Lt > 1) {
        const atLen = Lt * tPos;
        const eps = Math.min(2, Lt * 0.05);
        const p1 = basePath.getPointAtLength(Math.max(0, atLen - eps));
        const p2 = basePath.getPointAtLength(Math.min(Lt, atLen + eps));
        dx = p2.x - p1.x;
        dy = p2.y - p1.y;
      }
      if (Math.hypot(dx, dy) < 1e-4 && Array.isArray(e._wirePts) && e._wirePts.length >= 2) {
        const pn = polylinePointAndNormal(e._wirePts, tPos);
        dx = pn.ny;
        dy = -pn.nx;
      }
      if (Math.hypot(dx, dy) >= 1e-4) {
        let deg = Math.atan2(dy, dx) * 180 / Math.PI;
        while (deg > 90) deg -= 180;
        while (deg < -90) deg += 180;
        rotAttr = `rotate(${round1(deg)} ${round1(lx)} ${round1(cy)})`;
      }
    }

    const lines = String(e.label).split('\n');
    const lw = Math.max(...lines.map(s => estimateTextWidth(s, size)));
    const lh = lines.length > 1
      ? lines.length * size + (lines.length - 1) * size * 0.22 + size * 0.25
      : size * 1.25;

    let bgRect = null;
    if (e.labelBg || (isWaveLink && e.labelBg !== false)) {
      const padX = 5;
      const padY = 2.5;
      bgRect = svgEl('rect', {
        class: 'llbl-bg',
        x: round1(lx - lw / 2 - padX),
        y: round1(cy - lh / 2 - padY),
        width: round1(lw + padX * 2),
        height: round1(lh + padY * 2),
        rx: 4,
      }, g);
      if (rotAttr) bgRect.setAttribute('transform', rotAttr);
    }

    const t = svgEl('text', {
      class: 'llbl',
      x: round1(lx),
      y: round1(ly),
      'text-anchor': 'middle',
      'font-size': round1(size),
    }, g);
    if (rotAttr) t.setAttribute('transform', rotAttr);

    if (lines.length > 1) {
      t.removeAttribute('x');
      t.removeAttribute('y');
      writeSvgLines(t, e.label, round1(lx), round1(cy), size);
    } else {
      writeRichSpanContent(t, e.label, size);
    }

    if (bgRect && typeof t.getBBox === 'function') {
      try {
        const bb = t.getBBox();
        if (bb && bb.width > 0 && bb.height > 0) {
          const padX = 4;
          const padY = 2;
          bgRect.setAttribute('x', round1(bb.x - padX));
          bgRect.setAttribute('y', round1(bb.y - padY));
          bgRect.setAttribute('width', round1(bb.width + padX * 2));
          bgRect.setAttribute('height', round1(bb.height + padY * 2));
        }
      } catch (_) { /* ignore */ }
    }

    e._llbl = t;
    e._llblFallback = { x: lx - lw / 2, y: cy - lh / 2, w: lw, h: lh };
  }
  gMap[e.id] = g;
}

function drawLabel(ctx, e) {
  const { layers, base, gMap, txtMap } = ctx;
  const size = e.size || base * 0.9;
  const lx = isFinNum(e.x) ? e.x : 0;
  const ly = isFinNum(e.y) ? e.y : 0;
  const txt = e.text != null ? e.text : (e.label != null ? e.label : '');
  const anchor = e.anchor || 'middle';
  const g = svgEl('g', { class: 'el', 'data-id': e.id }, layers.labels);
  const t = svgEl('text', {
    class: 'label' + (e.strong ? ' strong' : ''),
    'font-size': round1(size),
    'text-anchor': anchor,
  }, g);
  const lines = String(txt).split('\n');
  if (lines.length > 1) {
    writeSvgLines(t, txt, round1(lx), round1(ly), size);
    const w = Math.max(0, ...lines.map(s => estimateTextWidth(s, size)));
    const h = lines.length * size + (lines.length - 1) * size * 0.22;
    const ax = anchor === 'start' ? lx : anchor === 'end' ? lx - w : lx - w / 2;
    e._box = { x: ax, y: ly - h / 2, w, h };
  } else {
    t.setAttribute('x', round1(lx));
    t.setAttribute('y', round1(ly));
    writeRichSpanContent(t, txt, size);
    const w = estimateTextWidth(txt, size);
    const ax = anchor === 'start' ? lx : anchor === 'end' ? lx - w : lx - w / 2;
    e._box = { x: ax, y: ly - size, w, h: size * 1.2 };
  }
  txtMap[e.id] = { t, cur: txt, plain: true, x: round1(lx), y: round1(ly), size };
  gMap[e.id] = g;
}

function attachGlossaryTooltips(data, gMap, kinds, gloss, tipEl, placeTip) {
  const normGloss = Object.create(null);
  if (gloss && typeof gloss === 'object') {
    for (const k in gloss) {
      const nk = String(k).replace(/\s*\r?\n\s*/g, ' ').trim();
      if (!(nk in normGloss)) normGloss[nk] = gloss[k];
      const pk = stripRichMarkers(nk);
      if (!(pk in normGloss)) normGloss[pk] = gloss[k];
    }
  }

  data.elements.forEach(e => {
    const rawLbl = e.label != null ? String(e.label) : (e.text != null ? String(e.text) : '');
    const normLbl = rawLbl.replace(/\s*\r?\n\s*/g, ' ').trim();
    const plainLbl = stripRichMarkers(normLbl);
    const tip =
      e.tip ||
      (rawLbl && (gloss[rawLbl] || normGloss[normLbl] || normGloss[plainLbl])) ||
      gloss[e.id] ||
      (e.kind != null ? gloss[e.kind] : null);
    const g = gMap[e.id];
    if (!tip || !g) return;
    const term =
      e.term ||
      (plainLbl || (kinds[e.kind] && kinds[e.kind].name) || e.id);
    g.setAttribute('data-tip', term);
    const show = ev => {
      tipEl.querySelector('b').textContent = term;
      tipEl.querySelector('span').textContent = tip;
      tipEl.classList.add('show');
      placeTip(ev);
    };
    g.addEventListener('mouseenter', show);
    g.addEventListener('mousemove', ev => placeTip(ev));
    g.addEventListener('mouseleave', () => tipEl.classList.remove('show'));
    g.addEventListener('click', ev => { ev.stopPropagation(); show(ev); });
  });
}

function renderDiagramSvg({ svg, data, idx, kinds, gloss, vb, base, tipEl, placeTip }) {
  svg.textContent = '';
  svg.setAttribute('viewBox', `${vb.x} ${vb.y} ${vb.w} ${vb.h}`);
  if (svg.classList) {
    svg.classList.toggle('is-tall', vb.w > 0 && (vb.h / vb.w) > 1.35);
  }
  const layers = {
    regions: svgEl('g', { class: 'L-regions' }, svg),
    groups: svgEl('g', { class: 'L-groups' }, svg),
    links: svgEl('g', { class: 'L-links' }, svg),
    nodes: svgEl('g', { class: 'L-nodes' }, svg),
    linksTop: svgEl('g', { class: 'L-links-top' }, svg),
    labels: svgEl('g', { class: 'L-labels' }, svg),
    tokens: svgEl('g', { class: 'L-tokens' }, svg),
    badges: svgEl('g', { class: 'L-badges' }, svg),
    notes: svgEl('g', { class: 'L-notes' }, svg),
  };
  const gMap = {};
  const wireMap = {};
  const txtMap = {};
  const waves = data.elements.filter(e => e.type === 'wave');
  const groups = data.elements.filter(e => e.type === 'group');
  const sortedGroups = sortGroupsForPaint(groups);
  const ctx = { layers, idx, kinds, base, gMap, wireMap, txtMap, waves, allGroups: sortedGroups };

  sortedGroups.forEach(e => drawGroup(ctx, e));
  if (waves.length) drawWaveBandsGrid(ctx, waves);
  data.elements.forEach(e => { if (e.type === 'node') drawNode(ctx, e); });
  waves.forEach(e => drawWave(ctx, e));
  data.elements.forEach(e => { if (e.type === 'link') drawLink(ctx, e); });
  data.elements.forEach(e => { if (e.type === 'label') drawLabel(ctx, e); });

  computeGroupMemberships(data, idx, groups);
  attachGlossaryTooltips(data, gMap, kinds, gloss, tipEl, placeTip);

  return { layers, gMap, wireMap, txtMap };
}
__exports.SVG_NS = SVG_NS;
__exports.svgEl = svgEl;
__exports.kindVar = kindVar;
__exports.writeRichSpanContent = writeRichSpanContent;
__exports.writeSvgLines = writeSvgLines;
__exports.drawWave = drawWave;
__exports.drawWaveBandsGrid = drawWaveBandsGrid;
__exports.drawGroup = drawGroup;
__exports.computeGroupMemberships = computeGroupMemberships;
__exports.sortGroupsForPaint = sortGroupsForPaint;
__exports.resolveFallbackGeometry = resolveFallbackGeometry;
__exports.drawNode = drawNode;
__exports.drawLink = drawLink;
__exports.drawLabel = drawLabel;
__exports.attachGlossaryTooltips = attachGlossaryTooltips;
__exports.renderDiagramSvg = renderDiagramSvg;
};
__mods["player/notes.mjs"] = function(__exports, __req) {
// Per-step callout note layout, obstacle collection, and SVG rendering.
const { clamp, round1 } = __req("core/model.mjs");
const { estimateTextWidth } = __req("core/text.mjs");
const { boxesOverlap, expandBox, getSvgBBox, interArea, segHitsBox, shapeRayPoint } = __req("core/geometry.mjs");
const { svgEl, writeRichSpanContent } = __req("player/svg-renderer.mjs");

function getTargetBox(idx, wireMap, id, t) {
  const e = idx[id];
  if (e.type === 'link') {
    const P = wireMap[id];
    const L = P.getTotalLength();
    const p = P.getPointAtLength(L * (t != null ? t : 0.5));
    return { x: p.x - 2, y: p.y - 2, w: 4, h: 4 };
  }
  return e._box;
}

function collectNoteObstacles(ctx, includeTokens = true) {
  const { svg, data, gMap, txtMap, tokenBoxes } = ctx;
  const obs = [];
  let svgInv = null;
  try {
    const sc = svg && typeof svg.getScreenCTM === 'function' ? svg.getScreenCTM() : null;
    if (sc) svgInv = sc.inverse();
  } catch (_) { /* ignore */ }
  const safeBBox = (el, fallback) => getSvgBBox(null, svgInv, el) || fallback || null;

  for (const e of data.elements) {
    const g = gMap[e.id];
    if (!g || g.classList.contains('is-hidden')) continue;
    const dim = g.classList.contains('is-dim');
    if (e.type === 'node') {
      if (e._box) obs.push({ box: e._box, fixed: dim ? 600 : 5000, weight: dim ? 1.5 : 8, isText: false, id: e.id, dim });
      const rec = txtMap[e.id];
      if (rec && ((rec.cur != null && String(rec.cur) !== '') || (rec.sub != null && String(rec.sub) !== ''))) {
        const lines = String(rec.cur == null ? '' : rec.cur).split('\n');
        const lw = Math.max(10, ...lines.map(s => estimateTextWidth(s, rec.size)));
        const lh = lines.length * rec.size * 1.25 + (rec.sub ? rec.size * 0.95 : 0);
        const fb = rec.vertical
          ? { x: rec.x - lh / 2, y: rec.y - lw / 2, w: lh, h: lw }
          : { x: rec.x - lw / 2, y: rec.y - lh / 2, w: lw, h: lh };
        const lb = safeBBox(rec.t, fb);
        if (lb) obs.push({ box: lb, fixed: dim ? 2500 : 20000, weight: dim ? 5 : 30, isText: true, id: e.id, dim });
      }
    } else if (e.type === 'wave') {
      if (e._box) obs.push({ box: e._box, fixed: dim ? 600 : 5000, weight: dim ? 1.5 : 8, isText: false, id: e.id, dim });
      for (const wl of (e._waveLbls || [])) {
        const lb = safeBBox(wl.el, wl.fallback);
        if (lb) obs.push({ box: lb, fixed: dim ? 2500 : 20000, weight: dim ? 5 : 30, isText: true, id: e.id, dim });
      }
    } else if (e.type === 'group') {
      if (e._glbl) {
        const gb = safeBBox(e._glbl, e._glblFallback);
        if (gb) obs.push({ box: gb, fixed: dim ? 2500 : 20000, weight: dim ? 5 : 30, isText: true, id: e.id, dim });
      }
    } else if (e.type === 'link') {
      if (e._llbl) {
        const lb = safeBBox(e._llbl, e._llblFallback);
        if (lb) obs.push({ box: lb, fixed: dim ? 2500 : 20000, weight: dim ? 5 : 30, isText: true, id: e.id, dim });
      }
    } else if (e.type === 'label') {
      const rec = txtMap[e.id];
      const lb = safeBBox(rec && rec.t, e._box);
      if (lb) obs.push({ box: lb, fixed: dim ? 2500 : 20000, weight: dim ? 5 : 30, isText: true, id: e.id, dim });
    }
  }

  if (includeTokens) {
    for (const tb of (tokenBoxes || [])) {
      obs.push({ box: tb, fixed: 18000, weight: 25, isText: false, id: null, dim: false });
    }
  }
  return obs;
}

const SIDE_ORDERS = {
  top: ['top', 'left', 'right', 'bottom'],
  bottom: ['bottom', 'left', 'right', 'top'],
  left: ['left', 'top', 'bottom', 'right'],
  right: ['right', 'top', 'bottom', 'left'],
};

function renderStepNotes(ctx, list) {
  const { layer, data, idx, gMap, wireMap, vb, base } = ctx;
  layer.textContent = '';
  if (!list.length) return [];
  const placed = [];
  const M = 6;
  const obs = collectNoteObstacles(ctx, true);
  const textObs = obs.filter(o => o.isText);
  const wires = [];
  for (const e of data.elements) {
    const wpts = e._wirePts || e._pts;
    if (e.type !== 'link' || !Array.isArray(wpts) || wpts.length < 2) continue;
    const g = gMap[e.id];
    if (!g || g.classList.contains('is-hidden')) continue;
    wires.push({ pts: wpts, dim: g.classList.contains('is-dim') });
  }
  const baseSides = ['top', 'bottom', 'left', 'right'];

  const clampCenter = (rawCx, rawCy, w, h) => {
    const minCx = vb.x + w / 2 + M;
    const maxCx = vb.x + vb.w - w / 2 - M;
    const minCy = vb.y + h / 2 + M;
    const maxCy = vb.y + vb.h - h / 2 - M;
    const cx = minCx <= maxCx ? clamp(rawCx, minCx, maxCx) : vb.x + vb.w / 2;
    const cy = minCy <= maxCy ? clamp(rawCy, minCy, maxCy) : vb.y + vb.h / 2;
    return [cx, cy, Math.hypot(cx - rawCx, cy - rawCy)];
  };

  const scoreBox = (box, targetEl, targetBox, gap, clampShift, prefPenalty) => {
    let score = prefPenalty + (clampShift > 0.5 ? 250 + clampShift * 14 : 0);
    const soft = expandBox(box, 3);
    for (const p of placed) {
      const a = interArea(box, expandBox(p, 4));
      if (a > 0) score += 45000 + a * 60;
    }
    for (const o of obs) {
      const a = interArea(box, o.box);
      if (a > 0) score += o.fixed + a * o.weight;
      else {
        const sa = interArea(soft, o.box);
        if (sa > 0) score += o.fixed * 0.04 + sa * 0.5;
      }
    }
    const wireBox = expandBox(box, 2);
    for (const wObj of wires) {
      const pts = wObj.pts;
      for (let i = 0; i < pts.length - 1; i++) {
        if (segHitsBox(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], wireBox)) {
          score += wObj.dim ? 120 : 450;
          break;
        }
      }
    }
    if (targetEl && targetEl.type === 'group') {
      const ga = interArea(box, targetBox);
      if (ga > 0) score += 900 + ga * 0.4;
    } else if (targetBox) {
      const ta = interArea(box, targetBox);
      if (ta > 0) score += 8000 + ta * 12;
    }

    // Leader-aware scoring: heavily penalize leader crossings over unrelated visible text bboxes
    if (targetBox && !boxesOverlap(box, targetBox)) {
      const ncx = box.x + box.w / 2;
      const ncy = box.y + box.h / 2;
      const targetShape = targetEl && targetEl.type === 'node' ? (targetEl.shape || 'box') : 'box';
      const targetOpts = targetEl && targetEl.orient ? { orient: targetEl.orient } : {};
      const tp = shapeRayPoint(targetBox, [ncx, ncy], targetShape, targetOpts);
      const pp = shapeRayPoint(box, tp);
      const leadLen = Math.hypot(tp[0] - pp[0], tp[1] - pp[1]);
      if (leadLen > 4) {
        const anchorId = targetEl ? targetEl.id : null;
        for (const tObj of textObs) {
          if (anchorId != null && tObj.id === anchorId) continue;
          if (segHitsBox(pp[0], pp[1], tp[0], tp[1], tObj.box, -1)) {
            score += tObj.dim ? 1500 : 12000;
          }
        }
        for (const p of placed) {
          if (segHitsBox(pp[0], pp[1], tp[0], tp[1], p, 1)) {
            score += 14000;
          }
        }
        for (const tb of (ctx.tokenBoxes || [])) {
          if (segHitsBox(pp[0], pp[1], tp[0], tp[1], tb, 1)) {
            score += 10000;
          }
        }
        score += Math.max(0, leadLen - gap * 2) * 0.35;
      }
    }

    return score;
  };

  for (const nt of list) {
    const size = nt.size || base * 0.95;
    const h = size * 1.9;
    const padX = size * 0.65;
    const g = svgEl('g', { class: 'note' + (nt.tone ? ' t-' + nt.tone : ''), 'data-at': nt.at }, layer);
    const line = svgEl('line', { class: 'lead' }, g);
    const r = svgEl('rect', { height: round1(h), rx: round1(h / 2) }, g);
    const t = svgEl('text', { 'font-size': round1(size), 'text-anchor': 'middle' }, g);
    writeRichSpanContent(t, nt.text, size);
    let tw = 0;
    try { tw = t.getComputedTextLength(); } catch (_) { /* not rendered */ }
    if (!tw) tw = estimateTextWidth(nt.text, size);
    const w = tw + padX * 2;
    const targetEl = idx[nt.at];
    const b = getTargetBox(idx, wireMap, nt.at, nt.t);
    const gap = size * 0.8;

    let cx;
    let cy;
    if (nt.dx != null || nt.dy != null) {
      const side = nt.side || (b.y - h - gap > vb.y ? 'top' : 'bottom');
      cx = b.x + b.w / 2;
      cy = b.y + b.h / 2;
      if (side === 'top') cy = b.y - gap - h / 2;
      else if (side === 'bottom') cy = b.y + b.h + gap + h / 2;
      else if (side === 'left') cx = b.x - gap - w / 2;
      else if (side === 'right') cx = b.x + b.w + gap + w / 2;
      cx += nt.dx || 0;
      cy += nt.dy || 0;
      [cx, cy] = clampCenter(cx, cy, w, h);
    } else {
      const hasPrefSide = Boolean(nt.side && baseSides.includes(nt.side));
      const sides = hasPrefSide ? SIDE_ORDERS[nt.side] : baseSides;
      let best = null;
      const tryCand = (rawCx, rawCy, pref) => {
        const [ccx, ccy, shift] = clampCenter(rawCx, rawCy, w, h);
        const box = { x: ccx - w / 2, y: ccy - h / 2, w, h };
        const sc = scoreBox(box, targetEl, b, gap, shift, pref);
        if (!best || sc < best.sc) best = { cx: ccx, cy: ccy, sc };
      };
      const horizStep = Math.max(w * 0.6, b.w * 0.45, 36);
      const vertStep = Math.max(h * 1.15, b.h * 0.4, 30);
      const rings = [0, 1, 2];
      const shifts = [0, -0.5, 0.5, -1, 1, -2, 2, -3, 3];
      for (let ri = 0; ri < rings.length; ri++) {
        const extraGap = ri * (Math.max(h, 28) + 10);
        for (let si = 0; si < sides.length; si++) {
          const side = sides[si];
          const sidePen = hasPrefSide
            ? (si === 0 ? 0 : si < 3 ? 65 : 130)
            : si * 12;
          for (let k = 0; k < shifts.length; k++) {
            const sh = shifts[k];
            if (ri > 0 && Math.abs(sh) > 2) continue;
            let rx = b.x + b.w / 2;
            let ry = b.y + b.h / 2;
            if (side === 'top') { rx += sh * horizStep; ry = b.y - gap - extraGap - h / 2; }
            else if (side === 'bottom') { rx += sh * horizStep; ry = b.y + b.h + gap + extraGap + h / 2; }
            else if (side === 'left') { rx = b.x - gap - extraGap - w / 2; ry += sh * vertStep; }
            else if (side === 'right') { rx = b.x + b.w + gap + extraGap + w / 2; ry += sh * vertStep; }
            const pref = sidePen + ri * 95 + Math.abs(sh) * 35;
            tryCand(rx, ry, pref);
          }
        }
      }
      cx = best.cx;
      cy = best.cy;
    }

    const box = { x: cx - w / 2, y: cy - h / 2, w, h };
    placed.push(box);
    r.setAttribute('x', round1(box.x));
    r.setAttribute('y', round1(box.y));
    r.setAttribute('width', round1(w));
    t.setAttribute('x', round1(cx));
    t.setAttribute('y', round1(cy + size * 0.35));
    const targetShape = targetEl && targetEl.type === 'node' ? (targetEl.shape || 'box') : 'box';
    const targetOpts = targetEl && targetEl.orient ? { orient: targetEl.orient } : {};
    const tp = shapeRayPoint(b, [cx, cy], targetShape, targetOpts);
    const pp = shapeRayPoint(box, tp);
    if (Math.hypot(tp[0] - pp[0], tp[1] - pp[1]) > 4 && !boxesOverlap(box, b)) {
      line.setAttribute('x1', round1(pp[0]));
      line.setAttribute('y1', round1(pp[1]));
      line.setAttribute('x2', round1(tp[0]));
      line.setAttribute('y2', round1(tp[1]));
    } else {
      line.remove();
    }
  }
  return placed;
}
__exports.getTargetBox = getTargetBox;
__exports.collectNoteObstacles = collectNoteObstacles;
__exports.renderStepNotes = renderStepNotes;
};
__mods["player/overlays.mjs"] = function(__exports, __req) {
// Per-step story-layer overlays: dynamic highlight regions (L-regions) and
// collision-avoidant corner reading-order badges (L-badges).
// ZERO node:* imports, ZERO elkjs, static named ESM exports only.
const { arr, BADGE_CORNERS, clamp, isFinNum, round1, TOKEN_TONES } = __req("core/model.mjs");
const { estimateTextWidth } = __req("core/text.mjs");
const { expandBox, interArea } = __req("core/geometry.mjs");
const { kindVar, svgEl, writeRichSpanContent } = __req("player/svg-renderer.mjs");
const { collectNoteObstacles, getTargetBox } = __req("player/notes.mjs");

/**
 * Pure union bounding box for a region referencing one or more existing elements.
 * Supports nodes, groups, labels, waves (track box), and links (`_wirePts` / `_pts` / `route`).
 * Expands by `pad` and clamps strictly inside `vb` (inset by 2px) so regions never clip viewBox.
 */
function computeRegionBox(ofIds, idx, vb, pad = 8, slice = null) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const addBox = b => {
    if (!b || !isFinNum(b.x) || !isFinNum(b.y) || !isFinNum(b.w) || !isFinNum(b.h)) return;
    if (b.x < minX) minX = b.x;
    if (b.y < minY) minY = b.y;
    if (b.x + b.w > maxX) maxX = b.x + b.w;
    if (b.y + b.h > maxY) maxY = b.y + b.h;
  };
  const addPt = pt => {
    if (!Array.isArray(pt) || pt.length < 2 || !isFinNum(pt[0]) || !isFinNum(pt[1])) return;
    if (pt[0] < minX) minX = pt[0];
    if (pt[1] < minY) minY = pt[1];
    if (pt[0] > maxX) maxX = pt[0];
    if (pt[1] > maxY) maxY = pt[1];
  };

  for (const id of arr(ofIds)) {
    const e = idx[id];
    if (!e) continue;
    if (e.type === 'link') {
      const pts = Array.isArray(e._wirePts) && e._wirePts.length >= 2
        ? e._wirePts
        : (Array.isArray(e._pts) && e._pts.length >= 2 ? e._pts : e.route);
      if (Array.isArray(pts)) pts.forEach(addPt);
    } else if (e._box) {
      addBox(e._box);
    }
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null;
  if (slice && (isFinNum(slice.t0) || isFinNum(slice.t1))) {
    const f0 = isFinNum(slice.t0) ? clamp(slice.t0, 0, 1) : 0;
    const f1 = isFinNum(slice.t1) ? clamp(slice.t1, 0, 1) : 1;
    const spanW = maxX - minX;
    const baseMinX = minX;
    minX = baseMinX + spanW * Math.min(f0, f1);
    maxX = baseMinX + spanW * Math.max(f0, f1);
  }
  const p = isFinNum(pad) && pad >= 0 ? pad : 8;
  let x0 = minX - p;
  let y0 = minY - p;
  let x1 = maxX + p;
  let y1 = maxY + p;

  if (vb && isFinNum(vb.x) && isFinNum(vb.y) && isFinNum(vb.w) && isFinNum(vb.h)) {
    const M = 2;
    x0 = clamp(x0, vb.x + M, vb.x + vb.w - M);
    y0 = clamp(y0, vb.y + M, vb.y + vb.h - M);
    x1 = clamp(x1, vb.x + M, vb.x + vb.w - M);
    y1 = clamp(y1, vb.y + M, vb.y + vb.h - M);
  }
  const w = Math.max(4, x1 - x0);
  const h = Math.max(4, y1 - y0);
  return { x: round1(x0), y: round1(y0), w: round1(w), h: round1(h) };
}

function resolveElementKind(el, idx) {
  let cur = el;
  const seen = new Set();
  for (let hop = 0; hop < 4 && cur; hop++) {
    if (cur.kind) return cur.kind;
    if (!cur.attach || seen.has(cur.attach)) break;
    seen.add(cur.attach);
    cur = idx[cur.attach];
  }
  return null;
}

/**
 * Render story-layer dynamic highlight boxes into `L-regions` (strictly below L-groups).
 */
function renderStepRegions(ctx, list) {
  const { layer, idx, kinds, vb } = ctx;
  if (!layer) return [];
  layer.textContent = '';
  const items = arr(list);
  if (!items.length) return [];

  const boxes = [];
  for (const reg of items) {
    if (!reg || typeof reg !== 'object') continue;
    const ofIds = arr(reg.of);
    if (!ofIds.length) continue;
    const box = computeRegionBox(
      ofIds,
      idx,
      vb,
      reg.pad != null ? reg.pad : 8,
      (isFinNum(reg.t0) || isFinNum(reg.t1)) ? { t0: reg.t0, t1: reg.t1 } : null
    );
    if (!box) continue;

    const tone = reg.tone && TOKEN_TONES.has(reg.tone) ? reg.tone : 'accent';
    const cls = ['region'];
    if (tone !== 'accent') cls.push('t-' + tone);
    if (reg.dashed) cls.push('is-dashed');
    const g = svgEl('g', { class: cls.join(' ') }, layer);
    if (tone === 'kind') {
      const kName = reg.kind || (ofIds.map(id => resolveElementKind(idx[id], idx)).find(Boolean) || null);
      g.style.setProperty('--k', kindVar(kinds || {}, kName));
    }
    svgEl('rect', { x: box.x, y: box.y, width: box.w, height: box.h }, g);
    boxes.push(box);
  }
  return boxes;
}

const CORNER_ORDERS = {
  tl: ['tl', 'tr', 'bl', 'br'],
  tr: ['tr', 'tl', 'br', 'bl'],
  bl: ['bl', 'br', 'tl', 'tr'],
  br: ['br', 'bl', 'tr', 'tl'],
};

/**
 * Render compact corner reading-order badges into `L-badges` with 4-corner collision avoidance.
 * Avoids viewBox clip, other badges, tokens, visible text (including own node text & neighbors),
 * and lifts cleanly outside on narrow `sharp` cells (< 56px wide or < 36px tall).
 * Returns placed badge boxes so `renderStepNotes` avoids them too.
 */
function renderStepBadges(ctx, list) {
  const { layer, idx, kinds, wireMap, vb, base, tokenBoxes } = ctx;
  if (!layer) return [];
  layer.textContent = '';
  const items = arr(list);
  if (!items.length) return [];

  const M = 4;
  const obs = collectNoteObstacles(ctx, false);
  const placed = [];
  const tokBoxes = arr(tokenBoxes);
  const fontSize = round1(clamp(base * 0.72, 10, 12.5));
  const bh = round1(fontSize * 1.65);

  const clampCenter = (rawCx, rawCy, bw) => {
    const minCx = vb.x + bw / 2 + M;
    const maxCx = vb.x + vb.w - bw / 2 - M;
    const minCy = vb.y + bh / 2 + M;
    const maxCy = vb.y + vb.h - bh / 2 - M;
    const cx = minCx <= maxCx ? clamp(rawCx, minCx, maxCx) : vb.x + vb.w / 2;
    const cy = minCy <= maxCy ? clamp(rawCy, minCy, maxCy) : vb.y + vb.h / 2;
    return [cx, cy, Math.hypot(cx - rawCx, cy - rawCy)];
  };

  const scoreBadge = (box, anchorId, clampShift, prefPen) => {
    let sc = prefPen + (clampShift > 0.5 ? 600 + clampShift * 25 : 0);
    for (const pb of placed) {
      const a = interArea(box, expandBox(pb, 2));
      if (a > 0) sc += 50000 + a * 80;
    }
    for (const tb of tokBoxes) {
      const a = interArea(box, expandBox(tb, 2));
      if (a > 0) sc += 35000 + a * 50;
    }
    for (const o of obs) {
      if (o.isText) {
        const a = interArea(box, expandBox(o.box, 1));
        if (a > 0) sc += (o.dim ? 3000 : 28000) + a * (o.dim ? 8 : 55);
      } else if (o.id !== anchorId) {
        const a = interArea(box, o.box);
        if (a > 0) sc += (o.dim ? 200 : 1800) + a * (o.dim ? 1 : 6);
      }
    }
    return sc;
  };

  for (let bi = 0; bi < items.length; bi++) {
    const bd = items[bi];
    if (!bd || typeof bd !== 'object' || !bd.at) continue;
    const targetEl = idx[bd.at];
    if (!targetEl) continue;
    const b = getTargetBox(idx, wireMap, bd.at, null);
    if (!b) continue;

    const rawText = bd.text != null ? String(bd.text).trim() : String(bi + 1);
    const txt = rawText || String(bi + 1);
    const tone = bd.tone && TOKEN_TONES.has(bd.tone) ? bd.tone : 'accent';
    const g = svgEl('g', { class: 'badge' + (tone !== 'accent' ? ' t-' + tone : ''), 'data-at': bd.at }, layer);
    if (tone === 'kind') {
      g.style.setProperty('--k', kindVar(kinds || {}, resolveElementKind(targetEl, idx)));
    }
    const r = svgEl('rect', { height: bh, rx: round1(bh / 2) }, g);
    const t = svgEl('text', { 'font-size': fontSize, 'text-anchor': 'middle' }, g);
    writeRichSpanContent(t, txt, fontSize);
    let tw = 0;
    try { tw = t.getComputedTextLength(); } catch (_) { /* not rendered */ }
    if (!tw) tw = estimateTextWidth(txt, fontSize);
    const bw = round1(Math.max(bh, tw + fontSize * 0.9));

    const isNarrow = targetEl.type === 'node' && (b.w < 56 || b.h < 36 || (targetEl.sharp && b.w < 68));
    const isLink = targetEl.type === 'link';
    const prefCorner = bd.corner && BADGE_CORNERS.has(bd.corner) ? bd.corner : null;
    const corners = prefCorner ? CORNER_ORDERS[prefCorner] : ['tl', 'tr', 'br', 'bl'];

    let best = null;
    const tryPos = (rawCx, rawCy, pref) => {
      const [cx, cy, shift] = clampCenter(rawCx, rawCy, bw);
      const box = { x: cx - bw / 2, y: cy - bh / 2, w: bw, h: bh };
      const sc = scoreBadge(box, bd.at, shift, pref);
      if (!best || sc < best.sc) best = { cx, cy, sc };
    };

    if (isLink) {
      const gap = bh * 0.65;
      tryPos(b.x + b.w / 2, b.y - gap, 0);
      tryPos(b.x + b.w / 2, b.y + b.h + gap, 10);
      tryPos(b.x - bw / 2 - 4, b.y + b.h / 2, 20);
      tryPos(b.x + b.w + bw / 2 + 4, b.y + b.h / 2, 20);
    } else {
      for (let ci = 0; ci < corners.length; ci++) {
        const c = corners[ci];
        const cornerPen = prefCorner ? (ci === 0 ? 0 : ci * 45) : ci * 12;
        const isLeft = c === 'tl' || c === 'bl';
        const isTop = c === 'tl' || c === 'tr';

        // Variant A: snug corner straddle (preferred on normal nodes/groups)
        const snugX = isLeft ? b.x + 2 : b.x + b.w - 2;
        const snugY = isTop ? b.y + 2 : b.y + b.h - 2;
        tryPos(snugX, snugY, cornerPen + (isNarrow ? 160 : 0));

        // Variant B: lifted vertically outside edge (preferred on narrow/sharp cells so it never covers own or neighbor text)
        const insetX = b.w <= bw + 8
          ? b.x + b.w / 2
          : (isLeft ? b.x + bw * 0.45 : b.x + b.w - bw * 0.45);
        const liftY = isTop ? b.y - bh * 0.55 - 2 : b.y + b.h + bh * 0.55 + 2;
        tryPos(insetX, liftY, cornerPen + (isNarrow ? 0 : 85));

        // Variant C: outer corner clear of box (fallback when corner & top/bottom are crowded)
        const outX = isLeft ? b.x - bw * 0.45 - 2 : b.x + b.w + bw * 0.45 + 2;
        const outY = isTop ? b.y - bh * 0.35 : b.y + b.h + bh * 0.35;
        tryPos(outX, outY, cornerPen + 140);
      }
    }

    const cx = best.cx;
    const cy = best.cy;
    const box = { x: round1(cx - bw / 2), y: round1(cy - bh / 2), w: bw, h: bh };
    placed.push(box);
    r.setAttribute('x', box.x);
    r.setAttribute('y', box.y);
    r.setAttribute('width', bw);
    t.setAttribute('x', round1(cx));
    t.setAttribute('y', round1(cy + fontSize * 0.35));
  }

  return placed;
}
__exports.computeRegionBox = computeRegionBox;
__exports.renderStepRegions = renderStepRegions;
__exports.renderStepBadges = renderStepBadges;
};
__mods["player/tokens.mjs"] = function(__exports, __req) {
// Per-step token path construction, static still placement, chained relay scheduling, and animation controller.
const { arr, clamp, resolveTokenChain, round1, TOKEN_TONES } = __req("core/model.mjs");
const { estimateTextWidth } = __req("core/text.mjs");
const { expandBox, interArea, pointAtArcDist, polylineLength } = __req("core/geometry.mjs");
const { kindVar, svgEl, writeRichSpanContent } = __req("player/svg-renderer.mjs");
const { collectNoteObstacles } = __req("player/notes.mjs");

function buildStepToken(ctx, t) {
  const { layer, idx, wireMap, vb, base, kinds } = ctx;
  const viaIds = arr(t.via || t.on);
  if (!viaIds.length) return null;
  const viaLinks = viaIds.map(id => idx[id]).filter(Boolean);
  if (!viaLinks.length) return null;

  const routesById = new Map();
  for (const l of viaLinks) {
    if (!l || l.id == null) continue;
    const rawPts = l._pts || l._wirePts || l.route;
    if (Array.isArray(rawPts) && rawPts.length >= 2) {
      routesById.set(l.id, rawPts);
    } else if (wireMap[l.id]) {
      const P = wireMap[l.id];
      const L = P.getTotalLength();
      if (L > 0.1) {
        const p0 = P.getPointAtLength(0);
        const p1 = P.getPointAtLength(L);
        routesById.set(l.id, [[p0.x, p0.y], [p1.x, p1.y]]);
      }
    }
  }

  const chain = resolveTokenChain(viaLinks, t.from || null, {
    reverse: Boolean(t.reverse),
    routesById,
  });
  const pts = [];
  const segs = [];
  for (const segInfo of chain.segments) {
    const P = wireMap[segInfo.id];
    if (!P) continue;
    const L = P.getTotalLength();
    if (!(L > 0.1)) continue;
    const n = Math.max(8, Math.ceil(L / 6));
    const seg = [];
    for (let i = 0; i <= n; i++) {
      const q = P.getPointAtLength(L * i / n);
      seg.push([q.x, q.y]);
    }
    if (segInfo.reverse) seg.reverse();
    segs.push(seg);
    pts.push(...seg);
  }
  if (!pts.length) return null;

  const acc = [0];
  for (let i = 1; i < pts.length; i++) {
    acc.push(acc[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  }
  const total = acc[acc.length - 1] || 1;
  const at = p => {
    const target = clamp(p, 0, 1) * total;
    let lo = 0;
    let hi = acc.length - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (acc[mid] < target) lo = mid;
      else hi = mid;
    }
    const span = acc[hi] - acc[lo] || 1;
    const k = (target - acc[lo]) / span;
    return [
      pts[lo][0] + (pts[hi][0] - pts[lo][0]) * k,
      pts[lo][1] + (pts[hi][1] - pts[lo][1]) * k,
    ];
  };

  const tone = t.tone && TOKEN_TONES.has(t.tone) ? t.tone : 'accent';
  const g = svgEl('g', { class: 'token' + (tone !== 'accent' ? ' t-' + tone : '') }, layer);
  if (tone === 'kind') {
    const firstWithKind = viaLinks.find(l => l && l.kind) || viaLinks[0];
    g.style.setProperty('--k', kindVar(kinds || {}, firstWithKind && firstWithKind.kind));
  }
  let tokW;
  let tokH;
  if (t.text) {
    const size = base * 0.8;
    const h = size * 1.7;
    const r = svgEl('rect', { y: round1(-h / 2), height: round1(h), rx: round1(h / 2) }, g);
    const tx = svgEl('text', { 'font-size': round1(size), 'text-anchor': 'middle', y: round1(size * 0.35) }, g);
    writeRichSpanContent(tx, t.text, size);
    let tw = 0;
    try { tw = tx.getComputedTextLength(); } catch (_) { /* not rendered */ }
    const w = (tw || estimateTextWidth(t.text, size)) + size * 1.2;
    r.setAttribute('x', round1(-w / 2));
    r.setAttribute('width', round1(w));
    tokW = w;
    tokH = h;
  } else {
    const rad = base * 0.42;
    svgEl('circle', { r: round1(rad) }, g);
    tokW = rad * 2;
    tokH = rad * 2;
  }

  const dur = t.dur ? t.dur * 1000 : clamp(total / (vb.w * 0.3) * 1000, 1100, 4200);
  const maxRuns = Number.isInteger(t.repeat) && t.repeat >= 1
    ? t.repeat
    : (t.once ? 1 : Infinity);
  return {
    g,
    at,
    segs,
    dur,
    pause: 650,
    delay: (t.delay || 0) * 1000,
    after: Number.isInteger(t.after) ? t.after : null,
    maxRuns,
    tone,
    w: tokW,
    h: tokH,
  };
}

function pickStillTokenPlacement(k, vb, obs, placedToks) {
  const M = 4;
  const fracs = [0.5, 0.35, 0.65, 0.25, 0.75, 0.15, 0.85];
  const segLens = k.segs.map(seg => (seg && seg.length >= 2 ? polylineLength(seg) : 0));
  const segOffsets = [];
  let totalLen = 0;
  for (let i = 0; i < segLens.length; i++) {
    segOffsets.push(totalLen);
    totalLen += segLens[i];
  }
  const midSeg = (k.segs.length - 1) / 2;
  let best = null;
  const evalPt = (x, y, p, pref) => {
    const box = { x: x - k.w / 2, y: y - k.h / 2, w: k.w, h: k.h };
    let sc = pref;
    if (
      box.x < vb.x + M ||
      box.y < vb.y + M ||
      box.x + box.w > vb.x + vb.w - M ||
      box.y + box.h > vb.y + vb.h - M
    ) {
      sc += 30000;
    }
    for (const pl of placedToks) {
      const a = interArea(box, expandBox(pl, 3));
      if (a > 0) sc += 40000 + a * 50;
    }
    for (const o of obs) {
      const a = interArea(box, o.box);
      if (a > 0) sc += o.fixed + a * o.weight;
    }
    if (!best || sc < best.sc) best = { x, y, p, sc };
  };

  for (let si = 0; si < k.segs.length; si++) {
    const seg = k.segs[si];
    const sLen = segLens[si];
    if (!seg || seg.length < 2 || !(sLen > 1)) continue;
    for (let fi = 0; fi < fracs.length; fi++) {
      const pt = pointAtArcDist(seg, fracs[fi] * sLen);
      const p = totalLen > 0 ? clamp((segOffsets[si] + fracs[fi] * sLen) / totalLen, 0, 1) : 0.5;
      evalPt(pt.x, pt.y, p, Math.abs(si - midSeg) * 20 + fi * 10);
    }
  }
  if (best) return { x: best.x, y: best.y, p: best.p };
  const mid = k.at(0.5);
  return { x: mid[0], y: mid[1], p: 0.5 };
}

function pickStillTokenPos(k, vb, obs, placedToks) {
  const pl = pickStillTokenPlacement(k, vb, obs, placedToks);
  return [pl.x, pl.y];
}

/**
 * Pure scheduler for chained (`after`) and finite (`once`/`repeat`) tokens.
 * Resolves `startOffset`, synchronized group cycle (preventing loop drift in relays),
 * per-pass stride `runStep`, and finite `settleAt` timestamp offset.
 */
function computeTokenSchedule(rawToks) {
  const n = rawToks.length;
  const resolved = new Array(n).fill(false);
  const visiting = new Array(n).fill(false);
  const startOffsets = new Array(n).fill(0);
  const validAfter = new Array(n).fill(-1);

  for (let i = 0; i < n; i++) {
    const k = rawToks[i];
    if (!k) continue;
    if (Number.isInteger(k.after) && k.after >= 0 && k.after < n && k.after !== i && rawToks[k.after]) {
      validAfter[i] = k.after;
    }
  }

  const resolveStart = i => {
    if (resolved[i]) return startOffsets[i];
    const k = rawToks[i];
    if (!k) return 0;
    const delay = k.delay || 0;
    const parentIdx = validAfter[i];
    if (parentIdx < 0 || visiting[i]) {
      startOffsets[i] = delay;
      resolved[i] = true;
      return delay;
    }
    visiting[i] = true;
    const parentStart = resolveStart(parentIdx);
    visiting[i] = false;
    startOffsets[i] = parentStart + rawToks[parentIdx].dur + delay;
    resolved[i] = true;
    return startOffsets[i];
  };

  for (let i = 0; i < n; i++) {
    if (rawToks[i]) resolveStart(i);
  }

  // Group chained tokens into undirected connected components so infinite relays share one cycle.
  const adj = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i++) {
    const p = validAfter[i];
    if (p >= 0) {
      adj[i].push(p);
      adj[p].push(i);
    }
  }

  const seen = new Array(n).fill(false);
  const scheduled = [];
  for (let i = 0; i < n; i++) {
    if (!rawToks[i] || seen[i]) continue;
    const compIdx = [];
    const stack = [i];
    seen[i] = true;
    while (stack.length) {
      const cur = stack.pop();
      compIdx.push(cur);
      for (const nb of adj[cur]) {
        if (!seen[nb] && rawToks[nb]) {
          seen[nb] = true;
          stack.push(nb);
        }
      }
    }

    let minStart = Infinity;
    let maxEnd = 0;
    let maxPause = 0;
    for (const ci of compIdx) {
      const k = rawToks[ci];
      const st = startOffsets[ci];
      if (st < minStart) minStart = st;
      if (st + k.dur > maxEnd) maxEnd = st + k.dur;
      if (k.pause > maxPause) maxPause = k.pause;
    }
    if (!Number.isFinite(minStart)) minStart = 0;
    const groupCycle = Math.max(1, (maxEnd - minStart) + maxPause);

    for (const ci of compIdx) {
      const k = rawToks[ci];
      const st = startOffsets[ci];
      const maxRuns = Number.isFinite(k.maxRuns) ? k.maxRuns : Infinity;
      const runStep = compIdx.length > 1 ? groupCycle : (k.dur + k.pause);
      k.startOffset = st;
      k.groupMinStart = minStart;
      k.groupCycle = groupCycle;
      k.relStart = st - minStart;
      k.runStep = runStep;
      k.settleAt = Number.isFinite(maxRuns) ? st + (maxRuns - 1) * runStep + k.dur : Infinity;
    }
  }

  for (let i = 0; i < n; i++) {
    if (rawToks[i]) scheduled.push(rawToks[i]);
  }
  return scheduled;
}

function renderStepTokens(ctx, list) {
  const { layer, vb, still } = ctx;
  layer.textContent = '';
  const rawToks = list.map(t => buildStepToken(ctx, t));
  const toks = computeTokenSchedule(rawToks);
  if (!toks.length) return { tokenBoxes: [], stop: () => {} };

  const ease = p => (p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2);
  const put = (k, p) => {
    const [x, y] = k.at(ease(p));
    k.g.setAttribute('transform', `translate(${round1(x)},${round1(y)})`);
    k.g.style.opacity = p < 0.06 ? p / 0.06 : p > 0.94 ? Math.max(0, (1 - p) / 0.06) : 1;
  };
  const placeSettled = k => {
    k.g.setAttribute('transform', `translate(${round1(k.restX)},${round1(k.restY)})`);
    k.g.style.opacity = 1;
  };

  // Precompute collision-free rest positions shared by #still=1, reduced-motion, and finite settling.
  const obs = collectNoteObstacles(ctx, false);
  const placedToks = [];
  for (const k of toks) {
    const pl = pickStillTokenPlacement(k, vb, obs, placedToks);
    k.restX = pl.x;
    k.restY = pl.y;
    k.restP = pl.p;
    placedToks.push({ x: pl.x - k.w / 2, y: pl.y - k.h / 2, w: k.w, h: k.h });
  }

  const reducedMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  if (still || reducedMotion) {
    for (const k of toks) placeSettled(k);
    return { tokenBoxes: placedToks, stop: () => {} };
  }

  let rafId = 0;
  let stopped = false;
  const t0 = performance.now();
  const frame = now => {
    if (stopped) return;
    let allSettled = true;
    for (const k of toks) {
      if (Number.isFinite(k.maxRuns)) {
        const relNow = now - t0 - k.startOffset;
        if (relNow < 0) {
          k.g.style.opacity = 0;
          allSettled = false;
          continue;
        }
        const totalSpan = (k.maxRuns - 1) * k.runStep + k.dur;
        if (relNow >= totalSpan) {
          placeSettled(k);
          continue;
        }
        allSettled = false;
        const runIdx = Math.floor(relNow / k.runStep);
        const inRun = relNow - runIdx * k.runStep;
        if (runIdx < k.maxRuns - 1) {
          if (inRun <= k.dur) put(k, clamp(inRun / k.dur, 0, 1));
          else k.g.style.opacity = 0;
        } else {
          const u = clamp(inRun / k.dur, 0, 1);
          const [x, y] = k.at(ease(u) * k.restP);
          k.g.setAttribute('transform', `translate(${round1(x)},${round1(y)})`);
          k.g.style.opacity = u < 0.08 ? u / 0.08 : 1;
        }
      } else {
        allSettled = false;
        const elapsed = now - t0 - k.groupMinStart;
        if (elapsed < 0) {
          k.g.style.opacity = 0;
          continue;
        }
        const cyElapsed = elapsed % k.groupCycle;
        const local = cyElapsed - k.relStart;
        if (local < 0 || local > k.dur) {
          k.g.style.opacity = 0;
          continue;
        }
        put(k, clamp(local / k.dur, 0, 1));
      }
    }
    if (!allSettled) {
      rafId = requestAnimationFrame(frame);
    } else {
      rafId = 0;
    }
  };
  rafId = requestAnimationFrame(frame);

  return {
    tokenBoxes: placedToks,
    stop: () => {
      stopped = true;
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    },
  };
}

function createTokenController() {
  let activeStop = null;
  let tokenBoxes = [];
  return {
    start(ctx, list) {
      if (activeStop) {
        activeStop();
        activeStop = null;
      }
      const res = renderStepTokens(ctx, list);
      activeStop = res.stop;
      tokenBoxes = res.tokenBoxes;
      return tokenBoxes;
    },
    stop() {
      if (activeStop) {
        activeStop();
        activeStop = null;
      }
    },
    getTokenBoxes() {
      return tokenBoxes;
    },
  };
}
__exports.buildStepToken = buildStepToken;
__exports.pickStillTokenPlacement = pickStillTokenPlacement;
__exports.pickStillTokenPos = pickStillTokenPos;
__exports.computeTokenSchedule = computeTokenSchedule;
__exports.renderStepTokens = renderStepTokens;
__exports.createTokenController = createTokenController;
};
__mods["player/camera.mjs"] = function(__exports, __req) {
// Declarative smooth camera framing and rAF viewBox transition controller for <dg-player>.
// ZERO node:* imports, ZERO external packages, static named ESM exports only.
const { arr, CAMERA_DEFAULTS, clamp, isFinNum } = __req("core/model.mjs");
const { getSvgBBox } = __req("core/geometry.mjs");

function easeInOutCubic(t) {
  const u = clamp(t, 0, 1);
  return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
}

function resolveElementCameraBox(ctx, id) {
  if (!ctx || !id) return null;
  const g = ctx.gMap && ctx.gMap[id];
  if (g && g.classList && g.classList.contains('is-hidden')) return null;
  if (g) {
    const svgBox = getSvgBBox(ctx.svg, ctx.svgInv, g);
    if (svgBox && svgBox.w > 0 && svgBox.h > 0) return svgBox;
  }
  const e = ctx.idx && ctx.idx[id];
  if (!e) return null;
  if (e.type === 'link') {
    const pts = Array.isArray(e._wirePts) && e._wirePts.length >= 2
      ? e._wirePts
      : (Array.isArray(e._pts) && e._pts.length >= 2 ? e._pts : e.route);
    let box = null;
    if (Array.isArray(pts) && pts.length) {
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      for (const pt of pts) {
        if (!Array.isArray(pt) || pt.length < 2 || !isFinNum(pt[0]) || !isFinNum(pt[1])) continue;
        if (pt[0] < x0) x0 = pt[0];
        if (pt[1] < y0) y0 = pt[1];
        if (pt[0] > x1) x1 = pt[0];
        if (pt[1] > y1) y1 = pt[1];
      }
      if (Number.isFinite(x0)) {
        box = { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
      }
    }
    if (e._llblFallback) {
      const lb = e._llblFallback;
      if (!box) return { ...lb };
      const nx0 = Math.min(box.x, lb.x);
      const ny0 = Math.min(box.y, lb.y);
      const nx1 = Math.max(box.x + box.w, lb.x + lb.w);
      const ny1 = Math.max(box.y + box.h, lb.y + lb.h);
      box = { x: nx0, y: ny0, w: nx1 - nx0, h: ny1 - ny0 };
    }
    return box;
  }
  if (e.type === 'wave') return e._fullBox || e._box || null;
  return e._box || null;
}

function computeCameraTarget(ctx, sc, st) {
  const vb = ctx && ctx.vb;
  const raw = st && st.camera !== undefined
    ? st.camera
    : (sc && sc.camera !== undefined ? sc.camera : 'fit');
  const isObj = Boolean(raw && typeof raw === 'object' && !Array.isArray(raw));
  const dur = isObj && isFinNum(raw.dur)
    ? clamp(raw.dur, 0, CAMERA_DEFAULTS.maxDur)
    : CAMERA_DEFAULTS.dur;

  if (!vb || !(vb.w > 0) || !(vb.h > 0) || raw == null || raw === 'fit') {
    return { zoom: 1, panX: 0, panY: 0, dur };
  }

  const pad = isObj && isFinNum(raw.pad) && raw.pad > 0 ? raw.pad : CAMERA_DEFAULTS.pad;
  const maxZoom = clamp(
    isObj && isFinNum(raw.maxZoom) ? raw.maxZoom : CAMERA_DEFAULTS.maxZoom,
    CAMERA_DEFAULTS.minZoom,
    CAMERA_DEFAULTS.maxZoomLimit
  );
  const explicitZoom = isObj && isFinNum(raw.zoom)
    ? clamp(raw.zoom, CAMERA_DEFAULTS.minZoom, CAMERA_DEFAULTS.maxZoomLimit)
    : null;
  const hasExplicitTarget = isObj && raw.target != null;
  const targetIds = hasExplicitTarget ? arr(raw.target) : arr(st && st.focus);

  if (!targetIds.length) {
    return { zoom: 1, panX: 0, panY: 0, dur };
  }

  let svgInv = null;
  try {
    const sctm = ctx.svg && typeof ctx.svg.getScreenCTM === 'function' ? ctx.svg.getScreenCTM() : null;
    if (sctm && typeof sctm.inverse === 'function') svgInv = sctm.inverse();
  } catch (_) { /* ignore */ }
  const boxCtx = { ...ctx, svgInv };

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const addBox = b => {
    if (!b || !isFinNum(b.x) || !isFinNum(b.y) || !isFinNum(b.w) || !isFinNum(b.h)) return;
    if (b.w <= 0 && b.h <= 0) return;
    if (b.x < minX) minX = b.x;
    if (b.y < minY) minY = b.y;
    if (b.x + b.w > maxX) maxX = b.x + b.w;
    if (b.y + b.h > maxY) maxY = b.y + b.h;
  };

  const visitedIds = new Set();
  const addTargetId = id => {
    if (!id || visitedIds.has(id)) return;
    visitedIds.add(id);
    addBox(resolveElementCameraBox(boxCtx, id));
    const e = ctx.idx && ctx.idx[id];
    if (e && e.type === 'group' && e._members) {
      for (const mid of e._members) addTargetId(mid);
    }
  };

  for (const id of targetIds) addTargetId(id);

  if (!hasExplicitTarget && ctx.gMap) {
    for (const [id, g] of Object.entries(ctx.gMap)) {
      if (g && g.classList && g.classList.contains('is-focus')) {
        addTargetId(id);
      }
    }
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
    return { zoom: 1, panX: 0, panY: 0, dur };
  }

  // Include already-laid-out per-step overlays so notes/regions/badges never clip outside the camera frame.
  for (const b of arr(ctx.noteBoxes)) addBox(b);
  for (const b of arr(ctx.regionBoxes)) addBox(b);
  for (const b of arr(ctx.badgeBoxes)) addBox(b);

  const uw = Math.max(1, maxX - minX);
  const uh = Math.max(1, maxY - minY);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;

  let z;
  if (explicitZoom != null) {
    z = explicitZoom <= 1.02 ? 1 : explicitZoom;
  } else {
    const needW = uw + 2 * pad;
    const needH = uh + 2 * pad;
    const fitZ = Math.min(vb.w / Math.max(1, needW), vb.h / Math.max(1, needH));
    const clampedZ = clamp(fitZ, 1, maxZoom);
    z = clampedZ <= 1.02 ? 1 : clampedZ;
  }

  if (z <= 1) {
    return { zoom: 1, panX: 0, panY: 0, dur };
  }

  const curW = vb.w / z;
  const curH = vb.h / z;
  const panX = clamp(cx - curW / 2 - vb.x, 0, Math.max(0, vb.w - curW));
  const panY = clamp(cy - curH / 2 - vb.y, 0, Math.max(0, vb.h - curH));
  return { zoom: z, panX, panY, dur };
}

function createCameraController() {
  let rafId = 0;
  let cancelled = false;

  const cancel = () => {
    cancelled = true;
    if (rafId && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId);
    }
    rafId = 0;
  };

  const animateTo = ({ vb, from, to, dur, instant, onFrame }) => {
    cancel();
    if (!vb || !(vb.w > 0) || !(vb.h > 0) || !to || typeof onFrame !== 'function') return;

    const fZoom = from && isFinNum(from.zoom) && from.zoom >= 1 ? from.zoom : 1;
    const fPanX = from && isFinNum(from.panX) ? from.panX : 0;
    const fPanY = from && isFinNum(from.panY) ? from.panY : 0;
    const sameSpot =
      Math.abs(to.zoom - fZoom) < 1e-3 &&
      Math.abs(to.panX - fPanX) < 0.5 &&
      Math.abs(to.panY - fPanY) < 0.5;

    if (instant || !(dur > 0) || sameSpot || typeof requestAnimationFrame !== 'function') {
      onFrame(to.zoom, to.panX, to.panY);
      return;
    }

    const w0 = vb.w / fZoom;
    const x0 = vb.x + fPanX;
    const y0 = vb.y + fPanY;
    const w1 = vb.w / to.zoom;
    const x1 = vb.x + to.panX;
    const y1 = vb.y + to.panY;

    cancelled = false;
    const nowFn = typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? () => performance.now()
      : () => Date.now();
    const t0 = nowFn();

    const tick = now => {
      if (cancelled) return;
      const u = clamp((now - t0) / dur, 0, 1);
      if (u >= 1) {
        rafId = 0;
        onFrame(to.zoom, to.panX, to.panY);
        return;
      }
      const e = easeInOutCubic(u);
      const w = w0 + (w1 - w0) * e;
      const x = x0 + (x1 - x0) * e;
      const y = y0 + (y1 - y0) * e;
      const z = clamp(vb.w / Math.max(1, w), 1, CAMERA_DEFAULTS.maxZoomLimit);
      const curW = vb.w / z;
      const curH = vb.h / z;
      const px = clamp(x - vb.x, 0, Math.max(0, vb.w - curW));
      const py = clamp(y - vb.y, 0, Math.max(0, vb.h - curH));
      onFrame(z, px, py);
      if (!cancelled) {
        rafId = requestAnimationFrame(tick);
      }
    };

    rafId = requestAnimationFrame(tick);
  };

  return { cancel, animateTo };
}
__exports.easeInOutCubic = easeInOutCubic;
__exports.resolveElementCameraBox = resolveElementCameraBox;
__exports.computeCameraTarget = computeCameraTarget;
__exports.createCameraController = createCameraController;
};
__mods["player/component.mjs"] = function(__exports, __req) {
// <dg-player> CustomElement shell, controls, keyboard navigation, and stateless step driver.
const { arr, clamp, escHtml, parseFlowItem, round1 } = __req("core/model.mjs");
const { plainText, renderInlineMd } = __req("core/text.mjs");
const { validateDiagramRuntime } = __req("core/validate.mjs");
const { PLAYER_STYLES } = __req("player/styles.mjs");
const { SVG_NS, kindVar, renderDiagramSvg, resolveFallbackGeometry, writeRichSpanContent, writeSvgLines } = __req("player/svg-renderer.mjs");
const { renderStepNotes } = __req("player/notes.mjs");
const { renderStepBadges, renderStepRegions } = __req("player/overlays.mjs");
const { createTokenController } = __req("player/tokens.mjs");
const { computeCameraTarget, createCameraController } = __req("player/camera.mjs");

function defineDgPlayer(win) {
  if (!win || !win.customElements || typeof win.customElements.get !== 'function') return null;
  if (win.customElements.get('dg-player')) return win.DgPlayer || null;
  const BaseElement = typeof HTMLElement !== 'undefined' ? HTMLElement : win.HTMLElement;
  if (typeof BaseElement !== 'function') return null;

  class DgPlayer extends BaseElement {
    static get observedAttributes() { return ['src', 'scene', 'step']; }

    constructor() {
      super();
      this._root = this.attachShadow({ mode: 'open' });
      this._si = 0;
      this._step = 0;
      this._timer = 0;
      this._tokens = createTokenController();
      this._camera = createCameraController();
      this._tokenBoxes = [];
      this._regionBoxes = [];
      this._noteBoxes = [];
      this._playing = false;
      this._ready = false;
      this._origOpen = false;
      this._zoom = 1;
      this._panX = 0;
      this._panY = 0;
      this._drag = null;
      this._onKey = this._onKey.bind(this);
    }

    connectedCallback() {
      if (!this.$) this._buildShell();
      this._global = this.getAttribute('keyboard') === 'global';
      if (this._global) {
        document.addEventListener('keydown', this._onKey);
      } else {
        if (!this.hasAttribute('tabindex')) this.tabIndex = 0;
        this.addEventListener('keydown', this._onKey);
      }
      if (this._data) {
        if (!this._ready) this._init();
      } else {
        this._load();
      }
    }

    disconnectedCallback() {
      this.pause();
      this._tokens.stop();
      if (this._camera) this._camera.cancel();
      document.removeEventListener('keydown', this._onKey);
      this.removeEventListener('keydown', this._onKey);
    }

    attributeChangedCallback(name, o, v) {
      if (!this._ready || o === v) return;
      if (name === 'src') {
        this._data = null;
        this._ready = false;
        this._load();
      } else if (name === 'scene') {
        this.goto(v, 0);
      } else if (name === 'step') {
        this.goto(null, parseInt(v, 10) || 0);
      }
    }

    set data(d) {
      this._data = d;
      this._ready = false;
      if (this.$ && this.isConnected) this._init();
    }
    get data() { return this._data; }
    get step() { return this._step; }
    get scene() {
      return this._data && this._data.scenes[this._si] ? this._data.scenes[this._si].id : null;
    }

    async _load() {
      const inline = this.querySelector('script[type="application/json"]');
      try {
        if (inline) {
          this._data = JSON.parse(inline.textContent);
        } else if (this.getAttribute('src')) {
          const r = await fetch(this.getAttribute('src'));
          if (!r.ok) throw new Error('HTTP ' + r.status);
          this._data = await r.json();
        } else {
          return;
        }
        this._init();
      } catch (e) {
        this._fail(['无法加载图数据: ' + e.message]);
      }
    }

    _buildShell() {
      this._root.innerHTML = `<style>${PLAYER_STYLES}</style>
<div class="wrap" part="frame">
  <div class="head" part="head"><div class="ttl"><span class="title"></span><span class="src"></span></div>
    <div class="tools"><div class="seg"></div><div class="zoom-ctl" aria-label="缩放控制"><button class="z-out" title="缩小 (-)">−</button><button class="z-reset" title="重置缩放 (0)">100%</button><button class="z-in" title="放大 (+)">+</button></div><button class="orig-btn" hidden title="对照原图 (O)">原图</button></div></div>
  <div class="summary" hidden></div>
  <div class="legend" hidden></div>
  <div class="stage" part="stage"><svg class="dg" xmlns="${SVG_NS}"></svg><div class="tip"><b></b><span></span></div>
    <div class="orig"><img alt="original figure"></div><div class="err" hidden></div></div>
  <div class="cap" part="caption"><div class="cap-head"><span class="idx"></span><span class="ctitle"></span><span class="tag" hidden></span></div>
    <div class="say"></div><div class="ref" hidden></div></div>
  <div class="ctl" part="controls"><button class="prev">上一步</button><button class="play primary">播放</button><button class="next">下一步</button>
    <div class="dots"></div><span class="hint">← → 步进 · 空格 播放</span></div>
</div>`;
      const q = s => this._root.querySelector(s);
      this.$ = {
        title: q('.title'),
        src: q('.src'),
        seg: q('.seg'),
        zOut: q('.z-out'),
        zReset: q('.z-reset'),
        zIn: q('.z-in'),
        origBtn: q('.orig-btn'),
        summary: q('.summary'),
        legend: q('.legend'),
        stage: q('.stage'),
        svg: q('svg.dg'),
        tip: q('.tip'),
        orig: q('.orig'),
        origImg: q('.orig img'),
        err: q('.err'),
        idx: q('.idx'),
        ctitle: q('.ctitle'),
        tag: q('.tag'),
        say: q('.say'),
        ref: q('.ref'),
        prev: q('.prev'),
        play: q('.play'),
        next: q('.next'),
        dots: q('.dots'),
        hint: q('.hint'),
      };
      const tap = (btn, fn) => btn.addEventListener('click', e => { e.stopPropagation(); btn.blur(); fn(); });
      tap(this.$.prev, () => { this.pause(); this.prev(); });
      tap(this.$.next, () => { this.pause(); this.next(); });
      tap(this.$.play, () => (this._playing ? this.pause() : this.play()));
      if (this.$.zOut) tap(this.$.zOut, () => this.zoomOut());
      if (this.$.zReset) tap(this.$.zReset, () => this.resetZoom());
      if (this.$.zIn) tap(this.$.zIn, () => this.zoomIn());
      tap(this.$.origBtn, () => this._toggleOrig());
      this.$.orig.addEventListener('click', () => this._toggleOrig(false));
      this._root.addEventListener('click', () => this.$.tip.classList.remove('show'));
      this._bindZoomPan();
    }

    _bindZoomPan() {
      const svg = this.$.svg;
      if (!svg || typeof svg.addEventListener !== 'function') return;

      svg.addEventListener('wheel', ev => {
        if (!this._ready || this._origOpen || !(ev.ctrlKey || ev.metaKey)) return;
        ev.preventDefault();
        const r = svg.getBoundingClientRect ? svg.getBoundingClientRect() : null;
        const fx = r && r.width > 0 ? clamp((ev.clientX - r.left) / r.width, 0, 1) : 0.5;
        const fy = r && r.height > 0 ? clamp((ev.clientY - r.top) / r.height, 0, 1) : 0.5;
        const factor = ev.deltaY < 0 ? 1.2 : 1 / 1.2;
        this.setZoom(this._zoom * factor, fx, fy);
      }, { passive: false });

      svg.addEventListener('dblclick', ev => {
        if (!this._ready || this._origOpen) return;
        if (this._zoom > 1.01) {
          this.resetZoom();
        } else {
          const r = svg.getBoundingClientRect ? svg.getBoundingClientRect() : null;
          const fx = r && r.width > 0 ? clamp((ev.clientX - r.left) / r.width, 0, 1) : 0.5;
          const fy = r && r.height > 0 ? clamp((ev.clientY - r.top) / r.height, 0, 1) : 0.5;
          this.setZoom(2, fx, fy);
        }
      });

      svg.addEventListener('pointerdown', ev => {
        if (!this._ready || this._origOpen || this._zoom <= 1.01 || ev.button !== 0) return;
        if (this._camera) this._camera.cancel();
        const r = svg.getBoundingClientRect ? svg.getBoundingClientRect() : null;
        if (!r || !(r.width > 0) || !(r.height > 0)) return;
        this._drag = {
          id: ev.pointerId,
          startX: ev.clientX,
          startY: ev.clientY,
          panX: this._panX,
          panY: this._panY,
          rectW: r.width,
          rectH: r.height,
        };
        if (this.$.stage && this.$.stage.classList) this.$.stage.classList.add('is-panning');
        if (typeof svg.setPointerCapture === 'function') {
          try { svg.setPointerCapture(ev.pointerId); } catch (_) { /* ignore */ }
        }
        ev.preventDefault();
      });

      svg.addEventListener('pointermove', ev => {
        const dr = this._drag;
        if (!dr || !this._vb) return;
        const curW = this._vb.w / this._zoom;
        const curH = this._vb.h / this._zoom;
        const scale = Math.min(dr.rectW / curW, dr.rectH / curH);
        const dxSvg = scale > 0 ? (ev.clientX - dr.startX) / scale : 0;
        const dySvg = scale > 0 ? (ev.clientY - dr.startY) / scale : 0;
        this._panX = clamp(dr.panX - dxSvg, 0, Math.max(0, this._vb.w - curW));
        this._panY = clamp(dr.panY - dySvg, 0, Math.max(0, this._vb.h - curH));
        this._applyViewBox();
      });

      const endDrag = ev => {
        if (!this._drag) return;
        const pid = this._drag.id;
        this._drag = null;
        if (this.$.stage && this.$.stage.classList) this.$.stage.classList.remove('is-panning');
        if (ev && typeof svg.releasePointerCapture === 'function') {
          try { svg.releasePointerCapture(pid); } catch (_) { /* ignore */ }
        }
      };
      svg.addEventListener('pointerup', endDrag);
      svg.addEventListener('pointercancel', endDrag);
    }

    get zoom() { return this._zoom; }

    get fullViewBox() {
      if (!this._vb) return null;
      return {
        x: this._vb.x || 0,
        y: this._vb.y || 0,
        w: this._vb.w,
        h: this._vb.h,
      };
    }

    get currentViewBox() {
      if (!this._vb) return null;
      if (this._zoom <= 1) {
        return {
          x: this._vb.x || 0,
          y: this._vb.y || 0,
          w: this._vb.w,
          h: this._vb.h,
        };
      }
      return {
        x: round1(this._vb.x + this._panX) || 0,
        y: round1(this._vb.y + this._panY) || 0,
        w: round1(this._vb.w / this._zoom),
        h: round1(this._vb.h / this._zoom),
      };
    }

    setZoom(level, fx = 0.5, fy = 0.5) {
      if (!this._vb) return;
      if (this._camera) this._camera.cancel();
      const next = clamp(Math.round(level * 100) / 100, 1, 4);
      const oldW = this._vb.w / this._zoom;
      const oldH = this._vb.h / this._zoom;
      const wx = this._vb.x + this._panX + fx * oldW;
      const wy = this._vb.y + this._panY + fy * oldH;
      this._zoom = next <= 1.02 ? 1 : next;
      const newW = this._vb.w / this._zoom;
      const newH = this._vb.h / this._zoom;
      if (this._zoom === 1) {
        this._panX = 0;
        this._panY = 0;
      } else {
        this._panX = clamp(wx - this._vb.x - fx * newW, 0, Math.max(0, this._vb.w - newW));
        this._panY = clamp(wy - this._vb.y - fy * newH, 0, Math.max(0, this._vb.h - newH));
      }
      this._applyViewBox();
    }

    zoomIn() {
      const steps = [1, 1.25, 1.5, 2, 2.5, 3, 4];
      const next = steps.find(s => s > this._zoom + 0.01) || 4;
      this.setZoom(next);
    }

    zoomOut() {
      const steps = [4, 3, 2.5, 2, 1.5, 1.25, 1];
      const next = steps.find(s => s < this._zoom - 0.01) || 1;
      this.setZoom(next);
    }

    resetZoom() {
      if (this._camera) this._camera.cancel();
      this._zoom = 1;
      this._panX = 0;
      this._panY = 0;
      this._drag = null;
      this._applyViewBox();
    }

    _applyViewBox() {
      if (!this._vb || !this.$ || !this.$.svg) return;
      if (this._zoom <= 1) {
        this.$.svg.setAttribute('viewBox', `${this._vb.x} ${this._vb.y} ${this._vb.w} ${this._vb.h}`);
      } else {
        const w = this._vb.w / this._zoom;
        const h = this._vb.h / this._zoom;
        this.$.svg.setAttribute(
          'viewBox',
          `${round1(this._vb.x + this._panX)} ${round1(this._vb.y + this._panY)} ${round1(w)} ${round1(h)}`
        );
      }
      if (this.$.stage && this.$.stage.classList) {
        this.$.stage.classList.toggle('is-zoomed', this._zoom > 1);
        if (this._zoom <= 1) this.$.stage.classList.remove('is-panning');
      }
      if (this.$.zReset) {
        this.$.zReset.textContent = `${Math.round(this._zoom * 100)}%`;
        this.$.zReset.disabled = this._zoom <= 1;
      }
      if (this.$.zOut) this.$.zOut.disabled = this._zoom <= 1;
      if (this.$.zIn) this.$.zIn.disabled = this._zoom >= 4;
    }

    _fail(errs) {
      this.$.err.hidden = false;
      this.$.err.textContent = '⚠ 图数据有错误\n' + errs.map(e => '• ' + e).join('\n');
    }

    _init() {
      const d = this._data;
      const errs = validateDiagramRuntime(d);
      if (errs.length) {
        this._fail(errs);
        return;
      }
      this.$.err.hidden = true;
      this._idx = {};
      d.elements.forEach(e => {
        if (!e.type) e.type = 'node';
        this._idx[e.id] = e;
      });
      this._kinds = d.kinds || {};
      this._gloss = d.glossary || {};

      const geom = resolveFallbackGeometry(d, this._idx);
      this._vb = geom.vb;
      this._base = geom.base;

      this.$.title.textContent = d.title || '';
      this.$.src.textContent = d.source || '';
      this.$.summary.hidden = !d.summary;
      this.$.summary.innerHTML = d.summary ? '<b>主线：</b>' + renderInlineMd(d.summary) : '';
      this.$.origBtn.hidden = !d.original;
      if (d.original) {
        this.$.origImg.src = d.original;
        this.$.hint.textContent = '← → 步进 · 空格 播放 · +/- 缩放 · O 原图';
      } else {
        this.$.hint.textContent = '← → 步进 · 空格 播放 · +/- 缩放';
      }
      this._buildLegend();
      this._buildScenes();
      this._render();
      this.resetZoom();

      this._ready = true;
      const sc = this.getAttribute('scene');
      const si = sc != null
        ? Math.max(0, d.scenes.findIndex(s => s.id === sc || String(d.scenes.indexOf(s)) === sc))
        : 0;
      this._si = -1;
      this.goto(si, parseInt(this.getAttribute('step'), 10) || 0);
    }

    _buildLegend() {
      const usage = {};
      this._data.elements.forEach(e => {
        if (!e.kind || e.hidden) return;
        const t = e.type || 'node';
        if (t === 'node') {
          if (e.shape === 'tag') return;
          usage[e.kind] = 'box';
        } else if (t === 'group') {
          const kDef = this._kinds[e.kind];
          const isColored = Boolean(kDef && kDef.slot != null && kDef.slot !== 'neutral');
          if (isColored && (e.border !== 'none' || e.fill === 'tint')) {
            usage[e.kind] = 'box';
          }
        } else if (t === 'wave') {
          usage[e.kind] = 'box';
        } else if (t === 'link') {
          if (!usage[e.kind]) usage[e.kind] = 'line';
        }
      });
      const items = Object.keys(this._kinds).filter(
        k => this._kinds[k].name && this._kinds[k].legend !== false && usage[k]
      );
      this.$.legend.hidden = !items.length;
      this.$.legend.innerHTML = items
        .map(k => `<span><i class="${usage[k] === 'line' ? '' : 'box'}" style="--k:${kindVar(this._kinds, k)}"></i>${escHtml(this._kinds[k].name)}</span>`)
        .join('');
    }

    _buildScenes() {
      const scenes = this._data.scenes;
      this.$.seg.innerHTML = '';
      if (scenes.length < 2) return;
      scenes.forEach((s, i) => {
        const b = document.createElement('button');
        b.textContent = s.label || s.id || ('场景 ' + (i + 1));
        b.addEventListener('click', e => {
          e.stopPropagation();
          b.blur();
          this.pause();
          this.goto(i, 0);
        });
        this.$.seg.appendChild(b);
      });
    }

    _buildDots() {
      const n = this._scene().steps.length;
      this.$.dots.innerHTML = '';
      for (let i = 0; i < n; i++) {
        const b = document.createElement('button');
        b.title = `${i + 1}. ${this._scene().steps[i].title || ''}`;
        b.addEventListener('click', e => {
          e.stopPropagation();
          b.blur();
          this.pause();
          this.goto(null, i);
        });
        this.$.dots.appendChild(b);
      }
      [...this.$.seg.children].forEach((b, i) => b.classList.toggle('on', i === this._si));
    }

    _render() {
      const rendered = renderDiagramSvg({
        svg: this.$.svg,
        data: this._data,
        idx: this._idx,
        kinds: this._kinds,
        gloss: this._gloss,
        vb: this._vb,
        base: this._base,
        tipEl: this.$.tip,
        placeTip: ev => this._placeTip(ev),
      });
      this._L = rendered.layers;
      this._g = rendered.gMap;
      this._wire = rendered.wireMap;
      this._txt = rendered.txtMap;
      this._tokenBoxes = [];
    }

    _placeTip(ev) {
      const r = this.$.stage.getBoundingClientRect();
      const t = this.$.tip;
      const tw = t.offsetWidth || 220;
      const th = t.offsetHeight || 50;
      let x = ev.clientX - r.left + 14;
      let y = ev.clientY - r.top - th - 12;
      if (x + tw > r.width - 6) x = Math.max(6, r.width - tw - 6);
      if (y < 6) y = ev.clientY - r.top + 18;
      t.style.left = x + 'px';
      t.style.top = y + 'px';
    }

    /* ---------- navigation ---------- */
    _scene() { return this._data.scenes[this._si]; }

    goto(scene, step) {
      if (!this._ready) return;
      if (scene != null) {
        const i = typeof scene === 'number'
          ? scene
          : this._data.scenes.findIndex(s => s.id === scene);
        if (i >= 0 && i !== this._si) {
          this._si = i;
          this._buildDots();
          this.resetZoom();
        }
      }
      const n = this._scene().steps.length;
      this._step = clamp(step | 0, 0, n - 1);
      this._apply();
    }

    next() {
      if (!this._ready) return;
      if (this._step < this._scene().steps.length - 1) this.goto(null, this._step + 1);
      else this.pause();
    }

    prev() {
      if (!this._ready) return;
      if (this._step > 0) this.goto(null, this._step - 1);
    }

    play() {
      if (!this._ready) return;
      if (this._step >= this._scene().steps.length - 1) this.goto(null, 0);
      this._playing = true;
      this.$.play.textContent = '暂停';
      this._schedule();
    }

    pause() {
      this._playing = false;
      clearTimeout(this._timer);
      if (this.$) this.$.play.textContent = '播放';
    }

    _schedule() {
      clearTimeout(this._timer);
      if (!this._playing) return;
      const st = this._scene().steps[this._step];
      const ms = st.dur ? st.dur * 1000 : clamp(2400 + plainText(st.say).length * 110, 3500, 10000);
      this._timer = setTimeout(() => {
        if (!this._playing) return;
        if (this._step < this._scene().steps.length - 1) {
          this.goto(null, this._step + 1);
          this._schedule();
        } else {
          this.pause();
        }
      }, ms);
    }

    _onKey(e) {
      if (!this._ready || e.ctrlKey || e.metaKey || e.altKey) return;
      const tg = e.composedPath()[0];
      if (tg && /^(INPUT|SELECT|TEXTAREA)$/.test(tg.tagName)) return;
      const k = e.key;
      if (this._origOpen) {
        if (k === 'Escape' || k === 'o' || k === 'O') {
          this._toggleOrig(false);
          e.preventDefault();
        }
        return;
      }
      if (k === 'ArrowRight') { this.pause(); this.next(); }
      else if (k === 'ArrowLeft') { this.pause(); this.prev(); }
      else if (k === ' ') { this._playing ? this.pause() : this.play(); }
      else if (k === 'Home') { this.pause(); this.goto(null, 0); }
      else if (k === 'End') { this.pause(); this.goto(null, 1e9); }
      else if (k === '+' || k === '=') { this.zoomIn(); }
      else if (k === '-') { this.zoomOut(); }
      else if (k === '0') { this.resetZoom(); }
      else if ((k === 'o' || k === 'O') && this._data.original) this._toggleOrig();
      else return;
      e.preventDefault();
    }

    _toggleOrig(force) {
      this._origOpen = force != null ? force : !this._origOpen;
      this.$.orig.classList.toggle('show', this._origOpen);
      this.$.origBtn.classList.toggle('primary', this._origOpen);
    }

    /* ---------- per-step state (stateless: every step fully describes itself) ---------- */
    _apply() {
      if (this._camera) this._camera.cancel();
      const sc = this._scene();
      const steps = sc.steps;
      const st = steps[this._step] || {};
      const show = new Set(arr(st.show));
      const hide = new Set(arr(st.hide));
      const focus = new Set(arr(st.focus));
      const ctx = new Set(arr(st.context));
      const pulse = new Set(arr(st.pulse));
      const flow = new Set();
      const flowRev = new Set();
      for (const raw of arr(st.flow)) {
        const fi = parseFlowItem(raw);
        if (!fi.id) continue;
        flow.add(fi.id);
        if (fi.reverse) flowRev.add(fi.id);
      }
      const trace = new Set();
      const traceRev = new Set();
      for (const raw of arr(st.trace)) {
        const ti = parseFlowItem(raw);
        if (!ti.id) continue;
        trace.add(ti.id);
        if (ti.reverse) traceRev.add(ti.id);
      }
      const marks = st.mark || {};
      const set = st.set || {};
      const visited = new Set();

      const addLinkEndsTo = (targetSet, id) => {
        const e = this._idx[id];
        if (e && e.type === 'link') {
          if (e._from) targetSet.add(e._from);
          if (e._to) targetSet.add(e._to);
        }
      };
      const expandGroupTo = (targetSet, groupId, seen = new Set()) => {
        if (seen.has(groupId)) return;
        seen.add(groupId);
        const e = this._idx[groupId];
        if (!e || e.type !== 'group' || !e._members) return;
        for (const m of e._members) {
          targetSet.add(m);
          const me = this._idx[m];
          if (me && me.type === 'group') expandGroupTo(targetSet, m, seen);
        }
      };
      for (const id of [...focus]) {
        addLinkEndsTo(ctx, id);
        expandGroupTo(ctx, id);
      }
      for (const id of [...ctx]) {
        expandGroupTo(ctx, id);
      }
      flow.forEach(id => { ctx.add(id); addLinkEndsTo(ctx, id); });
      trace.forEach(id => { ctx.add(id); addLinkEndsTo(ctx, id); });
      arr(st.tokens).forEach(t => arr(t.via || t.on).forEach(id => { ctx.add(id); addLinkEndsTo(ctx, id); }));
      arr(st.notes).forEach(n => ctx.add(n.at));
      arr(st.regions).forEach(reg => arr(reg && reg.of).forEach(id => { ctx.add(id); expandGroupTo(ctx, id); }));
      arr(st.badges).forEach(b => { if (b && b.at) ctx.add(b.at); });
      pulse.forEach(id => { ctx.add(id); addLinkEndsTo(ctx, id); expandGroupTo(ctx, id); });
      Object.keys(set).forEach(id => ctx.add(id));

      // 3-tier visual memory: stateless fold of prior focused steps (when scene.trail === 'auto') + step.visited
      if (sc.trail === 'auto') {
        for (let pi = 0; pi < this._step; pi++) {
          const prev = steps[pi] || {};
          const prevFocus = arr(prev.focus);
          if (!prevFocus.length) continue;
          for (const id of prevFocus) {
            visited.add(id);
            addLinkEndsTo(visited, id);
            expandGroupTo(visited, id);
          }
        }
      }
      for (const id of arr(st.visited)) {
        visited.add(id);
        addLinkEndsTo(visited, id);
        expandGroupTo(visited, id);
      }
      const anyFocus = focus.size > 0;

      const getAttachChain = el => {
        const chain = [];
        const seen = new Set([el.id]);
        let cur = el;
        for (let hop = 0; hop < 4 && cur && cur.attach; hop++) {
          const nextId = cur.attach;
          if (seen.has(nextId)) break;
          const nextEl = this._idx[nextId];
          if (!nextEl) break;
          seen.add(nextId);
          chain.push(nextEl);
          cur = nextEl;
        }
        return chain;
      };

      const isElHidden = (el, depth = 0, seen = new Set()) => {
        if (!el || seen.has(el.id)) return false;
        if ((el.hidden && !show.has(el.id)) || hide.has(el.id)) return true;
        if (show.has(el.id)) return false;
        if (depth < 4 && el.attach && this._idx[el.attach]) {
          seen.add(el.id);
          return isElHidden(this._idx[el.attach], depth + 1, seen);
        }
        return false;
      };

      for (const e of this._data.elements) {
        const g = this._g[e.id];
        if (!g) continue;
        const chain = getAttachChain(e);
        const hidden = isElHidden(e);
        const f = focus.has(e.id) || chain.some(a => focus.has(a.id));
        const c = ctx.has(e.id) || chain.some(a => ctx.has(a.id));
        const v = !f && !c && (visited.has(e.id) || chain.some(a => visited.has(a.id)));
        g.classList.toggle('is-hidden', hidden);
        g.classList.toggle('is-focus', f && !hidden);
        g.classList.toggle('is-visited', anyFocus && v && !hidden);
        g.classList.toggle('is-dim', anyFocus && !f && !c && !v && !hidden);
        g.classList.toggle('is-flow', flow.has(e.id));
        g.classList.toggle('is-flow-rev', flowRev.has(e.id));
        const hasTrace = trace.has(e.id) && !hidden;
        if (hasTrace) {
          let len = 0;
          const wire = this._wire && this._wire[e.id];
          if (wire && typeof wire.getTotalLength === 'function') {
            try { len = wire.getTotalLength(); } catch (_) { /* ignore */ }
          }
          g.style.setProperty('--_tl', String(round1(Math.max(1, len || 200))));
          g.classList.remove('is-trace', 'is-trace-rev');
          if (!this.hasAttribute('still')) {
            try { if (typeof g.getBoundingClientRect === 'function') g.getBoundingClientRect(); } catch (_) { /* force restart */ }
          }
          g.classList.add('is-trace');
          if (traceRev.has(e.id)) g.classList.add('is-trace-rev');
        } else {
          g.classList.remove('is-trace', 'is-trace-rev');
        }
        const hasPulse = pulse.has(e.id) && !hidden;
        g.classList.remove('is-pulse');
        if (hasPulse) {
          if (!this.hasAttribute('still')) {
            try { if (typeof g.getBoundingClientRect === 'function') g.getBoundingClientRect(); } catch (_) { /* force restart */ }
          }
          g.classList.add('is-pulse');
        }
        let m = marks[e.id] || null;
        if (!m) {
          for (const anc of chain) {
            const am = marks[anc.id];
            if (am && am !== 'off') {
              m = am;
              break;
            }
          }
        }
        for (const t of ['danger', 'ok', 'off']) g.classList.toggle('m-' + t, m === t);
      }

      // label overrides ("change") with persistent .is-changed state
      for (const id in this._txt) {
        const rec = this._txt[id];
        const e = this._idx[id];
        const isChanged = set[id] != null;
        if (this._g[id]) this._g[id].classList.toggle('is-changed', isChanged);
        const want = isChanged ? set[id] : (e.type === 'label' ? (e.text != null ? e.text : e.label) : e.label);
        if (want === rec.cur) continue;
        rec.cur = want;
        if (rec.plain) {
          if (String(want).includes('\n')) {
            rec.t.removeAttribute('x');
            rec.t.removeAttribute('y');
            writeSvgLines(rec.t, want, rec.x, rec.y, rec.size);
          } else {
            rec.t.setAttribute('x', rec.x);
            rec.t.setAttribute('y', rec.y);
            writeRichSpanContent(rec.t, want, rec.size);
          }
        } else {
          writeSvgLines(rec.t, want, rec.x, rec.y, rec.size, rec.sub);
        }
        rec.t.classList.remove('chg');
        try { rec.t.getBBox(); } catch (_) { /* force restyle */ }
        rec.t.classList.add('chg');
      }

      const stepCtx = {
        svg: this.$.svg,
        data: this._data,
        idx: this._idx,
        kinds: this._kinds,
        gMap: this._g,
        wireMap: this._wire,
        txtMap: this._txt,
        vb: this._vb,
        base: this._base,
      };
      this._regionBoxes = renderStepRegions(
        { ...stepCtx, layer: this._L.regions },
        arr(st.regions)
      );
      this._tokenBoxes = this._tokens.start(
        { ...stepCtx, layer: this._L.tokens, still: this.hasAttribute('still') },
        arr(st.tokens)
      );
      this._badgeBoxes = renderStepBadges(
        { ...stepCtx, layer: this._L.badges, tokenBoxes: this._tokenBoxes },
        arr(st.badges)
      );
      this._noteBoxes = renderStepNotes(
        { ...stepCtx, layer: this._L.notes, tokenBoxes: [...this._tokenBoxes, ...this._badgeBoxes] },
        arr(st.notes)
      );

      const sceneHasCamera = sc.camera != null || steps.some(s => s && s.camera != null);
      if (sceneHasCamera) {
        this._applyCamera(sc, st);
      }

      // caption
      const n = steps.length;
      this.$.idx.textContent = `${this._step + 1} / ${n}`;
      this.$.ctitle.textContent = st.title || '';
      this.$.tag.hidden = !st.tag;
      this.$.tag.textContent = st.tag || '';
      this.$.say.innerHTML = renderInlineMd(st.say || '');
      const quotes = arr(st.quote);
      const refTxt = [st.ref, quotes.length ? '“' + quotes.join('” … “') + '”' : ''].filter(Boolean).join('  ·  ');
      this.$.ref.hidden = !refTxt;
      this.$.ref.textContent = refTxt ? '原文 ' + refTxt : '';
      this.$.ref.title = refTxt;
      [...this.$.dots.children].forEach((b, i) => {
        b.classList.toggle('on', i === this._step);
        b.classList.toggle('done', i < this._step);
      });
      this.$.prev.disabled = this._step === 0;
      this.$.next.disabled = this._step === n - 1;

      this.dispatchEvent(new CustomEvent('dg-step', {
        bubbles: true,
        composed: true,
        detail: { scene: sc.id, step: this._step, total: n, data: st },
      }));
    }

    _applyCamera(sc, st) {
      if (!this._vb || !this._camera) return;
      const target = computeCameraTarget({
        svg: this.$.svg,
        idx: this._idx,
        gMap: this._g,
        vb: this._vb,
        noteBoxes: this._noteBoxes,
        regionBoxes: this._regionBoxes,
        badgeBoxes: this._badgeBoxes,
      }, sc, st);
      const reducedMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const instant = this.hasAttribute('still') || reducedMotion || target.dur === 0;
      this._camera.animateTo({
        vb: this._vb,
        from: { zoom: this._zoom, panX: this._panX, panY: this._panY },
        to: target,
        dur: target.dur,
        instant,
        onFrame: (z, px, py) => {
          this._zoom = z;
          this._panX = px;
          this._panY = py;
          this._applyViewBox();
        },
      });
    }
  }

  DgPlayer.check = validateDiagramRuntime;
  win.DgPlayer = DgPlayer;
  win.customElements.define('dg-player', DgPlayer);
  return DgPlayer;
}

if (typeof window !== 'undefined') {
  defineDgPlayer(window);
}
__exports.defineDgPlayer = defineDgPlayer;
};
__req("player/component.mjs");
})();

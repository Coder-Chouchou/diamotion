// Pure isomorphic core model constants and semantic helpers.
// ZERO node:* imports, ZERO elkjs, ZERO DOM globals.

export const SIDES = new Set(['top', 'bottom', 'left', 'right', 'center']);
export const LABEL_SIDES = new Set(['top', 'bottom', 'left', 'right']);
export const SHAPES = new Set([
  'box', 'round', 'pill', 'circle', 'diamond', 'chip', 'tag',
  'mux', 'cylinder', 'hexagon', 'xor', 'dot', 'brace', 'bar',
]);
export const ORIENTS = new Set(['right', 'left', 'down', 'up']);
export const GROUP_BORDERS = new Set(['dashed', 'solid', 'none']);
export const GROUP_FILLS = new Set(['none', 'tint', 'surface', 'solid']);
export const NODE_FILLS = new Set(['tint', 'surface', 'solid']);
export const GROUP_CONTENT_ALIGNS = new Set(['center', 'left', 'right', 'top', 'bottom']);
export const LINK_ROUTING_MODES = new Set(['auto', 'straight', 'orthogonal']);
export const BAR_LABEL_POS = new Set(['top', 'bottom', 'left', 'right']);
export const GROUP_LABEL_POS = new Set([
  'top', 'bottom', 'top-left', 'top-right', 'bottom-left', 'bottom-right',
  'top-outside', 'bottom-outside',
  'top-left-outside', 'top-right-outside', 'bottom-left-outside', 'bottom-right-outside',
]);
export const VERTICAL_DIRS = new Set(['up', 'down']);
export const WAVE_SEG_TYPES = new Set(['high', 'low', 'mid', 'data', 'clk', 'x', 'gap', 'ramp']);
export const MARKS = new Set(['danger', 'ok', 'off']);
export const TOKEN_TONES = new Set(['accent', 'ok', 'danger', 'kind']);
export const BADGE_CORNERS = new Set(['tl', 'tr', 'bl', 'br']);
export const SCENE_TRAILS = new Set(['off', 'auto']);
export const SCENE_CAMERAS = new Set(['fit', 'focus']);
export const STEP_CAMERA_MODES = new Set(['fit', 'focus']);
export const CAMERA_DEFAULTS = {
  pad: 44,
  maxZoom: 2.2,
  dur: 460,
  minZoom: 1,
  maxZoomLimit: 4,
  maxDur: 2000,
};
export const LINK_STYLES = new Set(['line', 'bus', 'guide', 'block']);
export const LINK_Z_LAYERS = new Set(['auto', 'top']);
export const LAYOUT_ENGINES = new Set(['faithful', 'elk', 'grid', 'sequence', 'graphviz', 'manual']);
export const AUTO_LAYOUT_ENGINES = new Set(['elk', 'grid', 'sequence', 'graphviz']);
export const GV_ENGINES = new Set(['dot', 'circo', 'neato', 'fdp']);
export const GV_SPLINES = new Set(['spline', 'curved', 'polyline', 'ortho', 'line']);
export const LAYOUT_DIRS = new Set(['DOWN', 'RIGHT', 'UP', 'LEFT']);
export const LAYOUT_ROUTING = new Set(['ORTHOGONAL', 'POLYLINE']);
export const LAYOUT_WRAPPING = new Set(['OFF', 'SINGLE_EDGE', 'MULTI_EDGE']);
export const LAYER_CONSTRAINTS = new Set(['FIRST', 'LAST', 'FIRST_SEPARATE', 'LAST_SEPARATE', 'NONE']);
export const ELEMENT_TYPES = new Set(['node', 'group', 'link', 'label', 'wave']);

export const FORBIDDEN_STYLE_KEYS = new Set([
  'color', 'fill', 'stroke', 'bg', 'background', 'backgroundColor',
  'font', 'fontFamily', 'css', 'theme',
]);

export const NON_VERBATIM_TAG_RE = /推断|非原文|示意|假设|通用知识/;

export const BUDGET = {
  steps: [3, 24],
  say: 70,
  title: 18,
  note: 12,
  notes: 2,
  focus: 6,
  summary: 40,
};

export const OVERLAY_BUDGET = {
  regions: 3,
  badges: 6,
  badgeText: 2,
};

const STRICT_NUM_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;

export const isFinNum = v => typeof v === 'number' && Number.isFinite(v);

export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export const round1 = n => Math.round(n * 10) / 10;

export const arr = v => (v == null ? [] : Array.isArray(v) ? v : [v]);

export function escHtml(s) {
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
export function parseEndpoint(spec) {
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
export function getLayoutMode(d) {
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
export function needsLayout(d) {
  return AUTO_LAYOUT_ENGINES.has(getLayoutMode(d));
}

/**
 * Parse a step `flow` item: either a link id string ("lnk1") or `{ id: "lnk1", reverse?: boolean }`.
 * Returns `{ id: string | null, reverse: boolean }`.
 */
export function parseFlowItem(item) {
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
export function resolveTokenChain(viaLinks, fromId = null, { reverse = false, routesById = null, tol = 8 } = {}) {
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
export function composeDiagram(staticObj, storyObj) {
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
export function toStaticPreviewDiagram(d, { force = false } = {}) {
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
export function computeAlignedOffsets(slackW, slackH, contentAlign = 'center') {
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
export function collectSubdiagramMemberIds(elements) {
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

// Pure Graphviz DOT serialization, shape-perimeter curve snapping, spline parsing,
// bidirectional shuttle separation, and parallel Bezier de-bundling.
// ZERO node:* imports, ZERO @viz-js/viz imports, ZERO DOM globals.
import {
  clamp,
  isFinNum,
  LAYER_CONSTRAINTS,
  parseEndpoint,
  round1,
} from '../core/model.mjs';
import { estimateBoldWidth } from '../core/text.mjs';
import {
  boxCenter,
  hexagonPoints,
  muxPoints,
  parseSvgPathPolylines,
  pointInPolygon,
  polylinePointAndNormal,
  segHitsBox,
} from '../core/geometry.mjs';
import { estimateEdgeLabelSize } from './bounds.mjs';
import { resolveGroupPadding } from './shared.mjs';

export const DIR_TO_RANKDIR = {
  RIGHT: 'LR',
  LEFT: 'RL',
  DOWN: 'TB',
  UP: 'BT',
};

export function escDotStr(s) {
  return String(s == null ? '' : s)
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r?\n/g, '\\n');
}

export function dotId(id) {
  return `"${String(id).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/**
 * Smart wave-tutor style transition condition wrapper: wraps long single-line edge labels
 * at natural logical/protocol separators (` / `, ` | `, ` && `, ` || `, `, `) so bidirectional
 * FSM shuttles stay compact without altering normalized `sourceItems` matching.
 */
export function wrapLongConditionLabel(text, fontSize) {
  const s = String(text == null ? '' : text);
  if (!s || s.includes('\n')) return s;
  if (estimateBoldWidth(s, fontSize) <= 136) return s;

  const seps = [' / ', ' | ', ' && ', ' || ', ' · ', ', '];
  const mid = s.length / 2;
  let bestSplit = null;
  let bestDist = Infinity;

  for (const sep of seps) {
    let idx = s.indexOf(sep);
    while (idx >= 0) {
      const splitAfter = idx + sep.trimEnd().length;
      const left = s.slice(0, splitAfter).trim();
      const right = s.slice(idx + sep.length).trim();
      if (left.length >= 3 && right.length >= 3) {
        const d = Math.abs(idx + sep.length / 2 - mid);
        if (d < bestDist) {
          bestDist = d;
          bestSplit = `${left}\n${right}`;
        }
      }
      idx = s.indexOf(sep, idx + 1);
    }
  }
  return bestSplit || s;
}

export function mapShapeToGraphviz(shape) {
  const sh = shape || 'box';
  if (sh === 'circle' || sh === 'xor' || sh === 'dot') {
    return { shape: 'ellipse', style: null };
  }
  if (sh === 'diamond') {
    return { shape: 'diamond', style: null };
  }
  if (sh === 'hexagon') {
    return { shape: 'hexagon', style: null };
  }
  return { shape: 'box', style: 'rounded' };
}

function isPointInsideRoundedRect(px, py, x, y, w, h, rx) {
  if (px < x || px > x + w || py < y || py > y + h) return false;
  const r = clamp(rx, 0, Math.min(w, h) / 2);
  if (r <= 0.5) return true;
  const cx = px < x + r ? x + r : (px > x + w - r ? x + w - r : px);
  const cy = py < y + r ? y + r : (py > y + h - r ? y + h - r : py);
  const dx = px - cx;
  const dy = py - cy;
  return dx * dx + dy * dy <= r * r + 1e-6;
}

export function isPointInsideNodeShape(px, py, nodeEl) {
  const { x, y, w, h } = nodeEl;
  const sh = nodeEl.shape || 'box';
  if (sh === 'circle' || sh === 'xor' || sh === 'dot') {
    const rx = Math.max(1, w / 2);
    const ry = Math.max(1, h / 2);
    const nx = (px - (x + rx)) / rx;
    const ny = (py - (y + ry)) / ry;
    return nx * nx + ny * ny <= 1;
  }
  if (sh === 'diamond') {
    const rx = Math.max(1, w / 2);
    const ry = Math.max(1, h / 2);
    return Math.abs(px - (x + rx)) / rx + Math.abs(py - (y + ry)) / ry <= 1;
  }
  if (sh === 'hexagon') {
    return pointInPolygon(px, py, hexagonPoints({ x, y, w, h }, { orient: nodeEl.orient }));
  }
  if (sh === 'mux') {
    return pointInPolygon(px, py, muxPoints({ x, y, w, h }, { orient: nodeEl.orient }));
  }
  if (sh === 'pill' && !nodeEl.sharp) {
    return isPointInsideRoundedRect(px, py, x, y, w, h, h / 2);
  }
  if (sh === 'round' && !nodeEl.sharp) {
    return isPointInsideRoundedRect(px, py, x, y, w, h, 12);
  }
  if (nodeEl.sharp) {
    return px >= x && px <= x + w && py >= y && py <= y + h;
  }
  return isPointInsideRoundedRect(px, py, x, y, w, h, 5);
}

/**
 * Snap a curve endpoint `endPt` smoothly onto the exact outer perimeter of `nodeEl`
 * along the curve's own approach tangent `adjCtrlPt - endPt` (falling back to center ray),
 * guaranteeing 0px air gap and 0px interior penetration on rounded/tapered shapes.
 */
export function snapEndpointToNodeShape(endPt, adjCtrlPt, nodeEl) {
  if (!nodeEl || !isFinNum(nodeEl.x) || !isFinNum(nodeEl.w)) return endPt;
  const center = boxCenter(nodeEl);
  let vx = adjCtrlPt[0] - endPt[0];
  let vy = adjCtrlPt[1] - endPt[1];
  let vLen = Math.hypot(vx, vy);

  if (vLen < 1e-3) {
    vx = endPt[0] - center[0];
    vy = endPt[1] - center[1];
    vLen = Math.hypot(vx, vy) || 1;
  } else {
    const toCenterDot = (center[0] - endPt[0]) * vx + (center[1] - endPt[1]) * vy;
    if (toCenterDot > 0) {
      vx = -vx;
      vy = -vy;
    }
  }
  const ux = vx / vLen;
  const uy = vy / vLen;

  const maxSpan = Math.max(nodeEl.w, nodeEl.h, 48);
  let sIn = null;
  let sOut = null;

  for (let s = -Math.min(36, maxSpan * 0.6); s <= 36; s += 2) {
    const px = endPt[0] + ux * s;
    const py = endPt[1] + uy * s;
    if (isPointInsideNodeShape(px, py, nodeEl)) {
      sIn = s;
    } else if (sIn !== null) {
      sOut = s;
      break;
    }
  }

  if (sIn !== null && sOut !== null) {
    let lo = sIn;
    let hi = sOut;
    for (let it = 0; it < 18; it++) {
      const mid = (lo + hi) / 2;
      if (isPointInsideNodeShape(endPt[0] + ux * mid, endPt[1] + uy * mid, nodeEl)) lo = mid;
      else hi = mid;
    }
    const sBorder = hi + 0.15;
    return [round1(endPt[0] + ux * sBorder), round1(endPt[1] + uy * sBorder)];
  }

  let rx = endPt[0] - center[0];
  let ry = endPt[1] - center[1];
  const rLen = Math.hypot(rx, ry);
  if (rLen < 1e-3) return [round1(nodeEl.x + nodeEl.w), round1(center[1])];
  rx /= rLen;
  ry /= rLen;
  let lo = 0;
  let hi = maxSpan;
  for (let it = 0; it < 18; it++) {
    const mid = (lo + hi) / 2;
    if (isPointInsideNodeShape(center[0] + rx * mid, center[1] + ry * mid, nodeEl)) lo = mid;
    else hi = mid;
  }
  return [round1(center[0] + rx * (hi + 0.15)), round1(center[1] + ry * (hi + 0.15))];
}

export function parseGraphvizPair(str, bbH) {
  if (typeof str !== 'string' || !str.trim()) return null;
  const parts = str.trim().split(',');
  if (parts.length < 2) return null;
  const x = Number(parts[0]);
  const y = Number(parts[1]);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return [x, bbH - y];
}

/**
 * Parse a Graphviz `pos` spline attribute (`[e,ex,ey] [s,sx,sy] x0,y0 x1,y1 ...`)
 * into flipped SVG-space cubic Bezier segments `Array<{ p0, c1, c2, p3 }>`.
 */
export function parseGraphvizSplinePos(posStr, bbH, srcNode, tgtNode) {
  if (typeof posStr !== 'string' || !posStr.trim()) return [];
  const primary = posStr.split(';')[0].trim();
  const tokens = primary.split(/\s+/).filter(Boolean);

  let sPt = null;
  let ePt = null;
  const pts = [];

  for (const tok of tokens) {
    if (tok.startsWith('s,')) {
      sPt = parseGraphvizPair(tok.slice(2), bbH);
    } else if (tok.startsWith('e,')) {
      ePt = parseGraphvizPair(tok.slice(2), bbH);
    } else {
      const p = parseGraphvizPair(tok, bbH);
      if (p) pts.push(p);
    }
  }

  if (pts.length < 2) return [];

  const cubics = [];
  if (pts.length >= 4 && (pts.length - 1) % 3 === 0) {
    for (let i = 0; i + 3 < pts.length; i += 3) {
      cubics.push({
        p0: [...pts[i]],
        c1: [...pts[i + 1]],
        c2: [...pts[i + 2]],
        p3: [...pts[i + 3]],
      });
    }
  } else {
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      cubics.push({
        p0: [...a],
        c1: [a[0] + (b[0] - a[0]) / 3, a[1] + (b[1] - a[1]) / 3],
        c2: [a[0] + ((b[0] - a[0]) * 2) / 3, a[1] + ((b[1] - a[1]) * 2) / 3],
        p3: [...b],
      });
    }
  }

  if (!cubics.length) return [];

  if (sPt) {
    const dx = sPt[0] - cubics[0].p0[0];
    const dy = sPt[1] - cubics[0].p0[1];
    cubics[0].c1 = [cubics[0].c1[0] + dx * 0.45, cubics[0].c1[1] + dy * 0.45];
    cubics[0].p0 = sPt;
  }
  if (srcNode && srcNode.type === 'node') {
    const snappedS = snapEndpointToNodeShape(cubics[0].p0, cubics[0].c1, srcNode);
    const dx = snappedS[0] - cubics[0].p0[0];
    const dy = snappedS[1] - cubics[0].p0[1];
    cubics[0].c1 = [cubics[0].c1[0] + dx * 0.4, cubics[0].c1[1] + dy * 0.4];
    cubics[0].p0 = snappedS;
  }

  const last = cubics[cubics.length - 1];
  if (ePt) {
    const dx = ePt[0] - last.p3[0];
    const dy = ePt[1] - last.p3[1];
    last.c2 = [last.c2[0] + dx * 0.45, last.c2[1] + dy * 0.45];
    last.p3 = ePt;
  }
  if (tgtNode && tgtNode.type === 'node') {
    const snappedE = snapEndpointToNodeShape(last.p3, last.c2, tgtNode);
    const dx = snappedE[0] - last.p3[0];
    const dy = snappedE[1] - last.p3[1];
    last.c2 = [last.c2[0] + dx * 0.4, last.c2[1] + dy * 0.4];
    last.p3 = snappedE;
  }

  return cubics;
}

export function cubicsToSvgPath(cubics) {
  if (!cubics.length) return '';
  let d = `M${round1(cubics[0].p0[0])} ${round1(cubics[0].p0[1])}`;
  for (const s of cubics) {
    d += ` C${round1(s.c1[0])} ${round1(s.c1[1])} ${round1(s.c2[0])} ${round1(s.c2[1])} ${round1(s.p3[0])} ${round1(s.p3[1])}`;
  }
  return d;
}

/**
 * Serialize elements, primary cluster hierarchy, rank constraints, and edges into a DOT specification.
 */
export function buildGraphvizDotSource({
  elements,
  byId,
  inputOrder,
  parentOf,
  childrenOf,
  primarySet,
  allMembersOf,
  isGroupEntity,
  rankdir,
  splines,
  gvEngine,
  concentrate,
  nodesepIn,
  ranksepIn,
  defaultGroupPad,
  baseFontSize,
}) {
  const repLeafOfGroup = new Map();
  const findRepLeaf = gid => {
    if (repLeafOfGroup.has(gid)) return repLeafOfGroup.get(gid);
    const members = allMembersOf.get(gid) || new Set();
    for (const mid of members) {
      const me = byId.get(mid);
      if (me && (me.type === 'node' || (me.type === 'label' && !me.attach))) {
        repLeafOfGroup.set(gid, mid);
        return mid;
      }
    }
    return null;
  };
  for (const gid of primarySet) findRepLeaf(gid);

  const sortIds = ids => [...ids].sort((a, b) => {
    const ea = byId.get(a);
    const eb = byId.get(b);
    const oa = isFinNum(ea?.order) ? ea.order : Infinity;
    const ob = isFinNum(eb?.order) ? eb.order : Infinity;
    if (oa !== ob) return oa - ob;
    return (inputOrder.get(a) ?? 0) - (inputOrder.get(b) ?? 0);
  });

  const dotLines = [
    'digraph DiaMotion {',
    `  graph [rankdir=${rankdir}, splines=${splines}, nodesep=${nodesepIn.toFixed(3)}, ranksep=${ranksepIn.toFixed(3)}, compound=true, concentrate=${concentrate ? 'true' : 'false'}, pad=0.15, fontname="sans-serif"];`,
    '  node [fontname="sans-serif", margin="0,0"];',
    '  edge [fontname="sans-serif"];',
  ];

  const emitScopeRankConstraints = (childIds, indent) => {
    const leafNodes = childIds.filter(cid => {
      const ce = byId.get(cid);
      return ce && (ce.type === 'node' || (ce.type === 'label' && !ce.attach));
    });
    const firstIds = [];
    const lastIds = [];
    const byRow = new Map();

    for (const cid of leafNodes) {
      const ce = byId.get(cid);
      const lc = ce.layer || ce.layerConstraint || null;
      if (lc && LAYER_CONSTRAINTS.has(lc)) {
        if (lc === 'FIRST' || lc === 'FIRST_SEPARATE') firstIds.push(cid);
        else if (lc === 'LAST' || lc === 'LAST_SEPARATE') lastIds.push(cid);
      }
      if (Number.isInteger(ce.row)) {
        if (!byRow.has(ce.row)) byRow.set(ce.row, []);
        byRow.get(ce.row).push(cid);
      }
    }

    if (firstIds.length > 0 && gvEngine === 'dot') {
      dotLines.push(`${indent}{ rank=source; ${firstIds.map(dotId).join('; ')}; }`);
    }
    if (lastIds.length > 0 && gvEngine === 'dot') {
      dotLines.push(`${indent}{ rank=sink; ${lastIds.map(dotId).join('; ')}; }`);
    }
    if (gvEngine === 'dot') {
      for (const [, rIds] of [...byRow.entries()].sort((a, b) => a[0] - b[0])) {
        if (rIds.length >= 2) {
          dotLines.push(`${indent}{ rank=same; ${rIds.map(dotId).join('; ')}; }`);
        }
      }
    }
  };

  const emitElement = (id, indent) => {
    const e = byId.get(id);
    if (!e) return;
    if (e.type === 'group') {
      if (!primarySet.has(id)) return;
      const kids = sortIds(childrenOf.get(id) || []);
      if (!kids.length) return;
      const padInfo = resolveGroupPadding(e, defaultGroupPad, baseFontSize, 'top-left');
      if (e.label && !e.labelPos) e.labelPos = padInfo.labelPos;
      const gSize = isFinNum(e.size) && e.size > 0 ? e.size : baseFontSize * 0.95;
      const isTop = /top/.test(e.labelPos || 'top-left');
      const isRight = /right/.test(e.labelPos || '');
      const isMid = /^(top|bottom)(-outside)?$/.test(e.labelPos || '');
      const marginX = Math.max(18, Math.round((padInfo.left + padInfo.right) / 2));
      const marginY = Math.max(16, Math.round(defaultGroupPad * 0.85));

      dotLines.push(`${indent}subgraph ${dotId('cluster_' + id)} {`);
      dotLines.push(`${indent}  margin="${marginX},${marginY}";`);
      if (e.label && !/-outside$/.test(e.labelPos || '')) {
        dotLines.push(`${indent}  label="${escDotStr(e.label)}";`);
        dotLines.push(`${indent}  fontsize=${round1(gSize)};`);
        dotLines.push(`${indent}  labelloc="${isTop ? 't' : 'b'}";`);
        dotLines.push(`${indent}  labeljust="${isMid ? 'c' : (isRight ? 'r' : 'l')}";`);
      } else {
        dotLines.push(`${indent}  label="";`);
      }
      for (const kid of kids) emitElement(kid, indent + '  ');
      emitScopeRankConstraints(kids, indent + '  ');
      dotLines.push(`${indent}}`);
      return;
    }

    const wIn = (e._gvW / 72).toFixed(4);
    const hIn = (e._gvH / 72).toFixed(4);
    if (e.type === 'label') {
      dotLines.push(`${indent}${dotId(id)} [shape=box, width=${wIn}, height=${hIn}, fixedsize=true, label=""];`);
      return;
    }
    const gvShape = mapShapeToGraphviz(e.shape);
    const attrs = [
      `shape=${gvShape.shape}`,
      ...(gvShape.style ? [`style="${gvShape.style}"`] : []),
      `width=${wIn}`,
      `height=${hIn}`,
      'fixedsize=true',
      'label=""',
    ];
    dotLines.push(`${indent}${dotId(id)} [${attrs.join(', ')}];`);
  };

  const topLevelIds = sortIds(
    elements
      .filter(e => e && isGroupEntity(e) && (e.type !== 'group' || primarySet.has(e.id)) && !parentOf.has(e.id))
      .map(e => e.id)
  );
  for (const id of topLevelIds) emitElement(id, '  ');
  emitScopeRankConstraints(topLevelIds, '  ');

  const edgeMetaList = [];
  const edgeLabelDims = new Map();

  for (const e of elements) {
    if (!e || e.type !== 'link') continue;
    if ((typeof e.path === 'string' && e.path.trim()) || (Array.isArray(e.route) && e.route.length >= 2)) {
      if (e.label != null && String(e.label).trim() !== '') {
        edgeLabelDims.set(e.id, estimateEdgeLabelSize(e, baseFontSize));
      }
      continue;
    }
    if (!e.from || !e.to) continue;

    const fSpec = parseEndpoint(e.from);
    const tSpec = parseEndpoint(e.to);
    let srcId = fSpec.id;
    let tgtId = tSpec.id;
    let ltail = null;
    let lhead = null;

    const rawSrc = byId.get(srcId);
    const rawTgt = byId.get(tgtId);
    if (!rawSrc || !rawTgt || rawSrc.type === 'wave' || rawTgt.type === 'wave') continue;

    if (rawSrc.type === 'group') {
      const rep = findRepLeaf(srcId);
      if (!rep) continue;
      if (primarySet.has(srcId)) ltail = `cluster_${srcId}`;
      srcId = rep;
    }
    if (rawTgt.type === 'group') {
      const rep = findRepLeaf(tgtId);
      if (!rep) continue;
      if (primarySet.has(tgtId)) lhead = `cluster_${tgtId}`;
      tgtId = rep;
    }

    const effArrow = e.arrow != null ? e.arrow : (e.style === 'block' ? 'end' : 'none');
    const dirAttr = effArrow === 'both'
      ? 'both'
      : effArrow === 'start'
        ? 'back'
        : effArrow === 'none'
          ? 'none'
          : 'forward';

    const gvEdgeKey = `dm_e_${edgeMetaList.length}`;
    const attrs = [`id="${gvEdgeKey}"`, `dir=${dirAttr}`];
    if (ltail) attrs.push(`ltail=${dotId(ltail)}`);
    if (lhead) attrs.push(`lhead=${dotId(lhead)}`);
    if (e.constraint === false && gvEngine === 'dot') attrs.push('constraint=false');

    if (e.label != null && String(e.label).trim() !== '') {
      const lblSize = isFinNum(e.labelSize) && e.labelSize > 0 ? e.labelSize : baseFontSize * 0.9;
      e.label = wrapLongConditionLabel(e.label, lblSize);
      if (e.labelBg == null) e.labelBg = true;
      const dims = estimateEdgeLabelSize(e, baseFontSize);
      edgeLabelDims.set(e.id, dims);
      attrs.push(`label=" ${escDotStr(e.label)} "`);
      attrs.push(`fontsize=${round1(lblSize)}`);
    }

    dotLines.push(`  ${dotId(srcId)} -> ${dotId(tgtId)} [${attrs.join(', ')}];`);
    edgeMetaList.push({
      gvEdgeKey,
      el: e,
      srcEl: rawSrc,
      tgtEl: rawTgt,
    });
  }

  dotLines.push('}');
  return { dotSource: dotLines.join('\n'), edgeMetaList, edgeLabelDims };
}

/**
 * Open bidirectional (`u <-> v`) shuttle lenses >= 22px and de-bundle parallel cubic-Bezier runs < 6.5px apart.
 */
export function deconflictBezierSplines(cubicsByLinkId, rawLpByLinkId, allNodeBoxesForSpline) {
  const pairGroups = new Map();
  for (const [lid, entry] of cubicsByLinkId.entries()) {
    const u = entry.meta.srcEl.id;
    const v = entry.meta.tgtEl.id;
    if (!u || !v || u === v) continue;
    const pk = u < v ? `${u}|${v}` : `${v}|${u}`;
    if (!pairGroups.has(pk)) pairGroups.set(pk, []);
    pairGroups.get(pk).push({ lid, ...entry });
  }
  for (const [, list] of pairGroups.entries()) {
    if (list.length !== 2) continue;
    const [a, b] = list;
    const polyA = parseSvgPathPolylines(cubicsToSvgPath(a.cubics), 10)[0];
    const polyB = parseSvgPathPolylines(cubicsToSvgPath(b.cubics), 10)[0];
    if (!polyA || !polyB) continue;
    const midA = polylinePointAndNormal(polyA, 0.5);
    const midB = polylinePointAndNormal(polyB, 0.5);
    const midDist = Math.hypot(midA.x - midB.x, midA.y - midB.y);
    if (midDist < 22) {
      const pStart = a.cubics[0].p0;
      const pEnd = a.cubics[a.cubics.length - 1].p3;
      const chordDx = pEnd[0] - pStart[0];
      const chordDy = pEnd[1] - pStart[1];
      const chordLen = Math.hypot(chordDx, chordDy) || 1;
      const nx = -chordDy / chordLen;
      const ny = chordDx / chordLen;
      const signedSep = (midA.x - midB.x) * nx + (midA.y - midB.y) * ny;
      const sign = signedSep >= 0 ? 1 : -1;
      const push = ((24 - midDist) / 2) * 1.35;

      for (const seg of a.cubics) {
        seg.c1 = [seg.c1[0] + nx * push * sign, seg.c1[1] + ny * push * sign];
        seg.c2 = [seg.c2[0] + nx * push * sign, seg.c2[1] + ny * push * sign];
      }
      for (let k = 0; k < a.cubics.length - 1; k++) {
        const nextMid = [
          a.cubics[k].p3[0] + nx * push * sign * 0.85,
          a.cubics[k].p3[1] + ny * push * sign * 0.85,
        ];
        a.cubics[k].p3 = nextMid;
        a.cubics[k + 1].p0 = [...nextMid];
      }

      for (const seg of b.cubics) {
        seg.c1 = [seg.c1[0] - nx * push * sign, seg.c1[1] - ny * push * sign];
        seg.c2 = [seg.c2[0] - nx * push * sign, seg.c2[1] - ny * push * sign];
      }
      for (let k = 0; k < b.cubics.length - 1; k++) {
        const nextMid = [
          b.cubics[k].p3[0] - nx * push * sign * 0.85,
          b.cubics[k].p3[1] - ny * push * sign * 0.85,
        ];
        b.cubics[k].p3 = nextMid;
        b.cubics[k + 1].p0 = [...nextMid];
      }

      const lpA = rawLpByLinkId.get(a.lid);
      if (lpA) rawLpByLinkId.set(a.lid, [lpA[0] + nx * push * sign * 0.8, lpA[1] + ny * push * sign * 0.8]);
      const lpB = rawLpByLinkId.get(b.lid);
      if (lpB) rawLpByLinkId.set(b.lid, [lpB[0] - nx * push * sign * 0.8, lpB[1] - ny * push * sign * 0.8]);
    }
  }

  const cubicHitsForeignNode = (cubics, srcId, tgtId) => {
    const pl = parseSvgPathPolylines(cubicsToSvgPath(cubics), 6)[0] || [];
    for (const nb of allNodeBoxesForSpline) {
      if (nb.id === srcId || nb.id === tgtId) continue;
      for (let i = 0; i < pl.length - 1; i++) {
        if (segHitsBox(pl[i][0], pl[i][1], pl[i + 1][0], pl[i + 1][1], nb, 2)) return true;
      }
    }
    return false;
  };

  const linkEntries = [...cubicsByLinkId.entries()];
  for (let pass = 0; pass < 4; pass++) {
    let anyNudged = false;
    const axisRuns = linkEntries.map(([lid, { cubics, meta }]) => {
      const horiz = [];
      const vert = [];
      cubics.forEach((seg, k) => {
        const singleD = cubicsToSvgPath([seg]);
        const pl = parseSvgPathPolylines(singleD, 4)[0] || [];
        for (let i = 0; i < pl.length - 1; i++) {
          const [x1, y1] = pl[i];
          const [x2, y2] = pl[i + 1];
          if (Math.abs(y1 - y2) <= 1.2 && Math.abs(x2 - x1) > 5) {
            horiz.push({ k, y: (y1 + y2) / 2, x0: Math.min(x1, x2), x1: Math.max(x1, x2) });
          } else if (Math.abs(x1 - x2) <= 1.2 && Math.abs(y2 - y1) > 5) {
            vert.push({ k, x: (x1 + x2) / 2, y0: Math.min(y1, y2), y1: Math.max(y1, y2) });
          }
        }
      });
      return { lid, cubics, meta, horiz, vert };
    });

    for (let i = 0; i < axisRuns.length; i++) {
      for (let j = i + 1; j < axisRuns.length; j++) {
        const A = axisRuns[i];
        const B = axisRuns[j];

        let nudgedPair = false;
        for (const va of A.vert) {
          for (const vb of B.vert) {
            const d = Math.abs(va.x - vb.x);
            const ov = Math.min(va.y1, vb.y1) - Math.max(va.y0, vb.y0);
            if (d < 6.5 && ov > 15) {
              const prefSign = vb.x >= va.x ? 1 : -1;
              for (const dxTry of [prefSign * (10 - d), -prefSign * (12 + d), prefSign * 18]) {
                const cloned = B.cubics.map(s => ({ p0: [...s.p0], c1: [...s.c1], c2: [...s.c2], p3: [...s.p3] }));
                const kb = vb.k;
                cloned[kb].c1[0] = round1(cloned[kb].c1[0] + dxTry);
                cloned[kb].c2[0] = round1(cloned[kb].c2[0] + dxTry);
                if (kb > 0) {
                  cloned[kb].p0[0] = round1(cloned[kb].p0[0] + dxTry * 0.85);
                  cloned[kb - 1].p3[0] = cloned[kb].p0[0];
                  cloned[kb - 1].c2[0] = round1(cloned[kb - 1].c2[0] + dxTry * 0.55);
                }
                if (kb < cloned.length - 1) {
                  cloned[kb].p3[0] = round1(cloned[kb].p3[0] + dxTry * 0.85);
                  cloned[kb + 1].p0[0] = cloned[kb].p3[0];
                  cloned[kb + 1].c1[0] = round1(cloned[kb + 1].c1[0] + dxTry * 0.55);
                }
                if (!cubicHitsForeignNode(cloned, B.meta.srcEl.id, B.meta.tgtEl.id)) {
                  B.cubics.splice(0, B.cubics.length, ...cloned);
                  anyNudged = true;
                  nudgedPair = true;
                  break;
                }
              }
            }
            if (nudgedPair) break;
          }
          if (nudgedPair) break;
        }
        if (nudgedPair) continue;

        for (const ha of A.horiz) {
          for (const hb of B.horiz) {
            const d = Math.abs(ha.y - hb.y);
            const ov = Math.min(ha.x1, hb.x1) - Math.max(ha.x0, hb.x0);
            if (d < 6.5 && ov > 15) {
              const prefSign = hb.y >= ha.y ? 1 : -1;
              for (const dyTry of [prefSign * (10 - d), -prefSign * (12 + d), prefSign * 18]) {
                const cloned = B.cubics.map(s => ({ p0: [...s.p0], c1: [...s.c1], c2: [...s.c2], p3: [...s.p3] }));
                const kb = hb.k;
                cloned[kb].c1[1] = round1(cloned[kb].c1[1] + dyTry);
                cloned[kb].c2[1] = round1(cloned[kb].c2[1] + dyTry);
                if (kb > 0) {
                  cloned[kb].p0[1] = round1(cloned[kb].p0[1] + dyTry * 0.85);
                  cloned[kb - 1].p3[1] = cloned[kb].p0[1];
                  cloned[kb - 1].c2[1] = round1(cloned[kb - 1].c2[1] + dyTry * 0.55);
                }
                if (kb < cloned.length - 1) {
                  cloned[kb].p3[1] = round1(cloned[kb].p3[1] + dyTry * 0.85);
                  cloned[kb + 1].p0[1] = cloned[kb].p3[1];
                  cloned[kb + 1].c1[1] = round1(cloned[kb + 1].c1[1] + dyTry * 0.55);
                }
                if (!cubicHitsForeignNode(cloned, B.meta.srcEl.id, B.meta.tgtEl.id)) {
                  B.cubics.splice(0, B.cubics.length, ...cloned);
                  anyNudged = true;
                  nudgedPair = true;
                  break;
                }
              }
            }
            if (nudgedPair) break;
          }
          if (nudgedPair) break;
        }
      }
    }
    if (!anyNudged) break;
  }
}

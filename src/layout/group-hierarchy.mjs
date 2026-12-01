// Pure group hierarchy partitioning, border anti-clash helpers, and group-title collision resolvers.
// ZERO node:* imports, ZERO elkjs / @viz-js/viz, ZERO DOM globals.
import { clamp, isFinNum, round1 } from '../core/model.mjs';
import { groupLabelBox, labelCoordsToBox } from '../core/text.mjs';
import {
  boxesOverlap,
  parseSvgPathPolylines,
  pointInPolygon,
  waveBox,
} from '../core/geometry.mjs';

/**
 * Compute transitive member sets for all groups and partition them into:
 * - primary hierarchy (`parentOf`, `childrenOf`) for tree-based layout engines (ELK, Graphviz clusters)
 * - `overlayGroups`: cross-cutting / intersecting / union / `overlay: true` groups
 *   resolved post-layout WITHOUT silently dropping any member.
 */
export function partitionPrimaryAndOverlayGroups(elements, byId, { isEntity }) {
  const groups = elements.filter(
    e => e && e.type === 'group' && Array.isArray(e.contains) && e.contains.length > 0
  );
  const leafMembersOf = new Map();
  const allMembersOf = new Map();

  const collectMembers = (gid, seen = new Set()) => {
    if (allMembersOf.has(gid)) {
      return { all: allMembersOf.get(gid), leaves: leafMembersOf.get(gid) };
    }
    if (seen.has(gid)) {
      return { all: new Set(), leaves: new Set() };
    }
    seen.add(gid);
    const all = new Set();
    const leaves = new Set();
    const g = byId.get(gid);
    for (const cid of (g?.contains || [])) {
      if (cid === gid) continue;
      const ch = byId.get(cid);
      if (!ch || !isEntity(ch)) continue;
      all.add(cid);
      if ((ch.type || 'node') === 'group') {
        const sub = collectMembers(cid, seen);
        for (const x of sub.all) if (x !== gid) all.add(x);
        for (const x of sub.leaves) leaves.add(x);
      } else {
        leaves.add(cid);
      }
    }
    seen.delete(gid);
    allMembersOf.set(gid, all);
    leafMembersOf.set(gid, leaves);
    return { all, leaves };
  };

  for (const g of groups) {
    collectMembers(g.id);
  }

  const isSubset = (setA, setB) => {
    if (setA.size > setB.size) return false;
    for (const x of setA) if (!setB.has(x)) return false;
    return true;
  };
  const setsIntersect = (setA, setB) => {
    const [small, big] = setA.size <= setB.size ? [setA, setB] : [setB, setA];
    for (const x of small) if (big.has(x)) return true;
    return false;
  };

  const acceptedPrimary = [];
  const overlayGroups = [];

  for (const g of groups) {
    if (g.overlay === true) {
      overlayGroups.push(g);
      continue;
    }
    const gLeaves = leafMembersOf.get(g.id) || new Set();
    const gAll = allMembersOf.get(g.id) || new Set();
    let conflict = false;
    for (const p of acceptedPrimary) {
      const pLeaves = leafMembersOf.get(p.id) || new Set();
      const pAll = allMembersOf.get(p.id) || new Set();
      if (gAll.has(p.id) || pAll.has(g.id)) continue; // explicit parent/child
      if (!setsIntersect(gLeaves, pLeaves)) continue;
      const gInP = isSubset(gLeaves, pLeaves) && gLeaves.size < pLeaves.size;
      const pInG = isSubset(pLeaves, gLeaves) && pLeaves.size < gLeaves.size;
      if (!gInP && !pInG) {
        conflict = true;
        break;
      }
    }
    if (conflict) {
      overlayGroups.push(g);
    } else {
      acceptedPrimary.push(g);
    }
  }

  // Build strict single-parent tree across acceptedPrimary groups and leaf entities.
  const primarySet = new Set(acceptedPrimary.map(g => g.id));
  const parentOf = new Map();
  const childrenOf = new Map();
  for (const g of acceptedPrimary) childrenOf.set(g.id, []);

  // Sort acceptedPrimary from smallest leaf set to largest so tightest enclosing parent claims direct children first,
  // breaking ties by explicit containment (`b` contains `a` => `a` is inner).
  const sortedPrimary = [...acceptedPrimary].sort((a, b) => {
    const aAll = allMembersOf.get(a.id);
    const bAll = allMembersOf.get(b.id);
    if (bAll.has(a.id) && !aAll.has(b.id)) return -1;
    if (aAll.has(b.id) && !bAll.has(a.id)) return 1;
    const la = leafMembersOf.get(a.id)?.size || 0;
    const lb = leafMembersOf.get(b.id)?.size || 0;
    return la - lb;
  });

  const isAncestor = (maybeAnc, nodeId) => {
    let cur = nodeId;
    while (cur) {
      if (cur === maybeAnc) return true;
      cur = parentOf.get(cur);
    }
    return false;
  };

  for (const g of sortedPrimary) {
    const kids = childrenOf.get(g.id);
    for (const cid of g.contains) {
      if (cid === g.id) continue;
      const ch = byId.get(cid);
      if (!ch || !isEntity(ch)) continue;
      if ((ch.type || 'node') === 'group' && !primarySet.has(cid)) {
        // Group `cid` was demoted to overlayGroups; lift its leaf members into `g` if unclaimed
        for (const lid of (leafMembersOf.get(cid) || [])) {
          if (!parentOf.has(lid) && !isAncestor(lid, g.id)) {
            parentOf.set(lid, g.id);
            kids.push(lid);
          }
        }
        continue;
      }
      // If `cid` already has a tighter primary parent `p`, walk up to `cid`'s current root ancestor `topP`
      // and attach `topP` inside `g` if `topP` is a primary subgroup of `g`.
      if (parentOf.has(cid)) {
        let topP = parentOf.get(cid);
        while (parentOf.has(topP)) topP = parentOf.get(topP);
        if (
          topP !== g.id &&
          primarySet.has(topP) &&
          !parentOf.has(topP) &&
          !isAncestor(topP, g.id) &&
          isSubset(leafMembersOf.get(topP) || new Set(), leafMembersOf.get(g.id) || new Set())
        ) {
          parentOf.set(topP, g.id);
          kids.push(topP);
        }
        continue;
      }
      if (isAncestor(cid, g.id)) continue;
      parentOf.set(cid, g.id);
      kids.push(cid);
    }
  }

  // Compute overlay membership signature per entity for sibling cohesion sorting
  const overlaySig = new Map();
  overlayGroups.forEach((og, idx) => {
    const bit = String(idx);
    for (const mid of (allMembersOf.get(og.id) || [])) {
      const prev = overlaySig.get(mid);
      overlaySig.set(mid, prev ? `${prev},${bit}` : bit);
    }
  });

  return {
    parentOf,
    childrenOf,
    primarySet,
    overlayGroups,
    leafMembersOf,
    allMembersOf,
    overlaySig,
  };
}

/**
 * Get concrete bounding box of a laid-out element.
 */
export function getElementBounds(e, baseFontSize = 16) {
  if (!e || typeof e !== 'object') return null;
  const t = e.type || 'node';
  if ((t === 'node' || t === 'group') && isFinNum(e.x) && isFinNum(e.y) && isFinNum(e.w) && isFinNum(e.h)) {
    return { x: e.x, y: e.y, w: e.w, h: e.h };
  }
  if (t === 'wave' && isFinNum(e.x) && isFinNum(e.y)) {
    return waveBox(e, baseFontSize);
  }
  if (t === 'label' && isFinNum(e.x) && isFinNum(e.y)) {
    return labelCoordsToBox(e, baseFontSize);
  }
  return null;
}

/**
 * Extract horizontal and vertical frame border segments from a resolved group.
 */
export function extractGroupFrameSegments(g) {
  const horiz = [];
  const vert = [];
  if (!g || g.type !== 'group' || g.border === 'none') return { horiz, vert };
  if (typeof g.contour === 'string' && g.contour.trim()) {
    const tokens = g.contour.match(/[MLZ]|[-+]?\d*\.?\d+/g) || [];
    const pts = [];
    let i = 0;
    while (i < tokens.length) {
      const tk = tokens[i];
      if (tk === 'M' || tk === 'L') {
        const x = Number(tokens[i + 1]);
        const y = Number(tokens[i + 2]);
        if (Number.isFinite(x) && Number.isFinite(y)) pts.push([x, y]);
        i += 3;
      } else if (tk === 'Z') {
        if (pts.length > 1) pts.push(pts[0]);
        i += 1;
      } else {
        // Arc 'A rx ry rot laf sf x y': skip 5 params, read endpoint (x, y)
        if (i + 6 < tokens.length) {
          const x = Number(tokens[i + 5]);
          const y = Number(tokens[i + 6]);
          if (Number.isFinite(x) && Number.isFinite(y)) pts.push([x, y]);
          i += 7;
        } else {
          break;
        }
      }
    }
    for (let k = 0; k < pts.length - 1; k++) {
      const [x1, y1] = pts[k];
      const [x2, y2] = pts[k + 1];
      if (Math.abs(y1 - y2) <= 0.8 && Math.abs(x2 - x1) > 4) {
        horiz.push({ y: (y1 + y2) / 2, x0: Math.min(x1, x2), x1: Math.max(x1, x2) });
      } else if (Math.abs(x1 - x2) <= 0.8 && Math.abs(y2 - y1) > 4) {
        vert.push({ x: (x1 + x2) / 2, y0: Math.min(y1, y2), y1: Math.max(y1, y2) });
      }
    }
    return { horiz, vert };
  }
  if (isFinNum(g.x) && isFinNum(g.y) && isFinNum(g.w) && isFinNum(g.h)) {
    horiz.push({ y: g.y, x0: g.x, x1: g.x + g.w, side: 'top' });
    horiz.push({ y: g.y + g.h, x0: g.x, x1: g.x + g.w, side: 'bottom' });
    vert.push({ x: g.x, y0: g.y, y1: g.y + g.h, side: 'left' });
    vert.push({ x: g.x + g.w, y0: g.y, y1: g.y + g.h, side: 'right' });
  }
  return { horiz, vert };
}

export function edgeClashesWithSegments(isHoriz, coord, a0, a1, existingSegs, minDist = 6, minOverlap = 12) {
  for (const s of existingSegs) {
    const list = isHoriz ? s.horiz : s.vert;
    for (const seg of list) {
      const cOther = isHoriz ? seg.y : seg.x;
      const s0 = isHoriz ? seg.x0 : seg.y0;
      const s1 = isHoriz ? seg.x1 : seg.y1;
      if (Math.abs(coord - cOther) < minDist) {
        const ov = Math.min(a1, s1) - Math.max(a0, s0);
        if (ov > minOverlap) return true;
      }
    }
  }
  return false;
}

export function minEdgeDistToSegments(isHoriz, coord, a0, a1, existingSegs, minOverlap = 12) {
  let minDist = Infinity;
  for (const s of existingSegs) {
    const list = isHoriz ? s.horiz : s.vert;
    for (const seg of list) {
      const cOther = isHoriz ? seg.y : seg.x;
      const s0 = isHoriz ? seg.x0 : seg.y0;
      const s1 = isHoriz ? seg.x1 : seg.y1;
      const ov = Math.min(a1, s1) - Math.max(a0, s0);
      if (ov > minOverlap) {
        const d = Math.abs(coord - cOther);
        if (d < minDist) minDist = d;
      }
    }
  }
  return minDist;
}

/**
 * Nudge a coordinate across a wide multi-ring search (`±7..±46px`) so it never sits within `minDist`
 * of parallel group borders, while staying strictly inside `[loBound, hiBound]`.
 */
export function nudgeClearOfBorders(isHoriz, coord, a0, a1, existingSegs, preferDir, loBound, hiBound) {
  const clampedOrig = clamp(coord, loBound, hiBound);
  if (!edgeClashesWithSegments(isHoriz, clampedOrig, a0, a1, existingSegs)) return round1(clampedOrig);
  const posSteps = [7, 11, -7, 15, -11, 20, -15, 25, -20, 30, -25, 36, -30, 42, -36, 46, -42];
  const deltas = preferDir >= 0 ? posSteps : posSteps.map(v => -v);
  let bestCand = clampedOrig;
  let bestDist = minEdgeDistToSegments(isHoriz, clampedOrig, a0, a1, existingSegs);

  for (const d of deltas) {
    const cand = round1(coord + d);
    if (cand < loBound || cand > hiBound) continue;
    if (!edgeClashesWithSegments(isHoriz, cand, a0, a1, existingSegs)) {
      return cand;
    }
    const dist = minEdgeDistToSegments(isHoriz, cand, a0, a1, existingSegs);
    if (dist > bestDist) {
      bestDist = dist;
      bestCand = cand;
    }
  }
  return bestCand;
}

/**
 * De-clash any pair of rectangular primary groups whose parallel borders landed < 5px apart.
 */
export function deconflictPrimaryGroupBorders(elements) {
  const groups = elements.filter(
    e => e && e.type === 'group' && !e.contour && e.border !== 'none' &&
      isFinNum(e.x) && isFinNum(e.y) && isFinNum(e.w) && isFinNum(e.h)
  );
  // Sort smaller area first so outer groups expand outward when sharing a border with an inner group
  groups.sort((a, b) => (a.w * a.h) - (b.w * b.h));
  const placedSegs = [];
  for (const g of groups) {
    let x0 = g.x;
    let x1 = g.x + g.w;
    let y0 = g.y;
    let y1 = g.y + g.h;
    if (edgeClashesWithSegments(false, x0, y0, y1, placedSegs, 5, 16)) x0 = round1(x0 - 7);
    if (edgeClashesWithSegments(false, x1, y0, y1, placedSegs, 5, 16)) x1 = round1(x1 + 7);
    if (edgeClashesWithSegments(true, y0, x0, x1, placedSegs, 5, 16)) y0 = round1(y0 - 7);
    if (edgeClashesWithSegments(true, y1, x0, x1, placedSegs, 5, 16)) y1 = round1(y1 + 7);
    g.x = x0;
    g.y = y0;
    g.w = round1(x1 - x0);
    g.h = round1(y1 - y0);
    placedSegs.push(extractGroupFrameSegments(g));
  }
}

/**
 * Collect all group frame edges across `elements` as `{ ax, ay, bx, by, isFrame: true }` wire-penalty segments.
 */
export function collectGroupFrameWireSegs(elements) {
  const segs = [];
  for (const og of elements) {
    if (!og || og.type !== 'group' || og.border === 'none' || !isFinNum(og.x) || !isFinNum(og.w)) continue;
    if (typeof og.contour === 'string' && og.contour.trim()) {
      for (const pl of parseSvgPathPolylines(og.contour, 4)) {
        for (let i = 0; i < pl.length - 1; i++) {
          segs.push({ ax: pl[i][0], ay: pl[i][1], bx: pl[i + 1][0], by: pl[i + 1][1], isFrame: true });
        }
      }
    } else {
      const x0 = og.x;
      const y0 = og.y;
      const x1 = og.x + og.w;
      const y1 = og.y + og.h;
      segs.push(
        { ax: x0, ay: y0, bx: x1, by: y0, isFrame: true },
        { ax: x1, ay: y0, bx: x1, by: y1, isFrame: true },
        { ax: x1, ay: y1, bx: x0, by: y1, isFrame: true },
        { ax: x0, ay: y1, bx: x0, by: y0, isFrame: true }
      );
    }
  }
  return segs;
}

/**
 * Collect border segments `[[ax, ay], [bx, by]]` of all other visible groups (`og.id !== selfId`)
 * so group-title candidates never straddle sibling or contour borders.
 */
export function collectOtherGroupBorderSegs(elements, selfId) {
  const segs = [];
  for (const og of elements) {
    if (!og || og.type !== 'group' || og.id === selfId || og.border === 'none') continue;
    if (!isFinNum(og.x) || !isFinNum(og.y) || !isFinNum(og.w) || !isFinNum(og.h)) continue;
    if (typeof og.contour === 'string' && og.contour.trim()) {
      for (const pl of parseSvgPathPolylines(og.contour, 6)) {
        for (let i = 0; i < pl.length - 1; i++) segs.push([pl[i], pl[i + 1]]);
      }
    } else {
      const x0 = og.x;
      const y0 = og.y;
      const x1 = og.x + og.w;
      const y1 = og.y + og.h;
      segs.push([[x0, y0], [x1, y0]], [[x1, y0], [x1, y1]], [[x1, y1], [x0, y1]], [[x0, y1], [x0, y0]]);
    }
  }
  return segs;
}

/**
 * Verify that an irregular `g.contour` polygon actually covers the corner/edge region
 * implied by named `labelPos` `pos` (`gb` = candidate `groupLabelBox`).
 */
export function contourSupportsLabelPos(
  g,
  pos,
  gb,
  { elements = null, checkSiblingOverlap = true } = {}
) {
  if (!g.contour || !gb) return true;
  const polys = parseSvgPathPolylines(g.contour, 2);
  if (!polys.length || polys[0].length < 3) return true;
  const poly = polys[0];
  if (!/-outside$/.test(pos)) {
    const cy = gb.y + gb.h / 2;
    return pointInPolygon(gb.x + 3, cy, poly) && pointInPolygon(gb.x + gb.w - 3, cy, poly);
  }
  const probeX = /left/.test(pos) ? gb.x + 12 : /right/.test(pos) ? gb.x + gb.w - 12 : gb.x + gb.w / 2;
  const probeY = /top/.test(pos) ? g.y + 14 : g.y + g.h - 14;
  if (!pointInPolygon(probeX, probeY, poly)) return false;
  if (checkSiblingOverlap && Array.isArray(elements)) {
    for (const og of elements) {
      if (!og || og.type !== 'group' || og.id === g.id || !isFinNum(og.x) || !isFinNum(og.w)) continue;
      const ogWrapsG = og.x <= g.x && og.y <= g.y && og.x + og.w >= g.x + g.w && og.y + og.h >= g.y + g.h;
      if (!ogWrapsG && boxesOverlap(gb, og, -2)) return false;
    }
  }
  return true;
}

/**
 * Scan every horizontal edge of `g` (`g.contour` or rectangular frame) and outer header/footer rails
 * to find a 100% wire-free, node-free, border-free `[cx, cy]` title anchor when all 12 corner strings collide.
 */
export function findCleanGroupTitlePoint(g, baseFontSize, isBoxClean) {
  if (!g || !g.label || !isFinNum(g.x) || !isFinNum(g.y)) return null;
  const sampleBox = groupLabelBox({ ...g, labelPos: [0, 0] }, baseFontSize);
  if (!sampleBox) return null;
  const gw = sampleBox.w;
  const gh = sampleBox.h;
  const halfW = gw / 2;
  const offY = gh / 2 + 7;

  const { horiz, vert } = extractGroupFrameSegments(g);
  const ownSegs = [
    ...horiz.map(s => [[s.x0, s.y], [s.x1, s.y]]),
    ...vert.map(s => [[s.x, s.y0], [s.x, s.y1]]),
  ];
  // Prefer wider horizontal segments first so the title sits cleanly along a prominent edge of `g`
  const sortedHoriz = [...horiz].sort((a, b) => (b.x1 - b.x0) - (a.x1 - a.x0));
  const cands = [];

  for (const seg of sortedHoriz) {
    const segW = seg.x1 - seg.x0;
    if (segW < 36) continue;
    const xStart = seg.x0 + Math.min(halfW + 6, segW / 2);
    const xEnd = seg.x1 - Math.min(halfW + 6, segW / 2);
    const xSamples = [xStart, (seg.x0 + seg.x1) / 2, xEnd];
    if (xEnd - xStart > 120) {
      for (let x = xStart + 48; x < xEnd - 24; x += 56) xSamples.push(x);
    }
    const nearTop = seg.y <= g.y + g.h * 0.5;
    const yOffsets = nearTop ? [-offY, offY, -offY - 12] : [offY, -offY, offY + 12];
    for (const dy of yOffsets) {
      for (const cx of xSamples) {
        cands.push([round1(cx), round1(seg.y + dy)]);
      }
    }
  }

  // Outer perimeter fallback rails above and below bounding box
  for (const dy of [
    -offY - 4, g.h + offY + 4,
    -offY - 24, g.h + offY + 24,
    -offY - 52, g.h + offY + 52,
    -offY - 88, g.h + offY + 88,
    -offY - 132, g.h + offY + 132,
  ]) {
    for (let frac = 0.08; frac <= 0.92; frac += 0.14) {
      cands.push([round1(g.x + g.w * frac), round1(g.y + dy)]);
    }
  }

  // Left and right outer side-margin fallback rails (for clusters whose top & bottom edges are dense wire ports)
  for (const dxSide of [
    -(halfW + 14), g.w + halfW + 14,
    -(halfW + 36), g.w + halfW + 36,
    -(halfW + 68), g.w + halfW + 68,
    -(halfW + 108), g.w + halfW + 108,
    -(halfW + 156), g.w + halfW + 156,
    -(halfW + 220), g.w + halfW + 220,
    -(halfW + 290), g.w + halfW + 290,
    -(halfW + 370), g.w + halfW + 370,
  ]) {
    for (const fy of [0.18, 0.5, 0.82, 0.06, 0.94, 0.34, 0.66]) {
      cands.push([round1(g.x + dxSide), round1(g.y + g.h * fy)]);
    }
  }

  // Interior pocket fallback grid inside wide clusters
  if (g.w > gw + 36 && g.h > gh + 36) {
    for (const fy of [0.14, 0.86, 0.5, 0.3, 0.7]) {
      for (const fx of [0.2, 0.5, 0.8, 0.35, 0.65]) {
        cands.push([round1(g.x + g.w * fx), round1(g.y + g.h * fy)]);
      }
    }
  }

  for (const pt of cands) {
    const candBox = { x: pt[0] - gw / 2, y: pt[1] - gh / 2, w: gw, h: gh };
    const hitsOwnBorder = ownSegs.some(([a, b]) => {
      const minX = candBox.x - 1;
      const maxX = candBox.x + candBox.w + 1;
      const minY = candBox.y - 1;
      const maxY = candBox.y + candBox.h + 1;
      return Math.max(a[0], b[0]) >= minX && Math.min(a[0], b[0]) <= maxX &&
             Math.max(a[1], b[1]) >= minY && Math.min(a[1], b[1]) <= maxY;
    });
    if (hitsOwnBorder) continue;
    if (isBoxClean(candBox, pt)) {
      return pt;
    }
  }
  return null;
}

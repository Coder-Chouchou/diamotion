// ELK post-routing helpers: broken-route detection, orthogonal routing for
// unconstrained (`constraint: false`) & repaired links, and detached/colliding edge label repair.
// ZERO node:* imports, ZERO elkjs, ZERO DOM globals.
import { isFinNum, round1, parseEndpoint } from '../../core/model.mjs';
import {
  boxesOverlap,
  segHitsBox,
  routeHitsObstacles,
  pointOnBoxBorder,
  shapePortPoint,
  polylineLength,
  polylinePointAndNormal,
  pointAtArcDist,
  distPointToPolyline,
} from '../../core/geometry.mjs';
import { dedupeRoute, estimateEdgeLabelSize } from '../shared.mjs';

/**
 * Identify ELK-routed edges whose route was truncated mid-air (a known elkjs issue
 * on long-span edges crossing wrap cuts under `wrapping: "MULTI_EDGE"`).
 */
export function findBrokenElkLinks(elkLinks, byId) {
  const broken = [];
  for (const item of elkLinks) {
    if (item.src === item.tgt) continue;
    const e = item.el;
    const sb = byId.get(item.src);
    const tb = byId.get(item.tgt);
    const isBroken =
      !Array.isArray(e.route) ||
      e.route.length < 2 ||
      !pointOnBoxBorder(e.route[0], sb, 3.5) ||
      !pointOnBoxBorder(e.route[e.route.length - 1], tb, 3.5);
    if (isBroken) broken.push(item);
  }
  return broken;
}

/**
 * Orthogonal obstacle-avoiding router for `constraint: false` lateral links and repaired ELK edges.
 */
export function routeUnconstrainedLinks(freeLinks, byId, nodeBoxes, baseFontSize) {
  if (!freeLinks.length) return new Map();

  // Resolve preferred exit/entry sides for each link
  const resolvedEnds = freeLinks.map(item => {
    const e = item.el;
    const fSpec = parseEndpoint(e.from);
    const tSpec = parseEndpoint(e.to);
    const sb = byId.get(item.src);
    const tb = byId.get(item.tgt);
    let sSide = fSpec.side;
    let tSide = tSpec.side;
    if (!sSide || !tSide) {
      const scx = sb.x + sb.w / 2;
      const scy = sb.y + sb.h / 2;
      const tcx = tb.x + tb.w / 2;
      const tcy = tb.y + tb.h / 2;
      const hSep = Math.max(tb.x - (sb.x + sb.w), sb.x - (tb.x + tb.w));
      const vSep = Math.max(tb.y - (sb.y + sb.h), sb.y - (tb.y + tb.h));
      if (vSep > 4 && vSep >= hSep) {
        if (!sSide) sSide = tcy >= scy ? 'bottom' : 'top';
        if (!tSide) tSide = tcy >= scy ? 'top' : 'bottom';
      } else if (hSep > 4) {
        if (!sSide) sSide = tcx >= scx ? 'right' : 'left';
        if (!tSide) tSide = tcx >= scx ? 'left' : 'right';
      } else if (Math.abs(tcy - scy) >= Math.abs(tcx - scx)) {
        if (!sSide) sSide = tcy >= scy ? 'bottom' : 'top';
        if (!tSide) tSide = tcy >= scy ? 'top' : 'bottom';
      } else {
        if (!sSide) sSide = tcx >= scx ? 'right' : 'left';
        if (!tSide) tSide = tcx >= scx ? 'left' : 'right';
      }
    }
    return { item, fSpec, tSpec, sb, tb, sSide, tSide };
  });

  // Spread port fractions cleanly for links sharing the same (nodeId, side)
  const sideBuckets = new Map();
  const pushBucket = (id, side, ref) => {
    const key = `${id}:${side}`;
    if (!sideBuckets.has(key)) sideBuckets.set(key, []);
    sideBuckets.get(key).push(ref);
  };
  for (const r of resolvedEnds) {
    if (!isFinNum(r.fSpec.at)) pushBucket(r.item.src, r.sSide, { r, which: 's' });
    if (!isFinNum(r.tSpec.at)) pushBucket(r.item.tgt, r.tSide, { r, which: 't' });
  }
  for (const list of sideBuckets.values()) {
    const n = list.length;
    list.forEach((entry, idx) => {
      const frac = n === 1 ? 0.5 : 0.25 + (0.5 * idx) / (n - 1);
      if (entry.which === 's') entry.r.sAt = frac;
      else entry.r.tAt = frac;
    });
  }

  // Global bounding extents of all nodes (for outer U-detour fallback)
  let allMinX = Infinity;
  let allMinY = Infinity;
  let allMaxX = -Infinity;
  let allMaxY = -Infinity;
  for (const ob of nodeBoxes) {
    allMinX = Math.min(allMinX, ob.x);
    allMinY = Math.min(allMinY, ob.y);
    allMaxX = Math.max(allMaxX, ob.x + ob.w);
    allMaxY = Math.max(allMaxY, ob.y + ob.h);
  }

  const results = new Map();
  let channelLane = 0;

  for (const r of resolvedEnds) {
    const { item, fSpec, tSpec, sb, tb, sSide, tSide } = r;
    const sAt = isFinNum(fSpec.at) ? fSpec.at : (r.sAt ?? 0.5);
    const tAt = isFinNum(tSpec.at) ? tSpec.at : (r.tAt ?? 0.5);
    const p0 = shapePortPoint(sb, sSide, sAt, sb.shape, {
      clamp: true,
      ...(sb.orient ? { orient: sb.orient } : {}),
    });
    const p1 = shapePortPoint(tb, tSide, tAt, tb.shape, {
      clamp: true,
      ...(tb.orient ? { orient: tb.orient } : {}),
    });
    const ignoreIds = new Set([item.src, item.tgt]);

    const isHorizPair = (sSide === 'left' || sSide === 'right') && (tSide === 'left' || tSide === 'right');
    const isVertPair = (sSide === 'top' || sSide === 'bottom') && (tSide === 'top' || tSide === 'bottom');
    const stagger = ((channelLane % 5) - 2) * 14;
    channelLane++;

    let route = null;

    if (isHorizPair && sSide !== tSide) {
      if (Math.abs(p0[1] - p1[1]) <= 2 && !routeHitsObstacles([p0, p1], nodeBoxes, ignoreIds)) {
        route = [p0, p1];
      } else {
        const midX = (p0[0] + p1[0]) / 2;
        for (const dx of [0, stagger, -stagger, 24, -24]) {
          const cand = [p0, [midX + dx, p0[1]], [midX + dx, p1[1]], p1];
          if (!routeHitsObstacles(cand, nodeBoxes, ignoreIds)) {
            route = cand;
            break;
          }
        }
        if (!route) {
          const stubS = sSide === 'right' ? p0[0] + 22 : p0[0] - 22;
          const stubT = tSide === 'right' ? p1[0] + 22 : p1[0] - 22;
          const railTop = Math.min(sb.y, tb.y) - 28 - (channelLane % 4) * 16;
          const railBot = Math.max(sb.y + sb.h, tb.y + tb.h) + 28 + (channelLane % 4) * 16;
          const candTop = [p0, [stubS, p0[1]], [stubS, railTop], [stubT, railTop], [stubT, p1[1]], p1];
          const candBot = [p0, [stubS, p0[1]], [stubS, railBot], [stubT, railBot], [stubT, p1[1]], p1];
          route = !routeHitsObstacles(candTop, nodeBoxes, ignoreIds) ? candTop : candBot;
        }
      }
    } else if (isVertPair && sSide !== tSide) {
      if (Math.abs(p0[0] - p1[0]) <= 2 && !routeHitsObstacles([p0, p1], nodeBoxes, ignoreIds)) {
        route = [p0, p1];
      } else {
        const topEdge = Math.min(p0[1], p1[1]);
        const botEdge = Math.max(p0[1], p1[1]);
        const baseMidY = (topEdge + botEdge) / 2;
        const maxShift = Math.max(0, (botEdge - topEdge) * 0.32);
        const clampedStagger = Math.max(-maxShift, Math.min(maxShift, stagger));
        for (const dy of [clampedStagger, 0, -clampedStagger, maxShift, -maxShift]) {
          const my = baseMidY + dy;
          const cand = [p0, [p0[0], my], [p1[0], my], p1];
          if (!routeHitsObstacles(cand, nodeBoxes, ignoreIds)) {
            route = cand;
            break;
          }
        }
        if (!route) {
          const railY = sSide === 'bottom' ? allMaxY + 26 + channelLane * 14 : allMinY - 26 - channelLane * 14;
          route = [p0, [p0[0], railY], [p1[0], railY], p1];
        }
      }
    } else if (isVertPair && sSide === tSide) {
      const dir = sSide === 'top' ? -1 : 1;
      const baseRail = sSide === 'top' ? Math.min(p0[1], p1[1]) - 26 : Math.max(p0[1], p1[1]) + 26;
      for (let k = 0; k < 6; k++) {
        const railY = baseRail + dir * k * 20;
        const cand = [p0, [p0[0], railY], [p1[0], railY], p1];
        if (!routeHitsObstacles(cand, nodeBoxes, ignoreIds)) {
          route = cand;
          break;
        }
      }
      if (!route) {
        const railY = sSide === 'top' ? allMinY - 26 - channelLane * 14 : allMaxY + 26 + channelLane * 14;
        route = [p0, [p0[0], railY], [p1[0], railY], p1];
      }
    } else if (isHorizPair && sSide === tSide) {
      const dir = sSide === 'left' ? -1 : 1;
      const baseRail = sSide === 'left' ? Math.min(p0[0], p1[0]) - 26 : Math.max(p0[0], p1[0]) + 26;
      for (let k = 0; k < 6; k++) {
        const railX = baseRail + dir * k * 20;
        const cand = [p0, [railX, p0[1]], [railX, p1[1]], p1];
        if (!routeHitsObstacles(cand, nodeBoxes, ignoreIds)) {
          route = cand;
          break;
        }
      }
      if (!route) {
        const railX = sSide === 'left' ? allMinX - 26 - channelLane * 14 : allMaxX + 26 + channelLane * 14;
        route = [p0, [railX, p0[1]], [railX, p1[1]], p1];
      }
    } else {
      // Orthogonal L-corner
      const elbow = sSide === 'left' || sSide === 'right' ? [p1[0], p0[1]] : [p0[0], p1[1]];
      route = [p0, elbow, p1];
    }

    const cleanRoute = dedupeRoute(route);
    let labelPos = null;
    if (item.el.label != null && String(item.el.label).trim() !== '') {
      let bestSeg = 0;
      let bestLen = -1;
      for (let i = 0; i < cleanRoute.length - 1; i++) {
        const len = Math.hypot(cleanRoute[i + 1][0] - cleanRoute[i][0], cleanRoute[i + 1][1] - cleanRoute[i][1]);
        if (len > bestLen) {
          bestLen = len;
          bestSeg = i;
        }
      }
      const a = cleanRoute[bestSeg];
      const b = cleanRoute[bestSeg + 1];
      const mx = (a[0] + b[0]) / 2;
      const my = (a[1] + b[1]) / 2;
      const isHorizSeg = Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]);
      const lSize = isFinNum(item.el.labelSize) ? item.el.labelSize : baseFontSize * 0.9;
      const dims = estimateEdgeLabelSize(item.el, baseFontSize);
      if (isHorizSeg) {
        labelPos = [round1(mx), round1(my - Math.max(16, dims.h * 0.65))];
      } else {
        labelPos = [round1(mx + dims.w * 0.5 + Math.max(10, lSize * 0.6)), round1(my)];
      }
    }
    results.set(item.el.id, { route: cleanRoute, labelPos });
  }
  return results;
}

/**
 * Re-anchor any edge label that elkjs left detached from its route (e.g. raw (0,0) under
 * `wrapping: "MULTI_EDGE"`), and nudge colliding labels away from nodes, group labels,
 * other labels, and neighboring wires. Returns the array of placed edge-label boxes.
 */
export function repairAndPlaceEdgeLabels(
  out,
  { edgeLabelDims, fixedObstacles, baseFontSize, useNonDummyLabels = false }
) {
  const allLinkRoutes = out.elements
    .filter(e => e && e.type === 'link' && Array.isArray(e.route) && e.route.length >= 2)
    .map(e => ({ id: e.id, route: e.route }));

  const countRouteHits = (box, ownId, skipSegIdx = -1, margin = 3) => {
    let hits = 0;
    for (const lr of allLinkRoutes) {
      const pts = lr.route;
      for (let i = 0; i < pts.length - 1; i++) {
        if (lr.id === ownId && i === skipSegIdx) continue;
        const a = pts[i];
        const b = pts[i + 1];
        if (segHitsBox(a[0], a[1], b[0], b[1], box, margin)) hits++;
      }
    }
    return hits;
  };

  const countOtherWireHits = (box, ownId, margin = 2) => {
    let hits = 0;
    for (const lr of allLinkRoutes) {
      if (lr.id === ownId) continue;
      for (let i = 0; i < lr.route.length - 1; i++) {
        const a = lr.route[i];
        const b = lr.route[i + 1];
        if (segHitsBox(a[0], a[1], b[0], b[1], box, margin)) hits++;
      }
    }
    return hits;
  };

  const placedEdgeLabels = [];
  for (const e of out.elements) {
    if (!e || e.type !== 'link' || e.label == null || String(e.label).trim() === '') continue;
    const dims = edgeLabelDims.get(e.id) || estimateEdgeLabelSize(e, baseFontSize);
    if (!dims) continue;
    edgeLabelDims.set(e.id, dims);

    const hasRoute = Array.isArray(e.route) && e.route.length >= 2;
    const detached =
      !Array.isArray(e.labelPos) ||
      e.labelPos.length !== 2 ||
      (hasRoute && distPointToPolyline(e.labelPos, e.route) > Math.max(56, dims.w * 0.75 + dims.h));

    const makeBox = (cx, cy) => ({ x: cx - dims.w / 2, y: cy - dims.h / 2, w: dims.w, h: dims.h });
    const hitsHard = box =>
      fixedObstacles.some(ob => boxesOverlap(box, ob, 3)) ||
      placedEdgeLabels.some(ob => boxesOverlap(box, ob, 3));

    const perpOffsetFor = (nx, ny, extra = 0) =>
      (Math.abs(nx) > Math.abs(ny) ? dims.w / 2 + 5 : dims.h / 2 + 4) + extra;

    const buildNearStartCandidates = () => {
      if (!hasRoute) return [];
      const cands = [];
      const totalLen = polylineLength(e.route);
      const dists = [24, 28, 20, 36, 46, 58].filter(d => d <= Math.max(24, totalLen * 0.85));
      for (const dist of dists) {
        const pt = pointAtArcDist(e.route, Math.min(dist, totalLen * 0.5 || dist));
        const off0 = perpOffsetFor(pt.nx, pt.ny, 0);
        const off1 = perpOffsetFor(pt.nx, pt.ny, 6);
        cands.push(
          { cx: pt.x + pt.nx * off0, cy: pt.y + pt.ny * off0, segIdx: pt.segIdx },
          { cx: pt.x - pt.nx * off0, cy: pt.y - pt.ny * off0, segIdx: pt.segIdx },
          { cx: pt.x + pt.nx * off1, cy: pt.y + pt.ny * off1, segIdx: pt.segIdx },
          { cx: pt.x - pt.nx * off1, cy: pt.y - pt.ny * off1, segIdx: pt.segIdx }
        );
      }
      for (const t of [0.15, 0.25, 0.4, 0.5, 0.65, 0.8]) {
        const pt = polylinePointAndNormal(e.route, t);
        const off0 = perpOffsetFor(pt.nx, pt.ny, 0);
        cands.push(
          { cx: pt.x + pt.nx * off0, cy: pt.y + pt.ny * off0, segIdx: -1 },
          { cx: pt.x - pt.nx * off0, cy: pt.y - pt.ny * off0, segIdx: -1 }
        );
      }
      return cands;
    };

    const pickBest = (candidates, fallback) => {
      let best = null;
      let bestScore = Infinity;
      for (let idx = 0; idx < candidates.length; idx++) {
        const c = candidates[idx];
        const box = makeBox(c.cx, c.cy);
        const hard = hitsHard(box) ? 1000 : 0;
        const wireHits = countRouteHits(box, e.id, c.segIdx ?? -1, 3);
        const ownHits =
          hasRoute &&
          c.segIdx >= 0 &&
          segHitsBox(
            e.route[c.segIdx][0],
            e.route[c.segIdx][1],
            e.route[c.segIdx + 1][0],
            e.route[c.segIdx + 1][1],
            box,
            1
          )
            ? 5
            : 0;
        const score = hard + wireHits * 50 + ownHits + idx * 0.05;
        if (score < bestScore) {
          bestScore = score;
          best = c;
          if (score < 1) break;
        }
      }
      return best || fallback;
    };

    if (detached && hasRoute) {
      const cands = buildNearStartCandidates();
      const chosen = pickBest(cands, cands[0]);
      if (chosen) e.labelPos = [round1(chosen.cx), round1(chosen.cy)];
    }
    if (!Array.isArray(e.labelPos) || e.labelPos.length !== 2) continue;

    const curBox = makeBox(e.labelPos[0], e.labelPos[1]);
    const curHard = hitsHard(curBox);
    const otherWireHits = countOtherWireHits(curBox, e.id, 2);

    if (curHard || otherWireHits > 0) {
      const [cx0, cy0] = e.labelPos;
      const candidates = [];
      if (hasRoute && useNonDummyLabels) {
        candidates.push(...buildNearStartCandidates());
      }
      for (const step of [dims.h + 6, dims.h * 1.6 + 10]) {
        candidates.push(
          { cx: cx0, cy: cy0 - step, segIdx: -1 },
          { cx: cx0, cy: cy0 + step, segIdx: -1 },
          { cx: cx0 + dims.w * 0.75 + 6, cy: cy0, segIdx: -1 },
          { cx: cx0 - dims.w * 0.75 - 6, cy: cy0, segIdx: -1 }
        );
      }
      if (hasRoute && !useNonDummyLabels) {
        candidates.push(...buildNearStartCandidates());
      }
      const chosen = pickBest(candidates, null);
      if (chosen) {
        const chBox = makeBox(chosen.cx, chosen.cy);
        const chOtherHits = countOtherWireHits(chBox, e.id, 2);
        const curScore = (curHard ? 1000 : 0) + otherWireHits * 50;
        const chScore = (hitsHard(chBox) ? 1000 : 0) + chOtherHits * 50;
        if (chScore < curScore) {
          e.labelPos = [round1(chosen.cx), round1(chosen.cy)];
        }
      }
    }
    placedEdgeLabels.push(makeBox(e.labelPos[0], e.labelPos[1]));
  }

  return placedEdgeLabels;
}

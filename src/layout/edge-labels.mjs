// Detached and colliding edge-label repair shared by `elk` and `grid` layout engines.
// ZERO node:* imports, ZERO elkjs / @viz-js/viz, ZERO DOM globals.
import { isFinNum, round1 } from '../core/model.mjs';
import {
  boxesOverlap,
  distPointToPolyline,
  parseSvgPathPolylines,
  pointAtArcDist,
  polylineLength,
  polylinePointAndNormal,
  segHitsBox,
} from '../core/geometry.mjs';
import { estimateEdgeLabelSize } from './bounds.mjs';

/**
 * Re-anchor any edge label that was left detached from its route (e.g. raw (0,0) under
 * `wrapping: "MULTI_EDGE"` or unplaced grid routes), and minimally nudge ONLY labels that genuinely
 * collide with non-rectangular shapes, post-layout `overlay` contours, group titles, or neighboring wires.
 * Cleanly placed labels are preserved verbatim. Returns the array of placed edge-label boxes.
 */
export function repairAndPlaceEdgeLabels(
  out,
  { edgeLabelDims, fixedObstacles, baseFontSize }
) {
  const allLinkRoutes = out.elements
    .filter(e => e && e.type === 'link' && Array.isArray(e.route) && e.route.length >= 2)
    .map(e => ({ id: e.id, route: e.route }));

  for (const g of out.elements) {
    if (!g || g.type !== 'group' || g.border === 'none') continue;
    if (typeof g.contour === 'string' && g.contour.trim()) {
      const polys = parseSvgPathPolylines(g.contour, 4);
      polys.forEach((pl, pi) => {
        if (pl.length >= 2) {
          allLinkRoutes.push({ id: `__gcontour_${g.id}_${pi}`, route: pl });
        }
      });
    } else if (isFinNum(g.x) && isFinNum(g.y) && isFinNum(g.w) && isFinNum(g.h)) {
      allLinkRoutes.push({
        id: `__gframe_${g.id}`,
        route: [
          [g.x, g.y],
          [g.x + g.w, g.y],
          [g.x + g.w, g.y + g.h],
          [g.x, g.y + g.h],
          [g.x, g.y],
        ],
      });
    }
  }

  const countRouteHits = (box, ownId, skipSegIdx = -1, margin = 2) => {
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

  const countOtherWireHits = (box, ownId, margin = 1.5) => {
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
      (hasRoute && distPointToPolyline(e.labelPos, e.route) > Math.max(64, dims.w * 0.85 + dims.h));

    const makeBox = (cx, cy) => ({ x: cx - dims.w / 2, y: cy - dims.h / 2, w: dims.w, h: dims.h });
    const hitsHard = box =>
      fixedObstacles.some(ob => boxesOverlap(box, ob, 2)) ||
      placedEdgeLabels.some(ob => boxesOverlap(box, ob, 2));

    const perpOffsetFor = (nx, ny, extra = 0) =>
      (Math.abs(nx) > Math.abs(ny) ? dims.w / 2 + 5 : dims.h / 2 + 4) + extra;

    const buildRouteAnchoredCandidates = () => {
      if (!hasRoute) return [];
      const cands = [];
      for (const t of [0.5, 0.38, 0.62, 0.25, 0.75, 0.16, 0.84]) {
        const pt = polylinePointAndNormal(e.route, t);
        const off0 = perpOffsetFor(pt.nx, pt.ny, 0);
        const off1 = perpOffsetFor(pt.nx, pt.ny, 6);
        cands.push(
          { cx: pt.x + pt.nx * off0, cy: pt.y + pt.ny * off0, segIdx: -1 },
          { cx: pt.x - pt.nx * off0, cy: pt.y - pt.ny * off0, segIdx: -1 },
          { cx: pt.x + pt.nx * off1, cy: pt.y + pt.ny * off1, segIdx: -1 },
          { cx: pt.x - pt.nx * off1, cy: pt.y - pt.ny * off1, segIdx: -1 }
        );
      }
      const totalLen = polylineLength(e.route);
      for (const dist of [24, 34, 48].filter(d => d <= Math.max(24, totalLen * 0.85))) {
        const pt = pointAtArcDist(e.route, Math.min(dist, totalLen * 0.5 || dist));
        const off0 = perpOffsetFor(pt.nx, pt.ny, 0);
        cands.push(
          { cx: pt.x + pt.nx * off0, cy: pt.y + pt.ny * off0, segIdx: pt.segIdx },
          { cx: pt.x - pt.nx * off0, cy: pt.y - pt.ny * off0, segIdx: pt.segIdx }
        );
      }
      return cands;
    };

    const pickBest = (candidates, originPos, fallback) => {
      let best = null;
      let bestScore = Infinity;
      for (let idx = 0; idx < candidates.length; idx++) {
        const c = candidates[idx];
        const box = makeBox(c.cx, c.cy);
        const hard = hitsHard(box) ? 1000 : 0;
        const wireHits = countRouteHits(box, e.id, c.segIdx ?? -1, 2);
        const disp = originPos ? Math.hypot(c.cx - originPos[0], c.cy - originPos[1]) * 0.04 : idx * 0.05;
        const score = hard + wireHits * 50 + disp;
        if (score < bestScore) {
          bestScore = score;
          best = c;
          if (hard === 0 && wireHits === 0 && disp < 1.2) break;
        }
      }
      return best || fallback;
    };

    if (detached && hasRoute) {
      const cands = buildRouteAnchoredCandidates();
      const chosen = pickBest(cands, null, cands[0]);
      if (chosen) e.labelPos = [round1(chosen.cx), round1(chosen.cy)];
    }
    if (!Array.isArray(e.labelPos) || e.labelPos.length !== 2) continue;

    const curBox = makeBox(e.labelPos[0], e.labelPos[1]);
    const curHard = hitsHard(curBox);
    const otherWireHits = countOtherWireHits(curBox, e.id, 1.5);

    if (curHard || otherWireHits > 0) {
      const [cx0, cy0] = e.labelPos;
      const candidates = [];
      for (const dy of [dims.h * 0.65 + 5, dims.h + 6, dims.h * 1.6 + 10]) {
        const dx = dims.w * 0.55 + 6;
        candidates.push(
          { cx: cx0, cy: cy0 - dy, segIdx: -1 },
          { cx: cx0, cy: cy0 + dy, segIdx: -1 },
          { cx: cx0 + dx, cy: cy0, segIdx: -1 },
          { cx: cx0 - dx, cy: cy0, segIdx: -1 },
          { cx: cx0 + dx * 0.6, cy: cy0 - dy, segIdx: -1 },
          { cx: cx0 - dx * 0.6, cy: cy0 - dy, segIdx: -1 },
          { cx: cx0 + dx * 0.6, cy: cy0 + dy, segIdx: -1 },
          { cx: cx0 - dx * 0.6, cy: cy0 + dy, segIdx: -1 }
        );
      }
      if (hasRoute) {
        candidates.push(...buildRouteAnchoredCandidates());
      }
      const chosen = pickBest(candidates, [cx0, cy0], null);
      if (chosen) {
        const chBox = makeBox(chosen.cx, chosen.cy);
        const chOtherHits = countOtherWireHits(chBox, e.id, 1.5);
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

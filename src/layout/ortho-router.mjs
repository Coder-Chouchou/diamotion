// Multi-link orthogonal obstacle-avoiding router shared by `grid` and `elk` engines.
// ZERO node:* imports, ZERO elkjs / @viz-js/viz, ZERO DOM globals.
import { clamp, isFinNum, parseEndpoint, round1 } from '../core/model.mjs';
import {
  boxesOverlap,
  routeHitsObstacles,
  segHitsBox,
  shapePortPoint,
  shapeRayPoint,
} from '../core/geometry.mjs';
import { dedupeRoute, estimateEdgeLabelSize } from './bounds.mjs';
import {
  portPointAtCoord,
  pushRouteToPlacedWires,
  routeOrthogonalCorridorFallback,
  routeWireConflicts,
  simplifyOrthogonalDoglegs,
  trySharedSightlineStraight,
  usableFaceSpan,
} from './ortho-channel.mjs';

export {
  usableFaceSpan,
  portPointAtCoord,
  pushRouteToPlacedWires,
  trySharedSightlineStraight,
  simplifyOrthogonalDoglegs,
  routeOrthogonalCorridorFallback,
};

/**
 * Compute a direct 2-point straight segment between two positioned nodes/groups
 * using exact specified endpoint ports (unclamped so `:0` and `:1` hit corners)
 * or perimeter ray intersections when a side is omitted.
 */
export function resolveStraightLinkRoute(e, byId) {
  if (!e || e.type !== 'link' || e.from == null || e.to == null) return null;
  const A = parseEndpoint(e.from);
  const B = parseEndpoint(e.to);
  const ea = byId.get(A.id);
  const eb = byId.get(B.id);
  if (!ea || !eb || ea.type === 'wave' || eb.type === 'wave') return null;
  if (!isFinNum(ea.x) || !isFinNum(ea.y) || !isFinNum(eb.x) || !isFinNum(eb.y)) return null;
  const ba = { x: ea.x, y: ea.y, w: ea.w, h: ea.h };
  const bb = { x: eb.x, y: eb.y, w: eb.w, h: eb.h };
  const optA = ea.orient ? { orient: ea.orient } : undefined;
  const optB = eb.orient ? { orient: eb.orient } : undefined;
  const tbCenter = [bb.x + bb.w / 2, bb.y + bb.h / 2];
  const taCenter = [ba.x + ba.w / 2, ba.y + ba.h / 2];
  const targetA = B.side ? shapePortPoint(bb, B.side, B.at, eb.shape, optB) : tbCenter;
  const pa = A.side
    ? shapePortPoint(ba, A.side, A.at, ea.shape, optA)
    : shapeRayPoint(ba, targetA, ea.shape, optA);
  const pb = B.side
    ? shapePortPoint(bb, B.side, B.at, eb.shape, optB)
    : shapeRayPoint(bb, A.side ? pa : taCenter, eb.shape, optB);
  return dedupeRoute([pa, pb]);
}

/**
 * Orthogonal obstacle-avoiding router for `constraint: false` lateral links, grid links, and repaired ELK edges.
 */
export function routeUnconstrainedLinks(freeLinks, byId, nodeBoxes, baseFontSize, opts = {}) {
  if (!freeLinks.length) return new Map();

  const placedWireSegs = Array.isArray(opts.initialWireSegs) ? [...opts.initialWireSegs] : [];
  const usedSideCoords = opts.usedSideCoords instanceof Map ? opts.usedSideCoords : new Map();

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
      const isAdjGridRow = Number.isInteger(sb.row) && Number.isInteger(tb.row) && Math.abs(sb.row - tb.row) === 1 && vSep >= 20;
      if (isAdjGridRow || (vSep > 4 && vSep >= hSep)) {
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
    } else if (item.src !== item.tgt) {
      const xOv = Math.min(sb.x + sb.w, tb.x + tb.w) - Math.max(sb.x, tb.x);
      const yOv = Math.min(sb.y + sb.h, tb.y + tb.h) - Math.max(sb.y, tb.y);
      if (xOv >= 16 && sSide === 'bottom' && tSide === 'top' && sb.y >= tb.y + tb.h + 6) {
        sSide = 'top';
        tSide = 'bottom';
      } else if (xOv >= 16 && sSide === 'top' && tSide === 'bottom' && tb.y >= sb.y + sb.h + 6) {
        sSide = 'bottom';
        tSide = 'top';
      } else if (yOv >= 16 && sSide === 'right' && tSide === 'left' && sb.x >= tb.x + tb.w + 6) {
        sSide = 'left';
        tSide = 'right';
      } else if (yOv >= 16 && sSide === 'left' && tSide === 'right' && tb.x >= sb.x + sb.w + 6) {
        sSide = 'right';
        tSide = 'left';
      }
    }
    return { item, fSpec, tSpec, sb, tb, sSide, tSide };
  });

  // Spread port fractions deterministically (sorted along perpendicular peer coordinate)
  const sideBuckets = new Map();
  const sideCountMap = new Map();
  const incSideCount = (id, side) => {
    const k = `${id}:${side}`;
    sideCountMap.set(k, (sideCountMap.get(k) || 0) + 1);
  };
  const pushBucket = (id, side, ref) => {
    const key = `${id}:${side}`;
    if (!sideBuckets.has(key)) sideBuckets.set(key, []);
    sideBuckets.get(key).push(ref);
  };
  resolvedEnds.forEach((r, orderIdx) => {
    r._orderIdx = orderIdx;
    incSideCount(r.item.src, r.sSide);
    incSideCount(r.item.tgt, r.tSide);
    if (!isFinNum(r.fSpec.at)) pushBucket(r.item.src, r.sSide, { r, which: 's' });
    if (!isFinNum(r.tSpec.at)) pushBucket(r.item.tgt, r.tSide, { r, which: 't' });
  });
  for (const [key, list] of sideBuckets.entries()) {
    const [nodeId, side] = key.split(':');
    const isHorizSide = side === 'top' || side === 'bottom';
    const nb = byId.get(nodeId);
    const sideLen = nb ? (isHorizSide ? nb.w : nb.h) : 100;
    list.sort((a, b) => {
      const peerA = a.which === 's' ? a.r.tb : a.r.sb;
      const peerB = b.which === 's' ? b.r.tb : b.r.sb;
      const ca = isHorizSide ? (peerA.x + peerA.w / 2) : (peerA.y + peerA.h / 2);
      const cb = isHorizSide ? (peerB.x + peerB.w / 2) : (peerB.y + peerB.h / 2);
      if (Math.abs(ca - cb) > 1) return ca - cb;
      return a.r._orderIdx - b.r._orderIdx;
    });
    const n = list.length;
    const edgeMargin = clamp(18 / Math.max(40, sideLen), 0.05, 0.20);
    list.forEach((entry, idx) => {
      const frac = n === 1 ? 0.5 : n === 2 ? (idx === 0 ? 0.30 : 0.70) : edgeMargin + ((1 - 2 * edgeMargin) * idx) / (n - 1);
      if (entry.which === 's') entry.r.sAt = frac;
      else entry.r.tAt = frac;
    });
  }

  // Separate any parallel / antiparallel multi-edges sharing identical explicit `:at` on the same `(nodeId:side)`
  const allBySide = new Map();
  for (const r of resolvedEnds) {
    const sAt = isFinNum(r.fSpec.at) ? r.fSpec.at : (r.sAt ?? 0.5);
    const tAt = isFinNum(r.tSpec.at) ? r.tSpec.at : (r.tAt ?? 0.5);
    r._effSAt = sAt;
    r._effTAt = tAt;
    const ks = `${r.item.src}:${r.sSide}`;
    const kt = `${r.item.tgt}:${r.tSide}`;
    if (!allBySide.has(ks)) allBySide.set(ks, []);
    if (!allBySide.has(kt)) allBySide.set(kt, []);
    allBySide.get(ks).push({ r, which: 's' });
    allBySide.get(kt).push({ r, which: 't' });
  }
  for (const [key, list] of allBySide.entries()) {
    if (list.length < 2) continue;
    const [nodeId, side] = key.split(':');
    const nb = byId.get(nodeId);
    const sideLen = nb ? ((side === 'top' || side === 'bottom') ? nb.w : nb.h) : 100;
    const minSep = clamp(16 / Math.max(40, sideLen), 0.02, 0.28);
    const fBound = clamp(14 / Math.max(40, sideLen), 0.03, 0.16);
    list.sort((a, b) => {
      const fa = a.which === 's' ? a.r._effSAt : a.r._effTAt;
      const fb = b.which === 's' ? b.r._effSAt : b.r._effTAt;
      if (Math.abs(fa - fb) > 1e-3) return fa - fb;
      return a.r._orderIdx - b.r._orderIdx;
    });
    for (let i = 0; i < list.length - 1; i++) {
      const curAt = list[i].which === 's' ? list[i].r._effSAt : list[i].r._effTAt;
      const nxtAt = list[i + 1].which === 's' ? list[i + 1].r._effSAt : list[i + 1].r._effTAt;
      if (Math.abs(nxtAt - curAt) < minSep) {
        const lo = clamp(curAt - minSep, fBound, 1 - fBound);
        const hi = clamp(lo + minSep * 2, fBound, 1 - fBound);
        if (list[i].which === 's') list[i].r._effSAt = lo; else list[i].r._effTAt = lo;
        if (list[i + 1].which === 's') list[i + 1].r._effSAt = hi; else list[i + 1].r._effTAt = hi;
      }
    }
  }

  const plannedSideCoords = new Map();
  const addPlanned = (id, side, coord, linkId) => {
    const k = `${id}:${side}`;
    if (!plannedSideCoords.has(k)) plannedSideCoords.set(k, []);
    plannedSideCoords.get(k).push({ coord, linkId });
  };
  for (const r of resolvedEnds) {
    const sAt = r._effSAt;
    const tAt = r._effTAt;
    const sC = (r.sSide === 'top' || r.sSide === 'bottom') ? r.sb.x + r.sb.w * sAt : r.sb.y + r.sb.h * sAt;
    const tC = (r.tSide === 'top' || r.tSide === 'bottom') ? r.tb.x + r.tb.w * tAt : r.tb.y + r.tb.h * tAt;
    addPlanned(r.item.src, r.sSide, sC, r.item.el.id);
    addPlanned(r.item.tgt, r.tSide, tC, r.item.el.id);
    const spanDist = Math.abs((r.sb.x + r.sb.w / 2) - (r.tb.x + r.tb.w / 2)) +
      Math.abs((r.sb.y + r.sb.h / 2) - (r.tb.y + r.tb.h / 2));
    r._spanDist = spanDist;
  }

  const orderedEnds = [...resolvedEnds].sort((a, b) => {
    if (Math.abs(a._spanDist - b._spanDist) > 12) return a._spanDist - b._spanDist;
    return a._orderIdx - b._orderIdx;
  });

  let allMaxY = -Infinity;
  for (const ob of nodeBoxes) {
    allMaxY = Math.max(allMaxY, ob.y + ob.h);
  }

  const results = new Map();
  let channelLane = 0;

  for (const r of orderedEnds) {
    const { item, fSpec, tSpec, sb, tb, sSide, tSide } = r;
    const isStraight = item.el.routing === 'straight';
    let cleanRoute = null;
    if (isStraight) {
      cleanRoute = resolveStraightLinkRoute(item.el, byId);
    }
    if (!cleanRoute) {
    const sAt = r._effSAt;
    const tAt = r._effTAt;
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
    const stagger = ((channelLane % 5) - 2) * 16;
    channelLane++;

    const candClear = cand => (
      !routeHitsObstacles(cand, nodeBoxes, ignoreIds) &&
      !routeHitsObstacles(cand, [sb, tb], new Set(), -2)
    );
    const candWireClean = cand => {
      const wp = routeWireConflicts(cand, placedWireSegs, item.src, item.tgt);
      return wp.overlapCount === 0 && wp.siblingCrossCount === 0 && wp.frameClashCount === 0;
    };

    let route = trySharedSightlineStraight({
      sb,
      sSide,
      sAt,
      hasExplicitSAt: isFinNum(fSpec.at),
      sSideCount: sideCountMap.get(`${item.src}:${sSide}`) || 1,
      tb,
      tSide,
      tAt,
      hasExplicitTAt: isFinNum(tSpec.at),
      tSideCount: sideCountMap.get(`${item.tgt}:${tSide}`) || 1,
      srcId: item.src,
      tgtId: item.tgt,
      linkId: item.el.id,
      nodeBoxes,
      ignoreIds,
      usedSideCoords,
      plannedSideCoords,
      placedWireSegs,
    });

    if (!route && isHorizPair && sSide !== tSide) {
      if (Math.abs(p0[1] - p1[1]) <= 2 && candClear([p0, p1]) && candWireClean([p0, p1])) {
        route = [p0, p1];
      } else {
        const midX = (p0[0] + p1[0]) / 2;
        const xLo = Math.min(p0[0], p1[0]) + 11;
        const xHi = Math.max(p0[0], p1[0]) - 14;
        const isLongCrossSpan = Math.abs(p1[0] - p0[0]) > 220;
        const spanLanes = [];
        for (let x = xLo; x <= xHi; x += 11) spanLanes.push(round1(x));
        const xCands = isLongCrossSpan
          ? [...spanLanes, midX, midX + stagger, midX - stagger]
          : [midX, midX + stagger, midX - stagger, midX + 24, midX - 24, ...spanLanes];
        for (const cx of xCands) {
          const cand = [p0, [cx, p0[1]], [cx, p1[1]], p1];
          if (candClear(cand) && candWireClean(cand)) {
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
          if (candClear(candTop) && candWireClean(candTop)) route = candTop;
          else if (candClear(candBot) && candWireClean(candBot)) route = candBot;
        }
      }
    } else if (!route && isVertPair && sSide !== tSide) {
      if (Math.abs(p0[0] - p1[0]) <= 2 && candClear([p0, p1]) && candWireClean([p0, p1])) {
        route = [p0, p1];
      } else {
        const topEdge = Math.min(p0[1], p1[1]);
        const botEdge = Math.max(p0[1], p1[1]);
        const baseMidY = (topEdge + botEdge) / 2;
        const maxShift = Math.max(0, (botEdge - topEdge) * 0.42);
        const clampedStagger = Math.max(-maxShift, Math.min(maxShift, stagger));
        const dyCands = [0, clampedStagger, -clampedStagger];
        for (let step = 11; step <= maxShift; step += 11) {
          dyCands.push(step, -step);
        }
        dyCands.push(maxShift, -maxShift);
        for (const dy of dyCands) {
          const my = round1(baseMidY + dy);
          if (my <= topEdge + 10 || my >= botEdge - 10) continue;
          const cand = [p0, [p0[0], my], [p1[0], my], p1];
          if (candClear(cand) && candWireClean(cand)) {
            route = cand;
            break;
          }
        }

        if (!route && (!isFinNum(fSpec.at) || sAt >= 0.45)) {
          const ySpanLo = Math.min(sb.y + sb.h, tb.y + tb.h);
          const ySpanHi = Math.max(sb.y, tb.y);
          const xSpanLo = Math.min(sb.x, tb.x) - 4;
          const xSpanHi = Math.max(sb.x + sb.w, tb.x + tb.w) + 4;
          const blockers = nodeBoxes.filter(ob => (
            (!ob.id || !ignoreIds.has(ob.id)) &&
            ob.x + ob.w > xSpanLo &&
            ob.x < xSpanHi &&
            ob.y + ob.h > ySpanLo + 2 &&
            ob.y < ySpanHi - 2
          ));
          if (blockers.length > 0) {
            const [, sHi] = usableFaceSpan(sb, sSide);
            const maxBlkRight = Math.max(...blockers.map(b => b.x + b.w));
            if (sHi >= maxBlkRight + 10) {
              const xCorr = round1(clamp(Math.max(p0[0], maxBlkRight + 14), maxBlkRight + 10, sHi));
              const sKey = `${item.src}:${sSide}`;
              const usedS = usedSideCoords.get(sKey) || [];
              if (!usedS.some(u => Math.abs(u - xCorr) < 14)) {
                const p0Corr = portPointAtCoord(sb, sSide, xCorr);
                const lastBlk = sSide === 'bottom'
                  ? blockers.reduce((a, b) => (a.y + a.h > b.y + b.h ? a : b))
                  : blockers.reduce((a, b) => (a.y < b.y ? a : b));
                const midY = sSide === 'bottom'
                  ? round1((lastBlk.y + lastBlk.h + tb.y) / 2)
                  : round1((lastBlk.y + (tb.y + tb.h)) / 2);
                const candOverhang = [p0Corr, [xCorr, midY], [p1[0], midY], p1];
                if (candClear(candOverhang) && candWireClean(candOverhang)) {
                  route = candOverhang;
                  if (!usedSideCoords.has(sKey)) usedSideCoords.set(sKey, []);
                  usedSideCoords.get(sKey).push(xCorr);
                }
              }
            }
          }
        }
      }
    } else if (!route && isVertPair && sSide === tSide) {
      const dir = sSide === 'top' ? -1 : 1;
      const baseRail = sSide === 'top' ? Math.min(p0[1], p1[1]) - 26 : Math.max(p0[1], p1[1]) + 26;
      for (let k = 0; k < 6; k++) {
        const railY = baseRail + dir * k * 20;
        const cand = [p0, [p0[0], railY], [p1[0], railY], p1];
        if (candClear(cand) && candWireClean(cand)) {
          route = cand;
          break;
        }
      }
    } else if (!route && isHorizPair && sSide === tSide) {
      const dir = sSide === 'left' ? -1 : 1;
      const baseRail = sSide === 'left' ? Math.min(p0[0], p1[0]) - 26 : Math.max(p0[0], p1[0]) + 26;
      for (let k = 0; k < 6; k++) {
        const railX = baseRail + dir * k * 20;
        const cand = [p0, [railX, p0[1]], [railX, p1[1]], p1];
        if (candClear(cand) && candWireClean(cand)) {
          route = cand;
          break;
        }
      }
    } else if (!route) {
      const elbow1 = sSide === 'left' || sSide === 'right' ? [p1[0], p0[1]] : [p0[0], p1[1]];
      const cand1 = [p0, elbow1, p1];
      if (candClear(cand1) && candWireClean(cand1)) {
        route = cand1;
      } else {
        const stubDist = 22 + (channelLane % 4) * 12;
        const sx = sSide === 'right' ? p0[0] + stubDist : sSide === 'left' ? p0[0] - stubDist : p0[0];
        const sy = sSide === 'bottom' ? p0[1] + stubDist : sSide === 'top' ? p0[1] - stubDist : p0[1];
        const tx = tSide === 'right' ? p1[0] + stubDist : tSide === 'left' ? p1[0] - stubDist : p1[0];
        const ty = tSide === 'bottom' ? p1[1] + stubDist : tSide === 'top' ? p1[1] - stubDist : p1[1];
        const cand2 = [p0, [sx, sy], [tx, sy], [tx, ty], p1];
        const cand3 = [p0, [sx, sy], [sx, ty], [tx, ty], p1];
        if (candClear(cand2) && candWireClean(cand2)) {
          route = cand2;
        } else if (candClear(cand3) && candWireClean(cand3)) {
          route = cand3;
        }
      }
    }

    if (!route || !candClear(route)) {
      const aStarRoute = routeOrthogonalCorridorFallback(
        p0,
        sSide,
        p1,
        tSide,
        sb,
        tb,
        nodeBoxes,
        ignoreIds,
        channelLane,
        placedWireSegs,
        item.src,
        item.tgt
      );
      if (aStarRoute && aStarRoute.length >= 2) {
        route = aStarRoute;
      } else if (!route) {
        const railY = allMaxY + 26 + channelLane * 14;
        route = [p0, [p0[0], railY], [p1[0], railY], p1];
      }
    }

    const doglegCleaned = simplifyOrthogonalDoglegs(
      route,
      nodeBoxes,
      ignoreIds,
      sb,
      tb,
      placedWireSegs,
      item.src,
      item.tgt
    );
    cleanRoute = dedupeRoute(doglegCleaned);
    }
    if (item.el.style !== 'guide') {
      pushRouteToPlacedWires(cleanRoute, item.el.id, item.src, item.tgt, placedWireSegs);
    }

    const recStart = (sSide === 'top' || sSide === 'bottom') ? cleanRoute[0][0] : cleanRoute[0][1];
    const recEnd = (tSide === 'top' || tSide === 'bottom')
      ? cleanRoute[cleanRoute.length - 1][0]
      : cleanRoute[cleanRoute.length - 1][1];
    const sKeyFinal = `${item.src}:${sSide}`;
    const tKeyFinal = `${item.tgt}:${tSide}`;
    if (!usedSideCoords.has(sKeyFinal)) usedSideCoords.set(sKeyFinal, []);
    if (!usedSideCoords.get(sKeyFinal).some(u => Math.abs(u - recStart) < 1)) {
      usedSideCoords.get(sKeyFinal).push(recStart);
    }
    if (!usedSideCoords.has(tKeyFinal)) usedSideCoords.set(tKeyFinal, []);
    if (!usedSideCoords.get(tKeyFinal).some(u => Math.abs(u - recEnd) < 1)) {
      usedSideCoords.get(tKeyFinal).push(recEnd);
    }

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
        const xOff = dims.w * 0.5 + Math.max(10, lSize * 0.6);
        let chosenY = my;
        if (bestLen >= 80) {
          for (const t of [0.5, 0.20, 0.80, 0.15, 0.85]) {
            const cy = a[1] + (b[1] - a[1]) * t;
            const lBox = { x: mx + 6, y: cy - dims.h / 2, w: dims.w + 8, h: dims.h };
            const nearOtherWire = placedWireSegs.some(
              s => s.linkId !== item.el.id && segHitsBox(s.ax, s.ay, s.bx, s.by, lBox, 16)
            );
            const nearNode = nodeBoxes.some(nb => boxesOverlap(lBox, nb, 6));
            if (!nearOtherWire && !nearNode) {
              chosenY = cy;
              break;
            }
          }
        }
        labelPos = [round1(mx + xOff), round1(chosenY)];
      }
    }
    results.set(item.el.id, { route: cleanRoute, labelPos });
  }
  return results;
}

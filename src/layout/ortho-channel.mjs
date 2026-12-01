// Low-level orthogonal channel primitives: face spans, port locking, wire-crossing penalties,
// shared-sightline 0-bend snaps, dogleg removal, and Hanan-grid Dijkstra corridor routing.
// ZERO node:* imports, ZERO elkjs / @viz-js/viz, ZERO DOM globals.
import { clamp, round1 } from '../core/model.mjs';
import {
  muxPoints,
  routeHitsObstacles,
  segHitsBox,
  shapePortPoint,
} from '../core/geometry.mjs';
import { dedupeRoute } from './bounds.mjs';

/**
 * Compute usable coordinate interval `[lo, hi]` along a node's side (`x` for top/bottom, `y` for left/right)
 * so snapped ports stay off rounded corners and tapered vertices.
 */
export function usableFaceSpan(box, side) {
  const sh = box.shape || 'box';
  const isHorizSide = side === 'top' || side === 'bottom';
  const base = isHorizSide ? box.x : box.y;
  const span = isHorizSide ? box.w : box.h;
  if (span <= 4) return [base + span / 2, base + span / 2];
  let inset;
  if (sh === 'diamond' || sh === 'dot') {
    inset = span * 0.24;
  } else if (sh === 'circle' || sh === 'xor') {
    inset = span * 0.16;
  } else if (sh === 'pill') {
    inset = isHorizSide ? Math.min(span * 0.3, (box.h || 40) * 0.52) : span * 0.22;
  } else if (sh === 'hexagon' || sh === 'mux') {
    inset = span * 0.20;
  } else {
    inset = Math.min(20, Math.max(8, span * 0.12));
  }
  return [round1(base + inset), round1(base + span - inset)];
}

function isPointedApex(box, side) {
  if (!box) return false;
  const sh = box.shape || 'box';
  if (sh === 'diamond') return true;
  if (sh === 'hexagon') {
    const isVertHex = box.orient === 'up' || box.orient === 'down';
    return isVertHex ? (side === 'top' || side === 'bottom') : (side === 'left' || side === 'right');
  }
  return false;
}

/**
 * Resolve exact perimeter port point on `(box, side)` locked to perpendicular coordinate `coord`
 * (`x = coord` for `top`/`bottom`, `y = coord` for `left`/`right`), preserving 0.0px collinearity
 * even on sloped shapes (`mux`, `diamond`, `hexagon`, `circle`, `xor`).
 */
export function portPointAtCoord(box, side, coord) {
  const sh = box.shape || 'box';
  const opts = box.orient ? { orient: box.orient, clamp: true } : { clamp: true };
  if (side === 'left' || side === 'right') {
    const yMargin = Math.min(18, (box.h || 1) * 0.08);
    const yc = round1(clamp(coord, box.y + yMargin, box.y + box.h - yMargin));
    if (sh === 'mux') {
      const v = muxPoints(box, opts);
      const [a, b] = side === 'right' ? [v[1], v[2]] : [v[0], v[3]];
      const minY = Math.min(a[1], b[1]);
      const maxY = Math.max(a[1], b[1]);
      const yClamped = round1(clamp(yc, minY + 1, maxY - 1));
      const u = Math.abs(b[1] - a[1]) > 1e-6 ? (yClamped - a[1]) / (b[1] - a[1]) : 0.5;
      const xc = a[0] + (b[0] - a[0]) * clamp(u, 0, 1);
      return [round1(xc), yClamped];
    }
    const fLim = yMargin / (box.h || 1);
    const frac = clamp((yc - box.y) / (box.h || 1), fLim, 1 - fLim);
    const raw = shapePortPoint(box, side, frac, sh, opts);
    return [round1(raw[0]), yc];
  }
  const xMargin = Math.min(18, (box.w || 1) * 0.08);
  const xc = round1(clamp(coord, box.x + xMargin, box.x + box.w - xMargin));
  if (sh === 'mux') {
    const v = muxPoints(box, opts);
    const [a, b] = side === 'bottom' ? [v[3], v[2]] : [v[0], v[1]];
    const minX = Math.min(a[0], b[0]);
    const maxX = Math.max(a[0], b[0]);
    const xClamped = round1(clamp(xc, minX + 1, maxX - 1));
    const u = Math.abs(b[0] - a[0]) > 1e-6 ? (xClamped - a[0]) / (b[0] - a[0]) : 0.5;
    const yc = a[1] + (b[1] - a[1]) * clamp(u, 0, 1);
    return [xClamped, round1(yc)];
  }
  const fLim = xMargin / (box.w || 1);
  const frac = clamp((xc - box.x) / (box.w || 1), fLim, 1 - fLim);
  const raw = shapePortPoint(box, side, frac, sh, opts);
  return [xc, round1(raw[1])];
}

export function orthoSegWirePenalty(ax, ay, bx, by, placedWireSegs, ownSrc = null, ownTgt = null) {
  if (!placedWireSegs || !placedWireSegs.length) {
    return { crossCount: 0, siblingCrossCount: 0, overlapCount: 0, frameClashCount: 0, cost: 0 };
  }
  const len = Math.hypot(bx - ax, by - ay);
  if (len <= 1) {
    return { crossCount: 0, siblingCrossCount: 0, overlapCount: 0, frameClashCount: 0, cost: 0 };
  }
  const aHoriz = Math.abs(ay - by) <= 0.6;
  const aVert = Math.abs(ax - bx) <= 0.6;
  let crossCount = 0;
  let siblingCrossCount = 0;
  let overlapCount = 0;
  let frameClashCount = 0;

  for (const s of placedWireSegs) {
    const sHoriz = Math.abs(s.ay - s.by) <= 0.6;
    const sVert = Math.abs(s.ax - s.bx) <= 0.6;
    if (s.isFrame) {
      if (aHoriz && sHoriz) {
        const perp = Math.abs(ay - s.ay);
        const ov = Math.min(Math.max(ax, bx), Math.max(s.ax, s.bx)) - Math.max(Math.min(ax, bx), Math.min(s.ax, s.bx));
        if (perp < 6.5 && ov > 12) frameClashCount++;
      } else if (aVert && sVert) {
        const perp = Math.abs(ax - s.ax);
        const ov = Math.min(Math.max(ay, by), Math.max(s.ay, s.by)) - Math.max(Math.min(ay, by), Math.min(s.ay, s.by));
        if (perp < 6.5 && ov > 12) frameClashCount++;
      }
      continue;
    }
    const sharesEndpoint =
      (Math.hypot(ax - s.ax, ay - s.ay) <= 1.5) ||
      (Math.hypot(ax - s.bx, ay - s.by) <= 1.5) ||
      (Math.hypot(bx - s.ax, by - s.ay) <= 1.5) ||
      (Math.hypot(bx - s.bx, by - s.by) <= 1.5);
    const isSibling = Boolean(
      (ownSrc && (s.src === ownSrc || s.tgt === ownSrc)) ||
      (ownTgt && (s.src === ownTgt || s.tgt === ownTgt))
    );

    if (aHoriz && sHoriz) {
      const perp = Math.abs(ay - s.ay);
      const ov = Math.min(Math.max(ax, bx), Math.max(s.ax, s.bx)) - Math.max(Math.min(ax, bx), Math.min(s.ax, s.bx));
      if (perp < 10.5 && ov > 10) overlapCount++;
    } else if (aVert && sVert) {
      const perp = Math.abs(ax - s.ax);
      const ov = Math.min(Math.max(ay, by), Math.max(s.ay, s.by)) - Math.max(Math.min(ay, by), Math.min(s.ay, s.by));
      if (perp < 10.5 && ov > 10) overlapCount++;
    } else if (!sharesEndpoint && ((aHoriz && sVert) || (aVert && sHoriz))) {
      const hx0 = aHoriz ? Math.min(ax, bx) : Math.min(s.ax, s.bx);
      const hx1 = aHoriz ? Math.max(ax, bx) : Math.max(s.ax, s.bx);
      const hy = aHoriz ? ay : s.ay;
      const vx = aHoriz ? s.ax : ax;
      const vy0 = aHoriz ? Math.min(s.ay, s.by) : Math.min(ay, by);
      const vy1 = aHoriz ? Math.max(s.ay, s.by) : Math.max(ay, by);
      if (vx >= hx0 - 0.5 && vx <= hx1 + 0.5 && hy >= vy0 - 0.5 && hy <= vy1 + 0.5) {
        crossCount++;
        if (isSibling) siblingCrossCount++;
      }
    }
  }

  const cost = crossCount * 260 + siblingCrossCount * 380 + overlapCount * 1200 + frameClashCount * 220;
  return { crossCount, siblingCrossCount, overlapCount, frameClashCount, cost };
}

export function routeWireConflicts(pts, placedWireSegs, ownSrc = null, ownTgt = null) {
  let crossCount = 0;
  let siblingCrossCount = 0;
  let overlapCount = 0;
  let frameClashCount = 0;
  let cost = 0;
  if (!Array.isArray(pts) || pts.length < 2 || !placedWireSegs || !placedWireSegs.length) {
    return { crossCount, siblingCrossCount, overlapCount, frameClashCount, cost };
  }
  for (let i = 0; i < pts.length - 1; i++) {
    const p = orthoSegWirePenalty(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], placedWireSegs, ownSrc, ownTgt);
    crossCount += p.crossCount;
    siblingCrossCount += p.siblingCrossCount;
    overlapCount += p.overlapCount;
    frameClashCount += p.frameClashCount || 0;
    cost += p.cost;
  }
  return { crossCount, siblingCrossCount, overlapCount, frameClashCount, cost };
}

export function pushRouteToPlacedWires(pts, linkId, src, tgt, placedWireSegs) {
  if (!Array.isArray(pts) || pts.length < 2 || !placedWireSegs) return;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[i + 1];
    if (Math.hypot(bx - ax, by - ay) > 1) {
      placedWireSegs.push({ ax, ay, bx, by, linkId, src, tgt });
    }
  }
}

/**
 * Draw.io-style Shared-Sightline Port Snap:
 * When two connected nodes strictly face each other (`bottom↔top` or `right↔left`), share a usable
 * projected overlap interval `[ovLo, ovHi]`, and have an unobstructed straight channel without sibling
 * port conflict, align both ports onto the same `x` or `y` to produce a 0-bend straight line.
 */
export function trySharedSightlineStraight({
  sb,
  sSide,
  sAt = 0.5,
  hasExplicitSAt = false,
  sSideCount = 1,
  tb,
  tSide,
  tAt = 0.5,
  hasExplicitTAt = false,
  tSideCount = 1,
  srcId,
  tgtId,
  linkId = null,
  nodeBoxes = [],
  ignoreIds = new Set(),
  usedSideCoords = new Map(),
  plannedSideCoords = new Map(),
  placedWireSegs = [],
}) {
  if (!sb || !tb || !sSide || !tSide) return null;
  const facingDown = sSide === 'bottom' && tSide === 'top' && tb.y >= sb.y + sb.h + 2;
  const facingUp = sSide === 'top' && tSide === 'bottom' && sb.y >= tb.y + tb.h + 2;
  const facingRight = sSide === 'right' && tSide === 'left' && tb.x >= sb.x + sb.w + 2;
  const facingLeft = sSide === 'left' && tSide === 'right' && sb.x >= tb.x + tb.w + 2;
  if (!facingDown && !facingUp && !facingRight && !facingLeft) return null;

  if ((hasExplicitSAt && (sAt <= 0.03 || sAt >= 0.97)) || (hasExplicitTAt && (tAt <= 0.03 || tAt >= 0.97))) {
    return null;
  }

  const isVert = facingDown || facingUp;
  const [sLo, sHi] = usableFaceSpan(sb, sSide);
  const [tLo, tHi] = usableFaceSpan(tb, tSide);
  let ovLo = Math.max(sLo, tLo);
  let ovHi = Math.min(sHi, tHi);
  if (ovHi < ovLo - 0.5) return null;
  if (ovHi < ovLo) {
    const mid = (ovLo + ovHi) / 2;
    ovLo = mid;
    ovHi = mid;
  }

  const sCoord = isVert ? sb.x + sb.w * sAt : sb.y + sb.h * sAt;
  const tCoord = isVert ? tb.x + tb.w * tAt : tb.y + tb.h * tAt;
  const sApex = isVert ? sb.x + sb.w / 2 : sb.y + sb.h / 2;
  const tApex = isVert ? tb.x + tb.w / 2 : tb.y + tb.h / 2;
  const midDesired = (sCoord + tCoord) / 2;
  const ovMid = (ovLo + ovHi) / 2;

  const rawCands = [];
  if (isPointedApex(tb, tSide) && tSideCount === 1 && (!hasExplicitTAt || Math.abs(tAt - 0.5) < 0.08)) {
    rawCands.push(tApex);
  }
  if (isPointedApex(sb, sSide) && sSideCount === 1 && (!hasExplicitSAt || Math.abs(sAt - 0.5) < 0.08)) {
    rawCands.push(sApex);
  }
  if (tSideCount === 1 && sSideCount > 1) {
    rawCands.push(tCoord, midDesired, sCoord, ovMid);
  } else if (sSideCount === 1 && tSideCount > 1) {
    rawCands.push(sCoord, midDesired, tCoord, ovMid);
  } else if (sSideCount > 1 && tSideCount > 1) {
    rawCands.push(tCoord, sCoord, midDesired, ovMid);
  } else {
    rawCands.push(midDesired, tCoord, sCoord, ovMid);
  }
  for (const f of [0.5, 0.35, 0.65, 0.2, 0.8]) {
    rawCands.push(ovLo + (ovHi - ovLo) * f);
  }

  const sKey = `${srcId}:${sSide}`;
  const tKey = `${tgtId}:${tSide}`;
  const usedS = usedSideCoords.get(sKey) || [];
  const usedT = usedSideCoords.get(tKey) || [];
  const plannedS = (plannedSideCoords.get(sKey) || []).filter(p => p.linkId !== linkId);
  const plannedT = (plannedSideCoords.get(tKey) || []).filter(p => p.linkId !== linkId);

  const seen = new Set();
  for (const raw of rawCands) {
    if (raw < ovLo - 1.5 || raw > ovHi + 1.5) continue;
    const coord = round1(clamp(raw, ovLo, ovHi));
    if (seen.has(coord)) continue;
    seen.add(coord);

    if (usedS.some(u => Math.abs(u - coord) < 15)) continue;
    if (usedT.some(u => Math.abs(u - coord) < 15)) continue;
    if (plannedS.some(p => Math.abs(p.coord - coord) < 14)) continue;
    if (plannedT.some(p => Math.abs(p.coord - coord) < 14)) continue;

    const pa = portPointAtCoord(sb, sSide, coord);
    const pb = portPointAtCoord(tb, tSide, coord);
    if (isVert && Math.abs(pa[0] - pb[0]) > 0.6) continue;
    if (!isVert && Math.abs(pa[1] - pb[1]) > 0.6) continue;

    if (routeHitsObstacles([pa, pb], nodeBoxes, ignoreIds, 2)) continue;
    if (routeHitsObstacles([pa, pb], [sb, tb], new Set(), -2)) continue;

    const wPen = orthoSegWirePenalty(pa[0], pa[1], pb[0], pb[1], placedWireSegs, srcId, tgtId);
    if (wPen.overlapCount > 0 || wPen.siblingCrossCount > 0) continue;

    if (!usedSideCoords.has(sKey)) usedSideCoords.set(sKey, []);
    if (!usedSideCoords.has(tKey)) usedSideCoords.set(tKey, []);
    usedSideCoords.get(sKey).push(coord);
    usedSideCoords.get(tKey).push(coord);
    return [pa, pb];
  }
  return null;
}

/**
 * Dogleg Removal: collapse short redundant interior 2-bend jogs on orthogonal polylines
 * whenever sliding the intermediate segment stays obstacle-free and does not add wire conflicts.
 */
export function simplifyOrthogonalDoglegs(
  route,
  nodeBoxes,
  ignoreIds,
  sb,
  tb,
  placedWireSegs = [],
  ownSrc = null,
  ownTgt = null
) {
  if (!Array.isArray(route) || route.length < 4) return route;
  let pts = dedupeRoute(route.map(p => [p[0], p[1]]));
  const segOk = cand => (
    !routeHitsObstacles(cand, nodeBoxes, ignoreIds) &&
    !routeHitsObstacles(cand, [sb, tb].filter(Boolean), new Set(), -2)
  );

  let changed = true;
  let guard = 0;
  while (changed && pts.length >= 5 && guard++ < 12) {
    changed = false;
    for (let i = 1; i + 3 < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const c = pts[i + 2];
      const d = pts[i + 3];
      const abH = Math.abs(a[1] - b[1]) <= 0.5;
      const bcH = Math.abs(b[1] - c[1]) <= 0.5;
      const cdH = Math.abs(c[1] - d[1]) <= 0.5;
      const abV = Math.abs(a[0] - b[0]) <= 0.5;
      const bcV = Math.abs(b[0] - c[0]) <= 0.5;
      const cdV = Math.abs(c[0] - d[0]) <= 0.5;

      if ((abH && bcV && cdH) || (abV && bcH && cdV)) {
        const curCost = routeWireConflicts([a, b, c, d], placedWireSegs, ownSrc, ownTgt);
        const corner1 = abH ? [d[0], a[1]] : [a[0], d[1]];
        const corner2 = abH ? [a[0], d[1]] : [d[0], a[1]];
        for (const corner of [corner1, corner2]) {
          const sub = dedupeRoute([a, corner, d]);
          let ortho = true;
          for (let k = 0; k < sub.length - 1; k++) {
            if (Math.abs(sub[k][0] - sub[k + 1][0]) > 0.5 && Math.abs(sub[k][1] - sub[k + 1][1]) > 0.5) {
              ortho = false;
              break;
            }
          }
          if (!ortho || !segOk(sub)) continue;
          const nextCost = routeWireConflicts(sub, placedWireSegs, ownSrc, ownTgt);
          if (nextCost.overlapCount === 0 && nextCost.cost <= curCost.cost) {
            pts = dedupeRoute([...pts.slice(0, i), ...sub, ...pts.slice(i + 4)]);
            changed = true;
            break;
          }
        }
        if (changed) break;
      }
    }
  }
  return pts;
}

/**
 * Hanan-grid Dijkstra orthogonal obstacle-avoiding fallback router.
 */
export function routeOrthogonalCorridorFallback(
  p0,
  sSide,
  p1,
  tSide,
  sb,
  tb,
  obstacles,
  ignoreIds,
  laneIdx = 0,
  placedWireSegs = [],
  ownSrc = null,
  ownTgt = null
) {
  const nonEndpointObs = obstacles.filter(ob => !ob.id || !ignoreIds.has(ob.id));
  const stepVec = side => {
    if (side === 'right') return [1, 0];
    if (side === 'left') return [-1, 0];
    if (side === 'bottom') return [0, 1];
    return [0, -1];
  };

  const computeStub = (pt, side, ownBox) => {
    const [vx, vy] = stepVec(side);
    const edgeX = vx > 0 && ownBox ? Math.max(pt[0], ownBox.x + ownBox.w) : vx < 0 && ownBox ? Math.min(pt[0], ownBox.x) : pt[0];
    const edgeY = vy > 0 && ownBox ? Math.max(pt[1], ownBox.y + ownBox.h) : vy < 0 && ownBox ? Math.min(pt[1], ownBox.y) : pt[1];
    let maxClear = 20;
    for (const ob of nonEndpointObs) {
      if (vx !== 0 && edgeY >= ob.y - 4 && edgeY <= ob.y + ob.h + 4) {
        const d = vx > 0 ? ob.x - edgeX : edgeX - (ob.x + ob.w);
        if (d > 2) maxClear = Math.min(maxClear, Math.max(6, d * 0.48));
      } else if (vy !== 0 && edgeX >= ob.x - 4 && edgeX <= ob.x + ob.w + 4) {
        const d = vy > 0 ? ob.y - edgeY : edgeY - (ob.y + ob.h);
        if (d > 2) maxClear = Math.min(maxClear, Math.max(6, d * 0.48));
      }
    }
    let cand = round1(edgeX + vx * maxClear);
    let candY = round1(edgeY + vy * maxClear);
    for (const fs of placedWireSegs) {
      if (!fs || !fs.isFrame) continue;
      if (vx !== 0 && Math.abs(fs.ax - fs.bx) <= 0.6 && edgeY >= Math.min(fs.ay, fs.by) - 4 && edgeY <= Math.max(fs.ay, fs.by) + 4) {
        if (Math.abs(cand - fs.ax) < 8.5) {
          const pushed = round1(fs.ax + vx * 11);
          if (!nonEndpointObs.some(ob => segHitsBox(edgeX, edgeY, pushed, edgeY, ob, 4))) cand = pushed;
        }
      } else if (vy !== 0 && Math.abs(fs.ay - fs.by) <= 0.6 && edgeX >= Math.min(fs.ax, fs.bx) - 4 && edgeX <= Math.max(fs.ax, fs.bx) + 4) {
        if (Math.abs(candY - fs.ay) < 8.5) {
          const pushedY = round1(fs.ay + vy * 11);
          if (!nonEndpointObs.some(ob => segHitsBox(edgeX, edgeY, edgeX, pushedY, ob, 4))) candY = pushedY;
        }
      }
    }
    return [cand, candY];
  };

  const sStub = computeStub(p0, sSide, sb);
  const tStub = computeStub(p1, tSide, tb);

  let allMinX = Math.min(p0[0], p1[0], sStub[0], tStub[0]);
  let allMinY = Math.min(p0[1], p1[1], sStub[1], tStub[1]);
  let allMaxX = Math.max(p0[0], p1[0], sStub[0], tStub[0]);
  let allMaxY = Math.max(p0[1], p1[1], sStub[1], tStub[1]);

  const rawXs = [sStub[0], tStub[0]];
  const rawYs = [sStub[1], tStub[1]];
  const laneShift = ((laneIdx % 5) - 2) * 5;
  const padA = 14 + (laneIdx % 3) * 6;

  for (const ob of obstacles) {
    allMinX = Math.min(allMinX, ob.x);
    allMinY = Math.min(allMinY, ob.y);
    allMaxX = Math.max(allMaxX, ob.x + ob.w);
    allMaxY = Math.max(allMaxY, ob.y + ob.h);
    rawXs.push(round1(ob.x - padA), round1(ob.x + ob.w + padA));
    rawYs.push(round1(ob.y - padA), round1(ob.y + ob.h + padA));
  }
  const outerOff = 26 + (laneIdx % 5) * 16;
  rawXs.push(round1(allMinX - outerOff), round1(allMaxX + outerOff));
  rawYs.push(round1(allMinY - outerOff), round1(allMaxY + outerOff));

  const obsLefts = obstacles.map(o => o.x).sort((a, b) => a - b);
  const obsRights = obstacles.map(o => o.x + o.w).sort((a, b) => a - b);
  for (const rEdge of obsRights) {
    const nextL = obsLefts.find(l => l >= rEdge + 10);
    if (nextL != null && nextL - rEdge <= 480) {
      rawXs.push(round1((rEdge + nextL) / 2 + laneShift));
      if (nextL - rEdge >= 36) {
        for (let x = rEdge + 12; x <= nextL - 12; x += 12) rawXs.push(round1(x));
      }
    }
  }
  const obsTops = obstacles.map(o => o.y).sort((a, b) => a - b);
  const obsBots = obstacles.map(o => o.y + o.h).sort((a, b) => a - b);
  for (const bEdge of obsBots) {
    const nextT = obsTops.find(t => t >= bEdge + 10);
    if (nextT != null && nextT - bEdge <= 480) {
      rawYs.push(round1((bEdge + nextT) / 2 + laneShift));
      if (nextT - bEdge >= 36) {
        for (let y = bEdge + 12; y <= nextT - 12; y += 12) rawYs.push(round1(y));
      }
    }
  }

  const buildAxis = (raw, mustKeep) => {
    const keepSet = new Set(mustKeep.map(v => round1(v)));
    const sorted = [...new Set(raw.map(v => round1(v)))].sort((a, b) => a - b);
    const out = [];
    for (const v of sorted) {
      if (!out.length) {
        out.push(v);
      } else if (keepSet.has(v)) {
        if (v - out[out.length - 1] < 1.5 && !keepSet.has(out[out.length - 1])) {
          out[out.length - 1] = v;
        } else if (v !== out[out.length - 1]) {
          out.push(v);
        }
      } else if (v - out[out.length - 1] >= 2.0) {
        out.push(v);
      }
    }
    return out;
  };

  const xs = buildAxis(rawXs, [sStub[0], tStub[0]]);
  const ys = buildAxis(rawYs, [sStub[1], tStub[1]]);
  const W = xs.length;
  const H = ys.length;
  const sxIdx = xs.indexOf(round1(sStub[0]));
  const syIdx = ys.indexOf(round1(sStub[1]));
  const txIdx = xs.indexOf(round1(tStub[0]));
  const tyIdx = ys.indexOf(round1(tStub[1]));
  if (sxIdx < 0 || syIdx < 0 || txIdx < 0 || tyIdx < 0) return null;

  const endBoxes = [sb, tb].filter(Boolean);
  const segClear = (ax, ay, bx, by) => {
    for (const ob of nonEndpointObs) {
      if (segHitsBox(ax, ay, bx, by, ob, 2)) return false;
    }
    for (const eb of endBoxes) {
      if (segHitsBox(ax, ay, bx, by, eb, -2)) return false;
    }
    return true;
  };

  const INF = 1e12;
  const N = W * H * 4;
  const dist = new Float64Array(N).fill(INF);
  const prev = new Int32Array(N).fill(-1);
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const heap = [];
  const push = (c, st) => {
    heap.push([c, st]);
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p][0] <= heap[i][0]) break;
      [heap[p], heap[i]] = [heap[i], heap[p]];
      i = p;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop();
    if (heap.length > 0) {
      heap[0] = last;
      let i = 0;
      while (true) {
        const l = i * 2 + 1;
        const r = l + 1;
        let s = i;
        if (l < heap.length && heap[l][0] < heap[s][0]) s = l;
        if (r < heap.length && heap[r][0] < heap[s][0]) s = r;
        if (s === i) break;
        [heap[i], heap[s]] = [heap[s], heap[i]];
        i = s;
      }
    }
    return top;
  };

  const initDir = sSide === 'right' ? 0 : sSide === 'left' ? 1 : sSide === 'bottom' ? 2 : 3;
  const startCell = syIdx * W + sxIdx;
  const targetCell = tyIdx * W + txIdx;
  const initSt = startCell * 4 + initDir;
  dist[initSt] = 0;
  push(0, initSt);

  let goalState = -1;
  while (heap.length > 0) {
    const [c, st] = pop();
    if (c > dist[st]) continue;
    const cell = st >> 2;
    const dPrev = st & 3;
    if (cell === targetCell) {
      goalState = st;
      break;
    }
    const ix = cell % W;
    const iy = (cell / W) | 0;
    for (let d = 0; d < 4; d++) {
      if ((d ^ 1) === dPrev && cell !== startCell) continue;
      const nx = ix + dirs[d][0];
      const ny = iy + dirs[d][1];
      if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
      if (!segClear(xs[ix], ys[iy], xs[nx], ys[ny])) continue;
      const stepLen = Math.abs(xs[nx] - xs[ix]) + Math.abs(ys[ny] - ys[iy]);
      const bendPen = d !== dPrev ? 28 : 0;
      const dirBias = (sSide === 'bottom' || sSide === 'top') && d === 1 ? 1.5 : 0;
      let backWrapPen = 0;
      if (sb && tb) {
        if (sSide === 'right' && tb.x >= sb.x + sb.w && xs[nx] < sb.x && xs[ix] >= sb.x) backWrapPen = 450;
        else if (sSide === 'left' && tb.x + tb.w <= sb.x && xs[nx] > sb.x + sb.w && xs[ix] <= sb.x + sb.w) backWrapPen = 450;
        else if (sSide === 'bottom' && tb.y >= sb.y + sb.h && ys[ny] < sb.y && ys[iy] >= sb.y) backWrapPen = 450;
        else if (sSide === 'top' && tb.y + tb.h <= sb.y && ys[ny] > sb.y + sb.h && ys[iy] <= sb.y + sb.h) backWrapPen = 450;
      }
      const wPen = orthoSegWirePenalty(xs[ix], ys[iy], xs[nx], ys[ny], placedWireSegs, ownSrc, ownTgt);
      const nc = c + stepLen + bendPen + dirBias + backWrapPen + wPen.cost;
      const nSt = (ny * W + nx) * 4 + d;
      if (nc < dist[nSt]) {
        dist[nSt] = nc;
        prev[nSt] = st;
        push(nc, nSt);
      }
    }
  }

  if (goalState < 0) return null;
  const midPts = [];
  let cur = goalState;
  while (cur >= 0) {
    const cell = cur >> 2;
    midPts.push([xs[cell % W], ys[(cell / W) | 0]]);
    cur = prev[cur];
  }
  midPts.reverse();
  return dedupeRoute([p0, ...midPts, p1]);
}

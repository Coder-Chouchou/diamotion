// Pure isomorphic 2D box, CTM projection, segment/polygon intersection, and polyline math.
// Re-exports schematic shape & SVG path helpers for backward compatibility.
// ZERO node:* imports, ZERO elkjs, ZERO DOM globals.
import { clamp, isFinNum, round1 } from './model.mjs';

export {
  waveTrackBox,
  waveLabelBox,
  waveBox,
  hexagonPoints,
  muxPoints,
  shapePortPoint,
  shapeRayPoint,
  selfLoopPoints,
} from './shapes.mjs';

export {
  parseCubicBezierSegments,
  trimBezierPathD,
  curveBeziers,
  sampleCurvePts,
  pathD,
  trimPathD,
  translateSvgPath,
  shiftSvgPathD,
  parseSvgPathPolylines,
} from './svg-path.mjs';

/* ---------- Box operations ---------- */

export function boxCenter(b) {
  return [b.x + b.w / 2, b.y + b.h / 2];
}

export function boxesOverlap(a, b, margin = 0) {
  return (
    a.x - margin < b.x + b.w &&
    b.x - margin < a.x + a.w &&
    a.y - margin < b.y + b.h &&
    b.y - margin < a.y + a.h
  );
}

export function boxOverlapDims(a, b) {
  const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return { ox, oy };
}

export function interArea(a, b) {
  const { ox, oy } = boxOverlapDims(a, b);
  return (ox > 0 && oy > 0) ? ox * oy : 0;
}

export function expandBox(b, pad) {
  return { x: b.x - pad, y: b.y - pad, w: b.w + pad * 2, h: b.h + pad * 2 };
}

export function overflowOutside(inner, outer) {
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
export function diamondEdgeOverflow(inner, outer) {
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
export function projectBBox(bb, m) {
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
export function getSvgBBox(svg, svgInv, el) {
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
export function segHitsBox(ax, ay, bx, by, rect, margin = 0) {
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
export function segmentHitsSegment(a1, a2, b1, b2, eps = 1e-9) {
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
export function pointInPolygon(px, py, poly) {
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

export function routeHitsObstacles(pts, obstacles, ignoreIds, margin = 3) {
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

export function pointOnBoxBorder(pt, box, tol = 3.0) {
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

export function offsetPts(pts, off) {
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

export function dedupePoints(pts, { minDist = 0.05, round = false } = {}) {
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

export function polylineLength(pts) {
  let total = 0;
  for (let i = 0; i < (pts ? pts.length : 0) - 1; i++) {
    total += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
  }
  return total;
}

export function polylinePointAndNormal(pts, t = 0.5) {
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

export function pointAtArcDist(pts, dist) {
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

export function distPointToSegment(px, py, a, b) {
  const vx = b[0] - a[0];
  const vy = b[1] - a[1];
  const wx = px - a[0];
  const wy = py - a[1];
  const len2 = vx * vx + vy * vy;
  if (len2 < 1e-6) return Math.hypot(wx, wy);
  const t = clamp((wx * vx + wy * vy) / len2, 0, 1);
  return Math.hypot(px - (a[0] + t * vx), py - (a[1] + t * vy));
}

export function distPointToPolyline(pt, route) {
  if (!pt || !Array.isArray(route) || route.length < 2) return Infinity;
  let best = Infinity;
  for (let i = 0; i < route.length - 1; i++) {
    best = Math.min(best, distPointToSegment(pt[0], pt[1], route[i], route[i + 1]));
  }
  return best;
}

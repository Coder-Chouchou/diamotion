// Pure isomorphic geometry, shape ports/rays, SVG CTM projection, and spline/polyline math.
// ZERO node:* imports, ZERO elkjs, ZERO DOM globals.
import { clamp, isFinNum, round1 } from './model.mjs';
import { estimateBoldWidth } from './text.mjs';

const f1 = n => +n.toFixed(1);
const lerpPt = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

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
 * Matches audit.mjs diamond polygon edge check.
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

/* ---------- Segment / obstacle intersections & border tests ---------- */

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
 * Handles proper crossings, touching endpoints, and collinear overlaps.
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

/* ---------- Waveform bounding boxes ---------- */

/**
 * Bounding box of a `type: "wave"` element's waveform track itself.
 * Contract: `(e.x, e.y)` is top-left of the track, `w = sum(seg.w)`, `h = e.h || baseFontSize * 2.2`.
 */
export function waveTrackBox(e, baseFontSize = 16) {
  if (!e || !isFinNum(e.x) || !isFinNum(e.y)) return null;
  const h = isFinNum(e.h) && e.h > 0 ? e.h : round1(baseFontSize * 2.2);
  let w = 0;
  if (Array.isArray(e.segments)) {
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
export function waveLabelBox(e, baseFontSize = 16) {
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
 * Full bounding box of a `type: "wave"` element (union of track box and optional left-rail label box).
 */
export function waveBox(e, baseFontSize = 16) {
  const track = waveTrackBox(e, baseFontSize);
  if (!track) return null;
  const lbl = waveLabelBox(e, baseFontSize);
  if (!lbl) return track;
  const minX = Math.min(track.x, lbl.x);
  const minY = Math.min(track.y, lbl.y);
  const maxX = Math.max(track.x + track.w, lbl.x + lbl.w);
  const maxY = Math.max(track.y + track.h, lbl.y + lbl.h);
  return { x: round1(minX), y: round1(minY), w: round1(maxX - minX), h: round1(maxY - minY) };
}

/* ---------- Shape-aware polygon vertices, ports, rays & self-loops ---------- */

/**
 * 6-vertex hexagon perimeter inscribed in `box`.
 * Default horizontal (pointed left & right, taper `min(w * 0.18, h * 0.45)`);
 * vertical (pointed top & bottom) when `opts.orient` is `'up'` or `'down'`.
 */
export function hexagonPoints(box, opts = {}) {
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
export function muxPoints(box, opts = {}) {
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
  // default: 'right' (wide left edge = h, narrow right edge = 0.55 * h)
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
 * Pass `{ clamp: true }` (defaults to [0.08, 0.92]) or `{ clamp: [lo, hi] }` for ELK post-routing,
 * and `{ orient: 'right'|'left'|'down'|'up' }` for oriented shapes (`mux`, `hexagon`).
 */
export function shapePortPoint(box, side, at = 0.5, shape = 'box', opts = {}) {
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

  // box, round, chip, tag, cylinder, brace
  switch (side) {
    case 'top': return [box.x + box.w * t, box.y];
    case 'bottom': return [box.x + box.w * t, box.y + box.h];
    case 'left': return [box.x, box.y + box.h * t];
    case 'right': return [box.x + box.w, box.y + box.h * t];
    default: return [cx, cy];
  }
}

export function shapeRayPoint(box, toward, shape = 'box', opts = {}) {
  const [cx, cy] = boxCenter(box);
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

export function selfLoopPoints(box, A, B, base, shape = 'box', opts = {}) {
  const sideNorm = s => (s === 'top' ? [0, -1] : s === 'bottom' ? [0, 1] : s === 'left' ? [-1, 0] : [1, 0]);
  let sA = A.side;
  let sB = B.side;
  let atA = A.at;
  let atB = B.at;
  if (!sA && !sB) { sA = 'right'; sB = 'right'; atA = 0.28; atB = 0.72; }
  else if (sA && !sB) {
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

/* ---------- Centripetal Catmull-Rom splines & SVG paths ---------- */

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
  const N = 16;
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

export function curveBeziers(pts) {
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
export function sampleCurvePts(pts, perSeg = 12) {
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

export function pathD(pts, curve) {
  if (!Array.isArray(pts) || pts.length === 0) return '';
  if (!curve || pts.length < 3) {
    return 'M' + pts.map(p => f1(p[0]) + ' ' + f1(p[1])).join(' L');
  }
  return beziersToD(curveBeziers(pts));
}

export function trimPathD(pts, curve, trimStart, trimEnd) {
  if (!(trimStart > 0) && !(trimEnd > 0)) return pathD(pts, curve);
  if (!curve || pts.length < 3) {
    let arrPts = pts.map(p => [p[0], p[1]]);
    const trimFront = (list, dist) => {
      let rem = dist;
      while (list.length > 2 && rem > 0) {
        const L = Math.hypot(list[1][0] - list[0][0], list[1][1] - list[0][1]);
        if (rem >= L - 0.5) { rem -= L; list.shift(); }
        else { list[0] = lerpPt(list[0], list[1], rem / L); rem = 0; }
      }
      if (list.length === 2 && rem > 0) {
        const L = Math.hypot(list[1][0] - list[0][0], list[1][1] - list[0][1]);
        if (L > 1) list[0] = lerpPt(list[0], list[1], Math.min(0.45, rem / L));
      }
      return list;
    };
    if (trimStart > 0) arrPts = trimFront(arrPts, trimStart);
    if (trimEnd > 0) arrPts = trimFront(arrPts.reverse(), trimEnd).reverse();
    return pathD(arrPts, false);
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

export function offsetPts(pts, off) {
  const n = pts.length;
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(n - 1, i + 1)];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const L = Math.hypot(dx, dy) || 1;
    out.push([pts[i][0] - dy / L * off, pts[i][1] + dx / L * off]);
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

/* ---------- Polyline metrics & distance helpers ---------- */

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

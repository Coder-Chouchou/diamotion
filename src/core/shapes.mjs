// Schematic shape vertices, perimeter port/ray anchors, self-loops, and waveform bounding boxes.
// ZERO node:* imports, ZERO elkjs, ZERO DOM globals.
import { clamp, isFinNum, round1 } from './model.mjs';
import { estimateBoldWidth } from './text.mjs';
import { effectiveWaveCycleW, WAVE_TICK_BAND_H, waveTotalCycles } from './wave.mjs';

const lerpPt = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/* ---------- Waveform bounding boxes ---------- */

/**
 * Bounding box of a `type: "wave"` element's waveform track itself.
 * Contract: `(e.x, e.y)` is top-left of the track, `w = sum(seg.w)` (or `cycles * cycleW`),
 * `h = e.h || baseFontSize * 2.2`.
 */
export function waveTrackBox(e, baseFontSize = 16) {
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
 * Full bounding box of a `type: "wave"` element (union of track box, optional left-rail label box,
 * and optional top `.wave-tick` cycle ruler band).
 */
export function waveBox(e, baseFontSize = 16) {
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

  // box, round, chip, tag, cylinder, brace, bar
  switch (side) {
    case 'top': return [box.x + box.w * t, box.y];
    case 'bottom': return [box.x + box.w * t, box.y + box.h];
    case 'left': return [box.x, box.y + box.h * t];
    case 'right': return [box.x + box.w, box.y + box.h * t];
    default: return [cx, cy];
  }
}

export function shapeRayPoint(box, toward, shape = 'box', opts = {}) {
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

export function selfLoopPoints(box, A, B, base, shape = 'box', opts = {}) {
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

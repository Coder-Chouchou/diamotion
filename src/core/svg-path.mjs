// Isomorphic Catmull-Rom splines, rounded orthogonal polylines, cubic-Bezier trimming,
// and SVG `<path d="...">` lexical parsing & coordinate translation.
// ZERO node:* imports, ZERO elkjs, ZERO DOM globals.
import { clamp, isFinNum, round1 } from './model.mjs';

const f1 = n => +n.toFixed(1);
const lerpPt = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

const SVG_PATH_TOKEN_RE = /([MmLlHhVvCcSsQqTtAaZz])|([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/g;

const CMD_ARITY = {
  M: 2, m: 2, L: 2, l: 2, H: 1, h: 1, V: 1, v: 1,
  C: 6, c: 6, S: 4, s: 4, Q: 4, q: 4, T: 2, t: 2, A: 7, a: 7, Z: 0, z: 0,
};

function tokenizeSvgPath(d) {
  if (typeof d !== 'string' || !d.trim()) return [];
  const raw = [];
  SVG_PATH_TOKEN_RE.lastIndex = 0;
  let m;
  while ((m = SVG_PATH_TOKEN_RE.exec(d)) !== null) {
    if (m[1]) raw.push({ cmd: m[1] });
    else raw.push({ num: Number(m[2]) });
  }
  const cmds = [];
  let i = 0;
  let curCmd = null;
  while (i < raw.length) {
    if (raw[i].cmd) {
      curCmd = raw[i].cmd;
      i++;
      if (curCmd === 'Z' || curCmd === 'z') {
        cmds.push({ cmd: curCmd, args: [] });
        curCmd = null;
        continue;
      }
    }
    if (!curCmd) break;
    const arity = CMD_ARITY[curCmd];
    if (!arity || i + arity > raw.length) break;
    const args = [];
    let ok = true;
    for (let k = 0; k < arity; k++) {
      if (raw[i + k].num === undefined) {
        ok = false;
        break;
      }
      args.push(raw[i + k].num);
    }
    if (!ok) break;
    cmds.push({ cmd: curCmd, args });
    i += arity;
    if (curCmd === 'M') curCmd = 'L';
    else if (curCmd === 'm') curCmd = 'l';
  }
  return cmds;
}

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
  const N = 32;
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

function cubicSegLength(seg, steps = 20) {
  let len = 0;
  let prev = seg.p0;
  for (let i = 1; i <= steps; i++) {
    const cur = evalCubic(seg, i / steps);
    len += Math.hypot(cur[0] - prev[0], cur[1] - prev[1]);
    prev = cur;
  }
  return len;
}

/**
 * Parse an SVG path `d` (`M ... C ...` and optional straight `L/H/V` commands)
 * into an ordered chain of cubic Bezier segments `Array<{ p0, c1, c2, p3 }>`.
 */
export function parseCubicBezierSegments(d) {
  if (typeof d !== 'string' || !d.trim()) return [];
  const cmds = tokenizeSvgPath(d);
  if (!cmds.length) return [];
  const segs = [];
  let cx = 0;
  let cy = 0;
  let prevCtrlX = 0;
  let prevCtrlY = 0;
  let prevUp = null;
  for (const { cmd, args } of cmds) {
    const rel = cmd >= 'a' && cmd <= 'z';
    const up = cmd.toUpperCase();
    if (up === 'M') {
      cx = rel ? cx + args[0] : args[0];
      cy = rel ? cy + args[1] : args[1];
    } else if (up === 'C') {
      const x1 = rel ? cx + args[0] : args[0];
      const y1 = rel ? cy + args[1] : args[1];
      const x2 = rel ? cx + args[2] : args[2];
      const y2 = rel ? cy + args[3] : args[3];
      const x3 = rel ? cx + args[4] : args[4];
      const y3 = rel ? cy + args[5] : args[5];
      segs.push({ p0: [cx, cy], c1: [x1, y1], c2: [x2, y2], p3: [x3, y3] });
      prevCtrlX = x2;
      prevCtrlY = y2;
      cx = x3;
      cy = y3;
    } else if (up === 'S') {
      const x1 = (prevUp === 'C' || prevUp === 'S') ? 2 * cx - prevCtrlX : cx;
      const y1 = (prevUp === 'C' || prevUp === 'S') ? 2 * cy - prevCtrlY : cy;
      const x2 = rel ? cx + args[0] : args[0];
      const y2 = rel ? cy + args[1] : args[1];
      const x3 = rel ? cx + args[2] : args[2];
      const y3 = rel ? cy + args[3] : args[3];
      segs.push({ p0: [cx, cy], c1: [x1, y1], c2: [x2, y2], p3: [x3, y3] });
      prevCtrlX = x2;
      prevCtrlY = y2;
      cx = x3;
      cy = y3;
    } else if (up === 'L' || up === 'H' || up === 'V') {
      const x3 = up === 'V' ? cx : (rel ? cx + args[0] : args[0]);
      const y3 = up === 'H' ? cy : (up === 'V' ? (rel ? cy + args[0] : args[0]) : (rel ? cy + args[1] : args[1]));
      const p0 = [cx, cy];
      const p3 = [x3, y3];
      if (Math.hypot(x3 - cx, y3 - cy) > 1e-4) {
        segs.push({ p0, c1: lerpPt(p0, p3, 1 / 3), c2: lerpPt(p0, p3, 2 / 3), p3 });
      }
      cx = x3;
      cy = y3;
    }
    prevUp = up;
  }
  return segs;
}

/**
 * Trim exact arc length `trimStart` and/or `trimEnd` off a cubic-Bezier SVG path `d` (`M ... C ...`)
 * using De Casteljau `splitCubic` so `.wire` stops cleanly inside arrowheads without piercing tips.
 */
export function trimBezierPathD(d, trimStart = 0, trimEnd = 0) {
  if (typeof d !== 'string' || !d.trim()) return '';
  if (!(trimStart > 0) && !(trimEnd > 0)) return d.trim();
  const segs = parseCubicBezierSegments(d);
  if (!segs.length) return d.trim();

  let totalLen = 0;
  const lens = segs.map(s => {
    const l = cubicSegLength(s);
    totalLen += l;
    return l;
  });
  if (!(totalLen > 1)) return d.trim();

  let remStart = Math.min(Math.max(0, trimStart), totalLen * 0.42);
  let remEnd = Math.min(Math.max(0, trimEnd), totalLen * 0.42);

  while (remStart > 0 && segs.length > 0) {
    const l0 = lens[0];
    if (segs.length > 1 && remStart >= l0 - 0.25) {
      remStart -= l0;
      segs.shift();
      lens.shift();
    } else {
      const t = clamp(cubicArcParam(segs[0], remStart, false), 0, segs.length === 1 ? 0.45 : 0.96);
      segs[0] = splitCubic(segs[0], t)[1];
      lens[0] = cubicSegLength(segs[0]);
      remStart = 0;
    }
  }

  while (remEnd > 0 && segs.length > 0) {
    const last = segs.length - 1;
    const lLast = lens[last];
    if (segs.length > 1 && remEnd >= lLast - 0.25) {
      remEnd -= lLast;
      segs.pop();
      lens.pop();
    } else {
      const t = clamp(cubicArcParam(segs[last], remEnd, true), segs.length === 1 ? 0.55 : 0.04, 1);
      segs[last] = splitCubic(segs[last], t)[0];
      lens[last] = cubicSegLength(segs[last]);
      remEnd = 0;
    }
  }

  return segs.length ? beziersToD(segs) : d.trim();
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

function roundedOrthoD(pts, maxRadius = 6) {
  const n = pts.length;
  if (n === 0) return '';
  if (n < 3 || !(maxRadius > 0)) {
    return 'M' + pts.map(p => f1(p[0]) + ' ' + f1(p[1])).join(' L');
  }
  const cmds = [`M${f1(pts[0][0])} ${f1(pts[0][1])}`];
  for (let i = 1; i < n - 1; i++) {
    const prev = pts[i - 1];
    const cur = pts[i];
    const next = pts[i + 1];
    const dx1 = cur[0] - prev[0];
    const dy1 = cur[1] - prev[1];
    const dx2 = next[0] - cur[0];
    const dy2 = next[1] - cur[1];
    const len1 = Math.hypot(dx1, dy1);
    const len2 = Math.hypot(dx2, dy2);
    const isOrthoTurn =
      (Math.abs(dx1) <= 1.2 && Math.abs(dy2) <= 1.2 && Math.abs(dy1) > 10 && Math.abs(dx2) > 10) ||
      (Math.abs(dy1) <= 1.2 && Math.abs(dx2) <= 1.2 && Math.abs(dx1) > 10 && Math.abs(dy2) > 10);
    if (isOrthoTurn && len1 > 10 && len2 > 10) {
      const r = Math.min(maxRadius, len1 * 0.35, len2 * 0.35);
      if (r >= 1.5) {
        const u1x = dx1 / len1;
        const u1y = dy1 / len1;
        const u2x = dx2 / len2;
        const u2y = dy2 / len2;
        const pIn = [cur[0] - u1x * r, cur[1] - u1y * r];
        const pOut = [cur[0] + u2x * r, cur[1] + u2y * r];
        cmds.push(`L${f1(pIn[0])} ${f1(pIn[1])} Q${f1(cur[0])} ${f1(cur[1])} ${f1(pOut[0])} ${f1(pOut[1])}`);
        continue;
      }
    }
    cmds.push(`L${f1(cur[0])} ${f1(cur[1])}`);
  }
  cmds.push(`L${f1(pts[n - 1][0])} ${f1(pts[n - 1][1])}`);
  return cmds.join(' ');
}

export function pathD(pts, curve, cornerRadius = 0) {
  if (!Array.isArray(pts) || pts.length === 0) return '';
  if (!curve || pts.length < 3) {
    return cornerRadius > 0 ? roundedOrthoD(pts, cornerRadius) : 'M' + pts.map(p => f1(p[0]) + ' ' + f1(p[1])).join(' L');
  }
  return beziersToD(curveBeziers(pts));
}

export function trimPathD(pts, curve, trimStart, trimEnd, cornerRadius = 0) {
  if (!(trimStart > 0) && !(trimEnd > 0)) return pathD(pts, curve, cornerRadius);
  if (!curve || pts.length < 3) {
    let arrPts = pts.map(p => [p[0], p[1]]);
    const trimFront = (list, dist) => {
      let rem = dist;
      while (list.length > 2 && rem > 0) {
        const L = Math.hypot(list[1][0] - list[0][0], list[1][1] - list[0][1]);
        if (rem >= L - 0.5) {
          rem -= L;
          list.shift();
        } else {
          list[0] = lerpPt(list[0], list[1], rem / L);
          rem = 0;
        }
      }
      if (list.length === 2 && rem > 0) {
        const L = Math.hypot(list[1][0] - list[0][0], list[1][1] - list[0][1]);
        if (L > 1) list[0] = lerpPt(list[0], list[1], Math.min(0.45, rem / L));
      }
      return list;
    };
    if (trimStart > 0) arrPts = trimFront(arrPts, trimStart);
    if (trimEnd > 0) arrPts = trimFront(arrPts.reverse(), trimEnd).reverse();
    return pathD(arrPts, false, cornerRadius);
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

/**
 * Translate all absolute coordinates in an SVG `d` path string by `(dx, dy)`.
 */
export function translateSvgPath(d, dx, dy) {
  if (typeof d !== 'string' || !d.trim()) return d;
  if ((!dx && !dy) || (!isFinNum(dx) && !isFinNum(dy))) return d;
  const cmds = tokenizeSvgPath(d);
  if (!cmds.length) return d;
  const out = [];
  let isFirst = true;
  for (const { cmd, args } of cmds) {
    if (cmd === 'Z' || cmd === 'z') {
      out.push('Z');
      isFirst = false;
      continue;
    }
    const a = [...args];
    if (cmd === 'M' || cmd === 'L' || cmd === 'T') {
      a[0] = round1(a[0] + dx);
      a[1] = round1(a[1] + dy);
    } else if (cmd === 'm' && isFirst) {
      a[0] = round1(a[0] + dx);
      a[1] = round1(a[1] + dy);
    } else if (cmd === 'H') {
      a[0] = round1(a[0] + dx);
    } else if (cmd === 'V') {
      a[0] = round1(a[0] + dy);
    } else if (cmd === 'C') {
      a[0] = round1(a[0] + dx); a[1] = round1(a[1] + dy);
      a[2] = round1(a[2] + dx); a[3] = round1(a[3] + dy);
      a[4] = round1(a[4] + dx); a[5] = round1(a[5] + dy);
    } else if (cmd === 'S' || cmd === 'Q') {
      a[0] = round1(a[0] + dx); a[1] = round1(a[1] + dy);
      a[2] = round1(a[2] + dx); a[3] = round1(a[3] + dy);
    } else if (cmd === 'A') {
      a[0] = round1(a[0]);
      a[1] = round1(a[1]);
      a[5] = round1(a[5] + dx);
      a[6] = round1(a[6] + dy);
    }
    out.push(`${cmd}${a.join(' ')}`);
    isFirst = false;
  }
  return out.join(' ');
}

export function shiftSvgPathD(d, dx, dy) {
  return translateSvgPath(d, dx, dy);
}

/**
 * Parse an SVG `d` path string into an array of sampled polylines `Array<Array<[number, number]>>`.
 * Exact on M/L/H/V/Z segments and subdivides C/Q/A curves for accurate geometry/audit checks.
 */
export function parseSvgPathPolylines(d, curveSamples = 8) {
  const cmds = tokenizeSvgPath(d);
  if (!cmds.length) return [];
  const polys = [];
  let cur = null;
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let prevCtrlX = 0;
  let prevCtrlY = 0;
  let prevCmd = '';

  const ensureSub = () => {
    if (!cur) {
      cur = [[cx, cy]];
      polys.push(cur);
    }
  };

  for (const { cmd, args } of cmds) {
    const rel = cmd === cmd.toLowerCase() && cmd !== 'Z' && cmd !== 'z';
    const up = cmd.toUpperCase();
    if (up === 'M') {
      cx = rel ? cx + args[0] : args[0];
      cy = rel ? cy + args[1] : args[1];
      sx = cx;
      sy = cy;
      cur = [[cx, cy]];
      polys.push(cur);
    } else if (up === 'L') {
      ensureSub();
      cx = rel ? cx + args[0] : args[0];
      cy = rel ? cy + args[1] : args[1];
      cur.push([cx, cy]);
    } else if (up === 'H') {
      ensureSub();
      cx = rel ? cx + args[0] : args[0];
      cur.push([cx, cy]);
    } else if (up === 'V') {
      ensureSub();
      cy = rel ? cy + args[0] : args[0];
      cur.push([cx, cy]);
    } else if (up === 'C') {
      ensureSub();
      const x1 = rel ? cx + args[0] : args[0];
      const y1 = rel ? cy + args[1] : args[1];
      const x2 = rel ? cx + args[2] : args[2];
      const y2 = rel ? cy + args[3] : args[3];
      const x3 = rel ? cx + args[4] : args[4];
      const y3 = rel ? cy + args[5] : args[5];
      const p0 = [cx, cy];
      const seg = { p0, c1: [x1, y1], c2: [x2, y2], p3: [x3, y3] };
      for (let k = 1; k <= curveSamples; k++) {
        cur.push(evalCubic(seg, k / curveSamples));
      }
      prevCtrlX = x2;
      prevCtrlY = y2;
      cx = x3;
      cy = y3;
    } else if (up === 'S') {
      ensureSub();
      const x1 = (prevCmd === 'C' || prevCmd === 'S') ? 2 * cx - prevCtrlX : cx;
      const y1 = (prevCmd === 'C' || prevCmd === 'S') ? 2 * cy - prevCtrlY : cy;
      const x2 = rel ? cx + args[0] : args[0];
      const y2 = rel ? cy + args[1] : args[1];
      const x3 = rel ? cx + args[2] : args[2];
      const y3 = rel ? cy + args[3] : args[3];
      const seg = { p0: [cx, cy], c1: [x1, y1], c2: [x2, y2], p3: [x3, y3] };
      for (let k = 1; k <= curveSamples; k++) {
        cur.push(evalCubic(seg, k / curveSamples));
      }
      prevCtrlX = x2;
      prevCtrlY = y2;
      cx = x3;
      cy = y3;
    } else if (up === 'Q') {
      ensureSub();
      const qx = rel ? cx + args[0] : args[0];
      const qy = rel ? cy + args[1] : args[1];
      const x3 = rel ? cx + args[2] : args[2];
      const y3 = rel ? cy + args[3] : args[3];
      const p0x = cx;
      const p0y = cy;
      for (let k = 1; k <= curveSamples; k++) {
        const t = k / curveSamples;
        const u = 1 - t;
        cur.push([
          u * u * p0x + 2 * u * t * qx + t * t * x3,
          u * u * p0y + 2 * u * t * qy + t * t * y3,
        ]);
      }
      prevCtrlX = qx;
      prevCtrlY = qy;
      cx = x3;
      cy = y3;
    } else if (up === 'T') {
      ensureSub();
      const qx = (prevCmd === 'Q' || prevCmd === 'T') ? 2 * cx - prevCtrlX : cx;
      const qy = (prevCmd === 'Q' || prevCmd === 'T') ? 2 * cy - prevCtrlY : cy;
      const x3 = rel ? cx + args[0] : args[0];
      const y3 = rel ? cy + args[1] : args[1];
      const p0x = cx;
      const p0y = cy;
      for (let k = 1; k <= curveSamples; k++) {
        const t = k / curveSamples;
        const u = 1 - t;
        cur.push([
          u * u * p0x + 2 * u * t * qx + t * t * x3,
          u * u * p0y + 2 * u * t * qy + t * t * y3,
        ]);
      }
      prevCtrlX = qx;
      prevCtrlY = qy;
      cx = x3;
      cy = y3;
    } else if (up === 'A') {
      ensureSub();
      const ex = rel ? cx + args[5] : args[5];
      const ey = rel ? cy + args[6] : args[6];
      const rx = Math.abs(args[0]);
      const ry = Math.abs(args[1]);
      const sweep = args[4] ? 1 : 0;
      if (rx > 1e-4 && ry > 1e-4 && (Math.hypot(ex - cx, ey - cy) > 1e-4)) {
        const dx = ex - cx;
        const dy = ey - cy;
        if (Math.abs(Math.abs(dx) - rx) < 1.5 && Math.abs(Math.abs(dy) - ry) < 1.5) {
          const c1 = [cx, ey];
          const c2 = [ex, cy];
          const cross1 = (cx - c1[0]) * (ey - c1[1]) - (cy - c1[1]) * (ex - c1[0]);
          const center = ((cross1 > 0 ? 1 : 0) === sweep) ? c1 : c2;
          const a0 = Math.atan2(cy - center[1], cx - center[0]);
          let da = Math.atan2(ey - center[1], ex - center[0]) - a0;
          if (sweep && da < 0) da += Math.PI * 2;
          if (!sweep && da > 0) da -= Math.PI * 2;
          const steps = Math.max(3, Math.min(8, curveSamples));
          for (let k = 1; k <= steps; k++) {
            const ang = a0 + da * (k / steps);
            cur.push([center[0] + rx * Math.cos(ang), center[1] + ry * Math.sin(ang)]);
          }
        } else {
          cur.push([ex, ey]);
        }
      } else {
        cur.push([ex, ey]);
      }
      cx = ex;
      cy = ey;
    } else if (up === 'Z') {
      if (cur && cur.length > 0) {
        if (Math.hypot(cx - sx, cy - sy) > 1e-4) cur.push([sx, sy]);
        cx = sx;
        cy = sy;
      }
    }
    prevCmd = up;
  }
  return polys.filter(p => p.length >= 2);
}

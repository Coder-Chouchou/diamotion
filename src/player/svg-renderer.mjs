// Static SVG rendering, fallback geometry resolution, group memberships, and tooltips.
import { arr, clamp, isFinNum, parseEndpoint, round1 } from '../core/model.mjs';
import { estimateTextWidth, groupLabelBox, stripRichMarkers } from '../core/text.mjs';
import {
  boxCenter,
  dedupePoints,
  offsetPts,
  parseSvgPathPolylines,
  pathD,
  pointAtArcDist,
  polylineLength,
  polylinePointAndNormal,
  sampleCurvePts,
  selfLoopPoints,
  shapePortPoint,
  shapeRayPoint,
  trimBezierPathD,
  trimPathD,
  waveBox,
  waveTrackBox,
} from '../core/geometry.mjs';
import {
  SVG_NS,
  svgEl,
  kindVar,
  writeRichSpanContent,
  writeSvgLines,
  buildCylinderGeom,
  drawShapePrimitive,
  buildBlockArrowD,
} from './svg-primitives.mjs';
import {
  buildWaveTimingLinkGeometry,
  computeUniformCycleWidth,
  shouldShowWaveTicks,
} from '../core/wave.mjs';
import { drawWave, drawWaveBandsGrid } from './svg-wave.mjs';

export { SVG_NS, svgEl, kindVar, writeRichSpanContent, writeSvgLines, drawWave, drawWaveBandsGrid };

export function resolveFallbackGeometry(data, idx) {
  const hasCanvas =
    data.canvas &&
    isFinNum(data.canvas.w) && data.canvas.w > 0 &&
    isFinNum(data.canvas.h) && data.canvas.h > 0;
  const estBase = data.fontSize || (hasCanvas ? Math.round(data.canvas.w / 68) : 16);

  // Pre-compute uniform `cycleW` & top `_showTicks` across co-aligned `wave` bands
  const rawWaves = data.elements.filter(e => e && e.type === 'wave');
  const waveBands = [];
  for (const wv of rawWaves) {
    const wx = isFinNum(wv.x) ? wv.x : 0;
    const band = waveBands.find(b => Math.abs((isFinNum(b[0].x) ? b[0].x : 0) - wx) <= 2);
    if (band) band.push(wv);
    else waveBands.push([wv]);
  }
  for (const band of waveBands) {
    band.sort((a, b) => (isFinNum(a.y) ? a.y : 0) - (isFinNum(b.y) ? b.y : 0));
    if (band.some(w => typeof w.wave === 'string' && w.wave.length > 0)) {
      const uCw = computeUniformCycleWidth(band, estBase);
      for (const w of band) {
        if (typeof w.wave === 'string' && w.wave.length > 0 && !(isFinNum(w.cycleW) && w.cycleW > 0)) {
          w.cycleW = uCw;
        }
      }
    }
    if (band.length > 0 && band[0]._showTicks == null) {
      band[0]._showTicks = shouldShowWaveTicks(band[0], band.length);
    }
  }

  for (const e of data.elements) {
    if (e.type === 'node') {
      const sh = e.shape || 'box';
      const isHorizBrace = e.orient === 'up' || e.orient === 'down' || e.orient === 'top' || e.orient === 'bottom';
      const defW = sh === 'dot' ? 10 : sh === 'xor' ? Math.max(estBase * 2, 28) : sh === 'brace' ? (isHorizBrace ? 64 : 18) : (e.vertical ? 44 : 120);
      const defH = sh === 'dot' ? 10 : sh === 'xor' ? Math.max(estBase * 2, 28) : sh === 'brace' ? (isHorizBrace ? 18 : 64) : (e.vertical ? 140 : 48);
      e._box = {
        x: isFinNum(e.x) ? e.x : 0,
        y: isFinNum(e.y) ? e.y : 0,
        w: isFinNum(e.w) && e.w > 0 ? e.w : defW,
        h: isFinNum(e.h) && e.h > 0 ? e.h : defH,
      };
    } else if (e.type === 'wave') {
      e._box = waveTrackBox(e, estBase) || { x: 0, y: 0, w: 120, h: round1(estBase * 2.2) };
      e._fullBox = waveBox(e, estBase) || e._box;
    } else if (e.type === 'label') {
      const size = e.size || estBase * 0.9;
      const text = e.text != null ? e.text : (e.label != null ? e.label : '');
      const lx = isFinNum(e.x) ? e.x : 0;
      const ly = isFinNum(e.y) ? e.y : 0;
      const lines = String(text).split('\n');
      const w = Math.max(0, ...lines.map(s => estimateTextWidth(s, size)));
      const ax = e.anchor === 'start' ? lx : e.anchor === 'end' ? lx - w : lx - w / 2;
      if (lines.length > 1) {
        const h = lines.length * size + (lines.length - 1) * size * 0.22;
        e._box = { x: ax, y: ly - h / 2, w, h };
      } else {
        e._box = { x: ax, y: ly - size, w, h: size * 1.2 };
      }
    } else if (e.type === 'group') {
      e._box = (
        isFinNum(e.x) && isFinNum(e.y) &&
        isFinNum(e.w) && e.w > 0 &&
        isFinNum(e.h) && e.h > 0
      )
        ? { x: e.x, y: e.y, w: e.w, h: e.h }
        : null;
    }
  }

  const resolveGroupBox = (g, visiting) => {
    if (g._box) return g._box;
    if (visiting.has(g.id)) return null;
    visiting.add(g.id);
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const cid of arr(g.contains)) {
      const child = idx[cid];
      if (!child || child === g) continue;
      const cb = child.type === 'group' ? resolveGroupBox(child, visiting) : (child._fullBox || child._box);
      if (!cb) continue;
      if (cb.x < minX) minX = cb.x;
      if (cb.y < minY) minY = cb.y;
      if (cb.x + cb.w > maxX) maxX = cb.x + cb.w;
      if (cb.y + cb.h > maxY) maxY = cb.y + cb.h;
    }
    visiting.delete(g.id);
    if (!Number.isFinite(minX)) {
      g._box = { x: 0, y: 0, w: 160, h: 100 };
      return g._box;
    }
    const defPad = g.border === 'none' ? 0 : 24;
    let padT = defPad;
    let padR = defPad;
    let padB = defPad;
    let padL = defPad;
    if (isFinNum(g.pad)) {
      padT = padR = padB = padL = g.pad;
    } else if (g.pad && typeof g.pad === 'object') {
      if (isFinNum(g.pad.top)) padT = g.pad.top;
      if (isFinNum(g.pad.right)) padR = g.pad.right;
      if (isFinNum(g.pad.bottom)) padB = g.pad.bottom;
      if (isFinNum(g.pad.left)) padL = g.pad.left;
    }
    const size = g.size || estBase * 0.95;
    const p = size * 0.7;
    const pos = g.labelPos || 'bottom-left';
    const isTop = /top/.test(pos);
    const isOutside = /-outside$/.test(pos);
    const labelBand = (g.label && !isOutside) ? Math.ceil(size * 2.0 + 10) : 0;
    const topPad = isTop ? Math.max(padT, labelBand) : padT;
    const botPad = !isTop ? Math.max(padB, labelBand) : padB;
    let x = minX - padL;
    let y = minY - topPad;
    let w = (maxX - minX) + padL + padR;
    let h = (maxY - minY) + topPad + botPad;
    const needW = Math.max(
      (g.label && !isOutside) ? estimateTextWidth(g.label, size) + p * 2 + 12 : 0,
      isFinNum(g.minW) ? g.minW : 0
    );
    const needH = isFinNum(g.minH) ? g.minH : 0;
    if (w < needW) { x -= (needW - w) / 2; w = needW; }
    if (h < needH) { y -= (needH - h) / 2; h = needH; }
    g._box = { x: round1(x), y: round1(y), w: round1(w), h: round1(h) };
    return g._box;
  };

  for (const e of data.elements) {
    if (e.type === 'group' && !e._box) resolveGroupBox(e, new Set());
  }

  if (hasCanvas) {
    const pad = data.canvas.pad != null ? data.canvas.pad : 16;
    const vb = { x: -pad, y: -pad, w: data.canvas.w + 2 * pad, h: data.canvas.h + 2 * pad };
    const base = data.fontSize || Math.round(data.canvas.w / 68);
    return { vb, base };
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const addBox = b => {
    if (!b) return;
    if (b.x < minX) minX = b.x;
    if (b.y < minY) minY = b.y;
    if (b.x + b.w > maxX) maxX = b.x + b.w;
    if (b.y + b.h > maxY) maxY = b.y + b.h;
  };
  const addPt = pt => {
    if (!Array.isArray(pt) || pt.length < 2 || !isFinNum(pt[0]) || !isFinNum(pt[1])) return;
    if (pt[0] < minX) minX = pt[0];
    if (pt[1] < minY) minY = pt[1];
    if (pt[0] > maxX) maxX = pt[0];
    if (pt[1] > maxY) maxY = pt[1];
  };
  for (const e of data.elements) {
    if (e.type === 'node' || e.type === 'label') {
      addBox(e._box);
    } else if (e.type === 'wave') {
      addBox(e._fullBox || e._box);
    } else if (e.type === 'group') {
      addBox(e._box);
      if (e.label && e._box && (Array.isArray(e.labelPos) || /-outside$/.test(e.labelPos || ''))) {
        addBox(groupLabelBox({ ...e, ...e._box }, estBase));
      }
    } else if (e.type === 'link') {
      if (typeof e.path === 'string' && e.path.trim()) {
        parseSvgPathPolylines(e.path.trim(), 10).forEach(pl => pl.forEach(addPt));
      }
      if (Array.isArray(e.route)) {
        (e.curve ? sampleCurvePts(e.route, 10) : e.route).forEach(addPt);
      }
      if (Array.isArray(e.points)) e.points.forEach(addPt);
      if (Array.isArray(e.labelPos) && e.labelPos.length === 2 && e.label) {
        const sz = e.labelSize || estBase * 0.9;
        const lines = String(e.label).split('\n');
        const lw = Math.max(...lines.map(l => estimateTextWidth(l, sz)));
        const lh = lines.length * sz * 1.25;
        addBox({ x: e.labelPos[0] - lw / 2, y: e.labelPos[1] - lh / 2, w: lw, h: lh });
      }
    }
  }
  if (!Number.isFinite(minX)) {
    minX = 0; minY = 0; maxX = 800; maxY = 600;
  }
  const pad = (data.canvas && isFinNum(data.canvas.pad)) ? data.canvas.pad : 24;
  const w = Math.max(100, round1(maxX - minX));
  const h = Math.max(100, round1(maxY - minY));
  const vb = { x: round1(minX - pad), y: round1(minY - pad), w: round1(w + 2 * pad), h: round1(h + 2 * pad) };
  const base = data.fontSize || clamp(Math.round(vb.w / 68), 12, 22);
  return { vb, base };
}

export function drawNode(ctx, e) {
  const { layers, kinds, base, gMap, txtMap } = ctx;
  const sh = e.shape || 'box';
  const cls = ['el', 'node', `s-${sh}`];
  if (e.sharp) cls.push('is-sharp');
  if (e.dashed) cls.push('is-dashed');
  if (e.double) cls.push('is-double');
  if (e.stack) cls.push('is-stack');

  const g = svgEl('g', { class: cls.join(' '), 'data-id': e.id }, layers.nodes);
  g.style.setProperty('--k', kindVar(kinds, e.kind));
  const { x, y, w, h } = e._box;

  // Multi-instance stacked rear cards behind main shape
  if (e.stack && sh !== 'dot' && sh !== 'brace') {
    const step = clamp(Math.min(w, h) * 0.08, 3, 5);
    for (const k of [2, 1]) {
      drawShapePrimitive(g, sh, { x: x + step * k, y: y - step * k, w, h }, e, 'stack-card');
    }
  }

  // Primary shape
  drawShapePrimitive(g, sh, e._box, e, 'shape');

  let tx = x + w / 2;
  let ty = y + h / 2;
  let solid = false;
  let anchor = 'middle';

  if (sh === 'cylinder') {
    const cyl = buildCylinderGeom(e._box, e.orient);
    svgEl('ellipse', {
      class: 'cyl-cap',
      cx: round1(cyl.capCx),
      cy: round1(cyl.capCy),
      rx: round1(cyl.capRx),
      ry: round1(cyl.capRy),
    }, g);
    tx += cyl.txShift;
    ty += cyl.tyShift;
  } else if (sh === 'xor') {
    const cx = x + w / 2;
    const cy = y + h / 2;
    const rx = w / 2;
    const ry = h / 2;
    const hasInnerLbl = (e.label != null && String(e.label).trim() !== '') || (e.sub != null && String(e.sub).trim() !== '');
    if (!hasInnerLbl) {
      svgEl('path', {
        class: 'xor-cross',
        d: `M${round1(cx - rx)} ${round1(cy)} L${round1(cx + rx)} ${round1(cy)} M${round1(cx)} ${round1(cy - ry)} L${round1(cx)} ${round1(cy + ry)}`,
      }, g);
    } else {
      const sz = e.size || base;
      const lines = String(e.label || '').split('\n');
      const subLines = e.sub != null && String(e.sub) !== '' ? String(e.sub).split('\n') : [];
      const tw = Math.max(
        ...lines.map(l => estimateTextWidth(l, sz)),
        ...(subLines.length ? subLines.map(l => estimateTextWidth(l, sz * 0.72)) : [0])
      );
      const th = lines.length * sz * 1.15 + (subLines.length ? subLines.length * sz * 0.88 : 0);
      const gx = e.vertical ? th / 2 + 5 : tw / 2 + 6;
      const gy = e.vertical ? tw / 2 + 6 : th / 2 + 5;
      const cmds = [];
      if (rx - gx >= 3) {
        cmds.push(`M${round1(cx - rx)} ${round1(cy)} L${round1(cx - gx)} ${round1(cy)}`);
        cmds.push(`M${round1(cx + gx)} ${round1(cy)} L${round1(cx + rx)} ${round1(cy)}`);
      }
      if (ry - gy >= 3) {
        cmds.push(`M${round1(cx)} ${round1(cy - ry)} L${round1(cx)} ${round1(cy - gy)}`);
        cmds.push(`M${round1(cx)} ${round1(cy + gy)} L${round1(cx)} ${round1(cy + ry)}`);
      }
      if (cmds.length) {
        svgEl('path', { class: 'xor-cross', d: cmds.join(' ') }, g);
      }
    }
  } else if (sh === 'chip') {
    const ins = e.inset != null ? e.inset : Math.min(w, h) * 0.17;
    svgEl('rect', { class: 'solid', x: round1(x + ins), y: round1(y + ins), width: round1(w - 2 * ins), height: round1(h - 2 * ins) }, g);
    solid = true;
  }

  // Concentric double border
  if (e.double && sh !== 'dot' && sh !== 'brace') {
    const ins = clamp(Math.min(w, h) * 0.1, 3.5, 6);
    if (w - 2 * ins > 4 && h - 2 * ins > 4) {
      drawShapePrimitive(g, sh, { x: x + ins, y: y + ins, w: w - 2 * ins, h: h - 2 * ins }, e, 'inner-ring');
    }
  }

  const lp = e.labelPos || 'center';
  const size = e.size || base;
  if (sh === 'brace') {
    const dir = e.orient || (h >= w ? 'right' : 'down');
    const lines = e.label != null && String(e.label).trim() !== '' ? String(e.label).split('\n') : [];
    const blockH = lines.length ? lines.length * size + Math.max(0, lines.length - 1) * size * 0.22 : size;
    if (dir === 'right') { tx = x + w + 8; ty = y + h / 2; anchor = 'start'; }
    else if (dir === 'left') { tx = x - 8; ty = y + h / 2; anchor = 'end'; }
    else if (dir === 'down' || dir === 'bottom') { tx = x + w / 2; ty = y + h + 6 + blockH / 2; anchor = 'middle'; }
    else { tx = x + w / 2; ty = y - 6 - blockH / 2; anchor = 'middle'; }
  } else if (sh === 'dot') {
    if (w <= 20 && h <= 20) {
      if (lp === 'bottom') ty = y + h + size * 0.9;
      else ty = y - size * 0.65;
    } else {
      solid = true;
    }
  } else {
    if (lp === 'top') ty = y + size * 1.1;
    else if (lp === 'bottom') ty = y + h - size * 0.9;
  }

  const t = svgEl('text', { class: 'lbl' + (solid ? ' on-solid' : ''), 'text-anchor': anchor }, g);
  if (e.vertical) {
    const deg = e.verticalDir === 'down' ? 90 : -90;
    t.setAttribute('transform', `rotate(${deg} ${round1(tx)} ${round1(ty)})`);
  }
  const hasLabel = (e.label != null && String(e.label) !== '') || (e.sub != null && String(e.sub) !== '');
  if (hasLabel) {
    writeSvgLines(t, e.label, round1(tx), round1(ty), size, e.sub);
  }
  txtMap[e.id] = { t, cur: e.label, size, x: round1(tx), y: round1(ty), sub: e.sub, vertical: Boolean(e.vertical) };

  const m = Math.min(w, h) * 0.18;
  svgEl('line', { class: 'xmark', x1: round1(x + m), y1: round1(y + m), x2: round1(x + w - m), y2: round1(y + h - m) }, g);
  svgEl('line', { class: 'xmark', x1: round1(x + w - m), y1: round1(y + m), x2: round1(x + m), y2: round1(y + h - m) }, g);
  gMap[e.id] = g;
}

export function drawGroup(ctx, e) {
  const { layers, kinds, base, gMap } = ctx;
  const kDef = e.kind != null ? kinds[e.kind] : null;
  const hasColorKind = Boolean(kDef && kDef.slot != null && kDef.slot !== 'neutral');
  const cls = ['el', 'group'];
  if (hasColorKind) cls.push('has-kind');
  if (e.border === 'solid') cls.push('b-solid');
  else if (e.border === 'none') cls.push('b-none');
  if (e.fill === 'tint') cls.push('f-tint');

  const hasExactLabelPt = Array.isArray(e.labelPos) && e.labelPos.length === 2 && isFinNum(e.labelPos[0]) && isFinNum(e.labelPos[1]);
  const pos = typeof e.labelPos === 'string' ? e.labelPos : 'bottom-left';
  const containsCsv = Array.isArray(e.contains) && e.contains.length ? e.contains.join(',') : null;
  const g = svgEl('g', {
    class: cls.join(' '),
    'data-id': e.id,
    'data-label-pos': hasExactLabelPt ? 'point-outside' : pos,
    'data-contains': containsCsv,
    'data-overlay': e.overlay ? '1' : null,
  }, layers.groups);
  g.style.setProperty('--k', kindVar(kinds, e.kind));
  const { x, y, w, h } = e._box;
  if (typeof e.contour === 'string' && e.contour.trim()) {
    svgEl('path', { class: 'frame', d: e.contour.trim() }, g);
  } else {
    svgEl('rect', { class: 'frame', x: round1(x), y: round1(y), width: round1(w), height: round1(h) }, g);
  }
  e._glbl = null;
  e._glblFallback = null;
  if (e.label) {
    const size = e.size || base * 0.95;
    const lines = String(e.label).split('\n');
    const gw = Math.max(...lines.map(s => estimateTextWidth(s, size)));
    const gh = lines.length > 1 ? lines.length * size * 1.22 : size * 1.15;
    if (hasExactLabelPt) {
      const lx = e.labelPos[0];
      const cy = e.labelPos[1];
      const ly = cy + size * 0.34;
      const t = svgEl('text', {
        class: 'glbl',
        'font-size': round1(size),
        'text-anchor': 'middle',
      }, g);
      if (lines.length > 1) {
        writeSvgLines(t, e.label, round1(lx), round1(cy), size);
      } else {
        t.setAttribute('x', round1(lx));
        t.setAttribute('y', round1(ly));
        writeRichSpanContent(t, e.label, size);
      }
      e._glbl = t;
      e._glblFallback = { x: lx - gw / 2, y: cy - gh / 2, w: gw, h: gh };
    } else {
      const p = size * 0.7;
      const left = !/right/.test(pos);
      const top = /top/.test(pos);
      const outside = /-outside$/.test(pos);
      const mid = /^(top|bottom)(-outside)?$/.test(pos);
      const lx = mid ? x + w / 2 : left ? x + p : x + w - p;
      const ly = outside
        ? (top ? y - p - size * 0.25 : y + h + p + size * 0.95)
        : (top ? y + p + size * 0.8 : y + h - p);
      const anchor = mid ? 'middle' : left ? 'start' : 'end';
      const t = svgEl('text', {
        class: 'glbl',
        'font-size': round1(size),
        'text-anchor': anchor,
      }, g);
      if (lines.length > 1) {
        const cy = outside
          ? (top ? y - p - (lines.length * size * 0.6) : y + h + p + (lines.length * size * 0.6))
          : (top ? y + p + (lines.length * size * 0.55) : y + h - p - (lines.length - 1) * size * 0.6);
        writeSvgLines(t, e.label, round1(lx), round1(cy), size);
      } else {
        t.setAttribute('x', round1(lx));
        t.setAttribute('y', round1(ly));
        writeRichSpanContent(t, e.label, size);
      }
      const gx = anchor === 'start' ? lx : anchor === 'end' ? lx - gw : lx - gw / 2;
      e._glbl = t;
      e._glblFallback = { x: gx, y: ly - size * 0.9, w: gw, h: gh };
    }
  }
  gMap[e.id] = g;
}

export function drawLink(ctx, e) {
  const { layers, idx, kinds, base, gMap, wireMap } = ctx;
  const A = e.from != null ? parseEndpoint(e.from) : null;
  const B = e.to != null ? parseEndpoint(e.to) : null;
  const ea = A ? idx[A.id] : null;
  const eb = B ? idx[B.id] : null;
  const ba = ea ? ea._box : null;
  const bb = eb ? eb._box : null;
  const isWaveLink = Boolean((ea && ea.type === 'wave') || (eb && eb.type === 'wave'));

  let rawPath = typeof e.path === 'string' && e.path.trim().length > 0 ? e.path.trim() : null;
  let fallbackWaveGeom = null;
  if (!rawPath && !(Array.isArray(e.route) && e.route.length >= 2) && isWaveLink && ea && eb) {
    fallbackWaveGeom = buildWaveTimingLinkGeometry(e, ea, A, eb, B, {
      baseFontSize: base,
      allWaves: ctx.waves || [],
      shapePortFn: shapePortPoint,
    });
    if (fallbackWaveGeom?.path) rawPath = fallbackWaveGeom.path;
  }

  const hasExactPath = Boolean(rawPath);
  let pts;
  if (hasExactPath) {
    const polys = parseSvgPathPolylines(rawPath, 12);
    pts = polys.length ? polys[0] : [[0, 0], [0, 0]];
  } else if (Array.isArray(e.route) && e.route.length >= 2) {
    pts = dedupePoints(e.route.map(p => [p[0], p[1]]));
  } else if (fallbackWaveGeom?.route) {
    pts = dedupePoints(fallbackWaveGeom.route);
  } else if (ba && bb) {
    const wps = (e.points || []).map(p => [p[0], p[1]]);
    if (A.id === B.id && !wps.length) {
      pts = selfLoopPoints(ba, A, B, base, ea.shape, { orient: ea.orient });
    } else {
      const sa = ea.shape;
      const sb = eb.shape;
      const oa = { orient: ea.orient };
      const ob = { orient: eb.orient };
      const pa = A.side
        ? shapePortPoint(ba, A.side, A.at, sa, oa)
        : shapeRayPoint(ba, wps[0] || (B.side ? shapePortPoint(bb, B.side, B.at, sb, ob) : boxCenter(bb)), sa, oa);
      const pb = B.side
        ? shapePortPoint(bb, B.side, B.at, sb, ob)
        : shapeRayPoint(bb, wps[wps.length - 1] || pa, sb, ob);
      pts = dedupePoints([pa, ...wps, pb]);
    }
  } else {
    pts = [[0, 0], [0, 0]];
  }
  e._from = A ? A.id : null;
  e._to = B ? B.id : null;
  e._pts = pts;
  e._wirePts = hasExactPath ? pts : (e.curve ? sampleCurvePts(pts, 10) : pts);

  const effZ = e.z || (isWaveLink ? 'top' : 'auto');
  const linkLayer = effZ === 'top' && layers.linksTop ? layers.linksTop : layers.links;
  const stName = e.style || 'line';
  const g = svgEl('g', {
    class: `el link s-${stName}`,
    'data-id': e.id,
    ...(e._from ? { 'data-from': e._from } : {}),
    ...(e._to ? { 'data-to': e._to } : {}),
  }, linkLayer);
  g.style.setProperty('--k', kindVar(kinds, e.kind));
  const orthoR = (!hasExactPath && !e.curve && stName !== 'block') ? 6 : 0;
  const d = hasExactPath ? rawPath : pathD(pts, e.curve, orthoR);
  const basePath = svgEl('path', { d, fill: 'none', stroke: 'none' }, g);
  wireMap[e.id] = basePath;
  const exactLen = hasExactPath && e._wirePts.length >= 2 ? polylineLength(e._wirePts) : 0;
  const Lt = exactLen > 0.5 ? exactLen : basePath.getTotalLength();
  const arrowS = base * 0.72;
  const effArrow = e.arrow != null ? e.arrow : (stName === 'block' || isWaveLink ? 'end' : 'none');
  const hasEndArrow = effArrow === 'end' || effArrow === 'both';
  const hasStartArrow = effArrow === 'start' || effArrow === 'both';
  const trimAmt = Lt > 1 ? Math.min(arrowS * 0.62, Lt * 0.25) : 0;
  const dWire = (stName === 'bus' || stName === 'block' || (!hasEndArrow && !hasStartArrow))
    ? d
    : hasExactPath
      ? trimBezierPathD(d, hasStartArrow ? trimAmt : 0, hasEndArrow ? trimAmt : 0)
      : trimPathD(pts, e.curve, hasStartArrow ? trimAmt : 0, hasEndArrow ? trimAmt : 0, orthoR);

  svgEl('path', { class: 'hit', d }, g);
  if (stName === 'bus') {
    const n = e.lanes || 5;
    const gap = e.laneGap || base * 0.25;
    for (let i = 0; i < n; i++) {
      svgEl('path', { class: 'wire lane', d: pathD(offsetPts(pts, (i - (n - 1) / 2) * gap), hasExactPath || e.curve, orthoR) }, g);
    }
  } else if (stName === 'block') {
    const halfW = Math.max(4, e.laneGap || base * 0.36);
    const headHalfW = halfW * 1.95;
    const headLen = halfW * 2.4;
    const blockD = buildBlockArrowD(e._wirePts, halfW, headHalfW, headLen, hasStartArrow, hasEndArrow);
    svgEl('path', { class: 'wire block' + (e.dashed ? ' dashed' : ''), d: blockD || d }, g);
  } else if (stName === 'guide') {
    svgEl('path', { class: 'wire guide' + (e.dashed ? ' dashed' : ''), d: dWire }, g);
  } else {
    svgEl('path', { class: 'wire' + (e.dashed ? ' dashed' : ''), d: dWire }, g);
  }
  svgEl('path', { class: 'flow', d: dWire }, g);
  svgEl('path', { class: 'trace', d: dWire }, g);

  const arrowAt = atEnd => {
    if (!(Lt > 0.5)) return;
    const step = Math.min(arrowS * 0.65, Lt * 0.35);
    let p;
    let q;
    if (exactLen > 0.5) {
      const endPt = atEnd ? e._wirePts[e._wirePts.length - 1] : e._wirePts[0];
      p = { x: endPt[0], y: endPt[1] };
      q = pointAtArcDist(e._wirePts, atEnd ? Math.max(0, exactLen - step) : Math.min(exactLen, step));
    } else {
      p = basePath.getPointAtLength(atEnd ? Lt : 0);
      q = basePath.getPointAtLength(atEnd ? Math.max(0, Lt - step) : Math.min(Lt, step));
    }
    const ang = Math.atan2(p.y - q.y, p.x - q.x);
    const P = (a, r) => `${round1(p.x + Math.cos(a) * r)},${round1(p.y + Math.sin(a) * r)}`;
    svgEl('polygon', {
      class: 'arrow',
      points: `${round1(p.x)},${round1(p.y)} ${P(ang + Math.PI * 0.84, arrowS)} ${P(ang - Math.PI * 0.84, arrowS)}`,
    }, g);
  };
  if (stName !== 'block') {
    if (hasEndArrow) arrowAt(true);
    if (hasStartArrow) arrowAt(false);
  }

  e._llbl = null;
  e._llblFallback = null;
  if (e.label) {
    const size = e.labelSize || base * 0.9;
    const tPos = e.labelAt != null ? e.labelAt : 0.5;
    const effLabelPos =
      (Array.isArray(e.labelPos) && e.labelPos.length === 2 && isFinNum(e.labelPos[0]) && isFinNum(e.labelPos[1]))
        ? e.labelPos
        : (fallbackWaveGeom?.labelPos || null);
    const hasPos = Boolean(effLabelPos);
    let lx;
    let cy;
    let ly;
    if (hasPos) {
      lx = effLabelPos[0];
      cy = effLabelPos[1];
      ly = cy + size * 0.35;
    } else {
      const p = basePath.getPointAtLength(Lt * tPos);
      const off = e.labelOffset || [0, -base * 0.8];
      lx = p.x + off[0];
      cy = p.y + off[1];
      ly = cy + size * 0.35;
    }

    let rotAttr = null;
    if (e.labelRotate) {
      let dx = 0;
      let dy = 0;
      if (hasPos && e.labelAt == null && Array.isArray(e._wirePts) && e._wirePts.length >= 2) {
        let bestD2 = Infinity;
        for (let i = 0; i < e._wirePts.length - 1; i++) {
          const a = e._wirePts[i];
          const b = e._wirePts[i + 1];
          const vx = b[0] - a[0];
          const vy = b[1] - a[1];
          const l2 = vx * vx + vy * vy;
          if (l2 < 1e-6) continue;
          const u = clamp(((lx - a[0]) * vx + (cy - a[1]) * vy) / l2, 0, 1);
          const px = a[0] + vx * u;
          const py = a[1] + vy * u;
          const d2 = (lx - px) * (lx - px) + (cy - py) * (cy - py);
          if (d2 < bestD2) {
            bestD2 = d2;
            dx = vx;
            dy = vy;
          }
        }
      }
      if (Math.hypot(dx, dy) < 1e-4 && Lt > 1) {
        const atLen = Lt * tPos;
        const eps = Math.min(2, Lt * 0.05);
        const p1 = basePath.getPointAtLength(Math.max(0, atLen - eps));
        const p2 = basePath.getPointAtLength(Math.min(Lt, atLen + eps));
        dx = p2.x - p1.x;
        dy = p2.y - p1.y;
      }
      if (Math.hypot(dx, dy) < 1e-4 && Array.isArray(e._wirePts) && e._wirePts.length >= 2) {
        const pn = polylinePointAndNormal(e._wirePts, tPos);
        dx = pn.ny;
        dy = -pn.nx;
      }
      if (Math.hypot(dx, dy) >= 1e-4) {
        let deg = Math.atan2(dy, dx) * 180 / Math.PI;
        while (deg > 90) deg -= 180;
        while (deg < -90) deg += 180;
        rotAttr = `rotate(${round1(deg)} ${round1(lx)} ${round1(cy)})`;
      }
    }

    const lines = String(e.label).split('\n');
    const lw = Math.max(...lines.map(s => estimateTextWidth(s, size)));
    const lh = lines.length > 1
      ? lines.length * size + (lines.length - 1) * size * 0.22 + size * 0.25
      : size * 1.25;

    let bgRect = null;
    if (e.labelBg || (isWaveLink && e.labelBg !== false)) {
      const padX = 5;
      const padY = 2.5;
      bgRect = svgEl('rect', {
        class: 'llbl-bg',
        x: round1(lx - lw / 2 - padX),
        y: round1(cy - lh / 2 - padY),
        width: round1(lw + padX * 2),
        height: round1(lh + padY * 2),
        rx: 4,
      }, g);
      if (rotAttr) bgRect.setAttribute('transform', rotAttr);
    }

    const t = svgEl('text', {
      class: 'llbl',
      x: round1(lx),
      y: round1(ly),
      'text-anchor': 'middle',
      'font-size': round1(size),
    }, g);
    if (rotAttr) t.setAttribute('transform', rotAttr);

    if (lines.length > 1) {
      t.removeAttribute('x');
      t.removeAttribute('y');
      writeSvgLines(t, e.label, round1(lx), round1(cy), size);
    } else {
      writeRichSpanContent(t, e.label, size);
    }

    if (bgRect && typeof t.getBBox === 'function') {
      try {
        const bb = t.getBBox();
        if (bb && bb.width > 0 && bb.height > 0) {
          const padX = 4;
          const padY = 2;
          bgRect.setAttribute('x', round1(bb.x - padX));
          bgRect.setAttribute('y', round1(bb.y - padY));
          bgRect.setAttribute('width', round1(bb.width + padX * 2));
          bgRect.setAttribute('height', round1(bb.height + padY * 2));
        }
      } catch (_) { /* ignore */ }
    }

    e._llbl = t;
    e._llblFallback = { x: lx - lw / 2, y: cy - lh / 2, w: lw, h: lh };
  }
  gMap[e.id] = g;
}

export function drawLabel(ctx, e) {
  const { layers, base, gMap, txtMap } = ctx;
  const size = e.size || base * 0.9;
  const lx = isFinNum(e.x) ? e.x : 0;
  const ly = isFinNum(e.y) ? e.y : 0;
  const txt = e.text != null ? e.text : (e.label != null ? e.label : '');
  const anchor = e.anchor || 'middle';
  const g = svgEl('g', { class: 'el', 'data-id': e.id }, layers.labels);
  const t = svgEl('text', {
    class: 'label' + (e.strong ? ' strong' : ''),
    'font-size': round1(size),
    'text-anchor': anchor,
  }, g);
  const lines = String(txt).split('\n');
  if (lines.length > 1) {
    writeSvgLines(t, txt, round1(lx), round1(ly), size);
    const w = Math.max(0, ...lines.map(s => estimateTextWidth(s, size)));
    const h = lines.length * size + (lines.length - 1) * size * 0.22;
    const ax = anchor === 'start' ? lx : anchor === 'end' ? lx - w : lx - w / 2;
    e._box = { x: ax, y: ly - h / 2, w, h };
  } else {
    t.setAttribute('x', round1(lx));
    t.setAttribute('y', round1(ly));
    writeRichSpanContent(t, txt, size);
    const w = estimateTextWidth(txt, size);
    const ax = anchor === 'start' ? lx : anchor === 'end' ? lx - w : lx - w / 2;
    e._box = { x: ax, y: ly - size, w, h: size * 1.2 };
  }
  txtMap[e.id] = { t, cur: txt, plain: true, x: round1(lx), y: round1(ly), size };
  gMap[e.id] = g;
}

export function computeGroupMemberships(data, idx, groups) {
  const eps = 1e-6;
  const isStrictlyContained = (inner, outer, outerArea) => (
    inner &&
    inner.x >= outer.x - eps &&
    inner.y >= outer.y - eps &&
    inner.x + inner.w <= outer.x + outer.w + eps &&
    inner.y + inner.h <= outer.y + outer.h + eps &&
    inner.w * inner.h < outerArea - eps
  );

  for (const g of groups) {
    const m = new Set();
    if (Array.isArray(g.contains)) {
      for (const cid of g.contains) {
        if (cid !== g.id && idx[cid]) m.add(cid);
      }
    } else if (g._box) {
      const gb = g._box;
      const gArea = gb.w * gb.h;
      for (const e of data.elements) {
        if (e === g) continue;
        if (e.type === 'node' || e.type === 'group' || e.type === 'wave') {
          if (isStrictlyContained(e._box, gb, gArea)) m.add(e.id);
        } else if (e.type === 'label' && !e.attach) {
          if (isStrictlyContained(e._box, gb, gArea)) m.add(e.id);
        }
      }
    }
    g._members = m;
  }

  const expandMembers = (g, seen) => {
    const res = new Set(g._members);
    seen.add(g.id);
    for (const mid of [...res]) {
      const sub = idx[mid];
      if (sub && sub.type === 'group' && !seen.has(sub.id)) {
        for (const dm of expandMembers(sub, seen)) res.add(dm);
      }
    }
    seen.delete(g.id);
    return res;
  };

  for (const g of groups) {
    g._members = expandMembers(g, new Set());
    for (const e of data.elements) {
      if (e.type === 'link' && e._from && e._to && g._members.has(e._from) && g._members.has(e._to)) {
        g._members.add(e.id);
      }
    }
  }
}

export function attachGlossaryTooltips(data, gMap, kinds, gloss, tipEl, placeTip) {
  const normGloss = Object.create(null);
  if (gloss && typeof gloss === 'object') {
    for (const k in gloss) {
      const nk = String(k).replace(/\s*\r?\n\s*/g, ' ').trim();
      if (!(nk in normGloss)) normGloss[nk] = gloss[k];
      const pk = stripRichMarkers(nk);
      if (!(pk in normGloss)) normGloss[pk] = gloss[k];
    }
  }

  data.elements.forEach(e => {
    const rawLbl = e.label != null ? String(e.label) : (e.text != null ? String(e.text) : '');
    const normLbl = rawLbl.replace(/\s*\r?\n\s*/g, ' ').trim();
    const plainLbl = stripRichMarkers(normLbl);
    const tip =
      e.tip ||
      (rawLbl && (gloss[rawLbl] || normGloss[normLbl] || normGloss[plainLbl])) ||
      gloss[e.id] ||
      (e.kind != null ? gloss[e.kind] : null);
    const g = gMap[e.id];
    if (!tip || !g) return;
    const term =
      e.term ||
      (plainLbl || (kinds[e.kind] && kinds[e.kind].name) || e.id);
    g.setAttribute('data-tip', term);
    const show = ev => {
      tipEl.querySelector('b').textContent = term;
      tipEl.querySelector('span').textContent = tip;
      tipEl.classList.add('show');
      placeTip(ev);
    };
    g.addEventListener('mouseenter', show);
    g.addEventListener('mousemove', ev => placeTip(ev));
    g.addEventListener('mouseleave', () => tipEl.classList.remove('show'));
    g.addEventListener('click', ev => { ev.stopPropagation(); show(ev); });
  });
}

export function renderDiagramSvg({ svg, data, idx, kinds, gloss, vb, base, tipEl, placeTip }) {
  svg.textContent = '';
  svg.setAttribute('viewBox', `${vb.x} ${vb.y} ${vb.w} ${vb.h}`);
  if (svg.classList) {
    svg.classList.toggle('is-tall', vb.w > 0 && (vb.h / vb.w) > 1.35);
  }
  const layers = {
    regions: svgEl('g', { class: 'L-regions' }, svg),
    groups: svgEl('g', { class: 'L-groups' }, svg),
    links: svgEl('g', { class: 'L-links' }, svg),
    nodes: svgEl('g', { class: 'L-nodes' }, svg),
    linksTop: svgEl('g', { class: 'L-links-top' }, svg),
    labels: svgEl('g', { class: 'L-labels' }, svg),
    tokens: svgEl('g', { class: 'L-tokens' }, svg),
    badges: svgEl('g', { class: 'L-badges' }, svg),
    notes: svgEl('g', { class: 'L-notes' }, svg),
  };
  const gMap = {};
  const wireMap = {};
  const txtMap = {};
  const waves = data.elements.filter(e => e.type === 'wave');
  const ctx = { layers, idx, kinds, base, gMap, wireMap, txtMap, waves };

  const groups = data.elements.filter(e => e.type === 'group');
  [...groups].sort((a, b) => (b._box.w * b._box.h) - (a._box.w * a._box.h)).forEach(e => drawGroup(ctx, e));
  if (waves.length) drawWaveBandsGrid(ctx, waves);
  data.elements.forEach(e => { if (e.type === 'node') drawNode(ctx, e); });
  waves.forEach(e => drawWave(ctx, e));
  data.elements.forEach(e => { if (e.type === 'link') drawLink(ctx, e); });
  data.elements.forEach(e => { if (e.type === 'label') drawLabel(ctx, e); });

  computeGroupMemberships(data, idx, groups);
  attachGlossaryTooltips(data, gMap, kinds, gloss, tipEl, placeTip);

  return { layers, gMap, wireMap, txtMap };
}

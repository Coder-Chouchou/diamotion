// Shared pure layout helpers used across faithful, manual, and ELK engines.
// ZERO node:* imports, ZERO elkjs, ZERO DOM globals.
import { arr, isFinNum, round1, parseEndpoint } from '../core/model.mjs';
import {
  estimateBoldWidth,
  measureTextBlock,
  labelCoordsToBox,
  estimateFreeLabelBox,
  groupLabelBox,
} from '../core/text.mjs';
import {
  boxesOverlap,
  shapePortPoint,
  shapeRayPoint,
  selfLoopPoints,
  waveBox,
  sampleCurvePts,
  dedupePoints,
  polylinePointAndNormal,
} from '../core/geometry.mjs';

export function dedupeRoute(pts) {
  return dedupePoints(pts, { minDist: 0.25, round: true });
}

export function sampleRoute(pts, curve, perSeg = 14) {
  if (!Array.isArray(pts) || pts.length === 0) return [];
  return curve && pts.length >= 3 ? sampleCurvePts(pts, perSeg) : pts;
}

export function estimateNodeSize(e, baseFontSize) {
  const size = isFinNum(e.size) && e.size > 0 ? e.size : baseFontSize;
  const sh = e.shape || 'box';
  const hasLabel =
    (e.label != null && String(e.label) !== '') ||
    (e.sub != null && String(e.sub) !== '');
  const raw = measureTextBlock(e.label ?? '', e.sub, size);
  const textW = e.vertical ? raw.textH : raw.textW;
  const textH = e.vertical ? raw.textW : raw.textH;

  let estW;
  let estH;
  if (sh === 'dot') {
    if (!hasLabel) {
      estW = Math.max(isFinNum(e.w) && e.w > 0 ? e.w : 10, 8);
      estH = Math.max(isFinNum(e.h) && e.h > 0 ? e.h : 10, 8);
      const minW = isFinNum(e.minW) ? e.minW : 0;
      const minH = isFinNum(e.minH) ? e.minH : 0;
      return {
        w: Math.ceil(Math.max(estW, minW)),
        h: Math.ceil(Math.max(estH, minH)),
      };
    }
    const needW = textW + Math.max(16, size * 0.9);
    const needH = textH + Math.max(14, size * 0.8);
    estW = Math.max(needW * 1.48, 68);
    estH = Math.max(needH * 1.48, 68);
    if (estW < estH) estW = estH;
  } else if (sh === 'xor') {
    if (!hasLabel) {
      const d = Math.max(size * 2.0, 28);
      estW = d;
      estH = d;
    } else {
      const needW = textW + Math.max(16, size * 0.9);
      const needH = textH + Math.max(14, size * 0.8);
      const dMin = Math.max(size * 2.0, 28);
      estW = Math.max(needW * 1.48, dMin);
      estH = Math.max(needH * 1.48, dMin);
      if (estW < estH) estW = estH;
    }
  } else if (sh === 'brace') {
    const isHoriz = e.orient === 'up' || e.orient === 'down';
    estW = isHoriz ? 64 : 18;
    estH = isHoriz ? 18 : 64;
  } else if (sh === 'mux') {
    const isVertMux = e.orient === 'up' || e.orient === 'down';
    if (isVertMux) {
      const padX = Math.max(24, size * 1.5);
      const padY = Math.max(16, size * 1.0);
      estW = Math.max(textW / 0.65 + padX, textW + padX * 2, 92);
      estH = Math.max(textH + padY * 2, 54);
    } else {
      const padX = Math.max(20, size * 1.25);
      const padY = Math.max(20, size * 1.25);
      estW = Math.max(textW + padX * 2, 72);
      estH = Math.max(textH / 0.65 + padY, textH + padY * 2, 64);
    }
  } else if (sh === 'hexagon') {
    const padX = Math.max(18, size * 1.15);
    const padY = Math.max(13, size * 0.82);
    const taper = Math.max(24, size * 1.4);
    if (e.orient === 'up' || e.orient === 'down') {
      estW = Math.max(textW + padX * 2, 76);
      estH = Math.max(textH + padY * 2 + taper, 64);
    } else {
      estW = Math.max(textW + padX * 2 + taper, 96);
      estH = Math.max(textH + padY * 2, 44);
    }
  } else if (sh === 'cylinder') {
    const padX = Math.max(18, size * 1.15);
    const padY = Math.max(13, size * 0.82);
    const capPad = Math.max(20, size * 1.1);
    estW = Math.max(textW + padX * 2, 80);
    estH = Math.max(textH + padY * 2 + capPad, 64);
  } else if (e.vertical && (sh === 'box' || sh === 'round' || sh === 'pill' || sh === 'tag')) {
    const padX = Math.max(10, size * 0.65);
    const padY = Math.max(14, size * 0.95);
    estW = Math.max(textW + padX * 2, 34);
    estH = Math.max(textH + padY * 2, sh === 'pill' ? textH + estW : 96);
  } else if (sh === 'chip') {
    if (isFinNum(e.inset) && e.inset >= 0) {
      const innerW = Math.max(textW + Math.max(24, size * 1.4), 48);
      const innerH = Math.max(textH + Math.max(20, size * 1.2), 36);
      estW = innerW + 2 * e.inset;
      estH = innerH + 2 * e.inset;
    } else {
      // dg-player uses inset = min(w, h) * 0.17 => inner >= 0.66 * outer
      const innerW = Math.max(textW + Math.max(26, size * 1.5), 54);
      const innerH = Math.max(textH + Math.max(22, size * 1.3), 42);
      estW = Math.max(innerW / 0.66, 96);
      estH = Math.max(innerH / 0.66, 76);
    }
  } else if (sh === 'diamond') {
    // Inscribed box inside a diamond satisfies (tw / W) + (th / H) <= 1.
    // Enforce conservative <= 0.84 so SVG text bbox stays strictly inside the polygon.
    const needW = textW + Math.max(16, size * 0.9);
    const needH = textH + Math.max(12, size * 0.7);
    estW = Math.max(needW * 1.65 + 20, 112);
    estH = Math.max(needH * 2.35 + 20, 74);
    const ratio = needW / estW + needH / estH;
    if (ratio > 0.84) {
      const scale = ratio / 0.82;
      estW *= scale;
      estH *= scale;
    }
  } else if (sh === 'circle') {
    // Inscribed box inside an ellipse satisfies (tw / W)^2 + (th / H)^2 <= 1.
    const needW = textW + Math.max(16, size * 0.9);
    const needH = textH + Math.max(14, size * 0.8);
    estW = Math.max(needW * 1.48, 68);
    estH = Math.max(needH * 1.48, 68);
    if (estW < estH) estW = estH;
  } else if (sh === 'pill') {
    estH = Math.max(textH + Math.max(18, size * 1.2), 40);
    // Semicircular ends consume h/2 on each side => add full estH horizontally.
    estW = Math.max(textW + estH + Math.max(14, size * 0.8), 88);
  } else if (sh === 'round') {
    const padX = Math.max(22, size * 1.35);
    const padY = Math.max(14, size * 0.85);
    estW = Math.max(textW + padX * 2, 84);
    estH = Math.max(textH + padY * 2, 44);
  } else if (sh === 'tag') {
    const padX = Math.max(16, size * 1.0);
    const padY = Math.max(10, size * 0.65);
    estW = Math.max(textW + padX * 2, 64);
    estH = Math.max(textH + padY * 2, 32);
  } else {
    // Default 'box'
    const padX = Math.max(18, size * 1.15);
    const padY = Math.max(13, size * 0.82);
    estW = Math.max(textW + padX * 2, 76);
    estH = Math.max(textH + padY * 2, 42);
  }

  if (hasLabel && sh !== 'brace' && !e.vertical && (e.labelPos === 'top' || e.labelPos === 'bottom')) {
    estH = Math.max(estH, textH + size * 1.9);
  }

  const minW = isFinNum(e.minW) ? e.minW : 0;
  const minH = isFinNum(e.minH) ? e.minH : 0;
  const w = isFinNum(e.w) && e.w > 0 ? Math.max(e.w, minW) : Math.ceil(Math.max(estW, minW));
  const h = isFinNum(e.h) && e.h > 0 ? Math.max(e.h, minH) : Math.ceil(Math.max(estH, minH));
  return { w, h };
}

export function estimateEdgeLabelSize(e, baseFontSize) {
  const size = isFinNum(e.labelSize) && e.labelSize > 0 ? e.labelSize : baseFontSize * 0.9;
  const lines = String(e.label).split('\n');
  let maxW = 0;
  for (const l of lines) maxW = Math.max(maxW, estimateBoldWidth(l, size));
  return {
    w: Math.ceil(maxW + 14),
    h: Math.ceil(lines.length * size * 1.28 + 10),
  };
}

export function resolveGroupPadding(e, defaultPad, baseFontSize, defaultLabelPos) {
  const basePad = e.border === 'none' ? 0 : defaultPad;
  const raw = e.pad;
  let top = basePad;
  let right = basePad;
  let bottom = basePad;
  let left = basePad;
  if (isFinNum(raw)) {
    top = right = bottom = left = raw;
  } else if (raw && typeof raw === 'object') {
    if (isFinNum(raw.top)) top = raw.top;
    if (isFinNum(raw.right)) right = raw.right;
    if (isFinNum(raw.bottom)) bottom = raw.bottom;
    if (isFinNum(raw.left)) left = raw.left;
  }

  let labelMinW = 0;
  let labelPos = e.labelPos || null;
  if (e.label) {
    if (!labelPos) labelPos = defaultLabelPos;
    const isOutside = /-outside$/.test(labelPos);
    if (!isOutside) {
      const gSize = isFinNum(e.size) && e.size > 0 ? e.size : baseFontSize * 0.95;
      const labelMargin = gSize * 0.7;
      const labelBand = Math.ceil(gSize * 2.15 + 12);
      const isTop = /top/.test(labelPos);
      if (isTop) top = Math.max(top, labelBand);
      else bottom = Math.max(bottom, labelBand);
      labelMinW = Math.ceil(estimateBoldWidth(e.label, gSize) + labelMargin * 2 + 18);
    }
  }
  return { top, right, bottom, left, labelMinW, labelPos };
}

/**
 * Single unified recursive group wrapper for `contains: [...]` groups lacking full numeric x/y/w/h.
 * Shared by faithful and manual layout engines.
 */
export function resolveGroupBoxes(
  elements,
  byId,
  {
    defaultPad = 24,
    baseFontSize = 16,
    defaultLabelPos = 'bottom-left',
    assignLabelPos = false,
  } = {}
) {
  const visiting = new Set();

  function resolveOne(g) {
    if (isFinNum(g.x) && isFinNum(g.y) && isFinNum(g.w) && isFinNum(g.h)) {
      return { x: g.x, y: g.y, w: g.w, h: g.h };
    }
    if (!Array.isArray(g.contains) || g.contains.length === 0 || visiting.has(g.id)) {
      return null;
    }
    visiting.add(g.id);
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const cid of g.contains) {
      const child = byId.get(cid);
      if (!child) continue;
      const ct = child.type || 'node';
      let box = null;
      if (ct === 'group') {
        box = resolveOne(child);
      } else if (ct === 'node' && isFinNum(child.x) && isFinNum(child.y) && isFinNum(child.w) && isFinNum(child.h)) {
        box = { x: child.x, y: child.y, w: child.w, h: child.h };
      } else if (ct === 'label' && isFinNum(child.x) && isFinNum(child.y)) {
        box = labelCoordsToBox(child, baseFontSize);
      } else if (ct === 'wave' && isFinNum(child.x) && isFinNum(child.y)) {
        box = waveBox(child, baseFontSize);
      }
      if (box) {
        minX = Math.min(minX, box.x);
        minY = Math.min(minY, box.y);
        maxX = Math.max(maxX, box.x + box.w);
        maxY = Math.max(maxY, box.y + box.h);
      }
    }
    visiting.delete(g.id);
    if (!Number.isFinite(minX)) return null;

    const padInfo = resolveGroupPadding(g, defaultPad, baseFontSize, defaultLabelPos);
    if (assignLabelPos && g.label && !g.labelPos) g.labelPos = padInfo.labelPos;
    let gx = minX - padInfo.left;
    let gy = minY - padInfo.top;
    let gw = (maxX - minX) + padInfo.left + padInfo.right;
    let gh = (maxY - minY) + padInfo.top + padInfo.bottom;
    const minW = Math.max(padInfo.labelMinW, isFinNum(g.minW) ? g.minW : 0);
    const minH = isFinNum(g.minH) ? g.minH : 0;
    if (gw < minW) {
      gx -= (minW - gw) / 2;
      gw = minW;
    }
    if (gh < minH) {
      gy -= (minH - gh) / 2;
      gh = minH;
    }
    g.x = round1(gx);
    g.y = round1(gy);
    g.w = round1(gw);
    g.h = round1(gh);
    return { x: g.x, y: g.y, w: g.w, h: g.h };
  }

  for (const e of elements) {
    if (e && e.type === 'group' && Array.isArray(e.contains) && e.contains.length > 0) {
      resolveOne(e);
    }
  }
}

export function resolveLinkGeometry(e, byId, baseFontSize) {
  if (!e || e.type !== 'link') return null;
  if (Array.isArray(e.route) && e.route.length >= 2) {
    return dedupeRoute(e.route);
  }
  if (e.from == null || e.to == null) return null;
  const A = parseEndpoint(e.from);
  const B = parseEndpoint(e.to);
  const ea = byId.get(A.id);
  const eb = byId.get(B.id);
  if (!ea || !eb || !isFinNum(ea.x) || !isFinNum(ea.y) || !isFinNum(eb.x) || !isFinNum(eb.y)) {
    return null;
  }
  const ba = { x: ea.x, y: ea.y, w: ea.w, h: ea.h };
  const bb = { x: eb.x, y: eb.y, w: eb.w, h: eb.h };
  const optA = ea.orient ? { orient: ea.orient } : undefined;
  const optB = eb.orient ? { orient: eb.orient } : undefined;
  const wps = Array.isArray(e.points) ? e.points.map(p => [p[0], p[1]]) : [];
  if (A.id === B.id && !wps.length) {
    return dedupeRoute(selfLoopPoints(ba, A, B, baseFontSize, ea.shape, optA));
  }
  const targetA = wps[0] || (B.side ? shapePortPoint(bb, B.side, B.at, eb.shape, optB) : [bb.x + bb.w / 2, bb.y + bb.h / 2]);
  const pa = A.side ? shapePortPoint(ba, A.side, A.at, ea.shape, optA) : shapeRayPoint(ba, targetA, ea.shape, optA);
  const pb = B.side ? shapePortPoint(bb, B.side, B.at, eb.shape, optB) : shapeRayPoint(bb, wps[wps.length - 1] || pa, eb.shape, optB);
  return dedupeRoute([pa, ...wps, pb]);
}

export function collectFixedObstacles(elements, baseFontSize, { includeLabels = false } = {}) {
  const obstacles = [];
  for (const e of elements) {
    if (!e || typeof e !== 'object') continue;
    const t = e.type || 'node';
    if (t === 'node' && isFinNum(e.x) && isFinNum(e.y) && isFinNum(e.w) && isFinNum(e.h)) {
      obstacles.push({ x: e.x, y: e.y, w: e.w, h: e.h });
    } else if (t === 'wave' && isFinNum(e.x) && isFinNum(e.y)) {
      const wb = waveBox(e, baseFontSize);
      if (wb) obstacles.push(wb);
    } else if (t === 'group') {
      const gb = groupLabelBox(e, baseFontSize);
      if (gb) obstacles.push(gb);
    } else if (includeLabels && t === 'label' && isFinNum(e.x) && isFinNum(e.y)) {
      obstacles.push(labelCoordsToBox(e, baseFontSize));
    }
  }
  return obstacles;
}

export function placeAttachedLabels(out, byId, baseFontSize, occupiedBoxes) {
  for (const e of out.elements) {
    if (!e || e.type !== 'label' || !e.attach) continue;
    if (isFinNum(e.x) && isFinNum(e.y)) continue;
    const target = byId.get(e.attach);
    const info = estimateFreeLabelBox(e, baseFontSize);
    if (!target) {
      e.x = 0;
      e.y = 0;
      continue;
    }

    const prefSide = e.side || null;
    const candidates = [];
    const targetType = target.type || 'node';
    if (targetType === 'link' && Array.isArray(target.route) && target.route.length >= 2) {
      const sampled = sampleRoute(target.route, target.curve, 14);
      const { x, y, nx, ny } = polylinePointAndNormal(sampled, isFinNum(e.labelAt) ? e.labelAt : 0.5);
      const dist = Math.max(info.h * 0.85, info.size * 1.15);
      const sideMap = {
        top: { cx: x, cy: y - dist, side: 'top' },
        bottom: { cx: x, cy: y + dist, side: 'bottom' },
        right: { cx: x + info.w / 2 + 10, cy: y, side: 'right' },
        left: { cx: x - info.w / 2 - 10, cy: y, side: 'left' },
      };
      if (prefSide && sideMap[prefSide]) candidates.push(sideMap[prefSide]);
      candidates.push(
        { cx: x + nx * dist, cy: y + ny * dist, side: null },
        { cx: x - nx * dist, cy: y - ny * dist, side: null },
        sideMap.top,
        sideMap.bottom,
        sideMap.right,
        sideMap.left
      );
    } else if ((targetType === 'node' || targetType === 'group') && isFinNum(target.x) && isFinNum(target.y)) {
      const cx = target.x + target.w / 2;
      const cy = target.y + target.h / 2;
      const gap = Math.max(10, info.size * 0.75);
      const sideMap = {
        bottom: { cx, cy: target.y + target.h + gap + info.h / 2, side: 'bottom' },
        top: { cx, cy: target.y - gap - info.h / 2, side: 'top' },
        right: { cx: target.x + target.w + gap + info.w / 2, cy, side: 'right' },
        left: { cx: target.x - gap - info.w / 2, cy, side: 'left' },
      };
      const order = prefSide && sideMap[prefSide]
        ? [prefSide, ...['bottom', 'top', 'right', 'left'].filter(s => s !== prefSide)]
        : ['bottom', 'top', 'right', 'left'];
      for (const s of order) candidates.push(sideMap[s]);
    } else if (targetType === 'wave' && isFinNum(target.x) && isFinNum(target.y)) {
      const wb = waveBox(target, baseFontSize);
      if (wb) {
        const cx = wb.x + wb.w / 2;
        const cy = wb.y + wb.h / 2;
        const gap = Math.max(10, info.size * 0.75);
        const sideMap = {
          bottom: { cx, cy: wb.y + wb.h + gap + info.h / 2, side: 'bottom' },
          top: { cx, cy: wb.y - gap - info.h / 2, side: 'top' },
          right: { cx: wb.x + wb.w + gap + info.w / 2, cy, side: 'right' },
          left: { cx: wb.x - gap - info.w / 2, cy, side: 'left' },
        };
        const order = prefSide && sideMap[prefSide]
          ? [prefSide, ...['bottom', 'top', 'right', 'left'].filter(s => s !== prefSide)]
          : ['bottom', 'top', 'right', 'left'];
        for (const s of order) candidates.push(sideMap[s]);
      }
    } else if (targetType === 'label' && isFinNum(target.x) && isFinNum(target.y)) {
      candidates.push({ cx: target.x, cy: target.y + info.h + 4, side: 'bottom' });
    }

    let chosen = candidates[0] || { cx: 0, cy: 0, side: null };
    for (const c of candidates) {
      const box = { x: c.cx - info.w / 2, y: c.cy - info.h / 2, w: info.w, h: info.h };
      if (!occupiedBoxes.some(ob => boxesOverlap(box, ob, 3))) {
        chosen = c;
        break;
      }
    }
    if (!e.anchor) {
      if (chosen.side === 'right') e.anchor = 'start';
      else if (chosen.side === 'left') e.anchor = 'end';
    }
    const anchor = e.anchor || 'middle';
    const ox = Array.isArray(e.labelOffset) && isFinNum(e.labelOffset[0])
      ? e.labelOffset[0]
      : (isFinNum(e.dx) ? e.dx : 0);
    const oy = Array.isArray(e.labelOffset) && isFinNum(e.labelOffset[1])
      ? e.labelOffset[1]
      : (isFinNum(e.dy) ? e.dy : 0);
    const finalCx = chosen.cx + ox;
    const finalCy = chosen.cy + oy;
    e.x = round1(
      anchor === 'start' ? finalCx - info.w / 2 : anchor === 'end' ? finalCx + info.w / 2 : finalCx
    );
    e.y = round1(info.multiLine ? finalCy : finalCy + info.size * 0.35);
    occupiedBoxes.push({ x: finalCx - info.w / 2, y: finalCy - info.h / 2, w: info.w, h: info.h });
  }
}

export function collectShownIds(scenes) {
  const shown = new Set();
  if (!Array.isArray(scenes)) return shown;
  for (const sc of scenes) {
    if (!sc || !Array.isArray(sc.steps)) continue;
    for (const st of sc.steps) {
      if (!st || typeof st !== 'object') continue;
      for (const id of arr(st.show)) {
        if (typeof id === 'string' && id) shown.add(id);
      }
    }
  }
  return shown;
}

export function computeDiagramBounds(
  elements,
  baseFontSize,
  {
    scenes = null,
    shownIds = null,
    includeGroupLabels = false,
    sampleCurves = true,
    sampledRoutes = null,
    edgeLabelDims = null,
    includeLinkStrokePad = true,
    lineStrokePadMin = 8,
    lineStrokePadFactor = 0.55,
    expandLinkLabelBox = true,
    includeUnlabeledPos = false,
    includePointsFallback = true,
  } = {}
) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const shownSet = shownIds instanceof Set ? shownIds : collectShownIds(scenes);

  const expand = (x0, y0, x1, y1) => {
    if (isFinNum(x0) && isFinNum(y0)) {
      minX = Math.min(minX, x0);
      minY = Math.min(minY, y0);
    }
    if (isFinNum(x1) && isFinNum(y1)) {
      maxX = Math.max(maxX, x1);
      maxY = Math.max(maxY, y1);
    }
  };

  for (const e of elements) {
    if (!e || typeof e !== 'object') continue;
    if (e.hidden === true && !shownSet.has(e.id)) continue;
    const t = e.type || 'node';
    if ((t === 'node' || t === 'group') && isFinNum(e.x) && isFinNum(e.y) && isFinNum(e.w) && isFinNum(e.h)) {
      expand(e.x, e.y, e.x + e.w, e.y + e.h);
      const isOutsideGroupLabel = t === 'group' && typeof e.labelPos === 'string' && /-outside$/.test(e.labelPos);
      if ((includeGroupLabels || isOutsideGroupLabel) && t === 'group') {
        const gb = groupLabelBox(e, baseFontSize);
        if (gb) expand(gb.x, gb.y, gb.x + gb.w, gb.y + gb.h);
      }
    } else if (t === 'wave' && isFinNum(e.x) && isFinNum(e.y)) {
      const wb = waveBox(e, baseFontSize);
      if (wb) expand(wb.x, wb.y, wb.x + wb.w, wb.y + wb.h);
    } else if (t === 'link') {
      let pts = null;
      if (sampledRoutes && sampledRoutes.has(e.id)) {
        pts = sampledRoutes.get(e.id);
      } else if (Array.isArray(e.route)) {
        pts = sampleCurves ? sampleRoute(e.route, e.curve, 14) : e.route;
      } else if (includePointsFallback && Array.isArray(e.points)) {
        pts = sampleCurves ? sampleRoute(e.points, e.curve, 14) : e.points;
      }
      if (Array.isArray(pts) && pts.length > 0) {
        const strokePad = !includeLinkStrokePad
          ? 0
          : e.style === 'bus'
            ? ((e.lanes || 5) * (e.laneGap || baseFontSize * 0.25)) / 2 + 4
            : Math.max(lineStrokePadMin, baseFontSize * lineStrokePadFactor);
        for (const p of pts) {
          if (Array.isArray(p) && isFinNum(p[0]) && isFinNum(p[1])) {
            expand(p[0] - strokePad, p[1] - strokePad, p[0] + strokePad, p[1] + strokePad);
          }
        }
      }
      if (Array.isArray(e.labelPos) && e.labelPos.length === 2 && isFinNum(e.labelPos[0]) && isFinNum(e.labelPos[1])) {
        if (expandLinkLabelBox) {
          const dims =
            (edgeLabelDims && edgeLabelDims.get(e.id)) ||
            (e.label ? estimateEdgeLabelSize(e, baseFontSize) : null);
          if (dims) {
            expand(
              e.labelPos[0] - dims.w / 2,
              e.labelPos[1] - dims.h / 2,
              e.labelPos[0] + dims.w / 2,
              e.labelPos[1] + dims.h / 2
            );
          } else if (includeUnlabeledPos) {
            expand(e.labelPos[0], e.labelPos[1], e.labelPos[0], e.labelPos[1]);
          }
        } else {
          expand(e.labelPos[0], e.labelPos[1], e.labelPos[0], e.labelPos[1]);
        }
      }
    } else if (t === 'label' && isFinNum(e.x) && isFinNum(e.y)) {
      const b = labelCoordsToBox(e, baseFontSize);
      expand(b.x, b.y, b.x + b.w, b.y + b.h);
    }
  }

  if (!Number.isFinite(minX)) {
    return { minX: 0, minY: 0, maxX: 400, maxY: 300, empty: true };
  }
  return { minX, minY, maxX, maxY, empty: false };
}

export function shiftDiagram(elements, dx, dy, { includePoints = false } = {}) {
  for (const e of elements) {
    if (!e || typeof e !== 'object') continue;
    const t = e.type || 'node';
    if ((t === 'node' || t === 'group' || t === 'wave') && isFinNum(e.x) && isFinNum(e.y)) {
      e.x = round1(e.x + dx);
      e.y = round1(e.y + dy);
    } else if (t === 'link') {
      if (Array.isArray(e.route)) {
        e.route = e.route.map(p => [round1(p[0] + dx), round1(p[1] + dy)]);
      }
      if (includePoints && Array.isArray(e.points)) {
        e.points = e.points.map(p => [round1(p[0] + dx), round1(p[1] + dy)]);
      }
      if (Array.isArray(e.labelPos) && e.labelPos.length === 2) {
        e.labelPos = [round1(e.labelPos[0] + dx), round1(e.labelPos[1] + dy)];
      }
    } else if (t === 'label' && isFinNum(e.x) && isFinNum(e.y)) {
      e.x = round1(e.x + dx);
      e.y = round1(e.y + dy);
    }
  }
}

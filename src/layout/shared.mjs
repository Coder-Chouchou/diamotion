// Shared pure layout helpers used across faithful, manual, grid, sequence, graphviz, and ELK engines:
// intrinsic node sizing, recursive `contains` group wrapping, link geometry, and attached label placement.
// ZERO node:* imports, ZERO elkjs / @viz-js/viz, ZERO DOM globals.
import { computeAlignedOffsets, isFinNum, parseEndpoint, round1 } from '../core/model.mjs';
import {
  barLabelBox,
  estimateBoldWidth,
  estimateFreeLabelBox,
  groupLabelBox,
  labelCoordsToBox,
  measureTextBlock,
} from '../core/text.mjs';
import {
  boxesOverlap,
  polylinePointAndNormal,
  selfLoopPoints,
  shapePortPoint,
  shapeRayPoint,
  waveBox,
} from '../core/geometry.mjs';
import {
  collectShownIds,
  computeDiagramBounds,
  dedupeRoute,
  estimateEdgeLabelSize,
  normalizeDiagramCanvas,
  sampleRoute,
  shiftDiagram,
} from './bounds.mjs';
import {
  alignFixedWaveBands,
  computeMinWaveSegmentScale,
  placeAutoWaveBandBelowDiagram,
  prepareWaveGroupMetrics,
  resolveWaveTimingLinks,
} from './wave-layout.mjs';

export {
  dedupeRoute,
  sampleRoute,
  estimateEdgeLabelSize,
  collectShownIds,
  computeDiagramBounds,
  shiftDiagram,
  normalizeDiagramCanvas,
  alignFixedWaveBands,
  computeMinWaveSegmentScale,
  prepareWaveGroupMetrics,
  placeAutoWaveBandBelowDiagram,
  resolveWaveTimingLinks,
};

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
    const capPad = Math.max(24, size * 1.35);
    const isVertCyl = e.orient === 'up' || e.orient === 'down';
    estW = isVertCyl ? Math.max(textW + padX * 2, 80) : Math.max(textW + padX * 2 + capPad, 96);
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
  } else if (sh === 'bar') {
    const isVert = Boolean(e.vertical) || (isFinNum(e.h) && isFinNum(e.w) && e.h > e.w);
    if (isVert) {
      estW = 6;
      estH = hasLabel ? Math.max(textW + 40, 120) : 120;
    } else {
      estW = hasLabel ? Math.max(textW + 60, 180) : 180;
      estH = 6;
    }
  } else {
    // Default 'box'
    const padX = Math.max(18, size * 1.15);
    const padY = Math.max(13, size * 0.82);
    estW = Math.max(textW + padX * 2, 76);
    estH = Math.max(textH + padY * 2, 42);
  }

  if (hasLabel && sh !== 'brace' && sh !== 'bar' && !e.vertical && (e.labelPos === 'top' || e.labelPos === 'bottom')) {
    estH = Math.max(estH, textH + size * 1.9);
  }
  if (e.double && sh !== 'dot' && sh !== 'brace') {
    estW += 12;
    estH += 10;
  }

  const minW = isFinNum(e.minW) ? e.minW : 0;
  const minH = isFinNum(e.minH) ? e.minH : 0;
  const w = isFinNum(e.w) && e.w > 0 ? Math.max(e.w, minW) : Math.ceil(Math.max(estW, minW));
  const h = isFinNum(e.h) && e.h > 0 ? Math.max(e.h, minH) : Math.ceil(Math.max(estH, minH));
  return { w, h };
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
    const isOutside = Array.isArray(labelPos) || (typeof labelPos === 'string' && /-outside$/.test(labelPos));
    if (!isOutside && typeof labelPos === 'string') {
      const gSize = isFinNum(e.size) && e.size > 0 ? e.size : baseFontSize * 0.95;
      const labelMargin = gSize * 0.7;
      const lines = String(e.label).split('\n');
      const widestLine = Math.max(...lines.map(l => estimateBoldWidth(l, gSize)));
      const textBlockH = lines.length * gSize + Math.max(0, lines.length - 1) * gSize * 0.22;
      const labelBand = Math.ceil(Math.max(gSize * 2.15 + 12, labelMargin + textBlockH + Math.max(10, gSize * 0.65)));
      const isTop = /top/.test(labelPos);
      if (isTop) top = Math.max(top, labelBand);
      else bottom = Math.max(bottom, labelBand);
      labelMinW = Math.ceil(widestLine + labelMargin * 2 + 18);
    }
  }
  return { top, right, bottom, left, labelMinW, labelPos };
}

/**
 * Single unified recursive group wrapper for `contains: [...]` groups lacking full numeric x/y/w/h.
 * Shared by faithful, manual, grid, sequence, and graphviz layout engines.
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
        const isChildOutside = child && child.label && (
          Array.isArray(child.labelPos) ||
          (typeof child.labelPos === 'string' && /-outside$/.test(child.labelPos))
        );
        if (box && isChildOutside) {
          const cgb = groupLabelBox(child, baseFontSize);
          if (cgb) {
            const uMinX = Math.min(box.x, cgb.x);
            const uMinY = Math.min(box.y, cgb.y);
            const uMaxX = Math.max(box.x + box.w, cgb.x + cgb.w);
            const uMaxY = Math.max(box.y + box.h, cgb.y + cgb.h);
            box = { x: uMinX, y: uMinY, w: uMaxX - uMinX, h: uMaxY - uMinY };
          }
        }
      } else if (ct === 'node' && isFinNum(child.x) && isFinNum(child.y) && isFinNum(child.w) && isFinNum(child.h)) {
        box = { x: child.x, y: child.y, w: child.w, h: child.h };
        if (child.shape === 'bar') {
          const bbb = barLabelBox(child, baseFontSize);
          if (bbb) {
            const uMinX = Math.min(box.x, bbb.x);
            const uMinY = Math.min(box.y, bbb.y);
            const uMaxX = Math.max(box.x + box.w, bbb.x + bbb.w);
            const uMaxY = Math.max(box.y + box.h, bbb.y + bbb.h);
            box = { x: uMinX, y: uMinY, w: uMaxX - uMinX, h: uMaxY - uMinY };
          }
        }
        if (child._outsideLabelMargins && typeof child._outsideLabelMargins === 'object') {
          const m = child._outsideLabelMargins;
          const ml = isFinNum(m.left) ? m.left : 0;
          const mt = isFinNum(m.top) ? m.top : 0;
          const mr = isFinNum(m.right) ? m.right : 0;
          const mb = isFinNum(m.bottom) ? m.bottom : 0;
          const uMinX = Math.min(box.x, box.x - ml);
          const uMinY = Math.min(box.y, box.y - mt);
          const uMaxX = Math.max(box.x + box.w, box.x + box.w + mr);
          const uMaxY = Math.max(box.y + box.h, box.y + box.h + mb);
          box = { x: uMinX, y: uMinY, w: uMaxX - uMinX, h: uMaxY - uMinY };
        }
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
    const slackW = gw < minW ? minW - gw : 0;
    const slackH = gh < minH ? minH - gh : 0;
    if (slackW > 0 || slackH > 0) {
      const { leftExtend, topExtend } = computeAlignedOffsets(slackW, slackH, g.contentAlign || 'center');
      if (slackW > 0) {
        gx -= leftExtend;
        gw = minW;
      }
      if (slackH > 0) {
        gy -= topExtend;
        gh = minH;
      }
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
  if (!ea || !eb || ea.type === 'wave' || eb.type === 'wave' || !isFinNum(ea.x) || !isFinNum(ea.y) || !isFinNum(eb.x) || !isFinNum(eb.y)) {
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
      if (e.shape === 'bar') {
        const bb = barLabelBox(e, baseFontSize);
        if (bb) obstacles.push(bb);
      }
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
    const gap = isFinNum(e.gap) && e.gap >= 0 ? e.gap : Math.max(10, info.size * 0.75);
    const ox = Array.isArray(e.labelOffset) && isFinNum(e.labelOffset[0])
      ? e.labelOffset[0]
      : (isFinNum(e.dx) ? e.dx : 0);
    const oy = Array.isArray(e.labelOffset) && isFinNum(e.labelOffset[1])
      ? e.labelOffset[1]
      : (isFinNum(e.dy) ? e.dy : 0);
    const candidates = [];
    const targetType = target.type || 'node';
    if (targetType === 'link' && Array.isArray(target.route) && target.route.length >= 2) {
      const sampled = sampleRoute(target.route, target.curve, 14);
      const { x, y, nx, ny } = polylinePointAndNormal(sampled, isFinNum(e.labelAt) ? e.labelAt : 0.5);
      const dist = isFinNum(e.gap) && e.gap >= 0 ? e.gap + info.h * 0.5 : Math.max(info.h * 0.85, info.size * 1.15);
      const sideMap = {
        top: { cx: x, cy: y - dist, side: 'top' },
        bottom: { cx: x, cy: y + dist, side: 'bottom' },
        right: { cx: x + info.w / 2 + gap, cy: y, side: 'right' },
        left: { cx: x - info.w / 2 - gap, cy: y, side: 'left' },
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
      const t = isFinNum(e.labelAt) ? e.labelAt : 0.5;
      const anchorX = target.x + target.w * t;
      const cxH = e.anchor === 'start'
        ? anchorX + info.w / 2
        : e.anchor === 'end'
          ? anchorX - info.w / 2
          : anchorX;
      const cyV = target.y + target.h * t;
      const sideMap = {
        bottom: { cx: cxH, cy: target.y + target.h + gap + info.h / 2, side: 'bottom' },
        top: { cx: cxH, cy: target.y - gap - info.h / 2, side: 'top' },
        right: { cx: target.x + target.w + gap + info.w / 2, cy: cyV, side: 'right' },
        left: { cx: target.x - gap - info.w / 2, cy: cyV, side: 'left' },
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
      const box = { x: c.cx + ox - info.w / 2, y: c.cy + oy - info.h / 2, w: info.w, h: info.h };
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
    const finalCx = chosen.cx + ox;
    const finalCy = chosen.cy + oy;
    e.x = round1(
      anchor === 'start' ? finalCx - info.w / 2 : anchor === 'end' ? finalCx + info.w / 2 : finalCx
    );
    e.y = round1(info.multiLine ? finalCy : finalCy + info.size * 0.35);
    occupiedBoxes.push({ x: finalCx - info.w / 2, y: finalCy - info.h / 2, w: info.w, h: info.h });
  }
}

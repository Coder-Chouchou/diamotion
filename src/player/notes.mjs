// Per-step callout note layout, obstacle collection, and SVG rendering.
import { clamp, round1 } from '../core/model.mjs';
import { estimateTextWidth } from '../core/text.mjs';
import {
  boxesOverlap,
  expandBox,
  getSvgBBox,
  interArea,
  segHitsBox,
  shapeRayPoint,
} from '../core/geometry.mjs';
import { svgEl, writeRichSpanContent } from './svg-renderer.mjs';

export function getTargetBox(idx, wireMap, id, t) {
  const e = idx[id];
  if (e.type === 'link') {
    const P = wireMap[id];
    const L = P.getTotalLength();
    const p = P.getPointAtLength(L * (t != null ? t : 0.5));
    return { x: p.x - 2, y: p.y - 2, w: 4, h: 4 };
  }
  return e._box;
}

export function collectNoteObstacles(ctx, includeTokens = true) {
  const { svg, data, gMap, txtMap, tokenBoxes } = ctx;
  const obs = [];
  let svgInv = null;
  try {
    const sc = svg && typeof svg.getScreenCTM === 'function' ? svg.getScreenCTM() : null;
    if (sc) svgInv = sc.inverse();
  } catch (_) { /* ignore */ }
  const safeBBox = (el, fallback) => getSvgBBox(null, svgInv, el) || fallback || null;

  for (const e of data.elements) {
    const g = gMap[e.id];
    if (!g || g.classList.contains('is-hidden')) continue;
    const dim = g.classList.contains('is-dim');
    if (e.type === 'node') {
      if (e._box) obs.push({ box: e._box, fixed: dim ? 600 : 5000, weight: dim ? 1.5 : 8, isText: false, id: e.id, dim });
      const rec = txtMap[e.id];
      if (rec && ((rec.cur != null && String(rec.cur) !== '') || (rec.sub != null && String(rec.sub) !== ''))) {
        const lines = String(rec.cur == null ? '' : rec.cur).split('\n');
        const lw = Math.max(10, ...lines.map(s => estimateTextWidth(s, rec.size)));
        const lh = lines.length * rec.size * 1.25 + (rec.sub ? rec.size * 0.95 : 0);
        const fb = rec.vertical
          ? { x: rec.x - lh / 2, y: rec.y - lw / 2, w: lh, h: lw }
          : { x: rec.x - lw / 2, y: rec.y - lh / 2, w: lw, h: lh };
        const lb = safeBBox(rec.t, fb);
        if (lb) obs.push({ box: lb, fixed: dim ? 2500 : 20000, weight: dim ? 5 : 30, isText: true, id: e.id, dim });
      }
    } else if (e.type === 'wave') {
      if (e._box) obs.push({ box: e._box, fixed: dim ? 600 : 5000, weight: dim ? 1.5 : 8, isText: false, id: e.id, dim });
      for (const wl of (e._waveLbls || [])) {
        const lb = safeBBox(wl.el, wl.fallback);
        if (lb) obs.push({ box: lb, fixed: dim ? 2500 : 20000, weight: dim ? 5 : 30, isText: true, id: e.id, dim });
      }
    } else if (e.type === 'group') {
      if (e._glbl) {
        const gb = safeBBox(e._glbl, e._glblFallback);
        if (gb) obs.push({ box: gb, fixed: dim ? 2500 : 20000, weight: dim ? 5 : 30, isText: true, id: e.id, dim });
      }
    } else if (e.type === 'link') {
      if (e._llbl) {
        const lb = safeBBox(e._llbl, e._llblFallback);
        if (lb) obs.push({ box: lb, fixed: dim ? 2500 : 20000, weight: dim ? 5 : 30, isText: true, id: e.id, dim });
      }
    } else if (e.type === 'label') {
      const rec = txtMap[e.id];
      const lb = safeBBox(rec && rec.t, e._box);
      if (lb) obs.push({ box: lb, fixed: dim ? 2500 : 20000, weight: dim ? 5 : 30, isText: true, id: e.id, dim });
    }
  }

  if (includeTokens) {
    for (const tb of (tokenBoxes || [])) {
      obs.push({ box: tb, fixed: 18000, weight: 25, isText: false, id: null, dim: false });
    }
  }
  return obs;
}

const SIDE_ORDERS = {
  top: ['top', 'left', 'right', 'bottom'],
  bottom: ['bottom', 'left', 'right', 'top'],
  left: ['left', 'top', 'bottom', 'right'],
  right: ['right', 'top', 'bottom', 'left'],
};

export function renderStepNotes(ctx, list) {
  const { layer, data, idx, gMap, wireMap, vb, base } = ctx;
  layer.textContent = '';
  if (!list.length) return [];
  const placed = [];
  const M = 6;
  const obs = collectNoteObstacles(ctx, true);
  const textObs = obs.filter(o => o.isText);
  const wires = [];
  for (const e of data.elements) {
    const wpts = e._wirePts || e._pts;
    if (e.type !== 'link' || !Array.isArray(wpts) || wpts.length < 2) continue;
    const g = gMap[e.id];
    if (!g || g.classList.contains('is-hidden')) continue;
    wires.push({ pts: wpts, dim: g.classList.contains('is-dim') });
  }
  const baseSides = ['top', 'bottom', 'left', 'right'];

  const clampCenter = (rawCx, rawCy, w, h) => {
    const minCx = vb.x + w / 2 + M;
    const maxCx = vb.x + vb.w - w / 2 - M;
    const minCy = vb.y + h / 2 + M;
    const maxCy = vb.y + vb.h - h / 2 - M;
    const cx = minCx <= maxCx ? clamp(rawCx, minCx, maxCx) : vb.x + vb.w / 2;
    const cy = minCy <= maxCy ? clamp(rawCy, minCy, maxCy) : vb.y + vb.h / 2;
    return [cx, cy, Math.hypot(cx - rawCx, cy - rawCy)];
  };

  const scoreBox = (box, targetEl, targetBox, gap, clampShift, prefPenalty) => {
    let score = prefPenalty + (clampShift > 0.5 ? 250 + clampShift * 14 : 0);
    const soft = expandBox(box, 3);
    for (const p of placed) {
      const a = interArea(box, expandBox(p, 4));
      if (a > 0) score += 45000 + a * 60;
    }
    for (const o of obs) {
      const a = interArea(box, o.box);
      if (a > 0) score += o.fixed + a * o.weight;
      else {
        const sa = interArea(soft, o.box);
        if (sa > 0) score += o.fixed * 0.04 + sa * 0.5;
      }
    }
    const wireBox = expandBox(box, 2);
    for (const wObj of wires) {
      const pts = wObj.pts;
      for (let i = 0; i < pts.length - 1; i++) {
        if (segHitsBox(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], wireBox)) {
          score += wObj.dim ? 120 : 450;
          break;
        }
      }
    }
    if (targetEl && targetEl.type === 'group') {
      const ga = interArea(box, targetBox);
      if (ga > 0) score += 900 + ga * 0.4;
    } else if (targetBox) {
      const ta = interArea(box, targetBox);
      if (ta > 0) score += 8000 + ta * 12;
    }

    // Leader-aware scoring: heavily penalize leader crossings over unrelated visible text bboxes
    if (targetBox && !boxesOverlap(box, targetBox)) {
      const ncx = box.x + box.w / 2;
      const ncy = box.y + box.h / 2;
      const targetShape = targetEl && targetEl.type === 'node' ? (targetEl.shape || 'box') : 'box';
      const targetOpts = targetEl && targetEl.orient ? { orient: targetEl.orient } : {};
      const tp = shapeRayPoint(targetBox, [ncx, ncy], targetShape, targetOpts);
      const pp = shapeRayPoint(box, tp);
      const leadLen = Math.hypot(tp[0] - pp[0], tp[1] - pp[1]);
      if (leadLen > 4) {
        const anchorId = targetEl ? targetEl.id : null;
        for (const tObj of textObs) {
          if (anchorId != null && tObj.id === anchorId) continue;
          if (segHitsBox(pp[0], pp[1], tp[0], tp[1], tObj.box, -1)) {
            score += tObj.dim ? 1500 : 12000;
          }
        }
        for (const p of placed) {
          if (segHitsBox(pp[0], pp[1], tp[0], tp[1], p, 1)) {
            score += 14000;
          }
        }
        for (const tb of (ctx.tokenBoxes || [])) {
          if (segHitsBox(pp[0], pp[1], tp[0], tp[1], tb, 1)) {
            score += 10000;
          }
        }
        score += Math.max(0, leadLen - gap * 2) * 0.35;
      }
    }

    return score;
  };

  for (const nt of list) {
    const size = nt.size || base * 0.95;
    const h = size * 1.9;
    const padX = size * 0.65;
    const g = svgEl('g', { class: 'note' + (nt.tone ? ' t-' + nt.tone : ''), 'data-at': nt.at }, layer);
    const line = svgEl('line', { class: 'lead' }, g);
    const r = svgEl('rect', { height: round1(h), rx: round1(h / 2) }, g);
    const t = svgEl('text', { 'font-size': round1(size), 'text-anchor': 'middle' }, g);
    writeRichSpanContent(t, nt.text, size);
    let tw = 0;
    try { tw = t.getComputedTextLength(); } catch (_) { /* not rendered */ }
    if (!tw) tw = estimateTextWidth(nt.text, size);
    const w = tw + padX * 2;
    const targetEl = idx[nt.at];
    const b = getTargetBox(idx, wireMap, nt.at, nt.t);
    const gap = size * 0.8;

    let cx;
    let cy;
    if (nt.dx != null || nt.dy != null) {
      const side = nt.side || (b.y - h - gap > vb.y ? 'top' : 'bottom');
      cx = b.x + b.w / 2;
      cy = b.y + b.h / 2;
      if (side === 'top') cy = b.y - gap - h / 2;
      else if (side === 'bottom') cy = b.y + b.h + gap + h / 2;
      else if (side === 'left') cx = b.x - gap - w / 2;
      else if (side === 'right') cx = b.x + b.w + gap + w / 2;
      cx += nt.dx || 0;
      cy += nt.dy || 0;
      [cx, cy] = clampCenter(cx, cy, w, h);
    } else {
      const hasPrefSide = Boolean(nt.side && baseSides.includes(nt.side));
      const sides = hasPrefSide ? SIDE_ORDERS[nt.side] : baseSides;
      let best = null;
      const tryCand = (rawCx, rawCy, pref) => {
        const [ccx, ccy, shift] = clampCenter(rawCx, rawCy, w, h);
        const box = { x: ccx - w / 2, y: ccy - h / 2, w, h };
        const sc = scoreBox(box, targetEl, b, gap, shift, pref);
        if (!best || sc < best.sc) best = { cx: ccx, cy: ccy, sc };
      };
      const horizStep = Math.max(w * 0.6, b.w * 0.45, 36);
      const vertStep = Math.max(h * 1.15, b.h * 0.4, 30);
      const rings = [0, 1, 2];
      const shifts = [0, -0.5, 0.5, -1, 1, -2, 2, -3, 3];
      for (let ri = 0; ri < rings.length; ri++) {
        const extraGap = ri * (Math.max(h, 28) + 10);
        for (let si = 0; si < sides.length; si++) {
          const side = sides[si];
          const sidePen = hasPrefSide
            ? (si === 0 ? 0 : si < 3 ? 65 : 130)
            : si * 12;
          for (let k = 0; k < shifts.length; k++) {
            const sh = shifts[k];
            if (ri > 0 && Math.abs(sh) > 2) continue;
            let rx = b.x + b.w / 2;
            let ry = b.y + b.h / 2;
            if (side === 'top') { rx += sh * horizStep; ry = b.y - gap - extraGap - h / 2; }
            else if (side === 'bottom') { rx += sh * horizStep; ry = b.y + b.h + gap + extraGap + h / 2; }
            else if (side === 'left') { rx = b.x - gap - extraGap - w / 2; ry += sh * vertStep; }
            else if (side === 'right') { rx = b.x + b.w + gap + extraGap + w / 2; ry += sh * vertStep; }
            const pref = sidePen + ri * 95 + Math.abs(sh) * 35;
            tryCand(rx, ry, pref);
          }
        }
      }
      cx = best.cx;
      cy = best.cy;
    }

    const box = { x: cx - w / 2, y: cy - h / 2, w, h };
    placed.push(box);
    r.setAttribute('x', round1(box.x));
    r.setAttribute('y', round1(box.y));
    r.setAttribute('width', round1(w));
    t.setAttribute('x', round1(cx));
    t.setAttribute('y', round1(cy + size * 0.35));
    const targetShape = targetEl && targetEl.type === 'node' ? (targetEl.shape || 'box') : 'box';
    const targetOpts = targetEl && targetEl.orient ? { orient: targetEl.orient } : {};
    const tp = shapeRayPoint(b, [cx, cy], targetShape, targetOpts);
    const pp = shapeRayPoint(box, tp);
    if (Math.hypot(tp[0] - pp[0], tp[1] - pp[1]) > 4 && !boxesOverlap(box, b)) {
      line.setAttribute('x1', round1(pp[0]));
      line.setAttribute('y1', round1(pp[1]));
      line.setAttribute('x2', round1(tp[0]));
      line.setAttribute('y2', round1(tp[1]));
    } else {
      line.remove();
    }
  }
  return placed;
}

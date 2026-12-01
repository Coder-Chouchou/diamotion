// Per-step story-layer overlays: dynamic highlight regions (L-regions) and
// collision-avoidant corner reading-order badges (L-badges).
// ZERO node:* imports, ZERO elkjs, static named ESM exports only.
import { arr, BADGE_CORNERS, clamp, isFinNum, round1, TOKEN_TONES } from '../core/model.mjs';
import { estimateTextWidth } from '../core/text.mjs';
import { expandBox, interArea } from '../core/geometry.mjs';
import { kindVar, svgEl, writeRichSpanContent } from './svg-renderer.mjs';
import { collectNoteObstacles, getTargetBox } from './notes.mjs';

/**
 * Pure union bounding box for a region referencing one or more existing elements.
 * Supports nodes, groups, labels, waves (track box), and links (`_wirePts` / `_pts` / `route`).
 * Expands by `pad` and clamps strictly inside `vb` (inset by 2px) so regions never clip viewBox.
 */
export function computeRegionBox(ofIds, idx, vb, pad = 8, slice = null) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const addBox = b => {
    if (!b || !isFinNum(b.x) || !isFinNum(b.y) || !isFinNum(b.w) || !isFinNum(b.h)) return;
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

  for (const id of arr(ofIds)) {
    const e = idx[id];
    if (!e) continue;
    if (e.type === 'link') {
      const pts = Array.isArray(e._wirePts) && e._wirePts.length >= 2
        ? e._wirePts
        : (Array.isArray(e._pts) && e._pts.length >= 2 ? e._pts : e.route);
      if (Array.isArray(pts)) pts.forEach(addPt);
    } else if (e._box) {
      addBox(e._box);
    }
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null;
  if (slice && (isFinNum(slice.t0) || isFinNum(slice.t1))) {
    const f0 = isFinNum(slice.t0) ? clamp(slice.t0, 0, 1) : 0;
    const f1 = isFinNum(slice.t1) ? clamp(slice.t1, 0, 1) : 1;
    const spanW = maxX - minX;
    const baseMinX = minX;
    minX = baseMinX + spanW * Math.min(f0, f1);
    maxX = baseMinX + spanW * Math.max(f0, f1);
  }
  const p = isFinNum(pad) && pad >= 0 ? pad : 8;
  let x0 = minX - p;
  let y0 = minY - p;
  let x1 = maxX + p;
  let y1 = maxY + p;

  if (vb && isFinNum(vb.x) && isFinNum(vb.y) && isFinNum(vb.w) && isFinNum(vb.h)) {
    const M = 2;
    x0 = clamp(x0, vb.x + M, vb.x + vb.w - M);
    y0 = clamp(y0, vb.y + M, vb.y + vb.h - M);
    x1 = clamp(x1, vb.x + M, vb.x + vb.w - M);
    y1 = clamp(y1, vb.y + M, vb.y + vb.h - M);
  }
  const w = Math.max(4, x1 - x0);
  const h = Math.max(4, y1 - y0);
  return { x: round1(x0), y: round1(y0), w: round1(w), h: round1(h) };
}

function resolveElementKind(el, idx) {
  let cur = el;
  const seen = new Set();
  for (let hop = 0; hop < 4 && cur; hop++) {
    if (cur.kind) return cur.kind;
    if (!cur.attach || seen.has(cur.attach)) break;
    seen.add(cur.attach);
    cur = idx[cur.attach];
  }
  return null;
}

/**
 * Render story-layer dynamic highlight boxes into `L-regions` (strictly below L-groups).
 */
export function renderStepRegions(ctx, list) {
  const { layer, idx, kinds, vb } = ctx;
  if (!layer) return [];
  layer.textContent = '';
  const items = arr(list);
  if (!items.length) return [];

  const boxes = [];
  for (const reg of items) {
    if (!reg || typeof reg !== 'object') continue;
    const ofIds = arr(reg.of);
    if (!ofIds.length) continue;
    const box = computeRegionBox(
      ofIds,
      idx,
      vb,
      reg.pad != null ? reg.pad : 8,
      (isFinNum(reg.t0) || isFinNum(reg.t1)) ? { t0: reg.t0, t1: reg.t1 } : null
    );
    if (!box) continue;

    const tone = reg.tone && TOKEN_TONES.has(reg.tone) ? reg.tone : 'accent';
    const cls = ['region'];
    if (tone !== 'accent') cls.push('t-' + tone);
    if (reg.dashed) cls.push('is-dashed');
    const g = svgEl('g', { class: cls.join(' ') }, layer);
    if (tone === 'kind') {
      const kName = reg.kind || (ofIds.map(id => resolveElementKind(idx[id], idx)).find(Boolean) || null);
      g.style.setProperty('--k', kindVar(kinds || {}, kName));
    }
    svgEl('rect', { x: box.x, y: box.y, width: box.w, height: box.h }, g);
    boxes.push(box);
  }
  return boxes;
}

const CORNER_ORDERS = {
  tl: ['tl', 'tr', 'bl', 'br'],
  tr: ['tr', 'tl', 'br', 'bl'],
  bl: ['bl', 'br', 'tl', 'tr'],
  br: ['br', 'bl', 'tr', 'tl'],
};

/**
 * Render compact corner reading-order badges into `L-badges` with 4-corner collision avoidance.
 * Avoids viewBox clip, other badges, tokens, visible text (including own node text & neighbors),
 * and lifts cleanly outside on narrow `sharp` cells (< 56px wide or < 36px tall).
 * Returns placed badge boxes so `renderStepNotes` avoids them too.
 */
export function renderStepBadges(ctx, list) {
  const { layer, idx, kinds, wireMap, vb, base, tokenBoxes } = ctx;
  if (!layer) return [];
  layer.textContent = '';
  const items = arr(list);
  if (!items.length) return [];

  const M = 4;
  const obs = collectNoteObstacles(ctx, false);
  const placed = [];
  const tokBoxes = arr(tokenBoxes);
  const fontSize = round1(clamp(base * 0.72, 10, 12.5));
  const bh = round1(fontSize * 1.65);

  const clampCenter = (rawCx, rawCy, bw) => {
    const minCx = vb.x + bw / 2 + M;
    const maxCx = vb.x + vb.w - bw / 2 - M;
    const minCy = vb.y + bh / 2 + M;
    const maxCy = vb.y + vb.h - bh / 2 - M;
    const cx = minCx <= maxCx ? clamp(rawCx, minCx, maxCx) : vb.x + vb.w / 2;
    const cy = minCy <= maxCy ? clamp(rawCy, minCy, maxCy) : vb.y + vb.h / 2;
    return [cx, cy, Math.hypot(cx - rawCx, cy - rawCy)];
  };

  const scoreBadge = (box, anchorId, clampShift, prefPen) => {
    let sc = prefPen + (clampShift > 0.5 ? 600 + clampShift * 25 : 0);
    for (const pb of placed) {
      const a = interArea(box, expandBox(pb, 2));
      if (a > 0) sc += 50000 + a * 80;
    }
    for (const tb of tokBoxes) {
      const a = interArea(box, expandBox(tb, 2));
      if (a > 0) sc += 35000 + a * 50;
    }
    for (const o of obs) {
      if (o.isText) {
        const a = interArea(box, expandBox(o.box, 1));
        if (a > 0) sc += (o.dim ? 3000 : 28000) + a * (o.dim ? 8 : 55);
      } else if (o.id !== anchorId) {
        const a = interArea(box, o.box);
        if (a > 0) sc += (o.dim ? 200 : 1800) + a * (o.dim ? 1 : 6);
      }
    }
    return sc;
  };

  for (let bi = 0; bi < items.length; bi++) {
    const bd = items[bi];
    if (!bd || typeof bd !== 'object' || !bd.at) continue;
    const targetEl = idx[bd.at];
    if (!targetEl) continue;
    const b = getTargetBox(idx, wireMap, bd.at, null);
    if (!b) continue;

    const rawText = bd.text != null ? String(bd.text).trim() : String(bi + 1);
    const txt = rawText || String(bi + 1);
    const tone = bd.tone && TOKEN_TONES.has(bd.tone) ? bd.tone : 'accent';
    const g = svgEl('g', { class: 'badge' + (tone !== 'accent' ? ' t-' + tone : ''), 'data-at': bd.at }, layer);
    if (tone === 'kind') {
      g.style.setProperty('--k', kindVar(kinds || {}, resolveElementKind(targetEl, idx)));
    }
    const r = svgEl('rect', { height: bh, rx: round1(bh / 2) }, g);
    const t = svgEl('text', { 'font-size': fontSize, 'text-anchor': 'middle' }, g);
    writeRichSpanContent(t, txt, fontSize);
    let tw = 0;
    try { tw = t.getComputedTextLength(); } catch (_) { /* not rendered */ }
    if (!tw) tw = estimateTextWidth(txt, fontSize);
    const bw = round1(Math.max(bh, tw + fontSize * 0.9));

    const isNarrow = targetEl.type === 'node' && (b.w < 56 || b.h < 36 || (targetEl.sharp && b.w < 68));
    const isLink = targetEl.type === 'link';
    const prefCorner = bd.corner && BADGE_CORNERS.has(bd.corner) ? bd.corner : null;
    const corners = prefCorner ? CORNER_ORDERS[prefCorner] : ['tl', 'tr', 'br', 'bl'];

    let best = null;
    const tryPos = (rawCx, rawCy, pref) => {
      const [cx, cy, shift] = clampCenter(rawCx, rawCy, bw);
      const box = { x: cx - bw / 2, y: cy - bh / 2, w: bw, h: bh };
      const sc = scoreBadge(box, bd.at, shift, pref);
      if (!best || sc < best.sc) best = { cx, cy, sc };
    };

    if (isLink) {
      const gap = bh * 0.65;
      tryPos(b.x + b.w / 2, b.y - gap, 0);
      tryPos(b.x + b.w / 2, b.y + b.h + gap, 10);
      tryPos(b.x - bw / 2 - 4, b.y + b.h / 2, 20);
      tryPos(b.x + b.w + bw / 2 + 4, b.y + b.h / 2, 20);
    } else {
      for (let ci = 0; ci < corners.length; ci++) {
        const c = corners[ci];
        const cornerPen = prefCorner ? (ci === 0 ? 0 : ci * 45) : ci * 12;
        const isLeft = c === 'tl' || c === 'bl';
        const isTop = c === 'tl' || c === 'tr';

        // Variant A: snug corner straddle (preferred on normal nodes/groups)
        const snugX = isLeft ? b.x + 2 : b.x + b.w - 2;
        const snugY = isTop ? b.y + 2 : b.y + b.h - 2;
        tryPos(snugX, snugY, cornerPen + (isNarrow ? 160 : 0));

        // Variant B: lifted vertically outside edge (preferred on narrow/sharp cells so it never covers own or neighbor text)
        const insetX = b.w <= bw + 8
          ? b.x + b.w / 2
          : (isLeft ? b.x + bw * 0.45 : b.x + b.w - bw * 0.45);
        const liftY = isTop ? b.y - bh * 0.55 - 2 : b.y + b.h + bh * 0.55 + 2;
        tryPos(insetX, liftY, cornerPen + (isNarrow ? 0 : 85));

        // Variant C: outer corner clear of box (fallback when corner & top/bottom are crowded)
        const outX = isLeft ? b.x - bw * 0.45 - 2 : b.x + b.w + bw * 0.45 + 2;
        const outY = isTop ? b.y - bh * 0.35 : b.y + b.h + bh * 0.35;
        tryPos(outX, outY, cornerPen + 140);
      }
    }

    const cx = best.cx;
    const cy = best.cy;
    const box = { x: round1(cx - bw / 2), y: round1(cy - bh / 2), w: bw, h: bh };
    placed.push(box);
    r.setAttribute('x', box.x);
    r.setAttribute('y', box.y);
    r.setAttribute('width', bw);
    t.setAttribute('x', round1(cx));
    t.setAttribute('y', round1(cy + fontSize * 0.35));
  }

  return placed;
}

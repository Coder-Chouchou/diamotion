// Low-level SVG DOM primitives, rich text writers, schematic shapes, and block-arrow geometry.
import { clamp, isFinNum, round1 } from '../core/model.mjs';
import { parseRichText } from '../core/text.mjs';
import { dedupePoints, hexagonPoints, muxPoints, polylineLength } from '../core/geometry.mjs';

export const SVG_NS = 'http://www.w3.org/2000/svg';

export function svgEl(tag, attrs, parent) {
  const n = document.createElementNS(SVG_NS, tag);
  if (attrs) {
    for (const k in attrs) {
      if (attrs[k] != null) n.setAttribute(k, attrs[k]);
    }
  }
  if (parent) parent.appendChild(n);
  return n;
}

export function kindVar(kinds, kind) {
  const k = kind != null ? kinds[kind] : null;
  const slot = k ? k.slot : null;
  return slot == null || slot === 'neutral' ? 'var(--_neutral)' : `var(--_c${slot})`;
}

function hasRichScripts(tokens) {
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].script) return true;
  }
  return false;
}

/**
 * Populate a `<text>` or line `<tspan>` with inline `_{sub}` and `^{sup}` `<tspan>` spans.
 * Plain text without sub/sup scripts writes directly to `textContent` for 100% DOM parity.
 */
export function writeRichSpanContent(parentEl, str, lineSize) {
  const tokens = parseRichText(str);
  if (!tokens.length) {
    parentEl.textContent = '';
    return;
  }
  if (!hasRichScripts(tokens)) {
    parentEl.textContent = tokens.map(tk => tk.text).join('');
    return;
  }
  parentEl.textContent = '';
  const sz = isFinNum(lineSize) && lineSize > 0 ? lineSize : 14;
  const subShift = round1(sz * 0.25);
  const supShift = round1(-sz * 0.34);
  let curShift = 0;
  for (const tok of tokens) {
    const wantShift = tok.script === 'sub' ? subShift : tok.script === 'sup' ? supShift : 0;
    const delta = round1(wantShift - curShift);
    const attrs = {};
    if (tok.script) attrs['font-size'] = '72%';
    if (delta !== 0) attrs.dy = delta;
    const sp = svgEl('tspan', attrs, parentEl);
    sp.textContent = tok.text;
    curShift = wantShift;
  }
}

export function writeSvgLines(t, text, cx, cy, size, subText) {
  t.textContent = '';
  const lines = String(text == null ? '' : text).split('\n');
  const subSize = size * 0.72;
  const items = lines.map(s => ({ s, size, cls: null }));
  if (subText != null && String(subText) !== '') {
    for (const sl of String(subText).split('\n')) {
      items.push({ s: sl, size: subSize, cls: 'sub' });
    }
  }
  const gap = size * 0.22;
  const total = items.reduce((a, it) => a + it.size, 0) + gap * (items.length - 1);
  let y = cy - total / 2;
  for (const it of items) {
    y += it.size;
    const ts = svgEl('tspan', { x: cx, y: round1(y - it.size * 0.14), 'font-size': round1(it.size) }, t);
    if (it.cls) ts.setAttribute('class', it.cls);
    writeRichSpanContent(ts, it.s, it.size);
    y += gap;
  }
}

export function ptsAttr(pts) {
  return pts.map(p => `${round1(p[0])},${round1(p[1])}`).join(' ');
}

export function buildBracePath(box, orient) {
  const { x, y, w, h } = box;
  const dir = orient || (h >= w ? 'right' : 'down');
  if (dir === 'right' || dir === 'left') {
    const xm = x + w * 0.5;
    const armX = dir === 'right' ? x : x + w;
    const tipX = dir === 'right' ? x + w : x;
    const cy = y + h * 0.5;
    const r = Math.min(w * 0.55, h * 0.22);
    const d1 = r * 0.3;
    return [
      `M${round1(armX)} ${round1(y)}`,
      `C${round1(xm)} ${round1(y)} ${round1(xm)} ${round1(y + d1)} ${round1(xm)} ${round1(y + r)}`,
      `L${round1(xm)} ${round1(cy - r)}`,
      `C${round1(xm)} ${round1(cy - d1)} ${round1(xm)} ${round1(cy)} ${round1(tipX)} ${round1(cy)}`,
      `C${round1(xm)} ${round1(cy)} ${round1(xm)} ${round1(cy + d1)} ${round1(xm)} ${round1(cy + r)}`,
      `L${round1(xm)} ${round1(y + h - r)}`,
      `C${round1(xm)} ${round1(y + h - d1)} ${round1(xm)} ${round1(y + h)} ${round1(armX)} ${round1(y + h)}`,
    ].join(' ');
  }
  const ym = y + h * 0.5;
  const isDown = dir === 'down' || dir === 'bottom';
  const armY = isDown ? y : y + h;
  const tipY = isDown ? y + h : y;
  const cx = x + w * 0.5;
  const r = Math.min(h * 0.55, w * 0.22);
  const d1 = r * 0.3;
  return [
    `M${round1(x)} ${round1(armY)}`,
    `C${round1(x)} ${round1(ym)} ${round1(x + d1)} ${round1(ym)} ${round1(x + r)} ${round1(ym)}`,
    `L${round1(cx - r)} ${round1(ym)}`,
    `C${round1(cx - d1)} ${round1(ym)} ${round1(cx)} ${round1(ym)} ${round1(cx)} ${round1(tipY)}`,
    `C${round1(cx)} ${round1(ym)} ${round1(cx + d1)} ${round1(ym)} ${round1(cx + r)} ${round1(ym)}`,
    `L${round1(x + w - r)} ${round1(ym)}`,
    `C${round1(x + w - d1)} ${round1(ym)} ${round1(x + w)} ${round1(ym)} ${round1(x + w)} ${round1(armY)}`,
  ].join(' ');
}

export function buildCylinderGeom(box, orient) {
  const { x, y, w, h } = box;
  const dir = orient || (w >= h ? 'right' : 'down');
  if (dir === 'down' || dir === 'up') {
    const rx = w / 2;
    const ry = clamp(Math.min(h * 0.16, w * 0.22), 5, 16);
    const bodyD = [
      `M${round1(x)} ${round1(y + ry)}`,
      `A${round1(rx)} ${round1(ry)} 0 0 1 ${round1(x + w)} ${round1(y + ry)}`,
      `L${round1(x + w)} ${round1(y + h - ry)}`,
      `A${round1(rx)} ${round1(ry)} 0 0 1 ${round1(x)} ${round1(y + h - ry)} Z`,
    ].join(' ');
    const capCy = dir === 'down' ? y + ry : y + h - ry;
    const tyShift = h > ry * 3.2 ? (dir === 'down' ? ry * 0.35 : -ry * 0.35) : 0;
    return { bodyD, capCx: x + rx, capCy, capRx: rx, capRy: ry, txShift: 0, tyShift };
  }
  const rx = clamp(Math.min(w * 0.14, h * 0.24), 5, 16);
  const ry = h / 2;
  const bodyD = [
    `M${round1(x + rx)} ${round1(y)}`,
    `L${round1(x + w - rx)} ${round1(y)}`,
    `A${round1(rx)} ${round1(ry)} 0 0 1 ${round1(x + w - rx)} ${round1(y + h)}`,
    `L${round1(x + rx)} ${round1(y + h)}`,
    `A${round1(rx)} ${round1(ry)} 0 0 1 ${round1(x + rx)} ${round1(y)} Z`,
  ].join(' ');
  const capCx = dir === 'right' ? x + w - rx : x + rx;
  const txShift = w > rx * 3.5 ? (dir === 'right' ? -rx * 0.35 : rx * 0.35) : 0;
  return { bodyD, capCx, capCy: y + ry, capRx: rx, capRy: ry, txShift, tyShift: 0 };
}

export function drawShapePrimitive(parent, sh, box, e, clsName) {
  const { x, y, w, h } = box;
  if (sh === 'circle' || sh === 'xor' || sh === 'dot') {
    const cls = sh === 'dot' && clsName === 'shape' ? 'shape dot-fill' : clsName;
    return svgEl('ellipse', {
      class: cls,
      cx: round1(x + w / 2),
      cy: round1(y + h / 2),
      rx: round1(w / 2),
      ry: round1(h / 2),
    }, parent);
  }
  if (sh === 'diamond') {
    return svgEl('polygon', {
      class: clsName,
      points: `${round1(x + w / 2)},${round1(y)} ${round1(x + w)},${round1(y + h / 2)} ${round1(x + w / 2)},${round1(y + h)} ${round1(x)},${round1(y + h / 2)}`,
    }, parent);
  }
  if (sh === 'hexagon') {
    return svgEl('polygon', {
      class: clsName,
      points: ptsAttr(hexagonPoints(box, { orient: e.orient })),
    }, parent);
  }
  if (sh === 'mux') {
    return svgEl('polygon', {
      class: clsName,
      points: ptsAttr(muxPoints(box, { orient: e.orient })),
    }, parent);
  }
  if (sh === 'cylinder') {
    const cyl = buildCylinderGeom(box, e.orient);
    return svgEl('path', { class: clsName, d: cyl.bodyD }, parent);
  }
  if (sh === 'brace') {
    const cls = clsName === 'shape' ? 'shape brace-path' : clsName;
    return svgEl('path', { class: cls, d: buildBracePath(box, e.orient) }, parent);
  }
  if (sh === 'bar') {
    return svgEl('rect', { class: clsName, x: round1(x), y: round1(y), width: round1(w), height: round1(h), rx: 0, ry: 0 }, parent);
  }
  const r = svgEl('rect', { class: clsName, x: round1(x), y: round1(y), width: round1(w), height: round1(h) }, parent);
  if (sh === 'pill' && !e.sharp) r.style.rx = round1(h / 2) + 'px';
  return r;
}

function slicePolyline(pts, trimStart, trimEnd) {
  let arrPts = pts.map(p => [p[0], p[1]]);
  const trimFront = (list, dist) => {
    let rem = dist;
    while (list.length > 2 && rem > 0) {
      const L = Math.hypot(list[1][0] - list[0][0], list[1][1] - list[0][1]);
      if (rem >= L - 0.2) {
        rem -= L;
        list.shift();
      } else {
        const k = rem / L;
        list[0] = [list[0][0] + (list[1][0] - list[0][0]) * k, list[0][1] + (list[1][1] - list[0][1]) * k];
        rem = 0;
      }
    }
    if (list.length === 2 && rem > 0) {
      const L = Math.hypot(list[1][0] - list[0][0], list[1][1] - list[0][1]);
      if (L > 0.5) {
        const k = Math.min(0.48, rem / L);
        list[0] = [list[0][0] + (list[1][0] - list[0][0]) * k, list[0][1] + (list[1][1] - list[0][1]) * k];
      }
    }
    return list;
  };
  if (trimStart > 0) arrPts = trimFront(arrPts, trimStart);
  if (trimEnd > 0) arrPts = trimFront(arrPts.reverse(), trimEnd).reverse();
  return arrPts;
}

function miterOffsetPts(pts, off) {
  const n = pts.length;
  if (n < 2) return pts.map(p => [p[0], p[1]]);
  const segNorm = [];
  for (let i = 0; i < n - 1; i++) {
    const dx = pts[i + 1][0] - pts[i][0];
    const dy = pts[i + 1][1] - pts[i][1];
    const L = Math.hypot(dx, dy) || 1;
    segNorm.push([-dy / L, dx / L]);
  }
  const out = [];
  for (let i = 0; i < n; i++) {
    if (i === 0) {
      const [nx, ny] = segNorm[0];
      out.push([pts[0][0] + nx * off, pts[0][1] + ny * off]);
    } else if (i === n - 1) {
      const [nx, ny] = segNorm[n - 2];
      out.push([pts[i][0] + nx * off, pts[i][1] + ny * off]);
    } else {
      const n0 = segNorm[i - 1];
      const n1 = segNorm[i];
      const bx = n0[0] + n1[0];
      const by = n0[1] + n1[1];
      const bLen = Math.hypot(bx, by);
      if (bLen < 1e-4) {
        out.push([pts[i][0] + n0[0] * off, pts[i][1] + n0[1] * off]);
      } else {
        const ux = bx / bLen;
        const uy = by / bLen;
        const dot = ux * n0[0] + uy * n0[1];
        const scale = dot > 0.35 ? Math.min(2.0, 1 / dot) : 1;
        out.push([pts[i][0] + ux * off * scale, pts[i][1] + uy * off * scale]);
      }
    }
  }
  return out;
}

export function buildBlockArrowD(wirePts, halfW, headHalfW, headLen, hasStart, hasEnd) {
  const clean = dedupePoints(wirePts, { minDist: 0.25 });
  if (clean.length < 2) return '';
  const total = polylineLength(clean);
  if (!(total > 0.5)) return '';

  const maxHead = hasStart && hasEnd ? total * 0.28 : total * 0.38;
  const hLen = Math.min(headLen, maxHead);
  const shaft = slicePolyline(clean, hasStart ? hLen : 0, hasEnd ? hLen : 0);
  const left = miterOffsetPts(shaft, -halfW);
  const right = miterOffsetPts(shaft, halfW);

  const startTip = clean[0];
  const endTip = clean[clean.length - 1];
  const sDx = shaft[1][0] - shaft[0][0];
  const sDy = shaft[1][1] - shaft[0][1];
  const sL = Math.hypot(sDx, sDy) || 1;
  const sNx = -sDy / sL;
  const sNy = sDx / sL;

  const eIdx = shaft.length - 1;
  const eDx = shaft[eIdx][0] - shaft[eIdx - 1][0];
  const eDy = shaft[eIdx][1] - shaft[eIdx - 1][1];
  const eL = Math.hypot(eDx, eDy) || 1;
  const eNx = -eDy / eL;
  const eNy = eDx / eL;

  const poly = [];
  if (hasStart) {
    poly.push(startTip);
    poly.push([shaft[0][0] - sNx * headHalfW, shaft[0][1] - sNy * headHalfW]);
  }
  for (const p of left) poly.push(p);
  if (hasEnd) {
    poly.push([shaft[eIdx][0] - eNx * headHalfW, shaft[eIdx][1] - eNy * headHalfW]);
    poly.push(endTip);
    poly.push([shaft[eIdx][0] + eNx * headHalfW, shaft[eIdx][1] + eNy * headHalfW]);
  }
  for (let i = right.length - 1; i >= 0; i--) poly.push(right[i]);
  if (hasStart) {
    poly.push([shaft[0][0] + sNx * headHalfW, shaft[0][1] + sNy * headHalfW]);
  }
  return 'M' + poly.map(p => `${round1(p[0])} ${round1(p[1])}`).join(' L') + ' Z';
}

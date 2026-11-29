// Declarative protocol timing waveform track renderer (<g class="el wave">).
import { arr, clamp, isFinNum, round1 } from '../core/model.mjs';
import { estimateTextWidth } from '../core/text.mjs';
import { waveLabelBox, waveTrackBox } from '../core/geometry.mjs';
import { kindVar, ptsAttr, svgEl, writeRichSpanContent, writeSvgLines } from './svg-primitives.mjs';

export function drawWave(ctx, e) {
  const { layers, kinds, base, gMap } = ctx;
  const tb = e._box || waveTrackBox(e, base);
  const { x, y, w, h } = tb;
  const g = svgEl('g', { class: 'el wave', 'data-id': e.id }, layers.nodes);
  g.style.setProperty('--k', kindVar(kinds, e.kind));

  // Invisible bounds rect
  svgEl('rect', {
    class: 'wave-track',
    x: round1(x),
    y: round1(y),
    width: round1(w),
    height: round1(h),
    fill: 'none',
    stroke: 'none',
  }, g);

  const waveLbls = [];
  const railSize = isFinNum(e.size) && e.size > 0 ? e.size : base * 0.9;
  if (e.label) {
    const lx = x - 10;
    const cy = y + h / 2;
    const t = svgEl('text', {
      class: 'lbl wave-rail-lbl',
      'font-size': round1(railSize),
      'text-anchor': 'end',
    }, g);
    const lines = String(e.label).split('\n');
    if (lines.length > 1) {
      writeSvgLines(t, e.label, round1(lx), round1(cy), railSize);
    } else {
      t.setAttribute('x', round1(lx));
      t.setAttribute('y', round1(cy + railSize * 0.35));
      writeRichSpanContent(t, e.label, railSize);
    }
    waveLbls.push({ el: t, fallback: waveLabelBox(e, base) });
  }

  const padY = Math.max(2, h * 0.12);
  const yTop = y + padY;
  const yBot = y + h - padY;
  const yMid = y + h / 2;
  const innerH = Math.max(4, yBot - yTop);
  const segLabelSize = Math.min(railSize * 0.92, innerH * 0.62);

  const levelToY = (lv, fallbackY) => {
    if (lv === 'high') return yTop;
    if (lv === 'low') return yBot;
    if (lv === 'mid') return yMid;
    if (isFinNum(lv)) return yBot - clamp(lv, 0, 1) * (yBot - yTop);
    return fallbackY;
  };

  let cx = x;
  let prevSingleY = null;
  let strokeCmds = [];
  const flushStroke = () => {
    if (!strokeCmds.length) return;
    svgEl('path', { class: 'wave-stroke', d: strokeCmds.join(' ') }, g);
    strokeCmds = [];
  };

  const pendingLabels = [];
  const queueSegLabel = (label, lx, ly) => {
    if (label == null || String(label) === '') return;
    pendingLabels.push({ label, lx, ly });
  };

  for (const seg of arr(e.segments)) {
    if (!seg || !isFinNum(seg.w) || !(seg.w > 0)) continue;
    const sw = seg.w;
    const x0 = cx;
    const x1 = cx + sw;
    const st = seg.type || 'mid';

    if (st === 'high' || st === 'low' || st === 'mid') {
      const sy = st === 'high' ? yTop : st === 'low' ? yBot : yMid;
      if (seg.highlight) {
        svgEl('rect', {
          class: 'wave-hi',
          x: round1(x0),
          y: round1(yTop),
          width: round1(sw),
          height: round1(innerH),
        }, g);
      }
      if (prevSingleY == null) {
        strokeCmds.push(`M${round1(x0)} ${round1(sy)} L${round1(x1)} ${round1(sy)}`);
      } else {
        if (Math.abs(prevSingleY - sy) > 0.5) {
          strokeCmds.push(`L${round1(x0)} ${round1(sy)}`);
        }
        strokeCmds.push(`L${round1(x1)} ${round1(sy)}`);
      }
      prevSingleY = sy;
      if (seg.label) {
        const ly = st === 'high' ? yMid + innerH * 0.08 : st === 'low' ? yMid - innerH * 0.08 : yTop + innerH * 0.25;
        queueSegLabel(seg.label, x0 + sw / 2, ly);
      }
    } else if (st === 'ramp') {
      const yFrom = levelToY(seg.from, prevSingleY != null ? prevSingleY : yMid);
      const yTo = levelToY(seg.to, yMid);
      if (seg.highlight) {
        svgEl('rect', {
          class: 'wave-hi',
          x: round1(x0),
          y: round1(yTop),
          width: round1(sw),
          height: round1(innerH),
        }, g);
      }
      if (prevSingleY == null) {
        strokeCmds.push(`M${round1(x0)} ${round1(yFrom)} L${round1(x1)} ${round1(yTo)}`);
      } else {
        if (Math.abs(prevSingleY - yFrom) > 0.5) {
          strokeCmds.push(`L${round1(x0)} ${round1(yFrom)}`);
        }
        strokeCmds.push(`L${round1(x1)} ${round1(yTo)}`);
      }
      prevSingleY = yTo;
      if (seg.label) queueSegLabel(seg.label, x0 + sw / 2, yMid);
    } else if (st === 'data') {
      flushStroke();
      const taper = Math.min(sw * 0.24, innerH * 0.35, 10);
      const poly = [
        [x0, yMid],
        [x0 + taper, yTop],
        [x1 - taper, yTop],
        [x1, yMid],
        [x1 - taper, yBot],
        [x0 + taper, yBot],
      ];
      svgEl('polygon', {
        class: 'wave-data' + (seg.highlight ? ' is-hi' : ''),
        points: ptsAttr(poly),
      }, g);
      if (seg.label) queueSegLabel(seg.label, x0 + sw / 2, yMid);
      prevSingleY = null;
    } else if (st === 'clk') {
      flushStroke();
      const count = isFinNum(seg.cycles) && seg.cycles > 0
        ? Math.max(1, Math.round(seg.cycles))
        : Math.max(1, Math.round(sw / (h * 0.85)));
      const cw = sw / count;
      const cmds = [];
      for (let i = 0; i < count; i++) {
        const cx0 = x0 + i * cw;
        const cx1 = cx0 + cw;
        const t = Math.min(cw * 0.28, innerH * 0.35);
        if (cw <= innerH * 0.7) {
          const cm = (cx0 + cx1) / 2;
          cmds.push(`M${round1(cx0)} ${round1(yMid)} L${round1(cm)} ${round1(yTop)} L${round1(cx1)} ${round1(yMid)} L${round1(cm)} ${round1(yBot)} Z`);
        } else {
          cmds.push(`M${round1(cx0)} ${round1(yMid)} L${round1(cx0 + t)} ${round1(yTop)} L${round1(cx1 - t)} ${round1(yTop)} L${round1(cx1)} ${round1(yMid)} L${round1(cx1 - t)} ${round1(yBot)} L${round1(cx0 + t)} ${round1(yBot)} Z`);
        }
      }
      svgEl('path', {
        class: 'wave-clk' + (seg.highlight ? ' is-hi' : ''),
        d: cmds.join(' '),
      }, g);
      if (seg.label) queueSegLabel(seg.label, x0 + sw / 2, yMid);
      prevSingleY = null;
    } else if (st === 'x') {
      flushStroke();
      const taper = Math.min(sw * 0.24, innerH * 0.35, 10);
      const poly = [
        [x0, yMid],
        [x0 + taper, yTop],
        [x1 - taper, yTop],
        [x1, yMid],
        [x1 - taper, yBot],
        [x0 + taper, yBot],
      ];
      svgEl('polygon', { class: 'wave-x', points: ptsAttr(poly) }, g);
      const lx0 = x0 + taper;
      const lx1 = x1 - taper;
      if (lx1 > lx0 + 2) {
        const pitch = Math.max(6, Math.round(innerH * 0.42));
        const dxSpan = innerH * 0.48;
        const hCmds = [];
        for (let sx = lx0 - dxSpan; sx < lx1; sx += pitch) {
          const ax = sx;
          const bx = sx + dxSpan;
          const t0 = Math.max(0, (lx0 - ax) / dxSpan);
          const t1 = Math.min(1, (lx1 - ax) / dxSpan);
          if (t1 > t0 + 0.02) {
            const px0 = ax + (bx - ax) * t0;
            const py0 = yBot + (yTop - yBot) * t0;
            const px1 = ax + (bx - ax) * t1;
            const py1 = yBot + (yTop - yBot) * t1;
            hCmds.push(`M${round1(px0)} ${round1(py0)} L${round1(px1)} ${round1(py1)}`);
          }
        }
        if (hCmds.length) svgEl('path', { class: 'wave-hatch', d: hCmds.join(' ') }, g);
      }
      if (seg.label) queueSegLabel(seg.label, x0 + sw / 2, yMid);
      prevSingleY = null;
    } else if (st === 'gap') {
      flushStroke();
      const mx = x0 + sw / 2;
      const sGap = Math.min(sw * 0.16, 4.5);
      const tilt = Math.min(sw * 0.14, innerH * 0.22, 5);
      const dGap = [
        `M${round1(mx - sGap - tilt)} ${round1(yBot + 2)} L${round1(mx - sGap + tilt)} ${round1(yTop - 2)}`,
        `M${round1(mx + sGap - tilt)} ${round1(yBot + 2)} L${round1(mx + sGap + tilt)} ${round1(yTop - 2)}`,
      ].join(' ');
      svgEl('path', { class: 'wave-gap', d: dGap }, g);
      if (seg.label) queueSegLabel(seg.label, mx, yMid);
      prevSingleY = null;
    }

    cx = x1;
  }
  flushStroke();

  for (const pl of pendingLabels) {
    const t = svgEl('text', {
      class: 'wave-lbl',
      'font-size': round1(segLabelSize),
      'text-anchor': 'middle',
    }, g);
    const lines = String(pl.label).split('\n');
    if (lines.length > 1) {
      writeSvgLines(t, pl.label, round1(pl.lx), round1(pl.ly), segLabelSize);
    } else {
      t.setAttribute('x', round1(pl.lx));
      t.setAttribute('y', round1(pl.ly + segLabelSize * 0.34));
      writeRichSpanContent(t, pl.label, segLabelSize);
    }
    const lw = Math.max(...lines.map(s => estimateTextWidth(s, segLabelSize)));
    const lh = lines.length * segLabelSize * 1.25;
    waveLbls.push({ el: t, fallback: { x: pl.lx - lw / 2, y: pl.ly - lh / 2, w: lw, h: lh } });
  }

  e._waveLbls = waveLbls;
  gMap[e.id] = g;
}

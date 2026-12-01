// Declarative protocol timing waveform track & cycle-grid renderer
// (<g class="L-wave-grid"> + <g class="el wave">).
// Supports both WaveDrom compact character strings (`wave` + `data` + `period` + `phase` + `ticks`)
// and legacy `segments` arrays with 100% backward compatibility.

import { arr, clamp, isFinNum, round1 } from '../core/model.mjs';
import { estimateTextWidth } from '../core/text.mjs';
import { waveLabelBox, waveTrackBox } from '../core/geometry.mjs';
import {
  effectiveWaveCycleW,
  formatWaveTickLabel,
  parseWaveTokens,
  shouldShowWaveTicks,
  waveDataSlotVar,
  waveTotalCycles,
} from '../core/wave.mjs';
import { kindVar, ptsAttr, svgEl, writeRichSpanContent, writeSvgLines } from './svg-primitives.mjs';

/**
 * Render background vertical sampling grid lines (`.wave-grid`) and top cycle rulers (`.wave-tick`)
 * across co-aligned bands of `wave` tracks in `layers.waveGrid` (behind `.wave` strokes & envelopes).
 */
export function drawWaveBandsGrid(ctx, waves) {
  const { layers, base } = ctx;
  const hostLayer = layers.waveGrid || layers.groups;
  if (!hostLayer || !Array.isArray(waves) || !waves.length) return;
  let gridGroup = null;
  const ensureGridGroup = () => {
    if (!gridGroup) gridGroup = svgEl('g', { class: 'L-wave-grid' }, hostLayer);
    return gridGroup;
  };

  // Group co-aligned wave tracks sharing the same t=0 X origin
  const bands = [];
  for (const wv of waves) {
    if (!wv || wv.hidden) continue;
    const tb = wv._box || waveTrackBox(wv, base);
    if (!tb || !(tb.w > 0)) continue;
    const found = bands.find(b => Math.abs(b.x - tb.x) <= 2);
    if (found) {
      found.items.push({ wv, tb });
    } else {
      bands.push({ x: tb.x, items: [{ wv, tb }] });
    }
  }

  for (const band of bands) {
    band.items.sort((a, b) => a.tb.y - b.tb.y);
    const orderedWaves = band.items.map(it => it.wv);
    const topItem = band.items[0];
    const botItem = band.items[band.items.length - 1];
    const topWave = topItem.wv;

    const hasWaveStr = orderedWaves.some(w => typeof w.wave === 'string' && w.wave.length > 0);
    const hasClkSeg = orderedWaves.some(w => Array.isArray(w.segments) && w.segments.some(s => s && s.type === 'clk'));
    const showTicks = Boolean(topWave._showTicks || shouldShowWaveTicks(topWave, orderedWaves.length));
    const showGrid = topWave.ticks !== false && (hasWaveStr || hasClkSeg || showTicks);
    if (!showGrid && !showTicks) continue;

    const cw = effectiveWaveCycleW(topWave, base);
    if (!(cw > 4)) continue;

    let maxCycles = 0;
    for (const it of band.items) {
      const c = waveTotalCycles(it.wv);
      if (c > maxCycles) maxCycles = c;
    }
    const intCycles = Math.max(1, Math.round(maxCycles));
    const x0 = topItem.tb.x;
    const maxRightX = Math.max(...band.items.map(it => it.tb.x + it.tb.w));

    if (showGrid) {
      const yGridTop = round1(topItem.tb.y - 3);
      const yGridBot = round1(botItem.tb.y + botItem.tb.h + 3);
      for (let c = 0; c <= intCycles; c++) {
        const gx = round1(x0 + c * cw);
        if (gx > maxRightX + 2) break;
        svgEl('line', {
          class: 'wave-grid',
          x1: gx,
          y1: yGridTop,
          x2: gx,
          y2: yGridBot,
        }, ensureGridGroup());
      }
    }

    if (showTicks) {
      const tickSize = round1(clamp(base * 0.72, 10, 12.5));
      const ty = round1(topItem.tb.y - 7);
      for (let c = 0; c < intCycles; c++) {
        const tx = round1(x0 + (c + 0.5) * cw);
        if (tx > maxRightX + cw * 0.45) break;
        const t = svgEl('text', {
          class: 'wave-tick',
          x: tx,
          y: ty,
          'font-size': tickSize,
          'text-anchor': 'middle',
        }, ensureGridGroup());
        t.textContent = formatWaveTickLabel(topWave, c);
      }
    }
  }
}

function appendHatchLines(g, lx0, lx1, yTop, yBot, innerH) {
  if (!(lx1 > lx0 + 2)) return;
  const pitch = Math.max(6, Math.round(innerH * 0.42));
  const dxSpan = innerH * 0.48;
  const hCmds = [];
  for (let sx = lx0 - dxSpan; sx < lx1; sx += pitch) {
    const ax = sx;
    const bx = sx + dxSpan;
    const u0 = Math.max(0, (lx0 - ax) / dxSpan);
    const u1 = Math.min(1, (lx1 - ax) / dxSpan);
    if (u1 > u0 + 0.02) {
      const px0 = ax + (bx - ax) * u0;
      const py0 = yBot + (yTop - yBot) * u0;
      const px1 = ax + (bx - ax) * u1;
      const py1 = yBot + (yTop - yBot) * u1;
      hCmds.push(`M${round1(px0)} ${round1(py0)} L${round1(px1)} ${round1(py1)}`);
    }
  }
  if (hCmds.length) svgEl('path', { class: 'wave-hatch', d: hCmds.join(' ') }, g);
}

function appendClockSquareWave(g, {
  x0,
  pulses,
  cw,
  yTop,
  yBot,
  yMid,
  innerH,
  posedge = true,
  arrowEdge = false,
  highlight = false,
}) {
  const hiFillCmds = [];
  const clkCmds = [];
  const arrCmds = [];
  const aw = clamp(innerH * 0.14, 2.2, 3.3);
  const ah = clamp(innerH * 0.19, 2.8, 4.2);

  for (let i = 0; i < pulses; i++) {
    const cx0 = x0 + i * cw;
    const cx1 = cx0 + cw;
    const cm = cx0 + cw * 0.5;

    if (posedge) {
      hiFillCmds.push(
        `M${round1(cx0)} ${round1(yBot)} L${round1(cx0)} ${round1(yTop)} L${round1(cm)} ${round1(yTop)} L${round1(cm)} ${round1(yBot)} Z`
      );
      if (i === 0) {
        clkCmds.push(`M${round1(cx0)} ${round1(yBot)}`);
      }
      clkCmds.push(
        `L${round1(cx0)} ${round1(yTop)} L${round1(cm)} ${round1(yTop)} L${round1(cm)} ${round1(yBot)} L${round1(cx1)} ${round1(yBot)}`
      );
      if (arrowEdge) {
        arrCmds.push(
          `M${round1(cx0)} ${round1(yMid - ah)} L${round1(cx0 - aw)} ${round1(yMid + ah * 0.72)} L${round1(cx0 + aw)} ${round1(yMid + ah * 0.72)} Z`
        );
      }
    } else {
      hiFillCmds.push(
        `M${round1(cm)} ${round1(yBot)} L${round1(cm)} ${round1(yTop)} L${round1(cx1)} ${round1(yTop)} L${round1(cx1)} ${round1(yBot)} Z`
      );
      if (i === 0) {
        clkCmds.push(`M${round1(cx0)} ${round1(yTop)}`);
      }
      clkCmds.push(
        `L${round1(cx0)} ${round1(yBot)} L${round1(cm)} ${round1(yBot)} L${round1(cm)} ${round1(yTop)} L${round1(cx1)} ${round1(yTop)}`
      );
      if (arrowEdge) {
        arrCmds.push(
          `M${round1(cx0)} ${round1(yMid + ah)} L${round1(cx0 - aw)} ${round1(yMid - ah * 0.72)} L${round1(cx0 + aw)} ${round1(yMid - ah * 0.72)} Z`
        );
      }
    }
  }

  if (hiFillCmds.length) {
    svgEl('path', { class: 'wave-hi-fill', d: hiFillCmds.join(' ') }, g);
  }
  svgEl('path', {
    class: 'wave-clk' + (highlight ? ' is-hi' : ''),
    d: clkCmds.join(' '),
  }, g);
  if (arrCmds.length) {
    svgEl('path', { class: 'wave-edge-arr', d: arrCmds.join(' ') }, g);
  }
}

function appendGapBreak(g, mx, sw, yTop, yBot, innerH) {
  const sGap = Math.min(sw * 0.16, 3.8);
  const amp = Math.min(sw * 0.12, 2.8);
  const y0 = yTop - 2.5;
  const y1 = yBot + 2.5;
  const ym = (y0 + y1) / 2;
  const waveBreak = cx =>
    `M${round1(cx)} ${round1(y0)} Q${round1(cx + amp)} ${round1((y0 + ym) / 2)} ${round1(cx)} ${round1(ym)} Q${round1(cx - amp)} ${round1((ym + y1) / 2)} ${round1(cx)} ${round1(y1)}`;
  svgEl('path', {
    class: 'wave-gap',
    d: `${waveBreak(mx - sGap)} ${waveBreak(mx + sGap)}`,
  }, g);
}

/**
 * Render WaveDrom compact string (`e.wave`) into `<g class="el wave">` with slew-matched
 * single-bit & multi-bit transitions, breathing high-fills, and slot-colored data beats.
 */
function renderWaveDromStringTrack(g, e, { x, yTop, yBot, yMid, innerH, base, queueSegLabel }) {
  const cw = effectiveWaveCycleW(e, base);
  const tokens = parseWaveTokens(e.wave, arr(e.data), e.period, e.phase);
  if (!tokens.length) return;

  const halfSlew = clamp(cw * 0.045, 2.2, 3.8);
  const isSingleBit = tok => tok && (tok.kind === 'level' || tok.kind === 'z');
  const singleBitY = tok => {
    if (!tok) return null;
    if (tok.kind === 'level') return tok.level === 'high' ? yTop : yBot;
    if (tok.kind === 'z') return yMid;
    return null;
  };

  let strokeCmds = [];
  const flushStroke = () => {
    if (!strokeCmds.length) return;
    svgEl('path', { class: 'wave-stroke', d: strokeCmds.join(' ') }, g);
    strokeCmds = [];
  };

  const hiFillCmds = [];
  const edgeArrCmds = [];
  const zCmds = [];
  const aw = clamp(innerH * 0.14, 2.2, 3.2);
  const ah = clamp(innerH * 0.18, 2.6, 4.0);

  // First pass for background high-level fills so `.wave-hi-fill` always renders behind `.wave-stroke`
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok.kind !== 'level' || tok.level !== 'high') continue;
    const x0 = x + tok.t0 * cw;
    const x1 = x + tok.t1 * cw;
    const prev = i > 0 ? tokens[i - 1] : null;
    const next = i < tokens.length - 1 ? tokens[i + 1] : null;
    const prevFromLow = prev && prev.kind === 'level' && prev.level === 'low';
    const nextToLow = next && next.kind === 'level' && next.level === 'low';
    const prevSlew = isSingleBit(prev) && singleBitY(prev) !== yTop;
    const nextSlew = isSingleBit(next) && singleBitY(next) !== yTop;
    const topL = prevSlew ? x0 + halfSlew : x0;
    const botL = prevFromLow ? x0 - halfSlew : topL;
    const topR = nextSlew ? x1 - halfSlew : x1;
    const botR = nextToLow ? x1 + halfSlew : topR;
    if (topR > topL) {
      hiFillCmds.push(
        `M${round1(botL)} ${round1(yBot)} L${round1(topL)} ${round1(yTop)} L${round1(topR)} ${round1(yTop)} L${round1(botR)} ${round1(yBot)} Z`
      );
    }
  }
  if (hiFillCmds.length) {
    svgEl('path', { class: 'wave-hi-fill', d: hiFillCmds.join(' ') }, g);
  }

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const x0 = x + tok.t0 * cw;
    const x1 = x + tok.t1 * cw;
    const sw = Math.max(1, x1 - x0);
    const prev = i > 0 ? tokens[i - 1] : null;
    const next = i < tokens.length - 1 ? tokens[i + 1] : null;

    if (tok.kind === 'clk') {
      flushStroke();
      appendClockSquareWave(g, {
        x0,
        pulses: tok.pulses,
        cw: cw * tok.period,
        yTop,
        yBot,
        yMid,
        innerH,
        posedge: tok.posedge,
        arrowEdge: tok.arrowEdge,
        highlight: false,
      });
    } else if (tok.kind === 'level' || tok.kind === 'z') {
      const sy = singleBitY(tok);
      const prevY = isSingleBit(prev) ? singleBitY(prev) : null;
      const nextY = isSingleBit(next) ? singleBitY(next) : null;
      const hasStartSlew = prevY != null && Math.abs(prevY - sy) > 0.5;
      const hasEndSlew = nextY != null && Math.abs(nextY - sy) > 0.5;

      const flatStart = hasStartSlew ? Math.min(x1, x0 + halfSlew) : x0;
      const flatEnd = hasEndSlew ? Math.max(flatStart, x1 - halfSlew) : x1;

      if (tok.kind === 'z') {
        if (hasStartSlew) {
          strokeCmds.push(`L${round1(flatStart)} ${round1(sy)}`);
        }
        flushStroke();
        zCmds.push(`M${round1(flatStart)} ${round1(sy)} L${round1(flatEnd)} ${round1(sy)}`);
        if (hasEndSlew) {
          strokeCmds.push(`M${round1(flatEnd)} ${round1(sy)}`);
        }
      } else {
        if (!strokeCmds.length) {
          if (hasStartSlew) {
            strokeCmds.push(`M${round1(x0 - halfSlew)} ${round1(prevY)} L${round1(flatStart)} ${round1(sy)}`);
          } else if (prev && (prev.kind === 'data' || prev.kind === 'x')) {
            strokeCmds.push(`M${round1(x0)} ${round1(yMid)} L${round1(Math.min(x1, x0 + halfSlew))} ${round1(sy)}`);
          } else {
            strokeCmds.push(`M${round1(flatStart)} ${round1(sy)}`);
          }
        } else if (hasStartSlew) {
          strokeCmds.push(`L${round1(flatStart)} ${round1(sy)}`);
        }

        const endTargetX = (next && (next.kind === 'data' || next.kind === 'x'))
          ? Math.max(flatStart, x1 - halfSlew)
          : flatEnd;
        strokeCmds.push(`L${round1(endTargetX)} ${round1(sy)}`);
        if (next && (next.kind === 'data' || next.kind === 'x')) {
          strokeCmds.push(`L${round1(x1)} ${round1(yMid)}`);
        }

        if (tok.arrowEdge && hasStartSlew) {
          const isRise = sy < prevY;
          edgeArrCmds.push(
            isRise
              ? `M${round1(x0)} ${round1(yMid - ah)} L${round1(x0 - aw)} ${round1(yMid + ah * 0.72)} L${round1(x0 + aw)} ${round1(yMid + ah * 0.72)} Z`
              : `M${round1(x0)} ${round1(yMid + ah)} L${round1(x0 - aw)} ${round1(yMid - ah * 0.72)} L${round1(x0 + aw)} ${round1(yMid - ah * 0.72)} Z`
          );
        }
      }
    } else if (tok.kind === 'data') {
      flushStroke();
      const taper = Math.min(sw * 0.22, halfSlew * 1.45, 6);
      const poly = [
        [x0, yMid],
        [x0 + taper, yTop],
        [x1 - taper, yTop],
        [x1, yMid],
        [x1 - taper, yBot],
        [x0 + taper, yBot],
      ];
      const polyEl = svgEl('polygon', {
        class: 'wave-data',
        points: ptsAttr(poly),
      }, g);
      const slotVar = waveDataSlotVar(tok.slotCode);
      if (slotVar) {
        polyEl.style.setProperty('--k', slotVar);
      }
      if (tok.label) {
        queueSegLabel(tok.label, (x0 + x1) / 2, yMid);
      }
    } else if (tok.kind === 'x') {
      flushStroke();
      const taper = Math.min(sw * 0.22, halfSlew * 1.45, 6);
      const poly = [
        [x0, yMid],
        [x0 + taper, yTop],
        [x1 - taper, yTop],
        [x1, yMid],
        [x1 - taper, yBot],
        [x0 + taper, yBot],
      ];
      svgEl('polygon', { class: 'wave-x', points: ptsAttr(poly) }, g);
      appendHatchLines(g, x0 + taper, x1 - taper, yTop, yBot, innerH);
    } else if (tok.kind === 'gap') {
      flushStroke();
      const mx = (x0 + x1) / 2;
      const prevY = isSingleBit(prev) ? singleBitY(prev) : null;
      const nextY = isSingleBit(next) ? singleBitY(next) : null;
      if (prevY != null) {
        svgEl('path', { class: 'wave-stroke', d: `M${round1(x0)} ${round1(prevY)} L${round1(mx - 4)} ${round1(prevY)}` }, g);
      }
      if (nextY != null) {
        svgEl('path', { class: 'wave-stroke', d: `M${round1(mx + 4)} ${round1(nextY)} L${round1(x1)} ${round1(nextY)}` }, g);
      }
      appendGapBreak(g, mx, sw, yTop, yBot, innerH);
    }
  }

  flushStroke();
  if (zCmds.length) {
    svgEl('path', { class: 'wave-stroke wave-z', d: zCmds.join(' ') }, g);
  }
  if (edgeArrCmds.length) {
    svgEl('path', { class: 'wave-edge-arr', d: edgeArrCmds.join(' ') }, g);
  }
}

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

  const padY = Math.max(2, h * 0.14);
  const yTop = y + padY;
  const yBot = y + h - padY;
  const yMid = y + h / 2;
  const innerH = Math.max(4, yBot - yTop);
  const segLabelSize = Math.min(railSize * 0.92, innerH * 0.64);

  const pendingLabels = [];
  const queueSegLabel = (label, lx, ly) => {
    if (label == null || String(label) === '') return;
    pendingLabels.push({ label, lx, ly });
  };

  if (typeof e.wave === 'string' && e.wave.length > 0) {
    renderWaveDromStringTrack(g, e, { x, yTop, yBot, yMid, innerH, base, queueSegLabel });
  } else {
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
        } else if (st === 'high') {
          svgEl('rect', {
            class: 'wave-hi-fill',
            x: round1(x0),
            y: round1(yTop),
            width: round1(sw),
            height: round1(innerH),
          }, g);
        }
        const slew = Math.min(3.2, sw * 0.14);
        if (prevSingleY == null) {
          strokeCmds.push(`M${round1(x0)} ${round1(sy)} L${round1(x1)} ${round1(sy)}`);
        } else {
          if (Math.abs(prevSingleY - sy) > 0.5) {
            strokeCmds.push(`L${round1(x0 + slew)} ${round1(sy)}`);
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
        const taper = Math.min(sw * 0.22, innerH * 0.34, 7);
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
        appendClockSquareWave(g, {
          x0,
          pulses: count,
          cw: sw / count,
          yTop,
          yBot,
          yMid,
          innerH,
          posedge: true,
          arrowEdge: false,
          highlight: Boolean(seg.highlight),
        });
        if (seg.label) queueSegLabel(seg.label, x0 + sw / 2, yMid);
        prevSingleY = null;
      } else if (st === 'x') {
        flushStroke();
        const taper = Math.min(sw * 0.22, innerH * 0.34, 7);
        const poly = [
          [x0, yMid],
          [x0 + taper, yTop],
          [x1 - taper, yTop],
          [x1, yMid],
          [x1 - taper, yBot],
          [x0 + taper, yBot],
        ];
        svgEl('polygon', { class: 'wave-x', points: ptsAttr(poly) }, g);
        appendHatchLines(g, x0 + taper, x1 - taper, yTop, yBot, innerH);
        if (seg.label) queueSegLabel(seg.label, x0 + sw / 2, yMid);
        prevSingleY = null;
      } else if (st === 'gap') {
        flushStroke();
        const mx = x0 + sw / 2;
        appendGapBreak(g, mx, sw, yTop, yBot, innerH);
        if (seg.label) queueSegLabel(seg.label, mx, yMid);
        prevSingleY = null;
      }

      cx = x1;
    }
    flushStroke();
  }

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

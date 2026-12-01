// Pure isomorphic WaveDrom-compatible waveform parser, uniform cycle sizing,
// and cross-track causal timing link (`<waveId>@<cycle>`) geometry.
// ZERO node:* imports, ZERO elkjs, ZERO DOM globals.

import { arr, clamp, isFinNum, round1 } from './model.mjs';
import { estimateBoldWidth } from './text.mjs';

export const VALID_WAVE_RE = /^[pPnN01lhLH=2-9xz.|]+$/;
export const WAVE_ENDPOINT_SIDES = new Set(['top', 'bottom', 'mid', 'center']);
export const WAVE_TICK_BAND_H = 20;
export const DEFAULT_WAVE_CYCLE_W = 80;

/**
 * Parse a WaveDrom-style compact `wave` string + optional `data` array into normalized
 * time-ordered token runs in cycle units.
 *
 * Character semantics (1 char = `period` cycles, default 1):
 * - `'p'` / `'P'`: posedge digital square-wave clock (50% duty high-then-low; `'P'` draws ↑ arrow on posedge)
 * - `'n'` / `'N'`: negedge digital square-wave clock (50% duty low-then-high; `'N'` draws ↓ arrow on negedge)
 * - `'0'` / `'l'` / `'L'`: low level (`yBot`)
 * - `'1'` / `'h'` / `'H'`: high level (`yTop`, with translucent high-fill underneath)
 * - `'='` / `'2'`..`'9'`: multi-bit data bus envelope (`'='` uses track `--k`; `'2'..'9'` map to semantic slots)
 * - `'x'`: invalid / unknown bus envelope (diagonal hatch)
 * - `'z'`: high-Z tri-state (`yMid` dashed line)
 * - `'.'`: extend / repeat previous state (`"P..."` = 4 clock pulses; `"=."` = 2-cycle wide data beat)
 * - `'|'`: time-compression gap break (cross-track aligned double-wave break)
 */
export function parseWaveTokens(waveStr, dataArr = [], period = 1, phase = 0) {
  const s = typeof waveStr === 'string' ? waveStr : '';
  if (!s.length) return [];
  const per = isFinNum(period) && period > 0 ? period : 1;
  const ph = isFinNum(phase) ? phase : 0;
  const data = Array.isArray(dataArr) ? dataArr : [];
  let dataIdx = 0;

  const tokens = [];
  let lastSignalCh = 'x';
  let i = 0;
  while (i < s.length) {
    const isRepeat = s[i] === '.';
    let ch = isRepeat ? lastSignalCh : s[i];
    let spanChars = 1;
    // '|' is always a single-cycle time-compression break; '.' after '|' repeats the pre-gap signal state!
    if (ch !== '|') {
      if (!isRepeat) lastSignalCh = ch;
      while (i + spanChars < s.length && s[i + spanChars] === '.') {
        spanChars++;
      }
    }

    const rawT0 = i * per - ph;
    const rawT1 = (i + spanChars) * per - ph;
    const t0 = Math.max(0, rawT0);
    const t1 = Math.max(t0, rawT1);
    const spanCycles = t1 - t0;

    if (spanCycles > 1e-6) {
      if (ch === 'p' || ch === 'P' || ch === 'n' || ch === 'N') {
        tokens.push({
          kind: 'clk',
          char: ch,
          posedge: ch === 'p' || ch === 'P',
          arrowEdge: ch === 'P' || ch === 'N',
          pulses: spanChars,
          period: per,
          rawT0,
          t0,
          t1,
          spanCycles,
        });
      } else if (ch === '0' || ch === 'l' || ch === 'L') {
        tokens.push({
          kind: 'level',
          level: 'low',
          char: ch,
          arrowEdge: ch === 'L',
          t0,
          t1,
          spanCycles,
        });
      } else if (ch === '1' || ch === 'h' || ch === 'H') {
        tokens.push({
          kind: 'level',
          level: 'high',
          char: ch,
          arrowEdge: ch === 'H',
          t0,
          t1,
          spanCycles,
        });
      } else if (ch === '=' || (ch >= '2' && ch <= '9')) {
        const label = !isRepeat && dataIdx < data.length && data[dataIdx] != null ? String(data[dataIdx]) : '';
        if (!isRepeat) dataIdx++;
        tokens.push({
          kind: 'data',
          char: ch,
          slotCode: ch === '=' ? null : Number(ch),
          label,
          t0,
          t1,
          spanCycles,
        });
      } else if (ch === 'x') {
        tokens.push({
          kind: 'x',
          char: ch,
          t0,
          t1,
          spanCycles,
        });
      } else if (ch === 'z') {
        tokens.push({
          kind: 'z',
          char: ch,
          t0,
          t1,
          spanCycles,
        });
      } else if (ch === '|') {
        tokens.push({
          kind: 'gap',
          char: ch,
          t0,
          t1,
          spanCycles,
        });
      }
    }

    i += spanChars;
  }

  return tokens;
}

/**
 * Total cycle count covered by a `type: "wave"` element.
 */
export function waveTotalCycles(e) {
  if (!e || typeof e !== 'object') return 0;
  if (typeof e.wave === 'string' && e.wave.length > 0) {
    const per = isFinNum(e.period) && e.period > 0 ? e.period : 1;
    const ph = isFinNum(e.phase) ? e.phase : 0;
    return Math.max(0.5, e.wave.length * per - Math.max(0, ph));
  }
  if (Array.isArray(e.segments) && e.segments.length > 0) {
    let clkCycles = 0;
    let totalW = 0;
    for (const seg of e.segments) {
      if (!seg || !isFinNum(seg.w) || !(seg.w > 0)) continue;
      totalW += seg.w;
      if (seg.type === 'clk' && isFinNum(seg.cycles) && seg.cycles > 0) {
        clkCycles += seg.cycles;
      }
    }
    if (clkCycles > 0) return clkCycles;
    const cw = isFinNum(e.cycleW) && e.cycleW > 0 ? e.cycleW : DEFAULT_WAVE_CYCLE_W;
    return totalW > 0 ? totalW / cw : 0;
  }
  return 0;
}

/**
 * Effective pixel width per cycle (`cycleW`) for a single wave element.
 */
export function effectiveWaveCycleW(e, baseFontSize = 16) {
  if (e && isFinNum(e.cycleW) && e.cycleW > 0) return e.cycleW;
  if (e && typeof e.wave === 'string' && e.wave.length > 0) {
    return computeUniformCycleWidth([e], baseFontSize);
  }
  return DEFAULT_WAVE_CYCLE_W;
}

/**
 * Compute a shared, strictly uniform `cycleW` across a co-aligned group of `wave` elements
 * so every single-cycle and multi-cycle `data` label fits with crisp breathing room inside its
 * hexagonal envelope, while all tracks share exact 0.0px cycle-edge alignment.
 */
export function computeUniformCycleWidth(waves, baseFontSize = 16, opts = {}) {
  const minCycleW = isFinNum(opts.minCycleW) && opts.minCycleW > 0 ? opts.minCycleW : 68;
  const defaultCycleW = isFinNum(opts.defaultCycleW) && opts.defaultCycleW > 0 ? opts.defaultCycleW : DEFAULT_WAVE_CYCLE_W;
  const targetTrackW = isFinNum(opts.targetTrackW) && opts.targetTrackW > 0 ? opts.targetTrackW : 0;

  let needCycleW = defaultCycleW;
  let maxCycles = 0;

  for (const e of arr(waves)) {
    if (!e || e.type !== 'wave') continue;
    if (isFinNum(e.cycleW) && e.cycleW > 0 && opts.respectExisting !== false) {
      needCycleW = Math.max(needCycleW, e.cycleW);
    }
    if (typeof e.wave !== 'string' || !e.wave.length) continue;

    const totalCyc = waveTotalCycles(e);
    if (totalCyc > maxCycles) maxCycles = totalCyc;

    const size = isFinNum(e.size) && e.size > 0 ? e.size : baseFontSize;
    const segLabelSize = size * 0.84;
    const tokens = parseWaveTokens(e.wave, arr(e.data), e.period, e.phase);
    for (const tok of tokens) {
      if (tok.kind === 'data' && tok.label) {
        const textW = estimateBoldWidth(tok.label, segLabelSize) + 24;
        const perCycle = textW / Math.max(0.25, tok.spanCycles);
        if (perCycle > needCycleW) needCycleW = perCycle;
      }
    }
  }

  if (targetTrackW > 0 && maxCycles > 0) {
    const fitted = clamp(targetTrackW / maxCycles, minCycleW, 185);
    if (fitted > needCycleW) needCycleW = fitted;
  }

  return round1(Math.max(minCycleW, Math.ceil(needCycleW)));
}

/**
 * Whether a top wave track in a wave band should render a cycle ruler (`.wave-tick`) above it.
 */
export function shouldShowWaveTicks(topWave, groupWaveCount = 1) {
  if (!topWave || topWave.type !== 'wave') return false;
  if (topWave.ticks === false) return false;
  if (topWave.ticks === true || typeof topWave.ticks === 'string') return true;
  if (typeof topWave.wave === 'string' && topWave.wave.length > 0 && groupWaveCount >= 2) {
    return true;
  }
  return false;
}

/**
 * Format a cycle index `c` (0-based) for `.wave-tick` ruler rendering.
 */
export function formatWaveTickLabel(topWave, c) {
  const start = Number.isInteger(topWave?.tickStart) ? topWave.tickStart : 0;
  const num = start + c;
  if (typeof topWave?.ticks === 'string' && topWave.ticks.length > 0) {
    return `${topWave.ticks}${num}`;
  }
  return String(num);
}

/**
 * Map WaveDrom data slot code `'2'..'9'` to theme-agnostic CSS variable reference.
 * - `2`: slot 1 (primary accent / info)
 * - `3`: ok / success (`--_ok`, e.g. valid retry / pass beat)
 * - `4`: slot 2 (amber / backpressure / wait state)
 * - `5`: danger / error (`--_danger`, e.g. `SLVERR` / parity error)
 * - `6`: slot 5 (purple / control)
 * - `7`: slot 6 (cyan / aux)
 * - `8`: slot 3 (emerald / alt)
 * - `9`: neutral (`--_neutral`)
 */
export function waveDataSlotVar(slotCode) {
  switch (slotCode) {
    case 2: return 'var(--_c1)';
    case 3: return 'var(--_ok)';
    case 4: return 'var(--_c2)';
    case 5: return 'var(--_danger)';
    case 6: return 'var(--_c5)';
    case 7: return 'var(--_c6)';
    case 8: return 'var(--_c3)';
    case 9: return 'var(--_neutral)';
    default: return null;
  }
}

/**
 * Resolve numeric cycle offset on `waveEl` from an endpoint's `cycle` field
 * (supports numeric `@2`, `@4.5` OR WaveDrom single-letter `nodes` anchor `@a`).
 * Returns finite cycle `>= 0` or `NaN` if unresolvable.
 */
export function resolveWaveCycleValue(waveEl, cycleOrNode) {
  if (isFinNum(cycleOrNode) && cycleOrNode >= 0) return cycleOrNode;
  if (typeof cycleOrNode === 'string' && /^[A-Za-z]$/.test(cycleOrNode) && typeof waveEl?.nodes === 'string') {
    const idx = waveEl.nodes.indexOf(cycleOrNode);
    if (idx >= 0) {
      const per = isFinNum(waveEl.period) && waveEl.period > 0 ? waveEl.period : 1;
      const ph = isFinNum(waveEl.phase) ? waveEl.phase : 0;
      const wStr = typeof waveEl.wave === 'string' ? waveEl.wave : '';
      // If `idx` sits on a transition character (`!= '.'`), anchor right on the cycle boundary;
      // if `idx` sits on a continuation `'.'`, anchor at the cycle center `(idx + 0.5)`.
      const ch = wStr[idx];
      const frac = (idx > 0 && ch && ch !== '.') ? 0 : 0.5;
      return Math.max(0, (idx + frac) * per - ph);
    }
  }
  return NaN;
}

/**
 * Inspect `waveEl` at `cycle` to classify local waveform state for smart anchor Y placement.
 * Returns `{ kind: 'high'|'low'|'mid'|'edge'|'envelope'|'clk', hasTextAtMid: boolean }`.
 */
export function inspectWaveAtCycle(waveEl, cycle) {
  if (!waveEl || !isFinNum(cycle)) return { kind: 'mid', hasTextAtMid: false };

  if (typeof waveEl.wave === 'string' && waveEl.wave.length > 0) {
    const tokens = parseWaveTokens(waveEl.wave, arr(waveEl.data), waveEl.period, waveEl.phase);
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      const nearStart = Math.abs(cycle - tok.t0) <= 0.14;
      const nearEnd = Math.abs(cycle - tok.t1) <= 0.14;
      if (cycle >= tok.t0 - 1e-6 && cycle <= tok.t1 + 1e-6) {
        if (tok.kind === 'clk') {
          return { kind: 'clk', hasTextAtMid: false };
        }
        if (tok.kind === 'data' || tok.kind === 'x') {
          if ((nearStart && i > 0) || (nearEnd && i < tokens.length - 1)) {
            return { kind: 'edge', hasTextAtMid: false };
          }
          return { kind: 'envelope', hasTextAtMid: Boolean(tok.label) };
        }
        if (tok.kind === 'level') {
          if ((nearStart && i > 0) || (nearEnd && i < tokens.length - 1)) {
            return { kind: 'edge', hasTextAtMid: false };
          }
          return { kind: tok.level, hasTextAtMid: false };
        }
        if (tok.kind === 'z' || tok.kind === 'gap') {
          return { kind: 'mid', hasTextAtMid: false };
        }
      }
    }
  }

  return { kind: 'mid', hasTextAtMid: false };
}

/**
 * Resolve exact `[x, y]` canvas point on a `wave` element for a link endpoint `{ id, side, cycle }`.
 */
export function resolveWaveAnchorPoint(waveEl, ep, peerY = null, baseFontSize = 16) {
  if (!waveEl) return [0, 0];
  const box = waveEl._box || {
    x: isFinNum(waveEl.x) ? waveEl.x : 0,
    y: isFinNum(waveEl.y) ? waveEl.y : 0,
    w: isFinNum(waveEl.w) && waveEl.w > 0 ? waveEl.w : 240,
    h: isFinNum(waveEl.h) && waveEl.h > 0 ? waveEl.h : round1(baseFontSize * 2.2),
  };
  const cw = effectiveWaveCycleW(waveEl, baseFontSize);
  const cyc = ep && ep.cycle !== undefined ? resolveWaveCycleValue(waveEl, ep.cycle) : 0;
  const safeCyc = isFinNum(cyc) ? cyc : 0;

  let x;
  if (typeof waveEl.wave === 'string' && waveEl.wave.length > 0) {
    x = box.x + safeCyc * cw;
  } else if (Array.isArray(waveEl.segments) && waveEl.segments.length > 0) {
    const totalCyc = waveTotalCycles(waveEl);
    const totalW = waveEl.segments.reduce((acc, s) => acc + (s && isFinNum(s.w) ? s.w : 0), 0);
    x = totalCyc > 0 ? box.x + (safeCyc / totalCyc) * totalW : box.x + safeCyc * cw;
  } else {
    x = box.x + safeCyc * cw;
  }

  const padY = Math.max(2, box.h * 0.14);
  const yTop = box.y + padY;
  const yBot = box.y + box.h - padY;
  const yMid = box.y + box.h / 2;

  const side = ep?.side || null;
  if (side === 'top') return [round1(x), round1(yTop - 2)];
  if (side === 'bottom') return [round1(x), round1(yBot + 2)];
  if (side === 'mid' || side === 'center') return [round1(x), round1(yMid)];

  const info = inspectWaveAtCycle(waveEl, safeCyc);
  const peerBelow = isFinNum(peerY) ? peerY > yMid + 2 : true;
  const peerAbove = isFinNum(peerY) ? peerY < yMid - 2 : false;

  let y = yMid;
  if (info.kind === 'high') {
    y = peerBelow ? yTop + 1.5 : yTop - 1;
  } else if (info.kind === 'low') {
    y = peerAbove ? yBot - 1.5 : yBot;
  } else if (info.kind === 'envelope' || info.kind === 'clk') {
    // Anchor on outer top/bottom edge of data envelope so arrows NEVER cover centered `.wave-lbl` text
    y = peerAbove ? yTop - 1 : yBot + 1;
    if (isFinNum(peerY)) {
      y = peerY < yMid ? yTop - 1 : yBot + 1;
    }
  } else if (info.kind === 'edge') {
    y = peerAbove ? yMid - 2 : peerBelow ? yMid + 2 : yMid;
  }

  return [round1(x), round1(y)];
}

/**
 * Collect exact bounding boxes of all text rendered inside/around `waves`
 * (`.wave-rail-lbl`, `.wave-tick` ruler band, and `.wave-lbl` bus data strings)
 * so causal S-curves and `.llbl` timing callouts never slice through signal text.
 */
export function collectWaveTextBoxes(waves, baseFontSize = 16) {
  const boxes = [];
  for (const wv of arr(waves)) {
    if (!wv || wv.type !== 'wave') continue;
    const x = isFinNum(wv.x) ? wv.x : (wv._box ? wv._box.x : null);
    const y = isFinNum(wv.y) ? wv.y : (wv._box ? wv._box.y : null);
    if (!isFinNum(x) || !isFinNum(y)) continue;
    const h = isFinNum(wv.h) && wv.h > 0 ? wv.h : (wv._box ? wv._box.h : round1(baseFontSize * 2.2));
    const size = isFinNum(wv.size) && wv.size > 0 ? wv.size : baseFontSize;
    const cw = effectiveWaveCycleW(wv, baseFontSize);

    // Left rail label
    if (wv.label) {
      const rSize = isFinNum(wv.size) && wv.size > 0 ? wv.size : baseFontSize * 0.9;
      const lines = String(wv.label).split('\n');
      const lw = Math.max(...lines.map(l => estimateBoldWidth(l, rSize)));
      const lh = lines.length * rSize * 1.3;
      boxes.push({ x: x - 10 - lw, y: y + h / 2 - lh / 2, w: lw, h: lh, kind: 'rail', waveId: wv.id });
    }

    // Top cycle ruler band
    const totalW = typeof wv.wave === 'string' && wv.wave.length > 0
      ? waveTotalCycles(wv) * cw
      : (Array.isArray(wv.segments) ? wv.segments.reduce((s, sg) => s + (sg && isFinNum(sg.w) ? sg.w : 0), 0) : 0);
    if (wv._showTicks || wv.ticks === true || typeof wv.ticks === 'string') {
      boxes.push({ x, y: y - WAVE_TICK_BAND_H, w: Math.max(40, totalW), h: WAVE_TICK_BAND_H - 2, kind: 'ticks', waveId: wv.id });
    }

    // Data beat labels inside wave track
    const segLblSize = size * 0.84;
    if (typeof wv.wave === 'string' && wv.wave.length > 0) {
      const tokens = parseWaveTokens(wv.wave, arr(wv.data), wv.period, wv.phase);
      for (const tok of tokens) {
        if (tok.kind === 'data' && tok.label) {
          const cx = x + (tok.t0 + tok.spanCycles / 2) * cw;
          const lw = estimateBoldWidth(tok.label, segLblSize);
          const lh = segLblSize * 1.25;
          boxes.push({
            x: cx - lw / 2 - 4,
            y: y + h / 2 - lh / 2 - 2,
            w: lw + 8,
            h: lh + 4,
            kind: 'data',
            waveId: wv.id,
          });
        }
      }
    } else if (Array.isArray(wv.segments)) {
      let curX = x;
      for (const seg of wv.segments) {
        if (!seg || !isFinNum(seg.w) || !(seg.w > 0)) continue;
        if (seg.label != null && String(seg.label).trim() !== '') {
          const cx = curX + seg.w / 2;
          const lw = estimateBoldWidth(String(seg.label), segLblSize);
          const lh = segLblSize * 1.25;
          boxes.push({
            x: cx - lw / 2 - 4,
            y: y + h / 2 - lh / 2 - 2,
            w: lw + 8,
            h: lh + 4,
            kind: 'data',
            waveId: wv.id,
          });
        }
        curX += seg.w;
      }
    }
  }
  return boxes;
}

function segIntersectsBox(ax, ay, bx, by, box, pad = 0) {
  const minX = box.x - pad;
  const maxX = box.x + box.w + pad;
  const minY = box.y - pad;
  const maxY = box.y + box.h + pad;
  let t0 = 0;
  let t1 = 1;
  const dx = bx - ax;
  const dy = by - ay;
  const checks = [
    [-dx, ax - minX],
    [dx, maxX - ax],
    [-dy, ay - minY],
    [dy, maxY - ay],
  ];
  for (const [p, q] of checks) {
    if (Math.abs(p) < 1e-9) {
      if (q < 0) return false;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return false;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return false;
        if (r < t1) t1 = r;
      }
    }
  }
  return t0 <= t1;
}

function sampleCubicPoints(p0, c1, c2, p3, steps = 16) {
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    pts.push(evalCubicAt(p0, c1, c2, p3, i / steps));
  }
  return pts;
}

/**
 * Evaluate cubic Bezier `B(t)` at `t` in `[0, 1]`.
 */
function evalCubicAt(p0, c1, c2, p3, t) {
  const u = 1 - t;
  const b0 = u * u * u;
  const b1 = 3 * u * u * t;
  const b2 = 3 * u * t * t;
  const b3 = t * t * t;
  return [
    b0 * p0[0] + b1 * c1[0] + b2 * c2[0] + b3 * p3[0],
    b0 * p0[1] + b1 * c1[1] + b2 * c2[1] + b3 * p3[1],
  ];
}

/**
 * Build smooth WaveDrom-grade timing link geometry (`path` cubic-Bezier S-curve or horizontal `route`)
 * for a link where at least one endpoint is a `type: "wave"` element.
 */
export function buildWaveTimingLinkGeometry(linkEl, srcEl, fSpec, tgtEl, tSpec, {
  baseFontSize = 16,
  allWaves = [],
  shapePortFn = null,
} = {}) {
  const srcIsWave = srcEl?.type === 'wave';
  const tgtIsWave = tgtEl?.type === 'wave';
  if (!srcIsWave && !tgtIsWave) return null;

  const srcBox = srcEl._box || {
    x: srcEl.x || 0,
    y: srcEl.y || 0,
    w: srcEl.w || 120,
    h: srcEl.h || round1(baseFontSize * 2.2),
  };
  const tgtBox = tgtEl._box || {
    x: tgtEl.x || 0,
    y: tgtEl.y || 0,
    w: tgtEl.w || 120,
    h: tgtEl.h || round1(baseFontSize * 2.2),
  };

  const srcCenterY = srcBox.y + srcBox.h / 2;
  const tgtCenterY = tgtBox.y + tgtBox.h / 2;

  // Same-track timing link (`w_x@... -> w_x@...`)
  if (srcIsWave && tgtIsWave && srcEl.id === tgtEl.id) {
    const padY = Math.max(2, srcBox.h * 0.14);
    const yTop = srcBox.y + padY;
    const yBot = srcBox.y + srcBox.h - padY;
    const isDimSpan = linkEl.arrow === 'both' || linkEl.style === 'guide';

    // Determine whether this track is closer to the bottom or top of its wave band
    const bandWaves = allWaves.filter(w => w && isFinNum(w.y));
    const maxBandY = bandWaves.length ? Math.max(...bandWaves.map(w => w.y)) : srcBox.y;
    const minBandY = bandWaves.length ? Math.min(...bandWaves.map(w => w.y)) : srcBox.y;
    const preferBottom =
      fSpec?.side === 'bottom' ||
      tSpec?.side === 'bottom' ||
      (fSpec?.side !== 'top' && tSpec?.side !== 'top' && srcBox.y >= (minBandY + maxBandY) / 2);

    const p0 = resolveWaveAnchorPoint(
      srcEl,
      { ...fSpec, side: fSpec?.side || (preferBottom ? 'bottom' : 'top') },
      preferBottom ? yBot + 24 : yTop - 24,
      baseFontSize
    );
    const p3 = resolveWaveAnchorPoint(
      tgtEl,
      { ...tSpec, side: tSpec?.side || (preferBottom ? 'bottom' : 'top') },
      preferBottom ? yBot + 24 : yTop - 24,
      baseFontSize
    );

    if (isDimSpan) {
      const ySpan = round1(preferBottom ? Math.max(p0[1], p3[1]) + 6 : Math.min(p0[1], p3[1]) - 6);
      const route = [[p0[0], ySpan], [p3[0], ySpan]];
      const labelPos = [round1((p0[0] + p3[0]) / 2), round1(preferBottom ? ySpan + 13 : ySpan - 11)];
      return { route, path: null, labelPos };
    }

    // Causal hop arc along same track (e.g. Beat2 SLVERR -> Beat2_Retry)
    const dx = p3[0] - p0[0];
    const sign = preferBottom ? 1 : -1;
    const arch = clamp(Math.abs(dx) * 0.18, 22, 34);
    const c1 = [round1(p0[0] + dx * 0.24), round1(p0[1] + sign * arch)];
    const c2 = [round1(p3[0] - dx * 0.24), round1(p3[1] + sign * arch)];
    const mid = evalCubicAt(p0, c1, c2, p3, 0.5);
    const path = `M ${p0[0]} ${p0[1]} C ${c1[0]} ${c1[1]}, ${c2[0]} ${c2[1]}, ${p3[0]} ${p3[1]}`;
    const labelPos = [round1(mid[0]), round1(mid[1] + sign * 11)];
    return { path, route: null, labelPos };
  }

  // Cross-track (`wave -> wave`) or Hybrid (`node/group <-> wave`)
  let p0;
  let p3;
  if (srcIsWave) {
    p0 = resolveWaveAnchorPoint(srcEl, fSpec, tgtCenterY, baseFontSize);
  } else if (typeof shapePortFn === 'function') {
    const side = fSpec?.side || (tgtCenterY >= srcCenterY ? 'bottom' : 'top');
    const at = isFinNum(fSpec?.at) ? fSpec.at : 0.5;
    p0 = shapePortFn(srcBox, side, at, srcEl.shape, srcEl.orient ? { orient: srcEl.orient } : undefined).map(round1);
  } else {
    p0 = [round1(srcBox.x + srcBox.w / 2), round1(tgtCenterY >= srcCenterY ? srcBox.y + srcBox.h : srcBox.y)];
  }

  if (tgtIsWave) {
    p3 = resolveWaveAnchorPoint(tgtEl, tSpec, srcCenterY, baseFontSize);
  } else if (typeof shapePortFn === 'function') {
    const side = tSpec?.side || (srcCenterY <= tgtCenterY ? 'top' : 'bottom');
    const at = isFinNum(tSpec?.at) ? tSpec.at : 0.5;
    p3 = shapePortFn(tgtBox, side, at, tgtEl.shape, tgtEl.orient ? { orient: tgtEl.orient } : undefined).map(round1);
  } else {
    p3 = [round1(tgtBox.x + tgtBox.w / 2), round1(srcCenterY <= tgtCenterY ? tgtBox.y : tgtBox.y + tgtBox.h)];
  }

  const dx = p3[0] - p0[0];
  const dy = p3[1] - p0[1];
  const dataTextBoxes = collectWaveTextBoxes(allWaves, baseFontSize).filter(b => b.kind === 'data');

  const candidateProfiles = [];
  if (Math.abs(dx) <= 10) {
    const bow = 16;
    candidateProfiles.push(
      {
        c1: [round1(p0[0] + bow), round1(p0[1] + dy * 0.32)],
        c2: [round1(p3[0] + bow), round1(p3[1] - dy * 0.32)],
        pref: 0,
      },
      {
        c1: [round1(p0[0] - bow), round1(p0[1] + dy * 0.32)],
        c2: [round1(p3[0] - bow), round1(p3[1] - dy * 0.32)],
        pref: 4,
      },
      {
        c1: [round1(p0[0] + 34), round1(p0[1] + dy * 0.26)],
        c2: [round1(p3[0] + 34), round1(p3[1] - dy * 0.26)],
        pref: 12,
      }
    );
  } else if (dx > 10) {
    const hLead = clamp(dx * 0.24, 14, 68);
    const hTrail = clamp(dx * 0.46, 18, 92);
    candidateProfiles.push(
      // 0: Classic WaveDrom `~>` S-curve
      {
        c1: [round1(p0[0] + hLead), round1(p0[1] + dy * 0.48)],
        c2: [round1(p3[0] - hTrail), round1(p3[1] - dy * 0.08)],
        pref: 0,
      },
      // 1: Horizontal-first glide then drop (dodges intermediate bus text near source cycle)
      {
        c1: [round1(p0[0] + dx * 0.78), round1(p0[1] + dy * 0.06)],
        c2: [round1(p3[0] - Math.min(28, dx * 0.22)), round1(p3[1] - dy * 0.52)],
        pref: 8,
      },
      // 2: Vertical-first drop then horizontal glide (dodges intermediate bus text near target cycle)
      {
        c1: [round1(p0[0] + Math.min(24, dx * 0.14)), round1(p0[1] + dy * 0.78)],
        c2: [round1(p3[0] - dx * 0.72), round1(p3[1] - dy * 0.04)],
        pref: 10,
      },
      // 3: Wide right bow around crowded intermediate beats
      {
        c1: [round1(Math.max(p0[0], p3[0]) + 28), round1(p0[1] + dy * 0.2)],
        c2: [round1(Math.max(p0[0], p3[0]) + 28), round1(p3[1] - dy * 0.2)],
        pref: 22,
      }
    );
  } else {
    const hSpan = clamp(Math.abs(dx) * 0.36, 18, 84);
    candidateProfiles.push(
      {
        c1: [round1(p0[0] - hSpan), round1(p0[1] + dy * 0.42)],
        c2: [round1(p3[0] + hSpan), round1(p3[1] - dy * 0.14)],
        pref: 0,
      },
      {
        c1: [round1(p0[0] - Math.abs(dx) * 0.76), round1(p0[1] + dy * 0.06)],
        c2: [round1(p3[0] + Math.min(28, Math.abs(dx) * 0.22)), round1(p3[1] - dy * 0.52)],
        pref: 8,
      },
      {
        c1: [round1(Math.min(p0[0], p3[0]) - 28), round1(p0[1] + dy * 0.2)],
        c2: [round1(Math.min(p0[0], p3[0]) - 28), round1(p3[1] - dy * 0.2)],
        pref: 22,
      }
    );
  }

  let bestProf = candidateProfiles[0];
  let bestScore = Infinity;
  for (const prof of candidateProfiles) {
    const pts = sampleCubicPoints(p0, prof.c1, prof.c2, p3, 16);
    let hits = 0;
    for (const tb of dataTextBoxes) {
      for (let i = 0; i < pts.length - 1; i++) {
        if (segIntersectsBox(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], tb, 2)) {
          hits++;
          break;
        }
      }
    }
    const score = hits * 500 + prof.pref;
    if (score < bestScore) {
      bestScore = score;
      bestProf = prof;
      if (hits === 0) break;
    }
  }

  const { c1, c2 } = bestProf;
  const path = `M ${p0[0]} ${p0[1]} C ${c1[0]} ${c1[1]}, ${c2[0]} ${c2[1]}, ${p3[0]} ${p3[1]}`;
  const mid = evalCubicAt(p0, c1, c2, p3, 0.48);
  const labelPos = [round1(mid[0]), round1(mid[1] - 9)];
  return { path, route: null, labelPos };
}

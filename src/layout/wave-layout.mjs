// Waveform band placement, uniform cycle-width harmonization, and `<waveId>@<cycle>` timing-link routing.
// ZERO node:* imports, ZERO elkjs / @viz-js/viz, ZERO DOM globals.
import { isFinNum, parseEndpoint, round1 } from '../core/model.mjs';
import { estimateBoldWidth, groupLabelBox, labelCoordsToBox } from '../core/text.mjs';
import {
  boxesOverlap,
  parseSvgPathPolylines,
  polylinePointAndNormal,
  segHitsBox,
  shapePortPoint,
  waveTrackBox,
} from '../core/geometry.mjs';
import {
  buildWaveTimingLinkGeometry,
  collectWaveTextBoxes,
  computeUniformCycleWidth,
  shouldShowWaveTicks,
  WAVE_TICK_BAND_H,
} from '../core/wave.mjs';
import { computeDiagramBounds, estimateEdgeLabelSize } from './bounds.mjs';

export function computeMinWaveSegmentScale(waves, baseFontSize) {
  let minScale = 1;
  if (!Array.isArray(waves)) return minScale;
  for (const wv of waves) {
    if (!wv || !Array.isArray(wv.segments)) continue;
    const sz = isFinNum(wv.size) && wv.size > 0 ? wv.size : baseFontSize * 0.88;
    for (const seg of wv.segments) {
      if (!seg || !isFinNum(seg.w) || seg.w <= 0) continue;
      if (seg.label != null && String(seg.label).trim() !== '') {
        const needW = Math.ceil(estimateBoldWidth(String(seg.label), sz) + 28);
        if (needW > seg.w) minScale = Math.max(minScale, needW / seg.w);
      }
    }
  }
  return minScale;
}

/**
 * Assign a strictly uniform `cycleW` across a co-aligned group of `wave` elements
 * and mark the top-most wave track with `_showTicks` when cycle ticks apply.
 */
export function prepareWaveGroupMetrics(orderedWaves, baseFontSize, { targetTrackW = 0 } = {}) {
  if (!Array.isArray(orderedWaves) || !orderedWaves.length) return 0;
  const hasWaveStrings = orderedWaves.some(wv => wv && typeof wv.wave === 'string' && wv.wave.length > 0);
  let uniformCw = 0;
  if (hasWaveStrings) {
    uniformCw = computeUniformCycleWidth(orderedWaves, baseFontSize, { targetTrackW });
    for (const wv of orderedWaves) {
      if (wv && typeof wv.wave === 'string' && wv.wave.length > 0 && !(isFinNum(wv.cycleW) && wv.cycleW > 0)) {
        wv.cycleW = uniformCw;
      }
    }
  }
  const topWave = orderedWaves[0];
  if (topWave) {
    topWave._showTicks = shouldShowWaveTicks(topWave, orderedWaves.length);
  }
  return uniformCw;
}

/**
 * Group fixed-coordinate `wave` elements that share the same `x` (within 2px) into vertical bands
 * and synchronize uniform `cycleW` + top cycle-tick flags across each band.
 */
export function alignFixedWaveBands(elements, baseFontSize) {
  if (!Array.isArray(elements)) return;
  const fixedWaves = elements.filter(e => e && e.type === 'wave' && isFinNum(e.x) && isFinNum(e.y));
  const waveBands = [];
  for (const wv of fixedWaves) {
    const band = waveBands.find(b => Math.abs(b[0].x - wv.x) <= 2);
    if (band) band.push(wv);
    else waveBands.push([wv]);
  }
  for (const band of waveBands) {
    band.sort((a, b) => a.y - b.y);
    prepareWaveGroupMetrics(band, baseFontSize);
  }
}

/**
 * Place auto-positioned `type: "wave"` tracks (`autoWaves`) below an already-resolved upper block
 * diagram (or at `(0, 0)` if no upper diagram exists), strictly aligning `t = 0` vertically across
 * all tracks and scaling segment widths / `cycleW` proportionally so the waveform band harmonizes
 * with the upper block diagram width.
 */
export function placeAutoWaveBandBelowDiagram(out, autoWaves, baseFontSize, { gap = 40 } = {}) {
  if (!Array.isArray(autoWaves) || !autoWaves.length) return;

  const minTextScale = computeMinWaveSegmentScale(autoWaves, baseFontSize);
  if (minTextScale > 1.001) {
    for (const wv of autoWaves) {
      if (!Array.isArray(wv.segments)) continue;
      for (const seg of wv.segments) {
        if (seg && isFinNum(seg.w) && seg.w > 0) seg.w = round1(seg.w * minTextScale);
      }
    }
  }

  const orderedWaves = autoWaves
    .map((wv, idx) => ({ wv, idx }))
    .sort((a, b) => {
      const ra = Number.isInteger(a.wv.row) ? a.wv.row : Infinity;
      const rb = Number.isInteger(b.wv.row) ? b.wv.row : Infinity;
      if (ra !== rb) return ra - rb;
      return a.idx - b.idx;
    })
    .map(x => x.wv);

  const waveSet = new Set(autoWaves);
  const upperElements = out.elements.filter(e => e && !waveSet.has(e));
  const hasUpperNodes = upperElements.some(
    e => (e.type === 'node' || e.type === 'group') && isFinNum(e.x) && isFinNum(e.y)
  );

  let startX = 0;
  let upperW = 0;
  let wy = 0;
  if (hasUpperNodes) {
    const ub = computeDiagramBounds(upperElements, baseFontSize, {
      scenes: out.scenes,
      includeGroupLabels: true,
      sampleCurves: true,
      includeLinkStrokePad: true,
      expandLinkLabelBox: true,
    });
    if (!ub.empty) {
      startX = ub.minX;
      upperW = ub.maxX - ub.minX;
      wy = round1(ub.maxY + gap);
    }
  }

  let maxRailW = 0;
  for (const wv of orderedWaves) {
    if (wv.label) {
      const sz = isFinNum(wv.size) && wv.size > 0 ? wv.size : baseFontSize * 0.9;
      for (const ln of String(wv.label).split('\n')) {
        maxRailW = Math.max(maxRailW, Math.ceil(estimateBoldWidth(ln, sz) + 16));
      }
    }
  }

  const targetTrackW = (hasUpperNodes && upperW > maxRailW + 180)
    ? Math.max(240, upperW - maxRailW)
    : 0;
  prepareWaveGroupMetrics(orderedWaves, baseFontSize, { targetTrackW });

  let maxRawTrackW = 0;
  for (const wv of orderedWaves) {
    if (!Array.isArray(wv.segments)) continue;
    const tb = waveTrackBox({ ...wv, x: 0, y: 0 }, baseFontSize);
    if (tb && tb.w > maxRawTrackW) maxRawTrackW = tb.w;
  }

  // Harmonize legacy `segments` waveform track width with upper block diagram width when both coexist
  if (targetTrackW > 0 && maxRawTrackW > 0) {
    if (maxRawTrackW < targetTrackW * 0.84 || maxRawTrackW > targetTrackW * 1.25) {
      const scale = Math.max(0.55, Math.min(2.4, targetTrackW / maxRawTrackW));
      for (const wv of orderedWaves) {
        if (Array.isArray(wv.segments)) {
          for (const seg of wv.segments) {
            if (seg && isFinNum(seg.w) && seg.w > 0) {
              seg.w = Math.max(12, round1(seg.w * scale));
            }
          }
        }
      }
    }
  }

  if (orderedWaves[0]?._showTicks) {
    wy = round1(wy + WAVE_TICK_BAND_H);
  }

  const hasWaveTimingLinks = out.elements.some(e => {
    if (!e || e.type !== 'link' || !e.from || !e.to) return false;
    const sId = parseEndpoint(e.from).id;
    const tId = parseEndpoint(e.to).id;
    return orderedWaves.some(w => w.id === sId || w.id === tId);
  });
  const trackGap = hasWaveTimingLinks ? 26 : 16;

  const t0X = round1(startX + maxRailW);
  for (const wv of orderedWaves) {
    const tb = waveTrackBox({ ...wv, x: 0, y: 0 }, baseFontSize);
    const th = tb ? tb.h : round1(baseFontSize * 2.2);
    wv.x = t0X;
    wv.y = round1(wy);
    if (!isFinNum(wv.h)) wv.h = th;
    wy += th + trackGap;
  }
}

/**
 * Resolve all timing links (`type: "link"`) that anchor on at least one `type: "wave"` element
 * (`<waveId>@<cycle>`) into smooth cubic-Bezier causal S-curves (`e.path`) or crisp dimension
 * spans (`e.route`), with collision-free pill-backed `e.labelPos` placement.
 */
export function resolveWaveTimingLinks(out, byId, baseFontSize, { edgeLabelDims = null } = {}) {
  if (!out || !Array.isArray(out.elements)) return;

  const waveLinks = [];
  for (const e of out.elements) {
    if (!e || e.type !== 'link' || !e.from || !e.to) continue;
    if ((typeof e.path === 'string' && e.path.trim()) || (Array.isArray(e.route) && e.route.length >= 2)) {
      continue;
    }
    const A = parseEndpoint(e.from);
    const B = parseEndpoint(e.to);
    const ea = byId.get(A.id);
    const eb = byId.get(B.id);
    if (!ea || !eb) continue;
    if (ea.type === 'wave' || eb.type === 'wave') {
      waveLinks.push({ el: e, A, B, ea, eb });
    }
  }
  if (!waveLinks.length) return;

  const allWaves = out.elements.filter(e => e && e.type === 'wave' && isFinNum(e.x) && isFinNum(e.y));
  const textObstacles = [...collectWaveTextBoxes(allWaves, baseFontSize)];
  const placedLinkPolys = [];

  for (const e of out.elements) {
    if (!e || typeof e !== 'object') continue;
    if (e.type === 'node' && isFinNum(e.x) && isFinNum(e.y) && isFinNum(e.w) && isFinNum(e.h)) {
      textObstacles.push({ x: e.x, y: e.y, w: e.w, h: e.h });
    } else if (e.type === 'group') {
      const gb = groupLabelBox(e, baseFontSize);
      if (gb) textObstacles.push(gb);
    } else if (e.type === 'label' && isFinNum(e.x) && isFinNum(e.y)) {
      textObstacles.push(labelCoordsToBox(e, baseFontSize));
    } else if (e.type === 'link') {
      if (typeof e.path === 'string' && e.path.trim()) {
        const pls = parseSvgPathPolylines(e.path.trim(), 12);
        if (pls.length) placedLinkPolys.push({ id: e.id, poly: pls[0] });
      } else if (Array.isArray(e.route) && e.route.length >= 2) {
        placedLinkPolys.push({ id: e.id, poly: e.route });
      }
      if (e.label && Array.isArray(e.labelPos) && e.labelPos.length === 2 && isFinNum(e.labelPos[0]) && isFinNum(e.labelPos[1])) {
        const d = (edgeLabelDims && edgeLabelDims.get(e.id)) || estimateEdgeLabelSize(e, baseFontSize);
        textObstacles.push({ x: e.labelPos[0] - d.w / 2, y: e.labelPos[1] - d.h / 2, w: d.w, h: d.h });
      }
    }
  }

  for (const { el: e, A, B, ea, eb } of waveLinks) {
    if (!e.z) e.z = 'top';
    if (!e.arrow) e.arrow = 'end';
    if (e.label != null && String(e.label).trim() !== '' && e.labelBg == null) {
      e.labelBg = true;
    }

    const geom = buildWaveTimingLinkGeometry(e, ea, A, eb, B, {
      baseFontSize,
      allWaves,
      shapePortFn: shapePortPoint,
    });
    if (!geom) continue;

    let poly = null;
    if (geom.path) {
      e.path = geom.path;
      delete e.route;
      const pls = parseSvgPathPolylines(geom.path, 14);
      poly = pls.length ? pls[0] : null;
    } else if (geom.route) {
      e.route = geom.route;
      delete e.path;
      poly = geom.route;
    }
    if (poly && poly.length >= 2) {
      placedLinkPolys.push({ id: e.id, poly });
    }

    if (e.label == null || String(e.label).trim() === '') continue;
    const dims = (edgeLabelDims && edgeLabelDims.get(e.id)) || estimateEdgeLabelSize(e, baseFontSize);
    if (edgeLabelDims) edgeLabelDims.set(e.id, dims);

    if (Array.isArray(e.labelPos) && e.labelPos.length === 2 && isFinNum(e.labelPos[0]) && isFinNum(e.labelPos[1])) {
      textObstacles.push({ x: e.labelPos[0] - dims.w / 2, y: e.labelPos[1] - dims.h / 2, w: dims.w, h: dims.h });
      continue;
    }

    const makeBox = (cx, cy) => ({ x: cx - dims.w / 2, y: cy - dims.h / 2, w: dims.w, h: dims.h });
    const cands = [];
    const spanDist = poly && poly.length >= 2
      ? Math.hypot(poly[poly.length - 1][0] - poly[0][0], poly[poly.length - 1][1] - poly[0][1])
      : 80;
    const isShortAdjacentArc = ea.type === 'wave' && eb.type === 'wave' && ea.id !== eb.id && spanDist < 62;

    // Build exact active waveform bands [yTop, yBot] and inter-track clear corridors
    const sortedBandWaves = [...allWaves]
      .map(w => {
        const tb = waveTrackBox(w, baseFontSize);
        if (!tb) return null;
        const padY = Math.max(2, tb.h * 0.14);
        return { id: w.id, x0: tb.x, x1: tb.x + tb.w, yTop: tb.y + padY, yBot: tb.y + tb.h - padY };
      })
      .filter(Boolean)
      .sort((a, b) => a.yTop - b.yTop);

    if (poly && poly.length >= 2 && sortedBandWaves.length > 0) {
      const polyMinY = Math.min(...poly.map(p => p[1]));
      const polyMaxY = Math.max(...poly.map(p => p[1]));
      const polyMidY = (poly[0][1] + poly[poly.length - 1][1]) / 2;

      const interpXAtY = targetY => {
        for (let i = 0; i < poly.length - 1; i++) {
          const [ax, ay] = poly[i];
          const [bx, by] = poly[i + 1];
          if ((ay <= targetY && targetY <= by) || (by <= targetY && targetY <= ay)) {
            const dySeg = by - ay;
            const u = Math.abs(dySeg) > 1e-6 ? (targetY - ay) / dySeg : 0.5;
            return ax + (bx - ax) * u;
          }
        }
        return null;
      };

      // Candidate inside every clear inter-track corridor crossed by `poly`
      for (let k = 0; k < sortedBandWaves.length - 1; k++) {
        const upper = sortedBandWaves[k];
        const lower = sortedBandWaves[k + 1];
        if (lower.yTop - upper.yBot < 14) continue;
        const corrY = (upper.yBot + lower.yTop) / 2;
        if (corrY < polyMinY - 12 || corrY > polyMaxY + 12) continue;
        const xCross = interpXAtY(corrY);
        if (xCross == null) continue;
        const distFromMid = Math.abs(corrY - polyMidY) * 0.08;
        const sideShift = dims.w / 2 + 11;
        if (isShortAdjacentArc) {
          cands.push(
            { cx: xCross + sideShift, cy: corrY, pref: distFromMid },
            { cx: xCross - sideShift, cy: corrY, pref: distFromMid + 1.5 },
            { cx: xCross, cy: corrY, pref: distFromMid + 8 }
          );
        } else {
          cands.push(
            { cx: xCross, cy: corrY, pref: distFromMid },
            { cx: xCross + sideShift, cy: corrY, pref: distFromMid + 3 },
            { cx: xCross - sideShift, cy: corrY, pref: distFromMid + 4 }
          );
        }
      }

      // Also offer outer-band candidates below bottom wave / above top wave for same-track arcs & spans
      const botW = sortedBandWaves[sortedBandWaves.length - 1];
      if (polyMaxY >= botW.yBot - 2) {
        const pnMid = polylinePointAndNormal(poly, 0.5);
        cands.push({ cx: pnMid.x, cy: Math.max(polyMaxY + dims.h / 2 + 4, botW.yBot + dims.h / 2 + 8), pref: 2 });
      }
      const topW = sortedBandWaves[0];
      if (polyMinY <= topW.yTop + 2) {
        const pnMid = polylinePointAndNormal(poly, 0.5);
        cands.push({ cx: pnMid.x, cy: Math.min(polyMinY - dims.h / 2 - 4, topW.yTop - dims.h / 2 - 8), pref: 2 });
      }
    }

    if (isShortAdjacentArc && poly && poly.length >= 2) {
      const pnMid = polylinePointAndNormal(poly, 0.5);
      const sideShift = dims.w / 2 + 12;
      cands.push(
        { cx: pnMid.x + sideShift, cy: pnMid.y, pref: 3 },
        { cx: pnMid.x - sideShift, cy: pnMid.y, pref: 4 }
      );
    }
    if (geom.labelPos) {
      cands.push({ cx: geom.labelPos[0], cy: geom.labelPos[1], pref: isShortAdjacentArc ? 16 : 5 });
    }
    if (poly && poly.length >= 2) {
      for (const t of [0.5, 0.4, 0.6, 0.3, 0.7, 0.22, 0.78]) {
        const pn = polylinePointAndNormal(poly, t);
        for (const off of [0, -14, 14, -24, 24, -34, 34]) {
          cands.push({
            cx: pn.x + pn.nx * off,
            cy: pn.y + pn.ny * off,
            pref: 8 + Math.abs(t - 0.5) * 32 + Math.abs(off) * 0.45 + (off === 0 && isShortAdjacentArc ? 20 : 0),
          });
        }
      }
    }

    let best = cands[0] || { cx: 0, cy: 0 };
    let bestScore = Infinity;
    for (const c of cands) {
      const box = makeBox(c.cx, c.cy);
      let penalty = c.pref;
      for (const ob of textObstacles) {
        if (boxesOverlap(box, ob, 3)) penalty += 6000;
      }
      // Strictly avoid overlapping ANY wave track's active signal/envelope band [yTop, yBot]
      for (const wb of sortedBandWaves) {
        if (box.x + box.w < wb.x0 || box.x > wb.x1) continue;
        const ovY = Math.min(box.y + box.h, wb.yBot + 1.5) - Math.max(box.y, wb.yTop - 1.5);
        if (ovY > 0.5) penalty += 4500 + ovY * 40;
      }
      // Slightly penalize covering own arrowhead / short shaft when side placement is available
      if (poly && poly.length >= 2) {
        for (let i = 0; i < poly.length - 1; i++) {
          if (segHitsBox(poly[i][0], poly[i][1], poly[i + 1][0], poly[i + 1][1], box, 0)) {
            penalty += isShortAdjacentArc ? 120 : 14;
            break;
          }
        }
      }
      for (const lp of placedLinkPolys) {
        if (lp.id === e.id) continue;
        for (let i = 0; i < lp.poly.length - 1; i++) {
          if (segHitsBox(lp.poly[i][0], lp.poly[i][1], lp.poly[i + 1][0], lp.poly[i + 1][1], box, 2)) {
            penalty += 1800;
            break;
          }
        }
      }
      if (penalty < bestScore) {
        bestScore = penalty;
        best = c;
        if (penalty <= 1.5) break;
      }
    }

    e.labelPos = [round1(best.cx), round1(best.cy)];
    textObstacles.push(makeBox(e.labelPos[0], e.labelPos[1]));
  }
}

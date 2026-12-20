// Deterministic 2D grid / protocol stack / bit-field strip / aligned waveform layout engine
// (`layout: "grid"` or `layout: { engine: "grid", colGap?, rowGap?, uniformCols?, uniformRows?, stretchCells?, pad?, groupPad? }`).
// ZERO node:* imports, ZERO elkjs / @viz-js/viz, ZERO DOM globals.
import { isFinNum, parseEndpoint, round1 } from '../../core/model.mjs';
import { estimateBoldWidth, estimateFreeLabelBox } from '../../core/text.mjs';
import {
  routeHitsObstacles,
  selfLoopPoints,
  shapePortPoint,
  waveTrackBox,
} from '../../core/geometry.mjs';
import { WAVE_TICK_BAND_H } from '../../core/wave.mjs';
import {
  collectFixedObstacles,
  computeMinWaveSegmentScale,
  dedupeRoute,
  estimateEdgeLabelSize,
  estimateNodeSize,
  normalizeDiagramCanvas,
  placeAttachedLabels,
  placeAutoWaveBandBelowDiagram,
  prepareWaveGroupMetrics,
  resolveGroupBoxes,
  resolveGroupPadding,
  resolveLinkGeometry,
  resolveWaveTimingLinks,
} from '../shared.mjs';
import {
  collectGroupFrameWireSegs,
  deconflictPrimaryGroupBorders,
  partitionPrimaryAndOverlayGroups,
  resolveOverlayGroupsAndContours,
} from '../contours.mjs';
import {
  pushRouteToPlacedWires,
  resolveStraightLinkRoute,
  routeUnconstrainedLinks,
} from '../ortho-router.mjs';
import { repairAndPlaceEdgeLabels } from '../edge-labels.mjs';
import { resolveGridGroupTitles } from '../grid-helpers.mjs';

const STRETCHABLE_SHAPES = new Set(['box', 'round', 'chip', 'pill', 'tag', 'cylinder', 'brace']);

export function layoutGrid(out, _ctx = {}) {
  if (!Array.isArray(out.elements)) return out;

  const cfg = typeof out.layout === 'object' && out.layout !== null ? out.layout : {};
  const colGap = isFinNum(cfg.colGap) && cfg.colGap >= 0 ? cfg.colGap : 48;
  const rowGap = isFinNum(cfg.rowGap) && cfg.rowGap >= 0 ? cfg.rowGap : 56;
  const uniformCols = Boolean(cfg.uniformCols);
  const uniformRows = Boolean(cfg.uniformRows);
  const stretchCells = Boolean(cfg.stretchCells);
  const canvasPad = isFinNum(cfg.pad) && cfg.pad >= 0 ? cfg.pad : 24;
  const defaultGroupPad = isFinNum(cfg.groupPad) && cfg.groupPad >= 0 ? cfg.groupPad : 22;

  const baseFontSize = isFinNum(out.fontSize) && out.fontSize > 0 ? out.fontSize : 16;
  out.fontSize = baseFontSize;

  const byId = new Map();
  for (const e of out.elements) {
    if (!e || typeof e !== 'object') continue;
    if (!e.type) e.type = 'node';
    if (e.id) byId.set(e.id, e);
  }

  const hasUpperBlockCells = out.elements.some(e => e && e.type === 'node' && !(isFinNum(e.x) && isFinNum(e.y)));
  const hybridAutoWaves = hasUpperBlockCells
    ? out.elements.filter(e => e && e.type === 'wave' && !(isFinNum(e.x) && isFinNum(e.y)) && !Number.isInteger(e.col))
    : [];
  const hybridWaveSet = new Set(hybridAutoWaves);

  const isGridCellEntity = e => {
    if (!e || typeof e !== 'object') return false;
    const t = e.type || 'node';
    if (t === 'node') return !(isFinNum(e.x) && isFinNum(e.y));
    if (t === 'wave') return !hybridWaveSet.has(e) && !(isFinNum(e.x) && isFinNum(e.y));
    if (t === 'label' && !e.attach) return !(isFinNum(e.x) && isFinNum(e.y));
    return false;
  };

  for (const e of out.elements) {
    if (e && e.type === 'node' && isFinNum(e.x) && isFinNum(e.y)) {
      if (!isFinNum(e.w) || !(e.w > 0) || !isFinNum(e.h) || !(e.h > 0)) {
        const est = estimateNodeSize(e, baseFontSize);
        if (!isFinNum(e.w) || !(e.w > 0)) e.w = est.w;
        if (!isFinNum(e.h) || !(e.h > 0)) e.h = est.h;
      }
    }
  }

  let maxExplicitRow = -1;
  for (const e of out.elements) {
    if (isGridCellEntity(e) && Number.isInteger(e.row) && e.row >= 0) {
      const rs = Number.isInteger(e.rowSpan) && e.rowSpan >= 1 ? e.rowSpan : 1;
      maxExplicitRow = Math.max(maxExplicitRow, e.row + rs - 1);
    }
  }
  let nextAutoRow = maxExplicitRow + 1;

  const cellItems = [];
  const cellMetaById = new Map();
  const waveRailW = new Map();

  for (const e of out.elements) {
    if (!isGridCellEntity(e)) continue;
    const hasRow = Number.isInteger(e.row) && e.row >= 0;
    const hasCol = Number.isInteger(e.col) && e.col >= 0;
    let r;
    let c;
    if (hasRow && hasCol) {
      r = e.row;
      c = e.col;
    } else if (hasRow) {
      r = e.row;
      c = 0;
    } else if (hasCol) {
      r = 0;
      c = e.col;
    } else {
      r = nextAutoRow++;
      c = 0;
    }
    const rSpan = Number.isInteger(e.rowSpan) && e.rowSpan >= 1 ? e.rowSpan : 1;
    const cSpan = Number.isInteger(e.colSpan) && e.colSpan >= 1 ? e.colSpan : 1;

    let intrinsicW = 0;
    let intrinsicH = 0;
    let labelInfo = null;

    if (e.type === 'node') {
      const est = estimateNodeSize(e, baseFontSize);
      intrinsicW = est.w;
      intrinsicH = est.h;
    } else if (e.type === 'wave') {
      const tb = waveTrackBox({ ...e, x: 0, y: 0 }, baseFontSize);
      const trackW = tb ? tb.w : 120;
      const trackH = tb ? tb.h : round1(baseFontSize * 2.2);
      let rw = 0;
      if (e.label) {
        const sz = isFinNum(e.size) && e.size > 0 ? e.size : baseFontSize * 0.9;
        for (const ln of String(e.label).split('\n')) {
          rw = Math.max(rw, Math.ceil(estimateBoldWidth(ln, sz) + 16));
        }
      }
      waveRailW.set(e.id, { railW: rw, trackW, trackH });
      intrinsicW = rw + trackW;
      intrinsicH = trackH;
    } else if (e.type === 'label') {
      labelInfo = estimateFreeLabelBox(e, baseFontSize);
      intrinsicW = labelInfo.w;
      intrinsicH = labelInfo.h;
    }

    const item = {
      el: e,
      id: e.id,
      row: r,
      col: c,
      rowSpan: rSpan,
      colSpan: cSpan,
      w: intrinsicW,
      h: intrinsicH,
      labelInfo,
    };
    cellItems.push(item);
    cellMetaById.set(e.id, item);
  }

  let numRows = 0;
  let numCols = 0;
  for (const it of cellItems) {
    numRows = Math.max(numRows, it.row + it.rowSpan);
    numCols = Math.max(numCols, it.col + it.colSpan);
  }

  const topTickRows = new Set();
  for (let c = 0; c < numCols; c++) {
    const colWaveItems = cellItems
      .filter(it => it.el.type === 'wave' && it.col === c)
      .sort((a, b) => a.row - b.row);
    if (!colWaveItems.length) continue;
    const orderedColWaves = colWaveItems.map(it => it.el);
    prepareWaveGroupMetrics(orderedColWaves, baseFontSize);
    if (orderedColWaves[0]?._showTicks && colWaveItems[0].row > 0) {
      topTickRows.add(colWaveItems[0].row);
    }
    const minScale = computeMinWaveSegmentScale(orderedColWaves, baseFontSize);
    if (minScale > 1.001) {
      for (const it of colWaveItems) {
        if (Array.isArray(it.el.segments)) {
          for (const seg of it.el.segments) {
            if (seg && isFinNum(seg.w) && seg.w > 0) seg.w = round1(seg.w * minScale);
          }
        }
      }
    }
    for (const it of colWaveItems) {
      const tb = waveTrackBox({ ...it.el, x: 0, y: 0 }, baseFontSize);
      const wr = waveRailW.get(it.id);
      if (wr && tb) {
        wr.trackW = tb.w;
        wr.trackH = tb.h;
        it.w = wr.railW + wr.trackW;
        it.h = wr.trackH;
      }
    }
  }

  const maxColWaveRailW = new Array(Math.max(1, numCols)).fill(0);
  for (const it of cellItems) {
    if (it.el.type === 'wave') {
      const wr = waveRailW.get(it.id);
      if (wr && wr.railW > maxColWaveRailW[it.col]) {
        maxColWaveRailW[it.col] = wr.railW;
      }
    }
  }
  for (const it of cellItems) {
    if (it.el.type === 'wave') {
      const wr = waveRailW.get(it.id);
      if (wr) {
        it.w = maxColWaveRailW[it.col] + wr.trackW;
      }
    }
  }

  const colW = new Array(Math.max(1, numCols)).fill(0);
  const rowH = new Array(Math.max(1, numRows)).fill(0);

  for (const it of cellItems) {
    if (it.colSpan === 1) colW[it.col] = Math.max(colW[it.col], it.w);
    if (it.rowSpan === 1) rowH[it.row] = Math.max(rowH[it.row], it.h);
  }

  const isAnnotCol = c => {
    const cItems = cellItems.filter(it => it.col <= c && c < it.col + it.colSpan);
    return cItems.length > 0 && cItems.every(it => it.el.type === 'label' || (it.el.type === 'node' && it.el.shape === 'brace'));
  };
  const isAnnotRow = r => {
    const rItems = cellItems.filter(it => it.row <= r && r < it.row + it.rowSpan);
    return rItems.length > 0 && rItems.every(it => it.el.type === 'label' || (it.el.type === 'node' && it.el.shape === 'brace'));
  };

  if (uniformCols && numCols > 0) {
    const coreCols = [];
    for (let c = 0; c < numCols; c++) if (!isAnnotCol(c)) coreCols.push(c);
    const targetCols = coreCols.length > 0 ? coreCols : [...Array(numCols).keys()];
    const mw = Math.max(...targetCols.map(c => colW[c]), 40);
    for (const c of targetCols) colW[c] = mw;
  }
  if (uniformRows && numRows > 0) {
    const coreRows = [];
    for (let r = 0; r < numRows; r++) if (!isAnnotRow(r)) coreRows.push(r);
    const targetRows = coreRows.length > 0 ? coreRows : [...Array(numRows).keys()];
    const mh = Math.max(...targetRows.map(r => rowH[r]), 32);
    for (const r of targetRows) rowH[r] = mh;
  }

  const isGroupEntity = e => {
    const t = e.type || 'node';
    return t === 'node' || t === 'group' || t === 'wave' || (t === 'label' && !e.attach);
  };
  const {
    parentOf,
    childrenOf,
    primarySet,
    overlayGroups,
    allMembersOf,
  } = partitionPrimaryAndOverlayGroups(out.elements, byId, { isEntity: isGroupEntity });

  const gapX = new Array(Math.max(0, numCols - 1)).fill(colGap);
  const gapY = new Array(Math.max(0, numRows - 1)).fill(rowGap);
  for (const rTick of topTickRows) {
    if (rTick > 0 && rTick - 1 < gapY.length) {
      gapY[rTick - 1] = Math.max(gapY[rTick - 1], rowGap + WAVE_TICK_BAND_H);
    }
  }

  if (numCols > 1 || numRows > 1) {
    const rightPadAtCol = Array.from({ length: numCols }, () => []);
    const leftPadAtCol = Array.from({ length: numCols }, () => []);
    const botPadAtRow = Array.from({ length: numRows }, () => []);
    const topPadAtRow = Array.from({ length: numRows }, () => []);

    const allGroups = out.elements.filter(
      e => e && e.type === 'group' && Array.isArray(e.contains) && e.contains.length > 0
    );

    const groupSpanMeta = new Map();
    for (const g of allGroups) {
      const members = allMembersOf.get(g.id) || new Set();
      let cMin = Infinity;
      let cMax = -Infinity;
      let rMin = Infinity;
      let rMax = -Infinity;
      let maxMemberW = 0;
      for (const mid of members) {
        const meta = cellMetaById.get(mid);
        if (!meta) continue;
        cMin = Math.min(cMin, meta.col);
        cMax = Math.max(cMax, meta.col + meta.colSpan - 1);
        rMin = Math.min(rMin, meta.row);
        rMax = Math.max(rMax, meta.row + meta.rowSpan - 1);
        const effW = stretchCells ? colW[meta.col] : meta.w;
        maxMemberW = Math.max(maxMemberW, effW);
      }
      if (Number.isFinite(cMin)) {
        groupSpanMeta.set(g.id, { cMin, cMax, rMin, rMax, maxMemberW, members });
      }
    }

    for (const g of allGroups) {
      const gm = groupSpanMeta.get(g.id);
      if (!gm || !g.label || /-outside$/.test(g.labelPos || '') || gm.cMin !== gm.cMax) continue;
      let crossesTop = false;
      let crossesBottom = false;
      for (const lnk of out.elements) {
        if (!lnk || lnk.type !== 'link' || !lnk.from || !lnk.to) continue;
        const mA = cellMetaById.get(parseEndpoint(lnk.from).id);
        const mB = cellMetaById.get(parseEndpoint(lnk.to).id);
        if (!mA || !mB || mA.col !== gm.cMin || mB.col !== gm.cMin) continue;
        const rLo = Math.min(mA.row, mB.row);
        const rHi = Math.max(mA.row + mA.rowSpan - 1, mB.row + mB.rowSpan - 1);
        if (rLo < gm.rMin && rHi >= gm.rMin) crossesTop = true;
        if (rLo <= gm.rMax && rHi > gm.rMax) crossesBottom = true;
      }
      if (!crossesTop || !crossesBottom) continue;

      const gSize = isFinNum(g.size) && g.size > 0 ? g.size : baseFontSize * 0.95;
      const p = gSize * 0.7;
      const gw = estimateBoldWidth(g.label, gSize) + 6;
      const needPadLeft = Math.ceil(gw + p + 10 - gm.maxMemberW / 2);
      const isOverlay = !primarySet.has(g.id);
      const baseDef = isOverlay ? Math.max(14, Math.round(defaultGroupPad * 0.82)) : defaultGroupPad;
      const curP = resolveGroupPadding(g, baseDef, baseFontSize, 'top-left');
      if (needPadLeft > curP.left) {
        const rawObj = g.pad && typeof g.pad === 'object' ? g.pad : (isFinNum(g.pad) ? { top: g.pad, right: g.pad, bottom: g.pad, left: g.pad } : {});
        g.pad = { ...rawObj, left: needPadLeft };
        for (const og of allGroups) {
          if (og.id === g.id) continue;
          const om = groupSpanMeta.get(og.id);
          if (!om || om.members.size <= gm.members.size) continue;
          let isSuperset = true;
          for (const mid of gm.members) {
            if (!om.members.has(mid)) { isSuperset = false; break; }
          }
          if (!isSuperset) continue;
          const ogIsOverlay = !primarySet.has(og.id);
          const ogBaseDef = ogIsOverlay ? Math.max(14, Math.round(defaultGroupPad * 0.82)) : defaultGroupPad;
          const ogCurP = resolveGroupPadding(og, ogBaseDef, baseFontSize, 'top-left');
          const needOgLeft = Math.ceil(needPadLeft + 14 - Math.max(0, om.maxMemberW - gm.maxMemberW) / 2);
          if (needOgLeft > ogCurP.left) {
            const ogRaw = og.pad && typeof og.pad === 'object' ? og.pad : (isFinNum(og.pad) ? { top: og.pad, right: og.pad, bottom: og.pad, left: og.pad } : {});
            og.pad = { ...ogRaw, left: needOgLeft };
          }
        }
      }
    }

    for (const g of allGroups) {
      const gm = groupSpanMeta.get(g.id);
      if (!gm) continue;
      const pInfo = resolveGroupPadding(g, defaultGroupPad, baseFontSize, 'top-left');
      leftPadAtCol[gm.cMin].push(pInfo.left);
      rightPadAtCol[gm.cMax].push(pInfo.right);
      topPadAtRow[gm.rMin].push(pInfo.top);
      botPadAtRow[gm.rMax].push(pInfo.bottom);
    }

    const maxHorizLblInGap = new Array(Math.max(0, numCols - 1)).fill(0);
    if (colGap > 0 && numCols > 1) {
      for (const e of out.elements) {
        if (!e || e.type !== 'link' || !e.from || !e.to || !e.label) continue;
        const mA = cellMetaById.get(parseEndpoint(e.from).id);
        const mB = cellMetaById.get(parseEndpoint(e.to).id);
        if (!mA || !mB || mA.row !== mB.row) continue;
        const cLo = Math.min(mA.col + mA.colSpan - 1, mB.col + mB.colSpan - 1);
        const cHi = Math.max(mA.col, mB.col);
        if (cHi === cLo + 1 && cLo >= 0 && cLo < numCols - 1) {
          const dims = estimateEdgeLabelSize(e, baseFontSize);
          maxHorizLblInGap[cLo] = Math.max(maxHorizLblInGap[cLo], dims.w);
        }
      }
    }

    for (let c = 0; c < numCols - 1; c++) {
      const rList = rightPadAtCol[c];
      const lList = leftPadAtCol[c + 1];
      const rNeed = rList.length ? Math.max(...rList) + (rList.length - 1) * 9 : 0;
      const lNeed = lList.length ? Math.max(...lList) + (lList.length - 1) * 9 : 0;
      const lblNeed = maxHorizLblInGap[c] > 0 ? maxHorizLblInGap[c] + 18 : 16;
      if (rList.length || lList.length || maxHorizLblInGap[c] > 0) {
        gapX[c] = Math.max(gapX[c], rNeed + lNeed + lblNeed);
      }
    }

    for (let r = 0; r < numRows - 1; r++) {
      const bList = botPadAtRow[r];
      const tList = topPadAtRow[r + 1];
      if (!bList.length && !tList.length) continue;
      const bNeed = bList.length ? Math.max(...bList) + (bList.length - 1) * 9 : 0;
      const tNeed = tList.length ? Math.max(...tList) + (tList.length - 1) * 9 : 0;
      gapY[r] = Math.max(gapY[r], bNeed + tNeed + 18);
    }

    if (rowGap > 0 && numRows > 1) {
      const crossLinksInRowGap = new Array(numRows - 1).fill(0);
      for (const e of out.elements) {
        if (!e || e.type !== 'link' || !e.from || !e.to) continue;
        const mA = cellMetaById.get(parseEndpoint(e.from).id);
        const mB = cellMetaById.get(parseEndpoint(e.to).id);
        if (!mA || !mB) continue;
        if (mA.el.type === 'wave' || mB.el.type === 'wave') {
          if (e.label != null && String(e.label).trim() !== '' && mA.row !== mB.row) {
            const rLo = Math.min(mA.row, mB.row);
            const rHi = Math.max(mA.row, mB.row);
            for (let rk = rLo; rk < rHi && rk < numRows - 1; rk++) {
              gapY[rk] = Math.max(gapY[rk], 22);
            }
          }
          continue;
        }
        if (mA.col === mB.col) continue;
        const rLo = Math.min(mA.row + mA.rowSpan - 1, mB.row + mB.rowSpan - 1);
        const rHi = Math.max(mA.row, mB.row);
        if (rHi === rLo + 1 && rLo >= 0 && rLo < numRows - 1) {
          crossLinksInRowGap[rLo]++;
        }
      }
      for (let r = 0; r < numRows - 1; r++) {
        if (crossLinksInRowGap[r] >= 3) {
          gapY[r] = Math.max(gapY[r], 44 + crossLinksInRowGap[r] * 11);
        }
      }
    } else if (rowGap === 0 && numRows > 1) {
      for (let r = 0; r < numRows - 1; r++) {
        if (isAnnotRow(r) || isAnnotRow(r + 1)) {
          gapY[r] = Math.max(gapY[r], 10);
        }
      }
    }
    if (colGap === 0 && numCols > 1) {
      for (let c = 0; c < numCols - 1; c++) {
        if (isAnnotCol(c) || isAnnotCol(c + 1)) {
          gapX[c] = Math.max(gapX[c], 10);
        }
      }
    }
  }

  for (const it of cellItems) {
    if (it.colSpan > 1) {
      let curSpanW = 0;
      for (let k = 0; k < it.colSpan; k++) {
        curSpanW += colW[it.col + k];
        if (k < it.colSpan - 1) curSpanW += gapX[it.col + k];
      }
      if (it.w > curSpanW) {
        const addEach = (it.w - curSpanW) / it.colSpan;
        for (let k = 0; k < it.colSpan; k++) colW[it.col + k] += addEach;
      }
    }
    if (it.rowSpan > 1) {
      let curSpanH = 0;
      for (let k = 0; k < it.rowSpan; k++) {
        curSpanH += rowH[it.row + k];
        if (k < it.rowSpan - 1) curSpanH += gapY[it.row + k];
      }
      if (it.h > curSpanH) {
        const addEach = (it.h - curSpanH) / it.rowSpan;
        for (let k = 0; k < it.rowSpan; k++) rowH[it.row + k] += addEach;
      }
    }
  }

  if (uniformCols && numCols > 0) {
    const coreCols = [];
    for (let c = 0; c < numCols; c++) if (!isAnnotCol(c)) coreCols.push(c);
    const targetCols = coreCols.length > 0 ? coreCols : [...Array(numCols).keys()];
    const mw = Math.ceil(Math.max(...targetCols.map(c => colW[c]), 40));
    for (const c of targetCols) colW[c] = mw;
  }
  if (uniformRows && numRows > 0) {
    const coreRows = [];
    for (let r = 0; r < numRows; r++) if (!isAnnotRow(r)) coreRows.push(r);
    const targetRows = coreRows.length > 0 ? coreRows : [...Array(numRows).keys()];
    const mh = Math.ceil(Math.max(...targetRows.map(r => rowH[r]), 32));
    for (const r of targetRows) rowH[r] = mh;
  }

  const colX = new Array(Math.max(1, numCols)).fill(0);
  for (let c = 1; c < numCols; c++) {
    colX[c] = round1(colX[c - 1] + colW[c - 1] + gapX[c - 1]);
  }
  const rowY = new Array(Math.max(1, numRows)).fill(0);
  for (let r = 1; r < numRows; r++) {
    rowY[r] = round1(rowY[r - 1] + rowH[r - 1] + gapY[r - 1]);
  }

  for (const it of cellItems) {
    const e = it.el;
    const x0 = colX[it.col];
    const y0 = rowY[it.row];
    let spanW = 0;
    for (let k = 0; k < it.colSpan; k++) {
      spanW += colW[it.col + k];
      if (k < it.colSpan - 1) spanW += gapX[it.col + k];
    }
    let spanH = 0;
    for (let k = 0; k < it.rowSpan; k++) {
      spanH += rowH[it.row + k];
      if (k < it.rowSpan - 1) spanH += gapY[it.row + k];
    }

    if (e.type === 'node') {
      const sh = e.shape || 'box';
      const canStretch = !e._isSubdiagramProxy && STRETCHABLE_SHAPES.has(sh);
      const isHorizBrace = sh === 'brace' && (e.orient === 'up' || e.orient === 'down' || e.orient === 'top' || e.orient === 'bottom' || (!e.orient && it.colSpan > 1));
      const isVertBrace = sh === 'brace' && !isHorizBrace;
      const wantStretchW = canStretch && !isVertBrace && !isFinNum(e.w) && (stretchCells || colGap === 0 || e.sharp === true || it.colSpan > 1);
      const wantStretchH = canStretch && !isHorizBrace && !isFinNum(e.h) && (stretchCells || colGap === 0 || rowGap === 0 || e.sharp === true || it.rowSpan > 1);
      const finalW = wantStretchW ? spanW : it.w;
      const finalH = wantStretchH ? spanH : it.h;
      e.w = round1(finalW);
      e.h = round1(finalH);
      e.x = round1(x0 + (spanW - finalW) / 2);
      e.y = round1(y0 + (spanH - finalH) / 2);
    } else if (e.type === 'wave') {
      const wr = waveRailW.get(it.id);
      const th = wr ? wr.trackH : it.h;
      e.x = round1(x0 + maxColWaveRailW[it.col]);
      e.y = round1(y0 + (spanH - th) / 2);
      if (!isFinNum(e.h)) e.h = round1(th);
    } else if (e.type === 'label') {
      const info = it.labelInfo || estimateFreeLabelBox(e, baseFontSize);
      const anchor = e.anchor || 'middle';
      const cx = x0 + spanW / 2;
      const cy = y0 + spanH / 2;
      e.x = round1(anchor === 'start' ? cx - info.w / 2 : anchor === 'end' ? cx + info.w / 2 : cx);
      e.y = round1(info.multiLine ? cy : cy + info.size * 0.35);
    }
  }

  const primaryOnlyElements = out.elements.filter(
    e => e.type !== 'group' || primarySet.has(e.id) || !Array.isArray(e.contains) || e.contains.length === 0
  );
  resolveGroupBoxes(primaryOnlyElements, byId, {
    defaultPad: defaultGroupPad,
    baseFontSize,
    defaultLabelPos: 'top-left',
    assignLabelPos: true,
  });
  deconflictPrimaryGroupBorders(out.elements);

  if (overlayGroups.length > 0) {
    resolveOverlayGroupsAndContours(out.elements, overlayGroups, byId, allMembersOf, {
      defaultPad: Math.max(14, Math.round(defaultGroupPad * 0.82)),
      baseFontSize,
      defaultLabelPos: 'top-left',
    });
  }

  const nodeObstacles = out.elements
    .filter(e => e.type === 'node' && isFinNum(e.x) && isFinNum(e.y) && isFinNum(e.w) && isFinNum(e.h))
    .map(e => ({ id: e.id, x: e.x, y: e.y, w: e.w, h: e.h }));

  const pendingCorridorLinks = [];
  const initialWireSegs = [];
  const edgeLabelDims = new Map();

  const degByNode = new Map();
  for (const e of out.elements) {
    if (!e || e.type !== 'link' || !e.from || !e.to || (Array.isArray(e.route) && e.route.length >= 2)) continue;
    const sId = parseEndpoint(e.from).id;
    const tId = parseEndpoint(e.to).id;
    if (byId.get(sId)?.type === 'wave' || byId.get(tId)?.type === 'wave') continue;
    degByNode.set(sId, (degByNode.get(sId) || 0) + 1);
    degByNode.set(tId, (degByNode.get(tId) || 0) + 1);
  }

  for (const e of out.elements) {
    if (!e || e.type !== 'link') continue;
    if (e.from && e.to) {
      const sEl = byId.get(parseEndpoint(e.from).id);
      const tEl = byId.get(parseEndpoint(e.to).id);
      if (sEl?.type === 'wave' || tEl?.type === 'wave') continue;
    }
    if (e.label != null && String(e.label).trim() !== '') {
      edgeLabelDims.set(e.id, estimateEdgeLabelSize(e, baseFontSize));
    }
    if (Array.isArray(e.route) && e.route.length >= 2) {
      e.route = dedupeRoute(e.route);
      if (e.style !== 'guide') {
        const sId = e.from ? parseEndpoint(e.from).id : null;
        const tId = e.to ? parseEndpoint(e.to).id : null;
        pushRouteToPlacedWires(e.route, e.id, sId, tId, initialWireSegs);
      }
      continue;
    }
    if (Array.isArray(e.points) && e.points.length > 0) {
      const r = resolveLinkGeometry(e, byId, baseFontSize);
      if (r) {
        e.route = r;
        if (e.style !== 'guide') {
          const sId = e.from ? parseEndpoint(e.from).id : null;
          const tId = e.to ? parseEndpoint(e.to).id : null;
          pushRouteToPlacedWires(e.route, e.id, sId, tId, initialWireSegs);
        }
      }
      continue;
    }
    if (!e.from || !e.to) continue;

    const A = parseEndpoint(e.from);
    const B = parseEndpoint(e.to);
    const ea = byId.get(A.id);
    const eb = byId.get(B.id);
    if (!ea || !eb || !isFinNum(ea.x) || !isFinNum(ea.y) || !isFinNum(eb.x) || !isFinNum(eb.y)) continue;

    if (A.id === B.id) {
      const ba = { x: ea.x, y: ea.y, w: ea.w, h: ea.h };
      e.route = dedupeRoute(selfLoopPoints(ba, A, B, baseFontSize, ea.shape, ea.orient ? { orient: ea.orient } : undefined));
      if (e.style !== 'guide') pushRouteToPlacedWires(e.route, e.id, A.id, B.id, initialWireSegs);
      continue;
    }

    if (e.routing === 'straight') {
      const r = resolveStraightLinkRoute(e, byId);
      if (r) {
        e.route = r;
        if (e.style !== 'guide') pushRouteToPlacedWires(e.route, e.id, A.id, B.id, initialWireSegs);
      }
      continue;
    }

    const ignore = new Set([A.id, B.id]);
    const hasExplicitPort = Boolean(A.side || B.side || isFinNum(A.at) || isFinNum(B.at));
    if (!hasExplicitPort && (degByNode.get(A.id) || 0) === 1 && (degByNode.get(B.id) || 0) === 1) {
      const scx = ea.x + ea.w / 2;
      const scy = ea.y + ea.h / 2;
      const tcx = eb.x + eb.w / 2;
      const tcy = eb.y + eb.h / 2;
      if (Math.abs(scx - tcx) <= 2 && Math.max(eb.y - (ea.y + ea.h), ea.y - (eb.y + eb.h)) > 2) {
        const sSide = tcy >= scy ? 'bottom' : 'top';
        const tSide = tcy >= scy ? 'top' : 'bottom';
        const p0 = shapePortPoint(ea, sSide, 0.5, ea.shape, ea.orient ? { orient: ea.orient } : undefined);
        const p1 = shapePortPoint(eb, tSide, 0.5, eb.shape, eb.orient ? { orient: eb.orient } : undefined);
        if (!routeHitsObstacles([p0, p1], nodeObstacles, ignore, -2)) {
          e.route = dedupeRoute([p0, p1]);
          if (e.style !== 'guide') pushRouteToPlacedWires(e.route, e.id, A.id, B.id, initialWireSegs);
          continue;
        }
      } else if (Math.abs(scy - tcy) <= 2 && Math.max(eb.x - (ea.x + ea.w), ea.x - (eb.x + eb.w)) > 2) {
        const sSide = tcx >= scx ? 'right' : 'left';
        const tSide = tcx >= scx ? 'left' : 'right';
        const p0 = shapePortPoint(ea, sSide, 0.5, ea.shape, ea.orient ? { orient: ea.orient } : undefined);
        const p1 = shapePortPoint(eb, tSide, 0.5, eb.shape, eb.orient ? { orient: eb.orient } : undefined);
        if (!routeHitsObstacles([p0, p1], nodeObstacles, ignore, -2)) {
          e.route = dedupeRoute([p0, p1]);
          if (e.style !== 'guide') pushRouteToPlacedWires(e.route, e.id, A.id, B.id, initialWireSegs);
          continue;
        }
      }
    }

    pendingCorridorLinks.push({ el: e, src: A.id, tgt: B.id });
  }

  if (pendingCorridorLinks.length > 0) {
    const wireAndFrameSegs = [
      ...initialWireSegs,
      ...collectGroupFrameWireSegs(out.elements),
    ];
    const routed = routeUnconstrainedLinks(pendingCorridorLinks, byId, nodeObstacles, baseFontSize, {
      initialWireSegs: wireAndFrameSegs,
    });
    for (const { el: e } of pendingCorridorLinks) {
      const res = routed.get(e.id);
      if (res) {
        if (res.route && res.route.length >= 2) e.route = res.route;
        if (res.labelPos && !Array.isArray(e.labelPos)) e.labelPos = res.labelPos;
      }
    }
  }

  resolveGridGroupTitles(out, {
    byId,
    parentOf,
    childrenOf,
    allMembersOf,
    nodeObstacles,
    baseFontSize,
  });

  const fixedObstacles = collectFixedObstacles(out.elements, baseFontSize, { includeLabels: true });
  const placedEdgeLabels = repairAndPlaceEdgeLabels(out, {
    edgeLabelDims,
    fixedObstacles,
    baseFontSize,
  });
  placeAttachedLabels(out, byId, baseFontSize, [...fixedObstacles, ...placedEdgeLabels]);

  if (hybridAutoWaves.length > 0) {
    placeAutoWaveBandBelowDiagram(out, hybridAutoWaves, baseFontSize, { gap: 40 });
  }
  resolveWaveTimingLinks(out, byId, baseFontSize, { edgeLabelDims });

  normalizeDiagramCanvas(out, baseFontSize, canvasPad, { edgeLabelDims });

  return out;
}

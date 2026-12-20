// Pure diagram bounding-box measurement, coordinate shifting, and canvas normalization.
// ZERO node:* imports, ZERO elkjs / @viz-js/viz, ZERO DOM globals.
import { arr, isFinNum, round1 } from '../core/model.mjs';
import {
  barLabelBox,
  estimateBoldWidth,
  groupLabelBox,
  labelCoordsToBox,
} from '../core/text.mjs';
import {
  dedupePoints,
  parseSvgPathPolylines,
  sampleCurvePts,
  shiftSvgPathD,
  translateSvgPath,
  waveBox,
} from '../core/geometry.mjs';

export function dedupeRoute(pts) {
  return dedupePoints(pts, { minDist: 0.25, round: true });
}

export function sampleRoute(pts, curve, perSeg = 14) {
  if (!Array.isArray(pts) || pts.length === 0) return [];
  return curve && pts.length >= 3 ? sampleCurvePts(pts, perSeg) : pts;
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
      if (t === 'node' && e.shape === 'bar') {
        const bb = barLabelBox(e, baseFontSize);
        if (bb) expand(bb.x, bb.y, bb.x + bb.w, bb.y + bb.h);
      }
      if (e._outsideLabelMargins && typeof e._outsideLabelMargins === 'object') {
        const m = e._outsideLabelMargins;
        expand(
          e.x - (isFinNum(m.left) ? m.left : 0),
          e.y - (isFinNum(m.top) ? m.top : 0),
          e.x + e.w + (isFinNum(m.right) ? m.right : 0),
          e.y + e.h + (isFinNum(m.bottom) ? m.bottom : 0)
        );
      }
      if (t === 'node' && e.shape === 'brace' && e.label != null && String(e.label).trim() !== '') {
        const bSz = isFinNum(e.size) && e.size > 0 ? e.size : baseFontSize;
        const bLines = String(e.label).split('\n');
        let bw = 0;
        for (const ln of bLines) bw = Math.max(bw, estimateBoldWidth(ln, bSz));
        const bh = bLines.length * bSz + Math.max(0, bLines.length - 1) * bSz * 0.22 + 4;
        const dir = e.orient || (e.h >= e.w ? 'right' : 'down');
        if (dir === 'right') expand(e.x + e.w + 6, e.y + e.h / 2 - bh / 2, e.x + e.w + 10 + bw, e.y + e.h / 2 + bh / 2);
        else if (dir === 'left') expand(e.x - 10 - bw, e.y + e.h / 2 - bh / 2, e.x - 6, e.y + e.h / 2 + bh / 2);
        else if (dir === 'down' || dir === 'bottom') expand(e.x + e.w / 2 - bw / 2, e.y + e.h + 4, e.x + e.w / 2 + bw / 2, e.y + e.h + 10 + bh);
        else expand(e.x + e.w / 2 - bw / 2, e.y - 10 - bh, e.x + e.w / 2 + bw / 2, e.y - 4);
      }
      const isOutsideGroupLabel = t === 'group' && (
        Array.isArray(e.labelPos) ||
        (typeof e.labelPos === 'string' && /-outside$/.test(e.labelPos))
      );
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
      } else if (typeof e.path === 'string' && e.path.trim()) {
        const polys = parseSvgPathPolylines(e.path.trim(), 14);
        pts = polys.flat();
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
      if (t === 'group' && typeof e.contour === 'string' && e.contour.trim()) {
        e.contour = translateSvgPath(e.contour, dx, dy);
      }
      if (t === 'group' && Array.isArray(e.labelPos) && e.labelPos.length === 2) {
        e.labelPos = [round1(e.labelPos[0] + dx), round1(e.labelPos[1] + dy)];
      }
    } else if (t === 'link') {
      if (typeof e.path === 'string' && e.path.trim()) {
        e.path = shiftSvgPathD(e.path, dx, dy);
      }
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

/**
 * Compute tight diagram bounds, translate all elements so the top-left origin sits at
 * `(canvasPad, canvasPad)`, and populate `out.canvas = { w, h, pad? }`.
 */
export function normalizeDiagramCanvas(
  out,
  baseFontSize,
  canvasPad,
  {
    includePoints = true,
    includeGroupLabels = true,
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
  const bounds = computeDiagramBounds(out.elements, baseFontSize, {
    scenes: out.scenes,
    includeGroupLabels,
    sampleCurves,
    sampledRoutes,
    edgeLabelDims,
    includeLinkStrokePad,
    lineStrokePadMin,
    lineStrokePadFactor,
    expandLinkLabelBox,
    includeUnlabeledPos,
    includePointsFallback,
  });
  shiftDiagram(out.elements, canvasPad - bounds.minX, canvasPad - bounds.minY, { includePoints });

  const finalCanvas = {
    w: Math.max(100, Math.ceil((bounds.maxX - bounds.minX) + canvasPad * 2)),
    h: Math.max(100, Math.ceil((bounds.maxY - bounds.minY) + canvasPad * 2)),
  };
  if (out.canvas && isFinNum(out.canvas.pad)) {
    finalCanvas.pad = out.canvas.pad;
  }
  out.canvas = finalCanvas;
  return bounds;
}

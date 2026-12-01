// Faithful-mode layout engine (`layout: "faithful"` or `{ engine: "faithful", pad?, groupPad? }`).
// Preserves exact author node x/y, auto-sizes missing w/h, wraps nested `contains` groups,
// resolves shape-aware link routes & labels, places `attach` labels, and normalizes bounds.
// ZERO node:* imports, ZERO elkjs, ZERO DOM globals.
import { isFinNum, round1 } from '../../core/model.mjs';
import { boxesOverlap, segHitsBox, polylinePointAndNormal } from '../../core/geometry.mjs';
import {
  alignFixedWaveBands,
  estimateNodeSize,
  estimateEdgeLabelSize,
  resolveGroupBoxes,
  resolveLinkGeometry,
  resolveWaveTimingLinks,
  sampleRoute,
  collectFixedObstacles,
  placeAttachedLabels,
  normalizeDiagramCanvas,
} from '../shared.mjs';
import {
  partitionPrimaryAndOverlayGroups,
  resolveOverlayGroupsAndContours,
} from '../contours.mjs';

export function layoutFaithful(out, _ctx = {}) {
  if (!Array.isArray(out.elements)) return out;

  const cfg = typeof out.layout === 'object' && out.layout !== null ? out.layout : {};
  const canvasPad = isFinNum(cfg.pad) && cfg.pad >= 0 ? cfg.pad : 24;
  const defaultGroupPad = isFinNum(cfg.groupPad) && cfg.groupPad >= 0 ? cfg.groupPad : 24;
  const hasExplicitCanvas = Boolean(
    out.canvas && isFinNum(out.canvas.w) && out.canvas.w > 0 && isFinNum(out.canvas.h) && out.canvas.h > 0
  );
  const baseFontSize =
    isFinNum(out.fontSize) && out.fontSize > 0
      ? out.fontSize
      : hasExplicitCanvas
        ? Math.round(out.canvas.w / 68)
        : 16;
  out.fontSize = baseFontSize;

  const byId = new Map();
  for (const e of out.elements) {
    if (!e || typeof e !== 'object') continue;
    if (!e.type) e.type = 'node';
    if (e.id) byId.set(e.id, e);
  }

  // 1. Auto-size any node missing w or h
  for (const e of out.elements) {
    if (!e || e.type !== 'node') continue;
    if (!isFinNum(e.w) || !(e.w > 0) || !isFinNum(e.h) || !(e.h > 0)) {
      const est = estimateNodeSize(e, baseFontSize);
      if (!isFinNum(e.w) || !(e.w > 0)) e.w = est.w;
      if (!isFinNum(e.h) || !(e.h > 0)) e.h = est.h;
    }
  }

  // 1b. Group co-aligned `wave` tracks (by `x`) so WaveDrom strings share uniform `cycleW` & top ticks
  alignFixedWaveBands(out.elements, baseFontSize);

  // 2. Recursively resolve groups with `contains` lacking explicit x/y/w/h
  //    (when `overlay: true` is set on a group, resolve crisp rectilinear contour if foreign nodes intrude)
  const hasExplicitOverlay = out.elements.some(e => e && e.type === 'group' && e.overlay === true);
  if (hasExplicitOverlay) {
    const explicitOverlays = out.elements.filter(
      e => e && e.type === 'group' && e.overlay === true && !(isFinNum(e.x) && isFinNum(e.y) && isFinNum(e.w) && isFinNum(e.h))
    );
    const nonOverlays = out.elements.filter(e => !explicitOverlays.includes(e));
    resolveGroupBoxes(nonOverlays, byId, {
      defaultPad: defaultGroupPad,
      baseFontSize,
      defaultLabelPos: 'bottom-left',
      assignLabelPos: true,
    });
    const { allMembersOf } = partitionPrimaryAndOverlayGroups(out.elements, byId, {
      isEntity: e => ['node', 'group', 'wave', 'label'].includes(e.type || 'node'),
    });
    resolveOverlayGroupsAndContours(out.elements, explicitOverlays, byId, allMembersOf, {
      defaultPad: defaultGroupPad,
      baseFontSize,
      defaultLabelPos: 'bottom-left',
    });
  } else {
    resolveGroupBoxes(out.elements, byId, {
      defaultPad: defaultGroupPad,
      baseFontSize,
      defaultLabelPos: 'bottom-left',
      assignLabelPos: true,
    });
  }

  // 3. Resolve link routes (preserve explicit `route` verbatim; compute shape-aware `[pa, ...points, pb]` otherwise)
  for (const e of out.elements) {
    if (!e || e.type !== 'link') continue;
    const route = resolveLinkGeometry(e, byId, baseFontSize);
    if (route) e.route = route;
  }

  // 4. Resolve omitted link `labelPos` (preserve explicit `labelPos` & `labelAt`+`labelOffset`; auto-place otherwise)
  const fixedObstacles = collectFixedObstacles(out.elements, baseFontSize, { includeLabels: true });
  const sampledRoutes = new Map();
  const allLinkRoutes = [];
  for (const e of out.elements) {
    if (e && e.type === 'link' && Array.isArray(e.route) && e.route.length >= 2) {
      const s = sampleRoute(e.route, e.curve, 14);
      sampledRoutes.set(e.id, s);
      allLinkRoutes.push({ id: e.id, route: s });
    }
  }

  const placedEdgeLabels = [];
  for (const e of out.elements) {
    if (!e || e.type !== 'link' || e.label == null || String(e.label).trim() === '') continue;
    const dims = estimateEdgeLabelSize(e, baseFontSize);
    if (Array.isArray(e.labelPos) && e.labelPos.length === 2 && isFinNum(e.labelPos[0]) && isFinNum(e.labelPos[1])) {
      placedEdgeLabels.push({ x: e.labelPos[0] - dims.w / 2, y: e.labelPos[1] - dims.h / 2, w: dims.w, h: dims.h });
      continue;
    }
    const sampled = sampledRoutes.get(e.id);
    if (!sampled || sampled.length < 2) continue;
    const t0 = isFinNum(e.labelAt) ? e.labelAt : 0.5;
    if (
      Array.isArray(e.labelOffset) &&
      e.labelOffset.length === 2 &&
      isFinNum(e.labelOffset[0]) &&
      isFinNum(e.labelOffset[1])
    ) {
      const pt = polylinePointAndNormal(sampled, t0);
      e.labelPos = [round1(pt.x + e.labelOffset[0]), round1(pt.y + e.labelOffset[1])];
      placedEdgeLabels.push({ x: e.labelPos[0] - dims.w / 2, y: e.labelPos[1] - dims.h / 2, w: dims.w, h: dims.h });
      continue;
    }

    // Auto-place cleanly perpendicular to wire, avoiding collisions via exact Liang-Barsky segment tests
    const makeBox = (cx, cy) => ({ x: cx - dims.w / 2, y: cy - dims.h / 2, w: dims.w, h: dims.h });
    const perpOffset = (nx, ny, extra = 0) =>
      (Math.abs(nx) > Math.abs(ny) ? dims.w / 2 + 6 : dims.h / 2 + 5) + extra;
    const ts = isFinNum(e.labelAt) ? [t0] : [0.5, 0.4, 0.6, 0.3, 0.7];
    const cands = [];
    for (const t of ts) {
      const pt = polylinePointAndNormal(sampled, t);
      const off0 = perpOffset(pt.nx, pt.ny, 0);
      const off1 = perpOffset(pt.nx, pt.ny, 8);
      cands.push(
        { cx: pt.x + pt.nx * off0, cy: pt.y + pt.ny * off0 },
        { cx: pt.x - pt.nx * off0, cy: pt.y - pt.ny * off0 },
        { cx: pt.x + pt.nx * off1, cy: pt.y + pt.ny * off1 },
        { cx: pt.x - pt.nx * off1, cy: pt.y - pt.ny * off1 }
      );
    }
    let best = cands[0];
    let bestScore = Infinity;
    for (let idx = 0; idx < cands.length; idx++) {
      const c = cands[idx];
      const box = makeBox(c.cx, c.cy);
      const hard =
        fixedObstacles.some(ob => boxesOverlap(box, ob, 3)) ||
        placedEdgeLabels.some(ob => boxesOverlap(box, ob, 3))
          ? 1000
          : 0;
      let wireHits = 0;
      for (const lr of allLinkRoutes) {
        const margin = lr.id === e.id ? 1 : 3;
        for (let i = 0; i < lr.route.length - 1; i++) {
          const a = lr.route[i];
          const b = lr.route[i + 1];
          if (segHitsBox(a[0], a[1], b[0], b[1], box, margin)) {
            wireHits += lr.id === e.id ? 8 : 50;
            break;
          }
        }
      }
      const score = hard + wireHits + idx * 0.1;
      if (score < bestScore) {
        bestScore = score;
        best = c;
        if (score < 1) break;
      }
    }
    if (best) {
      e.labelPos = [round1(best.cx), round1(best.cy)];
      placedEdgeLabels.push(makeBox(e.labelPos[0], e.labelPos[1]));
    }
  }

  // 5. Place `attach` labels without numeric x/y
  placeAttachedLabels(out, byId, baseFontSize, [...fixedObstacles, ...placedEdgeLabels]);
  resolveWaveTimingLinks(out, byId, baseFontSize);

  // 6. When `canvas` is omitted, compute tight bounds across everything (incl. sampled curves & labels) and normalize to `canvasPad`
  if (!hasExplicitCanvas) {
    normalizeDiagramCanvas(out, baseFontSize, canvasPad, { sampledRoutes });
  }

  return out;
}

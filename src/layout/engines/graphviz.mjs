// Compile-time Graphviz WASM smooth cubic-Bezier layout engine (`layout: "graphviz"`
// or `layout: { engine: "graphviz", direction?, splines?, gvEngine?, nodeGap?, layerGap?, concentrate?, pad?, groupPad? }`).
//
// IMPORTANT: `@viz-js/viz` is loaded lazily on first invocation ONLY — never bundled into `player/dg-player.js`
// and never loaded by `faithful`, `manual`, `elk`, `grid`, `sequence`, or `src/lint/*`.
import {
  GV_ENGINES,
  GV_SPLINES,
  isFinNum,
  LAYOUT_DIRS,
  round1,
} from '../../core/model.mjs';
import {
  estimateFreeLabelBox,
  groupLabelBox,
} from '../../core/text.mjs';
import {
  boxesOverlap,
  parseSvgPathPolylines,
  polylinePointAndNormal,
  segHitsBox,
} from '../../core/geometry.mjs';
import {
  collectFixedObstacles,
  estimateEdgeLabelSize,
  estimateNodeSize,
  normalizeDiagramCanvas,
  placeAttachedLabels,
  placeAutoWaveBandBelowDiagram,
  resolveGroupBoxes,
  resolveGroupPadding,
  resolveWaveTimingLinks,
} from '../shared.mjs';
import {
  collectOtherGroupBorderSegs,
  contourSupportsLabelPos,
  deconflictPrimaryGroupBorders,
  findCleanGroupTitlePoint,
  partitionPrimaryAndOverlayGroups,
  resolveOverlayGroupsAndContours,
} from '../contours.mjs';
import {
  buildGraphvizDotSource,
  cubicsToSvgPath,
  deconflictBezierSplines,
  DIR_TO_RANKDIR,
  parseGraphvizPair,
  parseGraphvizSplinePos,
} from '../graphviz-helpers.mjs';
import { resolveStraightLinkRoute } from '../ortho-router.mjs';

let vizInstancePromise = null;

async function getVizInstance() {
  if (!vizInstancePromise) {
    vizInstancePromise = import('@viz-js/viz').then(mod => {
      const fn = mod.instance || (mod.default && mod.default.instance);
      if (typeof fn !== 'function') {
        throw new Error('Failed to load @viz-js/viz instance() factory');
      }
      return fn();
    });
  }
  return vizInstancePromise;
}

export async function layoutGraphviz(out, _ctx = {}) {
  if (!Array.isArray(out.elements)) return out;

  const cfg = typeof out.layout === 'object' && out.layout !== null ? out.layout : {};
  const direction = cfg.direction && LAYOUT_DIRS.has(cfg.direction) ? cfg.direction : 'RIGHT';
  const rankdir = DIR_TO_RANKDIR[direction] || 'LR';
  const splines = cfg.splines && GV_SPLINES.has(cfg.splines) ? cfg.splines : 'spline';
  const gvEngine = cfg.gvEngine && GV_ENGINES.has(cfg.gvEngine) ? cfg.gvEngine : 'dot';
  const concentrate = Boolean(cfg.concentrate);
  const nodesepIn = isFinNum(cfg.nodeGap) && cfg.nodeGap >= 0 ? Math.max(0.2, cfg.nodeGap / 72) : 0.60;
  const ranksepIn = isFinNum(cfg.layerGap) && cfg.layerGap >= 0 ? Math.max(0.3, cfg.layerGap / 72) : 0.90;
  const canvasPad = isFinNum(cfg.pad) && cfg.pad >= 0 ? cfg.pad : 28;
  const defaultGroupPad = isFinNum(cfg.groupPad) && cfg.groupPad >= 0 ? cfg.groupPad : 22;
  const overlayPad = Math.max(15, Math.round(defaultGroupPad * 0.82));
  const baseFontSize = isFinNum(out.fontSize) && out.fontSize > 0 ? out.fontSize : 16;
  out.fontSize = baseFontSize;

  const byId = new Map();
  const inputOrder = new Map();
  out.elements.forEach((e, idx) => {
    if (e && e.id) {
      if (!e.type) e.type = 'node';
      byId.set(e.id, e);
      inputOrder.set(e.id, idx);
    }
  });

  const autoWaves = out.elements.filter(e => e && e.type === 'wave' && (!isFinNum(e.x) || !isFinNum(e.y)));
  const gvNodes = out.elements.filter(e => e && (e.type === 'node' || (e.type === 'label' && !e.attach)));

  if (gvNodes.length === 0) {
    if (autoWaves.length > 0) {
      placeAutoWaveBandBelowDiagram(out, autoWaves, baseFontSize, { gap: 40 });
    }
    normalizeDiagramCanvas(out, baseFontSize, canvasPad);
    return out;
  }

  const isGroupEntity = e => {
    const t = e.type || 'node';
    return t === 'node' || t === 'group' || (t === 'label' && !e.attach);
  };
  const {
    parentOf,
    childrenOf,
    primarySet,
    overlayGroups,
    allMembersOf,
  } = partitionPrimaryAndOverlayGroups(out.elements, byId, { isEntity: isGroupEntity });

  const freeLabelInfo = new Map();
  for (const e of gvNodes) {
    if (e.type === 'label') {
      const info = estimateFreeLabelBox(e, baseFontSize);
      freeLabelInfo.set(e.id, info);
      e._gvW = info.w;
      e._gvH = info.h;
    } else {
      const { w, h } = estimateNodeSize(e, baseFontSize);
      e.w = w;
      e.h = h;
      e._gvW = w;
      e._gvH = h;
    }
  }

  const { dotSource, edgeMetaList, edgeLabelDims } = buildGraphvizDotSource({
    elements: out.elements,
    byId,
    inputOrder,
    parentOf,
    childrenOf,
    primarySet,
    allMembersOf,
    isGroupEntity,
    rankdir,
    splines,
    gvEngine,
    concentrate,
    nodesepIn,
    ranksepIn,
    defaultGroupPad,
    baseFontSize,
  });

  const viz = await getVizInstance();
  const gvJson = viz.renderJSON(dotSource, { engine: gvEngine });

  const bbParts = String(gvJson.bb || '0,0,400,300').split(',').map(Number);
  const bbH = Number.isFinite(bbParts[3]) ? bbParts[3] : 300;

  const clusterBoxes = new Map();
  for (const obj of gvJson.objects || []) {
    if (!obj || typeof obj.name !== 'string') continue;
    if (obj.name.startsWith('cluster_') && typeof obj.bb === 'string') {
      const gid = obj.name.slice('cluster_'.length);
      const coords = obj.bb.split(',').map(Number);
      if (coords.length === 4 && coords.every(Number.isFinite)) {
        const [llx, lly, urx, ury] = coords;
        clusterBoxes.set(gid, {
          x: round1(llx),
          y: round1(bbH - ury),
          w: round1(Math.max(20, urx - llx)),
          h: round1(Math.max(20, ury - lly)),
        });
      }
      continue;
    }

    const el = byId.get(obj.name);
    if (!el || typeof obj.pos !== 'string') continue;
    const center = parseGraphvizPair(obj.pos, bbH);
    if (!center) continue;
    const [cx, cy] = center;

    if (el.type === 'label') {
      const info = freeLabelInfo.get(el.id);
      if (info) {
        const anchor = el.anchor || 'middle';
        el.x = round1(anchor === 'start' ? cx - info.w / 2 : anchor === 'end' ? cx + info.w / 2 : cx);
        el.y = round1(info.multiLine ? cy : cy + info.size * 0.35);
      }
    } else if (el.type === 'node') {
      el.x = round1(cx - el.w / 2);
      el.y = round1(cy - el.h / 2);
    }

    delete el._gvW;
    delete el._gvH;
  }
  for (const e of gvNodes) {
    delete e._gvW;
    delete e._gvH;
  }

  for (const gid of primarySet) {
    const g = byId.get(gid);
    const cb = clusterBoxes.get(gid);
    if (g && cb) {
      const padInfo = resolveGroupPadding(g, defaultGroupPad, baseFontSize, g.labelPos || 'top-left');
      let { x, y, w, h } = cb;
      const needW = Math.max(padInfo.labelMinW, isFinNum(g.minW) ? g.minW : 0);
      const needH = isFinNum(g.minH) ? g.minH : 0;
      if (w < needW) { x -= (needW - w) / 2; w = needW; }
      if (h < needH) { y -= (needH - h) / 2; h = needH; }
      g.x = round1(x);
      g.y = round1(y);
      g.w = round1(w);
      g.h = round1(h);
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
      defaultPad: overlayPad,
      baseFontSize,
      defaultLabelPos: 'top-left',
    });
  }

  const gvEdgeById = new Map();
  for (const ge of gvJson.edges || []) {
    if (ge && typeof ge.id === 'string') gvEdgeById.set(ge.id, ge);
  }

  const sampledLinkPolys = new Map();
  const rawLpByLinkId = new Map();
  const cubicsByLinkId = new Map();

  for (const meta of edgeMetaList) {
    const ge = gvEdgeById.get(meta.gvEdgeKey);
    if (!ge || typeof ge.pos !== 'string') continue;
    const cubics = parseGraphvizSplinePos(ge.pos, bbH, meta.srcEl, meta.tgtEl);
    if (!cubics.length) continue;
    cubicsByLinkId.set(meta.el.id, { cubics, meta });
    const lpRaw = parseGraphvizPair(ge.lp || ge.xlp, bbH);
    if (lpRaw) rawLpByLinkId.set(meta.el.id, lpRaw);
  }

  const nodeObstacles = out.elements
    .filter(e => e.type === 'node' && isFinNum(e.x) && isFinNum(e.y) && isFinNum(e.w) && isFinNum(e.h))
    .map(e => ({ id: e.id, x: e.x, y: e.y, w: e.w, h: e.h }));

  for (const e of out.elements) {
    if (e && e.type === 'link' && e.routing === 'straight') {
      const sr = resolveStraightLinkRoute(e, byId);
      if (sr) {
        cubicsByLinkId.delete(e.id);
        rawLpByLinkId.delete(e.id);
        delete e.path;
        e.route = sr;
        sampledLinkPolys.set(e.id, sr);
      }
    }
  }

  deconflictBezierSplines(cubicsByLinkId, rawLpByLinkId, nodeObstacles);

  for (const [lid, { cubics, meta }] of cubicsByLinkId.entries()) {
    const d = cubicsToSvgPath(cubics);
    meta.el.path = d;
    delete meta.el.route;
    const polys = parseSvgPathPolylines(d, 12);
    if (polys.length) sampledLinkPolys.set(lid, polys[0]);
  }

  for (const e of out.elements) {
    if (!e || e.type !== 'link' || e.style === 'guide' || sampledLinkPolys.has(e.id)) continue;
    if (typeof e.path === 'string' && e.path.trim()) {
      const polys = parseSvgPathPolylines(e.path.trim(), 10);
      if (polys.length) sampledLinkPolys.set(e.id, polys[0]);
    } else if (Array.isArray(e.route) && e.route.length >= 2) {
      sampledLinkPolys.set(e.id, e.route);
    }
  }

  const wireHitsBox = (box, pad = 3, excludeLinkId = null) => {
    if (!box) return false;
    for (const [lid, pl] of sampledLinkPolys.entries()) {
      if (lid === excludeLinkId) continue;
      for (let i = 0; i < pl.length - 1; i++) {
        if (segHitsBox(pl[i][0], pl[i][1], pl[i + 1][0], pl[i + 1][1], box, pad)) return true;
      }
    }
    return false;
  };

  const placedGroupLbls = [];
  const groupLblHasConflict = (g, pos, gb) => {
    if (!gb) return false;
    if (!contourSupportsLabelPos(g, pos, gb, { checkSiblingOverlap: false })) return true;
    if (wireHitsBox(gb, 4, null)) return true;
    if (nodeObstacles.some(nb => boxesOverlap(gb, nb, 2))) return true;
    if (placedGroupLbls.some(pb => boxesOverlap(gb, pb, 3))) return true;
    if (collectOtherGroupBorderSegs(out.elements, g.id).some(([a, b]) => segHitsBox(a[0], a[1], b[0], b[1], gb, 1))) {
      return true;
    }
    return false;
  };

  for (const g of out.elements) {
    if (!g || g.type !== 'group' || !g.label || !isFinNum(g.x) || !isFinNum(g.y)) continue;
    const curPos = g.labelPos || 'top-left';
    const curGb = groupLabelBox(g, baseFontSize);
    if (!groupLblHasConflict(g, curPos, curGb)) {
      if (curGb) placedGroupLbls.push(curGb);
      continue;
    }
    const fallbacks = g.contour
      ? [
          'bottom-outside', 'top-outside',
          'bottom-left-outside', 'bottom-right-outside', 'top-left-outside', 'top-right-outside',
          'top-left', 'bottom-left', 'top-right', 'bottom-right',
        ]
      : [
          'top-left', 'bottom-left', 'top', 'bottom', 'top-right', 'bottom-right',
          'top-outside', 'bottom-outside',
          'top-left-outside', 'bottom-left-outside', 'top-right-outside', 'bottom-right-outside',
        ];
    let resolvedPos = false;
    for (const pos of fallbacks) {
      const candGb = groupLabelBox({ ...g, labelPos: pos }, baseFontSize);
      if (!groupLblHasConflict(g, pos, candGb)) {
        g.labelPos = pos;
        if (candGb) placedGroupLbls.push(candGb);
        resolvedPos = true;
        break;
      }
    }
    if (!resolvedPos && !g.contour) {
      const memberSet = allMembersOf.get(g.id) || new Set(g.contains || []);
      const foreignNodes = nodeObstacles.filter(nb => !memberSet.has(nb.id));
      const otherSegs = collectOtherGroupBorderSegs(out.elements, g.id);
      const borderClashes = (x0, y0, x1, y1) => {
        const edges = [[[x0, y0], [x1, y0]], [[x1, y0], [x1, y1]], [[x1, y1], [x0, y1]], [[x0, y1], [x0, y0]]];
        for (const [a, b] of edges) {
          const isH = Math.abs(a[1] - b[1]) < 0.5;
          for (const [oa, ob] of otherSegs) {
            const oH = Math.abs(oa[1] - ob[1]) < 0.5;
            if (isH && oH && Math.abs(a[1] - oa[1]) < 4.5) {
              const ov = Math.min(Math.max(a[0], b[0]), Math.max(oa[0], ob[0])) - Math.max(Math.min(a[0], b[0]), Math.min(oa[0], ob[0]));
              if (ov > 16) return true;
            } else if (!isH && !oH && Math.abs(a[0] - oa[0]) < 4.5) {
              const ov = Math.min(Math.max(a[1], b[1]), Math.max(oa[1], ob[1])) - Math.max(Math.min(a[1], b[1]), Math.min(oa[1], ob[1]));
              if (ov > 16) return true;
            }
          }
        }
        return false;
      };
      for (const extraW of [56, 100, 148, 196, 248]) {
        for (const side of ['right', 'left']) {
          const nx = side === 'left' ? round1(g.x - extraW) : g.x;
          const nw = round1(g.w + extraW);
          const expBox = { x: nx, y: g.y, w: nw, h: g.h };
          if (foreignNodes.some(fn => boxesOverlap(expBox, fn, 4))) continue;
          if (borderClashes(nx, g.y, nx + nw, g.y + g.h)) continue;
          const cornerTry = side === 'right' ? ['top-right', 'bottom-right'] : ['top-left', 'bottom-left'];
          for (const pos of cornerTry) {
            const candGb = groupLabelBox({ ...g, x: nx, w: nw, labelPos: pos }, baseFontSize);
            if (!groupLblHasConflict({ ...g, x: nx, w: nw }, pos, candGb)) {
              g.x = nx;
              g.w = nw;
              g.labelPos = pos;
              if (candGb) placedGroupLbls.push(candGb);
              resolvedPos = true;
              break;
            }
          }
          if (resolvedPos) break;
        }
        if (resolvedPos) break;
      }
    }
    if (!resolvedPos) {
      const otherSegs = collectOtherGroupBorderSegs(out.elements, g.id);
      const siblingGroups = out.elements.filter(
        og => og && og.type === 'group' && og.id !== g.id && isFinNum(og.x) && isFinNum(og.y) && isFinNum(og.w) && isFinNum(og.h) &&
          !(allMembersOf.get(og.id)?.has(g.id)) && !(allMembersOf.get(g.id)?.has(og.id))
      );
      const crossesSiblingGroup = candGb => {
        const bx0 = Math.min(g.x + g.w / 2, candGb.x + candGb.w / 2);
        const bx1 = Math.max(g.x + g.w / 2, candGb.x + candGb.w / 2);
        const by0 = Math.min(Math.max(g.y, Math.min(g.y + g.h, candGb.y + candGb.h / 2)), candGb.y);
        const by1 = Math.max(Math.max(g.y, Math.min(g.y + g.h, candGb.y + candGb.h / 2)), candGb.y + candGb.h);
        const tether = { x: bx0, y: by0, w: Math.max(2, bx1 - bx0), h: Math.max(2, by1 - by0) };
        return siblingGroups.some(sg => boxesOverlap(candGb, sg, 4) || (
          (candGb.y > g.y + g.h + 24 || candGb.y + candGb.h < g.y - 24) && boxesOverlap(tether, sg, 0)
        ));
      };
      const pt = findCleanGroupTitlePoint(g, baseFontSize, candGb => (
        !crossesSiblingGroup(candGb) &&
        !wireHitsBox(candGb, 4, null) &&
        !nodeObstacles.some(nb => boxesOverlap(candGb, nb, 2)) &&
        !placedGroupLbls.some(pb => boxesOverlap(candGb, pb, 3)) &&
        !otherSegs.some(([a, b]) => segHitsBox(a[0], a[1], b[0], b[1], candGb, 1))
      ));
      if (pt) {
        g.labelPos = pt;
        const candGb = groupLabelBox(g, baseFontSize);
        if (candGb) placedGroupLbls.push(candGb);
      }
    }
  }

  const placedEdgeLabels = [];
  const labelObstacles = [...nodeObstacles, ...placedGroupLbls];
  for (const e of out.elements) {
    if (e && e.type === 'label' && !e.attach && isFinNum(e.x) && isFinNum(e.y)) {
      const info = freeLabelInfo.get(e.id);
      if (info) labelObstacles.push({ x: e.x - info.w / 2, y: e.y - info.h / 2, w: info.w, h: info.h });
    }
  }

  for (const e of out.elements) {
    if (!e || e.type !== 'link' || !e.label || !String(e.label).trim()) continue;
    const dims = edgeLabelDims.get(e.id) || estimateEdgeLabelSize(e, baseFontSize);
    const makeLblBox = (cx, cy) => ({ x: cx - dims.w / 2, y: cy - dims.h / 2, w: dims.w, h: dims.h });

    const poly = sampledLinkPolys.get(e.id);
    const explicitPos = Array.isArray(e.labelPos) && e.labelPos.length === 2 && isFinNum(e.labelPos[0]) && isFinNum(e.labelPos[1])
      ? e.labelPos
      : null;
    const gvLp = rawLpByLinkId.get(e.id) || null;
    if (!poly && !gvLp && !explicitPos) continue;

    const scoreCandidate = (cx, cy, prefCost) => {
      const box = makeLblBox(cx, cy);
      let penalty = prefCost;
      for (const ob of labelObstacles) {
        if (boxesOverlap(box, ob, 3)) penalty += 8000;
      }
      for (const pb of placedEdgeLabels) {
        if (boxesOverlap(box, pb, 4)) penalty += 9000;
      }
      if (wireHitsBox(box, 2, e.id)) penalty += 3500;
      if (poly) {
        for (let i = 0; i < poly.length - 1; i++) {
          if (segHitsBox(poly[i][0], poly[i][1], poly[i + 1][0], poly[i + 1][1], box, 0)) {
            penalty += 450;
            break;
          }
        }
      }
      return penalty;
    };

    const cands = [];
    if (explicitPos) cands.push({ cx: explicitPos[0], cy: explicitPos[1], pref: 0 });
    if (gvLp) {
      cands.push({ cx: gvLp[0], cy: gvLp[1], pref: 2 });
      for (const [dx, dy] of [
        [0, -10], [0, 10], [-14, 0], [14, 0], [0, -18], [0, 18],
        [-22, -10], [22, -10], [-22, 10], [22, 10],
        [0, -28], [0, 28], [-32, 0], [32, 0], [-32, -16], [32, -16], [-32, 16], [32, 16],
        [0, -42], [0, 42], [-46, 0], [46, 0],
      ]) {
        cands.push({ cx: gvLp[0] + dx, cy: gvLp[1] + dy, pref: 8 + Math.hypot(dx, dy) * 0.4 });
      }
    }
    if (poly && poly.length >= 2) {
      for (const t of [0.5, 0.38, 0.62, 0.26, 0.74, 0.16, 0.84]) {
        const pn = polylinePointAndNormal(poly, t);
        const baseOff = Math.max(14, dims.h * 0.56);
        for (const mult of [1, -1, 1.55, -1.55, 2.25, -2.25, 3.1, -3.1, 0]) {
          cands.push({
            cx: pn.x + pn.nx * baseOff * mult,
            cy: pn.y + pn.ny * baseOff * mult,
            pref: 18 + Math.abs(t - 0.5) * 40 + (mult === 0 ? 120 : Math.abs(mult) * 6),
          });
        }
      }
    }

    let best = null;
    for (const c of cands) {
      const sc = scoreCandidate(c.cx, c.cy, c.pref);
      if (!best || sc < best.sc) {
        best = { cx: round1(c.cx), cy: round1(c.cy), sc };
        if (sc <= 10) break;
      }
    }

    if (best) {
      e.labelPos = [best.cx, best.cy];
      placedEdgeLabels.push(makeLblBox(best.cx, best.cy));
    }
  }

  const fixedObstacles = collectFixedObstacles(out.elements, baseFontSize, { includeLabels: true });
  placeAttachedLabels(out, byId, baseFontSize, [...fixedObstacles, ...placedEdgeLabels]);

  if (autoWaves.length > 0) {
    placeAutoWaveBandBelowDiagram(out, autoWaves, baseFontSize, { gap: 40 });
  }
  resolveWaveTimingLinks(out, byId, baseFontSize, { edgeLabelDims });

  normalizeDiagramCanvas(out, baseFontSize, canvasPad, {
    edgeLabelDims,
    lineStrokePadMin: 10,
    lineStrokePadFactor: 0.65,
  });

  return out;
}

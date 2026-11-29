// ELK-based automatic layout engine (`layout: true | "elk" | { ... }`).
// Lazily imports & caches `elkjs/lib/elk.bundled.js` on first ELK invocation so
// faithful and manual modes NEVER load or instantiate elkjs.
import {
  LAYOUT_DIRS,
  LAYOUT_ROUTING,
  LAYOUT_WRAPPING,
  LAYER_CONSTRAINTS,
  isFinNum,
  round1,
  parseEndpoint,
} from '../../core/model.mjs';
import { estimateFreeLabelBox } from '../../core/text.mjs';
import {
  dedupeRoute,
  estimateNodeSize,
  estimateEdgeLabelSize,
  resolveGroupPadding,
  collectFixedObstacles,
  placeAttachedLabels,
  computeDiagramBounds,
  shiftDiagram,
} from '../shared.mjs';
import {
  findBrokenElkLinks,
  routeUnconstrainedLinks,
  repairAndPlaceEdgeLabels,
} from './elk-postroute.mjs';

let elkPromise = null;

async function getElk() {
  if (!elkPromise) {
    elkPromise = import('elkjs/lib/elk.bundled.js')
      .then(mod => {
        const ELK = mod.default || mod;
        return new ELK();
      })
      .catch(err => {
        elkPromise = null;
        throw err;
      });
  }
  return elkPromise;
}

export async function layoutElk(out, _ctx = {}) {
  if (!Array.isArray(out.elements)) {
    throw new Error('layoutDiagram: elements must be an array');
  }

  const cfg = typeof out.layout === 'object' && out.layout !== null ? out.layout : {};
  const direction = LAYOUT_DIRS.has(cfg.direction) ? cfg.direction : 'DOWN';
  const routing = LAYOUT_ROUTING.has(cfg.routing) ? cfg.routing : 'ORTHOGONAL';
  const wrapping = LAYOUT_WRAPPING.has(cfg.wrapping) ? cfg.wrapping : null;
  const aspectRatio = isFinNum(cfg.aspectRatio) && cfg.aspectRatio > 0 ? cfg.aspectRatio : null;
  const nodeGap = isFinNum(cfg.nodeGap) && cfg.nodeGap >= 0 ? cfg.nodeGap : 40;
  const layerGap = isFinNum(cfg.layerGap) && cfg.layerGap >= 0 ? cfg.layerGap : 64;
  const groupPad = isFinNum(cfg.groupPad) && cfg.groupPad >= 0 ? cfg.groupPad : 24;
  const edgeGap = isFinNum(cfg.edgeGap) && cfg.edgeGap >= 0 ? cfg.edgeGap : 22;
  const canvasPad = isFinNum(cfg.pad) && cfg.pad >= 0 ? cfg.pad : 24;

  const baseFontSize = isFinNum(out.fontSize) && out.fontSize > 0 ? out.fontSize : 16;
  // Lock fontSize on resolved output so dg-player uses the exact base size layout sized for.
  out.fontSize = baseFontSize;

  // Index elements and preserve input order
  const byId = new Map();
  const inputOrder = new Map();
  out.elements.forEach((e, idx) => {
    if (!e || !e.id) return;
    const t = e.type || 'node';
    if (!e.type) e.type = t;
    byId.set(e.id, e);
    inputOrder.set(e.id, idx);
  });

  // ELK-participating elements: nodes, groups, and unattached labels
  const isElkEntity = e => {
    const t = e.type || 'node';
    if (t === 'node' || t === 'group') return true;
    if (t === 'label' && !e.attach) return true;
    return false;
  };

  // Build parent/children hierarchy from group `contains` (cycle-safe, single-parent)
  const parentOf = new Map();
  const childrenOf = new Map();

  const isAncestor = (maybeAnc, nodeId) => {
    let cur = nodeId;
    while (cur) {
      if (cur === maybeAnc) return true;
      cur = parentOf.get(cur);
    }
    return false;
  };

  for (const e of out.elements) {
    if (e.type !== 'group' || !Array.isArray(e.contains)) continue;
    const kids = [];
    for (const cid of e.contains) {
      if (cid === e.id) continue;
      const child = byId.get(cid);
      if (!child || !isElkEntity(child)) continue;
      if (parentOf.has(cid)) continue;
      if (isAncestor(cid, e.id)) continue;
      parentOf.set(cid, e.id);
      kids.push(cid);
    }
    childrenOf.set(e.id, kids);
  }

  const ancestorChain = id => {
    const chain = [];
    let cur = id;
    const seen = new Set();
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      chain.push(cur);
      cur = parentOf.get(cur);
    }
    chain.push('root');
    return chain.reverse();
  };

  const descendantsOf = new Map();
  function getDescendants(gid) {
    if (descendantsOf.has(gid)) return descendantsOf.get(gid);
    const set = new Set();
    for (const cid of childrenOf.get(gid) || []) {
      set.add(cid);
      if (byId.get(cid)?.type === 'group') {
        for (const dId of getDescendants(cid)) set.add(dId);
      }
    }
    descendantsOf.set(gid, set);
    return set;
  }

  // Separate ELK-constrained links from post-routed unconstrained links
  const elkLinks = [];
  const freeLinks = [];
  for (const e of out.elements) {
    if (e.type !== 'link') continue;
    const src = parseEndpoint(e.from).id;
    const tgt = parseEndpoint(e.to).id;
    if (!byId.has(src) || !byId.has(tgt)) continue;
    if (e.constraint === false) freeLinks.push({ el: e, src, tgt });
    else elkLinks.push({ el: e, src, tgt });
  }

  // Determine which groups can safely run as independent ELK layered sub-graphs
  const separateGroup = new Set();
  for (const e of out.elements) {
    if (e.type !== 'group') continue;
    const kids = childrenOf.get(e.id) || [];
    if (!kids.length) continue;
    if (!e.direction || !LAYOUT_DIRS.has(e.direction)) continue;
    let encDir = direction;
    let p = parentOf.get(e.id);
    while (p) {
      const pe = byId.get(p);
      if (pe?.direction && LAYOUT_DIRS.has(pe.direction)) {
        encDir = pe.direction;
        break;
      }
      p = parentOf.get(p);
    }
    if (e.direction === encDir) continue;
    const desc = getDescendants(e.id);
    const hasCrossing = elkLinks.some(({ src, tgt }) => desc.has(src) !== desc.has(tgt));
    if (!hasCrossing) {
      separateGroup.add(e.id);
    }
  }

  const topLevelCandidates = out.elements
    .filter(e => e && e.id && isElkEntity(e) && !parentOf.has(e.id))
    .map(e => e.id);
  const childIdsOf = cid => (cid === 'root' ? topLevelCandidates : (childrenOf.get(cid) || []));

  const parentUsesSeparate = new Set();
  for (const gid of separateGroup) {
    const pid = parentOf.get(gid) || 'root';
    if (parentUsesSeparate.has(pid)) continue;
    const siblings = childIdsOf(pid);
    const anySiblingCross = siblings.some(sid => {
      if (byId.get(sid)?.type !== 'group') return false;
      const desc = getDescendants(sid);
      return elkLinks.some(({ src, tgt }) => desc.has(src) !== desc.has(tgt));
    });
    if (!anySiblingCross) {
      parentUsesSeparate.add(pid);
    }
  }

  function effectiveDirection(containerId) {
    let cur = containerId;
    while (cur && cur !== 'root') {
      if (separateGroup.has(cur)) return byId.get(cur).direction;
      cur = parentOf.get(cur);
    }
    return direction;
  }

  const spacingElkOptions = {
    'elk.spacing.nodeNode': String(nodeGap),
    'elk.layered.spacing.nodeNodeBetweenLayers': String(layerGap),
    'elk.spacing.edgeNode': String(edgeGap),
    'elk.spacing.edgeEdge': String(Math.max(16, Math.round(edgeGap * 0.85))),
    'elk.layered.spacing.edgeNodeBetweenLayers': String(edgeGap),
    'elk.layered.spacing.edgeEdgeBetweenLayers': String(Math.max(16, Math.round(edgeGap * 0.85))),
    'elk.spacing.edgeLabel': '10',
    'elk.spacing.labelLabel': '12',
    'elk.spacing.nodeSelfLoop': '20',
    'elk.spacing.componentComponent': String(Math.max(nodeGap, 48)),
  };

  const algorithmElkOptions = {
    ...spacingElkOptions,
    'elk.edgeRouting': routing,
    'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
    'elk.layered.cycleBreaking.strategy': 'GREEDY_MODEL_ORDER',
    'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
    'elk.layered.thoroughness': '10',
    'elk.layered.mergeEdges': 'false',
    'elk.edgeLabels.inline': 'false',
  };

  const hasPartitionInScope = new Set();
  const hasOrderConstraintInScope = new Set();
  for (const e of out.elements) {
    if (!isElkEntity(e)) continue;
    const hasPart = Number.isInteger(e.partition);
    const hasLayer = Boolean(e.layerConstraint && LAYER_CONSTRAINTS.has(e.layerConstraint));
    if (!hasPart && !hasLayer) continue;
    let cur = parentOf.get(e.id);
    while (cur) {
      if (hasPart) hasPartitionInScope.add(cur);
      hasOrderConstraintInScope.add(cur);
      if (separateGroup.has(cur)) break;
      cur = parentOf.get(cur);
    }
    if (!cur) {
      if (hasPart) hasPartitionInScope.add('root');
      hasOrderConstraintInScope.add('root');
    }
  }

  const sortIds = ids =>
    [...ids].sort((a, b) => {
      const ea = byId.get(a);
      const eb = byId.get(b);
      const oa = isFinNum(ea?.order) ? ea.order : Infinity;
      const ob = isFinNum(eb?.order) ? eb.order : Infinity;
      if (oa !== ob) return oa - ob;
      return (inputOrder.get(a) ?? 0) - (inputOrder.get(b) ?? 0);
    });

  const edgeLabelDims = new Map();
  const freeLabelInfo = new Map();
  const elkNodeMap = new Map();

  function buildElkNode(id) {
    const e = byId.get(id);
    const t = e.type || 'node';
    const layoutOptions = {};

    if (Number.isInteger(e.partition)) {
      layoutOptions['elk.partitioning.partition'] = String(e.partition);
    }
    if (e.layerConstraint && LAYER_CONSTRAINTS.has(e.layerConstraint)) {
      layoutOptions['elk.layered.layering.layerConstraint'] = e.layerConstraint;
    }

    if (t === 'group') {
      const kids = sortIds(childrenOf.get(id) || []);
      const padInfo = resolveGroupPadding(e, groupPad, baseFontSize, 'top-left');
      if (e.label && !e.labelPos) {
        e.labelPos = padInfo.labelPos;
      }

      if (kids.length > 0) {
        const isSep = separateGroup.has(id);
        const dir = isSep ? e.direction : effectiveDirection(id);
        const isVert = dir === 'DOWN' || dir === 'UP';

        Object.assign(layoutOptions, isSep ? algorithmElkOptions : spacingElkOptions);
        layoutOptions['elk.padding'] =
          `[top=${padInfo.top},left=${padInfo.left},bottom=${padInfo.bottom},right=${padInfo.right}]`;

        if (isSep) {
          layoutOptions['elk.algorithm'] = 'layered';
          layoutOptions['elk.hierarchyHandling'] = parentUsesSeparate.has(id)
            ? 'SEPARATE_CHILDREN'
            : 'INCLUDE_CHILDREN';
          layoutOptions['elk.direction'] = dir;
          if (hasOrderConstraintInScope.has(id)) {
            layoutOptions['elk.separateConnectedComponents'] = 'false';
          }
        } else if (parentUsesSeparate.has(id)) {
          layoutOptions['elk.hierarchyHandling'] = 'SEPARATE_CHILDREN';
        }
        if (hasPartitionInScope.has(id)) {
          layoutOptions['elk.partitioning.activate'] = 'true';
        }

        const needW = Math.max(padInfo.labelMinW, isFinNum(e.minW) ? e.minW : 0, isFinNum(e.w) ? e.w : 0);
        const needH = Math.max(isFinNum(e.minH) ? e.minH : 0, isFinNum(e.h) ? e.h : 0);
        if (needW > 0 || needH > 0) {
          const first = isVert ? needH : needW;
          const second = isVert ? needW : needH;
          layoutOptions['elk.nodeSize.constraints'] = 'MINIMUM_SIZE';
          layoutOptions['elk.nodeSize.minimum'] = `(${Math.ceil(first)}, ${Math.ceil(second)})`;
        }

        const node = {
          id,
          layoutOptions,
          children: kids.map(buildElkNode),
          edges: [],
        };
        elkNodeMap.set(id, node);
        return node;
      }

      const w = isFinNum(e.w) && e.w > 0
        ? Math.max(e.w, padInfo.labelMinW, isFinNum(e.minW) ? e.minW : 0)
        : Math.ceil(Math.max(padInfo.labelMinW, isFinNum(e.minW) ? e.minW : 0, 120));
      const h = isFinNum(e.h) && e.h > 0
        ? Math.max(e.h, isFinNum(e.minH) ? e.minH : 0)
        : Math.ceil(Math.max(padInfo.top + padInfo.bottom + 24, isFinNum(e.minH) ? e.minH : 0, 72));
      const node = { id, width: w, height: h, layoutOptions };
      elkNodeMap.set(id, node);
      return node;
    }

    if (t === 'label') {
      const info = estimateFreeLabelBox(e, baseFontSize);
      freeLabelInfo.set(id, info);
      const node = { id, width: info.w, height: info.h, layoutOptions };
      elkNodeMap.set(id, node);
      return node;
    }

    const { w, h } = estimateNodeSize(e, baseFontSize);
    const node = { id, width: w, height: h, layoutOptions };
    elkNodeMap.set(id, node);
    return node;
  }

  const topLevelIds = sortIds(topLevelCandidates);

  const rootLayoutOptions = {
    'elk.algorithm': 'layered',
    'elk.direction': direction,
    'elk.hierarchyHandling': parentUsesSeparate.has('root') ? 'SEPARATE_CHILDREN' : 'INCLUDE_CHILDREN',
    ...algorithmElkOptions,
  };
  if (wrapping && wrapping !== 'OFF') {
    rootLayoutOptions['elk.layered.wrapping.strategy'] = wrapping;
    rootLayoutOptions['elk.layered.wrapping.cutting.strategy'] = 'MSD';
  }
  if (aspectRatio != null) {
    rootLayoutOptions['elk.aspectRatio'] = String(aspectRatio);
  }
  if (hasPartitionInScope.has('root')) {
    rootLayoutOptions['elk.partitioning.activate'] = 'true';
  }
  if (hasOrderConstraintInScope.has('root')) {
    rootLayoutOptions['elk.separateConnectedComponents'] = 'false';
  }

  const elkGraph = {
    id: 'root',
    layoutOptions: rootLayoutOptions,
    children: topLevelIds.map(buildElkNode),
    edges: [],
  };
  elkNodeMap.set('root', elkGraph);

  function findEdgeContainer(src, tgt) {
    if (src === tgt) return parentOf.get(src) || 'root';
    const ca = ancestorChain(src);
    const cb = ancestorChain(tgt);
    let lca = 'root';
    const n = Math.min(ca.length, cb.length);
    for (let i = 0; i < n; i++) {
      if (ca[i] === cb[i]) lca = ca[i];
      else break;
    }
    const containerNode = elkNodeMap.get(lca);
    if (containerNode && Array.isArray(containerNode.edges)) return lca;
    return parentOf.get(lca) || 'root';
  }

  const hasCompoundGroups = out.elements.some(e => e.type === 'group' && (childrenOf.get(e.id)?.length || 0) > 0);
  const useNonDummyLabels = hasCompoundGroups || Boolean(wrapping && wrapping !== 'OFF');

  for (const { el: e, src, tgt } of elkLinks) {
    const edge = { id: e.id, sources: [src], targets: [tgt] };
    if (e.label != null && String(e.label).trim() !== '') {
      const dims = estimateEdgeLabelSize(e, baseFontSize);
      edgeLabelDims.set(e.id, dims);
      edge.labels = [
        {
          text: String(e.label),
          width: dims.w,
          height: dims.h,
          layoutOptions: {
            'elk.edgeLabels.placement': src === tgt ? 'CENTER' : (useNonDummyLabels ? 'TAIL' : 'CENTER'),
          },
        },
      ];
    }
    const containerId = findEdgeContainer(src, tgt);
    const containerNode = elkNodeMap.get(containerId) || elkGraph;
    containerNode.edges.push(edge);
  }

  // Lazily load elkjs only now, when ELK layout actually executes
  const elk = await getElk();
  const laid = await elk.layout(elkGraph);

  // Convert ELK hierarchy to global coordinates
  const globalBox = new Map();
  globalBox.set('root', { x: 0, y: 0, w: laid.width || 0, h: laid.height || 0 });

  function collectNodeBoxes(node, ox, oy) {
    for (const ch of node.children || []) {
      const gx = ox + (ch.x || 0);
      const gy = oy + (ch.y || 0);
      const gw = ch.width || 0;
      const gh = ch.height || 0;
      globalBox.set(ch.id, { x: gx, y: gy, w: gw, h: gh });
      collectNodeBoxes(ch, gx, gy);
    }
  }
  collectNodeBoxes(laid, 0, 0);

  const laidEdges = new Map();
  function collectEdges(container) {
    for (const edge of container.edges || []) {
      const cId = edge.container || container.id || 'root';
      const origin = globalBox.get(cId) || { x: 0, y: 0 };
      const sec = edge.sections && edge.sections[0];
      let route = null;
      if (sec && sec.startPoint && sec.endPoint) {
        const rawPts = [
          [origin.x + sec.startPoint.x, origin.y + sec.startPoint.y],
          ...(sec.bendPoints || []).map(bp => [origin.x + bp.x, origin.y + bp.y]),
          [origin.x + sec.endPoint.x, origin.y + sec.endPoint.y],
        ];
        route = dedupeRoute(rawPts);
      }
      let labelPos = null;
      let labelBox = null;
      const lbl = edge.labels && edge.labels[0];
      if (lbl && isFinNum(lbl.x) && isFinNum(lbl.y)) {
        const dims = edgeLabelDims.get(edge.id) || { w: lbl.width || 0, h: lbl.height || 0 };
        const lw = isFinNum(lbl.width) ? lbl.width : dims.w;
        const lh = isFinNum(lbl.height) ? lbl.height : dims.h;
        const lx = origin.x + lbl.x;
        const ly = origin.y + lbl.y;
        labelPos = [round1(lx + lw / 2), round1(ly + lh / 2)];
        labelBox = { x: lx, y: ly, w: lw, h: lh };
      }
      laidEdges.set(edge.id, { route, labelPos, labelBox });
    }
    for (const ch of container.children || []) {
      collectEdges(ch);
    }
  }
  collectEdges(laid);

  // Write global coordinates back onto elements
  for (const e of out.elements) {
    if (e.type === 'node' || e.type === 'group') {
      const b = globalBox.get(e.id);
      if (b) {
        e.x = round1(b.x);
        e.y = round1(b.y);
        e.w = round1(b.w);
        e.h = round1(b.h);
      }
    } else if (e.type === 'label' && !e.attach) {
      const b = globalBox.get(e.id);
      const info = freeLabelInfo.get(e.id);
      if (b && info) {
        const anchor = e.anchor || 'middle';
        e.x = round1(anchor === 'start' ? b.x : anchor === 'end' ? b.x + b.w : b.x + b.w / 2);
        e.y = round1(b.y + b.h / 2 + info.size * 0.35);
      }
    } else if (e.type === 'link') {
      const res = laidEdges.get(e.id);
      if (res) {
        if (res.route && res.route.length >= 2) e.route = res.route;
        if (res.labelPos) e.labelPos = res.labelPos;
      }
    }
  }

  // Post-route unconstrained (`constraint: false`) and broken wrapped links orthogonally
  const linksToPostRoute = [...freeLinks, ...findBrokenElkLinks(elkLinks, byId)];
  if (linksToPostRoute.length > 0) {
    const nodeBoxes = out.elements
      .filter(e => e.type === 'node' && isFinNum(e.x) && isFinNum(e.y))
      .map(e => ({ id: e.id, x: e.x, y: e.y, w: e.w, h: e.h }));
    const freeRes = routeUnconstrainedLinks(linksToPostRoute, byId, nodeBoxes, baseFontSize);
    for (const { el: e } of linksToPostRoute) {
      const res = freeRes.get(e.id);
      if (res) {
        if (res.route && res.route.length >= 2) e.route = res.route;
        if (res.labelPos) e.labelPos = res.labelPos;
        if (e.label != null && String(e.label).trim() !== '') {
          edgeLabelDims.set(e.id, estimateEdgeLabelSize(e, baseFontSize));
        }
      }
    }
  }

  // Repair detached/colliding edge labels and place attached free labels
  const fixedObstacles = collectFixedObstacles(out.elements, baseFontSize, { includeLabels: false });
  const placedEdgeLabels = repairAndPlaceEdgeLabels(out, {
    edgeLabelDims,
    fixedObstacles,
    baseFontSize,
    useNonDummyLabels,
  });
  placeAttachedLabels(out, byId, baseFontSize, [...fixedObstacles, ...placedEdgeLabels]);

  // Compute tight global bounds and shift content so top-left starts cleanly at `canvasPad`
  const bounds = computeDiagramBounds(out.elements, baseFontSize, {
    scenes: out.scenes,
    includeGroupLabels: false,
    sampleCurves: false,
    edgeLabelDims,
    includeLinkStrokePad: true,
    lineStrokePadMin: 6,
    lineStrokePadFactor: 0.4,
    expandLinkLabelBox: true,
    includeUnlabeledPos: true,
    includePointsFallback: false,
  });
  shiftDiagram(out.elements, canvasPad - bounds.minX, canvasPad - bounds.minY, { includePoints: false });

  const finalCanvas = {
    w: Math.max(100, Math.ceil((bounds.maxX - bounds.minX) + canvasPad * 2)),
    h: Math.max(100, Math.ceil((bounds.maxY - bounds.minY) + canvasPad * 2)),
  };
  if (out.canvas && isFinNum(out.canvas.pad)) {
    finalCanvas.pad = out.canvas.pad;
  }
  out.canvas = finalCanvas;

  return out;
}

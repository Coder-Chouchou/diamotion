// ELK-based automatic layout engine (`layout: true | "elk" | { ... }`).
// Delegates 100% of hierarchical groups, group labels, edge labels, port side/order/alignment,
// and orthogonal channel routing (including `constraint: false` feedback/lateral edges,
// bidirectional pairs, and self-loops) natively to `elkjs`.
// Lazily imports & caches `elkjs/lib/elk.bundled.js` on first ELK invocation so
// faithful, manual, grid, sequence, and graphviz modes NEVER load or instantiate elkjs.
import {
  isFinNum,
  LAYER_CONSTRAINTS,
  LAYOUT_DIRS,
  LAYOUT_ROUTING,
  LAYOUT_WRAPPING,
  parseEndpoint,
  round1,
} from '../../core/model.mjs';
import { estimateFreeLabelBox, groupLabelBox } from '../../core/text.mjs';
import {
  boxesOverlap,
  routeHitsObstacles,
  segHitsBox,
} from '../../core/geometry.mjs';
import {
  collectFixedObstacles,
  estimateEdgeLabelSize,
  estimateNodeSize,
  normalizeDiagramCanvas,
  placeAttachedLabels,
  placeAutoWaveBandBelowDiagram,
  resolveGroupPadding,
  resolveWaveTimingLinks,
} from '../shared.mjs';
import {
  collectGroupFrameWireSegs,
  collectOtherGroupBorderSegs,
  contourSupportsLabelPos,
  deconflictPrimaryGroupBorders,
  findCleanGroupTitlePoint,
  partitionPrimaryAndOverlayGroups,
  resolveOverlayGroupsAndContours,
} from '../contours.mjs';
import {
  assignElkEntityPorts,
  extractLaidOutElkGeometry,
  findBrokenElkLinks,
  mapGroupLabelPlacement,
  measureGroupLabelDims,
  resolveRawGroupBasePad,
  snapRouteEndpointsToShapes,
} from '../elk-helpers.mjs';
import {
  pushRouteToPlacedWires,
  resolveStraightLinkRoute,
  routeUnconstrainedLinks,
} from '../ortho-router.mjs';
import { repairAndPlaceEdgeLabels } from '../edge-labels.mjs';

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
  const preserveOrder = cfg.preserveOrder !== false;
  const wrapping = LAYOUT_WRAPPING.has(cfg.wrapping) ? cfg.wrapping : null;
  const aspectRatio = isFinNum(cfg.aspectRatio) && cfg.aspectRatio > 0 ? cfg.aspectRatio : null;
  const rawNodeGap = isFinNum(cfg.nodeGap) && cfg.nodeGap >= 0 ? cfg.nodeGap : 40;
  const rawLayerGap = isFinNum(cfg.layerGap) && cfg.layerGap >= 0 ? cfg.layerGap : 64;
  const groupPad = isFinNum(cfg.groupPad) && cfg.groupPad >= 0 ? cfg.groupPad : 24;
  const edgeGap = isFinNum(cfg.edgeGap) && cfg.edgeGap >= 0 ? cfg.edgeGap : 22;
  const canvasPad = isFinNum(cfg.pad) && cfg.pad >= 0 ? cfg.pad : 24;

  const baseFontSize = isFinNum(out.fontSize) && out.fontSize > 0 ? out.fontSize : 16;
  out.fontSize = baseFontSize;

  const byId = new Map();
  const inputOrder = new Map();
  out.elements.forEach((e, idx) => {
    if (!e || !e.id) return;
    const t = e.type || 'node';
    if (!e.type) e.type = t;
    byId.set(e.id, e);
    inputOrder.set(e.id, idx);
  });

  const isElkEntity = e => {
    const t = e.type || 'node';
    if (t === 'node' || t === 'group') return true;
    if (t === 'label' && !e.attach) return true;
    return false;
  };

  const {
    parentOf,
    childrenOf,
    primarySet,
    overlayGroups,
    allMembersOf,
    overlaySig,
  } = partitionPrimaryAndOverlayGroups(out.elements, byId, { isEntity: isElkEntity });

  const overlayPad = Math.max(14, Math.round(groupPad * 0.72));
  const multiOverlayExtra = Math.max(0, overlayGroups.length - 1) * 12;
  const nodeGap = overlayGroups.length > 0 && cfg.nodeGap == null
    ? Math.max(rawNodeGap, overlayPad * 2 + 24 + multiOverlayExtra)
    : rawNodeGap;
  const layerGap = overlayGroups.length > 0 && cfg.layerGap == null
    ? Math.max(rawLayerGap, overlayPad * 2 + 34 + multiOverlayExtra)
    : rawLayerGap;

  const isLayoutGroup = e => e.type === 'group' && (!Array.isArray(e.contains) || e.contains.length === 0 || primarySet.has(e.id));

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

  const overlayIdSet = new Set(overlayGroups.map(g => g.id));
  const elkLinks = [];
  const overlayLinks = [];
  for (const e of out.elements) {
    if (e.type !== 'link') continue;
    if (((Array.isArray(e.route) && e.route.length >= 2) || (typeof e.path === 'string' && e.path.trim())) && (!e.from || !e.to)) {
      continue;
    }
    const fSpec = parseEndpoint(e.from);
    const tSpec = parseEndpoint(e.to);
    const src = fSpec.id;
    const tgt = tSpec.id;
    if (!byId.has(src) || !byId.has(tgt)) continue;
    if (byId.get(src)?.type === 'wave' || byId.get(tgt)?.type === 'wave') continue;
    if (overlayIdSet.has(src) || overlayIdSet.has(tgt)) {
      overlayLinks.push({ el: e, src, tgt });
    } else {
      elkLinks.push({ el: e, src, tgt, fSpec, tSpec });
    }
  }

  const separateGroup = new Set();
  for (const e of out.elements) {
    if (!isLayoutGroup(e)) continue;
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
    .filter(e => e && e.id && (e.type !== 'group' ? isElkEntity(e) : isLayoutGroup(e)) && !parentOf.has(e.id))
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
    'elk.spacing.edgeEdge': String(Math.max(14, Math.round(edgeGap * 0.75))),
    'elk.layered.spacing.edgeNodeBetweenLayers': String(edgeGap),
    'elk.layered.spacing.edgeEdgeBetweenLayers': String(Math.max(14, Math.round(edgeGap * 0.75))),
    'elk.spacing.portPort': '14',
    'elk.spacing.edgeLabel': '8',
    'elk.spacing.labelLabel': '10',
    'elk.spacing.nodeSelfLoop': '20',
    'elk.spacing.componentComponent': String(Math.max(nodeGap, 48)),
  };

  const forceOrder = preserveOrder && (!wrapping || wrapping === 'OFF');
  const algorithmElkOptions = {
    ...spacingElkOptions,
    'elk.edgeRouting': routing,
    'elk.layered.feedbackEdges': 'true',
    'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
    'elk.layered.nodePlacement.favorStraightEdges': 'true',
    'elk.layered.nodePlacement.bk.edgeStraightening': 'IMPROVE_STRAIGHTNESS',
    'elk.layered.cycleBreaking.strategy': 'GREEDY_MODEL_ORDER',
    'elk.layered.considerModelOrder.strategy': preserveOrder ? 'NODES_AND_EDGES' : 'NONE',
    'elk.layered.considerModelOrder.portModelOrder': 'true',
    ...(forceOrder ? { 'elk.layered.crossingMinimization.forceNodeModelOrder': 'true' } : {}),
    'elk.layered.thoroughness': '10',
    'elk.layered.mergeEdges': 'false',
    'elk.layered.mergeHierarchyEdges': 'false',
    'elk.edgeLabels.inline': 'false',
    'elk.layered.edgeLabels.sideSelection': 'SMART_DOWN',
    'elk.layered.edgeLabels.centerLabelPlacementStrategy': 'MEDIAN_LAYER',
  };

  const inferredGroupPartition = new Map();
  for (const e of out.elements) {
    if (!e || e.type !== 'group' || overlayIdSet.has(e.id) || Number.isInteger(e.partition)) continue;
    const members = allMembersOf.get(e.id);
    if (!members || !members.size) continue;
    let commonPart = null;
    let conflict = false;
    for (const mid of members) {
      const me = byId.get(mid);
      if (me && Number.isInteger(me.partition)) {
        if (commonPart === null) commonPart = me.partition;
        else if (commonPart !== me.partition) { conflict = true; break; }
      }
    }
    if (!conflict && commonPart !== null) inferredGroupPartition.set(e.id, commonPart);
  }

  const hasPartitionInScope = new Set();
  const hasOrderConstraintInScope = new Set();
  for (const e of out.elements) {
    if (!isElkEntity(e) || overlayIdSet.has(e.id)) continue;
    const hasPart = Number.isInteger(e.partition) || inferredGroupPartition.has(e.id);
    const lc = e.layer || e.layerConstraint || null;
    const hasLayer = Boolean(lc && LAYER_CONSTRAINTS.has(lc));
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

  const sortIds = ids => {
    const sigFirstIdx = new Map();
    for (const id of ids) {
      const sig = overlaySig.get(id);
      if (sig != null) {
        const ord = inputOrder.get(id) ?? 0;
        if (!sigFirstIdx.has(sig) || ord < sigFirstIdx.get(sig)) {
          sigFirstIdx.set(sig, ord);
        }
      }
    }
    return [...ids].sort((a, b) => {
      const ea = byId.get(a);
      const eb = byId.get(b);
      const oa = isFinNum(ea?.order) ? ea.order : Infinity;
      const ob = isFinNum(eb?.order) ? eb.order : Infinity;
      if (oa !== ob) return oa - ob;
      if (overlayGroups.length > 0) {
        const sa = overlaySig.get(a);
        const sb = overlaySig.get(b);
        if (sa != null && sb != null && sa !== sb) {
          const fa = sigFirstIdx.get(sa) ?? 0;
          const fb = sigFirstIdx.get(sb) ?? 0;
          if (fa !== fb) return fa - fb;
        }
      }
      return (inputOrder.get(a) ?? 0) - (inputOrder.get(b) ?? 0);
    });
  };

  const isCompoundGroup = id => {
    const e = byId.get(id);
    return Boolean(e && e.type === 'group' && (childrenOf.get(id)?.length || 0) > 0);
  };

  const edgeLabelDims = new Map();
  const freeLabelInfo = new Map();
  const elkNodeMap = new Map();

  function buildElkNode(id) {
    const e = byId.get(id);
    const t = e.type || 'node';
    const layoutOptions = {
      'elk.spacing.portPort': '14',
    };

    const effPart = Number.isInteger(e.partition) ? e.partition : inferredGroupPartition.get(id);
    if (Number.isInteger(effPart)) {
      layoutOptions['elk.partitioning.partition'] = String(effPart);
    }
    const lc = e.layer || e.layerConstraint || null;
    if (lc && LAYER_CONSTRAINTS.has(lc)) {
      layoutOptions['elk.layered.layering.layerConstraint'] = lc;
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

        const rawPad = resolveRawGroupBasePad(e, groupPad);
        const hasGroupLabel = Boolean(e.label && String(e.label).trim());
        const isOutsideLbl = hasGroupLabel && /-outside$/.test(e.labelPos || '');
        const isBottomLbl = hasGroupLabel && /bottom/.test(e.labelPos || '');
        const pTop = hasGroupLabel && !isOutsideLbl && !isBottomLbl
          ? Math.max(10, Math.round(rawPad.top * 0.55))
          : rawPad.top;
        const pBot = hasGroupLabel && !isOutsideLbl && isBottomLbl
          ? Math.max(10, Math.round(rawPad.bottom * 0.55))
          : rawPad.bottom;
        layoutOptions['elk.padding'] =
          `[top=${pTop},left=${rawPad.left},bottom=${pBot},right=${rawPad.right}]`;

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

        let elkLabels;
        if (hasGroupLabel) {
          const gDims = measureGroupLabelDims(e, baseFontSize);
          layoutOptions['elk.nodeLabels.placement'] = mapGroupLabelPlacement(e.labelPos);
          layoutOptions['elk.nodeLabels.padding'] = '[top=8,left=12,bottom=6,right=12]';
          layoutOptions['elk.nodeSize.constraints'] = '[NODE_LABELS, PORTS, MINIMUM_SIZE]';
          elkLabels = [{ text: String(e.label), width: gDims.w, height: gDims.h }];
        }

        const needW = Math.max(padInfo.labelMinW, isFinNum(e.minW) ? e.minW : 0, isFinNum(e.w) ? e.w : 0);
        const needH = Math.max(isFinNum(e.minH) ? e.minH : 0, isFinNum(e.h) ? e.h : 0);
        if (needW > 0 || needH > 0) {
          const first = isVert ? needH : needW;
          const second = isVert ? needW : needH;
          if (!layoutOptions['elk.nodeSize.constraints']) {
            layoutOptions['elk.nodeSize.constraints'] = '[PORTS, MINIMUM_SIZE]';
          }
          layoutOptions['elk.nodeSize.minimum'] = `(${Math.ceil(first)}, ${Math.ceil(second)})`;
        }

        const node = {
          id,
          layoutOptions,
          ...(elkLabels ? { labels: elkLabels } : {}),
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
    rootLayoutOptions['elk.separateConnectedComponents'] = 'false';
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

  const portIdForLinkEnd = assignElkEntityPorts({
    elkLinks,
    elkNodeMap,
    byId,
    inputOrder,
    parentOf,
    inferredGroupPartition,
    effectiveDirection,
    isCompoundGroup,
  });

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

  for (const { el: e, src, tgt } of elkLinks) {
    const srcEndpoint = portIdForLinkEnd.get(`${e.id}:src`) || src;
    const tgtEndpoint = portIdForLinkEnd.get(`${e.id}:tgt`) || tgt;
    const edgeLayoutOptions = e.constraint === false
      ? { 'elk.layered.priority.direction': '0' }
      : { 'elk.layered.priority.direction': '10', 'elk.layered.priority.straightness': '2' };

    const edge = {
      id: e.id,
      sources: [srcEndpoint],
      targets: [tgtEndpoint],
      layoutOptions: edgeLayoutOptions,
    };

    if (e.label != null && String(e.label).trim() !== '') {
      const dims = estimateEdgeLabelSize(e, baseFontSize);
      edgeLabelDims.set(e.id, dims);
      const placement = isFinNum(e.labelAt)
        ? (e.labelAt < 0.25 ? 'TAIL' : e.labelAt > 0.75 ? 'HEAD' : 'CENTER')
        : 'CENTER';
      edge.labels = [
        {
          text: String(e.label),
          width: dims.w,
          height: dims.h,
          layoutOptions: {
            'elk.edgeLabels.placement': placement,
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

  const { globalBox, laidEdges } = extractLaidOutElkGeometry(laid, edgeLabelDims);

  // Write global coordinates back onto primary elements
  for (const e of out.elements) {
    if (e.type === 'node' || (e.type === 'group' && !overlayIdSet.has(e.id))) {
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
      if (e.routing === 'straight') continue;
      const res = laidEdges.get(e.id);
      if (res) {
        if (res.route && res.route.length >= 2) {
          e.route = res.route;
        }
        if (res.labelPos) {
          const off = Array.isArray(e.labelOffset) && e.labelOffset.length === 2 ? e.labelOffset : null;
          e.labelPos = off
            ? [round1(res.labelPos[0] + off[0]), round1(res.labelPos[1] + off[1])]
            : res.labelPos;
        }
      }
    }
  }

  const autoWaves = out.elements.filter(e => e && e.type === 'wave' && (!isFinNum(e.x) || !isFinNum(e.y)));

  deconflictPrimaryGroupBorders(out.elements);
  if (overlayGroups.length > 0) {
    resolveOverlayGroupsAndContours(out.elements, overlayGroups, byId, allMembersOf, {
      defaultPad: overlayPad,
      baseFontSize,
      defaultLabelPos: 'top-left',
    });
  }

  const nodeObstacleList = out.elements
    .filter(e => e.type === 'node' && isFinNum(e.x) && isFinNum(e.y))
    .map(e => ({ id: e.id, x: e.x, y: e.y, w: e.w, h: e.h }));

  const brokenElkLinks = findBrokenElkLinks(elkLinks.filter(lk => lk.el.routing !== 'straight'), byId);
  const brokenSet = new Set(brokenElkLinks.map(lk => lk.el.id));
  for (const lk of elkLinks) {
    if (brokenSet.has(lk.el.id) || lk.el.routing === 'straight' || lk.src === lk.tgt) continue;
    const r = lk.el.route;
    if (!Array.isArray(r) || r.length < 2) continue;
    const ignore = new Set([lk.src, lk.tgt]);
    if (routeHitsObstacles(r, nodeObstacleList, ignore, -4)) {
      brokenElkLinks.push(lk);
      brokenSet.add(lk.el.id);
    }
  }

  const elkPlacedWires = [];
  for (const lk of elkLinks) {
    if (lk.el.routing === 'straight') {
      const sr = resolveStraightLinkRoute(lk.el, byId);
      if (sr) lk.el.route = sr;
      if (lk.el.style !== 'guide' && Array.isArray(lk.el.route) && lk.el.route.length >= 2) {
        pushRouteToPlacedWires(lk.el.route, lk.el.id, lk.src, lk.tgt, elkPlacedWires);
      }
      continue;
    }
    if (brokenSet.has(lk.el.id)) continue;
    if (!Array.isArray(lk.el.route) || lk.el.route.length < 2) continue;

    const srcEl = byId.get(lk.src);
    const tgtEl = byId.get(lk.tgt);

    if (lk.src !== lk.tgt) {
      const r0 = lk.el.route;
      const ignore = new Set([lk.src, lk.tgt]);
      if (r0.length === 2) {
        const dx = Math.abs(r0[0][0] - r0[1][0]);
        const dy = Math.abs(r0[0][1] - r0[1][1]);
        if (dy > 0 && dy <= 2.0 && dx > 4) {
          const ym = round1((r0[0][1] + r0[1][1]) / 2);
          lk.el.route = [[r0[0][0], ym], [r0[1][0], ym]];
        } else if (dx > 0 && dx <= 2.0 && dy > 4) {
          const xm = round1((r0[0][0] + r0[1][0]) / 2);
          lk.el.route = [[xm, r0[0][1]], [xm, r0[1][1]]];
        }
      } else if (r0.length === 4) {
        const [p0, p1, p2, p3] = r0;
        if (Math.abs(p0[1] - p1[1]) <= 0.5 && Math.abs(p2[1] - p3[1]) <= 0.5 && Math.abs(p0[1] - p3[1]) <= 2.0) {
          const ym = round1((p0[1] + p3[1]) / 2);
          const cand = [[p0[0], ym], [p3[0], ym]];
          if (!routeHitsObstacles(cand, nodeObstacleList, ignore, 2)) lk.el.route = cand;
        } else if (Math.abs(p0[0] - p1[0]) <= 0.5 && Math.abs(p2[0] - p3[0]) <= 0.5 && Math.abs(p0[0] - p3[0]) <= 2.0) {
          const xm = round1((p0[0] + p3[0]) / 2);
          const cand = [[xm, p0[1]], [xm, p3[1]]];
          if (!routeHitsObstacles(cand, nodeObstacleList, ignore, 2)) lk.el.route = cand;
        }
      }
    }

    lk.el.route = snapRouteEndpointsToShapes(lk.el.route, srcEl, tgtEl);

    if (lk.el.style !== 'guide') {
      pushRouteToPlacedWires(lk.el.route, lk.el.id, lk.src, lk.tgt, elkPlacedWires);
    }
  }

  const fallbackLinks = [...overlayLinks, ...brokenElkLinks];
  if (fallbackLinks.length > 0) {
    const postWireAndFrameSegs = [
      ...elkPlacedWires,
      ...collectGroupFrameWireSegs(out.elements),
    ];
    const freeRes = routeUnconstrainedLinks(
      fallbackLinks,
      byId,
      nodeObstacleList,
      baseFontSize,
      { initialWireSegs: postWireAndFrameSegs }
    );
    for (const { el: e } of fallbackLinks) {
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

  // Ensure no cross-group wire, node, or overlay contour border crosses a group title `.glbl`
  const allWireRoutes = out.elements
    .filter(e => e.type === 'link' && e.style !== 'guide' && Array.isArray(e.route) && e.route.length >= 2)
    .map(e => e.route);
  const wireHitsGroupLbl = gb => {
    if (!gb) return false;
    for (const r of allWireRoutes) {
      for (let i = 0; i < r.length - 1; i++) {
        if (segHitsBox(r[i][0], r[i][1], r[i + 1][0], r[i + 1][1], gb, 4)) return true;
      }
    }
    return false;
  };
  const placedGroupLbls = [];
  const groupLblHasConflict = (g, pos, gb) => {
    if (!gb) return false;
    if (!contourSupportsLabelPos(g, pos, gb, { elements: out.elements, checkSiblingOverlap: true })) {
      return true;
    }
    if (wireHitsGroupLbl(gb)) return true;
    if (nodeObstacleList.some(nb => boxesOverlap(gb, nb, 2))) return true;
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
    const isTopPref = !/bottom/.test(curPos);
    const fallbacks = g.contour
      ? [
          'bottom-outside', 'top-outside',
          'bottom-left-outside', 'bottom-right-outside', 'top-left-outside', 'top-right-outside',
          'top-left', 'bottom-left', 'top-right', 'bottom-right',
        ]
      : (isTopPref
          ? ['top-left', 'top', 'top-right', 'top-outside', 'top-left-outside', 'top-right-outside', 'bottom-outside', 'bottom-left']
          : ['bottom-left', 'bottom', 'bottom-right', 'bottom-outside', 'bottom-left-outside', 'bottom-right-outside', 'top-outside', 'top-left']);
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
    if (!resolvedPos) {
      const otherSegs = collectOtherGroupBorderSegs(out.elements, g.id);
      const pt = findCleanGroupTitlePoint(g, baseFontSize, candGb => (
        !wireHitsGroupLbl(candGb) &&
        !nodeObstacleList.some(nb => boxesOverlap(candGb, nb, 2)) &&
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

  const fixedObstacles = collectFixedObstacles(out.elements, baseFontSize, { includeLabels: false });
  const placedEdgeLabels = repairAndPlaceEdgeLabels(out, {
    edgeLabelDims,
    fixedObstacles,
    baseFontSize,
  });
  placeAttachedLabels(out, byId, baseFontSize, [...fixedObstacles, ...placedEdgeLabels]);

  if (autoWaves.length > 0) {
    placeAutoWaveBandBelowDiagram(out, autoWaves, baseFontSize, { gap: 42 });
  }
  resolveWaveTimingLinks(out, byId, baseFontSize, { edgeLabelDims });

  normalizeDiagramCanvas(out, baseFontSize, canvasPad, {
    includePoints: false,
    includeGroupLabels: true,
    sampleCurves: false,
    edgeLabelDims,
    includeLinkStrokePad: true,
    lineStrokePadMin: 6,
    lineStrokePadFactor: 0.4,
    expandLinkLabelBox: true,
    includeUnlabeledPos: true,
    includePointsFallback: false,
  });

  return out;
}

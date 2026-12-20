// Recursive nested sub-diagram orchestrator (`group.layout`).
// Bottom-up freezes innermost layout-owning groups into sized proxy nodes, lays out the
// enclosing scope, top-down unfreezes real coordinates, and resolves cross-boundary
// links and outer attached labels against final element positions.
// ZERO node:* imports, ZERO elkjs / @viz-js/viz, ZERO DOM globals.
import {
  arr,
  AUTO_LAYOUT_ENGINES,
  getLayoutMode,
  isFinNum,
  parseEndpoint,
  round1,
} from '../core/model.mjs';
import { groupLabelBox } from '../core/text.mjs';
import { normalizeDiagramCanvas, shiftDiagram } from './bounds.mjs';
import { collectGroupFrameWireSegs } from './contours.mjs';
import { repairAndPlaceEdgeLabels } from './edge-labels.mjs';
import {
  pushRouteToPlacedWires,
  resolveStraightLinkRoute,
  routeUnconstrainedLinks,
} from './ortho-router.mjs';
import {
  collectFixedObstacles,
  estimateEdgeLabelSize,
  placeAttachedLabels,
  resolveGroupBoxes,
  resolveLinkGeometry,
} from './shared.mjs';

function hasOwnGroupLayout(e) {
  return Boolean(e && e.type === 'group' && e.layout != null);
}

export function hasSubdiagramGroups(d) {
  return Boolean(d && Array.isArray(d.elements) && d.elements.some(hasOwnGroupLayout));
}

function collectGroupDescendants(groupEl, byId) {
  const desc = new Set();
  const stack = [...arr(groupEl.contains)];
  while (stack.length > 0) {
    const cid = stack.pop();
    if (!cid || desc.has(cid) || cid === groupEl.id) continue;
    const child = byId.get(cid);
    if (!child) continue;
    desc.add(cid);
    if (child.type === 'group' && Array.isArray(child.contains)) {
      for (const nestedId of child.contains) stack.push(nestedId);
    }
  }
  return desc;
}

function formatEndpointWithId(spec, rawStr, newId) {
  if (!spec || !spec.id) return rawStr;
  let out = newId;
  if (spec.side) out += `.${spec.side}`;
  if (spec.at != null && isFinNum(spec.at)) out += `:${spec.at}`;
  else if (spec.cycle !== undefined) out += `@${spec.cycle}`;
  return out;
}

function computeOutsideMargins(g, baseFontSize) {
  if (!g || !g.label || !isFinNum(g.w) || !isFinNum(g.h)) return null;
  const isOutside =
    Array.isArray(g.labelPos) ||
    (typeof g.labelPos === 'string' && /-outside$/.test(g.labelPos));
  if (!isOutside) return null;
  const gb = groupLabelBox(g, baseFontSize);
  if (!gb) return null;
  const top = round1(Math.max(0, g.y - gb.y));
  const right = round1(Math.max(0, (gb.x + gb.w) - (g.x + g.w)));
  const bottom = round1(Math.max(0, (gb.y + gb.h) - (g.y + g.h)));
  const left = round1(Math.max(0, g.x - gb.x));
  if (top === 0 && right === 0 && bottom === 0 && left === 0) return null;
  return { top, right, bottom, left };
}

function stripInternalProxyProps(e) {
  if (!e || typeof e !== 'object') return;
  delete e._isSubdiagramProxy;
  delete e._outsideLabelMargins;
}

async function solveScope(scopeDiag, scopeCtx, runEngine, isRoot) {
  const elements = Array.isArray(scopeDiag.elements) ? scopeDiag.elements : [];
  const byId = new Map();
  for (const e of elements) {
    if (e && e.id) byId.set(e.id, e);
  }

  const layoutGroups = elements.filter(hasOwnGroupLayout);
  if (layoutGroups.length === 0) {
    return await runEngine(scopeDiag, scopeCtx);
  }

  const layoutGroupDesc = new Map();
  for (const g of layoutGroups) {
    layoutGroupDesc.set(g.id, collectGroupDescendants(g, byId));
  }

  // Only freeze topmost layout-owning groups in this scope; inner layout groups resolve recursively inside their parent's scope.
  const topmostGroups = layoutGroups.filter(g => {
    for (const other of layoutGroups) {
      if (other.id !== g.id && layoutGroupDesc.get(other.id).has(g.id)) return false;
    }
    return true;
  });

  if (topmostGroups.length === 0) {
    return await runEngine(scopeDiag, scopeCtx);
  }

  const baseFontSize = isFinNum(scopeDiag.fontSize) && scopeDiag.fontSize > 0 ? scopeDiag.fontSize : 16;
  const outerLayoutObj =
    typeof scopeDiag.layout === 'object' && scopeDiag.layout !== null ? scopeDiag.layout : {};

  const ownerOfMember = new Map();
  const frozenByGroupId = new Map();

  for (const g of topmostGroups) {
    const desc = layoutGroupDesc.get(g.id);
    for (const mid of desc) {
      ownerOfMember.set(mid, g.id);
    }
  }

  for (const g of topmostGroups) {
    const desc = layoutGroupDesc.get(g.id);
    const memberEls = [];
    const internalLinks = [];
    for (const e of elements) {
      if (!e || !e.id) continue;
      if (desc.has(e.id)) {
        memberEls.push(structuredClone(e));
        continue;
      }
      if (e.type === 'link' && e.from != null && e.to != null) {
        const A = parseEndpoint(e.from);
        const B = parseEndpoint(e.to);
        if (desc.has(A.id) && desc.has(B.id)) {
          internalLinks.push(structuredClone(e));
        }
      }
    }

    const subDiag = {
      title: scopeDiag.title || g.label || g.id,
      fontSize: baseFontSize,
      ...(scopeDiag.kinds ? { kinds: structuredClone(scopeDiag.kinds) } : {}),
      layout: structuredClone(g.layout),
      elements: [...memberEls, ...internalLinks],
      ...(Array.isArray(scopeDiag.scenes) ? { scenes: structuredClone(scopeDiag.scenes) } : {}),
    };
    const subEngineName = typeof g.layout === 'string'
      ? g.layout
      : (g.layout && typeof g.layout === 'object' && typeof g.layout.engine === 'string'
        ? g.layout.engine
        : getLayoutMode(subDiag));

    const solvedSub = await solveScope(
      subDiag,
      {
        ...scopeCtx,
        engineName: subEngineName,
        config: typeof g.layout === 'object' && g.layout !== null ? g.layout : {},
        isSubdiagram: true,
      },
      runEngine,
      false
    );

    const gCopy = structuredClone(g);
    const authoredPos = {
      hasX: isFinNum(g.x),
      x: g.x,
      hasY: isFinNum(g.y),
      y: g.y,
    };
    delete gCopy.x;
    delete gCopy.y;
    delete gCopy.w;
    delete gCopy.h;

    const subLayoutObj = typeof g.layout === 'object' && g.layout !== null ? g.layout : {};
    const gDefaultPad = isFinNum(subLayoutObj.groupPad) && subLayoutObj.groupPad >= 0
      ? subLayoutObj.groupPad
      : (isFinNum(outerLayoutObj.groupPad) && outerLayoutObj.groupPad >= 0 ? outerLayoutObj.groupPad : 18);

    const wrapEls = [...solvedSub.elements, gCopy];
    const wrapById = new Map();
    for (const se of wrapEls) {
      if (se && se.id) wrapById.set(se.id, se);
    }
    resolveGroupBoxes(wrapEls, wrapById, {
      defaultPad: gDefaultPad,
      baseFontSize,
      defaultLabelPos: 'top-left',
      assignLabelPos: false,
    });

    if (!isFinNum(gCopy.x) || !isFinNum(gCopy.y) || !isFinNum(gCopy.w) || !isFinNum(gCopy.h)) {
      gCopy.x = 0;
      gCopy.y = 0;
      gCopy.w = round1(Math.max(80, isFinNum(gCopy.minW) ? gCopy.minW : 80));
      gCopy.h = round1(Math.max(44, isFinNum(gCopy.minH) ? gCopy.minH : 44));
    }

    const gw = round1(gCopy.w);
    const gh = round1(gCopy.h);
    shiftDiagram(wrapEls, -gCopy.x, -gCopy.y, { includePoints: true });
    gCopy.x = 0;
    gCopy.y = 0;
    gCopy.w = gw;
    gCopy.h = gh;

    const outsideMargins = computeOutsideMargins(gCopy, baseFontSize);
    const proxy = {
      id: g.id,
      type: 'node',
      shape: 'box',
      w: gw,
      h: gh,
      _isSubdiagramProxy: true,
      ...(outsideMargins ? { _outsideLabelMargins: outsideMargins } : {}),
      ...(authoredPos.hasX ? { x: authoredPos.x } : {}),
      ...(authoredPos.hasY ? { y: authoredPos.y } : {}),
      ...(g.kind != null ? { kind: g.kind } : {}),
      ...(g.row != null ? { row: g.row } : {}),
      ...(g.col != null ? { col: g.col } : {}),
      ...(g.rowSpan != null ? { rowSpan: g.rowSpan } : {}),
      ...(g.colSpan != null ? { colSpan: g.colSpan } : {}),
      ...(g.order != null ? { order: g.order } : {}),
      ...(g.partition != null ? { partition: g.partition } : {}),
      ...(g.layer != null ? { layer: g.layer } : {}),
      ...(g.layerConstraint != null ? { layerConstraint: g.layerConstraint } : {}),
      ...(g.hidden === true ? { hidden: true } : {}),
    };

    frozenByGroupId.set(g.id, {
      id: g.id,
      gw,
      gh,
      proxy,
      gCopy,
      solvedElements: solvedSub.elements,
    });
  }

  // Partition outer working elements: replace topmost layout groups & descendants with proxies,
  // redirect cross-boundary link endpoints temporarily, and detach outer attached labels whose targets moved.
  const authoredLinkLabelIds = new Set();
  const heldOuterLabels = [];
  const redirectedCrossMeta = new Map();
  const outerElements = [];
  const internalLinkIdSet = new Set();
  for (const rec of frozenByGroupId.values()) {
    for (const se of rec.solvedElements) {
      if (se && se.type === 'link' && se.id) internalLinkIdSet.add(se.id);
    }
  }

  for (const e of elements) {
    if (!e || !e.id) continue;
    if (frozenByGroupId.has(e.id)) {
      outerElements.push(frozenByGroupId.get(e.id).proxy);
      continue;
    }
    if (ownerOfMember.has(e.id) || internalLinkIdSet.has(e.id)) {
      continue;
    }
    if (e.type === 'label' && e.attach && (frozenByGroupId.has(e.attach) || ownerOfMember.has(e.attach))) {
      heldOuterLabels.push(structuredClone(e));
      continue;
    }
    const clone = structuredClone(e);
    if (clone.type === 'link') {
      if (Array.isArray(clone.labelPos) && clone.labelPos.length === 2) {
        authoredLinkLabelIds.add(clone.id);
      }
      const A = clone.from != null ? parseEndpoint(clone.from) : null;
      const B = clone.to != null ? parseEndpoint(clone.to) : null;
      const ownerA = A ? ownerOfMember.get(A.id) : null;
      const ownerB = B ? ownerOfMember.get(B.id) : null;
      if (ownerA || ownerB) {
        redirectedCrossMeta.set(clone.id, {
          origFrom: clone.from,
          origTo: clone.to,
        });
        if (ownerA) clone.from = formatEndpointWithId(A, clone.from, ownerA);
        if (ownerB) clone.to = formatEndpointWithId(B, clone.to, ownerB);
      }
    }
    outerElements.push(clone);
  }

  const outerWorkingDiag = {
    ...structuredClone(scopeDiag),
    elements: outerElements,
  };
  const outerResult = await runEngine(outerWorkingDiag, scopeCtx);

  // Top-down unfreeze: place each solved subdiagram at its laid-out proxy origin
  const outerById = new Map();
  for (const oe of outerResult.elements) {
    if (oe && oe.id) {
      stripInternalProxyProps(oe);
      outerById.set(oe.id, oe);
    }
  }

  const finalElementMap = new Map();
  for (const oe of outerResult.elements) {
    if (!oe || !oe.id) continue;
    if (!frozenByGroupId.has(oe.id)) {
      finalElementMap.set(oe.id, oe);
    }
  }

  for (const [gid, rec] of frozenByGroupId.entries()) {
    const proxyRes = outerById.get(gid);
    const px = proxyRes && isFinNum(proxyRes.x) ? proxyRes.x : 0;
    const py = proxyRes && isFinNum(proxyRes.y) ? proxyRes.y : 0;
    const subAndGroup = [rec.gCopy, ...rec.solvedElements];
    shiftDiagram(subAndGroup, px, py, { includePoints: true });
    rec.solvedElements.forEach(stripInternalProxyProps);
    finalElementMap.set(gid, rec.gCopy);
    for (const se of rec.solvedElements) {
      if (se && se.id) finalElementMap.set(se.id, se);
    }
  }

  for (const hl of heldOuterLabels) {
    finalElementMap.set(hl.id, hl);
  }

  // Reconstruct final elements array in original scope order (appending any engine-synthesized items if present)
  const rebuiltElements = [];
  const placedIds = new Set();
  for (const orig of elements) {
    if (orig && orig.id && finalElementMap.has(orig.id) && !placedIds.has(orig.id)) {
      rebuiltElements.push(finalElementMap.get(orig.id));
      placedIds.add(orig.id);
    }
  }
  for (const [eid, el] of finalElementMap.entries()) {
    if (!placedIds.has(eid)) {
      rebuiltElements.push(el);
      placedIds.add(eid);
    }
  }

  const out = {
    ...outerResult,
    elements: rebuiltElements,
  };
  const finalById = new Map();
  for (const e of out.elements) {
    if (e && e.id) {
      stripInternalProxyProps(e);
      finalById.set(e.id, e);
    }
  }

  // Restore original endpoints on cross-boundary links and re-route them cleanly against real internal geometry
  if (redirectedCrossMeta.size > 0) {
    const outerEngine = getLayoutMode(scopeDiag);
    const existingWireSegs = [];
    for (const e of out.elements) {
      if (!e || e.type !== 'link' || redirectedCrossMeta.has(e.id)) continue;
      if (e.style !== 'guide' && Array.isArray(e.route) && e.route.length >= 2) {
        const sId = e.from ? parseEndpoint(e.from).id : null;
        const tId = e.to ? parseEndpoint(e.to).id : null;
        pushRouteToPlacedWires(e.route, e.id, sId, tId, existingWireSegs);
      }
    }
    for (const seg of collectGroupFrameWireSegs(out.elements)) {
      existingWireSegs.push(seg);
    }

    const nodeObstacles = out.elements
      .filter(e => e && e.type === 'node' && isFinNum(e.x) && isFinNum(e.y) && isFinNum(e.w) && isFinNum(e.h))
      .map(e => ({ id: e.id, x: e.x, y: e.y, w: e.w, h: e.h }));

    const pendingOrthoCrossLinks = [];
    const reroutedCrossLinks = [];
    for (const [lid, meta] of redirectedCrossMeta.entries()) {
      const lk = finalById.get(lid);
      if (!lk) continue;
      lk.from = meta.origFrom;
      lk.to = meta.origTo;
      if (!authoredLinkLabelIds.has(lid)) delete lk.labelPos;
      delete lk.path;

      const authoredRoute = Array.isArray(scopeDiag.elements.find(se => se && se.id === lid)?.route);
      if (authoredRoute && Array.isArray(lk.route) && lk.route.length >= 2) continue;

      if (lk.routing === 'straight') {
        const r = resolveStraightLinkRoute(lk, finalById);
        if (r) {
          lk.route = r;
          reroutedCrossLinks.push(lk);
          if (lk.style !== 'guide') {
            pushRouteToPlacedWires(r, lk.id, parseEndpoint(lk.from).id, parseEndpoint(lk.to).id, existingWireSegs);
          }
        }
      } else if (
        (Array.isArray(lk.points) && lk.points.length > 0) ||
        outerEngine === 'faithful' ||
        outerEngine === 'manual'
      ) {
        delete lk.route;
        const r = resolveLinkGeometry(lk, finalById, baseFontSize);
        if (r) {
          lk.route = r;
          reroutedCrossLinks.push(lk);
          if (lk.style !== 'guide') {
            pushRouteToPlacedWires(r, lk.id, parseEndpoint(lk.from).id, parseEndpoint(lk.to).id, existingWireSegs);
          }
        }
      } else {
        delete lk.route;
        pendingOrthoCrossLinks.push({
          el: lk,
          src: parseEndpoint(lk.from).id,
          tgt: parseEndpoint(lk.to).id,
        });
      }
    }

    if (pendingOrthoCrossLinks.length > 0) {
      const resMap = routeUnconstrainedLinks(pendingOrthoCrossLinks, finalById, nodeObstacles, baseFontSize, {
        initialWireSegs: existingWireSegs,
      });
      for (const { el: lk } of pendingOrthoCrossLinks) {
        const res = resMap.get(lk.id);
        if (res && Array.isArray(res.route) && res.route.length >= 2) {
          lk.route = res.route;
          if (res.labelPos && !Array.isArray(lk.labelPos)) lk.labelPos = res.labelPos;
          reroutedCrossLinks.push(lk);
        }
      }
    }

    const needCrossLabelFix = reroutedCrossLinks.some(
      lk => lk.label != null && String(lk.label).trim() !== '' && !Array.isArray(lk.labelPos)
    );
    if (needCrossLabelFix) {
      const crossLabelDims = new Map();
      for (const e of out.elements) {
        if (e && e.type === 'link' && e.label != null && String(e.label).trim() !== '') {
          crossLabelDims.set(e.id, estimateEdgeLabelSize(e, baseFontSize));
        }
      }
      const fixedObs = collectFixedObstacles(out.elements, baseFontSize, { includeLabels: true });
      repairAndPlaceEdgeLabels(out, {
        edgeLabelDims: crossLabelDims,
        fixedObstacles: fixedObs,
        baseFontSize,
      });
    }
  }

  // Place held outer attached labels now that subdiagrams and cross-links occupy their final positions
  if (heldOuterLabels.length > 0) {
    const fixedObs = collectFixedObstacles(out.elements, baseFontSize, { includeLabels: true });
    for (const e of out.elements) {
      if (e && e.type === 'link' && e.label && Array.isArray(e.labelPos) && e.labelPos.length === 2) {
        const dims = estimateEdgeLabelSize(e, baseFontSize);
        fixedObs.push({
          x: e.labelPos[0] - dims.w / 2,
          y: e.labelPos[1] - dims.h / 2,
          w: dims.w,
          h: dims.h,
        });
      }
    }
    placeAttachedLabels(out, finalById, baseFontSize, fixedObs);
  }

  const origHasCanvas = Boolean(scopeDiag.canvas && isFinNum(scopeDiag.canvas.w) && isFinNum(scopeDiag.canvas.h));
  const outerEngineName = getLayoutMode(scopeDiag);
  const outerCanvasPad = isFinNum(outerLayoutObj.pad) && outerLayoutObj.pad >= 0
    ? outerLayoutObj.pad
    : (outerEngineName === 'grid' || outerEngineName === 'sequence' ? 32 : 28);
  if (isRoot && (!origHasCanvas || AUTO_LAYOUT_ENGINES.has(outerEngineName))) {
    normalizeDiagramCanvas(out, baseFontSize, outerCanvasPad);
  }

  return out;
}

export async function layoutWithSubdiagrams(d, ctx, runEngine) {
  return await solveScope(d, ctx, runEngine, true);
}

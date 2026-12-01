// Pure ELK graph/port/coordinate adapters and route endpoint shape snapping.
// ZERO node:* imports, ZERO elkjs imports, ZERO DOM globals.
import { clamp, isFinNum, round1 } from '../core/model.mjs';
import { estimateBoldWidth } from '../core/text.mjs';
import {
  muxPoints,
  pointOnBoxBorder,
  shapePortPoint,
} from '../core/geometry.mjs';
import { dedupeRoute } from './bounds.mjs';

export const SIDE_TO_ELK = {
  top: 'NORTH',
  bottom: 'SOUTH',
  left: 'WEST',
  right: 'EAST',
};

export function defaultOutSide(dir) {
  if (dir === 'RIGHT') return 'right';
  if (dir === 'UP') return 'top';
  if (dir === 'LEFT') return 'left';
  return 'bottom';
}

export function defaultInSide(dir) {
  if (dir === 'RIGHT') return 'left';
  if (dir === 'UP') return 'bottom';
  if (dir === 'LEFT') return 'right';
  return 'top';
}

export function mapGroupLabelPlacement(labelPos) {
  const p = labelPos || 'top-left';
  if (/-outside$/.test(p)) {
    const v = /bottom/.test(p) ? 'V_BOTTOM' : 'V_TOP';
    const h = /left/.test(p) ? 'H_LEFT' : /right/.test(p) ? 'H_RIGHT' : 'H_CENTER';
    return `[${h}, ${v}, OUTSIDE]`;
  }
  const v = /bottom/.test(p) ? 'V_BOTTOM' : 'V_TOP';
  return `[H_CENTER, ${v}, INSIDE]`;
}

export function resolveRawGroupBasePad(e, defaultPad) {
  const base = e.border === 'none' && e.pad == null ? 0 : defaultPad;
  const raw = e.pad;
  if (isFinNum(raw)) {
    return { top: raw, right: raw, bottom: raw, left: raw };
  }
  if (raw && typeof raw === 'object') {
    return {
      top: isFinNum(raw.top) ? raw.top : base,
      right: isFinNum(raw.right) ? raw.right : base,
      bottom: isFinNum(raw.bottom) ? raw.bottom : base,
      left: isFinNum(raw.left) ? raw.left : base,
    };
  }
  return { top: base, right: base, bottom: base, left: base };
}

export function measureGroupLabelDims(e, baseFontSize) {
  const gSize = isFinNum(e.size) && e.size > 0 ? e.size : baseFontSize * 0.95;
  const lines = String(e.label).split('\n');
  const maxW = Math.max(...lines.map(l => estimateBoldWidth(l, gSize)));
  const h = lines.length * gSize * 1.25 + 4;
  return { w: Math.ceil(maxW + 12), h: Math.ceil(h) };
}

/**
 * Snap an orthogonal route's start or end point onto the exact perimeter of non-rectangular shapes
 * (`diamond`, `circle`, `pill`, `xor`, `dot`, `hexagon`, `mux`) while keeping the terminal segment
 * strictly horizontal or vertical.
 */
export function snapRouteEndpointsToShapes(route, srcEl, tgtEl) {
  if (!Array.isArray(route) || route.length < 2) return route;
  const pts = route.map(p => [p[0], p[1]]);

  const snapOne = (isStart, el) => {
    if (!el || (el.type && el.type !== 'node')) return;
    const sh = el.shape || 'box';
    if (sh === 'box' || sh === 'round' || sh === 'chip' || sh === 'tag' || sh === 'cylinder' || sh === 'brace') {
      return;
    }
    if (!isFinNum(el.x) || !isFinNum(el.y) || !isFinNum(el.w) || !isFinNum(el.h)) return;
    const box = { x: el.x, y: el.y, w: el.w, h: el.h };
    const endIdx = isStart ? 0 : pts.length - 1;
    const adjIdx = isStart ? 1 : pts.length - 2;
    const p = pts[endIdx];
    const q = pts[adjIdx];
    const dx = q[0] - p[0];
    const dy = q[1] - p[1];
    const cx = box.x + box.w / 2;
    const cy = box.y + box.h / 2;
    const opts = el.orient ? { orient: el.orient } : {};

    const onLeft = Math.abs(p[0] - box.x) <= 2.5 && p[1] > box.y + 2 && p[1] < box.y + box.h - 2;
    const onRight = Math.abs(p[0] - (box.x + box.w)) <= 2.5 && p[1] > box.y + 2 && p[1] < box.y + box.h - 2;
    const onTop = Math.abs(p[1] - box.y) <= 2.5 && p[0] > box.x + 2 && p[0] < box.x + box.w - 2;
    const onBottom = Math.abs(p[1] - (box.y + box.h)) <= 2.5 && p[0] > box.x + 2 && p[0] < box.x + box.w - 2;

    const useHorizSide = onLeft || onRight || (!onTop && !onBottom && Math.abs(dx) >= Math.abs(dy));

    if (useHorizSide) {
      const y = clamp(p[1], box.y + box.h * 0.08, box.y + box.h * 0.92);
      const side = onRight ? 'right' : onLeft ? 'left' : ((q[0] > cx || (q[0] === cx && p[0] >= cx)) ? 'right' : 'left');
      let sp;
      if (sh === 'mux') {
        const v = muxPoints(box, opts);
        const [a, b] = side === 'right' ? [v[1], v[2]] : [v[0], v[3]];
        const minY = Math.min(a[1], b[1]);
        const maxY = Math.max(a[1], b[1]);
        const yc = clamp(y, minY + 1, maxY - 1);
        const u = Math.abs(b[1] - a[1]) > 1e-6 ? (yc - a[1]) / (b[1] - a[1]) : 0.5;
        const xc = a[0] + (b[0] - a[0]) * clamp(u, 0, 1);
        sp = [round1(xc), round1(yc)];
      } else {
        const t = clamp((y - box.y) / (box.h || 1), 0.08, 0.92);
        const raw = shapePortPoint(box, side, t, sh, opts);
        sp = [round1(raw[0]), round1(raw[1])];
      }

      if (Math.abs(dx) < 2 && Math.abs(dy) > 2) {
        const outShift = isStart ? 10 : 8;
        const clearX = round1(side === 'right' ? Math.max(p[0], box.x + box.w) + outShift : Math.min(p[0], box.x) - outShift);
        pts[endIdx] = sp;
        pts[adjIdx] = [clearX, q[1]];
        if (isStart) pts.splice(1, 0, [clearX, sp[1]]);
        else pts.splice(pts.length - 1, 0, [clearX, sp[1]]);
      } else {
        pts[endIdx] = sp;
        if (Math.abs(sp[1] - p[1]) > 0.2) pts[adjIdx] = [pts[adjIdx][0], sp[1]];
      }
    } else {
      const x = clamp(p[0], box.x + box.w * 0.08, box.x + box.w * 0.92);
      const side = onBottom ? 'bottom' : onTop ? 'top' : ((q[1] > cy || (q[1] === cy && p[1] >= cy)) ? 'bottom' : 'top');
      let sp;
      if (sh === 'mux') {
        const v = muxPoints(box, opts);
        const [a, b] = side === 'bottom' ? [v[3], v[2]] : [v[0], v[1]];
        const minX = Math.min(a[0], b[0]);
        const maxX = Math.max(a[0], b[0]);
        const xc = clamp(x, minX + 1, maxX - 1);
        const u = Math.abs(b[0] - a[0]) > 1e-6 ? (xc - a[0]) / (b[0] - a[0]) : 0.5;
        const yc = a[1] + (b[1] - a[1]) * clamp(u, 0, 1);
        sp = [round1(xc), round1(yc)];
      } else {
        const t = clamp((x - box.x) / (box.w || 1), 0.08, 0.92);
        const raw = shapePortPoint(box, side, t, sh, opts);
        sp = [round1(raw[0]), round1(raw[1])];
      }

      if (Math.abs(dy) < 2 && Math.abs(dx) > 2) {
        const outShift = isStart ? 10 : 8;
        const clearY = round1(side === 'bottom' ? Math.max(p[1], box.y + box.h) + outShift : Math.min(p[1], box.y) - outShift);
        pts[endIdx] = sp;
        pts[adjIdx] = [q[0], clearY];
        if (isStart) pts.splice(1, 0, [sp[0], clearY]);
        else pts.splice(pts.length - 1, 0, [sp[0], clearY]);
      } else {
        pts[endIdx] = sp;
        if (Math.abs(sp[0] - p[0]) > 0.2) pts[adjIdx] = [sp[0], pts[adjIdx][1]];
      }
    }
  };

  snapOne(true, srcEl);
  snapOne(false, tgtEl);
  return dedupeRoute(pts);
}

/**
 * Identify ELK-routed edges whose route was truncated mid-air (a known elkjs issue
 * on long-span edges crossing wrap cuts under `wrapping: "MULTI_EDGE"`).
 */
export function findBrokenElkLinks(elkLinks, byId) {
  const broken = [];
  for (const item of elkLinks) {
    if (item.src === item.tgt) continue;
    const e = item.el;
    const sb = byId.get(item.src);
    const tb = byId.get(item.tgt);
    const isBroken =
      !Array.isArray(e.route) ||
      e.route.length < 2 ||
      !pointOnBoxBorder(e.route[0], sb, 3.5) ||
      !pointOnBoxBorder(e.route[e.route.length - 1], tb, 3.5);
    if (isBroken) broken.push(item);
  }
  return broken;
}

/**
 * Configure 3-tier ELK port granularity (`FREE`, `FIXED_SIDE + DISTRIBUTED`, or `FIXED_POS`)
 * across `elkNodeMap` and return `Map<"<linkId>:<role>", portId>`.
 */
export function assignElkEntityPorts({
  elkLinks,
  elkNodeMap,
  byId,
  inputOrder,
  parentOf,
  inferredGroupPartition,
  effectiveDirection,
  isCompoundGroup,
}) {
  const pairLinkCounts = new Map();
  for (const lk of elkLinks) {
    if (lk.src === lk.tgt) continue;
    const pk = lk.src < lk.tgt ? `${lk.src}|${lk.tgt}` : `${lk.tgt}|${lk.src}`;
    pairLinkCounts.set(pk, (pairLinkCounts.get(pk) || 0) + 1);
  }

  const portSpecsByEntity = new Map();
  const recordEndSpec = (entityId, linkObj, role, spec, peerId) => {
    if (!elkNodeMap.has(entityId)) return;
    if (!portSpecsByEntity.has(entityId)) {
      portSpecsByEntity.set(entityId, { hasSide: false, hasFrac: false, hasMultiPair: false, list: [] });
    }
    const rec = portSpecsByEntity.get(entityId);
    const validSide = spec.side && SIDE_TO_ELK[spec.side] ? spec.side : null;
    const validFrac = isFinNum(spec.at) && !isCompoundGroup(entityId);
    const pk = entityId < peerId ? `${entityId}|${peerId}` : `${peerId}|${entityId}`;
    const isMultiPair = entityId !== peerId && !isCompoundGroup(entityId) && (pairLinkCounts.get(pk) || 0) >= 2;
    if (validSide) rec.hasSide = true;
    if (validFrac) rec.hasFrac = true;
    if (isMultiPair) rec.hasMultiPair = true;
    rec.list.push({
      linkId: linkObj.id,
      constraintFalse: linkObj.constraint === false,
      isMultiPair,
      role,
      rawSide: validSide,
      rawAt: validFrac ? clamp(spec.at, 0.08, 0.92) : null,
      peerId,
      peerOrder: isFinNum(byId.get(peerId)?.order)
        ? byId.get(peerId).order
        : (inputOrder.get(peerId) ?? 0),
      linkOrder: inputOrder.get(linkObj.id) ?? 0,
    });
  };

  for (const lk of elkLinks) {
    recordEndSpec(lk.src, lk.el, 'src', lk.fSpec, lk.tgt);
    recordEndSpec(lk.tgt, lk.el, 'tgt', lk.tSpec, lk.src);
  }

  const inferFallbackSide = (entityId, en) => {
    if (en.rawSide) return en.rawSide;
    if (entityId === en.peerId) return 'right';
    const containerDir = effectiveDirection(parentOf.get(entityId) || 'root');
    const ownEl = byId.get(entityId);
    const peerEl = byId.get(en.peerId);
    const ownOrd = isFinNum(ownEl?.order) ? ownEl.order : (inputOrder.get(entityId) ?? 0);
    const prOrd = isFinNum(peerEl?.order) ? peerEl.order : (inputOrder.get(en.peerId) ?? 0);
    if (en.isMultiPair && ownOrd !== prOrd) {
      return ownOrd < prOrd ? defaultOutSide(containerDir) : defaultInSide(containerDir);
    }
    const ownPart = Number.isInteger(ownEl?.partition) ? ownEl.partition : inferredGroupPartition.get(entityId);
    const peerPart = Number.isInteger(peerEl?.partition) ? peerEl.partition : inferredGroupPartition.get(en.peerId);
    if (en.constraintFalse && Number.isInteger(ownPart) && ownPart === peerPart) {
      if (containerDir === 'DOWN' || containerDir === 'UP') {
        return ownOrd <= prOrd ? 'right' : 'left';
      }
      return ownOrd <= prOrd ? 'bottom' : 'top';
    }
    return en.role === 'src' ? defaultOutSide(containerDir) : defaultInSide(containerDir);
  };

  const portIdForLinkEnd = new Map();
  for (const [entityId, rec] of portSpecsByEntity.entries()) {
    if (!rec.hasSide && !rec.hasFrac && !rec.hasMultiPair) continue;

    const elkNode = elkNodeMap.get(entityId);
    const modelEl = byId.get(entityId);
    if (!elkNode || !modelEl) continue;

    elkNode.ports = [];
    let portSeq = 0;

    if (!rec.hasFrac || isCompoundGroup(entityId)) {
      elkNode.layoutOptions['elk.portConstraints'] = 'FIXED_SIDE';
      elkNode.layoutOptions['elk.portAlignment.default'] = 'DISTRIBUTED';
      for (const en of rec.list) {
        const side = inferFallbackSide(entityId, en);
        const pid = `${entityId}__p${portSeq++}`;
        elkNode.ports.push({
          id: pid,
          width: 0,
          height: 0,
          layoutOptions: {
            'elk.port.side': SIDE_TO_ELK[side],
          },
        });
        portIdForLinkEnd.set(`${en.linkId}:${en.role}`, pid);
      }
    } else {
      elkNode.layoutOptions['elk.portConstraints'] = 'FIXED_POS';
      const nw = elkNode.width || 80;
      const nh = elkNode.height || 40;
      const bySide = new Map();
      for (const en of rec.list) {
        const side = inferFallbackSide(entityId, en);
        if (!bySide.has(side)) bySide.set(side, []);
        bySide.get(side).push({ ...en, side });
      }

      for (const [side, sideList] of bySide.entries()) {
        const explicitFracs = sideList.filter(x => x.rawAt != null).map(x => x.rawAt);
        const unspec = sideList.filter(x => x.rawAt == null);
        if (unspec.length > 0) {
          unspec.sort((a, b) => (a.peerOrder !== b.peerOrder ? a.peerOrder - b.peerOrder : a.linkOrder - b.linkOrder));
          const spanLen = (side === 'top' || side === 'bottom') ? nw : nh;
          const minDF = clamp(14 / Math.max(40, spanLen), 0.08, 0.28);
          const taken = [...explicitFracs];
          const m = unspec.length;
          unspec.forEach((u, idx) => {
            let cand = m === 1 ? 0.5 : (0.20 + (0.60 * idx) / (m - 1));
            if (taken.some(tf => Math.abs(tf - cand) < minDF)) {
              for (const probe of [0.5, 0.34, 0.66, 0.22, 0.78, 0.14, 0.86]) {
                if (!taken.some(tf => Math.abs(tf - probe) < minDF * 0.85)) {
                  cand = probe;
                  break;
                }
              }
            }
            u.resolvedAt = cand;
            taken.push(cand);
          });
        }

        for (const item of sideList) {
          if (item.resolvedAt == null) item.resolvedAt = item.rawAt ?? 0.5;
        }
        sideList.sort((a, b) => (
          Math.abs(a.resolvedAt - b.resolvedAt) > 1e-4
            ? a.resolvedAt - b.resolvedAt
            : a.linkOrder - b.linkOrder
        ));

        const k = sideList.length;
        sideList.forEach((en, idx) => {
          const sp = shapePortPoint(
            { x: 0, y: 0, w: nw, h: nh },
            side,
            en.resolvedAt,
            modelEl.shape || 'box',
            { clamp: true, ...(modelEl.orient ? { orient: modelEl.orient } : {}) }
          );
          const cwIdx = (side === 'bottom' || side === 'left') ? (k - 1 - idx) : idx;
          const pid = `${entityId}__p${portSeq++}`;
          const portObj = {
            id: pid,
            width: 0,
            height: 0,
            layoutOptions: {
              'elk.port.side': SIDE_TO_ELK[side],
              'elk.port.index': String(cwIdx),
            },
          };
          if (side === 'top') { portObj.x = round1(sp[0]); portObj.y = 0; }
          else if (side === 'bottom') { portObj.x = round1(sp[0]); portObj.y = nh; }
          else if (side === 'left') { portObj.x = 0; portObj.y = round1(sp[1]); }
          else if (side === 'right') { portObj.x = nw; portObj.y = round1(sp[1]); }
          elkNode.ports.push(portObj);
          portIdForLinkEnd.set(`${en.linkId}:${en.role}`, pid);
        });
      }
    }
  }
  return portIdForLinkEnd;
}

/**
 * Flatten a laid-out ELK compound graph into global `{ x, y, w, h }` boxes and edge routes/labels.
 */
export function extractLaidOutElkGeometry(laid, edgeLabelDims) {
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
      const lbl = edge.labels && edge.labels[0];
      if (lbl && isFinNum(lbl.x) && isFinNum(lbl.y)) {
        const dims = edgeLabelDims.get(edge.id) || { w: lbl.width || 0, h: lbl.height || 0 };
        const lw = isFinNum(lbl.width) ? lbl.width : dims.w;
        const lh = isFinNum(lbl.height) ? lbl.height : dims.h;
        const lx = origin.x + lbl.x;
        const ly = origin.y + lbl.y;
        labelPos = [round1(lx + lw / 2), round1(ly + lh / 2)];
      }
      laidEdges.set(edge.id, { route, labelPos });
    }
    for (const ch of container.children || []) {
      collectEdges(ch);
    }
  }
  collectEdges(laid);

  return { globalBox, laidEdges };
}

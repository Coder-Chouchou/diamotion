// Deterministic protocol handshake / transaction sequence diagram layout engine
// (`layout: "sequence"` or `layout: { engine: "sequence", actorGap?, stepGap?, pad?, groupPad? }`).
// Places participant Actors across top row, synthesizes vertical dashed lifelines, and arranges
// horizontal request/response arrows, multi-actor span arrows, self-call loops, and side braces by time slot.
// ZERO node:* imports, ZERO elkjs, ZERO DOM globals.
import { arr, isFinNum, round1, parseEndpoint } from '../../core/model.mjs';
import { estimateFreeLabelBox } from '../../core/text.mjs';
import {
  dedupeRoute,
  estimateNodeSize,
  estimateEdgeLabelSize,
  resolveGroupPadding,
  resolveGroupBoxes,
  collectFixedObstacles,
  placeAttachedLabels,
  normalizeDiagramCanvas,
} from '../shared.mjs';
import {
  partitionPrimaryAndOverlayGroups,
  resolveOverlayGroupsAndContours,
  deconflictPrimaryGroupBorders,
} from '../contours.mjs';

export function layoutSequence(out, _ctx = {}) {
  if (!Array.isArray(out.elements)) return out;

  const cfg = typeof out.layout === 'object' && out.layout !== null ? out.layout : {};
  const baseActorGap = isFinNum(cfg.actorGap) && cfg.actorGap >= 0
    ? cfg.actorGap
    : (isFinNum(cfg.colGap) && cfg.colGap >= 0 ? cfg.colGap : 72);
  const baseStepGap = isFinNum(cfg.stepGap) && cfg.stepGap >= 0
    ? cfg.stepGap
    : (isFinNum(cfg.rowGap) && cfg.rowGap >= 0 ? cfg.rowGap : 58);
  const canvasPad = isFinNum(cfg.pad) && cfg.pad >= 0 ? cfg.pad : 24;
  const defaultGroupPad = isFinNum(cfg.groupPad) && cfg.groupPad >= 0 ? cfg.groupPad : 20;

  const baseFontSize = isFinNum(out.fontSize) && out.fontSize > 0 ? out.fontSize : 16;
  out.fontSize = baseFontSize;

  const byId = new Map();
  const inputOrder = new Map();
  out.elements.forEach((e, idx) => {
    if (!e || typeof e !== 'object') return;
    if (!e.type) e.type = 'node';
    if (e.id) {
      byId.set(e.id, e);
      inputOrder.set(e.id, idx);
    }
  });

  // Collect links ridden by tokens so we reserve clean vertical separation between token pills and message labels
  const tokenLinkIds = new Set();
  for (const sc of arr(out.scenes)) {
    for (const st of arr(sc && sc.steps)) {
      for (const tk of arr(st && st.tokens)) {
        for (const lid of arr(tk && (tk.via || tk.on))) {
          if (typeof lid === 'string') tokenLinkIds.add(lid);
        }
      }
    }
  }

  // Separate top-row participant Actors from side annotation braces (`shape === 'brace'` with `row`)
  const actors = [];
  const sideBraces = [];
  for (const e of out.elements) {
    if (!e || e.type !== 'node') continue;
    if (e.shape === 'brace' && Number.isInteger(e.row)) {
      sideBraces.push(e);
    } else {
      actors.push(e);
    }
  }

  actors.sort((a, b) => {
    const ca = Number.isInteger(a.col) ? a.col : Infinity;
    const cb = Number.isInteger(b.col) ? b.col : Infinity;
    if (ca !== cb) return ca - cb;
    const oa = isFinNum(a.order) ? a.order : Infinity;
    const ob = isFinNum(b.order) ? b.order : Infinity;
    if (oa !== ob) return oa - ob;
    return (inputOrder.get(a.id) ?? 0) - (inputOrder.get(b.id) ?? 0);
  });

  const actorIndex = new Map();
  const actorSizes = actors.map((a, idx) => {
    actorIndex.set(a.id, idx);
    return estimateNodeSize(a, baseFontSize);
  });
  const maxActorH = actorSizes.length ? Math.max(...actorSizes.map(s => s.h), 44) : 44;

  // Identify message links between Actors vs pre-authored static route links
  const msgLinks = [];
  for (const e of out.elements) {
    if (!e || e.type !== 'link') continue;
    if (Array.isArray(e.route) && e.route.length >= 2 && (!e.from || !e.to)) continue;
    if (!e.from || !e.to) continue;
    const fSpec = parseEndpoint(e.from);
    const tSpec = parseEndpoint(e.to);
    if (!actorIndex.has(fSpec.id) || !actorIndex.has(tSpec.id)) continue;
    msgLinks.push({
      el: e,
      fSpec,
      tSpec,
      ia: actorIndex.get(fSpec.id),
      ib: actorIndex.get(tSpec.id),
      dims: e.label != null && String(e.label).trim() !== ''
        ? estimateEdgeLabelSize(e, baseFontSize)
        : null,
    });
  }

  // Assign vertical time slots to messages (respecting explicit integer `row`, allowing concurrent
  // non-overlapping dual-broadcasts on the same row and mutually exclusive multi-scene branch sharing)
  const allSteps = [];
  for (const sc of arr(out.scenes)) {
    for (const st of arr(sc && sc.steps)) {
      if (st && typeof st === 'object') allSteps.push(st);
    }
  }
  const areLinksCoVisible = (lA, lB) => {
    if (!allSteps.length) return !(lA.hidden || lB.hidden);
    for (const st of allSteps) {
      const showSet = new Set(arr(st.show));
      const hideSet = new Set(arr(st.hide));
      const visA = lA.hidden ? showSet.has(lA.id) : !hideSet.has(lA.id);
      const visB = lB.hidden ? showSet.has(lB.id) : !hideSet.has(lB.id);
      if (visA && visB) return true;
    }
    return false;
  };

  let autoSlot = 0;
  const slotSpans = new Map(); // slotIdx -> Array<{ lo, hi, el }>
  for (const m of msgLinks) {
    let lo;
    let hi;
    if (m.ia === m.ib) {
      const goLeft = m.fSpec.side === 'left' || m.tSpec.side === 'left';
      lo = goLeft ? m.ia - 0.45 : m.ia;
      hi = goLeft ? m.ia : m.ia + 0.45;
    } else {
      lo = Math.min(m.ia, m.ib);
      hi = Math.max(m.ia, m.ib);
    }
    let s = Number.isInteger(m.el.row) && m.el.row >= 0 ? m.el.row : autoSlot;
    while (true) {
      const existing = slotSpans.get(s) || [];
      const overlaps = existing.some(ex => (
        areLinksCoVisible(m.el, ex.el) &&
        Math.min(hi, ex.hi) > Math.max(lo, ex.lo) + 1e-6
      ));
      if (!overlaps) break;
      s++;
    }
    m.slot = s;
    if (!slotSpans.has(s)) slotSpans.set(s, []);
    slotSpans.get(s).push({ lo, hi, el: m.el });
    if (!m.el.hidden) {
      autoSlot = Math.max(autoSlot, s + 1);
    }
  }

  // Compute Actor horizontal centers `actorCx[i]` so adjacent boxes, actor groups, message labels,
  // and self-call loops all fit without overlap.
  const nActors = actors.length;
  const centerDiff = new Array(Math.max(0, nActors - 1)).fill(0);
  for (let i = 0; i < nActors - 1; i++) {
    centerDiff[i] = actorSizes[i].w / 2 + actorSizes[i + 1].w / 2 + baseActorGap;
  }

  // Inflate gaps for groups wrapping subsets of Actors
  const isSeqEntity = e => {
    const t = e.type || 'node';
    return t === 'node' || t === 'group' || t === 'link' || (t === 'label' && !e.attach);
  };
  const {
    primarySet,
    overlayGroups,
    allMembersOf,
  } = partitionPrimaryAndOverlayGroups(out.elements, byId, { isEntity: isSeqEntity });

  if (nActors > 1) {
    const rightPads = Array.from({ length: nActors }, () => []);
    const leftPads = Array.from({ length: nActors }, () => []);
    for (const g of out.elements) {
      if (!g || g.type !== 'group' || !Array.isArray(g.contains) || !g.contains.length) continue;
      const members = allMembersOf.get(g.id) || new Set();
      let iMin = Infinity;
      let iMax = -Infinity;
      for (const mid of members) {
        if (actorIndex.has(mid)) {
          const idx = actorIndex.get(mid);
          iMin = Math.min(iMin, idx);
          iMax = Math.max(iMax, idx);
        }
      }
      if (!Number.isFinite(iMin)) continue;
      const pInfo = resolveGroupPadding(g, defaultGroupPad, baseFontSize, 'top-left');
      leftPads[iMin].push(pInfo.left);
      rightPads[iMax].push(pInfo.right);
    }
    for (let i = 0; i < nActors - 1; i++) {
      if (!rightPads[i].length && !leftPads[i + 1].length) continue;
      const rNeed = rightPads[i].length ? Math.max(...rightPads[i]) + (rightPads[i].length - 1) * 8 : 0;
      const lNeed = leftPads[i + 1].length ? Math.max(...leftPads[i + 1]) + (leftPads[i + 1].length - 1) * 8 : 0;
      const minGap = rNeed + lNeed + 18;
      centerDiff[i] = Math.max(centerDiff[i], actorSizes[i].w / 2 + actorSizes[i + 1].w / 2 + minGap);
    }
  }

  // Ensure adjacent & multi-span message labels and self-call loops fit comfortably
  const selfLoopW = Math.max(42, Math.min(62, Math.round(baseActorGap * 0.62)));
  for (const m of msgLinks) {
    if (m.ia === m.ib) {
      if (m.ia < nActors - 1 && m.fSpec.side !== 'left' && m.tSpec.side !== 'left') {
        const lblW = m.dims ? m.dims.w : 0;
        centerDiff[m.ia] = Math.max(centerDiff[m.ia], selfLoopW + lblW + 34);
      }
      continue;
    }
    const lo = Math.min(m.ia, m.ib);
    const hi = Math.max(m.ia, m.ib);
    const hasTok = tokenLinkIds.has(m.el.id);
    const needSpan = (m.dims ? m.dims.w : 40) + (hasTok ? 68 : 42);
    let curSpan = 0;
    for (let k = lo; k < hi; k++) curSpan += centerDiff[k];
    if (needSpan > curSpan) {
      const addEach = (needSpan - curSpan) / (hi - lo);
      for (let k = lo; k < hi; k++) centerDiff[k] += addEach;
    }
  }

  const actorCx = new Array(nActors).fill(0);
  if (nActors > 0) {
    actorCx[0] = round1(actorSizes[0].w / 2);
    for (let i = 1; i < nActors; i++) {
      actorCx[i] = round1(actorCx[i - 1] + centerDiff[i - 1]);
    }
  }

  // Position top-row Actor nodes
  for (let i = 0; i < nActors; i++) {
    const a = actors[i];
    const sz = actorSizes[i];
    const w = sz.w;
    const h = isFinNum(a.h) && a.h > 0 ? a.h : maxActorH;
    a.w = round1(w);
    a.h = round1(h);
    a.x = round1(actorCx[i] - w / 2);
    a.y = round1((maxActorH - h) / 2);
  }

  // Compute Y coordinate for every time slot
  const maxSlot = msgLinks.length ? Math.max(...msgLinks.map(m => m.slot)) : -1;
  const msgsAtSlot = Array.from({ length: maxSlot + 1 }, () => []);
  for (const m of msgLinks) msgsAtSlot[m.slot].push(m);

  const slotY = new Array(Math.max(0, maxSlot + 1)).fill(0);
  const slotBottomY = new Array(Math.max(0, maxSlot + 1)).fill(0);
  const selfLoopH = Math.max(28, Math.round(baseStepGap * 0.54));

  let curY = maxActorH;
  for (let s = 0; s <= maxSlot; s++) {
    const ms = msgsAtSlot[s];
    let topLabelRoom = 0;
    let hasSelfLoop = false;
    for (const m of ms) {
      if (m.ia === m.ib) {
        hasSelfLoop = true;
      } else if (m.dims) {
        const extraTok = tokenLinkIds.has(m.el.id) ? 14 : 6;
        topLabelRoom = Math.max(topLabelRoom, m.dims.h + extraTok);
      }
    }
    const stepAdvance = s === 0
      ? Math.max(44, Math.round(baseStepGap * 0.85), topLabelRoom + 22)
      : Math.max(baseStepGap, topLabelRoom + 26);
    curY += stepAdvance;
    slotY[s] = round1(curY);
    if (hasSelfLoop) {
      curY += selfLoopH;
    }
    slotBottomY[s] = round1(curY);
  }

  const lifelineBottomY = round1((maxSlot >= 0 ? curY : maxActorH + 40) + 32);

  // Route message arrows and place message labels
  const edgeLabelDims = new Map();
  for (const m of msgLinks) {
    const { el: e, ia, ib, dims, slot } = m;
    const y = slotY[slot];
    if (e.arrow == null && e.style !== 'guide') {
      e.arrow = 'end';
    }
    if (dims) edgeLabelDims.set(e.id, dims);

    if (ia === ib) {
      const x = actorCx[ia];
      const goLeft = m.fSpec.side === 'left' || m.tSpec.side === 'left';
      const xOut = goLeft ? round1(x - selfLoopW) : round1(x + selfLoopW);
      e.route = [
        [round1(x), round1(y)],
        [xOut, round1(y)],
        [xOut, round1(y + selfLoopH)],
        [round1(x), round1(y + selfLoopH)],
      ];
      if (dims && !Array.isArray(e.labelPos)) {
        const lx = goLeft
          ? round1(xOut - dims.w / 2 - 8)
          : round1(xOut + dims.w / 2 + 8);
        e.labelPos = [lx, round1(y + selfLoopH / 2)];
      }
    } else {
      const x0 = actorCx[ia];
      const x1 = actorCx[ib];
      e.route = [[round1(x0), round1(y)], [round1(x1), round1(y)]];
      if (dims && !Array.isArray(e.labelPos)) {
        const mx = (x0 + x1) / 2;
        const hasTok = tokenLinkIds.has(e.id);
        const ly = y - dims.h / 2 - (hasTok ? 13 : 5);
        e.labelPos = [round1(mx), round1(ly)];
        // If message spans >= 2 actor gaps, an intermediate lifeline crosses near `mx`: enable clean knockout pill
        if (Math.abs(ib - ia) > 1 && e.labelBg == null) {
          const crossesLifeline = actorCx.some((cx, k) => (
            k > Math.min(ia, ib) &&
            k < Math.max(ia, ib) &&
            cx >= mx - dims.w / 2 - 3 &&
            cx <= mx + dims.w / 2 + 3
          ));
          if (crossesLifeline) e.labelBg = true;
        }
      }
    }
  }

  // Synthesize vertical dashed lifelines under each Actor (unless already explicitly present)
  const existingIds = new Set(out.elements.map(e => e && e.id).filter(Boolean));
  const syntheticLifelines = [];
  for (let i = 0; i < nActors; i++) {
    const a = actors[i];
    const cx = actorCx[i];
    const hasManualLifeline = out.elements.some(
      e => e && e.type === 'link' && e.style === 'guide' &&
        (e.attach === a.id || (e.from && parseEndpoint(e.from).id === a.id && Array.isArray(e.route)))
    );
    if (hasManualLifeline) continue;

    let lid = `lifeline_${a.id}`;
    let suffix = 1;
    while (existingIds.has(lid)) lid = `lifeline_${a.id}_${suffix++}`;
    existingIds.add(lid);

    const ll = {
      id: lid,
      type: 'link',
      style: 'guide',
      dashed: true,
      arrow: 'none',
      attach: a.id,
      ...(a.kind ? { kind: a.kind } : {}),
      route: [
        [round1(cx), round1(a.y + a.h)],
        [round1(cx), lifelineBottomY],
      ],
    };
    syntheticLifelines.push(ll);
    byId.set(lid, ll);
  }
  if (syntheticLifelines.length > 0) {
    out.elements.unshift(...syntheticLifelines);
  }

  // Position side annotation braces (`shape === 'brace'` with `row` / `rowSpan`)
  const minActorLeft = nActors > 0 ? Math.min(...actors.map(a => a.x)) : 0;
  const maxActorRight = nActors > 0 ? Math.max(...actors.map(a => a.x + a.w)) : 200;
  for (const br of sideBraces) {
    if (isFinNum(br.x) && isFinNum(br.y) && isFinNum(br.w) && isFinNum(br.h)) continue;
    const r0 = Math.max(0, Math.min(br.row, Math.max(0, maxSlot)));
    const rSpan = Number.isInteger(br.rowSpan) && br.rowSpan >= 1 ? br.rowSpan : 1;
    const r1 = Math.max(r0, Math.min(r0 + rSpan - 1, Math.max(0, maxSlot)));
    const yTop = slotY.length ? slotY[r0] - 18 : maxActorH + 16;
    const yBot = slotBottomY.length ? slotBottomY[r1] + 14 : maxActorH + 72;
    const isLeft = br.orient === 'left';
    if (!br.orient) br.orient = 'right';
    br.w = isFinNum(br.w) && br.w > 0 ? br.w : 16;
    br.h = isFinNum(br.h) && br.h > 0 ? br.h : round1(Math.max(36, yBot - yTop));
    br.x = isFinNum(br.x) ? br.x : round1(isLeft ? minActorLeft - 24 - br.w : maxActorRight + 24);
    br.y = isFinNum(br.y) ? br.y : round1(yTop);
  }

  // Position unattached free labels with `row` / `col`
  for (const e of out.elements) {
    if (!e || e.type !== 'label' || e.attach || (isFinNum(e.x) && isFinNum(e.y))) continue;
    const info = estimateFreeLabelBox(e, baseFontSize);
    const r = Number.isInteger(e.row) && e.row >= 0 && e.row < slotY.length ? e.row : 0;
    const c = Number.isInteger(e.col) && e.col >= 0 && e.col < nActors ? e.col : -1;
    const cx = c >= 0 ? actorCx[c] : minActorLeft - info.w / 2 - 18;
    const cy = slotY.length ? slotY[r] : maxActorH + 28;
    const anchor = e.anchor || 'middle';
    e.x = round1(anchor === 'start' ? cx - info.w / 2 : anchor === 'end' ? cx + info.w / 2 : cx);
    e.y = round1(info.multiLine ? cy : cy + info.size * 0.35);
  }

  // Resolve any remaining links (`points` / non-actor links)
  for (const e of out.elements) {
    if (!e || e.type !== 'link') continue;
    if (Array.isArray(e.route) && e.route.length >= 2) {
      e.route = dedupeRoute(e.route);
    }
  }

  // Resolve groups (supporting groups over Actors OR groups over message links!)
  const resolveLinkInclusiveGroup = g => {
    if (isFinNum(g.x) && isFinNum(g.y) && isFinNum(g.w) && isFinNum(g.h)) return;
    if (!Array.isArray(g.contains) || !g.contains.length) return;
    const hasLinkChild = g.contains.some(cid => byId.get(cid)?.type === 'link');
    if (!hasLinkChild) return;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const cid of g.contains) {
      const ch = byId.get(cid);
      if (!ch) continue;
      if (ch.type === 'link' && Array.isArray(ch.route)) {
        for (const p of ch.route) {
          minX = Math.min(minX, p[0]);
          minY = Math.min(minY, p[1]);
          maxX = Math.max(maxX, p[0]);
          maxY = Math.max(maxY, p[1]);
        }
        if (Array.isArray(ch.labelPos) && edgeLabelDims.has(ch.id)) {
          const d = edgeLabelDims.get(ch.id);
          minX = Math.min(minX, ch.labelPos[0] - d.w / 2);
          minY = Math.min(minY, ch.labelPos[1] - d.h / 2);
          maxX = Math.max(maxX, ch.labelPos[0] + d.w / 2);
          maxY = Math.max(maxY, ch.labelPos[1] + d.h / 2);
        }
      } else if ((ch.type === 'node' || ch.type === 'group') && isFinNum(ch.x) && isFinNum(ch.y)) {
        minX = Math.min(minX, ch.x);
        minY = Math.min(minY, ch.y);
        maxX = Math.max(maxX, ch.x + ch.w);
        maxY = Math.max(maxY, ch.y + ch.h);
      }
    }
    if (!Number.isFinite(minX)) return;
    const pInfo = resolveGroupPadding(g, defaultGroupPad, baseFontSize, 'top-left');
    if (g.label && !g.labelPos) g.labelPos = pInfo.labelPos;
    g.x = round1(minX - pInfo.left);
    g.y = round1(minY - pInfo.top);
    g.w = round1(Math.max(pInfo.labelMinW, (maxX - minX) + pInfo.left + pInfo.right));
    g.h = round1((maxY - minY) + pInfo.top + pInfo.bottom);
  };

  for (const e of out.elements) {
    if (e && e.type === 'group') resolveLinkInclusiveGroup(e);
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

  // Place attached free labels
  const fixedObstacles = collectFixedObstacles(out.elements, baseFontSize, { includeLabels: true });
  const placedEdgeBoxes = [];
  for (const m of msgLinks) {
    if (m.dims && Array.isArray(m.el.labelPos)) {
      placedEdgeBoxes.push({
        x: m.el.labelPos[0] - m.dims.w / 2,
        y: m.el.labelPos[1] - m.dims.h / 2,
        w: m.dims.w,
        h: m.dims.h,
      });
    }
  }
  placeAttachedLabels(out, byId, baseFontSize, [...fixedObstacles, ...placedEdgeBoxes]);

  // Normalize bounds to `canvasPad`
  normalizeDiagramCanvas(out, baseFontSize, canvasPad, { edgeLabelDims });

  return out;
}

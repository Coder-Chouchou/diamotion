// 90-degree rectilinear rounded polygon contour serialization and post-layout overlay group resolver.
// ZERO node:* imports, ZERO elkjs / @viz-js/viz, ZERO DOM globals.
import { isFinNum, round1 } from '../core/model.mjs';
import { groupLabelBox } from '../core/text.mjs';
import { boxesOverlap } from '../core/geometry.mjs';
import { resolveGroupPadding } from './shared.mjs';
import {
  collectGroupFrameWireSegs,
  collectOtherGroupBorderSegs,
  contourSupportsLabelPos,
  deconflictPrimaryGroupBorders,
  edgeClashesWithSegments,
  extractGroupFrameSegments,
  findCleanGroupTitlePoint,
  getElementBounds,
  nudgeClearOfBorders,
  partitionPrimaryAndOverlayGroups,
} from './group-hierarchy.mjs';
import { traceRectilinearContourGrid } from './contour-grid.mjs';

export {
  partitionPrimaryAndOverlayGroups,
  getElementBounds,
  extractGroupFrameSegments,
  deconflictPrimaryGroupBorders,
  findCleanGroupTitlePoint,
  collectGroupFrameWireSegs,
  collectOtherGroupBorderSegs,
  contourSupportsLabelPos,
};

/**
 * Serialize an orthogonal closed polygon loop (axis-aligned vertices) into a crisp
 * rounded-corner SVG path `M ... L ... A ... Z` matching `--dg-radius`.
 */
export function rectilinearPolygonToRoundedPath(pts, cornerRadius = 6) {
  if (!Array.isArray(pts) || pts.length < 4) return '';
  // Remove consecutive duplicates & collinear middle vertices
  const clean = [];
  for (const p of pts) {
    if (!clean.length || Math.hypot(p[0] - clean[clean.length - 1][0], p[1] - clean[clean.length - 1][1]) > 0.5) {
      clean.push([p[0], p[1]]);
    }
  }
  if (clean.length > 1 && Math.hypot(clean[0][0] - clean[clean.length - 1][0], clean[0][1] - clean[clean.length - 1][1]) <= 0.5) {
    clean.pop();
  }
  const verts = [];
  const m = clean.length;
  for (let i = 0; i < m; i++) {
    const prev = clean[(i - 1 + m) % m];
    const cur = clean[i];
    const next = clean[(i + 1) % m];
    const dx1 = cur[0] - prev[0];
    const dy1 = cur[1] - prev[1];
    const dx2 = next[0] - cur[0];
    const dy2 = next[1] - cur[1];
    const sameHoriz = Math.abs(dy1) <= 0.5 && Math.abs(dy2) <= 0.5;
    const sameVert = Math.abs(dx1) <= 0.5 && Math.abs(dx2) <= 0.5;
    if (!sameHoriz && !sameVert) verts.push(cur);
  }
  const n = verts.length;
  if (n < 4) return '';

  const cmds = [];
  for (let i = 0; i < n; i++) {
    const prev = verts[(i - 1 + n) % n];
    const cur = verts[i];
    const next = verts[(i + 1) % n];
    const vIn = [cur[0] - prev[0], cur[1] - prev[1]];
    const vOut = [next[0] - cur[0], next[1] - cur[1]];
    const lenIn = Math.hypot(vIn[0], vIn[1]) || 1;
    const lenOut = Math.hypot(vOut[0], vOut[1]) || 1;
    const uIn = [vIn[0] / lenIn, vIn[1] / lenIn];
    const uOut = [vOut[0] / lenOut, vOut[1] / lenOut];
    const r = round1(Math.min(cornerRadius, lenIn * 0.42, lenOut * 0.42));
    const entry = [round1(cur[0] - uIn[0] * r), round1(cur[1] - uIn[1] * r)];
    const exit = [round1(cur[0] + uOut[0] * r), round1(cur[1] + uOut[1] * r)];
    const cross = uIn[0] * uOut[1] - uIn[1] * uOut[0];
    const sweep = cross > 0 ? 1 : 0;

    if (i === 0) {
      cmds.push(`M${entry[0]} ${entry[1]}`);
    } else {
      cmds.push(`L${entry[0]} ${entry[1]}`);
    }
    if (r >= 1.5) {
      cmds.push(`A${r} ${r} 0 0 ${sweep} ${exit[0]} ${exit[1]}`);
    } else {
      cmds.push(`L${round1(cur[0])} ${round1(cur[1])}`);
    }
  }
  cmds.push('Z');
  return cmds.join(' ');
}

/**
 * Construct a crisp 90-degree rectilinear rounded polygon envelope around `memberBoxes`
 * that strictly excludes `foreignBoxes` and avoids clashing with `existingFrameSegs`.
 */
export function buildRectilinearContour(
  memberBoxes,
  foreignBoxes,
  {
    pad = { top: 16, right: 16, bottom: 16, left: 16 },
    existingFrameSegs = [],
    cornerRadius = 6,
    labelReserve = null,
    foreignMargin = 8,
  } = {}
) {
  if (!memberBoxes.length) return null;

  const paddedMembers = memberBoxes.map((mb, idx) => {
    let pL = pad.left;
    let pR = pad.right;
    let pT = pad.top;
    let pB = pad.bottom;
    if (labelReserve && labelReserve.boxIndex === idx) {
      if (labelReserve.side === 'top') pT = Math.max(pT, labelReserve.extra);
      else if (labelReserve.side === 'bottom') pB = Math.max(pB, labelReserve.extra);
    }

    let x0 = mb.x - pL;
    let x1 = mb.x + mb.w + pR;
    let y0 = mb.y - pT;
    let y1 = mb.y + mb.h + pB;

    if (labelReserve && labelReserve.boxIndex === idx && labelReserve.minArmW > (x1 - x0)) {
      const extraW = labelReserve.minArmW - (x1 - x0);
      if (labelReserve.align === 'left') x1 += extraW;
      else if (labelReserve.align === 'right') x0 -= extraW;
      else { x0 -= extraW / 2; x1 += extraW / 2; }
    }

    // Clamp against foreign obstacles on each side so padded member never intrudes on foreign nodes
    for (const fb of foreignBoxes) {
      const vOverlap = Math.min(y1, fb.y + fb.h) - Math.max(y0, fb.y);
      const hOverlap = Math.min(x1, fb.x + fb.w) - Math.max(x0, fb.x);
      if (vOverlap > 0) {
        if (fb.x >= mb.x + mb.w - 1 && x1 > fb.x - foreignMargin) {
          const mid = (mb.x + mb.w + fb.x) / 2;
          x1 = Math.max(mb.x + mb.w + 5, Math.min(x1, mid - 1, fb.x - foreignMargin));
        }
        if (fb.x + fb.w <= mb.x + 1 && x0 < fb.x + fb.w + foreignMargin) {
          const mid = (fb.x + fb.w + mb.x) / 2;
          x0 = Math.min(mb.x - 5, Math.max(x0, mid + 1, fb.x + fb.w + foreignMargin));
        }
      }
      if (hOverlap > 0) {
        if (fb.y >= mb.y + mb.h - 1 && y1 > fb.y - foreignMargin) {
          const mid = (mb.y + mb.h + fb.y) / 2;
          y1 = Math.max(mb.y + mb.h + 5, Math.min(y1, mid - 1, fb.y - foreignMargin));
        }
        if (fb.y + fb.h <= mb.y + 1 && y0 < fb.y + fb.h + foreignMargin) {
          const mid = (fb.y + fb.h + mb.y) / 2;
          y0 = Math.min(mb.y - 5, Math.max(y0, mid + 1, fb.y + fb.h + foreignMargin));
        }
      }
    }

    // Compute safe outer bounds per side against foreignBoxes before border de-clashing
    let loBoundX = x0 - 44;
    let hiBoundX = x1 + 44;
    let loBoundY = y0 - 44;
    let hiBoundY = y1 + 44;
    for (const fb of foreignBoxes) {
      if (Math.min(y1, fb.y + fb.h) - Math.max(y0, fb.y) > -4) {
        if (fb.x + fb.w <= mb.x + 1) loBoundX = Math.max(loBoundX, fb.x + fb.w + foreignMargin);
        if (fb.x >= mb.x + mb.w - 1) hiBoundX = Math.min(hiBoundX, fb.x - foreignMargin);
      }
      if (Math.min(x1, fb.x + fb.w) - Math.max(x0, fb.x) > -4) {
        if (fb.y + fb.h <= mb.y + 1) loBoundY = Math.max(loBoundY, fb.y + fb.h + foreignMargin);
        if (fb.y >= mb.y + mb.h - 1) hiBoundY = Math.min(hiBoundY, fb.y - foreignMargin);
      }
    }

    // De-clash candidate outer edges against already-placed group frame lines
    if (loBoundX <= mb.x - 5) x0 = nudgeClearOfBorders(false, x0, y0, y1, existingFrameSegs, -1, loBoundX, mb.x - 5);
    if (hiBoundX >= mb.x + mb.w + 5) x1 = nudgeClearOfBorders(false, x1, y0, y1, existingFrameSegs, 1, mb.x + mb.w + 5, hiBoundX);
    if (loBoundY <= mb.y - 5) y0 = nudgeClearOfBorders(true, y0, x0, x1, existingFrameSegs, -1, loBoundY, mb.y - 5);
    if (hiBoundY >= mb.y + mb.h + 5) y1 = nudgeClearOfBorders(true, y1, x0, x1, existingFrameSegs, 1, mb.y + mb.h + 5, hiBoundY);

    return { x: x0, y: y0, w: Math.max(8, x1 - x0), h: Math.max(8, y1 - y0) };
  });

  const expandedForeign = foreignBoxes.map(fb => ({
    x: fb.x - foreignMargin,
    y: fb.y - foreignMargin,
    w: fb.w + foreignMargin * 2,
    h: fb.h + foreignMargin * 2,
  }));

  // Co-align nearby padded member edges (within 42px) outward when clear of foreign boxes & existing group borders
  const canExpandMemberRect = cand => !expandedForeign.some(fb => boxesOverlap(cand, fb, 0));
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < paddedMembers.length; i++) {
      for (let j = 0; j < paddedMembers.length; j++) {
        if (i === j) continue;
        const a = paddedMembers[i];
        const b = paddedMembers[j];
        if (a.y > b.y && a.y - b.y <= 42) {
          const cand = { x: a.x, y: b.y, w: a.w, h: (a.y + a.h) - b.y };
          if (canExpandMemberRect(cand) && !edgeClashesWithSegments(true, b.y, cand.x, cand.x + cand.w, existingFrameSegs)) {
            a.h = cand.h;
            a.y = cand.y;
          }
        }
        const aBot = a.y + a.h;
        const bBot = b.y + b.h;
        if (bBot > aBot && bBot - aBot <= 42) {
          const cand = { x: a.x, y: a.y, w: a.w, h: bBot - a.y };
          if (canExpandMemberRect(cand) && !edgeClashesWithSegments(true, bBot, cand.x, cand.x + cand.w, existingFrameSegs)) {
            a.h = cand.h;
          }
        }
        if (a.x > b.x && a.x - b.x <= 42) {
          const cand = { x: b.x, y: a.y, w: (a.x + a.w) - b.x, h: a.h };
          if (canExpandMemberRect(cand) && !edgeClashesWithSegments(false, b.x, cand.y, cand.y + cand.h, existingFrameSegs)) {
            a.w = cand.w;
            a.x = cand.x;
          }
        }
        const aRight = a.x + a.w;
        const bRight = b.x + b.w;
        if (bRight > aRight && bRight - aRight <= 42) {
          const cand = { x: a.x, y: a.y, w: bRight - a.x, h: a.h };
          if (canExpandMemberRect(cand) && !edgeClashesWithSegments(false, bRight, cand.y, cand.y + cand.h, existingFrameSegs)) {
            a.w = cand.w;
          }
        }
      }
    }
  }

  const bestLoop = traceRectilinearContourGrid(
    memberBoxes,
    paddedMembers,
    foreignBoxes,
    expandedForeign,
    existingFrameSegs
  );
  if (!bestLoop) return null;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [px, py] of bestLoop) {
    minX = Math.min(minX, px);
    minY = Math.min(minY, py);
    maxX = Math.max(maxX, px);
    maxY = Math.max(maxY, py);
  }

  const contour = rectilinearPolygonToRoundedPath(bestLoop, cornerRadius);
  if (!contour) return null;

  return {
    contour,
    box: {
      x: round1(minX),
      y: round1(minY),
      w: round1(maxX - minX),
      h: round1(maxY - minY),
    },
    vertices: bestLoop,
  };
}

/**
 * Resolve all overlay / cross-cutting groups post-layout:
 * - If padded bounding box encloses NO foreign elements: emits clean rounded rectangle `(x, y, w, h)`
 *   with automatic border anti-clash offset against existing group frames.
 * - If padded bounding box WOULD enclose foreign elements: generates crisp 90-degree rectilinear
 *   rounded polygon `group.contour` + exact `(x, y, w, h)` + collision-free `group.labelPos`.
 */
export function resolveOverlayGroupsAndContours(
  elements,
  overlayGroups,
  byId,
  allMembersOf,
  {
    defaultPad = 18,
    baseFontSize = 16,
    defaultLabelPos = 'top-left',
  } = {}
) {
  if (!overlayGroups || !overlayGroups.length) return;

  const placedGroups = elements.filter(
    e => e && e.type === 'group' && !overlayGroups.includes(e) && isFinNum(e.x) && isFinNum(e.y) && isFinNum(e.w) && isFinNum(e.h)
  );
  const existingFrameSegs = placedGroups.map(extractGroupFrameSegments);
  const existingGroupLabelBoxes = placedGroups
    .map(g => groupLabelBox(g, baseFontSize))
    .filter(Boolean);

  const leafEntities = elements.filter(e => {
    if (!e || typeof e !== 'object' || e.hidden === true) return false;
    const t = e.type || 'node';
    return t === 'node' || t === 'wave';
  });

  const orderedOverlays = [...overlayGroups].sort((a, b) => {
    const ma = allMembersOf.get(a.id)?.size || 0;
    const mb = allMembersOf.get(b.id)?.size || 0;
    return ma - mb;
  });

  for (let ovIdx = 0; ovIdx < orderedOverlays.length; ovIdx++) {
    const g = orderedOverlays[ovIdx];
    const effOverlayPad = defaultPad + ovIdx * 6;
    const effForeignMargin = Math.max(4, 11 - (ovIdx % 3) * 3);
    const membersSet = allMembersOf.get(g.id) || new Set();
    const memberBoxes = [];
    for (const mid of membersSet) {
      const mEl = byId.get(mid);
      if (!mEl || (mEl.type || 'node') === 'group') continue;
      const b = getElementBounds(mEl, baseFontSize);
      if (b) memberBoxes.push({ id: mid, ...b });
    }
    if (!memberBoxes.length) {
      for (const mid of membersSet) {
        const mEl = byId.get(mid);
        const b = getElementBounds(mEl, baseFontSize);
        if (b) memberBoxes.push({ id: mid, ...b });
      }
    }
    if (!memberBoxes.length) continue;

    const foreignBoxes = [];
    for (const fe of leafEntities) {
      if (membersSet.has(fe.id)) continue;
      const b = getElementBounds(fe, baseFontSize);
      if (b) foreignBoxes.push({ id: fe.id, ...b });
    }

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const mb of memberBoxes) {
      minX = Math.min(minX, mb.x);
      minY = Math.min(minY, mb.y);
      maxX = Math.max(maxX, mb.x + mb.w);
      maxY = Math.max(maxY, mb.y + mb.h);
    }

    const candidatePositions = g.labelPos
      ? [g.labelPos]
      : ['top-left', 'bottom-left', 'top-right', 'bottom-right', 'top-outside', 'bottom-outside'];

    const testPad = resolveGroupPadding(g, effOverlayPad, baseFontSize, candidatePositions[0]);
    const rawRect = {
      x: minX - testPad.left,
      y: minY - testPad.top,
      w: (maxX - minX) + testPad.left + testPad.right,
      h: (maxY - minY) + testPad.top + testPad.bottom,
    };
    const hasIntruder = foreignBoxes.some(fb => boxesOverlap(rawRect, fb, 2));

    if (!hasIntruder) {
      let chosenPos = candidatePositions[0];
      let bestBox = null;
      let bestLabelBox = null;

      for (const pos of candidatePositions) {
        const padInfo = resolveGroupPadding({ ...g, labelPos: pos }, effOverlayPad, baseFontSize, pos);
        let x0 = minX - padInfo.left;
        let x1 = maxX + padInfo.right;
        let y0 = minY - padInfo.top;
        let y1 = maxY + padInfo.bottom;
        const needW = Math.max(padInfo.labelMinW, isFinNum(g.minW) ? g.minW : 0);
        const needH = isFinNum(g.minH) ? g.minH : 0;
        if (x1 - x0 < needW) {
          const d = (needW - (x1 - x0)) / 2;
          x0 -= d;
          x1 += d;
        }
        if (y1 - y0 < needH) {
          const d = (needH - (y1 - y0)) / 2;
          y0 -= d;
          y1 += d;
        }

        let loX = -Infinity;
        let hiX = Infinity;
        let loY = -Infinity;
        let hiY = Infinity;
        for (const fb of foreignBoxes) {
          if (Math.min(y1, fb.y + fb.h) - Math.max(y0, fb.y) > -4) {
            if (fb.x + fb.w <= minX) loX = Math.max(loX, fb.x + fb.w + 5);
            if (fb.x >= maxX) hiX = Math.min(hiX, fb.x - 5);
          }
          if (Math.min(x1, fb.x + fb.w) - Math.max(x0, fb.x) > -4) {
            if (fb.y + fb.h <= minY) loY = Math.max(loY, fb.y + fb.h + 5);
            if (fb.y >= maxY) hiY = Math.min(hiY, fb.y - 5);
          }
        }

        x0 = nudgeClearOfBorders(false, x0, y0, y1, existingFrameSegs, -1, Math.max(loX, x0 - 46), minX - 6);
        x1 = nudgeClearOfBorders(false, x1, y0, y1, existingFrameSegs, 1, maxX + 6, Math.min(hiX, x1 + 46));
        y0 = nudgeClearOfBorders(true, y0, x0, x1, existingFrameSegs, -1, Math.max(loY, y0 - 46), minY - 6);
        y1 = nudgeClearOfBorders(true, y1, x0, x1, existingFrameSegs, 1, maxY + 6, Math.min(hiY, y1 + 46));

        const candBox = { x: round1(x0), y: round1(y0), w: round1(x1 - x0), h: round1(y1 - y0) };
        if (foreignBoxes.some(fb => boxesOverlap(candBox, fb, 1))) continue;

        const gb = g.label ? groupLabelBox({ ...g, ...candBox, labelPos: pos }, baseFontSize) : null;
        const labelHits = gb && (
          existingGroupLabelBoxes.some(ob => boxesOverlap(gb, ob, 3)) ||
          memberBoxes.some(mb => boxesOverlap(gb, mb, 2)) ||
          foreignBoxes.some(fb => boxesOverlap(gb, fb, 2))
        );
        if (!bestBox || !labelHits) {
          chosenPos = pos;
          bestBox = candBox;
          bestLabelBox = gb;
          if (!labelHits) break;
        }
      }

      if (bestBox) {
        g.x = bestBox.x;
        g.y = bestBox.y;
        g.w = bestBox.w;
        g.h = bestBox.h;
        if (g.label && !g.labelPos) g.labelPos = chosenPos;
        delete g.contour;
        existingFrameSegs.push(extractGroupFrameSegments(g));
        if (bestLabelBox) existingGroupLabelBoxes.push(bestLabelBox);
        continue;
      }
    }

    const gSize = isFinNum(g.size) && g.size > 0 ? g.size : baseFontSize * 0.95;
    const labelBand = g.label ? Math.ceil(gSize * 2.15 + 12) : effOverlayPad;
    const basePad = resolveGroupPadding({ ...g, label: '' }, effOverlayPad, baseFontSize, defaultLabelPos);
    const padInfoFor = pos => resolveGroupPadding({ ...g, labelPos: pos }, effOverlayPad, baseFontSize, pos);

    const cornerSpecs = [
      {
        pos: 'top-left',
        side: 'top',
        align: 'left',
        idx: memberBoxes.reduce((best, b, i) => (b.y * 2 + b.x < memberBoxes[best].y * 2 + memberBoxes[best].x ? i : best), 0),
        valid: () => !foreignBoxes.some(fb => fb.x < minX + 40 && fb.y < minY + 40),
      },
      {
        pos: 'bottom-left',
        side: 'bottom',
        align: 'left',
        idx: memberBoxes.reduce((best, b, i) => (-(b.y + b.h) * 2 + b.x < -(memberBoxes[best].y + memberBoxes[best].h) * 2 + memberBoxes[best].x ? i : best), 0),
        valid: () => !foreignBoxes.some(fb => fb.x < minX + 40 && fb.y + fb.h > maxY - 40),
      },
      {
        pos: 'top-right',
        side: 'top',
        align: 'right',
        idx: memberBoxes.reduce((best, b, i) => (b.y * 2 - (b.x + b.w) < memberBoxes[best].y * 2 - (memberBoxes[best].x + memberBoxes[best].w) ? i : best), 0),
        valid: () => !foreignBoxes.some(fb => fb.x + fb.w > maxX - 40 && fb.y < minY + 40),
      },
      {
        pos: 'bottom-right',
        side: 'bottom',
        align: 'right',
        idx: memberBoxes.reduce((best, b, i) => (-(b.y + b.h) * 2 - (b.x + b.w) < -(memberBoxes[best].y + memberBoxes[best].h) * 2 - (memberBoxes[best].x + memberBoxes[best].w) ? i : best), 0),
        valid: () => !foreignBoxes.some(fb => fb.x + fb.w > maxX - 40 && fb.y + fb.h > maxY - 40),
      },
    ];

    const chosenSpec = g.labelPos
      ? (cornerSpecs.find(c => c.pos === g.labelPos) || { pos: g.labelPos, side: /top/.test(g.labelPos) ? 'top' : 'bottom', align: 'left', idx: 0 })
      : (cornerSpecs.find(c => c.valid()) || cornerSpecs[0]);

    const pInfo = padInfoFor(chosenSpec.pos);
    const labelReserve = g.label && !/-outside$/.test(chosenSpec.pos)
      ? {
          boxIndex: chosenSpec.idx,
          side: chosenSpec.side,
          align: chosenSpec.align,
          extra: labelBand,
          minArmW: pInfo.labelMinW,
        }
      : null;

    const built = buildRectilinearContour(memberBoxes, foreignBoxes, {
      pad: basePad,
      existingFrameSegs,
      cornerRadius: 6,
      labelReserve,
      foreignMargin: effForeignMargin,
    });

    if (built) {
      g.x = built.box.x;
      g.y = built.box.y;
      g.w = built.box.w;
      g.h = built.box.h;
      g.contour = built.contour;
      if (g.label && !g.labelPos) {
        const gb = groupLabelBox({ ...g, labelPos: chosenSpec.pos }, baseFontSize);
        if (
          gb &&
          (existingGroupLabelBoxes.some(ob => boxesOverlap(gb, ob, 3)) ||
           foreignBoxes.some(fb => boxesOverlap(gb, fb, 2)))
        ) {
          const alt = cornerSpecs.find(c => {
            if (!c.valid()) return false;
            const tb = groupLabelBox({ ...g, labelPos: c.pos }, baseFontSize);
            return tb && !existingGroupLabelBoxes.some(ob => boxesOverlap(tb, ob, 3)) && !foreignBoxes.some(fb => boxesOverlap(tb, fb, 2));
          });
          g.labelPos = alt ? alt.pos : 'top-outside';
        } else {
          g.labelPos = chosenSpec.pos;
        }
      }
      existingFrameSegs.push(extractGroupFrameSegments(g));
      const finalGb = g.label ? groupLabelBox(g, baseFontSize) : null;
      if (finalGb) existingGroupLabelBoxes.push(finalGb);
    }
  }
}

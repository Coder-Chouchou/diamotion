// Post-routing group-title collision resolution and row-header bay expansion for `grid` layout.
// ZERO node:* imports, ZERO elkjs / @viz-js/viz, ZERO DOM globals.
import { isFinNum, round1 } from '../core/model.mjs';
import { estimateBoldWidth, groupLabelBox } from '../core/text.mjs';
import { boxesOverlap, segHitsBox } from '../core/geometry.mjs';
import {
  collectOtherGroupBorderSegs,
  contourSupportsLabelPos,
  findCleanGroupTitlePoint,
} from './group-hierarchy.mjs';

/**
 * Reposition clashing group titles in `grid` mode AFTER orthogonal links have claimed straight
 * sightlines, expanding a clean left/right header bay when Pod × Switch orthogonal wires occupy
 * all 12 standard corners.
 */
export function resolveGridGroupTitles(
  out,
  {
    byId,
    parentOf,
    childrenOf,
    allMembersOf,
    nodeObstacles,
    baseFontSize,
  }
) {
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
  const handledByBay = new Set();

  const groupLblHasConflict = (g, pos, gb) => {
    if (!gb) return false;
    if (!contourSupportsLabelPos(g, pos, gb, { elements: out.elements, checkSiblingOverlap: true })) {
      return true;
    }
    if (wireHitsGroupLbl(gb)) return true;
    if (nodeObstacles.some(nb => boxesOverlap(gb, nb, 2))) return true;
    if (placedGroupLbls.some(pb => boxesOverlap(gb, pb, 3))) return true;
    const borderSegs = collectOtherGroupBorderSegs(out.elements, g.id);
    if (borderSegs.some(([a, b]) => segHitsBox(a[0], a[1], b[0], b[1], gb, 1))) return true;
    return false;
  };

  for (const g of out.elements) {
    if (!g || g.type !== 'group' || !g.label || !isFinNum(g.x) || !isFinNum(g.y)) continue;
    if (handledByBay.has(g.id)) {
      const b = groupLabelBox(g, baseFontSize);
      if (b) placedGroupLbls.push(b);
      continue;
    }

    const curPos = g.labelPos || 'bottom-left';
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

    let resolved = false;
    for (const pos of fallbacks) {
      const candGb = groupLabelBox({ ...g, labelPos: pos }, baseFontSize);
      if (!groupLblHasConflict(g, pos, candGb)) {
        g.labelPos = pos;
        if (candGb) placedGroupLbls.push(candGb);
        resolved = true;
        break;
      }
    }

    if (!resolved && !g.contour) {
      const gSize = isFinNum(g.size) && g.size > 0 ? g.size : baseFontSize * 0.95;
      const p = gSize * 0.7;
      const gw = estimateBoldWidth(g.label, gSize) + 6;
      const gMembers = allMembersOf.get(g.id) || new Set();

      // 1) Try left row-header bay when no foreign node blocks leftward expansion
      let leftBlockerX = g.x + g.w / 2;
      for (const r of allWireRoutes) {
        for (let i = 0; i < r.length - 1; i++) {
          const [ax, ay] = r[i];
          const [bx, by] = r[i + 1];
          if (Math.max(ay, by) >= g.y - 4 && Math.min(ay, by) <= g.y + g.h + 4) {
            const minSegX = Math.min(ax, bx);
            if (minSegX <= g.x + g.w * 0.6) leftBlockerX = Math.min(leftBlockerX, minSegX);
          }
        }
      }
      for (const [a, b] of collectOtherGroupBorderSegs(out.elements, g.id)) {
        if (Math.abs(a[0] - b[0]) <= 1 && Math.max(a[1], b[1]) >= g.y - 4 && Math.min(a[1], b[1]) <= g.y + g.h + 4) {
          if (a[0] <= g.x + g.w * 0.6) leftBlockerX = Math.min(leftBlockerX, a[0]);
        }
      }

      const targetRightEdge = leftBlockerX - 12;
      const newX = round1(Math.min(g.x, targetRightEdge - gw - p + 3));
      const bayBox = { x: newX, y: g.y, w: Math.max(1, g.x - newX), h: g.h };
      if (newX < g.x && !nodeObstacles.some(nb => !gMembers.has(nb.id) && boxesOverlap(bayBox, nb, 6))) {
        const origX = g.x;
        g.w = round1(g.w + (g.x - newX));
        g.x = newX;
        if (!/^(top|bottom)-left$/.test(g.labelPos || '')) {
          g.labelPos = /bottom/.test(g.labelPos || '') ? 'bottom-left' : 'top-left';
        }

        const pId = parentOf.get(g.id);
        if (pId) {
          for (const sibId of childrenOf.get(pId) || []) {
            if (sibId === g.id) continue;
            const sib = byId.get(sibId);
            if (sib && sib.type === 'group' && !sib.contour && isFinNum(sib.x) && Math.abs(sib.x - origX) <= 20) {
              sib.w = round1(sib.w + (sib.x - newX));
              sib.x = newX;
              if (sib.label && !/outside$/.test(sib.labelPos || '')) {
                sib.labelPos = /bottom/.test(sib.labelPos || '') ? 'bottom-left' : 'top-left';
                handledByBay.add(sib.id);
              }
            }
          }
          let ancId = pId;
          let padStep = 10;
          while (ancId) {
            const anc = byId.get(ancId);
            if (anc && anc.type === 'group' && !anc.contour && isFinNum(anc.x) && anc.x > newX - padStep) {
              const targetAncX = round1(newX - padStep);
              anc.w = round1(anc.w + (anc.x - targetAncX));
              anc.x = targetAncX;
              padStep += 10;
            }
            ancId = parentOf.get(ancId);
          }
        }

        const finalGb = groupLabelBox(g, baseFontSize);
        if (finalGb) placedGroupLbls.push(finalGb);
        resolved = true;
      }

      // 2) Otherwise try localized band-specific left/right bay
      if (!resolved) {
        for (const candPos of ['top-right', 'bottom-right', 'top-left', 'bottom-left']) {
          const isRight = /right$/.test(candPos);
          const probeGb = groupLabelBox({ ...g, labelPos: candPos }, baseFontSize);
          if (!probeGb) continue;
          const yLo = probeGb.y - 3;
          const yHi = probeGb.y + probeGb.h + 3;

          if (isRight) {
            let rightBlockerX = g.x + g.w / 2;
            for (const r of allWireRoutes) {
              for (let i = 0; i < r.length - 1; i++) {
                const [ax, ay] = r[i];
                const [bx, by] = r[i + 1];
                if (Math.abs(ax - bx) <= 1 && Math.max(ay, by) >= yLo && Math.min(ay, by) <= yHi && ax <= g.x + g.w + 20) {
                  rightBlockerX = Math.max(rightBlockerX, ax);
                }
              }
            }
            for (const [a, b] of collectOtherGroupBorderSegs(out.elements, g.id)) {
              if (Math.abs(a[0] - b[0]) <= 1 && Math.max(a[1], b[1]) >= yLo && Math.min(a[1], b[1]) <= yHi && a[0] <= g.x + g.w + 30) {
                rightBlockerX = Math.max(rightBlockerX, a[0]);
              }
            }
            const targetLeftEdge = rightBlockerX + 10;
            const newRight = round1(Math.max(g.x + g.w, targetLeftEdge + gw + p - 3));
            const trial = { ...g, w: round1(newRight - g.x), labelPos: candPos };
            const addBox = { x: g.x + g.w, y: g.y, w: Math.max(1, newRight - (g.x + g.w)), h: g.h };
            const enclosesForeign = nodeObstacles.some(nb => !gMembers.has(nb.id) && boxesOverlap(addBox, nb, 4));
            const trialGb = groupLabelBox(trial, baseFontSize);
            if (!enclosesForeign && trialGb && !groupLblHasConflict(trial, candPos, trialGb)) {
              g.w = trial.w;
              g.labelPos = candPos;
              placedGroupLbls.push(trialGb);
              resolved = true;
              break;
            }
          } else {
            let bandLeftBlocker = g.x + g.w / 2;
            for (const r of allWireRoutes) {
              for (let i = 0; i < r.length - 1; i++) {
                const [ax, ay] = r[i];
                const [bx, by] = r[i + 1];
                if (Math.abs(ax - bx) <= 1 && Math.max(ay, by) >= yLo && Math.min(ay, by) <= yHi && ax >= g.x - 20) {
                  bandLeftBlocker = Math.min(bandLeftBlocker, ax);
                }
              }
            }
            for (const [a, b] of collectOtherGroupBorderSegs(out.elements, g.id)) {
              if (Math.abs(a[0] - b[0]) <= 1 && Math.max(a[1], b[1]) >= yLo && Math.min(a[1], b[1]) <= yHi && a[0] >= g.x - 30) {
                bandLeftBlocker = Math.min(bandLeftBlocker, a[0]);
              }
            }
            const newLeft = round1(Math.min(g.x, bandLeftBlocker - 10 - gw - p + 3));
            const trial = { ...g, x: newLeft, w: round1(g.w + (g.x - newLeft)), labelPos: candPos };
            const addBox = { x: newLeft, y: g.y, w: Math.max(1, g.x - newLeft), h: g.h };
            const enclosesForeign = nodeObstacles.some(nb => !gMembers.has(nb.id) && boxesOverlap(addBox, nb, 4));
            const trialGb = groupLabelBox(trial, baseFontSize);
            if (!enclosesForeign && trialGb && !groupLblHasConflict(trial, candPos, trialGb)) {
              g.x = trial.x;
              g.w = trial.w;
              g.labelPos = candPos;
              placedGroupLbls.push(trialGb);
              resolved = true;
              break;
            }
          }
        }
      }
    }

    if (!resolved) {
      const otherSegs = collectOtherGroupBorderSegs(out.elements, g.id);
      const pt = findCleanGroupTitlePoint(g, baseFontSize, candGb => (
        !wireHitsGroupLbl(candGb) &&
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
}

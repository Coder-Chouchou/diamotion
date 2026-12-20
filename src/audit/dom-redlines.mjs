// Hard geometric redline checks in live Shadow DOM:
//   1. `wire-node-pierce`       — wire piercing non-endpoint node interior
//   2. `wire-text-cross`        — wire crossing unbacked text or link label clashing with wave stroke
//   3. `group-border-clash`     — parallel group/contour borders colliding
//   4. `wire-collinear-overlap` — collinear distinct link wires overlapping
//   5. `group-member-outside`   — group envelope dropping declared members or enclosing intruders
// ZERO node:* imports, ZERO runtime dependencies, static named ESM only.
import {
  pointInPolygon,
  pointOnBoxBorder,
  parseSvgPathPolylines,
} from '../core/geometry.mjs';
import {
  pushFinding,
  resolveBBox,
  resolveDimmed,
  resolveHidden,
  segBoxClipLen,
  shortTxt,
} from './dom-helpers.mjs';

export const DOM_REDLINE_CHECKS = [
  // Redline ①: Wire piercing non-endpoint node interior (`wire-node-pierce`, error)
  {
    id: 'wire-node-pierce',
    run(ctx) {
      const { svg } = ctx;
      if (!svg) return;

      const nodes = [];
      const nodeById = new Map();
      for (const node of svg.querySelectorAll('.node')) {
        if (resolveHidden(ctx, node)) continue;
        const cls = node.classList;
        if (cls && (cls.contains('s-brace') || cls.contains('s-bar'))) continue;
        const id = node.getAttribute('data-id') || '?';
        const shapeEl = node.querySelector('.shape');
        if (!shapeEl || resolveHidden(ctx, shapeEl)) continue;
        const box = resolveBBox(ctx, shapeEl);
        if (!box || box.w <= 12 || box.h <= 12) continue;
        const info = {
          id,
          el: node,
          box,
          dimmed: resolveDimmed(ctx, node),
          isDiamond: Boolean(cls && cls.contains('s-diamond')),
          isEllipse: Boolean(cls && (cls.contains('s-circle') || cls.contains('s-xor'))),
          isTapered: Boolean(cls && (cls.contains('s-mux') || cls.contains('s-hexagon'))),
        };
        nodes.push(info);
        nodeById.set(id, info);
      }
      if (!nodes.length) return;

      const groupDirectMap = new Map();
      for (const grp of svg.querySelectorAll('.group')) {
        const gid = grp.getAttribute('data-id');
        const csv = grp.getAttribute('data-contains');
        if (gid && csv) {
          groupDirectMap.set(gid, csv.split(',').map(s => s.trim()).filter(Boolean));
        }
      }
      const groupMemberCache = new Map();
      const collectGroupMembers = (gid, seen = new Set()) => {
        if (groupMemberCache.has(gid)) return groupMemberCache.get(gid);
        if (seen.has(gid)) return new Set();
        seen.add(gid);
        const out = new Set();
        for (const cid of groupDirectMap.get(gid) || []) {
          out.add(cid);
          if (groupDirectMap.has(cid)) {
            for (const sub of collectGroupMembers(cid, seen)) out.add(sub);
          }
        }
        seen.delete(gid);
        groupMemberCache.set(gid, out);
        return out;
      };
      const ptDistToBox = (pt, box) => {
        if (!pt || !box) return Infinity;
        const dx = pt[0] < box.x ? box.x - pt[0] : pt[0] > box.x + box.w ? pt[0] - (box.x + box.w) : 0;
        const dy = pt[1] < box.y ? box.y - pt[1] : pt[1] > box.y + box.h ? pt[1] - (box.y + box.h) : 0;
        return Math.hypot(dx, dy);
      };

      const strictlyContains = (outer, inner) => (
        inner.x >= outer.x - 1 &&
        inner.y >= outer.y - 1 &&
        inner.x + inner.w <= outer.x + outer.w + 1 &&
        inner.y + inner.h <= outer.y + outer.h + 1
      );

      const segPiercesNode = (ax, ay, bx, by, nInfo) => {
        const b = nInfo.box;
        const inset = nInfo.isTapered ? Math.max(4, Math.min(b.w, b.h) * 0.16) : 4;
        if (b.w <= inset * 2 + 2 || b.h <= inset * 2 + 2) return 0;
        const inner = { x: b.x + inset, y: b.y + inset, w: b.w - inset * 2, h: b.h - inset * 2 };
        const clipLen = segBoxClipLen(ax, ay, bx, by, inner, 0);
        if (clipLen <= 2.5) return 0;
        if (!nInfo.isDiamond && !nInfo.isEllipse) return clipLen;

        // Shape-aware interior sampling for diamond / circle / xor so diagonal exterior grazes never false-positive
        const cx = b.x + b.w / 2;
        const cy = b.y + b.h / 2;
        const rx = Math.max(2, b.w / 2 - 4);
        const ry = Math.max(2, b.h / 2 - 4);
        let insideSamples = 0;
        for (let s = 0; s <= 8; s++) {
          const t = s / 8;
          const px = ax + (bx - ax) * t;
          const py = ay + (by - ay) * t;
          if (nInfo.isDiamond) {
            if (Math.abs(px - cx) / rx + Math.abs(py - cy) / ry < 0.96) insideSamples++;
          } else {
            const nx = (px - cx) / rx;
            const ny = (py - cy) / ry;
            if (nx * nx + ny * ny < 0.96) insideSamples++;
          }
        }
        return insideSamples >= 1 ? clipLen : 0;
      };

      const isOverview = ctx.stepIdx === 0;
      for (const lnk of svg.querySelectorAll('.link')) {
        if (resolveHidden(ctx, lnk)) continue;
        if (lnk.closest && lnk.closest('.L-links-top')) continue;
        if (lnk.classList && lnk.classList.contains('s-guide')) continue;
        const lnkDim = resolveDimmed(ctx, lnk);
        const linkId = lnk.getAttribute('data-id') || '?';
        const fromId = lnk.getAttribute('data-from') || null;
        const toId = lnk.getAttribute('data-to') || null;

        const ignoreIds = new Set();
        if (fromId) ignoreIds.add(fromId);
        if (toId) ignoreIds.add(toId);
        for (const epId of [fromId, toId]) {
          const epInfo = epId ? nodeById.get(epId) : null;
          if (!epInfo) continue;
          for (const other of nodes) {
            if (other.id !== epInfo.id && strictlyContains(other.box, epInfo.box)) {
              ignoreIds.add(other.id);
            }
          }
        }

        const wireEls = lnk.querySelectorAll('.wire');
        const polylines = [];
        for (const wEl of wireEls) {
          if (resolveHidden(ctx, wEl)) continue;
          const d = wEl.getAttribute('d') || '';
          for (const pl of parseSvgPathPolylines(d, 10)) {
            if (pl.length >= 2) polylines.push(pl);
          }
        }
        if (!polylines.length) continue;

        if (!fromId && !toId) {
          const firstPl = polylines[0];
          const pStart = firstPl[0];
          const pEnd = firstPl[firstPl.length - 1];
          for (const nInfo of nodes) {
            if (pointOnBoxBorder(pStart, nInfo.box, 4.5) || pointOnBoxBorder(pEnd, nInfo.box, 4.5)) {
              ignoreIds.add(nInfo.id);
            }
          }
        }

        const fromGroupMembers = fromId && groupDirectMap.has(fromId) ? collectGroupMembers(fromId) : null;
        const toGroupMembers = toId && groupDirectMap.has(toId) ? collectGroupMembers(toId) : null;
        const pStartTip = polylines[0][0];
        const pEndTip = polylines[0][polylines[0].length - 1];

        for (const nInfo of nodes) {
          const isGroupBoundary =
            (fromGroupMembers && fromGroupMembers.has(nInfo.id) && ptDistToBox(pStartTip, nInfo.box) <= 14) ||
            (toGroupMembers && toGroupMembers.has(nInfo.id) && ptDistToBox(pEndTip, nInfo.box) <= 14);
          const isSelfEndpoint = ignoreIds.has(nInfo.id) || isGroupBoundary;
          if (!isOverview && (lnkDim || nInfo.dimmed)) continue;
          let maxPierce = 0;
          for (const pl of polylines) {
            for (let i = 0; i < pl.length - 1; i++) {
              const len = segPiercesNode(pl[i][0], pl[i][1], pl[i + 1][0], pl[i + 1][1], nInfo);
              if (len > maxPierce) maxPierce = len;
            }
          }
          const maxSelfAllowed = isGroupBoundary ? 12 : 10;
          if ((!isSelfEndpoint && maxPierce > 0) || (isSelfEndpoint && maxPierce > maxSelfAllowed)) {
            pushFinding(
              ctx,
              'error',
              'wire-node-pierce|' + linkId + '|' + nInfo.id,
              'link "' + linkId + '" wire pierces node "' + nInfo.id + '" (' + maxPierce.toFixed(1) + 'px)',
              maxPierce
            );
          }
        }
      }
    },
  },

  // Redline ②: Wire crossing unbacked group/node text + link label clashing with wave strokes (`wire-text-cross`, error)
  {
    id: 'wire-text-cross',
    run(ctx) {
      const { svg } = ctx;
      if (!svg) return;

      const unbackedTexts = [];
      for (const glbl of svg.querySelectorAll('.group .glbl')) {
        if (resolveHidden(ctx, glbl)) continue;
        const txt = (glbl.textContent || '').trim();
        if (!txt) continue;
        const box = resolveBBox(ctx, glbl);
        if (!box) continue;
        const grp = glbl.closest('.group');
        unbackedTexts.push({
          kind: 'group',
          id: grp?.getAttribute('data-id') || '?',
          text: txt,
          box,
          dimmed: resolveDimmed(ctx, glbl),
          onlyTopWires: false,
        });
      }
      for (const lbl of svg.querySelectorAll('.node .lbl')) {
        if (resolveHidden(ctx, lbl)) continue;
        const txt = (lbl.textContent || '').trim();
        if (!txt) continue;
        const box = resolveBBox(ctx, lbl);
        if (!box) continue;
        const node = lbl.closest('.node');
        const isExternalLbl = Boolean(node?.classList && (node.classList.contains('s-brace') || node.classList.contains('s-dot') || node.classList.contains('s-bar')));
        unbackedTexts.push({
          kind: 'node',
          id: node?.getAttribute('data-id') || '?',
          text: txt,
          box,
          dimmed: resolveDimmed(ctx, lbl),
          onlyTopWires: !isExternalLbl,
        });
      }

      const isOverview = ctx.stepIdx === 0;

      const waveStrokeSets = [];
      for (const wv of svg.querySelectorAll('.wave')) {
        if (resolveHidden(ctx, wv)) continue;
        const wId = wv.getAttribute('data-id') || '?';
        const wDim = resolveDimmed(ctx, wv);
        const polys = [];
        for (const shp of wv.querySelectorAll('.wave-stroke, .wave-clk, .wave-data, .wave-x')) {
          if (resolveHidden(ctx, shp)) continue;
          const tag = (shp.tagName || '').toLowerCase();
          if (tag === 'polygon') {
            const nums = (shp.getAttribute('points') || '').match(/-?\d+(?:\.\d+)?/g);
            if (nums && nums.length >= 4) {
              const pts = [];
              for (let k = 0; k + 1 < nums.length; k += 2) {
                pts.push([Number(nums[k]), Number(nums[k + 1])]);
              }
              pts.push(pts[0]);
              polys.push(pts);
            }
          } else if (tag === 'path') {
            const d = shp.getAttribute('d') || '';
            for (const pl of parseSvgPathPolylines(d, 4)) {
              if (pl.length >= 2) polys.push(pl);
            }
          }
        }
        if (polys.length) waveStrokeSets.push({ id: wId, dimmed: wDim, polys });
      }
      if (waveStrokeSets.length) {
        for (const lnk of svg.querySelectorAll('.link')) {
          if (resolveHidden(ctx, lnk)) continue;
          const llbl = lnk.querySelector('.llbl');
          if (!llbl || resolveHidden(ctx, llbl)) continue;
          const lTxt = (llbl.textContent || '').trim();
          if (!lTxt) continue;
          const lBox = resolveBBox(ctx, llbl);
          if (!lBox) continue;
          const lnkDim = resolveDimmed(ctx, lnk);
          const linkId = lnk.getAttribute('data-id') || '?';
          for (const ws of waveStrokeSets) {
            if (!isOverview && (lnkDim || ws.dimmed)) continue;
            let maxHit = 0;
            for (const pl of ws.polys) {
              for (let i = 0; i < pl.length - 1; i++) {
                const len = segBoxClipLen(pl[i][0], pl[i][1], pl[i + 1][0], pl[i + 1][1], lBox, -1.5);
                if (len > maxHit) maxHit = len;
              }
            }
            if (maxHit > 3.0) {
              pushFinding(
                ctx,
                'error',
                'llbl-wave-clash|' + linkId + '|' + ws.id,
                'link "' + linkId + '" label ("' + shortTxt(lTxt) + '") overlaps wave "' + ws.id + '" stroke/envelope',
                maxHit
              );
            }
          }
        }
      }

      if (!unbackedTexts.length) return;

      for (const lnk of svg.querySelectorAll('.link')) {
        if (resolveHidden(ctx, lnk)) continue;
        if (lnk.classList && lnk.classList.contains('s-guide')) continue;
        const isTopWire = Boolean(lnk.closest && lnk.closest('.L-links-top'));
        const lnkDim = resolveDimmed(ctx, lnk);
        const linkId = lnk.getAttribute('data-id') || '?';
        const fromId = lnk.getAttribute('data-from') || null;
        const toId = lnk.getAttribute('data-to') || null;

        const polylines = [];
        for (const wEl of lnk.querySelectorAll('.wire')) {
          if (resolveHidden(ctx, wEl)) continue;
          const d = wEl.getAttribute('d') || '';
          for (const pl of parseSvgPathPolylines(d, 10)) {
            if (pl.length >= 2) polylines.push(pl);
          }
        }
        if (!polylines.length) continue;

        for (const t of unbackedTexts) {
          if (t.onlyTopWires && !isTopWire) continue;
          if (t.kind === 'node' && (t.id === fromId || t.id === toId)) continue;
          if (!isOverview && (lnkDim || t.dimmed)) continue;
          let maxCross = 0;
          for (const pl of polylines) {
            for (let i = 0; i < pl.length - 1; i++) {
              const len = segBoxClipLen(pl[i][0], pl[i][1], pl[i + 1][0], pl[i + 1][1], t.box, -2);
              if (len > maxCross) maxCross = len;
            }
          }
          if (maxCross > 3.5) {
            pushFinding(
              ctx,
              'error',
              'wire-text-cross|' + linkId + '|' + t.kind + ':' + t.id,
              'link "' + linkId + '" wire crosses ' + t.kind + ' "' + t.id + '" ("' + shortTxt(t.text) + '")',
              maxCross
            );
          }
        }
      }
    },
  },

  // Redline ③: Parallel overlapping group frame borders (`group-border-clash`, error)
  {
    id: 'group-border-clash',
    run(ctx) {
      const { svg } = ctx;
      if (!svg) return;

      const groupSegs = [];
      for (const grp of svg.querySelectorAll('.group')) {
        if (resolveHidden(ctx, grp)) continue;
        if (grp.classList && grp.classList.contains('b-none')) continue;
        const id = grp.getAttribute('data-id') || '?';
        const frame = grp.querySelector('.frame');
        if (!frame || resolveHidden(ctx, frame)) continue;

        const horiz = [];
        const vert = [];
        const dAttr = frame.getAttribute('d');
        if (dAttr) {
          for (const pl of parseSvgPathPolylines(dAttr, 4)) {
            for (let i = 0; i < pl.length - 1; i++) {
              const [x1, y1] = pl[i];
              const [x2, y2] = pl[i + 1];
              if (Math.abs(y1 - y2) <= 1 && Math.abs(x2 - x1) > 6) {
                horiz.push({ y: (y1 + y2) / 2, x0: Math.min(x1, x2), x1: Math.max(x1, x2) });
              } else if (Math.abs(x1 - x2) <= 1 && Math.abs(y2 - y1) > 6) {
                vert.push({ x: (x1 + x2) / 2, y0: Math.min(y1, y2), y1: Math.max(y1, y2) });
              }
            }
          }
        } else {
          const b = resolveBBox(ctx, frame);
          if (b && b.w > 4 && b.h > 4) {
            horiz.push({ y: b.y, x0: b.x, x1: b.x + b.w });
            horiz.push({ y: b.y + b.h, x0: b.x, x1: b.x + b.w });
            vert.push({ x: b.x, y0: b.y, y1: b.y + b.h });
            vert.push({ x: b.x + b.w, y0: b.y, y1: b.y + b.h });
          }
        }
        if (horiz.length || vert.length) {
          groupSegs.push({ id, dimmed: resolveDimmed(ctx, grp), horiz, vert });
        }
      }

      const isOverview = ctx.stepIdx === 0;
      for (let i = 0; i < groupSegs.length; i++) {
        for (let j = i + 1; j < groupSegs.length; j++) {
          const a = groupSegs[i];
          const b = groupSegs[j];
          if (!isOverview && (a.dimmed || b.dimmed)) continue;
          let worstOv = 0;
          let minDist = Infinity;

          for (const sa of a.horiz) {
            for (const sb of b.horiz) {
              const d = Math.abs(sa.y - sb.y);
              if (d < 3) {
                const ov = Math.min(sa.x1, sb.x1) - Math.max(sa.x0, sb.x0);
                if (ov > 20 && ov > worstOv) {
                  worstOv = ov;
                  minDist = d;
                }
              }
            }
          }
          for (const sa of a.vert) {
            for (const sb of b.vert) {
              const d = Math.abs(sa.x - sb.x);
              if (d < 3) {
                const ov = Math.min(sa.y1, sb.y1) - Math.max(sa.y0, sb.y0);
                if (ov > 20 && ov > worstOv) {
                  worstOv = ov;
                  minDist = d;
                }
              }
            }
          }

          if (worstOv > 20) {
            const pairKey = a.id < b.id ? a.id + '|' + b.id : b.id + '|' + a.id;
            pushFinding(
              ctx,
              'error',
              'group-border-clash|' + pairKey,
              'group "' + a.id + '" and group "' + b.id + '" borders clash (' + minDist.toFixed(1) + 'px apart over ' + Math.round(worstOv) + 'px)',
              worstOv
            );
          }
        }
      }
    },
  },

  // Redline ④: Collinear overlapping segments of distinct links (`wire-collinear-overlap`, error)
  {
    id: 'wire-collinear-overlap',
    run(ctx) {
      const { svg } = ctx;
      if (!svg) return;

      const linkInfos = [];
      for (const lnk of svg.querySelectorAll('.link')) {
        if (resolveHidden(ctx, lnk)) continue;
        if (lnk.classList && lnk.classList.contains('s-guide')) continue;
        const id = lnk.getAttribute('data-id') || '?';
        const fromId = lnk.getAttribute('data-from') || null;
        const toId = lnk.getAttribute('data-to') || null;
        const dimmed = resolveDimmed(ctx, lnk);

        const wireEls = Array.from(lnk.querySelectorAll('.wire')).filter(w => !resolveHidden(ctx, w));
        if (!wireEls.length) continue;
        const primaryEls = lnk.classList && lnk.classList.contains('s-bus')
          ? [wireEls[Math.floor(wireEls.length / 2)]]
          : [wireEls[0]];

        const horiz = [];
        const vert = [];
        let pStart = null;
        let pEnd = null;

        for (const wEl of primaryEls) {
          const d = wEl.getAttribute('d') || '';
          for (const pl of parseSvgPathPolylines(d, 4)) {
            if (pl.length < 2) continue;
            if (!pStart) pStart = pl[0];
            pEnd = pl[pl.length - 1];
            for (let i = 0; i < pl.length - 1; i++) {
              const [x1, y1] = pl[i];
              const [x2, y2] = pl[i + 1];
              if (Math.abs(y1 - y2) <= 1 && Math.abs(x2 - x1) > 6) {
                horiz.push({
                  y: (y1 + y2) / 2,
                  x0: Math.min(x1, x2),
                  x1: Math.max(x1, x2),
                  dir: x2 >= x1 ? 1 : -1,
                });
              } else if (Math.abs(x1 - x2) <= 1 && Math.abs(y2 - y1) > 6) {
                vert.push({
                  x: (x1 + x2) / 2,
                  y0: Math.min(y1, y2),
                  y1: Math.max(y1, y2),
                  dir: y2 >= y1 ? 1 : -1,
                });
              }
            }
          }
        }

        if (horiz.length || vert.length) {
          linkInfos.push({ id, fromId, toId, dimmed, horiz, vert, pStart, pEnd });
        }
      }

      const isOverview = ctx.stepIdx === 0;
      const nearPt = (a, b, tol = 3.5) => a && b && Math.hypot(a[0] - b[0], a[1] - b[1]) <= tol;

      for (let i = 0; i < linkInfos.length; i++) {
        for (let j = i + 1; j < linkInfos.length; j++) {
          const a = linkInfos[i];
          const b = linkInfos[j];
          if (!isOverview && (a.dimmed || b.dimmed)) continue;

          const sameNodePair = Boolean(
            a.fromId && a.toId && b.fromId && b.toId &&
            ((a.fromId === b.fromId && a.toId === b.toId) || (a.fromId === b.toId && a.toId === b.fromId))
          );
          const sharedStart = nearPt(a.pStart, b.pStart) ? a.pStart : null;
          const sharedEnd = nearPt(a.pEnd, b.pEnd) ? a.pEnd : null;
          const sharedOppositeAnchor = (nearPt(a.pStart, b.pEnd) ? a.pStart : null) || (nearPt(a.pEnd, b.pStart) ? a.pEnd : null);

          let worstOv = 0;
          let minDist = Infinity;

          const checkOverlapSeg = (isHoriz, cA, cB, a0, a1, dirA, b0, b1, dirB) => {
            const d = Math.abs(cA - cB);
            if (d >= 4.5) return;
            let ov0 = Math.max(a0, b0);
            let ov1 = Math.min(a1, b1);
            if (ov1 - ov0 <= 16) return;

            if (!sameNodePair && dirA === dirB && (sharedStart || sharedEnd)) {
              const anchorCoord = sharedEnd
                ? (isHoriz ? sharedEnd[0] : sharedEnd[1])
                : (isHoriz ? sharedStart[0] : sharedStart[1]);
              if (Math.abs(ov1 - anchorCoord) <= 4) ov1 -= 14;
              if (Math.abs(ov0 - anchorCoord) <= 4) ov0 += 14;
            } else {
              for (const anch of [sharedStart, sharedEnd, sharedOppositeAnchor]) {
                if (!anch) continue;
                const ac = isHoriz ? anch[0] : anch[1];
                if (Math.abs(ov0 - ac) <= 4) ov0 += 10;
                if (Math.abs(ov1 - ac) <= 4) ov1 -= 10;
              }
            }

            const effOv = ov1 - ov0;
            if (effOv > 16 && effOv > worstOv) {
              worstOv = effOv;
              minDist = d;
            }
          };

          for (const sa of a.horiz) {
            for (const sb of b.horiz) {
              checkOverlapSeg(true, sa.y, sb.y, sa.x0, sa.x1, sa.dir, sb.x0, sb.x1, sb.dir);
            }
          }
          for (const sa of a.vert) {
            for (const sb of b.vert) {
              checkOverlapSeg(false, sa.x, sb.x, sa.y0, sa.y1, sa.dir, sb.y0, sb.y1, sb.dir);
            }
          }

          if (worstOv > 16) {
            const pairKey = a.id < b.id ? a.id + '|' + b.id : b.id + '|' + a.id;
            pushFinding(
              ctx,
              'error',
              'wire-collinear-overlap|' + pairKey,
              'link "' + a.id + '" and link "' + b.id + '" wires overlap collinearly (' + minDist.toFixed(1) + 'px apart over ' + Math.round(worstOv) + 'px)',
              worstOv
            );
          }
        }
      }
    },
  },

  // Redline ⑤: Group envelope dropping declared members or enclosing foreign intruders (`group-member-outside`, error)
  {
    id: 'group-member-outside',
    run(ctx) {
      const { svg } = ctx;
      if (!svg) return;

      const nodeMap = new Map();
      for (const node of svg.querySelectorAll('.node')) {
        if (resolveHidden(ctx, node)) continue;
        const id = node.getAttribute('data-id');
        if (!id) continue;
        const shapeEl = node.querySelector('.shape');
        if (!shapeEl || resolveHidden(ctx, shapeEl)) continue;
        const box = resolveBBox(ctx, shapeEl);
        if (!box || !(box.w > 0) || !(box.h > 0)) continue;
        const cls = node.classList;
        const isMarker = Boolean(cls && (cls.contains('s-brace') || cls.contains('s-dot')));
        nodeMap.set(id, {
          id,
          box,
          cx: box.x + box.w / 2,
          cy: box.y + box.h / 2,
          isMarker,
          dimmed: resolveDimmed(ctx, node),
        });
      }
      if (!nodeMap.size) return;

      const groupsById = new Map();
      for (const grp of svg.querySelectorAll('.group')) {
        if (resolveHidden(ctx, grp)) continue;
        const id = grp.getAttribute('data-id');
        if (!id) continue;
        const frame = grp.querySelector('.frame');
        if (!frame || resolveHidden(ctx, frame)) continue;
        const containsRaw = grp.getAttribute('data-contains') || '';
        const directIds = containsRaw.split(',').map(s => s.trim()).filter(Boolean);
        const dAttr = frame.getAttribute('d');
        const isOverlay = grp.getAttribute('data-overlay') === '1' || Boolean(dAttr);

        let poly = null;
        let bbox = null;
        if (dAttr) {
          const pls = parseSvgPathPolylines(dAttr, 4);
          if (pls.length && pls[0].length >= 3) {
            poly = pls[0];
            let x0 = Infinity;
            let y0 = Infinity;
            let x1 = -Infinity;
            let y1 = -Infinity;
            for (const [px, py] of poly) {
              if (px < x0) x0 = px;
              if (py < y0) y0 = py;
              if (px > x1) x1 = px;
              if (py > y1) y1 = py;
            }
            bbox = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
          }
        } else {
          const b = resolveBBox(ctx, frame);
          if (b && b.w > 2 && b.h > 2) {
            bbox = b;
            poly = [
              [b.x, b.y],
              [b.x + b.w, b.y],
              [b.x + b.w, b.y + b.h],
              [b.x, b.y + b.h],
            ];
          }
        }
        if (poly && bbox) {
          groupsById.set(id, {
            id,
            directIds,
            isOverlay,
            poly,
            bbox,
            dimmed: resolveDimmed(ctx, grp),
          });
        }
      }
      if (!groupsById.size) return;

      const strictlyContainsBox = (outer, inner) => (
        inner.x >= outer.x - 1.5 &&
        inner.y >= outer.y - 1.5 &&
        inner.x + inner.w <= outer.x + outer.w + 1.5 &&
        inner.y + inner.h <= outer.y + outer.h + 1.5
      );

      const collectTransitiveMembers = (gid, seen = new Set()) => {
        const out = new Set();
        if (seen.has(gid)) return out;
        seen.add(gid);
        const g = groupsById.get(gid);
        if (!g) return out;
        for (const cid of g.directIds) {
          out.add(cid);
          if (groupsById.has(cid)) {
            for (const subId of collectTransitiveMembers(cid, seen)) out.add(subId);
          }
        }
        return out;
      };

      const isOverview = ctx.stepIdx === 0;
      for (const g of groupsById.values()) {
        if (!g.directIds.length) continue;
        if (!isOverview && g.dimmed) continue;

        for (const mid of g.directIds) {
          const nInfo = nodeMap.get(mid);
          if (!nInfo) continue;
          const inBox =
            nInfo.cx >= g.bbox.x - 1.5 &&
            nInfo.cx <= g.bbox.x + g.bbox.w + 1.5 &&
            nInfo.cy >= g.bbox.y - 1.5 &&
            nInfo.cy <= g.bbox.y + g.bbox.h + 1.5;
          if (!inBox || !pointInPolygon(nInfo.cx, nInfo.cy, g.poly)) {
            pushFinding(
              ctx,
              'error',
              'group-member-outside|' + g.id + '|' + mid,
              'group "' + g.id + '" drops declared member "' + mid + '" outside its envelope',
              1
            );
          }
        }

        if (g.isOverlay) {
          const allMembers = collectTransitiveMembers(g.id);
          const memberNodes = [];
          for (const mid of allMembers) {
            const mn = nodeMap.get(mid);
            if (mn) memberNodes.push(mn);
          }
          for (const nInfo of nodeMap.values()) {
            if (nInfo.isMarker || allMembers.has(nInfo.id)) continue;
            if (!isOverview && nInfo.dimmed) continue;
            const isContainerRelated = memberNodes.some(
              mn => strictlyContainsBox(nInfo.box, mn.box) || strictlyContainsBox(mn.box, nInfo.box)
            );
            if (isContainerRelated) continue;
            if (
              nInfo.cx > g.bbox.x + 1.5 &&
              nInfo.cx < g.bbox.x + g.bbox.w - 1.5 &&
              nInfo.cy > g.bbox.y + 1.5 &&
              nInfo.cy < g.bbox.y + g.bbox.h - 1.5 &&
              pointInPolygon(nInfo.cx, nInfo.cy, g.poly)
            ) {
              pushFinding(
                ctx,
                'error',
                'group-member-outside|' + g.id + '|intruder:' + nInfo.id,
                'overlay group "' + g.id + '" erroneously encloses non-member node "' + nInfo.id + '"',
                1
              );
            }
          }
        }
      }
    },
  },
];

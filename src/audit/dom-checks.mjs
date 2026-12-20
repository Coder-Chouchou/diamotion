// Browser Shadow DOM layout audit entry point and `window.__dgAudit` probe registration.
// ZERO node:* imports, ZERO runtime dependencies, static named ESM only.
import {
  boxOverlapDims,
  diamondEdgeOverflow,
  overflowOutside,
  segHitsBox,
} from '../core/geometry.mjs';
import {
  computeSvgInv,
  createAuditContext,
  ellipseEdgeOverflow,
  pushFinding,
  resolveBBox,
  resolveHidden,
  resolveTexts,
  segBoxClipLen,
  shortTxt,
  waitTwoFrames,
} from './dom-helpers.mjs';
import { DOM_REDLINE_CHECKS } from './dom-redlines.mjs';
import {
  exportCleanSvgInDom,
  measureBareRedrawRect,
  measurePageHeight,
  normalizeComputedColor,
  prepareBareRedraw,
} from './svg-export.mjs';

export {
  createAuditContext,
  exportCleanSvgInDom,
  measureBareRedrawRect,
  measurePageHeight,
  normalizeComputedColor,
  prepareBareRedraw,
};

const BASE_DOM_CHECKS = [
  // 1. Player .err visible
  {
    id: 'player-err',
    run(ctx) {
      if (!ctx.root) return;
      const errEl = ctx.root.querySelector('.err');
      if (errEl && !errEl.hidden && (errEl.textContent || '').trim()) {
        pushFinding(
          ctx,
          'error',
          'player-err',
          'player error: ' + errEl.textContent.trim().replace(/\s+/g, ' ')
        );
      }
    },
  },

  // 2. Container horizontal overflow
  {
    id: 'wrap-overflow',
    run(ctx) {
      if (!ctx.root) return;
      const wrap = ctx.root.querySelector('.wrap');
      if (wrap && wrap.scrollWidth > wrap.clientWidth + 2) {
        const over = wrap.scrollWidth - wrap.clientWidth;
        pushFinding(
          ctx,
          'error',
          'wrap-overflow',
          'container .wrap horizontal overflow (' + wrap.scrollWidth + 'px > ' + wrap.clientWidth + 'px)',
          over
        );
      }
    },
  },

  // 3. <svg class="dg"> presence, rendered size, and viewBox
  {
    id: 'svg-bounds',
    run(ctx) {
      if (!ctx.root) {
        ctx.stop = true;
        return;
      }
      const svg = ctx.root.querySelector('svg.dg');
      if (!svg) {
        pushFinding(ctx, 'error', 'missing-svg', 'svg.dg element missing');
        ctx.stop = true;
        return;
      }
      const svgRect = svg.getBoundingClientRect();
      if (!(svgRect.width > 0) || !(svgRect.height > 0)) {
        pushFinding(
          ctx,
          'error',
          'svg-zero',
          'svg.dg has zero rendered size (' + svgRect.width + 'x' + svgRect.height + ')'
        );
        ctx.stop = true;
        return;
      }
      const vbb = svg.viewBox && svg.viewBox.baseVal;
      const camVb = (vbb && vbb.width > 0 && vbb.height > 0)
        ? { x: vbb.x, y: vbb.y, w: vbb.width, h: vbb.height }
        : null;
      if (!camVb) {
        pushFinding(ctx, 'error', 'svg-viewbox', 'svg.dg viewBox missing or zero');
        ctx.stop = true;
        return;
      }
      const pVb = ctx.player && ctx.player.fullViewBox;
      const fullVb = (
        pVb &&
        Number.isFinite(pVb.x) && Number.isFinite(pVb.y) &&
        Number.isFinite(pVb.w) && pVb.w > 0 &&
        Number.isFinite(pVb.h) && pVb.h > 0
      )
        ? { x: pVb.x, y: pVb.y, w: pVb.w, h: pVb.h }
        : { ...camVb };
      ctx.svg = svg;
      ctx.camVb = camVb;
      ctx.fullVb = fullVb;
      ctx.vb = fullVb;
      ctx.svgInv = computeSvgInv(svg);
    },
  },

  // 4. Actual text overflow inside nodes (chip .solid, diamond, circle/xor ellipse, rotated vertical labels)
  {
    id: 'node-text-overflow',
    run(ctx) {
      const { svg } = ctx;
      if (!svg) return;
      for (const node of svg.querySelectorAll('.node')) {
        if (resolveHidden(ctx, node)) continue;
        const cls = node.classList;
        if (cls && (cls.contains('s-brace') || cls.contains('s-dot') || cls.contains('s-bar'))) continue;
        const id = node.getAttribute('data-id') || '?';
        const lbl = node.querySelector('.lbl');
        if (!lbl || resolveHidden(ctx, lbl)) continue;
        const txt = (lbl.textContent || '').trim();
        if (!txt) continue;
        const isChip = Boolean(cls && cls.contains('s-chip'));
        const isDiamond = Boolean(cls && cls.contains('s-diamond'));
        const isCircle = Boolean(cls && cls.contains('s-circle'));
        const isXor = Boolean(cls && cls.contains('s-xor'));
        const isEllipse = isCircle || isXor;
        const boxEl = isChip
          ? (node.querySelector('.solid') || node.querySelector('.shape'))
          : node.querySelector('.shape');
        if (!boxEl) continue;
        const cBox = resolveBBox(ctx, boxEl);
        const lBox = resolveBBox(ctx, lbl);
        if (!cBox || !lBox) continue;

        let over = 0;
        let exceeded = false;
        if (isDiamond) {
          over = diamondEdgeOverflow(lBox, cBox);
          exceeded = over > 2;
        } else if (isEllipse) {
          const res = ellipseEdgeOverflow(lBox, cBox);
          over = res.over;
          exceeded = res.exceeded;
        } else {
          over = overflowOutside(lBox, cBox);
          exceeded = over > 2;
        }
        if (exceeded) {
          const what = isChip
            ? 'chip .solid'
            : isDiamond
              ? 'diamond'
              : isXor
                ? 'xor'
                : isCircle
                  ? 'circle'
                  : 'shape';
          pushFinding(
            ctx,
            'error',
            'node-overflow|' + id,
            'node "' + id + '" ("' + shortTxt(txt) + '") text overflows ' + what + ' by ' + over.toFixed(1) + 'px',
            over
          );
        }
      }
    },
  },

  // 5. Group label fit inside .frame (tolerance 3px; skips intentional top-outside / bottom-outside labels)
  {
    id: 'group-label-fit',
    run(ctx) {
      const { svg } = ctx;
      if (!svg) return;
      for (const grp of svg.querySelectorAll('.group')) {
        if (resolveHidden(ctx, grp)) continue;
        const lpAttr = grp.getAttribute('data-label-pos') || '';
        if (/-outside$/.test(lpAttr) || (grp.classList && grp.classList.contains('lp-outside'))) continue;
        const id = grp.getAttribute('data-id') || '?';
        const frame = grp.querySelector('.frame');
        const glbl = grp.querySelector('.glbl');
        if (!frame || resolveHidden(ctx, frame) || !glbl || resolveHidden(ctx, glbl)) continue;
        const txt = (glbl.textContent || '').trim();
        if (!txt) continue;
        const fBox = resolveBBox(ctx, frame);
        const gBox = resolveBBox(ctx, glbl);
        if (!fBox || !gBox) continue;
        if (gBox.y + gBox.h <= fBox.y + 1 || gBox.y >= fBox.y + fBox.h - 1) continue;
        const over = overflowOutside(gBox, fBox);
        if (over > 3) {
          pushFinding(
            ctx,
            'error',
            'group-label-fit|' + id,
            'group "' + id + '" ("' + shortTxt(txt) + '") label overflows frame by ' + over.toFixed(1) + 'px',
            over
          );
        }
      }
    },
  },

  // 6. Note checks (viewBox clip, note-note overlap, note-text overlap)
  {
    id: 'note-checks',
    run(ctx) {
      const { svg, vb } = ctx;
      if (!svg || !vb) return;

      const notes = [];
      for (const nt of svg.querySelectorAll('.note')) {
        if (resolveHidden(ctx, nt)) continue;
        const rect = nt.querySelector('rect');
        const txtEl = nt.querySelector('text');
        const box = rect ? resolveBBox(ctx, rect) : resolveBBox(ctx, nt);
        if (!box) continue;
        const txt = txtEl ? (txtEl.textContent || '').trim() : '';
        notes.push({ el: nt, box, text: txt });
      }

      for (const nt of notes) {
        const overVb = overflowOutside(nt.box, vb);
        if (overVb > 2) {
          pushFinding(
            ctx,
            'error',
            'note-clip|' + shortTxt(nt.text),
            'note "' + shortTxt(nt.text) + '" extends outside viewBox by ' + overVb.toFixed(1) + 'px',
            overVb
          );
        }
      }

      for (let i = 0; i < notes.length; i++) {
        for (let j = i + 1; j < notes.length; j++) {
          const a = notes[i];
          const b = notes[j];
          const { ox, oy } = boxOverlapDims(a.box, b.box);
          if (ox > 2 && oy > 2) {
            const pairKey = [shortTxt(a.text), shortTxt(b.text)].sort().join('|');
            pushFinding(
              ctx,
              'error',
              'note-note|' + pairKey,
              'note "' + shortTxt(a.text) + '" overlaps note "' + shortTxt(b.text) + '" (' + ox.toFixed(1) + 'x' + oy.toFixed(1) + 'px)',
              Math.min(ox, oy)
            );
          }
        }
      }

      const noteTargets = resolveTexts(ctx).filter(t => t.forNoteCheck);
      for (const nt of notes) {
        for (const t of noteTargets) {
          const { ox, oy } = boxOverlapDims(nt.box, t.box);
          if (ox > 3 && oy > 3) {
            const sev = t.dimmed ? 'warning' : 'error';
            const dimTag = t.dimmed ? 'dimmed ' : '';
            pushFinding(
              ctx,
              sev,
              'note-text|' + shortTxt(nt.text) + '|' + t.kind + ':' + t.id,
              'note "' + shortTxt(nt.text) + '" overlaps ' + dimTag + t.kind + ' "' + t.id + '" ("' + shortTxt(t.text) + '") (' + ox.toFixed(1) + 'x' + oy.toFixed(1) + 'px)',
              Math.min(ox, oy)
            );
          }
        }
      }
    },
  },

  // 7. Note leader-line crossing over visible non-dimmed text (excluding anchor element)
  {
    id: 'note-leader-cross',
    run(ctx) {
      const { svg } = ctx;
      if (!svg) return;
      const targets = resolveTexts(ctx).filter(t => t.forNoteCheck && !t.dimmed);
      if (!targets.length) return;

      for (const nt of svg.querySelectorAll('.note')) {
        if (resolveHidden(ctx, nt)) continue;
        const lead = nt.querySelector('line.lead') || nt.querySelector('.lead');
        if (!lead || resolveHidden(ctx, lead)) continue;
        const x1 = parseFloat(lead.getAttribute('x1'));
        const y1 = parseFloat(lead.getAttribute('y1'));
        const x2 = parseFloat(lead.getAttribute('x2'));
        const y2 = parseFloat(lead.getAttribute('y2'));
        if (
          !Number.isFinite(x1) || !Number.isFinite(y1) ||
          !Number.isFinite(x2) || !Number.isFinite(y2)
        ) {
          continue;
        }
        if (Math.hypot(x2 - x1, y2 - y1) <= 1) continue;
        const anchorId = nt.getAttribute('data-at') || lead.getAttribute('data-at') || null;
        const txtEl = nt.querySelector('text');
        const noteTxt = txtEl ? (txtEl.textContent || '').trim() : '';

        for (const t of targets) {
          if (anchorId && t.id === anchorId) continue;
          if (
            !anchorId &&
            x2 >= t.box.x - 2 && x2 <= t.box.x + t.box.w + 2 &&
            y2 >= t.box.y - 2 && y2 <= t.box.y + t.box.h + 2
          ) {
            continue;
          }
          if (segHitsBox(x1, y1, x2, y2, t.box, -1)) {
            const crossLen = segBoxClipLen(x1, y1, x2, y2, t.box, -1);
            pushFinding(
              ctx,
              'warning',
              'note-leader-cross|' + shortTxt(noteTxt) + '|' + t.kind + ':' + t.id,
              'note "' + shortTxt(noteTxt) + '" leader line crosses ' + t.kind + ' "' + t.id + '" ("' + shortTxt(t.text) + '")',
              crossLen > 0 ? crossLen : 1
            );
          }
        }
      }
    },
  },

  // 8. Visible text-text overlap (> 3 units in both X and Y, when both non-dimmed or step 0)
  {
    id: 'text-overlap',
    run(ctx) {
      if (!ctx.svg) return;
      const texts = resolveTexts(ctx);
      const isOverviewStep = ctx.stepIdx === 0;
      for (let i = 0; i < texts.length; i++) {
        for (let j = i + 1; j < texts.length; j++) {
          const a = texts[i];
          const b = texts[j];
          if (!isOverviewStep && (a.dimmed || b.dimmed)) continue;
          const { ox, oy } = boxOverlapDims(a.box, b.box);
          if (ox > 3 && oy > 3) {
            const ka = a.kind + ':' + a.id;
            const kb = b.kind + ':' + b.id;
            const pairKey = ka < kb ? ka + '|' + kb : kb + '|' + ka;
            pushFinding(
              ctx,
              'error',
              'text-overlap|' + pairKey,
              'text overlap: ' + a.kind + ' "' + a.id + '" ("' + shortTxt(a.text) + '") & ' + b.kind + ' "' + b.id + '" ("' + shortTxt(b.text) + '") (' + ox.toFixed(1) + 'x' + oy.toFixed(1) + 'px)',
              Math.min(ox, oy)
            );
          }
        }
      }
    },
  },

  // 9. Element clipping outside viewBox (> 4 units)
  {
    id: 'viewbox-clip',
    run(ctx) {
      const { svg, vb } = ctx;
      if (!svg || !vb) return;
      const clipReported = new Map();

      function checkClip(el, kind, id) {
        if (!el || resolveHidden(ctx, el)) return;
        const box = resolveBBox(ctx, el);
        if (!box) return;
        const over = overflowOutside(box, vb);
        if (over > 4) {
          const k = kind + ':' + id;
          const prev = clipReported.get(k);
          if (!prev || over > prev.over) {
            clipReported.set(k, { kind, id, over });
          }
        }
      }

      for (const node of svg.querySelectorAll('.node')) {
        if (resolveHidden(ctx, node)) continue;
        const id = node.getAttribute('data-id') || '?';
        checkClip(node.querySelector('.shape'), 'node', id);
        checkClip(node.querySelector('.lbl'), 'node', id);
      }
      for (const grp of svg.querySelectorAll('.group')) {
        if (resolveHidden(ctx, grp)) continue;
        const id = grp.getAttribute('data-id') || '?';
        checkClip(grp.querySelector('.frame'), 'group', id);
        checkClip(grp.querySelector('.glbl'), 'group', id);
      }
      for (const lnk of svg.querySelectorAll('.link')) {
        if (resolveHidden(ctx, lnk)) continue;
        const id = lnk.getAttribute('data-id') || '?';
        for (const w of lnk.querySelectorAll('.wire, .arrow, .llbl')) {
          checkClip(w, 'link', id);
        }
      }
      for (const lbl of svg.querySelectorAll('.label')) {
        const id = lbl.closest('[data-id]')?.getAttribute('data-id') || '?';
        checkClip(lbl, 'label', id);
      }
      for (const wv of svg.querySelectorAll('.wave')) {
        if (resolveHidden(ctx, wv)) continue;
        const id = wv.getAttribute('data-id') || '?';
        for (const part of wv.querySelectorAll('.wave-track, path, polygon, line, rect, .wave-rail-lbl, .wave-lbl')) {
          checkClip(part, 'wave', id);
        }
      }
      for (const part of svg.querySelectorAll('.L-wave-grid .wave-grid, .L-wave-grid .wave-tick')) {
        checkClip(part, 'wave-grid', 'grid');
      }
      let tkClipIdx = 0;
      for (const tk of svg.querySelectorAll('.token')) {
        if (resolveHidden(ctx, tk)) continue;
        const tEl = tk.querySelector('text');
        const txt = tEl ? (tEl.textContent || '').trim() : '';
        const id = txt ? shortTxt(txt) : '#' + (++tkClipIdx);
        for (const part of tk.querySelectorAll('rect, circle, text')) {
          checkClip(part, 'token', id);
        }
      }
      let bdClipIdx = 0;
      for (const bd of svg.querySelectorAll('.badge')) {
        if (resolveHidden(ctx, bd)) continue;
        const tEl = bd.querySelector('text');
        const txt = tEl ? (tEl.textContent || '').trim() : '';
        const id = (bd.getAttribute('data-at') || '') + '#' + (txt || (++bdClipIdx));
        for (const part of bd.querySelectorAll('rect, text')) {
          checkClip(part, 'badge', id);
        }
      }
      let regClipIdx = 0;
      for (const rg of svg.querySelectorAll('.region')) {
        if (resolveHidden(ctx, rg)) continue;
        const id = '#' + (++regClipIdx);
        for (const part of rg.querySelectorAll('rect')) {
          checkClip(part, 'region', id);
        }
      }
      for (const [k, info] of clipReported) {
        pushFinding(
          ctx,
          'error',
          'vb-clip|' + k,
          info.kind + ' "' + info.id + '" clips outside viewBox by ' + info.over.toFixed(1) + 'px',
          info.over
        );
      }
    },
  },

  // 10. Active camera viewport check: focused nodes/waves and visible notes must fit inside camVb
  {
    id: 'camera-focus-clipped',
    run(ctx) {
      const { svg, fullVb, camVb } = ctx;
      if (!svg || !fullVb || !camVb) return;
      if (!(camVb.w < fullVb.w - 1 || camVb.h < fullVb.h - 1)) return;

      for (const node of svg.querySelectorAll('.node.is-focus')) {
        if (resolveHidden(ctx, node)) continue;
        const id = node.getAttribute('data-id') || '?';
        let maxOver = 0;
        for (const part of [node.querySelector('.shape'), node.querySelector('.lbl')]) {
          if (!part || resolveHidden(ctx, part)) continue;
          const box = resolveBBox(ctx, part);
          if (!box) continue;
          const over = overflowOutside(box, camVb);
          if (over > maxOver) maxOver = over;
        }
        if (maxOver > 2) {
          pushFinding(
            ctx,
            'error',
            'camera-focus-clipped|node:' + id,
            'focused node "' + id + '" clipped by camera viewBox by ' + maxOver.toFixed(1) + 'px',
            maxOver
          );
        }
      }

      for (const wv of svg.querySelectorAll('.wave.is-focus')) {
        if (resolveHidden(ctx, wv)) continue;
        const id = wv.getAttribute('data-id') || '?';
        let maxOver = 0;
        for (const part of wv.querySelectorAll('.wave-track, .wave-rail-lbl')) {
          if (!part || resolveHidden(ctx, part)) continue;
          const box = resolveBBox(ctx, part);
          if (!box) continue;
          const over = overflowOutside(box, camVb);
          if (over > maxOver) maxOver = over;
        }
        if (maxOver > 2) {
          pushFinding(
            ctx,
            'error',
            'camera-focus-clipped|wave:' + id,
            'focused wave "' + id + '" clipped by camera viewBox by ' + maxOver.toFixed(1) + 'px',
            maxOver
          );
        }
      }

      for (const nt of svg.querySelectorAll('.note')) {
        if (resolveHidden(ctx, nt)) continue;
        const rect = nt.querySelector('rect');
        const txtEl = nt.querySelector('text');
        const box = rect ? resolveBBox(ctx, rect) : resolveBBox(ctx, nt);
        if (!box) continue;
        const txt = txtEl ? (txtEl.textContent || '').trim() : '';
        const over = overflowOutside(box, camVb);
        if (over > 2) {
          pushFinding(
            ctx,
            'error',
            'camera-focus-clipped|note:' + shortTxt(txt),
            'note "' + shortTxt(txt) + '" clipped by camera viewBox by ' + over.toFixed(1) + 'px',
            over
          );
        }
      }
    },
  },
];

/**
 * Ordered Shadow DOM layout checks executed per step.
 * Structural checks set `ctx.stop = true` when SVG geometry cannot be inspected further.
 */
export const DOM_AUDIT_CHECKS = [
  ...BASE_DOM_CHECKS,
  ...DOM_REDLINE_CHECKS,
];

/**
 * Switch <dg-player> to (si, stepIdx), settle fonts + 2 rAFs, and run all DOM_AUDIT_CHECKS.
 */
export async function auditStepInDom(si = 0, stepIdx = 0) {
  const p = document.querySelector('dg-player');
  if (!p) {
    return {
      findings: [{ severity: 'error', key: 'no-player', message: '<dg-player> element not found', metric: 0 }],
    };
  }
  if (typeof p.goto === 'function') {
    try {
      p.goto(si, stepIdx);
    } catch (e) {
      return {
        findings: [{
          severity: 'error',
          key: 'goto-throw',
          message: 'player.goto threw: ' + ((e && e.message) || String(e)),
          metric: 0,
        }],
      };
    }
  }
  if (document.fonts && document.fonts.ready) await document.fonts.ready;
  await waitTwoFrames();

  const findings = [];
  const root = p.shadowRoot;
  if (!root) {
    findings.push({ severity: 'error', key: 'no-shadow', message: 'dg-player has no shadowRoot', metric: 0 });
    return { findings };
  }

  const ctx = createAuditContext(root, stepIdx, findings, p);
  for (const check of DOM_AUDIT_CHECKS) {
    check.run(ctx);
    if (ctx.stop) break;
  }
  return { findings };
}

if (typeof globalThis !== 'undefined' && typeof globalThis.window !== 'undefined') {
  globalThis.__dgAudit = {
    auditStep: auditStepInDom,
    exportCleanSvg: exportCleanSvgInDom,
    prepareBareRedraw,
    measureBareRedrawRect,
    measurePageHeight,
  };
}

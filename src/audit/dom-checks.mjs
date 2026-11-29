// Pure browser Shadow DOM audit checks and bare-redraw DOM helpers.
// Imports ONLY from ../core/geometry.mjs (zero runtime dependencies, static named ESM only).
import {
  boxOverlapDims,
  overflowOutside,
  diamondEdgeOverflow,
  getSvgBBox,
  segHitsBox,
} from '../core/geometry.mjs';

function ellipseEdgeOverflow(inner, outer) {
  let over = overflowOutside(inner, outer);
  let exceeded = over > 2;
  if (outer.w > 0 && outer.h > 0) {
    const cx = outer.x + outer.w / 2;
    const cy = outer.y + outer.h / 2;
    const rx = outer.w / 2;
    const ry = outer.h / 2;
    const corners = [
      [inner.x, inner.y],
      [inner.x + inner.w, inner.y],
      [inner.x, inner.y + inner.h],
      [inner.x + inner.w, inner.y + inner.h],
    ];
    for (const [px, py] of corners) {
      const nx = (px - cx) / rx;
      const ny = (py - cy) / ry;
      const q = nx * nx + ny * ny;
      if (q > 1.05) {
        exceeded = true;
        const dist = Math.hypot(px - cx, py - cy) * (1 - 1 / Math.sqrt(q));
        if (dist > over) over = dist;
      }
    }
  }
  return { over: Math.max(over, 0), exceeded };
}

function segBoxClipLen(ax, ay, bx, by, rect, margin = 0) {
  const rx0 = rect.x - margin;
  const ry0 = rect.y - margin;
  const rx1 = rect.x + rect.w + margin;
  const ry1 = rect.y + rect.h + margin;
  let t0 = 0;
  let t1 = 1;
  const dx = bx - ax;
  const dy = by - ay;
  const clip = (p, q) => {
    if (Math.abs(p) < 1e-9) return q >= 0;
    const t = q / p;
    if (p < 0) {
      if (t > t1) return false;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return false;
      if (t < t1) t1 = t;
    }
    return true;
  };
  if (
    clip(-dx, ax - rx0) &&
    clip(dx, rx1 - ax) &&
    clip(-dy, ay - ry0) &&
    clip(dy, ry1 - ay) &&
    t0 <= t1
  ) {
    return Math.hypot(dx, dy) * (t1 - t0);
  }
  return 0;
}

function shortTxt(s) {
  const clean = String(s || '').replace(/\s+/g, ' ').trim();
  return clean.length > 42 ? clean.slice(0, 39) + '...' : clean;
}

function waitTwoFrames() {
  if (typeof requestAnimationFrame !== 'function') return Promise.resolve();
  return new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
}

function computeSvgInv(svg) {
  if (!svg || typeof svg.getScreenCTM !== 'function') return null;
  try {
    const svgCtm = svg.getScreenCTM();
    return svgCtm && typeof svgCtm.inverse === 'function' ? svgCtm.inverse() : null;
  } catch {
    return null;
  }
}

function isHidden(el, svg) {
  if (!el) return true;
  let cur = el;
  while (cur && cur !== svg) {
    if (cur.classList && cur.classList.contains('is-hidden')) return true;
    cur = cur.parentElement;
  }
  const getCS = typeof getComputedStyle === 'function' ? getComputedStyle : null;
  const cs = getCS ? getCS(el) : null;
  if (cs) {
    if (cs.display === 'none' || cs.visibility === 'hidden') return true;
    const op = parseFloat(cs.opacity);
    if (!Number.isNaN(op) && op <= 0.001) return true;
  }
  return false;
}

function isDimmed(el, svg) {
  let cur = el;
  while (cur && cur !== svg) {
    if (cur.classList && cur.classList.contains('is-dim')) return true;
    cur = cur.parentElement;
  }
  return false;
}

function pushFinding(ctx, severity, key, message, metric = 0) {
  if (typeof ctx.push === 'function') {
    ctx.push(severity, key, message, metric);
  } else {
    ctx.findings.push({ severity, key, message, metric });
  }
}

function resolveBBox(ctx, el) {
  if (typeof ctx.svgBBox === 'function') return ctx.svgBBox(el);
  return getSvgBBox(ctx.svg, ctx.svgInv || null, el);
}

function resolveHidden(ctx, el) {
  if (typeof ctx.isHidden === 'function') return ctx.isHidden(el);
  return isHidden(el, ctx.svg);
}

function resolveDimmed(ctx, el) {
  if (typeof ctx.isDimmed === 'function') return ctx.isDimmed(el);
  return isDimmed(el, ctx.svg);
}

function collectVisibleTexts(ctx) {
  const { svg } = ctx;
  const texts = [];
  if (!svg) return texts;

  function collectText(el, kind, id, forNoteCheck) {
    if (!el || resolveHidden(ctx, el)) return;
    const txt = (el.textContent || '').trim();
    if (!txt) return;
    const box = resolveBBox(ctx, el);
    if (!box) return;
    texts.push({
      el,
      box,
      kind,
      id,
      text: txt,
      dimmed: resolveDimmed(ctx, el),
      forNoteCheck,
    });
  }

  for (const el of svg.querySelectorAll('.node .lbl')) {
    const pNode = el.closest('.node');
    collectText(el, 'node', pNode?.getAttribute('data-id') || '?', true);
  }
  for (const el of svg.querySelectorAll('.group .glbl')) {
    const pGrp = el.closest('.group');
    collectText(el, 'group', pGrp?.getAttribute('data-id') || '?', true);
  }
  for (const el of svg.querySelectorAll('.link .llbl')) {
    const pLnk = el.closest('.link');
    collectText(el, 'link', pLnk?.getAttribute('data-id') || '?', true);
  }
  for (const el of svg.querySelectorAll('.label')) {
    const pEl = el.closest('[data-id]');
    collectText(el, 'label', pEl?.getAttribute('data-id') || '?', true);
  }
  for (const el of svg.querySelectorAll('.wave .wave-rail-lbl, .wave .wave-lbl')) {
    const pWave = el.closest('.wave');
    collectText(el, 'wave', pWave?.getAttribute('data-id') || '?', true);
  }
  let tokIdx = 0;
  for (const el of svg.querySelectorAll('.token text')) {
    const txt = (el.textContent || '').trim();
    collectText(el, 'token', txt ? 'token:' + shortTxt(txt) : 'token#' + (++tokIdx), false);
  }
  let bdIdx = 0;
  for (const el of svg.querySelectorAll('.badge text')) {
    const pBd = el.closest('.badge');
    const txt = (el.textContent || '').trim();
    const at = pBd?.getAttribute('data-at') || '';
    collectText(el, 'badge', at ? `${at}#${txt || (++bdIdx)}` : 'badge#' + (++bdIdx), true);
  }
  return texts;
}

function resolveTexts(ctx) {
  if (typeof ctx.getTexts === 'function') return ctx.getTexts();
  if (!ctx.texts) ctx.texts = collectVisibleTexts(ctx);
  return ctx.texts;
}

/**
 * Create a mutable execution context shared across DOM_AUDIT_CHECKS for one step.
 */
export function createAuditContext(root, stepIdx = 0, findings = []) {
  const ctx = {
    root,
    stepIdx,
    findings,
    svg: null,
    vb: null,
    svgInv: null,
    texts: null,
    stop: false,
    push(severity, key, message, metric = 0) {
      findings.push({ severity, key, message, metric });
    },
    svgBBox(el) {
      return getSvgBBox(ctx.svg, ctx.svgInv, el);
    },
    isHidden(el) {
      return isHidden(el, ctx.svg);
    },
    isDimmed(el) {
      return isDimmed(el, ctx.svg);
    },
    getTexts() {
      if (!ctx.texts) ctx.texts = collectVisibleTexts(ctx);
      return ctx.texts;
    },
  };
  return ctx;
}

/**
 * Ordered Shadow DOM layout checks executed per step.
 * Structural checks set `ctx.stop = true` when SVG geometry cannot be inspected further.
 */
export const DOM_AUDIT_CHECKS = [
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
      const vb = (vbb && vbb.width > 0 && vbb.height > 0)
        ? { x: vbb.x, y: vbb.y, w: vbb.width, h: vbb.height }
        : null;
      if (!vb) {
        pushFinding(ctx, 'error', 'svg-viewbox', 'svg.dg viewBox missing or zero');
        ctx.stop = true;
        return;
      }
      ctx.svg = svg;
      ctx.vb = vb;
      ctx.svgInv = computeSvgInv(svg);
    },
  },

  // 4. Actual text overflow inside nodes (real SVG shape bbox: chip .solid, diamond, circle/xor ellipse, rotated vertical labels)
  {
    id: 'node-text-overflow',
    run(ctx) {
      const { svg } = ctx;
      if (!svg) return;
      for (const node of svg.querySelectorAll('.node')) {
        if (resolveHidden(ctx, node)) continue;
        const cls = node.classList;
        // Labels sit outside or are absent for brace / dot shapes.
        if (cls && (cls.contains('s-brace') || cls.contains('s-dot'))) continue;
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
        // Geometric outside-label guard: top-outside sits strictly above frame, bottom-outside strictly below.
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
          // Fallback when data-at is absent: skip if anchor tip (x2, y2) lands on this text box itself.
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

  const ctx = createAuditContext(root, stepIdx, findings);
  for (const check of DOM_AUDIT_CHECKS) {
    check.run(ctx);
    if (ctx.stop) break;
  }
  return { findings };
}

/**
 * Measure rendered page height for beyond-viewport screenshot capture.
 */
export function measurePageHeight() {
  const p = document.querySelector('.page') || document.body;
  const r = p.getBoundingClientRect();
  return Math.ceil(Math.max(r.bottom + 20, document.documentElement.scrollHeight));
}

/**
 * Prepare a crisp bare-diagram paper view (chrome="none", still, step 0) for redraw capture.
 * Mutates page chrome in-place — call strictly after all theme/scene/step audits complete.
 */
export async function prepareBareRedraw() {
  const cls = String(document.body.className || '')
    .replace(/\bdg-theme-\S+/g, '')
    .replace(/\bdg-still\b/g, '')
    .trim();
  document.body.className = (cls ? cls + ' ' : '') + 'dg-still dg-theme-paper';
  if (document.body.classList) document.body.classList.add('dg-still');
  if (typeof getComputedStyle === 'function') void getComputedStyle(document.body).backgroundColor;
  const bar = document.querySelector('.bar');
  if (bar) bar.style.display = 'none';
  document.documentElement.style.margin = '0';
  document.documentElement.style.padding = '0';
  document.body.style.margin = '0';
  document.body.style.padding = '0';
  document.body.style.minHeight = '0';
  document.body.style.background = '#ffffff';
  const page = document.querySelector('.page');
  if (page) {
    page.style.maxWidth = 'none';
    page.style.margin = '0';
    page.style.padding = '0';
  }
  const p = document.querySelector('dg-player');
  if (!p || !p.shadowRoot) return null;
  p.setAttribute('chrome', 'none');
  p.setAttribute('still', '');
  p.style.setProperty('--dg-max-h', 'none');
  if (typeof p.resetZoom === 'function') p.resetZoom();
  if (typeof p.goto === 'function') p.goto(0, 0);
  const stage = p.shadowRoot.querySelector('.stage');
  if (stage) stage.style.padding = '0';
  const svg = p.shadowRoot.querySelector('svg.dg');
  if (!svg) return null;
  if (document.fonts && document.fonts.ready) await document.fonts.ready;
  await waitTwoFrames();
  const vbb = svg.viewBox && svg.viewBox.baseVal;
  if (!vbb || !(vbb.width > 0) || !(vbb.height > 0)) return null;
  const maxW = 1200;
  const maxH = 1600;
  const scale = Math.min(maxW / vbb.width, maxH / vbb.height);
  const targetW = Math.max(100, Math.round(vbb.width * scale));
  const targetH = Math.max(100, Math.round(vbb.height * scale));
  svg.style.width = targetW + 'px';
  svg.style.height = targetH + 'px';
  svg.style.maxHeight = 'none';
  svg.style.margin = '0';
  await waitTwoFrames();
  const rect = svg.getBoundingClientRect();
  return { targetW, targetH, x: rect.x, y: rect.y, w: rect.width, h: rect.height };
}

/**
 * Measure the current rendered bounding rect of svg.dg after viewport resize.
 */
export function measureBareRedrawRect() {
  const svg = document.querySelector('dg-player')?.shadowRoot?.querySelector('svg.dg');
  if (!svg) return null;
  const r = svg.getBoundingClientRect();
  return { x: r.x, y: r.y, width: r.width, height: r.height };
}

if (typeof globalThis !== 'undefined' && typeof globalThis.window !== 'undefined') {
  globalThis.__dgAudit = {
    auditStep: auditStepInDom,
    prepareBareRedraw,
    measureBareRedrawRect,
    measurePageHeight,
  };
}

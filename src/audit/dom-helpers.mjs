// Pure browser Shadow DOM measurement, visibility, text collection, and audit context helpers.
// ZERO node:* imports, ZERO runtime dependencies, static named ESM only.
import { getSvgBBox, overflowOutside } from '../core/geometry.mjs';

export function ellipseEdgeOverflow(inner, outer) {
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

export function segBoxClipLen(ax, ay, bx, by, rect, margin = 0) {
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

export function shortTxt(s) {
  const clean = String(s || '').replace(/\s+/g, ' ').trim();
  return clean.length > 42 ? clean.slice(0, 39) + '...' : clean;
}

export function waitTwoFrames() {
  if (typeof requestAnimationFrame !== 'function') return Promise.resolve();
  return new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
}

export function computeSvgInv(svg) {
  if (!svg || typeof svg.getScreenCTM !== 'function') return null;
  try {
    const svgCtm = svg.getScreenCTM();
    return svgCtm && typeof svgCtm.inverse === 'function' ? svgCtm.inverse() : null;
  } catch {
    return null;
  }
}

export function isHidden(el, svg) {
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

export function isDimmed(el, svg) {
  let cur = el;
  while (cur && cur !== svg) {
    if (cur.classList && cur.classList.contains('is-dim')) return true;
    cur = cur.parentElement;
  }
  return false;
}

export function pushFinding(ctx, severity, key, message, metric = 0) {
  if (typeof ctx.push === 'function') {
    ctx.push(severity, key, message, metric);
  } else {
    ctx.findings.push({ severity, key, message, metric });
  }
}

export function resolveBBox(ctx, el) {
  if (typeof ctx.svgBBox === 'function') return ctx.svgBBox(el);
  return getSvgBBox(ctx.svg, ctx.svgInv || null, el);
}

export function resolveHidden(ctx, el) {
  if (typeof ctx.isHidden === 'function') return ctx.isHidden(el);
  return isHidden(el, ctx.svg);
}

export function resolveDimmed(ctx, el) {
  if (typeof ctx.isDimmed === 'function') return ctx.isDimmed(el);
  return isDimmed(el, ctx.svg);
}

export function collectVisibleTexts(ctx) {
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

export function resolveTexts(ctx) {
  if (typeof ctx.getTexts === 'function') return ctx.getTexts();
  if (!ctx.texts) ctx.texts = collectVisibleTexts(ctx);
  return ctx.texts;
}

/**
 * Create a mutable execution context shared across DOM_AUDIT_CHECKS for one step.
 */
export function createAuditContext(root, stepIdx = 0, findings = [], player = null) {
  const ctx = {
    root,
    player: player || (root && root.host) || null,
    stepIdx,
    findings,
    svg: null,
    vb: null,
    fullVb: null,
    camVb: null,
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

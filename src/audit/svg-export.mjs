// Bare-redraw viewport helpers and computed-style `#rrggbb` standalone SVG baker.
// ZERO node:* imports, ZERO runtime dependencies, static named ESM only.
import {
  getSvgBBox,
  parseSvgPathPolylines,
  segHitsBox,
} from '../core/geometry.mjs';
import {
  computeSvgInv,
  isHidden,
  waitTwoFrames,
} from './dom-helpers.mjs';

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
  if (typeof p.goto === 'function') p.goto(0, 0);
  if (typeof p.resetZoom === 'function') p.resetZoom();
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

/**
 * Normalize any CSS computed color (`rgb()`, `rgba()`, `color(srgb ...)`, `#hex`, `transparent`, `none`)
 * into pure SVG 1.1 `#rrggbb` + alpha (`0..1`), eliminating all `var(--*)`, `color-mix()`, and `color(srgb)`.
 */
export function normalizeComputedColor(raw) {
  if (!raw) return { none: true, hex: 'none', alpha: 0 };
  const s = String(raw).trim().toLowerCase();
  if (!s || s === 'none' || s === 'transparent') return { none: true, hex: 'none', alpha: 0 };

  const toHex2 = n => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  const roundAlpha = a => Math.round(Math.max(0, Math.min(1, a)) * 1000) / 1000;

  if (s.startsWith('#')) {
    if (s.length === 4) {
      const hex = '#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3];
      return { none: false, hex, alpha: 1 };
    }
    if (s.length === 7) return { none: false, hex: s, alpha: 1 };
    if (s.length === 9) {
      const a = roundAlpha(parseInt(s.slice(7, 9), 16) / 255);
      if (a <= 0.001) return { none: true, hex: 'none', alpha: 0 };
      return { none: false, hex: s.slice(0, 7), alpha: a };
    }
  }

  const rgbMatch = s.match(/^rgba?\(\s*([+-]?\d*\.?\d+%?)[\s,]+([+-]?\d*\.?\d+%?)[\s,]+([+-]?\d*\.?\d+%?)(?:\s*[,/]\s*([+-]?\d*\.?\d+%?))?\s*\)$/);
  if (rgbMatch) {
    const parseChan = v => (v.endsWith('%') ? (parseFloat(v) / 100) * 255 : parseFloat(v));
    const parseAlp = v => (v == null ? 1 : (v.endsWith('%') ? parseFloat(v) / 100 : parseFloat(v)));
    const alpha = roundAlpha(parseAlp(rgbMatch[4]));
    if (alpha <= 0.001) return { none: true, hex: 'none', alpha: 0 };
    const hex = '#' + toHex2(parseChan(rgbMatch[1])) + toHex2(parseChan(rgbMatch[2])) + toHex2(parseChan(rgbMatch[3]));
    return { none: false, hex, alpha };
  }

  const srgbMatch = s.match(/^color\(\s*srgb(?:-linear)?\s+([+-]?\d*\.?\d+%?)\s+([+-]?\d*\.?\d+%?)\s+([+-]?\d*\.?\d+%?)(?:\s*\/\s*([+-]?\d*\.?\d+%?))?\s*\)$/);
  if (srgbMatch) {
    const parseUnit = v => (v.endsWith('%') ? (parseFloat(v) / 100) * 255 : parseFloat(v) * 255);
    const parseAlp = v => (v == null ? 1 : (v.endsWith('%') ? parseFloat(v) / 100 : parseFloat(v)));
    const alpha = roundAlpha(parseAlp(srgbMatch[4]));
    if (alpha <= 0.001) return { none: true, hex: 'none', alpha: 0 };
    const hex = '#' + toHex2(parseUnit(srgbMatch[1])) + toHex2(parseUnit(srgbMatch[2])) + toHex2(parseUnit(srgbMatch[3]));
    return { none: false, hex, alpha };
  }

  return { none: false, hex: '#000000', alpha: 1 };
}

/**
 * Clone live rendered `<svg class="dg">`, strip interactive/invisible helpers, bake all computed
 * theme styles into standard `#rrggbb` XML attributes (zero `var(--*)`, zero `color-mix()`),
 * replace `paint-order: stroke` text halos with PPT/Figma-safe text + optional knockout rects,
 * and return standalone SVG markup.
 */
export function exportCleanSvgInDom({ bg = 'solid', useFullViewBox = false } = {}) {
  const player = document.querySelector('dg-player');
  const root = player && player.shadowRoot;
  const origSvg = root && root.querySelector('svg.dg');
  if (!origSvg) return null;

  const vbb = origSvg.viewBox && origSvg.viewBox.baseVal;
  const fullVb = useFullViewBox && player && player.fullViewBox;
  const srcVb = (
    fullVb &&
    Number.isFinite(fullVb.x) && Number.isFinite(fullVb.y) &&
    Number.isFinite(fullVb.w) && fullVb.w > 0 &&
    Number.isFinite(fullVb.h) && fullVb.h > 0
  )
    ? { x: fullVb.x, y: fullVb.y, width: fullVb.w, height: fullVb.h }
    : vbb;
  if (!srcVb || !(srcVb.width > 0) || !(srcVb.height > 0)) return null;
  const r1 = v => Math.round(v * 10) / 10;
  const r2 = v => Math.round(v * 100) / 100;
  const vb = { x: r1(srcVb.x), y: r1(srcVb.y), w: r1(srcVb.width), h: r1(srcVb.height) };

  const stageEl = root.querySelector('.stage');
  const stageBgInfo = normalizeComputedColor(
    (stageEl && typeof getComputedStyle === 'function' ? getComputedStyle(stageEl).backgroundColor : '') || '#ffffff'
  );
  const stageBgHex = stageBgInfo.none ? '#ffffff' : stageBgInfo.hex;
  const svgInv = computeSvgInv(origSvg);

  const strokePolys = [];
  for (const strokeEl of origSvg.querySelectorAll('.link .wire, .wave .wave-hatch, .wave .wave-stroke, .group:not(.b-none) .frame')) {
    if (isHidden(strokeEl, origSvg)) continue;
    const tag = (strokeEl.tagName || '').toLowerCase();
    if (tag === 'rect') {
      const b = getSvgBBox(origSvg, svgInv, strokeEl);
      if (b && b.w > 2 && b.h > 2) {
        strokePolys.push([[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h], [b.x, b.y]]);
      }
    } else {
      const d = strokeEl.getAttribute('d') || '';
      for (const pl of parseSvgPathPolylines(d, 8)) {
        if (pl.length >= 2) strokePolys.push(pl);
      }
    }
  }

  const cloneSvg = origSvg.cloneNode(true);
  cloneSvg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  cloneSvg.setAttribute('viewBox', `${vb.x} ${vb.y} ${vb.w} ${vb.h}`);
  cloneSvg.setAttribute('width', String(vb.w));
  cloneSvg.setAttribute('height', String(vb.h));
  cloneSvg.removeAttribute('style');
  cloneSvg.removeAttribute('class');

  const SHAPE_TAGS = new Set(['rect', 'path', 'polygon', 'polyline', 'circle', 'ellipse', 'line']);
  const STRIP_ATTRS = ['style', 'data-tip', 'data-from', 'data-to', 'data-label-pos', 'data-contains', 'data-overlay', 'data-at', 'part'];

  function bakeSubtree(origEl, cloneEl) {
    const origKids = Array.from(origEl.children || []);
    const cloneKids = Array.from(cloneEl.children || []);

    for (let i = 0; i < origKids.length; i++) {
      const oChild = origKids[i];
      const cChild = cloneKids[i];
      if (!oChild || !cChild) continue;

      const cls = oChild.classList;
      if (cls && (cls.contains('hit') || cls.contains('is-hidden') || cls.contains('wave-track'))) {
        cChild.remove();
        continue;
      }

      const cs = typeof getComputedStyle === 'function' ? getComputedStyle(oChild) : null;
      if (cs) {
        if (cs.display === 'none' || cs.visibility === 'hidden') {
          cChild.remove();
          continue;
        }
        const op = parseFloat(cs.opacity);
        if (!Number.isNaN(op) && op <= 0.002) {
          cChild.remove();
          continue;
        }
      }

      const tag = (oChild.tagName || '').toLowerCase();
      for (const a of STRIP_ATTRS) cChild.removeAttribute(a);
      cChild.removeAttribute('class');

      if (cs) {
        const op = parseFloat(cs.opacity);
        if (!Number.isNaN(op) && op < 0.998) {
          cChild.setAttribute('opacity', String(r2(op)));
        }
      }

      if (SHAPE_TAGS.has(tag) && cs) {
        const fillC = normalizeComputedColor(cs.fill);
        const strokeC = normalizeComputedColor(cs.stroke);
        const sw = parseFloat(cs.strokeWidth) || 0;
        const hasStroke = !strokeC.none && sw > 0.01;

        if (fillC.none && !hasStroke) {
          cChild.remove();
          continue;
        }

        if (fillC.none) {
          cChild.setAttribute('fill', 'none');
          cChild.removeAttribute('fill-opacity');
        } else {
          cChild.setAttribute('fill', fillC.hex);
          if (fillC.alpha < 0.998) cChild.setAttribute('fill-opacity', String(r2(fillC.alpha)));
          else cChild.removeAttribute('fill-opacity');
        }

        if (!hasStroke) {
          cChild.setAttribute('stroke', 'none');
          cChild.removeAttribute('stroke-width');
          cChild.removeAttribute('stroke-opacity');
          cChild.removeAttribute('stroke-dasharray');
        } else {
          cChild.setAttribute('stroke', strokeC.hex);
          cChild.setAttribute('stroke-width', String(r2(sw)));
          if (strokeC.alpha < 0.998) cChild.setAttribute('stroke-opacity', String(r2(strokeC.alpha)));
          else cChild.removeAttribute('stroke-opacity');

          const dash = cs.strokeDasharray;
          if (dash && dash !== 'none') {
            const cleanDash = dash.replace(/px/g, '').replace(/,\s*/g, ' ').trim();
            if (cleanDash) cChild.setAttribute('stroke-dasharray', cleanDash);
          } else {
            cChild.removeAttribute('stroke-dasharray');
          }
          if (cs.strokeLinecap && cs.strokeLinecap !== 'butt') {
            cChild.setAttribute('stroke-linecap', cs.strokeLinecap);
          }
          if (cs.strokeLinejoin && cs.strokeLinejoin !== 'miter') {
            cChild.setAttribute('stroke-linejoin', cs.strokeLinejoin);
          }
        }

        if (tag === 'rect') {
          const attrRx = cChild.getAttribute('rx');
          if (attrRx == null || attrRx === '') {
            const rxVal = parseFloat(cs.rx);
            if (rxVal > 0.1) cChild.setAttribute('rx', String(r1(rxVal)));
          }
        }
      } else if ((tag === 'text' || tag === 'tspan') && cs) {
        const txtContent = (oChild.textContent || '').trim();
        if (tag === 'text' && !txtContent) {
          cChild.remove();
          continue;
        }

        const fillC = normalizeComputedColor(cs.fill);
        const cssFillOp = parseFloat(cs.fillOpacity);
        const effAlpha = !Number.isNaN(cssFillOp) ? fillC.alpha * cssFillOp : fillC.alpha;
        cChild.setAttribute('fill', fillC.none ? '#15181d' : fillC.hex);
        if (!fillC.none && effAlpha < 0.998) {
          cChild.setAttribute('fill-opacity', String(r2(effAlpha)));
        }
        cChild.removeAttribute('stroke');
        cChild.removeAttribute('stroke-width');
        cChild.removeAttribute('paint-order');

        if (tag === 'text') {
          if (cs.fontFamily) cChild.setAttribute('font-family', cs.fontFamily);
          const fSize = parseFloat(cs.fontSize);
          if (fSize > 0) cChild.setAttribute('font-size', String(r1(fSize)));
          if (cs.fontWeight && cs.fontWeight !== '400' && cs.fontWeight !== 'normal') {
            cChild.setAttribute('font-weight', cs.fontWeight);
          }
          const anchor = cChild.getAttribute('text-anchor') || cs.textAnchor;
          if (anchor && anchor !== 'start') cChild.setAttribute('text-anchor', anchor);

          const isHaloText = Boolean(cls && (cls.contains('llbl') || cls.contains('label') || cls.contains('wave-lbl')));
          const hasExplicitBg = Boolean(
            cls && cls.contains('llbl') && oChild.parentElement && oChild.parentElement.querySelector('.llbl-bg')
          );
          if (isHaloText && !hasExplicitBg && cloneEl) {
            const tBox = getSvgBBox(origSvg, svgInv, oChild);
            if (tBox && tBox.w > 1 && tBox.h > 1) {
              const crossesStroke = strokePolys.some(pl => {
                for (let k = 0; k < pl.length - 1; k++) {
                  if (segHitsBox(pl[k][0], pl[k][1], pl[k + 1][0], pl[k + 1][1], tBox, 1)) return true;
                }
                return false;
              });
              if (crossesStroke) {
                let localBox = null;
                try {
                  const bb = oChild.getBBox();
                  if (bb && bb.width > 0 && bb.height > 0) localBox = bb;
                } catch { /* ignore */ }
                const bx = localBox ? localBox.x : tBox.x;
                const by = localBox ? localBox.y : tBox.y;
                const bw = localBox ? localBox.width : tBox.w;
                const bh = localBox ? localBox.height : tBox.h;
                const bgRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
                bgRect.setAttribute('x', String(r1(bx - 3)));
                bgRect.setAttribute('y', String(r1(by - 1.5)));
                bgRect.setAttribute('width', String(r1(bw + 6)));
                bgRect.setAttribute('height', String(r1(bh + 3)));
                bgRect.setAttribute('rx', '3');
                bgRect.setAttribute('fill', stageBgHex);
                bgRect.setAttribute('stroke', 'none');
                const tf = cChild.getAttribute('transform');
                if (tf) bgRect.setAttribute('transform', tf);
                cloneEl.insertBefore(bgRect, cChild);
              }
            }
          }
        }
      }

      if (oChild.children && oChild.children.length > 0) {
        bakeSubtree(oChild, cChild);
      }
      if (tag === 'g' && cChild.children.length === 0) {
        cChild.remove();
      }
    }
  }

  bakeSubtree(origSvg, cloneSvg);

  if (bg !== 'transparent') {
    const bgEl = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    bgEl.setAttribute('x', String(vb.x));
    bgEl.setAttribute('y', String(vb.y));
    bgEl.setAttribute('width', String(vb.w));
    bgEl.setAttribute('height', String(vb.h));
    bgEl.setAttribute('fill', stageBgHex);
    cloneSvg.insertBefore(bgEl, cloneSvg.firstChild);
  }

  return new XMLSerializer().serializeToString(cloneSvg);
}

// Declarative smooth camera framing and rAF viewBox transition controller for <dg-player>.
// ZERO node:* imports, ZERO external packages, static named ESM exports only.
import { arr, CAMERA_DEFAULTS, clamp, isFinNum } from '../core/model.mjs';
import { getSvgBBox } from '../core/geometry.mjs';

export function easeInOutCubic(t) {
  const u = clamp(t, 0, 1);
  return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
}

export function resolveElementCameraBox(ctx, id) {
  if (!ctx || !id) return null;
  const g = ctx.gMap && ctx.gMap[id];
  if (g && g.classList && g.classList.contains('is-hidden')) return null;
  if (g) {
    const svgBox = getSvgBBox(ctx.svg, ctx.svgInv, g);
    if (svgBox && svgBox.w > 0 && svgBox.h > 0) return svgBox;
  }
  const e = ctx.idx && ctx.idx[id];
  if (!e) return null;
  if (e.type === 'link') {
    const pts = Array.isArray(e._wirePts) && e._wirePts.length >= 2
      ? e._wirePts
      : (Array.isArray(e._pts) && e._pts.length >= 2 ? e._pts : e.route);
    let box = null;
    if (Array.isArray(pts) && pts.length) {
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      for (const pt of pts) {
        if (!Array.isArray(pt) || pt.length < 2 || !isFinNum(pt[0]) || !isFinNum(pt[1])) continue;
        if (pt[0] < x0) x0 = pt[0];
        if (pt[1] < y0) y0 = pt[1];
        if (pt[0] > x1) x1 = pt[0];
        if (pt[1] > y1) y1 = pt[1];
      }
      if (Number.isFinite(x0)) {
        box = { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
      }
    }
    if (e._llblFallback) {
      const lb = e._llblFallback;
      if (!box) return { ...lb };
      const nx0 = Math.min(box.x, lb.x);
      const ny0 = Math.min(box.y, lb.y);
      const nx1 = Math.max(box.x + box.w, lb.x + lb.w);
      const ny1 = Math.max(box.y + box.h, lb.y + lb.h);
      box = { x: nx0, y: ny0, w: nx1 - nx0, h: ny1 - ny0 };
    }
    return box;
  }
  if (e.type === 'wave') return e._fullBox || e._box || null;
  return e._box || null;
}

export function computeCameraTarget(ctx, sc, st) {
  const vb = ctx && ctx.vb;
  const raw = st && st.camera !== undefined
    ? st.camera
    : (sc && sc.camera !== undefined ? sc.camera : 'fit');
  const isObj = Boolean(raw && typeof raw === 'object' && !Array.isArray(raw));
  const dur = isObj && isFinNum(raw.dur)
    ? clamp(raw.dur, 0, CAMERA_DEFAULTS.maxDur)
    : CAMERA_DEFAULTS.dur;

  if (!vb || !(vb.w > 0) || !(vb.h > 0) || raw == null || raw === 'fit') {
    return { zoom: 1, panX: 0, panY: 0, dur };
  }

  const pad = isObj && isFinNum(raw.pad) && raw.pad > 0 ? raw.pad : CAMERA_DEFAULTS.pad;
  const maxZoom = clamp(
    isObj && isFinNum(raw.maxZoom) ? raw.maxZoom : CAMERA_DEFAULTS.maxZoom,
    CAMERA_DEFAULTS.minZoom,
    CAMERA_DEFAULTS.maxZoomLimit
  );
  const explicitZoom = isObj && isFinNum(raw.zoom)
    ? clamp(raw.zoom, CAMERA_DEFAULTS.minZoom, CAMERA_DEFAULTS.maxZoomLimit)
    : null;
  const hasExplicitTarget = isObj && raw.target != null;
  const targetIds = hasExplicitTarget ? arr(raw.target) : arr(st && st.focus);

  if (!targetIds.length) {
    return { zoom: 1, panX: 0, panY: 0, dur };
  }

  let svgInv = null;
  try {
    const sctm = ctx.svg && typeof ctx.svg.getScreenCTM === 'function' ? ctx.svg.getScreenCTM() : null;
    if (sctm && typeof sctm.inverse === 'function') svgInv = sctm.inverse();
  } catch (_) { /* ignore */ }
  const boxCtx = { ...ctx, svgInv };

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const addBox = b => {
    if (!b || !isFinNum(b.x) || !isFinNum(b.y) || !isFinNum(b.w) || !isFinNum(b.h)) return;
    if (b.w <= 0 && b.h <= 0) return;
    if (b.x < minX) minX = b.x;
    if (b.y < minY) minY = b.y;
    if (b.x + b.w > maxX) maxX = b.x + b.w;
    if (b.y + b.h > maxY) maxY = b.y + b.h;
  };

  const visitedIds = new Set();
  const addTargetId = id => {
    if (!id || visitedIds.has(id)) return;
    visitedIds.add(id);
    addBox(resolveElementCameraBox(boxCtx, id));
    const e = ctx.idx && ctx.idx[id];
    if (e && e.type === 'group' && e._members) {
      for (const mid of e._members) addTargetId(mid);
    }
  };

  for (const id of targetIds) addTargetId(id);

  if (!hasExplicitTarget && ctx.gMap) {
    for (const [id, g] of Object.entries(ctx.gMap)) {
      if (g && g.classList && g.classList.contains('is-focus')) {
        addTargetId(id);
      }
    }
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
    return { zoom: 1, panX: 0, panY: 0, dur };
  }

  // Include already-laid-out per-step overlays so notes/regions/badges never clip outside the camera frame.
  for (const b of arr(ctx.noteBoxes)) addBox(b);
  for (const b of arr(ctx.regionBoxes)) addBox(b);
  for (const b of arr(ctx.badgeBoxes)) addBox(b);

  const uw = Math.max(1, maxX - minX);
  const uh = Math.max(1, maxY - minY);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;

  let z;
  if (explicitZoom != null) {
    z = explicitZoom <= 1.02 ? 1 : explicitZoom;
  } else {
    const needW = uw + 2 * pad;
    const needH = uh + 2 * pad;
    const fitZ = Math.min(vb.w / Math.max(1, needW), vb.h / Math.max(1, needH));
    const clampedZ = clamp(fitZ, 1, maxZoom);
    z = clampedZ <= 1.02 ? 1 : clampedZ;
  }

  if (z <= 1) {
    return { zoom: 1, panX: 0, panY: 0, dur };
  }

  const curW = vb.w / z;
  const curH = vb.h / z;
  const panX = clamp(cx - curW / 2 - vb.x, 0, Math.max(0, vb.w - curW));
  const panY = clamp(cy - curH / 2 - vb.y, 0, Math.max(0, vb.h - curH));
  return { zoom: z, panX, panY, dur };
}

export function createCameraController() {
  let rafId = 0;
  let cancelled = false;

  const cancel = () => {
    cancelled = true;
    if (rafId && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId);
    }
    rafId = 0;
  };

  const animateTo = ({ vb, from, to, dur, instant, onFrame }) => {
    cancel();
    if (!vb || !(vb.w > 0) || !(vb.h > 0) || !to || typeof onFrame !== 'function') return;

    const fZoom = from && isFinNum(from.zoom) && from.zoom >= 1 ? from.zoom : 1;
    const fPanX = from && isFinNum(from.panX) ? from.panX : 0;
    const fPanY = from && isFinNum(from.panY) ? from.panY : 0;
    const sameSpot =
      Math.abs(to.zoom - fZoom) < 1e-3 &&
      Math.abs(to.panX - fPanX) < 0.5 &&
      Math.abs(to.panY - fPanY) < 0.5;

    if (instant || !(dur > 0) || sameSpot || typeof requestAnimationFrame !== 'function') {
      onFrame(to.zoom, to.panX, to.panY);
      return;
    }

    const w0 = vb.w / fZoom;
    const x0 = vb.x + fPanX;
    const y0 = vb.y + fPanY;
    const w1 = vb.w / to.zoom;
    const x1 = vb.x + to.panX;
    const y1 = vb.y + to.panY;

    cancelled = false;
    const nowFn = typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? () => performance.now()
      : () => Date.now();
    const t0 = nowFn();

    const tick = now => {
      if (cancelled) return;
      const u = clamp((now - t0) / dur, 0, 1);
      if (u >= 1) {
        rafId = 0;
        onFrame(to.zoom, to.panX, to.panY);
        return;
      }
      const e = easeInOutCubic(u);
      const w = w0 + (w1 - w0) * e;
      const x = x0 + (x1 - x0) * e;
      const y = y0 + (y1 - y0) * e;
      const z = clamp(vb.w / Math.max(1, w), 1, CAMERA_DEFAULTS.maxZoomLimit);
      const curW = vb.w / z;
      const curH = vb.h / z;
      const px = clamp(x - vb.x, 0, Math.max(0, vb.w - curW));
      const py = clamp(y - vb.y, 0, Math.max(0, vb.h - curH));
      onFrame(z, px, py);
      if (!cancelled) {
        rafId = requestAnimationFrame(tick);
      }
    };

    rafId = requestAnimationFrame(tick);
  };

  return { cancel, animateTo };
}

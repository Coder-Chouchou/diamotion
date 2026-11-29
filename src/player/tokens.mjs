// Per-step token path construction, static still placement, chained relay scheduling, and animation controller.
import { arr, clamp, resolveTokenChain, round1, TOKEN_TONES } from '../core/model.mjs';
import { estimateTextWidth } from '../core/text.mjs';
import { expandBox, interArea, pointAtArcDist, polylineLength } from '../core/geometry.mjs';
import { kindVar, svgEl, writeRichSpanContent } from './svg-renderer.mjs';
import { collectNoteObstacles } from './notes.mjs';

export function buildStepToken(ctx, t) {
  const { layer, idx, wireMap, vb, base, kinds } = ctx;
  const viaIds = arr(t.via || t.on);
  if (!viaIds.length) return null;
  const viaLinks = viaIds.map(id => idx[id]).filter(Boolean);
  if (!viaLinks.length) return null;

  const routesById = new Map();
  for (const l of viaLinks) {
    if (!l || l.id == null) continue;
    const rawPts = l._pts || l._wirePts || l.route;
    if (Array.isArray(rawPts) && rawPts.length >= 2) {
      routesById.set(l.id, rawPts);
    } else if (wireMap[l.id]) {
      const P = wireMap[l.id];
      const L = P.getTotalLength();
      if (L > 0.1) {
        const p0 = P.getPointAtLength(0);
        const p1 = P.getPointAtLength(L);
        routesById.set(l.id, [[p0.x, p0.y], [p1.x, p1.y]]);
      }
    }
  }

  const chain = resolveTokenChain(viaLinks, t.from || null, {
    reverse: Boolean(t.reverse),
    routesById,
  });
  const pts = [];
  const segs = [];
  for (const segInfo of chain.segments) {
    const P = wireMap[segInfo.id];
    if (!P) continue;
    const L = P.getTotalLength();
    if (!(L > 0.1)) continue;
    const n = Math.max(8, Math.ceil(L / 6));
    const seg = [];
    for (let i = 0; i <= n; i++) {
      const q = P.getPointAtLength(L * i / n);
      seg.push([q.x, q.y]);
    }
    if (segInfo.reverse) seg.reverse();
    segs.push(seg);
    pts.push(...seg);
  }
  if (!pts.length) return null;

  const acc = [0];
  for (let i = 1; i < pts.length; i++) {
    acc.push(acc[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  }
  const total = acc[acc.length - 1] || 1;
  const at = p => {
    const target = clamp(p, 0, 1) * total;
    let lo = 0;
    let hi = acc.length - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (acc[mid] < target) lo = mid;
      else hi = mid;
    }
    const span = acc[hi] - acc[lo] || 1;
    const k = (target - acc[lo]) / span;
    return [
      pts[lo][0] + (pts[hi][0] - pts[lo][0]) * k,
      pts[lo][1] + (pts[hi][1] - pts[lo][1]) * k,
    ];
  };

  const tone = t.tone && TOKEN_TONES.has(t.tone) ? t.tone : 'accent';
  const g = svgEl('g', { class: 'token' + (tone !== 'accent' ? ' t-' + tone : '') }, layer);
  if (tone === 'kind') {
    const firstWithKind = viaLinks.find(l => l && l.kind) || viaLinks[0];
    g.style.setProperty('--k', kindVar(kinds || {}, firstWithKind && firstWithKind.kind));
  }
  let tokW;
  let tokH;
  if (t.text) {
    const size = base * 0.8;
    const h = size * 1.7;
    const r = svgEl('rect', { y: round1(-h / 2), height: round1(h), rx: round1(h / 2) }, g);
    const tx = svgEl('text', { 'font-size': round1(size), 'text-anchor': 'middle', y: round1(size * 0.35) }, g);
    writeRichSpanContent(tx, t.text, size);
    let tw = 0;
    try { tw = tx.getComputedTextLength(); } catch (_) { /* not rendered */ }
    const w = (tw || estimateTextWidth(t.text, size)) + size * 1.2;
    r.setAttribute('x', round1(-w / 2));
    r.setAttribute('width', round1(w));
    tokW = w;
    tokH = h;
  } else {
    const rad = base * 0.42;
    svgEl('circle', { r: round1(rad) }, g);
    tokW = rad * 2;
    tokH = rad * 2;
  }

  const dur = t.dur ? t.dur * 1000 : clamp(total / (vb.w * 0.3) * 1000, 1100, 4200);
  const maxRuns = Number.isInteger(t.repeat) && t.repeat >= 1
    ? t.repeat
    : (t.once ? 1 : Infinity);
  return {
    g,
    at,
    segs,
    dur,
    pause: 650,
    delay: (t.delay || 0) * 1000,
    after: Number.isInteger(t.after) ? t.after : null,
    maxRuns,
    tone,
    w: tokW,
    h: tokH,
  };
}

export function pickStillTokenPlacement(k, vb, obs, placedToks) {
  const M = 4;
  const fracs = [0.5, 0.35, 0.65, 0.25, 0.75, 0.15, 0.85];
  const segLens = k.segs.map(seg => (seg && seg.length >= 2 ? polylineLength(seg) : 0));
  const segOffsets = [];
  let totalLen = 0;
  for (let i = 0; i < segLens.length; i++) {
    segOffsets.push(totalLen);
    totalLen += segLens[i];
  }
  const midSeg = (k.segs.length - 1) / 2;
  let best = null;
  const evalPt = (x, y, p, pref) => {
    const box = { x: x - k.w / 2, y: y - k.h / 2, w: k.w, h: k.h };
    let sc = pref;
    if (
      box.x < vb.x + M ||
      box.y < vb.y + M ||
      box.x + box.w > vb.x + vb.w - M ||
      box.y + box.h > vb.y + vb.h - M
    ) {
      sc += 30000;
    }
    for (const pl of placedToks) {
      const a = interArea(box, expandBox(pl, 3));
      if (a > 0) sc += 40000 + a * 50;
    }
    for (const o of obs) {
      const a = interArea(box, o.box);
      if (a > 0) sc += o.fixed + a * o.weight;
    }
    if (!best || sc < best.sc) best = { x, y, p, sc };
  };

  for (let si = 0; si < k.segs.length; si++) {
    const seg = k.segs[si];
    const sLen = segLens[si];
    if (!seg || seg.length < 2 || !(sLen > 1)) continue;
    for (let fi = 0; fi < fracs.length; fi++) {
      const pt = pointAtArcDist(seg, fracs[fi] * sLen);
      const p = totalLen > 0 ? clamp((segOffsets[si] + fracs[fi] * sLen) / totalLen, 0, 1) : 0.5;
      evalPt(pt.x, pt.y, p, Math.abs(si - midSeg) * 20 + fi * 10);
    }
  }
  if (best) return { x: best.x, y: best.y, p: best.p };
  const mid = k.at(0.5);
  return { x: mid[0], y: mid[1], p: 0.5 };
}

export function pickStillTokenPos(k, vb, obs, placedToks) {
  const pl = pickStillTokenPlacement(k, vb, obs, placedToks);
  return [pl.x, pl.y];
}

/**
 * Pure scheduler for chained (`after`) and finite (`once`/`repeat`) tokens.
 * Resolves `startOffset`, synchronized group cycle (preventing loop drift in relays),
 * per-pass stride `runStep`, and finite `settleAt` timestamp offset.
 */
export function computeTokenSchedule(rawToks) {
  const n = rawToks.length;
  const resolved = new Array(n).fill(false);
  const visiting = new Array(n).fill(false);
  const startOffsets = new Array(n).fill(0);
  const validAfter = new Array(n).fill(-1);

  for (let i = 0; i < n; i++) {
    const k = rawToks[i];
    if (!k) continue;
    if (Number.isInteger(k.after) && k.after >= 0 && k.after < n && k.after !== i && rawToks[k.after]) {
      validAfter[i] = k.after;
    }
  }

  const resolveStart = i => {
    if (resolved[i]) return startOffsets[i];
    const k = rawToks[i];
    if (!k) return 0;
    const delay = k.delay || 0;
    const parentIdx = validAfter[i];
    if (parentIdx < 0 || visiting[i]) {
      startOffsets[i] = delay;
      resolved[i] = true;
      return delay;
    }
    visiting[i] = true;
    const parentStart = resolveStart(parentIdx);
    visiting[i] = false;
    startOffsets[i] = parentStart + rawToks[parentIdx].dur + delay;
    resolved[i] = true;
    return startOffsets[i];
  };

  for (let i = 0; i < n; i++) {
    if (rawToks[i]) resolveStart(i);
  }

  // Group chained tokens into undirected connected components so infinite relays share one cycle.
  const adj = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i++) {
    const p = validAfter[i];
    if (p >= 0) {
      adj[i].push(p);
      adj[p].push(i);
    }
  }

  const seen = new Array(n).fill(false);
  const scheduled = [];
  for (let i = 0; i < n; i++) {
    if (!rawToks[i] || seen[i]) continue;
    const compIdx = [];
    const stack = [i];
    seen[i] = true;
    while (stack.length) {
      const cur = stack.pop();
      compIdx.push(cur);
      for (const nb of adj[cur]) {
        if (!seen[nb] && rawToks[nb]) {
          seen[nb] = true;
          stack.push(nb);
        }
      }
    }

    let minStart = Infinity;
    let maxEnd = 0;
    let maxPause = 0;
    for (const ci of compIdx) {
      const k = rawToks[ci];
      const st = startOffsets[ci];
      if (st < minStart) minStart = st;
      if (st + k.dur > maxEnd) maxEnd = st + k.dur;
      if (k.pause > maxPause) maxPause = k.pause;
    }
    if (!Number.isFinite(minStart)) minStart = 0;
    const groupCycle = Math.max(1, (maxEnd - minStart) + maxPause);

    for (const ci of compIdx) {
      const k = rawToks[ci];
      const st = startOffsets[ci];
      const maxRuns = Number.isFinite(k.maxRuns) ? k.maxRuns : Infinity;
      const runStep = compIdx.length > 1 ? groupCycle : (k.dur + k.pause);
      k.startOffset = st;
      k.groupMinStart = minStart;
      k.groupCycle = groupCycle;
      k.relStart = st - minStart;
      k.runStep = runStep;
      k.settleAt = Number.isFinite(maxRuns) ? st + (maxRuns - 1) * runStep + k.dur : Infinity;
    }
  }

  for (let i = 0; i < n; i++) {
    if (rawToks[i]) scheduled.push(rawToks[i]);
  }
  return scheduled;
}

export function renderStepTokens(ctx, list) {
  const { layer, vb, still } = ctx;
  layer.textContent = '';
  const rawToks = list.map(t => buildStepToken(ctx, t));
  const toks = computeTokenSchedule(rawToks);
  if (!toks.length) return { tokenBoxes: [], stop: () => {} };

  const ease = p => (p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2);
  const put = (k, p) => {
    const [x, y] = k.at(ease(p));
    k.g.setAttribute('transform', `translate(${round1(x)},${round1(y)})`);
    k.g.style.opacity = p < 0.06 ? p / 0.06 : p > 0.94 ? Math.max(0, (1 - p) / 0.06) : 1;
  };
  const placeSettled = k => {
    k.g.setAttribute('transform', `translate(${round1(k.restX)},${round1(k.restY)})`);
    k.g.style.opacity = 1;
  };

  // Precompute collision-free rest positions shared by #still=1, reduced-motion, and finite settling.
  const obs = collectNoteObstacles(ctx, false);
  const placedToks = [];
  for (const k of toks) {
    const pl = pickStillTokenPlacement(k, vb, obs, placedToks);
    k.restX = pl.x;
    k.restY = pl.y;
    k.restP = pl.p;
    placedToks.push({ x: pl.x - k.w / 2, y: pl.y - k.h / 2, w: k.w, h: k.h });
  }

  const reducedMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  if (still || reducedMotion) {
    for (const k of toks) placeSettled(k);
    return { tokenBoxes: placedToks, stop: () => {} };
  }

  let rafId = 0;
  let stopped = false;
  const t0 = performance.now();
  const frame = now => {
    if (stopped) return;
    let allSettled = true;
    for (const k of toks) {
      if (Number.isFinite(k.maxRuns)) {
        const relNow = now - t0 - k.startOffset;
        if (relNow < 0) {
          k.g.style.opacity = 0;
          allSettled = false;
          continue;
        }
        const totalSpan = (k.maxRuns - 1) * k.runStep + k.dur;
        if (relNow >= totalSpan) {
          placeSettled(k);
          continue;
        }
        allSettled = false;
        const runIdx = Math.floor(relNow / k.runStep);
        const inRun = relNow - runIdx * k.runStep;
        if (runIdx < k.maxRuns - 1) {
          if (inRun <= k.dur) put(k, clamp(inRun / k.dur, 0, 1));
          else k.g.style.opacity = 0;
        } else {
          const u = clamp(inRun / k.dur, 0, 1);
          const [x, y] = k.at(ease(u) * k.restP);
          k.g.setAttribute('transform', `translate(${round1(x)},${round1(y)})`);
          k.g.style.opacity = u < 0.08 ? u / 0.08 : 1;
        }
      } else {
        allSettled = false;
        const elapsed = now - t0 - k.groupMinStart;
        if (elapsed < 0) {
          k.g.style.opacity = 0;
          continue;
        }
        const cyElapsed = elapsed % k.groupCycle;
        const local = cyElapsed - k.relStart;
        if (local < 0 || local > k.dur) {
          k.g.style.opacity = 0;
          continue;
        }
        put(k, clamp(local / k.dur, 0, 1));
      }
    }
    if (!allSettled) {
      rafId = requestAnimationFrame(frame);
    } else {
      rafId = 0;
    }
  };
  rafId = requestAnimationFrame(frame);

  return {
    tokenBoxes: placedToks,
    stop: () => {
      stopped = true;
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    },
  };
}

export function createTokenController() {
  let activeStop = null;
  let tokenBoxes = [];
  return {
    start(ctx, list) {
      if (activeStop) {
        activeStop();
        activeStop = null;
      }
      const res = renderStepTokens(ctx, list);
      activeStop = res.stop;
      tokenBoxes = res.tokenBoxes;
      return tokenBoxes;
    },
    stop() {
      if (activeStop) {
        activeStop();
        activeStop = null;
      }
    },
    getTokenBoxes() {
      return tokenBoxes;
    },
  };
}

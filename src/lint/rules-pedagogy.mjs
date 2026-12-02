// Pure pedagogy and verbatim grounding lint rules: top-level ADHD budgets,
// source element inventory, and scenes/steps validation + quote verification.
// ZERO node:* imports, ZERO DOM globals.
import {
  SIDES,
  MARKS,
  TOKEN_TONES,
  BADGE_CORNERS,
  SCENE_TRAILS,
  SCENE_CAMERAS,
  STEP_CAMERA_MODES,
  CAMERA_DEFAULTS,
  NON_VERBATIM_TAG_RE,
  BUDGET,
  OVERLAY_BUDGET,
  arr,
  isFinNum,
  parseEndpoint,
  parseFlowItem,
  resolveTokenChain,
} from '../core/model.mjs';
import { vlen, normText, normInv, normInvCompact } from '../core/text.mjs';
import { parseSvgPathPolylines, shapePortPoint, shapeRayPoint, selfLoopPoints } from '../core/geometry.mjs';
import { prepareSource, matchQuoteInSource } from './quotes.mjs';

function buildRoutesById(elements, ids, baseFontSize) {
  const map = new Map();
  for (const e of elements) {
    if (!e || e.type !== 'link' || !e.id) continue;
    if (Array.isArray(e.route) && e.route.length >= 2) {
      map.set(e.id, e.route);
      continue;
    }
    if (typeof e.path === 'string' && e.path.trim()) {
      const polys = parseSvgPathPolylines(e.path.trim(), 6);
      if (polys.length && polys[0].length >= 2) {
        map.set(e.id, polys[0]);
        continue;
      }
    }
    if (e.from == null || e.to == null) continue;
    const A = parseEndpoint(e.from);
    const B = parseEndpoint(e.to);
    const ea = ids[A.id];
    const eb = ids[B.id];
    if (
      !ea || !eb ||
      !isFinNum(ea.x) || !isFinNum(ea.y) || !isFinNum(ea.w) || !isFinNum(ea.h) ||
      !isFinNum(eb.x) || !isFinNum(eb.y) || !isFinNum(eb.w) || !isFinNum(eb.h)
    ) {
      continue;
    }
    const ba = { x: ea.x, y: ea.y, w: ea.w, h: ea.h };
    const bb = { x: eb.x, y: eb.y, w: eb.w, h: eb.h };
    const optA = ea.orient ? { orient: ea.orient } : undefined;
    const optB = eb.orient ? { orient: eb.orient } : undefined;
    const wps = Array.isArray(e.points)
      ? e.points.filter(p => Array.isArray(p) && p.length >= 2 && isFinNum(p[0]) && isFinNum(p[1]))
      : [];
    if (A.id === B.id && !wps.length) {
      map.set(e.id, selfLoopPoints(ba, A, B, baseFontSize, ea.shape, optA));
      continue;
    }
    const targetA = wps[0] || (B.side ? shapePortPoint(bb, B.side, B.at, eb.shape, optB) : [bb.x + bb.w / 2, bb.y + bb.h / 2]);
    const pa = A.side ? shapePortPoint(ba, A.side, A.at, ea.shape, optA) : shapeRayPoint(ba, targetA, ea.shape, optA);
    const pb = B.side ? shapePortPoint(bb, B.side, B.at, eb.shape, optB) : shapeRayPoint(bb, wps[wps.length - 1] || pa, eb.shape, optB);
    map.set(e.id, [pa, ...wps, pb]);
  }
  return map;
}

export const topLevelBudgetsRule = {
  id: 'top-level-budgets',
  run(ctx) {
    const { d, staticOnly } = ctx;
    if (!d.title || !String(d.title).trim()) {
      ctx.policy('title is required');
    }
    if (!d.summary || !String(d.summary).trim()) {
      if (!staticOnly) ctx.policy('summary (one-line mental model) is required');
    } else if (vlen(d.summary) > BUDGET.summary) {
      ctx.policy(`summary too long (${vlen(d.summary)} > ${BUDGET.summary})`);
    }
  },
};

export const sourceInventoryRule = {
  id: 'source-inventory',
  run(ctx) {
    const { d, hasElements } = ctx;
    if (!hasElements) return;
    const hasPrompt = typeof d.prompt === 'string' && d.prompt.trim().length > 0;

    if (d.sourceItems != null) {
      if (!Array.isArray(d.sourceItems)) {
        ctx.policy('sourceItems must be an array of strings');
      } else {
        if (hasPrompt && d.sourceItems.length === 0) {
          ctx.policy('sourceItems must be non-empty when prompt is set');
        }
        const poolInv = [];
        const poolNorm = [];
        const poolCompact = [];
        const addToPool = val => {
          if (val == null) return;
          const s = String(val);
          if (!s.trim()) return;
          poolInv.push(normInv(s));
          poolNorm.push(normText(s));
          poolCompact.push(normInvCompact(s));
        };
        for (const e of d.elements) {
          if (!e || typeof e !== 'object') continue;
          addToPool(e.label);
          addToPool(e.text);
          addToPool(e.sub);
          if (e.label != null && e.sub != null) {
            addToPool(`${e.label} ${e.sub}`);
            addToPool(`${e.label}\n${e.sub}`);
          }
          if (e.type === 'wave' && Array.isArray(e.segments)) {
            for (const seg of e.segments) {
              if (seg && typeof seg === 'object' && seg.label != null) {
                addToPool(seg.label);
              }
            }
          }
          if (e.type === 'wave' && Array.isArray(e.data)) {
            for (const dStr of e.data) {
              if (dStr != null) addToPool(String(dStr));
            }
          }
        }
        for (const v of Object.values(ctx.kinds || {})) {
          if (v && typeof v === 'object' && v.name != null) {
            addToPool(v.name);
          }
        }
        for (const item of d.sourceItems) {
          if (typeof item !== 'string' || !item.trim()) {
            ctx.policy('sourceItems contains an empty or non-string entry');
            continue;
          }
          const nInv = normInv(item);
          const nTxt = normText(item);
          const nCmp = normInvCompact(item);
          const found =
            poolInv.some(p => p.includes(nInv)) ||
            poolNorm.some(p => p.includes(nTxt)) ||
            poolCompact.some(p => p.includes(nCmp));
          if (!found) ctx.policy(`sourceItems missing from diagram elements: "${item}"`);
        }
      }
    } else if (d.original) {
      ctx.warn('sourceItems not specified (recommended when original figure is set)');
    } else if (hasPrompt) {
      ctx.warn('sourceItems not specified (recommended when prompt is set)');
    }
  },
};

export const scenesAndStepsRule = {
  id: 'scenes-and-steps',
  run(ctx) {
    const { d, ids, types, hasElements, sourceText, staticOnly } = ctx;
    if (!hasElements || staticOnly) return;

    const hasSource = typeof sourceText === 'string' && sourceText.trim().length > 0;
    const hasPrompt = typeof d.prompt === 'string' && d.prompt.trim().length > 0;
    const preparedSrc = hasSource ? prepareSource(sourceText) : null;
    if (!hasSource && !hasPrompt) ctx.warn('sourceText not provided — quote verification skipped');

    if (!Array.isArray(d.scenes) || !d.scenes.length) {
      ctx.fatal('scenes: at least one scene is required');
      return;
    }

    const baseFontSize = d.fontSize || (d.canvas?.w ? Math.round(d.canvas.w / 68) : 16);
    let routesById = null;
    const getRoutesById = () => {
      if (!routesById) routesById = buildRoutesById(d.elements, ids, baseFontSize);
      return routesById;
    };

    d.scenes.forEach((sc, si) => {
      if (!sc || typeof sc !== 'object' || Array.isArray(sc)) {
        ctx.fatal(`scenes[${si}] must be an object`);
        return;
      }
      const tag = `scene "${sc.id || si}"`;
      ctx.checkForbidden(sc, tag);
      if (sc.trail != null && !SCENE_TRAILS.has(sc.trail)) {
        ctx.fatal(`${tag}: trail "${sc.trail}" must be "off" or "auto"`);
      }
      if (sc.camera != null && !SCENE_CAMERAS.has(sc.camera)) {
        ctx.fatal(`${tag}: camera "${sc.camera}" must be "fit" or "focus"`);
      }
      const steps = Array.isArray(sc.steps) ? sc.steps : [];
      if (!Array.isArray(sc.steps) || !steps.length) {
        ctx.fatal(`${tag}: steps must be a non-empty array`);
      }
      if (steps.length < BUDGET.steps[0] || steps.length > BUDGET.steps[1]) {
        ctx.policy(`${tag}: ${steps.length} steps (must be ${BUDGET.steps[0]}–${BUDGET.steps[1]})`);
      }

      let focusedSteps = 0;
      let motionSteps = 0;
      let mainVerifiedQuotes = 0;

      steps.forEach((st, i) => {
        const w = `${tag} step ${i + 1}`;
        if (!st || typeof st !== 'object' || Array.isArray(st)) {
          ctx.fatal(`${w}: step must be an object`);
          return;
        }
        ctx.checkForbidden(st, w);

        const ref = (list, what, allowedTypes) => arr(list).forEach(id => {
          if (!ids[id]) ctx.fatal(`${w}: ${what} → unknown id "${id}"`);
          else if (allowedTypes && !allowedTypes.includes(types[id])) {
            ctx.fatal(`${w}: ${what} → "${id}" must be ${allowedTypes.join('/')}`);
          }
        });
        ref(st.focus, 'focus');
        ref(st.context, 'context');
        ref(st.visited, 'visited');
        if (st.pulse != null) {
          if (typeof st.pulse !== 'string' && !Array.isArray(st.pulse)) {
            ctx.fatal(`${w}: pulse must be an element id string or array of ids`);
          } else {
            for (const pid of arr(st.pulse)) {
              if (typeof pid !== 'string' || !pid.trim()) {
                ctx.fatal(`${w}: pulse contains empty or non-string id`);
              } else {
                ref(pid, 'pulse');
              }
            }
          }
        }
        if (st.camera != null) {
          const cam = st.camera;
          if (typeof cam === 'string') {
            if (!STEP_CAMERA_MODES.has(cam)) {
              ctx.fatal(`${w}: camera "${cam}" must be "fit" or "focus"`);
            }
          } else if (cam && typeof cam === 'object' && !Array.isArray(cam)) {
            ctx.checkForbidden(cam, `${w} camera`);
            if (cam.target != null) {
              if (typeof cam.target !== 'string' && !Array.isArray(cam.target)) {
                ctx.fatal(`${w}: camera.target must be an element id string or array of ids`);
              } else if (Array.isArray(cam.target) && !cam.target.length) {
                ctx.fatal(`${w}: camera.target must not be an empty array`);
              } else {
                for (const tid of arr(cam.target)) {
                  if (typeof tid !== 'string' || !tid.trim()) {
                    ctx.fatal(`${w}: camera.target contains empty or non-string id`);
                  } else {
                    ref(tid, 'camera.target');
                  }
                }
              }
            }
            if (cam.pad != null && (!isFinNum(cam.pad) || !(cam.pad > 0))) {
              ctx.fatal(`${w}: camera.pad must be a positive number`);
            }
            if (cam.maxZoom != null && (!isFinNum(cam.maxZoom) || cam.maxZoom < CAMERA_DEFAULTS.minZoom || cam.maxZoom > CAMERA_DEFAULTS.maxZoomLimit)) {
              ctx.fatal(`${w}: camera.maxZoom must be a number in 1..4`);
            }
            if (cam.zoom != null && (!isFinNum(cam.zoom) || cam.zoom < CAMERA_DEFAULTS.minZoom || cam.zoom > CAMERA_DEFAULTS.maxZoomLimit)) {
              ctx.fatal(`${w}: camera.zoom must be a number in 1..4`);
            }
            if (cam.dur != null && (!isFinNum(cam.dur) || cam.dur < 0 || cam.dur > CAMERA_DEFAULTS.maxDur)) {
              ctx.fatal(`${w}: camera.dur must be a number in 0..2000`);
            }
          } else {
            ctx.fatal(`${w}: camera must be "fit", "focus", or an options object`);
          }
        }
        ref(st.show, 'show');
        ref(st.hide, 'hide');
        for (const rawFlow of arr(st.flow)) {
          const parsed = parseFlowItem(rawFlow);
          if (!parsed.id) {
            ctx.fatal(`${w}: flow item must be a link id string or { id, reverse? }`);
            continue;
          }
          if (typeof rawFlow === 'object' && rawFlow !== null) {
            ctx.checkForbidden(rawFlow, `${w} flow`);
            if (rawFlow.reverse != null && typeof rawFlow.reverse !== 'boolean') {
              ctx.fatal(`${w}: flow "${parsed.id}" reverse must be a boolean`);
            }
          }
          ref(parsed.id, 'flow', ['link']);
        }
        for (const rawTrace of arr(st.trace)) {
          const parsed = parseFlowItem(rawTrace);
          if (!parsed.id) {
            ctx.fatal(`${w}: trace item must be a link id string or { id, reverse? }`);
            continue;
          }
          if (typeof rawTrace === 'object' && rawTrace !== null) {
            ctx.checkForbidden(rawTrace, `${w} trace`);
            if (rawTrace.reverse != null && typeof rawTrace.reverse !== 'boolean') {
              ctx.fatal(`${w}: trace "${parsed.id}" reverse must be a boolean`);
            }
          }
          ref(parsed.id, 'trace', ['link']);
        }
        ref(Object.keys(st.set || {}), 'set', ['node', 'label']);
        for (const [id, m] of Object.entries(st.mark || {})) {
          ref(id, 'mark');
          if (!MARKS.has(m)) ctx.fatal(`${w}: mark value "${m}" (use danger|ok|off)`);
        }

        const regions = arr(st.regions);
        if (regions.length > OVERLAY_BUDGET.regions) {
          ctx.policy(`${w}: ${regions.length} regions (max ${OVERLAY_BUDGET.regions} per step)`);
        }
        regions.forEach((reg, ri) => {
          if (!reg || typeof reg !== 'object' || Array.isArray(reg)) {
            ctx.fatal(`${w}: regions[${ri}] must be an object`);
            return;
          }
          ctx.checkForbidden(reg, `${w} regions[${ri}]`);
          const ofIds = arr(reg.of);
          if (!ofIds.length) {
            ctx.fatal(`${w}: regions[${ri}] needs of:[elementIds]`);
          } else {
            ref(ofIds, `regions[${ri}].of`);
          }
          if (reg.tone != null && !TOKEN_TONES.has(reg.tone)) {
            ctx.fatal(`${w}: regions[${ri}].tone "${reg.tone}" must be accent|ok|danger|kind`);
          }
          if (reg.kind != null && (!Object.hasOwn(ctx.kinds, reg.kind) || !ctx.kinds[reg.kind])) {
            ctx.fatal(`${w}: regions[${ri}].kind "${reg.kind}" not declared in kinds`);
          }
          if (reg.pad != null && (!isFinNum(reg.pad) || reg.pad < 0)) {
            ctx.fatal(`${w}: regions[${ri}].pad must be a non-negative number`);
          }
          if (reg.dashed != null && typeof reg.dashed !== 'boolean') {
            ctx.fatal(`${w}: regions[${ri}].dashed must be a boolean`);
          }
          if (reg.t0 != null && (!isFinNum(reg.t0) || reg.t0 < 0 || reg.t0 > 1)) {
            ctx.fatal(`${w}: regions[${ri}].t0 must be a number in 0..1`);
          }
          if (reg.t1 != null && (!isFinNum(reg.t1) || reg.t1 < 0 || reg.t1 > 1)) {
            ctx.fatal(`${w}: regions[${ri}].t1 must be a number in 0..1`);
          }
          if (reg.t0 != null && reg.t1 != null && isFinNum(reg.t0) && isFinNum(reg.t1) && reg.t0 >= reg.t1) {
            ctx.fatal(`${w}: regions[${ri}].t0 (${reg.t0}) must be < t1 (${reg.t1})`);
          }
          if (reg.label != null) {
            ctx.policy(`${w}: regions[${ri}].label is not supported (use step.notes instead)`);
          }
        });

        const badges = arr(st.badges);
        if (badges.length > OVERLAY_BUDGET.badges) {
          ctx.policy(`${w}: ${badges.length} badges (max ${OVERLAY_BUDGET.badges} per step)`);
        }
        badges.forEach((b, bi) => {
          if (!b || typeof b !== 'object' || Array.isArray(b)) {
            ctx.fatal(`${w}: badges[${bi}] must be an object`);
            return;
          }
          ctx.checkForbidden(b, `${w} badges[${bi}]`);
          if (!b.at) {
            ctx.fatal(`${w}: badges[${bi}] needs at:"elementId"`);
          } else {
            ref(b.at, `badges[${bi}].at`);
          }
          const bTxt = b.text != null ? String(b.text).trim() : String(bi + 1);
          if (!bTxt) {
            ctx.policy(`${w}: badges[${bi}] text cannot be empty`);
          } else if (vlen(bTxt) > OVERLAY_BUDGET.badgeText) {
            ctx.policy(`${w}: badge "${bTxt}" too long (${vlen(bTxt)} > ${OVERLAY_BUDGET.badgeText})`);
          }
          if (b.corner != null && !BADGE_CORNERS.has(b.corner)) {
            ctx.fatal(`${w}: badges[${bi}].corner "${b.corner}" must be tl|tr|bl|br`);
          }
          if (b.tone != null && !TOKEN_TONES.has(b.tone)) {
            ctx.fatal(`${w}: badges[${bi}].tone "${b.tone}" must be accent|ok|danger|kind`);
          }
        });

        const notes = arr(st.notes);
        if (notes.length > BUDGET.notes) {
          ctx.policy(`${w}: ${notes.length} notes (max ${BUDGET.notes} per step)`);
        }
        notes.forEach((n, ni) => {
          if (!n || typeof n !== 'object') {
            ctx.fatal(`${w}: notes[${ni}] must be an object`);
            return;
          }
          ctx.checkForbidden(n, `${w} notes[${ni}]`);
          ref(n.at, 'notes.at');
          if (!n.text || !String(n.text).trim()) {
            ctx.policy(`${w}: note without text`);
          } else if (vlen(n.text) > BUDGET.note) {
            ctx.policy(`${w}: note "${n.text}" too long (${vlen(n.text)} > ${BUDGET.note})`);
          }
          if (n.side && !SIDES.has(n.side)) ctx.fatal(`${w}: note side "${n.side}"`);
        });

        const toks = arr(st.tokens);
        toks.forEach((t, ti) => {
          if (!t || typeof t !== 'object') {
            ctx.fatal(`${w}: tokens[${ti}] must be an object`);
            return;
          }
          ctx.checkForbidden(t, `${w} tokens[${ti}]`);
          const via = arr(t.via || t.on);
          if (!via.length) ctx.fatal(`${w}: token needs via:[linkIds]`);
          ref(via, 'tokens.via', ['link']);
          if (t.from != null) ref(t.from, 'tokens.from', ['node', 'group']);
          if (t.reverse != null && typeof t.reverse !== 'boolean') {
            ctx.fatal(`${w}: tokens[${ti}].reverse must be a boolean`);
          }
          if (t.tone != null && !TOKEN_TONES.has(t.tone)) {
            ctx.fatal(`${w}: tokens[${ti}].tone "${t.tone}" must be accent|ok|danger|kind`);
          }
          if (t.dur != null && (!isFinNum(t.dur) || !(t.dur > 0))) {
            ctx.fatal(`${w}: tokens[${ti}].dur must be a positive number`);
          }
          if (t.delay != null && (!isFinNum(t.delay) || t.delay < 0)) {
            ctx.fatal(`${w}: tokens[${ti}].delay must be a non-negative number`);
          }
          if (t.once != null && typeof t.once !== 'boolean') {
            ctx.fatal(`${w}: tokens[${ti}].once must be a boolean`);
          }
          if (t.repeat != null && (!Number.isInteger(t.repeat) || t.repeat < 1)) {
            ctx.fatal(`${w}: tokens[${ti}].repeat must be a positive integer`);
          }
          if (t.after != null) {
            if (!Number.isInteger(t.after) || t.after < 0 || t.after >= toks.length) {
              ctx.fatal(`${w}: tokens[${ti}].after index ${t.after} out of bounds (0..${toks.length - 1})`);
            } else if (t.after === ti) {
              ctx.fatal(`${w}: tokens[${ti}].after cannot reference itself`);
            }
          }
          const L = via.map(id => ids[id]).filter(l => l && types[l.id] === 'link');
          if (L.length === via.length && L.length >= 1) {
            const chain = resolveTokenChain(L, t.from ?? null, {
              reverse: Boolean(t.reverse),
              routesById: getRoutesById(),
            });
            if (!chain.ok) {
              if (chain.reason === 'from_not_endpoint') {
                ctx.fatal(`${w}: token from "${t.from}" is not an endpoint of link "${chain.brokenAt}"`);
              } else {
                ctx.fatal(`${w}: token path breaks at link "${chain.brokenAt}"`);
              }
            }
          }
        });

        // Cycle check on token `after` dependencies
        if (toks.length > 1) {
          const color = new Array(toks.length).fill(0);
          const dfsAfter = (idx, stack) => {
            color[idx] = 1;
            stack.push(idx);
            const t = toks[idx];
            const nxt = t && Number.isInteger(t.after) && t.after >= 0 && t.after < toks.length && t.after !== idx
              ? t.after
              : -1;
            if (nxt >= 0) {
              if (color[nxt] === 1) {
                const cyc = [...stack.slice(stack.indexOf(nxt)), nxt].join(' -> ');
                ctx.fatal(`${w}: token after cycle detected (${cyc})`);
              } else if (color[nxt] === 0) {
                dfsAfter(nxt, stack);
              }
            }
            stack.pop();
            color[idx] = 2;
          };
          for (let ti = 0; ti < toks.length; ti++) {
            if (color[ti] === 0) dfsAfter(ti, []);
          }
        }

        // Strict ADHD Cognitive Budgets
        if (!st.title || !String(st.title).trim()) {
          ctx.policy(`${w}: missing title`);
        } else if (vlen(st.title) > BUDGET.title) {
          ctx.policy(`${w}: title too long (${vlen(st.title)} > ${BUDGET.title})`);
        }

        if (!st.say || !String(st.say).trim()) {
          ctx.policy(`${w}: missing say`);
        } else if (vlen(st.say) > BUDGET.say) {
          ctx.policy(`${w}: say too long (${vlen(st.say)} > ${BUDGET.say})`);
        }

        const boldMarkers = (String(st.say || '').match(/\*\*/g) || []).length;
        if (boldMarkers > 4) {
          ctx.policy(`${w}: more than 2 bold highlights (${Math.ceil(boldMarkers / 2)} pairs)`);
        }

        const focusList = arr(st.focus);
        if (focusList.length > 0) focusedSteps++;
        if (focusList.length > BUDGET.focus) {
          ctx.policy(`${w}: ${focusList.length} focus items (max ${BUDGET.focus})`);
        }
        if (si === 0 && i === 0 && focusList.length > 0) {
          ctx.policy(`${w}: main scene step 1 must be an overview (no focus)`);
        }

        const hasMotion =
          arr(st.flow).length > 0 ||
          arr(st.trace).length > 0 ||
          arr(st.tokens).length > 0 ||
          arr(st.pulse).length > 0 ||
          st.camera != null ||
          (sc.camera === 'focus' && focusList.length > 0) ||
          Object.keys(st.set || {}).length > 0 ||
          Object.keys(st.mark || {}).length > 0 ||
          arr(st.show).length > 0 ||
          arr(st.hide).length > 0 ||
          arr(st.regions).length > 0 ||
          arr(st.badges).length > 0;
        if (hasMotion) motionSteps++;

        // Tri-State Grounding Gate:
        // 1. With sourceText: verify verbatim quotes & require >=50% verified quotes + non-verbatim tag
        // 2. Without sourceText + prompt: forbid fabricating `step.quote`
        if (preparedSrc) {
          const quotes = arr(st.quote).map(q => String(q ?? '').trim()).filter(Boolean);
          let allQuotesValid = quotes.length > 0;
          for (const q of quotes) {
            const res = matchQuoteInSource(q, preparedSrc);
            if (!res.ok) {
              ctx.policy(`${w}: quote NOT found in source: "${String(res.failedPart || q).slice(0, 80)}"`);
              allQuotesValid = false;
            }
          }
          const isOverview = si === 0 && i === 0;
          if (!isOverview) {
            const hasNonVerbatimTag = typeof st.tag === 'string' && NON_VERBATIM_TAG_RE.test(st.tag);
            if (!quotes.length && !hasNonVerbatimTag) {
              ctx.policy(`${w}: non-overview step requires a verbatim quote or non-verbatim tag (推断|非原文|示意|假设|通用知识)`);
            }
            if (si === 0 && allQuotesValid) mainVerifiedQuotes++;
          }
        } else if (hasPrompt) {
          const quotes = arr(st.quote).map(q => String(q ?? '').trim()).filter(Boolean);
          if (quotes.length > 0) {
            ctx.policy(`${w}: step.quote is not allowed in prompt-only mode without sourceText`);
          }
        }
      });

      if (steps.length > 0 && focusedSteps === 0) {
        ctx.policy(`${tag}: must have at least 1 focused step`);
      }
      if (steps.length > 0 && motionSteps === 0) {
        ctx.warn(`${tag}: scene has zero motion (consider flow, tokens, set, mark, show, or hide)`);
      }
      if (preparedSrc && si === 0 && steps.length > 1) {
        const minQuoted = Math.ceil((steps.length - 1) * 0.5);
        if (mainVerifiedQuotes < minQuoted) {
          ctx.policy(`${tag}: only ${mainVerifiedQuotes}/${steps.length - 1} non-overview steps have verified quotes (need at least ${minQuoted})`);
        }
      }
    });
  },
};

export const PEDAGOGY_RULES = [
  topLevelBudgetsRule,
  sourceInventoryRule,
  scenesAndStepsRule,
];

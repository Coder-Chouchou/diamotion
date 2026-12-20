// Lightweight runtime structural validator used by DgPlayer.check.
// ZERO node:* imports, ZERO elkjs, ZERO DOM globals.
import {
  arr,
  BADGE_CORNERS,
  CAMERA_DEFAULTS,
  collectSubdiagramMemberIds,
  GROUP_CONTENT_ALIGNS,
  GROUP_FILLS,
  isFinNum,
  LAYOUT_ENGINES,
  LINK_ROUTING_MODES,
  needsLayout,
  NODE_FILLS,
  parseEndpoint,
  parseFlowItem,
  SCENE_CAMERAS,
  SCENE_TRAILS,
  STEP_CAMERA_MODES,
  TOKEN_TONES,
  WAVE_SEG_TYPES,
} from './model.mjs';
import {
  resolveWaveCycleValue,
  VALID_WAVE_RE,
  WAVE_ENDPOINT_SIDES,
} from './wave.mjs';

export function validateDiagramRuntime(d, { staticOnly = false } = {}) {
  const errs = [];
  if (!d || typeof d !== 'object' || Array.isArray(d)) return ['数据不是对象'];
  if (
    d.canvas != null &&
    (typeof d.canvas !== 'object' || !isFinNum(d.canvas.w) || !(d.canvas.w > 0) || !isFinNum(d.canvas.h) || !(d.canvas.h > 0))
  ) {
    errs.push('canvas.w / canvas.h 必须为正数');
  }
  if (!Array.isArray(d.elements)) {
    errs.push('elements 必须是数组');
    return errs;
  }
  const ids = {};
  for (const e of d.elements) {
    if (!e || typeof e !== 'object' || !e.id) {
      errs.push('有元素缺少 id');
      continue;
    }
    if (ids[e.id]) errs.push(`重复 id: ${e.id}`);
    ids[e.id] = e;
  }
  const subMemberIds = collectSubdiagramMemberIds(d.elements);
  for (const e of d.elements) {
    if (!e || typeof e !== 'object') continue;
    const etype = e.type || 'node';
    if (etype === 'node') {
      if (e.fill != null && !NODE_FILLS.has(e.fill)) {
        errs.push(`node ${e.id}.fill 无效: ${e.fill}`);
      }
    } else if (etype === 'link') {
      if (e.routing != null && !LINK_ROUTING_MODES.has(e.routing)) {
        errs.push(`link ${e.id}.routing 无效: ${e.routing}`);
      }
      const hasRoute = Array.isArray(e.route) && e.route.length >= 2;
      const hasPath = typeof e.path === 'string' && e.path.trim().length > 0;
      if (e.path != null && !hasPath) {
        errs.push(`link ${e.id}.path 必须是非空 SVG 路径字符串`);
      }
      for (const k of ['from', 'to']) {
        if (e[k] == null && (hasRoute || hasPath)) continue;
        const p = e[k] != null ? parseEndpoint(e[k]) : { id: null };
        const t = p.id ? ids[p.id] : null;
        if (!t) {
          errs.push(`link ${e.id}.${k} 指向不存在的节点: ${e[k]}`);
        } else if (t.type === 'wave') {
          if (p.cycle === undefined) {
            errs.push(`link ${e.id}.${k} 指向波形轨时需指定 @<cycle> 锚点: ${e[k]}`);
          } else {
            const cyc = resolveWaveCycleValue(t, p.cycle);
            if (!isFinNum(cyc) || cyc < 0) {
              errs.push(`link ${e.id}.${k} 波形周期锚点无效: ${e[k]}`);
            }
            if (p.side != null && !WAVE_ENDPOINT_SIDES.has(p.side)) {
              errs.push(`link ${e.id}.${k} 波形侧向修饰无效: ${p.side}`);
            }
          }
        } else if (p.cycle !== undefined || (t.type !== 'node' && t.type !== 'group' && t.type)) {
          errs.push(`link ${e.id}.${k} 指向不存在的节点: ${e[k]}`);
        }
      }
    } else if (etype === 'group') {
      if (Array.isArray(e.contains)) {
        for (const cid of e.contains) {
          if (!ids[cid]) errs.push(`group ${e.id}.contains 引用了不存在的 id: ${cid}`);
        }
      }
      if (e.contour != null && (typeof e.contour !== 'string' || !e.contour.trim())) {
        errs.push(`group ${e.id}.contour 必须是非空字符串`);
      }
      if (e.fill != null && !GROUP_FILLS.has(e.fill)) {
        errs.push(`group ${e.id}.fill 无效: ${e.fill}`);
      }
      if (e.sharp != null && typeof e.sharp !== 'boolean') {
        errs.push(`group ${e.id}.sharp 必须是布尔值`);
      }
      if (e.contentAlign != null && !GROUP_CONTENT_ALIGNS.has(e.contentAlign)) {
        errs.push(`group ${e.id}.contentAlign 无效: ${e.contentAlign}`);
      }
      if (e.layout != null) {
        const eng = typeof e.layout === 'string'
          ? e.layout
          : (e.layout && typeof e.layout === 'object' && !Array.isArray(e.layout) ? (e.layout.engine || 'elk') : null);
        if (!eng || !LAYOUT_ENGINES.has(eng)) {
          errs.push(`group ${e.id}.layout 无效`);
        }
      }
    } else if (etype === 'wave') {
      const autoMode = needsLayout(d) || subMemberIds.has(e.id);
      if (autoMode) {
        if ((e.x != null && !isFinNum(e.x)) || (e.y != null && !isFinNum(e.y))) {
          errs.push(`wave ${e.id} 需要数字坐标 x, y`);
        }
      } else if (!isFinNum(e.x) || !isFinNum(e.y)) {
        errs.push(`wave ${e.id} 需要数字坐标 x, y`);
      }
      if (e.h != null && (!isFinNum(e.h) || !(e.h > 0))) {
        errs.push(`wave ${e.id}.h 必须为正数`);
      }
      if (e.wave != null) {
        if (typeof e.wave !== 'string' || e.wave.length === 0 || !VALID_WAVE_RE.test(e.wave)) {
          errs.push(`wave ${e.id}.wave 必须是非空合法 WaveDrom 字符序列`);
        }
        if (e.data != null && (!Array.isArray(e.data) || e.data.some(v => typeof v !== 'string'))) {
          errs.push(`wave ${e.id}.data 必须是字符串数组`);
        }
        if (e.period != null && (!isFinNum(e.period) || !(e.period > 0))) {
          errs.push(`wave ${e.id}.period 必须为正数`);
        }
        if (e.phase != null && !isFinNum(e.phase)) {
          errs.push(`wave ${e.id}.phase 必须为数字`);
        }
        if (e.cycleW != null && (!isFinNum(e.cycleW) || !(e.cycleW > 0))) {
          errs.push(`wave ${e.id}.cycleW 必须为正数`);
        }
      } else if (!Array.isArray(e.segments) || e.segments.length === 0) {
        errs.push(`wave ${e.id}.segments 必须是非空数组`);
      } else {
        e.segments.forEach((seg, si) => {
          if (!seg || typeof seg !== 'object' || !isFinNum(seg.w) || !(seg.w > 0)) {
            errs.push(`wave ${e.id}.segments[${si}].w 必须为正数`);
          }
          if (seg && seg.type != null && !WAVE_SEG_TYPES.has(seg.type)) {
            errs.push(`wave ${e.id}.segments[${si}].type 无效: ${seg.type}`);
          }
        });
      }
    }
  }
  if (!Array.isArray(d.scenes) || !d.scenes.length) {
    if (!staticOnly) errs.push('scenes 至少要有一个');
    return errs;
  }
  d.scenes.forEach((sc, si) => {
    if (sc && sc.trail != null && !SCENE_TRAILS.has(sc.trail)) {
      errs.push(`scenes[${si}].trail 无效: ${sc.trail}`);
    }
    if (sc && sc.camera != null && !SCENE_CAMERAS.has(sc.camera)) {
      errs.push(`scenes[${si}].camera 无效: ${sc.camera}`);
    }
    (sc.steps || []).forEach((st, i) => {
      const where = `scenes[${si}].steps[${i}]`;
      const flowItems = arr(st.flow).map(parseFlowItem);
      const flowIds = [];
      for (const fi of flowItems) {
        if (!fi.id) {
          errs.push(`${where}.flow 包含无效条目`);
        } else {
          flowIds.push(fi.id);
        }
      }
      const traceItems = arr(st.trace).map(parseFlowItem);
      const traceIds = [];
      for (const ti of traceItems) {
        if (!ti.id) {
          errs.push(`${where}.trace 包含无效条目`);
        } else {
          traceIds.push(ti.id);
        }
      }
      const refs = [
        ...arr(st.focus), ...arr(st.context), ...arr(st.visited), ...arr(st.show), ...arr(st.hide), ...flowIds, ...traceIds,
        ...Object.keys(st.set || {}), ...Object.keys(st.mark || {}), ...arr(st.notes).map(n => n && n.at),
      ];
      if (st.pulse != null) {
        if (typeof st.pulse !== 'string' && !Array.isArray(st.pulse)) {
          errs.push(`${where}.pulse 必须是元素 id 字符串或数组`);
        } else {
          for (const pid of arr(st.pulse)) {
            if (typeof pid !== 'string' || !pid) {
              errs.push(`${where}.pulse 包含无效元素 id`);
            } else {
              refs.push(pid);
            }
          }
        }
      }
      if (st.camera != null) {
        const cam = st.camera;
        if (typeof cam === 'string') {
          if (!STEP_CAMERA_MODES.has(cam)) {
            errs.push(`${where}.camera 无效: ${cam}`);
          }
        } else if (cam && typeof cam === 'object' && !Array.isArray(cam)) {
          if (cam.target != null) {
            if (typeof cam.target !== 'string' && !Array.isArray(cam.target)) {
              errs.push(`${where}.camera.target 必须是元素 id 字符串或数组`);
            } else {
              const tList = arr(cam.target);
              if (Array.isArray(cam.target) && !tList.length) {
                errs.push(`${where}.camera.target 不能为空数组`);
              }
              for (const tid of tList) {
                if (typeof tid !== 'string' || !tid) {
                  errs.push(`${where}.camera.target 包含无效元素 id`);
                } else {
                  refs.push(tid);
                }
              }
            }
          }
          if (cam.pad != null && (!isFinNum(cam.pad) || !(cam.pad > 0))) {
            errs.push(`${where}.camera.pad 必须为正数`);
          }
          if (cam.maxZoom != null && (!isFinNum(cam.maxZoom) || cam.maxZoom < CAMERA_DEFAULTS.minZoom || cam.maxZoom > CAMERA_DEFAULTS.maxZoomLimit)) {
            errs.push(`${where}.camera.maxZoom 必须是 1..4 之间的数字`);
          }
          if (cam.zoom != null && (!isFinNum(cam.zoom) || cam.zoom < CAMERA_DEFAULTS.minZoom || cam.zoom > CAMERA_DEFAULTS.maxZoomLimit)) {
            errs.push(`${where}.camera.zoom 必须是 1..4 之间的数字`);
          }
          if (cam.dur != null && (!isFinNum(cam.dur) || cam.dur < 0 || cam.dur > CAMERA_DEFAULTS.maxDur)) {
            errs.push(`${where}.camera.dur 必须是 0..2000 之间的数字`);
          }
        } else {
          errs.push(`${where}.camera 必须是 "fit"|"focus" 或对象`);
        }
      }
      arr(st.regions).forEach((reg, ri) => {
        if (!reg || typeof reg !== 'object' || Array.isArray(reg)) {
          errs.push(`${where}.regions[${ri}] 必须是对象`);
          return;
        }
        const ofIds = arr(reg.of);
        if (!ofIds.length) {
          errs.push(`${where}.regions[${ri}].of 不能为空`);
        } else {
          refs.push(...ofIds);
        }
        if (reg.tone != null && !TOKEN_TONES.has(reg.tone)) {
          errs.push(`${where}.regions[${ri}].tone 无效: ${reg.tone}`);
        }
        if (reg.pad != null && (!isFinNum(reg.pad) || reg.pad < 0)) {
          errs.push(`${where}.regions[${ri}].pad 必须是非负数`);
        }
        if (reg.dashed != null && typeof reg.dashed !== 'boolean') {
          errs.push(`${where}.regions[${ri}].dashed 必须是布尔值`);
        }
        if (reg.t0 != null && (!isFinNum(reg.t0) || reg.t0 < 0 || reg.t0 > 1)) {
          errs.push(`${where}.regions[${ri}].t0 必须是 0..1 之间的数字`);
        }
        if (reg.t1 != null && (!isFinNum(reg.t1) || reg.t1 < 0 || reg.t1 > 1)) {
          errs.push(`${where}.regions[${ri}].t1 必须是 0..1 之间的数字`);
        }
      });
      arr(st.badges).forEach((b, bi) => {
        if (!b || typeof b !== 'object' || Array.isArray(b)) {
          errs.push(`${where}.badges[${bi}] 必须是对象`);
          return;
        }
        if (!b.at) {
          errs.push(`${where}.badges[${bi}].at 不能为空`);
        } else {
          refs.push(b.at);
        }
        if (b.corner != null && !BADGE_CORNERS.has(b.corner)) {
          errs.push(`${where}.badges[${bi}].corner 无效: ${b.corner}`);
        }
        if (b.tone != null && !TOKEN_TONES.has(b.tone)) {
          errs.push(`${where}.badges[${bi}].tone 无效: ${b.tone}`);
        }
      });
      const toks = arr(st.tokens);
      toks.forEach((t, ti) => {
        if (!t) return;
        const via = arr(t.via || t.on);
        refs.push(...via);
        for (const vid of via) {
          if (ids[vid] && ids[vid].type !== 'link') {
            errs.push(`${where}.tokens.via 只能是 link: ${vid}`);
          }
        }
        if (t.from) refs.push(t.from);
        if (t.tone != null && !TOKEN_TONES.has(t.tone)) {
          errs.push(`${where}.tokens[${ti}].tone 无效: ${t.tone}`);
        }
        if (t.once != null && typeof t.once !== 'boolean') {
          errs.push(`${where}.tokens[${ti}].once 必须是布尔值`);
        }
        if (t.repeat != null && (!Number.isInteger(t.repeat) || t.repeat < 1)) {
          errs.push(`${where}.tokens[${ti}].repeat 必须是正整数`);
        }
        if (t.after != null) {
          if (!Number.isInteger(t.after) || t.after < 0 || t.after >= toks.length || t.after === ti) {
            errs.push(`${where}.tokens[${ti}].after 索引无效: ${t.after}`);
          }
        }
      });
      // Detect cycles in token `after` dependencies
      const state = new Array(toks.length).fill(0);
      const hasAfterCycle = idx => {
        if (state[idx] === 1) return true;
        if (state[idx] === 2) return false;
        state[idx] = 1;
        const t = toks[idx];
        const next = t && Number.isInteger(t.after) && t.after >= 0 && t.after < toks.length && t.after !== idx
          ? t.after
          : -1;
        if (next >= 0 && hasAfterCycle(next)) return true;
        state[idx] = 2;
        return false;
      };
      for (let ti = 0; ti < toks.length; ti++) {
        if (state[ti] === 0 && hasAfterCycle(ti)) {
          errs.push(`${where}.tokens 存在循环 after 依赖`);
          break;
        }
      }
      for (const r of refs) if (!ids[r]) errs.push(`${where} 引用了不存在的 id: ${r}`);
      for (const r of flowIds) if (ids[r] && ids[r].type !== 'link') errs.push(`${where}.flow 只能是 link: ${r}`);
      for (const r of traceIds) if (ids[r] && ids[r].type !== 'link') errs.push(`${where}.trace 只能是 link: ${r}`);
    });
  });
  return errs;
}

// Lightweight runtime structural validator used by DgPlayer.check.
// ZERO node:* imports, ZERO elkjs, ZERO DOM globals.
import {
  arr,
  BADGE_CORNERS,
  isFinNum,
  parseEndpoint,
  parseFlowItem,
  SCENE_TRAILS,
  TOKEN_TONES,
  WAVE_SEG_TYPES,
} from './model.mjs';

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
  for (const e of d.elements) {
    if (!e || typeof e !== 'object') continue;
    if (e.type === 'link') {
      const hasRoute = Array.isArray(e.route) && e.route.length >= 2;
      for (const k of ['from', 'to']) {
        if (e[k] == null && hasRoute) continue;
        const t = e[k] != null ? ids[parseEndpoint(e[k]).id] : null;
        if (!t || (t.type !== 'node' && t.type !== 'group' && t.type)) {
          errs.push(`link ${e.id}.${k} 指向不存在的节点: ${e[k]}`);
        }
      }
    } else if (e.type === 'group' && Array.isArray(e.contains)) {
      for (const cid of e.contains) {
        if (!ids[cid]) errs.push(`group ${e.id}.contains 引用了不存在的 id: ${cid}`);
      }
    } else if (e.type === 'wave') {
      if (!isFinNum(e.x) || !isFinNum(e.y)) {
        errs.push(`wave ${e.id} 需要数字坐标 x, y`);
      }
      if (e.h != null && (!isFinNum(e.h) || !(e.h > 0))) {
        errs.push(`wave ${e.id}.h 必须为正数`);
      }
      if (!Array.isArray(e.segments) || e.segments.length === 0) {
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

// SVG group rendering, containment-depth paint sorting, ancestor on-solid detection, and memberships.
// ZERO node:* imports, ZERO runtime dependencies, ZERO layout imports.
import { arr, isFinNum, round1 } from '../core/model.mjs';
import { estimateTextWidth, groupLabelBox } from '../core/text.mjs';
import { kindVar, svgEl, writeRichSpanContent, writeSvgLines } from './svg-primitives.mjs';

const EPS = 1e-6;

function isStrictlyContained(inner, outer, outerArea) {
  return Boolean(
    inner &&
    outer &&
    inner.x >= outer.x - EPS &&
    inner.y >= outer.y - EPS &&
    inner.x + inner.w <= outer.x + outer.w + EPS &&
    inner.y + inner.h <= outer.y + outer.h + EPS &&
    inner.w * inner.h < outerArea - EPS
  );
}

/**
 * Sort groups in SVG paint order so container ancestors always paint BEFORE nested children
 * regardless of exact areas or overlay ordering:
 *   1. Containment depth ascending (root groups -> inner subgroups)
 *   2. Bounding-box area descending (larger backdrop groups first at equal depth)
 *   3. Original element order ascending
 */
export function sortGroupsForPaint(groups) {
  if (!Array.isArray(groups) || groups.length <= 1) return [...arr(groups)];

  const groupById = new Map();
  const origIdx = new Map();
  groups.forEach((g, i) => {
    if (g && g.id) groupById.set(g.id, g);
    origIdx.set(g, i);
  });

  const parentsOf = new Map();
  for (const g of groups) {
    if (g && g.id) parentsOf.set(g.id, new Set());
  }

  for (const p of groups) {
    if (!p || !p.id) continue;
    if (Array.isArray(p.contains)) {
      for (const cid of p.contains) {
        if (cid !== p.id && groupById.has(cid)) {
          parentsOf.get(cid).add(p.id);
        }
      }
    } else if (p._box) {
      const pArea = p._box.w * p._box.h;
      for (const c of groups) {
        if (!c || c === p || !c.id || !c._box) continue;
        if (isStrictlyContained(c._box, p._box, pArea)) {
          parentsOf.get(c.id).add(p.id);
        }
      }
    }
  }

  const depthCache = new Map();
  const depthOf = (gid, seen = new Set()) => {
    if (depthCache.has(gid)) return depthCache.get(gid);
    if (seen.has(gid)) return 0;
    seen.add(gid);
    let maxParentDepth = -1;
    for (const pid of parentsOf.get(gid) || []) {
      maxParentDepth = Math.max(maxParentDepth, depthOf(pid, seen));
    }
    seen.delete(gid);
    const d = maxParentDepth + 1;
    depthCache.set(gid, d);
    return d;
  };

  return [...groups].sort((a, b) => {
    const da = a && a.id ? depthOf(a.id) : 0;
    const db = b && b.id ? depthOf(b.id) : 0;
    if (da !== db) return da - db;
    const areaA = a?._box ? a._box.w * a._box.h : 0;
    const areaB = b?._box ? b._box.w * b._box.h : 0;
    if (Math.abs(areaB - areaA) > EPS) return areaB - areaA;
    return (origIdx.get(a) ?? 0) - (origIdx.get(b) ?? 0);
  });
}

function pointInBox(px, py, box) {
  return Boolean(
    box &&
    px >= box.x - EPS &&
    px <= box.x + box.w + EPS &&
    py >= box.y - EPS &&
    py <= box.y + box.h + EPS
  );
}

function resolveGroupLabelOnSolid(ctx, e, pos, hasExactLabelPt, box, size) {
  const isOutside = hasExactLabelPt || /-outside$/.test(pos);
  if (!isOutside) {
    return e.fill === 'solid';
  }
  const allGroups = Array.isArray(ctx.allGroups) ? ctx.allGroups : [];
  if (!allGroups.length) return false;

  const gb = groupLabelBox({ ...e, ...box, size }, size);
  if (!gb) return false;
  const cx = gb.x + gb.w / 2;
  const cy = gb.y + gb.h / 2;

  const myPos = allGroups.indexOf(e);
  const candidates = [];
  for (let i = 0; i < allGroups.length; i++) {
    const g = allGroups[i];
    if (!g || g === e || !g._box) continue;
    if (myPos >= 0 && i > myPos) continue;
    if (g.fill !== 'solid' && g.fill !== 'surface') continue;
    if (pointInBox(cx, cy, g._box)) {
      candidates.push({ g, i });
    }
  }
  if (!candidates.length) return false;
  // Paint index descending (innermost painted container wins; break ties by smaller area)
  candidates.sort((a, b) => {
    if (b.i !== a.i) return b.i - a.i;
    return (a.g._box.w * a.g._box.h) - (b.g._box.w * b.g._box.h);
  });
  return candidates[0].g.fill === 'solid';
}

export function drawGroup(ctx, e) {
  const { layers, kinds, base, gMap } = ctx;
  const kDef = e.kind != null ? kinds[e.kind] : null;
  const hasColorKind = Boolean(kDef && kDef.slot != null && kDef.slot !== 'neutral');
  const cls = ['el', 'group'];
  if (hasColorKind) cls.push('has-kind');
  if (e.sharp) cls.push('is-sharp');
  if (e.border === 'solid') cls.push('b-solid');
  else if (e.border === 'none') cls.push('b-none');
  if (e.fill === 'tint' || e.fill === 'surface' || e.fill === 'solid') {
    cls.push(`f-${e.fill}`);
  }

  const hasExactLabelPt = Array.isArray(e.labelPos) && e.labelPos.length === 2 && isFinNum(e.labelPos[0]) && isFinNum(e.labelPos[1]);
  const pos = typeof e.labelPos === 'string' ? e.labelPos : 'bottom-left';
  const containsCsv = Array.isArray(e.contains) && e.contains.length ? e.contains.join(',') : null;
  const g = svgEl('g', {
    class: cls.join(' '),
    'data-id': e.id,
    'data-label-pos': hasExactLabelPt ? 'point-outside' : pos,
    'data-contains': containsCsv,
    'data-overlay': e.overlay ? '1' : null,
    'data-fill': e.fill || null,
  }, layers.groups);
  g.style.setProperty('--k', kindVar(kinds, e.kind));
  const { x, y, w, h } = e._box;
  if (typeof e.contour === 'string' && e.contour.trim()) {
    svgEl('path', { class: 'frame', d: e.contour.trim() }, g);
  } else {
    svgEl('rect', {
      class: 'frame',
      x: round1(x),
      y: round1(y),
      width: round1(w),
      height: round1(h),
      ...(e.sharp ? { rx: 0, ry: 0 } : {}),
    }, g);
  }
  e._glbl = null;
  e._glblFallback = null;
  if (e.label) {
    const size = e.size || base * 0.95;
    const lines = String(e.label).split('\n');
    const gw = Math.max(...lines.map(s => estimateTextWidth(s, size)));
    const gh = lines.length > 1
      ? lines.length * size + (lines.length - 1) * size * 0.22 + size * 0.25
      : size * 1.35;
    const onSolid = resolveGroupLabelOnSolid(ctx, e, pos, hasExactLabelPt, { x, y, w, h }, size);
    const lblCls = onSolid ? 'glbl on-solid' : 'glbl';

    if (hasExactLabelPt) {
      const lx = e.labelPos[0];
      const cy = e.labelPos[1];
      const ly = cy + size * 0.34;
      const t = svgEl('text', {
        class: lblCls,
        'font-size': round1(size),
        'text-anchor': 'middle',
      }, g);
      if (lines.length > 1) {
        writeSvgLines(t, e.label, round1(lx), round1(cy), size);
      } else {
        t.setAttribute('x', round1(lx));
        t.setAttribute('y', round1(ly));
        writeRichSpanContent(t, e.label, size);
      }
      e._glbl = t;
      e._glblFallback = { x: lx - gw / 2, y: cy - gh / 2, w: gw, h: gh };
    } else {
      const p = size * 0.7;
      const left = !/right/.test(pos);
      const top = /top/.test(pos);
      const outside = /-outside$/.test(pos);
      const mid = /^(top|bottom)(-outside)?$/.test(pos);
      const lx = mid ? x + w / 2 : left ? x + p : x + w - p;
      const ly = outside
        ? (top ? y - p - size * 0.25 : y + h + p + size * 0.95)
        : (top ? y + p + size * 0.8 : y + h - p);
      const anchor = mid ? 'middle' : left ? 'start' : 'end';
      const t = svgEl('text', {
        class: lblCls,
        'font-size': round1(size),
        'text-anchor': anchor,
      }, g);
      let fy;
      if (lines.length > 1) {
        const cy = outside
          ? (top ? y - p - (lines.length * size * 0.6) : y + h + p + (lines.length * size * 0.6))
          : (top ? y + p + (lines.length * size * 0.55) : y + h - p - (lines.length - 1) * size * 0.6);
        writeSvgLines(t, e.label, round1(lx), round1(cy), size);
        fy = cy - gh / 2;
      } else {
        t.setAttribute('x', round1(lx));
        t.setAttribute('y', round1(ly));
        writeRichSpanContent(t, e.label, size);
        fy = outside
          ? (top ? y - p - gh : y + h + p)
          : (top ? y + p - 2 : y + h - p - size - 2);
      }
      const gx = anchor === 'start' ? lx : anchor === 'end' ? lx - gw : lx - gw / 2;
      e._glbl = t;
      e._glblFallback = { x: gx, y: fy, w: gw, h: gh };
    }
  }
  gMap[e.id] = g;
}

export function computeGroupMemberships(data, idx, groups) {
  for (const g of groups) {
    const m = new Set();
    if (Array.isArray(g.contains)) {
      for (const cid of g.contains) {
        if (cid !== g.id && idx[cid]) m.add(cid);
      }
    } else if (g._box) {
      const gb = g._box;
      const gArea = gb.w * gb.h;
      for (const e of data.elements) {
        if (e === g) continue;
        if (e.type === 'node' || e.type === 'group' || e.type === 'wave') {
          if (isStrictlyContained(e._box, gb, gArea)) m.add(e.id);
        } else if (e.type === 'label' && !e.attach) {
          if (isStrictlyContained(e._box, gb, gArea)) m.add(e.id);
        }
      }
    }
    g._members = m;
  }

  const expandMembers = (g, seen) => {
    const res = new Set(g._members);
    seen.add(g.id);
    for (const mid of [...res]) {
      const sub = idx[mid];
      if (sub && sub.type === 'group' && !seen.has(sub.id)) {
        for (const dm of expandMembers(sub, seen)) res.add(dm);
      }
    }
    seen.delete(g.id);
    return res;
  };

  for (const g of groups) {
    g._members = expandMembers(g, new Set());
    for (const e of data.elements) {
      if (e.type === 'link' && e._from && e._to && g._members.has(e._from) && g._members.has(e._to)) {
        g._members.add(e.id);
      }
    }
  }
}

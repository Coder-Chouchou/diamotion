// Pure structural lint rules: theme-agnostic guard, layout/canvas, kinds,
// elements, references, group cycles, and static geometry.
// ZERO node:* imports, ZERO DOM globals.
import {
  SIDES,
  LABEL_SIDES,
  SHAPES,
  ORIENTS,
  GROUP_BORDERS,
  GROUP_FILLS,
  GROUP_LABEL_POS,
  GROUP_CONTENT_ALIGNS,
  NODE_FILLS,
  BAR_LABEL_POS,
  LINK_ROUTING_MODES,
  VERTICAL_DIRS,
  WAVE_SEG_TYPES,
  LINK_STYLES,
  LINK_Z_LAYERS,
  LAYOUT_ENGINES,
  AUTO_LAYOUT_ENGINES,
  GV_ENGINES,
  GV_SPLINES,
  LAYER_CONSTRAINTS,
  LAYOUT_DIRS,
  LAYOUT_ROUTING,
  LAYOUT_WRAPPING,
  ELEMENT_TYPES,
  isFinNum,
  parseEndpoint,
  getLayoutMode,
  collectSubdiagramMemberIds,
} from '../core/model.mjs';
import { estimateTextWidth } from '../core/text.mjs';
import {
  resolveWaveCycleValue,
  VALID_WAVE_RE,
  WAVE_ENDPOINT_SIDES,
} from '../core/wave.mjs';

export const themeAgnosticRootRule = {
  id: 'theme-agnostic-root',
  run(ctx) {
    ctx.checkForbidden(ctx.d, 'root');
    if (ctx.d.prompt != null && typeof ctx.d.prompt !== 'string') {
      ctx.fatal('prompt must be a string');
    }
  },
};

function validateLayoutConfig(layout, prefix, ctx, { allowBoolean = false } = {}) {
  if (layout == null) return;
  if (typeof layout === 'boolean') {
    if (!allowBoolean) ctx.fatal(`${prefix} must be an engine string or layout config object`);
    return;
  }
  if (typeof layout === 'string') {
    if (!LAYOUT_ENGINES.has(layout)) {
      ctx.fatal(`${prefix} "${layout}" must be one of faithful|elk|grid|sequence|graphviz|manual`);
    }
    return;
  }
  if (typeof layout !== 'object' || Array.isArray(layout)) {
    ctx.fatal(`${prefix} must be an engine string or layout config object`);
    return;
  }
  if (layout.engine != null && !LAYOUT_ENGINES.has(layout.engine)) {
    ctx.fatal(`${prefix}.engine "${layout.engine}" must be one of faithful|elk|grid|sequence|graphviz|manual`);
  }
  if (layout.direction != null && !LAYOUT_DIRS.has(layout.direction)) {
    ctx.fatal(`${prefix}.direction "${layout.direction}" must be one of DOWN|RIGHT|UP|LEFT`);
  }
  if (layout.routing != null && !LAYOUT_ROUTING.has(layout.routing)) {
    ctx.fatal(`${prefix}.routing "${layout.routing}" must be ORTHOGONAL or POLYLINE`);
  }
  if (layout.splines != null && !GV_SPLINES.has(layout.splines)) {
    ctx.fatal(`${prefix}.splines "${layout.splines}" must be one of spline|curved|polyline|ortho|line`);
  }
  if (layout.gvEngine != null && !GV_ENGINES.has(layout.gvEngine)) {
    ctx.fatal(`${prefix}.gvEngine "${layout.gvEngine}" must be one of dot|circo|neato|fdp`);
  }
  if (layout.wrapping != null && !LAYOUT_WRAPPING.has(layout.wrapping)) {
    ctx.fatal(`${prefix}.wrapping "${layout.wrapping}" must be OFF, SINGLE_EDGE, or MULTI_EDGE`);
  }
  if (layout.aspectRatio != null && (!isFinNum(layout.aspectRatio) || !(layout.aspectRatio > 0))) {
    ctx.fatal(`${prefix}.aspectRatio must be a positive number`);
  }
  for (const k of ['nodeGap', 'layerGap', 'groupPad', 'edgeGap', 'pad', 'colGap', 'rowGap', 'actorGap', 'stepGap']) {
    if (layout[k] != null && (!isFinNum(layout[k]) || layout[k] < 0)) {
      ctx.fatal(`${prefix}.${k} must be a non-negative number`);
    }
  }
  for (const k of ['preserveOrder', 'uniformCols', 'uniformRows', 'stretchCells', 'concentrate']) {
    if (layout[k] != null && typeof layout[k] !== 'boolean') {
      ctx.fatal(`${prefix}.${k} must be a boolean`);
    }
  }
}

export const layoutAndCanvasRule = {
  id: 'layout-and-canvas',
  run(ctx) {
    const { d } = ctx;
    const layoutMode = ctx.layoutMode || getLayoutMode(d);
    const isAutoLayout = AUTO_LAYOUT_ENGINES.has(layoutMode);
    const isFaithful = layoutMode === 'faithful';

    validateLayoutConfig(d.layout, 'layout', ctx, { allowBoolean: true });

    // Canvas checks
    if (d.canvas != null) {
      if (
        typeof d.canvas !== 'object' ||
        !isFinNum(d.canvas.w) ||
        !(d.canvas.w > 0) ||
        !isFinNum(d.canvas.h) ||
        !(d.canvas.h > 0)
      ) {
        ctx.fatal('canvas.w / canvas.h must be positive numbers');
      }
    } else if (!isAutoLayout && !isFaithful) {
      ctx.fatal('canvas.w / canvas.h are required in manual-coordinate mode');
    }
  },
};

export const kindsRule = {
  id: 'kinds',
  run(ctx) {
    const { d } = ctx;
    if (d.kinds != null && (typeof d.kinds !== 'object' || Array.isArray(d.kinds))) {
      ctx.fatal('kinds must be an object');
      return;
    }
    const kinds = d.kinds || {};
    for (const [k, v] of Object.entries(kinds)) {
      if (!v || typeof v !== 'object' || Array.isArray(v)) {
        ctx.fatal(`kinds.${k} must be an object`);
        continue;
      }
      ctx.checkForbidden(v, `kinds.${k}`);
      if (!(v.slot === 'neutral' || (Number.isInteger(v.slot) && v.slot >= 1 && v.slot <= 6))) {
        ctx.fatal(`kinds.${k}.slot must be 1..6 or "neutral"`);
      }
    }
  },
};

export const elementsRule = {
  id: 'elements',
  run(ctx) {
    const { d, kinds, isAutoLayout, isFaithful } = ctx;
    if (!Array.isArray(d.elements)) {
      ctx.fatal('elements must be an array');
      return;
    }

    const seenIds = new Set();
    const subMemberIds = collectSubdiagramMemberIds(d.elements);
    for (let ei = 0; ei < d.elements.length; ei++) {
      const e = d.elements[ei];
      if (!e || typeof e !== 'object' || Array.isArray(e)) {
        ctx.fatal(`elements[${ei}] must be an object`);
        continue;
      }
      const type = e.type || 'node';
      const label = e.id || `elements[${ei}]`;
      ctx.checkForbidden(e, `element "${label}"`, {
        allowStyle: type === 'link',
        allowFill: type === 'group' || type === 'node',
      });

      if (!e.id) {
        ctx.fatal(`elements[${ei}]: missing id`);
        continue;
      }
      if (!/^[A-Za-z][\w-]*$/.test(e.id)) {
        ctx.fatal(`bad id "${e.id}" (letters, digits, _ and - only; no dots)`);
      }
      if (seenIds.has(e.id)) {
        ctx.fatal(`duplicate id "${e.id}"`);
      }
      seenIds.add(e.id);
      ctx.ids[e.id] = e;
      ctx.types[e.id] = type;

      if (!ELEMENT_TYPES.has(type)) {
        ctx.fatal(`${e.id}: unknown type "${type}"`);
      }
      if (e.kind != null && (!Object.hasOwn(kinds, e.kind) || !kinds[e.kind])) {
        ctx.fatal(`${e.id}: kind "${e.kind}" not declared in kinds`);
      }
      const effectiveAuto = isAutoLayout || subMemberIds.has(e.id);

      if (type === 'node' || type === 'group') {
        if (effectiveAuto) {
          for (const k of ['x', 'y']) {
            if (e[k] != null && !isFinNum(e[k])) ctx.fatal(`${e.id}: ${k} must be a number`);
          }
          for (const k of ['w', 'h', 'minW', 'minH']) {
            if (e[k] != null && (!isFinNum(e[k]) || !(e[k] > 0))) {
              ctx.fatal(`${e.id}: ${k} must be a positive number`);
            }
          }
        } else if (isFaithful) {
          const isAutoGroup = type === 'group' && Array.isArray(e.contains) && e.contains.length > 0;
          if (isAutoGroup) {
            for (const k of ['x', 'y']) {
              if (e[k] != null && !isFinNum(e[k])) ctx.fatal(`${e.id}: ${k} must be a number`);
            }
            for (const k of ['w', 'h', 'minW', 'minH']) {
              if (e[k] != null && (!isFinNum(e[k]) || !(e[k] > 0))) {
                ctx.fatal(`${e.id}: ${k} must be a positive number`);
              }
            }
          } else if (type === 'node') {
            for (const k of ['x', 'y']) {
              if (!isFinNum(e[k])) ctx.fatal(`${e.id}: ${k} must be a number`);
            }
            for (const k of ['w', 'h', 'minW', 'minH']) {
              if (e[k] != null && (!isFinNum(e[k]) || !(e[k] > 0))) {
                ctx.fatal(`${e.id}: ${k} must be a positive number`);
              }
            }
          } else {
            for (const k of ['x', 'y']) {
              if (!isFinNum(e[k])) ctx.fatal(`${e.id}: ${k} must be a number`);
            }
            for (const k of ['w', 'h']) {
              if (!isFinNum(e[k]) || !(e[k] > 0)) ctx.fatal(`${e.id}: ${k} must be a positive number`);
            }
          }
          if (
            d.canvas &&
            isFinNum(e.x) &&
            isFinNum(e.y) &&
            isFinNum(e.w) &&
            isFinNum(e.h) &&
            (e.x < 0 || e.y < 0 || e.x + e.w > d.canvas.w + 1 || e.y + e.h > d.canvas.h + 1)
          ) {
            ctx.policy(`${e.id}: outside canvas (${e.x},${e.y} ${e.w}x${e.h} vs ${d.canvas.w}x${d.canvas.h})`);
          }
        } else if (type === 'group' && (e.layout != null || subMemberIds.has(e.id) || (Array.isArray(e.contains) && e.contains.some(cid => subMemberIds.has(cid))))) {
          for (const k of ['x', 'y']) {
            if (e[k] != null && !isFinNum(e[k])) ctx.fatal(`${e.id}: ${k} must be a number`);
          }
          for (const k of ['w', 'h', 'minW', 'minH']) {
            if (e[k] != null && (!isFinNum(e[k]) || !(e[k] > 0))) {
              ctx.fatal(`${e.id}: ${k} must be a positive number`);
            }
          }
        } else {
          for (const k of ['x', 'y']) {
            if (!isFinNum(e[k])) ctx.fatal(`${e.id}: ${k} must be a number`);
          }
          for (const k of ['w', 'h']) {
            if (!isFinNum(e[k]) || !(e[k] > 0)) ctx.fatal(`${e.id}: ${k} must be a positive number`);
          }
          if (
            d.canvas &&
            isFinNum(e.x) &&
            isFinNum(e.y) &&
            isFinNum(e.w) &&
            isFinNum(e.h) &&
            (e.x < 0 || e.y < 0 || e.x + e.w > d.canvas.w + 1 || e.y + e.h > d.canvas.h + 1)
          ) {
            ctx.policy(`${e.id}: outside canvas (${e.x},${e.y} ${e.w}x${e.h} vs ${d.canvas.w}x${d.canvas.h})`);
          }
        }
      }

      if (type === 'node') {
        if (e.shape && !SHAPES.has(e.shape)) ctx.fatal(`${e.id}: unknown shape "${e.shape}"`);
        if (e.fill != null && !NODE_FILLS.has(e.fill)) {
          ctx.fatal(`${e.id}: invalid node fill "${e.fill}" (use tint|surface|solid)`);
        }
        if (e.shape === 'bar' && e.labelPos != null && !BAR_LABEL_POS.has(e.labelPos)) {
          ctx.fatal(`${e.id}: invalid bar labelPos "${e.labelPos}" (use top|bottom|left|right)`);
        }
        if (e.vertical != null && typeof e.vertical !== 'boolean') {
          ctx.fatal(`${e.id}: vertical must be a boolean`);
        }
        if (e.orient != null && !ORIENTS.has(e.orient)) {
          ctx.fatal(`${e.id}: invalid orient "${e.orient}" (use right|left|down|up)`);
        }
        if (e.verticalDir != null && !VERTICAL_DIRS.has(e.verticalDir)) {
          ctx.fatal(`${e.id}: invalid verticalDir "${e.verticalDir}" (use up|down)`);
        }
        for (const k of ['dashed', 'sharp', 'double', 'stack']) {
          if (e[k] != null && typeof e[k] !== 'boolean') {
            ctx.fatal(`${e.id}: ${k} must be a boolean`);
          }
        }
        if (e.layer != null && !LAYER_CONSTRAINTS.has(e.layer)) {
          ctx.fatal(`${e.id}: invalid layer "${e.layer}" (use FIRST|LAST|FIRST_SEPARATE|LAST_SEPARATE|NONE)`);
        }
        if (e.layerConstraint != null && !LAYER_CONSTRAINTS.has(e.layerConstraint)) {
          ctx.fatal(`${e.id}: invalid layerConstraint "${e.layerConstraint}"`);
        }
      }

      for (const k of ['row', 'col']) {
        if (e[k] != null && (!Number.isInteger(e[k]) || e[k] < 0)) {
          ctx.fatal(`${e.id}: ${k} must be a non-negative integer`);
        }
      }
      for (const k of ['rowSpan', 'colSpan']) {
        if (e[k] != null && (!Number.isInteger(e[k]) || e[k] < 1)) {
          ctx.fatal(`${e.id}: ${k} must be a positive integer`);
        }
      }

      if (type === 'group') {
        if (e.border != null && !GROUP_BORDERS.has(e.border)) {
          ctx.fatal(`${e.id}: invalid group border "${e.border}" (use dashed|solid|none)`);
        }
        if (e.fill != null && !GROUP_FILLS.has(e.fill)) {
          ctx.fatal(`${e.id}: invalid group fill "${e.fill}" (use none|tint|surface|solid)`);
        }
        if (e.sharp != null && typeof e.sharp !== 'boolean') {
          ctx.fatal(`${e.id}: group sharp must be a boolean`);
        }
        if (e.contentAlign != null && !GROUP_CONTENT_ALIGNS.has(e.contentAlign)) {
          ctx.fatal(`${e.id}: invalid group contentAlign "${e.contentAlign}" (use center|left|right|top|bottom)`);
        }
        if (e.layout != null) {
          validateLayoutConfig(e.layout, `${e.id}.layout`, ctx);
        }
        if (e.labelPos != null) {
          const validStr = typeof e.labelPos === 'string' && GROUP_LABEL_POS.has(e.labelPos);
          const validPt = Array.isArray(e.labelPos) && e.labelPos.length === 2 && isFinNum(e.labelPos[0]) && isFinNum(e.labelPos[1]);
          if (!validStr && !validPt) {
            ctx.fatal(`${e.id}: invalid group labelPos "${e.labelPos}"`);
          }
        }
        if (e.overlay != null && typeof e.overlay !== 'boolean') {
          ctx.fatal(`${e.id}: group overlay must be a boolean`);
        }
        if (e.contour != null && (typeof e.contour !== 'string' || !e.contour.trim())) {
          ctx.fatal(`${e.id}: group contour must be a non-empty SVG path string`);
        }
      }

      if (type === 'wave') {
        if (effectiveAuto) {
          if (e.x != null && !isFinNum(e.x)) ctx.fatal(`${e.id}: wave x must be a number`);
          if (e.y != null && !isFinNum(e.y)) ctx.fatal(`${e.id}: wave y must be a number`);
        } else if (!isFinNum(e.x) || !isFinNum(e.y)) {
          ctx.fatal(`${e.id}: wave needs numeric x, y`);
        }
        if (e.h != null && (!isFinNum(e.h) || !(e.h > 0))) {
          ctx.fatal(`${e.id}: wave h must be a positive number`);
        }
        if (e.wave != null) {
          if (typeof e.wave !== 'string' || e.wave.length === 0 || !VALID_WAVE_RE.test(e.wave)) {
            ctx.fatal(`${e.id}: wave string must be non-empty and contain only valid WaveDrom chars (pPnN01lhLH=2-9xz.|)`);
          }
          if (e.data != null) {
            if (!Array.isArray(e.data) || e.data.some(v => typeof v !== 'string')) {
              ctx.fatal(`${e.id}: wave data must be an array of strings`);
            }
          }
          if (e.period != null && (!isFinNum(e.period) || !(e.period > 0))) {
            ctx.fatal(`${e.id}: wave period must be a positive number`);
          }
          if (e.phase != null && !isFinNum(e.phase)) {
            ctx.fatal(`${e.id}: wave phase must be a finite number`);
          }
          if (e.ticks != null && typeof e.ticks !== 'boolean' && typeof e.ticks !== 'string') {
            ctx.fatal(`${e.id}: wave ticks must be a boolean or prefix string`);
          }
          if (e.tickStart != null && !Number.isInteger(e.tickStart)) {
            ctx.fatal(`${e.id}: wave tickStart must be an integer`);
          }
          if (e.nodes != null && typeof e.nodes !== 'string') {
            ctx.fatal(`${e.id}: wave nodes must be a string`);
          }
          if (e.cycleW != null && (!isFinNum(e.cycleW) || !(e.cycleW > 0))) {
            ctx.fatal(`${e.id}: wave cycleW must be a positive number`);
          }
        } else if (!Array.isArray(e.segments) || e.segments.length === 0) {
          ctx.fatal(`${e.id}: wave segments must be a non-empty array`);
        } else {
          e.segments.forEach((seg, si) => {
            if (!seg || typeof seg !== 'object' || Array.isArray(seg)) {
              ctx.fatal(`${e.id}.segments[${si}] must be an object`);
              return;
            }
            ctx.checkForbidden(seg, `${e.id}.segments[${si}]`);
            if (!seg.type || !WAVE_SEG_TYPES.has(seg.type)) {
              ctx.fatal(`${e.id}.segments[${si}]: invalid wave segment type "${seg.type}"`);
            }
            if (!isFinNum(seg.w) || !(seg.w > 0)) {
              ctx.fatal(`${e.id}.segments[${si}]: w must be a positive number`);
            }
            if (seg.from != null && (!isFinNum(seg.from) || seg.from < 0 || seg.from > 1)) {
              ctx.fatal(`${e.id}.segments[${si}]: from must be a number in 0..1`);
            }
            if (seg.to != null && (!isFinNum(seg.to) || seg.to < 0 || seg.to > 1)) {
              ctx.fatal(`${e.id}.segments[${si}]: to must be a number in 0..1`);
            }
            if (seg.cycles != null && (!isFinNum(seg.cycles) || !(seg.cycles > 0))) {
              ctx.fatal(`${e.id}.segments[${si}]: cycles must be a positive number`);
            }
            if (seg.highlight != null && typeof seg.highlight !== 'boolean') {
              ctx.fatal(`${e.id}.segments[${si}]: highlight must be a boolean`);
            }
          });
        }
      }

      if (type === 'label') {
        if (e.text == null && e.label == null) ctx.fatal(`${e.id}: label needs text or label`);
        if (e.side != null && !LABEL_SIDES.has(e.side)) {
          ctx.fatal(`${e.id}: label side "${e.side}" must be top|bottom|left|right`);
        }
        if (e.gap != null && (!isFinNum(e.gap) || e.gap < 0)) {
          ctx.fatal(`${e.id}: label gap must be a non-negative number`);
        }
        const coordsOptional = Boolean(e.attach) || effectiveAuto;
        if (coordsOptional) {
          if (e.x != null && !isFinNum(e.x)) ctx.fatal(`${e.id}: label x must be a number`);
          if (e.y != null && !isFinNum(e.y)) ctx.fatal(`${e.id}: label y must be a number`);
        } else if (!isFinNum(e.x) || !isFinNum(e.y)) {
          ctx.fatal(`${e.id}: label needs numeric x, y`);
        }
      }
    }
  },
};

export const referencesRule = {
  id: 'references',
  run(ctx) {
    const { d, ids, types, hasElements, layoutMode } = ctx;
    if (!hasElements) return;

    for (const e of d.elements) {
      if (!e || typeof e !== 'object' || !e.id) continue;
      const type = types[e.id];
      if (type === 'link') {
        const hasValidRoute =
          Array.isArray(e.route) &&
          e.route.length >= 2 &&
          e.route.every(pt => Array.isArray(pt) && pt.length === 2 && isFinNum(pt[0]) && isFinNum(pt[1]));
        const hasValidPath = typeof e.path === 'string' && e.path.trim().length > 0;
        if (e.path != null && !hasValidPath) {
          ctx.fatal(`${e.id}: path must be a non-empty SVG path string`);
        }
        const allowStandalone = (layoutMode !== 'elk' && layoutMode !== 'graphviz') && (hasValidRoute || hasValidPath);

        for (const k of ['from', 'to']) {
          if (e[k] == null && allowStandalone) continue;
          if (e[k] == null || typeof e[k] !== 'string') {
            ctx.fatal(`${e.id}.${k}: required endpoint string`);
            continue;
          }
          const p = parseEndpoint(e[k]);
          const t = ids[p.id];
          if (t && types[p.id] === 'wave') {
            if (p.cycle === undefined) {
              ctx.fatal(`${e.id}.${k}: wave endpoint "${e[k]}" requires @<cycle> anchor (e.g. "${p.id}@2")`);
            } else {
              const cyc = resolveWaveCycleValue(t, p.cycle);
              if (!isFinNum(cyc) || cyc < 0) {
                ctx.fatal(`${e.id}.${k}: invalid wave cycle/node anchor "${e[k]}"`);
              }
              if (p.side && !WAVE_ENDPOINT_SIDES.has(p.side)) {
                ctx.fatal(`${e.id}.${k}: bad wave side "${p.side}" (use top|bottom|mid|center)`);
              }
            }
          } else {
            if (!t || (types[p.id] !== 'node' && types[p.id] !== 'group')) {
              ctx.fatal(`${e.id}.${k}: "${e[k]}" is not a node/group`);
            } else if (p.cycle !== undefined) {
              ctx.fatal(`${e.id}.${k}: @cycle syntax "${e[k]}" is only valid on wave tracks`);
            }
            if (p.side && !SIDES.has(p.side)) {
              ctx.fatal(`${e.id}.${k}: bad side "${p.side}"`);
            }
            if (p.at != null && (!isFinNum(p.at) || !(p.at >= 0 && p.at <= 1))) {
              ctx.fatal(`${e.id}.${k}: anchor fraction must be 0..1`);
            }
          }
        }

        if (e.style != null && !LINK_STYLES.has(e.style)) {
          ctx.alwaysErr(`${e.id}: invalid link style "${e.style}" (use "line", "bus", "guide", or "block")`);
        }
        if (e.routing != null && !LINK_ROUTING_MODES.has(e.routing)) {
          ctx.fatal(`${e.id}: invalid link routing "${e.routing}" (use auto|straight|orthogonal)`);
        }
        if (e.z != null && !LINK_Z_LAYERS.has(e.z)) {
          ctx.fatal(`${e.id}: invalid link z "${e.z}" (use "auto" or "top")`);
        }
        for (const k of ['labelRotate', 'labelBg', 'dashed']) {
          if (e[k] != null && typeof e[k] !== 'boolean') {
            ctx.fatal(`${e.id}: link ${k} must be a boolean`);
          }
        }
        if (e.style === 'bus' && e.curve) {
          ctx.warn(`${e.id}: bus style with curve renders approximately`);
        }
        if (e.points != null) {
          const validPts =
            Array.isArray(e.points) &&
            e.points.every(pt => Array.isArray(pt) && pt.length === 2 && isFinNum(pt[0]) && isFinNum(pt[1]));
          if (!validPts) ctx.fatal(`${e.id}: points must be an array of [x, y] coordinate pairs`);
        }
        if (e.route != null && !hasValidRoute) {
          ctx.fatal(`${e.id}: route must be an array of at least 2 [x, y] coordinate pairs`);
        }
        if (e.labelPos != null) {
          const validLP =
            Array.isArray(e.labelPos) &&
            e.labelPos.length === 2 &&
            isFinNum(e.labelPos[0]) &&
            isFinNum(e.labelPos[1]);
          if (!validLP) ctx.fatal(`${e.id}: link labelPos must be a [x, y] coordinate pair`);
        }
        if (e.constraint != null && typeof e.constraint !== 'boolean') {
          ctx.fatal(`${e.id}: link constraint must be a boolean`);
        }
      }

      if (type === 'group' && e.contains != null) {
        if (!Array.isArray(e.contains)) {
          ctx.fatal(`${e.id}.contains must be an array of element ids`);
        } else {
          for (const cid of e.contains) {
            if (cid === e.id) ctx.fatal(`${e.id}.contains cannot reference itself`);
            else if (!ids[cid]) ctx.fatal(`${e.id}.contains references unknown id "${cid}"`);
          }
        }
      }

      if (e.attach && !ids[e.attach]) {
        ctx.fatal(`${e.id}.attach: unknown id "${e.attach}"`);
      }
    }
  },
};

export const groupCyclesRule = {
  id: 'group-cycles',
  run(ctx) {
    const { d, ids, types, hasElements } = ctx;
    if (!hasElements) return;

    const gColor = Object.create(null);
    const checkGroupCycle = (gid, stack) => {
      gColor[gid] = 1;
      stack.push(gid);
      const g = ids[gid];
      if (g && Array.isArray(g.contains)) {
        for (const cid of g.contains) {
          if (!ids[cid] || types[cid] !== 'group' || cid === gid) continue;
          if (gColor[cid] === 1) {
            const cycle = [...stack.slice(stack.indexOf(cid)), cid].join(' -> ');
            ctx.fatal(`group containment cycle detected: ${cycle}`);
          } else if (!gColor[cid]) {
            checkGroupCycle(cid, stack);
          }
        }
      }
      stack.pop();
      gColor[gid] = 2;
    };

    for (const e of d.elements) {
      if (e && e.id && types[e.id] === 'group' && !gColor[e.id]) {
        checkGroupCycle(e.id, []);
      }
    }
  },
};

function checkNodeLabelFit(e, labelText, subText, base, prefix, ctx) {
  const sh = e.shape || 'box';
  if (sh === 'brace' || sh === 'dot' || sh === 'bar') return;
  if (!labelText) return;
  if (!isFinNum(e.w) || !isFinNum(e.h)) return;

  const size = e.size || base;
  const lines = String(labelText).split('\n');
  const ins = sh === 'chip' ? (e.inset ?? Math.min(e.w, e.h) * 0.17) : 0;
  const innerW = e.w - 2 * ins;
  const innerH = e.h - 2 * ins;
  const widest = Math.max(...lines.map(l => estimateTextWidth(l, size)));
  const subLines = subText != null && String(subText) !== '' ? String(subText).split('\n') : [];
  const subWidest = subLines.length ? Math.max(...subLines.map(l => estimateTextWidth(l, size * 0.72))) : 0;
  const tw = Math.max(widest, subWidest);
  const stackH = lines.length * size * 1.2 + (subLines.length ? subLines.length * size * 0.9 : 0);

  if (e.vertical) {
    if (sh === 'diamond') {
      const ratio = (innerW > 0 ? stackH / innerW : Infinity) + (innerH > 0 ? tw / innerH : Infinity);
      if (ratio > 0.96) {
        ctx.warn(
          `${prefix}: vertical diamond label "${lines.join(' / ')}" (~${Math.round(stackH)}x${Math.round(tw)}px) may overflow diamond ${Math.round(innerW)}x${Math.round(innerH)} (ratio ${ratio.toFixed(2)} > 0.96)`
        );
      }
      return;
    }
    if (sh === 'circle' || sh === 'xor') {
      const r2 = (innerW > 0 ? (stackH / innerW) ** 2 : Infinity) + (innerH > 0 ? (tw / innerH) ** 2 : Infinity);
      if (r2 > 0.98) {
        ctx.warn(
          `${prefix}: vertical ${sh} label "${lines.join(' / ')}" (~${Math.round(stackH)}x${Math.round(tw)}px) may overflow ${sh} ${Math.round(innerW)}x${Math.round(innerH)} (r²=${r2.toFixed(2)} > 0.98)`
        );
      }
      return;
    }
    if (widest > innerH - 6) {
      ctx.warn(`${prefix}: vertical label "${lines.join(' / ')}" (~${Math.round(widest)}px) may not fit height ${Math.round(innerH)}`);
    }
    if (stackH > innerW - 4) {
      ctx.warn(`${prefix}: vertical label "${lines.join(' / ')}" (~${Math.round(stackH)}px thick) may not fit width ${Math.round(innerW)}`);
    }
    return;
  }

  if (sh === 'diamond') {
    const ratio = (innerW > 0 ? tw / innerW : Infinity) + (innerH > 0 ? stackH / innerH : Infinity);
    if (ratio > 0.96) {
      ctx.warn(
        `${prefix}: diamond label "${lines.join(' / ')}" (~${Math.round(tw)}x${Math.round(stackH)}px) may overflow diamond ${Math.round(innerW)}x${Math.round(innerH)} (ratio ${ratio.toFixed(2)} > 0.96)`
      );
    }
  } else if (sh === 'circle' || sh === 'xor') {
    const r2 = (innerW > 0 ? (tw / innerW) ** 2 : Infinity) + (innerH > 0 ? (stackH / innerH) ** 2 : Infinity);
    if (r2 > 0.98) {
      ctx.warn(
        `${prefix}: ${sh} label "${lines.join(' / ')}" (~${Math.round(tw)}x${Math.round(stackH)}px) may overflow ${sh} ${Math.round(innerW)}x${Math.round(innerH)} (r²=${r2.toFixed(2)} > 0.98)`
      );
    }
  } else if (widest > innerW - 6) {
    ctx.warn(`${prefix}: label "${lines.join(' / ')}" (~${Math.round(widest)}px) may not fit width ${Math.round(innerW)}`);
  }
}

export const staticGeometryRule = {
  id: 'static-geometry',
  run(ctx) {
    const { d, ids, types, hasElements, isAutoLayout } = ctx;
    if (!hasElements) return;

    const base = d.fontSize || (d.canvas?.w ? Math.round(d.canvas.w / 68) : 16);
    for (const e of d.elements) {
      if (!e || !e.id || types[e.id] !== 'node' || !e.label) continue;
      checkNodeLabelFit(e, e.label, e.sub, base, e.id, ctx);
    }

    // Also check step.set replacement labels for obvious overflow warnings
    if (Array.isArray(d.scenes)) {
      d.scenes.forEach((sc, si) => {
        if (!sc || !Array.isArray(sc.steps)) return;
        const tag = `scene "${sc.id || si}"`;
        sc.steps.forEach((st, i) => {
          if (!st || !st.set || typeof st.set !== 'object') return;
          for (const [id, nextLabel] of Object.entries(st.set)) {
            const e = ids[id];
            if (!e || types[id] !== 'node' || nextLabel == null) continue;
            checkNodeLabelFit(e, String(nextLabel), e.sub, base, `${tag} step ${i + 1} set.${id}`, ctx);
          }
        });
      });
    }

    if (!isAutoLayout) {
      const nodes = d.elements.filter(
        e => e && e.id && types[e.id] === 'node' && isFinNum(e.x) && isFinNum(e.y) && isFinNum(e.w) && isFinNum(e.h)
      );
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const a = nodes[i];
          const b = nodes[j];
          const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
          const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
          if (ox > 0 && oy > 0) {
            const inside = (p, q) => p.x >= q.x && p.y >= q.y && p.x + p.w <= q.x + q.w && p.y + p.h <= q.y + q.h;
            if (!inside(a, b) && !inside(b, a)) {
              ctx.policy(`nodes "${a.id}" and "${b.id}" overlap`);
            }
          }
        }
      }
    }
  },
};

export const STRUCTURE_RULES = [
  themeAgnosticRootRule,
  layoutAndCanvasRule,
  kindsRule,
  elementsRule,
  referencesRule,
  groupCyclesRule,
  staticGeometryRule,
];

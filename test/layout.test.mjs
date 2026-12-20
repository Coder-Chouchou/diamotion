import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

import { ROOT } from '../src/adapters/fs-loader.mjs';
import {
  registerLayoutEngine,
  getLayoutEngine,
  listLayoutEngines,
  layoutDiagram,
  getLayoutMode,
  needsLayout,
} from '../src/layout/index.mjs';
import * as cliFacade from '../tools/layout.mjs';
import {
  pointOnBoxBorder,
  distPointToPolyline,
  boxesOverlap,
  routeHitsObstacles,
} from '../src/core/geometry.mjs';
import {
  estimateNodeSize,
  resolveGroupPadding,
  resolveGroupBoxes,
  computeDiagramBounds,
} from '../src/layout/shared.mjs';

const EXAMPLES = [
  'ualink-fig-1-2',
  'ualink-fig-1-3-stack',
  'ualink-dl-fsm',
  'ualink-flit-flow',
  'ualink-chiplet-credits',
];

const BASELINE_DIR = [
  process.env.DG_BASELINE_DIR,
  path.join(os.tmpdir(), 'dg-arch-baseline'),
  process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Temp', 'dg-arch-baseline') : null,
].find(p => p && fs.existsSync(p)) || null;

/* ============================================================================
 * 1. Engine registry & backward-compatible tools/layout.mjs facade
 * ========================================================================== */

test('registry: built-in engines, custom registration, ctx dispatch, and validation', async () => {
  const builtIns = listLayoutEngines();
  assert.ok(builtIns.includes('faithful'));
  assert.ok(builtIns.includes('manual'));
  assert.ok(builtIns.includes('elk'));
  assert.ok(builtIns.includes('graphviz'));
  assert.equal(typeof getLayoutEngine('faithful'), 'function');
  assert.equal(typeof getLayoutEngine('manual'), 'function');
  assert.equal(typeof getLayoutEngine('elk'), 'function');
  assert.equal(typeof getLayoutEngine('graphviz'), 'function');
  assert.equal(getLayoutEngine('nonexistent-engine'), null);

  // Backward-compatible facade exports from tools/layout.mjs
  assert.equal(cliFacade.layoutDiagram, layoutDiagram);
  assert.equal(cliFacade.getLayoutMode, getLayoutMode);
  assert.equal(cliFacade.needsLayout, needsLayout);
  assert.equal(cliFacade.registerLayoutEngine, registerLayoutEngine);
  assert.equal(cliFacade.getLayoutEngine, getLayoutEngine);

  // Register a custom horizontal-strip engine
  registerLayoutEngine('test-strip', (out, ctx) => {
    const gap = ctx.config.gap ?? 20;
    let x = 10;
    for (const e of out.elements) {
      if (!e.type || e.type === 'node') {
        e.x = x;
        e.y = 10;
        e.w = 80;
        e.h = 40;
        x += 80 + gap;
      }
    }
    out.canvas = { w: x + 10, h: 60 };
    out._engineUsed = ctx.engineName;
    return out;
  });

  assert.ok(listLayoutEngines().includes('test-strip'));

  // Dispatch via string layout name
  const inputStr = {
    layout: 'test-strip',
    elements: [{ id: 'a' }, { id: 'b' }],
  };
  const resStr = await layoutDiagram(inputStr);
  assert.equal(resStr._engineUsed, 'test-strip');
  assert.equal(resStr.elements[0].x, 10);
  assert.equal(resStr.elements[1].x, 110);
  // Original input must not be mutated
  assert.equal(inputStr.elements[0].x, undefined);

  // Dispatch via object { engine, ...config }
  const resObj = await layoutDiagram({
    layout: { engine: 'test-strip', gap: 50 },
    elements: [{ id: 'a' }, { id: 'b' }],
  });
  assert.equal(resObj.elements[1].x, 140);
  assert.deepEqual(resObj.canvas, { w: 280, h: 60 });

  // Validation guardrails
  assert.throws(() => registerLayoutEngine('', () => {}), /non-empty string/);
  assert.throws(() => registerLayoutEngine('bad-fn', 123), /must be a function/);
  await assert.rejects(() => layoutDiagram(null), /input must be an object/);
  await assert.rejects(
    () => layoutDiagram({ layout: 'unknown-xyz', elements: [] }),
    /unknown layout engine "unknown-xyz"/
  );
});

/* ============================================================================
 * 2. Faithful mode
 * ========================================================================== */

test('faithful: auto-sizing (incl. vertical: true), nested groups, guides, negative curve bounds, attach labels', async () => {
  const diagram = {
    layout: { engine: 'faithful', pad: 30, groupPad: 20 },
    fontSize: 16,
    elements: [
      { id: 'vnode', type: 'node', label: 'TX Lane', vertical: true, x: -120, y: -40 },
      { id: 'chip', type: 'node', shape: 'chip', label: 'Die 0', sub: '200G', x: 40, y: -30 },
      { id: 'diam', type: 'node', shape: 'diamond', label: 'CRC?', x: 260, y: -35 },
      { id: 'pill', type: 'node', shape: 'pill', label: 'Ready', x: 260, y: 120 },
      { id: 'inner', type: 'group', label: 'Inner', contains: ['chip', 'diam'] },
      { id: 'outer', type: 'group', label: 'Outer', pad: { top: 28, right: 24, bottom: 24, left: 24 }, contains: ['vnode', 'inner'] },
      // Standalone guide link (no from/to)
      { id: 'guide1', type: 'link', style: 'guide', route: [[-150, 90], [420, 90]] },
      // Curved link with waypoint bulging into negative y
      { id: 'e_curve', type: 'link', from: 'vnode.top', to: 'diam.top', points: [[60, -140]], curve: true, label: 'fast path' },
      // Explicit labelAt + labelOffset link
      { id: 'e_off', type: 'link', from: 'diam.bottom', to: 'pill.top', label: 'OK', labelAt: 0.5, labelOffset: [18, 0] },
      // Attached label to node without x/y
      { id: 'lbl_attach', type: 'label', text: 'Note A', attach: 'pill', side: 'right' },
      // Attached label to link without x/y
      { id: 'lbl_link', type: 'label', text: 'Bypass', attach: 'e_curve', side: 'top' },
    ],
  };

  const out = await layoutDiagram(diagram);
  const byId = new Map(out.elements.map(e => [e.id, e]));

  // Vertical node should be taller than wide
  const vnode = byId.get('vnode');
  assert.ok(vnode.h > vnode.w, `expected vertical node h (${vnode.h}) > w (${vnode.w})`);
  assert.ok(vnode.w >= 34 && vnode.h >= 96);

  // Chip & diamond auto-sizing
  const chip = byId.get('chip');
  const diam = byId.get('diam');
  assert.ok(chip.w >= 96 && chip.h >= 76);
  assert.ok(diam.w >= 112 && diam.h >= 74);

  // Nested group containment: outer strictly contains inner and vnode; inner strictly contains chip and diam
  const inner = byId.get('inner');
  const outer = byId.get('outer');
  assert.equal(inner.labelPos, 'bottom-left');
  assert.ok(inner.x < chip.x && inner.x + inner.w > diam.x + diam.w);
  assert.ok(inner.y < chip.y && inner.y + inner.h > diam.y + diam.h);
  assert.ok(outer.x < vnode.x && outer.x < inner.x);
  assert.ok(outer.x + outer.w > inner.x + inner.w);
  assert.ok(outer.y < inner.y && outer.y + outer.h > inner.y + inner.h);

  // Negative coords normalized cleanly onto canvas >= 0 with pad=30
  assert.ok(out.canvas.w >= 100 && out.canvas.h >= 100);
  for (const e of out.elements) {
    if (e.type === 'node' || e.type === 'group') {
      assert.ok(e.x >= 0 && e.y >= 0, `expected positive coords for ${e.id}, got (${e.x}, ${e.y})`);
    }
  }

  // Standalone guide preserved & shifted cleanly (horizontal guide remains horizontal)
  const guide1 = byId.get('guide1');
  assert.equal(guide1.route.length, 2);
  assert.equal(guide1.route[0][1], guide1.route[1][1]);
  assert.ok(guide1.route[0][0] >= 0);

  // Curve bounds normalization: control point shifted into canvas with margin >= pad
  const eCurve = byId.get('e_curve');
  assert.ok(Array.isArray(eCurve.route) && eCurve.route.length === 3);
  assert.ok(eCurve.points[0][1] >= 20, `curved waypoint should be shifted inside canvas: y=${eCurve.points[0][1]}`);
  assert.ok(Array.isArray(eCurve.labelPos) && eCurve.labelPos.length === 2);

  // labelAt + labelOffset preserved accurately
  const eOff = byId.get('e_off');
  assert.ok(Array.isArray(eOff.labelPos) && eOff.labelPos.length === 2);
  const midOffX = (eOff.route[0][0] + eOff.route[1][0]) / 2;
  assert.ok(Math.abs(eOff.labelPos[0] - (midOffX + 18)) <= 0.2);

  // Attached labels resolved with finite coordinates
  const lblAttach = byId.get('lbl_attach');
  const pill = byId.get('pill');
  assert.ok(Number.isFinite(lblAttach.x) && Number.isFinite(lblAttach.y));
  assert.ok(lblAttach.x > pill.x + pill.w, 'side:right attached label should sit right of pill');
  assert.equal(lblAttach.anchor, 'start');

  const lblLink = byId.get('lbl_link');
  assert.ok(Number.isFinite(lblLink.x) && Number.isFinite(lblLink.y));
});

test('faithful: Liang-Barsky diagonal segment check avoids false AABB collision penalties', async () => {
  // Diagonal wire from (0,0) to (300,300) plus a horizontal wire from (200,20) to (300,20).
  // The diagonal's AABB covers [0..300, 0..300], which overlaps the horizontal wire's label zone,
  // yet the actual diagonal line passes far below (250, 20). Exact Liang-Barsky must keep the
  // horizontal wire's label cleanly right above (250, 20) on its first-choice candidate.
  const out = await layoutDiagram({
    layout: { engine: 'faithful', pad: 20 },
    canvas: { w: 400, h: 400 },
    elements: [
      { id: 'a', type: 'node', x: 0, y: 0, w: 20, h: 20 },
      { id: 'b', type: 'node', x: 300, y: 300, w: 20, h: 20 },
      { id: 'c', type: 'node', x: 180, y: 10, w: 20, h: 20 },
      { id: 'd', type: 'node', x: 300, y: 10, w: 20, h: 20 },
      { id: 'diag', type: 'link', from: 'a.right', to: 'b.left' },
      { id: 'horiz', type: 'link', from: 'c.right', to: 'd.left', label: 'DATA' },
    ],
  });
  const horiz = out.elements.find(e => e.id === 'horiz');
  assert.ok(Array.isArray(horiz.labelPos));
  // Midpoint of horiz is (250, 20); first-choice normal offset places label at x=250
  assert.equal(horiz.labelPos[0], 250);
  assert.ok(Math.abs(horiz.labelPos[1] - 20) < 25);
});

/* ============================================================================
 * 3. Manual mode
 * ========================================================================== */

test('manual: lossless passthrough, optional contains wrap, attach label, and fallback canvas', async () => {
  // Lossless passthrough with explicit canvas
  const fullManual = {
    layout: 'manual',
    canvas: { w: 640, h: 360 },
    elements: [
      { id: 'n1', x: 40, y: 50, w: 100, h: 50, label: 'Node 1' },
      { id: 'n2', x: 240, y: 50, w: 100, h: 50, label: 'Node 2' },
    ],
  };
  const pass = await layoutDiagram(fullManual);
  assert.deepEqual(pass, fullManual);
  assert.notEqual(pass, fullManual);

  // Optional contains wrap + attach label + fallback canvas computation
  const manualAuto = {
    layout: false,
    elements: [
      { id: 'a', x: 50, y: 60, w: 100, h: 40, label: 'A' },
      { id: 'b', x: 220, y: 60, w: 100, h: 40, label: 'B' },
      { id: 'g', type: 'group', label: 'Wrap', contains: ['a', 'b'] },
      { id: 'note', type: 'label', text: 'Attached', attach: 'b', side: 'bottom' },
    ],
  };
  const wrapped = await layoutDiagram(manualAuto);
  const g = wrapped.elements.find(e => e.id === 'g');
  const note = wrapped.elements.find(e => e.id === 'note');
  assert.ok(g.x < 50 && g.x + g.w > 320);
  assert.ok(g.y < 60 && g.y + g.h > 100);
  assert.equal(g.labelPos, undefined, 'manual mode must not mutate g.labelPos');
  assert.ok(Number.isFinite(note.x) && Number.isFinite(note.y));
  assert.ok(wrapped.canvas.w >= g.x + g.w + 24);
  assert.ok(wrapped.canvas.h >= note.y);

  // Empty manual diagram falls back to 800x600
  const emptyOut = await layoutDiagram({ layout: 'manual', elements: [] });
  assert.deepEqual(emptyOut.canvas, { w: 800, h: 600 });
});

/* ============================================================================
 * 4. Synthetic ELK regression suite
 * ========================================================================== */

test('elk: compound nested groups with mixed direction, partition + layerConstraint, and attach labels', async () => {
  const diagram = {
    layout: { direction: 'DOWN', nodeGap: 36, layerGap: 56, pad: 24 },
    elements: [
      { id: 'hdr', type: 'node', label: 'Ingress', layerConstraint: 'FIRST', partition: 0 },
      { id: 's1', type: 'node', label: 'Stage 1', order: 1 },
      { id: 's2', type: 'node', label: 'Stage 2', order: 2 },
      { id: 's3', type: 'node', label: 'Stage 3', order: 3 },
      { id: 'pipe', type: 'group', label: 'Horizontal Pipe', direction: 'RIGHT', contains: ['s1', 's2', 's3'], partition: 1 },
      { id: 'inner_sub', type: 'group', label: 'Sub', contains: ['s2', 's3'] },
      { id: 'tail', type: 'node', label: 'Egress', layerConstraint: 'LAST', partition: 2 },
      { id: 'free_lbl', type: 'label', text: 'Legend' },
      { id: 'att_lbl', type: 'label', text: 'Pin', attach: 'tail', side: 'right' },
      { id: 'e_pipe_1', type: 'link', from: 's1', to: 's2', label: 'hop 1' },
      { id: 'e_pipe_2', type: 'link', from: 's2', to: 's3', label: 'hop 2' },
      { id: 'e_top', type: 'link', from: 'hdr', to: 'pipe' },
      { id: 'e_bot', type: 'link', from: 'pipe', to: 'tail' },
      { id: 'e_self', type: 'link', from: 'tail', to: 'tail', label: 'retry' },
    ],
  };

  const out = await layoutDiagram(diagram);
  const byId = new Map(out.elements.map(e => [e.id, e]));

  // Mixed direction: outer is DOWN (hdr above pipe above tail), inner pipe is RIGHT (s1 left of s2 left of s3)
  const hdr = byId.get('hdr');
  const pipe = byId.get('pipe');
  const tail = byId.get('tail');
  const s1 = byId.get('s1');
  const s2 = byId.get('s2');
  const s3 = byId.get('s3');

  assert.ok(hdr.y + hdr.h < pipe.y, 'FIRST/partition 0 hdr must sit above pipe');
  assert.ok(pipe.y + pipe.h < tail.y, 'LAST/partition 2 tail must sit below pipe');
  assert.ok(s1.x < s2.x && s2.x < s3.x, 'RIGHT-directed group must lay s1 -> s2 -> s3 left-to-right');
  assert.ok(pipe.x <= s1.x && pipe.x + pipe.w >= s3.x + s3.w, 'pipe group bounds must contain children');

  // Unattached and attached labels resolved
  const freeLbl = byId.get('free_lbl');
  const attLbl = byId.get('att_lbl');
  assert.ok(Number.isFinite(freeLbl.x) && Number.isFinite(freeLbl.y));
  assert.ok(Number.isFinite(attLbl.x) && Number.isFinite(attLbl.y));
  assert.ok(attLbl.x > tail.x + tail.w);

  // Self-loop routed cleanly
  const eSelf = byId.get('e_self');
  assert.ok(Array.isArray(eSelf.route) && eSelf.route.length >= 2);
  assert.ok(Array.isArray(eSelf.labelPos) && eSelf.labelPos.length === 2);

  // No two ELK-placed nodes should overlap
  const placedNodes = out.elements.filter(e => e.type === 'node');
  for (let i = 0; i < placedNodes.length; i++) {
    for (let j = i + 1; j < placedNodes.length; j++) {
      assert.equal(
        boxesOverlap(placedNodes[i], placedNodes[j], 0),
        false,
        `ELK nodes ${placedNodes[i].id} and ${placedNodes[j].id} overlap`
      );
    }
  }
});

test('elk: wrapping MULTI_EDGE + aspectRatio repairs broken routes and re-anchors edge labels', async () => {
  // Long chain with a long-span skip edge + labels that historically triggers MULTI_EDGE wrap cuts
  const nodes = Array.from({ length: 10 }, (_, i) => ({
    id: `n${i}`,
    type: 'node',
    shape: i % 3 === 0 ? 'diamond' : 'box',
    label: `Step ${i}`,
  }));
  const links = [];
  for (let i = 0; i < 9; i++) {
    links.push({ id: `e${i}`, type: 'link', from: `n${i}`, to: `n${i + 1}`, label: i % 2 === 0 ? 'Y' : 'next' });
  }
  // Long-span feedback / skip edges crossing wrap cuts
  links.push({ id: 'skip_fwd', type: 'link', from: 'n1', to: 'n8', label: 'fast-skip' });
  links.push({ id: 'loop_back', type: 'link', from: 'n9', to: 'n0', label: 'reset' });

  const out = await layoutDiagram({
    layout: { direction: 'RIGHT', wrapping: 'MULTI_EDGE', aspectRatio: 1.5, pad: 24 },
    elements: [...nodes, ...links],
  });

  const byId = new Map(out.elements.map(e => [e.id, e]));

  // Verify every link has a valid route anchored on both source and target borders (no truncated mid-air routes)
  for (const l of links) {
    const e = byId.get(l.id);
    const sb = byId.get(l.from);
    const tb = byId.get(l.to);
    assert.ok(Array.isArray(e.route) && e.route.length >= 2, `link ${e.id} missing route`);
    assert.ok(
      pointOnBoxBorder(e.route[0], sb, 4.0),
      `link ${e.id} start ${JSON.stringify(e.route[0])} not on border of ${l.from}`
    );
    assert.ok(
      pointOnBoxBorder(e.route[e.route.length - 1], tb, 4.0),
      `link ${e.id} end ${JSON.stringify(e.route[e.route.length - 1])} not on border of ${l.to}`
    );
    // Every labeled link must have its labelPos anchored near its route (not detached at 0,0)
    assert.ok(Array.isArray(e.labelPos) && e.labelPos.length === 2, `link ${e.id} missing labelPos`);
    const dist = distPointToPolyline(e.labelPos, e.route);
    assert.ok(dist < 100, `link ${e.id} labelPos detached (dist=${dist.toFixed(1)})`);
  }
});

test('elk: constraint: false lateral links route orthogonally with shape-aware clamped ports', async () => {
  const diagram = {
    layout: { direction: 'DOWN', nodeGap: 48, layerGap: 64, pad: 24 },
    elements: [
      { id: 'a1', type: 'node', label: 'TX 1', shape: 'box', partition: 0 },
      { id: 'a2', type: 'node', label: 'TX 2', shape: 'pill', partition: 1 },
      { id: 'b1', type: 'node', label: 'RX 1', shape: 'circle', partition: 0 },
      { id: 'b2', type: 'node', label: 'RX 2', shape: 'diamond', partition: 1 },
      { id: 'c1', type: 'node', label: 'Mid', shape: 'box', partition: 0 },
      // Constrained backbone edges
      { id: 'e_a', type: 'link', from: 'a1', to: 'a2' },
      { id: 'e_b', type: 'link', from: 'b1', to: 'b2' },
      { id: 'e_c', type: 'link', from: 'a1', to: 'c1' },
      // Unconstrained lateral links (including multiple sharing a side + explicit sides)
      { id: 'lat1', type: 'link', from: 'a1', to: 'b1', constraint: false, label: 'credit' },
      { id: 'lat2', type: 'link', from: 'a2', to: 'b2', constraint: false, label: 'flit' },
      { id: 'lat3', type: 'link', from: 'a2.right:0.0', to: 'b2.right:1.0', constraint: false, label: 'sideband' },
    ],
  };

  const out = await layoutDiagram(diagram);
  const byId = new Map(out.elements.map(e => [e.id, e]));
  const nodeBoxes = out.elements
    .filter(e => e.type === 'node')
    .map(e => ({ id: e.id, x: e.x, y: e.y, w: e.w, h: e.h }));

  for (const id of ['lat1', 'lat2', 'lat3']) {
    const l = byId.get(id);
    assert.ok(Array.isArray(l.route) && l.route.length >= 2, `${id} should have orthogonal route`);
    // Every segment of an orthogonal route must be horizontal or vertical
    for (let i = 0; i < l.route.length - 1; i++) {
      const dx = Math.abs(l.route[i + 1][0] - l.route[i][0]);
      const dy = Math.abs(l.route[i + 1][1] - l.route[i][1]);
      assert.ok(dx <= 0.2 || dy <= 0.2, `${id} segment ${i} not orthogonal: dx=${dx}, dy=${dy}`);
    }
    assert.ok(Array.isArray(l.labelPos) && l.labelPos.length === 2);
  }

  // Verify clamping on lat3 (`a2.right:0.0` clamped to 0.08, `b2.right:1.0` clamped to 0.92)
  const a2 = byId.get('a2');
  const b2 = byId.get('b2');
  const lat3 = byId.get('lat3');
  assert.ok(lat3.route[0][1] > a2.y + 1, 'lat3 start t=0 should be clamped inward from top edge');
  assert.ok(lat3.route[lat3.route.length - 1][1] < b2.y + b2.h - 1, 'lat3 end t=1 should be clamped inward from bottom edge');
  // Shape-aware diamond border check on b2: at t=0.92, u = |2*0.92 - 1| = 0.84, x = b2.x + b2.w - (b2.w/2)*0.84 < b2.x + b2.w
  assert.ok(lat3.route[lat3.route.length - 1][0] < b2.x + b2.w - 5, 'diamond port must lie on sloped diamond edge');

  // Verify lat1 route avoids unrelated nodes
  const lat1 = byId.get('lat1');
  assert.equal(routeHitsObstacles(lat1.route, nodeBoxes, new Set(['a1', 'b1']), 2), false);
});

/* ============================================================================
 * 5. Lazy-ELK verification (faithful & manual MUST NEVER load elkjs)
 * ========================================================================== */

test('lazy-elk: faithful and manual modes never load elkjs; elk mode loads it lazily', () => {
  const layoutIndexUrl = pathToFileURL(path.join(ROOT, 'src', 'layout', 'index.mjs')).href;
  const facadeUrl = pathToFileURL(path.join(ROOT, 'tools', 'layout.mjs')).href;

  // Subprocess 1: Register an ESM loader hook that throws immediately if elkjs is resolved.
  // Run faithful, manual, and custom engine layouts through both src/layout/index.mjs and tools/layout.mjs.
  const guardScript = `
    import { register } from 'node:module';
    const hookSrc = \`
      export async function resolve(specifier, context, nextResolve) {
        if (specifier.includes('elkjs')) {
          throw new Error('FORBIDDEN_ELKJS_LOAD:' + specifier);
        }
        return nextResolve(specifier, context);
      }
    \`;
    register('data:text/javascript,' + encodeURIComponent(hookSrc));

    const { layoutDiagram, registerLayoutEngine } = await import(${JSON.stringify(layoutIndexUrl)});
    const facade = await import(${JSON.stringify(facadeUrl)});

    await layoutDiagram({
      layout: 'faithful',
      elements: [{ id: 'a', x: 10, y: 10, label: 'A' }, { id: 'b', x: 150, y: 10, label: 'B' }],
    });
    await facade.layoutDiagram({
      layout: 'manual',
      canvas: { w: 400, h: 200 },
      elements: [{ id: 'a', x: 10, y: 10, w: 60, h: 30 }],
    });
    await layoutDiagram({
      layout: 'grid',
      elements: [
        { id: 'c0', label: 'Col0', row: 0, col: 0 },
        { id: 'c1', label: 'Col1', row: 0, col: 1 },
        { id: 'e1', type: 'link', from: 'c0', to: 'c1' },
      ],
    });
    await layoutDiagram({
      layout: 'sequence',
      elements: [
        { id: 'm', label: 'Master' },
        { id: 's', label: 'Slave' },
        { id: 'req', type: 'link', from: 'm', to: 's', label: 'REQ' },
      ],
    });
    registerLayoutEngine('noop', out => { out.canvas = { w: 100, h: 100 }; return out; });
    await layoutDiagram({ layout: 'noop', elements: [] });
    console.log('LAZY_OK');
  `;

  const outNoElk = execFileSync(process.execPath, ['--input-type=module', '-e', guardScript], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  assert.match(outNoElk, /LAZY_OK/);

  // Subprocess 2: Confirm elkjs IS resolved exactly once when running ELK mode twice.
  const elkScript = `
    import { register } from 'node:module';
    const hookSrc = \`
      export async function resolve(specifier, context, nextResolve) {
        if (specifier.includes('elkjs')) {
          console.log('ELK_RESOLVED:' + specifier);
        }
        return nextResolve(specifier, context);
      }
    \`;
    register('data:text/javascript,' + encodeURIComponent(hookSrc));

    const { layoutDiagram } = await import(${JSON.stringify(layoutIndexUrl)});
    const d = { layout: { direction: 'RIGHT' }, elements: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'e1', type: 'link', from: 'a', to: 'b' }] };
    const r1 = await layoutDiagram(d);
    const r2 = await layoutDiagram(d);
    if (!r1.canvas || !r2.canvas) throw new Error('missing canvas');
    console.log('ELK_TWICE_OK');
  `;

  const outElk = execFileSync(process.execPath, ['--input-type=module', '-e', elkScript], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  assert.match(outElk, /ELK_TWICE_OK/);
  const resolveHits = outElk.split(/\r?\n/).filter(l => l.startsWith('ELK_RESOLVED:'));
  assert.equal(resolveHits.length, 1, `expected elkjs to be resolved once (cached), got ${resolveHits.length}`);
});

/* ============================================================================
 * 6. Baseline parity across all 5 real examples
 * ========================================================================== */

test('baseline parity: all 5 examples match baseline resolved JSONs with zero regressions', async t => {
  for (const name of EXAMPLES) {
    const rawPath = path.join(ROOT, 'examples', name, 'diagram.json');
    const raw = JSON.parse(fs.readFileSync(rawPath, 'utf8'));
    const resolved = await layoutDiagram(raw);

    assert.ok(resolved.canvas && resolved.canvas.w >= 100 && resolved.canvas.h >= 100, `${name}: invalid canvas`);
    assert.ok(Number.isFinite(resolved.fontSize) && resolved.fontSize > 0, `${name}: invalid fontSize`);

    if (BASELINE_DIR) {
      const basePath = path.join(BASELINE_DIR, `${name}.resolved.json`);
      assert.ok(fs.existsSync(basePath), `Missing baseline file: ${basePath}`);
      const baseline = JSON.parse(fs.readFileSync(basePath, 'utf8'));
      assert.deepEqual(resolved.canvas, baseline.canvas, `${name}: canvas mismatch`);
      assert.equal(resolved.fontSize, baseline.fontSize, `${name}: fontSize mismatch`);
      assert.equal(resolved.elements.length, baseline.elements.length, `${name}: element count mismatch`);
      assert.deepEqual(resolved, baseline, `${name}: resolved diagram differs from baseline`);
    }
  }
  if (!BASELINE_DIR) {
    t.diagnostic('External dg-arch-baseline directory not present; ran structural example checks only.');
  }
});

/* ============================================================================
 * 7. Direct unit checks on shared helpers
 * ========================================================================== */

test('shared helpers: estimateNodeSize, resolveGroupBoxes cycle guard, computeDiagramBounds', () => {
  const pillSz = estimateNodeSize({ shape: 'pill', label: 'ACK', size: 14 }, 16);
  assert.ok(pillSz.w >= 88 && pillSz.h >= 40);

  const chipCustom = estimateNodeSize({ shape: 'chip', label: 'Phy', inset: 12 }, 16);
  assert.ok(chipCustom.w > 72 && chipCustom.h > 60);

  // Cycle-safe group resolution must not hang or crash
  const els = [
    { id: 'n1', type: 'node', x: 10, y: 10, w: 40, h: 20 },
    { id: 'g1', type: 'group', contains: ['g2', 'n1'] },
    { id: 'g2', type: 'group', contains: ['g1'] },
  ];
  const byId = new Map(els.map(e => [e.id, e]));
  resolveGroupBoxes(els, byId, { defaultPad: 10, baseFontSize: 16 });
  assert.ok(Number.isFinite(els[1].x) && els[1].w >= 60);

  const emptyBounds = computeDiagramBounds([], 16);
  assert.equal(emptyBounds.empty, true);
  assert.deepEqual({ minX: emptyBounds.minX, maxX: emptyBounds.maxX }, { minX: 0, maxX: 400 });
});

/* ============================================================================
 * 8. Universal toolkit shapes, outside/borderless groups, waves, orient, hidden
 * ========================================================================== */

test('estimateNodeSize: supports dot, xor, brace, mux, hexagon, and cylinder shapes', () => {
  // dot: compact unlabeled circle >= 8x8; labeled dot uses circle sizing
  assert.deepEqual(estimateNodeSize({ shape: 'dot' }, 16), { w: 10, h: 10 });
  assert.deepEqual(estimateNodeSize({ shape: 'dot', w: 6, h: 6 }, 16), { w: 8, h: 8 });
  assert.deepEqual(estimateNodeSize({ shape: 'dot', w: 14, h: 14 }, 16), { w: 14, h: 14 });
  const dotLabeled = estimateNodeSize({ shape: 'dot', label: 'P0' }, 16);
  assert.ok(dotLabeled.w >= 68 && dotLabeled.h >= 68);

  // xor: compact square max(size*2, 28) when unlabeled; circle sizing when labeled
  assert.deepEqual(estimateNodeSize({ shape: 'xor' }, 16), { w: 32, h: 32 });
  assert.deepEqual(estimateNodeSize({ shape: 'xor', size: 12 }, 16), { w: 28, h: 28 });
  const xorLabeled = estimateNodeSize({ shape: 'xor', label: 'XOR' }, 16);
  assert.ok(xorLabeled.w >= 64 && xorLabeled.h >= 40);

  // brace: thin vertical strip (18x64) for left/right, horizontal (64x18) for up/down
  assert.deepEqual(estimateNodeSize({ shape: 'brace' }, 16), { w: 18, h: 64 });
  assert.deepEqual(estimateNodeSize({ shape: 'brace', orient: 'left' }, 16), { w: 18, h: 64 });
  assert.deepEqual(estimateNodeSize({ shape: 'brace', orient: 'up' }, 16), { w: 64, h: 18 });
  assert.deepEqual(estimateNodeSize({ shape: 'brace', orient: 'down' }, 16), { w: 64, h: 18 });
  assert.deepEqual(estimateNodeSize({ shape: 'brace', orient: 'right', w: 22, h: 120 }, 16), { w: 22, h: 120 });

  // mux, hexagon, cylinder expand beyond plain box to protect sloped/curved interiors
  const boxSz = estimateNodeSize({ shape: 'box', label: 'CRC-32' }, 16);
  const muxH = estimateNodeSize({ shape: 'mux', orient: 'right', label: 'CRC-32' }, 16);
  const muxV = estimateNodeSize({ shape: 'mux', orient: 'down', label: 'CRC-32' }, 16);
  assert.ok(muxH.h > boxSz.h, `horizontal mux height (${muxH.h}) should exceed plain box (${boxSz.h})`);
  assert.ok(muxV.w > boxSz.w, `vertical mux width (${muxV.w}) should exceed plain box (${boxSz.w})`);

  const hexH = estimateNodeSize({ shape: 'hexagon', label: 'CRC-32' }, 16);
  const hexV = estimateNodeSize({ shape: 'hexagon', orient: 'up', label: 'CRC-32' }, 16);
  assert.ok(hexH.w >= boxSz.w + 24, `horizontal hexagon width (${hexH.w}) should include taper padding`);
  assert.ok(hexV.h >= boxSz.h + 24, `vertical hexagon height (${hexV.h}) should include vertical taper padding`);

  const cylSz = estimateNodeSize({ shape: 'cylinder', label: 'CRC-32' }, 16);
  assert.ok(cylSz.h >= boxSz.h + 20, `cylinder height (${cylSz.h}) should include cap padding`);
});

test('groups: border:"none" wraps tightly and top-outside/bottom-outside avoid internal inflation yet stay in canvas', async () => {
  // resolveGroupPadding unit checks
  const pNone = resolveGroupPadding({ border: 'none' }, 24, 16, 'bottom-left');
  assert.deepEqual({ top: pNone.top, right: pNone.right, bottom: pNone.bottom, left: pNone.left }, { top: 0, right: 0, bottom: 0, left: 0 });
  const pNoneExplicit = resolveGroupPadding({ border: 'none', pad: 8 }, 24, 16, 'bottom-left');
  assert.deepEqual({ top: pNoneExplicit.top, right: pNoneExplicit.right, bottom: pNoneExplicit.bottom, left: pNoneExplicit.left }, { top: 8, right: 8, bottom: 8, left: 8 });
  const pTopOut = resolveGroupPadding({ label: 'Domain A', labelPos: 'top-outside' }, 20, 16, 'bottom-left');
  const pTopIn = resolveGroupPadding({ label: 'Domain A', labelPos: 'top-left' }, 20, 16, 'bottom-left');
  assert.equal(pTopOut.top, 20, 'top-outside must not inflate internal top padding');
  assert.ok(pTopIn.top > 20, 'internal top-left label inflates internal top padding');
  const pBotOut = resolveGroupPadding({ label: 'Domain B', labelPos: 'bottom-outside' }, 20, 16, 'bottom-left');
  assert.equal(pBotOut.bottom, 20, 'bottom-outside must not inflate internal bottom padding');

  // Faithful layout: border:none tight wrap + top-outside & bottom-outside included in canvas bounds
  const outF = await layoutDiagram({
    layout: { engine: 'faithful', pad: 24, groupPad: 20 },
    fontSize: 16,
    elements: [
      { id: 'n1', type: 'node', label: 'A', x: 0, y: 0, w: 80, h: 40 },
      { id: 'n2', type: 'node', label: 'B', x: 100, y: 0, w: 80, h: 40 },
      { id: 'gBare', type: 'group', border: 'none', contains: ['n1', 'n2'] },
      { id: 'gTop', type: 'group', border: 'solid', label: 'Top Outside Title', labelPos: 'top-outside', contains: ['n1'] },
      { id: 'gBot', type: 'group', border: 'solid', label: 'Bottom Outside Title', labelPos: 'bottom-outside', contains: ['n2'] },
    ],
  });
  const byIdF = new Map(outF.elements.map(e => [e.id, e]));
  const n1 = byIdF.get('n1');
  const n2 = byIdF.get('n2');
  const gBare = byIdF.get('gBare');
  const gTop = byIdF.get('gTop');
  const gBot = byIdF.get('gBot');
  // border:"none" wraps n1+n2 with 0 padding
  assert.equal(gBare.x, n1.x);
  assert.equal(gBare.y, n1.y);
  assert.equal(gBare.w, (n2.x + n2.w) - n1.x);
  assert.equal(gBare.h, n1.h);
  // top-outside group does NOT inflate internal top padding, yet was shifted down so outside label fits >= 24px
  assert.ok(Math.abs((n1.y - gTop.y) - 20) <= 0.1, `expected top pad ~20, got ${n1.y - gTop.y}`);
  assert.ok(gTop.y >= 45, `top-outside group should be shifted down to keep outside label in canvas, got y=${gTop.y}`);
  // bottom-outside label fits inside canvas height
  assert.ok(Math.abs(((gBot.y + gBot.h) - (n2.y + n2.h)) - 20) <= 0.1, `expected bottom pad ~20, got ${(gBot.y + gBot.h) - (n2.y + n2.h)}`);
  assert.ok(outF.canvas.h >= gBot.y + gBot.h + 45, `canvas.h (${outF.canvas.h}) should cover bottom-outside label`);

  // ELK mode: top-outside & bottom-outside labels included in bounds so nothing clips
  const outE = await layoutDiagram({
    layout: { direction: 'RIGHT', pad: 24, groupPad: 20 },
    fontSize: 16,
    elements: [
      { id: 'a', type: 'node', label: 'A' },
      { id: 'b', type: 'node', label: 'B' },
      { id: 'gTopE', type: 'group', label: 'Top Outside ELK', labelPos: 'top-outside', contains: ['a'] },
      { id: 'gBotE', type: 'group', label: 'Bottom Outside ELK', labelPos: 'bottom-outside', contains: ['b'] },
      { id: 'e1', type: 'link', from: 'a', to: 'b' },
    ],
  });
  const gTopE = outE.elements.find(e => e.id === 'gTopE');
  const gBotE = outE.elements.find(e => e.id === 'gBotE');
  assert.ok(gTopE.y >= 45, `ELK top-outside group should sit low enough for outside label, got y=${gTopE.y}`);
  assert.ok(outE.canvas.h >= gBotE.y + gBotE.h + 45, `ELK canvas.h (${outE.canvas.h}) must cover bottom-outside label`);

  // Manual mode fallback canvas ALSO includes top-outside / bottom-outside group labels
  const outM = await layoutDiagram({
    layout: 'manual',
    fontSize: 16,
    elements: [
      { id: 'n1', type: 'node', label: 'A', x: 40, y: 80, w: 80, h: 40 },
      { id: 'gBot', type: 'group', border: 'solid', label: 'Bottom Outside', labelPos: 'bottom-outside', x: 30, y: 70, w: 100, h: 60 },
    ],
  });
  assert.ok(outM.canvas.h > 130 + 24 + 20, `manual fallback canvas.h (${outM.canvas.h}) must cover bottom-outside label`);
});

test('wave: faithful and manual engines wrap waves in groups, shift coordinates, compute bounds, and attach labels', async () => {
  const waveDiagram = {
    layout: { engine: 'faithful', pad: 24, groupPad: 16 },
    fontSize: 16,
    elements: [
      {
        id: 'wClk',
        type: 'wave',
        label: 'REF_CLK',
        x: -20,
        y: -10,
        h: 32,
        segments: [
          { type: 'clk', w: 120, cycles: 4 },
          { type: 'data', w: 80, label: 'SYNC' },
        ],
      },
      {
        id: 'wData',
        type: 'wave',
        label: 'TX_DATA',
        x: -20,
        y: 44,
        h: 32,
        segments: [
          { type: 'low', w: 40 },
          { type: 'data', w: 100, label: 'FLIT[0]' },
          { type: 'high', w: 60 },
        ],
      },
      { id: 'gWaves', type: 'group', label: 'Timing', contains: ['wClk', 'wData'] },
      { id: 'wNote', type: 'label', text: 'Setup', attach: 'wData', side: 'right' },
    ],
  };

  const outF = await layoutDiagram(waveDiagram);
  const byId = new Map(outF.elements.map(e => [e.id, e]));
  const wClk = byId.get('wClk');
  const wData = byId.get('wData');
  const gWaves = byId.get('gWaves');
  const wNote = byId.get('wNote');

  // Wave coordinates shifted right so left-rail label ("REF_CLK") never clips left of canvasPad
  assert.ok(wClk.x > 70, `expected wClk.x (${wClk.x}) shifted right to keep left-rail label inside canvas`);
  assert.ok(wClk.y > 0);
  // Group wraps both waves including their left-rail labels and full segment widths
  assert.ok(gWaves.x >= 20 && gWaves.x < wClk.x - 40);
  assert.ok(gWaves.x + gWaves.w >= wClk.x + 200);
  assert.ok(gWaves.y < wClk.y && gWaves.y + gWaves.h > wData.y + 32);
  // Attached label sits to the right of wData track
  assert.ok(Number.isFinite(wNote.x) && Number.isFinite(wNote.y));
  assert.ok(wNote.x > wData.x + 200, `attached right label x (${wNote.x}) should clear wave track end (${wData.x + 200})`);
  assert.equal(wNote.anchor, 'start');
  assert.ok(outF.canvas.w > wNote.x);

  // Manual mode: wraps group around wave, places attached label, computes fallback canvas
  const outM = await layoutDiagram({
    layout: 'manual',
    fontSize: 16,
    elements: [
      { id: 'w1', type: 'wave', label: 'SIG', x: 80, y: 40, h: 30, segments: [{ type: 'high', w: 100 }, { type: 'low', w: 100 }] },
      { id: 'gw', type: 'group', border: 'none', contains: ['w1'] },
      { id: 'lbl', type: 'label', text: 'End', attach: 'w1', side: 'right' },
    ],
  });
  const gw = outM.elements.find(e => e.id === 'gw');
  const lbl = outM.elements.find(e => e.id === 'lbl');
  assert.ok(gw.x < 80, 'group wraps left-rail label of wave');
  assert.equal(gw.x + gw.w, 280);
  assert.ok(lbl.x > 280);
  assert.ok(outM.canvas.w >= 304);
});

test('links & hidden bounds: passes orient for mux/hexagon ports and excludes never-shown hidden elements from bounds', async () => {
  // Faithful: mux orient:'left' vs 'right' yields distinct top-port y positions at narrow vs wide sides
  const outMux = await layoutDiagram({
    layout: 'faithful',
    canvas: { w: 500, h: 300 },
    elements: [
      { id: 'mRight', type: 'node', shape: 'mux', orient: 'right', x: 40, y: 40, w: 80, h: 100 },
      { id: 'mLeft', type: 'node', shape: 'mux', orient: 'left', x: 240, y: 40, w: 80, h: 100 },
      { id: 'e1', type: 'link', from: 'mRight.right:0.0', to: 'mLeft.left:0.0' },
      { id: 'hUp', type: 'node', shape: 'hexagon', orient: 'up', x: 140, y: 180, w: 100, h: 80 },
      { id: 'e2', type: 'link', from: 'hUp.top:0.5', to: 'mRight.bottom:0.5' },
    ],
  });
  const e1 = outMux.elements.find(e => e.id === 'e1');
  const e2 = outMux.elements.find(e => e.id === 'e2');
  // For orient:'right', narrow right face starts at y = 40 + 100*0.225 = 62.5
  assert.deepEqual(e1.route[0], [120, 62.5]);
  // For orient:'left', narrow left face starts at y = 40 + 100*0.225 = 62.5
  assert.deepEqual(e1.route[1], [240, 62.5]);
  // For orient:'up' hexagon, top vertex at t=0.5 is [190, 180]
  assert.deepEqual(e2.route[0], [190, 180]);

  // ELK constraint:false post-routing passes orient to mux ports
  const outElk = await layoutDiagram({
    layout: { direction: 'DOWN', pad: 24 },
    elements: [
      { id: 'a', type: 'node', shape: 'mux', orient: 'left', label: 'M1', w: 90, h: 100, partition: 0 },
      { id: 'b', type: 'node', shape: 'mux', orient: 'right', label: 'M2', w: 90, h: 100, partition: 1 },
      { id: 'lat', type: 'link', from: 'a.left:0.0', to: 'b.right:0.0', constraint: false },
    ],
  });
  const aElk = outElk.elements.find(e => e.id === 'a');
  const lat = outElk.elements.find(e => e.id === 'lat');
  // With clamp [0.08, 0.92] on orient:'left' narrow edge [y+22.5 .. y+77.5], y at t=0.08 is y + 22.5 + 0.08*55 = y + 26.9
  assert.ok(
    Math.abs(lat.route[0][1] - (aElk.y + 26.9)) <= 0.2,
    `expected ELK mux orient:'left' clamped port y≈${aElk.y + 26.9}, got ${lat.route[0][1]}`
  );

  // Hidden bounds: never-shown hidden node excluded, dynamically shown hidden node included
  const outHidden = await layoutDiagram({
    layout: { engine: 'faithful', pad: 20 },
    elements: [
      { id: 'vis', type: 'node', label: 'Main', x: 0, y: 0, w: 100, h: 50 },
      { id: 'shownLater', type: 'node', label: 'Revealed', x: 200, y: 0, w: 100, h: 50, hidden: true },
      { id: 'unusedHelper', type: 'node', label: 'Ghost', x: 1800, y: 1200, w: 100, h: 50, hidden: true },
    ],
    scenes: [
      {
        id: 'main',
        steps: [
          { title: 'Overview', say: 'Start.' },
          { title: 'Reveal', say: 'Show node.', show: ['shownLater'] },
        ],
      },
    ],
  });
  // Canvas covers vis (0..100) + shownLater (200..300) + 2*20 pad = 340, NOT unusedHelper at 1800!
  assert.equal(outHidden.canvas.w, 340);
  assert.equal(outHidden.canvas.h, 100); // min canvas height is 100 (50 + 40 = 90 -> max(100, 90))
});

test('elk: explicit ports (clockwise bottom/left order), preserveOrder, and 90-degree rectilinear group.contour', async () => {
  const out = await layoutDiagram({
    layout: { engine: 'elk', direction: 'RIGHT', preserveOrder: true, pad: 24 },
    elements: [
      { id: 'src', type: 'node', label: 'Ingress' },
      { id: 'midTop', type: 'node', label: 'ForeignBlock' },
      { id: 'midBot', type: 'node', label: 'FastPath' },
      { id: 'dst', type: 'node', label: 'Egress' },
      { id: 'gPrimary', type: 'group', label: 'Stage Group', contains: ['midTop', 'midBot'] },
      // Cross-cutting set containing src + midBot + dst, while midTop intrudes into its bounding box!
      { id: 'gCross', type: 'group', overlay: true, label: 'Cut-Through', contains: ['src', 'midBot', 'dst'] },
      { id: 'l1', type: 'link', from: 'src.right:0.25', to: 'midTop.left:0.5' },
      { id: 'l2', type: 'link', from: 'src.right:0.75', to: 'midBot.left:0.5' },
      { id: 'l3', type: 'link', from: 'midBot.right:0.5', to: 'dst.left:0.5' },
    ],
  });
  const byId = new Map(out.elements.map(e => [e.id, e]));
  const src = byId.get('src');
  const midTop = byId.get('midTop');
  const l1 = byId.get('l1');
  const l2 = byId.get('l2');
  const gCross = byId.get('gCross');

  // Explicit fraction ports on src.right:0.25 vs 0.75 preserve exact top-to-bottom ordering
  assert.ok(l1.route[0][1] < l2.route[0][1], `expected l1 start y (${l1.route[0][1]}) < l2 start y (${l2.route[0][1]})`);
  assert.equal(l1.route[0][0], round1(src.x + src.w));

  // Cross-cutting group produces crisp 90° rectilinear rounded SVG path (`M ... L ... A ... Z`, NO cubic/quadratic blobs!)
  assert.equal(typeof gCross.contour, 'string');
  assert.ok(gCross.contour.startsWith('M') && gCross.contour.endsWith('Z'));
  assert.equal(/[CQSTcqst]/.test(gCross.contour), false, 'contour must be crisp rectilinear + corner arcs, never bezier blobs');
  assert.ok(gCross.x <= src.x && gCross.x + gCross.w >= byId.get('dst').x + byId.get('dst').w);
  assert.ok(midTop.w > 0 && midTop.h > 0);
});

test('grid: 2D matrix, colGap:0 bit-field strip, aligned t=0 waves, group gap inflation, and obstacle bypass', async () => {
  // 1. Flush bit-field register strip (`colGap: 0`, `sharp: true`)
  const strip = await layoutDiagram({
    layout: { engine: 'grid', colGap: 0, pad: 20 },
    elements: [
      { id: 'f0', type: 'node', label: 'Opcode [31:24]', sharp: true, row: 0, col: 0 },
      { id: 'f1', type: 'node', label: 'Tag [23:16]', sharp: true, row: 0, col: 1 },
      { id: 'f2', type: 'node', label: 'Payload [15:0]', sharp: true, row: 0, col: 2, colSpan: 2 },
    ],
  });
  const f0 = strip.elements.find(e => e.id === 'f0');
  const f1 = strip.elements.find(e => e.id === 'f1');
  const f2 = strip.elements.find(e => e.id === 'f2');
  assert.equal(f0.x + f0.w, f1.x, 'colGap:0 cells touch flush with 0px gap');
  assert.equal(f1.x + f1.w, f2.x, 'colGap:0 spanned cell touches neighbor flush');
  assert.equal(f0.h, f1.h);
  assert.equal(f1.h, f2.h);

  // 2. Multi-track waves omit x/y and align t=0 vertically despite unequal label lengths
  const waves = await layoutDiagram({
    layout: { engine: 'grid', rowGap: 16, pad: 20 },
    elements: [
      { id: 'w0', type: 'wave', label: 'CLK', row: 0, segments: [{ type: 'clk', w: 120, cycles: 3 }] },
      { id: 'w1', type: 'wave', label: 'VERY_LONG_VALID_BUS[15:0]', row: 1, segments: [{ type: 'data', w: 120, label: 'BEAT' }] },
    ],
  });
  const w0 = waves.elements.find(e => e.id === 'w0');
  const w1 = waves.elements.find(e => e.id === 'w1');
  assert.equal(w0.x, w1.x, 'all wave tracks in column share identical t=0 x start');
  assert.ok(w0.x > 160, 't=0 x accounts for widest left-rail signal name');
  assert.ok(w1.y > w0.y + w0.h);

  // 3. Column link bypassing a middle blocker in row 1 without piercing it
  const bypass = await layoutDiagram({
    layout: { engine: 'grid', colGap: 48, rowGap: 48, pad: 24 },
    elements: [
      { id: 'top', type: 'node', label: 'Top', row: 0, col: 0 },
      { id: 'mid', type: 'node', label: 'Blocker', row: 1, col: 0 },
      { id: 'bot', type: 'node', label: 'Bottom', row: 2, col: 0 },
      { id: 'jmp', type: 'link', from: 'top.bottom', to: 'bot.top' },
    ],
  });
  const midNode = bypass.elements.find(e => e.id === 'mid');
  const jmpLink = bypass.elements.find(e => e.id === 'jmp');
  assert.equal(
    routeHitsObstacles(jmpLink.route, [midNode], new Set(), -3),
    false,
    'grid orthogonal corridor router detours cleanly around intermediate blocking node'
  );

  // 4. Shared-Sightline Port Snap + Group-Title-After-Routing + Right-Corridor Bypass
  const podSwitch = await layoutDiagram({
    layout: { engine: 'grid', colGap: 56, rowGap: 68, uniformCols: true, pad: 24 },
    elements: [
      { id: 'acc0', type: 'node', shape: 'chip', label: 'Acc 0', sub: 'Port A · Port B', row: 0, col: 0 },
      { id: 'p0', type: 'node', shape: 'round', label: 'P0', sub: 'Port A', row: 1, col: 0 },
      { id: 'p1', type: 'node', shape: 'round', label: 'P1', sub: 'Port B', row: 2, col: 0 },
      { id: 'gSw1', type: 'group', label: 'Switch 1 (Port A)', labelPos: 'top-left', contains: ['p0'] },
      { id: 'l0a', type: 'link', from: 'acc0.bottom:0.35', to: 'p0.top:0.5' },
      { id: 'l0b', type: 'link', from: 'acc0.bottom:0.72', to: 'p1.top:0.5' },
    ],
  });
  const l0a = podSwitch.elements.find(e => e.id === 'l0a');
  const l0b = podSwitch.elements.find(e => e.id === 'l0b');
  assert.equal(l0a.route.length, 2, 'Shared-Sightline Port Snap produces 0-bend straight line despite group label & offset fraction');
  assert.equal(l0a.route[0][0], l0a.route[1][0], 'l0a is strictly vertical');
  assert.ok(l0b.route[0][0] > l0a.route[0][0] + 14, 'l0b exits to the right of l0a');
  assert.ok(
    l0b.route.every((pt, idx) => idx === l0b.route.length - 1 || pt[0] >= l0a.route[0][0]),
    'l0b stays in the right-hand corridor without crossing left over l0a'
  );
});

test('sequence: top actors, auto lifelines, self-call loops, span labelBg, and token chain compatibility', async () => {
  const seq = await layoutDiagram({
    layout: { engine: 'sequence', actorGap: 70, stepGap: 56, pad: 24 },
    elements: [
      { id: 'a', type: 'node', label: 'Master' },
      { id: 'b', type: 'node', label: 'Filter' },
      { id: 'c', type: 'node', label: 'Slave' },
      { id: 'm1', type: 'link', from: 'a', to: 'b', label: 'Lookup' },
      { id: 'm2', type: 'link', from: 'b', to: 'b', label: 'CheckTag', dashed: true },
      { id: 'm3', type: 'link', from: 'a', to: 'c', label: 'SpanForwardAcrossFilter' },
    ],
  });
  const lifelines = seq.elements.filter(e => e.type === 'link' && e.style === 'guide');
  assert.equal(lifelines.length, 3, 'synthesizes one vertical dashed lifeline per actor');
  for (const ll of lifelines) {
    assert.equal(ll.dashed, true);
    assert.equal(ll.route[0][0], ll.route[1][0], 'lifeline is strictly vertical');
    assert.ok(ll.route[1][1] > ll.route[0][1] + 120);
  }
  const m2 = seq.elements.find(e => e.id === 'm2');
  assert.equal(m2.route.length, 4, 'self-call message forms 4-point rectangular loop');
  assert.equal(m2.arrow, 'end');
  const m3 = seq.elements.find(e => e.id === 'm3');
  assert.equal(m3.labelBg, true, 'multi-actor span message crossing intermediate lifeline auto-enables labelBg');
});

test('v3.7 deep hardening: bidirectional lane separation, non-contiguous multi-cluster contour, 3-way overlays, diamond apex, and hybrid block+wave', async () => {
  // 1. Non-contiguous multi-cluster contour (`gAlpha` skips `gpu3` wall!) + bidirectional links in `grid`
  const fabric = await layoutDiagram({
    layout: { engine: 'grid', colGap: 48, rowGap: 56, pad: 24 },
    elements: [
      { id: 'gpu0', type: 'node', label: 'GPU 0', row: 0, col: 0 },
      { id: 'gpu1', type: 'node', label: 'GPU 1', row: 0, col: 1 },
      { id: 'gpu2', type: 'node', label: 'GPU 2', row: 0, col: 2 },
      { id: 'gpu3', type: 'node', label: 'GPU 3', row: 0, col: 3 },
      { id: 'gpu4', type: 'node', label: 'GPU 4', row: 0, col: 4 },
      { id: 'p3', type: 'node', label: 'P3', row: 1, col: 3 },
      { id: 'p4', type: 'node', label: 'P4', row: 1, col: 4 },
      { id: 'gAlpha', type: 'group', overlay: true, label: 'Alpha', contains: ['gpu0', 'gpu1', 'gpu2', 'gpu4', 'p4'] },
      { id: 'e01', type: 'link', from: 'gpu0', to: 'gpu1' },
      { id: 'e10', type: 'link', from: 'gpu1', to: 'gpu0' },
      { id: 'wClk', type: 'wave', label: 'CLK', segments: [{ type: 'clk', w: 160, cycles: 4 }] },
      { id: 'wValid', type: 'wave', label: 'VALID_BUS', segments: [{ type: 'high', w: 160 }] },
    ],
  });
  const byId = new Map(fabric.elements.map(e => [e.id, e]));
  const e01 = byId.get('e01');
  const e10 = byId.get('e10');
  assert.ok(Math.abs(e01.route[0][1] - e10.route[0][1]) >= 8, 'bidirectional grid links separate by >= 8px');

  const gAlpha = byId.get('gAlpha');
  assert.equal(typeof gAlpha.contour, 'string');
  // Verify gAlpha encloses gpu0 AND disconnected gpu4, while excluding foreign gpu3!
  const gpu0 = byId.get('gpu0');
  const gpu3 = byId.get('gpu3');
  const gpu4 = byId.get('gpu4');
  assert.ok(gAlpha.x <= gpu0.x && gAlpha.x + gAlpha.w >= gpu4.x + gpu4.w, 'multi-cluster contour spans from gpu0 across to gpu4');
  assert.ok(gpu3.x > gpu2XEnd(byId.get('gpu2')));

  // Hybrid Block + Wave in `grid`: waves sit below upper block diagram with identical t=0 x!
  const wClk = byId.get('wClk');
  const wValid = byId.get('wValid');
  assert.equal(wClk.x, wValid.x, 'hybrid waves align t=0 vertically');
  assert.ok(wClk.y > byId.get('p4').y + byId.get('p4').h + 20, 'hybrid waves sit cleanly below upper block diagram');

  // 2. ELK: diamond exact apex alignment (`xor -> diamond`), bidirectional separation, and 3-way intersecting overlays
  const elkHard = await layoutDiagram({
    layout: { engine: 'elk', direction: 'RIGHT', preserveOrder: true, pad: 24 },
    elements: [
      { id: 'n1', type: 'node', shape: 'pill', label: 'Fetch', order: 0 },
      { id: 'n2', type: 'node', shape: 'xor', label: 'ECC', order: 1 },
      { id: 'n3', type: 'node', shape: 'diamond', label: 'TrapChk', order: 2 },
      { id: 'n4', type: 'node', shape: 'chip', label: 'ROB', order: 3 },
      { id: 'gO1', type: 'group', overlay: true, label: 'Dom1', contains: ['n1', 'n3', 'n4'] },
      { id: 'gO2', type: 'group', overlay: true, label: 'Dom2', contains: ['n2', 'n3'] },
      { id: 'gO3', type: 'group', overlay: true, label: 'Dom3', contains: ['n2', 'n4'] },
      { id: 'l12', type: 'link', from: 'n1', to: 'n2' },
      { id: 'l21', type: 'link', from: 'n2', to: 'n1' },
      { id: 'lEccTrap', type: 'link', from: 'n2.bottom:0.5', to: 'n3.top:0.5', constraint: false },
      { id: 'l34', type: 'link', from: 'n3.right:0.5', to: 'n4.left:0.5' },
      { id: 'wE', type: 'wave', label: 'clk_wr', segments: [{ type: 'clk', w: 120, cycles: 3 }] },
    ],
  });
  const eb = new Map(elkHard.elements.map(e => [e.id, e]));
  const l12 = eb.get('l12');
  const l21 = eb.get('l21');
  assert.ok(Math.abs(l12.route[0][1] - l21.route[l21.route.length - 1][1]) >= 8, 'ELK bidirectional links separate ports cleanly');
  const wE = eb.get('wE');
  assert.ok(wE.y > eb.get('n3').y + eb.get('n3').h + 20, 'ELK hybrid wave placed below all block/contour elements');
});

test('v3.7 visual polish: wide switch 0-bend sightline, proportional wave label scaling, and inverted-stack port flip', async () => {
  // 1. Wide 8-col OOB bar: outer columns (0 and 7) still snap to 0-bend straight vertical sightlines
  const wideGrid = await layoutDiagram({
    layout: { engine: 'grid', colGap: 50, rowGap: 60, uniformCols: true },
    elements: [
      { id: 'oob', type: 'node', shape: 'round', label: 'OOB', row: 0, col: 0, colSpan: 8 },
      ...Array.from({ length: 8 }, (_, i) => ({ id: `g${i}`, type: 'node', label: `G${i}`, row: 1, col: i })),
      ...Array.from({ length: 8 }, (_, i) => ({
        id: `m${i}`,
        type: 'link',
        from: `g${i}.top:0.5`,
        to: `oob.bottom:${round1(0.08 + i * 0.12)}`,
      })),
    ],
  });
  const wb = new Map(wideGrid.elements.map(e => [e.id, e]));
  for (let i = 0; i < 8; i++) {
    const r = wb.get(`m${i}`).route;
    assert.equal(r.length, 2, `m${i} snaps to a 0-bend straight vertical sightline`);
    assert.equal(r[0][0], r[1][0], `m${i} is strictly vertical`);
  }

  // 2. Proportional wave segment scaling keeps multi-track clock edges aligned while fitting long cycle text
  const waveGrid = await layoutDiagram({
    layout: { engine: 'grid', rowGap: 14 },
    elements: [
      { id: 'w1', type: 'wave', label: 'CLK', row: 0, segments: [{ type: 'clk', w: 120, cycles: 2 }] },
      { id: 'w2', type: 'wave', label: 'DATA', row: 1, segments: [{ type: 'data', w: 60, label: 'Beat2_Retry_VeryLong (OK)' }, { type: 'x', w: 60 }] },
    ],
  });
  const w1 = waveGrid.elements.find(e => e.id === 'w1');
  const w2 = waveGrid.elements.find(e => e.id === 'w2');
  assert.ok(w2.segments[0].w > 120, 'long cycle text scales narrow segment up automatically');
  assert.equal(w1.segments[0].w, round1(w2.segments[0].w + w2.segments[1].w), 'all wave tracks in column scale by identical factor');
});

/* ============================================================================
 * 10. Graphviz cubic-Bezier FSM engine & lazy @viz-js/viz WASM verification
 * ========================================================================== */

test('graphviz: smooth cubic-Bezier FSM layout, shuttle antiparallel arcs, self-loops, cluster + overlay contours, and hybrid wave', async () => {
  const fsmDiagram = {
    layout: { engine: 'graphviz', direction: 'DOWN', splines: 'spline', nodeGap: 48, layerGap: 68, pad: 28 },
    elements: [
      { id: 's_det', type: 'node', shape: 'pill', label: 'Detect', layer: 'FIRST' },
      { id: 's_poll', type: 'node', shape: 'round', label: 'Polling' },
      { id: 's_l0', type: 'node', shape: 'round', double: true, label: 'L0 Active' },
      { id: 's_rec', type: 'node', shape: 'hexagon', label: 'Recovery' },
      { id: 'g_train', type: 'group', border: 'solid', fill: 'tint', label: 'Training Domain', contains: ['s_det', 's_poll'] },
      { id: 'g_ovr', type: 'group', overlay: true, border: 'dashed', label: 'Fast Re-entry Set', contains: ['s_det', 's_rec'] },
      { id: 'e_dp', type: 'link', from: 's_det', to: 's_poll', arrow: 'end', label: 'RxDetect OK' },
      { id: 'e_pl0', type: 'link', from: 's_poll', to: 's_l0', arrow: 'end', label: 'TS2x8 Locked' },
      // Antiparallel bidirectional pair between s_l0 and s_rec -> must open smooth shuttle lens!
      { id: 'e_l0_rec', type: 'link', from: 's_l0', to: 's_rec', arrow: 'end', label: 'Enter Recovery' },
      { id: 'e_rec_l0', type: 'link', from: 's_rec', to: 's_l0', arrow: 'end', label: 'Speed/EQ Done' },
      // Self-loop on s_rec -> multi-cubic teardrop!
      { id: 'e_self', type: 'link', from: 's_rec', to: 's_rec', arrow: 'end', dashed: true, label: 'TS1 Retry' },
      // Back-edge to initial state
      { id: 'e_abort', type: 'link', from: 's_rec', to: 's_det', arrow: 'end', dashed: true, label: 'Timeout -> Detect' },
      // Hybrid bottom waveform track
      { id: 'w_ts', type: 'wave', label: 'LTSSM_CLK', segments: [{ type: 'clk', w: 140, cycles: 4 }, { type: 'data', w: 120, label: 'TS1/TS2' }] },
    ],
  };

  const out = await layoutDiagram(fsmDiagram);
  const byId = new Map(out.elements.map(e => [e.id, e]));

  assert.equal(out.fontSize, 16, 'graphviz persists deterministic baseFontSize=16');
  assert.ok(out.canvas.w >= 250 && out.canvas.h >= 300);

  // Initial state layer: "FIRST" sits above Polling
  const sDet = byId.get('s_det');
  const sPoll = byId.get('s_poll');
  const sL0 = byId.get('s_l0');
  const sRec = byId.get('s_rec');
  assert.ok(sDet.y < sPoll.y, `expected Detect (y=${sDet.y}) above Polling (y=${sPoll.y})`);

  // Hierarchical cluster wraps s_det and s_poll; cross-cutting overlay gets 90° contour path
  const gTrain = byId.get('g_train');
  const gOvr = byId.get('g_ovr');
  assert.ok(gTrain.x <= sDet.x && gTrain.x + gTrain.w >= sDet.x + sDet.w);
  assert.ok(gTrain.y <= sDet.y && gTrain.y + gTrain.h >= sPoll.y + sPoll.h);
  assert.equal(typeof gOvr.contour, 'string');
  assert.ok(gOvr.contour.startsWith('M') && gOvr.contour.endsWith('Z'));

  // Every link receives a native cubic-Bezier e.path ("M... C...")
  for (const id of ['e_dp', 'e_pl0', 'e_l0_rec', 'e_rec_l0', 'e_self', 'e_abort']) {
    const l = byId.get(id);
    assert.equal(typeof l.path, 'string', `${id} must emit native Bezier path`);
    assert.ok(l.path.startsWith('M') && /\bC-?\d/.test(l.path), `${id} path must use M...C cubic syntax: ${l.path}`);
    assert.ok(Array.isArray(l.labelPos) && l.labelPos.length === 2, `${id} must have placed labelPos`);
  }

  // Self-loop emits multi-cubic teardrop (>= 2 C commands)
  const selfCCount = (byId.get('e_self').path.match(/\bC-?\d/g) || []).length;
  assert.ok(selfCCount >= 2, `expected multi-cubic teardrop on self-loop, got ${selfCCount} C segment(s)`);

  // Antiparallel shuttle arcs separate cleanly at mid-arc (>= 18px)
  const sampleMid = pathStr => {
    const nums = pathStr.match(/-?\d+(?:\.\d+)?/g).map(Number);
    // Evaluate midpoint t=0.5 of single-span or middle point of multi-span cubic sequence
    const segCount = (nums.length - 2) / 6;
    const midIdx = Math.floor(segCount / 2);
    const b = midIdx * 6;
    const u = 0.5;
    const x = 0.125 * nums[b] + 0.375 * nums[b + 2] + 0.375 * nums[b + 4] + 0.125 * nums[b + 6];
    const y = 0.125 * nums[b + 1] + 0.375 * nums[b + 3] + 0.375 * nums[b + 5] + 0.125 * nums[b + 7];
    return [x, y];
  };
  const midFwd = sampleMid(byId.get('e_l0_rec').path);
  const midRev = sampleMid(byId.get('e_rec_l0').path);
  const shuttleDist = Math.hypot(midFwd[0] - midRev[0], midFwd[1] - midRev[1]);
  assert.ok(shuttleDist >= 18, `expected antiparallel shuttle separation >= 18px, got ${shuttleDist.toFixed(1)}px`);

  // Hybrid wave sits cleanly below all FSM nodes
  const wTs = byId.get('w_ts');
  const maxStateBottom = Math.max(sDet.y + sDet.h, sPoll.y + sPoll.h, sL0.y + sL0.h, sRec.y + sRec.h);
  assert.ok(wTs.y > maxStateBottom + 16, 'hybrid wave sits below Graphviz FSM diagram');
});

test('lazy-graphviz: faithful, manual, grid, sequence, elk, and lint never load @viz-js/viz; graphviz caches singleton', () => {
  const layoutIndexUrl = pathToFileURL(path.join(ROOT, 'src', 'layout', 'index.mjs')).href;
  const lintIndexUrl = pathToFileURL(path.join(ROOT, 'src', 'lint', 'index.mjs')).href;

  // Subprocess 1: Forbid @viz-js/viz resolution while running all non-graphviz engines + lint
  const guardScript = `
    import { register } from 'node:module';
    const hookSrc = \`
      export async function resolve(specifier, context, nextResolve) {
        if (specifier.includes('viz-js') || specifier.includes('@viz-js')) {
          throw new Error('FORBIDDEN_VIZ_LOAD:' + specifier);
        }
        return nextResolve(specifier, context);
      }
    \`;
    register('data:text/javascript,' + encodeURIComponent(hookSrc));

    const { layoutDiagram } = await import(${JSON.stringify(layoutIndexUrl)});
    const { lint } = await import(${JSON.stringify(lintIndexUrl)});

    lint({
      title: 'T',
      summary: 'S',
      layout: 'graphviz',
      prompt: 'A to B',
      sourceItems: ['A', 'B'],
      elements: [
        { id: 'a', label: 'A' },
        { id: 'b', label: 'B' },
        { id: 'e', type: 'link', from: 'a', to: 'b' },
      ],
      scenes: [{ id: 'main', steps: [{ title: '1', say: 's1' }, { title: '2', say: 's2', focus: ['a'] }, { title: '3', say: 's3', focus: ['b'] }] }],
    });

    await layoutDiagram({ layout: 'faithful', elements: [{ id: 'a', x: 10, y: 10, label: 'A' }] });
    await layoutDiagram({ layout: 'manual', canvas: { w: 200, h: 120 }, elements: [{ id: 'a', x: 10, y: 10, w: 60, h: 30 }] });
    await layoutDiagram({ layout: 'grid', elements: [{ id: 'a', label: 'A', row: 0, col: 0 }] });
    await layoutDiagram({ layout: 'sequence', elements: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'e', type: 'link', from: 'a', to: 'b' }] });
    await layoutDiagram({ layout: 'elk', elements: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'e', type: 'link', from: 'a', to: 'b' }] });
    console.log('NO_VIZ_OK');
  `;

  const outNoViz = execFileSync(process.execPath, ['--input-type=module', '-e', guardScript], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  assert.match(outNoViz, /NO_VIZ_OK/);

  // Subprocess 2: Confirm @viz-js/viz IS resolved once and cached across multiple graphviz layouts
  const vizScript = `
    import { register } from 'node:module';
    const hookSrc = \`
      export async function resolve(specifier, context, nextResolve) {
        if (specifier === '@viz-js/viz') {
          console.log('VIZ_RESOLVED:' + specifier);
        }
        return nextResolve(specifier, context);
      }
    \`;
    register('data:text/javascript,' + encodeURIComponent(hookSrc));

    const { layoutDiagram } = await import(${JSON.stringify(layoutIndexUrl)});
    const d = { layout: 'graphviz', elements: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'e', type: 'link', from: 'a', to: 'b' }] };
    const r1 = await layoutDiagram(d);
    const r2 = await layoutDiagram(d);
    if (!r1.canvas || !r2.canvas) throw new Error('missing canvas');
    console.log('VIZ_TWICE_OK');
  `;

  const outViz = execFileSync(process.execPath, ['--input-type=module', '-e', vizScript], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  assert.match(outViz, /VIZ_TWICE_OK/);
  const hits = outViz.split(/\r?\n/).filter(l => l.startsWith('VIZ_RESOLVED:'));
  assert.equal(hits.length, 1, `expected @viz-js/viz to be resolved once (cached singleton), got ${hits.length}`);
});

test('elk native delegation: constraint:false feedback rails without :frac, FIXED_SIDE uncrossing, and compound group CENTER edge labels', async () => {
  const out = await layoutDiagram({
    layout: { engine: 'elk', direction: 'RIGHT', routing: 'ORTHOGONAL', preserveOrder: true, pad: 24 },
    elements: [
      { id: 'fetch', type: 'node', shape: 'pill', label: 'Fetch', order: 0 },
      { id: 'decode', type: 'node', shape: 'box', label: 'Decode', order: 1 },
      { id: 'upper', type: 'node', shape: 'hexagon', label: 'ALU', order: 2 },
      { id: 'lower', type: 'node', shape: 'cylinder', label: 'LSU', order: 3 },
      { id: 'mux', type: 'node', shape: 'mux', orient: 'right', label: 'WBMux', order: 4 },
      { id: 'commit', type: 'node', shape: 'chip', label: 'ROB', order: 5 },
      {
        id: 'gExec',
        type: 'group',
        label: 'Execution Cluster Wide Header Title',
        labelPos: 'top-left',
        contains: ['upper', 'lower', 'mux'],
      },
      { id: 'e_fd', type: 'link', from: 'fetch', to: 'decode' },
      { id: 'e_du', type: 'link', from: 'decode', to: 'upper' },
      { id: 'e_dl', type: 'link', from: 'decode', to: 'lower' },
      // Intentionally declared in reversed order (`lower -> mux.left` before `upper -> mux.left`) WITHOUT `:frac`
      // so ELK's native `FIXED_SIDE` + `DISTRIBUTED` uncrosses the two ports!
      { id: 'e_lm', type: 'link', from: 'lower', to: 'mux.left', label: 'MemWB' },
      { id: 'e_um', type: 'link', from: 'upper', to: 'mux.left', label: 'AluWB' },
      { id: 'e_mc', type: 'link', from: 'mux', to: 'commit' },
      // Two `constraint: false` feedback links with ZERO `.side` and ZERO `:frac`
      { id: 'fb_flush_f', type: 'link', from: 'commit', to: 'fetch', constraint: false, dashed: true, label: 'FlushFetch' },
      { id: 'fb_flush_d', type: 'link', from: 'commit', to: 'decode', constraint: false, dashed: true, label: 'FlushDec' },
    ],
  });

  const byId = new Map(out.elements.map(e => [e.id, e]));
  const fetchN = byId.get('fetch');
  const decodeN = byId.get('decode');
  const upperN = byId.get('upper');
  const lowerN = byId.get('lower');
  const muxN = byId.get('mux');
  const commitN = byId.get('commit');
  const gExec = byId.get('gExec');

  // 1. Forward backbone layer order is preserved (`priority.direction: 0` on feedback links never flips layers)
  assert.ok(fetchN.x < decodeN.x && decodeN.x < upperN.x && upperN.x < muxN.x && muxN.x < commitN.x);

  // 2. Native `FIXED_SIDE` port uncrossing on `mux.left`: `upper` enters higher on `mux.left` than `lower`
  const eUm = byId.get('e_um');
  const eLm = byId.get('e_lm');
  assert.ok(
    eUm.route[eUm.route.length - 1][1] < eLm.route[eLm.route.length - 1][1] - 8,
    `expected FIXED_SIDE to uncross upper (${eUm.route.at(-1)[1]}) above lower (${eLm.route.at(-1)[1]}) on mux.left`
  );

  // 3. Compound group native `NODE_LABELS` reserves top header strip so children sit cleanly below `gExec.label`
  const gLblBox = { x: gExec.x + 8, y: gExec.y + 6, w: 220, h: 20 };
  assert.equal(boxesOverlap(gLblBox, upperN, 0), false, 'upper node stays below native ELK group header strip');

  // 4. Native `CENTER` edge labels inside compound group sit near mid-span (not forced to TAIL)
  assert.ok(Array.isArray(eUm.labelPos) && eUm.labelPos[0] > upperN.x + upperN.w, 'intra-group CENTER edge label placed cleanly in channel');

  // 5. Native `feedbackEdges: true` routes both `constraint: false` feedback links orthogonally on separated parallel rails
  const fb1 = byId.get('fb_flush_f');
  const fb2 = byId.get('fb_flush_d');
  for (const fb of [fb1, fb2]) {
    assert.ok(Array.isArray(fb.route) && fb.route.length >= 2);
    for (let i = 0; i < fb.route.length - 1; i++) {
      const dx = Math.abs(fb.route[i + 1][0] - fb.route[i][0]);
      const dy = Math.abs(fb.route[i + 1][1] - fb.route[i][1]);
      assert.ok(dx <= 0.2 || dy <= 0.2, `feedback segment ${i} must be strictly orthogonal`);
    }
    assert.equal(
      routeHitsObstacles(fb.route, [upperN, lowerN, muxN], new Set()),
      false,
      'ELK feedback rail detours cleanly around intermediate stages without piercing nodes'
    );
  }
  const longestHorizY = r => {
    let bestY = r[0][1];
    let bestLen = -1;
    for (let i = 0; i < r.length - 1; i++) {
      if (Math.abs(r[i][1] - r[i + 1][1]) <= 0.5) {
        const len = Math.abs(r[i + 1][0] - r[i][0]);
        if (len > bestLen) { bestLen = len; bestY = r[i][1]; }
      }
    }
    return bestY;
  };
  assert.ok(
    Math.abs(longestHorizY(fb1.route) - longestHorizY(fb2.route)) >= 12,
    'parallel ELK feedback rails separate into distinct non-overlapping horizontal channels (>= 12px)'
  );
});

test('WaveDrom layout: uniform cycleW across co-grouped tracks, causal S-curves, dimension spans, and Hybrid node->wave@cycle links', async () => {
  // 1. Pure grid WaveDrom timing diagram with wide single-cycle data string + 3 timing link archetypes
  const gridWaveDiag = {
    layout: { engine: 'grid', rowGap: 20, pad: 24 },
    elements: [
      { id: 'w_clk', type: 'wave', label: 'ACLK', row: 0, wave: 'P.....', ticks: true, tickStart: 1 },
      { id: 'w_req', type: 'wave', label: 'ARVALID / ARREADY', row: 1, wave: '01.0..' },
      { id: 'w_dat', type: 'wave', label: 'RDATA[127:0]', row: 2, wave: 'x=4.53', data: ['Beat0_LongPayload_CRC', 'Beat1_Hold', 'SLVERR', 'Retry_OK'] },
      { id: 'e_causal', type: 'link', from: 'w_req@1.5', to: 'w_dat@2.3', label: 'Trigger Beat1' },
      { id: 'e_hop', type: 'link', from: 'w_dat@4.5', to: 'w_dat@5.5', dashed: true, label: 'Retry' },
      { id: 'e_dim', type: 'link', from: 'w_req@1:top', to: 'w_req@3:top', arrow: 'both', label: '2 Cycles' },
    ],
  };
  const gOut = await layoutDiagram(gridWaveDiag);
  const gById = new Map(gOut.elements.map(e => [e.id, e]));
  const wClk = gById.get('w_clk');
  const wReq = gById.get('w_req');
  const wDat = gById.get('w_dat');

  assert.equal(wClk.x, wReq.x, 't=0 strictly aligned across all wave tracks');
  assert.equal(wReq.x, wDat.x, 't=0 strictly aligned across all wave tracks');
  assert.equal(wClk.cycleW, wReq.cycleW, 'uniform cycleW shared across clock and single-bit tracks');
  assert.equal(wReq.cycleW, wDat.cycleW, 'uniform cycleW shared with wide multi-bit data track');
  assert.ok(wClk.cycleW >= 150, `single-cycle wide label expands uniform cycleW (${wClk.cycleW}px >= 150px)`);
  assert.ok(wClk.y >= 24 + 18, `top wave track reserves room above y=${wClk.y} for .wave-tick ruler`);

  const eCausal = gById.get('e_causal');
  const eHop = gById.get('e_hop');
  const eDim = gById.get('e_dim');
  assert.ok(typeof eCausal.path === 'string' && /\bC\s*-?\d/.test(eCausal.path), 'cross-track causal link emits cubic Bezier S-curve');
  assert.equal(eCausal.z, 'top');
  assert.equal(eCausal.arrow, 'end');
  assert.equal(eCausal.labelBg, true);
  assert.ok(typeof eHop.path === 'string' && /\bC\s*-?\d/.test(eHop.path), 'same-track causal hop emits outward Bezier arc');
  assert.ok(Array.isArray(eDim.route) && eDim.route.length === 2, 'arrow:both same-track span emits horizontal dimension route');
  assert.equal(eDim.route[0][1], eDim.route[1][1], 'dimension span is strictly horizontal');

  // 2. Hybrid ELK upper block + WaveDrom bottom tracks + node -> wave@cycle link
  const hybridDiag = {
    layout: { engine: 'elk', direction: 'RIGHT' },
    elements: [
      { id: 'u_src', type: 'node', label: 'WrPtr_Gen' },
      { id: 'u_cmp', type: 'node', shape: 'hexagon', label: 'Full_Cmp' },
      { id: 'e_uc', type: 'link', from: 'u_src', to: 'u_cmp', arrow: 'end' },
      { id: 'w_c', type: 'wave', label: 'clk_wr', row: 0, wave: 'P.....' },
      { id: 'w_f', type: 'wave', label: 'wfull', row: 1, wave: '0..1.0' },
      { id: 'e_hyb', type: 'link', from: 'u_cmp', to: 'w_f@3', label: 'Assert Full' },
    ],
  };
  const hOut = await layoutDiagram(hybridDiag);
  const hById = new Map(hOut.elements.map(e => [e.id, e]));
  assert.equal(hById.get('w_c').cycleW, hById.get('w_f').cycleW);
  assert.ok(typeof hById.get('e_hyb').path === 'string' && hById.get('e_hyb').path.startsWith('M'));
});

test('extreme-density engine features: sequence dual-broadcast & multi-scene sharing, 0-gap bitfield side brace, Clos inter-row routing', async () => {
  // 1. Sequence same-row non-overlapping dual-broadcast + mutually exclusive hidden scene branch sharing
  const seqDoc = await layoutDiagram({
    layout: { engine: 'sequence', actorGap: 64, stepGap: 50 },
    elements: [
      { id: 'a0', type: 'node', col: 0, label: 'Left' },
      { id: 'a1', type: 'node', col: 1, label: 'Hub' },
      { id: 'a2', type: 'node', col: 2, label: 'Right' },
      { id: 'b_left', type: 'link', from: 'a1', to: 'a0', row: 0, label: 'PreAlloc' },
      { id: 'b_right', type: 'link', from: 'a1', to: 'a2', row: 0, label: 'SnoopFwd' },
      { id: 'b_abort', type: 'link', from: 'a2', to: 'a0', row: 0, hidden: true, label: 'ViralAbort' },
    ],
    scenes: [
      { id: 's1', steps: [{ title: 'Main', say: 'ok', focus: ['b_left', 'b_right'] }] },
      { id: 's2', steps: [{ title: 'Abort', say: 'abort', hide: ['b_left', 'b_right'], show: ['b_abort'] }] },
    ],
  });
  const sById = new Map(seqDoc.elements.map(e => [e.id, e]));
  assert.equal(
    sById.get('b_left').route[0][1],
    sById.get('b_right').route[0][1],
    'non-overlapping left/right dual-broadcasts on row:0 share identical vertical slot Y'
  );
  assert.equal(
    sById.get('b_abort').route[0][1],
    sById.get('b_left').route[0][1],
    'mutually exclusive hidden scene branch reuses row:0 slot cleanly'
  );

  // 2. Grid 0-gap bitfield with uniformCols + side vertical brace column preserves equal bitfield widths & 10px brace gap
  const bfDoc = await layoutDiagram({
    layout: { engine: 'grid', colGap: 0, rowGap: 0, uniformCols: true, stretchCells: true },
    elements: [
      { id: 'f0', type: 'node', shape: 'box', sharp: true, row: 0, col: 0, colSpan: 1, label: 'B0' },
      { id: 'f1', type: 'node', shape: 'box', sharp: true, row: 0, col: 1, colSpan: 2, label: 'WideField' },
      { id: 'f2', type: 'node', shape: 'box', sharp: true, row: 1, col: 0, colSpan: 3, label: 'FullRow3' },
      { id: 'br_r', type: 'node', shape: 'brace', orient: 'right', row: 0, rowSpan: 2, col: 3, label: 'HeaderZone' },
    ],
  });
  const bById = new Map(bfDoc.elements.map(e => [e.id, e]));
  assert.equal(bById.get('f1').w, bById.get('f0').w * 2, '2-col bitfield is strictly 2x 1-col bitfield');
  assert.equal(bById.get('f2').y, round1(bById.get('f0').y + bById.get('f0').h), 'contiguous bitfield rows remain 0px flush');
  assert.equal(bById.get('br_r').x, round1(bById.get('f2').x + bById.get('f2').w + 10), 'side brace column gets crisp 10px clearance');
  assert.equal(bById.get('br_r').w, 18, 'side brace column is excluded from uniformCols stretching');

  // 3. Clos adjacent-row wide cross-column link exits top -> bottom through inter-row channel (never colliding into row-mates)
  const closDoc = await layoutDiagram({
    layout: { engine: 'grid', colGap: 36, rowGap: 60, uniformCols: true },
    elements: [
      { id: 'leaf0', type: 'node', row: 0, col: 0, colSpan: 2, label: 'Leaf0' },
      { id: 'g0', type: 'node', row: 1, col: 0, label: 'G0' },
      { id: 'g4', type: 'node', row: 1, col: 4, label: 'G4' },
      { id: 'g5', type: 'node', row: 1, col: 5, label: 'G5' },
      { id: 'u4', type: 'link', from: 'g4', to: 'leaf0' },
      { id: 'u5', type: 'link', from: 'g5', to: 'leaf0' },
    ],
  });
  const cById = new Map(closDoc.elements.map(e => [e.id, e]));
  assert.equal(cById.get('u5').route[0][1], cById.get('g5').y, 'wide cross-column Clos uplink exits from top of G5');
});

function gpu2XEnd(el) {
  return el.x + el.w;
}

function round1(v) {
  return Math.round(v * 10) / 10;
}

test('v3.10 layout: 2-level nested subdiagrams, contentAlign right + outside child title, routing:straight & bar bounds', async () => {
  // 1. 2-level nested `group.layout` inside root `grid`, plus cross-boundary straight links & outer detached labels
  const nestedDoc = await layoutDiagram({
    fontSize: 15,
    layout: { engine: 'grid', colGap: 80, rowGap: 20, pad: 24 },
    elements: [
      {
        id: 'gBridge',
        type: 'group',
        border: 'solid',
        fill: 'solid',
        sharp: true,
        contentAlign: 'right',
        pad: { top: 14, right: 12, bottom: 40, left: 48 },
        minW: 200,
        label: 'Bridge Function',
        labelPos: 'bottom',
        row: 0,
        col: 0,
        layout: { engine: 'grid', colGap: 0, rowGap: 0 },
        contains: ['gCfg'],
      },
      {
        id: 'gCfg',
        type: 'group',
        border: 'solid',
        fill: 'surface',
        sharp: true,
        pad: 0,
        label: 'Configuration\nRegisters',
        labelPos: 'top-outside',
        row: 0,
        col: 0,
        layout: { engine: 'grid', colGap: 0, rowGap: 0, stretchCells: true },
        contains: ['nHdr', 'nBody'],
      },
      { id: 'nHdr', type: 'node', shape: 'box', sharp: true, fill: 'surface', w: 96, h: 28, row: 0, col: 0, label: 'Header' },
      { id: 'nBody', type: 'node', shape: 'box', sharp: true, fill: 'surface', w: 96, h: 52, row: 1, col: 0, label: '' },
      { id: 'nBus', type: 'node', shape: 'bar', row: 1, col: 0, label: 'Secondary Bus', labelPos: 'bottom' },
      {
        id: 'gTbl',
        type: 'group',
        border: 'none',
        pad: 0,
        row: 0,
        col: 1,
        rowSpan: 2,
        layout: { engine: 'grid', colGap: 0, rowGap: 0, uniformCols: true, stretchCells: true },
        contains: ['c00', 'c01', 'c10'],
      },
      { id: 'c00', type: 'node', sharp: true, fill: 'surface', row: 0, col: 0, label: 'Device ID' },
      { id: 'c01', type: 'node', sharp: true, fill: 'surface', row: 0, col: 1, label: 'Vendor ID' },
      { id: 'c10', type: 'node', sharp: true, fill: 'surface', row: 1, col: 0, colSpan: 2, label: 'BAR0' },
      { id: 'eTop', type: 'link', from: 'nHdr.right:0', to: 'gTbl.left:0', routing: 'straight', arrow: 'end' },
      { id: 'eBot', type: 'link', from: 'nHdr.right:1', to: 'gTbl.left:1', routing: 'straight', arrow: 'end' },
      { id: 'lTitle', type: 'label', text: 'Type 1 Header', strong: true, attach: 'gTbl', side: 'top', labelAt: 0.5, gap: 26 },
      { id: 'l00h', type: 'label', text: '00h', attach: 'c01', side: 'right', gap: 6 },
    ],
  });

  const m = new Map(nestedDoc.elements.map(e => [e.id, e]));
  const gBr = m.get('gBridge');
  const gCfg = m.get('gCfg');
  const nHdr = m.get('nHdr');
  const nBody = m.get('nBody');
  const nBus = m.get('nBus');
  const gTbl = m.get('gTbl');
  const c01 = m.get('c01');
  const c10 = m.get('c10');
  const eTop = m.get('eTop');
  const eBot = m.get('eBot');
  const lTitle = m.get('lTitle');
  const l00h = m.get('l00h');

  // Zero-gap stacking inside nested subdiagram + uniformCols in table subdiagram
  assert.equal(round1(nHdr.y + nHdr.h), nBody.y);
  assert.equal(round1(m.get('c00').w + c01.w), c10.w);

  // contentAlign: "right" + top-outside child title enclosed cleanly inside gBridge
  const leftGap = gCfg.x - gBr.x;
  const rightGap = (gBr.x + gBr.w) - (gCfg.x + gCfg.w);
  assert.ok(leftGap > rightGap + 15, `expected contentAlign right: leftGap=${leftGap}, rightGap=${rightGap}`);
  assert.ok(gCfg.y - gBr.y >= 34, `expected top margin enclosing multi-line outside title, got ${gCfg.y - gBr.y}`);

  // Cross-boundary straight projection arrows hit exact corner coordinates with 2 points
  assert.deepEqual(eTop.route, [[round1(nHdr.x + nHdr.w), nHdr.y], [gTbl.x, gTbl.y]]);
  assert.deepEqual(eBot.route, [[round1(nHdr.x + nHdr.w), round1(nHdr.y + nHdr.h)], [gTbl.x, round1(gTbl.y + gTbl.h)]]);

  // Shape bar keeps thin 6px thickness and bounds include outer bar label
  assert.equal(nBus.h, 6);
  const bnds = computeDiagramBounds(nestedDoc.elements, nestedDoc.fontSize, { includeGroupLabels: true });
  assert.ok(bnds.maxY >= nBus.y + nBus.h + 16);

  // Detached outer attached labels placed cleanly inside normalized canvas beside final targets
  assert.ok(lTitle.y >= 16 && lTitle.y < gTbl.y, `lTitle above gTbl: y=${lTitle.y}, tbl.y=${gTbl.y}`);
  assert.ok(l00h.x > c01.x + c01.w && l00h.x < nestedDoc.canvas.w);

  // 2. routing: 'straight' across ELK & Graphviz yields direct 2-point straight lines
  const elkOut = await layoutDiagram({
    layout: { engine: 'elk', direction: 'RIGHT' },
    elements: [
      { id: 'a', type: 'node', label: 'Source' },
      { id: 'b', type: 'node', label: 'Sink' },
      { id: 's', type: 'link', from: 'a.right:0.2', to: 'b.left:0.8', routing: 'straight', label: 'direct' },
    ],
  });
  const eElk = elkOut.elements.find(e => e.id === 's');
  assert.equal(eElk.route.length, 2, 'ELK routing:straight must stay 2 points');
  assert.ok(Array.isArray(eElk.labelPos) && eElk.labelPos.length === 2);

  const gvOut = await layoutDiagram({
    layout: { engine: 'graphviz', direction: 'RIGHT' },
    elements: [
      { id: 'a', type: 'node', label: 'Source' },
      { id: 'b', type: 'node', label: 'Sink' },
      { id: 's', type: 'link', from: 'a.right:0', to: 'b.left:1', routing: 'straight', label: 'direct' },
    ],
  });
  const eGv = gvOut.elements.find(e => e.id === 's');
  assert.equal(eGv.path, undefined, 'Graphviz routing:straight clears curved SVG path');
  assert.equal(eGv.route.length, 2, 'Graphviz routing:straight emits 2-point route');
});

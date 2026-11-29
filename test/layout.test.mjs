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
  assert.equal(typeof getLayoutEngine('faithful'), 'function');
  assert.equal(typeof getLayoutEngine('manual'), 'function');
  assert.equal(typeof getLayoutEngine('elk'), 'function');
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

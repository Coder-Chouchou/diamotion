import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';

import {
  SIDES, LABEL_SIDES, SHAPES, ORIENTS, GROUP_BORDERS, GROUP_FILLS,
  GROUP_LABEL_POS, GROUP_CONTENT_ALIGNS, NODE_FILLS, BAR_LABEL_POS, LINK_ROUTING_MODES,
  VERTICAL_DIRS, WAVE_SEG_TYPES, MARKS, TOKEN_TONES, BADGE_CORNERS,
  SCENE_TRAILS, SCENE_CAMERAS, STEP_CAMERA_MODES, CAMERA_DEFAULTS,
  LINK_STYLES, LINK_Z_LAYERS, LAYOUT_ENGINES, AUTO_LAYOUT_ENGINES, GV_ENGINES, GV_SPLINES,
  LAYOUT_DIRS, LAYOUT_ROUTING,
  LAYOUT_WRAPPING, LAYER_CONSTRAINTS, ELEMENT_TYPES,
  FORBIDDEN_STYLE_KEYS, NON_VERBATIM_TAG_RE, BUDGET, OVERLAY_BUDGET,
  isFinNum, clamp, round1, arr, escHtml,
  parseEndpoint, parseFlowItem, getLayoutMode, needsLayout, resolveTokenChain,
  composeDiagram, toStaticPreviewDiagram, computeAlignedOffsets, collectSubdiagramMemberIds,
} from '../src/core/model.mjs';

import {
  isCJK, parseRichText, stripRichMarkers, vlen, plainText, renderInlineMd,
  normText, normInv, normInvCompact,
  estimateTextWidth, estimateBoldWidth, measureTextBlock,
  labelCoordsToBox, estimateFreeLabelBox, groupLabelBox, resolveBarLabelGeom, barLabelBox,
} from '../src/core/text.mjs';

import {
  boxCenter, boxesOverlap, boxOverlapDims, interArea, expandBox,
  overflowOutside, diamondEdgeOverflow, projectBBox, getSvgBBox,
  segHitsBox, segmentHitsSegment, routeHitsObstacles, pointOnBoxBorder,
  waveTrackBox, waveLabelBox, waveBox, hexagonPoints, muxPoints,
  shapePortPoint, shapeRayPoint, selfLoopPoints,
  curveBeziers, sampleCurvePts, pathD, trimPathD, offsetPts,
  dedupePoints, polylineLength, polylinePointAndNormal,
  pointAtArcDist, distPointToSegment, distPointToPolyline,
  translateSvgPath, parseSvgPathPolylines,
  parseCubicBezierSegments, trimBezierPathD, shiftSvgPathD,
} from '../src/core/geometry.mjs';

import { validateDiagramRuntime } from '../src/core/validate.mjs';
import {
  parseWaveTokens,
  waveTotalCycles,
  computeUniformCycleWidth,
  resolveWaveCycleValue,
  resolveWaveAnchorPoint,
  buildWaveTimingLinkGeometry,
} from '../src/core/wave.mjs';
import { bundleEsm } from '../src/adapters/esm-bundle.mjs';
import { parseCliArgs } from '../src/adapters/cli.mjs';
import { ROOT, listThemes, loadDiagram, loadRawDiagram, resolveSourceText, inlineOriginalImage } from '../src/adapters/fs-loader.mjs';
import { runBundlePlayer } from '../tools/bundle-player.mjs';

const approx = (actual, expected, eps = 1e-6) => {
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `expected ${actual} to be within ${eps} of ${expected}`
  );
};

/* ============================================================================
 * 1. src/core/model.mjs
 * ========================================================================== */

test('model: constants & pure scalar helpers', () => {
  assert.ok(SIDES.has('top') && SIDES.has('center'));
  assert.ok(LABEL_SIDES.has('left') && !LABEL_SIDES.has('center'));
  assert.ok(SHAPES.has('diamond') && SHAPES.has('chip') && SHAPES.has('pill'));
  assert.ok(MARKS.has('danger') && MARKS.has('ok') && MARKS.has('off'));
  assert.ok(LINK_STYLES.has('line') && LINK_STYLES.has('bus') && LINK_STYLES.has('guide'));
  assert.ok(LAYOUT_ENGINES.has('faithful') && LAYOUT_DIRS.has('DOWN'));
  assert.ok(LAYOUT_ROUTING.has('ORTHOGONAL') && LAYOUT_WRAPPING.has('MULTI_EDGE'));
  assert.ok(LAYER_CONSTRAINTS.has('FIRST_SEPARATE'));
  assert.ok(FORBIDDEN_STYLE_KEYS.has('color') && FORBIDDEN_STYLE_KEYS.has('backgroundColor'));
  assert.ok(NON_VERBATIM_TAG_RE.test('推断 · 非原文'));
  assert.deepEqual(BUDGET, { steps: [3, 24], say: 70, title: 18, note: 12, notes: 2, focus: 6, summary: 40 });

  assert.equal(isFinNum(0), true);
  assert.equal(isFinNum(-3.5), true);
  assert.equal(isFinNum(NaN), false);
  assert.equal(isFinNum(Infinity), false);
  assert.equal(isFinNum('5'), false);

  assert.equal(clamp(5, 0, 10), 5);
  assert.equal(clamp(-2, 0, 10), 0);
  assert.equal(clamp(12, 0, 10), 10);

  assert.equal(round1(12.34), 12.3);
  assert.equal(round1(12.36), 12.4);

  assert.deepEqual(arr(null), []);
  assert.deepEqual(arr(undefined), []);
  assert.deepEqual(arr('a'), ['a']);
  assert.deepEqual(arr(['a', 'b']), ['a', 'b']);

  assert.equal(escHtml('<a & "b">'), '&lt;a &amp; &quot;b&quot;&gt;');
  assert.equal(escHtml(null), '');
});

test('model: parseEndpoint handles valid and malformed specs', () => {
  assert.deepEqual(parseEndpoint('nic'), { id: 'nic', side: null, at: null });
  assert.deepEqual(parseEndpoint('nic.top'), { id: 'nic', side: 'top', at: null });
  assert.deepEqual(parseEndpoint('nic.bottom:0.25'), { id: 'nic', side: 'bottom', at: 0.25 });
  assert.deepEqual(parseEndpoint('nic.left:0'), { id: 'nic', side: 'left', at: 0 });
  assert.deepEqual(parseEndpoint('nic.right:1.0'), { id: 'nic', side: 'right', at: 1 });
  assert.deepEqual(parseEndpoint('nic.right:.5'), { id: 'nic', side: 'right', at: 0.5 });

  // Malformed fractions must yield NaN so lint rejects them
  const emptyFrac = parseEndpoint('nic.top:');
  assert.equal(emptyFrac.id, 'nic');
  assert.equal(emptyFrac.side, 'top');
  assert.ok(Number.isNaN(emptyFrac.at));

  const trailingGarbage = parseEndpoint('nic.top:0.5x');
  assert.ok(Number.isNaN(trailingGarbage.at));

  const whitespaceFrac = parseEndpoint('nic.top: ');
  assert.ok(Number.isNaN(whitespaceFrac.at));

  const doubleColon = parseEndpoint('nic.top:0.5:1');
  assert.ok(Number.isNaN(doubleColon.at));

  const hexFrac = parseEndpoint('nic.top:0x1');
  assert.ok(Number.isNaN(hexFrac.at));

  // Extra dot kept in side so lint flags bad side
  assert.deepEqual(parseEndpoint('nic.top.extra'), { id: 'nic', side: 'top.extra', at: null });
});

test('model: getLayoutMode & needsLayout match layout.mjs SSOT', () => {
  assert.equal(getLayoutMode(null), 'manual');
  assert.equal(getLayoutMode({ layout: 'faithful' }), 'faithful');
  assert.equal(getLayoutMode({ layout: { engine: 'faithful', pad: 20 } }), 'faithful');
  assert.equal(getLayoutMode({ layout: false }), 'manual');
  assert.equal(getLayoutMode({ layout: 'manual' }), 'manual');
  assert.equal(getLayoutMode({ layout: { engine: 'manual' } }), 'manual');
  assert.equal(getLayoutMode({ layout: 'elk' }), 'elk');
  assert.equal(getLayoutMode({ layout: true }), 'elk');
  assert.equal(getLayoutMode({ layout: { direction: 'RIGHT' } }), 'elk');

  // Inferred from elements when layout omitted
  assert.equal(getLayoutMode({ elements: [{ id: 'a', x: 10, y: 20 }] }), 'manual');
  assert.equal(getLayoutMode({ elements: [{ id: 'a', x: 10 }] }), 'elk');
  assert.equal(getLayoutMode({ elements: [{ id: 'g', type: 'group', x: NaN, y: 0 }] }), 'elk');
  assert.equal(getLayoutMode({ elements: [{ id: 'l', type: 'link', from: 'a', to: 'b' }] }), 'manual');

  assert.equal(needsLayout({ layout: 'elk' }), true);
  assert.equal(needsLayout({ layout: 'faithful' }), false);
  assert.equal(needsLayout({ layout: 'manual' }), false);
});

test('model: resolveTokenChain handles single, multi-link, reversed, self-loop, and broken chains', () => {
  const l1 = { id: 'e1', from: 'a.right', to: 'b.left' };
  const l2 = { id: 'e2', from: 'c.left', to: 'b.right' }; // intentionally reversed direction
  const l3 = { id: 'e3', from: 'c.bottom', to: 'd.top' };
  const lDisc = { id: 'eX', from: 'x.right', to: 'y.left' };
  const lSelf = { id: 'eS', from: 'a.top:0.3', to: 'a.top:0.7' };

  // Single link forward & reverse
  const s1 = resolveTokenChain([l1]);
  assert.equal(s1.ok, true);
  assert.equal(s1.start, 'a');
  assert.equal(s1.end, 'b');
  assert.equal(s1.segments[0].reverse, false);

  const s1Rev = resolveTokenChain([l1], 'b');
  assert.equal(s1Rev.ok, true);
  assert.equal(s1Rev.start, 'b');
  assert.equal(s1Rev.end, 'a');
  assert.equal(s1Rev.segments[0].reverse, true);

  const s1RevOpt = resolveTokenChain([l1], null, { reverse: true });
  assert.equal(s1RevOpt.ok, true);
  assert.equal(s1RevOpt.segments[0].reverse, true);

  // Single link invalid fromId
  const s1Bad = resolveTokenChain([l1], 'z');
  assert.equal(s1Bad.ok, false);
  assert.equal(s1Bad.brokenAt, 'e1');
  assert.equal(s1Bad.reason, 'from_not_endpoint');

  // Single self-loop
  const sSelf = resolveTokenChain([lSelf], 'a', { reverse: true });
  assert.equal(sSelf.ok, true);
  assert.equal(sSelf.segments[0].reverse, true);

  // Multi-link auto-resolved with reversed middle link: a -> b -> c -> d
  const m1 = resolveTokenChain([l1, l2, l3]);
  assert.equal(m1.ok, true);
  assert.equal(m1.start, 'a');
  assert.equal(m1.end, 'd');
  assert.deepEqual(m1.segments.map(s => s.reverse), [false, true, false]);

  // Multi-link broken chain with explicit fromId
  const mBad = resolveTokenChain([l1, lDisc], 'a');
  assert.equal(mBad.ok, false);
  assert.equal(mBad.brokenAt, 'eX');
  assert.equal(mBad.reason, 'broken_chain');

  // Multi-link disconnected first two links without fromId
  const mDisc = resolveTokenChain([l1, lDisc]);
  assert.equal(mDisc.ok, false);
  assert.equal(mDisc.brokenAt, 'e1');

  // Empty chain
  assert.equal(resolveTokenChain([]).ok, false);
});

test('model: expanded schematic constants, parseFlowItem, and geometric/half-open resolveTokenChain', () => {
  // Expanded constants
  for (const s of ['box', 'round', 'pill', 'circle', 'diamond', 'chip', 'tag', 'mux', 'cylinder', 'hexagon', 'xor', 'dot', 'brace']) {
    assert.ok(SHAPES.has(s), `SHAPES missing ${s}`);
  }
  for (const o of ['right', 'left', 'down', 'up']) assert.ok(ORIENTS.has(o));
  for (const b of ['dashed', 'solid', 'none']) assert.ok(GROUP_BORDERS.has(b));
  for (const f of ['none', 'tint']) assert.ok(GROUP_FILLS.has(f));
  for (const p of ['top', 'bottom', 'top-left', 'top-right', 'bottom-left', 'bottom-right', 'top-outside', 'bottom-outside']) {
    assert.ok(GROUP_LABEL_POS.has(p));
  }
  for (const d of ['up', 'down']) assert.ok(VERTICAL_DIRS.has(d));
  for (const w of ['high', 'low', 'mid', 'data', 'clk', 'x', 'gap', 'ramp']) assert.ok(WAVE_SEG_TYPES.has(w));
  assert.ok(ELEMENT_TYPES.has('wave'));
  assert.ok(LINK_STYLES.has('block'));
  assert.ok(LINK_Z_LAYERS.has('auto') && LINK_Z_LAYERS.has('top'));

  // parseFlowItem
  assert.deepEqual(parseFlowItem('lnk1'), { id: 'lnk1', reverse: false });
  assert.deepEqual(parseFlowItem({ id: 'lnk1' }), { id: 'lnk1', reverse: false });
  assert.deepEqual(parseFlowItem({ id: 'lnk1', reverse: true }), { id: 'lnk1', reverse: true });
  assert.deepEqual(parseFlowItem({ id: 'lnk1', reverse: false }), { id: 'lnk1', reverse: false });
  assert.deepEqual(parseFlowItem(''), { id: null, reverse: false });
  assert.deepEqual(parseFlowItem(null), { id: null, reverse: false });
  assert.deepEqual(parseFlowItem({ reverse: true }), { id: null, reverse: false });
  assert.deepEqual(parseFlowItem(['lnk1']), { id: null, reverse: false });

  // Standalone route-only multi-hop chain (with reversed middle segment and small gap <= tol)
  const r1 = { id: 'r1', route: [[0, 50], [100, 50]] };
  const r2 = { id: 'r2', route: [[200, 50], [104, 50]] }; // reversed, 4 units away from [100, 50]
  const r3 = { id: 'r3', route: [[200, 50], [200, 150]] };
  const geoChain = resolveTokenChain([r1, r2, r3]);
  assert.equal(geoChain.ok, true);
  assert.deepEqual(geoChain.segments.map(s => s.reverse), [false, true, false]);

  // First standalone segment reversed (T-junction branch drawn backwards)
  const rBack = { id: 'rb', route: [[100, 50], [0, 50]] };
  const rNext = { id: 'rn', route: [[100, 50], [200, 50]] };
  const backChain = resolveTokenChain([rBack, rNext]);
  assert.equal(backChain.ok, true);
  assert.deepEqual(backChain.segments.map(s => s.reverse), [true, false]);

  // Gap larger than tol breaks the chain
  const tooTight = resolveTokenChain([r1, r2], null, { tol: 2 });
  assert.equal(tooTight.ok, false);
  assert.equal(tooTight.reason, 'broken_chain');

  // routesById (Map and plain object) bridges links lacking a shared node ID
  const c1 = { id: 'c1', from: 'n1', to: 'n2' };
  const c2 = { id: 'c2', from: 'n3', to: 'n4' };
  const mapRoutes = new Map([
    ['c1', [[0, 0], [80, 0]]],
    ['c2', [[85, 0], [160, 0]]],
  ]);
  const bridgedMap = resolveTokenChain([c1, c2], 'n1', { routesById: mapRoutes, tol: 8 });
  assert.equal(bridgedMap.ok, true);
  assert.equal(bridgedMap.start, 'n1');
  assert.equal(bridgedMap.end, 'n4');
  assert.deepEqual(bridgedMap.segments.map(s => s.reverse), [false, false]);

  const objRoutes = { c1: [[0, 0], [80, 0]], c2: [[160, 0], [82, 0]] };
  const bridgedObj = resolveTokenChain([c1, c2], 'n1', { routesById: objRoutes });
  assert.equal(bridgedObj.ok, true);
  assert.deepEqual(bridgedObj.segments.map(s => s.reverse), [false, true]);
  assert.equal(bridgedObj.end, 'n3');

  // Half-open external stub (to-only) leading into a connected link
  const stubIn = { id: 'stubIn', to: 'mux1.left:0.5', route: [[0, 40], [60, 40]] };
  const outWire = { id: 'outWire', from: 'mux1.right', to: 'dst.left' };
  const stubChain = resolveTokenChain([stubIn, outWire]);
  assert.equal(stubChain.ok, true);
  assert.equal(stubChain.start, null);
  assert.equal(stubChain.end, 'dst');
  assert.deepEqual(stubChain.segments.map(s => s.reverse), [false, false]);

  // Standalone points fallback (no from/to/route)
  const p1 = { id: 'p1', points: [[10, 10], [60, 10]] };
  const p2 = { id: 'p2', points: [[60, 10], [60, 80]] };
  const ptsChain = resolveTokenChain([p1, p2]);
  assert.equal(ptsChain.ok, true);
  assert.deepEqual(ptsChain.segments.map(s => s.reverse), [false, false]);
});

/* ============================================================================
 * 2. src/core/text.mjs
 * ========================================================================== */

test('text: isCJK, plainText, vlen, renderInlineMd, normText, normInv', () => {
  assert.equal(isCJK('中'), true);
  assert.equal(isCJK('A'), false);

  assert.equal(plainText('Hello **世界** `code`'), 'Hello 世界 code');
  // 'Hello ' (6*0.5=3) + '世界' (2*1=2) + ' code' (5*0.5=2.5) = 7.5
  assert.equal(vlen('Hello **世界** `code`'), 7.5);

  assert.equal(
    renderInlineMd('Use **<A & B>** with `x > 1`'),
    'Use <strong>&lt;A &amp; B&gt;</strong> with <code>x &gt; 1</code>'
  );

  // normText joins hyphenated line-wraps and normalizes smart quotes/dashes/soft-hyphen
  assert.equal(normText('“Multi-\n  hop”\u00AD — Link'), '"multi-hop" - link');
  // normInv preserves space after hyphen (does not collapse 'a- b' -> 'a-b')
  assert.equal(normInv('“Multi-  hop” — Link'), '"multi- hop" - link');
});

test('text: dual width estimators (estimateTextWidth vs estimateBoldWidth) & block metrics', () => {
  // Uniform estimator: CJK = size, ASCII = size * 0.58
  approx(estimateTextWidth('AB中', 10), 10 * 0.58 * 2 + 10);

  // Bold glyph-class estimator: W(0.95) + A(0.74) + i(0.40) + a(0.62) + 中(1.06) all * 1.08
  const expectedBold = (0.95 + 0.74 + 0.40 + 0.62 + 1.06) * 10 * 1.08;
  approx(estimateBoldWidth('WAia中', 10), expectedBold);
  assert.notEqual(estimateTextWidth('WWW', 16), estimateBoldWidth('WWW', 16));

  const blk = measureTextBlock('Line1\nLine2', 'sub', 16);
  assert.ok(blk.textW > 0);
  // 2*16 + 1*(16*0.72) + 2*(16*0.22) + 16*0.35
  approx(blk.textH, 32 + 11.52 + 7.04 + 5.6);

  const fl = estimateFreeLabelBox({ text: 'Hello\nWorld', size: 14 }, 16);
  assert.equal(fl.multiLine, true);
  assert.equal(fl.size, 14);
  assert.ok(fl.w > 0 && fl.h > 28);

  const lBox = labelCoordsToBox({ text: 'Note', x: 100, y: 50, anchor: 'start', size: 14 }, 16);
  assert.equal(lBox.x, 100);
  approx(lBox.y, 50 - 14);
  approx(lBox.h, 14 * 1.35);

  const gBox = groupLabelBox({ type: 'group', label: 'TX Path', x: 10, y: 20, w: 200, h: 100, labelPos: 'top-left' }, 16);
  assert.ok(gBox && gBox.x > 10 && gBox.y > 20 && gBox.w > 0 && gBox.h > 0);
  const gBoxMid = groupLabelBox({ type: 'group', label: 'Header', x: 0, y: 0, w: 200, h: 100, labelPos: 'top' }, 16);
  approx(gBoxMid.x + gBoxMid.w / 2, 100);
  assert.equal(groupLabelBox({ type: 'node', label: 'X', x: 0, y: 0, w: 10, h: 10 }, 16), null);

  // Outside group label positions: top-outside & bottom-outside
  const gSize = 16 * 0.95;
  const p = gSize * 0.7;
  const gTopOut = groupLabelBox({ type: 'group', label: 'Above', x: 100, y: 200, w: 300, h: 120, labelPos: 'top-outside' }, 16);
  approx(gTopOut.x + gTopOut.w / 2, 250);
  approx(gTopOut.y + gTopOut.h, 200 - p);
  assert.ok(gTopOut.y + gTopOut.h < 200);

  const gBotOut = groupLabelBox({ type: 'group', label: 'Below', x: 100, y: 200, w: 300, h: 120, labelPos: 'bottom-outside' }, 16);
  approx(gBotOut.x + gBotOut.w / 2, 250);
  approx(gBotOut.y, 320 + p);
  assert.ok(gBotOut.y > 320);
});

test('text: parseRichText, stripRichMarkers, normInvCompact, and sub/sup width metrics', () => {
  assert.deepEqual(parseRichText(''), []);
  assert.deepEqual(parseRichText(null), []);
  assert.deepEqual(parseRichText('TL_Flit x^2'), [{ text: 'TL_Flit x^2', script: null }]);
  assert.deepEqual(parseRichText('T_{HS-TRAIL}'), [
    { text: 'T', script: null },
    { text: 'HS-TRAIL', script: 'sub' },
  ]);
  assert.deepEqual(parseRichText('x^{16} + x^{12} + 1'), [
    { text: 'x', script: null },
    { text: '16', script: 'sup' },
    { text: ' + x', script: null },
    { text: '12', script: 'sup' },
    { text: ' + 1', script: null },
  ]);
  assert.deepEqual(parseRichText('D_{0}^{n}'), [
    { text: 'D', script: null },
    { text: '0', script: 'sub' },
    { text: 'n', script: 'sup' },
  ]);
  // Unmatched, empty, and escaped braces handled safely as literal text
  assert.deepEqual(parseRichText('T_{unclosed'), [{ text: 'T_{unclosed', script: null }]);
  assert.deepEqual(parseRichText('a_{}'), [{ text: 'a_{}', script: null }]);
  assert.deepEqual(parseRichText('a\\_{b} c\\^{d}'), [{ text: 'a_{b} c^{d}', script: null }]);
  assert.deepEqual(parseRichText('a_{b\\}c}'), [
    { text: 'a', script: null },
    { text: 'b}c', script: 'sub' },
  ]);

  assert.equal(stripRichMarkers('x^{16} + x^{12}'), 'x16 + x12');
  assert.equal(stripRichMarkers('T_{HS-PREPARE}'), 'THS-PREPARE');
  assert.equal(stripRichMarkers('plain_id'), 'plain_id');

  // plainText, vlen, renderInlineMd, normText, normInv respect rich markers
  assert.equal(plainText('**x^{16}**'), 'x16');
  assert.equal(vlen('x^{16}'), 1.5);
  assert.equal(renderInlineMd('**x^{16}** & T_{HS}'), '<strong>x<sup>16</sup></strong> &amp; T<sub>HS</sub>');
  assert.equal(normText('T_{HS-TRAIL}'), 'ths-trail');
  assert.equal(normInv('T_{HS-TRAIL}'), 'ths-trail');

  // normInvCompact collapses newlines to empty string for stacked letters and tight slash wraps
  assert.equal(normInvCompact('T\nH'), 'th');
  assert.equal(normInvCompact('T\r\nH'), 'th');
  assert.equal(normInvCompact('Write/\nAtomic'), 'write/atomic');
  assert.equal(normInvCompact('T_{HS}\n-TRAIL'), 'ths-trail');
  assert.equal(normInvCompact('  Multi   Space '), 'multi space');

  // Sub/sup tokens measured at 0.72 * size
  approx(estimateTextWidth('T_{HS}', 10), 10 * 0.58 + 2 * (10 * 0.72 * 0.58));
  assert.ok(estimateTextWidth('T_{HS}', 16) < estimateTextWidth('THS', 16));
  approx(estimateBoldWidth('T_{HS}', 10), (0.74 * 10 + 2 * 0.74 * 7.2) * 1.08);
  assert.ok(estimateBoldWidth('T_{HS}', 16) < estimateBoldWidth('THS', 16));
});

/* ============================================================================
 * 3. src/core/geometry.mjs
 * ========================================================================== */

test('geometry: box ops, overflowOutside, and diamondEdgeOverflow', () => {
  const a = { x: 0, y: 0, w: 100, h: 100 };
  const b = { x: 50, y: 50, w: 100, h: 100 };
  assert.deepEqual(boxCenter(a), [50, 50]);
  assert.equal(boxesOverlap(a, b), true);
  assert.equal(boxesOverlap(a, { x: 101, y: 0, w: 10, h: 10 }, 0), false);
  assert.equal(boxesOverlap(a, { x: 101, y: 0, w: 10, h: 10 }, 2), true);
  assert.deepEqual(boxOverlapDims(a, b), { ox: 50, oy: 50 });
  assert.equal(interArea(a, b), 2500);
  assert.equal(interArea(a, { x: 200, y: 200, w: 10, h: 10 }), 0);
  assert.deepEqual(expandBox(a, 5), { x: -5, y: -5, w: 110, h: 110 });

  assert.equal(overflowOutside({ x: 10, y: 10, w: 80, h: 80 }, a), -10);
  assert.equal(overflowOutside({ x: 10, y: 10, w: 100, h: 80 }, a), 10);

  // Diamond inscribed in 100x100 box has vertices (50,0), (100,50), (50,100), (0,50).
  // A centered 40x40 box fits strictly inside (|20|/50 + |20|/50 = 0.8 < 1).
  assert.ok(diamondEdgeOverflow({ x: 30, y: 30, w: 40, h: 40 }, a) < 0);
  // A centered 80x80 box fits inside the outer square, but its corners (10,10) stick far outside the diamond edge!
  assert.ok(overflowOutside({ x: 10, y: 10, w: 80, h: 80 }, a) < 0);
  assert.ok(diamondEdgeOverflow({ x: 10, y: 10, w: 80, h: 80 }, a) > 10);
});

test('geometry: projectBBox and getSvgBBox with identity and 90-degree rotation CTM', () => {
  const bb = { x: 10, y: 20, width: 40, height: 10 };
  assert.deepEqual(projectBBox(bb, { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }), { x: 10, y: 20, w: 40, h: 10 });

  // 90-deg CCW rotation around origin: (x, y) -> (y, -x) => a=0, b=-1, c=1, d=0, e=0, f=0
  const rot = projectBBox({ x: 0, y: 0, width: 40, height: 10 }, { a: 0, b: -1, c: 1, d: 0, e: 100, f: 200 });
  approx(rot.x, 100);
  approx(rot.y, 160);
  approx(rot.w, 10);
  approx(rot.h, 40);

  // Duck-typed SVG element test (no DOM needed)
  const mockSvgInv = {
    multiply(ctm) { return ctm; },
  };
  const mockEl = {
    getBBox: () => ({ x: 0, y: 0, width: 40, height: 10 }),
    getScreenCTM: () => ({ a: 0, b: -1, c: 1, d: 0, e: 100, f: 200 }),
  };
  const res = getSvgBBox(null, mockSvgInv, mockEl);
  approx(res.w, 10);
  approx(res.h, 40);

  // Zero-size and throwing elements return null
  assert.equal(getSvgBBox(null, null, { getBBox: () => ({ x: 0, y: 0, width: 0, height: 0 }) }), null);
  assert.equal(getSvgBBox(null, null, { getBBox: () => { throw new Error('detached'); } }), null);
});

test('geometry: Liang-Barsky segHitsBox, routeHitsObstacles, pointOnBoxBorder', () => {
  const box = { id: 'b1', x: 50, y: 50, w: 40, h: 40 };

  // Direct hit through center
  assert.equal(segHitsBox(0, 70, 120, 70, box), true);
  // Diagonal segment whose AABB [0..100, 0..100] overlaps box [50..90, 50..90],
  // yet the actual line y = 20 - x / 5 stays far above the box (y <= 20) — exact Liang-Barsky returns false!
  assert.equal(segHitsBox(0, 0, 100, 10, box), false);
  // Diagonal passing strictly below-left corner of box (0,80) -> (40,120) misses [50..90,50..90]
  assert.equal(segHitsBox(0, 80, 80, 160, box), false);
  // Diagonal passing through box (0,0) -> (100,100) hits [50..90,50..90]
  assert.equal(segHitsBox(0, 0, 100, 100, box), true);
  // Margin expansion catches near-miss at x = 48
  assert.equal(segHitsBox(48, 0, 48, 120, box, 0), false);
  assert.equal(segHitsBox(48, 0, 48, 120, box, 3), true);

  assert.equal(routeHitsObstacles([[0, 70], [120, 70]], [box], new Set()), true);
  assert.equal(routeHitsObstacles([[0, 70], [120, 70]], [box], new Set(['b1'])), false);

  assert.equal(pointOnBoxBorder([50, 70], box), true);
  assert.equal(pointOnBoxBorder([92, 70], box, 3.0), true);
  assert.equal(pointOnBoxBorder([70, 70], box, 3.0), false);
});

test('geometry: shapePortPoint, shapeRayPoint, selfLoopPoints across all shapes', () => {
  const box = { x: 0, y: 0, w: 100, h: 40 };

  // box shape unclamped vs clamped
  assert.deepEqual(shapePortPoint(box, 'top', 0, 'box'), [0, 0]);
  assert.deepEqual(shapePortPoint(box, 'top', 0, 'box', { clamp: true }), [8, 0]);
  assert.deepEqual(shapePortPoint(box, 'bottom', 1, 'box', { clamp: true }), [92, 40]);

  // pill shape: left at t=0.5 is at x=0, y=20; at t=0.1 is inset along semicircular cap
  assert.deepEqual(shapePortPoint(box, 'left', 0.5, 'pill'), [0, 20]);
  const pillCorner = shapePortPoint(box, 'left', 0.1, 'pill');
  assert.ok(pillCorner[0] > 0 && pillCorner[0] < 20);
  approx(pillCorner[1], 4);

  // circle/ellipse shape: top at t=0.5 is (50, 0); at t=0.75 (u=0.5) lies on ellipse (x-50)^2/50^2 + (y-20)^2/20^2 = 1
  const cTop = shapePortPoint(box, 'top', 0.75, 'circle');
  approx(((cTop[0] - 50) / 50) ** 2 + ((cTop[1] - 20) / 20) ** 2, 1);

  // diamond shape: right at t=0.5 is (100, 20); at t=0.25 (u=0.5) is (75, 10) on edge |x-50|/50 + |y-20|/20 = 1
  const dRight = shapePortPoint(box, 'right', 0.25, 'diamond');
  approx(dRight[0], 75);
  approx(dRight[1], 10);

  // shapeRayPoint hits boundary for each shape
  const rBox = shapeRayPoint(box, [200, 20], 'box');
  assert.deepEqual(rBox, [100, 20]);
  const rCircle = shapeRayPoint(box, [150, 120], 'circle');
  approx(((rCircle[0] - 50) / 50) ** 2 + ((rCircle[1] - 20) / 20) ** 2, 1);
  const rDiam = shapeRayPoint(box, [150, 120], 'diamond');
  approx(Math.abs(rDiam[0] - 50) / 50 + Math.abs(rDiam[1] - 20) / 20, 1);
  const rPill = shapeRayPoint(box, [150, 80], 'pill');
  assert.ok(rPill[0] <= 100 && rPill[1] <= 40);

  // selfLoopPoints: same side (4 pts), opposite sides (6 pts), adjacent sides (5 pts)
  assert.equal(selfLoopPoints(box, { side: null, at: null }, { side: null, at: null }, 16).length, 4);
  assert.equal(selfLoopPoints(box, { side: 'left', at: 0.5 }, { side: 'right', at: 0.5 }, 16).length, 6);
  assert.equal(selfLoopPoints(box, { side: 'top', at: 0.5 }, { side: 'right', at: 0.5 }, 16).length, 5);
});

test('geometry: new schematic shapes (xor, dot, hexagon, mux, cylinder, brace), waveBox, and segmentHitsSegment', () => {
  const box = { x: 10, y: 20, w: 100, h: 40 };

  // xor and dot share exact circular perimeter with circle
  assert.deepEqual(shapePortPoint(box, 'top', 0.75, 'xor'), shapePortPoint(box, 'top', 0.75, 'circle'));
  assert.deepEqual(shapePortPoint(box, 'right', 0.25, 'dot'), shapePortPoint(box, 'right', 0.25, 'circle'));
  assert.deepEqual(shapeRayPoint(box, [200, 120], 'xor'), shapeRayPoint(box, [200, 120], 'circle'));
  assert.deepEqual(shapeRayPoint(box, [200, 120], 'dot'), shapeRayPoint(box, [200, 120], 'circle'));

  // cylinder and brace use clean bounding-box border ports
  assert.deepEqual(shapePortPoint(box, 'left', 0.25, 'cylinder'), [10, 30]);
  assert.deepEqual(shapePortPoint(box, 'bottom', 0.5, 'brace'), [60, 60]);
  assert.deepEqual(shapeRayPoint(box, [200, 40], 'cylinder'), [110, 40]);

  // hexagon (horizontal default: taper = min(100*0.18, 40*0.45) = 18)
  const hexVerts = hexagonPoints(box);
  assert.equal(hexVerts.length, 6);
  assert.deepEqual(hexVerts[0], [10, 40]);
  assert.deepEqual(hexVerts[1], [28, 20]);
  assert.deepEqual(hexVerts[3], [110, 40]);
  // Ports sit on exact hex perimeter
  assert.deepEqual(shapePortPoint(box, 'left', 0.5, 'hexagon'), [10, 40]);
  assert.deepEqual(shapePortPoint(box, 'left', 0, 'hexagon'), [28, 20]);
  assert.deepEqual(shapePortPoint(box, 'right', 0.5, 'hexagon'), [110, 40]);
  assert.deepEqual(shapePortPoint(box, 'top', 0.5, 'hexagon'), [60, 20]);
  // Top shoulder port at x = 10 + 9 = 19 (midpoint of [10,40] -> [28,20]) must be [19, 30]
  const hexShoulder = shapePortPoint(box, 'top', 0.09, 'hexagon');
  approx(hexShoulder[0], 19);
  approx(hexShoulder[1], 30);
  // Ray to right tip and diagonal shoulder
  const hexRayR = shapeRayPoint(box, [200, 40], 'hexagon');
  approx(hexRayR[0], 110);
  approx(hexRayR[1], 40);
  // Vertical hexagon (orient: 'down')
  const vBox = { x: 0, y: 0, w: 40, h: 100 };
  assert.deepEqual(shapePortPoint(vBox, 'top', 0.5, 'hexagon', { orient: 'down' }), [20, 0]);
  assert.deepEqual(shapePortPoint(vBox, 'top', 0, 'hexagon', { orient: 'down' }), [0, 18]);

  // mux trapezoid across all 4 orientations (narrow edge = 0.55 * span, inset = 0.225 * span)
  const mBox = { x: 0, y: 0, w: 60, h: 100 };
  const mRight = muxPoints(mBox, { orient: 'right' });
  approx(mRight[2][1] - mRight[1][1], 55); // narrow right edge = 0.55 * 100
  approx(mRight[3][1] - mRight[0][1], 100); // wide left edge = 100
  assert.deepEqual(shapePortPoint(mBox, 'left', 0.2, 'mux', { orient: 'right' }), [0, 20]);
  const mrOut0 = shapePortPoint(mBox, 'right', 0, 'mux', { orient: 'right' });
  const mrOut1 = shapePortPoint(mBox, 'right', 1, 'mux', { orient: 'right' });
  approx(mrOut0[0], 60);
  approx(mrOut0[1], 22.5);
  approx(mrOut1[1], 77.5);
  // Sloped top select port at t=0.5 sits at (30, 11.25)
  const mrTop = shapePortPoint(mBox, 'top', 0.5, 'mux', { orient: 'right' });
  approx(mrTop[0], 30);
  approx(mrTop[1], 11.25);
  // Ray straight up from center (30, 50) hits sloped top edge at (30, 11.25)!
  const mrRayUp = shapeRayPoint(mBox, [30, -50], 'mux', { orient: 'right' });
  approx(mrRayUp[0], 30);
  approx(mrRayUp[1], 11.25);

  // orient: 'left', 'down', 'up'
  approx(shapePortPoint(mBox, 'left', 0, 'mux', { orient: 'left' })[1], 22.5);
  approx(shapePortPoint(mBox, 'right', 0, 'mux', { orient: 'left' })[1], 0);
  const mDownBox = { x: 0, y: 0, w: 100, h: 60 };
  approx(shapePortPoint(mDownBox, 'bottom', 0, 'mux', { orient: 'down' })[0], 22.5);
  approx(shapePortPoint(mDownBox, 'bottom', 1, 'mux', { orient: 'down' })[0], 77.5);
  approx(shapePortPoint(mDownBox, 'top', 0, 'mux', { orient: 'up' })[0], 22.5);
  approx(shapePortPoint(mDownBox, 'top', 1, 'mux', { orient: 'up' })[0], 77.5);

  // Waveform track/label/union boxes
  const wave = {
    id: 'w1',
    type: 'wave',
    x: 120,
    y: 40,
    label: 'D_{P}/D_{N}',
    segments: [
      { type: 'high', w: 60 },
      { type: 'ramp', w: 20, from: 1, to: 0 },
      { type: 'data', w: 120, label: 'HS-DATA' },
    ],
  };
  const wt = waveTrackBox(wave, 16);
  assert.deepEqual(wt, { x: 120, y: 40, w: 200, h: 35.2 });
  const wl = waveLabelBox(wave, 16);
  assert.ok(wl && wl.w > 0 && wl.h > 0);
  approx(wl.x + wl.w, 110); // right edge sits 10px left of track.x = 120
  approx(wl.y + wl.h / 2, 40 + 35.2 / 2); // vertically centered on track
  const wb = waveBox(wave, 16);
  approx(wb.x, wl.x);
  approx(wb.x + wb.w, 320); // 120 + 200
  // Wave without label -> waveBox equals waveTrackBox
  const waveNoLbl = { id: 'w2', type: 'wave', x: 50, y: 10, h: 40, segments: [{ type: 'clk', w: 100, cycles: 4 }] };
  assert.equal(waveLabelBox(waveNoLbl, 16), null);
  assert.deepEqual(waveBox(waveNoLbl, 16), { x: 50, y: 10, w: 100, h: 40 });

  // segmentHitsSegment
  assert.equal(segmentHitsSegment([0, 0], [10, 10], [0, 10], [10, 0]), true); // X crossing
  assert.equal(segmentHitsSegment([0, 0], [10, 0], [5, 0], [5, 10]), true); // T junction
  assert.equal(segmentHitsSegment([0, 0], [10, 0], [5, 0], [15, 0]), true); // collinear overlap
  assert.equal(segmentHitsSegment([0, 0], [10, 0], [12, 0], [20, 0]), false); // collinear disjoint
  assert.equal(segmentHitsSegment([0, 0], [10, 0], [0, 5], [10, 5]), false); // parallel disjoint
  assert.equal(segmentHitsSegment([0, 0], [4, 4], [5, 0], [0, 10]), true); // oblique crossing at (10/3, 10/3)
  assert.equal(segmentHitsSegment([0, 0], [2, 2], [5, 0], [0, 10]), false); // non-touching oblique (lines meet outside seg)
});

test('geometry: splines, pathD, trimPathD, dedupePoints, polyline metrics', () => {
  const pts = [[0, 0], [50, 40], [100, 0]];
  const segs = curveBeziers(pts);
  assert.equal(segs.length, 2);
  assert.deepEqual(segs[0].p0, [0, 0]);
  assert.deepEqual(segs[1].p3, [100, 0]);

  // sampleCurvePts with explicit perSeg
  assert.equal(sampleCurvePts(pts, 10).length, 1 + 2 * 10);
  assert.equal(sampleCurvePts(pts, 14).length, 1 + 2 * 14);
  assert.equal(sampleCurvePts([[0, 0], [10, 0]], 10).length, 2);

  assert.equal(pathD([[0, 0], [10, 20]], false), 'M0 0 L10 20');
  assert.ok(pathD(pts, true).startsWith('M0 0 C'));

  // trimPathD trims both polyline and spline endpoints
  const trimPoly = trimPathD([[0, 0], [100, 0]], false, 10, 15);
  assert.equal(trimPoly, 'M10 0 L85 0');
  const trimCurve = trimPathD(pts, true, 10, 10);
  assert.ok(trimCurve.startsWith('M') && trimCurve.includes(' C') && !trimCurve.startsWith('M0 0 '));

  const off = offsetPts([[0, 0], [100, 0]], 5);
  approx(off[0][1], 5);
  approx(off[1][1], 5);

  // dedupePoints modes
  assert.deepEqual(dedupePoints([[0, 0], [0.01, 0], [10, 0]]), [[0, 0], [10, 0]]);
  assert.deepEqual(dedupePoints([[0, 0], [0, 0]]), [[0, 0], [0, 0]]); // preserves >= 2 when round=false
  assert.deepEqual(dedupePoints([[0.04, 0.04], [0.1, 0.1], [10.26, 20.44]], { minDist: 0.25, round: true }), [[0, 0], [10.3, 20.4]]);

  // Polyline metrics
  const lRoute = [[0, 0], [100, 0], [100, 100]];
  approx(polylineLength(lRoute), 200);
  const mid = polylinePointAndNormal(lRoute, 0.5);
  approx(mid.x, 100);
  approx(mid.y, 0);
  const arc = pointAtArcDist(lRoute, 150);
  approx(arc.x, 100);
  approx(arc.y, 50);
  assert.equal(arc.segIdx, 1);

  approx(distPointToSegment(50, 10, [0, 0], [100, 0]), 10);
  approx(distPointToPolyline([110, 50], lRoute), 10);
});

/* ============================================================================
 * 4. src/core/validate.mjs
 * ========================================================================== */

test('validate: validateDiagramRuntime accepts valid graphs and catches structural errors', () => {
  const valid = {
    canvas: { w: 800, h: 600 },
    elements: [
      { id: 'n1', type: 'node', label: 'A', x: 10, y: 10, w: 80, h: 40 },
      { id: 'n2', type: 'node', label: 'B', x: 200, y: 10, w: 80, h: 40 },
      { id: 'g1', type: 'group', contains: ['n1', 'n2'] },
      { id: 'e1', type: 'link', from: 'n1.right:0.5', to: 'n2.left:0.5' },
      { id: 'guide1', type: 'link', style: 'guide', route: [[0, 100], [300, 100]] },
    ],
    scenes: [
      {
        id: 'main',
        steps: [
          { title: 'Overview', say: 'All nodes' },
          { title: 'Flow', say: 'A to B', focus: ['n1', 'e1'], flow: ['e1'], tokens: [{ via: ['e1'], from: 'n1' }], notes: [{ at: 'n2', text: 'RX' }] },
        ],
      },
    ],
  };
  assert.deepEqual(validateDiagramRuntime(valid), []);

  assert.deepEqual(validateDiagramRuntime(null), ['数据不是对象']);
  assert.deepEqual(validateDiagramRuntime([]), ['数据不是对象']);
  assert.ok(validateDiagramRuntime({ canvas: { w: -1, h: 100 }, elements: [], scenes: [{ steps: [] }] }).some(e => e.includes('canvas.w / canvas.h')));
  assert.ok(validateDiagramRuntime({ elements: 'bad', scenes: [] }).some(e => e.includes('elements 必须是数组')));

  const bad = {
    elements: [
      { type: 'node' },
      { id: 'n1', type: 'node' },
      { id: 'n1', type: 'node' },
      { id: 'g1', type: 'group', contains: ['ghost'] },
      { id: 'e1', type: 'link', from: 'n1', to: 'missing.left' },
    ],
    scenes: [
      {
        steps: [
          { focus: ['unknownId'], flow: ['n1'] },
        ],
      },
    ],
  };
  const errs = validateDiagramRuntime(bad);
  assert.ok(errs.some(e => e.includes('缺少 id')));
  assert.ok(errs.some(e => e.includes('重复 id: n1')));
  assert.ok(errs.some(e => e.includes('link e1.to')));
  assert.ok(errs.some(e => e.includes('group g1.contains')));
  assert.ok(errs.some(e => e.includes('不存在的 id: unknownId')));
  assert.ok(errs.some(e => e.includes('flow 只能是 link: n1')));

  // Every real example diagram must pass runtime validation
  for (const name of ['ualink-fig-1-2', 'ualink-fig-1-3-stack', 'ualink-dl-fsm', 'ualink-flit-flow', 'ualink-chiplet-credits']) {
    const d = loadDiagram(path.join(ROOT, 'examples', name, 'diagram.json'));
    assert.deepEqual(validateDiagramRuntime(d), [], `expected ${name} to pass validateDiagramRuntime`);
  }
});

test('validate: supports wave elements, flow objects { id, reverse }, standalone route tokens, and schema alignment', () => {
  const validExt = {
    elements: [
      { id: 'w1', type: 'wave', x: 80, y: 20, h: 36, label: 'CLK', segments: [{ type: 'clk', w: 120, cycles: 4 }, { type: 'high', w: 40 }] },
      { id: 'r1', type: 'link', route: [[0, 100], [100, 100]] },
      { id: 'r2', type: 'link', route: [[100, 100], [200, 100]] },
    ],
    scenes: [
      {
        id: 'main',
        steps: [
          {
            title: 'Timing',
            say: 'Wave & route tokens',
            focus: ['w1', 'r1', 'r2'],
            flow: ['r1', { id: 'r2', reverse: true }],
            tokens: [{ via: ['r1', 'r2'], text: 'HS' }],
          },
        ],
      },
    ],
  };
  assert.deepEqual(validateDiagramRuntime(validExt), []);

  const badExt = {
    elements: [
      { id: 'wBadCoord', type: 'wave', segments: [{ type: 'high', w: 50 }] },
      { id: 'wBadSeg', type: 'wave', x: 0, y: 0, h: -5, segments: [{ type: 'bogus', w: 0 }] },
      { id: 'wEmpty', type: 'wave', x: 0, y: 0, segments: [] },
      { id: 'n1', type: 'node', x: 0, y: 0, w: 50, h: 30 },
    ],
    scenes: [
      {
        steps: [
          {
            flow: [{ id: 'n1', reverse: true }, { reverse: true }, { id: 'missingLink' }],
            tokens: [{ via: ['n1'] }],
          },
        ],
      },
    ],
  };
  const errs = validateDiagramRuntime(badExt);
  assert.ok(errs.some(e => e.includes('wave wBadCoord 需要数字坐标')));
  assert.ok(errs.some(e => e.includes('wave wBadSeg.h')));
  assert.ok(errs.some(e => e.includes('wave wBadSeg.segments[0].w')));
  assert.ok(errs.some(e => e.includes('wave wBadSeg.segments[0].type')));
  assert.ok(errs.some(e => e.includes('wave wEmpty.segments')));
  assert.ok(errs.some(e => e.includes('flow 只能是 link: n1')));
  assert.ok(errs.some(e => e.includes('flow 包含无效条目')));
  assert.ok(errs.some(e => e.includes('不存在的 id: missingLink')));
  assert.ok(errs.some(e => e.includes('tokens.via 只能是 link: n1')));

  // Verify schema/diagram.schema.json parses cleanly and enumerates every new primitive
  const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'schema', 'diagram.schema.json'), 'utf8'));
  const elProps = schema.$defs.element.properties;
  assert.ok(elProps.type.enum.includes('wave'));
  for (const s of ['mux', 'cylinder', 'hexagon', 'xor', 'dot', 'brace']) {
    assert.ok(elProps.shape.enum.includes(s));
  }
  for (const k of ['dashed', 'sharp', 'double', 'stack', 'verticalDir', 'orient', 'border', 'fill', 'z', 'labelRotate', 'labelBg', 'segments']) {
    assert.ok(Object.hasOwn(elProps, k), `schema missing element.${k}`);
  }
  assert.ok(elProps.style.enum.includes('block'));
  assert.ok(elProps.labelPos.oneOf[0].enum.includes('top-outside'));
  assert.ok(elProps.labelPos.oneOf[0].enum.includes('bottom-outside'));
  assert.equal(schema.$defs.step.properties.flow.$ref, '#/$defs/flowList');
});

/* ============================================================================
 * 5. src/adapters/esm-bundle.mjs
 * ========================================================================== */

function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dg-bundle-test-'));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('esm-bundle: bundles multi-module fixture with comments, nested templates, regexes, aliases, CRLF -> LF', () => {
  withTempDir(dir => {
    // Module A with CRLF, comments containing fake imports, regex containing quotes & backticks,
    // and nested template literals containing fake import/export strings.
    fs.writeFileSync(
      path.join(dir, 'util.mjs'),
      [
        '// import fs from "node:fs";',
        '/* export default 999; import("evil"); */',
        'export const CSS = `',
        '  /* import "elkjs"; export * from "./nope.mjs"; */',
        '  .box { content: "${`nested ${"export default x"} import("nope")` }"; }',
        '`;',
        "export const RE = /['\"`\\/]import/g;",
        'const hidden = 40;',
        'export function add(a, b) { return a + b; }',
        'export { hidden as baseValue };',
        'export class Counter {',
        '  constructor(n) { this.n = n; }',
        '  inc() { return ++this.n; }',
        '}',
      ].join('\r\n'),
      'utf8'
    );

    fs.writeFileSync(
      path.join(dir, 'side.mjs'),
      'globalThis.__sideRan = (globalThis.__sideRan || 0) + 1;\r\n',
      'utf8'
    );

    fs.writeFileSync(
      path.join(dir, 'entry.mjs'),
      [
        "import './side.mjs';",
        'import {',
        '  CSS,',
        '  RE,',
        '  add as sum,',
        '  baseValue,',
        '  Counter,',
        "} from './util.mjs';",
        '',
        'export const answer = sum(baseValue, 2);',
        'export const cssText = CSS;',
        'export const reMatch = RE.test("`import");',
        'export const count = new Counter(5).inc();',
      ].join('\r\n'),
      'utf8'
    );

    const code = bundleEsm(path.join(dir, 'entry.mjs'), {
      banner: '/*! test-banner */',
      globalName: 'TestBundle',
      iife: true,
    });

    // LF-only verification
    assert.equal(code.includes('\r'), false, 'bundled output must use LF line endings only');
    assert.ok(code.startsWith('/*! test-banner */\n(function () {\n'));
    // Topological order: util.mjs and side.mjs appear before entry.mjs
    assert.ok(code.indexOf('__mods["util.mjs"]') < code.indexOf('__mods["entry.mjs"]'));
    assert.ok(code.indexOf('__mods["side.mjs"]') < code.indexOf('__mods["entry.mjs"]'));

    const sandbox = {};
    sandbox.globalThis = sandbox;
    vm.runInNewContext(code, sandbox);

    assert.equal(sandbox.__sideRan, 1);
    assert.equal(sandbox.TestBundle.answer, 42);
    assert.equal(sandbox.TestBundle.reMatch, true);
    assert.equal(sandbox.TestBundle.count, 6);
    assert.ok(sandbox.TestBundle.cssText.includes('nested export default x import("nope")'));
  });
});

test('esm-bundle: enforces fail-fast guardrails on forbidden imports and exports', () => {
  const cases = [
    ['node:fs import', "import fs from 'node:fs';\nexport const x = fs;\n", /node:fs/],
    ['named node:path import', "import { join } from 'node:path';\nexport const x = join;\n", /node:path/],
    ['bare elkjs package import', "import ELK from 'elkjs';\nexport const x = ELK;\n", /elkjs/],
    ['named bare package import', "import { foo } from 'some-pkg';\nexport const x = foo;\n", /some-pkg/],
    ['export default', 'export default function foo() {}\n', /export default/],
    ['export star', "export * from './a.mjs';\n", /export \*/],
    ['dynamic import()', "export async function load() { return import('./a.mjs'); }\n", /Dynamic import/],
    ['destructuring object export', 'const obj = { a: 1 };\nexport const { a } = obj;\n', /destructuring export/],
    ['destructuring array export', 'const list = [1];\nexport const [first] = list;\n', /destructuring export/],
  ];

  for (const [label, source, pattern] of cases) {
    withTempDir(dir => {
      fs.writeFileSync(path.join(dir, 'a.mjs'), 'export const z = 1;\n', 'utf8');
      const entry = path.join(dir, 'bad.mjs');
      fs.writeFileSync(entry, source, 'utf8');
      assert.throws(() => bundleEsm(entry), pattern, `expected ${label} to throw matching ${pattern}`);
    });
  }
});

test('esm-bundle: bundles real src/core/* graph cleanly into pure sandbox with zero DOM/Node globals', () => {
  withTempDir(dir => {
    const coreCopyDir = path.join(dir, 'core');
    fs.mkdirSync(coreCopyDir, { recursive: true });
    const srcCoreDir = path.join(ROOT, 'src', 'core');
    for (const file of fs.readdirSync(srcCoreDir).filter(f => f.endsWith('.mjs'))) {
      fs.copyFileSync(path.join(srcCoreDir, file), path.join(coreCopyDir, file));
    }
    const entry = path.join(dir, 'core-entry.mjs');
    fs.writeFileSync(
      entry,
      [
        "import { parseEndpoint, parseFlowItem, getLayoutMode } from './core/model.mjs';",
        "import { vlen, parseRichText, stripRichMarkers, normInvCompact, estimateBoldWidth, renderInlineMd } from './core/text.mjs';",
        "import { shapePortPoint, pathD, waveBox, segmentHitsSegment, muxPoints, hexagonPoints } from './core/geometry.mjs';",
        "import { validateDiagramRuntime } from './core/validate.mjs';",
        'export { parseEndpoint, parseFlowItem, getLayoutMode, vlen, parseRichText, stripRichMarkers, normInvCompact, estimateBoldWidth, renderInlineMd, shapePortPoint, pathD, waveBox, segmentHitsSegment, muxPoints, hexagonPoints, validateDiagramRuntime };',
      ].join('\n'),
      'utf8'
    );

    const code = bundleEsm(entry, { globalName: 'DgCore', iife: true });
    assert.equal(code.includes('\r'), false);
    const sandbox = {};
    sandbox.globalThis = sandbox;
    vm.runInNewContext(code, sandbox);

    assert.deepEqual({ ...sandbox.DgCore.parseEndpoint('n1.top:0.5') }, { id: 'n1', side: 'top', at: 0.5 });
    assert.deepEqual({ ...sandbox.DgCore.parseFlowItem({ id: 'e1', reverse: true }) }, { id: 'e1', reverse: true });
    assert.equal(sandbox.DgCore.getLayoutMode({ layout: 'faithful' }), 'faithful');
    assert.equal(sandbox.DgCore.vlen('**中文**AB'), 3);
    assert.equal(sandbox.DgCore.stripRichMarkers('x^{16}'), 'x16');
    assert.equal(sandbox.DgCore.normInvCompact('T\nH'), 'th');
    assert.ok(sandbox.DgCore.estimateBoldWidth('UALink', 16) > 50);
    assert.equal(sandbox.DgCore.renderInlineMd('`x`'), '<code>x</code>');
    assert.deepEqual([...sandbox.DgCore.shapePortPoint({ x: 0, y: 0, w: 100, h: 40 }, 'right', 0.5, 'box')], [100, 20]);
    assert.equal(sandbox.DgCore.muxPoints({ x: 0, y: 0, w: 60, h: 100 }).length, 4);
    assert.equal(sandbox.DgCore.hexagonPoints({ x: 0, y: 0, w: 100, h: 40 }).length, 6);
    assert.equal(sandbox.DgCore.segmentHitsSegment([0, 0], [10, 10], [0, 10], [10, 0]), true);
    assert.equal(sandbox.DgCore.waveBox({ x: 10, y: 20, h: 30, segments: [{ type: 'high', w: 50 }] }).w, 50);
    assert.equal(sandbox.DgCore.pathD([[0, 0], [10, 10]], false), 'M0 0 L10 10');
    assert.deepEqual([...sandbox.DgCore.validateDiagramRuntime(null)], ['数据不是对象']);
  });
});

/* ============================================================================
 * 6. Adapters: cli.mjs, fs-loader.mjs, tools/bundle-player.mjs
 * ========================================================================== */

test('adapters: parseCliArgs, fs-loader, and runBundlePlayer write/--check', () => {
  const parsed = parseCliArgs(
    ['diagram.json', '--loose', '--themes=paper,midnight', '-o', 'out.html', '--', '-literal'],
    { flags: ['--loose', '--force'], options: ['--themes', '-o'] }
  );
  assert.deepEqual(parsed.positional, ['diagram.json', '-literal']);
  assert.equal(parsed.flags['--loose'], true);
  assert.equal(parsed.flags['--force'], false);
  assert.equal(parsed.options['--themes'], 'paper,midnight');
  assert.equal(parsed.options['-o'], 'out.html');

  const themes = listThemes();
  assert.ok(themes.includes('paper') && themes.includes('midnight'));

  const figFile = path.join(ROOT, 'examples', 'ualink-fig-1-2', 'diagram.json');
  const fig = loadDiagram(figFile);
  const srcRes = resolveSourceText(figFile, null, fig);
  assert.equal(srcRes.missing, false);
  assert.ok(srcRes.text && srcRes.text.length > 0);
  const imgRes = inlineOriginalImage(figFile, fig.original);
  assert.equal(imgRes.found, true);
  assert.ok(imgRes.dataUri.startsWith('data:image/png;base64,'));

  withTempDir(dir => {
    const entry = path.join(dir, 'entry.mjs');
    const out = path.join(dir, 'player.js');
    fs.writeFileSync(entry, 'export const version = 1;\n', 'utf8');

    assert.equal(runBundlePlayer({ entryPath: entry, outPath: out, check: true }).ok, false);
    const written = runBundlePlayer({ entryPath: entry, outPath: out, check: false });
    assert.equal(written.ok, true);
    assert.equal(runBundlePlayer({ entryPath: entry, outPath: out, check: true }).ok, true);

    fs.appendFileSync(out, '// stale\n', 'utf8');
    const stale = runBundlePlayer({ entryPath: entry, outPath: out, check: true });
    assert.equal(stale.ok, false);
    assert.equal(stale.reason, 'out-of-date');
  });
});

/* ============================================================================
 * 7. Route 3 composition (composeDiagram, loadDiagram base) & P0 validation/schema
 * ========================================================================== */

test('route3: composeDiagram, toStaticPreviewDiagram, and fs-loader base resolution with path rebasing', () => {
  assert.ok(TOKEN_TONES.has('accent') && TOKEN_TONES.has('ok') && TOKEN_TONES.has('danger') && TOKEN_TONES.has('kind'));
  assert.equal(TOKEN_TONES.has('warn'), false);
  assert.ok(SCENE_TRAILS.has('off') && SCENE_TRAILS.has('auto'));

  const staticObj = {
    version: 1,
    id: 'base-fig',
    title: 'Base Figure',
    layout: 'faithful',
    kinds: { tx: { slot: 1, name: 'TX' } },
    glossary: { TX: 'Transmit' },
    elements: [
      { id: 'n1', type: 'node', kind: 'tx', label: 'A', x: 10, y: 10, w: 60, h: 40 },
      { id: 'n2', type: 'node', kind: 'tx', label: 'B', x: 140, y: 10, w: 60, h: 40 },
      { id: 'e1', type: 'link', kind: 'tx', from: 'n1.right', to: 'n2.left' },
    ],
  };
  const storyObj = {
    base: './static.json',
    id: 'story-a',
    summary: 'Story A summary.',
    kinds: { aux: { slot: 2, name: 'Aux' } },
    glossary: { Aux: 'Overlay note' },
    overlayElements: [
      { id: 'ov1', type: 'label', text: 'Extra', attach: 'n1', side: 'top', hidden: true },
    ],
    scenes: [
      { id: 'main', trail: 'auto', steps: [{ title: 'Init', say: 'Hi' }] },
    ],
  };

  const composed = composeDiagram(staticObj, storyObj);
  assert.equal(composed.id, 'story-a');
  assert.equal(composed.title, 'Base Figure');
  assert.equal(composed.summary, 'Story A summary.');
  assert.equal(composed.base, undefined);
  assert.equal(composed.overlayElements, undefined);
  assert.deepEqual(Object.keys(composed.kinds).sort(), ['aux', 'tx']);
  assert.deepEqual(composed.glossary, { TX: 'Transmit', Aux: 'Overlay note' });
  assert.equal(composed.elements.length, 4);
  assert.equal(composed.elements[3].id, 'ov1');
  // Inputs not mutated
  assert.equal(staticObj.elements.length, 3);
  assert.equal(storyObj.base, './static.json');

  // toStaticPreviewDiagram wraps missing scenes cleanly
  const wrapped = toStaticPreviewDiagram(staticObj);
  assert.equal(wrapped.scenes.length, 1);
  assert.equal(wrapped.scenes[0].id, 'static');
  assert.equal(wrapped.scenes[0].steps.length, 1);
  assert.equal(staticObj.scenes, undefined);

  // fs-loader resolves cross-directory base + rebases original & sourceText + guards cycles
  withTempDir(dir => {
    const storiesDir = path.join(dir, 'stories');
    fs.mkdirSync(storiesDir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'orig.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64'));
    fs.writeFileSync(path.join(dir, 'source.txt'), 'Spec ground truth text.', 'utf8');
    fs.writeFileSync(
      path.join(dir, 'static.json'),
      JSON.stringify({ ...staticObj, original: 'orig.png', sourceText: 'source.txt' }),
      'utf8'
    );
    const storyPath = path.join(storiesDir, 'story-a.json');
    fs.writeFileSync(storyPath, JSON.stringify({ ...storyObj, base: '../static.json' }), 'utf8');

    const raw = loadRawDiagram(storyPath);
    assert.equal(raw.base, '../static.json');

    const loaded = loadDiagram(storyPath);
    assert.equal(loaded.base, undefined);
    assert.equal(loaded.elements.length, 4);
    assert.equal(loaded.original, '../orig.png');
    assert.equal(loaded.sourceText, '../source.txt');
    const src = resolveSourceText(storyPath, null, loaded);
    assert.equal(src.missing, false);
    assert.equal(src.text, 'Spec ground truth text.');
    const img = inlineOriginalImage(storyPath, loaded.original);
    assert.equal(img.found, true);

    // Cycle detection
    const cycA = path.join(dir, 'a.json');
    const cycB = path.join(dir, 'b.json');
    fs.writeFileSync(cycA, JSON.stringify({ base: './b.json' }));
    fs.writeFileSync(cycB, JSON.stringify({ base: './a.json' }));
    assert.throws(() => loadDiagram(cycA), /circular base diagram reference/i);

    // Missing base
    const miss = path.join(dir, 'miss.json');
    fs.writeFileSync(miss, JSON.stringify({ base: './nope.json' }));
    assert.throws(() => loadDiagram(miss), /base diagram not found/i);
  });
});

test('validate & schema: staticOnly mode and P0 fields (trail, visited, token tone/after/once/repeat)', () => {
  const staticOnlyDiag = {
    elements: [
      { id: 'n1', type: 'node', x: 0, y: 0, w: 60, h: 40 },
      { id: 'n2', type: 'node', x: 120, y: 0, w: 60, h: 40 },
      { id: 'e1', type: 'link', from: 'n1', to: 'n2' },
    ],
  };
  assert.ok(validateDiagramRuntime(staticOnlyDiag).some(e => e.includes('scenes 至少要有一个')));
  assert.deepEqual(validateDiagramRuntime(staticOnlyDiag, { staticOnly: true }), []);

  const validP0 = {
    ...staticOnlyDiag,
    scenes: [
      {
        id: 'main',
        trail: 'auto',
        steps: [
          {
            focus: ['n1'],
            visited: ['n2'],
            tokens: [
              { via: ['e1'], tone: 'ok', once: true },
              { via: ['e1'], tone: 'danger', after: 0, repeat: 2 },
              { via: ['e1'], tone: 'kind', after: 1 },
            ],
          },
        ],
      },
    ],
  };
  assert.deepEqual(validateDiagramRuntime(validP0), []);

  const badP0 = {
    ...staticOnlyDiag,
    scenes: [
      {
        id: 'main',
        trail: 'always',
        steps: [
          {
            visited: ['ghost'],
            tokens: [
              { via: ['e1'], tone: 'warn', once: 'yes', repeat: 0, after: 1 },
              { via: ['e1'], after: 0 },
              { via: ['e1'], after: 2 },
            ],
          },
        ],
      },
    ],
  };
  const errs = validateDiagramRuntime(badP0);
  assert.ok(errs.some(e => e.includes('trail 无效')));
  assert.ok(errs.some(e => e.includes('不存在的 id: ghost')));
  assert.ok(errs.some(e => e.includes('tone 无效: warn')));
  assert.ok(errs.some(e => e.includes('once 必须是布尔值')));
  assert.ok(errs.some(e => e.includes('repeat 必须是正整数')));
  assert.ok(errs.some(e => e.includes('after 索引无效: 2')));
  assert.ok(errs.some(e => e.includes('循环 after 依赖')));

  // Schema alignment
  const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'schema', 'diagram.schema.json'), 'utf8'));
  assert.ok(Object.hasOwn(schema.properties, 'base'));
  assert.ok(Object.hasOwn(schema.properties, 'overlayElements'));
  assert.deepEqual(schema.properties.scenes.items.properties.trail.enum, ['off', 'auto']);
  assert.ok(Object.hasOwn(schema.$defs.step.properties, 'visited'));
  const tokProps = schema.$defs.step.properties.tokens.items.properties;
  assert.deepEqual(tokProps.tone.enum, ['accent', 'ok', 'danger', 'kind']);
  assert.ok(Object.hasOwn(tokProps, 'after'));
  assert.ok(Object.hasOwn(tokProps, 'once'));
  assert.ok(Object.hasOwn(tokProps, 'repeat'));

  // P1 overlays: regions & badges constants, runtime validation, and schema alignment
  assert.ok(BADGE_CORNERS.has('tl') && BADGE_CORNERS.has('tr') && BADGE_CORNERS.has('bl') && BADGE_CORNERS.has('br'));
  assert.deepEqual(OVERLAY_BUDGET, { regions: 3, badges: 6, badgeText: 2 });

  const validP1 = {
    ...staticOnlyDiag,
    scenes: [
      {
        id: 'main',
        steps: [
          {
            focus: ['n1'],
            regions: [{ of: ['n1', 'n2'], tone: 'ok', pad: 10, dashed: true }],
            badges: [{ at: 'n1', text: '1', corner: 'tl', tone: 'accent' }, { at: 'n2', corner: 'br', tone: 'kind' }],
          },
        ],
      },
    ],
  };
  assert.deepEqual(validateDiagramRuntime(validP1), []);

  const badP1 = {
    ...staticOnlyDiag,
    scenes: [
      {
        id: 'main',
        steps: [
          {
            regions: [{ of: [] }, { of: ['ghostReg'], tone: 'warn', pad: -2, dashed: 'yes' }],
            badges: [{}, { at: 'ghostBadge', corner: 'top', tone: 'warn' }],
          },
        ],
      },
    ],
  };
  const errsP1 = validateDiagramRuntime(badP1);
  assert.ok(errsP1.some(e => e.includes('regions[0].of 不能为空')));
  assert.ok(errsP1.some(e => e.includes('regions[1].tone 无效')));
  assert.ok(errsP1.some(e => e.includes('regions[1].pad')));
  assert.ok(errsP1.some(e => e.includes('regions[1].dashed')));
  assert.ok(errsP1.some(e => e.includes('不存在的 id: ghostReg')));
  assert.ok(errsP1.some(e => e.includes('badges[0].at 不能为空')));
  assert.ok(errsP1.some(e => e.includes('badges[1].corner 无效')));
  assert.ok(errsP1.some(e => e.includes('badges[1].tone 无效')));
  assert.ok(errsP1.some(e => e.includes('不存在的 id: ghostBadge')));

  assert.ok(Object.hasOwn(schema.$defs.step.properties, 'regions'));
  assert.ok(Object.hasOwn(schema.$defs.step.properties, 'badges'));
  assert.deepEqual(schema.$defs.step.properties.badges.items.properties.corner.enum, ['tl', 'tr', 'bl', 'br']);

  // P2 trace validation & schema alignment
  const validP2 = {
    ...staticOnlyDiag,
    scenes: [{ id: 'main', steps: [{ trace: ['e1', { id: 'e1', reverse: true }] }] }],
  };
  assert.deepEqual(validateDiagramRuntime(validP2), []);
  const badP2 = {
    ...staticOnlyDiag,
    scenes: [{ id: 'main', steps: [{ trace: ['n1', { reverse: true }, 'missingLink'] }] }],
  };
  const errsP2 = validateDiagramRuntime(badP2);
  assert.ok(errsP2.some(e => e.includes('trace 只能是 link: n1')));
  assert.ok(errsP2.some(e => e.includes('trace 包含无效条目')));
  assert.ok(errsP2.some(e => e.includes('不存在的 id: missingLink')));
  assert.equal(schema.$defs.step.properties.trace.$ref, '#/$defs/flowList');

  // v3.7 core helpers: grid/sequence layout modes, translateSvgPath, parseSvgPathPolylines, group.contour & auto-wave validation
  assert.equal(getLayoutMode({ layout: 'grid' }), 'grid');
  assert.equal(getLayoutMode({ layout: { engine: 'sequence' } }), 'sequence');
  assert.equal(needsLayout({ layout: 'grid' }), true);
  assert.equal(needsLayout({ layout: { engine: 'sequence' } }), true);

  const rawPath = 'M10 20 L50 20 A6 6 0 0 1 56 26 L56 60 Z';
  const shiftedPath = translateSvgPath(rawPath, 5, -10);
  assert.equal(shiftedPath, 'M15 10 L55 10 A6 6 0 0 1 61 16 L61 50 Z');

  const parsedPolys = parseSvgPathPolylines(shiftedPath, 4);
  assert.equal(parsedPolys.length, 1);
  assert.ok(parsedPolys[0].length >= 6);
  assert.deepEqual(parsedPolys[0][0], [15, 10]);
  assert.deepEqual(parsedPolys[0][parsedPolys[0].length - 1], [15, 10]);

  const validContourAndWave = {
    layout: 'grid',
    elements: [
      { id: 'n1', type: 'node', label: 'A', row: 0, col: 0 },
      { id: 'w1', type: 'wave', row: 1, segments: [{ type: 'clk', w: 80 }] },
      { id: 'g1', type: 'group', contains: ['n1'], contour: rawPath },
    ],
    scenes: [{ id: 'main', steps: [{ title: 'S1', say: 'Ok' }] }],
  };
  assert.deepEqual(validateDiagramRuntime(validContourAndWave), []);
  const badContour = structuredClone(validContourAndWave);
  badContour.elements[2].contour = '   ';
  assert.ok(validateDiagramRuntime(badContour).some(e => e.includes('contour 必须是非空字符串')));

  // Smoothstep rounded orthogonal corners (`cornerRadius > 0`): emits Q fillets on >10px 90° bends, keeps endpoints exact
  const orthoPts = [[10, 20], [10, 80], [90, 80]];
  const roundedD = pathD(orthoPts, false, 6);
  assert.ok(roundedD.includes(' Q10 80 16 80 '), `expected 6px Q fillet at (10,80), got ${roundedD}`);
  assert.ok(roundedD.startsWith('M10 20 ') && roundedD.endsWith(' L90 80'));
  assert.equal(pathD([[0, 0], [0, 6], [20, 6]], false, 6).includes('Q'), false, 'segments <= 10px stay sharp');
});

test('graphviz & native cubic-Bezier helpers: model constants, parseCubicBezierSegments, trimBezierPathD, shiftSvgPathD, and link.path validation', () => {
  assert.ok(LAYOUT_ENGINES.has('graphviz'));
  assert.ok(AUTO_LAYOUT_ENGINES.has('graphviz'));
  assert.ok(GV_ENGINES.has('dot') && GV_ENGINES.has('neato') && GV_ENGINES.has('circo') && GV_ENGINES.has('fdp'));
  assert.ok(GV_SPLINES.has('spline') && GV_SPLINES.has('curved') && GV_SPLINES.has('ortho'));
  assert.equal(getLayoutMode({ layout: 'graphviz' }), 'graphviz');
  assert.equal(getLayoutMode({ layout: { engine: 'graphviz', splines: 'spline' } }), 'graphviz');
  assert.equal(needsLayout({ layout: 'graphviz' }), true);

  // Single and multi-segment cubic Bezier parsing + De Casteljau arc-length trimming
  const rawBezier = 'M 0 100 C 40 20 120 20 160 100 C 200 180 260 180 300 100';
  const segs = parseCubicBezierSegments(rawBezier);
  assert.equal(segs.length, 2);
  assert.deepEqual(segs[0].p0, [0, 100]);
  assert.deepEqual(segs[1].p3, [300, 100]);

  const trimmed = trimBezierPathD(rawBezier, 12, 14);
  const trimSegs = parseCubicBezierSegments(trimmed);
  assert.equal(trimSegs.length, 2, 'gentle endpoint trims keep both cubic spans intact');
  const startShift = Math.hypot(trimSegs[0].p0[0] - 0, trimSegs[0].p0[1] - 100);
  const endShift = Math.hypot(trimSegs[1].p3[0] - 300, trimSegs[1].p3[1] - 100);
  assert.ok(startShift > 9 && startShift < 15, `expected ~12px start trim, got ${startShift}`);
  assert.ok(endShift > 11 && endShift < 17, `expected ~14px end trim, got ${endShift}`);

  // Shifting cubic Bezier SVG path
  const shifted = shiftSvgPathD('M 10 20 C 30 40 50 60 70 80', 5, -10);
  assert.equal(shifted, 'M15 10 C35 30 55 50 75 70');

  // Runtime validation + JSON schema alignment for link.path & graphviz options
  const validPathDiag = {
    layout: 'graphviz',
    elements: [
      { id: 's0', type: 'node', label: 'IDLE', layer: 'FIRST' },
      { id: 's1', type: 'node', label: 'RUN' },
      { id: 'e01', type: 'link', from: 's0', to: 's1', path: 'M 20 40 C 60 10 100 10 140 40' },
    ],
    scenes: [{ id: 'main', steps: [{ title: 'FSM', say: 'Transition' }] }],
  };
  assert.deepEqual(validateDiagramRuntime(validPathDiag), []);

  const badPathDiag = structuredClone(validPathDiag);
  badPathDiag.elements[2].path = '   ';
  assert.ok(validateDiagramRuntime(badPathDiag).some(e => e.includes('path 必须是非空 SVG 路径字符串')));

  const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'schema', 'diagram.schema.json'), 'utf8'));
  assert.ok(schema.properties.layout.oneOf[1].enum.includes('graphviz'));
  for (const k of ['splines', 'gvEngine', 'concentrate']) {
    assert.ok(Object.hasOwn(schema.properties.layout.oneOf[2].properties, k), `schema missing layout.${k}`);
  }
  assert.ok(Object.hasOwn(schema.$defs.element.properties, 'layer'));
  assert.ok(Object.hasOwn(schema.$defs.element.properties, 'path'));
});

test('WaveDrom core: parseWaveTokens, parseEndpoint @cycle/node specs, waveBox ticks, and validateDiagramRuntime', () => {
  // 1. parseEndpoint backward parity (exact 3 keys without @) + @cycle / @nodeChar / :top|bottom|mid
  assert.deepEqual(parseEndpoint('nic.bottom:0.25'), { id: 'nic', side: 'bottom', at: 0.25 });
  assert.deepEqual(parseEndpoint('w_arready@2'), { id: 'w_arready', side: null, at: null, cycle: 2 });
  assert.deepEqual(parseEndpoint('w_rready@4.5:top'), { id: 'w_rready', side: 'top', at: null, cycle: 4.5 });
  assert.deepEqual(parseEndpoint('w_rready.bottom@3'), { id: 'w_rready', side: 'bottom', at: null, cycle: 3 });
  assert.deepEqual(parseEndpoint('w_clk@a'), { id: 'w_clk', side: null, at: null, cycle: 'a' });
  assert.equal(Number.isNaN(parseEndpoint('w_clk@').cycle), true);
  assert.equal(Number.isNaN(parseEndpoint('w_clk@-1').cycle), true);
  assert.equal(Number.isNaN(parseEndpoint('w_clk@2:').cycle), true);

  // 2. parseWaveTokens: dot continuation for clocks vs data vs levels, period & phase
  const clkToks = parseWaveTokens('P...', [], 1, 0);
  assert.equal(clkToks.length, 1);
  assert.equal(clkToks[0].kind, 'clk');
  assert.equal(clkToks[0].pulses, 4);
  assert.equal(clkToks[0].posedge, true);
  assert.equal(clkToks[0].arrowEdge, true);
  assert.equal(clkToks[0].spanCycles, 4);

  const busToks = parseWaveTokens('=.45z|', ['Addr0', 'Beat1', 'SLVERR'], 1, 0);
  assert.equal(busToks.length, 5);
  assert.equal(busToks[0].spanCycles, 2);
  assert.equal(busToks[0].label, 'Addr0');
  assert.equal(busToks[1].slotCode, 4);
  assert.equal(busToks[1].label, 'Beat1');
  assert.equal(busToks[2].slotCode, 5);
  assert.equal(busToks[2].label, 'SLVERR');
  assert.equal(busToks[3].kind, 'z');
  assert.equal(busToks[4].kind, 'gap');

  // 3. waveTotalCycles, computeUniformCycleWidth, waveBox with ticks, and node-char anchor resolution
  const wEl = { id: 'w1', type: 'wave', x: 100, y: 50, wave: '=.01', data: ['0x4000_BurstLen4'], nodes: '.a.b', ticks: true };
  assert.equal(waveTotalCycles(wEl), 4);
  const cw = computeUniformCycleWidth([wEl], 16);
  assert.ok(cw >= 80);
  wEl.cycleW = cw;
  const tb = waveTrackBox(wEl, 16);
  const fb = waveBox(wEl, 16);
  assert.equal(tb.w, round1(4 * cw));
  assert.equal(fb.y, 30, 'ticks:true reserves 20px ruler band above track.y=50');
  assert.equal(resolveWaveCycleValue(wEl, 'a'), 1.5, "dot-position node 'a' resolves to center of cycle 1");
  assert.equal(resolveWaveCycleValue(wEl, 'b'), 3, "transition-position node 'b' resolves to boundary 3");

  const ptTop = resolveWaveAnchorPoint(wEl, parseEndpoint('w1@2:top'), null, 16);
  assert.equal(ptTop[0], round1(100 + 2 * cw));
  assert.ok(ptTop[1] < 55);

  const wEl2 = { id: 'w2', type: 'wave', x: 100, y: 110, wave: '0..1', cycleW: cw };
  const sCurve = buildWaveTimingLinkGeometry({ id: 'e1' }, wEl, parseEndpoint('w1@b'), wEl2, parseEndpoint('w2@3'), { allWaves: [wEl, wEl2] });
  assert.ok(sCurve.path.startsWith('M ') && sCurve.path.includes(' C '));

  // 4. Runtime validation + JSON schema wave fields
  const validWaveDiag = {
    layout: 'grid',
    elements: [
      { id: 'w_clk', type: 'wave', wave: 'P...', ticks: true },
      { id: 'w_dat', type: 'wave', wave: '=.5.', data: ['B0', 'ERR'] },
      { id: 'e_cd', type: 'link', from: 'w_clk@1', to: 'w_dat@2' },
    ],
    scenes: [{ id: 'main', steps: [{ title: 'Wave', say: 'WaveDrom timing' }] }],
  };
  assert.deepEqual(validateDiagramRuntime(validWaveDiag), []);

  const badWaveDiag = structuredClone(validWaveDiag);
  badWaveDiag.elements[0].wave = 'P?';
  badWaveDiag.elements[2].from = 'w_clk';
  const rErrs = validateDiagramRuntime(badWaveDiag);
  assert.ok(rErrs.some(e => e.includes('WaveDrom 字符序列')));
  assert.ok(rErrs.some(e => e.includes('@<cycle>')));

  const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'schema', 'diagram.schema.json'), 'utf8'));
  for (const k of ['wave', 'data', 'period', 'phase', 'ticks', 'tickStart', 'nodes', 'cycleW']) {
    assert.ok(Object.hasOwn(schema.$defs.element.properties, k), `schema missing element.${k}`);
  }

  // 5. '|' gap token never swallows trailing '.' — trailing '.' continues the pre-gap signal state
  const gapToks = parseWaveTokens('0.|..1');
  const gapEntry = gapToks.find(t => t.kind === 'gap');
  assert.ok(gapEntry, 'expected gap token');
  assert.equal(gapEntry.t0, 2);
  assert.equal(gapEntry.t1, 3, "'|' gap stays strictly 1 cycle wide even when followed by '..'");
  const postGapLow = gapToks.find(t => t.t0 === 3);
  assert.ok(postGapLow && postGapLow.kind === 'level' && postGapLow.level === 'low' && postGapLow.t1 === 5);

  // 6. Explicit [cx, cy] point `group.labelPos` resolves centered bounding box
  const ptGb = groupLabelBox({ id: 'g1', type: 'group', x: 50, y: 50, w: 200, h: 100, label: 'Recovery_Hub', labelPos: [320, 95] }, 16);
  assert.ok(ptGb && Math.abs((ptGb.x + ptGb.w / 2) - 320) < 0.5 && Math.abs((ptGb.y + ptGb.h / 2) - 95) < 0.5);
});

test('v3.9 core: camera & pulse constants, validateDiagramRuntime, and schema alignment', () => {
  assert.ok(SCENE_CAMERAS.has('fit') && SCENE_CAMERAS.has('focus'));
  assert.ok(STEP_CAMERA_MODES.has('fit') && STEP_CAMERA_MODES.has('focus'));
  assert.deepEqual(CAMERA_DEFAULTS, {
    pad: 44,
    maxZoom: 2.2,
    dur: 460,
    minZoom: 1,
    maxZoomLimit: 4,
    maxDur: 2000,
  });

  const valid = {
    canvas: { w: 1000, h: 500 },
    elements: [
      { id: 'n1', type: 'node', label: 'A', x: 40, y: 80, w: 100, h: 50 },
      { id: 'n2', type: 'node', label: 'B', x: 700, y: 280, w: 100, h: 50 },
      { id: 'e1', type: 'link', from: 'n1', to: 'n2' },
    ],
    scenes: [
      {
        id: 'main',
        camera: 'focus',
        trail: 'auto',
        steps: [
          { title: 'Overview', say: 'Overview', camera: 'fit' },
          { title: 'Zoom', say: 'Focus A', focus: ['n1'], pulse: ['n2'], camera: { target: ['n1', 'e1'], pad: 36, maxZoom: 2.6, zoom: null, dur: 480 } },
          { title: 'Zoom Fixed', say: 'Zoom B', focus: ['n2'], camera: { target: 'n2', zoom: 2.0, dur: 0 } },
        ],
      },
    ],
  };
  assert.deepEqual(validateDiagramRuntime(valid), []);

  const invalid = structuredClone(valid);
  invalid.scenes[0].camera = 'pan';
  invalid.scenes[0].steps[0].camera = 'close';
  invalid.scenes[0].steps[1].pulse = ['ghostPulse'];
  invalid.scenes[0].steps[1].camera = { target: ['ghostCam'], pad: 0, maxZoom: 6, zoom: 0.5, dur: 3000 };
  invalid.scenes[0].steps[2].camera = { target: [] };
  const errs = validateDiagramRuntime(invalid);
  assert.ok(errs.some(e => e.includes('scenes[0].camera 无效')));
  assert.ok(errs.some(e => e.includes('steps[0].camera 无效')));
  assert.ok(errs.some(e => e.includes('不存在的 id: ghostPulse')));
  assert.ok(errs.some(e => e.includes('不存在的 id: ghostCam')));
  assert.ok(errs.some(e => e.includes('camera.pad 必须为正数')));
  assert.ok(errs.some(e => e.includes('camera.maxZoom')));
  assert.ok(errs.some(e => e.includes('camera.zoom')));
  assert.ok(errs.some(e => e.includes('camera.dur')));
  assert.ok(errs.some(e => e.includes('camera.target 不能为空数组')));

  const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'schema', 'diagram.schema.json'), 'utf8'));
  assert.deepEqual(schema.properties.scenes.items.properties.camera.enum, ['fit', 'focus']);
  assert.ok(schema.$defs.cameraSpec);
  assert.ok(Object.hasOwn(schema.$defs.step.properties, 'camera'));
  assert.ok(Object.hasOwn(schema.$defs.step.properties, 'pulse'));
});

test('v3.10 core: bar primitive, semantic node/group fills, contentAlign, subdiagram members & routing modes', () => {
  assert.ok(SHAPES.has('bar'));
  for (const f of ['none', 'tint', 'surface', 'solid']) assert.ok(GROUP_FILLS.has(f));
  for (const f of ['tint', 'surface', 'solid']) assert.ok(NODE_FILLS.has(f));
  for (const a of ['center', 'left', 'right', 'top', 'bottom']) assert.ok(GROUP_CONTENT_ALIGNS.has(a));
  for (const r of ['auto', 'straight', 'orthogonal']) assert.ok(LINK_ROUTING_MODES.has(r));
  for (const p of ['top', 'bottom', 'left', 'right']) assert.ok(BAR_LABEL_POS.has(p));

  // computeAlignedOffsets
  assert.deepEqual(computeAlignedOffsets(40, 20, 'left'), { leftExtend: 0, topExtend: 10 });
  assert.deepEqual(computeAlignedOffsets(40, 20, 'right'), { leftExtend: 40, topExtend: 10 });
  assert.deepEqual(computeAlignedOffsets(40, 20, 'top'), { leftExtend: 20, topExtend: 0 });
  assert.deepEqual(computeAlignedOffsets(40, 20, 'bottom'), { leftExtend: 20, topExtend: 20 });
  assert.deepEqual(computeAlignedOffsets(40, 20, 'center'), { leftExtend: 20, topExtend: 10 });

  // collectSubdiagramMemberIds handles nested groups + cycle protection cleanly
  const subIds = collectSubdiagramMemberIds([
    { id: 'gOuter', type: 'group', layout: 'grid', contains: ['gInner', 'n1'] },
    { id: 'gInner', type: 'group', contains: ['n2', 'gCycle'] },
    { id: 'gCycle', type: 'group', contains: ['gInner', 'n3'] },
    { id: 'n1', type: 'node' },
    { id: 'n2', type: 'node' },
    { id: 'n3', type: 'node' },
    { id: 'nFree', type: 'node' },
  ]);
  assert.deepEqual([...subIds].sort(), ['gCycle', 'gInner', 'n1', 'n2', 'n3']);
  assert.equal(subIds.has('gOuter'), false);
  assert.equal(subIds.has('nFree'), false);

  // Bar label metrics & box
  const hBar = { id: 'b1', type: 'node', shape: 'bar', x: 50, y: 100, w: 200, h: 6, label: 'Primary Bus', labelPos: 'top' };
  const hGeom = resolveBarLabelGeom(hBar, 16);
  assert.equal(hGeom.anchor, 'start');
  assert.ok(hGeom.box.y + hGeom.box.h < 100);
  assert.deepEqual(barLabelBox(hBar, 16), hGeom.box);

  const vBar = { id: 'b2', type: 'node', shape: 'bar', x: 300, y: 40, w: 6, h: 160, label: 'AXI', labelPos: 'left' };
  const vGeom = resolveBarLabelGeom(vBar, 16);
  assert.equal(vGeom.anchor, 'end');
  assert.ok(vGeom.box.x + vGeom.box.w < 300);

  // Multi-line groupLabelBox
  const mlGb = groupLabelBox({ id: 'gMl', type: 'group', x: 50, y: 120, w: 120, h: 80, label: 'Configuration\nRegisters', labelPos: 'top-outside' }, 14);
  assert.ok(mlGb && mlGb.y + mlGb.h < 120 && mlGb.h > 28);

  // validateDiagramRuntime allows subdiagram waves & new semantic fields, rejects invalid values
  const okSub = {
    layout: 'manual',
    canvas: { w: 600, h: 400 },
    elements: [
      { id: 'b1', type: 'node', shape: 'bar', x: 40, y: 40, w: 200, h: 6, label: 'Bus' },
      { id: 'gSub', type: 'group', layout: { engine: 'grid', colGap: 0 }, sharp: true, fill: 'solid', contentAlign: 'right', contains: ['nSub', 'wSub'] },
      { id: 'nSub', type: 'node', fill: 'surface', sharp: true, row: 0, col: 0, label: 'Cell' },
      { id: 'wSub', type: 'wave', row: 1, col: 0, wave: 'p..', label: 'CLK' },
      { id: 'e1', type: 'link', from: 'b1.bottom:0.5', to: 'nSub.top:0', routing: 'straight' },
    ],
    scenes: [{ steps: [{ title: 'Init', say: 'Subdiagram valid.' }] }],
  };
  assert.deepEqual(validateDiagramRuntime(okSub), []);

  const badSub = structuredClone(okSub);
  badSub.elements[1].fill = '#fff';
  badSub.elements[1].sharp = 'yes';
  badSub.elements[1].contentAlign = 'diagonal';
  badSub.elements[1].layout = 'bogus';
  badSub.elements[2].fill = '#000';
  badSub.elements[4].routing = 'curved';
  const badErrs = validateDiagramRuntime(badSub);
  assert.ok(badErrs.some(e => e.includes('gSub.fill 无效')));
  assert.ok(badErrs.some(e => e.includes('gSub.sharp 必须是布尔值')));
  assert.ok(badErrs.some(e => e.includes('gSub.contentAlign 无效')));
  assert.ok(badErrs.some(e => e.includes('gSub.layout 无效')));
  assert.ok(badErrs.some(e => e.includes('nSub.fill 无效')));
  assert.ok(badErrs.some(e => e.includes('e1.routing 无效')));

  // JSON schema checks
  const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'schema', 'diagram.schema.json'), 'utf8'));
  const ep = schema.$defs.element.properties;
  assert.ok(ep.shape.enum.includes('bar'));
  assert.deepEqual(ep.fill.enum, ['none', 'tint', 'surface', 'solid']);
  assert.deepEqual(ep.contentAlign.enum, ['center', 'left', 'right', 'top', 'bottom']);
  assert.equal(ep.layout.$ref, '#/properties/layout');
  assert.ok(ep.labelPos.oneOf[0].enum.includes('left') && ep.labelPos.oneOf[0].enum.includes('right'));
  assert.deepEqual(ep.routing.enum, ['auto', 'straight', 'orthogonal']);
  assert.ok(Object.hasOwn(ep, 'gap'));
});

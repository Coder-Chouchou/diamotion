import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

import { ROOT, loadDiagram } from '../src/adapters/fs-loader.mjs';
import { assemblePlayer } from '../src/adapters/esm-bundle.mjs';
import { runBundlePlayer } from '../tools/bundle-player.mjs';
import { validateDiagramRuntime } from '../src/core/validate.mjs';
import { hexagonPoints, muxPoints, segHitsBox, shapePortPoint } from '../src/core/geometry.mjs';
import { groupLabelBox } from '../src/core/text.mjs';
import { PLAYER_STYLES } from '../src/player/styles.mjs';
import {
  SVG_NS,
  attachGlossaryTooltips,
  computeGroupMemberships,
  drawGroup,
  drawLink,
  drawNode,
  drawWave,
  renderDiagramSvg,
  resolveFallbackGeometry,
  sortGroupsForPaint,
  writeRichSpanContent,
  writeSvgLines,
} from '../src/player/svg-renderer.mjs';
import { renderStepNotes } from '../src/player/notes.mjs';
import { computeRegionBox, renderStepBadges, renderStepRegions } from '../src/player/overlays.mjs';
import { buildStepToken, computeTokenSchedule, renderStepTokens } from '../src/player/tokens.mjs';
import { computeCameraTarget, createCameraController, easeInOutCubic } from '../src/player/camera.mjs';
import { defineDgPlayer } from '../src/player/component.mjs';
import { renderOfflineHtml } from '../src/pipeline/build-html.mjs';

const BUNDLE_PATH = path.join(ROOT, 'player', 'dg-player.js');

/* ---------- Lightweight mock DOM helpers for pure Node unit tests ---------- */

function createMockClassList(el) {
  const getSet = () => new Set(String(el.attrs.get('class') || '').split(/\s+/).filter(Boolean));
  const writeSet = set => el.attrs.set('class', [...set].join(' '));
  return {
    contains: cls => getSet().has(cls),
    add: (...names) => {
      const s = getSet();
      names.forEach(n => s.add(n));
      writeSet(s);
    },
    remove: (...names) => {
      const s = getSet();
      names.forEach(n => s.delete(n));
      writeSet(s);
    },
    toggle: (cls, force) => {
      const s = getSet();
      const want = force === undefined ? !s.has(cls) : Boolean(force);
      if (want) s.add(cls);
      else s.delete(cls);
      writeSet(s);
      return want;
    },
  };
}

function makeMockEl(tag) {
  const attrs = new Map();
  const children = [];
  const listeners = new Map();
  const styleProps = new Map();
  let textVal = '';
  let innerVal = '';
  const el = {
    tagName: tag,
    attrs,
    children,
    listeners,
    parentNode: null,
    hidden: false,
    style: {
      setProperty: (k, v) => styleProps.set(k, String(v)),
      getPropertyValue: k => styleProps.get(k) || '',
      rx: '',
      opacity: '',
      left: '',
      top: '',
    },
    setAttribute: (k, v) => attrs.set(k, String(v)),
    getAttribute: k => (attrs.has(k) ? attrs.get(k) : null),
    hasAttribute: k => attrs.has(k),
    removeAttribute: k => attrs.delete(k),
    appendChild: c => {
      c.parentNode = el;
      children.push(c);
      return c;
    },
    remove: () => {
      if (el.parentNode) {
        const idx = el.parentNode.children.indexOf(el);
        if (idx >= 0) el.parentNode.children.splice(idx, 1);
        el.parentNode = null;
      }
    },
    addEventListener: (ev, fn) => {
      if (!listeners.has(ev)) listeners.set(ev, []);
      listeners.get(ev).push(fn);
    },
    removeEventListener: () => {},
    get textContent() {
      if (children.length) return children.map(c => c.textContent).join('');
      return textVal;
    },
    set textContent(v) {
      children.length = 0;
      textVal = v == null ? '' : String(v);
    },
    get innerHTML() {
      return innerVal;
    },
    set innerHTML(v) {
      innerVal = v == null ? '' : String(v);
      children.length = 0;
    },
    querySelector: sel => {
      if (sel === 'b' || sel === 'span') {
        let found = children.find(c => c.tagName === sel);
        if (!found) {
          found = makeMockEl(sel);
          el.appendChild(found);
        }
        return found;
      }
      return null;
    },
    getTotalLength: () => 100,
    getPointAtLength: d => ({ x: d, y: 0 }),
  };
  el.classList = createMockClassList(el);
  return el;
}

function withMockDocument(fn) {
  const prevDoc = globalThis.document;
  globalThis.document = {
    createElementNS: (_ns, tag) => makeMockEl(tag),
    createElement: tag => makeMockEl(tag),
    addEventListener() {},
    removeEventListener() {},
  };
  try {
    return fn();
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
}

function findDescendants(root, pred) {
  const out = [];
  const walk = n => {
    for (const c of n.children || []) {
      if (pred(c)) out.push(c);
      walk(c);
    }
  };
  walk(root);
  return out;
}

/* ---------- Bundle freshness & sandbox tests ---------- */

test('player bundle: byte-for-byte freshness, LF line endings, and --check parity', () => {
  const assembled = assemblePlayer();
  const rawOnDisk = fs.readFileSync(BUNDLE_PATH, 'utf8');
  const normalizedOnDisk = rawOnDisk.replace(/\r\n?/g, '\n');

  assert.equal(rawOnDisk.includes('\r'), false, 'player/dg-player.js should use LF line endings');
  assert.equal(assembled, normalizedOnDisk, 'player/dg-player.js is out of date; run npm run build:player');

  const checkRes = runBundlePlayer({ check: true });
  assert.equal(checkRes.ok, true);
  assert.equal(checkRes.changed, false);
});

test('player bundle: valid JS syntax and zero node:/elkjs references', () => {
  const code = fs.readFileSync(BUNDLE_PATH, 'utf8');
  assert.doesNotThrow(() => new vm.Script(code, { filename: 'player/dg-player.js' }));

  // Strip standalone // comment lines (core module headers say "// ZERO node:* imports, ZERO elkjs, ZERO DOM globals.")
  const executableCode = code.replace(/^[ \t]*\/\/.*$/gm, '');
  assert.equal(executableCode.includes('node:'), false, 'bundle code must not contain any node: references');
  assert.equal(/\belkjs\b/i.test(executableCode), false, 'bundle code must not contain any elkjs references');
  assert.equal(/['"`]node:/.test(code), false, 'bundle must not contain any node: specifier literals');
  assert.equal(/['"`]elkjs\b/i.test(code), false, 'bundle must not contain any elkjs specifier literals');
  assert.equal(/\bviz-js\b/i.test(code), false, 'bundle must not contain any @viz-js/viz references');
  assert.equal(/\brequire\s*\(/.test(executableCode), false, 'bundle must not call CommonJS require()');
});

test('player bundle: exits cleanly in minimal non-browser vm.runInNewContext({})', () => {
  const code = fs.readFileSync(BUNDLE_PATH, 'utf8');
  const emptySandbox = {};
  assert.doesNotThrow(() => vm.runInNewContext(code, emptySandbox));
  assert.equal(emptySandbox.DgPlayer, undefined);

  // Also safe if window exists without customElements
  const partialSandbox = { window: {} };
  assert.doesNotThrow(() => vm.runInNewContext(code, partialSandbox));
  assert.equal(partialSandbox.window.DgPlayer, undefined);
});

test('player bundle: registers <dg-player>, exposes window.DgPlayer + DgPlayer.check, and is idempotent', () => {
  const code = fs.readFileSync(BUNDLE_PATH, 'utf8');

  class MockHTMLElement {
    attachShadow() { return { innerHTML: '', querySelector: () => null, addEventListener() {} }; }
  }

  const registry = new Map();
  let defineCount = 0;
  const mockWindow = {
    HTMLElement: MockHTMLElement,
    customElements: {
      get: name => registry.get(name),
      define: (name, ctor) => {
        defineCount++;
        registry.set(name, ctor);
      },
    },
  };

  const sandbox = {
    window: mockWindow,
    HTMLElement: MockHTMLElement,
  };

  vm.runInNewContext(code, sandbox);

  assert.equal(defineCount, 1);
  const Registered = registry.get('dg-player');
  assert.ok(Registered, 'customElements.define("dg-player", ...) must be called');
  assert.equal(mockWindow.DgPlayer, Registered, 'window.DgPlayer must equal registered class');
  assert.equal(typeof Registered.check, 'function', 'DgPlayer.check must be a function');
  assert.deepEqual([...Registered.observedAttributes], ['src', 'scene', 'step']);

  // Verify public API surface on prototype
  for (const method of ['next', 'prev', 'goto', 'play', 'pause']) {
    assert.equal(typeof Registered.prototype[method], 'function', `DgPlayer.prototype.${method} must exist`);
  }
  const dataDesc = Object.getOwnPropertyDescriptor(Registered.prototype, 'data');
  const sceneDesc = Object.getOwnPropertyDescriptor(Registered.prototype, 'scene');
  const stepDesc = Object.getOwnPropertyDescriptor(Registered.prototype, 'step');
  const fullVbDesc = Object.getOwnPropertyDescriptor(Registered.prototype, 'fullViewBox');
  const curVbDesc = Object.getOwnPropertyDescriptor(Registered.prototype, 'currentViewBox');
  assert.equal(typeof dataDesc.get, 'function');
  assert.equal(typeof dataDesc.set, 'function');
  assert.equal(typeof sceneDesc.get, 'function');
  assert.equal(typeof stepDesc.get, 'function');
  assert.equal(typeof fullVbDesc.get, 'function');
  assert.equal(typeof curVbDesc.get, 'function');

  // Verify DgPlayer.check matches validateDiagramRuntime
  assert.deepEqual([...Registered.check(null)], validateDiagramRuntime(null));
  const fig = loadDiagram(path.join(ROOT, 'examples', 'ualink-fig-1-2', 'diagram.json'));
  assert.deepEqual([...Registered.check(fig)], []);

  // Re-running the bundle in the same window must be a clean no-op
  assert.doesNotThrow(() => vm.runInNewContext(code, sandbox));
  assert.equal(defineCount, 1, 'second bundle load must not re-define dg-player');

  // Also test when HTMLElement is only on window (not global)
  const reg2 = new Map();
  const winOnly = {
    HTMLElement: MockHTMLElement,
    customElements: {
      get: name => reg2.get(name),
      define: (name, ctor) => reg2.set(name, ctor),
    },
  };
  vm.runInNewContext(code, { window: winOnly });
  assert.ok(reg2.get('dg-player'));
  assert.equal(winOnly.DgPlayer, reg2.get('dg-player'));

  // Direct ESM helper defineDgPlayer works too
  assert.equal(defineDgPlayer(null), null);
});

/* ---------- CSS & P0 fix tests ---------- */

test('styles: circle rx fix, tall portrait max-h, m-off focus readability, and reverse/guide flow', () => {
  assert.ok(PLAYER_STYLES.includes(':host([chrome=none])'));
  assert.ok(PLAYER_STYLES.includes(':host([chrome=minimal])'));
  assert.ok(PLAYER_STYLES.includes(':host([still])'));
  assert.equal(SVG_NS, 'http://www.w3.org/2000/svg');

  // Circle CSS bug fix: rx MUST be scoped to rect.shape, NEVER .node .shape
  const genericNodeShapeRule = PLAYER_STYLES.match(/\.node \.shape\{[^}]*\}/);
  assert.ok(genericNodeShapeRule, 'expected .node .shape rule');
  assert.equal(
    /\brx\s*:/.test(genericNodeShapeRule[0]),
    false,
    '.node .shape must not set rx (breaks SVG2 <ellipse rx>)'
  );
  assert.ok(PLAYER_STYLES.includes('.node rect.shape{ rx:var(--_radius); }'));
  assert.ok(PLAYER_STYLES.includes('.node.s-round rect.shape{ rx:calc(var(--_radius) * 3); }'));
  assert.equal(PLAYER_STYLES.includes('.node.s-round .shape{'), false);

  // Tall portrait viewport ergonomics
  assert.ok(PLAYER_STYLES.includes('svg.dg.is-tall{ max-height:var(--dg-tall-max-h, 88vh); }'));

  // m-off focus & undimmed readability vs dimmed muting
  assert.ok(PLAYER_STYLES.includes('.el.m-off.is-dim{ opacity:calc(var(--_dim) * 1.6); }'));
  assert.ok(PLAYER_STYLES.includes('.el.m-off:not(.is-dim):not(.is-focus){ opacity:0.82; }'));
  assert.ok(PLAYER_STYLES.includes('.el.m-off.is-focus{ opacity:0.92; }'));

  // Reverse flow + thin guide flow width
  assert.ok(PLAYER_STYLES.includes('.link.is-flow.is-flow-rev .flow{ animation-name:dgflow-rev; }'));
  assert.ok(PLAYER_STYLES.includes('@keyframes dgflow-rev{ to{ stroke-dashoffset:20; } }'));
  assert.ok(PLAYER_STYLES.includes('.link.s-guide .flow{ stroke-width:calc(var(--_sw) * .7); }'));
});

test('build-html: #still=1 adds body.dg-still transition-killer CSS and class', () => {
  const html = renderOfflineHtml({
    diagram: { id: 'still-test', title: 'Still Test', elements: [], scenes: [{ id: 's', steps: [{}] }] },
    themes: ['paper', 'midnight'],
    themesCss: '.dg-theme-paper{}',
    playerScript: '/* player */',
  });
  assert.ok(
    html.includes('body.dg-still,body.dg-still *{transition:none !important;animation:none !important}'),
    'renderOfflineHtml must disable transitions on body.dg-still'
  );
  assert.ok(
    html.includes("document.body.classList.add('dg-still')"),
    'hash #still=1 script must add dg-still class to document.body'
  );
});

/* ---------- Shapes, traits, rich text, group, wave, and link renderer tests ---------- */

test('player modules: fallback geometry, diamond self-loop parity, and tall portrait svg class', () => {
  const data = {
    elements: [
      { id: 'n1', type: 'node', x: 20, y: 30, vertical: true, label: 'TX' },
      { id: 'n2', type: 'node', x: 200, y: 40, w: 100, h: 60, shape: 'diamond', label: 'MUX' },
      { id: 'g1', type: 'group', label: 'Sub', contains: ['n1', 'n2'] },
      { id: 'lbl1', type: 'label', x: 100, y: 10, text: 'Note' },
    ],
    scenes: [{ id: 'main', steps: [{ title: 'Init', say: 'ok' }] }],
  };
  const idx = Object.fromEntries(data.elements.map(e => [e.id, e]));
  const { vb, base } = resolveFallbackGeometry(data, idx);
  assert.deepEqual(idx.n1._box, { x: 20, y: 30, w: 44, h: 140 });
  assert.ok(idx.g1._box.w >= 280 && idx.g1._box.h >= 140);
  assert.ok(vb.w > 0 && vb.h > 0 && base >= 12 && base <= 22);

  withMockDocument(() => {
    const diamond = { id: 'd1', type: 'node', shape: 'diamond', _box: { x: 0, y: 0, w: 100, h: 80 } };
    const loop = { id: 'l1', type: 'link', from: 'd1.right:0.28', to: 'd1.right:0.72' };
    const ctx = {
      layers: { links: makeMockEl('g') },
      idx: { d1: diamond, l1: loop },
      kinds: {},
      base: 16,
      gMap: {},
      wireMap: {},
    };
    drawLink(ctx, loop);
    const expectedStart = shapePortPoint(diamond._box, 'right', 0.28, 'diamond');
    const expectedEnd = shapePortPoint(diamond._box, 'right', 0.72, 'diamond');
    assert.ok(expectedStart[0] < 90, 'sanity: diamond port must be inset from box edge');
    assert.deepEqual(loop._pts[0], expectedStart);
    assert.deepEqual(loop._pts[loop._pts.length - 1], expectedEnd);

    // Tall portrait adds is-tall on svg; normal aspect ratio does not
    const svgTall = makeMockEl('svg');
    renderDiagramSvg({
      svg: svgTall,
      data: { elements: [] },
      idx: {},
      kinds: {},
      gloss: {},
      vb: { x: 0, y: 0, w: 400, h: 600 },
      base: 16,
      tipEl: makeMockEl('div'),
      placeTip: () => {},
    });
    assert.equal(svgTall.classList.contains('is-tall'), true, 'h/w = 1.5 > 1.35 should add is-tall');
    const layerClasses = svgTall.children.map(c => c.getAttribute('class'));
    assert.deepEqual(
      layerClasses,
      ['L-regions', 'L-groups', 'L-links', 'L-nodes', 'L-links-top', 'L-labels', 'L-tokens', 'L-badges', 'L-notes'],
      'L-regions must sit below L-groups, L-links-top between L-nodes and L-labels, and L-badges between L-tokens and L-notes'
    );

    const svgWide = makeMockEl('svg');
    renderDiagramSvg({
      svg: svgWide,
      data: { elements: [] },
      idx: {},
      kinds: {},
      gloss: {},
      vb: { x: 0, y: 0, w: 800, h: 600 },
      base: 16,
      tipEl: makeMockEl('div'),
      placeTip: () => {},
    });
    assert.equal(svgWide.classList.contains('is-tall'), false, 'normal aspect ratio must not add is-tall');
  });
});

test('svg-renderer: new node shapes (mux, hexagon, cylinder, xor, dot, brace) and traits', () => {
  withMockDocument(() => {
    const layers = { nodes: makeMockEl('g') };
    const kinds = { k1: { slot: 1 } };
    const gMap = {};
    const txtMap = {};
    const ctx = { layers, kinds, base: 16, gMap, txtMap };

    // mux
    const mux = { id: 'm1', type: 'node', shape: 'mux', orient: 'left', kind: 'k1', label: 'MUX', _box: { x: 10, y: 20, w: 80, h: 60 } };
    drawNode(ctx, mux);
    const muxPoly = gMap.m1.children.find(c => c.tagName === 'polygon' && c.getAttribute('class') === 'shape');
    assert.ok(muxPoly, 'mux renders <polygon class="shape">');
    assert.equal(muxPoly.getAttribute('points'), muxPoints(mux._box, { orient: 'left' }).map(p => `${p[0]},${p[1]}`).join(' '));

    // hexagon
    const hex = { id: 'h1', type: 'node', shape: 'hexagon', orient: 'down', kind: 'k1', label: 'HEX', _box: { x: 0, y: 0, w: 60, h: 100 } };
    drawNode(ctx, hex);
    const hexPoly = gMap.h1.children.find(c => c.tagName === 'polygon' && c.getAttribute('class') === 'shape');
    assert.ok(hexPoly, 'hexagon renders <polygon class="shape">');
    assert.equal(hexPoly.getAttribute('points'), hexagonPoints(hex._box, { orient: 'down' }).map(p => `${p[0]},${p[1]}`).join(' '));

    // cylinder (vertical when h > w, horizontal when w >= h)
    const cylV = { id: 'cV', type: 'node', shape: 'cylinder', kind: 'k1', label: 'DB', _box: { x: 0, y: 0, w: 60, h: 90 } };
    drawNode(ctx, cylV);
    assert.ok(gMap.cV.children.find(c => c.tagName === 'path' && c.getAttribute('class') === 'shape'));
    const capV = gMap.cV.children.find(c => c.tagName === 'ellipse' && c.getAttribute('class') === 'cyl-cap');
    assert.ok(capV, 'cylinder draws 3D ellipse cap');
    assert.equal(Number(capV.getAttribute('rx')), 30);

    const cylH = { id: 'cH', type: 'node', shape: 'cylinder', kind: 'k1', label: 'Pipe', _box: { x: 0, y: 0, w: 120, h: 40 } };
    drawNode(ctx, cylH);
    const capH = gMap.cH.children.find(c => c.tagName === 'ellipse' && c.getAttribute('class') === 'cyl-cap');
    assert.ok(capH && Number(capH.getAttribute('ry')) === 20);

    // xor
    const xor = { id: 'x1', type: 'node', shape: 'xor', kind: 'k1', _box: { x: 10, y: 10, w: 32, h: 32 } };
    drawNode(ctx, xor);
    assert.ok(gMap.x1.children.find(c => c.tagName === 'ellipse' && c.getAttribute('class') === 'shape'));
    const cross = gMap.x1.children.find(c => c.tagName === 'path' && c.getAttribute('class') === 'xor-cross');
    assert.ok(cross && cross.getAttribute('d').includes('M10 26 L42 26 M26 10 L26 42'));

    // dot
    const dot = { id: 'dt', type: 'node', shape: 'dot', kind: 'k1', _box: { x: 20, y: 20, w: 10, h: 10 } };
    drawNode(ctx, dot);
    assert.ok(gMap.dt.children.find(c => c.tagName === 'ellipse' && c.getAttribute('class') === 'shape dot-fill'));

    // brace with outside label
    const br = { id: 'br1', type: 'node', shape: 'brace', orient: 'right', kind: 'k1', label: '8 lanes', _box: { x: 100, y: 10, w: 18, h: 80 } };
    drawNode(ctx, br);
    const brPath = gMap.br1.children.find(c => c.tagName === 'path' && c.getAttribute('class') === 'shape brace-path');
    assert.ok(brPath && brPath.getAttribute('d').includes('C'), 'brace uses cubic Bezier curves');
    const brLbl = gMap.br1.children.find(c => c.tagName === 'text');
    assert.equal(brLbl.getAttribute('text-anchor'), 'start');
    assert.ok(txtMap.br1.x > 118, 'right brace places label outside to the right');

    // traits: sharp, dashed, double, stack, verticalDir: "down"
    const rich = {
      id: 'tr1',
      type: 'node',
      shape: 'box',
      sharp: true,
      dashed: true,
      double: true,
      stack: true,
      vertical: true,
      verticalDir: 'down',
      label: 'Bank',
      _box: { x: 0, y: 0, w: 48, h: 120 },
    };
    drawNode(ctx, rich);
    const g = gMap.tr1;
    assert.ok(g.classList.contains('is-sharp'));
    assert.ok(g.classList.contains('is-dashed'));
    assert.ok(g.classList.contains('is-double'));
    assert.ok(g.classList.contains('is-stack'));
    const cards = g.children.filter(c => c.getAttribute('class') === 'stack-card');
    assert.equal(cards.length, 2, 'stack draws 2 rear cards');
    const shapeIdx = g.children.findIndex(c => c.getAttribute('class') === 'shape');
    const lastCardIdx = g.children.lastIndexOf(cards[1]);
    assert.ok(lastCardIdx < shapeIdx, 'stack cards render behind main .shape');
    assert.ok(g.children.find(c => c.getAttribute('class') === 'inner-ring'), 'double draws .inner-ring');
    const lbl = g.children.find(c => c.tagName === 'text');
    assert.ok(lbl.getAttribute('transform').startsWith('rotate(90 '), 'verticalDir: "down" rotates +90deg');
  });
});

test('svg-renderer: rich inline sub/superscript tspans restore baseline and keep plain text unchanged', () => {
  withMockDocument(() => {
    // Plain text fast path: no child tspans inside line tspan
    const tPlain = makeMockEl('text');
    writeSvgLines(tPlain, 'Plain Label', 50, 30, 16);
    assert.equal(tPlain.children.length, 1);
    assert.equal(tPlain.children[0].children.length, 0, 'plain text emits zero nested tspans');
    assert.equal(tPlain.children[0].textContent, 'Plain Label');

    // Rich text: sub + sup + plain restores baseline (sum of dy == 0)
    const tRich = makeMockEl('text');
    writeRichSpanContent(tRich, 'V_{DD}^{2} + x_{0}y', 16);
    assert.equal(tRich.textContent, 'VDD2 + x0y');
    const subSpan = tRich.children.find(c => c.textContent === 'DD');
    const supSpan = tRich.children.find(c => c.textContent === '2');
    const midSpan = tRich.children.find(c => c.textContent === ' + x');
    const endSpan = tRich.children.find(c => c.textContent === 'y');
    assert.equal(subSpan.getAttribute('font-size'), '72%');
    assert.ok(Number(subSpan.getAttribute('dy')) > 0, 'subscript shifts down (+dy)');
    assert.equal(supSpan.getAttribute('font-size'), '72%');
    assert.ok(Number(supSpan.getAttribute('dy')) < 0, 'superscript shifts up (-dy)');
    assert.equal(midSpan.getAttribute('font-size'), null);
    assert.equal(endSpan.getAttribute('font-size'), null);
    const totalDy = tRich.children.reduce((acc, sp) => acc + Number(sp.getAttribute('dy') || 0), 0);
    assert.ok(Math.abs(totalDy) < 1e-6, `cumulative dy must restore baseline to 0 (got ${totalDy})`);
  });
});

test('svg-renderer: group semantic styles, top-outside/bottom-outside labels, and strict memberships', () => {
  withMockDocument(() => {
    const layers = { groups: makeMockEl('g') };
    const kinds = { tx: { slot: 1, name: 'TX' }, neu: { slot: 'neutral' } };
    const gMap = {};
    const ctx = { layers, kinds, base: 16, gMap };

    const g1 = {
      id: 'g1',
      type: 'group',
      kind: 'tx',
      border: 'solid',
      fill: 'tint',
      label: 'TX_{0}',
      labelPos: 'top-outside',
      _box: { x: 40, y: 80, w: 200, h: 100 },
    };
    const g2 = {
      id: 'g2',
      type: 'group',
      kind: 'neu',
      border: 'none',
      label: 'Bottom Title',
      labelPos: 'bottom-outside',
      _box: { x: 40, y: 240, w: 200, h: 80 },
    };
    drawGroup(ctx, g1);
    drawGroup(ctx, g2);

    assert.ok(gMap.g1.classList.contains('has-kind'));
    assert.ok(gMap.g1.classList.contains('b-solid'));
    assert.ok(gMap.g1.classList.contains('f-tint'));
    assert.equal(gMap.g1.getAttribute('data-label-pos'), 'top-outside');
    const g1Box = groupLabelBox({ ...g1, ...g1._box }, 16);
    const g1LblY = Number(g1._glbl.getAttribute('y'));
    assert.ok(g1LblY < g1._box.y && g1LblY >= g1Box.y && g1LblY <= g1Box.y + g1Box.h, 'top-outside sits above frame inside groupLabelBox');
    assert.ok(g1._glbl.children.some(c => c.getAttribute('font-size') === '72%'), 'group label supports rich sub/sup');

    assert.equal(gMap.g2.classList.contains('has-kind'), false, 'neutral kind keeps --_group stroke');
    assert.ok(gMap.g2.classList.contains('b-none'));
    assert.equal(gMap.g2.getAttribute('data-label-pos'), 'bottom-outside');
    const g2Box = groupLabelBox({ ...g2, ...g2._box }, 16);
    const g2LblY = Number(g2._glbl.getAttribute('y'));
    assert.ok(g2LblY > g2._box.y + g2._box.h && g2LblY >= g2Box.y && g2LblY <= g2Box.y + g2Box.h, 'bottom-outside sits below frame inside groupLabelBox');

    // computeGroupMemberships: explicit contains MUST NOT absorb unrelated overlapping nodes
    const els = [
      { id: 'grpExplicit', type: 'group', contains: ['nIn'], _box: { x: 0, y: 0, w: 200, h: 200 } },
      { id: 'grpAuto', type: 'group', _box: { x: 300, y: 0, w: 200, h: 200 } },
      { id: 'nIn', type: 'node', _box: { x: 20, y: 20, w: 60, h: 40 } },
      { id: 'nOverlap', type: 'node', _box: { x: 80, y: 80, w: 60, h: 40 } }, // inside grpExplicit box, NOT in contains!
      { id: 'nStrictIn', type: 'node', _box: { x: 320, y: 20, w: 80, h: 40 } },
      { id: 'nProtrude', type: 'node', _box: { x: 420, y: 50, w: 120, h: 40 } }, // centroid (480,70) inside grpAuto, but right edge 540 > 500!
      { id: 'nSameSize', type: 'node', _box: { x: 300, y: 0, w: 200, h: 200 } }, // equal area: NOT strictly smaller!
    ];
    const idx = Object.fromEntries(els.map(e => [e.id, e]));
    computeGroupMemberships({ elements: els }, idx, [idx.grpExplicit, idx.grpAuto]);
    assert.equal(idx.grpExplicit._members.has('nIn'), true);
    assert.equal(idx.grpExplicit._members.has('nOverlap'), false, 'explicit contains must never absorb overlapping elements');
    assert.equal(idx.grpAuto._members.has('nStrictIn'), true, 'strictly contained node belongs to implicit group');
    assert.equal(idx.grpAuto._members.has('nProtrude'), false, 'protruding node must not be absorbed via centroid heuristic');
    assert.equal(idx.grpAuto._members.has('nSameSize'), false, 'equal-area box must not be contained');
  });
});

test('svg-renderer: type wave protocol timing rail renders all 8 segment kinds and auto-bounds', () => {
  withMockDocument(() => {
    const wave = {
      id: 'w_dp',
      type: 'wave',
      kind: 'sig',
      label: 'D_{p}',
      x: 100,
      y: 40,
      h: 36,
      segments: [
        { type: 'high', w: 40, label: 'LP-11' },
        { type: 'ramp', w: 24, from: 'high', to: 'low' },
        { type: 'low', w: 30 },
        { type: 'mid', w: 20 },
        { type: 'data', w: 80, label: 'HS_{0}', highlight: true },
        { type: 'clk', w: 60, cycles: 3 },
        { type: 'x', w: 40, label: 'X' },
        { type: 'gap', w: 26 },
      ],
    };
    const data = { elements: [wave], scenes: [{ id: 's', steps: [{}] }] };
    const idx = { w_dp: wave };
    const { vb, base } = resolveFallbackGeometry(data, idx);
    assert.deepEqual(wave._box, { x: 100, y: 40, w: 320, h: 36 });
    assert.ok(vb.x < 100, 'auto viewBox includes left-rail wave label');

    const layers = { nodes: makeMockEl('g') };
    const gMap = {};
    drawWave({ layers, kinds: { sig: { slot: 1 } }, base, gMap }, wave);
    const g = gMap.w_dp;
    assert.ok(g.classList.contains('wave'));
    assert.ok(g.children.find(c => c.getAttribute('class') === 'wave-track'));
    const rail = g.children.find(c => c.getAttribute('class') === 'lbl wave-rail-lbl');
    assert.ok(rail && rail.getAttribute('text-anchor') === 'end');
    assert.ok(rail.children.some(c => c.getAttribute('font-size') === '72%'), 'wave rail label supports rich text');
    assert.ok(g.children.find(c => c.getAttribute('class') === 'wave-stroke'), 'high/ramp/low/mid emit wave-stroke');
    assert.ok(g.children.find(c => c.getAttribute('class') === 'wave-data is-hi'), 'highlighted data segment');
    assert.ok(g.children.find(c => c.getAttribute('class') === 'wave-clk'), 'clk segment');
    assert.ok(g.children.find(c => c.getAttribute('class') === 'wave-x'), 'x segment');
    assert.ok(g.children.find(c => c.getAttribute('class') === 'wave-hatch'), 'x hatch lines');
    assert.ok(g.children.find(c => c.getAttribute('class') === 'wave-gap'), 'gap double-slash');
    const lastStrokeIdx = g.children.findIndex(c => c.getAttribute('class') === 'wave-stroke');
    const firstLblIdx = g.children.findIndex(c => c.getAttribute('class') === 'wave-lbl');
    assert.ok(firstLblIdx > lastStrokeIdx, 'segment labels render on top of waveform strokes');
  });
});

test('svg-renderer & tokens: link z:top, style:block, labelRotate, labelBg, and route-only token chaining', () => {
  withMockDocument(() => {
    const layers = { links: makeMockEl('g'), linksTop: makeMockEl('g'), tokens: makeMockEl('g') };
    const kinds = { c1: { slot: 1 } };
    const gMap = {};
    const wireMap = {};
    const nA = { id: 'a', type: 'node', _box: { x: 0, y: 0, w: 60, h: 40 } };
    const nB = { id: 'b', type: 'node', _box: { x: 200, y: 0, w: 60, h: 40 } };
    const lTop = {
      id: 'lTop',
      type: 'link',
      kind: 'c1',
      style: 'block',
      z: 'top',
      route: [[200, 100], [50, 100]], // right-to-left -> 180 deg must normalize to 0 deg upright!
      label: 'DMA_{0}',
      labelRotate: true,
      labelBg: true,
    };
    const lSeg1 = { id: 'r1', type: 'link', kind: 'c1', route: [[0, 200], [100, 200]] };
    const lSeg2 = { id: 'r2', type: 'link', kind: 'c1', route: [[200, 200], [100, 200]] }; // reversed touching at (100,200)!
    const idx = { a: nA, b: nB, lTop, r1: lSeg1, r2: lSeg2 };
    const ctx = { layers, idx, kinds, base: 16, gMap, wireMap };

    drawLink(ctx, lTop);
    assert.equal(layers.linksTop.children.length, 1, 'z:top link renders into L-links-top');
    assert.equal(layers.links.children.length, 0);
    assert.ok(gMap.lTop.classList.contains('s-block'));
    assert.ok(gMap.lTop.children.find(c => c.getAttribute('class') === 'wire block'), 'block style draws unified wire.block');
    assert.equal(gMap.lTop.children.some(c => c.getAttribute('class') === 'arrow'), false, 'block link omits separate triangle arrow');
    const bgIdx = gMap.lTop.children.findIndex(c => c.getAttribute('class') === 'llbl-bg');
    const lblIdx = gMap.lTop.children.findIndex(c => c.getAttribute('class') === 'llbl');
    assert.ok(bgIdx >= 0 && lblIdx === bgIdx + 1, 'llbl-bg renders immediately before llbl');
    const rot = gMap.lTop.children[lblIdx].getAttribute('transform');
    assert.ok(rot && /^rotate\(0 /.test(rot), `180deg tangent normalizes to upright 0deg (got ${rot})`);

    // Multi-hop geometric route-only token chaining via routesById
    drawLink(ctx, lSeg1);
    drawLink(ctx, lSeg2);
    // Provide accurate geometric getPointAtLength mocks for r1 and r2
    wireMap.r1.getTotalLength = () => 100;
    wireMap.r1.getPointAtLength = d => ({ x: d, y: 200 });
    wireMap.r2.getTotalLength = () => 100;
    wireMap.r2.getPointAtLength = d => ({ x: 200 - d, y: 200 });

    const tok = buildStepToken(
      { layer: layers.tokens, idx, wireMap, vb: { x: 0, y: 0, w: 300, h: 300 }, base: 16 },
      { via: ['r1', 'r2'], text: 'PKT' }
    );
    assert.ok(tok, 'token builds across standalone route-only links');
    const pStart = tok.at(0);
    const pMid = tok.at(0.5);
    const pEnd = tok.at(1);
    assert.ok(Math.abs(pStart[0] - 0) < 1 && Math.abs(pMid[0] - 100) < 1 && Math.abs(pEnd[0] - 200) < 1, 'second reversed link auto-flips to run 0 -> 100 -> 200 smoothly');
  });
});

test('notes: leader-aware auto-placer avoids crossing unrelated visible text and tags data-at', () => {
  withMockDocument(() => {
    // Anchor node at center (200, 140). Blocking visible label directly above it at (200, 80).
    // Even with preferred side: 'top', note must avoid leader crossing that visible label!
    const anchor = { id: 'a1', type: 'node', label: 'Anchor', _box: { x: 160, y: 120, w: 80, h: 40 } };
    const blocker = { id: 'lblBlk', type: 'label', text: 'Important Label', x: 200, y: 92, _box: { x: 140, y: 74, w: 120, h: 24 } };
    const data = { elements: [anchor, blocker] };
    const idx = { a1: anchor, lblBlk: blocker };
    const gMap = { a1: makeMockEl('g'), lblBlk: makeMockEl('g') };
    const txtMap = {
      a1: { t: makeMockEl('text'), cur: 'Anchor', size: 14, x: 200, y: 140, sub: null, vertical: false },
      lblBlk: { t: makeMockEl('text'), cur: 'Important Label', size: 14, x: 200, y: 92, plain: true },
    };
    const layer = makeMockEl('g');
    renderStepNotes(
      {
        svg: makeMockEl('svg'),
        layer,
        data,
        idx,
        gMap,
        wireMap: {},
        txtMap,
        tokenBoxes: [],
        vb: { x: 0, y: 0, w: 500, h: 320 },
        base: 14,
      },
      [{ at: 'a1', text: 'Callout', side: 'top' }]
    );

    const noteG = layer.children[0];
    assert.equal(noteG.getAttribute('data-at'), 'a1', 'note <g> must carry data-at attribute');
    const lead = noteG.children.find(c => c.tagName === 'line' && c.getAttribute('class') === 'lead');
    if (lead) {
      const x1 = Number(lead.getAttribute('x1'));
      const y1 = Number(lead.getAttribute('y1'));
      const x2 = Number(lead.getAttribute('x2'));
      const y2 = Number(lead.getAttribute('y2'));
      assert.equal(
        segHitsBox(x1, y1, x2, y2, blocker._box, -1),
        false,
        'leader segment must not cross unrelated visible text box'
      );
    }
  });
});

test('component & glossary: context group expansion, 4-hop attach + m-off isolation, legend filtering, reverse flow, and normalized glossary', () => {
  withMockDocument(() => {
    // 1. Glossary lookup: normalizes \n -> space, rich markers, and falls back to glossary[e.kind]
    const gNode = makeMockEl('g');
    const gWave = makeMockEl('g');
    const tipEl = makeMockEl('div');
    attachGlossaryTooltips(
      {
        elements: [
          { id: 'n1', type: 'node', label: 'TX\nPHY_{0}', kind: 'phy' },
          { id: 'w1', type: 'wave', label: 'CLK', kind: 'clkKind' },
        ],
      },
      { n1: gNode, w1: gWave },
      { phy: { slot: 1, name: 'PHY' }, clkKind: { slot: 2, name: 'Clock' } },
      { 'TX PHY0': 'Transmit PHY lane 0', clkKind: 'Differential clock rail' },
      tipEl,
      () => {}
    );
    assert.equal(gNode.getAttribute('data-tip'), 'TX PHY0', 'multiline + rich label matches normalized glossary');
    assert.equal(gWave.getAttribute('data-tip'), 'CLK', 'wave falls back to glossary[e.kind]');

    // 2. Full <dg-player> component step state & legend test in a minimal mock customElement host
    const registry = new Map();
    const mkShadow = () => {
      const els = {
        '.title': makeMockEl('span'),
        '.src': makeMockEl('span'),
        '.seg': makeMockEl('div'),
        '.orig-btn': makeMockEl('button'),
        '.summary': makeMockEl('div'),
        '.legend': makeMockEl('div'),
        '.stage': makeMockEl('div'),
        'svg.dg': makeMockEl('svg'),
        '.tip': makeMockEl('div'),
        '.orig': makeMockEl('div'),
        '.orig img': makeMockEl('img'),
        '.err': makeMockEl('div'),
        '.idx': makeMockEl('span'),
        '.ctitle': makeMockEl('span'),
        '.tag': makeMockEl('span'),
        '.say': makeMockEl('div'),
        '.ref': makeMockEl('div'),
        '.prev': makeMockEl('button'),
        '.play': makeMockEl('button'),
        '.next': makeMockEl('button'),
        '.dots': makeMockEl('div'),
        '.hint': makeMockEl('span'),
      };
      return {
        innerHTML: '',
        querySelector: s => els[s] || null,
        addEventListener() {},
      };
    };
    class MockHTMLElement {
      constructor() {
        this._attrs = new Map();
        this.isConnected = true;
      }
      attachShadow() { return mkShadow(); }
      getAttribute(k) { return this._attrs.has(k) ? this._attrs.get(k) : null; }
      setAttribute(k, v) { this._attrs.set(k, String(v)); }
      hasAttribute(k) { return this._attrs.has(k); }
      addEventListener() {}
      removeEventListener() {}
      dispatchEvent() {}
      querySelector() { return null; }
    }
    const prevCustomEvent = globalThis.CustomEvent;
    globalThis.CustomEvent = class CustomEvent {
      constructor(type, init) { this.type = type; this.detail = init && init.detail; }
    };
    try {
      const mockWin = {
        HTMLElement: MockHTMLElement,
        customElements: {
          get: name => registry.get(name),
          define: (name, ctor) => registry.set(name, ctor),
        },
      };
      const PlayerCtor = defineDgPlayer(mockWin);
      const p = new PlayerCtor();
      p.setAttribute('still', '');
      p.connectedCallback();

      p.data = {
        title: 'Universal Player Test',
        kinds: {
          linkOnly: { slot: 1, name: 'LinkOnly' },
          mixed: { slot: 2, name: 'MixedNodeAndLink' },
          tagOnly: { slot: 3, name: 'TagOnlyHiddenFromLegend' },
          hiddenKind: { slot: 4, name: 'HiddenOnly' },
          grpColor: { slot: 5, name: 'ColoredGroup' },
          waveKind: { slot: 6, name: 'WaveTrack' },
        },
        elements: [
          { id: 'outerG', type: 'group', kind: 'grpColor', contains: ['innerG'], x: 0, y: 0, w: 300, h: 200 },
          { id: 'innerG', type: 'group', contains: ['nA'], x: 10, y: 10, w: 120, h: 80 },
          { id: 'nA', type: 'node', kind: 'mixed', label: 'A', x: 20, y: 20, w: 80, h: 40 },
          { id: 'nB', type: 'node', kind: 'mixed', label: 'B', x: 360, y: 20, w: 80, h: 40 },
          { id: 'nTag', type: 'node', shape: 'tag', kind: 'tagOnly', label: 'Tag', x: 360, y: 100, w: 80, h: 30 },
          { id: 'nHid', type: 'node', kind: 'hiddenKind', hidden: true, label: 'H', x: 360, y: 140, w: 60, h: 30 },
          { id: 'w1', type: 'wave', kind: 'waveKind', x: 40, y: 240, h: 30, segments: [{ type: 'high', w: 60 }] },
          // Link of kind "mixed" placed BEFORE/alongside nodes to verify box swatch takes priority over line!
          { id: 'l1', type: 'link', kind: 'mixed', from: 'nA.right', to: 'nB.left' },
          { id: 'l2', type: 'link', kind: 'linkOnly', from: 'nB.left', to: 'nA.right' },
          // 4-hop attach chain + 2-node cycle
          { id: 'att1', type: 'label', attach: 'nB', x: 360, y: 10, text: 'hop1' },
          { id: 'att2', type: 'label', attach: 'att1', x: 360, y: 10, text: 'hop2' },
          { id: 'att3', type: 'label', attach: 'att2', x: 360, y: 10, text: 'hop3' },
          { id: 'att4', type: 'label', attach: 'att3', x: 360, y: 10, text: 'hop4' },
          { id: 'cyc1', type: 'label', attach: 'cyc2', x: 10, y: 10, text: 'c1' },
          { id: 'cyc2', type: 'label', attach: 'cyc1', x: 20, y: 10, text: 'c2' },
        ],
        scenes: [
          {
            id: 'main',
            steps: [
              {
                title: 'Step 1',
                say: 'Test context, attach, flow reverse, and m-off',
                focus: ['nB'],
                context: ['outerG'],
                flow: ['l1', { id: 'l2', reverse: true }],
                mark: { nB: 'off', nA: 'danger' },
              },
              {
                title: 'Step 2',
                say: 'Hide nB propagates 4 hops',
                hide: ['nB'],
                mark: { nB: 'danger' },
              },
            ],
          },
        ],
      };

      // Verify legend swatches
      const legendHtml = p.$.legend.innerHTML;
      assert.ok(legendHtml.includes('class=""') && legendHtml.includes('LinkOnly'), 'link-only kind gets line swatch');
      assert.ok(legendHtml.includes('class="box"') && legendHtml.includes('MixedNodeAndLink'), 'mixed kind gets box swatch');
      assert.ok(legendHtml.includes('ColoredGroup'), 'colored group kind included in legend');
      assert.ok(legendHtml.includes('WaveTrack'), 'wave kind included in legend');
      assert.equal(legendHtml.includes('TagOnlyHiddenFromLegend'), false, 'uncolored tag-only kind omitted from legend');
      assert.equal(legendHtml.includes('HiddenOnly'), false, 'hidden-only kind omitted from legend');

      // Step 0 checks:
      // 1) context: ['outerG'] expands recursively to innerG and nA (NOT dimmed!)
      assert.equal(p._g.outerG.classList.contains('is-dim'), false);
      assert.equal(p._g.innerG.classList.contains('is-dim'), false, 'nested group inside context group stays un-dimmed');
      assert.equal(p._g.nA.classList.contains('is-dim'), false, 'leaf node inside nested context group stays un-dimmed');
      assert.equal(p._g.w1.classList.contains('is-dim'), true, 'unrelated wave dims');

      // 2) 4-hop attach inherits focus, does NOT inherit mark: "off"
      assert.equal(p._g.nB.classList.contains('is-focus'), true);
      assert.equal(p._g.nB.classList.contains('m-off'), true);
      for (const id of ['att1', 'att2', 'att3', 'att4']) {
        assert.equal(p._g[id].classList.contains('is-focus'), true, `${id} inherits focus through 4-hop attach chain`);
        assert.equal(p._g[id].classList.contains('m-off'), false, `${id} must NOT inherit mark: "off"`);
      }

      // 3) flow reverse class
      assert.equal(p._g.l1.classList.contains('is-flow'), true);
      assert.equal(p._g.l1.classList.contains('is-flow-rev'), false);
      assert.equal(p._g.l2.classList.contains('is-flow'), true);
      assert.equal(p._g.l2.classList.contains('is-flow-rev'), true);

      // Step 1 checks: hidden + non-off mark propagate through 4-hop attach chain
      p.goto(0, 1);
      for (const id of ['nB', 'att1', 'att2', 'att3', 'att4']) {
        assert.equal(p._g[id].classList.contains('is-hidden'), true, `${id} inherits hidden through 4-hop attach chain`);
        assert.equal(p._g[id].classList.contains('m-danger'), true, `${id} inherits non-off danger mark`);
      }
    } finally {
      if (prevCustomEvent === undefined) delete globalThis.CustomEvent;
      else globalThis.CustomEvent = prevCustomEvent;
    }
  });
});

test('P0 effects: styles, semantic token tones, chained relay cycle & finite settling, trail:"auto"/visited, and persistent .is-changed', () => {
  // 1. Styles contract
  assert.ok(PLAYER_STYLES.includes('--_visited: var(--dg-visited, 0.56);'));
  assert.ok(PLAYER_STYLES.includes(':host([chrome=static]) .cap, :host([chrome=static]) .ctl{ display:none; }'));
  assert.ok(PLAYER_STYLES.includes('.el.is-visited{ opacity:var(--_visited); }'));
  assert.ok(PLAYER_STYLES.includes('.node.is-changed .shape{'));
  assert.ok(PLAYER_STYLES.includes('.token.t-ok rect, .token.t-ok circle{ fill:var(--_ok); }'));
  assert.ok(PLAYER_STYLES.includes('.token.t-danger rect, .token.t-danger circle{ fill:var(--_danger); }'));
  assert.ok(PLAYER_STYLES.includes('.token.t-kind rect, .token.t-kind circle{ fill:var(--k); }'));
  assert.ok(PLAYER_STYLES.includes('.token.t-ok text, .token.t-danger text, .token.t-kind text{ fill:var(--_on-solid); }'));

  // 2. Pure scheduler: chained relay (`after`) shares one synchronized groupCycle (zero loop drift!)
  const sched = computeTokenSchedule([
    { dur: 1000, pause: 650, delay: 0, after: null, maxRuns: Infinity },
    { dur: 1500, pause: 650, delay: 200, after: 0, maxRuns: Infinity },
    { dur: 800, pause: 650, delay: 0, after: null, maxRuns: 1 },
  ]);
  assert.equal(sched[0].startOffset, 0);
  assert.equal(sched[1].startOffset, 1200); // 0 + 1000 + 200
  assert.equal(sched[0].groupCycle, 3350);  // (1200 + 1500) + 650
  assert.equal(sched[1].groupCycle, 3350);  // shared synchronized cycle!
  assert.equal(sched[0].relStart, 0);
  assert.equal(sched[1].relStart, 1200);
  assert.equal(sched[2].groupCycle, 1450);  // independent token keeps own cycle
  assert.equal(sched[2].settleAt, 800);

  // 3. Token tones + finite settling + rAF shutdown in renderStepTokens
  withMockDocument(() => {
    const layer = makeMockEl('g');
    const l1 = { id: 'l1', type: 'link', kind: 'k1', route: [[0, 50], [200, 50]] };
    const l2 = { id: 'l2', type: 'link', kind: 'k2', route: [[200, 50], [400, 50]] };
    const idx = { l1, l2 };
    const wireMap = {
      l1: { getTotalLength: () => 200, getPointAtLength: d => ({ x: d, y: 50 }) },
      l2: { getTotalLength: () => 200, getPointAtLength: d => ({ x: 200 + d, y: 50 }) },
    };
    const kinds = { k1: { slot: 1 }, k2: { slot: 3 } };
    const baseCtx = {
      svg: makeMockEl('svg'),
      layer,
      data: { elements: [l1, l2] },
      idx,
      kinds,
      gMap: { l1: makeMockEl('g'), l2: makeMockEl('g') },
      wireMap,
      txtMap: {},
      vb: { x: 0, y: 0, w: 500, h: 120 },
      base: 14,
    };

    // Build tokens with tones
    const tOk = buildStepToken(baseCtx, { via: ['l1'], text: 'ACK', tone: 'ok', once: true });
    const tBad = buildStepToken(baseCtx, { via: ['l1'], text: 'NAK', tone: 'danger' });
    const tKind = buildStepToken(baseCtx, { via: ['l2'], text: 'DATA', tone: 'kind' });
    assert.ok(tOk.g.classList.contains('t-ok'));
    assert.ok(tBad.g.classList.contains('t-danger'));
    assert.ok(tKind.g.classList.contains('t-kind'));
    assert.equal(tKind.g.style.getPropertyValue('--k'), 'var(--_c3)');

    // Live finite relay settles visibly at opacity 1 and cancels rAF when complete
    const prevPerf = globalThis.performance;
    const prevRaf = globalThis.requestAnimationFrame;
    const prevCancel = globalThis.cancelAnimationFrame;
    let fakeNow = 1000;
    let pendingCb = null;
    let rafCount = 0;
    globalThis.performance = { now: () => fakeNow };
    globalThis.requestAnimationFrame = cb => { pendingCb = cb; return ++rafCount; };
    globalThis.cancelAnimationFrame = () => { pendingCb = null; };
    try {
      const ctrl = renderStepTokens({ ...baseCtx, still: false }, [
        { via: ['l1'], text: 'REQ', tone: 'ok', dur: 1.0, once: true },
        { via: ['l2'], text: 'ACK', tone: 'kind', dur: 1.0, after: 0, once: true },
      ]);
      assert.equal(ctrl.tokenBoxes.length, 2);
      assert.equal(layer.children.length, 2);
      const [g0, g1] = layer.children;

      // At t = 1500ms (0.5s): token 0 traveling, token 1 waiting (opacity 0)
      let cb = pendingCb; pendingCb = null; cb(1500);
      assert.equal(Number(g0.style.opacity), 1);
      assert.equal(Number(g1.style.opacity), 0);
      assert.ok(pendingCb, 'rAF continues while tokens are active');

      // At t = 2500ms (1.5s): token 0 settled at opacity 1, token 1 traveling at opacity 1
      cb = pendingCb; pendingCb = null; cb(2500);
      assert.equal(Number(g0.style.opacity), 1);
      assert.equal(Number(g1.style.opacity), 1);
      assert.ok(pendingCb, 'rAF continues while token 1 is still active');

      // At t = 3100ms (2.1s): both finite tokens settled visibly at opacity 1 AND rAF stops!
      cb = pendingCb; pendingCb = null; cb(3100);
      assert.equal(Number(g0.style.opacity), 1);
      assert.equal(Number(g1.style.opacity), 1);
      assert.equal(pendingCb, null, 'rAF must stop once all finite tokens settle');
    } finally {
      globalThis.performance = prevPerf;
      globalThis.requestAnimationFrame = prevRaf;
      globalThis.cancelAnimationFrame = prevCancel;
    }

    // 4. Component-level trail:"auto", step.visited, and persistent .is-changed
    const registry = new Map();
    const mkShadow = () => {
      const els = {
        '.title': makeMockEl('span'), '.src': makeMockEl('span'), '.seg': makeMockEl('div'),
        '.orig-btn': makeMockEl('button'), '.summary': makeMockEl('div'), '.legend': makeMockEl('div'),
        '.stage': makeMockEl('div'), 'svg.dg': makeMockEl('svg'), '.tip': makeMockEl('div'),
        '.orig': makeMockEl('div'), '.orig img': makeMockEl('img'), '.err': makeMockEl('div'),
        '.idx': makeMockEl('span'), '.ctitle': makeMockEl('span'), '.tag': makeMockEl('span'),
        '.say': makeMockEl('div'), '.ref': makeMockEl('div'), '.prev': makeMockEl('button'),
        '.play': makeMockEl('button'), '.next': makeMockEl('button'), '.dots': makeMockEl('div'),
        '.hint': makeMockEl('span'),
      };
      return { innerHTML: '', querySelector: s => els[s] || null, addEventListener() {} };
    };
    class MockHTMLElement {
      constructor() { this._attrs = new Map(); this.isConnected = true; }
      attachShadow() { return mkShadow(); }
      getAttribute(k) { return this._attrs.has(k) ? this._attrs.get(k) : null; }
      setAttribute(k, v) { this._attrs.set(k, String(v)); }
      hasAttribute(k) { return this._attrs.has(k); }
      addEventListener() {}
      removeEventListener() {}
      dispatchEvent() {}
      querySelector() { return null; }
    }
    const prevCE = globalThis.CustomEvent;
    globalThis.CustomEvent = class CustomEvent {
      constructor(type, init) { this.type = type; this.detail = init && init.detail; }
    };
    try {
      const PlayerCtor = defineDgPlayer({
        HTMLElement: MockHTMLElement,
        customElements: { get: n => registry.get(n), define: (n, c) => registry.set(n, c) },
      });
      const p = new PlayerCtor();
      p.setAttribute('still', '');
      p.connectedCallback();
      p.data = {
        title: 'P0 Component Test',
        kinds: { k1: { slot: 1 } },
        elements: [
          { id: 'n1', type: 'node', kind: 'k1', label: '0', x: 10, y: 10, w: 60, h: 40 },
          { id: 'n2', type: 'node', kind: 'k1', label: '0', x: 120, y: 10, w: 60, h: 40 },
          { id: 'n3', type: 'node', kind: 'k1', label: '0', x: 230, y: 10, w: 60, h: 40 },
          { id: 'lbl1', type: 'label', text: 'Idle', x: 10, y: 80 },
        ],
        scenes: [
          {
            id: 'main',
            trail: 'auto',
            steps: [
              { title: 'Overview', say: 'Step 0 overview (no focus).' },
              { title: 'Step 1', say: 'Focus n1 and mutate n1.', focus: ['n1'], set: { n1: '1', lbl1: 'Bit=1' } },
              { title: 'Step 2', say: 'Focus n2; n1 is visited; n3 is dim.', focus: ['n2'] },
              { title: 'Step 3', say: 'Explicit visited override.', focus: ['n3'], visited: ['lbl1'] },
            ],
          },
        ],
      };

      // Step 0 overview: nothing visited, nothing dimmed, nothing changed
      assert.equal(p._g.n1.classList.contains('is-visited'), false);
      assert.equal(p._g.n1.classList.contains('is-dim'), false);
      assert.equal(p._g.n1.classList.contains('is-changed'), false);

      // Step 1: n1 focused + changed, lbl1 changed (and kept undimmed via ctx!), n2 & n3 dimmed
      p.goto(0, 1);
      assert.equal(p._g.n1.classList.contains('is-focus'), true);
      assert.equal(p._g.n1.classList.contains('is-changed'), true);
      assert.equal(p._g.lbl1.classList.contains('is-changed'), true);
      assert.equal(p._g.lbl1.classList.contains('is-dim'), false, 'set targets stay readable (not dimmed)');
      assert.equal(p._g.n2.classList.contains('is-dim'), true);

      // Step 2: n2 focused; n1 is VISITED (and NOT dimmed!); n3 is DIMMED; .is-changed cleared!
      p.goto(0, 2);
      assert.equal(p._g.n2.classList.contains('is-focus'), true);
      assert.equal(p._g.n2.classList.contains('is-visited'), false);
      assert.equal(p._g.n1.classList.contains('is-visited'), true, 'prior focused n1 enters visited tier');
      assert.equal(p._g.n1.classList.contains('is-dim'), false, 'visited omits is-dim so notes avoid it');
      assert.equal(p._g.n3.classList.contains('is-dim'), true, 'unseen n3 stays dimmed');
      assert.equal(p._g.n1.classList.contains('is-changed'), false);
      assert.equal(p._g.lbl1.classList.contains('is-changed'), false);

      // Stateless jump directly from step 0 -> step 3 produces exact same visited fold + explicit visited
      p.goto(0, 0);
      p.goto(0, 3);
      assert.equal(p._g.n3.classList.contains('is-focus'), true);
      assert.equal(p._g.n1.classList.contains('is-visited'), true);
      assert.equal(p._g.n2.classList.contains('is-visited'), true);
      assert.equal(p._g.lbl1.classList.contains('is-visited'), true);
      assert.equal(p._g.lbl1.classList.contains('is-dim'), false);
    } finally {
      if (prevCE === undefined) delete globalThis.CustomEvent;
      else globalThis.CustomEvent = prevCE;
    }
  });
});

test('P1 overlays: computeRegionBox (guides/nodes + vb clamp), renderStepRegions, and collision-avoidant renderStepBadges', () => {
  // 1. Styles contract
  assert.ok(PLAYER_STYLES.includes('.region rect{'));
  assert.ok(PLAYER_STYLES.includes('.region.is-dashed rect{ stroke-dasharray:6 4; }'));
  assert.ok(PLAYER_STYLES.includes('.region.t-ok rect{'));
  assert.ok(PLAYER_STYLES.includes('.region.t-danger rect{'));
  assert.ok(PLAYER_STYLES.includes('.region.t-kind rect{'));
  assert.ok(PLAYER_STYLES.includes('.badge rect{ fill:var(--_token-bg);'));
  assert.ok(PLAYER_STYLES.includes('.badge.t-ok rect{ fill:var(--_ok); }'));
  assert.ok(PLAYER_STYLES.includes('.badge.t-danger rect{ fill:var(--_danger); }'));
  assert.ok(PLAYER_STYLES.includes('.badge.t-kind rect{ fill:var(--k); }'));

  // 2. Pure union bbox across guide links + nodes, clamped inside viewBox
  const vb = { x: 0, y: 0, w: 400, h: 240 };
  const idx = {
    g_t1: { id: 'g_t1', type: 'link', kind: 'k1', _wirePts: [[100, 20], [100, 200]] },
    g_t2: { id: 'g_t2', type: 'link', kind: 'k1', _wirePts: [[220, 20], [220, 200]] },
    nEdge: { id: 'nEdge', type: 'node', kind: 'k2', _box: { x: 2, y: 2, w: 60, h: 40 } },
    nNarrow: { id: 'nNarrow', type: 'node', sharp: true, kind: 'k1', label: 'C15', _box: { x: 120, y: 90, w: 40, h: 40 } },
    nAdj: { id: 'nAdj', type: 'node', sharp: true, kind: 'k1', label: 'C14', _box: { x: 160, y: 90, w: 40, h: 40 } },
  };
  const winBox = computeRegionBox(['g_t1', 'g_t2'], idx, vb, 6);
  assert.deepEqual(winBox, { x: 94, y: 14, w: 132, h: 192 });

  // Clamping prevents viewBox clipping even with huge pad
  const clamped = computeRegionBox(['nEdge'], idx, vb, 30);
  assert.equal(clamped.x, 2);
  assert.equal(clamped.y, 2);
  assert.ok(clamped.x + clamped.w <= vb.w - 2);
  assert.ok(clamped.y + clamped.h <= vb.h - 2);

  // 3. renderStepRegions & renderStepBadges in mock DOM
  withMockDocument(() => {
    const regLayer = makeMockEl('g');
    const bdLayer = makeMockEl('g');
    const kinds = { k1: { slot: 1 }, k2: { slot: 3 } };
    const regBoxes = renderStepRegions(
      { layer: regLayer, idx, kinds, vb },
      [
        { of: ['g_t1', 'g_t2'], tone: 'kind', pad: 6, dashed: true },
        { of: ['nEdge'], tone: 'danger', pad: 4 },
      ]
    );
    assert.equal(regBoxes.length, 2);
    assert.equal(regLayer.children.length, 2);
    assert.ok(regLayer.children[0].classList.contains('region'));
    assert.ok(regLayer.children[0].classList.contains('t-kind'));
    assert.ok(regLayer.children[0].classList.contains('is-dashed'));
    assert.equal(regLayer.children[0].style.getPropertyValue('--k'), 'var(--_c1)');
    assert.ok(regLayer.children[1].classList.contains('t-danger'));

    // Badges on narrow flush sharp cells lift cleanly outside cell and do not overlap each other
    const gMap = {
      nEdge: makeMockEl('g'),
      nNarrow: makeMockEl('g'),
      nAdj: makeMockEl('g'),
    };
    const txtMap = {
      nEdge: { t: makeMockEl('text'), cur: 'Edge', size: 14, x: 32, y: 22, sub: null, vertical: false },
      nNarrow: { t: makeMockEl('text'), cur: 'C15', size: 14, x: 140, y: 110, sub: null, vertical: false },
      nAdj: { t: makeMockEl('text'), cur: 'C14', size: 14, x: 180, y: 110, sub: null, vertical: false },
    };
    const bdBoxes = renderStepBadges(
      {
        svg: makeMockEl('svg'),
        layer: bdLayer,
        data: { elements: [idx.nEdge, idx.nNarrow, idx.nAdj] },
        idx,
        kinds,
        gMap,
        wireMap: {},
        txtMap,
        tokenBoxes: [],
        vb,
        base: 15,
      },
      [
        { at: 'nNarrow', corner: 'tl', tone: 'ok' },
        { at: 'nAdj', text: '2', corner: 'tl', tone: 'kind' },
        { at: 'nEdge', text: '3', corner: 'br', tone: 'danger' },
      ]
    );
    assert.equal(bdBoxes.length, 3);
    assert.equal(bdLayer.children.length, 3);
    assert.equal(bdLayer.children[0].textContent, '1', 'omitted text auto-numbers 1-based');
    assert.ok(bdLayer.children[0].classList.contains('t-ok'));
    assert.ok(bdLayer.children[1].classList.contains('t-kind'));
    assert.equal(bdLayer.children[1].style.getPropertyValue('--k'), 'var(--_c1)');
    assert.ok(bdLayer.children[2].classList.contains('t-danger'));
    // Narrow cell badge lifts outside vertical cell bounds so it doesn't sit over "C15"
    assert.ok(
      bdBoxes[0].y + bdBoxes[0].h <= idx.nNarrow._box.y + 4 || bdBoxes[0].y >= idx.nNarrow._box.y + idx.nNarrow._box.h - 4,
      'narrow sharp cell badge lifts cleanly above or below cell'
    );
    // All badges stay strictly inside vb and never overlap each other
    for (let i = 0; i < bdBoxes.length; i++) {
      const b = bdBoxes[i];
      assert.ok(b.x >= vb.x && b.y >= vb.y && b.x + b.w <= vb.x + vb.w && b.y + b.h <= vb.y + vb.h);
      for (let j = i + 1; j < bdBoxes.length; j++) {
        const o = bdBoxes[j];
        const ox = Math.min(b.x + b.w, o.x + o.w) - Math.max(b.x, o.x);
        const oy = Math.min(b.y + b.h, o.y + o.h) - Math.max(b.y, o.y);
        assert.ok(!(ox > 0 && oy > 0), `badges ${i} and ${j} must not overlap`);
      }
    }
  });
});

test('P2: manual zoom/pan/reset UI and single-pass link stroke trace', () => {
  // 1. Styles contract
  assert.ok(PLAYER_STYLES.includes('.zoom-ctl{'));
  assert.ok(PLAYER_STYLES.includes('.stage.is-zoomed{ overflow:hidden; }'));
  assert.ok(PLAYER_STYLES.includes('.stage.is-zoomed svg.dg{ overflow:hidden; cursor:grab; touch-action:none; }'));
  assert.ok(PLAYER_STYLES.includes('.link .trace{'));
  assert.ok(PLAYER_STYLES.includes('.link.is-trace .trace{'));
  assert.ok(PLAYER_STYLES.includes('.link.is-trace.is-trace-rev .trace{ animation-name:dgtrace-rev; }'));
  assert.ok(PLAYER_STYLES.includes('@keyframes dgtrace{'));
  assert.ok(PLAYER_STYLES.includes('@keyframes dgtrace-rev{'));

  withMockDocument(() => {
    const registry = new Map();
    const els = {
      '.title': makeMockEl('span'), '.src': makeMockEl('span'), '.seg': makeMockEl('div'),
      '.z-out': makeMockEl('button'), '.z-reset': makeMockEl('button'), '.z-in': makeMockEl('button'),
      '.orig-btn': makeMockEl('button'), '.summary': makeMockEl('div'), '.legend': makeMockEl('div'),
      '.stage': makeMockEl('div'), 'svg.dg': makeMockEl('svg'), '.tip': makeMockEl('div'),
      '.orig': makeMockEl('div'), '.orig img': makeMockEl('img'), '.err': makeMockEl('div'),
      '.idx': makeMockEl('span'), '.ctitle': makeMockEl('span'), '.tag': makeMockEl('span'),
      '.say': makeMockEl('div'), '.ref': makeMockEl('div'), '.prev': makeMockEl('button'),
      '.play': makeMockEl('button'), '.next': makeMockEl('button'), '.dots': makeMockEl('div'),
      '.hint': makeMockEl('span'),
    };
    els['svg.dg'].getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 400 });
    class MockHTMLElement {
      constructor() { this._attrs = new Map(); this.isConnected = true; }
      attachShadow() { return { innerHTML: '', querySelector: s => els[s] || null, addEventListener() {} }; }
      getAttribute(k) { return this._attrs.has(k) ? this._attrs.get(k) : null; }
      setAttribute(k, v) { this._attrs.set(k, String(v)); }
      hasAttribute(k) { return this._attrs.has(k); }
      addEventListener() {}
      removeEventListener() {}
      dispatchEvent() {}
      querySelector() { return null; }
    }
    const prevCE = globalThis.CustomEvent;
    globalThis.CustomEvent = class CustomEvent {
      constructor(type, init) { this.type = type; this.detail = init && init.detail; }
    };
    try {
      const PlayerCtor = defineDgPlayer({
        HTMLElement: MockHTMLElement,
        customElements: { get: n => registry.get(n), define: (n, c) => registry.set(n, c) },
      });
      const p = new PlayerCtor();
      p.connectedCallback();
      p.data = {
        title: 'P2 Zoom & Trace Test',
        canvas: { w: 800, h: 400, pad: 0 },
        kinds: { k1: { slot: 1 } },
        elements: [
          { id: 'n1', type: 'node', kind: 'k1', label: 'A', x: 40, y: 160, w: 80, h: 40 },
          { id: 'n2', type: 'node', kind: 'k1', label: 'B', x: 640, y: 160, w: 80, h: 40 },
          { id: 'e1', type: 'link', kind: 'k1', dashed: true, from: 'n1.right', to: 'n2.left' },
        ],
        scenes: [
          {
            id: 's1',
            steps: [
              { title: 'Overview', say: 'Full view.' },
              { title: 'Trace Fwd', say: 'Draw e1.', focus: ['n1'], trace: ['e1'] },
              { title: 'Trace Rev', say: 'Draw e1 reverse.', focus: ['n2'], trace: [{ id: 'e1', reverse: true }] },
            ],
          },
          {
            id: 's2',
            steps: [{ title: 'Alt', say: 'Scene 2 resets zoom.' }],
          },
        ],
      };

      // Default zoom state (100%): full viewBox, zOut/zReset disabled
      assert.equal(p.zoom, 1);
      assert.equal(els['svg.dg'].getAttribute('viewBox'), '0 0 800 400');
      assert.equal(els['.z-reset'].textContent, '100%');
      assert.equal(els['.z-reset'].disabled, true);
      assert.equal(els['.z-out'].disabled, true);
      assert.equal(els['.z-in'].disabled, false);
      assert.equal(els['.stage'].classList.contains('is-zoomed'), false);

      // Zoom to 200% centered at (0.5, 0.5) -> viewBox 200 100 400 200
      p.setZoom(2, 0.5, 0.5);
      assert.equal(p.zoom, 2);
      assert.equal(els['svg.dg'].getAttribute('viewBox'), '200 100 400 200');
      assert.equal(els['.z-reset'].textContent, '200%');
      assert.equal(els['.z-reset'].disabled, false);
      assert.equal(els['.z-out'].disabled, false);
      assert.equal(els['.stage'].classList.contains('is-zoomed'), true);

      // Pointer drag right by 100 screen px (= 50 SVG units at 2x) shifts panX from 200 -> 150
      const svgElNode = els['svg.dg'];
      svgElNode.listeners.get('pointerdown')[0]({ button: 0, pointerId: 1, clientX: 300, clientY: 200, preventDefault() {} });
      assert.equal(els['.stage'].classList.contains('is-panning'), true);
      svgElNode.listeners.get('pointermove')[0]({ clientX: 400, clientY: 200 });
      assert.equal(els['svg.dg'].getAttribute('viewBox'), '150 100 400 200');
      svgElNode.listeners.get('pointerup')[0]({ pointerId: 1 });
      assert.equal(els['.stage'].classList.contains('is-panning'), false);

      // Stepping within same scene preserves zoom; switching scene resets zoom to 100%
      p.goto(0, 1);
      assert.equal(p.zoom, 2, 'stepping in same scene preserves user zoom');

      // Step 1 trace checks: .trace path present, dashed wire intact, is-trace set, --_tl set, n2 kept undimmed!
      const linkG = p._g.e1;
      assert.ok(linkG.children.find(c => c.getAttribute('class') === 'trace'), 'link renders dedicated .trace path');
      assert.ok(linkG.children.find(c => c.getAttribute('class') === 'wire dashed'), 'dashed wire stays intact');
      assert.equal(linkG.classList.contains('is-trace'), true);
      assert.equal(linkG.classList.contains('is-trace-rev'), false);
      assert.equal(linkG.style.getPropertyValue('--_tl'), '100');
      assert.equal(p._g.n2.classList.contains('is-dim'), false, 'traced link endpoint stays readable');

      // Step 2 reverse trace
      p.goto(0, 2);
      assert.equal(linkG.classList.contains('is-trace'), true);
      assert.equal(linkG.classList.contains('is-trace-rev'), true);

      // Switching scene clears trace & resets zoom back to 100%
      p.goto(1, 0);
      assert.equal(p.zoom, 1, 'switching scene resets zoom to 100%');
      assert.equal(els['svg.dg'].getAttribute('viewBox'), '0 0 800 400');
      assert.equal(linkG.classList.contains('is-trace'), false);
    } finally {
      if (prevCE === undefined) delete globalThis.CustomEvent;
      else globalThis.CustomEvent = prevCE;
    }
  });
});

test('svg-renderer v3.7: drawGroup renders <path class="frame"> for rectilinear contour and drawLink tags data-from/data-to', () => {
  withMockDocument(() => {
    const layers = {
      groups: makeMockEl('g'),
      links: makeMockEl('g'),
      linksTop: makeMockEl('g'),
      nodes: makeMockEl('g'),
      labels: makeMockEl('g'),
    };
    const gMap = {};
    const wireMap = {};
    const n1 = { id: 'n1', type: 'node', _box: { x: 20, y: 20, w: 80, h: 40 } };
    const n2 = { id: 'n2', type: 'node', _box: { x: 180, y: 20, w: 80, h: 40 } };
    const gContour = {
      id: 'gContour',
      type: 'group',
      kind: 'k1',
      border: 'dashed',
      label: 'L-Set',
      labelPos: 'top-left',
      contour: 'M16 14 L266 14 A6 6 0 0 1 272 20 L272 66 Z',
      _box: { x: 10, y: 14, w: 262, h: 58 },
    };
    const ctx = {
      layers,
      idx: { n1, n2, gContour },
      kinds: { k1: { slot: 1, name: 'K1' } },
      base: 16,
      gMap,
      wireMap,
      txtMap: {},
    };
    drawGroup(ctx, gContour);
    const framePath = gMap.gContour.children.find(c => c.getAttribute('class') === 'frame');
    assert.ok(framePath, 'group renders .frame element');
    assert.equal(framePath.tagName, 'path', 'group with contour renders <path class="frame"> instead of <rect>');
    assert.equal(framePath.getAttribute('d'), gContour.contour);

    drawLink(ctx, { id: 'lnk1', type: 'link', from: 'n1.right', to: 'n2.left' });
    assert.equal(gMap.lnk1.getAttribute('data-from'), 'n1');
    assert.equal(gMap.lnk1.getAttribute('data-to'), 'n2');

    // Orthogonal multi-segment wire renders smoothstep Q rounded corners
    drawLink(ctx, { id: 'lnkOrtho', type: 'link', route: [[20, 40], [20, 100], [100, 100]], arrow: 'end' });
    const orthoWire = gMap.lnkOrtho.children.find(c => c.getAttribute('class') === 'wire');
    assert.ok(orthoWire.getAttribute('d').includes(' Q20 100 '), 'orthogonal 90° bend > 10px uses smoothstep Q corner');

    // Labeled `xor` node leaves center text cutout on `.xor-cross` (4 rim ticks instead of slicing through text)
    const xorLabeled = { id: 'xorLbl', type: 'node', shape: 'xor', label: 'CRC 校验', _box: { x: 20, y: 140, w: 96, h: 52 } };
    ctx.idx.xorLbl = xorLabeled;
    drawNode(ctx, xorLabeled);
    const crossEl = gMap.xorLbl.children.find(c => c.getAttribute('class') === 'xor-cross');
    assert.ok(crossEl, 'labeled xor renders .xor-cross');
    const moveCount = (crossEl.getAttribute('d').match(/M/g) || []).length;
    assert.equal(moveCount, 4, 'labeled xor splits crosshair into 4 rim ticks around text cutout');

    // Native cubic-Bezier `link.path` (`graphviz` spline pass-through):
    // `.wire` trims cleanly along De Casteljau arc length without flattening to coarse polylines,
    // while `<polygon class="arrow">` lands flush at `(180, 60)` along exact end tangent!
    const bezLink = {
      id: 'lnkBez',
      type: 'link',
      from: 'n1',
      to: 'n2',
      arrow: 'end',
      path: 'M 20 60 C 70 10 130 10 180 60',
    };
    ctx.idx.lnkBez = bezLink;
    drawLink(ctx, bezLink);
    const bezWire = gMap.lnkBez.children.find(c => c.getAttribute('class') === 'wire');
    const bezArrow = gMap.lnkBez.children.find(c => c.getAttribute('class') === 'arrow');
    assert.ok(bezWire && /\bC-?\d/.test(bezWire.getAttribute('d')), 'native link.path renders smooth cubic Bezier .wire');
    assert.equal(bezWire.getAttribute('d').endsWith('180 60'), false, '.wire end is trimmed back from arrowhead tip (180, 60)');
    assert.ok(bezArrow && bezArrow.getAttribute('points').startsWith('180,60 '), 'arrowhead tip sits at exact Bezier end (180, 60)');
    assert.ok(Array.isArray(bezLink._pts) && bezLink._pts.length >= 10, 'sampled _pts populated for hit/label geometry');
  });
});

test('svg-wave v3.8: WaveDrom square-wave clocks, edge arrows, slew-matched transitions, slot colors, and .L-wave-grid ticks', () => {
  withMockDocument(() => {
    const svg = makeMockEl('svg');
    const data = {
      kinds: { clk: { slot: 4 }, bus: { slot: 3 } },
      elements: [
        { id: 'w_clk', type: 'wave', kind: 'clk', label: 'ACLK', x: 100, y: 40, wave: 'P...', ticks: true, tickStart: 1 },
        { id: 'w_sig', type: 'wave', kind: 'bus', label: 'VALID', x: 100, y: 92, wave: '01z0' },
        { id: 'w_bus', type: 'wave', kind: 'bus', label: 'RDATA', x: 100, y: 144, wave: '=5x|', data: ['Beat0', 'SLVERR'] },
        { id: 'e_trig', type: 'link', kind: 'bus', from: 'w_sig@1', to: 'w_bus@1.5', label: 'Valid->Data' },
      ],
    };
    const idx = Object.fromEntries(data.elements.map(e => [e.id, e]));
    const { vb, base } = resolveFallbackGeometry(data, idx);
    const { layers, gMap } = renderDiagramSvg({
      svg,
      data,
      idx,
      kinds: data.kinds,
      gloss: {},
      vb,
      base,
      tipEl: makeMockEl('div'),
      placeTip: () => {},
    });

    // 1. Top-level SVG keeps exact 9 canonical layer groups; .L-wave-grid nests inside L-groups
    assert.equal(svg.children.length, 9);
    const gridG = layers.groups.children.find(c => c.getAttribute('class') === 'L-wave-grid');
    assert.ok(gridG, '.L-wave-grid rendered inside L-groups behind links & nodes');
    const gridLines = gridG.children.filter(c => c.getAttribute('class') === 'wave-grid');
    const tickTexts = gridG.children.filter(c => c.getAttribute('class') === 'wave-tick');
    assert.equal(gridLines.length, 5, '4 cycles -> 5 vertical sampling dashed lines (0..4)');
    assert.deepEqual(tickTexts.map(t => t.textContent), ['1', '2', '3', '4']);

    // 2. True digital square-wave clock (.wave-clk open path without closed Z hexagons + posedge arrows)
    const clkPath = gMap.w_clk.children.find(c => c.getAttribute('class') === 'wave-clk');
    const edgeArr = gMap.w_clk.children.find(c => c.getAttribute('class') === 'wave-edge-arr');
    const hiFill = gMap.w_clk.children.find(c => c.getAttribute('class') === 'wave-hi-fill');
    assert.ok(clkPath && !clkPath.getAttribute('d').includes('Z'), '.wave-clk is a true open square-wave polyline, never closed hexagons');
    assert.ok(edgeArr, 'uppercase P clock renders .wave-edge-arr sampling micro-arrows');
    assert.ok(hiFill, 'clock high half-cycles render .wave-hi-fill pulse tint');

    // 3. Single-bit 0 -> 1 -> z -> 0 renders .wave-hi-fill, .wave-stroke, and dashed .wave-z
    const zStroke = gMap.w_sig.children.find(c => c.getAttribute('class') === 'wave-stroke wave-z');
    assert.ok(zStroke, 'z high-impedance token renders dashed .wave-z centerline');

    // 4. Multi-bit slot '5' overrides --k to var(--_danger), plus .wave-x hatch and .wave-gap break
    const dataPolys = gMap.w_bus.children.filter(c => c.getAttribute('class') === 'wave-data');
    assert.equal(dataPolys.length, 2);
    assert.equal(dataPolys[0].style.getPropertyValue('--k'), '', "'=' beat inherits track --k");
    assert.equal(dataPolys[1].style.getPropertyValue('--k'), 'var(--_danger)', "'5' beat maps to var(--_danger)");
    assert.ok(gMap.w_bus.children.some(c => c.getAttribute('class') === 'wave-hatch'));
    assert.ok(gMap.w_bus.children.some(c => c.getAttribute('class') === 'wave-gap'));

    // 5. Runtime fallback `<waveId>@<cycle>` link renders cubic-Bezier S-curve in L-links-top
    assert.ok(layers.linksTop.children.includes(gMap.e_trig), 'wave timing link defaults to L-links-top');
    const trigWire = gMap.e_trig.children.find(c => c.getAttribute('class') === 'wire');
    assert.ok(trigWire && /\bC-?\d/.test(trigWire.getAttribute('d')), 'runtime wave@cycle fallback emits smooth cubic Bezier');
  });
});

test('v3.9 camera & pulse: adaptive .dots, zero-displacement pulse, computeCameraTarget, rAF controller, and manual zoom yield', () => {
  // 1. Styles: adaptive .dots & zero-displacement pulse (no transform/scale in dgpulse keyframes!)
  assert.ok(PLAYER_STYLES.includes('flex:0 1 22px; min-width:6px;'));
  assert.ok(PLAYER_STYLES.includes('.el.is-pulse{ animation:dgpulse'));
  assert.ok(PLAYER_STYLES.includes('.el.is-pulse, .node.is-pulse .shape, .group.is-pulse .frame, .link.is-pulse .wire{ animation:none; }'));
  const pulseKeyframes = PLAYER_STYLES.match(/@keyframes dgpulse[\s\S]*?(?=@media)/);
  assert.ok(pulseKeyframes && !/transform|scale/i.test(pulseKeyframes[0]), 'pulse animations must NEVER use transform/scale');

  // 2. Pure computeCameraTarget calculations
  const vb = { x: 0, y: 0, w: 1000, h: 500 };
  const idx = {
    n1: { id: 'n1', type: 'node', _box: { x: 60, y: 180, w: 120, h: 60 } },
    n2: { id: 'n2', type: 'node', _box: { x: 760, y: 200, w: 120, h: 60 } },
    e1: { id: 'e1', type: 'link', _wirePts: [[180, 210], [760, 230]] },
  };
  const baseCamCtx = { svg: null, idx, gMap: {}, vb, noteBoxes: [], regionBoxes: [], badgeBoxes: [] };

  // "fit" & empty focus fall back to full viewBox
  assert.deepEqual(computeCameraTarget(baseCamCtx, { camera: 'fit' }, { focus: ['n1'] }), { zoom: 1, panX: 0, panY: 0, dur: 460 });
  assert.deepEqual(computeCameraTarget(baseCamCtx, { camera: 'focus' }, {}), { zoom: 1, panX: 0, panY: 0, dur: 460 });

  // "focus" frames n1 + noteBox inside zoomed viewBox without clipping
  const noteBox = { x: 200, y: 150, w: 110, h: 28 };
  const tFocus = computeCameraTarget({ ...baseCamCtx, noteBoxes: [noteBox] }, { camera: 'focus' }, { focus: ['n1'] });
  assert.ok(tFocus.zoom > 1.5 && tFocus.zoom <= 2.2, `expected zoomed focus (got ${tFocus.zoom})`);
  const camW = vb.w / tFocus.zoom;
  const camH = vb.h / tFocus.zoom;
  assert.ok(tFocus.panX <= 60 && tFocus.panX + camW >= 310, 'focused node and note fit horizontally inside camera');
  assert.ok(tFocus.panY <= 150 && tFocus.panY + camH >= 240, 'focused node and note fit vertically inside camera');

  // Explicit { target, zoom, dur } centers around target & clamps pan inside vb
  const tExplicit = computeCameraTarget(baseCamCtx, {}, { camera: { target: 'n2', zoom: 2.5, dur: 300 } });
  assert.equal(tExplicit.zoom, 2.5);
  assert.equal(tExplicit.dur, 300);
  assert.ok(tExplicit.panX >= 0 && tExplicit.panX <= vb.w - vb.w / 2.5);
  assert.ok(tExplicit.panY >= 0 && tExplicit.panY <= vb.h - vb.h / 2.5);

  // 3. easeInOutCubic & createCameraController rAF interpolation + cancel
  assert.equal(easeInOutCubic(0), 0);
  assert.equal(easeInOutCubic(0.5), 0.5);
  assert.equal(easeInOutCubic(1), 1);

  const prevPerf = globalThis.performance;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCancel = globalThis.cancelAnimationFrame;
  let fakeNow = 100;
  let nextCb = null;
  let rafSeq = 0;
  globalThis.performance = { now: () => fakeNow };
  globalThis.requestAnimationFrame = cb => { nextCb = cb; return ++rafSeq; };
  globalThis.cancelAnimationFrame = () => { nextCb = null; };
  try {
    const ctrl = createCameraController();
    const frames = [];
    ctrl.animateTo({
      vb,
      from: { zoom: 1, panX: 0, panY: 0 },
      to: { zoom: 2, panX: 100, panY: 50 },
      dur: 400,
      instant: false,
      onFrame: (z, px, py) => frames.push({ z, px, py }),
    });
    assert.ok(nextCb, 'rAF scheduled for animated transition');
    let cb = nextCb; nextCb = null; cb(300); // midpoint t=0.5 -> ease=0.5
    assert.equal(frames.length, 1);
    assert.ok(frames[0].z > 1.2 && frames[0].z < 1.6);
    assert.ok(nextCb, 'next rAF scheduled');
    cb = nextCb; nextCb = null; cb(550); // past end -> settles cleanly
    assert.equal(nextCb, null);
    assert.deepEqual(frames[frames.length - 1], { z: 2, px: 100, py: 50 });

    // Cancel aborts mid-flight
    ctrl.animateTo({
      vb,
      from: { zoom: 1, panX: 0, panY: 0 },
      to: { zoom: 2, panX: 200, panY: 100 },
      dur: 400,
      instant: false,
      onFrame: (z, px, py) => frames.push({ z, px, py }),
    });
    assert.ok(nextCb);
    ctrl.cancel();
    assert.equal(nextCb, null);
  } finally {
    globalThis.performance = prevPerf;
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCancel;
  }

  // 4. Full <dg-player> runtime integration: fullViewBox, currentViewBox, pulse, instant still settle, manual zoom yield
  withMockDocument(() => {
    const registry = new Map();
    const els = {
      '.title': makeMockEl('span'), '.src': makeMockEl('span'), '.seg': makeMockEl('div'),
      '.z-out': makeMockEl('button'), '.z-reset': makeMockEl('button'), '.z-in': makeMockEl('button'),
      '.orig-btn': makeMockEl('button'), '.summary': makeMockEl('div'), '.legend': makeMockEl('div'),
      '.stage': makeMockEl('div'), 'svg.dg': makeMockEl('svg'), '.tip': makeMockEl('div'),
      '.orig': makeMockEl('div'), '.orig img': makeMockEl('img'), '.err': makeMockEl('div'),
      '.idx': makeMockEl('span'), '.ctitle': makeMockEl('span'), '.tag': makeMockEl('span'),
      '.say': makeMockEl('div'), '.ref': makeMockEl('div'), '.prev': makeMockEl('button'),
      '.play': makeMockEl('button'), '.next': makeMockEl('button'), '.dots': makeMockEl('div'),
      '.hint': makeMockEl('span'),
    };
    class MockHTMLElement {
      constructor() { this._attrs = new Map(); this.isConnected = true; }
      attachShadow() { return { innerHTML: '', querySelector: s => els[s] || null, addEventListener() {} }; }
      getAttribute(k) { return this._attrs.has(k) ? this._attrs.get(k) : null; }
      setAttribute(k, v) { this._attrs.set(k, String(v)); }
      hasAttribute(k) { return this._attrs.has(k); }
      addEventListener() {}
      removeEventListener() {}
      dispatchEvent() {}
      querySelector() { return null; }
    }
    const prevCE = globalThis.CustomEvent;
    globalThis.CustomEvent = class CustomEvent {
      constructor(type, init) { this.type = type; this.detail = init && init.detail; }
    };
    try {
      const PlayerCtor = defineDgPlayer({
        HTMLElement: MockHTMLElement,
        customElements: { get: n => registry.get(n), define: (n, c) => registry.set(n, c) },
      });
      const p = new PlayerCtor();
      p.setAttribute('still', '');
      p.connectedCallback();
      p.data = {
        title: 'Cinema Camera Player Test',
        canvas: { w: 1000, h: 500, pad: 0 },
        kinds: { k1: { slot: 1 } },
        elements: [
          { id: 'n1', type: 'node', kind: 'k1', label: 'Ingress', x: 60, y: 190, w: 120, h: 60 },
          { id: 'n2', type: 'node', kind: 'k1', label: 'Egress', x: 780, y: 190, w: 120, h: 60 },
          { id: 'e1', type: 'link', kind: 'k1', from: 'n1.right', to: 'n2.left' },
        ],
        scenes: [
          {
            id: 'main',
            camera: 'focus',
            steps: [
              { title: 'Overview', say: 'Full view.', camera: 'fit' },
              { title: 'Focus n1', say: 'Zoom into Ingress.', focus: ['n1'], pulse: ['n2'], notes: [{ at: 'n1', text: 'Ingress' }] },
              { title: 'Pull Back', say: 'Back to full.', camera: 'fit' },
            ],
          },
        ],
      };

      assert.deepEqual(p.fullViewBox, { x: 0, y: 0, w: 1000, h: 500 });
      assert.deepEqual(p.currentViewBox, { x: 0, y: 0, w: 1000, h: 500 });
      assert.equal(p.zoom, 1);

      // Step 1: instant zoom under still, pulse on n2 keeps n2 un-dimmed
      p.goto(0, 1);
      assert.ok(p.zoom > 1.5);
      assert.deepEqual(p.fullViewBox, { x: 0, y: 0, w: 1000, h: 500 });
      assert.ok(p.currentViewBox.w < p.fullViewBox.w);
      assert.equal(p._g.n2.classList.contains('is-pulse'), true);
      assert.equal(p._g.n2.classList.contains('is-dim'), false);

      // Manual zoom yields and updates currentViewBox; stepping to step 2 ("fit") restores declarative camera
      p.setZoom(3, 0.5, 0.5);
      assert.equal(p.zoom, 3);
      assert.equal(p.currentViewBox.w, 333.3);
      p.goto(0, 2);
      assert.equal(p.zoom, 1);
      assert.deepEqual(p.currentViewBox, { x: 0, y: 0, w: 1000, h: 500 });
      assert.equal(p._g.n2.classList.contains('is-pulse'), false);
    } finally {
      if (prevCE === undefined) delete globalThis.CustomEvent;
      else globalThis.CustomEvent = prevCE;
    }
  });
});

test('v3.10 player: sortGroupsForPaint depth order, is-sharp, f-surface/f-solid/on-solid, is-focus fill & s-bar', () => {
  // 1. sortGroupsForPaint guarantees container ancestor paints before nested children regardless of input order
  const gChild = { id: 'gChild', type: 'group', _box: { x: 40, y: 40, w: 80, h: 60 } };
  const gParent = { id: 'gParent', type: 'group', contains: ['gChild'], _box: { x: 10, y: 10, w: 140, h: 120 } };
  const sorted = sortGroupsForPaint([gChild, gParent]);
  assert.deepEqual(sorted.map(g => g.id), ['gParent', 'gChild']);

  // 2. Render SVG verifying sharp groups, semantic surface/solid fills, nested on-solid outside group title & s-bar
  withMockDocument(() => {
    const svg = makeMockEl('svg');
    const data = {
      canvas: { w: 500, h: 360, pad: 10 },
      fontSize: 15,
      kinds: {
        bridge: { slot: 4 },
        neutral: { slot: 'neutral' },
      },
      elements: [
        // Authored inner group BEFORE outer group intentionally to verify paint depth sorting
        {
          id: 'gInner',
          type: 'group',
          border: 'solid',
          fill: 'surface',
          sharp: true,
          label: 'Configuration\nRegisters',
          labelPos: 'top-outside',
          pad: 0,
          contains: ['n1'],
        },
        {
          id: 'gOuter',
          type: 'group',
          kind: 'bridge',
          border: 'solid',
          fill: 'solid',
          sharp: true,
          contentAlign: 'right',
          pad: { top: 44, right: 12, bottom: 38, left: 48 },
          label: 'Bridge Function',
          labelPos: 'bottom',
          contains: ['gInner'],
        },
        { id: 'n1', type: 'node', shape: 'box', sharp: true, fill: 'solid', kind: 'bridge', label: 'Cell', x: 140, y: 120, w: 90, h: 36 },
        { id: 'nBus', type: 'node', shape: 'bar', kind: 'neutral', label: 'Primary Bus', labelPos: 'top', x: 60, y: 40, w: 200, h: 6 },
      ],
    };
    const idx = Object.fromEntries(data.elements.map(e => [e.id, e]));
    const { vb, base } = resolveFallbackGeometry(data, idx);
    const { layers, gMap } = renderDiagramSvg({
      svg,
      data,
      idx,
      kinds: data.kinds,
      gloss: {},
      vb,
      base,
      tipEl: makeMockEl('div'),
      placeTip: () => {},
    });

    assert.equal(layers.groups.children[0].getAttribute('data-id'), 'gOuter', 'ancestor gOuter paints before gInner');
    assert.equal(layers.groups.children[1].getAttribute('data-id'), 'gInner');

    assert.ok(gMap.gOuter.classList.contains('f-solid'));
    assert.ok(gMap.gOuter.classList.contains('is-sharp'));
    const outerGlbl = gMap.gOuter.children.find(c => c.getAttribute('class')?.includes('glbl'));
    assert.ok(outerGlbl.classList.contains('on-solid'));

    assert.ok(gMap.gInner.classList.contains('f-surface'));
    assert.ok(gMap.gInner.classList.contains('is-sharp'));
    const innerGlbl = gMap.gInner.children.find(c => c.getAttribute('class')?.includes('glbl'));
    assert.ok(innerGlbl.classList.contains('on-solid'), 'top-outside label over f-solid ancestor automatically gets on-solid');

    assert.ok(gMap.n1.classList.contains('f-solid'));
    assert.ok(gMap.n1.classList.contains('is-sharp'));
    assert.ok(gMap.n1.children.find(c => c.getAttribute('class')?.includes('lbl')).classList.contains('on-solid'));

    assert.ok(gMap.nBus.classList.contains('s-bar'));
    const busRect = gMap.nBus.children.find(c => c.tagName === 'rect');
    assert.equal(busRect.getAttribute('rx'), '0');
  });

  // 3. Styles preserve solid/surface group fills & contrast under .is-focus
  assert.ok(PLAYER_STYLES.includes('.group.f-surface.is-focus .frame{ fill:var(--_bg); }'));
  assert.ok(PLAYER_STYLES.includes('.group.f-solid.is-focus .frame{ fill:var(--k); stroke:var(--_accent); }'));
  assert.ok(PLAYER_STYLES.includes('.group.is-focus .glbl.on-solid{ fill:var(--_on-solid); font-weight:700; }'));
  assert.ok(PLAYER_STYLES.includes('.node.s-bar .shape{ fill:var(--_ink); stroke:none; rx:0; ry:0; }'));
});

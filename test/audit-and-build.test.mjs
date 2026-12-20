import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';

import {
  auditAndShot,
  optimizeExportedSvg,
  formatStepRanges,
  FindingAggregator,
  getAuditProbeScript,
} from '../src/audit/index.mjs';
import {
  DOM_AUDIT_CHECKS,
  createAuditContext,
  exportCleanSvgInDom,
  normalizeComputedColor,
} from '../src/audit/dom-checks.mjs';
import {
  renderOfflineHtml,
  buildHtml,
  safeScript,
} from '../src/pipeline/build-html.mjs';
import {
  runCheck,
  formatCheckSummary,
  printCheckSummary,
} from '../src/pipeline/check.mjs';
import {
  buildHtml as facadeBuildHtml,
  listThemes as facadeListThemes,
  renderOfflineHtml as facadeRenderOfflineHtml,
} from '../tools/build.mjs';
import {
  runCheck as facadeRunCheck,
  formatCheckSummary as facadeFormatCheckSummary,
  printCheckSummary as facadePrintCheckSummary,
} from '../tools/check.mjs';
import {
  auditAndShot as facadeAuditAndShot,
  formatStepRanges as facadeFormatStepRanges,
  FindingAggregator as facadeFindingAggregator,
  getAuditProbeScript as facadeGetAuditProbeScript,
} from '../tools/audit.mjs';

async function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dg-phase3-test-'));
  try {
    return await fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function makeTinyPngBuffer() {
  // Valid 1x1 transparent PNG
  return Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
    'base64'
  );
}

function makeSampleDiagram(overrides = {}) {
  return {
    id: 'sample-diag',
    title: 'Sample Pipeline Diagram',
    summary: 'Three-node sample flow.',
    layout: 'faithful',
    kinds: {
      host: { slot: 1 },
      mem: { slot: 2 },
    },
    elements: [
      { id: 'n1', type: 'node', kind: 'host', label: 'Host', x: 40, y: 100, w: 120, h: 60 },
      { id: 'n2', type: 'node', kind: 'mem', label: 'Target', x: 260, y: 100, w: 120, h: 60 },
      { id: 'e1', type: 'link', from: 'n1.right:0.5', to: 'n2.left:0.5' },
    ],
    scenes: [
      {
        id: 'main',
        steps: [
          { title: 'Overview', say: 'Overview of host and target.' },
          { title: 'Transmit', say: 'Host sends **packets**.', focus: ['n1', 'e1', 'n2'], flow: ['e1'], tag: '示意' },
          { title: 'Receive', say: 'Target receives data.', focus: ['n2'], tag: '示意' },
        ],
      },
    ],
    ...overrides,
  };
}

/* ============================================================================
 * Minimal mock DOM builder for testing DOM_AUDIT_CHECKS in Node
 * ========================================================================== */

function createMockElement(tag, {
  classes = [],
  attrs = {},
  text = '',
  bbox = null,
  rect = null,
  viewBox = null,
  hidden = false,
  scrollWidth = 0,
  clientWidth = 0,
  children = [],
} = {}) {
  const classSet = new Set(classes);
  const attrMap = new Map(Object.entries(attrs));
  const el = {
    tagName: tag.toLowerCase(),
    textContent: text,
    hidden,
    scrollWidth,
    clientWidth,
    parentElement: null,
    children: [],
    classList: {
      contains: c => classSet.has(c),
      add: c => classSet.add(c),
      remove: c => classSet.delete(c),
    },
    getAttribute: k => (attrMap.has(k) ? attrMap.get(k) : null),
    getBBox() {
      if (!bbox) throw new Error('no bbox');
      return { x: bbox.x, y: bbox.y, width: bbox.w, height: bbox.h };
    },
    getBoundingClientRect() {
      return rect || { x: 0, y: 0, width: 0, height: 0, bottom: 0 };
    },
    getScreenCTM() {
      return {
        a: 1, b: 0, c: 0, d: 1, e: 0, f: 0,
        inverse() { return this; },
        multiply(other) { return other; },
      };
    },
    getCTM() {
      return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
    },
    viewBox: viewBox ? { baseVal: viewBox } : undefined,
    matches(sel) {
      return matchesSimpleSelector(el, sel);
    },
    closest(sel) {
      let cur = el;
      while (cur) {
        if (matchesSimpleSelector(cur, sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    querySelectorAll(selectorList) {
      const selectors = selectorList.split(',').map(s => s.trim()).filter(Boolean);
      const out = [];
      const seen = new Set();
      function walk(node) {
        for (const child of node.children) {
          for (const sel of selectors) {
            if (matchesDescendantSelector(child, sel, el) && !seen.has(child)) {
              seen.add(child);
              out.push(child);
            }
          }
          walk(child);
        }
      }
      walk(el);
      return out;
    },
    querySelector(selectorList) {
      return el.querySelectorAll(selectorList)[0] || null;
    },
    appendChild(child) {
      child.parentElement = el;
      el.children.push(child);
      return child;
    },
  };
  for (const child of children) el.appendChild(child);
  return el;
}

function matchesSimpleSelector(el, sel) {
  const s = sel.trim();
  if (!s) return false;
  // Attribute presence: [data-id]
  if (s.startsWith('[') && s.endsWith(']')) {
    const attr = s.slice(1, -1);
    return el.getAttribute(attr) !== null;
  }
  // Tag + class(es): svg.dg, .node, rect
  const parts = s.split('.');
  const tagPart = parts[0];
  const classParts = parts.slice(1);
  if (tagPart && el.tagName !== tagPart.toLowerCase()) return false;
  for (const cls of classParts) {
    if (!el.classList.contains(cls)) return false;
  }
  return true;
}

function matchesDescendantSelector(el, sel, scopeRoot) {
  const parts = sel.trim().split(/\s+/);
  if (!matchesSimpleSelector(el, parts[parts.length - 1])) return false;
  let cur = el.parentElement;
  for (let i = parts.length - 2; i >= 0; i--) {
    let found = false;
    while (cur && cur !== scopeRoot) {
      if (matchesSimpleSelector(cur, parts[i])) {
        found = true;
        cur = cur.parentElement;
        break;
      }
      cur = cur.parentElement;
    }
    if (!found) return false;
  }
  return true;
}

function runDomChecks(root, stepIdx = 0) {
  const findings = [];
  const ctx = createAuditContext(root, stepIdx, findings);
  for (const check of DOM_AUDIT_CHECKS) {
    check.run(ctx);
    if (ctx.stop) break;
  }
  return { findings, ctx };
}

/* ============================================================================
 * 1. formatStepRanges & FindingAggregator
 * ========================================================================== */

test('audit: formatStepRanges compacts sorted/unsorted/duplicate step lists accurately', () => {
  assert.equal(formatStepRanges([]), '');
  assert.equal(formatStepRanges([3]), 'step 3');
  assert.equal(formatStepRanges([2, 2, 2]), 'step 2');
  assert.equal(formatStepRanges([1, 2, 3]), 'steps 1-3');
  assert.equal(formatStepRanges([5, 2, 1, 3, 2, 7, 8, 10]), 'steps 1-3, 5, 7-8, 10');
  assert.equal(facadeFormatStepRanges, formatStepRanges);
  assert.equal(facadeFindingAggregator, FindingAggregator);
  assert.equal(facadeGetAuditProbeScript, getAuditProbeScript);
  assert.equal(typeof facadeAuditAndShot, 'function');
});

test('audit: FindingAggregator deduplicates, retains max metric message, formats single vs multi-scene, separates errors/warnings', () => {
  const agg = new FindingAggregator();
  // Same key across steps 3, 1, 2 with varying metrics — max metric (12.4 at step 2) must win!
  agg.record('error', 'paper', 'main', 3, 'node-overflow|n1', 'overflow by 4.0px', 4.0);
  agg.record('error', 'paper', 'main', 1, 'node-overflow|n1', 'overflow by 2.5px', 2.5);
  agg.record('error', 'paper', 'main', 2, 'node-overflow|n1', 'overflow by 12.4px', 12.4);
  agg.record('error', 'paper', 'main', 5, 'node-overflow|n1', 'overflow by 8.0px', 8.0);

  // Separate warning bucket on a different scene
  agg.record('warning', 'midnight', 'retrain', 4, 'note-text|tip|node:n2', 'note overlaps dimmed node n2', 6.0);
  agg.record('warning', 'midnight', 'retrain', 6, 'note-text|tip|node:n2', 'note overlaps dimmed node n2 (smaller)', 3.0);

  assert.equal(agg.size, 2);
  assert.equal([...agg.values()].length, 2);

  const single = agg.finalize(false);
  assert.deepEqual(single.errors, ['[paper] overflow by 12.4px (steps 1-3, 5)']);
  assert.deepEqual(single.warnings, ['[midnight] note overlaps dimmed node n2 (steps 4, 6)']);
  assert.equal(single.details.length, 2);
  assert.deepEqual(single.details[0].steps, [1, 2, 3, 5]);
  assert.equal(single.details[0].severity, 'error');
  assert.equal(single.details[1].severity, 'warning');

  const multi = agg.finalize({ multiScene: true });
  assert.deepEqual(multi.errors, ['[paper/main] overflow by 12.4px (steps 1-3, 5)']);
  assert.deepEqual(multi.warnings, ['[midnight/retrain] note overlaps dimmed node n2 (steps 4, 6)']);
});

/* ============================================================================
 * 2. getAuditProbeScript caching, LF, vm.Script & DOM_AUDIT_CHECKS mock DOM
 * ========================================================================== */

test('audit: getAuditProbeScript caches output, normalizes LF, passes vm.Script, and registers window.__dgAudit', () => {
  const first = getAuditProbeScript();
  const second = getAuditProbeScript();
  assert.equal(first, second, 'subsequent calls should return cached string');
  assert.equal(first.includes('\r'), false, 'probe script must use LF line endings');
  assert.ok(first.startsWith('/*! dg-audit Shadow DOM probe */'));

  const rebuilt = getAuditProbeScript({ forceRebuild: true });
  assert.equal(rebuilt, first);

  // Must parse cleanly as standalone JS
  assert.doesNotThrow(() => new vm.Script(first, { filename: 'dg-audit-probe.js' }));

  // Clean no-op without window
  const bareSandbox = {};
  assert.doesNotThrow(() => vm.runInNewContext(first, bareSandbox));
  assert.equal(bareSandbox.__dgAudit, undefined);

  // Registers __dgAudit when window exists
  const browserSandbox = {};
  browserSandbox.window = browserSandbox;
  browserSandbox.globalThis = browserSandbox;
  vm.runInNewContext(first, browserSandbox);
  assert.equal(typeof browserSandbox.__dgAudit?.auditStep, 'function');
  assert.equal(typeof browserSandbox.__dgAudit?.prepareBareRedraw, 'function');
  assert.equal(typeof browserSandbox.__dgAudit?.measureBareRedrawRect, 'function');
  assert.equal(typeof browserSandbox.__dgAudit?.measurePageHeight, 'function');
});

test('audit: DOM_AUDIT_CHECKS detects clean scenes, structural short-circuits, overflows, overlaps, and viewBox clips', () => {
  // 2a. Clean SVG produces 0 findings
  const cleanRoot = createMockElement('shadow-root', {
    children: [
      createMockElement('div', { classes: ['err'], hidden: true, text: 'hidden error' }),
      createMockElement('div', { classes: ['wrap'], scrollWidth: 800, clientWidth: 800 }),
      createMockElement('svg', {
        classes: ['dg'],
        rect: { x: 0, y: 0, width: 800, height: 500 },
        viewBox: { x: 0, y: 0, width: 800, height: 500 },
        children: [
          createMockElement('g', {
            classes: ['group'],
            attrs: { 'data-id': 'g1' },
            children: [
              createMockElement('rect', { classes: ['frame'], bbox: { x: 20, y: 20, w: 300, h: 200 } }),
              createMockElement('text', { classes: ['glbl'], text: 'Cluster', bbox: { x: 30, y: 30, w: 60, h: 16 } }),
            ],
          }),
          createMockElement('g', {
            classes: ['node'],
            attrs: { 'data-id': 'n1' },
            children: [
              createMockElement('rect', { classes: ['shape'], bbox: { x: 40, y: 70, w: 120, h: 60 } }),
              createMockElement('text', { classes: ['lbl'], text: 'Host', bbox: { x: 60, y: 90, w: 60, h: 20 } }),
            ],
          }),
          createMockElement('g', {
            classes: ['note'],
            children: [
              createMockElement('rect', { bbox: { x: 420, y: 70, w: 140, h: 32 } }),
              createMockElement('text', { text: 'Clean tip', bbox: { x: 430, y: 78, w: 100, h: 16 } }),
            ],
          }),
        ],
      }),
    ],
  });
  const cleanRes = runDomChecks(cleanRoot, 0);
  assert.deepEqual(cleanRes.findings, []);
  assert.equal(cleanRes.ctx.stop, false);

  // 2b. Missing svg.dg short-circuits further checks
  const noSvgRoot = createMockElement('shadow-root', {
    children: [
      createMockElement('div', { classes: ['err'], hidden: false, text: 'Invalid schema' }),
      createMockElement('div', { classes: ['wrap'], scrollWidth: 920, clientWidth: 800 }),
    ],
  });
  const noSvgRes = runDomChecks(noSvgRoot, 0);
  assert.equal(noSvgRes.ctx.stop, true);
  assert.ok(noSvgRes.findings.some(f => f.key === 'player-err' && f.message.includes('Invalid schema')));
  assert.ok(noSvgRes.findings.some(f => f.key === 'wrap-overflow' && f.metric === 120));
  assert.ok(noSvgRes.findings.some(f => f.key === 'missing-svg'));

  // 2c. Comprehensive defect scene: box overflow, chip .solid overflow, diamond edge overflow,
  // group label overflow, note clip + note-note + note-text (active error & dimmed warning),
  // text-text overlap, viewBox clip, and hidden node ignored.
  const defectSvg = createMockElement('svg', {
    classes: ['dg'],
    rect: { x: 0, y: 0, width: 600, height: 400 },
    viewBox: { x: 0, y: 0, width: 600, height: 400 },
    children: [
      // Hidden overflowing node must be ignored
      createMockElement('g', {
        classes: ['node', 'is-hidden'],
        attrs: { 'data-id': 'hiddenNode' },
        children: [
          createMockElement('rect', { classes: ['shape'], bbox: { x: 10, y: 10, w: 20, h: 20 } }),
          createMockElement('text', { classes: ['lbl'], text: 'Should Ignore', bbox: { x: 0, y: 0, w: 200, h: 20 } }),
        ],
      }),
      // Regular box node overflowing shape
      createMockElement('g', {
        classes: ['node'],
        attrs: { 'data-id': 'nBox' },
        children: [
          createMockElement('rect', { classes: ['shape'], bbox: { x: 20, y: 20, w: 60, h: 40 } }),
          createMockElement('text', { classes: ['lbl'], text: 'WayTooWideLabel', bbox: { x: 10, y: 30, w: 90, h: 18 } }),
        ],
      }),
      // Chip node overflowing .solid inner box
      createMockElement('g', {
        classes: ['node', 's-chip'],
        attrs: { 'data-id': 'nChip' },
        children: [
          createMockElement('rect', { classes: ['shape'], bbox: { x: 140, y: 20, w: 100, h: 60 } }),
          createMockElement('rect', { classes: ['solid'], bbox: { x: 160, y: 35, w: 60, h: 30 } }),
          createMockElement('text', { classes: ['lbl'], text: 'ChipDieLabel', bbox: { x: 150, y: 42, w: 80, h: 16 } }),
        ],
      }),
      // Diamond node whose label stays inside AABB but protrudes past diagonal diamond edge
      createMockElement('g', {
        classes: ['node', 's-diamond'],
        attrs: { 'data-id': 'nDia' },
        children: [
          createMockElement('polygon', { classes: ['shape'], bbox: { x: 280, y: 20, w: 100, h: 80 } }),
          createMockElement('text', { classes: ['lbl'], text: 'DiamondText', bbox: { x: 285, y: 30, w: 90, h: 60 } }),
        ],
      }),
      // Group whose label overflows frame
      createMockElement('g', {
        classes: ['group'],
        attrs: { 'data-id': 'gWide' },
        children: [
          createMockElement('rect', { classes: ['frame'], bbox: { x: 20, y: 140, w: 100, h: 80 } }),
          createMockElement('text', { classes: ['glbl'], text: 'Oversized Group Title', bbox: { x: 25, y: 148, w: 130, h: 16 } }),
        ],
      }),
      // Active label & overlapping link label + dimmed label
      createMockElement('g', {
        attrs: { 'data-id': 'lblActive' },
        children: [
          createMockElement('text', { classes: ['label'], text: 'ActiveLbl', bbox: { x: 200, y: 200, w: 80, h: 20 } }),
        ],
      }),
      createMockElement('g', {
        classes: ['link'],
        attrs: { 'data-id': 'lnk1' },
        children: [
          createMockElement('text', { classes: ['llbl'], text: 'OverlapLinkLbl', bbox: { x: 220, y: 205, w: 80, h: 20 } }),
        ],
      }),
      createMockElement('g', {
        classes: ['is-dim'],
        attrs: { 'data-id': 'lblDim' },
        children: [
          createMockElement('text', { classes: ['label'], text: 'DimmedLbl', bbox: { x: 20, y: 280, w: 90, h: 20 } }),
        ],
      }),
      // Note 1 overlapping ActiveLbl + Note 2 + extending outside viewBox
      createMockElement('g', {
        classes: ['note'],
        children: [
          createMockElement('rect', { bbox: { x: 195, y: 195, w: 100, h: 30 } }),
          createMockElement('text', { text: 'NoteA' }),
        ],
      }),
      createMockElement('g', {
        classes: ['note'],
        children: [
          createMockElement('rect', { bbox: { x: 240, y: 205, w: 400, h: 30 } }),
          createMockElement('text', { text: 'NoteB' }),
        ],
      }),
      // Note 3 overlapping only DimmedLbl -> warning (not error)
      createMockElement('g', {
        classes: ['note'],
        children: [
          createMockElement('rect', { bbox: { x: 15, y: 275, w: 100, h: 30 } }),
          createMockElement('text', { text: 'NoteDim' }),
        ],
      }),
      // Node clipping outside viewBox right edge (x+w = 640 > 600)
      createMockElement('g', {
        classes: ['node'],
        attrs: { 'data-id': 'nClip' },
        children: [
          createMockElement('rect', { classes: ['shape'], bbox: { x: 560, y: 300, w: 80, h: 40 } }),
          createMockElement('text', { classes: ['lbl'], text: 'OK', bbox: { x: 575, y: 310, w: 20, h: 16 } }),
        ],
      }),
    ],
  });

  const defectRoot = createMockElement('shadow-root', { children: [defectSvg] });
  const step1Res = runDomChecks(defectRoot, 1);
  const byKey = new Map(step1Res.findings.map(f => [f.key, f]));

  assert.equal(byKey.has('node-overflow|hiddenNode'), false, 'hidden node must be skipped');
  assert.equal(byKey.get('node-overflow|nBox')?.severity, 'error');
  assert.ok(byKey.get('node-overflow|nChip')?.message.includes('chip .solid'));
  assert.ok(byKey.get('node-overflow|nDia')?.message.includes('diamond'));
  assert.equal(byKey.get('group-label-fit|gWide')?.severity, 'error');
  assert.equal(byKey.get('note-clip|NoteB')?.severity, 'error');
  assert.equal(byKey.get('note-note|NoteA|NoteB')?.severity, 'error');
  assert.equal(byKey.get('note-text|NoteA|label:lblActive')?.severity, 'error');
  assert.equal(byKey.get('note-text|NoteDim|label:lblDim')?.severity, 'warning');
  assert.equal(byKey.get('text-overlap|label:lblActive|link:lnk1')?.severity, 'error');
  assert.equal(byKey.get('vb-clip|node:nClip')?.severity, 'error');
});

/* ============================================================================
 * 3. Pure renderOfflineHtml & buildHtml pipeline
 * ========================================================================== */

test('build-html: pure renderOfflineHtml escapes script/comment/title, handles theme defaults, switcher, and hash bootstrap', () => {
  const diagram = {
    id: 'xss-id',
    title: 'A & B <C> "D"',
    elements: [{ id: 'n1', label: 'End </script></SCRIPT> <!-- comment -->' }],
    scenes: [{ id: 'main', steps: [{ title: 'Step 1', say: 'ok' }] }],
  };

  const html = renderOfflineHtml({
    diagram,
    themes: ['midnight', 'paper'],
    themesCss: '/* paper */\n.dg-theme-paper{}',
    playerScript: 'console.log("</script><!-- safe -->");',
    switcher: true,
  });

  // Title escaped
  assert.ok(html.includes('<title>A &amp; B &lt;C&gt; &quot;D&quot;</title>'));
  // Default theme selects paper when available
  assert.ok(html.includes('<body class="dg-theme-paper">'));
  // Theme switcher bar rendered with paper selected
  assert.ok(html.includes('<div class="bar"><label>主题 <select id="dg-theme">'));
  assert.ok(html.includes('<option value="midnight">midnight</option>'));
  assert.ok(html.includes('<option value="paper" selected>paper</option>'));
  // Safe escaping inside BOTH JSON and player script blocks
  assert.equal(/<\/script/i.test(html.split('<script type="application/json">')[1].split('</script>')[0]), false);
  assert.ok(html.includes('<\\/script'));
  assert.ok(html.includes('<\\!--'));
  // Hash bootstrap covers all 5 URL hash params
  for (const param of ["h.get('scene')", "h.get('step')", "h.get('chrome')", "h.get('still')", "h.get('theme')"]) {
    assert.ok(html.includes(param), `missing hash bootstrap param ${param}`);
  }

  // Switcher disabled + explicit theme + fallback when 'paper' absent + title fallback to id/'diagram'
  const noBarHtml = renderOfflineHtml({
    diagram: { id: 'only-id' },
    themes: ['midnight', 'sepia'],
    themesCss: '',
    playerScript: '',
    theme: 'unknown-theme',
    switcher: false,
  });
  assert.ok(noBarHtml.includes('<title>only-id</title>'));
  assert.ok(noBarHtml.includes('<body class="dg-theme-midnight">'), 'falls back to first theme when paper absent');
  assert.equal(noBarHtml.includes('id="dg-theme"'), false);

  const fallbackTitleHtml = renderOfflineHtml({
    diagram: {},
    themes: ['midnight', 'paper'],
    theme: 'midnight',
  });
  assert.ok(fallbackTitleHtml.includes('<title>diagram</title>'));
  assert.ok(fallbackTitleHtml.includes('<body class="dg-theme-midnight">'));

  // Helper & facade re-exports
  assert.equal(safeScript('</SCRIPT><!--x-->'), '<\\/script><\\!--x-->');
  assert.equal(facadeBuildHtml, buildHtml);
  assert.equal(facadeRenderOfflineHtml, renderOfflineHtml);
  assert.equal(typeof facadeListThemes, 'function');
});

test('build-html: buildHtml inlines original PNG, warns & drops missing original, strips sourceText, writes resolvedOut', async () => {
  await withTempDir(async dir => {
    const pngPath = path.join(dir, 'orig.png');
    fs.writeFileSync(pngPath, makeTinyPngBuffer());

    const diagPath = path.join(dir, 'diagram.json');
    const resolvedOut = path.join(dir, 'nested', 'resolved.json');
    const diag = makeSampleDiagram({
      original: './orig.png',
      sourceText: './source.txt',
    });
    fs.writeFileSync(diagPath, JSON.stringify(diag, null, 2));

    const html = await buildHtml(diagPath, { theme: 'midnight', resolvedOut });
    assert.ok(fs.existsSync(resolvedOut), 'resolvedOut should be written');
    const resolvedJson = JSON.parse(fs.readFileSync(resolvedOut, 'utf8'));
    assert.ok(resolvedJson.canvas && resolvedJson.canvas.w > 0);
    assert.equal(resolvedJson.original, './orig.png', 'resolvedOut keeps original relative ref');

    const jsonMatch = html.match(/<script type="application\/json">([\s\S]*?)<\/script>/);
    assert.ok(jsonMatch, 'embedded JSON script must exist');
    const embedded = JSON.parse(jsonMatch[1]);
    assert.ok(embedded.original.startsWith('data:image/png;base64,'), 'relative PNG must be inlined as base64 data URI');
    assert.equal(embedded.sourceText, undefined, 'sourceText must be deleted from built HTML');
    assert.ok(html.includes('<body class="dg-theme-midnight">'));

    // Missing original image -> warns and deletes d.original
    const missingDiagPath = path.join(dir, 'missing-orig.json');
    fs.writeFileSync(missingDiagPath, JSON.stringify(makeSampleDiagram({ original: './nope.png' })));
    const warnings = [];
    const origWarn = console.warn;
    console.warn = msg => warnings.push(String(msg));
    try {
      const htmlMissing = await buildHtml(missingDiagPath);
      const embMissing = JSON.parse(htmlMissing.match(/<script type="application\/json">([\s\S]*?)<\/script>/)[1]);
      assert.equal(embMissing.original, undefined);
      assert.ok(warnings.some(w => w.includes('! original image not found:') && w.includes('nope.png')));
    } finally {
      console.warn = origWarn;
    }
  });
});

/* ============================================================================
 * 4. runCheck pipeline gating via injectable mock stages
 * ========================================================================== */

test('check: PASS flow writes check-report.json, runs all 4 stages, sets accurate redrawLabel, deletes _redraw.png, reads diagram.json ONCE', async () => {
  assert.equal(facadeRunCheck, runCheck);
  assert.equal(facadeFormatCheckSummary, formatCheckSummary);
  assert.equal(facadePrintCheckSummary, printCheckSummary);

  await withTempDir(async dir => {
    const origImg = path.join(dir, 'original.png');
    fs.writeFileSync(origImg, makeTinyPngBuffer());

    for (const [mode, expectedLabel, expectedAuto] of [
      ['faithful', 'Redraw (faithful)', false],
      ['elk', 'Redraw (auto-layout)', true],
      ['graphviz', 'Redraw (graphviz)', true],
      ['manual', 'Redraw (manual)', false],
    ]) {
      const subDir = path.join(dir, mode);
      fs.mkdirSync(subDir, { recursive: true });
      const diagPath = path.join(subDir, 'diagram.json');
      const diag = makeSampleDiagram({
        layout: mode,
        canvas: mode === 'manual' ? { w: 600, h: 400 } : undefined,
        original: '../original.png',
      });
      fs.writeFileSync(diagPath, JSON.stringify(diag, null, 2));

      const calls = [];
      let capturedCompare = null;
      let capturedRedrawPath = null;

      // Spy on fs.readFileSync to prove diagram.json is read from disk strictly ONCE
      let diagramReadCount = 0;
      const origReadFileSync = fs.readFileSync;
      fs.readFileSync = function (p, ...rest) {
        if (typeof p === 'string' && path.resolve(p) === path.resolve(diagPath)) {
          diagramReadCount++;
        }
        return origReadFileSync.call(this, p, ...rest);
      };

      try {
        const rep = await runCheck(diagPath, {
          themes: ['paper'],
          outDir: subDir,
          stages: {
            lint(d, ctx) {
              calls.push('lint');
              assert.equal(d.layout, mode);
              assert.equal(ctx.strict, true);
              return { errors: [], fatalErrors: [], warnings: [] };
            },
            layout(d) {
              calls.push('layout');
              return { ...structuredClone(d), canvas: { w: 500, h: 320 } };
            },
            build(_f, { resolved }) {
              calls.push('build');
              return `<!DOCTYPE html><title>${resolved.title}</title>`;
            },
            audit(_resolved, htmlPath, opts) {
              calls.push('audit');
              assert.ok(fs.existsSync(htmlPath));
              capturedRedrawPath = opts.redrawOut;
              fs.writeFileSync(opts.redrawOut, makeTinyPngBuffer());
              return {
                errors: [],
                warnings: [],
                details: [],
                shots: [path.join(opts.shotsDir, 'paper-main-01.png')],
                stats: { themes: opts.themes, scenes: 1, totalSteps: 3, totalShots: 1 },
              };
            },
            compare(params) {
              calls.push('compare');
              capturedCompare = params;
              assert.ok(fs.existsSync(params.redrawPath), '_redraw.png must exist when compare runs');
              return {
                origSize: [800, 600],
                redrawSize: [780, 590],
                out: params.outPath,
              };
            },
          },
        });

        assert.equal(diagramReadCount, 1, `diagram.json should be read exactly once for mode=${mode}`);
        assert.deepEqual(calls, ['lint', 'layout', 'build', 'audit', 'compare']);
        assert.equal(rep.result, 'PASS');
        assert.equal(rep.stages.lint.status, 'PASS');
        assert.equal(rep.stages.build.status, 'PASS');
        assert.equal(rep.stages.build.layoutMode, mode);
        assert.equal(rep.stages.build.autoLayout, expectedAuto);
        assert.equal(rep.stages.audit.status, 'PASS');
        assert.equal(rep.stages.compare.status, 'PASS');
        assert.equal(capturedCompare.redrawLabel, expectedLabel);
        assert.equal(fs.existsSync(capturedRedrawPath), false, 'temp _redraw.png must be deleted after compare');

        // Verify check-report.json written cleanly with exact schema
        assert.ok(fs.existsSync(rep.reportPath));
        const written = JSON.parse(fs.readFileSync(rep.reportPath, 'utf8'));
        assert.equal(written.result, 'PASS');
        assert.equal(written.file, path.resolve(diagPath));
        assert.equal(written.outDir, path.resolve(subDir));
        assert.equal(typeof written.timestamp, 'string');
        assert.deepEqual(written.options, { loose: false, themes: ['paper'], shots: true, compare: true });
        assert.deepEqual(Object.keys(written.stages), ['lint', 'build', 'audit', 'compare']);
      } finally {
        fs.readFileSync = origReadFileSync;
      }
    }
  });
});

test('check: fatal lint error short-circuits stages 2-4 cleanly and sets result FAIL', async () => {
  await withTempDir(async dir => {
    const diagPath = path.join(dir, 'diagram.json');
    fs.writeFileSync(diagPath, JSON.stringify(makeSampleDiagram()));
    const called = [];

    const rep = await runCheck(diagPath, {
      themes: ['paper'],
      outDir: dir,
      stages: {
        lint() {
          called.push('lint');
          return {
            errors: ['group cycle detected'],
            fatalErrors: ['group cycle detected'],
            warnings: ['minor note'],
          };
        },
        layout() { called.push('layout'); throw new Error('must not run'); },
        build() { called.push('build'); throw new Error('must not run'); },
        audit() { called.push('audit'); throw new Error('must not run'); },
        compare() { called.push('compare'); throw new Error('must not run'); },
      },
    });

    assert.deepEqual(called, ['lint']);
    assert.equal(rep.result, 'FAIL');
    assert.equal(rep.stages.lint.status, 'FAIL');
    assert.deepEqual(rep.stages.lint.fatalErrors, ['group cycle detected']);
    assert.equal(rep.stages.build.status, 'SKIP');
    assert.deepEqual(rep.stages.build.errors, ['skipped due to fatal lint error(s)']);
    assert.equal(rep.stages.audit.status, 'SKIP');
    assert.equal(rep.stages.compare.status, 'SKIP');
    assert.equal(rep.stages.compare.reason, 'skipped due to fatal lint error(s)');
    assert.ok(fs.existsSync(rep.reportPath));
  });
});

test('check: non-fatal lint error still runs stages 2-4 and reports result FAIL', async () => {
  await withTempDir(async dir => {
    const origImg = path.join(dir, 'orig.png');
    fs.writeFileSync(origImg, makeTinyPngBuffer());
    const diagPath = path.join(dir, 'diagram.json');
    fs.writeFileSync(diagPath, JSON.stringify(makeSampleDiagram({ original: './orig.png' })));
    const called = [];

    const rep = await runCheck(diagPath, {
      themes: ['paper'],
      outDir: dir,
      stages: {
        lint() {
          called.push('lint');
          return {
            errors: ['step 2 say too long (budget violation)'],
            fatalErrors: [],
            warnings: [],
          };
        },
        layout(d) {
          called.push('layout');
          return { ...structuredClone(d), canvas: { w: 400, h: 300 } };
        },
        build() {
          called.push('build');
          return '<!DOCTYPE html>ok';
        },
        audit(_r, _h, opts) {
          called.push('audit');
          fs.writeFileSync(opts.redrawOut, makeTinyPngBuffer());
          return { errors: [], warnings: [], details: [], shots: [], stats: { themes: opts.themes, scenes: 1, totalSteps: 3, totalShots: 0 } };
        },
        compare(params) {
          called.push('compare');
          return { origSize: [100, 100], redrawSize: [100, 100], out: params.outPath };
        },
      },
    });

    assert.deepEqual(called, ['lint', 'layout', 'build', 'audit', 'compare']);
    assert.equal(rep.stages.lint.status, 'FAIL');
    assert.equal(rep.stages.build.status, 'PASS');
    assert.equal(rep.stages.audit.status, 'PASS');
    assert.equal(rep.stages.compare.status, 'PASS');
    assert.equal(rep.result, 'FAIL');
  });
});

test('check: build failure skips audit & compare, and compare failure still deletes temp _redraw.png', async () => {
  await withTempDir(async dir => {
    const origImg = path.join(dir, 'orig.png');
    fs.writeFileSync(origImg, makeTinyPngBuffer());
    const diagPath = path.join(dir, 'diagram.json');
    fs.writeFileSync(diagPath, JSON.stringify(makeSampleDiagram({ original: './orig.png' })));

    // 4a. Build failure skips stages 3-4
    const buildFailOut = path.join(dir, 'build-fail');
    const buildFailCalls = [];
    const buildFailRep = await runCheck(diagPath, {
      themes: ['paper'],
      outDir: buildFailOut,
      stages: {
        lint() { buildFailCalls.push('lint'); return { errors: [], fatalErrors: [], warnings: [] }; },
        layout() { buildFailCalls.push('layout'); throw new Error('ELK crashed'); },
        audit() { buildFailCalls.push('audit'); throw new Error('must not run'); },
        compare() { buildFailCalls.push('compare'); throw new Error('must not run'); },
      },
    });

    assert.deepEqual(buildFailCalls, ['lint', 'layout']);
    assert.equal(buildFailRep.result, 'FAIL');
    assert.equal(buildFailRep.stages.build.status, 'FAIL');
    assert.deepEqual(buildFailRep.stages.build.errors, ['ELK crashed']);
    assert.equal(buildFailRep.stages.audit.status, 'SKIP');
    assert.equal(buildFailRep.stages.compare.status, 'SKIP');
    assert.equal(buildFailRep.stages.compare.reason, 'skipped due to build failure');

    // 4b. Compare failure STILL deletes temp _redraw.png
    const cmpFailOut = path.join(dir, 'cmp-fail');
    let tempRedraw = null;
    const cmpFailRep = await runCheck(diagPath, {
      themes: ['paper'],
      outDir: cmpFailOut,
      stages: {
        lint() { return { errors: [], fatalErrors: [], warnings: [] }; },
        layout(d) { return { ...structuredClone(d), canvas: { w: 400, h: 300 } }; },
        build() { return '<!DOCTYPE html>ok'; },
        audit(_r, _h, opts) {
          tempRedraw = opts.redrawOut;
          fs.writeFileSync(opts.redrawOut, makeTinyPngBuffer());
          return { errors: [], warnings: [], details: [], shots: [], stats: { themes: opts.themes, scenes: 1, totalSteps: 3, totalShots: 0 } };
        },
        compare() {
          throw new Error('Pillow missing');
        },
      },
    });

    assert.equal(cmpFailRep.result, 'FAIL');
    assert.equal(cmpFailRep.stages.compare.status, 'FAIL');
    assert.deepEqual(cmpFailRep.stages.compare.errors, ['Pillow missing']);
    assert.ok(tempRedraw, 'redraw path should have been created by audit stage');
    assert.equal(fs.existsSync(tempRedraw), false, 'temp _redraw.png MUST be removed even on compare failure');

    // 4c. Unknown theme rejected cleanly
    await assert.rejects(
      () => runCheck(diagPath, { themes: ['nonexistent-theme'], outDir: path.join(dir, 'bad-theme') }),
      /Unknown theme\(s\): nonexistent-theme/
    );

    // 4d. Missing/invalid diagram file produces fatal lint report instead of uncaught throw
    const missingRep = await runCheck(path.join(dir, 'does-not-exist.json'), {
      themes: ['paper'],
      outDir: path.join(dir, 'missing-file'),
    });
    assert.equal(missingRep.result, 'FAIL');
    assert.equal(missingRep.stages.lint.status, 'FAIL');
    assert.ok(missingRep.stages.lint.fatalErrors[0].startsWith('failed to read/parse diagram:'));
  });
});

/* ============================================================================
 * 5. formatCheckSummary & printCheckSummary parity
 * ========================================================================== */

test('check: formatCheckSummary and printCheckSummary render PASS and FAIL summaries with exact layout', () => {
  const passReport = {
    result: 'PASS',
    reportPath: '/tmp/out/check-report.json',
    stages: {
      lint: { status: 'PASS', errors: [], fatalErrors: [], warnings: [] },
      build: {
        status: 'PASS',
        layoutMode: 'faithful',
        autoLayout: false,
        canvas: { w: 1148.4, h: 825.6 },
        html: '/tmp/out/index.html',
        errors: [],
      },
      audit: {
        status: 'PASS',
        errors: [],
        warnings: [],
        stats: { themes: ['midnight', 'paper'], totalShots: 16 },
      },
      compare: {
        status: 'PASS',
        reason: null,
        origSize: [1250, 912],
        redrawSize: [1200, 873],
        out: '/tmp/out/compare.png',
        errors: [],
      },
    },
  };

  const passText = formatCheckSummary(passReport);
  assert.equal(
    passText,
    [
      '  1/4  lint           PASS   0 error(s), 0 warning(s)',
      '  2/4  layout+build   PASS   faithful, canvas 1148x826 → index.html',
      '  3/4  audit+shots    PASS   0 error(s), 0 warning(s), 16 shot(s) [midnight,paper]',
      '  4/4  compare        PASS   1250x912 | 1200x873 → compare.png',
      '',
      'report → /tmp/out/check-report.json',
      'RESULT: PASS',
    ].join('\n')
  );

  // Verify printCheckSummary prints identical string
  const logged = [];
  const origLog = console.log;
  console.log = msg => logged.push(String(msg));
  try {
    printCheckSummary(passReport);
  } finally {
    console.log = origLog;
  }
  assert.deepEqual(logged, [passText]);

  // FAIL summary with fatal lint + skipped stages + error/warning detail sections
  const failReport = {
    result: 'FAIL',
    reportPath: '/tmp/fail/check-report.json',
    stages: {
      lint: {
        status: 'FAIL',
        errors: ['missing elements', 'long title'],
        fatalErrors: ['missing elements'],
        warnings: ['sourceText missing'],
      },
      build: {
        status: 'SKIP',
        autoLayout: false,
        canvas: null,
        html: null,
        errors: ['skipped due to fatal lint error(s)'],
      },
      audit: {
        status: 'SKIP',
        errors: [],
        warnings: [],
        stats: null,
      },
      compare: {
        status: 'SKIP',
        reason: 'skipped due to fatal lint error(s)',
        origSize: null,
        redrawSize: null,
        out: null,
        errors: [],
      },
    },
  };

  const failText = formatCheckSummary(failReport);
  assert.equal(
    failText,
    [
      '  1/4  lint           FAIL   2 error(s) (1 fatal), 1 warning(s)',
      '  2/4  layout+build   SKIP   skipped due to fatal lint error(s)',
      '  3/4  audit+shots    SKIP   skipped',
      '  4/4  compare        SKIP   skipped due to fatal lint error(s)',
      '',
      '[lint]',
      '  ✗ missing elements',
      '  ✗ long title',
      '  ! sourceText missing',
      '',
      'report → /tmp/fail/check-report.json',
      'RESULT: FAIL',
    ].join('\n')
  );
});

/* ============================================================================
 * 6. Universal audit upgrades: s-circle/s-xor/s-brace/s-dot, outside group labels,
 *    note-leader-cross, wave coverage, and dg-still theme-switch race fix
 * ========================================================================== */

test('audit: node-text-overflow checks real ellipse geometry (s-circle/s-xor), skips s-brace/s-dot and outside group labels', () => {
  const svg = createMockElement('svg', {
    classes: ['dg'],
    rect: { x: 0, y: 0, width: 800, height: 600 },
    viewBox: { x: 0, y: 0, width: 800, height: 600 },
    children: [
      // Crushed <ellipse> (rx=6 -> w=12, h=70) with single-char "0" whose corners poke outside ellipse
      createMockElement('g', {
        classes: ['node', 's-circle'],
        attrs: { 'data-id': 'cCrushed' },
        children: [
          createMockElement('ellipse', { classes: ['shape'], bbox: { x: 94, y: 65, w: 12, h: 70 } }),
          createMockElement('text', { classes: ['lbl'], text: '0', bbox: { x: 94, y: 91, w: 12, h: 18 } }),
        ],
      }),
      // Normal 70x70 circle whose label stays inside AABB (62x44) but corners violate ((dx/rx)^2 + (dy/ry)^2 > 1.05)
      createMockElement('g', {
        classes: ['node', 's-circle'],
        attrs: { 'data-id': 'cCornerOver' },
        children: [
          createMockElement('ellipse', { classes: ['shape'], bbox: { x: 160, y: 65, w: 70, h: 70 } }),
          createMockElement('text', { classes: ['lbl'], text: 'CornerOut', bbox: { x: 164, y: 78, w: 62, h: 44 } }),
        ],
      }),
      // Properly fitting 70x70 circle (dx=18/35, dy=10/35 -> q=0.35 <= 1.05) -> clean
      createMockElement('g', {
        classes: ['node', 's-circle'],
        attrs: { 'data-id': 'cFit' },
        children: [
          createMockElement('ellipse', { classes: ['shape'], bbox: { x: 260, y: 65, w: 70, h: 70 } }),
          createMockElement('text', { classes: ['lbl'], text: 'OK', bbox: { x: 277, y: 90, w: 36, h: 20 } }),
        ],
      }),
      // s-xor with overflowing text
      createMockElement('g', {
        classes: ['node', 's-xor'],
        attrs: { 'data-id': 'xOver' },
        children: [
          createMockElement('ellipse', { classes: ['shape'], bbox: { x: 360, y: 80, w: 32, h: 32 } }),
          createMockElement('text', { classes: ['lbl'], text: 'XOR', bbox: { x: 362, y: 87, w: 28, h: 18 } }),
        ],
      }),
      // s-brace and s-dot must skip interior box-fit checks
      createMockElement('g', {
        classes: ['node', 's-brace'],
        attrs: { 'data-id': 'br1' },
        children: [
          createMockElement('path', { classes: ['shape'], bbox: { x: 420, y: 65, w: 14, h: 80 } }),
          createMockElement('text', { classes: ['lbl'], text: '4x Lanes', bbox: { x: 440, y: 96, w: 70, h: 18 } }),
        ],
      }),
      createMockElement('g', {
        classes: ['node', 's-dot'],
        attrs: { 'data-id': 'dot1' },
        children: [
          createMockElement('ellipse', { classes: ['shape'], bbox: { x: 540, y: 95, w: 10, h: 10 } }),
          createMockElement('text', { classes: ['lbl'], text: 'Tap', bbox: { x: 556, y: 92, w: 28, h: 16 } }),
        ],
      }),
      // Groups with top-outside and bottom-outside labels must NOT trigger group-label-fit errors
      createMockElement('g', {
        classes: ['group'],
        attrs: { 'data-id': 'gTopOut', 'data-label-pos': 'top-outside' },
        children: [
          createMockElement('rect', { classes: ['frame'], bbox: { x: 40, y: 240, w: 180, h: 90 } }),
          createMockElement('text', { classes: ['glbl'], text: 'Top Outside Title', bbox: { x: 70, y: 210, w: 120, h: 18 } }),
        ],
      }),
      createMockElement('g', {
        classes: ['group'],
        attrs: { 'data-id': 'gBotOut' },
        children: [
          createMockElement('rect', { classes: ['frame'], bbox: { x: 260, y: 240, w: 180, h: 90 } }),
          createMockElement('text', { classes: ['glbl'], text: 'Bottom Outside Title', bbox: { x: 285, y: 342, w: 130, h: 18 } }),
        ],
      }),
    ],
  });

  const root = createMockElement('shadow-root', { children: [svg] });
  const res = runDomChecks(root, 0);
  const byKey = new Map(res.findings.map(f => [f.key, f]));

  assert.equal(byKey.get('node-overflow|cCrushed')?.severity, 'error');
  assert.ok(byKey.get('node-overflow|cCrushed')?.message.includes('circle'));
  assert.equal(byKey.get('node-overflow|cCornerOver')?.severity, 'error');
  assert.ok(byKey.get('node-overflow|cCornerOver')?.message.includes('circle'));
  assert.equal(byKey.has('node-overflow|cFit'), false, 'properly sized circle must pass');
  assert.equal(byKey.get('node-overflow|xOver')?.severity, 'error');
  assert.ok(byKey.get('node-overflow|xOver')?.message.includes('xor'));
  assert.equal(byKey.has('node-overflow|br1'), false, 's-brace must skip interior fit');
  assert.equal(byKey.has('node-overflow|dot1'), false, 's-dot must skip interior fit');
  assert.equal(byKey.has('group-label-fit|gTopOut'), false, 'top-outside group label must pass');
  assert.equal(byKey.has('group-label-fit|gBotOut'), false, 'bottom-outside group label must pass');
});

test('audit: note-leader-cross warns on unrelated non-dimmed text and skips own anchor & dimmed text', () => {
  const svg = createMockElement('svg', {
    classes: ['dg'],
    rect: { x: 0, y: 0, width: 700, height: 420 },
    viewBox: { x: 0, y: 0, width: 700, height: 420 },
    children: [
      // Anchor node
      createMockElement('g', {
        classes: ['node'],
        attrs: { 'data-id': 'nAnchor' },
        children: [
          createMockElement('rect', { classes: ['shape'], bbox: { x: 40, y: 150, w: 110, h: 50 } }),
          createMockElement('text', { classes: ['lbl'], text: 'Anchor', bbox: { x: 65, y: 166, w: 60, h: 18 } }),
        ],
      }),
      // Unrelated active node sitting right between note and anchor
      createMockElement('g', {
        classes: ['node'],
        attrs: { 'data-id': 'nMid' },
        children: [
          createMockElement('rect', { classes: ['shape'], bbox: { x: 200, y: 150, w: 110, h: 50 } }),
          createMockElement('text', { classes: ['lbl'], text: 'Middle', bbox: { x: 225, y: 166, w: 60, h: 18 } }),
        ],
      }),
      // Dimmed node along another leader path -> must NOT warn
      createMockElement('g', {
        classes: ['node', 'is-dim'],
        attrs: { 'data-id': 'nDim' },
        children: [
          createMockElement('rect', { classes: ['shape'], bbox: { x: 200, y: 270, w: 110, h: 50 } }),
          createMockElement('text', { classes: ['lbl'], text: 'Dimmed', bbox: { x: 225, y: 286, w: 60, h: 18 } }),
        ],
      }),
      // Free label serving as anchor without data-at (legacy fallback test)
      createMockElement('g', {
        attrs: { 'data-id': 'lblLeg' },
        children: [
          createMockElement('text', { classes: ['label'], text: 'LegacyAnchor', bbox: { x: 540, y: 280, w: 90, h: 20 } }),
        ],
      }),
      // Note 1 anchored to nAnchor: leader crosses nMid (non-dimmed) AND enters nAnchor's own text box
      createMockElement('g', {
        classes: ['note'],
        attrs: { 'data-at': 'nAnchor' },
        children: [
          createMockElement('line', {
            classes: ['lead'],
            attrs: { x1: '390', y1: '175', x2: '100', y2: '175' },
          }),
          createMockElement('rect', { bbox: { x: 390, y: 160, w: 110, h: 30 } }),
          createMockElement('text', { text: 'CrossTip' }),
        ],
      }),
      // Note 2 anchored to nAnchor: leader only crosses dimmed nDim -> no warning
      createMockElement('g', {
        classes: ['note'],
        attrs: { 'data-at': 'nAnchor' },
        children: [
          createMockElement('line', {
            classes: ['lead'],
            attrs: { x1: '390', y1: '295', x2: '150', y2: '295' },
          }),
          createMockElement('rect', { bbox: { x: 390, y: 280, w: 110, h: 30 } }),
          createMockElement('text', { text: 'DimTip' }),
        ],
      }),
      // Note 3 without data-at: tip lands right on lblLeg edge -> fallback skips own anchor
      createMockElement('g', {
        classes: ['note'],
        children: [
          createMockElement('line', {
            classes: ['lead'],
            attrs: { x1: '585', y1: '240', x2: '585', y2: '280' },
          }),
          createMockElement('rect', { bbox: { x: 540, y: 210, w: 110, h: 30 } }),
          createMockElement('text', { text: 'OwnEdgeTip' }),
        ],
      }),
    ],
  });

  const root = createMockElement('shadow-root', { children: [svg] });
  const res = runDomChecks(root, 1);
  const leaderFindings = res.findings.filter(f => f.key.startsWith('note-leader-cross|'));

  assert.equal(leaderFindings.length, 1, 'exactly one leader crossing should be reported');
  assert.equal(leaderFindings[0].severity, 'warning');
  assert.equal(leaderFindings[0].key, 'note-leader-cross|CrossTip|node:nMid');
  assert.ok(leaderFindings[0].metric > 10, 'crossing length metric should reflect penetration depth');
  assert.equal(
    res.findings.some(f => f.key.includes('node:nAnchor') || f.key.includes('node:nDim') || f.key.includes('label:lblLeg')),
    false,
    'own anchor (via data-at or edge fallback) and dimmed text must not warn'
  );
});

test('audit: wave elements participate in text-overlap, note checks, note-leader-cross, and viewbox-clip', () => {
  // Clean wave produces zero findings
  const cleanWaveSvg = createMockElement('svg', {
    classes: ['dg'],
    rect: { x: 0, y: 0, width: 600, height: 300 },
    viewBox: { x: 0, y: 0, width: 600, height: 300 },
    children: [
      createMockElement('g', {
        classes: ['wave'],
        attrs: { 'data-id': 'wClk' },
        children: [
          createMockElement('rect', { classes: ['wave-track'], bbox: { x: 100, y: 60, w: 360, h: 36 } }),
          createMockElement('text', { classes: ['lbl', 'wave-rail-lbl'], text: 'CLK', bbox: { x: 50, y: 70, w: 40, h: 16 } }),
          createMockElement('path', { bbox: { x: 100, y: 62, w: 360, h: 32 } }),
          createMockElement('text', { classes: ['wave-lbl'], text: 'T0', bbox: { x: 140, y: 70, w: 28, h: 16 } }),
          createMockElement('text', { classes: ['wave-lbl'], text: 'T1', bbox: { x: 260, y: 70, w: 28, h: 16 } }),
        ],
      }),
    ],
  });
  assert.deepEqual(runDomChecks(createMockElement('shadow-root', { children: [cleanWaveSvg] }), 0).findings, []);

  // Defective wave: overlapping wave labels, note overlapping rail label, leader crossing wave-lbl, and wave track clipping viewBox
  const defectWaveSvg = createMockElement('svg', {
    classes: ['dg'],
    rect: { x: 0, y: 0, width: 500, height: 300 },
    viewBox: { x: 0, y: 0, width: 500, height: 300 },
    children: [
      createMockElement('g', {
        classes: ['wave'],
        attrs: { 'data-id': 'wData' },
        children: [
          createMockElement('rect', { classes: ['wave-track'], bbox: { x: 100, y: 80, w: 430, h: 36 } }),
          createMockElement('text', { classes: ['lbl', 'wave-rail-lbl'], text: 'DATA', bbox: { x: 40, y: 90, w: 48, h: 18 } }),
          createMockElement('text', { classes: ['wave-lbl'], text: 'HDR', bbox: { x: 150, y: 90, w: 50, h: 18 } }),
          createMockElement('text', { classes: ['wave-lbl'], text: 'PAY', bbox: { x: 175, y: 92, w: 50, h: 18 } }),
          createMockElement('text', { classes: ['wave-lbl'], text: 'CRC', bbox: { x: 320, y: 90, w: 48, h: 18 } }),
        ],
      }),
      // Note overlapping DATA rail label
      createMockElement('g', {
        classes: ['note'],
        attrs: { 'data-at': 'wData' },
        children: [
          createMockElement('rect', { bbox: { x: 35, y: 85, w: 80, h: 28 } }),
          createMockElement('text', { text: 'RailNote' }),
        ],
      }),
      // Note anchored elsewhere whose leader crosses CRC wave-lbl
      createMockElement('g', {
        classes: ['note'],
        attrs: { 'data-at': 'otherEl' },
        children: [
          createMockElement('line', {
            classes: ['lead'],
            attrs: { x1: '344', y1: '40', x2: '344', y2: '150' },
          }),
          createMockElement('rect', { bbox: { x: 300, y: 12, w: 90, h: 28 } }),
          createMockElement('text', { text: 'WaveCross' }),
        ],
      }),
    ],
  });

  const res = runDomChecks(createMockElement('shadow-root', { children: [defectWaveSvg] }), 1);
  const byKey = new Map(res.findings.map(f => [f.key, f]));

  assert.equal(byKey.get('text-overlap|wave:wData|wave:wData')?.severity, 'error');
  assert.equal(byKey.get('note-text|RailNote|wave:wData')?.severity, 'error');
  assert.equal(byKey.get('note-leader-cross|WaveCross|wave:wData')?.severity, 'warning');
  assert.equal(byKey.get('vb-clip|wave:wData')?.severity, 'error');
});

test('audit: auditAndShot injects __dg-audit-still style, preserves dg-still, flushes style, and awaits 2 rAFs on theme switch', async () => {
  await withTempDir(async dir => {
    const htmlPath = path.join(dir, 'index.html');
    fs.writeFileSync(htmlPath, '<!DOCTYPE html><html><body></body></html>');
    const shotsDir = path.join(dir, 'shots');

    const events = [];
    const headChildren = [];
    const elementsById = new Map();
    const bodyClasses = new Set(['dg-theme-midnight']);
    const bodyEl = {
      classList: {
        add(c) { bodyClasses.add(c); },
        remove(c) { bodyClasses.delete(c); },
        contains(c) { return bodyClasses.has(c); },
      },
      get className() {
        return [...bodyClasses].join(' ');
      },
      set className(val) {
        bodyClasses.clear();
        for (const tok of String(val || '').trim().split(/\s+/).filter(Boolean)) {
          bodyClasses.add(tok);
        }
        events.push('bodyClass:' + [...bodyClasses].sort().join(' '));
      },
      getBoundingClientRect() {
        return { x: 0, y: 0, width: 1280, height: 700, bottom: 700 };
      },
    };

    const themeSelect = { id: 'dg-theme', value: 'midnight' };
    elementsById.set('dg-theme', themeSelect);

    const cleanShadow = createMockElement('shadow-root', {
      children: [
        createMockElement('div', { classes: ['wrap'], scrollWidth: 800, clientWidth: 800 }),
        createMockElement('svg', {
          classes: ['dg'],
          rect: { x: 0, y: 0, width: 800, height: 500 },
          viewBox: { x: 0, y: 0, width: 800, height: 500 },
          children: [
            createMockElement('g', {
              classes: ['node'],
              attrs: { 'data-id': 'n1' },
              children: [
                createMockElement('rect', { classes: ['shape'], bbox: { x: 40, y: 70, w: 120, h: 60 } }),
                createMockElement('text', { classes: ['lbl'], text: 'Host', bbox: { x: 60, y: 90, w: 60, h: 20 } }),
              ],
            }),
          ],
        }),
      ],
    });

    const playerAttrs = new Map();
    const mockPlayer = {
      data: { scenes: [{ id: 'main', steps: [{ title: 'Overview', say: 'ok' }] }] },
      shadowRoot: cleanShadow,
      hasAttribute: k => playerAttrs.has(k),
      setAttribute: (k, v) => playerAttrs.set(k, String(v)),
      goto(si, stepIdx) {
        events.push(`goto:${si}:${stepIdx}:${[...bodyClasses].sort().join(' ')}`);
      },
    };

    const sandbox = {
      Promise,
      setTimeout,
      clearTimeout,
      console,
      requestAnimationFrame(cb) {
        events.push('raf');
        return setTimeout(() => cb(0), 0);
      },
      getComputedStyle(el) {
        if (el === bodyEl) {
          events.push('flush:' + [...bodyClasses].sort().join(' '));
        }
        return { display: 'block', visibility: 'visible', opacity: '1', backgroundColor: '#ffffff' };
      },
      document: {
        body: bodyEl,
        documentElement: { scrollHeight: 700, appendChild(el) { headChildren.push(el); } },
        head: {
          appendChild(el) {
            headChildren.push(el);
            if (el.id) elementsById.set(el.id, el);
            events.push('appendHead:' + (el.id || el.tagName));
          },
        },
        fonts: { ready: Promise.resolve() },
        getElementById: id => elementsById.get(id) || null,
        createElement(tag) {
          return { tagName: tag.toLowerCase(), id: '', textContent: '' };
        },
        querySelector(sel) {
          if (sel === 'dg-player') return mockPlayer;
          return null;
        },
      },
      customElements: {
        get: name => (name === 'dg-player' ? class {} : undefined),
        whenDefined: () => Promise.resolve(),
      },
    };
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;
    const vmCtx = vm.createContext(sandbox);

    const mockBrowser = {
      clearErrors() {},
      getErrors() { return []; },
      async goto(url) { events.push('gotoUrl:' + url); },
      async evalJs(code) { return await vm.runInContext(code, vmCtx); },
      async screenshot() {
        events.push('shot:' + [...bodyClasses].sort().join(' '));
        return makeTinyPngBuffer();
      },
      async setViewport() {},
      async close() {},
    };

    const diag = { scenes: [{ id: 'main', steps: [{ title: 'Overview', say: 'ok' }] }] };
    const result = await auditAndShot(diag, htmlPath, {
      themes: ['midnight', 'paper'],
      shotsDir,
      takeShots: true,
      browser: mockBrowser,
    });

    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.warnings, []);
    assert.equal(result.shots.length, 2);

    // 1. Style kill-switch injected once with transition & animation disabled
    const styleEl = elementsById.get('__dg-audit-still');
    assert.ok(styleEl, '__dg-audit-still <style> must be injected on load');
    assert.ok(styleEl.textContent.includes('transition:none!important'));
    assert.ok(styleEl.textContent.includes('animation:none!important'));

    // 2. Both theme switches preserve dg-still, flush computed style, and await 2 rAFs before goto/shot
    const paperClassIdx = events.indexOf('bodyClass:dg-still dg-theme-paper');
    const paperFlushIdx = events.indexOf('flush:dg-still dg-theme-paper');
    const paperGotoIdx = events.indexOf('goto:0:0:dg-still dg-theme-paper');
    const paperShotIdx = events.indexOf('shot:dg-still dg-theme-paper');

    assert.ok(paperClassIdx >= 0, 'paper switch must set dg-still alongside dg-theme-paper');
    assert.ok(paperFlushIdx > paperClassIdx, 'computed style flush must happen after setting paper class');
    assert.ok(paperGotoIdx > paperFlushIdx, 'auditStep must run after theme switch settle');
    assert.ok(paperShotIdx > paperGotoIdx, 'screenshot must happen after auditStep');

    const rafsBetweenFlushAndGoto = events.slice(paperFlushIdx + 1, paperGotoIdx).filter(e => e === 'raf').length;
    assert.ok(rafsBetweenFlushAndGoto >= 2, `expected >= 2 rAFs after theme switch flush, got ${rafsBetweenFlushAndGoto}`);

    assert.equal(themeSelect.value, 'paper');
    assert.equal(bodyEl.classList.contains('dg-still'), true);
    assert.equal(playerAttrs.get('still'), '');
  });
});

test('route3: staticOnly buildHtml & runCheck + base story composition end-to-end', async () => {
  await withTempDir(async dir => {
    const origImg = path.join(dir, 'orig.png');
    fs.writeFileSync(origImg, makeTinyPngBuffer());
    fs.writeFileSync(path.join(dir, 'source.txt'), 'Host sends data to Target cleanly.', 'utf8');

    const staticPath = path.join(dir, 'static.json');
    const staticDoc = {
      id: 'static-demo',
      title: 'Static Demo',
      layout: 'faithful',
      original: 'orig.png',
      sourceText: 'source.txt',
      sourceItems: ['Host', 'Target'],
      kinds: { host: { slot: 1 }, mem: { slot: 2 } },
      elements: [
        { id: 'n1', type: 'node', kind: 'host', label: 'Host', x: 40, y: 80, w: 100, h: 50 },
        { id: 'n2', type: 'node', kind: 'mem', label: 'Target', x: 240, y: 80, w: 100, h: 50 },
        { id: 'e1', type: 'link', kind: 'host', from: 'n1.right', to: 'n2.left' },
      ],
    };
    fs.writeFileSync(staticPath, JSON.stringify(staticDoc, null, 2));

    // 1. buildHtml --static sets chrome="static" and synthesizes static scene without polluting resolvedOut
    const resolvedOut = path.join(dir, 'static-resolved.json');
    const html = await buildHtml(staticPath, { staticOnly: true, resolvedOut });
    assert.ok(html.includes('<dg-player chrome="static" keyboard="global">'));
    const embedded = JSON.parse(html.match(/<script type="application\/json">([\s\S]*?)<\/script>/)[1]);
    assert.equal(embedded.scenes.length, 1);
    assert.equal(embedded.scenes[0].id, 'static');
    const savedResolved = JSON.parse(fs.readFileSync(resolvedOut, 'utf8'));
    assert.equal(savedResolved.scenes, undefined, 'resolvedOut for static.json stays scene-free');

    // 2. runCheck --static passes lint/layout/build/audit/compare on scene-free static.json
    const staticOut = path.join(dir, 'out-static');
    const repStatic = await runCheck(staticPath, {
      themes: ['paper'],
      outDir: staticOut,
      staticOnly: true,
      stages: {
        audit(diagForAudit, _htmlPath, opts) {
          assert.equal(diagForAudit.scenes.length, 1);
          assert.equal(diagForAudit.scenes[0].id, 'static');
          fs.writeFileSync(opts.redrawOut, makeTinyPngBuffer());
          return { errors: [], warnings: [], details: [], shots: [], stats: { themes: opts.themes, scenes: 1, totalSteps: 1, totalShots: 0 } };
        },
        compare(params) {
          return { origSize: [100, 100], redrawSize: [100, 100], out: params.outPath };
        },
      },
    });
    assert.equal(repStatic.result, 'PASS');
    assert.equal(repStatic.options.static, true);
    assert.equal(repStatic.stages.lint.status, 'PASS');
    assert.equal(repStatic.stages.compare.status, 'PASS');

    // 3. Story file in subdirectory referencing base: "../static.json" resolves original & sourceText cleanly
    const storiesDir = path.join(dir, 'stories');
    fs.mkdirSync(storiesDir, { recursive: true });
    const storyPath = path.join(storiesDir, 'story-a.json');
    fs.writeFileSync(
      storyPath,
      JSON.stringify({
        base: '../static.json',
        id: 'story-a',
        summary: 'Host to Target path.',
        scenes: [
          {
            id: 'main',
            trail: 'auto',
            steps: [
              { title: 'Overview', say: 'System overview.' },
              { title: 'Send', say: 'Host sends data.', focus: ['n1', 'e1'], tokens: [{ via: ['e1'], tone: 'ok', once: true }], quote: 'Host sends data to Target' },
              { title: 'Receive', say: 'Target receives.', focus: ['n2'], tag: '示意' },
            ],
          },
        ],
      }),
      'utf8'
    );
    const storyOut = path.join(dir, 'out-story');
    const repStory = await runCheck(storyPath, {
      themes: ['paper'],
      outDir: storyOut,
      stages: {
        audit(diagForAudit, _htmlPath, opts) {
          assert.equal(diagForAudit.scenes[0].trail, 'auto');
          fs.writeFileSync(opts.redrawOut, makeTinyPngBuffer());
          return { errors: [], warnings: [], details: [], shots: [], stats: { themes: opts.themes, scenes: 1, totalSteps: 3, totalShots: 0 } };
        },
        compare(params) {
          assert.equal(path.resolve(params.origPath), path.resolve(origImg));
          return { origSize: [100, 100], redrawSize: [100, 100], out: params.outPath };
        },
      },
    });
    assert.equal(repStory.result, 'PASS');
    assert.equal(repStory.options.static, undefined);
    assert.equal(repStory.stages.lint.errors.length, 0);
    assert.equal(repStory.stages.compare.status, 'PASS');
  });
});

test('audit: DOM_AUDIT_CHECKS inspects .badge text overlaps, note-badge overlaps, and .badge/.region viewBox clipping', () => {
  const svg = createMockElement('svg', {
    classes: ['dg'],
    rect: { x: 0, y: 0, width: 400, height: 240 },
    viewBox: { x: 0, y: 0, width: 400, height: 240 },
    children: [
      createMockElement('g', {
        classes: ['region'],
        children: [
          createMockElement('rect', { bbox: { x: 350, y: 10, w: 80, h: 100 } }), // clips right edge by 30px
        ],
      }),
      createMockElement('g', {
        classes: ['node'],
        attrs: { 'data-id': 'n1' },
        children: [
          createMockElement('rect', { classes: ['shape'], bbox: { x: 40, y: 40, w: 100, h: 50 } }),
          createMockElement('text', { classes: ['lbl'], text: 'Host', bbox: { x: 60, y: 56, w: 50, h: 18 } }),
        ],
      }),
      createMockElement('g', {
        classes: ['badge'],
        attrs: { 'data-at': 'n1' },
        children: [
          createMockElement('rect', { bbox: { x: 65, y: 54, w: 20, h: 20 } }),
          createMockElement('text', { text: '1', bbox: { x: 68, y: 56, w: 14, h: 16 } }), // overlaps Host text!
        ],
      }),
      createMockElement('g', {
        classes: ['badge'],
        attrs: { 'data-at': 'n2' },
        children: [
          createMockElement('rect', { bbox: { x: 392, y: 40, w: 20, h: 20 } }), // clips right edge by 12px!
          createMockElement('text', { text: '2', bbox: { x: 395, y: 42, w: 14, h: 16 } }),
        ],
      }),
    ],
  });
  const root = createMockElement('shadow-root', { children: [svg] });
  const res = runDomChecks(root, 1);
  const keys = res.findings.map(f => f.key);
  assert.ok(keys.some(k => k.includes('text-overlap') && k.includes('badge:n1#1') && k.includes('node:n1')));
  assert.ok(keys.some(k => k === 'vb-clip|badge:n2#2'));
  assert.ok(keys.some(k => k === 'vb-clip|region:#1'));
});

test('audit v3.7: enforces wire-node-pierce, wire-text-cross, group-border-clash, and clean SVG baking + SVGO', () => {
  const svg = createMockElement('svg', {
    classes: ['dg'],
    rect: { x: 0, y: 0, width: 600, height: 320 },
    viewBox: { x: 0, y: 0, width: 600, height: 320 },
    children: [
      // Clashing groups g1 & g2 (top edges at y=20 and y=21.5 over x=40..240 -> 1.5px apart over 200px!)
      createMockElement('g', {
        classes: ['group'],
        attrs: { 'data-id': 'g1' },
        children: [
          createMockElement('rect', { classes: ['frame'], bbox: { x: 40, y: 20, w: 200, h: 120 } }),
          createMockElement('text', { classes: ['glbl'], text: 'Group One', bbox: { x: 52, y: 28, w: 80, h: 18 } }),
        ],
      }),
      createMockElement('g', {
        classes: ['group'],
        attrs: { 'data-id': 'g2' },
        children: [
          createMockElement('path', {
            classes: ['frame'],
            attrs: { d: 'M40 21.5 L240 21.5 L240 160 L40 160 Z' },
            bbox: { x: 40, y: 21.5, w: 200, h: 138.5 },
          }),
        ],
      }),
      // Nodes nA, nMid (pierced!), nB
      createMockElement('g', {
        classes: ['node'],
        attrs: { 'data-id': 'nA' },
        children: [createMockElement('rect', { classes: ['shape'], bbox: { x: 40, y: 200, w: 80, h: 50 } })],
      }),
      createMockElement('g', {
        classes: ['node'],
        attrs: { 'data-id': 'nMid' },
        children: [createMockElement('rect', { classes: ['shape'], bbox: { x: 200, y: 200, w: 80, h: 50 } })],
      }),
      createMockElement('g', {
        classes: ['node'],
        attrs: { 'data-id': 'nB' },
        children: [createMockElement('rect', { classes: ['shape'], bbox: { x: 380, y: 200, w: 80, h: 50 } })],
      }),
      // Link ePierce goes straight from nA (120,225) through nMid interior to nB (380,225)
      createMockElement('g', {
        classes: ['link'],
        attrs: { 'data-id': 'ePierce', 'data-from': 'nA', 'data-to': 'nB' },
        children: [
          createMockElement('path', { classes: ['wire'], attrs: { d: 'M120 225 L380 225' }, bbox: { x: 120, y: 223, w: 260, h: 4 } }),
        ],
      }),
      // Link eCrossText cuts directly across g1's .glbl ("Group One" at x=52..132, y=28..46)
      createMockElement('g', {
        classes: ['link'],
        attrs: { 'data-id': 'eCrossText', 'data-from': 'nA', 'data-to': 'nB' },
        children: [
          createMockElement('path', { classes: ['wire'], attrs: { d: 'M45 36 L150 36' }, bbox: { x: 45, y: 34, w: 105, h: 4 } }),
        ],
      }),
      // Guide link (`s-guide`) crossing nMid MUST NOT trigger wire-node-pierce
      createMockElement('g', {
        classes: ['link', 's-guide'],
        attrs: { 'data-id': 'lifeline_mid' },
        children: [
          createMockElement('path', { classes: ['wire', 'guide'], attrs: { d: 'M240 180 L240 280' }, bbox: { x: 239, y: 180, w: 2, h: 100 } }),
        ],
      }),
    ],
  });
  const root = createMockElement('shadow-root', { children: [svg] });
  const res = runDomChecks(root, 0);
  const keys = res.findings.map(f => f.key);
  assert.ok(keys.includes('wire-node-pierce|ePierce|nMid'), `expected wire-node-pierce, got ${keys.join(', ')}`);
  assert.equal(keys.some(k => k.includes('lifeline_mid')), false, 's-guide lifelines must never trigger wire-node-pierce');
  assert.ok(keys.includes('wire-text-cross|eCrossText|group:g1'), `expected wire-text-cross, got ${keys.join(', ')}`);
  assert.ok(keys.includes('group-border-clash|g1|g2'), `expected group-border-clash, got ${keys.join(', ')}`);

  // Color normalization (rgb, rgba, Chromium color(srgb ...), transparent) + SVGO optimization
  assert.deepEqual(normalizeComputedColor('rgb(59, 111, 216)'), { none: false, hex: '#3b6fd8', alpha: 1 });
  assert.deepEqual(normalizeComputedColor('rgba(255, 0, 128, 0.25)'), { none: false, hex: '#ff0080', alpha: 0.25 });
  assert.deepEqual(normalizeComputedColor('color(srgb 1 0.5 0 / 0.4)'), { none: false, hex: '#ff8000', alpha: 0.4 });
  assert.deepEqual(normalizeComputedColor('color(srgb 0 0 0 / 0)'), { none: true, hex: 'none', alpha: 0 });

  const optimized = optimizeExportedSvg(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 200" width="400" height="200">' +
    '<rect x="0" y="0" width="400" height="200" fill="#ffffff"/>' +
    '<rect x="20.1234" y="30.9876" width="100" height="50" rx="6" fill="#eef3fc" stroke="#3b6fd8" stroke-width="1.6"/>' +
    '<text x="70" y="60" fill="#15181d" font-size="16" text-anchor="middle">Acc 0</text>' +
    '</svg>'
  );
  assert.ok(optimized.includes('viewBox="0 0 400 200"'), 'SVGO preserves viewBox');
  assert.ok(optimized.includes('<rect'), 'SVGO preserves editable <rect> elements');
  assert.equal(optimized.includes('var(--'), false);
  assert.equal(optimized.includes('color-mix('), false);
});

test('audit v3.7 deep hardening: catches wire-collinear-overlap and group-member-outside (dropped member & foreign intruder)', () => {
  const svg = createMockElement('svg', {
    classes: ['dg'],
    rect: { x: 0, y: 0, width: 600, height: 400 },
    viewBox: { x: 0, y: 0, width: 600, height: 400 },
    children: [
      // Overlay group gSet declares n1, n3 (drops n3 at x=420, while erroneously enclosing foreign n2 at x=180!)
      createMockElement('g', {
        classes: ['group'],
        attrs: { 'data-id': 'gSet', 'data-contains': 'n1,n3', 'data-overlay': '1' },
        children: [
          createMockElement('path', {
            classes: ['frame'],
            attrs: { d: 'M20 20 L280 20 L280 140 L20 140 Z' },
            bbox: { x: 20, y: 20, w: 260, h: 120 },
          }),
        ],
      }),
      createMockElement('g', {
        classes: ['node'],
        attrs: { 'data-id': 'n1' },
        children: [createMockElement('rect', { classes: ['shape'], bbox: { x: 40, y: 50, w: 80, h: 50 } })],
      }),
      createMockElement('g', {
        classes: ['node'],
        attrs: { 'data-id': 'n2' },
        children: [createMockElement('rect', { classes: ['shape'], bbox: { x: 160, y: 50, w: 80, h: 50 } })],
      }),
      createMockElement('g', {
        classes: ['node'],
        attrs: { 'data-id': 'n3' },
        children: [createMockElement('rect', { classes: ['shape'], bbox: { x: 400, y: 50, w: 80, h: 50 } })],
      }),
      // Bidirectional links eAB and eBA overlapping collinearly at y=240 (1px apart over 120px)
      createMockElement('g', {
        classes: ['link'],
        attrs: { 'data-id': 'eAB', 'data-from': 'n1', 'data-to': 'n2' },
        children: [
          createMockElement('path', { classes: ['wire'], attrs: { d: 'M120 240 L240 240' }, bbox: { x: 120, y: 238, w: 120, h: 4 } }),
        ],
      }),
      createMockElement('g', {
        classes: ['link'],
        attrs: { 'data-id': 'eBA', 'data-from': 'n2', 'data-to': 'n1' },
        children: [
          createMockElement('path', { classes: ['wire'], attrs: { d: 'M240 241 L120 241' }, bbox: { x: 120, y: 239, w: 120, h: 4 } }),
        ],
      }),
      // Separated parallel links eSep1 (y=300) and eSep2 (y=312) — 12px apart, MUST NOT trigger overlap!
      createMockElement('g', {
        classes: ['link'],
        attrs: { 'data-id': 'eSep1', 'data-from': 'n1', 'data-to': 'n3' },
        children: [
          createMockElement('path', { classes: ['wire'], attrs: { d: 'M120 300 L400 300' }, bbox: { x: 120, y: 298, w: 280, h: 4 } }),
        ],
      }),
      createMockElement('g', {
        classes: ['link'],
        attrs: { 'data-id': 'eSep2', 'data-from': 'n3', 'data-to': 'n1' },
        children: [
          createMockElement('path', { classes: ['wire'], attrs: { d: 'M400 312 L120 312' }, bbox: { x: 120, y: 310, w: 280, h: 4 } }),
        ],
      }),
    ],
  });
  const root = createMockElement('shadow-root', { children: [svg] });
  const res = runDomChecks(root, 0);
  const keys = res.findings.map(f => f.key);
  assert.ok(keys.includes('wire-collinear-overlap|eAB|eBA'), `expected wire-collinear-overlap on eAB|eBA, got ${keys.join(', ')}`);
  assert.equal(keys.some(k => k.includes('eSep1')), false, 'separated parallel lanes (>=8px) must pass cleanly');
  assert.ok(keys.includes('group-member-outside|gSet|n3'), `expected dropped member error on n3, got ${keys.join(', ')}`);
  assert.ok(keys.includes('group-member-outside|gSet|intruder:n2'), `expected foreign intruder error on n2, got ${keys.join(', ')}`);

  // Tightened orthogonal spacing (< 4.5px) & distinct-pair T-merge stem (<= 14px):
  // - 4.0px parallel spacing over 100px MUST fail wire-collinear-overlap;
  // - 5.0px parallel spacing over 100px passes;
  // - 12px shared arrival stem on same-direction distinct node pairs passes (<= 14px T-merge);
  // - 32px shared arrival stem on same-direction distinct node pairs fails (> 14px + 16px).
  const spacingSvg = createMockElement('svg', {
    classes: ['dg'],
    rect: { x: 0, y: 0, width: 600, height: 400 },
    viewBox: { x: 0, y: 0, width: 600, height: 400 },
    children: [
      createMockElement('g', {
        classes: ['link'],
        attrs: { 'data-id': 'eClose1', 'data-from': 'a', 'data-to': 'b' },
        children: [createMockElement('path', { classes: ['wire'], attrs: { d: 'M40 60 L160 60' }, bbox: { x: 40, y: 58, w: 120, h: 4 } })],
      }),
      createMockElement('g', {
        classes: ['link'],
        attrs: { 'data-id': 'eClose2', 'data-from': 'c', 'data-to': 'd' },
        children: [createMockElement('path', { classes: ['wire'], attrs: { d: 'M40 64 L160 64' }, bbox: { x: 40, y: 62, w: 120, h: 4 } })],
      }),
      createMockElement('g', {
        classes: ['link'],
        attrs: { 'data-id': 'eOk1', 'data-from': 'a', 'data-to': 'b' },
        children: [createMockElement('path', { classes: ['wire'], attrs: { d: 'M40 120 L160 120' }, bbox: { x: 40, y: 118, w: 120, h: 4 } })],
      }),
      createMockElement('g', {
        classes: ['link'],
        attrs: { 'data-id': 'eOk2', 'data-from': 'c', 'data-to': 'd' },
        children: [createMockElement('path', { classes: ['wire'], attrs: { d: 'M40 125 L160 125' }, bbox: { x: 40, y: 123, w: 120, h: 4 } })],
      }),
      // Short T-merge stem (26px total -> minus 14px stem = 12px <= 16px -> PASS)
      createMockElement('g', {
        classes: ['link'],
        attrs: { 'data-id': 'eShortMerge1', 'data-from': 'm1', 'data-to': 'dst' },
        children: [createMockElement('path', { classes: ['wire'], attrs: { d: 'M200 180 L200 206' }, bbox: { x: 198, y: 180, w: 4, h: 26 } })],
      }),
      createMockElement('g', {
        classes: ['link'],
        attrs: { 'data-id': 'eShortMerge2', 'data-from': 'm2', 'data-to': 'dst' },
        children: [createMockElement('path', { classes: ['wire'], attrs: { d: 'M200 180 L200 206' }, bbox: { x: 198, y: 180, w: 4, h: 26 } })],
      }),
      // Long collinear merge trunk (40px total -> minus 14px stem = 26px > 16px -> FAIL)
      createMockElement('g', {
        classes: ['link'],
        attrs: { 'data-id': 'eLongMerge1', 'data-from': 'k1', 'data-to': 'dst2' },
        children: [createMockElement('path', { classes: ['wire'], attrs: { d: 'M300 180 L300 220' }, bbox: { x: 298, y: 180, w: 4, h: 40 } })],
      }),
      createMockElement('g', {
        classes: ['link'],
        attrs: { 'data-id': 'eLongMerge2', 'data-from': 'k2', 'data-to': 'dst2' },
        children: [createMockElement('path', { classes: ['wire'], attrs: { d: 'M300 180 L300 220' }, bbox: { x: 298, y: 180, w: 4, h: 40 } })],
      }),
    ],
  });
  const spRes = runDomChecks(createMockElement('shadow-root', { children: [spacingSvg] }), 0);
  const spKeys = spRes.findings.map(f => f.key);
  assert.ok(spKeys.includes('wire-collinear-overlap|eClose1|eClose2'), '4.0px spacing (< 4.5px) triggers wire-collinear-overlap');
  assert.equal(spKeys.some(k => k.includes('eOk1')), false, '5.0px spacing (>= 4.5px) passes');
  assert.equal(spKeys.some(k => k.includes('eShortMerge1')), false, 'short flowchart T-merge stem passes');
  assert.ok(spKeys.includes('wire-collinear-overlap|eLongMerge1|eLongMerge2'), 'long collinear merge trunk (> 30px) triggers wire-collinear-overlap');

  // Wave cross-track causal label (`llbl-wave-clash`):
  // - `.link .llbl` overlapping intermediate `.wave-stroke` / `.wave-data` fails `wire-text-cross`;
  // - `.link .llbl` sitting cleanly inside inter-track corridor passes!
  const waveClashSvg = createMockElement('svg', {
    classes: ['dg'],
    rect: { x: 0, y: 0, width: 600, height: 300 },
    viewBox: { x: 0, y: 0, width: 600, height: 300 },
    children: [
      createMockElement('g', {
        classes: ['el', 'wave'],
        attrs: { 'data-id': 'wMid' },
        children: [
          createMockElement('polygon', {
            classes: ['wave-data'],
            attrs: { points: '100,114 106,100 254,100 260,114 254,128 106,128' },
            bbox: { x: 100, y: 100, w: 160, h: 28 },
          }),
        ],
      }),
      createMockElement('g', {
        classes: ['link'],
        attrs: { 'data-id': 'eWaveBad', 'data-from': 'wTop', 'data-to': 'wBot' },
        children: [
          createMockElement('path', { classes: ['wire'], attrs: { d: 'M120 60 C150 60 150 180 180 180' }, bbox: { x: 120, y: 60, w: 60, h: 120 } }),
          createMockElement('text', { classes: ['llbl'], text: 'ClashingLbl', bbox: { x: 140, y: 118, w: 64, h: 16 } }),
        ],
      }),
      createMockElement('g', {
        classes: ['link'],
        attrs: { 'data-id': 'eWaveGood', 'data-from': 'wTop', 'data-to': 'wBot' },
        children: [
          createMockElement('path', { classes: ['wire'], attrs: { d: 'M320 60 C350 60 350 180 380 180' }, bbox: { x: 320, y: 60, w: 60, h: 120 } }),
          createMockElement('text', { classes: ['llbl'], text: 'CleanCorridorLbl', bbox: { x: 340, y: 76, w: 80, h: 16 } }),
        ],
      }),
    ],
  });
  const wcRes = runDomChecks(createMockElement('shadow-root', { children: [waveClashSvg] }), 0);
  const wcKeys = wcRes.findings.map(f => f.key);
  assert.ok(wcKeys.includes('llbl-wave-clash|eWaveBad|wMid'), `expected llbl-wave-clash on eWaveBad, got ${wcKeys.join(', ')}`);
  assert.equal(wcKeys.some(k => k.includes('eWaveGood')), false, 'corridor-placed wave link label passes cleanly');
});

test('audit v3.9: uses fullViewBox for layout bounds, enforces camera-focus-clipped, and exports panoramic vs step SVGs', () => {
  // 1. Zoomed camera (0,0 320x200) over a 800x500 fullViewBox:
  //    - off-camera dimmed node nFar at (520, 320) is inside fullViewBox -> NO false vb-clip!
  //    - focused node nFocusOk & visible note inside camVb -> PASS
  const zoomedPassSvg = createMockElement('svg', {
    classes: ['dg'],
    rect: { x: 0, y: 0, width: 640, height: 400 },
    viewBox: { x: 0, y: 0, width: 320, height: 200 },
    children: [
      createMockElement('g', {
        classes: ['node', 'is-focus'],
        attrs: { 'data-id': 'nFocusOk' },
        children: [
          createMockElement('rect', { classes: ['shape'], bbox: { x: 40, y: 40, w: 100, h: 50 } }),
          createMockElement('text', { classes: ['lbl'], text: 'Ingress', bbox: { x: 55, y: 56, w: 60, h: 18 } }),
        ],
      }),
      createMockElement('g', {
        classes: ['node', 'is-dim'],
        attrs: { 'data-id': 'nFar' },
        children: [
          createMockElement('rect', { classes: ['shape'], bbox: { x: 520, y: 320, w: 120, h: 50 } }),
          createMockElement('text', { classes: ['lbl'], text: 'FarEgress', bbox: { x: 540, y: 336, w: 70, h: 18 } }),
        ],
      }),
      createMockElement('g', {
        classes: ['note'],
        children: [
          createMockElement('rect', { bbox: { x: 160, y: 45, w: 100, h: 28 } }),
          createMockElement('text', { text: 'TipOk', bbox: { x: 170, y: 51, w: 70, h: 16 } }),
        ],
      }),
    ],
  });
  const passRoot = createMockElement('shadow-root', { children: [zoomedPassSvg] });
  passRoot.host = { fullViewBox: { x: 0, y: 0, w: 800, h: 500 } };
  const passRes = runDomChecks(passRoot, 1);
  assert.deepEqual(passRes.findings, [], `zoomed camera with off-camera elements in fullViewBox must pass, got: ${JSON.stringify(passRes.findings)}`);

  // 2. Clipped focused node & note under zoomed camera trigger camera-focus-clipped!
  const zoomedClipSvg = createMockElement('svg', {
    classes: ['dg'],
    rect: { x: 0, y: 0, width: 640, height: 400 },
    viewBox: { x: 0, y: 0, width: 320, height: 200 },
    children: [
      createMockElement('g', {
        classes: ['node', 'is-focus'],
        attrs: { 'data-id': 'nFocusClip' },
        children: [
          createMockElement('rect', { classes: ['shape'], bbox: { x: 260, y: 40, w: 100, h: 50 } }),
          createMockElement('text', { classes: ['lbl'], text: 'Clipped', bbox: { x: 270, y: 56, w: 60, h: 18 } }),
        ],
      }),
      createMockElement('g', {
        classes: ['note'],
        children: [
          createMockElement('rect', { bbox: { x: 250, y: 120, w: 100, h: 28 } }),
          createMockElement('text', { text: 'ClippedNote', bbox: { x: 260, y: 126, w: 80, h: 16 } }),
        ],
      }),
    ],
  });
  const clipRoot = createMockElement('shadow-root', { children: [zoomedClipSvg] });
  clipRoot.host = { fullViewBox: { x: 0, y: 0, w: 800, h: 500 } };
  const clipRes = runDomChecks(clipRoot, 1);
  const clipKeys = clipRes.findings.map(f => f.key);
  assert.ok(clipKeys.includes('camera-focus-clipped|node:nFocusClip'), `expected camera-focus-clipped on node, got ${clipKeys.join(', ')}`);
  assert.ok(clipKeys.includes('camera-focus-clipped|note:ClippedNote'), `expected camera-focus-clipped on note, got ${clipKeys.join(', ')}`);

  // 3. exportCleanSvgInDom({ useFullViewBox: true }) emits panoramic fullViewBox even when svg.dg is zoomed
  const prevDoc = globalThis.document;
  const prevXml = globalThis.XMLSerializer;
  const prevCS = globalThis.getComputedStyle;
  try {
    const mkCloneable = (tag, attrs = {}) => {
      const a = new Map(Object.entries(attrs));
      const el = {
        tagName: tag,
        children: [],
        classList: { contains: () => false },
        viewBox: tag === 'svg' ? { baseVal: { x: 0, y: 0, width: 320, height: 200 } } : undefined,
        getAttribute: k => (a.has(k) ? a.get(k) : null),
        setAttribute: (k, v) => a.set(k, String(v)),
        removeAttribute: k => a.delete(k),
        cloneNode() { return mkCloneable(tag, Object.fromEntries(a)); },
        insertBefore(child) { el.children.unshift(child); },
        querySelectorAll: () => [],
      };
      return el;
    };
    const origSvg = mkCloneable('svg');
    const stageEl = { classList: { contains: () => false } };
    const playerMock = {
      fullViewBox: { x: -16, y: -16, w: 832, h: 532 },
      shadowRoot: {
        querySelector(sel) {
          if (sel === 'svg.dg') return origSvg;
          if (sel === '.stage') return stageEl;
          return null;
        },
      },
    };
    globalThis.document = {
      querySelector: sel => (sel === 'dg-player' ? playerMock : null),
      createElementNS: (_ns, tag) => mkCloneable(tag),
    };
    globalThis.getComputedStyle = () => ({ backgroundColor: 'rgb(255, 255, 255)' });
    globalThis.XMLSerializer = class {
      serializeToString(el) { return `viewBox="${el.getAttribute('viewBox')}" w="${el.getAttribute('width')}" h="${el.getAttribute('height')}"`; }
    };

    const fullMarkup = exportCleanSvgInDom({ bg: 'transparent', useFullViewBox: true });
    assert.equal(fullMarkup, 'viewBox="-16 -16 832 532" w="832" h="532"');
    const stepMarkup = exportCleanSvgInDom({ bg: 'transparent', useFullViewBox: false });
    assert.equal(stepMarkup, 'viewBox="0 0 320 200" w="320" h="200"');
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
    if (prevXml === undefined) delete globalThis.XMLSerializer;
    else globalThis.XMLSerializer = prevXml;
    if (prevCS === undefined) delete globalThis.getComputedStyle;
    else globalThis.getComputedStyle = prevCS;
  }
});

test('audit v3.10: s-bar overflow skip, s-bar wire-text-cross, and group-endpoint boundary-cell tolerance', () => {
  const svg = createMockElement('svg', {
    classes: ['dg'],
    rect: { x: 0, y: 0, width: 640, height: 420 },
    viewBox: { x: 0, y: 0, width: 640, height: 420 },
    children: [
      // s-bar with wide external text must NOT trigger node-text-overflow, but wire crossing its label triggers wire-text-cross
      createMockElement('g', {
        classes: ['node', 's-bar'],
        attrs: { 'data-id': 'nBar' },
        children: [
          createMockElement('rect', { classes: ['shape'], bbox: { x: 40, y: 80, w: 180, h: 6 } }),
          createMockElement('text', { classes: ['lbl'], text: 'Primary System Bus Title Long', bbox: { x: 42, y: 54, w: 220, h: 18 } }),
        ],
      }),
      // Group table containing top-left corner cell c00 and interior cell cMid
      createMockElement('g', {
        classes: ['group'],
        attrs: { 'data-id': 'gTbl', 'data-contains': 'c00,cMid' },
        children: [createMockElement('rect', { classes: ['frame'], bbox: { x: 340, y: 120, w: 200, h: 120 } })],
      }),
      createMockElement('g', {
        classes: ['node'],
        attrs: { 'data-id': 'c00' },
        children: [createMockElement('rect', { classes: ['shape'], bbox: { x: 340, y: 120, w: 100, h: 60 } })],
      }),
      createMockElement('g', {
        classes: ['node'],
        attrs: { 'data-id': 'cMid' },
        children: [createMockElement('rect', { classes: ['shape'], bbox: { x: 340, y: 180, w: 100, h: 60 } })],
      }),
      // Link targeting gTbl touching boundary cell c00 slightly within 12px near its tip -> allowed!
      createMockElement('g', {
        classes: ['link'],
        attrs: { 'data-id': 'eProjOk', 'data-from': 'nBar', 'data-to': 'gTbl' },
        children: [
          createMockElement('path', { classes: ['wire'], attrs: { d: 'M120 140 L349 124' }, bbox: { x: 120, y: 124, w: 229, h: 16 } }),
        ],
      }),
      // Orthogonal non-endpoint node for crossing test
      createMockElement('g', {
        classes: ['node'],
        attrs: { 'data-id': 'nOther' },
        children: [createMockElement('rect', { classes: ['shape'], bbox: { x: 80, y: 20, w: 40, h: 20 } })],
      }),
      // Link from nOther crossing nBar's external label -> catches wire-text-cross!
      createMockElement('g', {
        classes: ['link'],
        attrs: { 'data-id': 'eCrossBar', 'data-from': 'nOther', 'data-to': 'c00' },
        children: [
          createMockElement('path', { classes: ['wire'], attrs: { d: 'M100 40 L100 78' }, bbox: { x: 99, y: 40, w: 2, h: 38 } }),
        ],
      }),
      // Link piercing deeply through interior cell cMid even though targeting gTbl -> MUST catch wire-node-pierce!
      createMockElement('g', {
        classes: ['link'],
        attrs: { 'data-id': 'eDeepPierce', 'data-from': 'nBar', 'data-to': 'gTbl' },
        children: [
          createMockElement('path', { classes: ['wire'], attrs: { d: 'M200 210 L460 210' }, bbox: { x: 200, y: 209, w: 260, h: 2 } }),
        ],
      }),
    ],
  });

  const root = createMockElement('shadow-root', { children: [svg] });
  const res = runDomChecks(root, 0);
  const keys = res.findings.map(f => f.key);
  assert.equal(keys.some(k => k === 'node-overflow|nBar'), false, 's-bar skips internal node-text-overflow');
  assert.equal(keys.some(k => k === 'wire-node-pierce|eProjOk|c00'), false, 'group endpoint allows shallow boundary-cell tip touch');
  assert.ok(keys.includes('wire-text-cross|eCrossBar|node:nBar'), `expected wire crossing s-bar label to fail wire-text-cross, got: ${keys.join(', ')}`);
  assert.ok(keys.includes('wire-node-pierce|eDeepPierce|cMid'), `expected deep interior pierce through group member to fail wire-node-pierce, got: ${keys.join(', ')}`);
});

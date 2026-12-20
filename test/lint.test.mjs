import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  LINT_RULES,
  lint,
  formatLintReport,
  vlen,
  normText,
  BUDGET,
} from '../src/lint/index.mjs';
import {
  prepareSource,
  buildQuoteRegex,
  matchQuoteInSource,
} from '../src/lint/quotes.mjs';
import {
  STRUCTURE_RULES,
  groupCyclesRule,
  staticGeometryRule,
} from '../src/lint/rules-structure.mjs';
import {
  PEDAGOGY_RULES,
  topLevelBudgetsRule,
} from '../src/lint/rules-pedagogy.mjs';
import {
  lint as facadeLint,
  lintFile,
  loadDiagram,
  report,
  vlen as facadeVlen,
  normText as facadeNormText,
  BUDGET as facadeBudget,
} from '../tools/lint.mjs';
import { ROOT } from '../src/adapters/fs-loader.mjs';

const DEFAULT_SOURCE = [
  'The UALink protocol provides a high-speed inter-',
  'connect fabric between accelerators and memory.',
  'Packets traverse Switch A then Switch B before reaching Target.',
  'Multi-\r\n  hop forwarding preserves ordering across credit rings.',
].join('\n');

function makeValidDiagram(overrides = {}) {
  return {
    title: 'Sample Diagram',
    summary: 'Three-node link flow overview.',
    layout: 'manual',
    canvas: { w: 800, h: 400 },
    kinds: {
      host: { slot: 1 },
      sw: { slot: 2 },
      mem: { slot: 'neutral' },
    },
    elements: [
      { id: 'n1', type: 'node', kind: 'host', label: 'Host', x: 40, y: 120, w: 120, h: 60 },
      { id: 'n2', type: 'node', kind: 'sw', label: 'Switch A', x: 260, y: 120, w: 140, h: 60 },
      { id: 'n3', type: 'node', kind: 'mem', label: 'Target', x: 500, y: 120, w: 120, h: 60 },
      { id: 'e1', type: 'link', from: 'n1.right:0.5', to: 'n2.left:0.5' },
      { id: 'e2', type: 'link', from: 'n2.right:0.5', to: 'n3.left:0.5' },
    ],
    scenes: [
      {
        id: 'main',
        steps: [
          {
            title: 'Overview',
            say: 'System overview of host, switch, and target.',
          },
          {
            title: 'Ingress Hop',
            say: 'Host sends **packets** to Switch A.',
            focus: ['n1', 'e1', 'n2'],
            flow: ['e1'],
            quote: 'high-speed interconnect fabric',
          },
          {
            title: 'Egress Hop',
            say: 'Switch A forwards **data** to Target.',
            focus: ['n2', 'e2', 'n3'],
            tokens: [{ via: ['e1', 'e2'], from: 'n1' }],
            quote: 'Packets traverse Switch A [...] reaching Target.',
          },
        ],
      },
    ],
    ...overrides,
  };
}

function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dg-lint-test-'));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/* ============================================================================
 * 1. Quotes: hyphenated multi-line wraps, ellipses, normalization
 * ========================================================================== */

test('quotes: prepareSource, buildQuoteRegex, matchQuoteInSource handle multi-line hyphens and ellipses', () => {
  const raw = [
    '“UALink” uses a high-speed inter-',
    'connect and multi-\r\n  hop credit\u00AD-based flow — reliably.',
    'Alpha begins, middle continues, Omega ends.',
  ].join('\n');

  const prepared = prepareSource(raw);
  assert.ok(prepared.includes('\uE000'), 'line-wrap hyphen should become HYPHEN_MARK');
  assert.ok(prepared.includes('"ualink"'), 'smart quotes normalized');
  assert.ok(!prepared.includes('\u00AD'), 'soft hyphen stripped');

  // Matches both de-hyphenated ("interconnect") and hyphenated ("inter-connect" / "multi-hop")
  assert.deepEqual(matchQuoteInSource('high-speed interconnect', prepared), { ok: true, failedPart: null });
  assert.deepEqual(matchQuoteInSource('high-speed inter-connect', prepared), { ok: true, failedPart: null });
  assert.deepEqual(matchQuoteInSource('multi-hop credit-based flow - reliably', prepared), { ok: true, failedPart: null });
  assert.deepEqual(matchQuoteInSource('multihop credit-based', prepared), { ok: true, failedPart: null });
  assert.deepEqual(matchQuoteInSource('multi-\n  hop', prepared), { ok: true, failedPart: null });

  // Ellipses: [...], …, and ... must match in order
  assert.deepEqual(matchQuoteInSource('Alpha begins [...] Omega ends.', prepared), { ok: true, failedPart: null });
  assert.deepEqual(matchQuoteInSource('Alpha begins … Omega ends.', prepared), { ok: true, failedPart: null });
  assert.deepEqual(matchQuoteInSource('Alpha begins ... middle continues ... Omega ends.', prepared), { ok: true, failedPart: null });

  // Out-of-order ellipsis parts must fail on the second part
  const reversed = matchQuoteInSource('Omega ends [...] Alpha begins', prepared);
  assert.equal(reversed.ok, false);
  assert.equal(reversed.failedPart, 'Alpha begins');

  // Empty / ellipsis-only quote fails cleanly
  assert.equal(matchQuoteInSource('', prepared).ok, false);
  assert.equal(matchQuoteInSource('[...] … ...', prepared).ok, false);

  // buildQuoteRegex escapes regex metacharacters safely
  const metaSrc = prepareSource('Latency (ns) is [2+3]*4 = 20.');
  assert.equal(matchQuoteInSource('Latency (ns) is [2+3]*4', metaSrc).ok, true);
  assert.ok(buildQuoteRegex('a+b') instanceof RegExp);
});

/* ============================================================================
 * 2. Forbidden raw styling keys (always error, even in --loose mode)
 * ========================================================================== */

test('theme-agnostic guard: rejects raw style keys on root/kinds/nodes/scenes/steps/notes/tokens, allows link.style', () => {
  const d = makeValidDiagram({
    color: '#ff0000',
    kinds: {
      host: { slot: 1, fill: '#00ff00' },
      sw: { slot: 2 },
      mem: { slot: 'neutral' },
    },
    elements: [
      { id: 'n1', type: 'node', kind: 'host', label: 'Host', x: 40, y: 120, w: 120, h: 60, style: 'solid', backgroundColor: '#fff' },
      { id: 'n2', type: 'node', kind: 'sw', label: 'Switch A', x: 260, y: 120, w: 140, h: 60 },
      { id: 'n3', type: 'node', kind: 'mem', label: 'Target', x: 500, y: 120, w: 120, h: 60 },
      { id: 'e1', type: 'link', from: 'n1', to: 'n2', style: 'bus', curve: true },
      { id: 'e2', type: 'link', from: 'n2', to: 'n3', style: 'dashed' },
    ],
    scenes: [
      {
        id: 'main',
        theme: 'dark',
        steps: [
          { title: 'Overview', say: 'Overview text.', css: 'body{}' },
          {
            title: 'Step 2',
            say: 'Packet sent.',
            focus: ['n1'],
            flow: ['e1'],
            notes: [{ at: 'n1', text: 'Note', font: 'Arial' }],
            tokens: [{ via: ['e1'], stroke: '#000' }],
            quote: 'high-speed interconnect fabric',
          },
          {
            title: 'Step 3',
            say: 'Packet arrives.',
            focus: ['n3'],
            flow: ['e2'],
            quote: 'Packets traverse Switch A [...] reaching Target.',
          },
        ],
      },
    ],
  });

  // Even in loose mode (strict: false), forbidden styling keys and invalid link.style stay in errors!
  const res = lint(d, { sourceText: DEFAULT_SOURCE, strict: false });
  assert.equal(res.fatalErrors.length, 0, 'style violations are alwaysErr, not fatalErrors');
  assert.ok(res.errors.some(e => e.includes('root: forbidden raw styling key "color"')));
  assert.ok(res.errors.some(e => e.includes('kinds.host: forbidden raw styling key "fill"')));
  assert.ok(res.errors.some(e => e.includes('element "n1": forbidden raw styling key "style"')));
  assert.ok(res.errors.some(e => e.includes('element "n1": forbidden raw styling key "backgroundColor"')));
  assert.ok(res.errors.some(e => e.includes('e2: invalid link style "dashed"')));
  assert.ok(res.errors.some(e => e.includes('scene "main": forbidden raw styling key "theme"')));
  assert.ok(res.errors.some(e => e.includes('step 1: forbidden raw styling key "css"')));
  assert.ok(res.errors.some(e => e.includes('notes[0]: forbidden raw styling key "font"')));
  assert.ok(res.errors.some(e => e.includes('tokens[0]: forbidden raw styling key "stroke"')));
  // Allowed link.style='bus' is NOT flagged as forbidden styling, and bus+curve emits warning
  assert.ok(!res.errors.some(e => e.includes('element "e1": forbidden raw styling key')));
  assert.ok(res.warnings.some(w => w.includes('e1: bus style with curve renders approximately')));
});

/* ============================================================================
 * 3. 3-color DFS group containment cycle detection
 * ========================================================================== */

test('group-cycles: 3-color DFS catches 2-cycles, 3-cycles, self-containment, and passes acyclic nesting', () => {
  // Acyclic nesting: g1 -> g2 -> n1
  const acyclic = makeValidDiagram({
    layout: 'elk',
    canvas: undefined,
    elements: [
      { id: 'n1', type: 'node', label: 'A' },
      { id: 'n2', type: 'node', label: 'B' },
      { id: 'g2', type: 'group', label: 'Inner', contains: ['n1'] },
      { id: 'g1', type: 'group', label: 'Outer', contains: ['g2', 'n2'] },
      { id: 'e1', type: 'link', from: 'n1', to: 'n2' },
    ],
    scenes: [
      {
        id: 'main',
        steps: [
          { title: 'Overview', say: 'Nested groups.' },
          { title: 'Step 2', say: 'Flow.', focus: ['n1'], flow: ['e1'], quote: 'high-speed interconnect fabric' },
          { title: 'Step 3', say: 'Done.', focus: ['n2'], flow: ['e1'], quote: 'Packets traverse Switch A' },
        ],
      },
    ],
  });
  const okRes = lint(acyclic, { sourceText: DEFAULT_SOURCE });
  assert.deepEqual(okRes.errors, []);
  assert.deepEqual(okRes.warnings, []);

  // 3-node group cycle: g1 -> g2 -> g3 -> g1, plus self-reference gSelf -> gSelf
  const cyclic = makeValidDiagram({
    layout: 'elk',
    canvas: undefined,
    elements: [
      { id: 'n1', type: 'node', label: 'A' },
      { id: 'g1', type: 'group', contains: ['g2'] },
      { id: 'g2', type: 'group', contains: ['g3'] },
      { id: 'g3', type: 'group', contains: ['g1'] },
      { id: 'gSelf', type: 'group', contains: ['gSelf', 'ghost'] },
    ],
  });
  const badRes = lint(cyclic, { sourceText: DEFAULT_SOURCE });
  assert.ok(badRes.fatalErrors.some(e => e.includes('group containment cycle detected: g1 -> g2 -> g3 -> g1')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('gSelf.contains cannot reference itself')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('gSelf.contains references unknown id "ghost"')));

  // Direct 2-cycle via isolated rule execution
  const twoCycle = {
    layout: 'elk',
    elements: [
      { id: 'ga', type: 'group', contains: ['gb'] },
      { id: 'gb', type: 'group', contains: ['ga'] },
    ],
  };
  const isoRes = lint(twoCycle, { rules: [groupCyclesRule] });
  assert.ok(isoRes.fatalErrors.some(e => e.includes('group containment cycle detected: ga -> gb -> ga')));
});

/* ============================================================================
 * 4. sourceItems inventory matching & missing-item failure
 * ========================================================================== */

test('source-inventory: matches label/text/sub/combined with normalization and flags missing entries', () => {
  const base = makeValidDiagram({
    elements: [
      { id: 'n1', type: 'node', kind: 'host', label: 'Host', sub: 'Tx–Engine', x: 40, y: 120, w: 120, h: 60 },
      { id: 'n2', type: 'node', kind: 'sw', label: 'Switch A', x: 260, y: 120, w: 140, h: 60 },
      { id: 'n3', type: 'node', kind: 'mem', label: 'Target', x: 500, y: 120, w: 120, h: 60 },
      { id: 'lbl', type: 'label', text: '“Credit Ring”', x: 300, y: 60 },
      { id: 'e1', type: 'link', from: 'n1', to: 'n2' },
      { id: 'e2', type: 'link', from: 'n2', to: 'n3' },
    ],
    sourceItems: ['Host Tx-Engine', 'switch a', '"Credit Ring"', 'Target'],
  });
  const pass = lint(base, { sourceText: DEFAULT_SOURCE });
  assert.deepEqual(pass.errors, []);

  // Missing item & empty entry
  const missing = makeValidDiagram({
    sourceItems: ['Host', 'Missing Block', '   '],
  });
  const strictRes = lint(missing, { sourceText: DEFAULT_SOURCE, strict: true });
  assert.ok(strictRes.errors.some(e => e.includes('sourceItems missing from diagram elements: "Missing Block"')));
  assert.ok(strictRes.errors.some(e => e.includes('sourceItems contains an empty or non-string entry')));
  assert.equal(strictRes.fatalErrors.length, 0);

  // Loose mode downgrades missing sourceItems to warnings
  const looseRes = lint(missing, { sourceText: DEFAULT_SOURCE, strict: false });
  assert.equal(looseRes.errors.length, 0);
  assert.ok(looseRes.warnings.some(w => w.includes('sourceItems missing from diagram elements: "Missing Block"')));

  // original set without sourceItems emits warning
  const withOrig = makeValidDiagram({ original: './orig.png' });
  const origRes = lint(withOrig, { sourceText: DEFAULT_SOURCE });
  assert.equal(origRes.errors.length, 0);
  assert.ok(origRes.warnings.some(w => w.includes('sourceItems not specified')));
});

/* ============================================================================
 * 5. ADHD budgets in strict vs loose mode
 * ========================================================================== */

test('ADHD budgets: enforces step count, title, summary, say, bold, focus, notes, step 1 overview in strict vs loose', () => {
  const tooLongSummary = '这是一个超过四十个视觉字符长度限制的超长的一句话心理模型总结用来触发严格预算告警检查测试文本';
  const tooLongTitle = '这是一个超过十八个视觉字符的超长步骤标题文本';
  const tooLongSay =
    '这是**第一**个重点，这是**第二**个重点，这是**第三**个重点，' +
    '并且整段解说文字的长度故意设计得远远超过七十个中文视觉字符的上限以便同时验证加粗数量限制与解说字数限制规则是否准确生效。';
  const tooLongNote = '超过十二个字的超长气泡注释内容';

  const d = makeValidDiagram({
    title: '  ',
    summary: tooLongSummary,
    elements: [
      { id: 'n1', type: 'node', x: 10, y: 10, w: 80, h: 40, label: 'N1' },
      { id: 'n2', type: 'node', x: 110, y: 10, w: 80, h: 40, label: 'N2' },
      { id: 'n3', type: 'node', x: 210, y: 10, w: 80, h: 40, label: 'N3' },
      { id: 'n4', type: 'node', x: 310, y: 10, w: 80, h: 40, label: 'N4' },
      { id: 'n5', type: 'node', x: 410, y: 10, w: 80, h: 40, label: 'N5' },
      { id: 'n6', type: 'node', x: 510, y: 10, w: 80, h: 40, label: 'N6' },
      { id: 'n7', type: 'node', x: 610, y: 10, w: 80, h: 40, label: 'N7' },
    ],
    scenes: [
      {
        id: 'main',
        steps: [
          // Only 2 steps (< 3), step 1 has focus (violates overview rule), >6 focus, >2 notes, long note/title/say, >2 bold, zero motion
          {
            title: tooLongTitle,
            say: tooLongSay,
            focus: ['n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'n7'],
            notes: [
              { at: 'n1', text: tooLongNote },
              { at: 'n2', text: '' },
              { at: 'n3', text: 'ok' },
            ],
          },
          {
            title: 'Step 2',
            say: 'Valid step two.',
            focus: ['n2'],
            quote: 'high-speed interconnect fabric',
          },
        ],
      },
    ],
  });

  const strictRes = lint(d, { sourceText: DEFAULT_SOURCE, strict: true });
  assert.equal(strictRes.fatalErrors.length, 0, 'budget violations are policy errors, not fatal');
  assert.ok(strictRes.errors.some(e => e.includes('title is required')));
  assert.ok(strictRes.errors.some(e => e.includes('summary too long')));
  assert.ok(strictRes.errors.some(e => e.includes('2 steps (must be 3–24)')));
  assert.ok(strictRes.errors.some(e => e.includes('title too long')));
  assert.ok(strictRes.errors.some(e => e.includes('say too long')));
  assert.ok(strictRes.errors.some(e => e.includes('more than 2 bold highlights')));
  assert.ok(strictRes.errors.some(e => e.includes('7 focus items (max 6)')));
  assert.ok(strictRes.errors.some(e => e.includes('main scene step 1 must be an overview (no focus)')));
  assert.ok(strictRes.errors.some(e => e.includes('3 notes (max 2 per step)')));
  assert.ok(strictRes.errors.some(e => e.includes('note without text')));
  assert.ok(strictRes.errors.some(e => e.includes(`note "${tooLongNote}" too long`)));
  assert.ok(strictRes.warnings.some(w => w.includes('scene has zero motion')));

  // Loose mode moves EVERY policy error to warnings and yields 0 errors
  const looseRes = lint(d, { sourceText: DEFAULT_SOURCE, strict: false });
  assert.equal(looseRes.errors.length, 0);
  assert.ok(looseRes.warnings.length >= strictRes.errors.length + strictRes.warnings.length);

  // 24 steps passes step count budget; >24 steps (25) fails and zero focused steps check still holds
  const steps24 = Array.from({ length: 24 }, (_, idx) => ({
    title: `Step ${idx + 1}`,
    say: 'Tutorial step.',
    focus: idx === 0 ? undefined : ['n1'],
    flow: idx === 0 ? undefined : ['e1'],
    quote: idx === 0 ? undefined : 'high-speed interconnect fabric',
  }));
  const d24 = makeValidDiagram({ scenes: [{ id: 'main', steps: steps24 }] });
  const r24 = lint(d24, { sourceText: DEFAULT_SOURCE });
  assert.deepEqual(r24.errors, []);

  const manySteps = Array.from({ length: 25 }, (_, idx) => ({
    title: `Step ${idx + 1}`,
    say: 'No focus here.',
    quote: idx === 0 ? undefined : 'high-speed interconnect fabric',
  }));
  const d25 = makeValidDiagram({ scenes: [{ id: 'main', steps: manySteps }] });
  const r25 = lint(d25, { sourceText: DEFAULT_SOURCE });
  assert.ok(r25.errors.some(e => e.includes('25 steps (must be 3–24)')));
  assert.ok(r25.errors.some(e => e.includes('must have at least 1 focused step')));
});

/* ============================================================================
 * 6. Token path continuity & broken path detection
 * ========================================================================== */

test('tokens: validates continuous chains (including reversed link) and catches broken chains / bad from', () => {
  // Continuous chain where e2 is defined n3 -> n2 (reversed relative to token travel n1 -> n2 -> n3)
  const validRev = makeValidDiagram({
    elements: [
      { id: 'n1', type: 'node', label: 'A', x: 40, y: 120, w: 100, h: 50 },
      { id: 'n2', type: 'node', label: 'B', x: 240, y: 120, w: 100, h: 50 },
      { id: 'n3', type: 'node', label: 'C', x: 440, y: 120, w: 100, h: 50 },
      { id: 'e1', type: 'link', from: 'n1', to: 'n2' },
      { id: 'e2', type: 'link', from: 'n3', to: 'n2' },
    ],
    scenes: [
      {
        id: 'main',
        steps: [
          { title: 'Overview', say: 'Overview.' },
          {
            title: 'Auto Start',
            say: 'Auto-resolved chain.',
            focus: ['n1', 'n2', 'n3'],
            tokens: [{ via: ['e1', 'e2'] }],
            quote: 'high-speed interconnect fabric',
          },
          {
            title: 'Explicit Start',
            say: 'Explicit start chain.',
            focus: ['n3', 'n2', 'n1'],
            tokens: [{ via: ['e2', 'e1'], from: 'n3' }],
            quote: 'Packets traverse Switch A',
          },
        ],
      },
    ],
  });
  assert.deepEqual(lint(validRev, { sourceText: DEFAULT_SOURCE }).errors, []);

  // Broken paths & bad single-link from
  const broken = makeValidDiagram({
    elements: [
      { id: 'n1', type: 'node', label: 'A', x: 20, y: 20, w: 80, h: 40 },
      { id: 'n2', type: 'node', label: 'B', x: 140, y: 20, w: 80, h: 40 },
      { id: 'n3', type: 'node', label: 'C', x: 260, y: 20, w: 80, h: 40 },
      { id: 'n4', type: 'node', label: 'D', x: 380, y: 20, w: 80, h: 40 },
      { id: 'e1', type: 'link', from: 'n1', to: 'n2' },
      { id: 'e2', type: 'link', from: 'n3', to: 'n4' },
    ],
    scenes: [
      {
        id: 'main',
        steps: [
          { title: 'Overview', say: 'Overview.' },
          {
            title: 'Bad Single From',
            say: 'Wrong start node.',
            focus: ['n1'],
            tokens: [
              { via: ['e1'], from: 'n4' },
              { via: [] },
            ],
            quote: 'high-speed interconnect fabric',
          },
          {
            title: 'Broken Chain',
            say: 'Disconnected links.',
            focus: ['n2'],
            tokens: [{ via: ['e1', 'e2'], from: 'n1' }],
            quote: 'Packets traverse Switch A',
          },
        ],
      },
    ],
  });
  const res = lint(broken, { sourceText: DEFAULT_SOURCE });
  assert.ok(res.fatalErrors.some(e => e.includes('token from "n4" is not an endpoint of link "e1"')));
  assert.ok(res.fatalErrors.some(e => e.includes('token needs via:[linkIds]')));
  assert.ok(res.fatalErrors.some(e => e.includes('token path breaks at link "e2"')));
});

/* ============================================================================
 * 7. >= 50% main-scene verbatim quote threshold & non-verbatim tag acceptance
 * ========================================================================== */

test('grounding gate: enforces >=50% main-scene verbatim quotes and accepts non-verbatim tags', () => {
  // 5 steps -> 4 non-overview steps -> need at least ceil(4 * 0.5) = 2 verified quotes.
  // Case A: only 1 verified quote + 3 tagged non-verbatim -> fails >=50% threshold!
  const underThreshold = makeValidDiagram({
    scenes: [
      {
        id: 'main',
        steps: [
          { title: 'Overview', say: 'Overview.' },
          { title: 'Step 2', say: 'Quoted step.', focus: ['n1'], flow: ['e1'], quote: 'high-speed interconnect fabric' },
          { title: 'Step 3', say: 'Inferred step.', focus: ['n2'], tag: '推断 · 架构示意' },
          { title: 'Step 4', say: 'Common step.', focus: ['n3'], tag: '通用知识' },
          { title: 'Step 5', say: 'Assumed step.', focus: ['n2'], tag: '假设场景' },
        ],
      },
    ],
  });
  const rUnder = lint(underThreshold, { sourceText: DEFAULT_SOURCE });
  assert.equal(rUnder.errors.length, 1);
  assert.ok(rUnder.errors[0].includes('only 1/4 non-overview steps have verified quotes (need at least 2)'));

  // Case B: 2 verified quotes + 2 tagged non-verbatim -> passes!
  const meetsThreshold = makeValidDiagram({
    scenes: [
      {
        id: 'main',
        steps: [
          { title: 'Overview', say: 'Overview.' },
          { title: 'Step 2', say: 'Quoted 1.', focus: ['n1'], flow: ['e1'], quote: 'high-speed interconnect fabric' },
          { title: 'Step 3', say: 'Quoted 2.', focus: ['n2'], flow: ['e2'], quote: 'Multi-hop forwarding preserves ordering' },
          { title: 'Step 4', say: 'Tagged 1.', focus: ['n3'], tag: '示意' },
          { title: 'Step 5', say: 'Tagged 2.', focus: ['n1'], tag: '非原文补充' },
        ],
      },
      // Secondary scene: step 1 MAY have focus, and no 50% scene quote threshold, only per-step tag/quote check
      {
        id: 'alt',
        steps: [
          { title: 'Alt 1', say: 'Alt tagged 1.', focus: ['n1'], flow: ['e1'], tag: '示意' },
          { title: 'Alt 2', say: 'Alt tagged 2.', focus: ['n2'], tag: '推断' },
          { title: 'Alt 3', say: 'Alt tagged 3.', focus: ['n3'], tag: '通用知识' },
        ],
      },
    ],
  });
  const rOk = lint(meetsThreshold, { sourceText: DEFAULT_SOURCE });
  assert.deepEqual(rOk.errors, []);
  assert.deepEqual(rOk.warnings, []);

  // Case C: non-overview step missing both quote and valid tag + fabricated quote fails
  const ungrounded = makeValidDiagram({
    scenes: [
      {
        id: 'main',
        steps: [
          { title: 'Overview', say: 'Overview.' },
          { title: 'No Quote', say: 'Untagged claim.', focus: ['n1'], flow: ['e1'], tag: '背景' },
          { title: 'Bad Quote', say: 'Fabricated.', focus: ['n2'], quote: 'quantum teleportation bus' },
        ],
      },
    ],
  });
  const rBad = lint(ungrounded, { sourceText: DEFAULT_SOURCE });
  assert.ok(rBad.errors.some(e => e.includes('requires a verbatim quote or non-verbatim tag')));
  assert.ok(rBad.errors.some(e => e.includes('quote NOT found in source: "quantum teleportation bus"')));

  // Case D: no sourceText emits warning and skips quote verification
  const rNoSrc = lint(ungrounded, { sourceText: null });
  assert.equal(rNoSrc.errors.length, 0);
  assert.ok(rNoSrc.warnings.some(w => w.includes('sourceText not provided — quote verification skipped')));
});

/* ============================================================================
 * 8. Faithful vs ELK vs manual coordinate/canvas rules, vertical fit, standalone route
 * ========================================================================== */

test('layout modes: faithful, ELK, and manual coordinate/canvas/overlap/vertical/route rules', () => {
  // Faithful mode: canvas optional, auto-group with contains needs no x/y/w/h,
  // node requires x/y but optional w/h, standalone route guide link allowed, vertical label fit checks swapped w/h.
  const faithful = makeValidDiagram({
    layout: 'faithful',
    canvas: undefined,
    elements: [
      { id: 'n1', type: 'node', label: 'A', x: 50, y: 100 },
      { id: 'n2', type: 'node', label: 'Tall Vertical Label', vertical: true, x: 200, y: 50, w: 34, h: 200 },
      { id: 'nNarrow', type: 'node', label: 'Very Long Vertical Label Text', vertical: true, x: 300, y: 50, w: 14, h: 60 },
      { id: 'gAuto', type: 'group', label: 'Auto Box', contains: ['n1', 'n2'] },
      { id: 'guide1', type: 'link', style: 'guide', route: [[0, 20], [400, 20]] },
      { id: 'e1', type: 'link', from: 'n1.right:0.5', to: 'n2.left:0.5' },
    ],
    scenes: [
      {
        id: 'main',
        steps: [
          { title: 'Overview', say: 'Faithful layout overview.' },
          { title: 'Step 2', say: 'Flow.', focus: ['n1'], flow: ['e1'], quote: 'high-speed interconnect fabric' },
          { title: 'Step 3', say: 'Done.', focus: ['n2'], flow: ['guide1'], quote: 'Packets traverse Switch A' },
        ],
      },
    ],
  });
  const fRes = lint(faithful, { sourceText: DEFAULT_SOURCE });
  assert.deepEqual(fRes.errors, []);
  // n2 fits vertically (w=34 > stackH=19.2, h=200 > widest=~176), so NO warning on n2
  assert.ok(!fRes.warnings.some(w => w.includes('n2:')));
  // nNarrow overflows BOTH height and width when vertical: true
  assert.ok(fRes.warnings.some(w => w.includes('nNarrow: vertical label') && w.includes('may not fit height')));
  assert.ok(fRes.warnings.some(w => w.includes('nNarrow: vertical label') && w.includes('may not fit width')));

  // Faithful mode: empty group without contains MUST provide x, y, w, h; overlapping nodes are policy error
  const faithfulBad = makeValidDiagram({
    layout: 'faithful',
    canvas: { w: 400, h: 300 },
    elements: [
      { id: 'n1', type: 'node', label: 'A', x: 50, y: 50, w: 100, h: 60 },
      { id: 'n2', type: 'node', label: 'B', x: 100, y: 70, w: 100, h: 60 }, // overlaps n1
      { id: 'nOut', type: 'node', label: 'Out', x: 350, y: 50, w: 100, h: 60 }, // outside canvas
      { id: 'gEmpty', type: 'group', label: 'Manual Box' }, // missing x/y/w/h
      { id: 'e1', type: 'link', from: 'n1', to: 'n2' },
    ],
    scenes: [
      {
        id: 'main',
        steps: [
          { title: 'Overview', say: 'Overview.' },
          { title: 'Step 2', say: 'Step 2.', focus: ['n1'], flow: ['e1'], quote: 'high-speed interconnect fabric' },
          { title: 'Step 3', say: 'Step 3.', focus: ['n2'], flow: ['e1'], quote: 'Packets traverse Switch A' },
        ],
      },
    ],
  });
  const fbRes = lint(faithfulBad, { sourceText: DEFAULT_SOURCE });
  assert.ok(fbRes.fatalErrors.some(e => e.includes('gEmpty: x must be a number')));
  assert.ok(fbRes.fatalErrors.some(e => e.includes('gEmpty: w must be a positive number')));
  assert.ok(fbRes.errors.some(e => e.includes('nodes "n1" and "n2" overlap')));
  assert.ok(fbRes.errors.some(e => e.includes('nOut: outside canvas')));

  // ELK mode: standalone route link without from/to is NOT allowed; malformed endpoint fraction fails
  const elkBad = makeValidDiagram({
    layout: { engine: 'elk', direction: 'DIAGONAL', aspectRatio: -1, nodeGap: -5 },
    canvas: undefined,
    elements: [
      { id: 'n1', type: 'node', label: 'A', shape: 'star', vertical: 'yes' },
      { id: 'n2', type: 'node', label: 'B' },
      { id: 'guide1', type: 'link', style: 'guide', route: [[0, 0], [100, 0]] },
      { id: 'e1', type: 'link', from: 'n1.top:', to: 'n2.badside:1.5', labelPos: [10], constraint: 'no' },
    ],
  });
  const elkRes = lint(elkBad, { sourceText: DEFAULT_SOURCE });
  assert.ok(elkRes.fatalErrors.some(e => e.includes('layout.direction "DIAGONAL"')));
  assert.ok(elkRes.fatalErrors.some(e => e.includes('layout.aspectRatio must be a positive number')));
  assert.ok(elkRes.fatalErrors.some(e => e.includes('layout.nodeGap must be a non-negative number')));
  assert.ok(elkRes.fatalErrors.some(e => e.includes('n1: unknown shape "star"')));
  assert.ok(elkRes.fatalErrors.some(e => e.includes('n1: vertical must be a boolean')));
  assert.ok(elkRes.fatalErrors.some(e => e.includes('guide1.from: required endpoint string')));
  assert.ok(elkRes.fatalErrors.some(e => e.includes('e1.from: anchor fraction must be 0..1')));
  assert.ok(elkRes.fatalErrors.some(e => e.includes('e1.to: bad side "badside"')));
  assert.ok(elkRes.fatalErrors.some(e => e.includes('e1.to: anchor fraction must be 0..1')));
  assert.ok(elkRes.fatalErrors.some(e => e.includes('e1: link labelPos must be a [x, y] coordinate pair')));
  assert.ok(elkRes.fatalErrors.some(e => e.includes('e1: link constraint must be a boolean')));

  // Manual mode without canvas fails; nested node strictly inside another node is NOT an overlap error
  const manualNoCanvas = makeValidDiagram({
    layout: 'manual',
    canvas: undefined,
    elements: [
      { id: 'outer', type: 'node', label: 'Outer', x: 10, y: 10, w: 200, h: 120 },
      { id: 'inner', type: 'node', label: 'In', x: 40, y: 40, w: 60, h: 40 },
      { id: 'e1', type: 'link', from: 'outer', to: 'inner' },
    ],
    scenes: [
      {
        id: 'main',
        steps: [
          { title: 'Overview', say: 'Overview.' },
          { title: 'Step 2', say: 'Flow.', focus: ['outer'], flow: ['e1'], quote: 'high-speed interconnect fabric' },
          { title: 'Step 3', say: 'Done.', focus: ['inner'], flow: ['e1'], quote: 'Packets traverse Switch A' },
        ],
      },
    ],
  });
  const mRes = lint(manualNoCanvas, { sourceText: DEFAULT_SOURCE });
  assert.ok(mRes.fatalErrors.some(e => e.includes('canvas.w / canvas.h are required in manual-coordinate mode')));
  assert.ok(!mRes.errors.some(e => e.includes('overlap')), 'strictly nested node must not trigger overlap error');
});

/* ============================================================================
 * 9. Modular architecture, formatLintReport, pure src/lint/*, and lintFile facade
 * ========================================================================== */

test('architecture: modular rule registry, custom rules, formatLintReport, pure src/lint/*, and facade exports', () => {
  // Exact 10 rules registered across structure (7) + pedagogy (3)
  assert.deepEqual(
    STRUCTURE_RULES.map(r => r.id),
    ['theme-agnostic-root', 'layout-and-canvas', 'kinds', 'elements', 'references', 'group-cycles', 'static-geometry']
  );
  assert.deepEqual(
    PEDAGOGY_RULES.map(r => r.id),
    ['top-level-budgets', 'source-inventory', 'scenes-and-steps']
  );
  assert.equal(LINT_RULES.length, 10);

  // Custom rules subset runs only selected rules
  const onlyTop = lint({ title: '', summary: '' }, { rules: [topLevelBudgetsRule] });
  assert.equal(onlyTop.fatalErrors.length, 0);
  assert.equal(onlyTop.errors.length, 2);
  assert.equal(onlyTop.warnings.length, 0);

  // Static geometry standalone rule check with chip inset
  const chipRes = lint(
    {
      layout: 'elk',
      elements: [{ id: 'c1', type: 'node', shape: 'chip', label: 'LongChipLabel', w: 90, h: 60 }],
    },
    { rules: [staticGeometryRule] }
  );
  assert.ok(chipRes.warnings.some(w => w.includes('c1: label "LongChipLabel"')));

  // Non-object diagram input
  const nonObj = lint(null);
  assert.deepEqual(nonObj.fatalErrors, ['diagram data is not an object']);
  assert.deepEqual(nonObj.errors, ['diagram data is not an object']);

  // Pure formatLintReport
  const formatted = formatLintReport(
    {
      errors: ['fatal boom', 'policy oops'],
      fatalErrors: ['fatal boom'],
      warnings: ['heads up'],
    },
    'demo.json: '
  );
  assert.equal(
    formatted,
    [
      '  ✗ [fatal] fatal boom',
      '  ✗ policy oops',
      '  ! heads up',
      'demo.json: 2 error(s) (1 fatal), 1 warning(s)',
    ].join('\n')
  );

  // Verify ZERO node:*, fs, elkjs, or @viz-js/viz imports inside src/lint/*
  for (const fname of ['index.mjs', 'quotes.mjs', 'rules-structure.mjs', 'rules-pedagogy.mjs']) {
    const src = fs.readFileSync(path.join(ROOT, 'src', 'lint', fname), 'utf8');
    assert.equal(/\bfrom\s+['"]node:/.test(src), false, `src/lint/${fname} must not import node:*`);
    assert.equal(/\bfrom\s+['"]fs['"]/.test(src), false, `src/lint/${fname} must not import fs`);
    assert.equal(src.includes('@viz-js/viz'), false, `src/lint/${fname} must not reference @viz-js/viz`);
    assert.equal(src.includes('elkjs'), false, `src/lint/${fname} must not reference elkjs`);
  }

  // Backward-compatible exports on tools/lint.mjs
  assert.equal(facadeLint, lint);
  assert.equal(facadeVlen, vlen);
  assert.equal(facadeNormText, normText);
  assert.equal(facadeBudget, BUDGET);
  assert.equal(typeof lintFile, 'function');
  assert.equal(typeof loadDiagram, 'function');
  assert.equal(typeof report, 'function');

  // lintFile missing sourceText handling
  withTempDir(dir => {
    const diagPath = path.join(dir, 'd.json');
    fs.writeFileSync(diagPath, JSON.stringify(makeValidDiagram({ sourceText: './missing.txt' })), 'utf8');
    const r = lintFile(diagPath);
    assert.ok(r.errors[0].startsWith('source text not found:'));
    assert.equal(r.fatalErrors.length, 0);
  });
});

/* ============================================================================
 * 10. All 5 real examples pass lintFile with 0 errors and 0 warnings
 * ========================================================================== */

test('examples: all 34 real examples/* diagrams pass lintFile with 0 errors and 0 warnings', () => {
  const examplesRoot = path.join(ROOT, 'examples');
  const dirs = fs.readdirSync(examplesRoot, { withFileTypes: true })
    .filter(d => d.isDirectory())
    .map(d => d.name)
    .sort();
  assert.ok(dirs.length >= 34, `expected >= 34 example directories, found ${dirs.length}`);

  for (const name of dirs) {
    const dir = path.join(examplesRoot, name);
    const diagFile = path.join(dir, 'diagram.json');
    const staticFile = path.join(dir, 'static.json');
    const storyFile = path.join(dir, 'story-trace.json');

    if (fs.existsSync(diagFile)) {
      const res = lintFile(diagFile);
      assert.deepEqual(res.errors, [], `expected ${name}/diagram.json to have 0 errors, got: ${res.errors.join('; ')}`);
      assert.deepEqual(res.fatalErrors, [], `expected ${name}/diagram.json to have 0 fatalErrors`);
      assert.deepEqual(res.warnings, [], `expected ${name}/diagram.json to have 0 warnings, got: ${res.warnings.join('; ')}`);
    } else {
      assert.ok(fs.existsSync(staticFile) && fs.existsSync(storyFile), `expected ${name} to contain diagram.json or static.json + story-trace.json`);
      const stRes = lintFile(staticFile, null, { staticOnly: true });
      assert.deepEqual(stRes.errors, [], `expected ${name}/static.json to have 0 errors`);
      assert.deepEqual(stRes.fatalErrors, [], `expected ${name}/static.json to have 0 fatalErrors`);
      const srRes = lintFile(storyFile);
      assert.deepEqual(srRes.errors, [], `expected ${name}/story-trace.json to have 0 errors, got: ${srRes.errors.join('; ')}`);
      assert.deepEqual(srRes.fatalErrors, [], `expected ${name}/story-trace.json to have 0 fatalErrors`);
      assert.deepEqual(srRes.warnings, [], `expected ${name}/story-trace.json to have 0 warnings, got: ${srRes.warnings.join('; ')}`);
    }
  }
});

/* ============================================================================
 * 11. Universal toolkit lint upgrades
 * ========================================================================== */

test('quotes: strips PDF page markers, running headers/footers, bare CR, and MIPI line numbers without relaxing wording', () => {
  const pdfSrc = [
    '<!-- p.56 -->',
    'Ultra Accelerator Link Consortium Inc. (UALink) – UALink 200G DL/PL 2.0',
    '',
    'Data Link',
    '56',
    '',
    '© 2025 ULTRA ACCELERATOR LINK CONSORTIUM, INC. ALL RIGHTS RESERVED.',
    'The transmitter monitors both physical lanes and uses high-speed inter-',
    'Evaluation Copy',
    '<!-- p.57 -->',
    'Ultra Accelerator Link Consortium Inc. (UALink) – UALink 200G DL/PL 2.0',
    '',
    'Data Link',
    '57',
    '',
    '© 2025 ULTRA ACCELERATOR LINK CONSORTIUM, INC. ALL RIGHTS RESERVED.',
    'connect signaling up to 1024 Accelerators.',
    '120',
    'The lane state machine transitions from LP-11',
    '121',
    'to LP-01 before entering burst mode.',
    'The receiver validates CRC across',
    '122',
    '123',
    '124',
    'every incoming flit payload.',
    'Bare CR\rinter-\rconnect check.',
    'Bit:',
    '0',
    '1',
    '2',
  ].join('\n');

  const prepared = prepareSource(pdfSrc);
  assert.equal(
    matchQuoteInSource(
      'The transmitter monitors both physical lanes and uses high-speed interconnect signaling up to 1024 Accelerators.',
      prepared
    ).ok,
    true
  );
  assert.equal(
    matchQuoteInSource(
      'The lane state machine transitions from LP-11 to LP-01 before entering burst mode.',
      prepared
    ).ok,
    true
  );
  assert.equal(
    matchQuoteInSource('The receiver validates CRC across every incoming flit payload.', prepared).ok,
    true
  );
  assert.equal(matchQuoteInSource('Bare CR interconnect check.', prepared).ok, true);
  // Genuine inline numbers and non-prose bit lists remain intact and wording remains strict!
  assert.equal(matchQuoteInSource('signaling up to 2048 Accelerators', prepared).ok, false);
  assert.equal(matchQuoteInSource('The receiver ignores CRC across every incoming flit payload.', prepared).ok, false);
  assert.equal(matchQuoteInSource('Bit: 0 1 2', prepared).ok, true);
});

test('structure: validates wave elements, new node/group/link fields, and allows semantic group.fill', () => {
  const validUniversal = makeValidDiagram({
    layout: 'faithful',
    canvas: undefined,
    elements: [
      { id: 'm1', type: 'node', shape: 'mux', orient: 'left', dashed: true, sharp: true, double: true, stack: true, label: 'MUX', x: 20, y: 20, w: 80, h: 90 },
      { id: 'c1', type: 'node', shape: 'cylinder', label: 'FIFO', x: 140, y: 20, w: 90, h: 80 },
      { id: 'h1', type: 'node', shape: 'hexagon', orient: 'up', label: 'CRC', x: 260, y: 20, w: 90, h: 90 },
      { id: 'x1', type: 'node', shape: 'xor', x: 380, y: 40, w: 32, h: 32 },
      { id: 'd1', type: 'node', shape: 'dot', x: 440, y: 50, w: 10, h: 10 },
      { id: 'b1', type: 'node', shape: 'brace', orient: 'right', label: 'Long outside brace text', x: 470, y: 20, w: 18, h: 64 },
      { id: 'v1', type: 'node', label: 'Lane', vertical: true, verticalDir: 'down', x: 520, y: 20, w: 36, h: 120 },
      { id: 'g1', type: 'group', border: 'solid', fill: 'tint', label: 'Domain', labelPos: 'top-outside', contains: ['m1', 'c1'] },
      { id: 'g2', type: 'group', border: 'none', fill: 'none', label: 'Hidden Frame', labelPos: 'bottom-outside', contains: ['h1'] },
      {
        id: 'w1',
        type: 'wave',
        label: 'CLK',
        x: 40,
        y: 180,
        h: 30,
        segments: [
          { type: 'clk', w: 80, cycles: 4 },
          { type: 'data', w: 90, label: 'HDR', highlight: true },
          { type: 'ramp', w: 40, from: 0, to: 1 },
          { type: 'gap', w: 20 },
        ],
      },
      { id: 'e1', type: 'link', from: 'm1.right', to: 'c1.left', style: 'block', z: 'top', label: 'bus', labelRotate: true, labelBg: true },
    ],
    scenes: [
      {
        id: 'main',
        steps: [
          { title: 'Overview', say: 'Universal primitives overview.' },
          { title: 'Flow', say: 'Signal moves through mux.', focus: ['m1', 'w1'], flow: [{ id: 'e1', reverse: true }], quote: 'high-speed interconnect fabric' },
          { title: 'Done', say: 'Signal reaches FIFO.', focus: ['c1'], flow: ['e1'], quote: 'Packets traverse Switch A' },
        ],
      },
    ],
  });
  const okRes = lint(validUniversal, { sourceText: DEFAULT_SOURCE });
  assert.deepEqual(okRes.errors, []);
  assert.deepEqual(okRes.warnings, []);

  // Invalid new fields and wave errors
  const badUniversal = makeValidDiagram({
    layout: 'faithful',
    canvas: undefined,
    elements: [
      { id: 'n1', type: 'node', shape: 'mux', orient: 'diag', verticalDir: 'side', sharp: 'yes', double: 1, stack: 'no', dashed: 0, fill: '#123456', x: 20, y: 20, w: 80, h: 60 },
      { id: 'g1', type: 'group', border: 'dotted', fill: '#ff0000', labelPos: 'center-out', x: 10, y: 10, w: 100, h: 80 },
      { id: 'wBad1', type: 'wave', segments: [] },
      { id: 'wBad2', type: 'wave', x: 10, y: 10, h: -5, segments: [{ type: 'sine', w: 0, from: 2, cycles: -1, highlight: 'yes', color: '#000' }] },
      { id: 'e1', type: 'link', from: 'n1', to: 'g1', z: 'bottom', labelRotate: 'yes', labelBg: 1 },
    ],
  });
  const badRes = lint(badUniversal, { sourceText: DEFAULT_SOURCE });
  assert.ok(badRes.fatalErrors.some(e => e.includes('n1: invalid orient "diag"')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('n1: invalid verticalDir "side"')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('n1: sharp must be a boolean')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('n1: double must be a boolean')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('n1: stack must be a boolean')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('n1: dashed must be a boolean')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('n1: invalid node fill "#123456"')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('g1: invalid group border "dotted"')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('g1: invalid group fill "#ff0000"')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('g1: invalid group labelPos "center-out"')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('wBad1: wave needs numeric x, y')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('wBad1: wave segments must be a non-empty array')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('wBad2: wave h must be a positive number')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('wBad2.segments[0]: invalid wave segment type "sine"')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('wBad2.segments[0]: w must be a positive number')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('wBad2.segments[0]: from must be a number in 0..1')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('wBad2.segments[0]: cycles must be a positive number')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('wBad2.segments[0]: highlight must be a boolean')));
  assert.ok(badRes.errors.some(e => e.includes('wBad2.segments[0]: forbidden raw styling key "color"')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('e1: invalid link z "bottom"')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('e1: link labelRotate must be a boolean')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('e1: link labelBg must be a boolean')));
});

test('static-geometry: diamond/circle/xor inscribed inequalities, brace/dot exemption, and step.set overflow checks', () => {
  const res = lint(
    {
      layout: 'elk',
      fontSize: 16,
      elements: [
        { id: 'dTight', type: 'node', shape: 'diamond', label: 'Long Decision Text', w: 160, h: 70 },
        { id: 'dOk', type: 'node', shape: 'diamond', label: 'OK?', w: 140, h: 80 },
        { id: 'cTight', type: 'node', shape: 'circle', label: 'Overflow', w: 72, h: 40 },
        { id: 'xTight', type: 'node', shape: 'xor', label: 'XOR Gate', w: 60, h: 40 },
        { id: 'cOk', type: 'node', shape: 'circle', label: 'S0', w: 64, h: 64 },
        { id: 'braceFree', type: 'node', shape: 'brace', label: 'Very Long External Brace Caption', w: 18, h: 64 },
        { id: 'dotFree', type: 'node', shape: 'dot', label: 'Junction', w: 10, h: 10 },
        { id: 'boxMut', type: 'node', shape: 'box', label: 'OK', w: 80, h: 40 },
      ],
      scenes: [
        {
          id: 'main',
          steps: [
            { title: 'S1', say: 'Check set.', set: { boxMut: 'Way Too Long Replacement Label', dOk: 'Huge Replacement Text Inside Diamond' } },
          ],
        },
      ],
    },
    { rules: [staticGeometryRule] }
  );

  assert.ok(res.warnings.some(w => w.includes('dTight: diamond label') && w.includes('> 0.96')));
  assert.ok(!res.warnings.some(w => w.startsWith('dOk:')));
  assert.ok(res.warnings.some(w => w.includes('cTight: circle label') && w.includes('> 0.98')));
  assert.ok(res.warnings.some(w => w.includes('xTight: xor label') && w.includes('> 0.98')));
  assert.ok(!res.warnings.some(w => w.startsWith('cOk:')));
  assert.ok(!res.warnings.some(w => w.includes('braceFree')));
  assert.ok(!res.warnings.some(w => w.includes('dotFree')));
  assert.ok(res.warnings.some(w => w.includes('scene "main" step 1 set.boxMut: label')));
  assert.ok(res.warnings.some(w => w.includes('scene "main" step 1 set.dOk: diamond label')));
});

test('pedagogy: sourceItems compact newlines + kinds.name + wave labels, step.flow objects, geometric route token chains', () => {
  const d = makeValidDiagram({
    layout: 'faithful',
    canvas: undefined,
    kinds: {
      host: { slot: 1, name: 'Host Domain' },
      sw: { slot: 2, name: 'Switch Core' },
      mem: { slot: 'neutral' },
    },
    elements: [
      { id: 'n1', type: 'node', kind: 'host', label: 'T\nH', x: 20, y: 40, w: 60, h: 60 },
      { id: 'n2', type: 'node', kind: 'sw', label: 'Write/\nAtomic', x: 180, y: 40, w: 100, h: 60 },
      {
        id: 'w1',
        type: 'wave',
        label: 'DQS_N',
        x: 40,
        y: 160,
        h: 28,
        segments: [
          { type: 'low', w: 40 },
          { type: 'data', w: 90, label: 'CMD_PKT' },
        ],
      },
      // Node-connected link n1.right (80, 70) -> n2.left (180, 70)
      { id: 'e1', type: 'link', from: 'n1.right:0.5', to: 'n2.left:0.5' },
      // Touching standalone route links (second one intentionally reversed in point order)
      { id: 'r1', type: 'link', route: [[180, 70], [320, 70]] },
      { id: 'r2', type: 'link', route: [[320, 150], [320, 70]] },
      // Disconnected standalone route
      { id: 'rFar', type: 'link', route: [[500, 300], [600, 300]] },
    ],
    sourceItems: ['TH', 'Write/Atomic', 'Host Domain', 'DQS_N', 'CMD_PKT'],
    scenes: [
      {
        id: 'main',
        steps: [
          { title: 'Overview', say: 'Overview with compact items and route chains.' },
          {
            title: 'Reverse Flow & Route Token',
            say: 'Token traverses connected link then touching standalone routes.',
            focus: ['n1', 'e1', 'r1', 'r2'],
            flow: ['e1', { id: 'r1', reverse: true }],
            tokens: [
              { via: ['r1', 'r2'] },
              { via: ['e1', 'r1', 'r2'], from: 'n1' },
            ],
            quote: 'high-speed interconnect fabric',
          },
          {
            title: 'Single Flow Object',
            say: 'Single reversed flow object works cleanly.',
            focus: ['n2'],
            flow: { id: 'r2', reverse: false },
            quote: 'Packets traverse Switch A',
          },
        ],
      },
    ],
  });

  const okRes = lint(d, { sourceText: DEFAULT_SOURCE });
  assert.deepEqual(okRes.errors, []);

  // Disconnected standalone route token chain + invalid flow item must still fail fatally
  const bad = structuredClone(d);
  bad.scenes[0].steps[1].tokens.push({ via: ['r1', 'rFar'] });
  bad.scenes[0].steps[1].flow.push({ id: 'e1', reverse: 'yes' });
  bad.scenes[0].steps[1].flow.push({ reverse: true });
  bad.scenes[0].steps[1].flow.push({ id: 'n1' });
  const badRes = lint(bad, { sourceText: DEFAULT_SOURCE });
  assert.ok(badRes.fatalErrors.some(e => e.includes('token path breaks at link "r1"') || e.includes('token path breaks at link "rFar"')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('flow "e1" reverse must be a boolean')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('flow item must be a link id string or { id, reverse? }')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('flow → "n1" must be link')));
});

test('route3 staticOnly lint & P0 step/token lint validation', () => {
  // Pure static.json (no scenes, no summary) passes staticOnly lint with 0E/0W!
  const staticDoc = {
    title: 'Static Topology',
    layout: 'faithful',
    kinds: { host: { slot: 1 }, sw: { slot: 2 } },
    sourceItems: ['Host', 'Switch A'],
    elements: [
      { id: 'n1', type: 'node', kind: 'host', label: 'Host', x: 40, y: 80, w: 100, h: 50 },
      { id: 'n2', type: 'node', kind: 'sw', label: 'Switch A', x: 240, y: 80, w: 120, h: 50 },
      { id: 'e1', type: 'link', kind: 'host', from: 'n1.right', to: 'n2.left' },
    ],
  };
  const stPass = lint(staticDoc, { staticOnly: true });
  assert.deepEqual(stPass.errors, []);
  assert.deepEqual(stPass.warnings, []);

  // Full lint rejects staticDoc because scenes & summary are missing
  const fullFail = lint(staticDoc);
  assert.ok(fullFail.fatalErrors.some(e => e.includes('scenes: at least one scene is required')));
  assert.ok(fullFail.errors.some(e => e.includes('summary')));

  // staticOnly STILL enforces forbidden keys, missing sourceItems, and structural errors!
  const stBad = {
    ...staticDoc,
    color: '#000',
    sourceItems: ['Host', 'Missing Block'],
  };
  const stBadRes = lint(stBad, { staticOnly: true });
  assert.ok(stBadRes.errors.some(e => e.includes('forbidden raw styling key "color"')));
  assert.ok(stBadRes.errors.some(e => e.includes('sourceItems missing from diagram elements: "Missing Block"')));

  // P0 fields valid
  const p0Good = makeValidDiagram({
    scenes: [
      {
        id: 'main',
        trail: 'auto',
        steps: [
          { title: 'Overview', say: 'All components.' },
          {
            title: 'Send Request',
            say: 'Host sends **request**.',
            focus: ['n1', 'e1'],
            tokens: [
              { via: ['e1'], tone: 'ok', dur: 1.2, delay: 0, once: true },
              { via: ['e2'], tone: 'danger', after: 0, repeat: 2 },
            ],
            quote: 'high-speed interconnect fabric',
          },
          {
            title: 'Target Ack',
            say: 'Target receives **data**.',
            focus: ['n3'],
            visited: ['n1'],
            tokens: [{ via: ['e2'], tone: 'kind', reverse: true, once: true }],
            quote: 'Packets traverse Switch A',
          },
        ],
      },
    ],
  });
  assert.deepEqual(lint(p0Good, { sourceText: DEFAULT_SOURCE }).errors, []);

  // P0 fields invalid (bad trail, unknown visited, bad tone, bad once/repeat/dur/delay, bad after / cycle)
  const p0Bad = makeValidDiagram({
    scenes: [
      {
        id: 'main',
        trail: 'manual',
        steps: [
          { title: 'Overview', say: 'All.' },
          {
            title: 'Bad P0',
            say: 'Invalid P0 fields.',
            focus: ['n1'],
            visited: ['noSuchId'],
            tokens: [
              { via: ['e1'], tone: 'warn', dur: 0, delay: -1, once: 1, repeat: 0, after: 1 },
              { via: ['e2'], after: 0 },
              { via: ['e1'], after: 2 },
              { via: ['e2'], after: 9 },
            ],
            quote: 'high-speed interconnect fabric',
          },
          { title: 'End', say: 'Done.', focus: ['n3'], quote: 'Packets traverse Switch A' },
        ],
      },
    ],
  });
  const badP0Res = lint(p0Bad, { sourceText: DEFAULT_SOURCE });
  assert.ok(badP0Res.fatalErrors.some(e => e.includes('trail "manual" must be "off" or "auto"')));
  assert.ok(badP0Res.fatalErrors.some(e => e.includes('visited → unknown id "noSuchId"')));
  assert.ok(badP0Res.fatalErrors.some(e => e.includes('tokens[0].tone "warn" must be accent|ok|danger|kind')));
  assert.ok(badP0Res.fatalErrors.some(e => e.includes('tokens[0].dur must be a positive number')));
  assert.ok(badP0Res.fatalErrors.some(e => e.includes('tokens[0].delay must be a non-negative number')));
  assert.ok(badP0Res.fatalErrors.some(e => e.includes('tokens[0].once must be a boolean')));
  assert.ok(badP0Res.fatalErrors.some(e => e.includes('tokens[0].repeat must be a positive integer')));
  assert.ok(badP0Res.fatalErrors.some(e => e.includes('tokens[2].after cannot reference itself')));
  assert.ok(badP0Res.fatalErrors.some(e => e.includes('tokens[3].after index 9 out of bounds')));
  assert.ok(badP0Res.fatalErrors.some(e => e.includes('token after cycle detected')));
});

test('P1 overlays: regions and badges lint budgets, refs, kinds, corners, tones, and motion detection', () => {
  const validP1 = makeValidDiagram({
    scenes: [
      {
        id: 'main',
        steps: [
          { title: 'Overview', say: 'All components.' },
          {
            title: 'Framed Window',
            say: 'Frame Host and Switch A in order.',
            focus: ['n1', 'n2'],
            regions: [{ of: ['n1', 'n2'], tone: 'kind', kind: 'host', pad: 8, dashed: true }],
            badges: [
              { at: 'n1', text: '1', corner: 'tl', tone: 'accent' },
              { at: 'n2', corner: 'tr', tone: 'ok' },
            ],
            quote: 'high-speed interconnect fabric',
          },
          {
            title: 'Done',
            say: 'Target receives.',
            focus: ['n3'],
            badges: [{ at: 'n3', text: 'A', tone: 'kind' }],
            quote: 'Packets traverse Switch A',
          },
        ],
      },
    ],
  });
  const okRes = lint(validP1, { sourceText: DEFAULT_SOURCE });
  assert.deepEqual(okRes.errors, []);
  assert.deepEqual(okRes.warnings, []); // regions/badges count as motion!

  const badP1 = makeValidDiagram({
    scenes: [
      {
        id: 'main',
        steps: [
          { title: 'Overview', say: 'All.' },
          {
            title: 'Too Many Overlays',
            say: 'Invalid regions and badges.',
            focus: ['n1'],
            regions: [
              { of: ['n1'], label: 'Forbidden inline label', color: '#f00' },
              { of: ['n2'], tone: 'warn', kind: 'unknownKind', pad: -4, dashed: 'no' },
              { of: [] },
              { of: ['missingId'] },
            ],
            badges: [
              { at: 'n1', text: 'Toolong' },
              { at: 'n2', text: '   ' },
              { at: 'n3', corner: 'center', tone: 'warn', bg: '#fff' },
              { at: 'ghostB', text: '4' },
              { at: 'n1', text: '5' },
              { at: 'n2', text: '6' },
              { at: 'n3', text: '7' },
            ],
            quote: 'high-speed interconnect fabric',
          },
          { title: 'End', say: 'Done.', focus: ['n3'], quote: 'Packets traverse Switch A' },
        ],
      },
    ],
  });
  const badRes = lint(badP1, { sourceText: DEFAULT_SOURCE });
  assert.ok(badRes.errors.some(e => e.includes('4 regions (max 3 per step)')));
  assert.ok(badRes.errors.some(e => e.includes('regions[0].label is not supported')));
  assert.ok(badRes.errors.some(e => e.includes('forbidden raw styling key "color"')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('regions[1].tone "warn"')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('regions[1].kind "unknownKind" not declared')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('regions[1].pad must be a non-negative number')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('regions[1].dashed must be a boolean')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('regions[2] needs of:[elementIds]')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('regions[3].of → unknown id "missingId"')));
  assert.ok(badRes.errors.some(e => e.includes('7 badges (max 6 per step)')));
  assert.ok(badRes.errors.some(e => e.includes('badge "Toolong" too long')));
  assert.ok(badRes.errors.some(e => e.includes('badges[1] text cannot be empty')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('badges[2].corner "center" must be tl|tr|bl|br')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('badges[2].tone "warn"')));
  assert.ok(badRes.errors.some(e => e.includes('forbidden raw styling key "bg"')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('badges[3].at → unknown id "ghostB"')));
});

test('P2 trace: validates string & object entries, counts as motion, rejects non-link and bad reverse', () => {
  const validTrace = makeValidDiagram({
    scenes: [
      {
        id: 'main',
        steps: [
          { title: 'Overview', say: 'All nodes.' },
          {
            title: 'Forward Trace',
            say: 'Trace forward link.',
            focus: ['n1'],
            trace: ['e1'],
            quote: 'high-speed interconnect fabric',
          },
          {
            title: 'Reverse Trace',
            say: 'Trace reverse link.',
            focus: ['n3'],
            trace: { id: 'e2', reverse: true },
            quote: 'Packets traverse Switch A',
          },
        ],
      },
    ],
  });
  const okRes = lint(validTrace, { sourceText: DEFAULT_SOURCE });
  assert.deepEqual(okRes.errors, []);
  assert.deepEqual(okRes.warnings, []);

  const badTrace = structuredClone(validTrace);
  badTrace.scenes[0].steps[1].trace = ['n1', { id: 'e1', reverse: 'yes', stroke: '#000' }, { reverse: true }];
  const badRes = lint(badTrace, { sourceText: DEFAULT_SOURCE });
  assert.ok(badRes.fatalErrors.some(e => e.includes('trace → "n1" must be link')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('trace "e1" reverse must be a boolean')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('trace item must be a link id string or { id, reverse? }')));
  assert.ok(badRes.errors.some(e => e.includes('forbidden raw styling key "stroke"')));
});

test('v3.7 tri-state provenance (prompt + sourceItems) and grid/sequence/contour lint rules', () => {
  // 1. Prompt-only mode with complete sourceItems: 0 errors AND 0 warnings (no missing-sourceText warning!)
  const promptOk = makeValidDiagram({
    layout: { engine: 'grid', colGap: 32, rowGap: 40, uniformCols: true, stretchCells: false },
    canvas: undefined,
    prompt: 'Host sends REQ to Switch A, then Switch B forwards to Target.',
    sourceItems: ['Host', 'Switch A', 'Switch B', 'Target'],
    elements: [
      { id: 'n1', type: 'node', kind: 'host', label: 'Host', row: 0, col: 0 },
      { id: 'n2', type: 'node', kind: 'sw', label: 'Switch A', row: 0, col: 1 },
      { id: 'n3', type: 'node', kind: 'sw', label: 'Switch B', row: 1, col: 0 },
      { id: 'n4', type: 'node', kind: 'host', label: 'Target', row: 1, col: 1 },
      { id: 'w1', type: 'wave', label: 'CLK', row: 2, segments: [{ type: 'clk', w: 100 }] },
      { id: 'gCross', type: 'group', overlay: true, label: 'Pod', contains: ['n1', 'n4'], contour: 'M0 0 L40 0 L40 40 L0 40 Z' },
      { id: 'e1', type: 'link', from: 'n1', to: 'n2' },
      { id: 'e2', type: 'link', from: 'n2', to: 'n4' },
    ],
    scenes: [
      {
        id: 'main',
        steps: [
          { title: 'Overview', say: 'Prompt-only overview.' },
          { title: 'Hop 1', say: 'Host sends to Switch A.', focus: ['n1', 'n2'], flow: ['e1'] },
          { title: 'Hop 2', say: 'Switch A reaches Target.', focus: ['n4'], flow: ['e2'] },
        ],
      },
    ],
  });
  const resOk = lint(promptOk, { sourceText: null });
  assert.deepEqual(resOk.errors, []);
  assert.deepEqual(resOk.warnings, []);

  // 2. Prompt-only mode rejects fabricated step.quote and missing sourceItems entity
  const promptBad = structuredClone(promptOk);
  promptBad.sourceItems.push('HallucinatedDMA');
  promptBad.scenes[0].steps[1].quote = 'fabricated spec quote';
  const resBad = lint(promptBad, { sourceText: null });
  assert.ok(resBad.errors.some(e => e.includes('sourceItems missing from diagram elements: "HallucinatedDMA"')));
  assert.ok(resBad.errors.some(e => e.includes('step.quote is not allowed in prompt-only mode without sourceText')));

  // 3. Invalid grid/sequence/group fields caught cleanly
  const structBad = structuredClone(promptOk);
  structBad.layout = { engine: 'sequence', actorGap: -5, uniformCols: 'yes' };
  structBad.elements[0].row = -1;
  structBad.elements[0].colSpan = 0;
  structBad.elements[5].overlay = 'yes';
  structBad.elements[5].contour = '';
  const resStruct = lint(structBad, { sourceText: null });
  assert.ok(resStruct.fatalErrors.some(e => e.includes('layout.actorGap must be a non-negative number')));
  assert.ok(resStruct.fatalErrors.some(e => e.includes('layout.uniformCols must be a boolean')));
  assert.ok(resStruct.fatalErrors.some(e => e.includes('n1: row must be a non-negative integer')));
  assert.ok(resStruct.fatalErrors.some(e => e.includes('n1: colSpan must be a positive integer')));
  assert.ok(resStruct.fatalErrors.some(e => e.includes('gCross: group overlay must be a boolean')));
  assert.ok(resStruct.fatalErrors.some(e => e.includes('gCross: group contour must be a non-empty SVG path string')));

  // 4. Graphviz layout options, node.layer alias, and link.path lint validation
  const gvOk = makeValidDiagram({
    layout: { engine: 'graphviz', direction: 'DOWN', splines: 'spline', gvEngine: 'dot', concentrate: false },
    canvas: undefined,
    prompt: 'Host transitions to Switch A then Target.',
    sourceItems: ['Host', 'Switch A', 'Target'],
    elements: [
      { id: 'n1', type: 'node', kind: 'host', label: 'Host', layer: 'FIRST' },
      { id: 'n2', type: 'node', kind: 'sw', label: 'Switch A' },
      { id: 'n3', type: 'node', kind: 'host', label: 'Target', layer: 'LAST' },
      { id: 'e1', type: 'link', from: 'n1', to: 'n2', path: 'M 40 40 C 80 10 120 10 160 40' },
      { id: 'e2', type: 'link', from: 'n2', to: 'n3', path: 'M 160 40 C 200 70 240 70 280 40' },
    ],
    scenes: [
      {
        id: 'main',
        steps: [
          { title: 'Overview', say: 'Graphviz FSM overview.' },
          { title: 'Step 2', say: 'Token traverses Bezier path.', focus: ['n1', 'n2'], tokens: [{ via: ['e1', 'e2'] }] },
          { title: 'Step 3', say: 'Reached Target.', focus: ['n3'], trace: ['e2'] },
        ],
      },
    ],
  });
  const gvResOk = lint(gvOk, { sourceText: null });
  assert.deepEqual(gvResOk.errors, []);
  assert.deepEqual(gvResOk.warnings, []);

  const gvBad = structuredClone(gvOk);
  gvBad.layout = { engine: 'graphviz', splines: 'bezier-magic', gvEngine: 'twopi', concentrate: 'yes' };
  gvBad.elements[0].layer = 'TOP';
  gvBad.elements[3].path = '';
  const gvResBad = lint(gvBad, { sourceText: null });
  assert.ok(gvResBad.fatalErrors.some(e => e.includes('layout.splines "bezier-magic"')));
  assert.ok(gvResBad.fatalErrors.some(e => e.includes('layout.gvEngine "twopi"')));
  assert.ok(gvResBad.fatalErrors.some(e => e.includes('layout.concentrate must be a boolean')));
  assert.ok(gvResBad.fatalErrors.some(e => e.includes('n1: invalid layer "TOP"')));
  assert.ok(gvResBad.fatalErrors.some(e => e.includes('e1: path must be a non-empty SVG path string')));
});

test('WaveDrom compact wave syntax, data sourceItems matching, and <waveId>@<cycle> causal timing links lint cleanly', () => {
  assert.equal(LINT_RULES.length, 10, 'LINT_RULES count remains strictly 10');

  const waveOk = {
    version: 1,
    title: 'AXI Read Timing',
    summary: 'Compact WaveDrom tracks with causal timing edges.',
    prompt: 'Draw ACLK, ARREADY, RVALID, and RDATA with Beat0 and Beat1 (SLVERR) plus Stall callout.',
    sourceItems: ['ACLK', 'ARREADY', 'RVALID', 'RDATA', 'Beat0', 'Beat1 (SLVERR)', 'Stall'],
    layout: { engine: 'grid', rowGap: 18 },
    kinds: {
      clk: { slot: 4, name: 'Clock' },
      sig: { slot: 1, name: 'Control' },
      bus: { slot: 3, name: 'Data' },
    },
    elements: [
      { id: 'w_clk', type: 'wave', kind: 'clk', label: 'ACLK', row: 0, wave: 'P.....', ticks: 'C', tickStart: 0 },
      { id: 'w_rdy', type: 'wave', kind: 'sig', label: 'ARREADY', row: 1, wave: '010...', nodes: '.a....' },
      { id: 'w_vld', type: 'wave', kind: 'sig', label: 'RVALID', row: 2, wave: '0.1..0' },
      { id: 'w_dat', type: 'wave', kind: 'bus', label: 'RDATA', row: 3, wave: 'x.=5z|', data: ['Beat0', 'Beat1 (SLVERR)'] },
      { id: 'e_trig', type: 'link', kind: 'sig', from: 'w_rdy@a', to: 'w_vld@2', label: 'Handshake' },
      { id: 'e_span', type: 'link', kind: 'bus', from: 'w_vld@2:top', to: 'w_vld@4:top', arrow: 'both', label: 'Stall' },
    ],
    scenes: [
      {
        id: 'main',
        steps: [
          { title: 'Overview: 6 Cycles', say: 'All **ACLK** sampling edges align across 4 rails.' },
          { title: 'Trigger Read Beat', say: '**ARREADY** triggers **RVALID** and Beat0.', focus: ['w_rdy', 'w_vld', 'w_dat', 'e_trig'], trace: ['e_trig'] },
          { title: 'SLVERR Window', say: 'Error beat **Beat1 (SLVERR)** enters high-Z.', focus: ['w_dat', 'e_span'], regions: [{ of: ['w_clk', 'w_dat'], t0: 0.5, t1: 0.8, tone: 'danger' }] },
        ],
      },
    ],
  };
  const okRes = lint(waveOk, { sourceText: null });
  assert.deepEqual(okRes.errors, []);
  assert.deepEqual(okRes.warnings, []);

  // Invalid WaveDrom chars, bad data type, missing @cycle on wave endpoint, bad node char, and invalid wave side
  const waveBad = structuredClone(waveOk);
  waveBad.elements[0].wave = 'P..$..';
  waveBad.elements[3].data = [123];
  waveBad.elements[4].from = 'w_rdy';
  waveBad.elements[4].to = 'w_vld@q';
  waveBad.elements[5].from = 'w_vld@2:left';
  const badRes = lint(waveBad, { sourceText: null });
  assert.ok(badRes.fatalErrors.some(e => e.includes('w_clk: wave string must be non-empty and contain only valid WaveDrom chars')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('w_dat: wave data must be an array of strings')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('e_trig.from: wave endpoint "w_rdy" requires @<cycle> anchor')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('e_trig.to: invalid wave cycle/node anchor "w_vld@q"')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('e_span.from: bad wave side "left"')));
});

test('v3.9 lint: validates scene.camera, step.camera, step.pulse, forbidden keys, and motion detection', () => {
  const ok = makeValidDiagram({
    prompt: 'Host sends packet to Switch A then Target.',
    sourceItems: ['Host', 'Switch A', 'Target'],
    scenes: [
      {
        id: 'main',
        camera: 'focus',
        steps: [
          { title: 'Overview', say: 'Full system overview.', camera: 'fit' },
          { title: 'Pulse Step', say: 'Highlight Host.', focus: ['n1'], pulse: ['n1', 'e1'] },
          {
            title: 'Director Cam',
            say: 'Frame Switch and Target.',
            focus: ['n2', 'n3'],
            camera: { target: ['n2', 'e2', 'n3'], pad: 40, maxZoom: 2.5, zoom: null, dur: 500 },
          },
          {
            title: 'Explicit Zoom',
            say: 'Fixed zoom on Target.',
            focus: ['n3'],
            camera: { target: 'n3', zoom: 2.2, dur: 0 },
          },
        ],
      },
    ],
  });
  const okRes = lint(ok, { sourceText: null });
  assert.deepEqual(okRes.errors, []);
  assert.deepEqual(okRes.warnings, []);

  const bad = structuredClone(ok);
  bad.scenes[0].camera = 'orbit';
  bad.scenes[0].steps[0].camera = 42;
  bad.scenes[0].steps[1].pulse = ['ghost'];
  bad.scenes[0].steps[2].camera = { target: ['missing'], pad: -5, maxZoom: 5, zoom: 0.8, dur: 2500, color: '#fff' };
  bad.scenes[0].steps[3].camera = { target: [] };
  const badRes = lint(bad, { sourceText: null });
  assert.ok(badRes.fatalErrors.some(e => e.includes('camera "orbit" must be "fit" or "focus"')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('camera must be "fit", "focus", or an options object')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('pulse → unknown id "ghost"')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('camera.target → unknown id "missing"')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('camera.pad must be a positive number')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('camera.maxZoom must be a number in 1..4')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('camera.zoom must be a number in 1..4')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('camera.dur must be a number in 0..2000')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('camera.target must not be an empty array')));
  assert.ok(badRes.errors.some(e => e.includes('forbidden raw styling key "color"')));
});

test('v3.10 lint: subdiagram group.layout, node/group semantic fill, sharp, contentAlign, bar, routing & gap', () => {
  for (const rootMode of ['faithful', 'manual']) {
    const valid = makeValidDiagram({
      layout: rootMode,
      ...(rootMode === 'manual' ? { canvas: { w: 800, h: 480 } } : { canvas: undefined }),
      prompt: 'Primary Bus feeds Bridge Header into Type 1 Table.',
      sourceItems: ['Primary Bus', 'Header', 'Reg0', 'Type 1'],
      kinds: { b: { slot: 4 }, cell: { slot: 1 } },
      elements: [
        { id: 'nBus', type: 'node', shape: 'bar', label: 'Primary Bus', labelPos: 'top', x: 20, y: 20, w: 220, h: 6 },
        {
          id: 'gBridge',
          type: 'group',
          border: 'solid',
          fill: 'solid',
          sharp: true,
          contentAlign: 'right',
          kind: 'b',
          layout: { engine: 'grid', colGap: 0, rowGap: 0 },
          contains: ['gCfg'],
        },
        {
          id: 'gCfg',
          type: 'group',
          border: 'solid',
          fill: 'surface',
          sharp: true,
          label: 'Type 1',
          labelPos: 'top-outside',
          contains: ['nHdr', 'nReg0'],
        },
        { id: 'nHdr', type: 'node', fill: 'surface', sharp: true, kind: 'cell', row: 0, col: 0, label: 'Header' },
        { id: 'nReg0', type: 'node', fill: 'tint', sharp: true, kind: 'cell', row: 1, col: 0, label: 'Reg0' },
        { id: 'e1', type: 'link', from: 'nBus.bottom:0.5', to: 'gBridge.top:0.5', arrow: 'none', routing: 'straight' },
        { id: 'e2', type: 'link', from: 'nHdr.right:0', to: 'nReg0.left:0', routing: 'straight' },
        { id: 'lBit', type: 'label', text: '31', attach: 'gCfg', side: 'top', labelAt: 0, gap: 4 },
      ],
      scenes: [
        { steps: [
          { title: 'Overview', say: 'Subdiagram system.' },
          { title: 'Focus Bus', say: 'Inspect **Primary Bus**.', focus: ['nBus'] },
          { title: 'Focus Header', say: 'Inspect **Header**.', focus: ['nHdr'], trace: ['e2'] },
        ] },
      ],
    });
    const res = lint(valid, { sourceText: null });
    assert.deepEqual(res.errors, [], `${rootMode} subdiagram failed: ${res.errors.join('; ')}`);
    assert.deepEqual(res.warnings, [], `${rootMode} subdiagram warnings: ${res.warnings.join('; ')}`);
  }

  const bad = makeValidDiagram({
    layout: 'grid',
    prompt: 'Host Switch Target',
    sourceItems: ['Host', 'Switch', 'Target'],
    elements: [
      { id: 'n1', type: 'node', label: 'Host', fill: '#ff0000' },
      { id: 'n2', type: 'node', shape: 'bar', label: 'Switch', labelPos: 'center' },
      { id: 'g1', type: 'group', border: 'solid', fill: 'gradient', sharp: 'no', contentAlign: 'bottom-right', layout: { engine: 'badEngine' }, contains: ['n1'] },
      { id: 'e1', type: 'link', from: 'n1', to: 'n2', routing: 'diagonal' },
      { id: 'l1', type: 'label', text: 'Target', attach: 'n1', side: 'right', gap: -3 },
    ],
  });
  const badRes = lint(bad, { sourceText: null });
  assert.ok(badRes.fatalErrors.some(e => e.includes('n1: invalid node fill "#ff0000"')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('n2: invalid bar labelPos "center"')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('g1: invalid group fill "gradient"')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('g1: group sharp must be a boolean')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('g1: invalid group contentAlign "bottom-right"')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('g1.layout.engine "badEngine"')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('e1: invalid link routing "diagonal"')));
  assert.ok(badRes.fatalErrors.some(e => e.includes('l1: label gap must be a non-negative number')));
});

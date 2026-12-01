// Automated architecture, dependency-layer isolation, acyclic graph, module-size,
// and coding-standard guardrails for DiaMotion.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = path.join(ROOT, 'src');

function walkFiles(dir, predicate = () => true) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '__pycache__') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full, predicate));
    } else if (predicate(full)) {
      out.push(full);
    }
  }
  return out.sort();
}

function relPath(absPath) {
  return path.relative(ROOT, absPath).replace(/\\/g, '/');
}

function extractStaticSpecifiers(code) {
  // Strip single-line and block comments, then match top-level import/export...from statements
  const stripped = code
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
  const specs = [];
  const re = /^[ \t]*(?:import|export)\s+(?:[^;'"]*?\s+from\s+)?['"]([^'"]+)['"]\s*;?/gm;
  let m;
  while ((m = re.exec(stripped)) !== null) {
    specs.push(m[1]);
  }
  return specs;
}

function extractDynamicImports(code) {
  const stripped = code
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
  const specs = [];
  const re = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  let m;
  while ((m = re.exec(stripped)) !== null) {
    specs.push(m[1]);
  }
  return specs;
}

test('architecture: every src/**/*.mjs module stays cohesive and <= 900 lines', () => {
  const MAX_SRC_LINES = 900;
  const srcFiles = walkFiles(SRC_DIR, f => f.endsWith('.mjs'));
  assert.ok(srcFiles.length >= 25, 'expected modular src/ tree');

  const oversized = [];
  for (const file of srcFiles) {
    const lines = fs.readFileSync(file, 'utf8').split('\n').length;
    if (lines > MAX_SRC_LINES) {
      oversized.push(`${relPath(file)} (${lines} lines > ${MAX_SRC_LINES})`);
    }
  }
  assert.deepEqual(oversized, [], `Oversized modules found:\n${oversized.join('\n')}`);
});

test('architecture: static ESM import graph across src/**/*.mjs is 100% acyclic', () => {
  const srcFiles = walkFiles(SRC_DIR, f => f.endsWith('.mjs'));
  const adj = new Map();

  for (const file of srcFiles) {
    const code = fs.readFileSync(file, 'utf8');
    const deps = [];
    for (const spec of extractStaticSpecifiers(code)) {
      if (spec.startsWith('.')) {
        const resolved = path.resolve(path.dirname(file), spec);
        assert.ok(
          fs.existsSync(resolved),
          `${relPath(file)} imports non-existent relative specifier "${spec}"`
        );
        deps.push(resolved);
      }
    }
    adj.set(file, deps);
  }

  // 3-color DFS cycle detection (0 = unvisited, 1 = visiting, 2 = visited)
  const color = new Map();
  const stack = [];
  const cycles = [];

  function dfs(u) {
    color.set(u, 1);
    stack.push(u);
    for (const v of adj.get(u) || []) {
      const c = color.get(v) || 0;
      if (c === 1) {
        const idx = stack.indexOf(v);
        const cycle = [...stack.slice(idx), v].map(relPath).join(' -> ');
        cycles.push(cycle);
      } else if (c === 0) {
        dfs(v);
      }
    }
    stack.pop();
    color.set(u, 2);
  }

  for (const file of srcFiles) {
    if ((color.get(file) || 0) === 0) dfs(file);
  }

  assert.deepEqual(cycles, [], `Circular static dependencies detected:\n${cycles.join('\n')}`);
});

test('architecture: strict 6-layer dependency boundaries, lazy WASM isolation, and no sideways engine imports', () => {
  const srcFiles = walkFiles(SRC_DIR, f => f.endsWith('.mjs'));
  const ENGINE_ENTRIES = new Set([
    'src/layout/engines/manual.mjs',
    'src/layout/engines/faithful.mjs',
    'src/layout/engines/elk.mjs',
    'src/layout/engines/grid.mjs',
    'src/layout/engines/sequence.mjs',
    'src/layout/engines/graphviz.mjs',
  ]);

  const violations = [];

  for (const file of srcFiles) {
    const rel = relPath(file);
    const code = fs.readFileSync(file, 'utf8');
    const staticSpecs = extractStaticSpecifiers(code);
    const dynSpecs = extractDynamicImports(code);
    const allSpecs = [...staticSpecs, ...dynSpecs];

    const resolveLayer = spec => {
      if (!spec.startsWith('.')) return `pkg:${spec}`;
      const targetRel = relPath(path.resolve(path.dirname(file), spec));
      const parts = targetRel.split('/');
      return parts[0] === 'src' ? parts[1] : targetRel;
    };

    // 1. Browser-bundled & pure layers: zero node:* and zero external packages
    const isBrowserBundled =
      rel.startsWith('src/core/') ||
      rel.startsWith('src/player/') ||
      rel.startsWith('src/audit/dom-') ||
      rel === 'src/audit/svg-export.mjs';

    if (isBrowserBundled) {
      for (const spec of allSpecs) {
        if (!spec.startsWith('.')) {
          violations.push(`${rel}: browser-bundled module must not import "${spec}"`);
        }
      }
      if (/\bexport\s+default\b/.test(code)) {
        violations.push(`${rel}: browser-bundled module must not use "export default"`);
      }
      if (/\bexport\s*\*/.test(code)) {
        violations.push(`${rel}: browser-bundled module must not use "export *"`);
      }
      if (dynSpecs.length > 0) {
        violations.push(`${rel}: browser-bundled module must not use dynamic import()`);
      }
    }

    // 2. Layer-by-layer upward dependency rules
    if (rel.startsWith('src/core/')) {
      for (const spec of allSpecs) {
        if (resolveLayer(spec) !== 'core') {
          violations.push(`${rel}: src/core/* may only depend on src/core/* (found "${spec}")`);
        }
      }
    } else if (rel.startsWith('src/player/')) {
      for (const spec of allSpecs) {
        const layer = resolveLayer(spec);
        if (layer !== 'player' && layer !== 'core') {
          violations.push(`${rel}: src/player/* may only depend on core/player (found "${spec}")`);
        }
      }
    } else if (rel.startsWith('src/lint/')) {
      for (const spec of allSpecs) {
        const layer = resolveLayer(spec);
        if (layer !== 'lint' && layer !== 'core') {
          violations.push(`${rel}: src/lint/* must stay pure (core/lint only, found "${spec}")`);
        }
      }
    } else if (rel.startsWith('src/layout/')) {
      for (const spec of staticSpecs) {
        const layer = resolveLayer(spec);
        if (layer !== 'layout' && layer !== 'core') {
          violations.push(`${rel}: static import in src/layout/* must target core/layout only (found "${spec}")`);
        }
      }
      for (const dSpec of dynSpecs) {
        const allowedElk = rel === 'src/layout/engines/elk.mjs' && dSpec === 'elkjs/lib/elk.bundled.js';
        const allowedGv = rel === 'src/layout/engines/graphviz.mjs' && dSpec === '@viz-js/viz';
        if (!allowedElk && !allowedGv) {
          violations.push(`${rel}: unexpected dynamic import("${dSpec}") in src/layout/*`);
        }
      }
    }

    // 3. Engine entry modules must NEVER cross-import another file in src/layout/engines/
    if (ENGINE_ENTRIES.has(rel)) {
      for (const spec of staticSpecs) {
        if (spec.startsWith('.')) {
          const targetRel = relPath(path.resolve(path.dirname(file), spec));
          if (targetRel.startsWith('src/layout/engines/')) {
            violations.push(`${rel}: engine must not sideways-import sibling engine file "${targetRel}"`);
          }
        }
      }
    }
  }

  assert.deepEqual(violations, [], `Architecture boundary violations:\n${violations.join('\n')}`);
});

test('coding-standards: UTF-8 LF line endings, final newline, zero trailing whitespace, and version sync', () => {
  const dirsToCheck = ['src', 'tools', 'test', 'themes', 'schema', 'skills'];
  const codeExts = new Set(['.mjs', '.json', '.css', '.md']);
  const trimExts = new Set(['.mjs', '.json', '.css']);

  const files = [
    path.join(ROOT, 'package.json'),
    path.join(ROOT, 'CONTRIBUTING.md'),
    path.join(ROOT, 'README.md'),
    path.join(ROOT, 'README.zh-CN.md'),
    ...dirsToCheck.flatMap(d => walkFiles(path.join(ROOT, d), f => codeExts.has(path.extname(f)))),
  ].filter(f => fs.existsSync(f));

  const styleErrors = [];
  for (const file of files) {
    const rel = relPath(file);
    const raw = fs.readFileSync(file, 'utf8');
    if (raw.includes('\r')) {
      styleErrors.push(`${rel}: contains CRLF (\\r) line endings`);
    }
    if (raw.length > 0 && !raw.endsWith('\n')) {
      styleErrors.push(`${rel}: missing final newline`);
    }
    if (trimExts.has(path.extname(file))) {
      const lines = raw.split('\n');
      for (let i = 0; i < lines.length; i++) {
        if (/[ \t]+$/.test(lines[i])) {
          styleErrors.push(`${rel}:${i + 1}: trailing whitespace`);
          break;
        }
      }
    }
  }
  assert.deepEqual(styleErrors, [], `Coding style violations:\n${styleErrors.join('\n')}`);

  // Verify no stray __pycache__ inside tools/
  assert.equal(fs.existsSync(path.join(ROOT, 'tools', '__pycache__')), false, 'tools/__pycache__ should not exist');

  // Verify package.json major.minor matches skills/diamotion/SKILL.md header
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const skillMd = fs.readFileSync(path.join(ROOT, 'skills', 'diamotion', 'SKILL.md'), 'utf8');
  const majorMinor = pkg.version.split('.').slice(0, 2).join('.');
  assert.match(skillMd, new RegExp(`# DiaMotion Skill v${majorMinor.replace('.', '\\.')}\\b`));
});

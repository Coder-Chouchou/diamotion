#!/usr/bin/env node
// Lint a diagram.json: structure, references, theme-agnostic guard, source inventory,
// ADHD cognitive budgets (strict by default), layout checks, and verbatim grounding gate.
// Usage: node tools/lint.mjs <diagram.json> [--source <text-file>] [--loose] [--static]
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { lint, formatLintReport, vlen, normText, BUDGET } from '../src/lint/index.mjs';
import { loadDiagram, resolveSourceText } from '../src/adapters/fs-loader.mjs';
import { parseCliArgs } from '../src/adapters/cli.mjs';

export { lint, loadDiagram, vlen, normText, BUDGET };

export function lintFile(file, sourceFile, { strict = true, staticOnly = false, rules } = {}) {
  const d = loadDiagram(file);
  const src = resolveSourceText(file, sourceFile, d);
  const opts = rules
    ? { sourceText: src.text, strict, staticOnly, rules }
    : { sourceText: src.text, strict, staticOnly };
  const r = lint(d, opts);
  if (src.missing && !staticOnly) {
    r.errors.unshift(`source text not found: ${src.path}`);
  }
  return r;
}

export function report(res, label = '') {
  console.log(formatLintReport(res, label));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const { positional, flags, options } = parseCliArgs(process.argv.slice(2), {
    flags: ['--loose', '--static'],
    options: ['--source'],
  });
  const file = positional[0];
  if (!file) {
    console.log('usage: node tools/lint.mjs <diagram.json> [--source text.txt] [--loose] [--static]');
    process.exit(2);
  }
  const r = lintFile(file, options['--source'], {
    strict: !flags['--loose'],
    staticOnly: Boolean(flags['--static']),
  });
  report(r, path.basename(file) + ': ');
  process.exit(r.errors.length ? 1 : 0);
}

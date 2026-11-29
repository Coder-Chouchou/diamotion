#!/usr/bin/env node
// Build a self-contained, offline HTML page from a diagram.json (supports faithful/ELK/manual layouts).
// Usage: node tools/build.mjs <diagram.json> [-o out.html] [--theme paper] [--no-switcher] [--resolved out.json] [--force] [--loose] [--static]
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseCliArgs } from '../src/adapters/cli.mjs';
import { listThemes, loadDiagram, resolveSourceText } from '../src/adapters/fs-loader.mjs';
import { formatLintReport, lint } from '../src/lint/index.mjs';
import { buildHtml, renderOfflineHtml } from '../src/pipeline/build-html.mjs';

export { buildHtml, listThemes, renderOfflineHtml };

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const { positional, flags, options } = parseCliArgs(process.argv.slice(2), {
    flags: ['--no-switcher', '--force', '--loose', '--static'],
    options: ['-o', '--theme', '--resolved'],
  });
  const file = positional[0];
  if (!file) {
    console.log('usage: node tools/build.mjs <diagram.json> [-o out.html] [--theme paper] [--no-switcher] [--resolved out.json] [--force] [--loose] [--static]');
    process.exit(2);
  }
  const staticOnly = Boolean(flags['--static']);
  const diagram = loadDiagram(file);
  const src = resolveSourceText(file, null, diagram);
  const r = lint(diagram, { sourceText: src.text, strict: !flags['--loose'], staticOnly });
  if (src.missing && !staticOnly) r.errors.unshift(`source text not found: ${src.path}`);
  console.log(formatLintReport(r, 'lint: '));
  if (r.errors.length && !flags['--force']) {
    console.log('build aborted (fix errors or pass --force)');
    process.exit(1);
  }
  const out = options['-o'] || path.join(path.dirname(file), path.basename(file, '.json') + '.html');
  const html = await buildHtml(file, {
    theme: options['--theme'],
    switcher: !flags['--no-switcher'],
    resolvedOut: options['--resolved'],
    staticOnly,
  });
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  fs.writeFileSync(out, html);
  console.log('built → ' + out);
}

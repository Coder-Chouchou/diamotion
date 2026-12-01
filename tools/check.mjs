#!/usr/bin/env node
// Unified one-command quality gate CLI & backward-compatible facade for DiaMotion:
//   Stage 1: lint (static structure, strict ADHD budgets, verbatim quotes, source inventory)
//   Stage 2: layout + build (faithful / ELK / manual layout + offline self-contained HTML)
//   Stage 3: layout audit + shots (single headless browser via CDP across all themes x scenes x steps)
//   Stage 4: compare (side-by-side Original | Redraw PNG via tools/compare.py)
//
// Usage: node tools/check.mjs <diagram.json> [--themes paper,midnight] [--out <dir>] [--size 1280x1000] [--loose] [--static] [--no-shots] [--no-compare]
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseCliArgs } from '../src/adapters/cli.mjs';
import { runCheck, formatCheckSummary, printCheckSummary } from '../src/pipeline/check.mjs';

export { runCheck, formatCheckSummary, printCheckSummary };

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const { positional, flags, options } = parseCliArgs(process.argv.slice(2), {
    flags: ['--loose', '--static', '--no-shots', '--no-compare', '--no-svg', '--svg-steps'],
    options: ['--themes', '--out', '--size', '--svg-bg'],
  });
  const file = positional[0];
  if (!file) {
    console.log(
      'usage: node tools/check.mjs <diagram.json> [--themes paper,midnight] [--out <dir>] ' +
      '[--loose] [--static] [--no-shots] [--no-compare] [--no-svg] [--svg-steps] [--svg-bg solid|transparent]'
    );
    process.exit(2);
  }
  const themesArg = options['--themes'];
  const themes = themesArg ? themesArg.split(',').map(s => s.trim()).filter(Boolean) : undefined;
  const outDir = options['--out'] || undefined;
  const loose = Boolean(flags['--loose']);
  const staticOnly = Boolean(flags['--static']);
  const noShots = Boolean(flags['--no-shots']);
  const noCompare = Boolean(flags['--no-compare']);
  const noSvg = Boolean(flags['--no-svg']);
  const svgSteps = Boolean(flags['--svg-steps']);
  const svgBg = options['--svg-bg'] || 'solid';
  const sizeArg = options['--size'];
  const sizeParts = sizeArg ? sizeArg.split('x').map(Number) : null;
  const size = sizeParts && sizeParts.length === 2 && sizeParts[0] > 0 && sizeParts[1] > 0 ? sizeParts : [1280, 1000];

  try {
    const rep = await runCheck(file, {
      themes,
      outDir,
      loose,
      staticOnly,
      noShots,
      noCompare,
      noSvg,
      svgSteps,
      svgBg,
      size,
    });
    printCheckSummary(rep);
    process.exit(rep.result === 'PASS' ? 0 : 1);
  } catch (err) {
    console.error(`check failed: ${err?.message || String(err)}`);
    process.exit(1);
  }
}

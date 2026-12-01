#!/usr/bin/env node
// Fast CDP screenshotter + layout auditor across themes/scenes/steps (single Edge/Chrome instance).
// Works seamlessly with faithful, manual-coordinate, and ELK auto-layout diagram.json files.
// Usage: node tools/shot.mjs <diagram.json> [--themes paper,midnight] [--out <dir>] [--size 1280x1000]
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseCliArgs } from '../src/adapters/cli.mjs';
import { listThemes, loadDiagram } from '../src/adapters/fs-loader.mjs';
import { layoutDiagram } from '../src/layout/index.mjs';
import { buildHtml } from '../src/pipeline/build-html.mjs';
import { auditAndShot } from '../src/audit/index.mjs';

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const { positional, flags, options } = parseCliArgs(process.argv.slice(2), {
    flags: ['--svg', '--svg-steps'],
    options: ['--themes', '--out', '--size', '--svg-bg'],
  });
  const file = positional[0];
  if (!file) {
    console.log('usage: node tools/shot.mjs <diagram.json> [--themes a,b] [--out dir] [--size WxH] [--svg] [--svg-steps] [--svg-bg solid|transparent]');
    process.exit(2);
  }
  const available = listThemes();
  const themes = (options['--themes'] || available.join(',')).split(',').map(s => s.trim()).filter(Boolean);
  const out = path.resolve(options['--out'] || path.join(path.dirname(file), 'shots'));
  const sizeParts = (options['--size'] || '1280x1000').split('x').map(Number);
  const size = sizeParts.length === 2 && sizeParts[0] > 0 && sizeParts[1] > 0 ? sizeParts : [1280, 1000];
  const wantSvg = Boolean(flags['--svg'] || flags['--svg-steps']);
  const svgSteps = Boolean(flags['--svg-steps']);
  const svgBg = options['--svg-bg'] || 'solid';

  fs.mkdirSync(out, { recursive: true });
  const raw = loadDiagram(file);
  const resolved = await layoutDiagram(raw);
  const htmlPath = path.join(out, '_shot.html');
  fs.writeFileSync(htmlPath, await buildHtml(file, { switcher: false, resolved }));

  try {
    const res = await auditAndShot(resolved, htmlPath, {
      themes,
      shotsDir: out,
      svgOutDir: wantSvg ? out : null,
      svgSteps,
      svgBg,
      size,
      takeShots: true,
    });
    const svgNote = res.svgs && res.svgs.length ? `, ${res.svgs.length} svg(s)` : '';
    console.log(`${res.shots.length} screenshot(s)${svgNote} → ${out}`);
    if (res.errors.length || res.warnings.length) {
      for (const e of res.errors) console.log(`  ✗ ${e}`);
      for (const w of res.warnings) console.log(`  ! ${w}`);
      console.log(`audit: ${res.errors.length} error(s), ${res.warnings.length} warning(s)`);
    }
  } finally {
    try { fs.rmSync(htmlPath, { force: true }); } catch { /* ignore */ }
  }
}

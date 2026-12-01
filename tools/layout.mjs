#!/usr/bin/env node
// Pluggable layout CLI & backward-compatible facade for DiaMotion.
// Usage: node tools/layout.mjs <in.json> [-o out.json]
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseCliArgs } from '../src/adapters/cli.mjs';
import {
  layoutDiagram,
  getLayoutMode,
  needsLayout,
  registerLayoutEngine,
  getLayoutEngine,
  listLayoutEngines,
} from '../src/layout/index.mjs';

export {
  layoutDiagram,
  getLayoutMode,
  needsLayout,
  registerLayoutEngine,
  getLayoutEngine,
  listLayoutEngines,
};

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const { positional, options } = parseCliArgs(process.argv.slice(2), {
    options: ['-o', '--out'],
  });
  const inPath = positional[0];
  const outPath = options['-o'] || options['--out'];
  if (!inPath) {
    console.log('usage: node tools/layout.mjs <in.json> [-o out.json]');
    process.exit(2);
  }
  const raw = JSON.parse(fs.readFileSync(inPath, 'utf8'));
  const mode = getLayoutMode(raw);
  const resolved = await layoutDiagram(raw);
  const els = resolved.elements || [];
  const counts = {
    groups: els.filter(e => e.type === 'group').length,
    nodes: els.filter(e => !e.type || e.type === 'node').length,
    links: els.filter(e => e.type === 'link').length,
    labels: els.filter(e => e.type === 'label').length,
  };
  if (outPath) {
    fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(resolved, null, 2) + '\n', 'utf8');
  }
  const modeTag = mode === 'elk'
    ? 'auto-layout (ELK)'
    : mode === 'grid'
      ? 'auto-layout (grid)'
      : mode === 'sequence'
        ? 'auto-layout (sequence)'
        : mode === 'faithful'
          ? 'faithful'
          : 'manual (passthrough)';
  console.log(
    `${path.basename(inPath)}: ${modeTag} | ` +
      `canvas ${resolved.canvas.w}x${resolved.canvas.h} | ` +
      `${counts.groups} groups, ${counts.nodes} nodes, ${counts.links} links, ${counts.labels} labels` +
      (outPath ? ` → ${outPath}` : '')
  );
}

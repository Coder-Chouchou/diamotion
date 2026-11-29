#!/usr/bin/env node
// Bundle src/player/component.mjs (+ pure src/core/* deps) -> player/dg-player.js.
// Usage: node tools/bundle-player.mjs [--check] [--entry <path>] [-o|--out <path>]
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseCliArgs } from '../src/adapters/cli.mjs';
import { assemblePlayer } from '../src/adapters/esm-bundle.mjs';
import { ROOT } from '../src/adapters/fs-loader.mjs';

export function runBundlePlayer({
  entryPath = path.join(ROOT, 'src', 'player', 'component.mjs'),
  outPath = path.join(ROOT, 'player', 'dg-player.js'),
  check = false,
} = {}) {
  const code = assemblePlayer({ entryPath });
  const absOut = path.resolve(outPath);

  if (check) {
    if (!fs.existsSync(absOut)) {
      return { ok: false, changed: true, outPath: absOut, bytes: Buffer.byteLength(code, 'utf8'), reason: 'missing' };
    }
    const existing = fs.readFileSync(absOut, 'utf8').replace(/\r\n?/g, '\n');
    const matches = existing === code;
    return {
      ok: matches,
      changed: !matches,
      outPath: absOut,
      bytes: Buffer.byteLength(code, 'utf8'),
      reason: matches ? null : 'out-of-date',
    };
  }

  fs.mkdirSync(path.dirname(absOut), { recursive: true });
  fs.writeFileSync(absOut, code, 'utf8');
  return { ok: true, changed: true, outPath: absOut, bytes: Buffer.byteLength(code, 'utf8'), reason: null };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const { flags, options } = parseCliArgs(process.argv.slice(2), {
    flags: ['--check'],
    options: ['--entry', '-o', '--out'],
  });
  const entryPath = options['--entry'] ? path.resolve(options['--entry']) : undefined;
  const outPath = (options['-o'] || options['--out']) ? path.resolve(options['-o'] || options['--out']) : undefined;
  const check = Boolean(flags['--check']);

  try {
    const res = runBundlePlayer({ entryPath, outPath, check });
    const relOut = path.relative(ROOT, res.outPath).split(path.sep).join('/');
    if (check) {
      if (res.ok) {
        console.log(`${relOut} is up to date (${res.bytes} bytes)`);
        process.exit(0);
      } else {
        console.error(`${relOut} is ${res.reason}; run "npm run build:player" to regenerate`);
        process.exit(1);
      }
    } else {
      console.log(`bundled → ${relOut} (${res.bytes} bytes)`);
    }
  } catch (err) {
    console.error(`bundle-player failed: ${err?.message || String(err)}`);
    process.exit(1);
  }
}

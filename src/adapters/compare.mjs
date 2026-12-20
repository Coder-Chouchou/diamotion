// Subprocess adapter for tools/compare.py side-by-side Original | Redraw PNG generator.
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT } from './fs-loader.mjs';

export function runCompare({ origPath, redrawPath, outPath, title, redrawLabel }) {
  const script = path.join(ROOT, 'tools', 'compare.py');
  const pyArgs = ['-B', script, origPath, redrawPath, '-o', outPath];
  if (title) pyArgs.push('--title', title);
  if (redrawLabel) pyArgs.push('--redraw-label', redrawLabel);

  const pyBins = process.platform === 'win32' ? ['python', 'py', 'python3'] : ['python3', 'python'];
  let lastErr = null;
  for (const bin of pyBins) {
    try {
      const stdout = execFileSync(bin, pyArgs, {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 60000,
      });
      return JSON.parse(stdout.trim());
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        lastErr = err;
        continue;
      }
      const stderr = err?.stderr ? String(err.stderr).trim() : '';
      throw new Error(`compare.py failed${stderr ? ': ' + stderr : ': ' + (err?.message || String(err))}`);
    }
  }
  throw new Error(`Python interpreter not found (${lastErr?.message || 'tried python/python3'})`);
}

// Shared zero-dependency CLI argv parser for all tools/*.mjs entrypoints.

function normalizeToken(spec) {
  if (spec.startsWith('-')) return spec;
  return spec.length === 1 ? `-${spec}` : `--${spec}`;
}

/**
 * Parse CLI arguments into `{ positional, flags, options }`.
 * Declared `flags` and `options` may use either prefixed ('--loose', '-o') or bare ('loose', 'o') names;
 * returned `flags` and `options` keys match the declared names exactly.
 */
export function parseCliArgs(argv, { flags = [], options = [] } = {}) {
  const flagTokenToKey = new Map();
  const flagValues = Object.create(null);
  for (const key of flags) {
    flagTokenToKey.set(normalizeToken(key), key);
    flagValues[key] = false;
  }

  const optTokenToKey = new Map();
  const optValues = Object.create(null);
  for (const key of options) {
    optTokenToKey.set(normalizeToken(key), key);
    optValues[key] = null;
  }

  const positional = [];
  const args = Array.isArray(argv) ? argv : [];
  let afterDoubleDash = false;

  for (let i = 0; i < args.length; i++) {
    const arg = String(args[i]);
    if (afterDoubleDash) {
      positional.push(arg);
      continue;
    }
    if (arg === '--') {
      afterDoubleDash = true;
      continue;
    }
    if (flagTokenToKey.has(arg)) {
      flagValues[flagTokenToKey.get(arg)] = true;
      continue;
    }
    if (optTokenToKey.has(arg)) {
      const key = optTokenToKey.get(arg);
      if (i + 1 < args.length) {
        optValues[key] = String(args[++i]);
      } else {
        optValues[key] = null;
      }
      continue;
    }
    const eqIdx = arg.indexOf('=');
    if (eqIdx > 1 && arg.startsWith('-')) {
      const tok = arg.slice(0, eqIdx);
      if (optTokenToKey.has(tok)) {
        optValues[optTokenToKey.get(tok)] = arg.slice(eqIdx + 1);
        continue;
      }
    }
    if (arg.startsWith('-')) {
      // Ignore unrecognized flag tokens without polluting positional arguments.
      continue;
    }
    positional.push(arg);
  }

  return {
    positional,
    flags: flagValues,
    options: optValues,
  };
}

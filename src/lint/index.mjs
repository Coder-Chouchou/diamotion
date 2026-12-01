// Pure modular rule-based linter entrypoint.
// ZERO node:* imports, ZERO DOM globals.
import { AUTO_LAYOUT_ENGINES, BUDGET, FORBIDDEN_STYLE_KEYS, getLayoutMode } from '../core/model.mjs';
import { vlen, normText } from '../core/text.mjs';
import { STRUCTURE_RULES } from './rules-structure.mjs';
import { PEDAGOGY_RULES } from './rules-pedagogy.mjs';

export { vlen, normText, BUDGET };

export const LINT_RULES = [...STRUCTURE_RULES, ...PEDAGOGY_RULES];

function createLintContext(d, { sourceText, strict, staticOnly }) {
  const F = [];
  const A = [];
  const P = [];
  const W = [];

  const fatal = m => F.push(m);
  const alwaysErr = m => A.push(m);
  const policy = m => (strict ? P.push(m) : W.push(m));
  const warn = m => W.push(m);

  const checkForbidden = (obj, where, { allowStyle = false, allowFill = false } = {}) => {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return;
    for (const k of Object.keys(obj)) {
      if (k === 'fill' && allowFill) continue;
      if (FORBIDDEN_STYLE_KEYS.has(k) || (k === 'style' && !allowStyle)) {
        alwaysErr(`${where}: forbidden raw styling key "${k}" (diagrams must remain theme-agnostic)`);
      }
    }
  };

  const layoutMode = getLayoutMode(d);
  const kinds = d.kinds && typeof d.kinds === 'object' && !Array.isArray(d.kinds) ? d.kinds : {};
  const hasElements = Array.isArray(d.elements);
  const ids = Object.create(null);
  const types = Object.create(null);

  if (hasElements) {
    for (const e of d.elements) {
      if (!e || typeof e !== 'object' || Array.isArray(e) || !e.id) continue;
      ids[e.id] = e;
      types[e.id] = e.type || 'node';
    }
  }

  return {
    d,
    sourceText,
    strict,
    staticOnly: Boolean(staticOnly),
    layoutMode,
    isAutoLayout: AUTO_LAYOUT_ENGINES.has(layoutMode),
    isFaithful: layoutMode === 'faithful',
    kinds,
    hasElements,
    ids,
    types,
    fatal,
    alwaysErr,
    policy,
    warn,
    checkForbidden,
    result: () => ({ errors: [...F, ...A, ...P], fatalErrors: [...F], warnings: [...W] }),
  };
}

export function lint(d, { sourceText, strict = true, staticOnly = false, rules = LINT_RULES } = {}) {
  if (!d || typeof d !== 'object' || Array.isArray(d)) {
    const msg = 'diagram data is not an object';
    return { errors: [msg], fatalErrors: [msg], warnings: [] };
  }
  const ctx = createLintContext(d, { sourceText, strict, staticOnly });
  for (const rule of rules) {
    if (rule && typeof rule.run === 'function') {
      rule.run(ctx);
    }
  }
  return ctx.result();
}

export function formatLintReport({ errors = [], fatalErrors = [], warnings = [] } = {}, label = '') {
  const lines = [];
  const fatalSet = new Set(fatalErrors);
  for (const e of errors) lines.push(`  ✗ ${fatalSet.has(e) ? '[fatal] ' : ''}${e}`);
  for (const w of warnings) lines.push(`  ! ${w}`);
  const fNote = fatalErrors.length ? ` (${fatalErrors.length} fatal)` : '';
  lines.push(`${label}${errors.length} error(s)${fNote}, ${warnings.length} warning(s)`);
  return lines.join('\n');
}

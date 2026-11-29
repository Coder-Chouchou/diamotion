// Zero-dependency static ESM -> scoped-IIFE bundler with full JS lexical scanner.
// Resolves relative static import graphs in deterministic topological order,
// normalizes LF line endings, enforces strict browser-purity guardrails,
// and syntax-checks every emitted bundle with vm.Script.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { ROOT } from './fs-loader.mjs';

export const PLAYER_BANNER = `/*!
 * dg-player v1 — theme-agnostic, step-by-step diagram player (Web Component, zero dependencies).
 *
 *   <dg-player src="diagram.json"></dg-player>
 *   <dg-player><script type="application/json">{...}</script></dg-player>   (works from file://)
 *
 * The diagram data only describes WHAT things are (geometry + semantic "kind" + steps).
 * HOW they look is decided entirely by CSS custom properties (--dg-*), see README "Theme contract".
 * Custom properties inherit through Shadow DOM, so any ancestor can re-theme the player.
 *
 * Attributes : src, scene, step, keyboard="global", chrome="full|minimal|none"
 * Methods    : next(), prev(), goto(scene, step), play(), pause()
 * Event      : "dg-step"  detail = { scene, step, total, data }
 */`;

const REGEX_PRECEDING_KEYWORDS = new Set([
  'return', 'case', 'throw', 'in', 'instanceof', 'typeof', 'void', 'delete',
  'new', 'else', 'do', 'of', 'yield', 'await', 'export', 'default',
]);

const CONTROL_PAREN_KEYWORDS = new Set(['if', 'while', 'for', 'with']);

const EXPR_CONTINUATION_OPS = new Set([
  '+', '-', '*', '/', '%', '**', '?', ':', '.', '?.', '&&', '||', '??',
  '===', '!==', '==', '!=', '<', '<=', '>', '>=', '&', '|', '^',
  '<<', '>>', '>>>', ',', '(', '[',
]);

const MULTI_CHAR_PUNCTS = [
  '>>>=', '===', '!==', '>>>', '...', '**=', '<<=', '>>=', '&&=', '||=', '??=',
  '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '=>', '++', '--', '**',
  '<<', '>>', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=',
];

function isIdentStart(ch) {
  if (!ch) return false;
  const c = ch.charCodeAt(0);
  return (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 36 || c > 127;
}

function isIdentPart(ch) {
  if (!ch) return false;
  const c = ch.charCodeAt(0);
  return isIdentStart(ch) || (c >= 48 && c <= 57);
}

function isDigit(ch) {
  if (!ch) return false;
  const c = ch.charCodeAt(0);
  return c >= 48 && c <= 57;
}

function unquoteStringLiteral(raw) {
  const inner = raw.slice(1, -1);
  let out = '';
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === '\\' && i + 1 < inner.length) {
      const next = inner[++i];
      if (next === 'n') out += '\n';
      else if (next === 'r') out += '\r';
      else if (next === 't') out += '\t';
      else if (next === '\\' || next === '\'' || next === '"') out += next;
      else out += next;
    } else {
      out += ch;
    }
  }
  return out;
}

function canStartRegex(prevTok) {
  if (!prevTok) return true;
  if (prevTok.type === 'template_head' || prevTok.type === 'template_middle') return true;
  if (
    prevTok.type === 'number' ||
    prevTok.type === 'string' ||
    prevTok.type === 'template' ||
    prevTok.type === 'template_tail' ||
    prevTok.type === 'regex'
  ) {
    return false;
  }
  if (prevTok.type === 'ident') {
    return REGEX_PRECEDING_KEYWORDS.has(prevTok.value);
  }
  if (prevTok.type === 'punct') {
    if (prevTok.value === ')') return Boolean(prevTok.isControlClose);
    if (prevTok.value === ']' || prevTok.value === '++' || prevTok.value === '--') return false;
    return true;
  }
  return true;
}

/**
 * Full JS lexical scanner skipping // comments, /* *\/ block comments,
 * single/double-quoted strings, regex literals, and arbitrarily nested template literals.
 */
function tokenize(src, filePath) {
  const tokens = [];
  const n = src.length;
  let i = 0;
  let braceDepth = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  let lineBreakBefore = false;
  const tplStack = [];
  const parenStack = [];

  const curDepth = () => braceDepth + parenDepth + bracketDepth;

  const scanTemplateChunk = (startIdx, isResume) => {
    let p = isResume ? startIdx : startIdx + 1;
    while (p < n) {
      const c = src[p];
      if (c === '\\') {
        p += 2;
        continue;
      }
      if (c === '`') {
        const end = p + 1;
        tokens.push({
          type: isResume ? 'template_tail' : 'template',
          value: src.slice(startIdx, end),
          start: startIdx,
          end,
          lineBreakBefore,
          depth: curDepth(),
        });
        lineBreakBefore = false;
        return end;
      }
      if (c === '$' && src[p + 1] === '{') {
        const end = p + 2;
        tokens.push({
          type: isResume ? 'template_middle' : 'template_head',
          value: src.slice(startIdx, end),
          start: startIdx,
          end,
          lineBreakBefore,
          depth: curDepth(),
        });
        lineBreakBefore = false;
        tplStack.push({ savedBraceDepth: braceDepth });
        braceDepth++;
        return end;
      }
      p++;
    }
    throw new Error(`Unterminated template literal in ${filePath}`);
  };

  while (i < n) {
    const ch = src[i];

    // Whitespace
    if (ch === ' ' || ch === '\t' || ch === '\f' || ch === '\v' || ch === '\uFEFF') {
      i++;
      continue;
    }
    if (ch === '\n' || ch === '\r') {
      lineBreakBefore = true;
      i++;
      continue;
    }

    // Line comment
    if (ch === '/' && src[i + 1] === '/') {
      i += 2;
      while (i < n && src[i] !== '\n' && src[i] !== '\r') i++;
      continue;
    }

    // Block comment
    if (ch === '/' && src[i + 1] === '*') {
      const start = i;
      i += 2;
      let closed = false;
      while (i < n) {
        if (src[i] === '\n' || src[i] === '\r') lineBreakBefore = true;
        if (src[i] === '*' && src[i + 1] === '/') {
          i += 2;
          closed = true;
          break;
        }
        i++;
      }
      if (!closed) throw new Error(`Unterminated block comment at offset ${start} in ${filePath}`);
      continue;
    }

    // String literal
    if (ch === '\'' || ch === '"') {
      const quote = ch;
      const start = i;
      i++;
      let closed = false;
      while (i < n) {
        if (src[i] === '\\') {
          i += 2;
          continue;
        }
        if (src[i] === quote) {
          i++;
          closed = true;
          break;
        }
        if (src[i] === '\n' || src[i] === '\r') break;
        i++;
      }
      if (!closed) throw new Error(`Unterminated string literal at offset ${start} in ${filePath}`);
      const raw = src.slice(start, i);
      tokens.push({
        type: 'string',
        value: raw,
        strValue: unquoteStringLiteral(raw),
        start,
        end: i,
        lineBreakBefore,
        depth: curDepth(),
      });
      lineBreakBefore = false;
      continue;
    }

    // Template literal
    if (ch === '`') {
      i = scanTemplateChunk(i, false);
      continue;
    }

    // Regex literal vs division operator
    if (ch === '/' && canStartRegex(tokens[tokens.length - 1])) {
      const start = i;
      i++;
      let inClass = false;
      let closed = false;
      while (i < n) {
        const c = src[i];
        if (c === '\\') {
          i += 2;
          continue;
        }
        if (c === '\n' || c === '\r') break;
        if (c === '[') inClass = true;
        else if (c === ']' && inClass) inClass = false;
        else if (c === '/' && !inClass) {
          i++;
          closed = true;
          break;
        }
        i++;
      }
      if (closed) {
        while (i < n && /[a-zA-Z]/.test(src[i])) i++;
        tokens.push({
          type: 'regex',
          value: src.slice(start, i),
          start,
          end: i,
          lineBreakBefore,
          depth: curDepth(),
        });
        lineBreakBefore = false;
        continue;
      }
      // Fall back to division operator if not a valid regex
      i = start;
    }

    // Number literal
    if (isDigit(ch) || (ch === '.' && isDigit(src[i + 1]))) {
      const start = i;
      if (ch === '0' && (src[i + 1] === 'x' || src[i + 1] === 'X' || src[i + 1] === 'b' || src[i + 1] === 'B' || src[i + 1] === 'o' || src[i + 1] === 'O')) {
        i += 2;
        while (i < n && /[0-9a-fA-F_]/.test(src[i])) i++;
      } else {
        while (i < n && (isDigit(src[i]) || src[i] === '_')) i++;
        if (src[i] === '.') {
          i++;
          while (i < n && (isDigit(src[i]) || src[i] === '_')) i++;
        }
        if (src[i] === 'e' || src[i] === 'E') {
          i++;
          if (src[i] === '+' || src[i] === '-') i++;
          while (i < n && (isDigit(src[i]) || src[i] === '_')) i++;
        }
      }
      if (src[i] === 'n') i++;
      tokens.push({
        type: 'number',
        value: src.slice(start, i),
        start,
        end: i,
        lineBreakBefore,
        depth: curDepth(),
      });
      lineBreakBefore = false;
      continue;
    }

    // Identifier / keyword
    if (isIdentStart(ch)) {
      const start = i;
      i++;
      while (i < n && isIdentPart(src[i])) i++;
      tokens.push({
        type: 'ident',
        value: src.slice(start, i),
        start,
        end: i,
        lineBreakBefore,
        depth: curDepth(),
      });
      lineBreakBefore = false;
      continue;
    }

    // Braces (with template expression closing check)
    if (ch === '{') {
      const d = curDepth();
      braceDepth++;
      tokens.push({ type: 'punct', value: '{', start: i, end: i + 1, lineBreakBefore, depth: d });
      lineBreakBefore = false;
      i++;
      continue;
    }
    if (ch === '}') {
      if (tplStack.length > 0 && braceDepth === tplStack[tplStack.length - 1].savedBraceDepth + 1) {
        tplStack.pop();
        braceDepth--;
        i = scanTemplateChunk(i, true);
        continue;
      }
      braceDepth = Math.max(0, braceDepth - 1);
      tokens.push({ type: 'punct', value: '}', start: i, end: i + 1, lineBreakBefore, depth: curDepth() });
      lineBreakBefore = false;
      i++;
      continue;
    }

    // Parentheses
    if (ch === '(') {
      const prev = tokens[tokens.length - 1];
      const isCtrl = Boolean(prev && prev.type === 'ident' && CONTROL_PAREN_KEYWORDS.has(prev.value));
      parenStack.push(isCtrl);
      const d = curDepth();
      parenDepth++;
      tokens.push({ type: 'punct', value: '(', start: i, end: i + 1, lineBreakBefore, depth: d });
      lineBreakBefore = false;
      i++;
      continue;
    }
    if (ch === ')') {
      const isCtrlClose = parenStack.length ? parenStack.pop() : false;
      parenDepth = Math.max(0, parenDepth - 1);
      tokens.push({
        type: 'punct',
        value: ')',
        start: i,
        end: i + 1,
        lineBreakBefore,
        depth: curDepth(),
        isControlClose: isCtrlClose,
      });
      lineBreakBefore = false;
      i++;
      continue;
    }

    // Brackets
    if (ch === '[') {
      const d = curDepth();
      bracketDepth++;
      tokens.push({ type: 'punct', value: '[', start: i, end: i + 1, lineBreakBefore, depth: d });
      lineBreakBefore = false;
      i++;
      continue;
    }
    if (ch === ']') {
      bracketDepth = Math.max(0, bracketDepth - 1);
      tokens.push({ type: 'punct', value: ']', start: i, end: i + 1, lineBreakBefore, depth: curDepth() });
      lineBreakBefore = false;
      i++;
      continue;
    }

    // Multi-char punctuators
    let matched = null;
    for (const op of MULTI_CHAR_PUNCTS) {
      if (src.startsWith(op, i)) {
        matched = op;
        break;
      }
    }
    if (matched) {
      tokens.push({
        type: 'punct',
        value: matched,
        start: i,
        end: i + matched.length,
        lineBreakBefore,
        depth: curDepth(),
      });
      lineBreakBefore = false;
      i += matched.length;
      continue;
    }

    // Single-char punctuator
    tokens.push({
      type: 'punct',
      value: ch,
      start: i,
      end: i + 1,
      lineBreakBefore,
      depth: curDepth(),
    });
    lineBreakBefore = false;
    i++;
  }

  return tokens;
}

function validateAndResolveSpecifier(spec, fromFile) {
  if (spec.startsWith('node:')) {
    throw new Error(`Forbidden node:* import "${spec}" in ${fromFile}`);
  }
  if (!spec.startsWith('./') && !spec.startsWith('../')) {
    throw new Error(`Forbidden bare package import "${spec}" in ${fromFile}`);
  }
  const resolved = path.resolve(path.dirname(fromFile), spec);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    throw new Error(`Cannot resolve relative import "${spec}" from ${fromFile} (expected ${resolved})`);
  }
  return resolved;
}

function parseBracedSpecifiers(tokens, openBraceIdx, filePath, kind) {
  const items = [];
  let idx = openBraceIdx + 1;
  while (idx < tokens.length) {
    const t = tokens[idx];
    if (t.type === 'punct' && t.value === '}') {
      return { items, closeBraceIdx: idx };
    }
    if (t.type !== 'ident') {
      throw new Error(`Expected identifier in ${kind} list, got "${t.value}" in ${filePath}`);
    }
    const first = t.value;
    idx++;
    let second = first;
    if (tokens[idx] && tokens[idx].type === 'ident' && tokens[idx].value === 'as') {
      idx++;
      const aliasTok = tokens[idx];
      if (!aliasTok || aliasTok.type !== 'ident') {
        throw new Error(`Expected identifier after "as" in ${kind} list in ${filePath}`);
      }
      second = aliasTok.value;
      idx++;
    }
    items.push({ first, second });
    if (tokens[idx] && tokens[idx].type === 'punct' && tokens[idx].value === ',') {
      idx++;
      continue;
    }
    if (tokens[idx] && tokens[idx].type === 'punct' && tokens[idx].value === '}') {
      return { items, closeBraceIdx: idx };
    }
    throw new Error(`Expected "," or "}" in ${kind} list in ${filePath}`);
  }
  throw new Error(`Unterminated ${kind} { ... } list in ${filePath}`);
}

function isValueEndingToken(tok) {
  if (!tok) return false;
  if (
    tok.type === 'ident' ||
    tok.type === 'number' ||
    tok.type === 'string' ||
    tok.type === 'template' ||
    tok.type === 'template_tail' ||
    tok.type === 'regex'
  ) {
    return true;
  }
  return tok.type === 'punct' && (tok.value === ')' || tok.value === ']' || tok.value === '}');
}

/**
 * Parse a single module's imports and exports into deterministic edits and dependency list.
 */
function analyzeModule(filePath, rawSource) {
  const src = rawSource.replace(/\r\n?/g, '\n');
  const tokens = tokenize(src, filePath);
  const deps = [];
  const edits = [];
  const exportsList = [];
  let reExportCounter = 0;

  // Guardrail pass: reject dynamic import() anywhere in the file.
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok.type === 'ident' && tok.value === 'import') {
      const prev = tokens[i - 1];
      const next = tokens[i + 1];
      const isPropOrMethod = prev && (
        prev.value === '.' || prev.value === '?.' ||
        prev.value === 'function' || prev.value === 'get' || prev.value === 'set'
      );
      const isObjKey = next && next.type === 'punct' && next.value === ':';
      if (!isPropOrMethod && !isObjKey && next && next.type === 'punct' && next.value === '(') {
        throw new Error(`Dynamic import() is not supported in bundled module ${filePath}`);
      }
    }
  }

  // Top-level pass: rewrite static imports and exports.
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok.depth !== 0 || tok.type !== 'ident') continue;
    const prev = tokens[i - 1];
    if (prev && (prev.value === '.' || prev.value === '?.')) continue;

    if (tok.value === 'import') {
      const next = tokens[i + 1];
      if (!next) throw new Error(`Incomplete import statement in ${filePath}`);

      // Side-effect import: import './x.mjs';
      if (next.type === 'string') {
        const depPath = validateAndResolveSpecifier(next.strValue, filePath);
        let endIdx = i + 1;
        if (tokens[endIdx + 1] && tokens[endIdx + 1].type === 'punct' && tokens[endIdx + 1].value === ';') {
          endIdx++;
        }
        deps.push(depPath);
        edits.push({ start: tok.start, end: tokens[endIdx].end, depPath, kind: 'import-side-effect' });
        i = endIdx;
        continue;
      }

      // Named import: import { a, b as c } from './x.mjs';
      if (next.type === 'punct' && next.value === '{') {
        const { items, closeBraceIdx } = parseBracedSpecifiers(tokens, i + 1, filePath, 'import');
        const fromTok = tokens[closeBraceIdx + 1];
        const specTok = tokens[closeBraceIdx + 2];
        if (!fromTok || fromTok.type !== 'ident' || fromTok.value !== 'from' || !specTok || specTok.type !== 'string') {
          throw new Error(`Expected "from './...'" after import { ... } in ${filePath}`);
        }
        const depPath = validateAndResolveSpecifier(specTok.strValue, filePath);
        let endIdx = closeBraceIdx + 2;
        if (tokens[endIdx + 1] && tokens[endIdx + 1].type === 'punct' && tokens[endIdx + 1].value === ';') {
          endIdx++;
        }
        deps.push(depPath);
        edits.push({
          start: tok.start,
          end: tokens[endIdx].end,
          depPath,
          kind: 'import-named',
          items: items.map(it => ({ imported: it.first, local: it.second })),
        });
        i = endIdx;
        continue;
      }

      // Unsupported import syntax (e.g. default or namespace import) — check specifier first so
      // node:* and bare package imports produce their specific guardrail errors.
      for (let k = i + 1; k < tokens.length && k <= i + 8; k++) {
        if (tokens[k].type === 'ident' && tokens[k].value === 'from' && tokens[k + 1] && tokens[k + 1].type === 'string') {
          validateAndResolveSpecifier(tokens[k + 1].strValue, filePath);
          break;
        }
      }
      throw new Error(`Unsupported import syntax near "import ${next.value}" in ${filePath}; use named imports "import { ... } from './...'"`);
    }

    if (tok.value === 'export') {
      const t1 = tokens[i + 1];
      if (!t1) throw new Error(`Incomplete export statement in ${filePath}`);

      if (t1.type === 'ident' && t1.value === 'default') {
        throw new Error(`Unsupported "export default" in ${filePath}`);
      }
      if (t1.type === 'punct' && t1.value === '*') {
        throw new Error(`Unsupported "export *" in ${filePath}`);
      }

      // export { a, b as c } [from './x.mjs'];
      if (t1.type === 'punct' && t1.value === '{') {
        const { items, closeBraceIdx } = parseBracedSpecifiers(tokens, i + 1, filePath, 'export');
        let endIdx = closeBraceIdx;
        const afterTok = tokens[closeBraceIdx + 1];
        if (afterTok && afterTok.type === 'ident' && afterTok.value === 'from') {
          const specTok = tokens[closeBraceIdx + 2];
          if (!specTok || specTok.type !== 'string') {
            throw new Error(`Expected module specifier string after "export { ... } from" in ${filePath}`);
          }
          const depPath = validateAndResolveSpecifier(specTok.strValue, filePath);
          endIdx = closeBraceIdx + 2;
          if (tokens[endIdx + 1] && tokens[endIdx + 1].type === 'punct' && tokens[endIdx + 1].value === ';') {
            endIdx++;
          }
          deps.push(depPath);
          const tempVar = `__re_${reExportCounter++}`;
          edits.push({
            start: tok.start,
            end: tokens[endIdx].end,
            depPath,
            kind: 'reexport-named',
            tempVar,
            items: items.map(it => ({ local: it.first, exported: it.second })),
          });
          i = endIdx;
          continue;
        }
        if (tokens[endIdx + 1] && tokens[endIdx + 1].type === 'punct' && tokens[endIdx + 1].value === ';') {
          endIdx++;
        }
        for (const it of items) {
          exportsList.push({ local: it.first, exported: it.second });
        }
        edits.push({ start: tok.start, end: tokens[endIdx].end, kind: 'raw', text: '' });
        i = endIdx;
        continue;
      }

      // export [async] function [*] name(...)
      if (
        (t1.type === 'ident' && t1.value === 'function') ||
        (t1.type === 'ident' && t1.value === 'async' && tokens[i + 2] && tokens[i + 2].type === 'ident' && tokens[i + 2].value === 'function')
      ) {
        let nameIdx = t1.value === 'async' ? i + 3 : i + 2;
        if (tokens[nameIdx] && tokens[nameIdx].type === 'punct' && tokens[nameIdx].value === '*') {
          nameIdx++;
        }
        const nameTok = tokens[nameIdx];
        if (!nameTok || nameTok.type !== 'ident') {
          throw new Error(`Expected function name after "export function" in ${filePath}`);
        }
        exportsList.push({ local: nameTok.value, exported: nameTok.value });
        edits.push({ start: tok.start, end: t1.start, kind: 'raw', text: '' });
        i = nameIdx;
        continue;
      }

      // export class Name ...
      if (t1.type === 'ident' && t1.value === 'class') {
        const nameTok = tokens[i + 2];
        if (!nameTok || nameTok.type !== 'ident') {
          throw new Error(`Expected class name after "export class" in ${filePath}`);
        }
        exportsList.push({ local: nameTok.value, exported: nameTok.value });
        edits.push({ start: tok.start, end: t1.start, kind: 'raw', text: '' });
        i = i + 2;
        continue;
      }

      // export const|let|var name = ... [, name2 = ...]
      if (t1.type === 'ident' && (t1.value === 'const' || t1.value === 'let' || t1.value === 'var')) {
        const t2 = tokens[i + 2];
        if (!t2) throw new Error(`Incomplete "export ${t1.value}" in ${filePath}`);
        if (t2.type === 'punct' && (t2.value === '{' || t2.value === '[')) {
          throw new Error(`Unsupported destructuring export "export ${t1.value} ${t2.value}..." in ${filePath}`);
        }
        if (t2.type !== 'ident') {
          throw new Error(`Expected identifier after "export ${t1.value}", got "${t2.value}" in ${filePath}`);
        }
        exportsList.push({ local: t2.value, exported: t2.value });
        edits.push({ start: tok.start, end: t1.start, kind: 'raw', text: '' });

        // Scan remaining declarators in comma-separated declaration at depth 0
        let k = i + 3;
        while (k < tokens.length) {
          const tk = tokens[k];
          if (tk.depth === 0) {
            if (tk.type === 'punct' && tk.value === ';') break;
            if (tk.type === 'punct' && tk.value === ',') {
              const nextDecl = tokens[k + 1];
              if (!nextDecl) break;
              if (nextDecl.type === 'punct' && (nextDecl.value === '{' || nextDecl.value === '[')) {
                throw new Error(`Unsupported destructuring export "export ${t1.value} ..., ${nextDecl.value}..." in ${filePath}`);
              }
              if (nextDecl.type !== 'ident') {
                throw new Error(`Expected identifier after "," in "export ${t1.value}" in ${filePath}`);
              }
              exportsList.push({ local: nextDecl.value, exported: nextDecl.value });
              k += 2;
              continue;
            }
            if (
              tk.lineBreakBefore &&
              isValueEndingToken(tokens[k - 1]) &&
              !(tk.type === 'punct' && EXPR_CONTINUATION_OPS.has(tk.value)) &&
              !(tk.type === 'ident' && (tk.value === 'in' || tk.value === 'instanceof'))
            ) {
              break;
            }
          }
          k++;
        }
        i = i + 2;
        continue;
      }

      throw new Error(`Unsupported export syntax "export ${t1.value}" in ${filePath}`);
    }
  }

  return { src, deps, edits, exportsList };
}

function commonBaseDir(filePaths) {
  const dirs = filePaths.map(p => path.dirname(path.resolve(p)));
  const splitDirs = dirs.map(d => d.split(path.sep));
  const minLen = Math.min(...splitDirs.map(parts => parts.length));
  const shared = [];
  for (let i = 0; i < minLen; i++) {
    const part = splitDirs[0][i];
    if (splitDirs.every(parts => parts[i] === part)) shared.push(part);
    else break;
  }
  if (!shared.length) return path.dirname(filePaths[0]);
  const joined = shared.join(path.sep);
  return joined.endsWith(':') ? joined + path.sep : (joined || path.sep);
}

function toPosixKey(baseDir, absFile) {
  return path.relative(baseDir, absFile).split(path.sep).join('/');
}

/**
 * Bundle a static ESM module graph starting at `entryPath` into a self-contained scoped-IIFE string.
 * Syntax-checks the emitted code via `new vm.Script(code)` before returning.
 */
export function bundleEsm(entryPath, { banner = '', globalName = null, iife = true } = {}) {
  const absEntry = path.resolve(entryPath);
  if (!fs.existsSync(absEntry) || !fs.statSync(absEntry).isFile()) {
    throw new Error(`bundleEsm: entry file not found: ${absEntry}`);
  }

  const analyzed = new Map();
  const order = [];
  const visited = new Set();
  const visiting = new Set();

  function visit(absFile) {
    if (visited.has(absFile) || visiting.has(absFile)) return;
    visiting.add(absFile);
    const raw = fs.readFileSync(absFile, 'utf8');
    const info = analyzeModule(absFile, raw);
    analyzed.set(absFile, info);
    for (const dep of info.deps) {
      visit(dep);
    }
    visiting.delete(absFile);
    visited.add(absFile);
    order.push(absFile);
  }

  visit(absEntry);

  const baseDir = commonBaseDir(order);
  const keyOf = new Map(order.map(f => [f, toPosixKey(baseDir, f)]));

  const chunks = [];
  if (banner) {
    chunks.push(String(banner).replace(/\r\n?/g, '\n').trimEnd());
  }
  if (iife) {
    chunks.push('(function () {');
  }
  chunks.push("'use strict';");
  chunks.push(
    'const __mods = Object.create(null);',
    'const __cache = Object.create(null);',
    'function __req(id) {',
    '  if (__cache[id]) return __cache[id].exports;',
    '  const fn = __mods[id];',
    "  if (!fn) throw new Error('Unknown module: ' + id);",
    '  const mod = { exports: Object.create(null) };',
    '  __cache[id] = mod;',
    '  fn(mod.exports, __req);',
    '  return mod.exports;',
    '}'
  );

  for (const absFile of order) {
    const key = keyOf.get(absFile);
    const { src, edits, exportsList } = analyzed.get(absFile);
    const sortedEdits = [...edits].sort((a, b) => b.start - a.start);
    let body = src;
    for (const ed of sortedEdits) {
      let replacement = '';
      if (ed.kind === 'raw') {
        replacement = ed.text;
      } else if (ed.kind === 'import-side-effect') {
        replacement = `__req(${JSON.stringify(keyOf.get(ed.depPath))});`;
      } else if (ed.kind === 'import-named') {
        const depKey = JSON.stringify(keyOf.get(ed.depPath));
        if (ed.items.length === 0) {
          replacement = `__req(${depKey});`;
        } else {
          const bindings = ed.items
            .map(it => (it.imported === it.local ? it.local : `${it.imported}: ${it.local}`))
            .join(', ');
          replacement = `const { ${bindings} } = __req(${depKey});`;
        }
      } else if (ed.kind === 'reexport-named') {
        const depKey = JSON.stringify(keyOf.get(ed.depPath));
        const lines = [`const ${ed.tempVar} = __req(${depKey});`];
        for (const it of ed.items) {
          lines.push(`__exports.${it.exported} = ${ed.tempVar}.${it.local};`);
        }
        replacement = lines.join('\n');
      }
      body = body.slice(0, ed.start) + replacement + body.slice(ed.end);
    }

    const seenExport = new Set();
    const tail = [];
    for (const ex of exportsList) {
      if (seenExport.has(ex.exported)) {
        throw new Error(`Duplicate export "${ex.exported}" in ${absFile}`);
      }
      seenExport.add(ex.exported);
      tail.push(`__exports.${ex.exported} = ${ex.local};`);
    }

    const modBody = tail.length ? `${body.trimEnd()}\n${tail.join('\n')}` : body.trimEnd();
    chunks.push(`__mods[${JSON.stringify(key)}] = function(__exports, __req) {\n${modBody}\n};`);
  }

  const entryKey = keyOf.get(absEntry);
  if (globalName) {
    chunks.push(
      `const __entry = __req(${JSON.stringify(entryKey)});`,
      `if (typeof globalThis !== 'undefined') globalThis[${JSON.stringify(globalName)}] = __entry;`
    );
  } else {
    chunks.push(`__req(${JSON.stringify(entryKey)});`);
  }

  if (iife) {
    chunks.push('})();');
  }

  const code = chunks.join('\n').replace(/\r\n?/g, '\n') + '\n';

  // Fail-fast syntax check on the emitted bundle.
  new vm.Script(code, { filename: entryKey });

  return code;
}

/**
 * Assemble the zero-dependency browser bundle for <dg-player>.
 */
export function assemblePlayer({
  entryPath = path.join(ROOT, 'src', 'player', 'component.mjs'),
  banner = PLAYER_BANNER,
} = {}) {
  return bundleEsm(entryPath, { banner, iife: true });
}

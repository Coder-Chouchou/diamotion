// Pure isomorphic text metrics, normalization, and inline markdown rendering.
// ZERO node:* imports, ZERO elkjs, ZERO DOM globals.
import { escHtml, isFinNum } from './model.mjs';

export const isCJK = ch => /[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/.test(ch);

/**
 * Parse inline subscript `_{...}` and superscript `^{...}` markers into flat tokens:
 * `[{ text: string, script: null | 'sub' | 'sup' }]`.
 * Plain text (including bare `_` / `^`, escaped `\_{` / `\^{`, or unmatched braces)
 * is preserved literally without throwing.
 */
export function parseRichText(str) {
  const s = String(str == null ? '' : str);
  if (!s) return [];
  const tokens = [];
  let buf = '';
  const flushPlain = () => {
    if (!buf) return;
    if (tokens.length && tokens[tokens.length - 1].script === null) {
      tokens[tokens.length - 1].text += buf;
    } else {
      tokens.push({ text: buf, script: null });
    }
    buf = '';
  };

  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    // Escaped \_{ or \^{ -> literal _{ or ^{
    if (ch === '\\' && (s[i + 1] === '_' || s[i + 1] === '^') && s[i + 2] === '{') {
      buf += s[i + 1] + '{';
      i += 3;
      continue;
    }
    if ((ch === '_' || ch === '^') && s[i + 1] === '{') {
      const script = ch === '_' ? 'sub' : 'sup';
      let j = i + 2;
      let depth = 1;
      let inner = '';
      while (j < s.length && depth > 0) {
        if (s[j] === '\\' && (s[j + 1] === '}' || s[j + 1] === '{' || s[j + 1] === '\\')) {
          inner += s[j + 1];
          j += 2;
          continue;
        }
        if (s[j] === '{') {
          depth++;
          inner += '{';
        } else if (s[j] === '}') {
          depth--;
          if (depth > 0) inner += '}';
        } else {
          inner += s[j];
        }
        j++;
      }
      if (depth === 0 && inner.length > 0) {
        flushPlain();
        tokens.push({ text: inner, script });
        i = j;
        continue;
      }
      // Unmatched or empty braces -> treat literally
      buf += ch;
      i++;
      continue;
    }
    buf += ch;
    i++;
  }
  flushPlain();
  return tokens;
}

/**
 * Strip `_{...}` / `^{...}` rich-text markers, returning only visible characters.
 */
export function stripRichMarkers(str) {
  const tokens = parseRichText(str);
  if (!tokens.length) return '';
  let out = '';
  for (const tok of tokens) out += tok.text;
  return out;
}

export function plainText(s) {
  return stripRichMarkers(String(s || '').replace(/\*\*|`/g, ''));
}

/** Visual length: CJK char = 1, other = 0.5 (markdown & rich-script markers stripped). */
export function vlen(s) {
  let n = 0;
  for (const ch of plainText(s)) {
    n += isCJK(ch) ? 1 : 0.5;
  }
  return n;
}

export function renderInlineMd(s) {
  const html = parseRichText(s)
    .map(tok => {
      const escaped = escHtml(tok.text);
      if (tok.script === 'sub') return `<sub>${escaped}</sub>`;
      if (tok.script === 'sup') return `<sup>${escaped}</sup>`;
      return escaped;
    })
    .join('');
  return html
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
}

export function normText(s) {
  return stripRichMarkers(String(s))
    .normalize('NFKC')
    .replace(/\u00AD/g, '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2010-\u2015]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/(\S)-\s+(\S)/g, '$1-$2')
    .trim()
    .toLowerCase();
}

export function normInv(s) {
  return stripRichMarkers(String(s == null ? '' : s))
    .normalize('NFKC')
    .replace(/\u00AD/g, '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2010-\u2015]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Compact inventory normalizer: like `normInv(s)`, but collapses line breaks (`\r?\n`)
 * directly to `""` so stacked letters (`T\nH` -> `"th"`) and tight slash wraps
 * (`Write/\nAtomic` -> `"write/atomic"`) match `sourceItems` reliably.
 */
export function normInvCompact(s) {
  return stripRichMarkers(String(s == null ? '' : s))
    .normalize('NFKC')
    .replace(/\u00AD/g, '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2010-\u2015]/g, '-')
    .replace(/\r?\n/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Uniform text width estimator (1.0 CJK / 0.58 ASCII, 0.72x for sub/sup tokens).
 * Matches dg-player.js and lint.mjs estW().
 */
export function estimateTextWidth(str, size) {
  let w = 0;
  for (const tok of parseRichText(str)) {
    const sz = tok.script ? size * 0.72 : size;
    for (const ch of tok.text) {
      w += isCJK(ch) ? sz : sz * 0.58;
    }
  }
  return w;
}

/**
 * Conservative bold-font text width estimator (per-glyph class weights * 1.08,
 * 0.72x for sub/sup tokens). Matches layout.mjs estLineW() so rendered SVG text
 * never overflows containers.
 */
export function estimateBoldWidth(str, size) {
  let w = 0;
  for (const tok of parseRichText(str)) {
    const sz = tok.script ? size * 0.72 : size;
    for (const ch of tok.text) {
      if (isCJK(ch)) w += sz * 1.06;
      else if (/[WM@%—…]/.test(ch)) w += sz * 0.95;
      else if (/[A-Z]/.test(ch)) w += sz * 0.74;
      else if (/[ilI1tfjr.,:;|'! ]/.test(ch)) w += sz * 0.40;
      else w += sz * 0.62;
    }
  }
  return w * 1.08;
}

export function measureTextBlock(label, sub, size) {
  const lines = label != null && String(label) !== '' ? String(label).split('\n') : [''];
  const subSize = size * 0.72;
  const subLines = sub != null && String(sub) !== '' ? String(sub).split('\n') : [];
  let maxW = 0;
  for (const l of lines) maxW = Math.max(maxW, estimateBoldWidth(l, size));
  for (const l of subLines) maxW = Math.max(maxW, estimateBoldWidth(l, subSize));
  const totalLines = lines.length + subLines.length;
  const gap = size * 0.22;
  const textH =
    lines.length * size +
    subLines.length * subSize +
    Math.max(0, totalLines - 1) * gap +
    size * 0.35;
  return { textW: maxW, textH };
}

export function labelCoordsToBox(e, baseFontSize) {
  const size = isFinNum(e.size) && e.size > 0 ? e.size : baseFontSize * 0.9;
  const text = e.text != null ? String(e.text) : String(e.label || '');
  const lines = text.split('\n');
  let w = 0;
  for (const l of lines) w = Math.max(w, estimateBoldWidth(l, size));
  const ax = e.anchor === 'start' ? e.x : e.anchor === 'end' ? e.x - w : e.x - w / 2;
  if (lines.length > 1) {
    const h = lines.length * size + (lines.length - 1) * size * 0.22 + size * 0.3;
    return { x: ax, y: e.y - h / 2, w, h };
  }
  return { x: ax, y: e.y - size, w, h: size * 1.35 };
}

export function estimateFreeLabelBox(e, baseFontSize) {
  const size = isFinNum(e.size) && e.size > 0 ? e.size : baseFontSize * 0.9;
  const text = e.text != null ? String(e.text) : String(e.label || '');
  const lines = text.split('\n');
  let maxW = 0;
  for (const l of lines) maxW = Math.max(maxW, estimateBoldWidth(l, size));
  const multiLine = lines.length > 1;
  const h = multiLine
    ? Math.ceil(lines.length * size + (lines.length - 1) * size * 0.22 + size * 0.35 + 4)
    : Math.ceil(size * 1.35 + 4);
  return { w: Math.ceil(maxW + 8), h, size, text, multiLine };
}

export function groupLabelBox(e, baseFontSize) {
  if (!e || e.type !== 'group' || !e.label || !isFinNum(e.x) || !isFinNum(e.y)) return null;
  const gSize = isFinNum(e.size) && e.size > 0 ? e.size : baseFontSize * 0.95;
  const lines = String(e.label).split('\n');
  const gw = Math.max(...lines.map(l => estimateBoldWidth(l, gSize))) + 6;
  const totalLinesH = lines.length > 1
    ? lines.length * gSize + (lines.length - 1) * gSize * 0.22
    : gSize;
  const gh = lines.length > 1 ? totalLinesH + gSize * 0.25 : gSize * 1.35;
  if (Array.isArray(e.labelPos) && e.labelPos.length === 2 && isFinNum(e.labelPos[0]) && isFinNum(e.labelPos[1])) {
    return { x: e.labelPos[0] - gw / 2, y: e.labelPos[1] - gh / 2, w: gw, h: gh };
  }
  const p = gSize * 0.7;
  const pos = typeof e.labelPos === 'string' ? e.labelPos : 'bottom-left';
  const left = !/right/.test(pos);
  const top = /top/.test(pos);
  const outside = /-outside$/.test(pos);
  const mid = /^(top|bottom)(-outside)?$/.test(pos);
  const lx = mid ? e.x + e.w / 2 : left ? e.x + p : e.x + e.w - p;
  const gx = mid ? lx - gw / 2 : left ? lx - 3 : lx - gw + 3;
  let gy;
  if (lines.length > 1) {
    const cy = outside
      ? (top ? e.y - p - lines.length * gSize * 0.6 : e.y + e.h + p + lines.length * gSize * 0.6)
      : (top ? e.y + p + lines.length * gSize * 0.55 : e.y + e.h - p - (lines.length - 1) * gSize * 0.6);
    gy = cy - gh / 2;
  } else {
    gy = outside
      ? (top ? e.y - p - gh : e.y + e.h + p)
      : (top ? e.y + p - 2 : e.y + e.h - p - gSize - 2);
  }
  return { x: gx, y: gy, w: gw, h: gh };
}

/**
 * Compute placement and bounding box for an external label of a `shape: "bar"` node.
 */
export function resolveBarLabelGeom(e, baseFontSize) {
  if (!e || (e.type && e.type !== 'node') || e.shape !== 'bar') return null;
  if (e.label == null || String(e.label).trim() === '') return null;
  if (!isFinNum(e.x) || !isFinNum(e.y) || !isFinNum(e.w) || !isFinNum(e.h)) return null;
  const size = isFinNum(e.size) && e.size > 0 ? e.size : baseFontSize;
  const lines = String(e.label).split('\n');
  let maxW = 0;
  for (const l of lines) maxW = Math.max(maxW, estimateBoldWidth(l, size));
  const w = Math.ceil(maxW + 4);
  const multiLine = lines.length > 1;
  const totalLinesH = multiLine
    ? lines.length * size + (lines.length - 1) * size * 0.22
    : size;
  const h = multiLine ? Math.ceil(totalLinesH + size * 0.25) : Math.ceil(size * 1.32);
  const gap = Math.max(6, size * 0.45);
  const isVert = e.h > e.w;
  const pos = e.labelPos === 'top' || e.labelPos === 'bottom' || e.labelPos === 'left' || e.labelPos === 'right'
    ? e.labelPos
    : 'top';
  let anchor;
  let lx;
  let bx;
  let cy;
  if (pos === 'left') {
    anchor = 'end';
    lx = e.x - gap;
    bx = lx - w;
    cy = e.y + e.h / 2;
  } else if (pos === 'right') {
    anchor = 'start';
    lx = e.x + e.w + gap;
    bx = lx;
    cy = e.y + e.h / 2;
  } else {
    anchor = e.anchor === 'start' || e.anchor === 'middle' || e.anchor === 'end'
      ? e.anchor
      : (isVert ? 'middle' : 'start');
    lx = anchor === 'middle' ? e.x + e.w / 2 : anchor === 'end' ? e.x + e.w - 2 : e.x + 2;
    bx = anchor === 'middle' ? lx - w / 2 : anchor === 'end' ? lx - w : lx;
    cy = pos === 'top' ? e.y - gap - h / 2 : e.y + e.h + gap + h / 2;
  }
  const by = cy - h / 2;
  const baselineY = cy + size * 0.35;
  return {
    pos,
    anchor,
    size,
    lx,
    cy,
    baselineY,
    multiLine,
    box: { x: bx, y: by, w, h },
  };
}

export function barLabelBox(e, baseFontSize) {
  const g = resolveBarLabelGeom(e, baseFontSize);
  return g ? g.box : null;
}

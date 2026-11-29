// Pure quote preparation and multi-line hyphen / ellipsis matching against source text.
// ZERO node:* imports, ZERO DOM globals.
import { normText } from '../core/text.mjs';

const REGEX_META = /[.*+?^${}()|[\]\\]/g;
const HYPHEN_MARK = '\uE000';

const PAGE_MARKER_LINE_RE = /^\s*<!--\s*p\.?\s*(\d+)\s*-->\s*$/i;
const PAGE_MARKER_INLINE_RE = /<!--\s*p\.?\s*\d+\s*-->/gi;
const STANDALONE_NUM_RE = /^\d{1,4}$/;
const UNAMBIGUOUS_BOILERPLATE_RE =
  /^(?:evaluation\s+copy|confidential|proprietary|draft|preliminary|page\s+\d+(?:\s*(?:of|\/)\s*\d+)?|-\s*\d{1,4}\s*-|©\s*\d{4}(?:\s*-\s*\d{4})?\b.*|(?:©|\(c\)|copyright\b).*(?:all\s+rights\s+reserved|consortium|alliance|corporation|inc\.|ltd\.|llc|ieee|pci-sig|mipi|usb-if).*)$/i;
const HEADER_META_RE =
  /(?:\b(?:specification|base\s+specification|consortium|alliance|ieee\s+std|rev\.?\s*\d|version\s+\d|all\s+rights\s+reserved|copyright)\b|^chapter\s+\d+\b|^section\s+\d+\b|^(?:rev\.?|version|v)\s*\d+(?:\.\d+)*$)/i;
const PROSE_VERB_RE =
  /\b(?:is|are|was|were|be|been|being|shall|must|may|can|could|will|would|should|has|have|had|does|do|did|provides?|defines?|uses?|sends?|receives?|monitors?|checks?|contains?|requires?|supports?|allows?|enables?|indicates?|describes?|shows?|represents?|transfers?|transmits?|forwards?)\b/i;
const HAS_PROSE_LETTERS_RE = /[A-Za-z\u2E80-\u9FFF]/;

function isProseLine(trimmed) {
  return trimmed.length > 0 && HAS_PROSE_LETTERS_RE.test(trimmed) && !STANDALONE_NUM_RE.test(trimmed);
}

function isMultiWordProse(trimmed) {
  return isProseLine(trimmed) && (trimmed.split(/\s+/).length >= 2 || /[\u2E80-\u9FFF]{2,}/.test(trimmed));
}

function headerSignature(trimmed) {
  return trimmed.toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ');
}

/**
 * Strip PDF pagination artifacts (`<!-- p.N -->`, running page headers/footers, and
 * isolated MIPI-style margin line-number lines) without corrupting inline numbers or prose.
 */
function stripPdfPaginationNoise(norm) {
  const lines = norm.split('\n');
  const n = lines.length;
  const drop = new Array(n).fill(false);
  const dropKind = new Array(n).fill(null); // 'marker' | 'page' | 'margin'
  const pageMarkers = [];

  for (let i = 0; i < n; i++) {
    const m = PAGE_MARKER_LINE_RE.exec(lines[i]);
    if (m) {
      drop[i] = true;
      dropKind[i] = 'marker';
      pageMarkers.push({ index: i, pageNum: Number(m[1]) });
      continue;
    }
    if (PAGE_MARKER_INLINE_RE.test(lines[i])) {
      lines[i] = lines[i].replace(PAGE_MARKER_INLINE_RE, ' ');
      PAGE_MARKER_INLINE_RE.lastIndex = 0;
    }
    const trimmed = lines[i].trim();
    if (trimmed && UNAMBIGUOUS_BOILERPLATE_RE.test(trimmed)) {
      drop[i] = true;
      dropKind[i] = 'page';
    }
  }

  // Detect running page headers/footers near `<!-- p.N -->` boundaries (and document top)
  if (pageMarkers.length > 0) {
    const zonePage = new Array(n).fill(-1);
    const nearPageBreak = new Array(n).fill(false);
    const afterMarkerPageNum = new Array(n).fill(-1);

    // Document top zone (slot 0) if text precedes first page marker
    if (pageMarkers[0].index > 0) {
      let seen = 0;
      for (let i = 0; i < pageMarkers[0].index && seen < 6; i++) {
        if (lines[i].trim()) {
          zonePage[i] = 0;
          seen++;
        }
      }
    }

    for (let mi = 0; mi < pageMarkers.length; mi++) {
      const { index: k, pageNum } = pageMarkers[mi];
      const prevBound = mi > 0 ? pageMarkers[mi - 1].index : -1;
      const nextBound = mi + 1 < pageMarkers.length ? pageMarkers[mi + 1].index : n;

      // Footer zone immediately before `<!-- p.N -->`
      let seenFoot = 0;
      for (let j = k - 1; j > prevBound && seenFoot < 4; j--) {
        if (lines[j].trim()) {
          nearPageBreak[j] = true;
          if (zonePage[j] < 0) zonePage[j] = mi;
          seenFoot++;
        }
      }

      // Header zone immediately after `<!-- p.N -->`
      let seenHead = 0;
      for (let j = k + 1; j < nextBound && seenHead < 6; j++) {
        if (lines[j].trim()) {
          nearPageBreak[j] = true;
          zonePage[j] = mi + 1;
          afterMarkerPageNum[j] = pageNum;
          seenHead++;
        }
      }
    }

    // Signatures repeating across >= 2 distinct page header/footer zones are running headers/footers
    const sigPages = new Map();
    for (let i = 0; i < n; i++) {
      if (zonePage[i] < 0 || drop[i]) continue;
      const trimmed = lines[i].trim();
      if (!trimmed || trimmed.length > 120 || /[a-z]{3,}\.$/.test(trimmed)) continue;
      const sig = headerSignature(trimmed);
      if (!sigPages.has(sig)) sigPages.set(sig, new Set());
      sigPages.get(sig).add(zonePage[i]);
    }

    for (let i = 0; i < n; i++) {
      if (drop[i]) continue;
      const trimmed = lines[i].trim();
      if (!trimmed) continue;

      if (zonePage[i] >= 0 && trimmed.length <= 120 && !/[a-z]{3,}\.$/.test(trimmed)) {
        const pages = sigPages.get(headerSignature(trimmed));
        if (pages && pages.size >= 2) {
          drop[i] = true;
          dropKind[i] = 'page';
          continue;
        }
      }

      if (nearPageBreak[i]) {
        if (STANDALONE_NUM_RE.test(trimmed)) {
          drop[i] = true;
          dropKind[i] = 'page';
          continue;
        }
        if (trimmed.length <= 120 && HEADER_META_RE.test(trimmed) && !PROSE_VERB_RE.test(trimmed)) {
          drop[i] = true;
          dropKind[i] = 'page';
          continue;
        }
      }
    }

    // Short running section header immediately above the matching page number in a post-marker header zone
    for (let i = 0; i < n; i++) {
      if (drop[i] || afterMarkerPageNum[i] < 0) continue;
      const trimmed = lines[i].trim();
      if (!trimmed || trimmed.length > 45 || PROSE_VERB_RE.test(trimmed) || /[.?!:;]$/.test(trimmed)) {
        continue;
      }
      for (let j = i + 1; j < n && afterMarkerPageNum[j] === afterMarkerPageNum[i]; j++) {
        const nextT = lines[j].trim();
        if (!nextT) continue;
        if (STANDALONE_NUM_RE.test(nextT) && Number(nextT) === afterMarkerPageNum[i]) {
          drop[i] = true;
          dropKind[i] = 'page';
        }
        break;
      }
    }
  }

  // Strip isolated MIPI-style 1-4 digit margin line-number lines between prose lines
  const findPrevNonEmpty = idx => {
    let blanks = 0;
    for (let j = idx - 1; j >= 0; j--) {
      if (drop[j]) continue;
      const t = lines[j].trim();
      if (!t) { blanks++; continue; }
      return { idx: j, text: t, blanks };
    }
    return null;
  };
  const findNextNonEmpty = idx => {
    let blanks = 0;
    for (let j = idx + 1; j < n; j++) {
      if (drop[j]) continue;
      const t = lines[j].trim();
      if (!t) { blanks++; continue; }
      return { idx: j, text: t, blanks };
    }
    return null;
  };

  const droppedMarginNums = [];
  let i = 0;
  while (i < n) {
    if (drop[i] || !STANDALONE_NUM_RE.test(lines[i].trim())) {
      i++;
      continue;
    }
    const run = [i];
    let j = i + 1;
    while (j < n) {
      if (drop[j]) { j++; continue; }
      const t = lines[j].trim();
      if (STANDALONE_NUM_RE.test(t)) {
        run.push(j);
        j++;
      } else {
        break;
      }
    }
    const prev = findPrevNonEmpty(run[0]);
    const next = findNextNonEmpty(run[run.length - 1]);
    let isMargin = false;
    if (run.length === 1) {
      if (prev && next) {
        if (prev.blanks === 0 && next.blanks === 0 && isProseLine(prev.text) && isProseLine(next.text)) {
          isMargin = true;
        } else if (prev.blanks <= 1 && next.blanks <= 1 && isMultiWordProse(prev.text) && isMultiWordProse(next.text)) {
          isMargin = true;
        }
      }
    } else if (prev && next && prev.blanks <= 1 && next.blanks <= 1 && isMultiWordProse(prev.text) && isMultiWordProse(next.text)) {
      const nums = run.map(idx => Number(lines[idx].trim()));
      let increasing = true;
      for (let k = 1; k < nums.length; k++) {
        const diff = nums[k] - nums[k - 1];
        if (diff < 1 || diff > 10) {
          increasing = false;
          break;
        }
      }
      if (increasing) isMargin = true;
    }

    if (isMargin) {
      for (const idx of run) {
        drop[idx] = true;
        dropKind[idx] = 'margin';
        droppedMarginNums.push({ idx, num: Number(lines[idx].trim()) });
      }
    }
    i = j;
  }

  // If the document has MIPI margin line numbers, also strip leading/trailing boundary line numbers
  // directly adjacent to prose that continue the same numeric sequence.
  if (droppedMarginNums.length >= 2) {
    for (let idx = 0; idx < n; idx++) {
      if (drop[idx] || !STANDALONE_NUM_RE.test(lines[idx].trim())) continue;
      const num = Number(lines[idx].trim());
      const prev = findPrevNonEmpty(idx);
      const next = findNextNonEmpty(idx);
      const touchesProse =
        (prev && prev.blanks === 0 && isMultiWordProse(prev.text)) ||
        (next && next.blanks === 0 && isMultiWordProse(next.text));
      if (!touchesProse) continue;
      const matchesSeq = droppedMarginNums.some(
        d => Math.abs(d.idx - idx) <= 15 && Math.abs(d.num - num) >= 1 && Math.abs(d.num - num) <= 10
      );
      if (matchesSeq) {
        drop[idx] = true;
        dropKind[idx] = 'margin';
      }
    }
  }

  // Rejoin kept lines, omitting blank padding lines trapped inside stripped page/margin blocks
  // so line-wrap hyphens across page breaks or margin numbers still rejoin seamlessly.
  const kept = [];
  for (let idx = 0; idx < n; idx++) {
    if (drop[idx]) continue;
    if (!lines[idx].trim()) {
      let touchesStripped = false;
      for (let p = idx - 1; p >= 0; p--) {
        if (drop[p]) { touchesStripped = true; break; }
        if (lines[p].trim()) break;
      }
      if (!touchesStripped) {
        for (let q = idx + 1; q < n; q++) {
          if (drop[q]) { touchesStripped = true; break; }
          if (lines[q].trim()) break;
        }
      }
      if (touchesStripped) continue;
    }
    kept.push(lines[idx]);
  }
  return kept.join('\n');
}

/**
 * Normalize source text while preserving PDF line-wrap hyphens as HYPHEN_MARK
 * so quotes can match either joined words ("interconnect") or hyphenated ("inter-connect").
 */
export function prepareSource(s) {
  const norm = String(s)
    .normalize('NFKC')
    .replace(/\r\n?/g, '\n')
    .replace(/\u00AD/g, '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2010-\u2015]/g, '-');

  return stripPdfPaginationNoise(norm)
    .replace(/(?<=\S)-[ \t]*\n[ \t]*(?=\S)/g, HYPHEN_MARK)
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Build a global RegExp for one normalized quote segment that tolerates
 * HYPHEN_MARK either as an explicit hyphen or as an invisible line-wrap break.
 */
export function buildQuoteRegex(normPart) {
  const chars = [...String(normPart).replaceAll(HYPHEN_MARK, '')];
  let pat = '';
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (ch === '-') {
      pat += `(?:-|${HYPHEN_MARK})`;
    } else {
      pat += ch.replace(REGEX_META, '\\$&');
      const next = chars[i + 1];
      if (next && ch !== ' ' && next !== ' ' && next !== '-') {
        pat += `${HYPHEN_MARK}?`;
      }
    }
  }
  return new RegExp(pat, 'g');
}

/**
 * Verify that a quote (optionally containing [...], …, or ... ellipses)
 * appears in-order within prepared source text.
 */
export function matchQuoteInSource(quote, preparedSrc) {
  const parts = String(quote)
    .split(/\s*\[\.\.\.\]\s*|\s*…\s*|\s*\.\.\.\s*/)
    .map(p => p.trim())
    .filter(Boolean);
  if (!parts.length) return { ok: false, failedPart: String(quote) };
  let pos = 0;
  for (const p of parts) {
    const np = normText(p);
    if (!np) continue;
    const re = buildQuoteRegex(np);
    re.lastIndex = pos;
    const m = re.exec(preparedSrc);
    if (!m) return { ok: false, failedPart: p };
    pos = m.index + Math.max(1, m[0].length);
  }
  return { ok: true, failedPart: null };
}

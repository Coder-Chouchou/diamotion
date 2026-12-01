// Unified 4-stage quality gate pipeline for DiaMotion:
//   Stage 1: lint (static structure, strict ADHD budgets, verbatim quotes, source inventory)
//   Stage 2: layout + build (faithful / ELK / manual layout + offline self-contained HTML)
//   Stage 3: layout audit + shots (single headless browser via CDP across themes x scenes x steps)
//   Stage 4: compare (side-by-side Original | Redraw PNG via tools/compare.py)
import fs from 'node:fs';
import path from 'node:path';
import { toStaticPreviewDiagram } from '../core/model.mjs';
import { loadDiagram, resolveSourceText, listThemes } from '../adapters/fs-loader.mjs';
import { runCompare } from '../adapters/compare.mjs';
import { lint } from '../lint/index.mjs';
import { getLayoutMode, layoutDiagram } from '../layout/index.mjs';
import { auditAndShot } from '../audit/index.mjs';
import { buildHtml } from './build-html.mjs';

function padRight(s, n) {
  const str = String(s);
  return str.length >= n ? str : str + ' '.repeat(n - str.length);
}

function finalizeAndWrite(report, targetOut) {
  const s = report.stages;
  const allOk =
    s.lint.status === 'PASS' &&
    s.build.status === 'PASS' &&
    s.audit.status === 'PASS' &&
    (s.compare.status === 'PASS' || s.compare.status === 'SKIP');
  report.result = allOk ? 'PASS' : 'FAIL';
  const reportPath = path.join(targetOut, 'check-report.json');
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
  report.reportPath = reportPath;
}

export async function runCheck(file, {
  themes,
  outDir,
  loose = false,
  staticOnly = false,
  noShots = false,
  noCompare = false,
  noSvg = false,
  svgSteps = false,
  svgBg = 'solid',
  size = [1280, 1000],
  stages = {},
} = {}) {
  const absFile = path.resolve(file);
  const targetOut = path.resolve(outDir || path.dirname(absFile));
  fs.mkdirSync(targetOut, { recursive: true });

  const availableThemes = listThemes();
  const selectedThemes = (themes && themes.length ? themes : availableThemes).filter(Boolean);
  const unknownThemes = selectedThemes.filter(t => !availableThemes.includes(t));
  if (unknownThemes.length) {
    throw new Error(`Unknown theme(s): ${unknownThemes.join(', ')} (available: ${availableThemes.join(', ')})`);
  }
  if (svgBg !== 'solid' && svgBg !== 'transparent') {
    throw new Error(`Invalid --svg-bg "${svgBg}" (must be "solid" or "transparent")`);
  }

  const {
    lint: lintStage,
    layout: layoutStage,
    build: buildStage,
    audit: auditStage,
    compare: compareStage,
  } = stages || {};

  const report = {
    file: absFile,
    outDir: targetOut,
    timestamp: new Date().toISOString(),
    result: 'FAIL',
    options: {
      loose,
      ...(staticOnly ? { static: true } : {}),
      themes: selectedThemes,
      shots: !noShots,
      compare: !noCompare,
      ...(noSvg ? { svg: false } : {}),
      ...(svgSteps ? { svgSteps: true } : {}),
      ...(svgBg !== 'solid' ? { svgBg } : {}),
    },
    stages: {
      lint: { status: 'SKIP', errors: [], fatalErrors: [], warnings: [] },
      build: { status: 'SKIP', autoLayout: false, canvas: null, html: null, errors: [] },
      audit: { status: 'SKIP', errors: [], warnings: [], details: [], shots: [], svgs: [], stats: null },
      compare: { status: 'SKIP', reason: null, origSize: null, redrawSize: null, out: null, errors: [] },
    },
  };

  // ---------- Stage 1: single read/parse + lint ----------
  let raw;
  let lintRes;
  try {
    raw = loadDiagram(absFile);
    const src = resolveSourceText(absFile, null, raw);
    if (lintStage) {
      lintRes = await lintStage(raw, {
        file: absFile,
        sourceText: src.text,
        source: src,
        strict: !loose,
        staticOnly: Boolean(staticOnly),
      });
    } else {
      lintRes = lint(raw, { sourceText: src.text, strict: !loose, staticOnly: Boolean(staticOnly) });
      if (src.missing && !staticOnly) {
        lintRes.errors.unshift(`source text not found: ${src.path}`);
      }
    }
  } catch (err) {
    const msg = `failed to read/parse diagram: ${err?.message || String(err)}`;
    report.stages.lint = { status: 'FAIL', errors: [msg], fatalErrors: [msg], warnings: [] };
    finalizeAndWrite(report, targetOut);
    return report;
  }

  const lintErrors = Array.isArray(lintRes?.errors) ? lintRes.errors : [];
  const lintFatal = Array.isArray(lintRes?.fatalErrors) ? lintRes.fatalErrors : lintErrors;
  const lintWarnings = Array.isArray(lintRes?.warnings) ? lintRes.warnings : [];

  report.stages.lint = {
    status: lintErrors.length === 0 ? 'PASS' : 'FAIL',
    errors: lintErrors,
    fatalErrors: lintFatal,
    warnings: lintWarnings,
  };

  // Stop immediately on fatal structural/reference errors (cannot layout or render safely).
  if (lintFatal.length > 0) {
    report.stages.build.errors = ['skipped due to fatal lint error(s)'];
    report.stages.compare.reason = 'skipped due to fatal lint error(s)';
    finalizeAndWrite(report, targetOut);
    return report;
  }

  // ---------- Stage 2: layout + build ----------
  const layoutFn = layoutStage || layoutDiagram;
  const buildFn = buildStage || buildHtml;
  const layoutMode = getLayoutMode(raw);
  const htmlPath = path.join(targetOut, 'index.html');
  let resolved;
  try {
    const autoLayout = layoutMode === 'elk' || layoutMode === 'grid' || layoutMode === 'sequence' || layoutMode === 'graphviz';
    resolved = await layoutFn(raw);
    const html = await buildFn(absFile, { switcher: true, resolved, staticOnly: Boolean(staticOnly) });
    fs.writeFileSync(htmlPath, html);
    report.stages.build = {
      status: 'PASS',
      layoutMode,
      autoLayout,
      canvas: resolved.canvas || null,
      elements: Array.isArray(resolved.elements) ? resolved.elements.length : 0,
      html: htmlPath,
      errors: [],
    };
  } catch (err) {
    const msg = err?.message || String(err);
    report.stages.build = {
      status: 'FAIL',
      layoutMode,
      autoLayout: false,
      canvas: null,
      html: null,
      errors: [msg],
    };
    report.stages.compare.reason = 'skipped due to build failure';
    finalizeAndWrite(report, targetOut);
    return report;
  }

  // ---------- Stage 3: layout audit + shots ----------
  const auditFn = auditStage || auditAndShot;
  const origRel = raw.original && !/^data:|^https?:/.test(raw.original) ? raw.original : null;
  const origPath = origRel ? path.resolve(path.dirname(absFile), origRel) : null;
  const hasOrig = Boolean(origPath && fs.existsSync(origPath));
  const wantCompare = hasOrig && !noCompare;
  const redrawPath = wantCompare ? path.join(targetOut, '_redraw.png') : null;
  const shotsDir = path.join(targetOut, 'shots');
  const auditDiagram = staticOnly ? toStaticPreviewDiagram(resolved, { force: true }) : resolved;

  try {
    const auditRes = await auditFn(auditDiagram, htmlPath, {
      themes: selectedThemes,
      shotsDir,
      svgOutDir: noSvg ? null : targetOut,
      svgSteps: Boolean(svgSteps),
      svgBg,
      redrawOut: redrawPath,
      size,
      takeShots: !noShots,
    });
    const auditErrors = Array.isArray(auditRes?.errors) ? auditRes.errors : [];
    const auditWarnings = Array.isArray(auditRes?.warnings) ? auditRes.warnings : [];
    const auditDetails = Array.isArray(auditRes?.details) ? auditRes.details : [];
    const auditShots = Array.isArray(auditRes?.shots) ? auditRes.shots : [];
    const auditSvgs = Array.isArray(auditRes?.svgs) ? auditRes.svgs : [];
    report.stages.audit = {
      status: auditErrors.length === 0 ? 'PASS' : 'FAIL',
      errors: auditErrors,
      warnings: auditWarnings,
      details: auditDetails,
      shots: auditShots,
      svgs: auditSvgs,
      stats: auditRes?.stats ?? null,
    };
  } catch (err) {
    const msg = err?.message || String(err);
    report.stages.audit = {
      status: 'FAIL',
      errors: [msg],
      warnings: [],
      details: [],
      shots: [],
      svgs: [],
      stats: null,
    };
  }

  // ---------- Stage 4: compare ----------
  const compareFn = compareStage || runCompare;
  if (!wantCompare) {
    report.stages.compare = {
      status: 'SKIP',
      reason: noCompare ? '--no-compare' : (origRel ? `original image not found: ${origRel}` : 'no original image'),
      origSize: null,
      redrawSize: null,
      out: null,
      errors: [],
    };
  } else if (!redrawPath || !fs.existsSync(redrawPath)) {
    report.stages.compare = {
      status: 'FAIL',
      reason: null,
      origSize: null,
      redrawSize: null,
      out: null,
      errors: ['redraw image was not produced during audit stage'],
    };
  } else {
    const compareOut = path.join(targetOut, 'compare.png');
    const redrawLabel = layoutMode === 'elk'
      ? 'Redraw (auto-layout)'
      : layoutMode === 'grid'
        ? 'Redraw (grid)'
        : layoutMode === 'sequence'
          ? 'Redraw (sequence)'
          : layoutMode === 'graphviz'
            ? 'Redraw (graphviz)'
            : layoutMode === 'faithful'
              ? 'Redraw (faithful)'
              : 'Redraw (manual)';
    try {
      const cmp = await compareFn({
        origPath,
        redrawPath,
        outPath: compareOut,
        title: raw.title || raw.id || '',
        redrawLabel,
      });
      report.stages.compare = {
        status: 'PASS',
        reason: null,
        origSize: cmp.origSize,
        redrawSize: cmp.redrawSize,
        out: cmp.out || compareOut,
        errors: [],
      };
    } catch (err) {
      report.stages.compare = {
        status: 'FAIL',
        reason: null,
        origSize: null,
        redrawSize: null,
        out: null,
        errors: [err?.message || String(err)],
      };
    } finally {
      try { fs.rmSync(redrawPath, { force: true }); } catch { /* ignore */ }
    }
  }

  // Ensure temp _redraw.png is never left behind
  if (redrawPath && fs.existsSync(redrawPath)) {
    try { fs.rmSync(redrawPath, { force: true }); } catch { /* ignore */ }
  }

  finalizeAndWrite(report, targetOut);
  return report;
}

/**
 * Pure human-readable summary formatter for a check report.
 */
export function formatCheckSummary(report) {
  const { lint: lintStage, build, audit, compare } = report.stages;
  const c = build.canvas ? `${Math.round(build.canvas.w)}x${Math.round(build.canvas.h)}` : '-';

  const lintDetail = `${lintStage.errors.length} error(s)${lintStage.fatalErrors.length ? ` (${lintStage.fatalErrors.length} fatal)` : ''}, ${lintStage.warnings.length} warning(s)`;
  const modeLabel = build.layoutMode === 'faithful'
    ? 'faithful'
    : build.layoutMode === 'grid'
      ? 'grid'
      : build.layoutMode === 'sequence'
        ? 'sequence'
        : build.layoutMode === 'graphviz'
          ? 'graphviz'
          : build.layoutMode === 'manual'
            ? 'manual'
            : (build.autoLayout ? 'auto-layout' : 'manual');
  const buildDetail = build.status === 'PASS'
    ? `${modeLabel}, canvas ${c} → ${path.basename(build.html)}`
    : (build.errors[0] || 'skipped');
  const svgCount = Array.isArray(audit.svgs) ? audit.svgs.length : 0;
  const auditDetail = audit.status === 'SKIP'
    ? 'skipped'
    : `${audit.errors.length} error(s), ${audit.warnings.length} warning(s)` +
      (audit.stats ? `, ${audit.stats.totalShots} shot(s) [${audit.stats.themes.join(',')}]` : '') +
      (svgCount > 0 ? `, ${svgCount} svg(s)` : '');
  const cmpDetail = compare.status === 'PASS'
    ? `${compare.origSize[0]}x${compare.origSize[1]} | ${compare.redrawSize[0]}x${compare.redrawSize[1]} → ${path.basename(compare.out)}`
    : (compare.status === 'SKIP' ? (compare.reason || 'skipped') : (compare.errors[0] || 'failed'));

  const lines = [
    `  1/4  ${padRight('lint', 14)} ${padRight(lintStage.status, 5)}  ${lintDetail}`,
    `  2/4  ${padRight('layout+build', 14)} ${padRight(build.status, 5)}  ${buildDetail}`,
    `  3/4  ${padRight('audit+shots', 14)} ${padRight(audit.status, 5)}  ${auditDetail}`,
    `  4/4  ${padRight('compare', 14)} ${padRight(compare.status, 5)}  ${cmpDetail}`,
  ];

  const sections = [
    ['lint', lintStage.errors, lintStage.warnings],
    ['layout+build', build.status === 'FAIL' ? build.errors : [], []],
    ['audit', audit.errors, audit.warnings],
    ['compare', compare.errors, []],
  ];
  for (const [name, errs, warns] of sections) {
    if (!errs.length && !warns.length) continue;
    lines.push('', `[${name}]`);
    for (const e of errs) lines.push(`  ✗ ${e}`);
    for (const w of warns) lines.push(`  ! ${w}`);
  }

  lines.push('', `report → ${report.reportPath}`, `RESULT: ${report.result}`);
  return lines.join('\n');
}

export function printCheckSummary(report) {
  console.log(formatCheckSummary(report));
}

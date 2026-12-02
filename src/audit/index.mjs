// Post-render live Shadow DOM layout audit + fast single-browser screenshots via CDP.
// Bundles src/audit/dom-checks.mjs once per process, injects it once per page load,
// and evaluates lightweight window.__dgAudit.* calls across every theme x scene x step.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { optimize as svgoOptimize } from 'svgo';
import { openBrowser } from '../adapters/browser.mjs';
import { bundleEsm } from '../adapters/esm-bundle.mjs';
import { listThemes } from '../adapters/fs-loader.mjs';

/**
 * Optimize a browser-baked standalone SVG string with SVGO while preserving viewBox,
 * editable `<rect>` primitives, 2-decimal precision, and standard `#rrggbb` hex colors.
 */
export function optimizeExportedSvg(rawSvg) {
  if (typeof rawSvg !== 'string' || !rawSvg.trim()) return '';
  const res = svgoOptimize(rawSvg, {
    multipass: true,
    floatPrecision: 2,
    plugins: [
      {
        name: 'preset-default',
        params: {
          overrides: {
            convertShapeToPath: false,
            mergePaths: false,
            convertColors: {
              currentColor: false,
              names2hex: true,
              rgb2hex: true,
              convertCase: 'lower',
              shorthex: false,
              shortname: false,
            },
          },
        },
      },
    ],
  });
  return (res.data || rawSvg).trim() + '\n';
}

const DOM_CHECKS_ENTRY = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  'dom-checks.mjs'
);

let cachedProbeScript = null;

/**
 * Format an unordered list of 1-based step numbers into compact ranges (e.g. "steps 1-3, 5").
 */
export function formatStepRanges(stepNums) {
  const sorted = [...new Set(stepNums)].sort((a, b) => a - b);
  if (!sorted.length) return '';
  const ranges = [];
  let start = sorted[0];
  let prev = sorted[0];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] === prev + 1) {
      prev = sorted[i];
    } else {
      ranges.push(start === prev ? String(start) : `${start}-${prev}`);
      start = sorted[i];
      prev = sorted[i];
    }
  }
  ranges.push(start === prev ? String(start) : `${start}-${prev}`);
  const plural = sorted.length > 1 ? 'steps' : 'step';
  return `${plural} ${ranges.join(', ')}`;
}

/**
 * Deduplicates Shadow DOM / runtime findings by `severity|theme|scene|key`,
 * retains the highest metric message per bucket, and formats step ranges on finalize.
 */
export class FindingAggregator {
  constructor() {
    this._bucket = new Map();
  }

  record(severity, theme, sceneId, stepNum, key, message, metric = 0) {
    const mapKey = `${severity}|${theme}|${sceneId}|${key}`;
    const existing = this._bucket.get(mapKey);
    if (existing) {
      existing.steps.add(stepNum);
      if (metric > existing.metric) {
        existing.metric = metric;
        existing.message = message;
      }
    } else {
      this._bucket.set(mapKey, {
        severity,
        theme,
        scene: sceneId,
        key,
        message,
        metric,
        steps: new Set([stepNum]),
      });
    }
  }

  get size() {
    return this._bucket.size;
  }

  values() {
    return this._bucket.values();
  }

  finalize(opts = false) {
    const multiScene = typeof opts === 'boolean' ? opts : Boolean(opts && opts.multiScene);
    const errors = [];
    const warnings = [];
    const details = [];

    for (const entry of this._bucket.values()) {
      const stepsArr = [...entry.steps].sort((a, b) => a - b);
      const stepLabel = formatStepRanges(stepsArr);
      const prefix = multiScene ? `[${entry.theme}/${entry.scene}]` : `[${entry.theme}]`;
      const formatted = `${prefix} ${entry.message} (${stepLabel})`;
      details.push({
        severity: entry.severity,
        theme: entry.theme,
        scene: entry.scene,
        steps: stepsArr,
        key: entry.key,
        message: entry.message,
        formatted,
      });
      if (entry.severity === 'error') errors.push(formatted);
      else warnings.push(formatted);
    }

    return { errors, warnings, details };
  }
}

/**
 * Bundle src/audit/dom-checks.mjs into a self-contained browser IIFE string and cache in memory.
 */
export function getAuditProbeScript({ forceRebuild = false } = {}) {
  if (!cachedProbeScript || forceRebuild) {
    cachedProbeScript = bundleEsm(DOM_CHECKS_ENTRY, {
      banner: '/*! dg-audit Shadow DOM probe */',
      iife: true,
    });
  }
  return cachedProbeScript;
}

/**
 * Audit rendered Shadow DOM across all themes, scenes, and steps, and optionally capture screenshots + bare redraw.
 */
export async function auditAndShot(diagramObj, htmlPath, {
  themes,
  shotsDir,
  svgOutDir = null,
  svgSteps = false,
  svgBg = 'solid',
  redrawOut,
  size = [1280, 1000],
  takeShots = true,
  browser,
} = {}) {
  const requestedThemes = Array.isArray(themes) ? themes.filter(Boolean) : [];
  const themeList = requestedThemes.length ? requestedThemes : listThemes();
  const primarySvgTheme = themeList.includes('paper') ? 'paper' : themeList[0];
  const [W, H] = Array.isArray(size) && size.length === 2 ? size : [1280, 1000];
  const ownBrowser = !browser;
  const br = browser || await openBrowser({ width: W, height: H });

  if (takeShots && shotsDir) {
    fs.mkdirSync(shotsDir, { recursive: true });
  }
  if (svgOutDir) {
    fs.mkdirSync(svgOutDir, { recursive: true });
    if (svgSteps) {
      fs.mkdirSync(path.join(svgOutDir, 'svg'), { recursive: true });
    }
  }
  if (redrawOut) {
    fs.mkdirSync(path.dirname(path.resolve(redrawOut)), { recursive: true });
  }

  const aggregator = new FindingAggregator();
  const shots = [];
  const svgs = [];
  let totalStepsVisited = 0;

  try {
    br.clearErrors();
    const fileUrl = pathToFileURL(path.resolve(htmlPath)).href
      + `#still=1&theme=${encodeURIComponent(themeList[0])}`;
    await br.goto(fileUrl);

    // Wait briefly for custom element upgrade (never hang forever if player script threw a syntax/load error).
    const meta = await br.evalJs(`(async () => {
      if (window.customElements && customElements.whenDefined && !customElements.get('dg-player')) {
        await Promise.race([
          customElements.whenDefined('dg-player'),
          new Promise(r => setTimeout(r, 1500)),
        ]);
      }
      if (!document.getElementById('__dg-audit-still')) {
        const st = document.createElement('style');
        st.id = '__dg-audit-still';
        st.textContent = 'html,body,body *{transition:none!important;animation:none!important;}';
        (document.head || document.documentElement).appendChild(st);
      }
      if (document.body && document.body.classList) document.body.classList.add('dg-still');
      const p = document.querySelector('dg-player');
      if (p && !p.hasAttribute('still')) p.setAttribute('still', '');
      if (document.fonts && document.fonts.ready) await document.fonts.ready;
      if (typeof requestAnimationFrame === 'function') {
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      }
      const scenes = p && p.data && Array.isArray(p.data.scenes)
        ? p.data.scenes.map((sc, i) => ({ id: sc.id || String(i), count: (sc.steps || []).length }))
        : null;
      return { hasPlayer: !!p, defined: !!(window.customElements && customElements.get('dg-player')), scenes };
    })()`);

    const loadErrors = br.getErrors();
    const scenes = (diagramObj && Array.isArray(diagramObj.scenes) && diagramObj.scenes.length)
      ? diagramObj.scenes.map((sc, i) => ({ id: sc.id || String(i), count: (sc.steps || []).length }))
      : (meta?.scenes || [{ id: 'main', count: 1 }]);

    if (loadErrors.length) {
      for (const e of loadErrors) {
        aggregator.record('error', themeList[0], scenes[0]?.id || 'load', 1, 'js-load|' + e, `runtime error on load: ${e}`);
      }
    }

    // Inject the bundled Shadow DOM audit probe ONCE for this page session.
    await br.evalJs(getAuditProbeScript());
    const probeReady = await br.evalJs(`typeof window.__dgAudit?.auditStep === 'function'`);
    if (!probeReady) {
      throw new Error('Audit probe injection failed: window.__dgAudit.auditStep is not a function');
    }

    for (const th of themeList) {
      // Switch theme live without reloading the page; enforce dg-still, flush styles, and wait 2 rAFs before capture.
      await br.evalJs(`(async () => {
        if (document.body) {
          const cls = String(document.body.className || '')
            .replace(/\\bdg-theme-\\S+/g, '')
            .replace(/\\bdg-still\\b/g, '')
            .trim();
          document.body.className = (cls ? cls + ' ' : '') + 'dg-still ' + ${JSON.stringify('dg-theme-' + th)};
          if (document.body.classList) document.body.classList.add('dg-still');
          if (typeof getComputedStyle === 'function') void getComputedStyle(document.body).backgroundColor;
        }
        const sel = document.getElementById('dg-theme');
        if (sel) sel.value = ${JSON.stringify(th)};
        if (typeof requestAnimationFrame === 'function') {
          await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        }
      })()`);

      for (let si = 0; si < scenes.length; si++) {
        const sc = scenes[si];
        const stepCount = Math.max(1, sc.count);
        for (let stepIdx = 0; stepIdx < stepCount; stepIdx++) {
          totalStepsVisited++;
          br.clearErrors();

          const res = await br.evalJs(`window.__dgAudit.auditStep(${si}, ${stepIdx})`);
          const stepNum = stepIdx + 1;

          for (const f of (res?.findings || [])) {
            aggregator.record(f.severity, th, sc.id, stepNum, f.key, f.message, f.metric || 0);
          }

          const stepJsErrs = br.getErrors();
          for (const e of stepJsErrs) {
            aggregator.record('error', th, sc.id, stepNum, 'js-err|' + e, `runtime error: ${e}`);
          }

          if (svgOutDir && ((si === 0 && stepIdx === 0) || svgSteps)) {
            const bgOpt = svgBg === 'transparent' ? 'transparent' : 'solid';
            if (si === 0 && stepIdx === 0) {
              const rawTopSvg = await br.evalJs(
                `window.__dgAudit.exportCleanSvg(${JSON.stringify({ bg: bgOpt, useFullViewBox: true })})`
              );
              if (typeof rawTopSvg === 'string' && rawTopSvg.trim()) {
                const cleanTopSvg = optimizeExportedSvg(rawTopSvg);
                const topSvgName = th === primarySvgTheme ? 'diagram.svg' : `diagram.${th}.svg`;
                const topSvgPath = path.join(svgOutDir, topSvgName);
                fs.writeFileSync(topSvgPath, cleanTopSvg, 'utf8');
                svgs.push(topSvgPath);
              }
            }
            if (svgSteps) {
              const rawStepSvg = await br.evalJs(
                `window.__dgAudit.exportCleanSvg(${JSON.stringify({ bg: bgOpt, useFullViewBox: false })})`
              );
              if (typeof rawStepSvg === 'string' && rawStepSvg.trim()) {
                const cleanStepSvg = optimizeExportedSvg(rawStepSvg);
                const stepSvgName = `${th}-${sc.id}-${String(stepNum).padStart(2, '0')}.svg`;
                const stepSvgPath = path.join(svgOutDir, 'svg', stepSvgName);
                fs.writeFileSync(stepSvgPath, cleanStepSvg, 'utf8');
                svgs.push(stepSvgPath);
              }
            }
          }

          if (takeShots && shotsDir) {
            const shotName = `${th}-${sc.id}-${String(stepNum).padStart(2, '0')}.png`;
            const shotPath = path.join(shotsDir, shotName);
            const pageH = await br.evalJs(`window.__dgAudit.measurePageHeight()`);
            const buf = (pageH && pageH > H)
              ? await br.screenshot({
                  clip: { x: 0, y: 0, width: W, height: Math.min(pageH, 1600), scale: 1 },
                  captureBeyondViewport: true,
                })
              : await br.screenshot();
            fs.writeFileSync(shotPath, buf);
            shots.push(shotPath);
          }
        }
      }
    }

    // Optional crisp bare-diagram PNG for side-by-side comparison with original figure.
    // Mutates page chrome in-place, so runs strictly as the final step after all audits complete.
    let redrawWritten = null;
    if (redrawOut) {
      const dims = await br.evalJs(`window.__dgAudit.prepareBareRedraw()`);

      if (dims && dims.targetW > 0 && dims.targetH > 0) {
        await br.setViewport(dims.targetW, dims.targetH);
        await br.evalJs(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))`);
        const rect = await br.evalJs(`window.__dgAudit.measureBareRedrawRect()`);
        const buf = await br.screenshot({
          clip: rect && rect.width > 0 && rect.height > 0
            ? { x: Math.max(0, rect.x), y: Math.max(0, rect.y), width: dims.targetW, height: dims.targetH, scale: 1 }
            : { x: 0, y: 0, width: dims.targetW, height: dims.targetH, scale: 1 },
        });
        fs.writeFileSync(redrawOut, buf);
        redrawWritten = path.resolve(redrawOut);
      }
    }

    const { errors, warnings, details } = aggregator.finalize({ multiScene: scenes.length > 1 });

    return {
      errors,
      warnings,
      details,
      shots,
      svgs,
      redraw: redrawWritten,
      stats: {
        themes: themeList,
        scenes: scenes.length,
        totalSteps: totalStepsVisited,
        totalShots: shots.length,
      },
    };
  } finally {
    if (ownBrowser) {
      await br.close();
    }
  }
}

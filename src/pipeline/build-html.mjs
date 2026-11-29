// Offline self-contained HTML assembly pipeline for DiaMotion.
// Pure template rendering (renderOfflineHtml) + filesystem-backed buildHtml orchestration.
import fs from 'node:fs';
import path from 'node:path';
import { escHtml, toStaticPreviewDiagram } from '../core/model.mjs';
import {
  loadDiagram,
  listThemes,
  readAllThemesCss,
  inlineOriginalImage,
  readPlayerBundle,
} from '../adapters/fs-loader.mjs';
import { layoutDiagram } from '../layout/index.mjs';

/**
 * Escape sequences that can break out of an inline HTML <script> block.
 */
export function safeScript(s) {
  return String(s == null ? '' : s)
    .replace(/<\/script/gi, '<\\/script')
    .replace(/<!--/g, '<\\!--');
}

/**
 * Pure offline HTML template renderer (zero filesystem I/O).
 */
export function renderOfflineHtml({
  diagram,
  themes,
  themesCss = '',
  playerScript = '',
  theme,
  switcher = true,
  chrome,
} = {}) {
  const d = diagram && typeof diagram === 'object' ? diagram : {};
  const themeList = Array.isArray(themes) && themes.length ? themes : ['paper'];
  const th = theme && themeList.includes(theme)
    ? theme
    : (themeList.includes('paper') ? 'paper' : themeList[0]);
  const css = String(themesCss ?? '');
  const player = String(playerScript ?? '');
  const chromeAttr = chrome ? ` chrome="${escHtml(chrome)}"` : '';
  const bar = switcher
    ? `<div class="bar"><label>主题 <select id="dg-theme">${themeList
        .map(t => `<option value="${escHtml(t)}"${t === th ? ' selected' : ''}>${escHtml(t)}</option>`)
        .join('')}</select></label></div>`
    : '';

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escHtml(d.title || d.id || 'diagram')}</title>
<style>
${css}
html,body{margin:0}
body{background:var(--dg-page,#f3f4f6);min-height:100vh;padding:20px;box-sizing:border-box;font-family:system-ui,sans-serif;transition:background .3s}
body.dg-still,body.dg-still *{transition:none !important;animation:none !important}
.page{max-width:1120px;margin:0 auto}
.bar{display:flex;justify-content:flex-end;margin-bottom:8px;font-size:12px;color:var(--dg-ink-2,#666)}
.bar select{font:inherit;margin-left:4px}
</style>
</head>
<body class="dg-theme-${escHtml(th)}">
<div class="page">
${bar}
<dg-player${chromeAttr} keyboard="global"><script type="application/json">${safeScript(JSON.stringify(d))}</script></dg-player>
</div>
<script>
(function(){
  var h=new URLSearchParams(location.hash.slice(1)), p=document.querySelector('dg-player'), sel=document.getElementById('dg-theme');
  if(h.get('scene')) p.setAttribute('scene', h.get('scene'));
  if(h.get('step')) p.setAttribute('step', h.get('step'));
  if(h.get('chrome')) p.setAttribute('chrome', h.get('chrome'));
  if(h.get('still')){ p.setAttribute('still', ''); document.body.classList.add('dg-still'); }
  function setTheme(n){ document.body.className=document.body.className.replace(/\\bdg-theme-\\S+/g,'').trim()+' dg-theme-'+n; if(sel) sel.value=n; }
  if(h.get('theme')) setTheme(h.get('theme'));
  if(sel) sel.addEventListener('change', function(){ setTheme(sel.value); sel.blur(); });
})();
</script>
<script>
${safeScript(player)}
</script>
</body>
</html>
`;
}

/**
 * Load (or accept pre-resolved) diagram, inline relative original image,
 * embed all themes + player bundle, and emit a self-contained offline HTML string.
 */
export async function buildHtml(file, { theme, switcher = true, resolved, resolvedOut, staticOnly = false } = {}) {
  const baseObj = resolved
    ? structuredClone(resolved)
    : await layoutDiagram(loadDiagram(file));

  if (resolvedOut) {
    fs.mkdirSync(path.dirname(path.resolve(resolvedOut)), { recursive: true });
    fs.writeFileSync(resolvedOut, JSON.stringify(baseObj, null, 2));
  }

  const isStaticView = Boolean(staticOnly || !Array.isArray(baseObj.scenes) || !baseObj.scenes.length);
  const d = isStaticView ? toStaticPreviewDiagram(baseObj, { force: Boolean(staticOnly) }) : structuredClone(baseObj);
  if (d.original) {
    const inlined = inlineOriginalImage(file, d.original);
    if (inlined.found) {
      d.original = inlined.dataUri;
    } else {
      console.warn(`  ! original image not found: ${inlined.path}`);
      delete d.original;
    }
  }
  delete d.sourceText;

  const themes = listThemes();
  const themesCss = readAllThemesCss(themes);
  const playerScript = readPlayerBundle();

  return renderOfflineHtml({
    diagram: d,
    themes,
    themesCss,
    playerScript,
    theme,
    switcher,
    chrome: isStaticView ? 'static' : undefined,
  });
}

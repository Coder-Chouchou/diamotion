// Centralized filesystem I/O adapter for DiaMotion tools.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { composeDiagram } from '../core/model.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const IMAGE_MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.gif': 'image/gif',
};

const MAX_BASE_DEPTH = 4;

export function loadRawDiagram(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function rebaseRelativeRef(ref, fromDir, toDir) {
  if (typeof ref !== 'string' || !ref.trim()) return ref;
  if (/^data:|^https?:/.test(ref) || path.isAbsolute(ref)) return ref;
  const resolved = path.resolve(fromDir, ref);
  const rel = path.relative(toDir, resolved).replace(/\\/g, '/');
  return rel || path.basename(resolved);
}

function loadDiagramWithBase(file, visited, depth) {
  const absFile = path.resolve(file);
  const raw = loadRawDiagram(absFile);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || typeof raw.base !== 'string' || !raw.base.trim()) {
    return raw;
  }
  if (depth >= MAX_BASE_DEPTH) {
    throw new Error(`base diagram chain exceeded max depth (${MAX_BASE_DEPTH}): ${absFile}`);
  }
  const basePath = path.resolve(path.dirname(absFile), raw.base);
  if (visited.has(basePath)) {
    throw new Error(`circular base diagram reference detected: ${basePath}`);
  }
  if (!fs.existsSync(basePath)) {
    throw new Error(`base diagram not found: ${basePath}`);
  }
  const nextVisited = new Set(visited);
  nextVisited.add(basePath);
  const baseObj = loadDiagramWithBase(basePath, nextVisited, depth + 1);
  if (!baseObj || typeof baseObj !== 'object' || Array.isArray(baseObj)) {
    throw new Error(`base diagram is not an object: ${basePath}`);
  }
  const baseDir = path.dirname(basePath);
  const curDir = path.dirname(absFile);
  const rebasedBase = { ...baseObj };
  if (rebasedBase.original != null && raw.original == null) {
    rebasedBase.original = rebaseRelativeRef(rebasedBase.original, baseDir, curDir);
  }
  if (rebasedBase.sourceText != null && raw.sourceText == null) {
    rebasedBase.sourceText = rebaseRelativeRef(rebasedBase.sourceText, baseDir, curDir);
  }
  return composeDiagram(rebasedBase, raw);
}

export function loadDiagram(file) {
  const absFile = path.resolve(file);
  return loadDiagramWithBase(absFile, new Set([absFile]), 0);
}

/**
 * Resolve optional source text for quote verification.
 * Returns { path, text, missing }.
 */
export function resolveSourceText(file, sourceFile, diagram) {
  const src = sourceFile || (diagram && diagram.sourceText ? path.resolve(path.dirname(file), diagram.sourceText) : null);
  if (!src) return { path: null, text: null, missing: false };
  if (!fs.existsSync(src)) return { path: src, text: null, missing: true };
  return { path: src, text: fs.readFileSync(src, 'utf8'), missing: false };
}

export function listThemes() {
  const dir = path.join(ROOT, 'themes');
  if (!fs.existsSync(dir)) return ['paper'];
  const found = fs.readdirSync(dir)
    .filter(f => f.endsWith('.css'))
    .map(f => f.slice(0, -4))
    .sort();
  return found.length ? found : ['paper'];
}

export function readThemeCss(name) {
  return fs.readFileSync(path.join(ROOT, 'themes', `${name}.css`), 'utf8');
}

export function readAllThemesCss(themes = listThemes()) {
  return themes.map(t => `/* ${t} */\n` + readThemeCss(t)).join('\n');
}

/**
 * Inline a local original figure reference into a base64 data URI.
 * Pass-through for existing data: or http(s): URLs.
 * Returns { dataUri, path, found }.
 */
export function inlineOriginalImage(file, originalRef) {
  if (!originalRef) return { dataUri: null, path: null, found: false };
  if (/^data:|^https?:/.test(originalRef)) {
    return { dataUri: originalRef, path: null, found: true };
  }
  const p = path.resolve(path.dirname(file), originalRef);
  if (!fs.existsSync(p)) {
    return { dataUri: null, path: p, found: false };
  }
  const mime = IMAGE_MIME[path.extname(p).toLowerCase()] || 'application/octet-stream';
  const dataUri = `data:${mime};base64,${fs.readFileSync(p).toString('base64')}`;
  return { dataUri, path: p, found: true };
}

export function readPlayerBundle() {
  return fs.readFileSync(path.join(ROOT, 'player', 'dg-player.js'), 'utf8');
}

// Pluggable layout engine registry and entry point.
// Built-ins ('faithful', 'manual', 'elk', 'grid', 'sequence', 'graphviz') are registered by default;
// ONLY 'elk' loads elkjs lazily on demand, and ONLY 'graphviz' loads @viz-js/viz lazily on demand.
import { getLayoutMode, needsLayout } from '../core/model.mjs';
import { hasSubdiagramGroups, layoutWithSubdiagrams } from './subdiagram.mjs';
import { layoutFaithful } from './engines/faithful.mjs';
import { layoutManual } from './engines/manual.mjs';
import { layoutElk } from './engines/elk.mjs';
import { layoutGrid } from './engines/grid.mjs';
import { layoutSequence } from './engines/sequence.mjs';
import { layoutGraphviz } from './engines/graphviz.mjs';

export { getLayoutMode, needsLayout };

const engines = new Map();

export function registerLayoutEngine(name, fn) {
  if (typeof name !== 'string' || !name.trim()) {
    throw new Error('registerLayoutEngine: name must be a non-empty string');
  }
  if (typeof fn !== 'function') {
    throw new Error(`registerLayoutEngine("${name}"): engine must be a function`);
  }
  engines.set(name, fn);
}

export function getLayoutEngine(name) {
  return engines.get(name) || null;
}

export function listLayoutEngines() {
  return [...engines.keys()];
}

registerLayoutEngine('faithful', layoutFaithful);
registerLayoutEngine('manual', layoutManual);
registerLayoutEngine('elk', layoutElk);
registerLayoutEngine('grid', layoutGrid);
registerLayoutEngine('sequence', layoutSequence);
registerLayoutEngine('graphviz', layoutGraphviz);

function resolveEngineName(d) {
  if (typeof d.layout === 'string') return d.layout;
  if (typeof d.layout === 'object' && d.layout !== null && typeof d.layout.engine === 'string') {
    return d.layout.engine;
  }
  return getLayoutMode(d);
}

async function runSingleEngine(out, ctx = {}) {
  const engineName = resolveEngineName(out);
  const engine = engines.get(engineName);
  if (!engine) {
    throw new Error(
      `layoutDiagram: unknown layout engine "${engineName}" (registered: ${listLayoutEngines().join(', ')})`
    );
  }
  const layoutCtx = {
    engineName,
    config: typeof out.layout === 'object' && out.layout !== null ? out.layout : {},
    ...ctx,
  };
  return await engine(out, layoutCtx);
}

/**
 * Deep-clones `d` and dispatches to the resolved layout engine ('faithful', 'manual', 'elk',
 * or any custom engine registered via `registerLayoutEngine`).
 * Supports recursive nested `group.layout` sub-diagrams.
 * Returns a resolved diagram object directly consumable by dg-player.js.
 */
export async function layoutDiagram(d, ctx = {}) {
  if (!d || typeof d !== 'object') {
    throw new Error('layoutDiagram: input must be an object');
  }
  const out = structuredClone(d);
  if (hasSubdiagramGroups(out)) {
    return await layoutWithSubdiagrams(out, ctx, runSingleEngine);
  }
  return await runSingleEngine(out, ctx);
}

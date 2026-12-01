// Manual-mode layout engine (`layout: false | "manual"` or fully manual coordinates).
// Lossless passthrough with optional `contains` group wrapping, `attach` label resolution,
// and fallback `canvas: { w, h }` computation when omitted.
// ZERO node:* imports, ZERO elkjs, ZERO DOM globals.
import { isFinNum } from '../../core/model.mjs';
import {
  alignFixedWaveBands,
  resolveGroupBoxes,
  resolveWaveTimingLinks,
  collectFixedObstacles,
  placeAttachedLabels,
  computeDiagramBounds,
} from '../shared.mjs';

export function layoutManual(out, _ctx = {}) {
  if (!Array.isArray(out.elements)) return out;

  const byId = new Map();
  for (const e of out.elements) {
    if (e && e.id) byId.set(e.id, e);
  }

  const baseFontSize =
    isFinNum(out.fontSize) && out.fontSize > 0
      ? out.fontSize
      : out.canvas && isFinNum(out.canvas.w) && out.canvas.w > 0
        ? Math.round(out.canvas.w / 68)
        : 16;

  alignFixedWaveBands(out.elements, baseFontSize);

  // Recursively resolve any group that has `contains` and lacks full numeric x/y/w/h
  resolveGroupBoxes(out.elements, byId, {
    defaultPad: 24,
    baseFontSize,
    defaultLabelPos: 'bottom-left',
    assignLabelPos: false,
  });

  resolveWaveTimingLinks(out, byId, baseFontSize);

  const manualObs = collectFixedObstacles(out.elements, baseFontSize, { includeLabels: true });
  placeAttachedLabels(out, byId, baseFontSize, manualObs);

  if (!out.canvas || !(out.canvas.w > 0) || !(out.canvas.h > 0)) {
    const bounds = computeDiagramBounds(out.elements, baseFontSize, {
      scenes: out.scenes,
      includeGroupLabels: false,
      sampleCurves: true,
      includeLinkStrokePad: false,
      expandLinkLabelBox: false,
      includePointsFallback: true,
    });
    const margin = 24;
    if (!bounds.empty) {
      out.canvas = {
        ...(out.canvas || {}),
        w: Math.max(100, Math.ceil(bounds.maxX + margin)),
        h: Math.max(100, Math.ceil(bounds.maxY + margin)),
      };
    } else {
      out.canvas = { w: 800, h: 600 };
    }
  }

  return out;
}

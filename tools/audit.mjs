// Backward-compatible shim for post-render Shadow DOM layout audit + CDP screenshots.
// Implementation lives in src/audit/index.mjs and src/audit/dom-checks.mjs.
export {
  auditAndShot,
  formatStepRanges,
  FindingAggregator,
  getAuditProbeScript,
} from '../src/audit/index.mjs';

// Backward-compatible named re-exports of shared orthogonal routing, edge-label repair,
// and ELK route-snapping helpers. Engines should import directly from `../ortho-router.mjs`,
// `../edge-labels.mjs`, and `../elk-helpers.mjs`.
export {
  findBrokenElkLinks,
  snapRouteEndpointsToShapes,
} from '../elk-helpers.mjs';
export {
  portPointAtCoord,
  pushRouteToPlacedWires,
  routeOrthogonalCorridorFallback,
  routeUnconstrainedLinks,
  simplifyOrthogonalDoglegs,
  trySharedSightlineStraight,
  usableFaceSpan,
} from '../ortho-router.mjs';
export { repairAndPlaceEdgeLabels } from '../edge-labels.mjs';

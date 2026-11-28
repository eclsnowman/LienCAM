// WO-3268: words for a sweep path that runs through a spline or an
// elliptical arc - the curve names in the Sweep dialog's chain list, and the
// two prompts that no longer say only "line or arc".
const sweepPathCurves = {
  curveSpline: 'spline {{id}}',
  curveEllipticalArc: 'elliptical arc {{id}}',
  choosePath: 'Choose an open curve chain',
  noChains: 'No sketch before this sweep has an open curve chain to follow.',
} as const

export default sweepPathCurves

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'sweep-path.wo3268': typeof sweepPathCurves
  }
}

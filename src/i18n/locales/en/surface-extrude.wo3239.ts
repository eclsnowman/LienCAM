// WO-3239: words for extruding an open chain or a closed boundary as an exact
// uncapped surface in the Extrude dialog, and the builder's refusals.
const surfaceExtrude = {
  output: 'Output',
  outputSolid: 'Solid',
  outputSurface: 'Surface (no caps)',
  surfaceSource: 'Surface from',
  surfaceSourceRegions: 'Closed sketch boundaries',
  surfaceSummary: 'An uncapped surface: each chosen curve becomes one face, with no floor or lid and no volume.',
  surfaceNewBodyOnly: 'A surface is always a new body: Add, Remove and Intersect are solid Booleans, and a sheet has no volume to combine.',
  orSurface: 'Or choose Surface output to extrude the chain as an uncapped sheet.',
  unknownOutput: 'Unknown extrude output "{{output}}" - use solid or surface.',
  newBodyOnly: 'A surface extrude makes a new body only; {{mode}} is a solid Boolean and a sheet has no volume to combine.',
  notThin: 'A surface has no wall thickness - turn Thin off, or choose Solid output.',
} as const

export default surfaceExtrude

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'surface-extrude.wo3239': typeof surfaceExtrude
  }
}

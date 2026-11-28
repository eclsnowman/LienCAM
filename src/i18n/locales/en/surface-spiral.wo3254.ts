// WO-3254: Parallel Finish's Path choice. "Surface spiral" runs the same finish
// as one continuous inward run instead of straight passes; these lines name
// the choice, say what its stepover means, and fill the Edge overrun blank.
const surfaceSpiral = {
  path: 'Path',
  parallel: 'Parallel',
  spiral: 'Surface spiral',
  pathTooltip: 'Parallel cuts straight passes at the pass angle. Surface spiral cuts one continuous run from the edge of the region to its centre.',
  stepoverTooltip: 'Spacing between neighbouring laps of the spiral, seen from above.',
  overrunNone: 'none',
  overrunTooltip: 'How far past the outline the tool centre travels. Blank keeps a surface spiral on the outline.',
} as const

export default surfaceSpiral

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'surface-spiral.wo3254': typeof surfaceSpiral
  }
}

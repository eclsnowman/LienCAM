// M3 (A2): words of the right-click entries for table gear and hold-downs.
const ui2Workholding = {
  mateToTable: 'Mate to table',
  turn: 'Turn',
  turn90: 'Turn 90°',
  lock: 'Lock',
  unlock: 'Unlock',
  offInSetup: 'Turn off in this setup',
  onInSetup: 'Use in this setup',
  slideAlongEdge: 'Slide along edge',
  moveToAnotherEdge: 'Move to another edge',
  patternAroundStock: 'Pattern around stock',
  // console line when a part seated in a vise refuses a move (owner 11-14: never silent)
  heldBy: 'Held by {{name}} - move the vise instead',
} as const

export default ui2Workholding

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'ui2-workholding.m3a2': typeof ui2Workholding
  }
}

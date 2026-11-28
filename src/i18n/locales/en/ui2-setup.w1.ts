// W1 (workflow plan): words for parts-first or setup-first, and New bed's machine.
const ui2SetupW1 = {
  setupNamed: 'Setup {{letter}}',
  importPastBedEdge: 'No room left on the bed: the part is placed past its edge. Move it, or nest the parts.',
  importPastStockEdge: 'No room in {{stock}}: {{parts}} placed outside it.',
  newSetupFromPart: 'New setup from this part',
  newSetupFromPicked: 'New setup from picked parts',
  addPart: 'Add part',
  addPartFromFile: 'From file…',
  newBedOn: 'New bed on…',
} as const

export default ui2SetupW1

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'ui2-setup.w1': typeof ui2SetupW1
  }
}

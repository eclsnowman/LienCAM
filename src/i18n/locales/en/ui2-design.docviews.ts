// Design tree (11-01): words of the Document settings and Named views groups of the Design tree.
const ui2DesignDocViews = {
  sectionDocument: 'Document',
  documentTip: 'Units, tolerance and defaults',
  units: 'Units',
  unitsHelp: 'Applies to every project. Models are stored in mm.',
  grid: 'Grid',
  meshTolerance: 'Mesh tolerance',
  meshToleranceHelp: 'How finely exported meshes follow curves',
  material: 'Material',
  materialHelp: 'Mass properties start with it',
  sectionViews: 'Named views',
  noViews: 'No saved views',
  saveView: 'Save view',
  viewName: 'View {{n}}',
  goToView: 'Go to {{name}}',
  renameView: 'Rename {{name}}',
  deleteView: 'Delete {{name}}',
  viewNameField: 'View name',
} as const

export default ui2DesignDocViews

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'ui2-design.docviews': typeof ui2DesignDocViews
  }
}

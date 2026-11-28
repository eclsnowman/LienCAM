const selectionSummary = {
  part: 'Part', folder: 'Folder', operationFolder: 'Operation folder', sketch: 'Sketch', workholding: 'Workholding', stock: 'Stock',
  contents: 'Contents', name: 'Name', parts: 'Parts', bodies: 'Bodies', loops: 'Loops', layers: 'Layers',
  size: 'Size', setups: 'Setups', stocks: 'Stocks', none: 'None', noSize: 'No geometry',
  operations: 'Operations', enabled: 'Enabled', setup: 'Setup',
} as const

export default selectionSummary

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'ui2-selection-summary': typeof selectionSummary
  }
}

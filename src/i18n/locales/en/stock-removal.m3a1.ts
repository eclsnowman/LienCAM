// M3 (A1): the console line when removing a fixed stock moves its parts to another stock.
const stockRemoval = {
  partsMoved: 'Removed {{stock}}: {{parts}} moved to {{target}}. Undo puts them back.',
  partsWithoutStock: 'Removed {{stock}}: {{parts}} now have no stock. Undo puts them back.',
}

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'stock-removal.m3a1': typeof stockRemoval
  }
}

export default stockRemoval

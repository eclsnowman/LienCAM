// One sketch environment (11-02): the words of a sketch's Layers list in the part editor.
const ui2DesignLayers = {
  sectionLayers: "Layers",
  noLayers: "This sketch has no layers",
  newLayer: "New layer",
  newLayerName: "Layer {{n}}",
  current: "Current layer: new lines go here",
  makeCurrent: "Make current",
  show: "Show {{name}}",
  hide: "Hide {{name}}",
  lock: "Lock {{name}}",
  unlock: "Unlock {{name}}",
  moveCount: "Move {{count}} here",
  moveHint: "{{count}} selected – pick a layer to move them",
  moveToLayer: "Move to layer",
  newLayerEllipsis: "New layer…",
  moveHere: "Move the selection to {{name}}",
  color: "Color",
  look: "Line look",
  weight: "Weight",
  role: "Use",
  cut: "Cut",
  reference: "Reference",
  refTip: "Reference: drawn, never cut",
  solid: "Solid",
  dashed: "Dashed",
  dotted: "Dotted",
  center: "Center",
  thin: "Thin",
  medium: "Medium",
  heavy: "Heavy",
  rename: "Name",
  deleteLayer: "Delete layer",
  deleteTip: "Delete {{name}}",
  deleteTitle: "Delete {{name}}?",
  deleteBody: "Its {{count}} items move to {{to}}.",
  deleteMove: "Move and delete",
  cancel: "Cancel",
  onlyLayer: "A sketch keeps at least one layer",
} as const

export default ui2DesignLayers

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'ui2-design.layers': typeof ui2DesignLayers
  }
}

// P11-1: what the operator reads when a file or a value LienCAM cannot use
// reaches an importer, a post-processor or an operation. One plain sentence
// each, naming what is wrong; never a raw program error.
const hostileInput = {
  // STL (the viewport's reader never refuses on its own)
  stlEmpty: 'the file is empty',
  stlTooShort: 'the file is too short to be an STL file ({{bytes}} bytes)',
  stlNoTriangles: 'the file holds no triangles',
  stlCutShort: 'the file says it holds {{count}} triangles but ends after {{bytes}} bytes, so it is cut short or is not an STL file',
  stlBadCorner: 'triangle {{number}} has a corner that is not a number',
  stlTextBadCorner: 'corner {{number}} of the text STL is not a number',
  stlTextBadFacet: 'facet {{number}} of the text STL has {{corners}} corners; a facet needs exactly 3',
  stlTextNoTriangles: 'the file holds no triangles LienCAM can read',
  // tool library, fonts
  toolFileUnreadable: 'the file is not a tool library LienCAM can read (it is damaged, cut short or not a tool file)',
  fontFileUnreadable: '"{{name}}" is not a font LienCAM can read (it is damaged, cut short or not a font file)',
  // DXF / SVG with nothing in it
  drawingEmpty: 'the drawing has no lines, arcs or curves LienCAM can read',
  drawingEmptySkipped: 'the drawing has no lines, arcs or curves LienCAM can read ({{skipped}} not imported)',
  // operations, before Generate runs an engine
  toolDiameterMissing: 'Operation "{{operation}}" cannot be generated: its tool "{{tool}}" has no diameter that is a number. A tool diameter must be a number above zero; set it in the tool library.',
  toolDiameterInvalid: 'Operation "{{operation}}" cannot be generated: its tool "{{tool}}" has diameter {{value}}. A tool diameter must be a number above zero; set it in the tool library.',
  toolDiameterTooLarge: 'Operation "{{operation}}" cannot be generated: its tool "{{tool}}" has diameter {{value}} mm, beyond the {{limit}} mm any machine can travel. Set it in the tool library.',
  operationNotNumber: 'Operation "{{operation}}" cannot be generated: {{field}} is not a number. Type a number for it.',
  operationLengthTooLarge: 'Operation "{{operation}}" cannot be generated: {{field}} is {{value}} mm, beyond the {{limit}} mm any machine can travel. Type a smaller number.',
  operationCountTooLarge: 'Operation "{{operation}}" cannot be generated: {{field}} is {{value}}, more than the {{limit}} it can run. Type a smaller number.',
} as const

export default hostileInput

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'hostile-input.p11-1': typeof hostileInput
  }
}

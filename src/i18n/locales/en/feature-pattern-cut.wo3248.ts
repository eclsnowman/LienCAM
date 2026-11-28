// WO-3248: shared Feature pattern cut labels.
const cutPattern = {
  "railTip": "Repeat the selected Hole or blind Extrude cut in a straight row.",
  "noSeed": "Select a Hole or blind Extrude Remove in the feature tree.",
  "unsupported": "Feature pattern cannot replay {{detail}}. Supported: one planar Hole or one blind Extrude Remove with one explicit target; multi-feature selection, fillets, chamfers and direct edits are not supported. Nothing was changed.",
  "previewReady": "Preview: {{count}} more cuts on {{body}}.",
  "failed": "Pattern member {{member}}: the Extrude cut could not be built ({{detail}}). Nothing was changed."
} as const

export default cutPattern

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'feature-pattern-cut.wo3248': typeof cutPattern
  }
}

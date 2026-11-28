// WO-3249: circular Feature pattern controls and refusals.
const circularPattern = {
  "railTip": "Repeat the selected Hole in a row or around an axis.",
  "distribution": "Distribution",
  "linear": "Linear",
  "circular": "Circular",
  "axisOrigin": "Axis origin",
  "axisDirection": "Axis direction",
  "extent": "Extent",
  "fullCircle": "Full circle",
  "arc": "Arc",
  "angle": "Angle (deg)",
  "semantics": "Count includes the seed. Full circle: the angle sign selects the turn direction. Arc: the angle is the total sweep.",
  "holeOnly": "Circular patterns currently support one planar Hole only. Nothing was changed.",
  "axisUnsupported": "The circular axis must be parallel to the host face normal. Nothing was changed.",
  "invalid": "Use a finite nonzero axis and angle, a count of at least 2, and at least one active member.",
  "limitations": "Two-direction rectangular placement is not yet supported. Ordered multi-feature replay is not yet supported. Axis-datum following is not yet supported."
} as const

export default circularPattern

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'feature-pattern-circular.wo3249': typeof circularPattern
  }
}

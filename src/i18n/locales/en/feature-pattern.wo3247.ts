// WO-3247: words for Model > Create > Feature pattern (a linear row of one
// Hole) and its replay refusals, shared by the Model screen and the
// background replay.
const featurePattern = {
  railLabel: 'Pattern',
  railTip: 'Repeat the selected Hole in a straight row on its body.',
  railNeedsHole: 'Pattern repeats a Hole. Select a Hole under Steps, then press Pattern.',
  title: 'Feature pattern',
  editTitle: 'Edit feature pattern',
  seed: 'Feature',
  target: 'Body',
  direction: 'Direction',
  spacing: 'Spacing',
  count: 'Count',
  members: 'Members',
  seedSlot: 'Seed (member 0)',
  memberSlot: 'Member {{slot}}',
  memberSlotAt: 'Member {{slot}} at {{x}}, {{y}}, {{z}}',
  suppress: 'Suppress',
  noSeed: 'Select a Hole in the feature tree first.',
  noTarget: 'No live body contains {{seed}}.',
  previewBuilding: 'Building the preview...',
  previewReady: 'Preview: {{holes}} more holes on {{body}}.',
  defaultName: 'Pattern {{id}}',
  notAPattern: '{{featureId}} is not a feature pattern.',
  problemZeroDirection: 'The direction has no length.',
  problemBadCount: 'Count must be a whole number, 2 or more.',
  problemBadSpacing: 'Spacing must be more than 0 mm.',
  problemNoActiveMember: 'Every member is suppressed, so nothing would be cut.',
  problemOutOfPlane: 'The direction must lie in the face the hole is drilled in.',
  refusedMalformed: 'Pattern {{nodeId}} is missing its seed, body or row and was not rebuilt.',
  refusedZeroDirection: 'Pattern {{nodeId}}: its direction has no length, so nothing was cut.',
  refusedBadCount: 'Pattern {{nodeId}}: its count must be a whole number, 2 or more.',
  refusedBadSpacing: 'Pattern {{nodeId}}: its spacing must be more than 0 mm.',
  refusedBadSuppressedSlots: 'Pattern {{nodeId}}: its suppressed members are not a list of member numbers.',
  refusedNoActiveMember: 'Pattern {{nodeId}}: every member is suppressed, so there is nothing to cut.',
  refusedBadSourceKind: 'Pattern {{nodeId}}: {{seed}} cannot be patterned - a pattern repeats a hole at one point on a flat face ({{detail}}).',
  refusedSuppressedSource: 'Pattern {{nodeId}}: its seed {{seed}} is suppressed.',
  refusedNonDescendantTarget: 'Pattern {{nodeId}}: the body {{target}} does not contain the seed {{seed}}.',
  refusedCycle: 'Pattern {{nodeId}}: its seed or body is built from the pattern itself.',
  refusedTargetNotLive: 'Pattern {{nodeId}}: the body {{target}} is gone or was already used by a later feature.',
  refusedOutOfPlaneDirection: 'Pattern {{nodeId}}, member {{member}}: the direction leaves the face the seed is drilled in.',
  refusedLostSupportFace: 'Pattern {{nodeId}}, member {{member}}: the face the seed is drilled in could not be found on the body.',
  refusedPointOutsideTrim: 'Pattern {{nodeId}}, member {{member}}: its centre is off the face the seed is drilled in.',
  refusedNoNewMaterial: 'Pattern {{nodeId}}, member {{member}}: it would cut no material.',
  refusedKernelFailure: 'Pattern {{nodeId}}, member {{member}}: the hole could not be cut ({{detail}}).',
  refusedCancelled: 'Pattern {{nodeId}} stopped at member {{member}}; nothing was changed.',
} as const

export default featurePattern

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'feature-pattern.wo3247': typeof featurePattern
  }
}

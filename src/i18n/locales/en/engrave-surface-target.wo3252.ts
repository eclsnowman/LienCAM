// WO-3252: Engrave "Follow the surface" can follow one chosen solid. These
// lines name the Target choice in New Operation, Edit and Properties, and the
// one-line reasons a chosen target cannot be followed.
const engraveSurfaceTarget = {
  target: 'Target',
  sceneTop: 'Scene top (current)',
  missingTarget: 'Missing solid ({{id}})',
  targetHint: 'The depth is measured from this solid only. Every other solid is checked so the tool tip never cuts into it.',
  targetMissing: 'Cannot follow the surface: the chosen target "{{id}}" is no longer in the project. Choose another solid or Scene top.',
  targetNotSolid: 'Cannot follow the surface: "{{name}}" is not a solid the engraving can follow. Choose another solid or Scene top.',
  targetUnread: 'Cannot follow the surface: the chosen target "{{name}}" could not be read.',
  checkUnread: '{{names}} could not be read, so the tool was not checked against it.',
  targetBlocked: 'Cannot follow the surface of "{{name}}": at X{{x}} Y{{y}} the tool tip (Z{{z}}) would cut into another solid whose top is at Z{{solidZ}}, so no toolpath was made.',
} as const

export default engraveSurfaceTarget

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'engrave-surface-target.wo3252': typeof engraveSurfaceTarget
  }
}

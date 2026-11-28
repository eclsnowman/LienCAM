const geometryRefusal = {
  extrudeTooLong: 'Extrude is too long; the limit is {{limit}} mm. Use a shorter distance.',
  emptyIntersect: 'The bodies do not overlap; there is nothing to keep. Move them so they overlap.',
  holeCutsNothing: 'The hole cuts nothing. Place its center inside the starting face.',
} as const

export default geometryRefusal

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'geometry-refusal.p11-2': typeof geometryRefusal
  }
}

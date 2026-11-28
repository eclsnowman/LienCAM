// M3-D1: words of Design parts (one kind of part, 2D or 3D).
const ui2Parts = {
  partName: 'Part {{n}}',
}

export default ui2Parts

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'ui2-parts.m3d1': typeof ui2Parts
  }
}

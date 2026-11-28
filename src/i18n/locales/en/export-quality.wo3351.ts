// WO-3351: the Export window's mesh Quality line - the choice, its accessible
// name and the size readout shown before saving.
const exportQuality = {
  quality: 'Quality',
  qualityFor: '{{name}} quality',
  standard: 'Standard',
  fine: 'Fine',
  finest: 'Finest',
  triangles: '{{amount}} triangles',
  sizeUnknown: 'Size unknown',
  measuring: 'Measuring...',
} as const

export default exportQuality

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'export-quality.wo3351': typeof exportQuality
  }
}

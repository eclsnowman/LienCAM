// M3 (B10): words of the right-click entries Move and Show only this.
const ui2BedsB10 = {
  move: 'Move',
  showOnlyThis: 'Show only this',
} as const

export default ui2BedsB10

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'ui2-beds.m3b10': typeof ui2BedsB10
  }
}

// M3-B4: words of the cards' fold rail and resize edge, and of the field help glyphs.
const ui2Panels = {
  openBrowser: 'Open the Browser',
  openProperties: 'Open Properties',
  dockBrowser: 'Expand the Browser',
  dockProperties: 'Expand Properties',
  foldBrowser: 'Collapse the Browser',
  foldProperties: 'Collapse Properties',
  resizeBrowser: 'Browser width',
  resizeProperties: 'Properties width',
  helpFor: 'Help: {{field}}',
  originHelp: 'WCS origin, relative to the model',
} as const

export default ui2Panels

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'ui2-panels.m3b4': typeof ui2Panels
  }
}

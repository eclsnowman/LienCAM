// WO-3373: the command search's groups: recent commands, operations and tools.
const ui2CommandSearch = {
  recent: 'Recent',
  commands: 'Commands',
  operations: 'Operations',
  tools: 'Tools',
  inSetup: 'Operation in {{setup}}',
  toolDiameter: 'Tool · Ø{{diameter}}',
} as const

export default ui2CommandSearch

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'ui2-command-search.wo3373': typeof ui2CommandSearch
  }
}

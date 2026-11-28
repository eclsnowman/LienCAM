// WO-3371: a project open in another tab or window, and the read-only mark beside its name.
const projectOpenGuard = {
  openTwiceTitle: 'Already open',
  openTwiceTab: 'This project is already open in another tab.',
  openAnyway: 'Open anyway',
  cancel: 'Cancel',
  readOnly: 'Read-only',
  readOnlyTip: 'Opened read-only. Save asks before writing over the file.',
  // A-20: opening a project brings its own machine; the console says when that changed the machine
  machineSwitched: 'Machine switched to {{name}}',
} as const

export default projectOpenGuard

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'project-open-guard.wo3371': typeof projectOpenGuard
  }
}

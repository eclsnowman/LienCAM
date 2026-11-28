// WO-3375: English words of the one progress card every long job shows.

const ui2Jobs = {
  card: 'Running jobs',
  cancel: 'Cancel',
  cancelTip: 'Stop and leave the project as it was',
  stopping: 'Stopping…',
  generating: 'Generating {{name}}',
  generatingMany: 'Generating toolpaths',
  generatingCount: '{{done}} of {{total}} done',
  waitingFor: 'Waiting for {{name}}',
  saving: 'Saving {{name}}',
} as const

export default ui2Jobs

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'ui2-jobs.wo3375': typeof ui2Jobs
  }
}

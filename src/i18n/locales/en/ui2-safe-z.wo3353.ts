// WO-3353: the "No safe Z" warning on the Machine and Post cards, and its Set it editor.
const ui2SafeZ = {
  title: 'No safe Z.',
  body: 'Programs start and restart at the work clearance height instead.',
  setIt: 'Set it',
  setItTip: "Set this machine's safe Z",
  field: 'Safe Z (machine)',
  whyGantry: 'Recommended: {{below}} under the top of Z travel, up and out of the way.',
  whyColumn: 'Recommended: Z raised to {{below}} under the top of travel.',
  whyNone: 'No recommendation for this machine. Enter a machine Z height.',
  save: 'Save',
  saveTip: 'Save this safe Z to the machine',
  cancel: 'Cancel',
  cancelTip: 'Close without saving',
  needValue: 'Enter a machine Z height first (not 0).',
}

export default ui2SafeZ

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'ui2-safe-z.wo3353': typeof ui2SafeZ
  }
}

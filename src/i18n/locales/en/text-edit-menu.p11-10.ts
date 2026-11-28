// P11-10: the one right-click menu every text field shares.
const textEditMenu = {
  title: 'Text',
  cut: 'Cut',
  copy: 'Copy',
  paste: 'Paste',
  selectAll: 'Select all',
  nothingSelected: 'Nothing is selected',
  readOnly: 'This field cannot be changed now',
  pasteBlocked: 'The clipboard could not be read. Press Ctrl+V to paste.',
} as const

export default textEditMenu

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'text-edit-menu.p11-10': typeof textEditMenu
  }
}

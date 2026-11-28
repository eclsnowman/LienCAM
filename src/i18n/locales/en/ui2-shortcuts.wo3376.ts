// WO-3376: English words of the New UI's keyboard shortcut page (every command can take a key).

const ui2Shortcuts = {
  hint: 'Every command can take a key. Click a key box, press the keys, then Apply. A key works in its own workspace; Jog, Deadman and Stop keys are set in Control.',
  filter: 'Find a command',
  place_global: 'Everywhere',
  place_setup: 'Setup',
  place_sketch: 'Sketch',
  place_model: 'Design',
  place_toolpath: 'Toolpath',
  place_simulate: 'Simulate',
  place_control: 'Control',
  keyBox: 'Key for {{command}}',
  none: 'None',
  press: 'Press a key',
  apply: 'Apply',
  clear: 'Clear',
  restore: 'Default',
  restoreAll: 'Restore all defaults',
  conflict: '{{key}} is already used by {{command}} here. Choose another key or change that one first.',
  letterOnly: 'This command takes a letter, with or without Shift.',
  shift: 'Spell the character itself instead of Shift with it.',
  changed: 'changed',
  count: '{{n}} commands',
} as const

export default ui2Shortcuts

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'ui2-shortcuts.wo3376': typeof ui2Shortcuts
  }
}

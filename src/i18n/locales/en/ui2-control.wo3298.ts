// WO-3298: words of Control's Run layout in the New UI.
const ui2Control = {
  module: {
    machine: 'Machine',
    position: 'Position',
    offsets: 'Work offsets',
    tool: 'Tool',
    program: 'Program',
    run: 'Run',
    console: 'Console',
    jog: 'Jog',
    overrides: 'Overrides',
    spindle: 'Spindle and coolant',
    macros: 'Macros',
    cycleLog: 'Cycle log',
    simulatedPart: 'Simulated part',
  },
  /** The right column's tab stack: one short word per tab. */
  tab: {
    spindle: 'Spindle',
  },
  loadedSetup: '{{bed}} · {{setup}}',
  loadedSetupTip: 'Loaded program: bed and setup',
  gcodeList: 'G-code list',
  gcodeShort: 'G-code',
  fold: 'Fold to one line',
  open: 'Open',
  offsets: { active: 'Active', all: 'All {{count}}' },
  resize: {
    left: 'Left column width (double-click: default)',
    right: 'Right column width (double-click: default)',
    gcode: 'G-code list width (double-click: default)',
    console: 'Console height (double-click: default)',
  },
  runLocked: 'Locked: always shown',
  more: 'More actions',
}

export default ui2Control

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'ui2-control.wo3298': typeof ui2Control
  }
}

// WO-3298: German, machine-translated and checked against docs/i18n/GLOSSARY.md.
import type { Translation } from '../../index'

const ui2Control: Translation<'ui2-control.wo3298'> = {
  module: {
    machine: 'Maschine',
    position: 'Position',
    offsets: 'Nullpunktverschiebung',
    tool: 'Werkzeug',
    program: 'Programm',
    run: 'Ausführen',
    console: 'Konsole',
    jog: 'Tippbetrieb',
    overrides: 'Overrides',
    spindle: 'Spindel und Kühlmittel',
    macros: 'Makros',
    cycleLog: 'Zyklusprotokoll',
    simulatedPart: 'Simuliertes Teil',
  },
  /** The right column's tab stack: one short word per tab. */
  tab: {
    spindle: 'Spindel',
  },
  loadedSetup: '{{bed}} · {{setup}}',
  loadedSetupTip: 'Geladenes Programm: Bett und Aufspannung',
  gcodeList: 'G-Code-Liste',
  gcodeShort: 'G-Code',
  fold: 'Auf eine Zeile falten',
  open: 'Öffnen',
  offsets: { active: 'Aktiv', all: 'Alle {{count}}' },
  resize: {
    left: 'Breite der linken Spalte (Doppelklick: Standard)',
    right: 'Breite der rechten Spalte (Doppelklick: Standard)',
    gcode: 'Breite der G-Code-Liste (Doppelklick: Standard)',
    console: 'Höhe der Konsole (Doppelklick: Standard)',
  },
  runLocked: 'Gesperrt: immer sichtbar',
  more: 'Weitere Aktionen',
}

export default ui2Control

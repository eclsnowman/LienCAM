// WO-3353: machine-translated, checked against docs/i18n/GLOSSARY.md.
import type { Translation } from '../../index'

const ui2SafeZ: Translation<'ui2-safe-z.wo3353'> = {
  title: 'Kein sicheres Z.',
  body: 'Programme starten und setzen stattdessen auf der Freifahrhöhe des Werkstücks fort.',
  setIt: 'Festlegen',
  setItTip: 'Sicheres Z dieser Maschine festlegen',
  field: 'Sicheres Z (Maschine)',
  whyGantry: 'Empfohlen: {{below}} unter dem oberen Ende des Z-Wegs, oben und aus dem Weg.',
  whyColumn: 'Empfohlen: Z angehoben auf {{below}} unter dem oberen Ende des Wegs.',
  whyNone: 'Keine Empfehlung für diese Maschine. Geben Sie eine Maschinen-Z-Höhe ein.',
  save: 'Speichern',
  saveTip: 'Dieses sichere Z in der Maschine speichern',
  cancel: 'Abbrechen',
  cancelTip: 'Schließen ohne zu speichern',
  needValue: 'Zuerst eine Maschinen-Z-Höhe eingeben (nicht 0).',
}

export default ui2SafeZ

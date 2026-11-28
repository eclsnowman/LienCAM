// WO-3371: German, machine-translated and checked against docs/i18n/GLOSSARY.md.
import type { Translation } from '../../index'

const projectOpenGuard: Translation<'project-open-guard.wo3371'> = {
  openTwiceTitle: 'Bereits geöffnet',
  openTwiceTab: 'Dieses Projekt ist bereits in einem anderen Tab geöffnet.',
  openAnyway: 'Trotzdem öffnen',
  cancel: 'Abbrechen',
  readOnly: 'Schreibgeschützt',
  readOnlyTip: 'Schreibgeschützt geöffnet. Speichern fragt, bevor die Datei überschrieben wird.',
  machineSwitched: 'Maschine gewechselt zu {{name}}',
}

export default projectOpenGuard

// Design redo step 2 (one part on screen): de, machine-translated and checked against docs/i18n/GLOSSARY.md.
import type { Translation } from '../../index'

const ui2DesignPartBar: Translation<'ui2-design.s2'> = {
  switchPart: 'Teil wechseln',
  noPartOpen: 'Zuerst ein Teil öffnen',
  revert: 'Teil zurücksetzen',
  tipRevert: 'Das Teil so zurücksetzen, wie es beim Öffnen war',
  revertTitle: '{{name}} zurücksetzen?',
  revertBody: 'Alles, was seit dem Öffnen geändert wurde, geht verloren.',
  revertNewTitle: 'Das neue Teil {{name}} entfernen?',
  revertNewBody: 'Das Teil wird entfernt.',
  revertedLine: '{{name}}: zurückgesetzt.',
  removedNewLine: '{{name}} entfernt.',
  partSection: 'Teil',
  usedIn: 'Verwendet in',
  none: 'keine',
  tipOpenSetup: 'Zu {{name}} wechseln',
  setupWord: 'Aufspannung',
  configuration: 'Konfiguration',
  nothingToRevert: 'Keine Änderungen zum Zurücksetzen.',
  keepEditing: 'Weiter bearbeiten',
  askTitleSketch: 'Zuerst die Skizze fertigstellen?',
  askTitleTool: 'Zuerst {{tool}} fertigstellen?',
  askBody: 'Fertigstellen behält es; {{cancel}} verwirft es. Dann öffnet sich {{name}}.',
  askFinish: 'Fertigstellen',
  askCancelSketch: 'Skizze abbrechen',
  askCancelTool: '{{tool}} abbrechen',
  theForm: 'Form',
  theRelief: 'Relief',
  goesInto: 'Kommt in {{place}}',
  tipGoesInto: 'Wohin dieses Teil kommt, sobald es etwas enthält. Bis dahin jederzeit änderbar.',
  goesIntoChoice: '{{setup}} · {{stock}}',
  goesIntoNewAuto: '{{setup}} · Neues Auto-Rohteil',
  goesIntoNone: 'Noch keine Aufspannung',
  doesNotFit: '{{name}} ({{size}}) passt nicht in {{stock}} ({{stockSize}}).',
}

export default ui2DesignPartBar

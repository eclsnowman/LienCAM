// Design tree (11-01): de, machine-translated and checked against docs/i18n/GLOSSARY.md.
import type { Translation } from '../../index'

const ui2DesignDocViews: Translation<'ui2-design.docviews'> = {
  sectionDocument: 'Dokument',
  documentTip: 'Einheiten, Toleranz und Vorgaben',
  units: 'Einheiten',
  unitsHelp: 'Gilt für alle Projekte. Modelle werden in mm gespeichert.',
  grid: 'Raster',
  meshTolerance: 'Netztoleranz',
  meshToleranceHelp: 'Wie genau exportierte Netze Kurven folgen',
  material: 'Material',
  materialHelp: 'Masseeigenschaften beginnen damit',
  sectionViews: 'Benannte Ansichten',
  noViews: 'Keine gespeicherten Ansichten',
  saveView: 'Ansicht speichern',
  viewName: 'Ansicht {{n}}',
  goToView: 'Zu {{name}}',
  renameView: '{{name}} umbenennen',
  deleteView: '{{name}} löschen',
  viewNameField: 'Name der Ansicht',
}

export default ui2DesignDocViews

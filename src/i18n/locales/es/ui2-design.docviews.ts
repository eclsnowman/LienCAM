// Design tree (11-01): es, machine-translated and checked against docs/i18n/GLOSSARY.md.
import type { Translation } from '../../index'

const ui2DesignDocViews: Translation<'ui2-design.docviews'> = {
  sectionDocument: 'Documento',
  documentTip: 'Unidades, tolerancia y valores por defecto',
  units: 'Unidades',
  unitsHelp: 'Se aplica a todos los proyectos. Los modelos se guardan en mm.',
  grid: 'Rejilla',
  meshTolerance: 'Tolerancia de malla',
  meshToleranceHelp: 'Con qué precisión las mallas exportadas siguen las curvas',
  material: 'Material',
  materialHelp: 'Las propiedades de masa empiezan con él',
  sectionViews: 'Vistas con nombre',
  noViews: 'No hay vistas guardadas',
  saveView: 'Guardar vista',
  viewName: 'Vista {{n}}',
  goToView: 'Ir a {{name}}',
  renameView: 'Renombrar {{name}}',
  deleteView: 'Eliminar {{name}}',
  viewNameField: 'Nombre de la vista',
}

export default ui2DesignDocViews

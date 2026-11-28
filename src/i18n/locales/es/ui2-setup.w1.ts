// W1: Spanish, machine-translated and checked against docs/i18n/GLOSSARY.md.
import type { Translation } from '../../index'

const ui2SetupW1: Translation<'ui2-setup.w1'> = {
  setupNamed: 'Configuración {{letter}}',
  importPastBedEdge: 'No queda espacio en la mesa: la pieza queda fuera del borde. Muévala o anide las piezas.',
  importPastStockEdge: 'No hay espacio en {{stock}}: {{parts}} queda fuera.',
  newSetupFromPart: 'Nueva configuración con esta pieza',
  newSetupFromPicked: 'Nueva configuración con las piezas elegidas',
  addPart: 'Añadir pieza',
  addPartFromFile: 'Desde archivo…',
  newBedOn: 'Nueva cama en…',
}

export default ui2SetupW1

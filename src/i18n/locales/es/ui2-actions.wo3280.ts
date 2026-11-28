// WO-3280: Spanish words of the New UI kit actions (Prompt bar, View cube, unavailable lock).
import type { Translation } from '../../index'

const ui2Actions: Translation<'ui2-actions.wo3280'> = {
  cancel: 'Cancelar',
  escKey: 'Esc',
  locked: 'Bloqueado',
  viewMenu: 'Vista',
  homeView: "Vista de inicio",
  displayStyles: "Estilos de visualización",
  floorGrid: "Rejilla del suelo",
  floorGridTip: "Mostrar u ocultar la rejilla del suelo",
  setHomeView: "Fijar como vista de inicio",
  faceTip: 'Vista {{view}}',
} as const

export default ui2Actions



// WO-3280: German words of the New UI kit actions (Prompt bar, View cube, unavailable lock).
import type { Translation } from '../../index'

const ui2Actions: Translation<'ui2-actions.wo3280'> = {
  cancel: 'Abbrechen',
  escKey: 'Esc',
  locked: 'Gesperrt',
  viewMenu: 'Ansicht',
  homeView: "Startansicht",
  displayStyles: "Darstellungsstile",
  floorGrid: "Bodenraster",
  floorGridTip: "Bodenraster ein- oder ausblenden",
  setHomeView: "Als Startansicht festlegen",
  faceTip: 'Ansicht {{view}}',
} as const

export default ui2Actions



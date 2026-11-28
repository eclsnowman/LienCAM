// WO-3280: French words of the New UI kit actions (Prompt bar, View cube, unavailable lock).
import type { Translation } from '../../index'

const ui2Actions: Translation<'ui2-actions.wo3280'> = {
  cancel: 'Annuler',
  escKey: 'Échap',
  locked: 'Verrouillé',
  viewMenu: 'Vue',
  homeView: "Vue d'accueil",
  displayStyles: "Styles d'affichage",
  floorGrid: "Grille au sol",
  floorGridTip: "Afficher ou masquer la grille au sol",
  setHomeView: "Définir comme vue d'accueil",
  faceTip: 'Vue {{view}}',
} as const

export default ui2Actions



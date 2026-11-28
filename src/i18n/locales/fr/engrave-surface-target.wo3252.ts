// WO-3252: French, machine-translated and checked against docs/i18n/GLOSSARY-fr.md.
// The screen name Engrave stays in English so the text matches what is on screen.
import type { Translation } from '../../index'

const engraveSurfaceTarget: Translation<'engrave-surface-target.wo3252'> = {
  target: 'Cible',
  sceneTop: 'Dessus de la scène (actuel)',
  missingTarget: 'Solide manquant ({{id}})',
  targetHint: 'La profondeur est mesurée depuis ce solide seulement. Tous les autres solides sont vérifiés pour que la pointe de l\'outil ne les coupe jamais.',
  targetMissing: 'Impossible de suivre la surface : la cible choisie "{{id}}" n\'est plus dans le projet. Choisissez un autre solide ou Dessus de la scène.',
  targetNotSolid: 'Impossible de suivre la surface : "{{name}}" n\'est pas un solide que la gravure peut suivre. Choisissez un autre solide ou Dessus de la scène.',
  targetUnread: 'Impossible de suivre la surface : la cible choisie "{{name}}" n\'a pas pu être lue.',
  checkUnread: '{{names}} n\'a pas pu être lu, donc l\'outil n\'a pas été vérifié par rapport à lui.',
  targetBlocked: 'Impossible de suivre la surface de "{{name}}" : en X{{x}} Y{{y}}, la pointe de l\'outil (Z{{z}}) couperait un autre solide dont le dessus est à Z{{solidZ}} ; aucune trajectoire n\'a été générée.',
}

export default engraveSurfaceTarget

// WO-3249: circular Feature pattern controls and refusals.
const circularPattern = {
  "railTip": "Répéter le perçage sélectionné en ligne ou autour d’un axe.",
  "distribution": "Distribution",
  "linear": "Linéaire",
  "circular": "Circulaire",
  "axisOrigin": "Origine de l’axe",
  "axisDirection": "Direction de l’axe",
  "extent": "Étendue",
  "fullCircle": "Cercle complet",
  "arc": "Arc",
  "angle": "Angle (degrés)",
  "semantics": "Le nombre inclut l’original. Cercle complet : le signe de l’angle indique le sens. Arc : l’angle est le balayage total.",
  "holeOnly": "Les répétitions circulaires acceptent uniquement un perçage plan. Aucune modification.",
  "axisUnsupported": "L’axe circulaire doit être parallèle à la normale de la face support. Aucune modification.",
  "invalid": "Utilisez un axe et un angle finis non nuls, au moins 2 éléments et un membre actif.",
  "limitations": "La disposition rectangulaire dans deux directions n’est pas encore disponible. La répétition ordonnée de plusieurs fonctions n’est pas encore disponible. Le suivi d’un axe de référence n’est pas encore disponible."
} as const

export default circularPattern

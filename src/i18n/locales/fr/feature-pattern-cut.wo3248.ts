// WO-3248: shared Feature pattern cut labels.
const cutPattern = {
  "railTip": "Répéter en ligne le perçage ou la coupe borgne par extrusion sélectionné.",
  "noSeed": "Sélectionnez un perçage ou une extrusion borgne en retrait dans l’arbre.",
  "unsupported": "Le motif ne peut pas répéter {{detail}}. Pris en charge : un perçage plan ou une extrusion borgne en retrait avec une seule cible explicite ; sélection multiple, congés, chanfreins et modifications directes non pris en charge. Aucune modification.",
  "previewReady": "Aperçu : {{count}} coupes supplémentaires sur {{body}}.",
  "failed": "Élément {{member}} : impossible de créer la coupe par extrusion ({{detail}}). Aucune modification."
} as const

export default cutPattern

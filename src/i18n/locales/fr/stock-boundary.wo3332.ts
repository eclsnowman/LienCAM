// WO-3332: Pocket / Adaptive with the Stock boundary - two short lines per refusal.
// Machine-translated against the English catalogue; linguistic review remains owed.
import type { Translation } from '../../index'

const words: Translation<'stock-boundary.wo3332'> = {
  noPart: "Le brut '{{stock}}' ne contient aucune pièce.\nAffectez une pièce à ce brut, ou réglez la limite sur Géométrie sélectionnée.",
  partFillsStock: "Rien à dégager : la pièce remplit le brut jusqu'au Fond de coupe.\nPour usiner dans la pièce, réglez la limite sur Géométrie sélectionnée et choisissez un contour.",
  bottomAtTop: "Rien à dégager : le Fond de coupe (Z {{z}}) est au dessus du brut (Z {{top}}).\nDescendez le Fond de coupe, ou remettez-le sur Smart.",
  floorStockAtTop: "Rien à dégager : le Fond de coupe plus la surépaisseur de fond atteint le dessus du brut (Z {{top}}).\nDescendez le Fond de coupe, ou laissez moins de surépaisseur de fond.",
  bottomBelowStock: "Le Fond de coupe (Z {{z}}) est sous le dessous du brut (Z {{bottom}}).\nRéglez le Fond de coupe à Z {{bottom}} ou plus haut, ou remettez-le sur Smart.",
  other: "Le brut autour de la pièce n'a pas pu être dégagé : {{reason}}\nRéglez la limite sur Géométrie sélectionnée et choisissez un contour.",
  stockNote: "Dégage le brut autour de la pièce jusqu'au Fond de coupe. La pièce elle-même n'est jamais usinée.",
  smart: "Smart",
  smartHint: "Smart : la base de la pièce, jamais sous le dessous du brut. Tapez un Z pour fixer le vôtre.",
  operatorHint: "Votre Fond de coupe. Smart le place à la base de la pièce.",
}

export default words

// P11-1: French, machine-translated.
import type { Translation } from '../../index'

const hostileInput: Translation<'hostile-input.p11-1'> = {
  stlEmpty: "le fichier est vide",
  stlTooShort: "le fichier est trop court pour être un fichier STL ({{bytes}} octets)",
  stlNoTriangles: "le fichier ne contient aucun triangle",
  stlCutShort: "le fichier annonce {{count}} triangles mais se termine après {{bytes}} octets : il est tronqué ou ce n'est pas un fichier STL",
  stlBadCorner: "le triangle {{number}} a un sommet qui n'est pas un nombre",
  stlTextBadCorner: "le sommet {{number}} du STL texte n'est pas un nombre",
  stlTextBadFacet: "la facette {{number}} du STL texte a {{corners}} sommets ; une facette en demande exactement 3",
  stlTextNoTriangles: "le fichier ne contient aucun triangle que LienCAM sache lire",
  toolFileUnreadable: "le fichier n'est pas une bibliothèque d'outils que LienCAM sache lire (il est endommagé, tronqué ou ce n'est pas un fichier d'outils)",
  fontFileUnreadable: "« {{name}} » n'est pas une police que LienCAM sache lire (elle est endommagée, tronquée ou ce n'est pas un fichier de police)",
  drawingEmpty: "le dessin ne contient aucune ligne, aucun arc ni aucune courbe que LienCAM sache lire",
  drawingEmptySkipped: "le dessin ne contient aucune ligne, aucun arc ni aucune courbe que LienCAM sache lire ({{skipped}} non importés)",
  toolDiameterMissing: "L'opération « {{operation}} » ne peut pas être générée : son outil « {{tool}} » n'a pas de diamètre qui soit un nombre. Un diamètre d'outil doit être un nombre supérieur à zéro ; réglez-le dans la bibliothèque d'outils.",
  toolDiameterInvalid: "L'opération « {{operation}} » ne peut pas être générée : son outil « {{tool}} » a le diamètre {{value}}. Un diamètre d'outil doit être un nombre supérieur à zéro ; réglez-le dans la bibliothèque d'outils.",
  toolDiameterTooLarge: "L'opération « {{operation}} » ne peut pas être générée : son outil « {{tool}} » a le diamètre {{value}} mm, au-delà des {{limit}} mm qu'une machine peut parcourir. Réglez-le dans la bibliothèque d'outils.",
  operationNotNumber: "L'opération « {{operation}} » ne peut pas être générée : {{field}} n'est pas un nombre. Saisissez un nombre.",
  operationLengthTooLarge: "L'opération « {{operation}} » ne peut pas être générée : {{field}} vaut {{value}} mm, au-delà des {{limit}} mm qu'une machine peut parcourir. Saisissez un nombre plus petit.",
  operationCountTooLarge: "L'opération « {{operation}} » ne peut pas être générée : {{field}} vaut {{value}}, plus que les {{limit}} qu'elle peut exécuter. Saisissez un nombre plus petit.",
}

export default hostileInput

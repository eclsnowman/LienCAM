// WO-2939: LienCAM messages only; controller replies remain verbatim.
import type { Translation } from '../../index'
const words: Translation<'console-and-operator-messages'> = {
  // PR #610: explain Control load regeneration before it starts.
  "emissionRegenerating": "Recalcul de {{name}} : {{reason}}.",
  // Review A-09: why an IGES file could not be read.
  "importUnreadable": "\"{{name}}\" n'a pas pu \u00eatre lu : {{reason}}.",
  "igesStopsPartway": "le fichier IGES s'arr\u00eate en cours de route (sa section de fin manque), il semble donc incomplet ou endommag\u00e9 ; r\u00e9exportez-le depuis le programme qui l'a cr\u00e9\u00e9",
  "igesNoShapes": "le noyau g\u00e9om\u00e9trique n'a lu aucune forme dans ce fichier IGES",
  "igesNoShapesDetail": "le noyau g\u00e9om\u00e9trique n'a lu aucune forme dans ce fichier IGES ({{detail}})",
  "softLimitReopenJogOffAdvice": "Appuyez sur Stop/Reset ou Unlock pour rouvrir la connexion au contr\u00f4leur, puis d\u00e9gagez la limite en jog. Pas besoin de Home All.",
  // WO-3360: the stand-up offer's console lines (WO-3348), wording unchanged.
  "standUpMovedAfterImport": "\"{{name}}\" a \u00e9t\u00e9 d\u00e9plac\u00e9 apr\u00e8s l'import - non redress\u00e9 ; tournez-le \u00e0 la main s'il doit encore l'\u00eatre.",
  "standUpPartGone": "Cette pi\u00e8ce n'est plus dans le projet - rien n'a \u00e9t\u00e9 redress\u00e9.",
  "standUpDone": "\"{{name}}\" a \u00e9t\u00e9 redress\u00e9 (Y vers le haut -> Z vers le haut).",
  "postToolNumberAssigned": "T{{number}} a été attribué à « {{name}} » pour ce programme.",
  "g53BottomOfTravel": "« {{name}} », ligne {{line}} : {{code}} va en Z machine {{z}}, le bas de la course Z de cette machine. Il s’exécute tel qu’écrit.",
  "g53BottomOfTravelMore": "« {{name}} » : {{count}} lignes de plus vont aussi au bas de la course Z, la suivante à la ligne {{line}}.",
  "interpreterHandover": "« {{name}} » : la ligne {{line}} ({{word}}) est lue par l'interpréteur de fichiers qu'utilise la passerelle de la machine, donc tout le fichier y est lu.",
  "interpreterHandoverNoLine": "« {{name}} » : ce fichier est lu par l'interpréteur de fichiers qu'utilise la passerelle de la machine, donc tout le fichier y est lu.",
  "index40": "{{value1}} : {{value3}} liaisons vérifiées ; {{value2}} déplacements rapides restent sous la hauteur de sécurité au-dessus de la matière déjà enlevée.",
  outdatedReasonEarlierChanged: '{{name}} a été modifié après ce calcul',
  outdatedReasonEarlierRemoved: '{{name}} a été supprimé après ce calcul',
  outdatedReasonEarlierEnabled: '{{name}} a été activé après ce calcul',
  outdatedReasonEarlierDisabled: '{{name}} a été désactivé après ce calcul',
  outdatedReasonOrder: 'l’ordre des opérations a changé après ce calcul',
  outdatedReasonTool: 'son outil a été modifié', outdatedReasonGeometry: 'sa géométrie a été modifiée',
  outdatedReasonSettings: 'ses paramètres ont été modifiés', outdatedReasonStock: 'le brut a été modifié',
  outdatedReasonOrigin: 'l’origine du montage a été modifiée', outdatedReasonParts: 'les pièces utilisées pour le calcul ont été modifiées',
  outdatedReasonWorkholding: 'les moyens de serrage ont été modifiés', outdatedReasonMachine: 'la machine a été modifiée',
  outdatedReasonNest: 'son imbrication doit être recalculée', outdatedReasonChangedWhileComputing: 'ses données ont changé pendant le calcul',
  outdatedReasonHistory: 'Annuler l’a restauré sans son parcours', outdatedReasonInterrupted: 'son calcul était en cours à la fermeture de l’application',
  outdatedReasonNoToolpath: 'aucun parcours n’est enregistré', outdatedReasonOpened: 'son parcours enregistré ne correspond pas aux données actuelles',
  outdatedReasonInputs: 'ses données ont changé après ce calcul', outdatedReasonPartJoined: '{{part}} a rejoint {{stock}}',
  "userSpaceStorage71": "Bibliothèque de blocs, modèles de projet et recettes d'usinage",
  "userSpaceStorage72": "Blocs d'esquisse, modèles de projet et recettes d'usinage gardés sur cet ordinateur pour tout travail.",
  // P11-1: post output and pictures that cannot be used
  "postFileUnreadable": "le fichier n'est pas un post-processeur que LienCAM sache lire (il est endommagé, tronqué ou ce n'est pas un fichier de post-processeur)",
  "pictureDamaged": "le fichier image est endommagé ou tronqué",
  "postFeedNotPositive": "L'opération « {{operation}} » écrirait l'avance F{{value}} près de la ligne de sortie {{line}} ; une avance doit être supérieure à zéro. Réglez l'avance de son outil ou de l'opération. Aucun code G n'a été produit.",
  "postFeedMissing": "L'opération « {{operation}} » a un mouvement ({{role}}) sans avance supérieure à zéro ; il utiliserait l'avance du mouvement précédent. Réglez l'avance de son outil ou de l'opération. Aucun G-code n'a été produit.",
  "postSpindleNegative": "L'opération « {{operation}} » écrirait la vitesse de broche S{{value}} ; une vitesse de broche ne peut pas être inférieure à zéro. Réglez la vitesse de son outil ou de l'opération. Aucun code G n'a été produit.",
  "postToolNumberInvalid": "L'outil « {{tool}} » (utilisé par l'opération « {{operation}} ») a le numéro d'outil {{value}} ; un numéro d'outil est un nombre entier à partir de 0. Donnez-lui-en un dans la bibliothèque d'outils ou sous « Numéros d'outil » de l'écran Post-traitement.",
  "sectionNoOpening": "{{operation}} : la section est pleine d'un bord à l'autre à cette hauteur, elle n'a donc aucune poche à vider. Rien n'a été usiné. Prenez la section là où se trouve la poche, choisissez le fond de la poche, ou réglez Contour sur Brut pour vider autour de la pièce.",
}
export default words

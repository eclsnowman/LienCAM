// WO-3335: French, machine-translated and checked against the glossary.
import type { Translation } from '../../index'

const englishGuardFixes: Translation<'english-guard-fixes.wo3335'> = {
  openChainRequiresThin: "Une chaîne d'esquisse ouverte nécessite des parois ouvertes minces.",
  jogAtSoftLimit: "Jog {{axis}} non envoyé : {{axis}} est à sa limite logicielle ({{limit}}).",
  jogStoppedAtSoftLimit: "Jog arrêté à la limite logicielle {{axis}} ({{limit}}).",
  toolLengthOffsetsUnknown: "Le changement de longueur d'outil de {{change}} n'a pas été appliqué à {{offsets}} : la commande n'a pas encore indiqué le Z de ce décalage d’origine. Vérifiez ces décalages avant d'y travailler.",
  toolLengthOffsetsMissed: "Le changement de longueur d'outil de {{change}} n'a pas atteint {{offsets}} : la machine n'a pas pris cette écriture de décalage d’origine. Vérifiez ces décalages avant d'y travailler.",
  cycleStartRefused: "Départ cycle : {{reason}}",
  controllerToolDiffers: "La commande indique T{{reported}} ; T{{tool}} reste l'outil dans la broche, tel que monté ici.",
}

export default englishGuardFixes

// WO-3267: desktop update offer text; WO-3365: the title-bar pill and the update window.
// Machine-translated against the English catalogue; linguistic review remains owed.
import type { Translation } from '../../index'

const words: Translation<'desktop-update.wo3267'> = {
  downloading: 'Téléchargement de LienCAM {{version}}...',
  downloaded: 'LienCAM {{version}} est téléchargé et vérifié.',
  showFileExplanation: 'Cette copie ne peut pas se remplacer elle-même ; LienCAM vous montre à la place le fichier vérifié à lancer.',
  installAndRestart: 'Installer et redémarrer',
  showFile: 'Afficher le fichier',
  close: 'Fermer',
  downloadAgain: 'Télécharger à nouveau',
  downloadFailed: 'LienCAM n\'a pas pu télécharger {{version}} ({{error}}) ; rien n\'a été installé.',
  downloadedMatched: 'LienCAM {{version}} a été téléchargé et correspond à sa somme de contrôle SHA-256 publiée.',
  installChecking: 'Nouvelle vérification de LienCAM {{version}} avant l\'installation...',
  installFailed: 'LienCAM n\'a pas pu installer {{version}} ({{error}}) ; cette copie est inchangée.',
  pillUpdateTo: "Mettre à jour vers {{version}}",
  pillDownloading: "Mettre à jour vers {{version}} : {{percent}} %",
  pillReady: "Installer {{version}}",
  pillInstalling: "Installation de {{version}}",
  windowTitle: "LienCAM {{version}} est disponible",
  youHave: "vous avez {{currentVersion}}",
  whatsNew: "Nouveautés",
  downloadSize: "(téléchargement de {{size}})",
  noNotes: "Cette version n'a pas de notes.",
  downloadStarts: "Le téléchargement commence maintenant.",
  downloadingOf: "Téléchargement de LienCAM {{version}} : {{received}} sur {{total}} Mo",
  speed: "{{speed}} Mo/s",
  timeLeft: "environ {{seconds}} s restantes",
  timeLeftMinutes: "environ {{minutes}} min restantes",
  keepWorking: "Vous pouvez continuer à travailler ; cette fenêtre peut être fermée.",
  restartText: "Installer et redémarrer ferme LienCAM et le pont machine ; une fenêtre LienCAM affiche l'installation jusqu'à ce que la nouvelle version s'ouvre avec votre projet. Les réglages, la machine et les outils sont conservés. Après le redémarrage, les parcours d'outil sont recalculés (Regen All) et la machine a besoin de Connect, puis de Home All.",
  skipVersion: "Ignorer cette version",
  remindLater: "Me le rappeler plus tard",
  installWhenDownloaded: "Installer et redémarrer (une fois téléchargé)",
  installingNow: "Installation de LienCAM {{version}} : LienCAM se ferme maintenant, et la fenêtre d'installation affiche la progression jusqu'à l'ouverture de la nouvelle version.",
}

export default words

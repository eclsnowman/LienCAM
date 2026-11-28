// WO-3267: desktop update offer text; WO-3365: the title-bar pill and the update window.
// Machine-translated against the English catalogue; linguistic review remains owed.
import type { Translation } from '../../index'

const words: Translation<'desktop-update.wo3267'> = {
  downloading: 'LienCAM {{version}} wird heruntergeladen...',
  downloaded: 'LienCAM {{version}} ist heruntergeladen und geprüft.',
  showFileExplanation: 'Diese Kopie kann sich nicht selbst ersetzen; LienCAM zeigt Ihnen stattdessen die geprüfte Datei zum Starten.',
  installAndRestart: 'Installieren und neu starten',
  showFile: 'Datei anzeigen',
  close: 'Schließen',
  downloadAgain: 'Erneut herunterladen',
  downloadFailed: 'LienCAM konnte {{version}} nicht herunterladen ({{error}}); es wurde nichts installiert.',
  downloadedMatched: 'LienCAM {{version}} wurde heruntergeladen und stimmt mit der veröffentlichten SHA-256-Prüfsumme überein.',
  installChecking: 'LienCAM {{version}} wird vor der Installation erneut geprüft...',
  installFailed: 'LienCAM konnte {{version}} nicht installieren ({{error}}); diese Kopie ist unverändert.',
  pillUpdateTo: "Auf {{version}} aktualisieren",
  pillDownloading: "Auf {{version}} aktualisieren: {{percent}} %",
  pillReady: "{{version}} installieren",
  pillInstalling: "{{version}} wird installiert",
  windowTitle: "LienCAM {{version}} ist verfügbar",
  youHave: "Sie haben {{currentVersion}}",
  whatsNew: "Neuerungen",
  downloadSize: "({{size}} Download)",
  noNotes: "Diese Version hat keine Versionshinweise.",
  downloadStarts: "Der Download beginnt jetzt.",
  downloadingOf: "LienCAM {{version}} wird heruntergeladen: {{received}} von {{total}} MB",
  speed: "{{speed}} MB/Sek.",
  timeLeft: "noch etwa {{seconds}} Sek.",
  timeLeftMinutes: "noch etwa {{minutes}} Min.",
  keepWorking: "Sie können weiterarbeiten; dieses Fenster kann geschlossen werden.",
  restartText: "Installieren und neu starten schließt LienCAM und die Maschinenbrücke; ein LienCAM-Fenster zeigt die Installation, bis sich die neue Version mit Ihrem Projekt öffnet. Einstellungen, Maschine und Werkzeuge bleiben erhalten. Nach dem Neustart werden die Werkzeugwege neu berechnet (Regen All), und die Maschine braucht Connect, dann Home All.",
  skipVersion: "Diese Version überspringen",
  remindLater: "Später erinnern",
  installWhenDownloaded: "Installieren und neu starten (nach dem Download)",
  installingNow: "LienCAM {{version}} wird installiert: LienCAM schließt sich jetzt, und das Installationsfenster zeigt den Fortschritt, bis sich die neue Version öffnet.",
}

export default words

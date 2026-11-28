// WO-3389: German words of the New UI's About window and Help center.
import type { Translation } from '../../index'

const ui2AboutHelp: Translation<'ui2-about-help.wo3389'> = {
  aboutTitle: "Über LienCAM",
  pageAbout: "Über",
  pageCredits: "Danksagungen",
  pageLicences: "Lizenztexte",
  version: "Version {{version}}",
  githubProject: "GitHub-Projekt",
  releases: "Versionen",
  linkFailed: "Der Systembrowser konnte nicht geöffnet werden.",
  buildCommit: "Build-Commit",
  buildDate: "Build-Datum",
  seeCredits: "Unter Danksagungen stehen die Menschen und Projekte, auf denen LienCAM aufbaut, unter Lizenztexte die mitgelieferten Lizenzen.",
  loadingLicences: "Lizenztexte werden geladen...",
  licenceFailed: "{{file}} konnte nicht geladen werden: {{error}}",
  retryLicences: "Lizenztexte erneut laden",
  close: "Schließen",
  openExample: "Beispielprojekt öffnen",
}

export default ui2AboutHelp

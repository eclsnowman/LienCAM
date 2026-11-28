// WO-3389: French words of the New UI's About window and Help center.
import type { Translation } from '../../index'

const ui2AboutHelp: Translation<'ui2-about-help.wo3389'> = {
  aboutTitle: "À propos de LienCAM",
  pageAbout: "À propos",
  pageCredits: "Remerciements",
  pageLicences: "Textes de licence",
  version: "Version {{version}}",
  githubProject: "Projet GitHub",
  releases: "Versions",
  linkFailed: "Impossible d'ouvrir le navigateur du système.",
  buildCommit: "Commit de build",
  buildDate: "Date de build",
  seeCredits: "Remerciements nomme les personnes et projets sur lesquels LienCAM repose ; Textes de licence donne les licences fournies.",
  loadingLicences: "Chargement des textes de licence...",
  licenceFailed: "Impossible de charger {{file}} : {{error}}",
  retryLicences: "Recharger les textes de licence",
  close: "Fermer",
  openExample: "Ouvrir un projet exemple",
}

export default ui2AboutHelp

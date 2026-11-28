// WO-3389: English words of the New UI's About window and Help center.

const ui2AboutHelp = {
  aboutTitle: "About LienCAM",
  pageAbout: "About",
  pageCredits: "Credits",
  pageLicences: "Licence texts",
  version: "Version {{version}}",
  githubProject: "GitHub project",
  releases: "Releases",
  linkFailed: "Could not open the system browser.",
  buildCommit: "Build commit",
  buildDate: "Build date",
  seeCredits: "See Credits for the people and projects LienCAM stands on, and Licence texts for the bundled licences.",
  loadingLicences: "Loading licence texts...",
  licenceFailed: "Could not load {{file}}: {{error}}",
  retryLicences: "Retry licence texts",
  close: "Close",
  openExample: "Open an example project",
}

export default ui2AboutHelp

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'ui2-about-help.wo3389': typeof ui2AboutHelp
  }
}

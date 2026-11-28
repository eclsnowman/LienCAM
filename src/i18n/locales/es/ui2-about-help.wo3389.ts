// WO-3389: Spanish words of the New UI's About window and Help center.
import type { Translation } from '../../index'

const ui2AboutHelp: Translation<'ui2-about-help.wo3389'> = {
  aboutTitle: "Acerca de LienCAM",
  pageAbout: "Acerca de",
  pageCredits: "Créditos",
  pageLicences: "Textos de licencia",
  version: "Versión {{version}}",
  githubProject: "Proyecto en GitHub",
  releases: "Versiones",
  linkFailed: "No se pudo abrir el navegador del sistema.",
  buildCommit: "Commit de compilación",
  buildDate: "Fecha de compilación",
  seeCredits: "En Créditos están las personas y proyectos en los que se apoya LienCAM, y en Textos de licencia las licencias incluidas.",
  loadingLicences: "Cargando textos de licencia...",
  licenceFailed: "No se pudo cargar {{file}}: {{error}}",
  retryLicences: "Reintentar textos de licencia",
  close: "Cerrar",
  openExample: "Abrir un proyecto de ejemplo",
}

export default ui2AboutHelp

// WO-3267: desktop update offer text; WO-3365: the title-bar pill and the update window.
// Machine-translated against the English catalogue; linguistic review remains owed.
import type { Translation } from '../../index'

const words: Translation<'desktop-update.wo3267'> = {
  downloading: 'Descargando LienCAM {{version}}...',
  downloaded: 'LienCAM {{version}} está descargado y comprobado.',
  showFileExplanation: 'Esta copia no puede reemplazarse a sí misma; en su lugar, LienCAM le muestra el archivo comprobado para que lo inicie.',
  installAndRestart: 'Instalar y reiniciar',
  showFile: 'Mostrar el archivo',
  close: 'Cerrar',
  downloadAgain: 'Descargar de nuevo',
  downloadFailed: 'LienCAM no pudo descargar {{version}} ({{error}}); no se instaló nada.',
  downloadedMatched: 'LienCAM {{version}} se descargó y coincide con su suma de comprobación SHA-256 publicada.',
  installChecking: 'Comprobando LienCAM {{version}} de nuevo antes de instalar...',
  installFailed: 'LienCAM no pudo instalar {{version}} ({{error}}); esta copia no ha cambiado.',
  pillUpdateTo: "Actualizar a {{version}}",
  pillDownloading: "Actualizar a {{version}}: {{percent}} %",
  pillReady: "Instalar {{version}}",
  pillInstalling: "Instalando {{version}}",
  windowTitle: "LienCAM {{version}} está disponible",
  youHave: "tiene {{currentVersion}}",
  whatsNew: "Novedades",
  downloadSize: "(descarga de {{size}})",
  noNotes: "Esta versión no tiene notas.",
  downloadStarts: "La descarga empieza ahora.",
  downloadingOf: "Descargando LienCAM {{version}}: {{received}} de {{total}} MB",
  speed: "{{speed}} MB/seg",
  timeLeft: "quedan unos {{seconds}} s",
  timeLeftMinutes: "quedan unos {{minutes}} min",
  keepWorking: "Puede seguir trabajando; esta ventana se puede cerrar.",
  restartText: "Instalar y reiniciar cierra LienCAM y el puente de la máquina; una ventana de LienCAM muestra la instalación hasta que la nueva versión se abre con su proyecto. Se conservan los ajustes, la máquina y las herramientas. Tras el reinicio, las trayectorias se regeneran (Regen All) y la máquina necesita Connect y luego Home All.",
  skipVersion: "Omitir esta versión",
  remindLater: "Recordármelo más tarde",
  installWhenDownloaded: "Instalar y reiniciar (al terminar la descarga)",
  installingNow: "Instalando LienCAM {{version}}: LienCAM se cierra ahora y la ventana de instalación muestra el progreso hasta que se abre la nueva versión.",
}

export default words

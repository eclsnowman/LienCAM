// WO-3239: Spanish, machine-translated and checked against docs/i18n/GLOSSARY.md.
import type { Translation } from '../../index'

const surfaceExtrude: Translation<'surface-extrude.wo3239'> = {
  output: 'Resultado',
  outputSolid: 'Sólido',
  outputSurface: 'Superficie (sin tapas)',
  surfaceSource: 'Superficie desde',
  surfaceSourceRegions: 'Contornos cerrados del boceto',
  surfaceSummary: 'Una superficie sin tapas: cada curva elegida se convierte en una cara, sin fondo, sin tapa y sin volumen.',
  surfaceNewBodyOnly: 'Una superficie es siempre un cuerpo nuevo: Añadir, Quitar e Intersecar son booleanas de sólidos, y una lámina no tiene volumen.',
  orSurface: 'O elija el resultado Superficie para extruir la cadena como una lámina sin tapas.',
  unknownOutput: 'Resultado de extrusión desconocido "{{output}}" - use solid o surface.',
  newBodyOnly: 'Una extrusión de superficie solo crea un cuerpo nuevo; {{mode}} es una booleana de sólidos y una lámina no tiene volumen.',
  notThin: 'Una superficie no tiene espesor de pared - desactive Delgada o elija el resultado Sólido.',
}

export default surfaceExtrude

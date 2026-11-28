// WO-3254: Spanish, machine-translated and checked against docs/i18n/GLOSSARY.md.
import type { Translation } from '../../index'

const surfaceSpiral: Translation<'surface-spiral.wo3254'> = {
  path: 'Trayectoria',
  parallel: 'Paralela',
  spiral: 'Espiral de superficie',
  pathTooltip: 'Paralela corta pasadas rectas con el ángulo de pasada. Espiral de superficie corta un único recorrido continuo desde el borde de la región hasta su centro.',
  stepoverTooltip: 'Separación entre vueltas vecinas de la espiral, vista desde arriba.',
  overrunNone: 'ninguno',
  overrunTooltip: 'Cuánto sobrepasa el contorno el centro de la herramienta. En blanco, una espiral de superficie se queda sobre el contorno.',
}

export default surfaceSpiral

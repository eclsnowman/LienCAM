// WO-3268: Spanish, machine-translated and checked against docs/i18n/GLOSSARY.md.
import type { Translation } from '../../index'

const sweepPathCurves: Translation<'sweep-path.wo3268'> = {
  curveSpline: 'spline {{id}}',
  curveEllipticalArc: 'arco elíptico {{id}}',
  choosePath: 'Elija una cadena abierta de curvas',
  noChains: 'Ningún boceto anterior a este barrido tiene una cadena abierta de curvas que seguir.',
}

export default sweepPathCurves

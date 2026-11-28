// WO-3268: German, machine-translated and checked against docs/i18n/GLOSSARY.md.
import type { Translation } from '../../index'

const sweepPathCurves: Translation<'sweep-path.wo3268'> = {
  curveSpline: 'Spline {{id}}',
  curveEllipticalArc: 'Ellipsenbogen {{id}}',
  choosePath: 'Offene Kurvenkette wählen',
  noChains: 'Keine Skizze vor diesem Sweep hat eine offene Kurvenkette, der er folgen kann.',
}

export default sweepPathCurves

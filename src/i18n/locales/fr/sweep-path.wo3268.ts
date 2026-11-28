// WO-3268: French, machine-translated and checked against docs/i18n/GLOSSARY.md.
import type { Translation } from '../../index'

const sweepPathCurves: Translation<'sweep-path.wo3268'> = {
  curveSpline: 'spline {{id}}',
  curveEllipticalArc: 'arc elliptique {{id}}',
  choosePath: 'Choisir une chaîne ouverte de courbes',
  noChains: "Aucune esquisse avant ce balayage n'a de chaîne ouverte de courbes à suivre.",
}

export default sweepPathCurves

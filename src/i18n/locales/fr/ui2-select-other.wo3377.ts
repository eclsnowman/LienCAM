// WO-3377: French words of the view's "Select other" list.
import type { Translation } from '../../index'

const ui2SelectOther: Translation<'ui2-select-other.wo3377'> = {
  title: 'Sélectionner autre ({{n}} ici)',
  menuEntry: 'Sélectionner autre…',
  part: 'Pièce : {{name}}',
  stock: 'Brut : {{name}}',
  loop: '{{what}} {{size}} · {{part}}',
  loopOnLayer: '{{what}} {{size}} · {{part}} · {{layer}}',
  outline: 'Contour',
  hole: 'Trou',
  openLoop: 'Chemin ouvert',
  face: 'Face {{n}}',
  edge: 'Arête {{n}}',
  subshape: '{{what}} · {{part}}',
  subshapeSurface: '{{what}} ({{surface}}) · {{part}}',
  surface_plane: 'plane',
  surface_cylinder: 'cylindre',
  surface_cone: 'cône',
  surface_sphere: 'sphère',
  surface_torus: 'tore',
}

export default ui2SelectOther

// WO-3377: Spanish words of the view's "Select other" list.
import type { Translation } from '../../index'

const ui2SelectOther: Translation<'ui2-select-other.wo3377'> = {
  title: 'Seleccionar otro ({{n}} aquí)',
  menuEntry: 'Seleccionar otro…',
  part: 'Pieza: {{name}}',
  stock: 'Material: {{name}}',
  loop: '{{what}} {{size}} · {{part}}',
  loopOnLayer: '{{what}} {{size}} · {{part}} · {{layer}}',
  outline: 'Contorno',
  hole: 'Agujero',
  openLoop: 'Trayecto abierto',
  face: 'Cara {{n}}',
  edge: 'Arista {{n}}',
  subshape: '{{what}} · {{part}}',
  subshapeSurface: '{{what}} ({{surface}}) · {{part}}',
  surface_plane: 'plana',
  surface_cylinder: 'cilindro',
  surface_cone: 'cono',
  surface_sphere: 'esfera',
  surface_torus: 'toro',
}

export default ui2SelectOther

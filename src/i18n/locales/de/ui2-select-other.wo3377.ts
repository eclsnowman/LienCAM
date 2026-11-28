// WO-3377: German words of the view's "Select other" list.
import type { Translation } from '../../index'

const ui2SelectOther: Translation<'ui2-select-other.wo3377'> = {
  title: 'Anderes wählen ({{n}} hier)',
  menuEntry: 'Anderes wählen…',
  part: 'Teil: {{name}}',
  stock: 'Rohteil: {{name}}',
  loop: '{{what}} {{size}} · {{part}}',
  loopOnLayer: '{{what}} {{size}} · {{part}} · {{layer}}',
  outline: 'Kontur',
  hole: 'Bohrung',
  openLoop: 'Offener Pfad',
  face: 'Fläche {{n}}',
  edge: 'Kante {{n}}',
  subshape: '{{what}} · {{part}}',
  subshapeSurface: '{{what}} ({{surface}}) · {{part}}',
  surface_plane: 'eben',
  surface_cylinder: 'Zylinder',
  surface_cone: 'Kegel',
  surface_sphere: 'Kugel',
  surface_torus: 'Torus',
}

export default ui2SelectOther

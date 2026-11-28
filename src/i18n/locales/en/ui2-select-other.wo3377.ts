// WO-3377: English words of the view's "Select other" list (everything under the pointer).

const ui2SelectOther = {
  title: 'Select other ({{n}} here)',
  menuEntry: 'Select other…',
  part: 'Part: {{name}}',
  stock: 'Stock: {{name}}',
  loop: '{{what}} {{size}} · {{part}}',
  loopOnLayer: '{{what}} {{size}} · {{part}} · {{layer}}',
  outline: 'Outline',
  hole: 'Hole',
  openLoop: 'Open path',
  face: 'Face {{n}}',
  edge: 'Edge {{n}}',
  subshape: '{{what}} · {{part}}',
  subshapeSurface: '{{what}} ({{surface}}) · {{part}}',
  surface_plane: 'flat',
  surface_cylinder: 'cylinder',
  surface_cone: 'cone',
  surface_sphere: 'sphere',
  surface_torus: 'torus',
}

export default ui2SelectOther

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'ui2-select-other.wo3377': typeof ui2SelectOther
  }
}

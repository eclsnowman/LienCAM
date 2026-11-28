// WO-3368: Settings > Navigation mapping page (drawn mouse + gesture table).

const words = {
  orbitAround: "Orbit around",
  orbitCoasting: "Orbit coasting",
  lastZoomPoint: "Last zoom point",
  mousePointer: "Mouse pointer",
  modelCentre: "Model centre",
  lastZoomPointHint: "Orbit around the target from the last zoom or pan (default).",
  mousePointerHint: "Start each orbit at the visible geometry under the pointer, or at the current target depth if the pointer is over empty space.",
  modelCentreHint: "Orbit around the centre of the visible model or program extents, regardless of zoom.",

  orbit: 'Orbit',
  pan: 'Pan',
  zoom: 'Zoom',
  none: 'Select / tools',
  gesture: 'Gesture',
  action: 'Action',
  mouseLabel: 'Mouse buttons for the selected mapping',
  left: 'Left',
  middle: 'Middle',
  right: 'Right',
  wheel: 'Wheel',
  drag: 'drag',
  shift: 'Shift',
  ctrl: 'Ctrl',
  alt: 'Alt',
  click: 'click',
  select: 'Select',
  contextMenu: 'Context menu',
  presetDefault: 'LienCAM default (right-orbit)',
  presetLeftOrbit: 'Left-button orbit',
  everyView: 'The same mapping applies in every view: CAM, part editor, sketches, simulation and the Control preview. In a sketch the left button belongs to the sketch tools, and the CAM sketch view stays top-down.',
}

export default words

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'navigation-mapping.wo3368': typeof words
  }
}

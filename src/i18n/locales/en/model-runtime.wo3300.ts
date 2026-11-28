// WO-3300: words for the Model tools as commands (the New UI's Model ribbon and command search).
// Tool names reuse the workbench's own words; these are the reasons a tool is not available now,
// each saying what makes it available (the old rail shows the same states as a greyed button).
const modelRuntime = {
  card: {
    input: 'Input',
    extent: 'Extent',
    options: 'Options',
    edges: 'Edges',
    faces: 'Faces',
    size: 'Size',
  },
  label: {
    exportStl: 'Export STL',
  },
  reason: {
    openModel: 'Open the Model workspace first.',
    featureBeingApplied: 'Wait until the feature being applied is done.',
    finishForm: 'Finish or leave Form first.',
    finishRelief: 'Finish or leave Relief first.',
    pickInProgress: 'Finish or cancel the pick in progress first.',
    selectSketchToReattach: 'Select a sketch that sits on a face to reattach it.',
    drawSketchFirst: 'Draw a sketch first.',
    drawTwoSketches: 'Loft needs two sketches. Draw another sketch first.',
    makeBodyFirst: 'Make or import a body first.',
    needTwoBodies: 'Boolean needs two bodies. Make or import another body first.',
    makeBodyOrFinishPick: 'Make or import a body first, or finish the sketch or pick in progress.',
    needBodyWithHole: 'Make or import a body with a hole first, or finish the pick in progress.',
    selectBodyFirst: 'Select a body first.',
    selectEditableFeature: 'Select a feature you can edit in the tree first.',
    nothingToUndo: 'Nothing to undo yet.',
    nothingToRedo: 'Nothing to redo.',
  },
} as const

export default modelRuntime

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'model-runtime.wo3300': typeof modelRuntime
  }
}

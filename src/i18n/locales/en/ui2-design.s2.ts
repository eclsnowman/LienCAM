// Design redo step 2 (one part on screen), option C (11-05): words of the open part's Properties card
// and its Revert part.
const ui2DesignPartBar = {
  switchPart: 'Switch part',
  noPartOpen: 'Open a part first',
  revert: 'Revert part',
  tipRevert: 'Put the part back as it was when you opened it',
  revertTitle: 'Revert {{name}}?',
  revertBody: 'Everything changed since you opened it is lost.',
  revertNewTitle: 'Remove the new part {{name}}?',
  revertNewBody: 'The part is removed.',
  revertedLine: '{{name}}: reverted.',
  removedNewLine: '{{name}} removed.',
  partSection: 'Part',
  usedIn: 'Used in',
  none: 'none',
  tipOpenSetup: 'Go to {{name}}',
  setupWord: 'Setup',
  configuration: 'Configuration',
  nothingToRevert: 'No changes to revert.',
  keepEditing: 'Keep editing',
  askTitleSketch: 'Finish the sketch first?',
  askTitleTool: 'Finish {{tool}} first?',
  askBody: 'Finish keeps it; {{cancel}} throws it away. Then {{name}} opens.',
  askFinish: 'Finish',
  askCancelSketch: 'Cancel sketch',
  askCancelTool: 'Cancel {{tool}}',
  theForm: 'Form',
  theRelief: 'Relief',
  goesInto: 'Goes into {{place}}',
  tipGoesInto: 'Where this part goes once it has something in it. Change it any time before then.',
  goesIntoChoice: '{{setup}} · {{stock}}',
  goesIntoNewAuto: '{{setup}} · New auto stock',
  goesIntoNone: 'No setup yet',
  doesNotFit: "{{name}} ({{size}}) doesn't fit {{stock}} ({{stockSize}}).",
} as const

export default ui2DesignPartBar

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'ui2-design.s2': typeof ui2DesignPartBar
  }
}

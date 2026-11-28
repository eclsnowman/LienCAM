// M3 (A1): words of the right-click entries for beds and part links.
const ui2Beds = {
  newBed: 'New bed',
  workspaceLabel: 'Bed',
  workspaceTip: 'Switch the bed workspace: machine, parts, setups and operations.',
  duplicateBed: 'Duplicate bed',
  projectInfo: 'Project info…',
  hideBed: 'Hide bed',
  showBed: 'Show bed',
  removeBed: 'Remove bed',
  moveToPreviousBed: 'Move to the bed before',
  moveToNextBed: 'Move to the next bed',
  moveToNewBed: 'Move to a new bed',
  turnOverX: 'Turn over about X',
  turnOverY: 'Turn over about Y',
  asDesigned: 'Put back as designed',
  hideLink: 'Hide in this setup',
  showLink: 'Show in this setup',
  removeFromSetup: 'Remove from setup',
  addToActiveSetup: 'Add to active setup',
} as const

export default ui2Beds

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'ui2-beds.m3a1': typeof ui2Beds
  }
}

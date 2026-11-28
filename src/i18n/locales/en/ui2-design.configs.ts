// Part configurations (shared-parts lane): words of the part bar's configuration switch and Used in
// menu, the configuration table, and the Configuration row of a placed part in Setup.
const ui2DesignConfigs = {
  defaultName: 'Default',
  newName: 'Configuration {{n}}',
  // the part bar
  tipSwitch: 'Configuration you are editing',
  menuCaption: 'Configuration you are editing',
  defaultTag: 'default',
  placesOne: '1 place',
  placesN: '{{n}} places',
  newConfiguration: 'New configuration',
  table: 'Configuration table...',
  usedInOne: 'Used in 1 place',
  usedInN: 'Used in {{n}} places',
  tipPlaces: 'Where this part is used. Shape edits change every place.',
  placesCaption: 'An edit here changes all {{n}}:',
  placeRow: '{{bed}} › {{name}}',
  placeRowFlip: '{{bed}} › {{name}} (flip)',
  saveAsNew: 'Save as new part',
  tipSaveAsNew: 'Copy this part to edit on its own',
  // the configuration table
  tableTitle: '{{name}} · Configurations',
  close: 'Close',
  colName: 'Parameter',
  colFormula: 'Formula',
  stepsCaption: 'Steps',
  noParameters: 'No parameters yet',
  noSteps: 'No steps yet',
  stepOn: 'on',
  stepOff: 'off',
  stepOffWith: 'off · needs {{name}}',
  tipStepOffWith: '{{name}} is off in {{config}}, so this step is off too',
  tipStep: 'Switch {{step}} on or off in {{config}}',
  tipValue: '{{parameter}} in {{config}}. Leave empty to use the default.',
  tipDiffers: 'Differs from the default',
  addConfiguration: 'Configuration',
  tipAddConfiguration: 'New configuration: a copy of the one you are editing',
  tipEditThis: 'Edit this configuration in Design',
  rename: 'Rename',
  makeDefault: 'Make default',
  delete: 'Delete',
  tipConfigMenu: 'Rename, make default or delete',
  preview: 'Preview: kept for this session. The shape follows once parts store configurations.',
  deleteTitle: 'Delete {{name}}?',
  deleteBody: 'No placed part uses it.',
  deleteUsedTitle: '{{name}} is in use',
  deleteUsedBody: 'Used by {{places}}. Move them to {{target}} and delete it? Their toolpaths become outdated.',
  moveAndDelete: 'Move and delete',
  cancel: 'Cancel',
  // Setup: a placed part's card
  uniqueName: 'Only {{name}}',
  uniqueNameN: 'Only {{name}} ({{n}})',
  makeUnique: 'Make unique',
  tipMakeUnique: 'A configuration for this place only',
  secShape: 'Shape · from the part',
  fieldConfiguration: 'Configuration',
  tipConfiguration: 'Which configuration this placed copy uses. Changing it marks this setup\'s toolpaths outdated.',
} as const

export default ui2DesignConfigs

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'ui2-design.configs': typeof ui2DesignConfigs
  }
}

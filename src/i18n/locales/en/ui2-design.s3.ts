// Design redo step 3: words of the Design home and the part switcher.
const ui2DesignHome = {
  title: 'Design home',
  find: 'Find a part',
  tipFind: 'Find a part by name',
  import: 'Import',
  tipImport: 'Import a part file',
  newPart: 'New part',
  tipNewPart: 'Start a new part',
  whichBed: 'Which bed?',
  onBed: '{{bed}} · {{machine}}',
  inNoSetup: 'No setup yet',
  mainHome: 'Main Home',
  tipMainHome: 'Machines, libraries and jobs',
  recent: 'Recent',
  notInSetup: 'Not in a setup yet',
  noParts: 'No parts yet. Start a new part or import one.',
  noMatch: 'No part matches.',
  noSetups: 'No setups on this bed',
  noPartsHere: 'No parts',
  partCount_one: "{{count}} part",
  partCount_other: "{{count}} parts",
  tipNewOnBed: 'New part on {{bed}}',
  tipImportOnBed: 'Import onto {{bed}}',
  importPart: 'Import part',
  setupHead: '{{name}}',
  tipOpen: 'Open {{name}}',
  menuOpen: 'Open',
  menuRename: 'Rename',
  menuDuplicate: 'Duplicate',
  menuPlaceIn: 'Place in setup',
  menuConfigurations: 'Configurations',
  menuDelete: 'Delete',
  menuMore: 'Actions for {{name}}',
  menuDeleteUsedIn: 'It is used in {{setups}}.',
  badge2d: '2D',
  badge3d: '3D',
  designHome: 'Design home',
  findPart: 'Find a part',
} as const

export default ui2DesignHome

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'ui2-design.s3': typeof ui2DesignHome
  }
}

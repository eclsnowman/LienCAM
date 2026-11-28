// Icon audit 2 (one look per surface): a context menu is chrome, so every row draws a line glyph
// (chromeGlyphs.ts) and no row is blank. The command pictures stay on the ribbon and its drop-downs.
// A row's glyph comes from, in order: its full id, the last part of its id, its command icon id.
import { CHROME_GLYPHS } from '../actions/chromeGlyphs'

// command icon id (the ribbon's picture) -> the line glyph a menu row draws for it
const BY_COMMAND: Readonly<Record<string, string>> = {
  'setup-new': 'plus', settings: 'machine', 'work-origin': 'crosshair', 'stock-fixed': 'cube', 'stock-auto': 'cube',
  'flip-side': 'turn', 'seat-vise': 'magnet', 'place-another': 'copy', 'model-switch': 'edit', boolean: 'link',
  parameters: 'sliders', 'c-fix': 'lock', 'copy-code': 'copy', generate: 'refresh', extrude: 'to-top',
  'new-sketch': 'edit-box', finish: 'check', cancel: 'close', 'place-move': 'drag', 'place-rotate': 'turn',
  move: 'drag', rotate: 'turn', 'drop-floor': 'to-floor', 'lay-face': 'face-down', settle: 'to-bottom',
  'link-part': 'link', text: 'edit-box', vise: 'magnet', clamps: 'swap', pattern: 'pattern-linear', 'setup-sheet': 'notes', dxf: 'file-import', 'step-file': 'file-import', layer: 'list-tree', 'import-part': 'file-import', 'part-import': 'file-import', isolate: 'eye-solo', bed: 'machine',
  'on-the-table': 'machine', 'mark-workholding': 'pin', 'post-import': 'file-import',
}

// row id (full, or its last part) -> line glyph, for the rows that name no command
const BY_ID: Readonly<Record<string, string>> = {
  // whole ids first, where a short id means something else elsewhere
  'setupRow.edit': 'sliders', 'operation.edit': 'sliders', 'part.hide': 'eye-off', 'part.show': 'eye',
  'part.unlock': 'lock-open', 'design.editPart': 'edit', 'object.openProperties': 'sliders',
  'setupRow.remove': 'delete', 'gear.remove': 'delete', 'holdDown.remove': 'delete', 'part.remove': 'delete',
  'operation.remove': 'delete', 'quickAccess.unpin': 'pin',
  // last parts
  edit: 'edit', roll: 'to-bottom', switch: 'circle-off', delete: 'delete', remove: 'delete', dispose: 'delete',
  rename: 'edit-box', fold: 'folder', folder: 'folder', 'folder-new': 'plus', 'folder-out': 'arrow-up',
  body: 'cube', 'hide-faces': 'eye-off', 'show-all': 'eye', fit: 'fit', views: 'view-iso', 'new-sketch': 'edit-box',
  done: 'check', discard: 'close', 'show-in-cam': 'route', colour: 'drops', export: 'file-export',
  makeActive: 'check', newOperation: 'plus', flipSide: 'turn', moveUp: 'arrow-up', moveDown: 'arrow-down',
  moveToFolder: 'folder', exportSvg: 'file-export', exportDxf: 'file-export', suppress: 'circle-off',
  unsuppress: 'circle-check', pin: 'pin', unpin: 'pin', show: 'eye', hide: 'eye-off', lock: 'lock', unlock: 'lock-open',
  duplicate: 'copy', generateOne: 'refresh', closeJaws: 'magnet', closeJawsOnStock: 'magnet', placeAnother: 'copy',
  booleanWithModel: 'link', editBoolean: 'link', machine: 'machine', editOrigin: 'crosshair', editStock: 'cube',
  newSetup: 'plus', addToActiveSetup: 'plus', addToSetup: 'plus', newSetupFromPart: 'plus', makeCopy: 'copy',
  copyToEdit: 'copy', isolate: 'eye-solo',
  info: 'info', close: 'close', add: 'plus', moveToPreviousBed: 'left', moveToNextBed: 'right', moveToNewBed: 'plus',
  unlink: 'unlink', showOnlyThis: 'eye-solo', fitAll: 'fit', iso: 'view-iso', top: 'view-iso', newFolder: 'folder',
  newSubfolder: 'folder', renameModel: 'edit-box', deleteModel: 'delete', convertToModel: 'cube', newLayer: 'plus',
  moveToLayer: 'list-tree', chooseBodySplit: 'scan-plane', newSetupFromThis: 'plus', newSetupFromThese: 'plus',
  addPart: 'link', saveToShopLibrary: 'library', addToMachineKit: 'machine', selectOther: 'list-tree',
  mateToTable: 'to-floor', turn90: 'turn', offInSetup: 'circle-off', onInSetup: 'circle-check', slideAlongEdge: 'drag',
  moveToAnotherEdge: 'swap', patternAroundStock: 'pattern-circular', markWorkholding: 'pin',
}

const isGlyph = (id: string | undefined): id is string => id !== undefined && Object.hasOwn(CHROME_GLYPHS, id)

/** The line glyph a context-menu row draws; its own icon when no glyph maps, undefined when it has none. */
export function menuGlyph(itemId: string, icon: string | undefined): string | undefined {
  const last = itemId.slice(itemId.lastIndexOf('.') + 1)
  const view = itemId.startsWith('view-') ? 'view-iso' : undefined
  const pick = [BY_ID[itemId], BY_ID[last], view, icon !== undefined ? BY_COMMAND[icon] : undefined, icon].find(isGlyph)
  // nothing maps: keep the row's own picture rather than leave it blank (the census test names these)
  return pick ?? icon
}

// The sketch right-click menu (lib/sketch SketchContextMenu): its rows, flyout groups and host rows.
const SKETCH: Readonly<Record<string, string>> = {
  constrain: 'link', create: 'plus', edit: 'edit', pattern: 'pattern-linear', modify: 'edit-box', transform: 'drag',
  'paste-selection': 'paste', 'copy-selection': 'copy', 'delete-selection': 'delete', 'toggle-construction': 'reference',
  'edit-pattern': 'edit', 'break-pattern': 'unlink', 'confirm-step': 'check', 'cancel-tool': 'close',
  'group-block': 'link', 'explode-block': 'unlink', 'insert-instance': 'plus', 'edit-block': 'edit',
  'finish-block-edit': 'check', 'cancel-block-edit': 'close', 'new-layer': 'plus', 'show-constraints': 'eye',
  'constraint-fix': 'lock', 'launch-project': 'file-import', 'move-to-layer': 'list-tree', layer: 'list-tree',
}

/** The line glyph a sketch-menu row draws in the New UI (undefined: none fits; the row's card then shows none). */
export function sketchMenuGlyph(id: string): string | undefined {
  const g = SKETCH[id] ?? (id.startsWith('constraint-') ? 'link' : id.startsWith('launch-') ? 'plus' : undefined)
  return isGlyph(g) ? g : undefined
}

// a menu's title row names the object it is about: the object's own line picture, not a command's
const TITLE: Readonly<Record<string, string>> = {
  'part-import': 'cube', 'import-part': 'cube', 'model-switch': 'cube', 'setup-new': 'list-tree', 'stock-fixed': 'cube',
  'stock-auto': 'cube', 'stock-model': 'cube', vise: 'magnet', clamps: 'magnet', fixture: 'magnet', bed: 'machine',
  'work-origin': 'crosshair', layer: 'list-tree', face: 'cube',
}

/** The line glyph a context menu's title row draws. */
export function menuTitleGlyph(icon: string): string {
  const g = TITLE[icon]
  return isGlyph(g) ? g : (menuGlyph('', icon) ?? icon)
}

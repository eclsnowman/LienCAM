// M3 Help: the one help-topic map. Every control the New UI registers (a command, a Properties
// card, a Show row, a right-click entry, a workspace) and every code the app reports resolves here
// to the Help section that explains it. Tooltips stay a few words; this map is how the UI opens
// the longer explanation. The helpTopics.m3fh test holds it: every registered control resolves to
// a topic that exists, every anchor exists in its topic, and a control that only resolves by its
// workspace's fallback is listed in OWED_HELP, a list that may only shrink.
//
// Keys are `<kind>:<id>`: command, card, show, object, workspace, code. A rule ending in `*` covers
// every id with that prefix; the longest rule that matches wins, so a rule for one id beats the
// rule for its family.

import { GRBL_ALARM_MESSAGES } from '../lib/machine/grbl/constants'

export type HelpKeyKind = 'command' | 'card' | 'show' | 'object' | 'workspace' | 'code'
export type HelpKey = `${HelpKeyKind}:${string}`

export interface HelpRef {
  readonly topic: string
  readonly anchor?: string
}

interface Rule extends HelpRef {
  /** A workspace-wide fallback: the control has no section of its own yet (OWED_HELP). */
  readonly fallback?: true
}

const t = (topic: string, anchor?: string): Rule => (anchor === undefined ? { topic } : { topic, anchor })
const fallback = (topic: string): Rule => ({ topic, fallback: true })

/** The map. Kept in one place so the gaps show in one place (docs/ui/RULES.md, "Help"). */
export const HELP_TOPIC_MAP: Readonly<Record<string, Rule>> = {
  // ---- workspaces: what ? opens when nothing more specific is in front of you
  'workspace:setup': t('setup-wcs'),
  'workspace:design': t('sketch-entry'),
  'workspace:sketch': t('sketch-entry'),
  'workspace:model': t('model-workspace-tour'),
  'workspace:toolpath': t('toolpath-view'),
  'workspace:simulate': t('stock-simulation'),
  'workspace:control': t('control-tab-overview'),

  // ---- the fallbacks: a whole family with no section of its own yet
  'command:*': fallback('ui-tour'),
  'command:model.*': fallback('model-workspace-tour'),
  'command:setup.*': fallback('setup-wcs'),
  'command:sketch.*': fallback('sketch-entry'),
  'command:operation.*': fallback('creating-operations'),
  'command:toolpath.*': fallback('toolpath-view'),
  'command:simulate.*': fallback('stock-simulation'),
  'command:control.*': fallback('control-tab-overview'),
  'command:view.*': fallback('viewport-navigation'),
  'card:*': fallback('properties-panel'),
  'show:*': fallback('visibility-toggles'),
  'object:*': fallback('design-tree'),

  // ---- app, files and libraries
  'command:home.start': t('projects-save-open'),
  'command:edit.*': t('undo'),
  'command:help.*': t('ui-tour'),
  'command:settings.open': t('settings-tour'),
  'command:machine.open': t('machine-library'),
  'command:machine.openDefinition': t('machine-definition-catalog'),
  'command:machine.placeKit': t('fixture-stack-cam-grid'),
  'command:tools.open': t('tool-library'),
  'command:shop.open': t('workholding'),
  'command:view.showCard': t('visibility-toggles'),

  // ---- Setup
  'command:setup.import': t('import-step'),
  'command:setup.importSolid': t('import-step'),
  'command:setup.importFlat': t('import-dxf-svg'),
  'command:setup.enterNest': t('nest-create'),
  'command:setup.nest.*': t('nest-create'),
  'command:setup.workholding.*': t('workholding'),
  'command:setup.newSetup': t('setup-wcs'),
  'command:setup.flipSide': t('setup-wcs'),
  'command:setup.workOrigin': t('wcs-origin-placement'),
  'command:setup.newBed': t('fixture-stack-cam-grid'),
  'command:setup.machineKit': t('fixture-stack-cam-grid'),
  'command:setup.tableGrid': t('fixture-stack-cam-grid'),
  'command:setup.stock': t('stocks-auto-fixed'),
  'command:setup.stock.*': t('stocks-auto-fixed'),
  'command:setup.linkPart': t('stock-membership'),
  'card:setup-work-origin': t('wcs-origin-placement'),
  'card:setup-nest': t('nest-edit-explode'),
  'card:setup-nest-summary': t('nesting-overview'),
  'card:setup-bed': t('fixture-stack-cam-grid'),
  'card:setup-table-gear': t('workholding'),
  'card:setup-hold-down': t('workholding'),
  'card:setup-part-link': t('stock-membership'),
  'card:setup-project': t('projects-save-open'),
  'object:project.rename': t('projects-save-open'),
  'object:project.info': t('projects-save-open'),
  'object:project.close': t('projects-save-open'),
  'card:setup-setup': t('setup-wcs'),
  'card:setup-stock': t('stocks-auto-fixed'),
  'object:bed.*': t('fixture-stack-cam-grid'),
  'object:setupRow.*': t('setup-wcs'),
  'object:setupRow.editOrigin': t('wcs-origin-placement'),
  'object:setupRow.editStock': t('stocks-auto-fixed'),
  'object:setupRow.newOperation': t('creating-operations'),
  'object:partLink.*': t('stock-membership'),
  'object:part.moveToStock': t('stock-membership'),
  'object:part.addToActiveSetup': t('stock-membership'),
  'object:part.markWorkholding': t('workholding'),
  'object:part.editInSketch': t('sketch-entry'),
  'object:part.chooseBodySplit': t('multi-body-step'),
  'object:part.renameModel': t('edit-import-as-model'),
  'object:part.deleteModel': t('edit-import-as-model'),
  'object:design.editPart': t('model-imported-parts'),
  'object:design.copyToEdit': t('model-imported-parts'),
  'command:design.revert': t('model-imported-parts'),
  'object:tableGear.*': t('workholding'),
  'object:gear.*': t('workholding'),
  'object:holdDown.*': t('workholding'),
  'object:object.*': t('visibility-toggles'),
  'object:object.openProperties': t('properties-panel'),
  'object:layer.convertToModel': t('convert-to-model'),
  'object:layer.editInSketch': t('sketch-entry'),
  'object:part.*': t('design-tree'),
  'object:parts.*': t('design-tree'),
  'object:folder.*': t('design-tree'),
  'object:layer.*': t('design-tree'),
  'object:loop.*': t('design-tree'),
  'object:part.hide': t('visibility-toggles'),
  'object:part.show': t('visibility-toggles'),
  'card:setup-part': t('properties-panel'),
  'card:setup-selection': t('properties-panel'),
  'card:setup-model-part': t('properties-panel'),
  'card:setup-layer': t('properties-panel'),
  'card:setup-summary': t('properties-panel'),

  // ---- Sketch (Design)
  'command:sketch.import': t('import-dxf-svg'),
  'command:sketch.new': t('sketch-entry'),
  'command:sketch.tool.*': t('sketch-draw-tools'),
  'command:sketch.tool.trim': t('sketch-modify-tools'),
  'command:sketch.tool.split': t('sketch-modify-tools'),
  'command:sketch.tool.extend': t('sketch-modify-tools'),
  'command:sketch.tool.offset': t('sketch-modify-tools'),
  'command:sketch.tool.mirror': t('sketch-modify-tools'),
  'command:sketch.tool.move': t('sketch-modify-tools'),
  'command:sketch.tool.rotate': t('sketch-modify-tools'),
  'command:sketch.tool.scale': t('sketch-modify-tools'),
  'command:sketch.tool.pattern*': t('sketch-modify-tools'),
  'command:sketch.tool.fillet': t('sketch-fillet-chamfer'),
  'command:sketch.tool.chamfer': t('sketch-fillet-chamfer'),
  'command:sketch.tool.text': t('sketch-text'),
  'command:sketch.tool.smartDimension': t('sketch-dimensions'),
  'command:sketch.tool.project': t('project-use'),
  'command:sketch.constraint.*': t('sketch-constraints'),
  'command:sketch.glyphs': t('sketch-constraints'),
  'command:sketch.construction': t('construction-geometry'),
  'command:sketch.reference': t('project-use'),
  'command:sketch.pierce': t('project-use'),
  'command:sketch.measure': t('sketch-measure'),
  'command:sketch.image': t('reference-image-calibration'),
  'command:sketch.finish': t('finish-and-bake'),
  'command:sketch.cancel': t('finish-and-bake'),
  'command:sketch.face.cancel': t('finish-and-bake'),
  'command:sketch.block.*': t('sketch-blocks'),
  'card:sketch.card': t('sketch-entry'),
  'card:sketch.none': t('sketch-entry'),
  'card:sketch-import.import': t('import-dxf-svg'),
  'card:sketch-import.fitArcs': t('geometry-cleanup'),

  // ---- Model
  'command:model.newSketch': t('model-sketch-plane-face'),
  'command:model.reattachFace': t('model-sketch-plane-face'),
  'command:model.extrude': t('extrude'),
  'command:model.revolve': t('revolve-sweep-loft'),
  'command:model.sweep': t('revolve-sweep-loft'),
  'command:model.loft': t('revolve-sweep-loft'),
  'command:model.combine': t('booleans-3d'),
  'command:model.pushPull': t('push-pull'),
  'command:model.fillet': t('fillet-chamfer-3d'),
  'command:model.chamfer': t('fillet-chamfer-3d'),
  'command:model.shell': t('shell-draft-hole'),
  'command:model.draft': t('shell-draft-hole'),
  'command:model.hole': t('shell-draft-hole'),
  'command:model.moveHole': t('defeature-resize-hole'),
  'command:model.resizeHole': t('defeature-resize-hole'),
  'command:model.defeature': t('defeature-resize-hole'),
  'command:model.editFeature': t('feature-tree-history'),
  'command:model.undo': t('undo'),
  'command:model.redo': t('undo'),
  'command:model.importStep': t('model-imported-parts'),
  'command:model.exportStep': t('model-stl-export'),
  'command:model.exportStl': t('model-stl-export'),
  'command:model.form': t('form-workspace'),
  'command:model.form.*': t('form-workspace'),
  'command:model.enterMode.form': t('form-workspace'),
  'command:model.relief': t('model-relief'),
  'command:model.relief.*': t('model-relief'),
  'command:model.enterMode.relief': t('model-relief'),
  // Design tree (11-01) and the ribbon's Inspect group: each has its own topic
  'command:model.appearance': t('appearance-visibility'),
  'command:model.section': t('appearance-visibility'),
  'command:model.measure': t('measure-mass'),
  'command:model.mass': t('measure-mass'),
  'command:model.parameters': t('model-parameters'),
  // Design's Image button is the same picker and insert as Sketch > Image
  'command:model.image': t('reference-image-calibration'),
  // B-06 (a): Body copies on the Model ribbon has its own section in the workspace tour
  'command:model.bodyCopies': t('model-workspace-tour', 'body-copies'),
  'card:model-feature': t('feature-tree-history'),
  'show:model-*': t('appearance-visibility'),

  // ---- Toolpath and Post
  'command:operation.create': t('creating-operations'),
  'command:operation.create.face': t('face-op'),
  'command:operation.create.contour2d': t('contour'),
  'command:operation.create.pocket2d': t('pocket'),
  'command:operation.create.adaptiveClearing2d': t('adaptive-clearing'),
  'command:operation.create.drill': t('drill'),
  'command:operation.create.bore': t('bore'),
  'command:operation.create.threadMill': t('thread-milling'),
  'command:operation.create.engrave': t('engrave'),
  'command:operation.create.vcarve': t('vcarve'),
  'command:operation.create.chamfer': t('chamfer-op'),
  'command:operation.create.adaptive3d': t('adaptive-3d'),
  'command:operation.create.parallel3d': t('parallel-3d'),
  'command:operation.create.pencil3d': t('pencil-3d'),
  'command:operation.create.scallop3d': t('scallop-3d'),
  'command:operation.create.steepShallow3d': t('steep-shallow-3d'),
  'command:operation.create.waterline3d': t('waterline-3d'),
  'command:operation.create.pattern': t('pattern-op'),
  'command:toolpath.newOperation': t('creating-operations'),
  'command:toolpath.generate': t('first-toolpath'),
  'command:toolpath.generateAll': t('first-toolpath'),
  'command:toolpath.playJob': t('simulation-playback'),
  'command:toolpath.exitPlay': t('simulation-playback'),
  'command:toolpath.post': t('post-basics'),
  'command:post.*': t('post-basics'),
  'command:post.importPost': t('post-options'),
  'command:post.sharePost': t('post-options'),
  'command:post.savePostAs': t('post-options'),
  'command:post.sendToControl': t('control-run-job'),
  'card:operation-card.*': t('creating-operations'),
  'card:operation-card.playing': t('simulation-playback'),
  'card:post-card': t('post-basics'),
  'card:toolpath-setup': t('setup-wcs'),
  'card:toolpath-stock': t('stocks-auto-fixed'),
  'card:toolpath-folder-summary': t('operation-folders'),
  'card:toolpath-setup-summary': t('properties-panel'),
  'card:toolpath-setup-selection': t('properties-panel'),
  'card:toolpath-setup-part': t('properties-panel'),
  'card:toolpath-setup-model-part': t('properties-panel'),
  'card:toolpath-setup-layer': t('properties-panel'),
  'card:toolpath-setup-part-link': t('stock-membership'),
  'card:toolpath-setup-nest-summary': t('nesting-overview'),
  'card:toolpath-setup-table-gear': t('workholding'),
  'card:toolpath-setup-hold-down': t('workholding'),
  'object:operation.*': t('operation-folders'),
  'object:operation.edit': t('creating-operations'),
  'object:operation.generateOne': t('first-toolpath'),
  'show:toolpath-role-*': t('toolpath-view'),

  // ---- Simulate
  'command:simulate.playPause': t('simulation-playback'),
  'command:simulate.rewind': t('simulation-playback'),
  'command:simulate.skipEnd': t('simulation-playback'),
  'command:simulate.speed': t('simulation-playback'),
  'command:simulate.slower': t('simulation-playback'),
  'command:simulate.faster': t('simulation-playback'),
  'command:simulate.stockRemoval': t('stock-simulation'),
  'command:simulate.cutStock': t('stock-simulation'),
  'command:simulate.compare': t('stock-simulation'),
  'command:simulate.target': t('stock-simulation'),
  'command:simulate.section': t('sim-accuracy'),
  'command:simulate.contact': t('sim-accuracy'),
  'command:simulate.deviation': t('sim-accuracy'),
  'command:simulate.cycleTime': t('cut-time'),
  'command:simulate.modeToolpaths': t('viewer-modes'),
  'command:simulate.modeSimulate': t('viewer-modes'),
  'card:simulation': t('stock-simulation'),
  'show:simMove*': t('toolpath-view'),
  'show:sim*': t('stock-simulation'),

  // ---- Control
  'command:control.view.main': t('control-tab-overview'),
  'command:control.arrange': t('control-tab-overview'),
  'command:control.view.offsets': t('work-offsets'),
  'command:control.view.probing': t('probing-tab'),
  'command:control.view.routines': t('probe-routines'),
  'command:control.view.machine': t('machine-definition-catalog'),

  // ---- the 3D view
  'object:view.*': t('viewport-navigation'),
  'object:view.hide.*': t('visibility-toggles'),
  'object:view.show.*': t('visibility-toggles'),
  'show:view-*': t('visibility-toggles'),
  'show:view-height-planes': t('height-planes-viewport'),
  'show:view-seed': t('nesting-overview'),

  // ---- codes: a machine alarm opens its own row of the alarm table (an alarm with no number, or a
  // number the table does not know, opens its "No number" row)
  'code:ALARM*': t('machine-alarms', 'alarm-other'),
  ...Object.fromEntries(Object.keys(GRBL_ALARM_MESSAGES).map(n => [`code:ALARM:${n}`, t('machine-alarms', `alarm-${n}`)])),
}

/**
 * The controls whose Help is still only their workspace's overview. The helpTopics.m3fh test
 * fails when a control resolves by fallback and is not listed here, and when a listed control has
 * its own section now (remove it): the list only shrinks.
 */
export const OWED_HELP: readonly HelpKey[] = [
  'card:sketch-import.derive',
  'card:sketch-import.export',
  'command:control.view.tools',
  'command:model.anglePlane',
  'command:model.axis',
  'command:model.debugExport',
  'command:model.drawing.angle',
  'command:model.drawing.balloon',
  'command:model.drawing.callout',
  'command:model.drawing.detail',
  'command:model.drawing.diameter',
  'command:model.drawing.exportDxf',
  'command:model.drawing.exportDxfLogo',
  'command:model.drawing.exportPdf',
  'command:model.drawing.linear',
  'command:model.drawing.radius',
  'command:model.drawing.redo',
  'command:model.drawing.sizeA4',
  'command:model.drawing.sizeLetter',
  'command:model.drawing.undo',
  'command:model.enterMode.drawing',
  'command:model.featurePattern',
  'command:model.midplane',
  'command:model.mirror',
  'command:model.plane',
  'command:model.planeEdgeNormal',
  'command:model.planePointParallel',
  'command:model.planeThrough',
  'command:model.planeTwoEdges',
  'command:model.point',
  'command:model.tangentPlane',
  'command:operation.create.operatorStop',
  'command:operation.create.runMacro',
  'command:operation.create.slot',
  'command:setup.place.dropToFloor',
  'command:setup.place.layOnFace',
  'command:setup.place.move',
  'command:setup.place.rotate',
  'command:setup.place.settle',
  'command:simulate.setupSheet',
  'command:sketch.delete',
  'command:sketch.export',
  'command:toolpath.operatorStop',
  'command:toolpath.runMacro',
  'command:view.clearSelection',
  'command:view.selectionMenu',
  'command:view.selectionMenuKey',
  'object:designHome.configurations',
  'object:designHome.delete',
  'object:designHome.duplicate',
  'object:designHome.open',
  'object:designHome.placeInSetup',
  'object:designHome.rename',
  'object:quickAccess.pin',
  'object:quickAccess.unpin',
  'show:toolpath-roughing-preview',
]

/** The rule that answers `key`: the exact one, else the longest `*` rule whose prefix matches. */
function ruleFor(key: string): Rule | undefined {
  const exact = HELP_TOPIC_MAP[key]
  if (exact !== undefined) return exact
  let best: { length: number; rule: Rule } | undefined
  for (const [pattern, rule] of Object.entries(HELP_TOPIC_MAP)) {
    if (!pattern.endsWith('*')) continue
    const prefix = pattern.slice(0, -1)
    if (key.startsWith(prefix) && (best === undefined || prefix.length > best.length)) best = { length: prefix.length, rule }
  }
  return best?.rule
}

/** The key of a machine alarm: `code:ALARM:2`, or `code:ALARM` for one with no number. */
export function alarmKey(code: number | null): HelpKey {
  return code === null ? 'code:ALARM' : `code:ALARM:${code}`
}

/** The Help section for a control or code, or undefined when the map has no rule for its kind. */
export function helpFor(key: HelpKey): (HelpRef & { readonly fallback: boolean }) | undefined {
  const rule = ruleFor(key)
  if (rule === undefined) return undefined
  return { topic: rule.topic, ...(rule.anchor === undefined ? {} : { anchor: rule.anchor }), fallback: rule.fallback === true }
}

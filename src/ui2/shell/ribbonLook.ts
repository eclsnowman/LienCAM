// WO-3320: how each ribbon button looks (spec 6.2): its icon, and whether it is one of its group's
// main tools or a less used one. Full-size ribbon (11-01): every ribbon button is full size,
// icon over label, never a stacked mini button. When the band runs out of room, a group's less used
// tools move into the group's caption drop-down (right to left), then whole groups fold; no button
// ever shrinks. A lane that sets `icon` on its own action wins; a lane's `form: 'small'` marks the
// tool less used. Otherwise this table, then the command's icon (the table first, because buttons
// that share one command, like the operation grid, each need their own icon). Keys are command ids,
// or action ids for actions that share a command (the operation grid) or have none. A button with
// no icon from the set draws its label alone, at full size.
import type { CommandSpec, IconId } from '../../commands/types'
import { UI2_ICON_IDS } from '../../components/icons/ui2'
import type { RibbonActionSpec } from '../registry/types'

interface Look {
  readonly icon?: IconId
  /** One of the group's less used tools: the first to move into the caption drop-down. */
  readonly more?: boolean
}

const main = (icon?: IconId): Look => ({ icon })
const less = (icon?: IconId): Look => ({ icon, more: true })

const LOOK: Readonly<Record<string, Look>> = {
  // shell table (./ribbon.ts) until the lanes take its groups over
  'new-setup': main('setup-new'),
  machine: less('machine-kit'),
  nest: less('nest'),

  // main = a group's main tools; less = its less used ones (the M1 pictures' small buttons)
  // Setup (M1 1-setup): Setup, Stock and Workholding main; Import main, its three kinds less
  'setup.newSetup': main('setup-new'),
  'setup.workOrigin': main('work-origin'),
  'setup.flipSide': main('flip-side'),
  'setup.stock.model': main('stock-model'),
  'setup.workholding.vise': main('vise'),
  'setup.workholding.clamp': main('clamps'),
  'setup.import': main('import-part'),
  'setup.importSolid': less('step-file'),
  'setup.importFlat': less('import-flat'),
  'setup.enterNest': less('nest'),
  'setup.place.move': less('place-move'),
  'setup.place.rotate': less('place-rotate'),
  'setup.place.dropToFloor': less('drop-floor'),
  'setup.place.layOnFace': less('lay-face'),
  'setup.place.settle': less('settle'),
  'setup.workholding.seat': less('seat-vise'),
  'setup.workholding.mark': less('mark-workholding'),
  'setup.workholding.placeAnother': less('place-another'),
  'setup.nest.pickParts': main('nest-pick'),
  'setup.nest.addPart': less('nest-add-dxf'),
  'setup.nest.calculate': main('nest-calc'),
  'setup.nest.accept': less('nest-accept'),

  // Sketch: import, derive and fit arcs (WO-3309; M1 places them in Sketch)
  'sketch.import': less('dxf'),
  'sketch-import.derive': less('section-derive'),
  'sketch-import.fit-arcs': less('fit-arcs'),
  // WO-3383: every Sketch tool its own flat (spec 8.0, one drawing per command); main() = no change in size
  'sketch.tool.rectCenter': main('rect-center'),
  'sketch.tool.circle3pt': main('circle-3pt'),
  'sketch.tool.arcTangent': main('arc-tangent'),
  'sketch.tool.arcCenter': main('arc-center'),
  'sketch.tool.ellipseArc': main('ellipse-arc'),
  'sketch.tool.conic': main('conic'),
  'sketch.tool.splineControl': main('spline-control'),
  'sketch.tool.bezier': main('bezier'),
  'sketch.tool.slotArc': main('slot-arc'),
  'sketch.tool.project': main('sketch-project'),
  'sketch.tool.patternLinear': main('sketch-pattern-linear'),
  'sketch.tool.patternCircular': main('sketch-pattern-circular'),
  'sketch.tool.patternPath': main('sketch-pattern-path'),

  // Model (M1 3-model): New sketch big; Create and Modify three big over small; Construct small;
  // Inspect Measure big over small
  'sketch.new': main('new-sketch'),
  'model.newSketch': main('new-sketch'),
  'model.extrude': main('extrude'),
  'model.revolve': main('revolve'),
  'model.hole': main('hole'),
  'model.sweep': less('sweep'),
  'model.loft': less('loft'),
  'model.combine': less('boolean'),
  'model.featurePattern': less('feature-pattern'),
  'model.bodyCopies': less('body-copies'),
  'model.fillet': main('fillet'),
  'model.chamfer': main('chamfer'),
  'model.pushPull': main('push-pull'),
  'model.shell': less('shell'),
  'model.draft': less('draft'),
  'model.defeature': less('defeature'),
  // review B-06: body Mirror, the last of Modify's less used tools
  'model.mirror': less('body-mirror'),
  'model.moveHole': less('move-hole'),
  'model.resizeHole': less('resize-hole'),
  'model.plane': main('plane'),
  'model.axis': less('axis'),
  'model.point': less('point-3d'),
  'model.image': less('ref-image'),
  'model.midplane': main('plane-mid'),
  'model.anglePlane': main('plane-angle'),
  'model.planeThrough': main('plane-through'),
  'model.tangentPlane': main('plane-tangent'),
  // LATER-6: the three more ways to make a plane, in the Plane button's drop-down
  'model.planeTwoEdges': main('plane-edges'),
  'model.planePointParallel': main('plane-point'),
  'model.planeEdgeNormal': main('plane-normal'),
  'design.importPart': main('part-import'),
  'model.measure': main('measure-3d'),
  'model.section': less('section'),
  'model.mass': less('mass'),
  'model.appearance': less('appearance'),
  'model.parameters': less('parameters'),
  'model.enterMode.form': less('form'),
  'model.enterMode.relief': less('relief'),
  'model.enterMode.drawing': less('drawing'),
  'model.form.finish': main('form-finish'),
  'model.relief.apply': main('relief-apply'),
  'model.drawing.linear': less('dim-linear'),
  'model.drawing.angle': less('dim-angle'),
  'model.drawing.radius': less('dim-radius'),
  'model.drawing.diameter': less('dim-diameter'),
  'model.drawing.balloon': main('balloon'),
  'model.drawing.callout': less('hole-callout'),
  'model.drawing.detail': less('detail-view'),
  'model.drawing.exportPdf': less('export-pdf'),
  'model.drawing.sizeLetter': main('sheet-letter'),
  'model.drawing.sizeA4': main('sheet-a4'),
  'model.drawing.exportDxf': main('export-dxf'),
  'model.drawing.exportDxfLogo': main('export-dxf-logo'),
  'model.drawing.undo': main('drawing-undo'),
  'model.drawing.redo': main('drawing-redo'),
  // The owner 11-14 (narrower Form ribbon): Insert loop and Crease are everyday sub-D tools and stay
  // buttons; Insert point, Weld close and Unweld go into Topology's drop-down first
  'model.form.crease': main('form-crease'),
  'model.form.insertLoop': main('form-loop'),
  'model.form.flatten': less('form-flatten'),
  // WO-3383 (review B-07): every Form and Relief tool draws its own solid; main() = no change in size
  'model.form.starterBox': main('form-box'),
  'model.form.starterCylinder': main('form-cylinder'),
  'model.form.starterSphere': main('form-sphere'),
  'model.form.starterTorus': main('form-torus'),
  'model.form.starterPlane': main('form-plane'),
  'model.form.starterPipe': main('form-pipe'),
  'model.form.starterExtrude': main('form-extrude'),
  'model.form.starterRevolve': main('form-revolve'),
  'model.form.starterLoft': main('form-loft'),
  'model.form.starterFace': main('form-face'),
  'model.form.starterBody': main('form-from-body'),
  'model.form.transformTranslate': main('form-move'),
  'model.form.transformRotate': main('form-rotate'),
  'model.form.transformScale': main('form-scale'),
  'model.form.straighten': main('form-straighten'),
  'model.form.makeUniform': main('form-uniform'),
  'model.form.pull': main('form-pull'),
  'model.form.uncrease': main('form-uncrease'),
  'model.form.insertPoint': less('form-insert-point'),
  'model.form.addFace': main('form-add-face'),
  'model.form.faceChain': main('form-face-chain'),
  'model.form.subdivide': main('form-subdivide'),
  'model.form.weld': main('form-weld'),
  'model.form.weldClose': less('form-weld-close'),
  'model.form.unweld': less('form-unweld'),
  'model.form.selectLoop': main('form-select-loop'),
  'model.form.selectRing': main('form-select-ring'),
  'model.form.selectGrow': main('form-select-grow'),
  'model.form.selectShrink': main('form-select-shrink'),
  'model.form.selectAll': main('form-select-all'),
  'model.form.deleteFaces': main('form-delete-faces'),
  'model.form.fillHole': main('form-fill-hole'),
  'model.form.bridge': main('form-bridge'),
  'model.form.thicken': main('form-thicken'),
  // The owner 11-14: Mirror X, Y and Z stay buttons; Circular, Between and Duplicate trim into Symmetry's drop-down first
  'model.form.mirrorX': main('form-mirror'),
  'model.form.mirrorY': main('form-mirror-y'),
  'model.form.mirrorZ': main('form-mirror-z'),
  'model.form.circular': less('form-circular'),
  'model.form.mirrorSelection': less('form-mirror-between'),
  'model.form.mirrorDuplicate': less('form-mirror-duplicate'),
  'model.form.displayCage': main('form-show-cage'),
  'model.form.displayBoth': main('form-show-both'),
  'model.form.displaySmooth': main('form-show-smooth'),
  'model.form.undo': main('form-undo'),
  'model.form.redo': main('form-redo'),
  'model.relief.openImage': main('relief-image'),
  'model.relief.pickFace': main('relief-pick-face'),
  'model.relief.fit': main('relief-fit'),
  'model.relief.raise': main('relief-raise'),
  'model.relief.emboss': main('relief-emboss'),
  'model.relief.engrave': main('relief-engrave'),
  'model.relief.invert': main('relief-invert'),
  'model.relief.auto': main('relief-auto'),
  'model.relief.mapHeight': main('relief-map-height'),
  'model.relief.mapShaded': main('relief-map-shaded'),

  // Toolpath (M1 4-toolpath): five big 2D operations over small; Parallel and Waterline big;
  // Generate big
  'new-face': main('face'),
  'new-adaptive_clearing_2d': main('adaptive'),
  'new-pocket_2d': main('pocket'),
  'new-contour_2d': main('contour'),
  'new-drill': main('drill'),
  'new-chamfer': less('chamfer-op'),
  'new-engrave': less('engrave'),
  'new-vcarve': less('vcarve'),
  'new-thread_mill': less('thread'),
  'new-bore': less('bore'),
  'new-pattern': less('pattern-op'),
  'new-parallel_3d': main('parallel'),
  'new-waterline_3d': main('waterline'),
  'new-adaptive_3d': main('adaptive-3d'),
  'new-scallop_3d': less('scallop'),
  'new-pencil_3d': less('pencil'),
  'new-steep_shallow_3d': less('steep'),
  'toolpath.operatorStop': less('op-stop'),
  'toolpath.runMacro': less('macro'),
  'toolpath.generate': main('generate'),
  'toolpath.generateAll': main('generate-all'),
  'toolpath.feeds': main('feeds'),
  'simulate.modeSimulate': main('simulate'),
  'sketch-input.open': main('use-sketch'),
  'post.importPost': less('post-import'),
  'post.sharePost': less('post-share'),
  'post.savePostAs': less(),
  'toolpath.post': main('post-share'),
  'post.export': less('copy-code'),
  'post.setupSheet': less('setup-sheet'),
  'post.sendToControl': less('send-control'),

  // Simulate (M1 5-simulate): every tool big
  // Owner 2026-11-09: upright outlined transport, as in the bottom PLAYBACK strip.
  'simulate.playPause': main('step-next'),
  'simulate.skipEnd': main('step-last'),
  'simulate.faster': main('speed'),
  'simulate.rewind': less('step-first'),
  'simulate.slower': less('speed'),
  'simulate.stockRemoval': less('stock-removal'),
  'simulate.cutStock': less('cut-stock'),
  'simulate.compare': less('compare'),
  'simulate.target': less('sim-target'),
  'simulate.section': main('sim-section'),
  'simulate.deviation': main('deviation'),
  'simulate.collisions': main('collisions'),
  'simulate.cycleTime': main('cycle-time'),
  'simulate.setupSheet': main('setup-sheet'),
}

export const RIBBON_LOOK: ReadonlyMap<string, Look> = new Map(Object.entries(LOOK))
// The owner-approved transport outlines are kit glyphs rather than projected command solids.
const drawn = new Set([...UI2_ICON_IDS, 'step-first', 'step-next', 'step-last'])

export interface RibbonButtonLook {
  readonly icon?: IconId
  /** Always full size (icon over label). */
  readonly form: 'big'
  /** One of the group's less used tools (moves into the caption drop-down first). */
  readonly more: boolean
}

/** The icon one ribbon button draws with, and whether it is a less used tool. */
export function ribbonLook(action: RibbonActionSpec, command: CommandSpec | undefined): RibbonButtonLook {
  const row = (action.commandId === undefined ? undefined : RIBBON_LOOK.get(action.commandId)) ?? RIBBON_LOOK.get(action.id)
  const icon = [action.icon, row?.icon, command?.icon].find(id => id !== undefined && drawn.has(id))
  const more = action.form === 'small' || (action.form !== 'big' && row?.more === true)
  return { icon, form: 'big', more }
}

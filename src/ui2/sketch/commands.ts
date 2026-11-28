// WO-3299: every Sketch ribbon button as a command-registry command (M2-PLAN standard 6). The
// ribbon's group components only lay the buttons out (split buttons, menus, which tool is lit);
// each button runs its command here, and its unavailable look and reason are this command's
// availability(). Command search, shortcuts and tooltips read the same declarations. Each command
// works on the active session, a CAM sketch or a sketch on a model plane or face, through the
// shared sketcher engine and that host's overlay port.
import { READY, type Availability, type CommandId, type CommandSpec } from '../../commands/types'
import type { MessageKey } from '../../notices/types'
import { useCamStore } from '../../store'
import { sketcherTools, sketcherToolStore } from '../../lib/sketch/sketcher'
import { piercePointForSelection, planConstraintForSelection } from '../../lib/sketch/constraintActions'
import type { SketchConstraintKind } from '../../lib/sketch/types'
import type { SketchToolId } from '../../lib/sketch/tools/toolMachine'
import { sketchSessionStore } from '../../components/model3d/workbench/sketchSessionStore'
import { insertReferenceImage2dFile } from '../../components/panels/sketch/ReferenceImage2d'
import {
  ARRANGE_TOOLS, CONSTRAINTS, CREATE_FAMILIES, DIMENSION_TOOL, MODIFY_TOOLS, PATTERN_FAMILY, PROJECT_TOOL, type SketchTool,
} from './tools'
import { pickReferenceImage } from './pickImage'
import { hostCommands, portFor, sketchViewNow, startNewSketch, toggleGlyphs, type SketchHost } from './session'

const own = (key: string) => `ui2-sketch.wo3299:${key}` as MessageKey
const wb = (key: string) => `sketch-and-model-workbench:${key}` as MessageKey

/** Command ids are '<area>.<verb>' in camelCase segments: 'rect-corner' -> 'rectCorner'. */
const camel = (id: string) => id.replace(/[-_]([a-z0-9])/g, (_, c: string) => c.toUpperCase())
export const toolCommand = (id: SketchToolId): CommandId => `sketch.tool.${camel(id)}`
export const constraintCommand = (kind: SketchConstraintKind): CommandId => `sketch.constraint.${camel(kind)}`

export const CMD = {
  newSketch: 'sketch.new',
  construction: 'sketch.construction',
  delete: 'sketch.delete',
  reference: 'sketch.reference',
  pierce: 'sketch.pierce',
  glyphs: 'sketch.glyphs',
  measure: 'sketch.measure',
  image: 'sketch.image',
  finish: 'sketch.finish',
  cancel: 'sketch.cancel',
  faceCancel: 'sketch.face.cancel',
  blockFinish: 'sketch.block.finish',
  blockCancel: 'sketch.block.cancel',
} as const satisfies Record<string, CommandId>

/** An existing reason the app already words, carried as-is (rule 11: no new refusal). */
function because(reason: string): Availability {
  return { ready: false, reason: own('reason'), params: { reason } }
}

const NO_SKETCH: Availability = { ready: false, reason: wb('SketchToolbox.noActiveSketch2') }

const host = (): SketchHost | null => sketchViewNow()?.host ?? null

/** Ready with a session open; otherwise the reason today's toolbox gives. */
const inSession = (): Availability => (host() === null ? NO_SKETCH : READY)

/** The insert for a host: CAM's own; a model session's once its page has published one. */
export function imageInsertFor(h: SketchHost | null): ((file: File) => Promise<unknown>) | undefined {
  if (h === 'cam') return file => insertReferenceImage2dFile(file)
  if (h === 'model') return hostCommands('model')?.insertReferenceImage
  return undefined
}

const toolSpec = (t: SketchTool, group: string): CommandSpec => ({
  id: toolCommand(t.id),
  labelKey: t.labelKey,
  icon: t.icon,
  place: 'sketch',
  group,
  kind: 'choice',
  repeatable: true,
  availability: () => READY,
  isOn: () => sketcherToolStore.getState().tool === t.id,
  // review B-12: pressing the armed tool starts it again (it turned it off, so a first line could
  // quietly not draw); Escape is the way back to Select
  run: () => sketcherTools.armTool(t.id),
})

const constraintSpecs: CommandSpec[] = CONSTRAINTS.map(c => ({
  id: constraintCommand(c.kind),
  labelKey: c.labelKey,
  icon: c.icon,
  place: 'sketch',
  group: 'constrain',
  kind: 'momentary',
  availability: () => {
    const view = sketchViewNow()
    if (view?.sketch == null) return NO_SKETCH
    const plan = planConstraintForSelection(view.sketch, [...view.selectedIds], c.kind)
    return plan.ok ? READY : because(plan.reason)
  },
  run: () => { const h = host(); if (h) portFor(h).applyConstraint(c.kind) },
}))

function selectedDimensions(): string[] {
  const view = sketchViewNow()
  if (view?.sketch == null) return []
  const sketch = view.sketch
  return view.selectedIds.filter(id => sketch.dimensions.some(d => d.id === id))
}

function pierceAvailability(): Availability {
  const view = sketchViewNow()
  if (view?.host !== 'model' || view.sketch === null) return NO_SKETCH
  const plan = piercePointForSelection(view.sketch, [...view.selectedIds])
  return plan.ok ? READY : because(plan.reason)
}

export const SKETCH_COMMANDS: readonly CommandSpec[] = [
  {
    id: CMD.newSketch, labelKey: own('newSketch'), place: 'sketch', group: 'sketches', kind: 'momentary',
    availability: () => READY, run: startNewSketch,
  },
  ...CREATE_FAMILIES.flatMap(f => f.tools.map(t => toolSpec({ ...t, icon: t.icon ?? f.icon }, 'create'))),
  ...MODIFY_TOOLS.map(t => toolSpec(t, 'modify')),
  {
    id: CMD.construction, labelKey: wb('SketchToolbox.construction'), icon: 'construction', place: 'sketch', group: 'modify', kind: 'latched',
    availability: () => READY,
    isOn: () => sketcherToolStore.getState().constructionMode,
    run: () => sketcherTools.toggleConstruction(),
  },
  {
    id: CMD.delete, labelKey: wb('SketchToolbox.delete'), icon: 'delete', place: 'sketch', group: 'modify', kind: 'momentary',
    availability: () => ((sketchViewNow()?.selectedIds.length ?? 0) > 0 ? READY : { ready: false, reason: wb('SketchToolbox.deleteSelectEntitiesFirst') }),
    run: () => { const h = host(); if (h) portFor(h).deleteSelection() },
  },
  ...[...ARRANGE_TOOLS, ...PATTERN_FAMILY.tools].map(t => toolSpec(t, 'arrange')),
  toolSpec(DIMENSION_TOOL, 'constrain'),
  ...constraintSpecs,
  {
    id: CMD.reference, labelKey: wb('SketchToolbox.reference'), icon: 'reference', place: 'sketch', group: 'constrain', kind: 'momentary',
    availability: () => (selectedDimensions().length > 0 ? READY : { ready: false, reason: wb('SketchToolbox.referenceSelectADimensionLabelFirst') }),
    run: () => { const h = host(); if (h) for (const id of selectedDimensions()) portFor(h).toggleDimensionDriving(id) },
  },
  {
    id: CMD.pierce, labelKey: wb('WorkbenchToolRail.pierce'), icon: 'project', place: 'model', group: 'constrain', kind: 'latched',
    repeatable: true,
    availability: pierceAvailability,
    isOn: () => sketcherToolStore.getState().tool === 'project' && sketcherTools.piercePending() !== null,
    run: () => sketcherTools.beginPierce(),
  },
  {
    id: CMD.glyphs, labelKey: own('glyphs'), icon: 'glyphs', place: 'sketch', group: 'constrain', kind: 'latched',
    availability: inSession,
    isOn: () => sketchViewNow()?.glyphsVisible ?? true,
    run: () => { const h = host(); if (h) toggleGlyphs(h) },
  },
  {
    id: CMD.measure, labelKey: wb('SketchToolbox.measure'), icon: 'measure', place: 'sketch', group: 'inspect', kind: 'latched',
    availability: () => READY,
    isOn: () => sketcherToolStore.getState().measureOpen,
    run: () => sketcherTools.toggleMeasure(),
  },
  toolSpec(PROJECT_TOOL, 'insert'),
  {
    id: CMD.image, labelKey: own('image'), icon: 'sketch-image', place: 'sketch', group: 'insert', kind: 'momentary',
    availability: inSession,
    run: () => { const insert = imageInsertFor(host()); if (insert) pickReferenceImage(insert) },
  },
  {
    id: CMD.finish, labelKey: wb('SketchChrome.finish'), icon: 'finish', place: 'sketch', group: 'exit', kind: 'momentary',
    availability: inSession,
    run: () => { const h = host(); if (h) hostCommands(h)?.finish() },
  },
  {
    id: CMD.cancel, labelKey: wb('SketchChrome.cancel'), icon: 'cancel', place: 'sketch', group: 'exit', kind: 'momentary',
    availability: inSession,
    run: () => { const h = host(); if (h) hostCommands(h)?.cancel() },
  },
  {
    // the Exit group of a model-face sketch: Cancel beside the mode's Exit (Finish)
    id: CMD.faceCancel, labelKey: wb('SketchChrome.cancel'), icon: 'cancel', place: 'model', group: 'exit', kind: 'momentary',
    availability: () => READY,
    run: () => { if (sketchSessionStore.getState().active) hostCommands('model')?.cancel() },
  },
  {
    id: CMD.blockFinish, labelKey: own('finishBlock'), icon: 'finish', place: 'sketch', group: 'exit', kind: 'momentary',
    availability: () => READY,
    run: () => { if (useCamStore.getState().sketchBlockEditId !== null) useCamStore.getState().finishSketchBlockEdit() },
  },
  {
    id: CMD.blockCancel, labelKey: own('cancelBlock'), icon: 'cancel', place: 'sketch', group: 'exit', kind: 'momentary',
    availability: () => READY,
    run: () => { if (useCamStore.getState().sketchBlockEditId !== null) useCamStore.getState().cancelSketchBlockEdit() },
  },
]

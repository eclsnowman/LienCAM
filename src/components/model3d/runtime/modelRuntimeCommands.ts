// WO-3300 (UI M2 W2-7a): the Model tools as command-registry commands (M2-PLAN standard 6). One
// command per tool of the old rail, `model.<tool>`: availability() reads what the mounted runtime
// published (the same enabled state the rail draws), run() presses the rail button's own handler.
// This file is the only registrar of model.* commands; the Model ribbon and cards (WO-3310) call
// these ids. Two tools take the ribbon's word for their id: Boolean is model.combine and Offset
// plane is model.plane.
import { READY, type Availability, type CommandId, type CommandRegistry, type CommandSpec } from '../../../commands/types'
import type modelRuntimeWords from '../../../i18n/locales/en/model-runtime.wo3300'
import type { MessageKey } from '../../../notices/types'
import { findModelRuntimeTool, getModelRuntimeState, runModelRuntimeTool } from './modelRuntimeTools'
import { INSPECT_TOOLS, inspectState, toggleInspectTool, type InspectTool } from './inspectSlot'
import { sketchSessionCommands } from '../../sketch3d-shared/sessionCommands'
import { pickReferenceImage } from '../../../ui2/sketch/pickImage'

const reason = (key: keyof (typeof modelRuntimeWords)['reason']): MessageKey => `model-runtime.wo3300:reason.${key}`
const label = (key: string): MessageKey => `sketch-and-model-workbench:SolidsWorkbenchPage.${key}`

interface ModelToolRow {
  /** The tool id the runtime publishes (the rail button's test id without 'workbench-'). */
  readonly tool: string
  readonly group: 'sketch' | 'create' | 'construct' | 'modify' | 'document'
  readonly labelKey: MessageKey
  /** Why the rail greys this tool, in the operator's words: what makes it available. */
  readonly whyNot: MessageKey
  /** Only for a tool the ribbon does not draw (search only): the ribbon's own icon wins elsewhere. */
  readonly icon?: string
}

const PICK_IN_PROGRESS = reason('pickInProgress')

/** Every tool of the old rail, in its order. */
const MODEL_TOOLS: readonly ModelToolRow[] = [
  { tool: 'new-sketch', group: 'sketch', labelKey: label('newSketch'), whyNot: PICK_IN_PROGRESS },
  { tool: 'reattach-face', group: 'sketch', labelKey: label('reattach'), whyNot: reason('selectSketchToReattach') },
  { tool: 'extrude', group: 'create', labelKey: label('extrude'), whyNot: reason('drawSketchFirst') },
  { tool: 'revolve', group: 'create', labelKey: label('revolve'), whyNot: reason('drawSketchFirst') },
  { tool: 'sweep', group: 'create', labelKey: label('sweep'), whyNot: reason('drawSketchFirst') },
  { tool: 'loft', group: 'create', labelKey: label('loft'), whyNot: reason('drawTwoSketches') },
  { tool: 'form', group: 'create', labelKey: label('form'), whyNot: PICK_IN_PROGRESS },
  { tool: 'relief', group: 'create', labelKey: label('relief'), whyNot: reason('makeBodyFirst') },
  { tool: 'boolean', group: 'create', labelKey: label('boolean'), whyNot: reason('needTwoBodies') },
  { tool: 'body-copies', group: 'create', labelKey: 'body-copies.wo3246:title', whyNot: reason('makeBodyFirst'), icon: 'body-copies' },
  { tool: 'feature-pattern', group: 'create', labelKey: 'feature-pattern.wo3247:railLabel', whyNot: 'feature-pattern-cut.wo3248:noSeed', icon: 'feature-pattern' },
  { tool: 'offset-plane', group: 'construct', labelKey: label('offsetPlane'), whyNot: PICK_IN_PROGRESS },
  { tool: 'midplane', group: 'construct', labelKey: label('midplane'), whyNot: PICK_IN_PROGRESS },
  { tool: 'angle-plane', group: 'construct', labelKey: label('atAngle'), whyNot: PICK_IN_PROGRESS },
  { tool: 'axis', group: 'construct', labelKey: label('axis'), whyNot: PICK_IN_PROGRESS },
  { tool: 'plane-through', group: 'construct', labelKey: label('planeThrough'), whyNot: PICK_IN_PROGRESS },
  { tool: 'tangent-plane', group: 'construct', labelKey: label('tangentPlane'), whyNot: PICK_IN_PROGRESS },
  // LATER-6: the Plane palette's other ways, each its own command so the Plane button lists them
  { tool: 'plane-two-edges', group: 'construct', labelKey: 'plane-ways.later6:planeTwoEdges', whyNot: PICK_IN_PROGRESS, icon: 'plane-edges' },
  { tool: 'plane-point-parallel', group: 'construct', labelKey: 'plane-ways.later6:planePointParallel', whyNot: PICK_IN_PROGRESS, icon: 'plane-point' },
  { tool: 'plane-edge-normal', group: 'construct', labelKey: 'plane-ways.later6:planeEdgeNormal', whyNot: PICK_IN_PROGRESS, icon: 'plane-normal' },
  { tool: 'point', group: 'construct', labelKey: label('point'), whyNot: PICK_IN_PROGRESS },
  { tool: 'push-pull', group: 'modify', labelKey: label('pushPull2'), whyNot: reason('makeBodyOrFinishPick') },
  { tool: 'fillet', group: 'modify', labelKey: label('fillet'), whyNot: reason('makeBodyOrFinishPick') },
  { tool: 'chamfer', group: 'modify', labelKey: label('chamfer'), whyNot: reason('makeBodyOrFinishPick') },
  { tool: 'shell', group: 'modify', labelKey: label('shell'), whyNot: reason('makeBodyOrFinishPick') },
  { tool: 'draft', group: 'modify', labelKey: label('draft'), whyNot: reason('makeBodyOrFinishPick') },
  { tool: 'hole', group: 'create', labelKey: label('hole'), whyNot: reason('makeBodyOrFinishPick') },
  { tool: 'move-hole', group: 'modify', labelKey: 'sketch-and-model-workbench:MoveHoleEntry.title', whyNot: reason('needBodyWithHole') },
  { tool: 'resize-hole', group: 'modify', labelKey: label('resizeHole'), whyNot: reason('needBodyWithHole') },
  { tool: 'defeature', group: 'modify', labelKey: label('defeature'), whyNot: reason('selectBodyFirst') },
  { tool: 'mirror', group: 'modify', labelKey: 'body-mirror.wo3244:railLabel', whyNot: reason('makeBodyOrFinishPick') },
  { tool: 'edit-feature', group: 'modify', labelKey: label('edit'), whyNot: reason('selectEditableFeature') },
  { tool: 'undo', group: 'document', labelKey: label('undo'), whyNot: reason('nothingToUndo') },
  { tool: 'redo', group: 'document', labelKey: label('redo'), whyNot: reason('nothingToRedo') },
  { tool: 'import-step', group: 'document', labelKey: label('import'), whyNot: PICK_IN_PROGRESS },
  { tool: 'export-step', group: 'document', labelKey: label('export'), whyNot: reason('makeBodyFirst') },
  { tool: 'export-stl', group: 'document', labelKey: 'model-runtime.wo3300:label.exportStl', whyNot: reason('makeBodyFirst') },
  { tool: 'debug-export', group: 'document', labelKey: label('debugExport'), whyNot: PICK_IN_PROGRESS },
]

/** Rail tools whose command takes the New UI ribbon's word. */
const COMMAND_WORD: Readonly<Record<string, string>> = { boolean: 'combine', 'offset-plane': 'plane' }

/** 'push-pull' -> 'model.pushPull' (command ids are '<area>.<camelCaseVerb>'). */
export function modelToolCommandId(tool: string): CommandId {
  const word = COMMAND_WORD[tool] ?? tool
  return `model.${word.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())}`
}

/** A tool's availability from the mounted runtime: ready exactly when its rail button would click. */
export function modelToolAvailability(tool: string, whyNot: MessageKey = PICK_IN_PROGRESS): Availability {
  const state = getModelRuntimeState()
  if (!state.mounted) return { ready: false, reason: reason('openModel') }
  if (state.busy) return { ready: false, reason: reason('featureBeingApplied') }
  if (state.mode !== null) return { ready: false, reason: reason(state.mode === 'form' ? 'finishForm' : 'finishRelief') }
  const tool_ = findModelRuntimeTool(tool, state)
  // the rail shows Reattach only for a sketch placed on a face; other tools are always on the rail
  if (!tool_) return { ready: false, reason: whyNot }
  if (!tool_.disabled) return READY
  // greyed while a pick or sketch is in progress: that is the reason, whatever else the tool needs
  return { ready: false, reason: state.picking ? PICK_IN_PROGRESS : whyNot }
}

export const MODEL_TOOL_COMMANDS: readonly CommandSpec[] = MODEL_TOOLS.map((row): CommandSpec => ({
  id: modelToolCommandId(row.tool),
  labelKey: row.labelKey,
  place: 'model',
  group: row.group,
  kind: 'momentary',
  repeatable: row.group !== 'document',
  ...(row.icon === undefined ? {} : { icon: row.icon }),
  availability: () => modelToolAvailability(row.tool, row.whyNot),
  isOn: () => findModelRuntimeTool(row.tool)?.active === true,
  run: () => { runModelRuntimeTool(row.tool) },
}))

/** Design tree gaps (11-01): the Inspect tools (the old page's Inspect and Parameters sections).
 *  Each opens its panel in the Design Inspect card, or shuts it; ready while a model is open. */
const INSPECT_LABEL: Readonly<Record<InspectTool, MessageKey>> = {
  measure: 'ui2-model.wo3310:toolMeasure', section: 'ui2-model.wo3310:toolSection', mass: 'ui2-model.wo3310:toolMass',
  appearance: 'ui2-model.wo3310:toolAppearance', parameters: 'ui2-model.wo3310:toolParameters',
}

function inspectAvailability(): Availability {
  const state = getModelRuntimeState()
  if (!state.mounted) return { ready: false, reason: reason('openModel') }
  if (state.busy) return { ready: false, reason: reason('featureBeingApplied') }
  return READY
}

export const MODEL_INSPECT_COMMANDS: readonly CommandSpec[] = INSPECT_TOOLS.map((tool): CommandSpec => ({
  id: `model.${tool}`,
  labelKey: INSPECT_LABEL[tool],
  place: 'model',
  group: 'inspect',
  kind: 'latched',
  repeatable: true,
  // WO-3383: the 3D measure draws its own solid; the sketch Measure keeps the flat 'measure'
  icon: tool === 'measure' ? 'measure-3d' : tool,
  availability: inspectAvailability,
  isOn: () => inspectState().tool === tool,
  run: () => { toggleInspectTool(tool) },
}))

/** Review side finding (zoom audit): Design's Image button, the same picker and insert as Sketch >
 *  Image. In a sketch it goes on the sketch plane; otherwise on the selected plane, else XY. */
export const MODEL_IMAGE_COMMAND: CommandSpec = {
  id: 'model.image',
  labelKey: 'ui2-model.wo3310:toolImage',
  place: 'model',
  group: 'construct',
  kind: 'momentary',
  repeatable: true,
  icon: 'ref-image',
  availability: () => {
    const state = getModelRuntimeState()
    if (!state.mounted || sketchSessionCommands('model')?.insertReferenceImage === undefined) return { ready: false, reason: reason('openModel') }
    if (state.busy) return { ready: false, reason: reason('featureBeingApplied') }
    if (state.mode !== null) return { ready: false, reason: reason(state.mode === 'form' ? 'finishForm' : 'finishRelief') }
    return READY
  },
  run: () => {
    const insert = sketchSessionCommands('model')?.insertReferenceImage
    if (insert) pickReferenceImage(insert)
  },
}

/** Declare every model.* tool command in a registry. Returns the undo. */
export function registerModelToolCommands(registry: CommandRegistry): () => void {
  const undo = [...MODEL_TOOL_COMMANDS, ...MODEL_INSPECT_COMMANDS, MODEL_IMAGE_COMMAND].map((spec) => registry.register(spec))
  return () => { for (const u of undo) u() }
}


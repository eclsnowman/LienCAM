// M3 B11: tools made from the Operation card, so a first run never dead-ends at an empty Tool
// library. "Add starter tools" adds a small metric set (two flat end mills, a ball end mill, a
// 90° V-bit and a drill); "New tool" adds one tool of a type and diameter picked in the card. Both
// go through the store's own addTool (its geometry check), take the next free tool numbers, and are
// ordinary library tools afterwards (edited, renamed or deleted in the Tool library window).
import { useCamStore } from '../../store'
import { DEFAULT_TOOL_LIBRARY_ID } from '../../store/migrations/projectMigrations'
import { blankTool, cuttingDataFor } from '../tool-library/model'
import { fitToolToProject, nextToolNumber, sayReachShort } from '../tool-library/fitToJob'
import { resolveMessage, type MessageKey } from '../../notices'
import type { FeedsAndSpeeds, Tool, ToolType } from '../../types'

const word = (key: string, params?: Readonly<Record<string, string | number>>) =>
  resolveMessage(`ui2-operation-card.wo3295:starter.${key}` as MessageKey, params)

/** The types the card's New tool offers: the cutters a first job needs. */
export const NEW_TOOL_TYPES = ['flat_end_mill', 'ball_end_mill', 'v_bit', 'drill'] as const satisfies readonly ToolType[]
export type NewToolType = (typeof NEW_TOOL_TYPES)[number]

export interface NewToolSpec {
  readonly type: NewToolType
  /** mm */
  readonly diameter: number
  readonly flutes: number
}

/** The cutting data a tool of this size starts with (the Tool library's own rule). */
const feedsFor = (spec: NewToolSpec, base: FeedsAndSpeeds): FeedsAndSpeeds => cuttingDataFor(spec.type, spec.diameter, spec.flutes, base)

/** A library tool of this spec, with the shape its type needs (the ball's radius, the V's 90°, the
 *  drill's 118° point) and the next free tool number. Pure apart from the id. */
export function toolOf(spec: NewToolSpec, toolNumber: number, libraryId: string | undefined): Tool {
  const base = blankTool(word(`name.${spec.type}`, { diameter: spec.diameter }), libraryId, useCamStore.getState().project?.machine)
  const d = spec.diameter
  const flute = spec.type === 'v_bit' ? Math.max(1, d / 2) : spec.type === 'drill' ? Math.max(12, d * 5) : Math.max(4, d * 3)
  return {
    ...base,
    type: spec.type,
    diameter: d,
    shankDiameter: spec.type === 'v_bit' ? Math.max(d, 3) : d,
    fluteLength: flute,
    overallLength: Math.max(38, Math.round(flute + 32)),
    numberOfFlutes: spec.flutes,
    cornerRadius: spec.type === 'ball_end_mill' ? d / 2 : 0,
    angleFromAxisDeg: spec.type === 'v_bit' ? 45 : 59,
    toolNumber,
    feedsAndSpeeds: { default: feedsFor(spec, base.feedsAndSpeeds!.default) },
  }
}

/** The starter set, in tool-number order. */
export const STARTER_SET: readonly NewToolSpec[] = [
  { type: 'flat_end_mill', diameter: 6, flutes: 2 },
  { type: 'flat_end_mill', diameter: 3, flutes: 2 },
  { type: 'ball_end_mill', diameter: 6, flutes: 2 },
  { type: 'v_bit', diameter: 6, flutes: 1 },
  { type: 'drill', diameter: 6, flutes: 2 },
]


/** Adds tools through the store's own check; returns the ids it added (a tool the check refuses
 *  is reported on the console by the store and left out). */
export function addTools(specs: readonly NewToolSpec[]): string[] {
  const store = useCamStore.getState()
  const libraryId = store.toolLibraries[0]?.id ?? DEFAULT_TOOL_LIBRARY_ID
  let number = nextToolNumber(store.toolLibrary)
  const added: string[] = []
  for (const spec of specs) {
    // audit round 2 (A10): long enough for the active stock, inside the machine's speed range
    const fit = fitToolToProject(toolOf(spec, number, libraryId))
    if (useCamStore.getState().addTool(fit.tool)) { added.push(fit.tool.id); number += 1; sayReachShort(fit) }
  }
  return added
}

/** The only tool, when the library holds one. */
export function soleTool(tools: readonly Tool[]): Tool | undefined {
  return tools.length === 1 ? tools[0] : undefined
}

/** The tool type an operation of this type wants. */
function wantedType(opType: string): ToolType {
  return /^(vcarve|engrave|chamfer)$/.test(opType) ? 'v_bit'
    : opType === 'drill' ? 'drill'
    : /_3d$/.test(opType) && opType !== 'adaptive_3d' && opType !== 'waterline_3d' ? 'ball_end_mill'
    : 'flat_end_mill'
}

/** Review C-20: the tool a new operation of this type starts on, so the person does not pick one
 *  for every operation. The only tool when there is one; else the tool of the wanted type the
 *  setup's operations used last (Face with T1, then Contour: T1); else the first library tool of
 *  that type. A Drill or V-bit operation never starts on an end mill; with none of its type the
 *  person picks. */
export function preselectedTool(opType: string, tools: readonly Tool[], usedToolIds: readonly string[]): Tool | undefined {
  const only = soleTool(tools)
  if (only) return only
  const want = wantedType(opType)
  const ofType = tools.filter(t => t.type === want)
  for (let i = usedToolIds.length - 1; i >= 0; i--) {
    const used = ofType.find(t => t.id === usedToolIds[i])
    if (used) return used
  }
  return ofType[0]
}

/** After the starter set is added, the tool that suits the operation: a V-bit for V-carve,
 *  Engrave and Chamfer, a drill for Drill, a ball end mill for the 3D finishes, else the first flat
 *  end mill. */
export function suitedTool(opType: string, tools: readonly Tool[]): Tool | undefined {
  const want = wantedType(opType)
  return tools.find(t => t.type === want) ?? tools.find(t => t.type === 'flat_end_mill')
}

/** QA 11-27 (smart default, the operator can change it): New tool on the card starts as the type
 *  this operation wants (a drill on Drill, a V-bit on Chamfer, V-carve and Engrave, a ball end mill
 *  on the 3D finishes), not always a flat end mill. */
export function newToolTypeFor(opType: string): NewToolType {
  const want = wantedType(opType)
  return (NEW_TOOL_TYPES as readonly ToolType[]).includes(want) ? want as NewToolType : 'flat_end_mill'
}

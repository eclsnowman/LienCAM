// WO-3299: what the one Sketch ribbon offers, as data. Every tool of today's two sketchers (the CAM
// toolbox and the Model workbench rail) has one home here. The ribbon is the M1 picture's: Create,
// Modify, Constrain and Exit, each showing the picture's buttons, with every other tool in its
// group's caption menu. Each tool arms the shared sketcher engine, so a CAM sketch and a sketch on
// a model face run the same tool.
import type { MessageKey } from '../../notices/types'
import type { SketchConstraintKind } from '../../lib/sketch/types'
import type { SketchToolId } from '../../lib/sketch/tools/toolMachine'

export const SKETCH_OWNER = 'sketch'
/** A sketch on a model plane or face: a mode of Model with the Sketch ribbon. */
export const FACE_MODE = 'sketch.face'
/** Block edit-in-place: a mode of Sketch with its own Exit. */
export const BLOCK_MODE = 'sketch.block'

const WB = 'sketch-and-model-workbench:SketchToolbox.' as const
const tb = (key: string): MessageKey => `${WB}${key}` as MessageKey
const own = (key: string): MessageKey => `ui2-sketch.wo3299:${key}` as MessageKey

export interface SketchTool {
  readonly id: SketchToolId
  readonly labelKey: MessageKey
  /** The New UI icon set's id (W1-I); a missing one leaves the icon box empty. */
  readonly icon?: string
}

/** A split button: the face arms the family's last-used tool; the menu lists every member. */
export interface ToolFamily {
  readonly id: string
  readonly labelKey: MessageKey
  readonly tools: readonly SketchTool[]
  readonly icon?: string
  /** Drawn as a big button (the first row of Create); the rest are small. */
  readonly big?: boolean
}

const tool = (id: SketchToolId, key: string, icon?: string): SketchTool => ({ id, labelKey: tb(key), icon })

export const CREATE_FAMILIES: readonly ToolFamily[] = [
  { id: 'line', icon: 'line', labelKey: tb('line'), big: true, tools: [tool('line', 'line')] },
  { id: 'rectangle', icon: 'rect', labelKey: tb('rectangle'), big: true, tools: [tool('rect-corner', 'rectangle'), tool('rect-center', 'centerRect', 'rect-center')] },
  { id: 'circle', icon: 'circle', labelKey: tb('circle'), big: true, tools: [tool('circle-center', 'circle'), tool('circle-3pt', '3PtCircle', 'circle-3pt')] },
  { id: 'arc', icon: 'arc', labelKey: own('arc'), big: true, tools: [tool('arc-3pt', '3PtArc'), tool('arc-tangent', 'tangentArc', 'arc-tangent'), tool('arc-center', 'centerArc', 'arc-center')] },
  { id: 'ellipse', icon: 'ellipse', labelKey: tb('ellipse'), tools: [tool('ellipse', 'ellipse'), tool('ellipse-arc', 'ellipticalArc', 'ellipse-arc'), tool('conic', 'conicArc', 'conic')] },
  { id: 'spline', icon: 'spline', labelKey: tb('spline'), tools: [tool('spline', 'spline'), tool('spline-control', 'controlSpline', 'spline-control'), tool('bezier', 'bezier', 'bezier')] },
  { id: 'polygon', icon: 'polygon', labelKey: tb('polygon'), tools: [tool('polygon', 'polygon')] },
  { id: 'slot', icon: 'slot', labelKey: tb('slot'), tools: [tool('slot', 'slot'), tool('slot-arc', 'arcSlot', 'slot-arc')] },
  { id: 'gear', icon: 'gear', labelKey: tb('gear'), tools: [tool('gear', 'gear')] },
  { id: 'text', icon: 'text', labelKey: tb('text'), tools: [tool('text', 'text')] },
  { id: 'point', icon: 'point', labelKey: tb('point'), tools: [tool('point', 'point')] },
]

export const MODIFY_TOOLS: readonly SketchTool[] = [
  tool('trim', 'trim', 'trim'), tool('split', 'split', 'split'), tool('extend', 'extend', 'extend'),
  tool('fillet', 'fillet', 'fillet2d'), tool('chamfer', 'chamfer', 'chamfer2d'), tool('offset', 'offset', 'offset'),
]

export const ARRANGE_TOOLS: readonly SketchTool[] = [
  tool('mirror', 'mirror', 'mirror'), tool('move', 'move', 'move'), tool('rotate', 'rotate', 'rotate'), tool('scale', 'scale', 'scale'),
]

export const PATTERN_FAMILY: ToolFamily = {
  id: 'pattern',
  icon: 'pattern',
  labelKey: own('pattern'),
  tools: [
    { id: 'pattern-linear', labelKey: own('patternLinear'), icon: 'sketch-pattern-linear' },
    { id: 'pattern-circular', labelKey: own('patternCircular'), icon: 'sketch-pattern-circular' },
    { id: 'pattern-path', labelKey: own('patternPath'), icon: 'sketch-pattern-path' },
  ],
}

const byId = (id: string): ToolFamily => {
  const f = CREATE_FAMILIES.find(x => x.id === id)
  if (f === undefined) throw new Error(`no family ${id}`)
  return f
}
const single = (t: SketchTool): ToolFamily => ({ id: t.id, labelKey: t.labelKey, icon: t.icon, tools: [t] })
const modifyTool = (id: SketchToolId): SketchTool => {
  const t = [...MODIFY_TOOLS, ...ARRANGE_TOOLS].find(x => x.id === id)
  if (t === undefined) throw new Error(`no tool ${id}`)
  return t
}

/** The M1 picture's Create: four big families, then six small buttons in two columns. */
export const CREATE_BIG: readonly ToolFamily[] = ['line', 'rectangle', 'circle', 'arc'].map(byId)
export const CREATE_SMALL: readonly ToolFamily[] = [byId('spline'), byId('polygon'), byId('slot'), byId('text'), byId('point'), single(modifyTool('offset'))]
/** Create's caption menu: the drawing tools the grid does not show as their own button. */
export const CREATE_MENU: readonly ToolFamily[] = [byId('ellipse'), byId('spline'), byId('slot'), byId('gear')]

/** The M1 picture's Modify: Trim and Fillet big; Extend, Chamfer, Mirror, Move, Rotate and Pattern. */
export const MODIFY_BIG: readonly SketchTool[] = [modifyTool('trim'), modifyTool('fillet')]
export const MODIFY_SMALL: readonly ToolFamily[] = [
  single(modifyTool('extend')), single(modifyTool('chamfer')), single(modifyTool('mirror')),
  single(modifyTool('move')), single(modifyTool('rotate')), PATTERN_FAMILY,
]
/** Modify's caption menu: Split, Scale and the pattern kinds. */
export const MODIFY_MENU: readonly SketchTool[] = [modifyTool('split'), modifyTool('scale'), ...PATTERN_FAMILY.tools]

export const DIMENSION_TOOL: SketchTool = { id: 'smart-dimension', labelKey: own('dimension'), icon: 'dimension' }
export const PROJECT_TOOL: SketchTool = { id: 'project', labelKey: own('project'), icon: 'sketch-project' }

export interface ConstraintButton {
  readonly kind: SketchConstraintKind
  readonly labelKey: MessageKey
  readonly icon: string
}

const constraint = (kind: SketchConstraintKind, key: string, icon: string): ConstraintButton => ({ kind, labelKey: tb(key), icon })

/** The 15 constraints of today's toolbox, in its order. The first six show in the group; the
 *  rest open from the group's menu. */
export const CONSTRAINTS: readonly ConstraintButton[] = [
  constraint('coincident', 'coincident', 'c-coincident'), constraint('tangent', 'tangent', 'c-tangent'), constraint('equal', 'equal', 'c-equal'),
  constraint('parallel', 'parallel', 'c-parallel'), constraint('perpendicular', 'perpendicular', 'c-perp'), constraint('fix', 'fix', 'c-fix'),
  constraint('concentric', 'concentric', 'c-concentric'), constraint('collinear', 'collinear', 'c-collinear'), constraint('horizontal', 'horizontal', 'c-horizontal'),
  constraint('vertical', 'vertical', 'c-vertical'), constraint('midpoint', 'midpoint', 'c-midpoint'), constraint('symmetric', 'symmetric', 'c-symmetric'),
  constraint('point_on_object', 'onObject', 'c-on-object'), constraint('continuity_g1', 'tangentG1', 'c-g1'), constraint('continuity_g2', 'curvatureG2', 'c-g2'),
]
export const CONSTRAINTS_SHOWN = 6
/** Review B-16: the constraints the Constrain group shows as buttons (Construction makes the
 *  sixth), the ones used most; every other constraint is in the group's menu. */
export const CONSTRAINTS_ON_RIBBON: readonly ConstraintButton[] = (['coincident', 'horizontal', 'vertical', 'equal', 'tangent'] as const)
  .map(k => CONSTRAINTS.find(c => c.kind === k)!)
export const CONSTRAINTS_IN_MENU: readonly ConstraintButton[] = CONSTRAINTS.filter(c => !CONSTRAINTS_ON_RIBBON.includes(c))

/** Every tool the ribbon can arm, once. */
export function ribbonToolIds(): readonly SketchToolId[] {
  return [
    ...CREATE_FAMILIES.flatMap(f => f.tools.map(t => t.id)),
    ...MODIFY_TOOLS.map(t => t.id),
    ...ARRANGE_TOOLS.map(t => t.id),
    ...PATTERN_FAMILY.tools.map(t => t.id),
    DIMENSION_TOOL.id,
    PROJECT_TOOL.id,
  ]
}

/** The family a tool belongs to, if any. */
export function familyOf(id: SketchToolId): ToolFamily | undefined {
  return [...CREATE_FAMILIES, PATTERN_FAMILY].find(f => f.tools.some(t => t.id === id))
}

/** The ribbon's icon for a tool (its own, else its family's), for surfaces that name the armed tool. */
export function ribbonToolIcon(id: SketchToolId): string | undefined {
  const family = familyOf(id)
  const member = family?.tools.find(t => t.id === id)
  if (family && member) return member.icon ?? family.icon
  return [...MODIFY_TOOLS, ...ARRANGE_TOOLS, DIMENSION_TOOL, PROJECT_TOOL].find(t => t.id === id)?.icon
}

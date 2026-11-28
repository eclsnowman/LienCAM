// WO-3310: the Model tools, declared once for the ribbon: group, word and icon. The press, its
// availability and the unavailable look are the runtime's: WO-3300 is the only registrar of
// model.* commands (runtime/modelRuntimeCommands.ts), and its spelling of an id wins. A ribbon
// button whose command nobody registered is not drawn.
import type { MessageKey } from '../../notices/types'

export type ModelGroupId = 'sketch' | 'create' | 'modify' | 'construct' | 'inspect'

export interface ModelToolDef {
  readonly id: string
  readonly group: ModelGroupId
  readonly word: string
  /** The icon id from the LienCAM icon source. */
  readonly icon: string
  /** true: a button in the band. 'menu': an entry of the group caption's ▾ menu (11-03: the plane
   *  variants were declared but drawn nowhere, so neither the ribbon nor command search, which
   *  lists the ribbon's places, could reach them). */
  readonly ribbon: true | 'menu'
  /** Tools with the same stack draw as one drop-down button in the band (LATER-6: every way to make
   *  a plane under the one Plane button, where the owner looks for them). */
  readonly stack?: string
  /** The band's one-line word, when the drop-down row and search say more (the stack's button). */
  readonly short?: string
}

const tool = (id: string, group: ModelGroupId, word: string, icon: string, ribbon: true | 'menu' = true): ModelToolDef =>
  ({ id, group, word, icon, ribbon })
/** LATER-6 (the owner's 11-22 tryout found only Plane): one Plane button opens every way to make one. */
const plane = (id: string, word: string, icon: string, short?: string): ModelToolDef =>
  ({ id, group: 'construct', word, icon, ribbon: true, stack: 'plane', ...(short === undefined ? {} : { short }) })

export const MODEL_TOOLS: readonly ModelToolDef[] = [
  tool('newSketch', 'sketch', 'newSketch', 'new-sketch'),
  tool('extrude', 'create', 'extrude', 'extrude'),
  tool('revolve', 'create', 'revolve', 'revolve'),
  tool('sweep', 'create', 'sweep', 'sweep'),
  tool('loft', 'create', 'loft', 'loft'),
  tool('hole', 'create', 'hole', 'hole'),
  tool('combine', 'create', 'combine', 'boolean'),
  // review B-06: linear Body copies (WO-3246) was on the old rail only, with no command, so the New UI
  // ribbon and command search could not reach it
  tool('bodyCopies', 'create', 'bodyCopies', 'body-copies'),
  // review: Feature pattern (WO-3247) was reachable only through command search; it is a Create button now
  tool('featurePattern', 'create', 'featurePattern', 'feature-pattern'),
  tool('fillet', 'modify', 'fillet', 'fillet'),
  tool('chamfer', 'modify', 'chamfer', 'chamfer'),
  tool('shell', 'modify', 'shell', 'shell'),
  tool('draft', 'modify', 'draft', 'draft'),
  tool('pushPull', 'modify', 'pushPull', 'push-pull'),
  tool('moveHole', 'modify', 'moveHole', 'move-hole'),
  tool('resizeHole', 'modify', 'resizeHole', 'resize-hole'),
  tool('defeature', 'modify', 'defeature', 'defeature'),
  // review B-06: body Mirror (WO-3244/3245) was registered as model.mirror but had no row, so the
  // ribbon never drew it and command search never listed it
  tool('mirror', 'modify', 'mirror', 'body-mirror'),
  plane('plane', 'offsetPlane', 'plane', 'plane'),
  plane('midplane', 'midplane', 'plane-mid'),
  plane('anglePlane', 'anglePlane', 'plane-angle'),
  plane('planeThrough', 'planeThreePoints', 'plane-through'),
  plane('planeTwoEdges', 'planeTwoEdges', 'plane-edges'),
  plane('tangentPlane', 'tangentPlane', 'plane-tangent'),
  plane('planePointParallel', 'planePointParallel', 'plane-point'),
  plane('planeEdgeNormal', 'planeEdgeNormal', 'plane-normal'),
  tool('axis', 'construct', 'axis', 'axis'),
  tool('point', 'construct', 'point', 'point-3d'),
  tool('image', 'construct', 'image', 'ref-image'),
  tool('measure', 'inspect', 'measure', 'measure-3d'),
  tool('section', 'inspect', 'section', 'section'),
  tool('mass', 'inspect', 'mass', 'mass'),
  tool('appearance', 'inspect', 'appearance', 'appearance'),
  tool('parameters', 'inspect', 'parameters', 'parameters'),
]

export const MODEL_GROUP_ORDER: readonly ModelGroupId[] = ['sketch', 'create', 'modify', 'construct', 'inspect']

const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1)
export const toolWordKey = (word: string): MessageKey => `ui2-model.wo3310:tool${cap(word)}`
export const groupWordKey = (group: ModelGroupId): MessageKey => `ui2-model.wo3310:group${cap(group)}`
export const modelCommandId = (id: string): `model.${string}` => `model.${id}`

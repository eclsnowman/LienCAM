// WO-3296: the Toolpath type grid. Every operation type the New Operation window offers, in the
// order of the M1 Toolpath picture: a 2D group and a 3D group.
import type { OperationType } from '../../types'
import type { MessageKey } from '../../notices/types'

const k = (name: string): MessageKey => `ui2-toolpath-post.wo3296:${name}`

export interface GridType {
  readonly type: OperationType
  readonly labelKey: MessageKey
  /** The band's one-line short form of a long name (the full name stays the tip). */
  readonly shortLabelKey?: MessageKey
  /** The icon of the New UI set; 'big' types span the group's three rows and 'small' ones stack, as in
   *  the M1 picture; 'menu' types (not drawn in the M1 band) open from the group caption's menu. */
  readonly icon: string
  readonly form: 'big' | 'small' | 'menu'
}

export const GRID_2D: readonly GridType[] = [
  { type: 'face', labelKey: k('typeFace'), icon: 'face', form: 'big' },
  { type: 'adaptive_clearing_2d', labelKey: k('typeAdaptive'), shortLabelKey: k('typeAdaptiveShort'), icon: 'adaptive', form: 'big' },
  { type: 'pocket_2d', labelKey: k('typePocket'), icon: 'pocket', form: 'big' },
  { type: 'contour_2d', labelKey: k('typeContour'), icon: 'contour', form: 'big' },
  { type: 'drill', labelKey: k('typeDrill'), icon: 'drill', form: 'big' },
  { type: 'chamfer', labelKey: k('typeChamfer'), icon: 'chamfer-op', form: 'small' },
  { type: 'engrave', labelKey: k('typeEngrave'), icon: 'engrave', form: 'small' },
  { type: 'vcarve', labelKey: k('typeVcarve'), icon: 'vcarve', form: 'small' },
  { type: 'thread_mill', labelKey: k('typeThreadMill'), icon: 'thread', form: 'small' },
  { type: 'bore', labelKey: k('typeBore'), icon: 'bore', form: 'menu' },
  { type: 'pattern', labelKey: k('typePattern'), icon: 'pattern-op', form: 'menu' },
]

export const GRID_3D: readonly GridType[] = [
  { type: 'parallel_3d', labelKey: k('typeParallel'), icon: 'parallel', form: 'big' },
  { type: 'waterline_3d', labelKey: k('typeWaterline'), icon: 'waterline', form: 'big' },
  { type: 'scallop_3d', labelKey: k('typeScallop'), icon: 'scallop', form: 'small' },
  { type: 'pencil_3d', labelKey: k('typePencil'), icon: 'pencil', form: 'small' },
  { type: 'steep_shallow_3d', labelKey: k('typeSteepShallow'), icon: 'steep', form: 'small' },
  { type: 'adaptive_3d', labelKey: k('typeAdaptive3d'), icon: 'adaptive-3d', form: 'big' },
]

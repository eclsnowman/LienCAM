// Design parts contract (new UI, ui/m2): one kind of part, 2D or 3D only by how far it is
// defined. A part with only sketches is 2D; a part with a body is 3D. It is the same part, with
// the same id, before and after it gains a body, so setups that link it keep working. Plan:
// the "Design: one kind of part" plan (lanes D0 to D5). Lanes add optional fields only; a rename
// or removal goes through the new-UI lead.
import type { PartLink } from './beds'
import type { PartSketchPlane } from './index'
import type { RenderedMetal, RenderedSurface } from '../lib/viewport/renderedMaterials'

/** Part-owned presentation. Absent values inherit the machining material and machined finish. */
export interface PartAppearance {
  /** A catalogue material id (src/lib/materials). Wins over the old look key below. */
  materialId?: string
  /** Old saved parts: a look key. New picks save materialId. */
  material?: RenderedMetal
  finish?: Omit<RenderedSurface, 'metal' | 'color'>
}

/** How far a part is defined: '2d' = profiles only, no height of its own; '3d' = has a body.
 *  Derived from the part's rows, never stored. (The part's own record is WO-3356's
 *  PartDefinition, src/types/partConfigurations.ts.) */
export type PartDimension = '2d' | '3d'

/** Where a part comes from in today's data:
 *  - 'model-item': a part made in Design (a model item), 2D until it has a body;
 *  - 'geometry': an imported file row (DXF/SVG = 2D, STEP/STL/OBJ/IGES = 3D);
 *  - 'sketch-layer': a sketch saved before parts owned their sketches (one layer of the shared
 *    sketch container), shown read-only as a 2D part until it is edited. */
export type PartSource = 'model-item' | 'geometry' | 'sketch-layer'

/** One row of the Parts list, read from the project. */
export interface PartView {
  /** Model item id, geometry row id, or `<geometryId>/<layerId>` for a sketch layer. */
  readonly id: string
  readonly source: PartSource
  readonly name: string
  readonly definition: PartDimension
  /** The geometry rows that stand for this part in setups and operations. */
  readonly geometryIds: readonly string[]
  /** The layer, for a 'sketch-layer' part. */
  readonly layerId?: string
  /** The part-link kind a setup uses to link this part (a sketch layer links its container row). */
  readonly linkKind: PartLink['partKind']
  /** The plane a Design part's first sketch is on (absent = XY, or not a Design part). */
  readonly sketchPlane?: PartSketchPlane
}

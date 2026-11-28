// Design parts (new UI, ui/m2): every part in the project, 2D and 3D together, read from today's
// data, plus the pure steps lane D1's part actions (src/store/slices/parts.ts) are made of.
//
// A part made in Design is a model item. While it has only sketches it is 2D: its sketches live
// on ONE ordinary 2D row (format 'sketch', or the DXF/SVG row it was imported as) tagged
// `partItemId`, so every 2D operation cuts it exactly as it cuts any sketch today. When it gains
// a body the sketch moves into the model's history and the body rows carry `modelItemId`; the
// part keeps its id the whole time. Imported files and the sketches saved before parts owned
// their sketches read as parts too, until they are edited.
import type { ImportedGeometry, Loop2D, ModelItemRecord, Operation, PartSketchPlane, Project, Setup, Vec2 } from '../../types'
import type { PartDimension, PartView } from '../../types/parts'
import type { PartConfiguration, PartDefinition } from '../../types/partConfigurations'
import { pointInPolygon } from '../cam/geometry'
import { resolveOwningModelItemId } from '../cam/modelOrigin'

export type PartsProject = Pick<Project, 'geometry' | 'modelItems' | 'workholding'>

const SOLID_FORMATS: ReadonlySet<ImportedGeometry['format']> = new Set(['stl', 'step', 'iges', 'obj'])
const FLAT_FORMATS: ReadonlySet<ImportedGeometry['format']> = new Set(['dxf', 'svg'])
/** Row formats that can hold a 2D part's profiles. */
const PROFILE_FORMATS: ReadonlySet<ImportedGeometry['format']> = new Set(['sketch', 'dxf', 'svg'])

function workholdingGeometryIds(project: Pick<Project, 'workholding'>): Set<string> {
  const ids = new Set<string>()
  for (const d of project.workholding?.definitions ?? []) for (const c of d.components) ids.add(c.geometryId)
  return ids
}

/** A model item is 3D once one of its geometry rows carries a body. */
export function definitionOfModelItem(project: Pick<Project, 'geometry'>, modelItemId: string): PartDimension {
  return project.geometry.some(g => g.modelItemId === modelItemId && g.modelBody !== undefined) ? '3d' : '2d'
}

/** Does row `g` belong to model item `modelItemId`? Its own tag, or (a body row saved before model
 *  items owned their rows) the legacy model item it resolves to. Used for what the parts list
 *  shows (2D / 3D badge); CAM keeps definitionOfModelItem. */
export function rowOfModelItem(g: ImportedGeometry, modelItemId: string): boolean {
  return g.modelItemId === modelItemId || resolveOwningModelItemId(g) === modelItemId
}

/** The rows that stand for a model item: its body rows, then its 2D profile row(s). */
export function rowsOfPart(project: Pick<Project, 'geometry'>, partId: string): ImportedGeometry[] {
  return [
    ...project.geometry.filter(g => g.modelItemId === partId && g.configurationId === undefined),
    ...project.geometry.filter(g => g.partItemId === partId && g.modelItemId === undefined),
  ]
}

/** The 2D row that holds a part's sketches, or undefined (a 3D part whose sketches all moved into
 *  its history, or a part that has nothing yet). */
export function profileRowOfPart(project: Pick<Project, 'geometry'>, partId: string): ImportedGeometry | undefined {
  return project.geometry.find(g => g.partItemId === partId && g.modelItemId === undefined && PROFILE_FORMATS.has(g.format))
}

/** Every part, in this order: parts made in Design, imported files, then sketches saved before
 *  parts owned their sketches (one part per layer). Workholding bodies are not parts. */
export function partsOf(project: PartsProject): PartView[] {
  const holding = workholdingGeometryIds(project)
  const items = new Set((project.modelItems ?? []).map(m => m.id))
  const owned = (g: ImportedGeometry) => g.partItemId !== undefined && items.has(g.partItemId)
  const models = (project.modelItems ?? []).map((item): PartView => ({
    id: item.id,
    source: 'model-item',
    name: item.name,
    definition: definitionOfModelItem(project, item.id),
    geometryIds: rowsOfPart(project, item.id).map(g => g.id),
    linkKind: 'model-item',
    ...(item.sketchPlane !== undefined ? { sketchPlane: item.sketchPlane } : {}),
  }))
  const imported = project.geometry
    .filter(g => g.modelItemId === undefined && !owned(g) && !holding.has(g.id) && (SOLID_FORMATS.has(g.format) || FLAT_FORMATS.has(g.format)))
    .map((g): PartView => ({
      id: g.id,
      source: 'geometry',
      name: g.name,
      definition: SOLID_FORMATS.has(g.format) ? '3d' : '2d',
      geometryIds: [g.id],
      linkKind: 'geometry',
    }))
  const layers = project.geometry
    .filter(g => g.format === 'sketch' && g.modelItemId === undefined && !owned(g))
    .flatMap(g => (g.layers2d ?? []).map((layer): PartView => ({
      id: `${g.id}/${layer.id}`,
      source: 'sketch-layer',
      name: layer.name,
      definition: '2d',
      geometryIds: [g.id],
      layerId: layer.id,
      linkKind: 'geometry',
    })))
  return [...models, ...imported, ...layers]
}

/** The configuration every part has before another is made (WO-3356). */
export const DEFAULT_CONFIGURATION_ID = 'default'

/** Part `partId`'s record (WO-3356 PartDefinition): the stored one, else the record it has before
 *  anything is stored: its history is its model item, one configuration (`defaultName`), no
 *  parameters, revision 0. 2D or 3D is not on it: definitionOfModelItem derives that. */
export function partRecordOf(project: Pick<Project, 'parts' | 'modelItems' | 'geometry'>, partId: string, defaultName: string): PartDefinition {
  const stored = project.parts?.find(p => p.id === partId)
  if (stored !== undefined) return stored
  const name = project.modelItems?.find(m => m.id === partId)?.name ?? project.geometry.find(g => g.id === partId)?.name ?? partId
  const only: PartConfiguration = { id: DEFAULT_CONFIGURATION_ID, name: defaultName, valueOverrides: {}, suppressedStepIds: [] }
  return { id: partId, name, history: { modelItemId: partId }, params: [], configurations: [only], defaultConfigurationId: only.id, revision: 0 }
}

/** `parts` with `record` in place of the record of the same id (added when it has none). */
export function withPartRecord(parts: readonly PartDefinition[] | undefined, record: PartDefinition): PartDefinition[] {
  const list = parts ?? []
  return list.some(p => p.id === record.id) ? list.map(p => (p.id === record.id ? record : p)) : [...list, record]
}

/** The plane a part's first sketch is on (XY when it was never asked). */
export function sketchPlaneOf(item: Pick<ModelItemRecord, 'sketchPlane'> | undefined): PartSketchPlane {
  return item?.sketchPlane ?? 'xy'
}

/** The first free "<base> N" name among `used`, counting from `from`. */
export function nextFreeName(used: Iterable<string>, base: (n: number) => string, from = 1): string {
  const taken = new Set(used)
  let n = from
  while (taken.has(base(n))) n++
  return base(n)
}

// ── Split into parts ──────────────────────────────────────────────────────────

/** One closed outline with what lies inside it: the holes cut from it and the open lines drawn on
 *  it. Islands inside a hole are islands of their own. */
export interface Island {
  readonly outer: Loop2D
  readonly loops: readonly Loop2D[]
}

export interface Islands {
  readonly islands: readonly Island[]
  /** Loops inside no closed outline (open lines on their own). */
  readonly loose: readonly Loop2D[]
}

function ringArea(points: readonly Vec2[]): number {
  let a = 0
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) a += (points[j].x + points[i].x) * (points[j].y - points[i].y)
  return Math.abs(a / 2)
}

/** Does closed loop `outer` hold `inner`? Every point of `inner` inside `outer` (points exactly on
 *  the edge count by their neighbours), and `inner` smaller. */
function holds(outer: Loop2D, outerArea: number, inner: Loop2D, innerArea: number): boolean {
  if (outer === inner || innerArea >= outerArea || inner.points.length === 0) return false
  const ring = outer.points as Vec2[]
  let inside = 0
  for (const p of inner.points) if (pointInPolygon(p, ring)) inside++
  return inside * 2 > inner.points.length
}

/** A row's loops grouped into islands: each closed outline at an even depth (inside no outline,
 *  or inside a hole) starts an island; each closed loop at an odd depth is a hole of the smallest
 *  outline holding it; an open loop belongs to the smallest outline holding it. Order follows the
 *  outlines' order in `loops`. */
export function islandsOf(loops: readonly Loop2D[]): Islands {
  const closed = loops.filter(l => l.closed && l.points.length >= 3)
  const area = new Map(closed.map(l => [l, ringArea(l.points)] as const))
  const holders = (l: Loop2D, lArea: number) => closed.filter(o => holds(o, area.get(o)!, l, lArea))
  const depth = new Map(closed.map(l => [l, holders(l, area.get(l)!).length] as const))
  const outers = closed.filter(l => depth.get(l)! % 2 === 0)
  const members = new Map<Loop2D, Loop2D[]>(outers.map(o => [o, [o]]))
  const loose: Loop2D[] = []
  const smallestOuter = (l: Loop2D, lArea: number, maxDepth: number) => holders(l, lArea)
    .filter(o => members.has(o) && depth.get(o)! <= maxDepth)
    .sort((a, b) => area.get(a)! - area.get(b)!)[0]
  for (const l of loops) {
    if (members.has(l)) continue
    const isClosed = area.has(l)
    const owner = isClosed
      ? smallestOuter(l, area.get(l)!, depth.get(l)! - 1)
      : smallestOuter(l, 0, Number.POSITIVE_INFINITY)
    if (owner) members.get(owner)!.push(l)
    else loose.push(l)
  }
  return { islands: outers.map(o => ({ outer: o, loops: members.get(o)! })), loose }
}

/** Can a 2D row be split into one part per outline? Two or more outlines, and no sketch on it
 *  carries dimensions or constraints (a split keeps the drawn lines, so it must not drop a design
 *  intent the user typed in). */
export function canSplitRow(row: ImportedGeometry): boolean {
  if (!PROFILE_FORMATS.has(row.format) || row.modelItemId !== undefined) return false
  if ((row.sketches ?? []).some(sk => sk.dimensions.length > 0 || sk.constraints.length > 0 && !onlyBlockFixes(sk))) return false
  return islandsOf(row.loops ?? []).islands.length >= 2
}

/** An imported drawing arrives as one block held by one fix constraint (SKC-BLOCKS); that fix is
 *  not a design intent. */
function onlyBlockFixes(sk: NonNullable<ImportedGeometry['sketches']>[number]): boolean {
  return sk.constraints.every(c => (c as { type?: string }).type === 'fix')
}

function boxOf(loops: readonly Loop2D[]): ImportedGeometry['boundingBox'] {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const l of loops) for (const p of l.points) {
    if (p.x < minX) minX = p.x
    if (p.y < minY) minY = p.y
    if (p.x > maxX) maxX = p.x
    if (p.y > maxY) maxY = p.y
  }
  if (!Number.isFinite(minX)) { minX = 0; minY = 0; maxX = 0; maxY = 0 }
  return {
    min: { x: minX, y: minY, z: 0 },
    max: { x: maxX, y: maxY, z: 0 },
    size: { x: maxX - minX, y: maxY - minY, z: 0 },
    center: { x: (minX + maxX) / 2, y: (minY + maxY) / 2, z: 0 },
  }
}

/** A 2D row cut into one row per island. The first island (and every loose line) stays on the
 *  row itself; each further island goes to a new row with `newIds[i]`, same pose, its loops keeping
 *  their ids. Layers go with the loops that use them. Stored sketches are dropped: the drawn lines
 *  are the loops, and the next edit lifts them as it lifts any imported drawing. */
export function splitRow(row: ImportedGeometry, newIds: readonly string[], nameOf: (n: number) => string): ImportedGeometry[] {
  const { islands, loose } = islandsOf(row.loops ?? [])
  if (islands.length < 2) return [row]
  const layersFor = (loops: readonly Loop2D[]) => {
    const used = new Set(loops.map(l => l.layerId))
    return (row.layers2d ?? []).filter(l => used.has(l.id))
  }
  const make = (id: string, name: string, loops: readonly Loop2D[]): ImportedGeometry => {
    const next: ImportedGeometry = { ...row, id, name, loops: [...loops], layers2d: layersFor(loops), boundingBox: boxOf(loops) }
    delete next.sketches
    return next
  }
  const first = [...islands[0].loops, ...loose]
  return [
    make(row.id, row.name, first),
    ...islands.slice(1).map((island, i) => make(newIds[i], nameOf(i + 2), island.loops)),
  ]
}

/** After some loops moved from row `from` to other rows (`moved`: loop id -> its new row): an
 *  operation that picked only moved loops, all now on one row, points at that row (same loops,
 *  same place, so its toolpath still holds). Any other operation on `from` whose picks the move
 *  touched (picks split across rows, or the whole row picked) is marked outdated. Every other
 *  operation is returned as it was. */
export function retargetOperations(setups: readonly Setup[], from: string, moved: ReadonlyMap<string, string>): Setup[] {
  if (moved.size === 0) return [...setups]
  return setups.map(setup => {
    let changed = false
    const operations = setup.operations.map((op): Operation => {
      const params = op.params as Record<string, unknown>
      const onRow = params.geometryId === from || op.geometrySelections.includes(from)
      if (!onRow) return op
      const loopPicks = op.geometrySelections.filter(sel => sel !== from)
      const movedPicks = loopPicks.filter(sel => moved.has(sel))
      const wholeRow = loopPicks.length === 0
      if (!wholeRow && movedPicks.length === 0) return op
      changed = true
      const rows = new Set(movedPicks.map(sel => moved.get(sel)!))
      if (!wholeRow && movedPicks.length === loopPicks.length && rows.size === 1 && params.geometryId === from && !op.geometrySelections.includes(from)) {
        return { ...op, params: { ...op.params, geometryId: [...rows][0] } as Operation['params'] }
      }
      if (op.status !== 'ready') return op
      return { ...op, status: 'outdated', toolpathMoves: undefined }
    })
    return changed ? { ...setup, operations } : setup
  })
}

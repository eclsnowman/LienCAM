// M3-B6: the parts library's data, read from the project: every part made in Design and every
// imported solid, with the setups that link it (the A, B, ... chips of the Design tree).
// M3-D2: one list for 2D and 3D parts. A part is 2D until it has a body (the D0 contract's
// definition); imported DXF and SVG files and the sketches saved before parts owned their
// sketches are 2D parts in the same list.
import { partLinksOf } from '../../lib/project/beds'
import { definitionOfModelItem, rowOfModelItem } from '../../lib/project/parts'
import type { ImportedGeometry, Project, Setup } from '../../types'
import type { PartDimension, PartSource } from '../../types/parts'

// stocks: a setup bound to a stock links the parts in that stock (E2E audit 11-04: without them
// every part read as in every stock-bound setup, so Design home and the part bar disagreed with Setup)
export type LibraryProject = Pick<Project, 'geometry' | 'workholding' | 'setups' | 'modelItems'> & Partial<Pick<Project, 'stocks'>>

/** A setup's chip: its letter in run order and its name. */
export interface SetupChip {
  readonly setupId: string
  readonly letter: string
  readonly name: string
}

export interface LibraryPart {
  /** The model item id, the geometry row id of an imported part, or `<geometryId>/<layerId>` for
   *  a sketch saved before parts owned their sketches. */
  readonly id: string
  readonly kind: 'model-item' | 'geometry'
  /** M3-D2: where the part comes from (the D0 contract's source). */
  readonly source: PartSource
  /** M3-D2: '2d' = sketches only, no body yet; '3d' = has a body. */
  readonly definition: PartDimension
  /** The layer of a 'sketch-layer' part. */
  readonly layerId?: string
  readonly name: string
  /** The geometry rows that stand for this part in the setups (a model's bodies). */
  readonly geometryIds: readonly string[]
  /** The setups that link it, in project order. */
  readonly usedIn: readonly SetupChip[]
}

/** Imported solids (and model rows no model item claims). */
const SOLID_FORMATS: ReadonlySet<ImportedGeometry['format']> = new Set(['stl', 'step', 'iges', 'obj', 'model'])
/** Imported 2D drawings. */
const FLAT_FORMATS: ReadonlySet<ImportedGeometry['format']> = new Set(['dxf', 'svg'])

/** A, B, ... Z, then 27, 28, ... (a project rarely has more than a few setups). */
export function setupLetter(index: number): string {
  return index < 26 ? String.fromCharCode(65 + index) : String(index + 1)
}

function workholdingGeometryIds(project: Pick<Project, 'workholding'>): Set<string> {
  const ids = new Set<string>()
  for (const d of project.workholding?.definitions ?? []) for (const c of d.components) ids.add(c.geometryId)
  return ids
}

/** The parts library: every part made in Design (2D until it has a body), then every imported
 *  solid or drawing that is not a model's body or workholding, then the sketches saved before parts
 *  owned their sketches (one 2D part per sketch). */
export function partsLibrary(project: LibraryProject): LibraryPart[] {
  const holding = workholdingGeometryIds(project)
  const links = project.setups.map((setup: Setup, i) => ({ chip: { setupId: setup.id, letter: setupLetter(i), name: setup.name }, links: partLinksOf(project, setup) }))
  const usedIn = (partIds: ReadonlySet<string>): SetupChip[] => links
    .filter(s => s.links.some(l => partIds.has(l.partId)))
    .map(s => s.chip)

  const models = (project.modelItems ?? []).map((item): LibraryPart => {
    // Design redo step 3 (audit of #271): a body row of the project's first model carries no
    // modelItemId (an older project's rows); it is still that model's body, so it counts here
    const owned = project.geometry.filter(g => rowOfModelItem(g, item.id) || g.partItemId === item.id)
    const geometryIds = owned.map(g => g.id)
    const definition = owned.some(g => g.modelBody !== undefined) ? '3d' : definitionOfModelItem(project, item.id)
    // a part's own 2D row (its sketches baked for CAM) is the part, never a part of its own
    return {
      id: item.id, kind: 'model-item', source: 'model-item', definition,
      name: item.name, geometryIds, usedIn: usedIn(new Set([item.id, ...geometryIds])),
    }
  })
  const imported = project.geometry
    .filter(g => (SOLID_FORMATS.has(g.format) || FLAT_FORMATS.has(g.format)) && g.modelItemId === undefined && !holding.has(g.id)
      && !(g.partItemId !== undefined && (project.modelItems ?? []).some(m => m.id === g.partItemId))
      // a body row a part's history made is that part (an older row with no modelItemId too), never
      // a card of its own (11-02 walk: Full Suite showed its 3D part twice, once as "Extrude F1")
      && !(project.modelItems ?? []).some(m => rowOfModelItem(g, m.id)))
    .map((g): LibraryPart => ({
      id: g.id, kind: 'geometry', source: 'geometry', definition: FLAT_FORMATS.has(g.format) ? '2d' : '3d',
      name: g.name, geometryIds: [g.id], usedIn: usedIn(new Set([g.id])),
    }))
  const sketches = project.geometry
    // a part's own 2D row is that part, never a card of its own (E2E audit 11-04: a new 2D part
    // showed again as "Layer 1" after Done)
    .filter(g => g.format === 'sketch' && g.modelItemId === undefined && !holding.has(g.id)
      && !(g.partItemId !== undefined && (project.modelItems ?? []).some(m => m.id === g.partItemId)))
    .flatMap(g => (g.layers2d ?? []).map((layer): LibraryPart => ({
      id: `${g.id}/${layer.id}`, kind: 'geometry', source: 'sketch-layer', definition: '2d', layerId: layer.id,
      name: layer.name, geometryIds: [g.id], usedIn: usedIn(new Set([g.id])),
    })))
  return [...models, ...imported, ...sketches]
}

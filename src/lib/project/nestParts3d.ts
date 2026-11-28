// Design parts lane D5: Nest mode takes 3D parts as well as 2D ones. A 3D part nests by its
// outline seen from above, in the pose the active setup holds it (turned over included), and
// stands on the sheet's bottom face. When the nest is kept, each placed copy of a 3D part becomes
// a part link in the active setup at the place the nest found, so the setup shows the bodies
// where they will be cut. 2D parts nest exactly as before.
//
// Pure: no store, no React, no viewport. The New UI's NestHost feeds it the project and the
// bodies' corners.
import type { FixedStockItem, ImportedGeometry, Loop2D, NestRecord, Project, Setup, Vec3 } from '../../types'
import type { Bed, PartLink } from '../../types/beds'
import { outlineFromAbove, type OutlineFromAbove } from '../geometry/outlineFromAbove'
import { bedOfSetup, partLinksOf } from './beds'
import { withSetupOnBed } from './bedEdits'
import { wcsStockCornerBinding } from '../post/workOffsets'
import { newLinkId, turnMat4 } from './partLinks'
import { mat4ToPose, multiplyMat4, poseToMat4, transformPositions, translationMat4, type Mat4 } from '../workholding/pose'
import { workholdingComponentGeometryIds } from '../workholding/resolveWorkholding'

const SOLID_FORMATS: ReadonlySet<ImportedGeometry['format']> = new Set(['stl', 'step', 'iges', 'obj', 'model'])

type NestProject = Pick<Project, 'geometry' | 'workholding' | 'setups' | 'activeSetupId' | 'stocks' | 'beds'>

/** A part row with a body, which the nest takes by its outline from above. */
export function isNest3dRow(project: Pick<Project, 'workholding'>, geo: ImportedGeometry): boolean {
  if (!SOLID_FORMATS.has(geo.format) || geo.workholding === true || geo.ownerNestId !== undefined) return false
  return !workholdingComponentGeometryIds(project.workholding).has(geo.id)
}

export function activeSetupOf(project: Pick<Project, 'setups' | 'activeSetupId'>): Setup | undefined {
  return project.setups.find(s => s.id === project.activeSetupId) ?? project.setups[0]
}

/** How the active setup holds the part, as a rotation only (no position): its link's rotation,
 *  turned over when the link is, or the part's own rotation when the setup has no link to it. */
export function holdRotation(project: NestProject, geo: ImportedGeometry): Mat4 {
  const setup = activeSetupOf(project)
  const link = setup ? partLinksOf(project, setup).find(l => l.partKind === 'geometry' && l.partId === geo.id) : undefined
  const rotation = poseToMat4({ rotation: link?.pose.rotation ?? geo.rotation })
  return link && link.turn !== 'none' ? multiplyMat4(turnMat4(link.turn, { x: 0, y: 0, z: 0 }), rotation) : rotation
}

/** A 3D part's nest outline: its corners (in its own frame) turned the way it is held. */
export function outlineInHold(localPositions: ArrayLike<number>, index: ArrayLike<number> | null, hold: Mat4): OutlineFromAbove {
  const flat = index ? unindex(localPositions, index) : localPositions
  return outlineFromAbove(transformPositions(hold, flat), null)
}

function unindex(positions: ArrayLike<number>, index: ArrayLike<number>): Float32Array {
  const out = new Float32Array(index.length * 3)
  for (let k = 0; k < index.length; k++) {
    const v = index[k] * 3
    out[k * 3] = positions[v]; out[k * 3 + 1] = positions[v + 1]; out[k * 3 + 2] = positions[v + 2]
  }
  return out
}

/** What a 3D part was nested with: its row, the rotation it was held at and its outline. */
export interface Nested3dPart {
  geometryId: string
  name: string
  hold: Mat4
  outline: OutlineFromAbove
}

/** Which 3D part each copy in the nest was made from. The nest keeps its own copy of every part;
 *  a 3D part's copy carries exactly the outline it was nested by, so the copy is found by that
 *  outline and its name. Copies of 2D parts are not in the map. */
export function nestCopiesOf3dParts(
  project: Pick<Project, 'geometry'>, nest: NestRecord, parts: readonly Nested3dPart[],
): Map<string, Nested3dPart> {
  const out = new Map<string, Nested3dPart>()
  const used = new Set<string>()
  for (const src of nest.sources) {
    const copy = project.geometry.find(g => g.id === src.geometryId)
    if (!copy) continue
    const match = parts.find(p => !used.has(p.geometryId) && sameName(p, copy) && sameLoops(p.outline.loops, copy.loops ?? []))
      ?? parts.find(p => sameName(p, copy) && sameLoops(p.outline.loops, copy.loops ?? []))
    if (!match) continue
    used.add(match.geometryId)
    out.set(copy.id, match)
  }
  return out
}

function sameName(part: Nested3dPart, copy: ImportedGeometry): boolean {
  return copy.name === part.name || copy.name.startsWith(`${part.name} `)
}

function sameLoops(a: readonly Loop2D[], b: readonly Loop2D[]): boolean {
  const closedB = b.filter(l => l.closed)
  if (a.length !== closedB.length) return false
  return a.every((loop, i) => loop.points.length === closedB[i].points.length
    && loop.points.every((p, k) => Math.abs(p.x - closedB[i].points[k].x) < 1e-9 && Math.abs(p.y - closedB[i].points[k].y) < 1e-9))
}

/** Where one placed copy of a 3D part sits: turned as held, turned about Z by the nest, moved to
 *  its place on the sheet, standing on the sheet's bottom face (world Z = 0, the nest's sheet
 *  plane). */
export function placedPose(part: Nested3dPart, placement: { x: number; y: number; rotationDeg: number }, origin: { x: number; y: number }) {
  const spin = poseToMat4({ rotation: { x: 0, y: 0, z: placement.rotationDeg } })
  const move: Vec3 = { x: origin.x + placement.x, y: origin.y + placement.y, z: 0 - part.outline.minZ }
  return mat4ToPose(multiplyMat4(translationMat4(move), multiplyMat4(spin, part.hold)))
}

/** One link per placed copy of a 3D part in one nest sheet, and the parts it placed. */
function placedLinks(project: Pick<Project, 'geometry'>, setupId: string, nest: NestRecord, parts: readonly Nested3dPart[]) {
  const added: PartLink[] = []
  const placedParts = new Set<string>()
  const copies = nestCopiesOf3dParts(project, nest, parts)
  const origin = nest.origin ?? { x: 0, y: 0 }
  for (const placement of nest.placements) {
    const part = copies.get(placement.partId)
    if (!part) continue
    placedParts.add(part.geometryId)
    added.push({
      id: newLinkId(setupId, part.geometryId),
      partId: part.geometryId,
      partKind: 'geometry',
      nestPlacement: { nestId: nest.id, instanceId: placement.instanceId },
      pose: placedPose(part, placement, origin),
      turn: 'none',
    })
  }
  return { added, placedParts }
}

/** The active setup's part links once the nest is kept: every 3D part the nest placed is linked
 *  once per placed copy, at its place; its earlier links in the setup go (the nest says where it
 *  is now). Links of every other part stay as they were. Returns null when nothing changes. */
export function linksAfterNest(
  project: NestProject, setup: Setup, nests: readonly NestRecord[], parts: readonly Nested3dPart[],
  allSheets: readonly NestRecord[] = nests,
): PartLink[] | null {
  const added: PartLink[] = []
  const placedParts = new Set<string>()
  for (const nest of nests) {
    const one = placedLinks(project, setup.id, nest, parts)
    added.push(...one.added)
    for (const id of one.placedParts) placedParts.add(id)
  }
  if (added.length === 0) return null
  // A nest's outline copy of a 3D part is never a part of its own: the links stand in for it.
  const outlineCopies = new Set(allSheets.flatMap(n => [...nestCopiesOf3dParts(project, n, parts).keys()]))
  const kept = partLinksOf(project, setup)
    .filter(l => !(l.partKind === 'geometry' && (placedParts.has(l.partId) || outlineCopies.has(l.partId))))
  return [...kept, ...added]
}

/** The box a fixed stock fills. */
function stockBox(item: FixedStockItem): { min: Vec3; max: Vec3 } {
  const p = item.position
  return { min: { ...p }, max: { x: p.x + item.width, y: p.y + item.height, z: p.z + item.depth } }
}

/** A setup moved onto a nest sheet: the sheet becomes its stock, its work origin stays at the
 *  same corner of the stock (front left on top when it had no corner), and operations it already
 *  computed are marked out of date. */
export function setupOnSheet(setup: Setup, sheet: FixedStockItem): Setup {
  const binding = wcsStockCornerBinding(setup.wcs)
  const cornerRow = binding?.cornerRow ?? 2
  const cornerCol = binding?.cornerCol ?? 0
  const cornerFace = binding?.cornerFace ?? 'top'
  const box = stockBox(sheet)
  const origin: Vec3 = {
    x: box.min.x + (cornerCol / 2) * (box.max.x - box.min.x),
    y: box.min.y + (1 - cornerRow / 2) * (box.max.y - box.min.y),
    z: cornerFace === 'top' ? box.max.z : box.min.z,
  }
  const moved = Math.abs(origin.x - setup.wcs.origin.x) + Math.abs(origin.y - setup.wcs.origin.y) + Math.abs(origin.z - setup.wcs.origin.z) > 1e-9
  return {
    ...setup,
    wcs: {
      ...setup.wcs,
      origin,
      stockId: sheet.id,
      cornerRow, cornerCol, cornerFace,
      snapGeoId: undefined, snapLocalPt: undefined,
      originBinding: { kind: 'stock_corner', stockId: sheet.id, cornerRow, cornerCol, cornerFace },
    },
    operations: moved || setup.wcs.stockId !== sheet.id
      ? setup.operations.map(op => (op.status === 'ready' ? { ...op, status: 'outdated' as const, toolpathMoves: undefined } : op))
      : setup.operations,
  }
}

export interface SheetSetupOptions {
  newId: () => string
  /** The name of the setup for sheet `n` (2, 3, ...). */
  sheetName: (n: number) => string
  /** The work offset (54..59) a new setup on this stock takes, given the setups so far. */
  fixtureFor: (setups: readonly Setup[], stockId: string) => number
}

/** The setups once a nest of one or more sheets is kept. Sheet 1 goes to the active setup: its
 *  stock becomes the sheet, its placed 3D parts are linked there. Each further sheet gets its own
 *  setup on the same bed ("Sheet 2", "Sheet 3", ...) with that sheet as its stock and its placed
 *  parts linked. Returns null when no sheet placed a 3D part and no sheet has a stock. */
export function setupsAfterNest(
  project: NestProject & Pick<Project, 'sceneStock' | 'machine'>, setup: Setup, sheets: readonly NestRecord[],
  parts: readonly Nested3dPart[], options: SheetSetupOptions,
): { setups: Setup[]; beds: Bed[] | null } | null {
  const fixed = project.sceneStock?.fixedStocks ?? []
  const sheetStock = (nest: NestRecord) => (nest.boundStockId ? fixed.find(f => f.id === nest.boundStockId) : undefined)
  const [first, ...rest] = sheets
  if (!first) return null
  let changed = false
  let active = setup
  const links = linksAfterNest(project, setup, [first], parts, sheets)
  if (links) { active = { ...active, partLinks: links }; changed = true }
  const firstStock = sheetStock(first)
  if (firstStock) { active = setupOnSheet(active, firstStock); changed = true }

  const added: Setup[] = []
  rest.forEach((nest, i) => {
    const stock = sheetStock(nest)
    const id = options.newId()
    const { added: sheetLinks } = placedLinks(project, id, nest, parts)
    if (!stock && sheetLinks.length === 0) return
    const sofar = project.setups.flatMap(s => (s.id === setup.id ? [active, ...added] : [s]))
    const fixture = stock ? options.fixtureFor(sofar, stock.id) : setup.wcs.fixtureOffset
    let next: Setup = {
      ...setup,
      id,
      name: options.sheetName(i + 2),
      wcs: { ...setup.wcs, id: options.newId(), fixtureOffset: fixture, label: `G${fixture}`, fixtureOffsetOwner: 'setup' } as Setup['wcs'],
      operations: [],
      partLinks: sheetLinks,
      notes: '',
    }
    delete next.flipOf
    if (stock) next = setupOnSheet(next, stock)
    added.push(next)
  })
  if (!changed && added.length === 0) return null

  const setups = project.setups.flatMap(s => (s.id === setup.id ? [active, ...added] : [s]))
  let beds: Bed[] | null = null
  if (added.length > 0 && project.beds) {
    const bed = bedOfSetup(project, setup.id)
    let view = { ...project, setups }
    for (const s of added) {
      const next = bed ? withSetupOnBed(view, s.id, bed.id) : null
      if (next) { beds = next; view = { ...view, beds: next } }
    }
  }
  return { setups, beds }
}

/** The 3D parts that stand taller than the sheet is thick, by name. */
export function tallerThanSheet(parts: readonly Nested3dPart[], thicknessMm: number): string[] {
  return parts.filter(p => p.outline.heightMm > thicknessMm + 1e-6).map(p => p.name)
}

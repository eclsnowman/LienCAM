// UI M3 (lane B2): what the 3D view draws for the active bed. The view shows one bed at a time:
// its table (the grid, sized by the bed's machine), the gear on that table that the active setup
// keeps on, the active setup's stock, the parts linked into that setup at the link's pose (a part
// turned over about X or Y is drawn turned; the bed and the view never turn, Z stays up) with
// any pattern copies (a part turned over is drawn see-through, so the side now facing down still
// shows), and that setup's hold-downs, each with its keep-out (its box grown by its
// clearance) drawn as a dashed box round it; a hold-down pinned to an edge is placed where that edge puts
// it. Everything else is hidden from the view, never
// deleted, and so is every row whose eye is off. A setup without saved links (its own, or its
// first side's for a second side) keeps today's drawing of its parts, except that a 2D part
// (Design parts D3) always lies flat at its Z anchor: the stock's top unless the link says the
// stock's bottom or a height.
import type { ImportedGeometry, Project, Setup, Vec3, WorkholdingInstance } from '../../types'
import { machineTravel } from '../../types'
import type { PartLink } from '../../types/beds'
import {
  bedOfSetup, bedsOf, gearStateIn, holdDownsOf, isObjectHidden, machineOfBed, partLinksOf, tableItemsOf,
} from '../../lib/project/beds'
import { wcsBoundStockId } from '../../lib/post/workOffsets'
import { workholdingComponentGeometryIds } from '../../lib/workholding/resolveWorkholding'
import { instanceWorldBox, rowDrawnInstanceIds } from '../../lib/workholding/reuse'
import { reanchor } from '../../lib/workholding/clamps'
import { gearHoleLayout } from '../../lib/workholding/tableMates'
import { clampDrawId } from '../../components/workholding/clampViewport'
import { partWorldTransformAsSetupHoldsIt, type PartWorldTransform } from '../../store/partTransform'
import { partBasePlacement, setupPartTurn } from '../../store'
import { flatPartWorldZ, isFlatRow, laidFlat, zAnchorOf } from '../../lib/project/flatParts'
import { linkShapeConfigurationId } from '../../store/configurationRows'
import { activeBedOf } from '../../lib/project/bedMachines'

export interface BedScenePlan {
  /** The bed drawn; null when the project has no setups. */
  bedId: string | null
  /** Viewport body ids the bed scene hides. */
  hiddenIds: string[]
  /** The stocks drawn; null = every stock, as today (a setup not bound to one stock). */
  stockIds: string[] | null
  /** Linked parts placed at their link's pose (turn applied). */
  poses: Array<{ id: string } & PartWorldTransform>
  /** Pattern copies beyond the part itself, per body. */
  copies: Array<{ id: string; poses: PartWorldTransform[] }>
  /** The bed's own machine travel, when it is not the project's machine. */
  travel: Vec3 | null
  /** Hole centres on top of table gear that other gear is mated to (a fixture plate). */
  holes: Vec3[]
  /** The active setup's shown hold-downs: each one's box grown by its keep-out (sides and top; the
   *  bottom stays on what it rests on). */
  keepOuts: Array<{ id: string; min: Vec3; max: Vec3 }>
  /** Part bodies drawn turned over: see-through, so the side now facing down still shows. */
  seeThrough: string[]
}

const EMPTY: BedScenePlan = { bedId: null, hiddenIds: [], stockIds: null, poses: [], copies: [], travel: null, holes: [], keepOuts: [], seeThrough: [] }

/** The viewport bodies one workholding instance is drawn with: the shape rows for the first
 *  copy of a vise or fixture, its own draw ids for clamps and later copies. */
function instanceBodyIds(project: Project, instanceId: string, rowDrawn: ReadonlySet<string>): string[] {
  const instance = project.workholding?.instances.find(i => i.id === instanceId)
  const def = instance && project.workholding?.definitions.find(d => d.id === instance.definitionId)
  if (!instance || !def) return []
  return def.components.map(c => rowDrawn.has(instance.id) ? c.geometryId : clampDrawId(instance.id, c.id))
}

/** Rows that are parts (what a link can point at): not workholding shapes. */
function partRows(project: Project): ImportedGeometry[] {
  const holding = workholdingComponentGeometryIds(project.workholding)
  return project.geometry.filter(g => !holding.has(g.id) && !g.workholding)
}

/** The rows a link draws: the part row, or every body row of a linked model item. B-05: a copy in a
 *  configuration of another shape draws that configuration's rows once they are made (the history's
 *  rows until then); every other copy draws the history's rows. */
function linkRows(project: Project, rows: ImportedGeometry[], link: PartLink): ImportedGeometry[] {
  const own = link.partKind === 'geometry'
    ? rows.filter(g => g.id === link.partId)
    : rows.filter(g => g.modelItemId === link.partId && g.configurationId === undefined)
  const configurationId = linkShapeConfigurationId(project, link)
  if (configurationId === undefined) return own
  const lineage = (g: ImportedGeometry) => g.modelBody?.ref.lineageId ?? g.modelBody?.ref.bodyId
  const swapped = own.map(g => rows.find(c => c.configurationId === configurationId && c.modelItemId === g.modelItemId && lineage(c) === lineage(g)))
  return swapped.every(g => g !== undefined) ? swapped as ImportedGeometry[] : own
}

/** Where a link puts one of its rows: the link's pose, turned over about the setup's block centre
 *  (the same turn a second side machines under), or about the pose point when there is no block. */
function linkPose(project: Project, setup: Setup, link: PartLink, geo: ImportedGeometry): PartWorldTransform {
  const designed = link.partKind === 'geometry'
    ? link.pose
    : (() => {
        // A model item's bodies keep their offsets from the item; the link moves the item.
        const own = partBasePlacement(project, geo)
        return own ? { position: add(own.position, link.pose.position), rotation: add(own.rotation, link.pose.rotation) } : link.pose
      })()
  // Design parts D3: a 2D part lies flat (outline up) at its anchor's Z: stock top, stock bottom
  // or a height. Turned over it is the same outline mirrored, at the same Z.
  const flat = isFlatRow(project, geo)
  const flatZ = flat ? flatPartWorldZ(project, setup, zAnchorOf(link)) : null
  const base = flat ? laidFlat(designed) : designed
  if (flatZ !== null) base.position.z = flatZ
  if (link.turn === 'none') return { position: { ...base.position }, rotation: { ...base.rotation } }
  const turned = setupPartTurn({ ...setup, flipOf: { setupId: setup.flipOf?.setupId ?? setup.id, axis: link.turn } }, geo, project)
  const turn = turned && turned !== 'no-block' ? turned : { axis: link.turn, center: { ...base.position } }
  const out = partWorldTransformAsSetupHoldsIt(base, turn)
  return flat ? { position: { ...out.position, z: base.position.z }, rotation: out.rotation } : out
}

function add(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z }
}

/** One copies entry per body (the view keeps one copy group per body). */
function addCopies(copies: BedScenePlan['copies'], id: string, more: PartWorldTransform[]): void {
  if (more.length === 0) return
  const entry = copies.find(c => c.id === id)
  if (entry) entry.poses.push(...more)
  else copies.push({ id, poses: more })
}

/** The pattern copies of a placed body, the body itself (column 0, row 0) left out. */
function patternCopies(link: PartLink, pose: PartWorldTransform): PartWorldTransform[] {
  const p = link.pattern
  if (!p) return []
  const out: PartWorldTransform[] = []
  for (let row = 0; row < Math.max(1, p.rows); row++) {
    for (let col = 0; col < Math.max(1, p.columns); col++) {
      if (row === 0 && col === 0) continue
      out.push({ position: add(pose.position, { x: col * p.pitchXMm, y: row * p.pitchYMm, z: 0 }), rotation: { ...pose.rotation } })
    }
  }
  return out
}

/** A hold-down's keep-out: its box (pinned to an edge: where the edge puts it, as the store's
 *  follow does) grown all round and over the top by its clearance. */
function keepOutBox(project: Project, instance: WorkholdingInstance): BedScenePlan['keepOuts'][number] | null {
  const placed = instance.placement?.kind === 'boundary' && instance.placement.follow !== false
    ? reanchor(project, instance, {}) ?? instance
    : instance
  const box = instanceWorldBox(project, placed)
  if (!box) return null
  const grow = Number.isFinite(instance.keepOutMm) && (instance.keepOutMm as number) > 0 ? instance.keepOutMm as number : 0
  return {
    id: instance.id,
    min: { x: box.min.x - grow, y: box.min.y - grow, z: box.min.z },
    max: { x: box.max.x + grow, y: box.max.y + grow, z: box.max.z + grow },
  }
}

/** Whether a setup's links are saved ones: its own, or (a second side) its first side's. */
function hasSavedLinks(project: Project, setup: Setup, depth = 0): boolean {
  if (Array.isArray(setup.partLinks)) return true
  const first = setup.flipOf && depth < 8 ? project.setups.find(s => s.id === setup.flipOf?.setupId) : undefined
  return first ? hasSavedLinks(project, first, depth + 1) : false
}

/** The link of the active setup that draws `geo` where it is dropped, when that setup keeps its
 *  own saved links (a part linked twice: its first link, the one the body itself shows). */
export function activeLinkOfRow(project: Project, geo: ImportedGeometry): { setup: Setup; link: PartLink } | null {
  const setup = project.setups.find(s => s.id === project.activeSetupId)
  if (!setup || !Array.isArray(setup.partLinks)) return null
  const rows = partRows(project)
  const link = setup.partLinks.find(l => !l.hidden && linkRows(project, rows, l).some(g => g.id === geo.id))
  return link ? { setup, link } : null
}

/** Where a drag or a typed move of `geo` leaves its link (owner 11-05: the part moves with its
 *  gizmo). The drop is where the body is now drawn; the link moves by what the drag added, so a
 *  Design part's own placement stays its own. A link turned over moves by the same half turn its
 *  drawing is turned by (the half turn is its own inverse). A 2D part keeps its Z anchor. */
export function linkPoseAfterDrop(project: Project, setup: Setup, link: PartLink, geo: ImportedGeometry, drop: PartWorldTransform): PartWorldTransform {
  const drawn = linkPose(project, setup, link, geo)
  const sign: Vec3 = link.turn === 'x' ? { x: 1, y: -1, z: -1 } : link.turn === 'y' ? { x: -1, y: 1, z: -1 } : { x: 1, y: 1, z: 1 }
  const flat = isFlatRow(project, geo)
  const moved = (from: Vec3, now: Vec3, at: Vec3, keepZ: boolean): Vec3 => ({
    x: at.x + sign.x * (now.x - from.x),
    y: at.y + sign.y * (now.y - from.y),
    z: keepZ ? at.z : at.z + sign.z * (now.z - from.z),
  })
  return {
    position: moved(drawn.position, drop.position, link.pose.position, flat),
    rotation: moved(drawn.rotation, drop.rotation, link.pose.rotation, false),
  }
}

/** What the view draws for the active setup's bed. */
export function planBedScene(project: Project): BedScenePlan {
  const setup = project.setups.find(s => s.id === project.activeSetupId) ?? project.setups[0]
  if (!setup) {
    const bed = activeBedOf(project)
    return { ...EMPTY, bedId: bed.id, travel: machineTravel(machineOfBed(project, bed)), stockIds: [] }
  }
  const bed = bedOfSetup(project, setup.id) ?? bedsOf(project)[0]
  if (!bed) return EMPTY
  const hidden = new Set<string>()
  const rowDrawn = rowDrawnInstanceIds(project.workholding)

  // Table gear of the other beds, and gear the active setup turns off.
  for (const other of bedsOf(project)) {
    if (other.id === bed.id) continue
    for (const item of tableItemsOf(project, other)) for (const id of instanceBodyIds(project, item.id, rowDrawn)) hidden.add(id)
  }
  // A hidden bed or setup hides everything in it (the eye on its tree row).
  const off = bed.hidden === true || isObjectHidden(project, { kind: 'setup', setupId: setup.id })
  for (const item of tableItemsOf(project, bed)) {
    const eye = isObjectHidden(project, { kind: 'table-item', bedId: bed.id, instanceId: item.id })
      || isObjectHidden(project, { kind: 'table-item', bedId: bed.id, instanceId: item.id, setupId: setup.id })
    if (off || eye || gearStateIn(setup, item).off) for (const id of instanceBodyIds(project, item.id, rowDrawn)) hidden.add(id)
  }
  const keepOuts: BedScenePlan['keepOuts'] = []
  for (const item of holdDownsOf(project, setup.id)) {
    if (off || isObjectHidden(project, { kind: 'hold-down', setupId: setup.id, instanceId: item.id })) {
      for (const id of instanceBodyIds(project, item.id, rowDrawn)) hidden.add(id)
      continue
    }
    const keepOut = keepOutBox(project, item)
    if (keepOut) keepOuts.push(keepOut)
  }

  // The active setup's stock only.
  const stockId = wcsBoundStockId(setup.wcs)
  const stockIds = off || isObjectHidden(project, { kind: 'stock', setupId: setup.id }) ? [] : stockId ? [stockId] : null

  // Linked parts. Without saved links the setup keeps today's drawing (every part, a second side
  // turned as it machines), so nothing is posed or hidden here.
  const poses: BedScenePlan['poses'] = []
  const copies: BedScenePlan['copies'] = []
  const seeThrough = new Set<string>()
  const rows = partRows(project)
  if (hasSavedLinks(project, setup) || off) {
    const shown = new Set<string>()
    if (!off) {
      for (const link of partLinksOf(project, setup)) {
        if (link.hidden) continue
        for (const geo of linkRows(project, rows, link)) {
          const pose = linkPose(project, setup, link, geo)
          if (shown.has(geo.id)) {
            // A part linked more than once into one setup (a nest of 3D parts): each further link
            // is drawn as one more copy of the body, with its pattern.
            addCopies(copies, geo.id, [pose, ...patternCopies(link, pose)])
            continue
          }
          shown.add(geo.id)
          poses.push({ id: geo.id, ...pose })
          if (link.turn !== 'none') seeThrough.add(geo.id)
          addCopies(copies, geo.id, patternCopies(link, pose))
        }
      }
    }
    for (const geo of rows) if (!shown.has(geo.id)) hidden.add(geo.id)
  } else {
    // Design parts D3: without saved links a 2D part still lies flat on its anchor (the stock's
    // top); every other part keeps today's drawing.
    const placed = new Set<string>()
    for (const link of partLinksOf(project, setup)) {
      for (const geo of linkRows(project, rows, link)) {
        if (placed.has(geo.id) || !isFlatRow(project, geo)) continue
        placed.add(geo.id)
        poses.push({ id: geo.id, ...linkPose(project, setup, link, geo) })
      }
    }
    // A second side without saved links draws every part turned over.
    if (setup.flipOf) for (const geo of rows) seeThrough.add(geo.id)
  }
  // A part hidden in the Parts list is hidden in every setup.
  for (const geo of rows) {
    const part = geo.format === 'model' && geo.modelItemId
      ? { kind: 'part' as const, partId: geo.modelItemId, partKind: 'model-item' as const }
      : { kind: 'part' as const, partId: geo.id, partKind: 'geometry' as const }
    if (isObjectHidden(project, part)) hidden.add(geo.id)
  }

  // A fixture plate: gear on this bed that other gear sits on ("Fixture plate · hole C3") shows
  // its hole grid, so the hole a vise is mated to can be seen.
  const holes: Vec3[] = []
  const onBed = tableItemsOf(project, bed)
  const plates = new Set(onBed.map(i => i.tableMate?.target).flatMap(t => t?.kind === 'grid-hole' && t.onEquipmentId ? [t.onEquipmentId] : []))
  for (const plate of onBed) {
    if (!plates.has(plate.id) || instanceBodyIds(project, plate.id, rowDrawn).some(id => hidden.has(id))) continue
    const layout = gearHoleLayout(project, plate)
    if (!layout) continue
    for (let c = 0; c < layout.grid.columns; c++) for (let r = 0; r < layout.grid.rows; r++) {
      holes.push({ x: layout.grid.first.x + c * layout.grid.pitchMm, y: layout.grid.first.y + r * layout.grid.pitchMm, z: layout.topZ })
    }
  }

  const machine = machineOfBed(project, bed)
  const travel = machine !== project.machine ? machineTravel(machine) : null
  return { bedId: bed.id, hiddenIds: [...hidden].sort(), stockIds, poses, copies, travel, holes, keepOuts, seeThrough: [...seeThrough].filter(id => !hidden.has(id)).sort() }
}

/** A stable key for a plan, so the view applies it only when it changes. */
export function bedSceneKey(plan: BedScenePlan): string {
  return JSON.stringify(plan)
}

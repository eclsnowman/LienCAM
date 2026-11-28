// UI M3 lane A2: the workholding actions the new UI's Setup screens run (the tree's right-click
// menus, the Properties card). Each is ONE undo step and outdates the generated operations of
// every setup whose keep-out it changes, through the same seam the vise and clamp actions use
// (store/fixtureObstacles.ts withWorkholdingModel). The math lives in lib/workholding:
//   scope.ts       table gear vs hold-down, gear off in a setup, the vise opening per setup
//   tableMates.ts  gear mated to a grid hole, a T-slot, the table corner, or typed numbers
//   stockSeat.ts   the stock seated against the gear (the stock moves; the gear stays)
// Nothing here refuses what it can do; a mate or seat that cannot be made returns its one line
// and changes nothing.
import { textFor } from '../../i18n'
import type { PhysicalStock, Project, Setup, Vec3, WorkholdingInstance } from '../../types'
import type { TableMateTarget, WorkholdingRole } from '../../types/beds'
import { bedById, bedOfSetup, machineOfBed } from '../../lib/project/beds'
import { isModelOriginGeometry } from '../../lib/cam/modelOrigin'
import { resolveModelReferenceFrame } from '../../lib/cam/modelReferenceFrame'
import type { FacePick } from '../../lib/cam/workholdingSeat'
import { savedGearState, setupJointValue, withGearState } from '../../lib/workholding/scope'
import { mateFailure, nearestHole, poseForTableMate, tableLayoutOf, type TableLayout } from '../../lib/workholding/tableMates'
import { instanceWorldBox } from '../../lib/workholding/reuse'
import { clampInstance, clampWidthAlongEdge, resolveClampBoundary } from '../../lib/workholding/clamps'
import { fractionOnSide, patternFractions, slidFraction } from '../../lib/workholding/clampMoves'
import { closeJawsOnStock, gearFaces, seatSetupStock, setupStock, stockBox } from '../../lib/workholding/stockSeat'
import { gearInSetup } from '../../lib/workholding/scope'
import { rotationMatrixXYZ } from '../../lib/geometry/rotationMatrixXYZ'
import { derivedStockMembers, linkedPartIds } from '../stockAssignment'
import { closeOnPart, closeOnPartMessage, type CloseOnPartResult } from '../../lib/workholding/closeOnPart'
import { outdateOperationsForWorkholdingScopes, withWorkholdingModel } from '../fixtureObstacles'
import { useCamStore } from '../index'

/** Must equal src/doc/documentHolder.ts's LEGACY_MODEL_ITEM_ID (fixtureObstacles.ts keeps the same copy). */
const LEGACY_MODEL_ITEM_ID = 'legacy'

const state = () => useCamStore.getState()

function instanceById(project: Project, instanceId: string): WorkholdingInstance | undefined {
  return project.workholding?.instances.find((i) => i.id === instanceId)
}

/** Several store writes as ONE undo step: every history entry after the first is dropped (the
 *  first holds the project as it was before them all). */
function asOneUndoStep(run: () => void): void {
  const before = state().projectHistory
  let first: Project | null = null
  const unsubscribe = useCamStore.subscribe((s) => {
    if (first === null && s.projectHistory !== before && s.projectHistory.length > 0) {
      first = s.projectHistory[s.projectHistory.length - 1]
    }
  })
  try {
    run()
  } finally {
    unsubscribe()
  }
  for (let s = state(); first !== null && s.projectHistory.length > 0; s = state()) {
    const top = s.projectHistory[s.projectHistory.length - 1]
    if (top === first) break
    s.discardPendingHistory(top)
    if (state().projectHistory[state().projectHistory.length - 1] === top) break
  }
}

/** Replace one instance (one undo step, outdating every setup in its scope). */
function writeInstance(instanceId: string, patch: Partial<WorkholdingInstance>): void {
  const project = state().project
  const current = instanceById(project, instanceId)
  if (!current) return
  const next: WorkholdingInstance = { ...current, ...patch }
  if (JSON.stringify(next) === JSON.stringify(current)) return
  state().pushHistory()
  useCamStore.setState((s) => ({
    project: withWorkholdingModel(s.project, {
      definitions: s.project.workholding?.definitions ?? [],
      instances: (s.project.workholding?.instances ?? []).map((i) => (i.id === instanceId ? next : i)),
    }),
  }))
}

/** Replace one setup's gear list (one undo step, outdating that setup's generated operations). */
function writeSetupGear(setupId: string, gear: Setup['gear']): void {
  const setup = state().project.setups.find((s) => s.id === setupId)
  if (!setup || JSON.stringify(setup.gear ?? []) === JSON.stringify(gear ?? [])) return
  state().pushHistory()
  useCamStore.setState((s) => {
    const setups = s.project.setups.map((st) => {
      if (st.id !== setupId) return st
      const { gear: _old, ...rest } = st
      return gear && gear.length > 0 ? { ...rest, gear } : rest
    })
    return { project: { ...s.project, setups: outdateOperationsForWorkholdingScopes(setups, [{ kind: 'setups', setupIds: [setupId] }]) } }
  })
}

// ── Scope ────────────────────────────────────────────────────────────────────

/** Put gear on the table (shared by the bed's setups) or make it a hold-down in its setups. */
export function setGearRole(instanceId: string, role: WorkholdingRole): void {
  writeInstance(instanceId, { role })
}

/** Turn table gear off (or back on) in one setup; it stays on the bed for the others. */
export function setGearOffInSetup(setupId: string, instanceId: string, off: boolean): void {
  const setup = state().project.setups.find((s) => s.id === setupId)
  if (!setup) return
  writeSetupGear(setupId, withGearState(setup.gear, instanceId, { off }))
}

/** The vise opening in one setup; returns the value used (kept within the travel), or null when
 *  the component has no joint. Other setups keep theirs. */
export function setSetupJawOpening(setupId: string, instanceId: string, componentId: string, valueMm: number): number | null {
  const project = state().project
  const setup = project.setups.find((s) => s.id === setupId)
  const instance = instanceById(project, instanceId)
  const definition = project.workholding?.definitions.find((d) => d.id === instance?.definitionId)
  if (!setup || !instance || !definition) return null
  const used = setupJointValue(definition, componentId, valueMm)
  if (used === null) return null
  const saved = savedGearState(setup, instanceId)
  writeSetupGear(setupId, withGearState(setup.gear, instanceId, {
    jointValuesMm: { ...(saved?.jointValuesMm ?? {}), [componentId]: used },
  }))
  return used
}

/** Close the vise on this setup's stock (its opening in this setup only). Returns the opening
 *  used, or null when the gear has no moving jaw or the setup has no stock. */
export function closeSetupJawsOnStock(setupId: string, instanceId: string, clearanceMm = 0): number | null {
  const project = state().project
  const instance = instanceById(project, instanceId)
  if (!instance) return null
  const closed = closeJawsOnStock(project, setupId, instance, clearanceMm)
  if (!closed) return null
  return setSetupJawOpening(setupId, instanceId, closed.componentId, closed.openingMm)
}

/** WO-2190 Close on part, in one setup: the opening becomes the part's width across the jaw plus
 *  the clearance (lib/workholding/closeOnPart.ts, the measure the classic vise editor used), kept
 *  within the travel, written through setSetupJawOpening like a typed opening (one undo step).
 *  One-shot: later part edits leave the opening alone. Writes the console line; returns what it
 *  measured with the opening used, or null when there is nothing to measure. */
export async function closeSetupJawsOnPart(
  setupId: string, instanceId: string, partGeometryId: string, clearanceMm = 0,
): Promise<CloseOnPartResult | null> {
  const project = state().project
  const instance = instanceById(project, instanceId)
  const definition = project.workholding?.definitions.find((d) => d.id === instance?.definitionId)
  const moving = definition?.components.find((c) => c.joint)
  if (!instance || !definition || !moving) return null
  const result = await closeOnPart(project, { instance, moving }, partGeometryId, clearanceMm)
  if (!result) return null
  const used = setSetupJawOpening(setupId, instanceId, moving.id, result.openingMm)
  if (used === null) return null
  const part = state().project.geometry.find((g) => g.id === partGeometryId)
  const done = { ...result, openingMm: used }
  state().addConsoleEvent({
    severity: 'info', source: 'workholding',
    message: closeOnPartMessage(definition.name, part?.name ?? partGeometryId, done, state().appSettings.displayUnits),
    entityRef: { kind: 'geometry', id: partGeometryId },
  })
  return done
}

// ── Mates to the table ───────────────────────────────────────────────────────

/** The table gear sits on: the table of bed `bedId`, else of the bed `setupId` runs on, else the
 *  project machine's. A bed just made has no setups yet, so the machine kit names the bed. */
export function tableFor(project: Project, setupId: string | null, bedId?: string): TableLayout {
  const bed = (bedId ? bedById(project, bedId) : null) ?? (setupId ? bedOfSetup(project, setupId) : null)
  return tableLayoutOf(bed ? machineOfBed(project, bed) : project.machine)
}

/** Mate gear to the table and lock it there (typed = keep the typed pose). Returns the line to
 *  show; nothing moves when the mate cannot be made. */
export function mateGearToTable(instanceId: string, target: TableMateTarget, setupId: string | null, bedId?: string): string | null {
  const project = state().project
  const instance = instanceById(project, instanceId)
  if (!instance) return null
  const layout = tableFor(project, setupId, bedId)
  const mated = poseForTableMate(project, instance, target, layout)
  if (!mated) return mateFailure(target, layout, project)
  // Moving gear on purpose carries the stock seated in it (owner 11-14: the anchor moves only on purpose).
  moveGearCarryingStock(instanceId, () => writeInstance(instanceId, {
    worldPose: mated.worldPose,
    tableMate: { target, locked: instance.tableMate?.locked ?? true },
  }))
  return mated.message
}

/** Mate gear to the table hole nearest its footprint centre (the right-click Mate to table; the
 *  card picks any other hole, slot or corner). */
export function mateGearToNearestHole(instanceId: string, setupId: string | null, bedId?: string): string | null {
  const project = state().project
  const instance = instanceById(project, instanceId)
  if (!instance) return null
  const layout = tableFor(project, setupId, bedId)
  const box = instanceWorldBox(project, instance)
  const at = box
    ? { x: (box.min.x + box.max.x) / 2, y: (box.min.y + box.max.y) / 2 }
    : { x: instance.worldPose.position.x, y: instance.worldPose.position.y }
  return mateGearToTable(instanceId, { kind: 'grid-hole', hole: nearestHole(layout, at) }, setupId, bedId)
}

/** Turn gear about Z to `deg` (the card's 0 / 90 / 180 / 270). Mated gear is mated again at the new
 *  turn, so it stays on its hole, slot or corner. */
export function turnGear(instanceId: string, deg: number, setupId: string | null, bedId?: string): void {
  const project = state().project
  const instance = instanceById(project, instanceId)
  if (!instance || !Number.isFinite(deg)) return
  const turned: WorkholdingInstance = {
    ...instance, worldPose: { ...instance.worldPose, rotation: { ...instance.worldPose.rotation, z: deg } },
  }
  const target = instance.tableMate?.target
  const mated = target ? poseForTableMate(project, turned, target, tableFor(project, setupId, bedId)) : null
  // owner 11-14: turning the vise on purpose turns the stock seated in it, and its parts, with it
  moveGearCarryingStock(instanceId, () => writeInstance(instanceId, { worldPose: mated?.worldPose ?? turned.worldPose }))
}

/** Lock or unlock mated gear (locked gear does not move by drag). */
export function setGearMateLocked(instanceId: string, locked: boolean): void {
  const instance = instanceById(state().project, instanceId)
  if (!instance) return
  writeInstance(instanceId, { tableMate: { target: instance.tableMate?.target ?? { kind: 'typed' }, locked } })
}

// ── Hold-downs and keep-out ──────────────────────────────────────────────────

/** Follow (the clamp moves with its stock or part edge) or Stay (it keeps its pose). Switching back
 *  to Follow puts it back on its edge at once. */
export function setClampFollow(instanceId: string, follow: boolean): void {
  const instance = instanceById(state().project, instanceId)
  const p = instance?.placement
  if (!instance || p?.kind !== 'boundary') return
  const { follow: _old, ...rest } = p
  const placement = follow ? rest : { ...rest, follow: false }
  writeInstance(instanceId, { placement })
}

function pinnedClamp(instanceId: string) {
  const project = state().project
  const found = clampInstance(project.workholding, instanceId)
  const p = found?.instance.placement
  const edge = p?.kind === 'boundary' ? resolveClampBoundary(project, p.target) : null
  return found && p?.kind === 'boundary' && edge ? { ...found, placement: p, edge, project } : null
}

/** Slide a pinned clamp one step along its edge (its length along the edge plus 10 mm, the step
 *  Place another uses). */
export function slideClampAlongEdge(instanceId: string): void {
  const c = pinnedClamp(instanceId)
  if (!c) return
  const step = clampWidthAlongEdge(c.project, c.definition) + 10
  state().moveClampOnEdge(instanceId, { fraction: slidFraction(c.edge, c.placement.fraction, step) })
}

/** Turn a pinned clamp about its own Z by `deg` (its turn on the edge; it stays where it is). */
export function turnClampOnEdge(instanceId: string, deg: number): void {
  const c = pinnedClamp(instanceId)
  if (!c) return
  const turned = ((c.placement.yawOffsetDeg + deg) % 360 + 540) % 360 - 180
  state().moveClampOnEdge(instanceId, { yawOffsetDeg: turned })
}

/** Move a pinned clamp to the same place on the next side of its edge. */
export function moveClampToNextEdge(instanceId: string): void {
  const c = pinnedClamp(instanceId)
  if (!c) return
  state().moveClampOnEdge(instanceId, { fraction: fractionOnSide(c.edge, c.placement.fraction, 1) })
}

/** A copy of a pinned clamp at the same place on every other side of its stock (one undo step).
 *  Returns the new ids. */
export function patternClampAroundStock(instanceId: string): string[] {
  const c = pinnedClamp(instanceId)
  if (!c) return []
  const fractions = patternFractions(c.edge, c.placement.fraction)
  const made: string[] = []
  asOneUndoStep(() => {
    for (const fraction of fractions) {
      const [id] = state().duplicateClamps([instanceId])
      if (!id) continue
      state().moveClampOnEdge(id, { fraction })
      made.push(id)
    }
  })
  return made
}

/** True for a clamp pinned to a stock edge (Pattern around stock is offered for it). */
export function clampOnStockEdge(instanceId: string): boolean {
  return pinnedClamp(instanceId)?.placement.target.kind === 'stock'
}

/** True for a clamp pinned to any edge (Slide along edge, Turn, Move to another edge). */
export function clampOnEdge(instanceId: string): boolean {
  return pinnedClamp(instanceId) !== null
}

/** Extra keep-out all round the gear, mm (0 = its shape alone). */
export function setGearKeepOut(instanceId: string, mm: number): void {
  const instance = instanceById(state().project, instanceId)
  if (!instance) return
  const value = Number.isFinite(mm) && mm > 0 ? mm : 0
  if (value === 0) {
    if (instance.keepOutMm === undefined) return
    state().pushHistory()
    useCamStore.setState((s) => ({
      project: withWorkholdingModel(s.project, {
        definitions: s.project.workholding?.definitions ?? [],
        instances: (s.project.workholding?.instances ?? []).map((i) => {
          if (i.id !== instanceId) return i
          const { keepOutMm: _gone, ...rest } = i
          return rest
        }),
      }),
    }))
    return
  }
  writeInstance(instanceId, { keepOutMm: value })
}

// ── Seat the stock ───────────────────────────────────────────────────────────

function moved(v: Vec3, d: Vec3): Vec3 {
  return { x: v.x + d.x, y: v.y + d.y, z: v.z + d.z }
}

/**
 * Seat the setup's stock against a gear face: the stock and the parts on it move, the gear stays.
 * A fixed stock moves as a rigid fixture (its parts and its stock-corner work origin ride with
 * it); an auto stock moves by moving the parts it wraps. This setup's linked parts move with it.
 * Returns the line to show.
 */
export function seatStockOnGear(
  setupId: string,
  instanceId: string,
  face: { id: string } | { pick: FacePick },
): string | null {
  const project = state().project
  const instance = instanceById(project, instanceId)
  const stock = setupStock(project, setupId)
  if (!instance) return null
  const seat = seatSetupStock(project, setupId, instance, face)
  if (!seat.ok || !stock) return seat.message
  const d = seat.delta
  const setup = project.setups.find((s) => s.id === setupId)
  const sameMate = 'id' in face && setup?.stockMate?.equipmentId === instanceId &&
    setup.stockMate.equipmentFace === face.id && setup.stockMate.stockFace === seat.stockFace
  if (d.x === 0 && d.y === 0 && d.z === 0 && sameMate) return seat.message
  asOneUndoStep(() => {
    if (d.x !== 0 || d.y !== 0 || d.z !== 0) {
      const fixed = project.sceneStock.fixedStocks.find((fs) => fs.id === stock.id)
      if (fixed) {
        state().updateFixedStock(fixed.id, { position: moved(fixed.position, d) })
      } else {
        const items = new Set<string>()
        for (const g of project.geometry) {
          if (g.stockId !== stock.id) continue
          if (!isModelOriginGeometry(g)) {
            state().updateGeometryTransform(g.id, moved(g.position, d), g.rotation)
            continue
          }
          const item = g.modelItemId ?? LEGACY_MODEL_ITEM_ID
          if (items.has(item)) continue
          items.add(item)
          const frame = resolveModelReferenceFrame(project.modelItemPlacements ?? [], item, g.modelBody?.ref.bodyId)
          state().updateModelItemPlacement(item, g.modelBody?.ref.bodyId, moved(frame.position, d), frame.rotation)
        }
      }
    }
    const mate = 'id' in face
      ? { equipmentId: instanceId, equipmentFace: face.id, stockFace: seat.stockFace }
      : undefined
    state().pushHistory()
    useCamStore.setState((s) => ({
      project: {
        ...s.project,
        setups: s.project.setups.map((st) => {
          if (st.id !== setupId) return st
          const partLinks = st.partLinks?.map((l) => ({ ...l, pose: { ...l.pose, position: moved(l.pose.position, d) } }))
          const { stockMate: _old, ...rest } = st
          return { ...rest, ...(partLinks ? { partLinks } : {}), ...(mate ? { stockMate: mate } : {}) }
        }),
      },
    }))
  })
  return seat.message
}

/** A gear face lies on a side of the box (normal square to an axis, pointing at the box). */
function faceOnBox(face: FacePick, box: { min: Vec3; max: Vec3 }, tolMm: number): boolean {
  const axes = ['x', 'y', 'z'] as const
  for (const a of axes) {
    const n = face.normal[a]
    if (Math.abs(n) < 0.999) continue
    const side = n > 0 ? box.min[a] : box.max[a]
    if (Math.abs(face.point[a] - side) > tolMm) return false
    return axes.every(b => b === a || (face.point[b] >= box.min[b] - tolMm && face.point[b] <= box.max[b] + tolMm))
  }
  return false
}

/**
 * The gear holding this setup's stock: the recorded seat (Seat stock), or gear in this setup with a
 * face lying on a side of the stock. A stock seated in a vise carries that vise when its part moves.
 */
export function gearHoldingStock(project: Project, setupId: string, tolMm = 0.05): string[] {
  const stock = setupStock(project, setupId)
  if (!stock) return []
  const box = stockBox(stock)
  const ids = new Set<string>()
  const mate = project.setups.find(s => s.id === setupId)?.stockMate
  if (mate) ids.add(mate.equipmentId)
  for (const instance of project.workholding?.instances ?? []) {
    if (ids.has(instance.id) || !gearInSetup(project, instance, setupId).included) continue
    if (gearFaces(project, instance, setupId).some(f => faceOnBox(f.face, box, tolMm))) ids.add(instance.id)
  }
  return [...ids]
}

/** The parts a stock holds: an auto stock's by the resolver its drawn box uses, a fixed stock's by stockId. */
function stockMemberIds(project: Project, stock: PhysicalStock): Set<string> {
  const rows = stock.mode === 'derived'
    ? derivedStockMembers(stock, project.geometry, project.stocks ?? [], linkedPartIds(project.setups))
    : project.geometry.filter(g => g.stockId === stock.id)
  return new Set(rows.map(g => g.id))
}

/** The gear holding the stock this part sits in, or null: a part in vise-seated stock is anchored. */
export function gearAnchoringPart(project: Project, setupId: string | null | undefined, geometryId: string): { id: string; name: string } | null {
  if (!setupId) return null
  const stock = setupStock(project, setupId)
  const row = project.geometry.find(g => g.id === geometryId)
  if (!stock || !row || !stockMemberIds(project, stock).has(row.id)) return null
  const id = gearHoldingStock(project, setupId)[0]
  if (!id) return null
  const instance = instanceById(project, id)
  const definition = project.workholding?.definitions.find(d => d.id === instance?.definitionId)
  return { id, name: definition?.name || id }
}

/**
 * The owner's 11-14 ruling: the vise is the anchor. A part in stock seated in a vise does not move
 * by its card's Placed boxes or its Move handle; the console says why, naming the vise. True when
 * the move was refused (nothing changed).
 */
export function refuseAnchoredPartMove(setupId: string | null | undefined, geometryId: string): boolean {
  const gear = gearAnchoringPart(state().project, setupId, geometryId)
  if (!gear) return false
  state().addConsoleEvent({
    severity: 'warning', source: 'workholding', entityRef: { kind: 'geometry', id: geometryId },
    // short enough to show whole in the console pill (text-fit; owner 11-14: never silent)
    message: textFor('ui2-workholding.m3a2')('heldBy', { name: gear.name }),
  })
  return true
}

let carrying = false

/** A rigid move of gear about Z: its origin goes from `from` to `to` and it turns `turnDeg` about Z. */
interface GearMove { from: Vec3; to: Vec3; turnDeg: number }

/** Where a pose riding on the gear goes: its origin turned about the gear's origin and slid with
 *  it; its rotation turned about world Z (XYZ Euler, R = Rx * Ry * Rz). */
function ridePose(pose: { position: Vec3; rotation: Vec3 }, m: GearMove): { position: Vec3; rotation: Vec3 } {
  const a = (m.turnDeg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a)
  const dx = pose.position.x - m.from.x, dy = pose.position.y - m.from.y
  const position = { x: m.to.x + c * dx - s * dy, y: m.to.y + s * dx + c * dy, z: pose.position.z + m.to.z - m.from.z }
  if (Math.abs(m.turnDeg) < 1e-12) return { position, rotation: { ...pose.rotation } }
  const R = rotationMatrixXYZ(pose.rotation)
  // rows of Rz(a) * R
  const m11 = c * R.col1.x - s * R.col1.y, m12 = c * R.col2.x - s * R.col2.y, m13 = c * R.col3.x - s * R.col3.y
  const m22 = s * R.col2.x + c * R.col2.y, m23 = s * R.col3.x + c * R.col3.y
  const m32 = R.col2.z, m33 = R.col3.z
  const deg = (r: number) => (r * 180) / Math.PI
  const y = Math.asin(Math.max(-1, Math.min(1, m13)))
  const rotation = Math.abs(m13) < 0.9999999
    ? { x: deg(Math.atan2(-m23, m33)), y: deg(y), z: deg(Math.atan2(-m12, m11)) }
    : { x: deg(Math.atan2(m32, m22)), y: deg(y), z: 0 }
  return { position, rotation }
}

/**
 * Moving gear on purpose (its handle, a table mate, or its Turn) carries the stock seated in it:
 * run `move`; when it slid or turned the gear about Z, every setup's stock held by that gear, and
 * the parts in it, ride with it (owner 11-14: the anchor moves only on purpose, and what it holds
 * goes with it). One undo step.
 */
export function moveGearCarryingStock(instanceId: string, move: () => void): void {
  if (carrying) { move(); return }
  const before = state().project
  const instance0 = instanceById(before, instanceId)
  const setups = instance0 ? before.setups.filter(s => gearHoldingStock(before, s.id).includes(instanceId)) : []
  carrying = true
  try {
    asOneUndoStep(() => {
      move()
      const instance1 = instanceById(state().project, instanceId)
      if (!instance0 || !instance1 || setups.length === 0) return
      const r0 = instance0.worldPose.rotation, r1 = instance1.worldPose.rotation
      // only a slide and a turn about Z ride; a tilt of the gear is not carried
      if (Math.abs(r0.x - r1.x) > 1e-9 || Math.abs(r0.y - r1.y) > 1e-9) return
      const m: GearMove = { from: instance0.worldPose.position, to: instance1.worldPose.position, turnDeg: r1.z - r0.z }
      const still = (['x', 'y', 'z'] as const).every(k => Math.abs(m.to[k] - m.from[k]) < 1e-9)
      if (still && Math.abs(m.turnDeg) < 1e-9) return
      carryStock(before, setups.map(s => s.id), m)
    })
  } finally {
    carrying = false
  }
}

/** These setups' stock (each stock once) and the parts in it ride with the gear; a part file's link
 *  rides with its row (a Design part's link is an offset on its placement, which rides). */
function carryStock(project: Project, setupIds: string[], m: GearMove): void {
  const done = new Set<string>()
  const items = new Set<string>()
  const files = new Set<string>()
  for (const setupId of setupIds) {
    const stock = setupStock(project, setupId)
    if (!stock || done.has(stock.id)) continue
    done.add(stock.id)
    const members = stockMemberIds(project, stock)
    const fixed = project.sceneStock.fixedStocks.find(fs => fs.id === stock.id)
    if (fixed) {
      // a fixed box stays square to the machine: it becomes the box of its turned corners. It rides
      // as a fixture (its work origin and nest go along); its parts are then put exactly where the
      // gear takes them, below.
      const corners = [0, 1].flatMap(i => [0, 1].map(j => ridePose({
        position: { x: fixed.position.x + i * fixed.width, y: fixed.position.y + j * fixed.height, z: fixed.position.z }, rotation: { x: 0, y: 0, z: 0 },
      }, m).position))
      const minX = Math.min(...corners.map(p => p.x)), minY = Math.min(...corners.map(p => p.y))
      state().updateFixedStock(fixed.id, {
        position: { x: minX, y: minY, z: corners[0].z },
        width: Math.max(...corners.map(p => p.x)) - minX, height: Math.max(...corners.map(p => p.y)) - minY,
      })
    }
    for (const g of project.geometry) {
      if (!members.has(g.id)) continue
      if (!isModelOriginGeometry(g)) {
        files.add(g.id)
        const to = ridePose({ position: g.position, rotation: g.rotation }, m)
        state().updateGeometryTransform(g.id, to.position, to.rotation)
        continue
      }
      const item = g.modelItemId ?? LEGACY_MODEL_ITEM_ID
      if (items.has(item)) continue
      items.add(item)
      const frame = resolveModelReferenceFrame(project.modelItemPlacements ?? [], item, g.modelBody?.ref.bodyId)
      const to = ridePose({ position: frame.position, rotation: frame.rotation }, m)
      state().updateModelItemPlacement(item, g.modelBody?.ref.bodyId, to.position, to.rotation)
    }
  }
  const ids = new Set(setupIds)
  state().pushHistory()
  useCamStore.setState(s => ({
    project: {
      ...s.project,
      setups: s.project.setups.map(st => !ids.has(st.id) || !st.partLinks ? st : {
        ...st,
        partLinks: st.partLinks.map(l => l.partKind === 'geometry' && files.has(l.partId) ? { ...l, pose: ridePose(l.pose, m) } : l),
      }),
    },
  }))
}

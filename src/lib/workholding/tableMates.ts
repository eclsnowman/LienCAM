import { machineTravel } from '../../types'
// UI M3 lane A2: mate table gear (a vise, fixture plate or corner square) to the machine table.
//
// Plan page section 03, "Mates": equipment to table - a grid hole, a T-slot, the table corner, or
// typed numbers (src/types/beds.ts TableMateTarget). A mate is a one-shot placement, like Close
// on part: it sets the gear's world pose from the table and stores what it was mated to, so the
// Properties card can say "mated to hole C3" and Mate again re-applies it. Rotation is kept; the
// mate only moves the gear.
//
// The table is the machine's table record (MachineConfig.table, edited in the Machine window);
// whatever it leaves out is read from the machine travel, in project coordinates: X 0..travel X,
// Y 0..travel Y, top at Z 0 (the same frame stock and parts are placed in). On it, a hole grid at
// 50 mm pitch starting 25 mm in from the X-min/Y-min corner, columns lettered along X (A, B, ...
// Z, AA, ...) and rows numbered along Y from 1, and T-slots running along X, evenly spaced across
// Y. `tableLayoutOf` is the one place that says so. A fixture plate on the table has the same
// kind of grid on its top (`gearHoleLayout`), so a vise can sit on "Fixture plate · hole C3".
//
// Where the gear sits: its footprint is the box of every component at its own opening. A grid
// hole puts the footprint's XY centre over the hole, a T-slot puts the centre on the slot's line
// at the distance along it, a corner puts the footprint's corner on the table's corner, and every
// mate but 'typed' sets the footprint's bottom on the table top.
//
// Nothing here refuses a placement the software can make. A hole name that names no hole on this
// table cannot be placed, and says so in one line; nothing moves.

import type { MachineConfig, Project, Vec3, WorkholdingInstance, WorkholdingPose } from '../../types'
import type { TableMateTarget } from '../../types/beds'
import { instanceWorldBox } from './reuse'

export const TABLE_GRID_PITCH_MM = 50
export const TABLE_GRID_INSET_MM = 25
/** Roughly one T-slot per this much table depth, between 1 and 9 slots. */
const SLOT_SPACING_MM = 125

export interface TableSlot {
  /** 0-based, from Y-min. */
  readonly index: number
  /** The slot's centre line, project Y. */
  readonly y: number
}

export interface TableLayout {
  readonly min: { readonly x: number; readonly y: number }
  readonly max: { readonly x: number; readonly y: number }
  /** The table top, project Z. */
  readonly topZ: number
  readonly grid: {
    readonly pitchMm: number
    /** Hole A1. */
    readonly first: { readonly x: number; readonly y: number }
    readonly columns: number
    readonly rows: number
  }
  /** T-slots run along X. */
  readonly slots: readonly TableSlot[]
}

function positive(n: number | undefined, fallback: number): number {
  return Number.isFinite(n) && (n as number) > 0 ? (n as number) : fallback
}

function finite(n: number | undefined, fallback: number): number {
  return Number.isFinite(n) ? (n as number) : fallback
}

/** A hole grid over a rectangle: holes `pitch` apart from `first` while they stay on it. */
function gridOver(
  max: { x: number; y: number }, pitchMm: number, first: { x: number; y: number },
): TableLayout['grid'] {
  const columns = Math.max(1, Math.floor((max.x - first.x) / pitchMm + 1e-9) + 1)
  const rows = Math.max(1, Math.floor((max.y - first.y) / pitchMm + 1e-9) + 1)
  return { pitchMm, first, columns, rows }
}

/** The table of a bed's machine, in project coordinates: the machine's table record where it has
 *  one, anything it leaves out read from the travel (see the header for the defaults). */
export function tableLayoutOf(machine: Pick<MachineConfig, 'travel' | 'table'> & Partial<MachineConfig> | undefined): TableLayout {
  const table = machine?.table
  const width = positive(table?.size?.x, positive(machine ? machineTravel(machine as MachineConfig).x : undefined, 600))
  const depth = positive(table?.size?.y, positive(machine ? machineTravel(machine as MachineConfig).y : undefined, 400))
  const min = { x: finite(table?.min?.x, 0), y: finite(table?.min?.y, 0) }
  const max = { x: min.x + width, y: min.y + depth }
  const pitch = positive(table?.grid?.pitchMm, TABLE_GRID_PITCH_MM)
  const inset = Math.min(TABLE_GRID_INSET_MM, width / 2, depth / 2)
  const first = table?.grid?.first && Number.isFinite(table.grid.first.x) && Number.isFinite(table.grid.first.y)
    ? { ...table.grid.first } : { x: min.x + inset, y: min.y + inset }
  const slotYs = (table?.slotYs ?? []).filter((y) => Number.isFinite(y))
  const slotCount = Math.min(9, Math.max(1, Math.round(depth / SLOT_SPACING_MM)))
  const slots = slotYs.length > 0
    ? [...slotYs].sort((a, b) => a - b).map((y, index) => ({ index, y }))
    : Array.from({ length: slotCount }, (_, index) => ({ index, y: min.y + (depth * (index + 1)) / (slotCount + 1) }))
  return { min, max, topZ: finite(table?.topZ, 0), grid: gridOver(max, pitch, first), slots }
}

/** The hole grid on top of a piece of table gear (a fixture plate): its footprint's top, holes at
 *  the table pitch from 25 mm in. Null when it has no footprint. */
export function gearHoleLayout(project: MateProject, plate: WorkholdingInstance): TableLayout | null {
  const box = instanceWorldBox(project, plate)
  if (!box) return null
  const min = { x: box.min.x, y: box.min.y }
  const max = { x: box.max.x, y: box.max.y }
  const inset = Math.min(TABLE_GRID_INSET_MM, (max.x - min.x) / 2, (max.y - min.y) / 2)
  return {
    min, max, topZ: box.max.z,
    grid: gridOver(max, TABLE_GRID_PITCH_MM, { x: min.x + inset, y: min.y + inset }),
    slots: [],
  }
}

/** A grid column's letters: 0 -> A, 25 -> Z, 26 -> AA. */
export function columnLetters(column: number): string {
  let n = Math.max(0, Math.floor(column))
  let out = ''
  do {
    out = String.fromCharCode(65 + (n % 26)) + out
    n = Math.floor(n / 26) - 1
  } while (n >= 0)
  return out
}

/** "C3" -> { column: 2, row: 2 } (0-based), or null when it is not a hole name. */
export function parseHoleName(name: string): { column: number; row: number } | null {
  const m = /^\s*([A-Za-z]+)\s*(\d+)\s*$/.exec(name)
  if (!m) return null
  let column = 0
  for (const ch of m[1].toUpperCase()) column = column * 26 + (ch.charCodeAt(0) - 64)
  const row = Number(m[2])
  return row >= 1 ? { column: column - 1, row: row - 1 } : null
}

export function holeName(column: number, row: number): string {
  return `${columnLetters(column)}${row + 1}`
}

/** A hole's centre on the table top, or null when the table has no hole of that name. */
export function holeCentre(layout: TableLayout, name: string): Vec3 | null {
  const at = parseHoleName(name)
  if (!at || at.column >= layout.grid.columns || at.row >= layout.grid.rows) return null
  return {
    x: layout.grid.first.x + at.column * layout.grid.pitchMm,
    y: layout.grid.first.y + at.row * layout.grid.pitchMm,
    z: layout.topZ,
  }
}

/** The hole nearest a table point (a drag snaps to it). */
export function nearestHole(layout: TableLayout, at: { x: number; y: number }): string {
  const { first, pitchMm, columns, rows } = layout.grid
  const column = Math.min(columns - 1, Math.max(0, Math.round((at.x - first.x) / pitchMm)))
  const row = Math.min(rows - 1, Math.max(0, Math.round((at.y - first.y) / pitchMm)))
  return holeName(column, row)
}

/** The slot a mate names; a slot number past the last is the last slot. */
export function slotOf(layout: TableLayout, slot: number): TableSlot {
  const i = Math.min(layout.slots.length - 1, Math.max(0, Math.round(Number.isFinite(slot) ? slot : 0)))
  return layout.slots[i]
}

export interface TableMateResult {
  /** The gear's new world pose; equal to the old one for 'typed'. */
  readonly worldPose: WorkholdingPose
  /** One line for the console or the Properties card. */
  readonly message: string
}

type MateProject = Pick<Project, 'geometry' | 'modelItemPlacements' | 'workholding'>

/**
 * Where `instance` sits when mated to `target` on `layout`. Null only when a grid hole names no
 * hole on this table (then nothing moves; `mateFailure` says why).
 */
export function poseForTableMate(
  project: MateProject,
  instance: WorkholdingInstance,
  target: TableMateTarget,
  layout: TableLayout,
): TableMateResult | null {
  const pose = instance.worldPose
  if (target.kind === 'typed') return { worldPose: pose, message: 'Placed by the numbers typed.' }
  const box = instanceWorldBox(project, instance) ?? {
    min: { ...pose.position }, max: { ...pose.position },
  }
  const centre = { x: (box.min.x + box.max.x) / 2, y: (box.min.y + box.max.y) / 2 }
  let dx: number
  let dy: number
  let dz = layout.topZ - box.min.z
  let message: string
  if (target.kind === 'grid-hole') {
    const on = target.onEquipmentId ? project.workholding?.instances.find((i) => i.id === target.onEquipmentId) : undefined
    const onLayout = on && on.id !== instance.id ? gearHoleLayout(project, on) : null
    if (target.onEquipmentId && !onLayout) return null
    const grid = onLayout ?? layout
    const hole = holeCentre(grid, target.hole)
    if (!hole) return null
    dx = hole.x - centre.x
    dy = hole.y - centre.y
    dz = grid.topZ - box.min.z
    const onName = on ? `${gearName(project, on)} · ` : ''
    message = `Centred over ${onName}hole ${target.hole.trim().toUpperCase()}.`
  } else if (target.kind === 't-slot') {
    const slot = slotOf(layout, target.slot)
    const along = Number.isFinite(target.alongMm) ? target.alongMm : 0
    dx = layout.min.x + along - centre.x
    dy = slot.y - centre.y
    message = `Centred on T-slot ${slot.index + 1}, ${along} mm along it.`
  } else {
    const xMax = target.corner === 'x-max-y-min' || target.corner === 'x-max-y-max'
    const yMax = target.corner === 'x-min-y-max' || target.corner === 'x-max-y-max'
    dx = xMax ? layout.max.x - box.max.x : layout.min.x - box.min.x
    dy = yMax ? layout.max.y - box.max.y : layout.min.y - box.min.y
    message = 'Set in the table corner.'
  }
  return {
    worldPose: {
      position: { x: pose.position.x + dx, y: pose.position.y + dy, z: pose.position.z + dz },
      rotation: { ...pose.rotation },
    },
    message,
  }
}

function gearName(project: MateProject, instance: WorkholdingInstance): string {
  const d = project.workholding?.definitions.find((x) => x.id === instance.definitionId)
  return d?.name || instance.id
}

/** The line shown when a mate cannot be made. */
export function mateFailure(target: TableMateTarget, layout: TableLayout, project?: MateProject): string {
  if (target.kind === 'grid-hole' && target.onEquipmentId && project) {
    const on = project.workholding?.instances.find((i) => i.id === target.onEquipmentId)
    const grid = on ? gearHoleLayout(project, on) : null
    if (!on || !grid) return 'That piece of gear is no longer on the table.'
    const last = holeName(grid.grid.columns - 1, grid.grid.rows - 1)
    return `${gearName(project, on)} has no hole "${target.hole}"; its holes run from A1 to ${last}.`
  }
  if (target.kind === 'grid-hole') {
    const last = holeName(layout.grid.columns - 1, layout.grid.rows - 1)
    return `This table has no hole "${target.hole}"; its holes run from A1 to ${last}.`
  }
  return 'This mate could not be made.'
}

/** Locked gear does not move by drag (TableMate.locked; gear with no mate drags freely). */
export function gearDragLocked(instance: Pick<WorkholdingInstance, 'tableMate'>): boolean {
  return instance.tableMate?.locked === true
}

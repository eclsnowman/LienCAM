import { stockMaterialMask, type StockVolume } from '../../geometry/stockShape'
// WO-3332: 2D Adaptive / Pocket "Boundary = Stock" with a Bottom of cut.
//
// When the part has no single proven floor (a block with a pocket in its top, a
// plain block smaller than its stock, an STL part), the Stock boundary still
// clears everything in the stock that is not the part, down to a Bottom of cut.
//
// Fix round 1: the island at a cutting level is the part as it stands AT AND
// ABOVE that level, not its whole footprint. Above the part's top there is no
// island (the top skin is cleared down to it); inside a pocket's depth the pocket
// is open (cleared down to its floor); below it the full outline stands. The
// depth is cut in runs, one per stretch of levels sharing one region, each
// ending on a flat face of the part (or the Bottom of cut), so floor stock to
// leave sits on every floor.
//
// The part above a level is rasterised CONSERVATIVELY on a grid laid over the
// stock: a cell is part when the projection of any triangle reaching above the
// level touches it. A column with no part triangle above the level is open to
// the cutter from above (solid above a level always has a top face above it), so
// free cells the part encloses there - a pocket, a through hole - are cleared,
// never filled. The region handed to the worker is the free cells' outline, so
// the cutter can only ever reach the part's walls, never cross them; it may
// leave up to about one cell of extra material on a wall, which a roughing pass
// leaves anyway.
//
// Pure: meshes in, loops and the compiled target evidence out. The store reads
// the meshes; this file never touches the project.

import type { PlanarRoughCompilerStock } from './planarRoughCompile'
import {
  PLANAR_ROUGH_TARGET_REPRESENTATION,
  type PlanarRoughTargetCompilationEvidence,
} from './planarRough'
import type { SmartHeightBoundsMm } from './types'
import { smartHeightEvidenceFingerprint } from './adaptive3d'

type Pt = { x: number; y: number }

export const STOCK_OUTLINE_TARGET_REPRESENTATION = 'stock-outline-target-v1' as const

/** A triangle mesh in machine/world millimetres. */
export interface StockOutlineMesh {
  readonly positions: ArrayLike<number>
  readonly indices: ArrayLike<number>
}

export interface StockFreeRegionInput {
  volume?: StockVolume
  /** The stock footprint (machine XY). */
  stock: { minX: number; minY: number; maxX: number; maxY: number }
  /** Every part assigned to the stock, world frame. */
  meshes: readonly StockOutlineMesh[]
  /** Bottom of cut (machine Z): part below it is not in the way. */
  bottomZ: number
  /**
   * How far past the stock edge the region may reach (air: nothing to cut
   * there). The tool radius lets the cutter centre reach the stock edge, so a
   * ring of stock narrower than the cutter around the part is still cleared.
   */
  outsideMarginMm?: number
  cellMm?: number
  maxCells?: number
}

export interface StockFreeRegionLoop {
  /** 'outer' winds CCW and bounds material to clear; 'island' winds CW. */
  kind: 'outer' | 'island'
  points: Pt[]
  /** The connected piece of the region this loop bounds: one outer and its islands share it. */
  component: number
}

export interface StockFreeRegion {
  loops: StockFreeRegionLoop[]
  /** Free area inside the stock itself (the margin past its edge is not counted). */
  freeAreaMm2: number
  cellMm: number
}

const DEFAULT_CELL_MM = 0.1
const DEFAULT_MAX_CELLS = 2_000_000
const Z_EPS_MM = 1e-6
const XY_EPS_MM = 1e-9
/** A free piece with less stock than this in it is not worth a run. */
const MIN_PIECE_AREA_MM2 = 1e-6

/** Closed (touching counts) separating-axis test of a triangle against a cell. */
function triangleTouchesCell(
  ax: number, ay: number, bx: number, by: number, cx: number, cy: number,
  x0: number, y0: number, x1: number, y1: number,
): boolean {
  if (Math.max(ax, bx, cx) < x0 - XY_EPS_MM || Math.min(ax, bx, cx) > x1 + XY_EPS_MM) return false
  if (Math.max(ay, by, cy) < y0 - XY_EPS_MM || Math.min(ay, by, cy) > y1 + XY_EPS_MM) return false
  const edges: Array<[number, number, number, number]> = [[ax, ay, bx, by], [bx, by, cx, cy], [cx, cy, ax, ay]]
  for (const [px, py, qx, qy] of edges) {
    const nx = py - qy
    const ny = qx - px
    const length = Math.hypot(nx, ny)
    if (length <= XY_EPS_MM) continue
    const ta = ax * nx + ay * ny
    const tb = bx * nx + by * ny
    const tc = cx * nx + cy * ny
    const c0 = x0 * nx + y0 * ny
    const c1 = x1 * nx + y0 * ny
    const c2 = x0 * nx + y1 * ny
    const c3 = x1 * nx + y1 * ny
    const eps = XY_EPS_MM * length
    if (Math.max(ta, tb, tc) < Math.min(c0, c1, c2, c3) - eps) return false
    if (Math.min(ta, tb, tc) > Math.max(c0, c1, c2, c3) + eps) return false
  }
  return true
}

/**
 * The stock footprint less the part's footprint above `bottomZ`, as closed
 * loops: outers CCW (clear inside) and islands CW (the part). Empty loops and
 * zero area mean the part fills the stock.
 */
export function stockFreeRegion(input: StockFreeRegionInput): StockFreeRegion {
  const stock = input.stock
  const margin = Number.isFinite(input.outsideMarginMm) && (input.outsideMarginMm ?? 0) > 0 ? input.outsideMarginMm! : 0
  if (![stock.minX, stock.minY, stock.maxX, stock.maxY, input.bottomZ].every(Number.isFinite) ||
      !(stock.maxX > stock.minX) || !(stock.maxY > stock.minY)) {
    return { loops: [], freeAreaMm2: 0, cellMm: 0 }
  }
  const minX = stock.minX - margin
  const minY = stock.minY - margin
  const maxX = stock.maxX + margin
  const maxY = stock.maxY + margin
  const width = maxX - minX
  const height = maxY - minY
  const cell = Math.max(input.cellMm ?? DEFAULT_CELL_MM, Math.sqrt((width * height) / (input.maxCells ?? DEFAULT_MAX_CELLS)))
  const nx = Math.max(1, Math.ceil(width / cell - 1e-9))
  const ny = Math.max(1, Math.ceil(height / cell - 1e-9))
  const xAt = (i: number) => (i >= nx ? maxX : minX + i * cell)
  const yAt = (j: number) => (j >= ny ? maxY : minY + j * cell)
  const columnOf = (x: number) => Math.min(nx - 1, Math.max(0, Math.floor((x - minX) / cell)))
  const rowOf = (y: number) => Math.min(ny - 1, Math.max(0, Math.floor((y - minY) / cell)))

  const part = new Uint8Array(nx * ny)
  for (const mesh of input.meshes) {
    const { positions, indices } = mesh
    for (let t = 0; t + 2 < indices.length; t += 3) {
      const ia = indices[t] * 3
      const ib = indices[t + 1] * 3
      const ic = indices[t + 2] * 3
      const ax = positions[ia], ay = positions[ia + 1], az = positions[ia + 2]
      const bx = positions[ib], by = positions[ib + 1], bz = positions[ib + 2]
      const cx = positions[ic], cy = positions[ic + 1], cz = positions[ic + 2]
      if (![ax, ay, az, bx, by, bz, cx, cy, cz].every(Number.isFinite)) continue
      // Part entirely at or below the Bottom of cut is not in the cutter's way.
      if (Math.max(az, bz, cz) <= input.bottomZ + Z_EPS_MM) continue
      const loX = Math.min(ax, bx, cx), hiX = Math.max(ax, bx, cx)
      const loY = Math.min(ay, by, cy), hiY = Math.max(ay, by, cy)
      if (hiX < minX - XY_EPS_MM || loX > maxX + XY_EPS_MM || hiY < minY - XY_EPS_MM || loY > maxY + XY_EPS_MM) continue
      // Widen by one cell so a triangle on a grid line marks the cells on both sides.
      const i0 = columnOf(loX - XY_EPS_MM), i1 = columnOf(hiX + XY_EPS_MM)
      const j0 = rowOf(loY - XY_EPS_MM), j1 = rowOf(hiY + XY_EPS_MM)
      for (let j = j0; j <= j1; j += 1) {
        const y0 = yAt(j), y1 = yAt(j + 1)
        for (let i = i0; i <= i1; i += 1) {
          const index = j * nx + i
          if (part[index]) continue
          if (triangleTouchesCell(ax, ay, bx, by, cx, cy, xAt(i), y0, xAt(i + 1), y1)) part[index] = 1
        }
      }
    }
  }

  // Every column with no part above the Bottom of cut is open from above: a
  // pocket or a through hole the part encloses is cleared like the stock around
  // it. Free cells are grouped into 4-connected pieces, the same pieces the
  // outline walk below keeps apart.
  const mask = input.volume ? stockMaterialMask(input.volume, { x0: minX, y0: minY, nx, ny, cell }, input.bottomZ, margin) : undefined
  const free = new Uint8Array(nx * ny)
  for (let index = 0; index < free.length; index += 1) free[index] = part[index] || (mask && !mask.expanded[index]) ? 0 : 1
  const label = new Int32Array(nx * ny).fill(-1)
  let pieces = 0
  const stack: number[] = []
  for (let first = 0; first < free.length; first += 1) {
    if (!free[first] || label[first] >= 0) continue
    label[first] = pieces
    stack.push(first)
    while (stack.length > 0) {
      const index = stack.pop()!
      const i = index % nx
      const visit = (next: number) => {
        if (free[next] && label[next] < 0) { label[next] = pieces; stack.push(next) }
      }
      if (i > 0) visit(index - 1)
      if (i < nx - 1) visit(index + 1)
      if (index >= nx) visit(index - nx)
      if (index + nx < free.length) visit(index + nx)
    }
    pieces += 1
  }

  // Only material inside the stock counts: the margin past its edge is air. A
  // piece with no stock in it (air past the stock edge, cut off by a part that
  // overhangs the stock) has nothing to clear.
  const pieceArea = new Float64Array(pieces)
  for (let j = 0; j < ny; j += 1) {
    const overlapY = Math.max(0, Math.min(yAt(j + 1), stock.maxY) - Math.max(yAt(j), stock.minY))
    if (overlapY <= 0) continue
    for (let i = 0; i < nx; i += 1) {
      const piece = label[j * nx + i]
      if (piece < 0 || (mask && !mask.material[j * nx + i])) continue
      pieceArea[piece] += Math.max(0, Math.min(xAt(i + 1), stock.maxX) - Math.max(xAt(i), stock.minX)) * overlapY
    }
  }
  const kept = new Int32Array(pieces).fill(-1)
  let keptCount = 0
  let freeAreaMm2 = 0
  for (let piece = 0; piece < pieces; piece += 1) {
    if (pieceArea[piece] <= MIN_PIECE_AREA_MM2) continue
    kept[piece] = keptCount
    keptCount += 1
    freeAreaMm2 += pieceArea[piece]
  }
  if (keptCount === 0) return { loops: [], freeAreaMm2: 0, cellMm: cell }
  for (let index = 0; index < free.length; index += 1) {
    if (free[index] && kept[label[index]] < 0) free[index] = 0
  }

  const loops = traceFreeLoops(free, nx, ny, xAt, yAt)
    .map(loop => ({ ...loop, component: kept[label[loop.cell]] }))
    .map(({ kind, points, component }) => ({ kind, points, component }))
  return { loops, freeAreaMm2, cellMm: cell }
}

/** Two flat faces closer than this in Z are one floor. */
const FLAT_Z_EPS_MM = 1e-3
/** A flat face smaller than this (a facet of a tessellated curve) makes no floor of its own. */
const MIN_FLOOR_AREA_MM2 = 0.01
/** Floors kept per operation, largest first; the region of every run stays conservative without them. */
const DEFAULT_MAX_FLOORS = 24

/**
 * The Z of every flat face of the part strictly between the Bottom of cut and the
 * stock top, highest first: the part's top, a pocket floor, a step. These are the
 * levels where the part's section changes for a prismatic part.
 */
export function stockPartFloorLevels(
  meshes: readonly StockOutlineMesh[], bottomZ: number, topZ: number, maxFloors = DEFAULT_MAX_FLOORS,
): number[] {
  const floors = new Map<number, { z: number; areaMm2: number }>()
  for (const { positions, indices } of meshes) {
    for (let t = 0; t + 2 < indices.length; t += 3) {
      const ia = indices[t] * 3
      const ib = indices[t + 1] * 3
      const ic = indices[t + 2] * 3
      const ax = positions[ia], ay = positions[ia + 1], az = positions[ia + 2]
      const bx = positions[ib], by = positions[ib + 1], bz = positions[ib + 2]
      const cx = positions[ic], cy = positions[ic + 1], cz = positions[ic + 2]
      if (![ax, ay, az, bx, by, bz, cx, cy, cz].every(Number.isFinite)) continue
      if (Math.max(az, bz, cz) - Math.min(az, bz, cz) > FLAT_Z_EPS_MM) continue
      const z = (az + bz + cz) / 3
      if (z <= bottomZ + FLAT_Z_EPS_MM || z >= topZ - FLAT_Z_EPS_MM) continue
      const areaMm2 = Math.abs((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)) / 2
      const key = Math.round(z / FLAT_Z_EPS_MM)
      const floor = floors.get(key)
      if (floor) floor.areaMm2 += areaMm2
      else floors.set(key, { z, areaMm2 })
    }
  }
  return [...floors.values()]
    .filter(floor => floor.areaMm2 >= MIN_FLOOR_AREA_MM2)
    .sort((left, right) => right.areaMm2 - left.areaMm2 || right.z - left.z)
    .slice(0, Math.max(0, maxFloors))
    .map(floor => floor.z)
    .sort((left, right) => right - left)
}

export interface StockClearRunsInput {
  volume?: StockVolume
  stock: StockFreeRegionInput['stock']
  meshes: readonly StockOutlineMesh[]
  /** The stock top, machine Z: where the first run starts. */
  topZ: number
  /** Bottom of cut, machine Z. */
  bottomZ: number
  /** Mesh blanks need a material outline at each authored cutting depth. */
  stepdownMm?: number
  /** Floor stock to leave: a run after a floor starts that far above it, where the run above stopped. */
  floorStockMm?: number
  outsideMarginMm?: number
  cellMm?: number
  maxCells?: number
  maxFloors?: number
}

export interface StockClearRun {
  /** Machine Z the run cuts down from. */
  topZ: number
  /** The run's floor, machine Z: a part face, mesh-stock cutting depth or Bottom of cut. */
  bottomZ: number
  /** One connected piece of the region: its outer first, then its islands. */
  loops: StockFreeRegionLoop[]
}

export interface StockClearRuns {
  /** In cutting order: every run starts after the runs above its top. */
  runs: StockClearRun[]
  /** The largest free area of any band, inside the stock. */
  freeAreaMm2: number
  cellMm: number
}

/**
 * The stock less the part, cut in depth runs. The depth from the stock top to
 * the Bottom of cut is split at the part's flat faces; each band is cleared on
 * the region left by the part AT AND ABOVE the band's floor, so its top skin,
 * an open pocket and the ring around it are all cleared, and the part's section
 * at every level stands. A piece of the region that stays the same over
 * several bands (the ring around a block) is one run through them.
 */
export function stockClearRuns(input: StockClearRunsInput): StockClearRuns {
  const floorStock = Number.isFinite(input.floorStockMm) && (input.floorStockMm ?? 0) > 0 ? input.floorStockMm! : 0
  const shape = input.volume?.shape
  const blankMeshes = shape?.kind === 'mesh' ? [{ indices: shape.indices, positions: shape.positions.map((v, i) => v + (i % 3 === 0 ? input.volume!.min.x : i % 3 === 1 ? input.volume!.min.y : input.volume!.min.z)) }] : []
  const cuttingLevels: number[] = []
  const stepdown = input.stepdownMm
  if (shape?.kind === 'mesh' && stepdown !== undefined && Number.isFinite(stepdown) && stepdown > 0) {
    const count = Math.ceil((input.topZ - input.bottomZ) / stepdown)
    for (let index = 1; index < count; index++) cuttingLevels.push(input.topZ - index * stepdown)
  }
  const levels = [...new Set([input.topZ, ...stockPartFloorLevels([...input.meshes, ...blankMeshes], input.bottomZ, input.topZ, input.maxFloors), ...cuttingLevels, input.bottomZ])].sort((a, b) => b - a)
  const runs: StockClearRun[] = []
  let freeAreaMm2 = 0
  let cellMm = 0
  let open = new Map<string, StockClearRun>()
  for (let band = 0; band + 1 < levels.length; band += 1) {
    const bandBottom = levels[band + 1]
    // The run above stopped its floor stock above this band's top.
    const bandTop = band === 0 ? levels[0] : Math.min(levels[0], levels[band] + floorStock)
    const region = stockFreeRegion({
      stock: input.stock,
      volume: input.volume,
      meshes: input.meshes,
      bottomZ: bandBottom,
      ...(input.outsideMarginMm === undefined ? {} : { outsideMarginMm: input.outsideMarginMm }),
      ...(input.cellMm === undefined ? {} : { cellMm: input.cellMm }),
      ...(input.maxCells === undefined ? {} : { maxCells: input.maxCells }),
    })
    freeAreaMm2 = Math.max(freeAreaMm2, region.freeAreaMm2)
    cellMm = region.cellMm
    const pieces = new Map<number, StockFreeRegionLoop[]>()
    for (const loop of region.loops) {
      const piece = pieces.get(loop.component) ?? []
      piece.push({ ...loop, component: 0 })
      pieces.set(loop.component, piece)
    }
    const next = new Map<string, StockClearRun>()
    for (const piece of pieces.values()) {
      const loops = [...piece.filter(loop => loop.kind === 'outer'), ...piece.filter(loop => loop.kind === 'island')]
      const key = JSON.stringify(loops.map(loop => [loop.kind, loop.points]))
      const continuing = open.get(key)
      if (continuing) {
        continuing.bottomZ = bandBottom
        next.set(key, continuing)
        continue
      }
      const run = { topZ: bandTop, bottomZ: bandBottom, loops }
      runs.push(run)
      next.set(key, run)
    }
    open = next
  }
  // Higher material first. A run below another's floor starts at that floor, so
  // every run that clears the material above it starts higher and comes first.
  runs.sort((left, right) => right.topZ - left.topZ)
  return { runs, freeAreaMm2, cellMm }
}

function pointInLoop(point: Pt, polygon: readonly Pt[]): boolean {
  let hit = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i], b = polygon[j]
    if ((a.y > point.y) !== (b.y > point.y) &&
        point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) hit = !hit
  }
  return hit
}

/**
 * True when the clearing engines will give every island of the run to its
 * outer: they hand an island to the outer containing its centre (area centroid
 * in Adaptive, vertex mean in Pocket). An island whose centre lies outside a
 * concave outer would be dropped and cut through, so such a run is never sent.
 */
export function stockClearRunIslandsHeld(run: StockClearRun): boolean {
  const outer = run.loops.find(loop => loop.kind === 'outer')
  if (!outer) return false
  return run.loops.filter(loop => loop.kind === 'island').every(island => {
    const n = island.points.length
    let twice = 0, cx = 0, cy = 0, mx = 0, my = 0
    for (let index = 0; index < n; index += 1) {
      const a = island.points[index]
      const b = island.points[(index + 1) % n]
      const cross = a.x * b.y - b.x * a.y
      twice += cross
      cx += (a.x + b.x) * cross
      cy += (a.y + b.y) * cross
      mx += a.x
      my += a.y
    }
    const areaCentre = twice === 0 ? island.points[0] : { x: cx / (3 * twice), y: cy / (3 * twice) }
    return pointInLoop(areaCentre, outer.points) && pointInLoop({ x: mx / n, y: my / n }, outer.points)
  })
}

/**
 * Outline the free cells. Each boundary edge is directed with free on its left,
 * so outers come out CCW and holes CW; at a corner where two free cells touch
 * diagonally the walk turns left, keeping them separate regions.
 */
function traceFreeLoops(
  free: Uint8Array, nx: number, ny: number,
  xAt: (i: number) => number, yAt: (j: number) => number,
): Array<{ kind: 'outer' | 'island'; points: Pt[]; cell: number }> {
  const isFree = (i: number, j: number) => i >= 0 && j >= 0 && i < nx && j < ny && free[j * nx + i] === 1
  const stride = nx + 1
  // Up to two outgoing edges per corner; each stored as the end corner key.
  const outA = new Int32Array((nx + 1) * (ny + 1)).fill(-1)
  const outB = new Int32Array((nx + 1) * (ny + 1)).fill(-1)
  const add = (fromI: number, fromJ: number, toI: number, toJ: number) => {
    const from = fromJ * stride + fromI
    const to = toJ * stride + toI
    if (outA[from] < 0) outA[from] = to
    else outB[from] = to
  }
  for (let j = 0; j < ny; j += 1) {
    for (let i = 0; i < nx; i += 1) {
      if (!isFree(i, j)) continue
      if (!isFree(i, j - 1)) add(i, j, i + 1, j)
      if (!isFree(i + 1, j)) add(i + 1, j, i + 1, j + 1)
      if (!isFree(i, j + 1)) add(i + 1, j + 1, i, j + 1)
      if (!isFree(i - 1, j)) add(i, j + 1, i, j)
    }
  }

  const loops: Array<{ kind: 'outer' | 'island'; points: Pt[]; cell: number }> = []
  const take = (from: number, to: number) => {
    if (outA[from] === to) {
      outA[from] = outB[from]
      outB[from] = -1
    } else if (outB[from] === to) {
      outB[from] = -1
    }
  }
  for (let start = 0; start < outA.length; start += 1) {
    while (outA[start] >= 0) {
      const corners: number[] = [start]
      let previous = start
      let current = outA[start]
      // The free cell on the left of the first edge names the piece this loop bounds.
      const fromI = start % stride
      const fromJ = Math.floor(start / stride)
      const stepI = (current % stride) - fromI
      const stepJ = Math.floor(current / stride) - fromJ
      const cellI = stepI > 0 || stepJ < 0 ? fromI : fromI - 1
      const cellJ = stepI > 0 || stepJ > 0 ? fromJ : fromJ - 1
      const cell = cellJ * nx + cellI
      take(start, current)
      while (current !== start) {
        corners.push(current)
        const dx = (current % stride) - (previous % stride)
        const dy = Math.floor(current / stride) - Math.floor(previous / stride)
        let next = outA[current]
        if (outB[current] >= 0) {
          // Saddle: prefer the left turn (-dy, dx).
          const leftI = (current % stride) - dy
          const leftJ = Math.floor(current / stride) + dx
          const left = leftJ * stride + leftI
          next = outA[current] === left || outB[current] === left ? left : outA[current]
        }
        if (next < 0) break // cannot happen on a closed boundary; never loop forever
        take(current, next)
        previous = current
        current = next
      }
      const points = simplifyAxisLoop(corners.map(key => ({
        x: xAt(key % stride),
        y: yAt(Math.floor(key / stride)),
      })))
      if (points.length < 3) continue
      loops.push({ kind: signedAreaOf(points) > 0 ? 'outer' : 'island', points, cell })
    }
  }
  return loops
}

function signedAreaOf(points: readonly Pt[]): number {
  let twice = 0
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index]
    const b = points[(index + 1) % points.length]
    twice += a.x * b.y - b.x * a.y
  }
  return twice / 2
}

/** Drop corners that lie on a straight run. */
function simplifyAxisLoop(points: Pt[]): Pt[] {
  const kept: Pt[] = []
  for (let index = 0; index < points.length; index += 1) {
    const a = points[(index + points.length - 1) % points.length]
    const b = points[index]
    const c = points[(index + 1) % points.length]
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)
    if (Math.abs(cross) > 1e-12) kept.push(b)
  }
  return kept
}

export interface StockOutlineTargetInput {
  stock: PlanarRoughCompilerStock
  /** The material the plan starts from: the owning stock's own artifact. */
  materialArtifactId: string
  targets: Array<{ geometryId: string; fingerprint: string; boundsMachineMm: SmartHeightBoundsMm }>
  /** Bottom of cut, machine Z. */
  floorMachineMm: number
  /** Smart (the part's base or proven common floor) or the operator's value. */
  floorSource: 'part_base' | 'proven_floor' | 'operator'
  runs: readonly StockClearRun[]
}

export interface StockOutlineTargetCompilation {
  evidence: PlanarRoughTargetCompilationEvidence
  targets: Array<{
    geometryId: string
    artifactId: string
    boundsMachineMm: SmartHeightBoundsMm
    fingerprint: string
    representation: typeof STOCK_OUTLINE_TARGET_REPRESENTATION
  }>
}

function clampInto(inner: SmartHeightBoundsMm, outer: SmartHeightBoundsMm): SmartHeightBoundsMm {
  const minX = Math.min(Math.max(inner.minX, outer.minX), outer.maxX)
  const minY = Math.min(Math.max(inner.minY, outer.minY), outer.maxY)
  const minZ = Math.min(Math.max(inner.minZ, outer.minZ), outer.maxZ)
  return {
    minX, minY, minZ,
    maxX: Math.max(minX, Math.min(inner.maxX, outer.maxX)),
    maxY: Math.max(minY, Math.min(inner.maxY, outer.maxY)),
    maxZ: Math.max(minZ, Math.min(inner.maxZ, outer.maxZ)),
  }
}

/**
 * The scalar target the existing planar-rough plan consumes: one floor (the
 * Bottom of cut) over the stock, with the part carried by the region's loops
 * rather than by keep-out regions. Each target is the part's in-stock portion.
 */
export function compileStockOutlineTarget(input: StockOutlineTargetInput): StockOutlineTargetCompilation {
  const stockBounds = input.stock.boundsMachineMm
  const targets = [...input.targets]
    .sort((left, right) => left.geometryId.localeCompare(right.geometryId))
    .map(target => {
      const boundsMachineMm = clampInto(target.boundsMachineMm, stockBounds)
      const fingerprint = smartHeightEvidenceFingerprint({
        geometryId: target.geometryId, fingerprint: target.fingerprint, boundsMachineMm,
      })
      return {
        geometryId: target.geometryId,
        artifactId: `stock-outline-target:${target.geometryId}:${fingerprint}`,
        boundsMachineMm,
        fingerprint,
        representation: STOCK_OUTLINE_TARGET_REPRESENTATION,
      }
    })
  const fingerprint = smartHeightEvidenceFingerprint({
    representation: PLANAR_ROUGH_TARGET_REPRESENTATION,
    outline: STOCK_OUTLINE_TARGET_REPRESENTATION,
    stock: { id: input.stock.stockId, artifactId: input.stock.artifactId, fingerprint: input.stock.fingerprint },
    materialArtifactId: input.materialArtifactId,
    targets: targets.map(target => ({ geometryId: target.geometryId, artifactId: target.artifactId })),
    floorMachineMm: input.floorMachineMm,
    floorSource: input.floorSource,
    runs: input.runs.map(run => ({ topZ: run.topZ, bottomZ: run.bottomZ, loops: run.loops })),
  })
  return {
    targets,
    evidence: {
      stockId: input.stock.stockId,
      artifactId: `planar-rough-target:${input.stock.stockId}:${fingerprint}`,
      materialArtifactId: input.materialArtifactId,
      targetGeometryIds: targets.map(target => target.geometryId),
      boundsMachineMm: { ...stockBounds },
      floorMachineMm: input.floorMachineMm,
      keepOutRegions: [],
      fingerprint,
      representation: PLANAR_ROUGH_TARGET_REPRESENTATION,
      schemaVersion: 1,
    },
  }
}

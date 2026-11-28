// Value-only ports: the manifest composition root supplies the existing stock/time services.
import type { IrMove } from './ir'
export type CutterSpec =
  | { kind: 'flat' | 'ball'; diameter: number }
  | { kind: 'bull'; diameter: number; cornerRadius: number }
  | { kind: 'vbit'; diameter: number; angleFromAxisDeg: number; tipDiameter?: number }
export interface StockBox { minX: number; minY: number; minZ: number; maxX: number; maxY: number; maxZ: number }
export interface RasterStockState {
  bounds: Readonly<StockBox>; nx: number; ny: number; resolutionMm: number; topZ: Float32Array; bottomZ: number
}
/** Opaque production field; the kernel only needs its proof resolution. */
export interface StockField {
  readonly cell: number
  /** The column lattice, where the field has one: column centres at origin + (i + 0.5) * cell. */
  readonly originX?: number
  readonly originY?: number
}
export interface FinishedPartMesh { positions: Float32Array; indices: Uint32Array }
export interface PartPoint { x: number; y: number; z: number }
/** Surface seam (board #32): candidate triangles of the finished part near an XY box. */
export interface PartTriangleQuery {
  /** Visits each candidate triangle once until `visit` returns true; true when a visit stopped the walk. */
  near(minX: number, minY: number, maxX: number, maxY: number, visit: (triangle: readonly PartPoint[]) => boolean): boolean
}
export interface LinkFeedrates {
  feedRate: number; plungeRate: number; rampRate: number; leadInRate: number; leadOutRate: number;
  fastTraverseRate: number; finishRate: number
}
export interface LinkCutTimeMotion {
  axisAccelerations: { x?: number; y?: number; z?: number }
  maxVelocityMmMin?: { x?: number; y?: number; z?: number }
  stopAtAngleDeg?: number
  linearUnification?: { linearErrorMm: number; maxAddMm: number; maxUnifiedMm: number }
  facts?: string[]
}
export interface LinkMotionFacts {
  rapidRate: number
  feedRate: number
  plungeRate: number
  feeds?: LinkFeedrates
  motion?: LinkCutTimeMotion | null
  maxVelocityMmMin?: { x?: number; y?: number; z?: number }
  floorHopMm?: number
}


export interface LinkRuntime {
  stock(context: { remaining?: RasterStockState; stockBounds?: StockBox; proofResolutionMm?: number; finishedPart?: FinishedPartMesh }, cutter?: CutterSpec, family?: string): StockField | undefined
  /** Private proof branch: preserve lazy removal and all field proof metadata. */
  forkStock?(stock: StockField, reuseFrozenPrefix?: boolean): StockField
  /** Synchronous proof window with no intervening removal. Metadata must not
   * survive this decision or be reused after public stock arrays change. */
  withStockProofScope?<T>(stock: StockField, read: () => T): T
  clear(stock: StockField, move: LinearSweep, cutter: CutterSpec): boolean
  /** Exact physical intrusion <= the requested finite tolerance, including negative headroom. */
  clearWithin?(stock: StockField, move: LinearSweep, cutter: CutterSpec, toleranceMm: number): boolean
  clearGap?(stock: StockField, move: LinearSweep, cutter: CutterSpec): boolean
  gapIntrusion?(stock: StockField, move: LinearSweep, cutter: CutterSpec): { intrusionMm: number; materialTopZ: number }
  /** Spec L3 for a ball: intrusion of the ball grown by `gap` about its own centre into
   *  standing stock above the cutter tip. Material at or below the tip (the floor the
   *  pass rides on) and finished material are not standing stock for the gap. */
  ballGapIntrusion?(stock: StockField, move: LinearSweep, diameter: number, gap: number): number
  snapshot(stock: StockField): RasterStockState
  /** Surface seam (board #32): the part's shared triangle index, built once per mesh; undefined for a malformed mesh. */
  partTriangles(part: FinishedPartMesh): PartTriangleQuery | undefined
  intrusion(stock: StockField, move: LinearSweep, cutter: CutterSpec): { intrusionMm: number; materialTopZ: number }
  /** Exactly intrusion(stock, move, flat diameter).materialTopZ, answered without a full column scan. */
  roofTopZ?(stock: StockField, move: LinearSweep, diameter: number): number
  /** For each column of a window (centres minX + (i + 0.5) cell, minY + (j + 0.5) cell), exactly
   *  roofTopZ(stock, the point sweep there, diameter) as float32, NaN where it reads no standing
   *  column; columns with mask 0 are skipped (NaN). One query for the window, no call per column. */
  readTops?(stock: StockField, window: { minX: number; minY: number; nx: number; ny: number; cell: number }, diameter: number, mask?: Uint8Array): Float32Array
  /** Exactly `roofTopZ(...) + hop > z`, early; undefined when no standing column lies under the sweep. */
  roofExceeds?(stock: StockField, move: LinearSweep, diameter: number, hop: number, z: number): boolean | undefined
  /** True only when no original stock surface lies under this XY sweep.
   * Flight proof may exclude material wholly inside the finished solid; entries never do. */
  machinedSurface(stock: StockField, move: LinearSweep, diameter: number, excludeFinishedMaterial?: boolean): boolean
  remove(stock: StockField, move: LinearSweep, cutter: CutterSpec): void
  isCutting(role: NonNullable<IrMove['role']>): boolean
  price(from: { x: number; y: number; z: number }, moves: readonly IrMove[], machine: LinkMotionFacts): number
  floorHop(machine: LinkMotionFacts): number
  readonly intrusionToleranceMm: number
}
export interface LinearSweep { x0: number; y0: number; z0: number; x1: number; y1: number; z1: number }
let installed: LinkRuntime | undefined
export function installLinkRuntime(runtime: LinkRuntime): void { installed = runtime }
export function linkRuntime(): LinkRuntime {
  if (!installed) throw new Error('Finish linking runtime was not installed by the manifest adapter')
  return installed
}

// Pure role semantics share the existing registry port.
export * from './moveRoles'

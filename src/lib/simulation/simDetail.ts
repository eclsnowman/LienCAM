// Detail selection and picture-only replay. Inspired by SolidCraft ivisaf CAM
// (MIT), commits ec785497d and 90d6019b; independent TypeScript implementation.
import type { StockVolume } from '../geometry/stockShape'
import { HeightmapSimulator } from './HeightmapSimulator'
import { tipOffsetAtRadius, undercutSolidFor, undercutBodyResumeAtRadius, undercutBodyTopAtRadius, type ToolProfile } from '../tool/toolProfile'
import type { Operation, Tool } from '../../types'

export const DETAIL_MAX_CELLS = 120_000
export function jobCellSize(tools: readonly Pick<Tool, 'diameter'>[], operations: readonly Pick<Operation, 'type' | 'params'>[]): number {
  const sizes = tools.map(t => t.diameter / 2)
  for (const op of operations) {
    if (op.type === 'chamfer') sizes.push(Number(op.params.chamferWidth))
    if (op.type === 'engrave') sizes.push(Number(op.params.targetLineWidth))
  }
  const valid = sizes.filter(n => Number.isFinite(n) && n > 0)
  return Math.max(0.025, Math.min(1, (valid.length ? Math.min(...valid) : 2) / 4))
}

// Bound mesh + replay allocations, including the ceil at each grid edge.
export function boundedCellSize(width: number, height: number, requested: number, budget = DETAIL_MAX_CELLS): number {
  let cell = Math.max(requested, Math.sqrt(width * height / budget))
  while (Math.max(2, Math.ceil(width / cell)) * Math.max(2, Math.ceil(height / cell)) > budget) cell *= 1.01
  return cell
}
export interface DetailWindow { x0: number; y0: number; width: number; height: number; cellSize: number }
export interface DetailCut {
  fromX: number; fromY: number; fromZ: number; toX: number; toY: number; toZ: number
  toolRadius: number; profileData?: ToolProfile | null
}
export interface DetailRequest extends DetailWindow {
  volume?: StockVolume; stockTop: number; stockBot: number; cuts: DetailCut[]
}
export function replayDetail(job: DetailRequest): { nx: number; ny: number; heights: Float32Array } {
  const sim = new HeightmapSimulator(job.x0, job.y0, job.width, job.height, job.stockTop, job.stockBot, job.cellSize, job.volume)
  for (const cut of job.cuts) {
    const r = cut.toolRadius
    // Ignore moves whose expanded XY bounds miss this window. Keep whole moves
    // otherwise so sampling phase and shaped-tool semantics remain unchanged.
    if (Math.max(cut.fromX, cut.toX) + r < job.x0 || Math.min(cut.fromX, cut.toX) - r > job.x0 + job.width
      || Math.max(cut.fromY, cut.toY) + r < job.y0 || Math.min(cut.fromY, cut.toY) - r > job.y0 + job.height) continue
    const profile = cut.profileData
    const solid = profile ? undercutSolidFor(profile, r) : null
    sim.sweepMoveWithProfile(cut.fromX, cut.fromY, cut.fromZ, cut.toX, cut.toY, cut.toZ, r,
      profile ? d => tipOffsetAtRadius(profile, d) : () => 0,
      solid ? d => undercutBodyTopAtRadius(solid, d) : undefined,
      solid ? d => undercutBodyResumeAtRadius(solid, d) : undefined)
  }
  return { nx: sim.nx, ny: sim.ny, heights: sim.heights }
}

// One active worker, no polling: invalidation cancels work and retires its stamp.
export class DetailReplay {
  private stamp = 0
  private worker: Worker | null = null
  private createWorker: () => Worker
  constructor(createWorker: () => Worker = () => new Worker(new URL('./simDetail.ts', import.meta.url), { type: 'module' })) {
    this.createWorker = createWorker
  }
  cancel(): void { this.stamp++; this.worker?.terminate(); this.worker = null }
  run(job: DetailRequest, accept: (result: ReturnType<typeof replayDetail>) => void): void {
    this.cancel()
    const stamp = this.stamp
    const worker = this.worker = this.createWorker()
    worker.onmessage = event => {
      if (this.stamp !== stamp || this.worker !== worker) return
      worker.terminate(); this.worker = null
      accept(event.data)
    }
    worker.onerror = () => { if (this.worker === worker) this.cancel() }
    worker.postMessage(job)
  }
}

// This same module is the Vite module-worker entry; node and the page only use
// its exports. No imports from React, the store or the controller in the worker.
if (typeof document === 'undefined' && typeof self !== 'undefined' && 'importScripts' in self) {
  self.onmessage = (event: MessageEvent<DetailRequest>) => {
    const result = replayDetail(event.data)
    self.postMessage(result, { transfer: [result.heights.buffer] })
  }
}

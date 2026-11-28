// Proof seam: path-length windows only. Stock integration is supplied by each
// consumer; this module owns no stock, operation, store or UI state.
import { effectiveMoveRole, isStockCuttingRole, motionRoleClass } from '../linking/moveRoles'

export const LOAD_STEP_MM = 0.25
export const LOAD_ARC_SAMPLING = { maxChordMm: LOAD_STEP_MM, maxAngleDeg: 2, maxSegmentsPerArc: 65536 } as const
export type LoadPoint = { x: number; y: number; z: number; move: number }
export type LoadStep = { start: LoadPoint; end: LoadPoint; lengthMm: number; volumeMm3: number; areaMm2: number }

/** Physical cuts, including lead_in, continue the alignment; only travel resets it. */
export const isLoadTravel = (m: { type: string; role?: string; motionRole?: 'cut' | 'finish' }) => m.type === 'rapid'
  || (m.role === 'link' && !m.motionRole)
  || !isStockCuttingRole(motionRoleClass(effectiveMoveRole(m), m.motionRole))

/** Fixed 3D path steps since the last travel. Split inside and across moves.
 * A terminal stub is read at its actual length when at least half a step;
 * shorter stubs still remove stock but do not contribute a peak. No length floor. */
export class LoadSteps {
  private length = 0
  private volume = 0
  private start: LoadPoint | null = null
  private end: LoadPoint | null = null
  private readonly onStep: (step: LoadStep) => void
  constructor(onStep: (step: LoadStep) => void) { this.onStep = onStep }

  walk(a: LoadPoint, b: LoadPoint, remove: (from: LoadPoint, to: LoadPoint, lengthMm: number) => number): void {
    let from = a, left = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)
    while (left > 1e-12) {
      const take = Math.min(left, LOAD_STEP_MM - this.length), t = take / left
      const to = take >= left - 1e-12 ? b : { x: from.x + (b.x - from.x) * t,
        y: from.y + (b.y - from.y) * t, z: from.z + (b.z - from.z) * t, move: b.move }
      this.start ??= from
      this.volume += remove(from, to, take)
      this.length += take; this.end = to
      if (this.length >= LOAD_STEP_MM - 1e-9) this.finish()
      from = to; left -= take
    }
  }

  finish(): void {
    if (this.start && this.end && this.length >= LOAD_STEP_MM / 2 - 1e-9) this.onStep({
      start: this.start, end: this.end, lengthMm: this.length, volumeMm3: this.volume, areaMm2: this.volume / this.length,
    })
    this.length = 0; this.volume = 0; this.start = null; this.end = null
  }
}

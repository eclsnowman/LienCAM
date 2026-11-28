export interface DroTimingBandReport {
  band: string
  label: string
  painted: number
  worstAgeMs: number | null
  p95AgeMs: number | null
  longestGapMs: number | null
  updatesPerSecond: number | null
}
export interface DroStageStats { n: number; worst: number | null; p50: number | null; p95: number | null }
export interface DroTimingReport {
  samples: number
  overflow: number
  painted: number
  superseded: number
  notPaintedAtEnd: number
  clock: { aligned: boolean; from: string; hullPoints?: number }
  sequence: { withSeq: number; backwards: number; skippedReads: number; workerReplaced: number }
  ageReadToPaintMs: { worst: number | null; p50: number | null; p95: number | null; p99: number | null }
  worstDisplayedAgeMs: number | null
  longestVisibleGapMs: number | null
  longestVisibleGapAt: { seq: number | null; paintedAt: number } | null
  updatesPerSecond: number | null
  stagesMs: Record<string, DroStageStats | null>
  bands: DroTimingBandReport[]
  mismatchCount: number
  mismatchesByKind: Record<string, number>
  firstMismatches: Array<{ seq: number | null; kind: string; column: string; axis: string; shown: string; expected: string; detail: string }>
  failures: string[]
}
export const SPEED_BANDS: Array<{ id: string; label: string; min: number; max: number }>
export function bridgeToAppClock(samples: unknown[]): { toApp(readAtMs: number): number; hullPoints: number; fromWorker: boolean } | null
export function buildDroTimingReport(session: unknown, limits?: { maxAgeMs?: number; maxGapMs?: number }): DroTimingReport
export function formatDroTimingReport(report: DroTimingReport): string

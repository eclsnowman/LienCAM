// WO-3: where a Generate spends its wall time, phase by phase. Measurement
// only: nothing in the product reads these numbers back. The bench reads the
// last record per operation from globalThis.__liencamGeneratePhases.
export interface GeneratePhaseRecord { totalMs: number; phases: Array<{ phase: string; ms: number }> }
type Open = { start: number; last: number; phases: Array<{ phase: string; ms: number }> }

const open = new Map<string, Open>()
const published = (): Record<string, GeneratePhaseRecord> => {
  const scope = globalThis as { __liencamGeneratePhases?: Record<string, GeneratePhaseRecord> }
  return scope.__liencamGeneratePhases ??= {}
}

export function beginGeneratePhases(opId: string): void {
  const now = performance.now()
  open.set(opId, { start: now, last: now, phases: [] })
}

/** Closes the phase that ran since the previous mark, under `phase`. */
export function markGeneratePhase(opId: string, phase: string): void {
  const record = open.get(opId)
  if (!record) return
  const now = performance.now()
  record.phases.push({ phase, ms: now - record.last })
  record.last = now
}

/** As markGeneratePhase, with the last `innerMs` of the phase reported
 * separately (a worker's own compute time inside a round trip). */
export function markGeneratePhaseSplit(opId: string, outer: string, inner: string, innerMs: number): void {
  const record = open.get(opId)
  if (!record) return
  const now = performance.now(), total = now - record.last
  const ms = Number.isFinite(innerMs) ? Math.min(Math.max(innerMs, 0), total) : 0
  record.phases.push({ phase: outer, ms: total - ms }, { phase: inner, ms })
  record.last = now
}

export function endGeneratePhases(opId: string): void {
  const record = open.get(opId)
  if (!record) return
  markGeneratePhase(opId, 'finish')
  open.delete(opId)
  published()[opId] = { totalMs: record.last - record.start, phases: record.phases }
}

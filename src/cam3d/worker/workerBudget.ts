// The ONE place worker pools are sized. Every pool asks here; nothing else reads hardwareConcurrency
// to size workers.
//
// Architect 11-18 (reversing an earlier cores-minus-1 rule): the owner's words are "the DRO absolutely
// cannot be wrong ... I don't care if the CPU is pegged at 100%". The DRO must survive full load
// (proved at 6x CPU throttle), not be protected by idle cores, and Generate speed is a beta gate.
// So pools are sized for speed, as measured:
//   planner  adaptive planners + waterline slicers: four-core host uses all four, larger hosts keep
//            two spare, at most eight. Tray Waterline, 4-core host: 4 workers 189.6 s, 3 workers 226.0 s.
//   rows     Scallop/Pencil drop-contact rows (only for families measured to gain): four workers on a
//            host with four or more cores. Tray Scallop, 4-core host: see PR #1325 for 0/2/3/4.
export type WorkerPool = 'planner' | 'rows';

export function workerBudget(pool: WorkerPool, cores: number | undefined = globalThis.navigator?.hardwareConcurrency): number {
  const n = typeof cores === 'number' && Number.isFinite(cores) ? Math.floor(cores) : 0;
  if (pool === 'planner') return Math.max(0, Math.min(8, n === 4 ? 4 : n - 2));
  return n >= 4 ? 4 : 0;
}

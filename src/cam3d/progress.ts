export interface Cam3dProgressTiming {
  phase: string;
  elapsedMs: number;
}

/** Structured progress for long 3D calculations. `fraction` is whole-job,
 * monotonic work-unit progress; `phaseFraction` is progress inside the named
 * phase. Timings are measured wall time, not estimates. */
export interface Cam3dProgressDetail {
  phase: string;
  step?: string;
  phaseFraction: number;
  elapsedMs: number;
  phaseElapsedMs: number;
  attempt: number;
  completedPhase?: Cam3dProgressTiming;
  longestPhase?: Cam3dProgressTiming;
}

export type Cam3dProgressCallback = (
  fraction: number,
  detail?: Cam3dProgressDetail,
) => void;

/** How often a long, otherwise silent proof step re-announces its phase. */
export const PROGRESS_HEARTBEAT_MS = 1_000;

/**
 * A cheap callback for the inner loop of a long synchronous step: it calls
 * `beat` at most once per `intervalMs` of wall time. The stall watchdog fires
 * only on silence, so a step that is still working must keep saying so; this
 * lets it do that without flooding the worker channel. It changes no result.
 */
export function createProgressHeartbeat(
  beat: () => void,
  intervalMs: number = PROGRESS_HEARTBEAT_MS,
): () => void {
  let last = performance.now();
  return () => {
    const now = performance.now();
    if (now - last < intervalMs) return;
    last = now;
    beat();
  };
}

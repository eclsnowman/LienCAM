// Types for the scorecard's rise counts, read by src/tests/kernel/liftCensus.test.ts (liftCensus parity).
export function riseCounts(moves: readonly { x: number; y: number; z: number; type?: string; role?: string }[]): { lifts: number; entryStandoffs: number }

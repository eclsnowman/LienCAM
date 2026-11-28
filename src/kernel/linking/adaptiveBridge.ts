// Pack v4 (B): the adaptive final linker's door to the SHARED cutting transition (cuttingTransition.ts, owned by the
// linker lane: a proved stay-down fed bridge over already-cut floor, cutting role at cutting feed, Owner 11-13). Links
// are one shared type: this file only adapts the call and plans nothing itself. The adaptive linker is synchronous (it
// runs inside each depth level's link proof), so it calls the shared synchronous body with no surface sampler (a flat
// floor at the lower end, which is what an adaptive depth level is).
import { cuttingTransitionSync, type CuttingTransitionInputSync, type CuttingTransitionResult } from './cuttingTransition'

/** Adaptive's call into the shared cutting transition. */
export function proposeCuttingTransition(input: Omit<CuttingTransitionInputSync, 'surface'>): CuttingTransitionResult {
  return cuttingTransitionSync(input)
}

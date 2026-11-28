// P2-26 (owner tryout 11-22): a click on a region the tool already holds gives it back. Before, a
// click on Extrude's auto-picked profile (the whole sketch) picked that same region again, so the
// profile could not be unpicked. Every region the tool holds is lit; a click on a lit region unlights
// it, a click on an unlit one of the same sketch adds it, and a click on another sketch starts over
// from that region. The hover (runtime/view/viewportProfilePick.ts) asks heldProfileKeys which one a
// click does, so it always shows what the click does.
import type { RegionSignature, ProfileSelector } from './regionSelector'
import { profilePickKey, type ProfilePickCandidate, type ProfilePickResult } from './profileRegionPicker'

export interface HeldProfile {
  readonly sketchId: string
  /** Undefined or whole-sketch: every region of the sketch is held. */
  readonly profileSelector: ProfileSelector | undefined
}

/** The keys of the regions a tool holds, as the candidates of its sketch name them. */
export function heldProfileKeys(held: HeldProfile, candidates: readonly ProfilePickCandidate[]): Set<string> {
  const own = candidates.filter((candidate) => candidate.sketchId === held.sketchId)
  const selector = held.profileSelector
  if (selector === undefined || selector.kind === 'whole-sketch') return new Set(own.map((candidate) => candidate.key))
  if (selector.kind === 'sketch-chain') return new Set()
  const regions = selector.kind === 'region' ? [selector] : selector.regions
  return new Set(regions.map((region) => profilePickKey(held.sketchId, {
    kind: 'region',
    signature: region.signature,
    ...(region.ordinal === undefined ? {} : { ordinal: region.ordinal }),
  })))
}

/** True when a click on hit gives a held region back. */
export function profileHeld(held: HeldProfile, hit: ProfilePickResult, candidates: readonly ProfilePickCandidate[]): boolean {
  return hit.sketchId === held.sketchId && heldProfileKeys(held, candidates).has(profilePickKey(hit.sketchId, hit.profileSelector))
}

/** An empty region list: the tool holds no profile (nothing to preview, Finish waits for a pick). */
export const NO_PROFILE: ProfileSelector = { kind: 'regions', regions: [] }

export function isNoProfile(selector: ProfileSelector | undefined): boolean {
  return selector?.kind === 'regions' && selector.regions.length === 0
}

/** The selector after a click on hit. */
export function toggleProfile(held: HeldProfile, hit: ProfilePickResult, candidates: readonly ProfilePickCandidate[]): ProfileSelector {
  if (hit.sketchId !== held.sketchId || held.profileSelector?.kind === 'sketch-chain') return hit.profileSelector
  const keys = heldProfileKeys(held, candidates)
  const hitKey = profilePickKey(hit.sketchId, hit.profileSelector)
  if (keys.has(hitKey)) keys.delete(hitKey)
  else keys.add(hitKey)
  const picked = candidates.filter((candidate) => candidate.sketchId === held.sketchId && keys.has(candidate.key))
  if (picked.length === 0) return NO_PROFILE
  // an old sketch with one whole profile and no regions
  if (picked.length === 1 || picked.some((candidate) => candidate.profileSelector.kind !== 'region')) return picked[0].profileSelector
  const regions: RegionSignature[] = picked.flatMap((candidate) => candidate.profileSelector.kind === 'region'
    ? [{ signature: candidate.profileSelector.signature, ...(candidate.profileSelector.ordinal === undefined ? {} : { ordinal: candidate.profileSelector.ordinal }) }]
    : [])
  return { kind: 'regions', regions }
}

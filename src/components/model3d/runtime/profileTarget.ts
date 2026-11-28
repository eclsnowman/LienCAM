// P1-86 (functional walk, 11-22): with Extrude open, a click inside a sketch's closed region in the
// view picks that region as the profile, the way the owner's ruling reads ("what it does depends
// upon the operation"): before, the click fell through to the idle pick and selected the body under
// the sketch, and the profile stayed on whatever the card started with. The open tool registers
// what it takes here; the view offers each plain click to it first (view/SceneView.tsx) and keeps
// its ordinary click when nothing takes it. The armed "Pick profile in viewport" session
// (profilePickMode) still owns clicks while it runs.
import type { ProfilePickResult } from '../workbench/profileRegionPicker'

export interface ProfileTargetConsumer {
  /** The sketches whose regions the tool can take. */
  readonly allowedIds: readonly string[]
  /** Take the clicked region (P2-26: or give it back, when the tool already holds it). */
  accept(hit: ProfilePickResult): void
  /** P2-26: true when the tool already holds this region, so a click there unpicks it. */
  holds?(hit: ProfilePickResult): boolean
}

let consumer: ProfileTargetConsumer | null = null
const listeners = new Set<() => void>()
const tell = (): void => { for (const listener of [...listeners]) listener() }

/** Register (or with null, clear) the open tool that takes a clicked region. Returns the clear for an effect. */
export function setProfileTargetConsumer(next: ProfileTargetConsumer | null): () => void {
  consumer = next
  tell()
  return () => { if (consumer === next) { consumer = null; tell() } }
}

/** Hear when a tool starts or stops waiting (the view drops its hover outline then). */
export function subscribeProfileTarget(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** The sketches a waiting tool takes regions from; null when no tool waits. */
export function profileTargetAllowedIds(): readonly string[] | null {
  return consumer?.allowedIds ?? null
}

/** P2-26: whether a click on this region gives it back rather than takes it (the hover says which). */
export function profileTargetHolds(hit: ProfilePickResult): boolean {
  return consumer?.holds?.(hit) === true
}

/** Hand a clicked region to the waiting tool. False when no tool waits or there is no region. */
export function offerProfileTarget(hit: ProfilePickResult | null): boolean {
  if (consumer === null || hit === null) return false
  consumer.accept(hit)
  return true
}

// Owner 11-05 (reference images): "Insert > Image asks WHERE before dropping it". The one seam for
// a picture's target: a plane (XY, XZ, YZ or a construction plane) or a flat model face, picked the
// way New sketch picks its plane (the unified plane-and-face pick). Every route that pick ends in
// (base plane, construction plane, modelled face, mesh face) arrives at beginPackageSketch with a
// create entry; while a target is armed, that entry is handed to the waiting consumer instead of
// opening a sketch. The pick is New sketch's own mode, so its hover preview is the shared one
// (pickPreview.ts, census row 'sketch-plane'): hover and click run the same resolver.
import type { DagNodeInput } from '../../../doc'
import type { PlaneFrame } from '../../../sketch3d/planeMath'

/** Where the picture goes: the plane's node and frame; a face also brings the datum that holds it
 *  (not yet in the document: the consumer adds it in the same undo step). */
export interface PlaneTarget {
  readonly planeNodeId: string
  readonly frame: PlaneFrame
  readonly datumInput?: DagNodeInput
}

type Consumer = (target: PlaneTarget) => boolean
interface PickControls { arm(message: string): void; cancel(): void }

let consumer: Consumer | null = null
let armedMessage: string | null = null
let controls: PickControls | null = null
const listeners = new Set<() => void>()
const tell = () => { for (const l of [...listeners]) l() }

/** The runtime's plane pick, registered while the runtime is mounted. */
export function setPlaneTargetControls(next: PickControls | null): void {
  controls = next
}

/** Arm the plane-and-face pick for `accept`. False when no runtime can pick. */
export function armPlaneTarget(message: string, accept: Consumer): boolean {
  if (controls === null) return false
  controls.arm(message)
  consumer = accept
  armedMessage = message
  tell()
  return true
}

/** A picked plane: the waiting consumer takes it (the pick then ends). Undefined when nothing waits,
 *  and the caller opens its sketch as before. */
export function takePlaneTarget(target: PlaneTarget): boolean | undefined {
  const accept = consumer
  if (accept === null) return undefined
  consumer = null
  armedMessage = null
  tell()
  const placed = accept(target)
  controls?.cancel()
  return placed
}

/** The pick ended without a target (Escape, another tool, a New sketch): nothing waits any more. */
export function clearPlaneTarget(): void {
  if (consumer === null) return
  consumer = null
  armedMessage = null
  tell()
}

export function planeTargetArmed(): boolean {
  return consumer !== null
}

/** What the armed pick is for, shown in the pick bar; null when nothing waits. */
export function planeTargetMessage(): string | null {
  return armedMessage
}

export function subscribePlaneTarget(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

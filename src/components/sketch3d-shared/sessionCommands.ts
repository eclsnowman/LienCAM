// WO-3299: the host commands a sketch session offers beyond the shared overlay port: Finish,
// Cancel and placing a reference image. The CAM host's are store actions; a host whose commands
// live inside its page (the Model workbench) publishes them here on mount and clears them on
// unmount, so the New UI's one Sketch ribbon runs the same Finish, Cancel and Image the host's
// own rail runs. Nothing is published = the host has not offered them; callers then keep the
// host's own buttons and draw nothing in their place.

export interface SketchSessionCommands {
  /** Bake the live sketch and leave the session (the host's Finish). */
  finish(): void
  /** Restore the entry snapshot and leave the session (the host's Cancel). */
  cancel(): void
  /** Place a PNG or JPG on the sketch plane as a reference image. */
  insertReferenceImage?(file: File): Promise<void>
}

export type SketchSessionHost = 'cam' | 'model'

const published = new Map<SketchSessionHost, SketchSessionCommands>()
const listeners = new Set<() => void>()
let version = 0

function changed(): void {
  version += 1
  for (const listener of [...listeners]) listener()
}

/** Publish a host's commands; returns the unpublish (it only removes these same commands). */
export function publishSketchSessionCommands(host: SketchSessionHost, commands: SketchSessionCommands): () => void {
  published.set(host, commands)
  changed()
  return () => {
    if (published.get(host) !== commands) return
    published.delete(host)
    changed()
  }
}

export function sketchSessionCommands(host: SketchSessionHost): SketchSessionCommands | undefined {
  return published.get(host)
}

export function subscribeSketchSessionCommands(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function sketchSessionCommandsVersion(): number {
  return version
}

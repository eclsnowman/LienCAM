// Part-open step 2 (Architect YES 11-03): the next part opens on a kernel that is already booted.
//
// Opening a second part used to boot a new geometry worker from scratch (about 0.55 s on the
// production GPU box: the occt wasm instantiates before a single step can replay). The worker of
// the part being left is NOT reused: the engine keeps per-part state that disposeAll does not clear
// (hole entry-cone decisions and relief faces keyed by stable face id, a free-form box memo), and
// part ids like F1 repeat from part to part, so a reused worker could make part B differ from a
// fresh open of B, and an error in B could stay with the worker into A.
//
// Instead, once a part has finished opening, ONE spare worker boots in the background and waits,
// never having seen a document. The next part to open takes it: a clean worker, already booted.
// Each part still gets its own worker and loses it when it closes, exactly as before.
import type { GeomClient } from '../../../geom'
import type { KernelInfo } from '../../../geom/geom-service'
import { useCamStore } from '../../../store'
import { withDeadline } from './geometryBoot'

interface Spare {
  client: GeomClient
  /** the spare's own init, started when it was made; settles once */
  ready: Promise<KernelInfo>
}

let spare: Spare | null = null
let unwatch: (() => void) | null = null

/** The spare is for the NEXT part in THIS project: it goes when the project closes or another
 *  one replaces it. Leaving Design keeps it, since Edit part from Setup or Toolpath is a main way
 *  into the next part. */
function watchForRelease(): void {
  if (unwatch !== null) return
  const projectId = useCamStore.getState().project.id
  unwatch = useCamStore.subscribe((s) => {
    if (s.project.id !== projectId) discardSpareKernel()
  })
}

/** The booted (or still booting) spare, now the caller's to own; null when there is none. A spare
 *  whose boot failed is never handed out (it removes itself). */
export function takeSpareKernel(): { client: GeomClient; ready: Promise<KernelInfo> } | null {
  const taken = spare
  spare = null
  unwatch?.()
  unwatch = null
  return taken
}

/** Start the one spare when there is none. Its boot runs in its own worker thread, bounded by
 *  `timeoutMs`; a boot that fails or runs out of time kills the worker and leaves no spare. */
export function prepareSpareKernel(create: () => GeomClient, timeoutMs: number): void {
  if (spare !== null) return
  let client: GeomClient
  try {
    client = create()
  } catch {
    return
  }
  const ready = withDeadline(client.init(), timeoutMs, 'spare geometry kernel did not boot')
  const made: Spare = { client, ready }
  spare = made
  watchForRelease()
  ready.catch(() => {
    if (spare === made) spare = null
    try { void client.terminate().catch(() => undefined) } catch { /* already gone */ }
  })
}

/** Tests and teardown: kill the spare, if any. */
export function discardSpareKernel(): void {
  unwatch?.()
  unwatch = null
  const taken = takeSpareKernel()
  if (taken === null) return
  taken.ready.catch(() => undefined)
  try { void taken.client.terminate().catch(() => undefined) } catch { /* already gone */ }
}

/** A taken spare as a client whose init() is the boot already under way, not a second one. */
export function spareAsClient(taken: { client: GeomClient; ready: Promise<KernelInfo> }): GeomClient {
  return { ...taken.client, init: () => taken.ready }
}

/** Whether a spare is waiting (tests and evidence). */
export function hasSpareKernel(): boolean {
  return spare !== null
}
if (import.meta.env.DEV) (globalThis as { __liencamHasSpareKernel?: () => boolean }).__liencamHasSpareKernel = hasSpareKernel

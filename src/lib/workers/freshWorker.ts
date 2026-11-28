// WO-3: a one-shot worker without its start-up on the critical path. Each
// request still gets a worker that has never served another request, and the
// caller still terminates it; the only change is WHEN it was started.
//
// - At most `depth` spares per kind are held (one unless the kind asks for more).
//   Taking one starts its replacement. Speed plan S8: with one spare, Generates
//   run back to back met a spare still loading (drill 128-320 ms, all of the
//   spread in worker start-up); a second spare hands out the older one.
// - A spare loads its modules only while the page's main thread is free, so a
//   spare started in the middle of a Generate competes with that Generate and
//   may still be loading when the next request arrives. The first spare is
//   started when the page is idle (prewarm), so the first Generate does not
//   pay start-up; each take starts the next spare at once, for the longest
//   head start. A request that finds no spare starts its own.
// - A spare that reports an error before it is taken (a chunk that failed to
//   load, a crashed start-up) is dropped and replaced, never handed out.
//
// Unit tests count and drive each started worker through a stubbed Worker
// class, so in test mode nothing is started ahead and every take starts one.
const startAhead = import.meta.env.MODE !== 'test'

interface Kind { start: () => Worker; depth: number; spares: Array<{ worker: Worker; release: () => void }>; pending: boolean }
const kinds = new Map<string, Kind>()

type IdleScope = { requestIdleCallback?: (cb: () => void, options?: { timeout: number }) => number }
// Start within a second even on a page that never goes idle.
const IDLE_DEADLINE_MS = 1000
const whenIdle = (run: () => void) => {
  const scope = globalThis as IdleScope
  if (typeof scope.requestIdleCallback === 'function') scope.requestIdleCallback(run, { timeout: IDLE_DEADLINE_MS })
  else setTimeout(run, 0)
}

function kindFor(name: string, start: () => Worker, depth?: number): Kind {
  let kind = kinds.get(name)
  if (!kind) { kind = { start, depth: depth ?? 1, spares: [], pending: false }; kinds.set(name, kind) }
  else { kind.start = start; if (depth !== undefined) kind.depth = depth }
  return kind
}

function startSpare(kind: Kind): void {
  kind.pending = false
  if (kind.spares.length >= kind.depth) return
  let worker: Worker
  try { worker = kind.start() } catch { return /* the next request starts its own */ }
  const drop = () => {
    worker.removeEventListener('error', drop)
    const index = kind.spares.findIndex(spare => spare.worker === worker)
    if (index < 0) return
    kind.spares.splice(index, 1)
    worker.terminate()
    // Not rescheduled here: on a host where this worker never starts, the
    // next request starts its own and only then is another spare tried.
  }
  worker.addEventListener('error', drop)
  kind.spares.push({ worker, release: () => worker.removeEventListener('error', drop) })
}

function scheduleSpare(kind: Kind): void {
  if (!startAhead || kind.spares.length >= kind.depth || kind.pending) return
  kind.pending = true
  whenIdle(() => {
    if (!kind.pending) return
    startSpare(kind)
    scheduleSpare(kind) // fill the pool one idle slot at a time
  })
}

/** Starts spares of this kind when the page is next idle, up to `depth` (default 1). */
export function prewarmFreshWorker(name: string, start: () => Worker, depth?: number): void {
  scheduleSpare(kindFor(name, start, depth))
}

export function takeFreshWorker(name: string, start: () => Worker): Worker {
  const kind = kindFor(name, start)
  // The oldest spare has had the longest time to load its modules.
  const spare = kind.spares.shift()
  let worker: Worker
  if (spare) {
    spare.release()
    worker = spare.worker
  } else {
    worker = start()
  }
  // The replacement starts now, not at idle: its module load overlaps this
  // request, which is the only head start a back-to-back request gets.
  if (startAhead) startSpare(kind)
  return worker
}

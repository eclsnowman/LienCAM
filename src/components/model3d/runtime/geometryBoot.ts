// WO-3300 (UI M2 W2-7a): geometry kernel boot, deadlines and the abandonable client.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.
import type { GeomClient } from '../../../geom'
import { workbenchText } from './workbenchBasics'
import { startLongJob } from '../../../lib/jobs/longJobs'

/**
 * WO-091: the geometry kernel must load, or the app must fix it ITSELF.
 *
 * Operator's ruling (2026-08-08) is that a Retry button is the wrong solve for a
 * user-facing product: asking the user to press a button to make the app do
 * the thing they already asked for offloads our bug onto them. So the boot
 * path re-attempts on its own, bounded, and only speaks up when automatic
 * recovery is exhausted.
 *
 * TIMEOUT — a liveness backstop, NOT a performance budget. A cold occt-wasm
 * compile on a slow laptop is legitimately several seconds, so this number
 * must be far above any honest boot or it would abort real users. 30s is many
 * times the slowest cold boot observed here. Its job is only to convert "hangs
 * forever" (a dynamic import that never settles) into "failed", which is the
 * one state we can act on.
 *
 * MAX_ATTEMPTS — 3 total. Worth being precise about the cost, because a bound
 * chosen badly is its own bug: the DOCUMENTED failure (a Vite dep-optimizer
 * hash that no longer exists, so the worker's module import 404s) REJECTS in
 * milliseconds, so real-world recovery costs about 2.5s end to end. The
 * 3 x 30s worst case only materialises if every attempt hangs to its deadline,
 * and ~92s ending in an honest message is strictly better than the unbounded
 * spinner that is there today. More attempts would buy nothing: if three fresh
 * workers each fail to fetch the same asset, the asset is not coming.
 *
 * BACKOFF — 500ms then 2s. Short enough that a successful recovery reads as a
 * slow boot rather than an error, long enough that an in-flight dev-server
 * re-optimization (the documented cause: another process rewriting the dep
 * cache) has finished writing before the retry asks for the asset again.
 */
export const GEOMETRY_INIT_TIMEOUT_MS = 30_000
export const GEOMETRY_INIT_MAX_ATTEMPTS = 3
export const GEOMETRY_INIT_BACKOFF_MS: readonly number[] = [500, 2_000]
/** WO-091: how long a single attempt runs before the status starts showing an
 *  elapsed count. Above every honest cold boot measured here, so a normal
 *  start never shows a timer -- it appears only when the alternative is a
 *  string that has not moved for half a minute. */
export const GEOMETRY_STATUS_TICK_AFTER_MS = 5_000

/** WO-091: shown only after automatic recovery is exhausted. Names what
 *  happened and what actually helps -- a reload re-fetches index.html and with
 *  it a fresh set of asset hashes, which is what cures the documented
 *  stale-hash class. Deliberately NOT a Retry button: see the ruling above. */


/** WO-2121: how long a geometry call must have been running before the status
 *  strip offers Cancel. Display only -- nothing is ever timed out; the
 *  operation runs until it finishes or the operator cancels it. */
export const KERNEL_CANCEL_OFFER_AFTER_MS = 2_000

/** WO-2121: a geometry client whose waiting calls can be abandoned. The kernel
 *  runs in one worker and every rebuild queues behind the one in flight
 *  (RegenScheduler.run), so a call the kernel never finishes (a Shell or a
 *  fillet it works on for many minutes, measured in
 *  src/tests/evidence/FORM/stagehold-before) used to hold every later
 *  operation, Undo's rebuild and every query until a reload. */
export type AbandonableGeomClient = GeomClient & {
  /** When (ms clock) the oldest call still waiting began; null when idle. `init` is not counted. */
  busySince(): number | null
  /** Reject every waiting call with `reason`, reject every later one, and kill the worker. */
  abandon(reason: string): void
}

// Only terminate() rejects with this cancellation identity. Ordinary abandon errors
// and kernel rejections (even with identical text) remain failure diagnostics.
export const geomClientCloseErrors = new WeakMap<GeomClient, Error>()

/** Wrap `inner` so its waiting calls can be abandoned. With `gateUntilInit`,
 *  calls other than `init` wait for the first successful `init` (a restarted
 *  worker gets its replay queued before its kernel has loaded). Terminate
 *  on a gated client also settles waiting calls; ungated callers retain the
 *  legacy terminate-only contract. */
export function abandonableGeomClient(
  inner: GeomClient,
  opts: { gateUntilInit?: boolean; now?: () => number; cancelModeling?: () => Promise<void> } = {},
): AbandonableGeomClient {
  const now = opts.now ?? Date.now
  const waiting = new Map<number, { since: number | null; reject: (err: Error) => void }>()
  let nextId = 0
  let abandoned: Error | null = null
  let terminated: Promise<void> | null = null
  let markReady!: () => void
  let initFailure: Error | null = null
  const ready = opts.gateUntilInit === true ? new Promise<void>((r) => { markReady = r }) : null
  const terminateOnce = (): Promise<void> => (terminated ??= Promise.resolve().then(() => inner.terminate()))
  const closeError = new Error(workbenchText('SolidsWorkbenchPage.geometryClientClosed'))
  const abandonWith = (error: Error): void => {
    abandoned ??= error
    const pending = [...waiting.values()]
    waiting.clear()
    for (const w of pending) w.reject(abandoned)
    // Release suspended readiness continuations as well as their callers.
    if (ready !== null) markReady()
    void terminateOnce().catch(() => undefined)
  }
  const own: Record<string, unknown> = {
    busySince: (): number | null => {
      let since: number | null = null
      for (const w of waiting.values()) if (w.since !== null && (since === null || w.since < since)) since = w.since
      return since
    },
    abandon: (reason: string): void => {
      abandonWith(new Error(reason))
    },
    terminate: (): Promise<void> => {
      if (ready !== null) abandonWith(closeError)
      return terminateOnce()
    },
  }
  const proxy = new Proxy(inner, {
    get(target, prop, receiver) {
      if (typeof prop === 'string' && Object.prototype.hasOwnProperty.call(own, prop)) return own[prop]
      const value: unknown = Reflect.get(target, prop, receiver)
      if (typeof value !== 'function') return value
      return (...args: unknown[]): Promise<unknown> => {
        if (abandoned !== null) return Promise.reject(abandoned)
        const id = nextId++
        const isInit = prop === 'init'
        // All fillet routes (scratch preview, imported edit and replay) and boolean
        // replay use this same worker client. Killing it uses the workbench's existing
        // undo/rebuild path; dropping a reply alone would leave WASM running.
        const job = opts.cancelModeling && (prop === 'applyFillet' || prop === 'applyBoolean')
          ? startLongJob({
              label: workbenchText(prop === 'applyFillet' ? 'SolidsWorkbenchPage.fillet' : 'SolidsWorkbenchPage.boolean'),
              cancel: opts.cancelModeling,
              cancelOnEscape: true,
            })
          : null
        return new Promise<unknown>((resolve, reject) => {
          waiting.set(id, { since: isInit ? null : now(), reject })
          const call = async (): Promise<unknown> => {
            if (ready !== null && !isInit) await ready
            if (!waiting.has(id)) return undefined
            if (!isInit && initFailure !== null) throw initFailure
            const result = await (value as (...a: unknown[]) => unknown).apply(target, args)
            if (isInit && ready !== null) markReady()
            return result
          }
          call().then(
            (v) => { if (waiting.delete(id)) resolve(v) },
            (e: unknown) => {
              if (isInit && ready !== null && abandoned === null) {
                const reason = e instanceof Error ? e.message : String(e)
                initFailure = new Error(workbenchText('SolidsWorkbenchPage.geometryEngineDidNotLoad', { reason }), { cause: e })
                markReady()
              }
              if (waiting.delete(id)) reject(e)
            },
          )
        }).finally(() => job?.end())
      }
    },
  }) as AbandonableGeomClient
  geomClientCloseErrors.set(proxy, closeError)
  return proxy
}

/** WO-091 boot policy, injectable so tests can drive the real timer/retry path
 *  in milliseconds instead of minutes. Production uses the constants above. */
export interface GeometryBootPolicy {
  timeoutMs?: number
  maxAttempts?: number
  backoffMs?: readonly number[]
  /** How long an attempt must run before the status starts counting seconds. */
  statusTickAfterMs?: number
  /** How often the elapsed count refreshes while an attempt is running. */
  statusTickEveryMs?: number
}

/**
 * WO-091: bound a promise that has no deadline of its own. On expiry the
 * caller is told it failed; the underlying work is abandoned, not cancelled
 * (neither Comlink nor a WASM compile is cancellable), which is exactly why
 * every recovery attempt must build a FRESH client rather than re-await this
 * one. Both branches are handled so an abandoned promise settling later can
 * never surface as an unhandled rejection.
 */
export function withDeadline<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms)
    work.then(
      (value) => { clearTimeout(timer); resolve(value) },
      (err: unknown) => { clearTimeout(timer); reject(err instanceof Error ? err : new Error(String(err))) },
    )
  })
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, ms) })
}

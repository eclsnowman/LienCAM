// P4-45: a test that runs one engine call for 60 s or more on the worker's
// thread (chainRunner box 106 s, adaptiveSideEntry 15mm OFF 101 s, measured
// in docs/evidence/P4-37/) made Vitest report an unhandled
// `[vitest-worker]: Timeout calling "onTaskUpdate"`, although every test passed.
//
// Why: the runner reports progress with `rpc().onTaskUpdate(...)`, a birpc call
// with a fixed 60 s reply timer (vitest 3.2 dist/chunks/index.*.js,
// DEFAULT_TIMEOUT = 6e4; no config option). The main process answers in
// milliseconds, but the answer waits in the worker's message queue while the
// test holds the thread. When the thread frees, Node runs expired timers before
// it reads messages, so the timer fires first and the call is rejected.
//
// Fix: send onTaskUpdate as a birpc event (same message, same order, no reply
// and no timer). The main process handles it exactly as before; the worker never
// used the reply, which is empty. Other calls keep their timers.
//
// Proof: src/tests/setup/taskUpdateWithoutTimer.p4-45.test.ts checks the wrap,
// and the PR body holds the 65 s blocking-test run before and after.
type RpcCall = ((...args: unknown[]) => Promise<unknown>) & { asEvent?: (...args: unknown[]) => unknown }
type WorkerState = { rpc?: Record<string | symbol, unknown> }

const wrapped = new WeakSet<object>()
export const TASK_UPDATE_AS_EVENT = Symbol.for('liencam.taskUpdateAsEvent')

export function installTaskUpdateWithoutTimer(state: WorkerState | undefined): boolean {
  const rpc = state?.rpc
  if (!state || !rpc || wrapped.has(rpc)) return false
  const proxy = new Proxy(rpc, {
    get(target, prop, receiver) {
      if (prop === TASK_UPDATE_AS_EVENT) return true
      const value = Reflect.get(target, prop, receiver) as RpcCall | undefined
      if (prop !== 'onTaskUpdate' || typeof value?.asEvent !== 'function') return value
      const asEvent = value.asEvent
      return (...args: unknown[]) => Promise.resolve(asEvent(...args)).then(() => undefined)
    },
  })
  wrapped.add(proxy)
  state.rpc = proxy
  return true
}

installTaskUpdateWithoutTimer((globalThis as { __vitest_worker__?: WorkerState }).__vitest_worker__)

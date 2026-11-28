import type { i18n } from 'i18next'

const lookups = new WeakMap<object, object>()

/** Bound the locale/key/parameter cache. Live values cannot grow an unbounded history;
 * repeat render/lifecycle reads do not enter i18next again. Unusual i18next
 * options (callbacks, objects, arrays) retain its unmodified dispatch. */
export function cachedLookup<T extends (...args: never[]) => unknown>(translate: T, instance: i18n): T {
  const existing = lookups.get(translate)
  if (existing) return existing as T
  const words = new Map<string, string>()
  let language = instance.language
  // One cache per stable fixedT, weakly owned by its caller. Do not register
  // listeners for React fixedTs, which would retain an unmounted component.
  let revision = resourceRevision(instance)
  const result = new Proxy(translate, {
    apply(target, receiver, args) {
      const currentRevision = resourceRevision(instance)
      if (language !== instance.language || revision !== currentRevision) {
        words.clear()
        language = instance.language
        revision = currentRevision
      }
      const [key, options] = args
      if (typeof key !== 'string' || args.length > 2 || (options !== undefined
        && (options === null || typeof options !== 'object' || Array.isArray(options)
          || Object.values(options).some(value => !['string', 'number', 'boolean', 'undefined'].includes(typeof value)
            || (typeof value === 'number' && !Number.isFinite(value)))))) {
        return Reflect.apply(target, receiver, args)
      }
      const signature = options === undefined ? key : JSON.stringify([key, Object.entries(options).sort(([a], [b]) => a.localeCompare(b))])
      const saved = words.get(signature)
      if (saved !== undefined) {
        words.delete(signature)
        words.set(signature, saved)
        return saved
      }
      const value: unknown = Reflect.apply(target, receiver, args)
      if (typeof value === 'string' && signature.length <= 4096 && value.length <= 16384) {
        words.set(signature, value)
        if (words.size > 512) words.delete(words.keys().next().value!)
      }
      return value
    },
  })
  lookups.set(translate, result)
  return result
}

const resources = new WeakMap<i18n, { revision: number; listeners: Set<() => void> }>()
export function resourceRevision(instance: i18n): number {
  let state = resources.get(instance)
  if (!state) {
    state = { revision: 0, listeners: new Set() }
    resources.set(instance, state)
    const current = state
    const invalidate = () => { current.revision++; for (const listener of current.listeners) listener() }
    instance.on('languageChanged', invalidate)
    instance.on('loaded', invalidate)
    instance.store.on('added', invalidate)
    instance.store.on('removed', invalidate)
  }
  return state.revision
}

export function subscribeLookupRevision(instance: i18n, listener: () => void): () => void {
  resourceRevision(instance)
  const listeners = resources.get(instance)!.listeners
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

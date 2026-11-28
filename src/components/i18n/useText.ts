import { useSyncExternalStore } from 'react'
import { textFor, subscribeWords, wordsRevision, type CatalogArea } from '../../i18n'

// The react hook lives here (i18n may not import react); i18n/index.ts re-exports it so
// every screen keeps importing useText from the i18n module.
const reactLookups = new Map<CatalogArea, { revision: number; lookup: unknown }>()

/** All components in an area share the locale/key/params cache. Only a locale
 * or resource change enters React; repeated renders do no i18next hook work. */
export function useText<const A extends CatalogArea>(area: A) {
  const revision = useSyncExternalStore(subscribeWords, wordsRevision, wordsRevision)
  let saved = reactLookups.get(area)
  if (!saved || saved.revision !== revision) {
    // Change identity for existing useMemo([t]) callers when words change.
    saved = { revision, lookup: new Proxy(textFor(area), {}) }
    reactLookups.set(area, saved)
  }
  return saved.lookup as ReturnType<typeof textFor<A>>
}

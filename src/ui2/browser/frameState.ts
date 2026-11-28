// WO-3294: the state the Browser card frame shares with every section in it: the search text, the
// This tab / Everything scope (misfit M06), and which rows are open. Every lane's Browser section
// (Setups, Stock, Parts here; Operations, Sketches and Model features elsewhere) reads it through
// `useBrowserFrame`, so one search box and one Expand/Collapse button drive them all.
import { useSyncExternalStore } from 'react'

export type BrowserScope = 'tab' | 'everything'

export interface BrowserFrameState {
  readonly query: string
  readonly scope: BrowserScope
  /** What the rows follow until the operator toggles one by hand: each row's own start (`initial`),
   *  or all open / all closed after Expand all / Collapse all. */
  readonly bulk: 'initial' | 'open' | 'closed'
  /** Rows the operator toggled by hand since the last Expand all / Collapse all. */
  readonly overrides: ReadonlyMap<string, boolean>
  /** The header's Search button opened the search box (with scope and Expand / Collapse all). */
  readonly searchOpen: boolean
}

const INITIAL: BrowserFrameState = { query: '', scope: 'tab', bulk: 'initial', overrides: new Map(), searchOpen: false }

let state: BrowserFrameState = INITIAL
const listeners = new Set<() => void>()

function set(next: BrowserFrameState): void {
  state = next
  for (const listener of [...listeners]) listener()
}

export const browserFrame = {
  get: (): BrowserFrameState => state,
  subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },
  setQuery: (query: string): void => set({ ...state, query }),
  setScope: (scope: BrowserScope): void => set({ ...state, scope }),
  setSearchOpen: (searchOpen: boolean): void => set({ ...state, searchOpen }),
  /** Expand all / Collapse all: every row follows `open` again, hand toggles are forgotten. */
  setAllOpen: (open: boolean): void => set({ ...state, bulk: open ? 'open' : 'closed', overrides: new Map() }),
  toggle(id: string, startsOpen = true): void {
    const next = new Map(state.overrides)
    next.set(id, !isOpen(state, id, startsOpen))
    set({ ...state, overrides: next })
  },
  /** Open a row (a selection that sits inside a closed parent reveals itself). */
  open(id: string, startsOpen = true): void {
    if (isOpen(state, id, startsOpen)) return
    const next = new Map(state.overrides)
    next.set(id, true)
    set({ ...state, overrides: next })
  },
  /** Forget the hand toggles of the rows `which` names, so they follow their own start again. */
  forget(which: (id: string) => boolean): void {
    const next = new Map([...state.overrides].filter(([id]) => !which(id)))
    if (next.size !== state.overrides.size) set({ ...state, overrides: next })
  },
  /** Tests start each case from the first state. */
  reset: (): void => set(INITIAL),
}

/** Whether a row is open: the operator's own toggle, else what the last Expand all / Collapse all
 *  said, else the row kind's own start (`startsOpen`). */
export function isOpen(frame: BrowserFrameState, id: string, startsOpen = true): boolean {
  const own = frame.overrides.get(id)
  if (own !== undefined) return own
  return frame.bulk === 'initial' ? startsOpen : frame.bulk === 'open'
}

export function useBrowserFrame(): BrowserFrameState {
  return useSyncExternalStore(browserFrame.subscribe, browserFrame.get, browserFrame.get)
}

/** True when `query` is empty or any of the texts holds it (case and accents ignored). */
export function matchesQuery(query: string, ...texts: readonly (string | undefined)[]): boolean {
  const needle = fold(query.trim())
  if (needle === '') return true
  return texts.some(text => text !== undefined && fold(text).includes(needle))
}

function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

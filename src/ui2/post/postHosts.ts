// The Post window publishes the element the existing Post content (one component, one state)
// portals into. The ribbon's Export
// group runs the actions the open view binds.
import { useSyncExternalStore } from 'react'
import type { PostActions } from '../../components/modals/PostProcessModal'

interface Hosts { card: HTMLElement | null }

let hosts: Hosts = { card: null }
let actions: PostActions | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach(l => l())
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }

export function setCardHost(el: HTMLElement | null): void {
  if (hosts.card === el) return
  hosts = { ...hosts, card: el }
  emit()
}

export function useHosts(): Hosts {
  return useSyncExternalStore(subscribe, () => hosts)
}

let waiting: ((a: PostActions) => void)[] = []

export function bindActions(next: PostActions | null): void {
  actions = next
  if (next === null || waiting.length === 0) return
  const run = waiting
  waiting = []
  run.forEach(w => w(next))
}

/** Runs `then` with the Post view's actions as soon as the view binds them (now, when it is open).
 *  A wait the view never answers is dropped after `timeoutMs`. */
export function whenActionsBound(then: (a: PostActions) => void, timeoutMs = 5000): void {
  if (actions !== null) { then(actions); return }
  waiting.push(then)
  setTimeout(() => { waiting = waiting.filter(w => w !== then) }, timeoutMs)
}

/** The open Post view's actions, or null while the view is closed. */
export function postActions(): PostActions | null {
  return actions
}

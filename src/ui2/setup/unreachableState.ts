// WO-3379: whether the Setup card's "Show unreachable faces" is on (for this session), and the view
// call that lays or clears the tint.

interface ReachViewport {
  showUnreachableFaces?(partIds: readonly string[] | null, tintEnabled?: boolean): { faces: number; byPart: Record<string, number> }
}
const viewport = (): ReachViewport | undefined => Reflect.get(window, '__cncViewport') as ReachViewport | undefined

let on = false
const listeners = new Set<() => void>()

export const reach = {
  get: (): boolean => on,
  set(next: boolean): void {
    if (next === on) return
    on = next
    for (const l of [...listeners]) l()
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },
  /** Lay the tint on these parts (null clears it); the faces counted, or null with no view. */
  apply(partIds: readonly string[] | null, tintEnabled?: boolean): { faces: number; byPart: Record<string, number> } | null {
    return viewport()?.showUnreachableFaces?.(partIds, tintEnabled) ?? null
  },
}

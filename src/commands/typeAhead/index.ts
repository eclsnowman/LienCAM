// In-view handles (type-first): while a tool shows a value box in the view, a plain key typed with
// no field focused starts a value in that box instead of running a shortcut (digits switch
// workspaces otherwise). The one shortcut manager asks this before it resolves a command, so no
// feature adds a keydown listener of its own. The newest claim is asked first.
import { useEffect, useRef } from 'react'

/** A claim: true when it took the key (the manager then runs nothing for it). */
export type TypeAheadTake = (key: string) => boolean

export interface TypeAhead {
  /** Ask for plain keys while open. Returns the release (idempotent). */
  push(take: TypeAheadTake): () => void
  /** Offer a key, newest claim first. True when a claim took it. */
  take(key: string): boolean
  readonly size: number
}

export function createTypeAhead(): TypeAhead {
  const claims: { take: TypeAheadTake; token: object }[] = []
  return {
    push(take) {
      const token = {}
      claims.push({ take, token })
      return () => {
        const at = claims.findIndex(c => c.token === token)
        if (at >= 0) claims.splice(at, 1)
      }
    },
    take(key) {
      for (let i = claims.length - 1; i >= 0; i -= 1) if (claims[i].take(key)) return true
      return false
    },
    get size() { return claims.length },
  }
}

/** The app's one type-ahead. */
export const typeAhead: TypeAhead = createTypeAhead()

/** Claim plain keys while `active`. `take` is read through a ref, so a re-render never moves the
 *  claim. */
export function useTypeAhead(active: boolean, take: TypeAheadTake, into: TypeAhead = typeAhead): void {
  const handler = useRef(take)
  useEffect(() => { handler.current = take })
  useEffect(() => (active ? into.push(key => handler.current(key)) : undefined), [active, into])
}

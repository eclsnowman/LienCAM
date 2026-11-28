// P1-90 (the owner 11-22: "hover highlighting should work period"): what the Design view's own click
// picked with no tool open: one or more faces or edges of a body. The runtime writes it whenever its
// face/edge selection changes; the Properties card reads it to name the pick. Volatile (no persist):
// a reload starts with nothing picked, like the runtime's own selection.
import { create } from 'zustand'

export type DesignPickKind = 'face' | 'edge'

export interface DesignPick {
  readonly kind: DesignPickKind
  readonly count: number
  /** The body row the pick belongs to (the Bodies list id), or null when the owner is unknown. */
  readonly bodyId: string | null
}

interface DesignPickState {
  readonly pick: DesignPick | null
  setPick(pick: DesignPick | null): void
}

const same = (a: DesignPick | null, b: DesignPick | null): boolean =>
  a === b || (a !== null && b !== null && a.kind === b.kind && a.count === b.count && a.bodyId === b.bodyId)

export const useDesignPick = create<DesignPickState>((set, get) => ({
  pick: null,
  setPick: (pick) => { if (!same(get().pick, pick)) set({ pick }) },
}))

/** What a set of picked ids is: faces when any id is a face, else edges; null when none is either.
 *  `kindOf` names one id's kind from the rendered bodies. */
export function designPickOf(
  ids: Iterable<string>,
  kindOf: (id: string) => { kind: DesignPickKind; bodyId: string } | null,
): DesignPick | null {
  let faces = 0
  let edges = 0
  let bodyId: string | null | undefined
  for (const id of ids) {
    const k = kindOf(id)
    if (k === null) continue
    if (k.kind === 'face') faces++
    else edges++
    bodyId = bodyId === undefined || bodyId === k.bodyId ? k.bodyId : null
  }
  if (faces === 0 && edges === 0) return null
  return faces > 0 ? { kind: 'face', count: faces, bodyId: bodyId ?? null } : { kind: 'edge', count: edges, bodyId: bodyId ?? null }
}

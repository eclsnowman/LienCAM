// P1-91 (the owner 11-22 18:20Z: "select the edges, then click the fillet tool and it automatically
// presumes ... and pre-fills. You could always escape or cancel those selections"): what a selection
// made in Design with no tool open gives the tool opened next. Fillet and Chamfer take edges; Shell
// takes faces; Draft and Push/pull take one face. Picks of the wrong kind are left out and the tool
// says so in one line; picks on two bodies fill nothing (a tool works on one body).

export type PreselectTool = 'fillet' | 'chamfer' | 'shell' | 'draft' | 'push-pull'
export type PreselectKind = 'face' | 'edge'

export type Preselection =
  /** Nothing was selected: the tool opens as before. */
  | { readonly kind: 'none' }
  /** These ids, all on `ownerId`, are the tool's first picks; `dropped` picks of the wrong kind were left out. */
  | { readonly kind: 'fill'; readonly ownerId: string; readonly ids: readonly string[]; readonly dropped: number }
  /** The selection gives the tool nothing; `reason` says why in one line. */
  | { readonly kind: 'ignored'; readonly reason: PreselectReason }

export type PreselectReason = 'wants-edges' | 'wants-faces' | 'wants-one-face' | 'two-bodies'

export function preselectKindFor(tool: PreselectTool): PreselectKind {
  return tool === 'fillet' || tool === 'chamfer' ? 'edge' : 'face'
}

/** `kindOf` names one selected id's kind and the drawn body it is on, or null when no drawn body has it. */
export function preselectionFor(
  tool: PreselectTool,
  selected: Iterable<string>,
  kindOf: (id: string) => { readonly kind: PreselectKind; readonly bodyId: string } | null,
): Preselection {
  const want = preselectKindFor(tool)
  const ids: string[] = []
  const owners = new Set<string>()
  let dropped = 0
  for (const id of selected) {
    const k = kindOf(id)
    if (k === null) continue
    if (k.kind !== want) { dropped++; continue }
    if (ids.includes(id)) continue
    ids.push(id)
    owners.add(k.bodyId)
  }
  if (ids.length === 0) return dropped === 0 ? { kind: 'none' } : { kind: 'ignored', reason: want === 'edge' ? 'wants-edges' : 'wants-faces' }
  if (owners.size > 1) return { kind: 'ignored', reason: 'two-bodies' }
  if ((tool === 'draft' || tool === 'push-pull') && ids.length > 1) return { kind: 'ignored', reason: 'wants-one-face' }
  return { kind: 'fill', ownerId: [...owners][0], ids, dropped }
}

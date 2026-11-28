// WO-3377: the Select other list's state, what lies under a point in the view, each entry's words,
// and the view menu's "Select other…" entry. The list itself renders in selectOther.tsx.
import type { PickCandidate } from '../../lib/viewport/pickStack'
import { units } from '../../lib/units'
import type { Project } from '../../types'
import { READY } from '../../commands'
import { contextMenu } from '../context-menu/menuState'
import type { ObjectCommandSpec } from '../registry/types'

export interface SelectOtherViewport {
  pickSessionKind?(): 'loop' | 'brep' | null
  pickStackAtClientPosition?(x: number, y: number): PickCandidate[]
  commitPickCandidate?(candidate: PickCandidate): void
  setPickCandidateHover?(candidate: PickCandidate | null): void
}

export const selectOtherViewport = (): SelectOtherViewport | undefined =>
  Reflect.get(window, '__cncViewport') as SelectOtherViewport | undefined

export interface OpenList {
  readonly at: { readonly x: number; readonly y: number }
  readonly candidates: readonly PickCandidate[]
  readonly opener?: HTMLElement
}

let open: OpenList | null = null
const listeners = new Set<() => void>()
const changed = () => { for (const l of [...listeners]) l() }

export const selectOther = {
  /** Open the list at a window point; nothing opens for an empty list. */
  open(at: { x: number; y: number }, candidates: readonly PickCandidate[], opener?: HTMLElement): boolean {
    if (candidates.length === 0) return false
    open = { at: { x: at.x, y: at.y }, candidates: [...candidates], opener }
    changed()
    return true
  },
  close(): void {
    if (open === null) return
    open = null
    selectOtherViewport()?.setPickCandidateHover?.(null)
    changed()
  },
  get: (): OpenList | null => open,
  subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },
}

/** What lies under a window point in the view, in click order. */
export function stackAt(at: { x: number; y: number } | null): PickCandidate[] {
  if (at === null) return []
  return selectOtherViewport()?.pickStackAtClientPosition?.(at.x, at.y) ?? []
}

const SURFACE = ['plane', 'cylinder', 'cone', 'sphere', 'torus'] as const

export type Words = (key: string, params?: Record<string, string | number>) => string

/** One entry's words: what the item is and which part it is on. */
export function candidateLabel(project: Pick<Project, 'geometry'> & Partial<Pick<Project, 'stocks'>>, c: PickCandidate, t: Words): string {
  if (c.kind === 'part') return t('part', { name: project.geometry.find(g => g.id === c.id)?.name ?? c.id })
  if (c.kind === 'stock') return t('stock', { name: (project.stocks ?? []).find(s => s.id === c.id)?.name ?? c.id })
  if (c.kind === 'loop') {
    for (const g of project.geometry) {
      const loop = (g.loops ?? []).find(l => l.id === c.id)
      if (!loop) continue
      const xs = loop.points.map(p => p.x), ys = loop.points.map(p => p.y)
      const w = xs.length ? Math.max(...xs) - Math.min(...xs) : 0
      const h = ys.length ? Math.max(...ys) - Math.min(...ys) : 0
      const size = `${units.formatLength(w, { precision: 2 })} × ${units.formatLength(h, { precision: 2 })}`
      const what = loop.name ?? t(loop.type === 'hole' ? 'hole' : loop.type === 'open' ? 'openLoop' : 'outline')
      // a part with more than one layer can hold the same outline on each: name the layer
      const layers = g.layers2d ?? []
      const layer = layers.length > 1 ? layers.find(l => l.id === loop.layerId)?.name : undefined
      return layer ? t('loopOnLayer', { what, size, part: g.name, layer }) : t('loop', { what, size, part: g.name })
    }
    return t('loop', { what: t('outline'), size: '', part: c.id })
  }
  const part = project.geometry.find(g => g.id === c.sel.geoId)?.name ?? c.sel.geoId
  const surface = c.sel.surfaceType === undefined ? undefined : SURFACE[c.sel.surfaceType]
  const what = c.sel.kind === 'edge' ? t('edge', { n: c.sel.index + 1 }) : t('face', { n: c.sel.index + 1 })
  return surface === undefined ? t('subshape', { what, part }) : t('subshapeSurface', { what, surface: t(`surface_${surface}`), part })
}

/** The view's right-click menu point when the open menu came from the 3D view; null otherwise. */
function viewMenuPoint(): { x: number; y: number } | null {
  const menu = contextMenu.get()
  if (!menu?.opener || !menu.opener.closest('[data-testid="ui2-view"]')) return null
  return menu.at
}

let offeredAt: { x: number; y: number } | null = null

/** "Select other…" in the object menu the view opens: offered when two or more items lie under the
 *  pointer; it opens the list at the same point. */
export const selectOtherCommand: ObjectCommandSpec = {
  id: 'view.selectOther',
  labelKey: 'ui2-select-other.wo3377:menuEntry',
  icon: 'layer',
  appliesTo: ['part', 'part-link', 'stock', 'table-item', 'hold-down', 'operation', 'view'],
  section: 'act',
  order: 5,
  present: () => {
    const at = viewMenuPoint()
    offeredAt = at
    return at !== null && stackAt(at).length > 1
  },
  availability: () => READY,
  run: () => {
    const at = offeredAt
    if (at === null) return
    const view = document.querySelector<HTMLElement>('[data-testid="ui2-view"]') ?? undefined
    selectOther.open(at, stackAt(at), view)
  },
}

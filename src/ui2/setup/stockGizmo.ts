// M3 B1: the classic tree's "Move with gizmo" on a fixed stock: the view's move handle on the
// stock box, the stock and the parts in it riding the handle live, one undo step per move session.
// The same viewport calls the classic tree made; one stock at a time.
import { useSyncExternalStore } from 'react'
import { useCamStore } from '../../store'
import { getViewport } from '../../store/slices/setup'
import type { Project } from '../../types'

type Vec3 = { x: number; y: number; z: number }
interface GizmoViewport {
  enterStockGizmoMode?(stockId: string, pos: Vec3, onChange: (id: string, pos: Vec3) => void, onFinish: (id: string, pos: Vec3) => void): void
  exitStockGizmoMode?(): void
  setFixedStockPosition?(id: string, pos: Vec3): void
  setPartTransform?(id: string, pos: Vec3, rot: Vec3): void
  rebuildStock?(sceneStock: Project['sceneStock']): void
}
const view = (): GizmoViewport | null => getViewport() as GizmoViewport | null
const store = () => useCamStore.getState()

let active: string | null = null
let unsubscribe: (() => void) | null = null
const listeners = new Set<() => void>()
const emit = (): void => { for (const l of [...listeners]) l() }

/** The parts in the stock follow the box in the view while it moves (their data rides in the store). */
function syncMembers(stockId: string): void {
  const vp = view()
  if (!vp?.setPartTransform) return
  for (const g of store().project.geometry) if (g.stockId === stockId) vp.setPartTransform(g.id, g.position, g.rotation ?? { x: 0, y: 0, z: 0 })
}

export const stockGizmo = {
  active: (): string | null => active,
  /** Put the handle on `stockId` (a locked stock is not offered it). */
  start(stockId: string): void {
    const fixed = store().project.sceneStock.fixedStocks?.find(f => f.id === stockId)
    if (!fixed || fixed.locked) return
    if (active !== null) stockGizmo.stop()
    store().pushHistory()
    active = stockId
    view()?.enterStockGizmoMode?.(fixed.id, fixed.position,
      (id, pos) => { store().moveFixedStockLive(id, pos); view()?.setFixedStockPosition?.(id, pos); syncMembers(id) },
      (id, pos) => { store().moveFixedStockLive(id, pos); syncMembers(id); view()?.rebuildStock?.(store().project.sceneStock) })
    // the handle goes when its stock does, or when the stock is locked
    unsubscribe = useCamStore.subscribe(s => {
      const f = s.project.sceneStock.fixedStocks?.find(x => x.id === active)
      if (active !== null && (!f || f.locked)) stockGizmo.stop()
    })
    emit()
  },
  stop(): void {
    if (active === null) return
    active = null
    unsubscribe?.(); unsubscribe = null
    view()?.exitStockGizmoMode?.()
    view()?.rebuildStock?.(store().project.sceneStock)
    emit()
  },
  toggle(stockId: string): void { if (active === stockId) stockGizmo.stop(); else stockGizmo.start(stockId) },
  subscribe(l: () => void): () => void { listeners.add(l); return () => { listeners.delete(l) } },
}

export function useStockGizmo(): string | null {
  return useSyncExternalStore(stockGizmo.subscribe, stockGizmo.active, stockGizmo.active)
}

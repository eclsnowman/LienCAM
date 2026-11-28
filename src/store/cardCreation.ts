// A create-then-edit card cancels the command, including its undo/redo entries.
// Transient UI state only: nothing is added to the saved project format.
import { useCamStore } from './index'
import type { Project } from '../types'

export function cardCheckpoint() {
  const s = useCamStore.getState()
  return {
    project: s.project,
    projectHistory: s.projectHistory, projectFuture: s.projectFuture,
    sketchHistory: s.sketchHistory, sketchFuture: s.sketchFuture,
    toolSlicesHistory: s.toolSlicesHistory, toolSlicesFuture: s.toolSlicesFuture,
    canUndo: s.canUndo, canRedo: s.canRedo,
  }
}
type Checkpoint = ReturnType<typeof cardCheckpoint>
const pending = new Map<string, Checkpoint>()
let watching = false

/** The object-card keys shared by setup, bed, table gear, hold-down and part-link cards. */
function keys(p: Project): string[] {
  return [
    ...p.setups.map(s => s.id), ...(p.beds ?? []).map(b => b.id),
    ...(p.workholding?.instances ?? []).map(i => i.id),
    ...p.setups.flatMap(s => (s.partLinks ?? []).flatMap(l => {
      const rows = p.geometry.filter(g => g.id === l.partId || g.modelItemId === l.partId || g.partItemId === l.partId)
      return rows.map(g => `${s.id}:${g.id}`)
    })),
  ]
}

/** Call before creation, finish after the command's last write (including placement/import). */
export function beginCardCreation(): () => void {
  // Install lazily: store actions import this module while the store itself is initializing.
  // An unclaimed checkpoint belongs only to the card the command opens, never a later visit.
  if (!watching) {
    watching = true
    useCamStore.subscribe((s, prev) => {
      if (s.project.id !== prev.project.id || s.workspace !== prev.workspace
        || s.project.activeSetupId !== prev.project.activeSetupId
        || s.viewer.selectedGeometryId !== prev.viewer.selectedGeometryId
        || s.viewer.selectedStockId !== prev.viewer.selectedStockId) pending.clear()
    })
  }
  const before = cardCheckpoint()
  for (const [key, at] of pending) if (at.project.id !== before.project.id) pending.delete(key)
  const had = new Set(keys(before.project))
  return () => {
    const p = useCamStore.getState().project
    if (p.id !== before.project.id) return
    for (const key of keys(p)) if (!had.has(key)) pending.set(key, before)
  }
}

export function cardCreationFor(key: string): Checkpoint | undefined {
  const at = pending.get(key)
  return at?.project.id === useCamStore.getState().project.id ? at : undefined
}

export function forgetCardCreation(key: string): void {
  const at = pending.get(key)
  if (at) for (const [k, checkpoint] of pending) if (checkpoint === at) pending.delete(k)
}

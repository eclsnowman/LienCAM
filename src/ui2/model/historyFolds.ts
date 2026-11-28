// Design redo step 5: the 3D tree's Steps and the bottom timeline show one history. This file holds
// what both read the same way: the history cut into runs (a folder's run of steps, or loose steps),
// which folders are folded (fold one and it folds in both places), and the marker a gap stands for.
import { useSyncExternalStore } from 'react'
import type { RollbackMarker } from '../../doc'
import type { IconId } from '../../commands/types'
import type { FeatureRow, FolderRow } from './modelPort'

const KIND_ICON: Partial<Record<FeatureRow['kind'], IconId>> = { sketch: 'new-sketch', datum: 'plane', import: 'step-file', meshImport: 'project-stl' }
/** A step's icon in the timeline and the tree: its tool's, else its kind's. */
export const chipIcon = (f: FeatureRow): IconId => f.icon ?? KIND_ICON[f.kind] ?? 'extrude'

/** A run of steps in history order: the steps of one folder in a row, or one loose step. A folder
 *  whose steps are not next to each other shows once per run, so the order is never broken. */
export interface HistoryRun {
  readonly folder: FolderRow | null
  /** Index of the run's first step among the steps shown. */
  readonly start: number
  readonly rows: readonly FeatureRow[]
}

/** The steps shown (every row but the document's origin rows) cut into runs. */
export function historyRuns(rows: readonly FeatureRow[], folders: readonly FolderRow[]): HistoryRun[] {
  const byId = new Map(folders.map(f => [f.id, f]))
  const runs: HistoryRun[] = []
  rows.forEach((row, i) => {
    const folder = row.folderId === undefined ? null : byId.get(row.folderId) ?? null
    const last = runs.at(-1)
    if (folder !== null && last !== undefined && last.folder?.id === folder.id) {
      runs[runs.length - 1] = { ...last, rows: [...last.rows, row] }
      return
    }
    runs.push({ folder, start: i, rows: [row] })
  })
  return runs
}

/** The marker of gap `gap` among `rows` (0 = before the first step, rows.length = after the last). */
export function markerAtGap(rows: readonly Pick<FeatureRow, 'id'>[], gap: number): RollbackMarker {
  if (gap <= 0) return { kind: 'start' }
  if (gap >= rows.length) return { kind: 'end' }
  return { kind: 'after', nodeId: rows[gap - 1].id }
}

/** A folder's steps are all switched off (its Switch on/off reads this). */
export const folderSwitchedOff = (run: HistoryRun): boolean => run.rows.length > 0 && run.rows.every(r => r.suppressed)

// ---- folded folders, shared by the tree and the timeline
let folded = new Set<string>()
const listeners = new Set<() => void>()
const emit = (): void => { for (const l of [...listeners]) l() }

export const historyFolds = {
  isFolded: (folderId: string): boolean => folded.has(folderId),
  toggle(folderId: string): void {
    const next = new Set(folded)
    if (next.has(folderId)) next.delete(folderId)
    else next.add(folderId)
    folded = next
    emit()
  },
  /** Open a folder (a step inside it was picked elsewhere and must show). */
  open(folderId: string): void {
    if (!folded.has(folderId)) return
    const next = new Set(folded)
    next.delete(folderId)
    folded = next
    emit()
  },
  reset(): void { if (folded.size > 0) { folded = new Set(); emit() } },
  subscribe(l: () => void): () => void { listeners.add(l); return () => { listeners.delete(l) } },
  snapshot: (): ReadonlySet<string> => folded,
}

export function useFoldedFolders(): ReadonlySet<string> {
  return useSyncExternalStore(historyFolds.subscribe, historyFolds.snapshot, historyFolds.snapshot)
}

// ---- the folder whose name is open to type over (a new folder opens straight into it)
let renamingFolder: string | null = null
const renameListeners = new Set<() => void>()
export const folderRename = {
  get: (): string | null => renamingFolder,
  start(id: string): void { renamingFolder = id; for (const l of [...renameListeners]) l() },
  stop(): void { if (renamingFolder !== null) { renamingFolder = null; for (const l of [...renameListeners]) l() } },
  subscribe(l: () => void): () => void { renameListeners.add(l); return () => { renameListeners.delete(l) } },
}

export function useRenamingFolder(): string | null {
  return useSyncExternalStore(folderRename.subscribe, folderRename.get, folderRename.get)
}

// ---- the rollback marker while it is dragged: one drag, shown live in the tree and the timeline
// (11-01: the marker is draggable in both, and the other follows). The gap the marker would
// drop at is shared; the drop moves the real marker once.
let dragGap: number | null = null
const dragListeners = new Set<() => void>()
export const markerDrag = {
  get: (): number | null => dragGap,
  set(gap: number | null): void { if (gap !== dragGap) { dragGap = gap; for (const l of [...dragListeners]) l() } },
  subscribe(l: () => void): () => void { dragListeners.add(l); return () => { dragListeners.delete(l) } },
}

/** The gap the marker is being dragged to now, in either view; null while nobody drags it. */
export function useMarkerDrag(): number | null {
  return useSyncExternalStore(markerDrag.subscribe, markerDrag.get, markerDrag.get)
}

/** Where a pointer puts the marker in `container`: after every step (or folded folder) whose middle
 *  is before the pointer, along x (the timeline) or y (the tree). The steps carry data-gap-after. */
export function gapAtPointer(container: Element | null, axis: 'x' | 'y', at: number): number {
  if (container === null) return 0
  let gap = 0
  for (const el of container.querySelectorAll<HTMLElement>('[data-gap-after]')) {
    const box = el.getBoundingClientRect()
    const mid = axis === 'x' ? box.left + box.width / 2 : box.top + box.height / 2
    if (mid < at) gap = Math.max(gap, Number(el.dataset.gapAfter))
  }
  return gap
}

let cancelDrag: (() => void) | null = null

/** Start dragging the marker from a pointer press: follow the pointer over the whole window (the
 *  marker moves between rows as it goes, so it cannot hold the pointer itself), share the gap, and
 *  on release hand the gap to `drop`. The container takes the focus, so its Escape (see
 *  cancelMarkerDrag) cancels. */
export function startMarkerDrag(e: { clientX: number; clientY: number; preventDefault(): void }, container: () => Element | null, axis: 'x' | 'y', from: number, drop: (gap: number) => void): void {
  e.preventDefault()
  cancelDrag?.()
  markerDrag.set(from)
  const holder = container()
  if (holder instanceof HTMLElement) holder.focus({ preventScroll: true })
  const pos = (ev: { clientX: number; clientY: number }) => axis === 'x' ? ev.clientX : ev.clientY
  const move = (ev: PointerEvent | MouseEvent) => markerDrag.set(gapAtPointer(container(), axis, pos(ev)))
  const end = (ev: PointerEvent | MouseEvent | null) => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    window.removeEventListener('pointercancel', cancel)
    cancelDrag = null
    const gap = ev === null ? null : gapAtPointer(container(), axis, pos(ev))
    markerDrag.set(null)
    if (gap !== null) drop(gap)
  }
  const up = (ev: PointerEvent | MouseEvent) => end(ev)
  const cancel = () => end(null)
  cancelDrag = cancel
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
  window.addEventListener('pointercancel', cancel)
}

/** Escape on the tree's Steps or the timeline's chips while the marker is dragged: drop nothing,
 *  the marker stays where it was. Returns true when a drag was cancelled. */
export function cancelMarkerDrag(): boolean {
  if (cancelDrag === null) return false
  cancelDrag()
  return true
}

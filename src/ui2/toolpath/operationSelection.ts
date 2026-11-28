import { create } from 'zustand'
import { useCamStore } from '../../store'

/** Selection is workspace state; copied projects keep only their authored operations. */
export const useOperationSelection = create<{
  projectId: string | null; setupId: string | null; ids: readonly string[]; anchor: string | null
}>(() => ({ projectId: null, setupId: null, ids: [], anchor: null }))

let observing = false
function observeSelection(): void {
  if (observing) return
  observing = true
  useCamStore.subscribe((state, previous) => {
    const selection = useOperationSelection.getState()
    if (selection.projectId === null) return
    const v = state.viewer, before = previous.viewer
    const otherPick = (v.selectedGeometryId !== null && v.selectedGeometryId !== before.selectedGeometryId)
      || (v.selectedStockId !== null && v.selectedStockId !== before.selectedStockId)
      || (v.selectedNestId !== null && v.selectedNestId !== before.selectedNestId)
      || (v.selectedLayerId !== null && v.selectedLayerId !== before.selectedLayerId)
      || (v.selectedFolderId !== null && v.selectedFolderId !== before.selectedFolderId)
    if (selection.projectId !== state.project.id || state.projectOpen !== null || otherPick
      || state.project.activeSetupId !== previous.project.activeSetupId
      || state.project.activeOperationId !== previous.project.activeOperationId) {
      clearOperationSelection()
      return
    }
    if (!selection.ids.length || state.project.setups === previous.project.setups) return
    const alive = new Set(state.project.setups.find(setup => setup.id === selection.setupId)?.operations.map(op => op.id))
    const ids = selection.ids.filter(id => alive.has(id))
    if (!ids.length) clearOperationSelection()
    else if (ids.length !== selection.ids.length) useOperationSelection.setState({
      ids, anchor: selection.anchor && alive.has(selection.anchor) ? selection.anchor : ids[0],
    })
  })
}

export function operationSelection(setupId: string, contextId: string): readonly string[] {
  const s = useOperationSelection.getState()
  const project = useCamStore.getState().project
  return s.projectId === project.id && s.setupId === setupId && s.ids.includes(contextId)
    ? s.ids.filter(id => project.setups.find(setup => setup.id === setupId)?.operations.some(op => op.id === id))
    : [contextId]
}

export function selectOperationRange(setupId: string, id: string, range: boolean, visibleOrder?: readonly string[]): void {
  const state = useCamStore.getState()
  const project = state.project
  const setup = project.setups.find(s => s.id === setupId)
  if (!setup || !setup.operations.some(op => op.id === id)) return
  observeSelection()
  const prior = useOperationSelection.getState()
  const same = prior.projectId === project.id && prior.setupId === setupId
  const anchor = same ? prior.anchor : project.activeSetupId === setupId ? project.activeOperationId : null
  const selected = same ? [...prior.ids] : anchor ? [anchor] : []
  const order = visibleOrder ?? setup.operations.map(op => op.id)
  let ids: string[]
  if (range) {
    const from = anchor ? order.indexOf(anchor) : -1, to = order.indexOf(id)
    ids = from < 0 || to < 0 ? [id] : order.slice(Math.min(from, to), Math.max(from, to) + 1)
  } else ids = selected.includes(id) ? selected.filter(item => item !== id) : [...selected, id]
  const focus = ids.includes(id) ? id : ids.at(-1)
  if (focus !== undefined) state.selectSetupOperation(setupId, focus)
  else state.setActiveOperation(null)
  useOperationSelection.setState({ projectId: project.id, setupId, ids, anchor: anchor && order.includes(anchor) ? anchor : id })
}

export function clearOperationSelection(): void {
  useOperationSelection.setState({ projectId: null, setupId: null, ids: [], anchor: null })
}

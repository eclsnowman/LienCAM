// M3 (B2): what stays with a workspace when the next one opens. A selection made in one workspace
// does not follow into the next: picked faces and edges always end, and Toolpath and Simulate (where
// parts are not moved) open with no part or stock selected, so no move handle shows there. Design
// keeps the selected part, which picks the sketch it opens. And the Show choices Simulate has rows
// for (toolpath, tool, fixtures, model, the move kinds) are Simulate's own: entering Simulate brings
// its last choices back, leaving it puts the other workspaces' choices back, so turning the model off
// in Simulate never hides the part in Setup or Toolpath. Watches the store, so every way in (a tab,
// a number key, a switch) counts.
import { useCamStore } from '../../store'
import type { ViewerState } from '../../types'
import { workspaceIdFor, type WorkspaceId } from './workspaces'

/** What is selected in the view: picked faces and edges, the part (its move handle) and the stock. */
export function clearSelectionInView(keepPart = false): void {
  const s = useCamStore.getState()
  if (s.viewer.selectedFaceIds.length > 0) s.setSelectedFaces([])
  if (s.viewer.selectedEdgeIds.length > 0) s.setSelectedEdges([])
  if (keepPart) return
  if (s.viewer.selectedGeometryId != null) s.setSelectedGeometry(null)
  if (s.viewer.selectedStockId != null) s.setSelectedStock(null)
}

/** The viewer state Simulate's Show rows set. */
export const SIMULATE_OWN_KEYS = [
  'showToolpath', 'showToolFlutes', 'showToolBody', 'showFixtures', 'showWorkpiece', 'hiddenToolpathRoles',
] as const satisfies readonly (keyof ViewerState)[]
type OwnChoices = Pick<ViewerState, (typeof SIMULATE_OWN_KEYS)[number]>

const pick = (v: ViewerState): OwnChoices => Object.fromEntries(SIMULATE_OWN_KEYS.map(k => [k, v[k]])) as unknown as OwnChoices

let simulateChoices: OwnChoices | null = null
let otherChoices: OwnChoices | null = null

/** Forget the kept choices (a test, or the shell going away). */
export function resetWorkspaceScope(): void {
  simulateChoices = null
  otherChoices = null
}

function changed(from: WorkspaceId, to: WorkspaceId): void {
  const s = useCamStore.getState()
  if (to === 'simulate' || from === 'simulate') {
    const now = pick(s.viewer)
    let next: OwnChoices | null
    if (to === 'simulate') { otherChoices = now; next = simulateChoices } else { simulateChoices = now; next = otherChoices }
    if (next !== null) {
      const put = next
      useCamStore.setState(st => ({ viewer: { ...st.viewer, ...put } }))
    }
  }
  clearSelectionInView(to !== 'toolpath' && to !== 'simulate')
}

/** Start watching workspace changes; returns the way to stop. The New UI shell installs it once. */
export function installWorkspaceScope(): () => void {
  const idOf = () => { const s = useCamStore.getState(); return workspaceIdFor(s.workspace, s.viewer.mode) }
  let current = idOf()
  return useCamStore.subscribe(() => {
    const next = idOf()
    if (next === current) return
    const from = current
    current = next
    changed(from, next)
  })
}

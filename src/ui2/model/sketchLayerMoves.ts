// Move drawn geometry onto another layer (11-02, owner: "How do I move already drawn geometry into
// a different layer?"). The Layers list ("Move N here"), the Properties card's Layer field and the
// sketch right-click ("Move to layer ›", in workbenchOverlaysPort) all land on the one lib edit,
// moveEntitiesToLayer, through the workbench sketch's one write path: one undo step.
import { sketchSessionStore } from '../../components/model3d/workbench/sketchSessionStore'
import { commitWorkbenchSketchEdit } from '../../components/model3d/workbench/workbenchSketchDocumentPort'
import { moveEntitiesToLayer } from '../../lib/sketch/layers'
import type { Sketch } from '../../lib/sketch/types'

/** The selected sketch items (lines, arcs, circles...) that are not on `layerId` yet. */
export function movableTo(sketch: Sketch, selected: readonly string[], layerId: string): string[] {
  return selected.filter(id => sketch.entities.some(e => e.id === id && (e.layerId ?? sketch.currentLayerId) !== layerId))
}

/** How many sketch items are selected (picked points are not items). */
export function selectedItemCount(sketch: Sketch, selected: readonly string[]): number {
  const ids = new Set(selected)
  return sketch.entities.filter(e => ids.has(e.id)).length
}

/** Move the live selection onto layer `layerId` as one undo step; a refusal is shown, never swallowed. */
export function moveSelectionToLayer(layerId: string): void {
  const { sketch, selectedIds } = sketchSessionStore.getState()
  if (sketch === null) return
  const r = moveEntitiesToLayer(sketch, movableTo(sketch, selectedIds, layerId), layerId)
  if (r.ok) commitWorkbenchSketchEdit(r.sketch)
  else sketchSessionStore.getDeps()?.notice(r.message, 'warning')
}

// P1-91 (the owner 11-22 18:20Z: "select the edges, then click the fillet tool and it automatically
// presumes ... and pre-fills. You could always escape or cancel those selections"): the selection
// made in Design with no tool open (useCanvasClick's idle branch, Shift/Ctrl adds) becomes the first
// picks of the tool opened next. The tool takes it over: the plain selection is cleared, so Escape or
// Cancel on the tool leaves nothing selected. A selection that does not fit says why: the returned
// note is the tool's line on the console strip in place of its usual one.
import { textFor } from '../../../../i18n'
import { liveBodyFeatureIds } from '../../bodyLineage'
import { preselectionFor, type Preselection, type PreselectTool } from '../preselection'
import type { WorkbenchScope30 } from '../scope'
import type { RayLike } from '../../../../viewport3d'

const text = textFor('ui2-model.wo3310')
const TOOL_NAME: Record<PreselectTool, string> = { fillet: 'Fillet', chamfer: 'Chamfer', shell: 'Shell', draft: 'Draft', 'push-pull': 'Push/pull' }

export type PreselectScope = Pick<WorkbenchScope30, 'bridgeSessionRef' | 'bodyHandlesRef' | 'cacheRef' | 'dag' | 'meshesRef' | 'selectedFacePickRef'>

/** What the selection gives `tool`, taking it over (the plain selection is cleared), with the line
 *  that says why when it does not fit (`note`). */
export function takePreselection(w: PreselectScope, tool: PreselectTool): { pre: Preselection; face: ClickedFace | null; note?: string } {
  const selection = w.bridgeSessionRef.current?.selection
  if (selection === undefined || selection.selection.size === 0) return { pre: { kind: 'none' }, face: null }
  // the drawn bodies a dress-up pick can land on (useDressUpPick's candidates before its first pick)
  const bodies = liveBodyFeatureIds(w.dag, (id) => w.bodyHandlesRef.current.has(id) && w.meshesRef.current.get(id)?.mesh.visible === true)
  const pre = preselectionFor(tool, selection.selection, (id) => {
    for (const bodyId of bodies) {
      const cached = w.cacheRef.current.get(bodyId)
      if (cached === undefined) continue
      if (cached.edgeIds.includes(id)) return { kind: 'edge', bodyId }
      if (cached.faceIds.includes(id)) return { kind: 'face', bodyId }
    }
    return null
  })
  if (pre.kind === 'none') return { pre, face: null }
  const face = pre.kind === 'fill' ? clickedFace(w, pre.ids[0]) : null
  w.selectedFacePickRef.current = null
  selection.clearSelection()
  selection.setHover(null)
  const name = TOOL_NAME[tool]
  if (pre.kind === 'ignored') {
    const key = ({ 'wants-edges': 'preselectWantsEdges', 'wants-faces': 'preselectWantsFaces', 'wants-one-face': 'preselectWantsOneFace', 'two-bodies': 'preselectTwoBodies' } as const)[pre.reason]
    return { pre, face, note: String(text(key, { tool: name })) }
  }
  if (pre.dropped > 0) return { pre, face, note: String(text(tool === 'fillet' || tool === 'chamfer' ? 'preselectWantsEdges' : 'preselectWantsFaces', { tool: name })) }
  return { pre, face }
}

export interface ClickedFace { clientX: number; clientY: number; ray: RayLike; point: { x: number; y: number; z: number } }

/** Where the one selected face was clicked (Draft and Push/pull start there), or null. */
function clickedFace(w: Pick<PreselectScope, 'selectedFacePickRef'>, faceId: string): ClickedFace | null {
  const picked = w.selectedFacePickRef.current
  if (picked === null || picked.faceId !== faceId || picked.ray === undefined || picked.point === undefined) return null
  return { clientX: picked.clientX, clientY: picked.clientY, ray: picked.ray, point: picked.point }
}

// P2-41: the Operation card picks an edge chain on a modelled part, as the New Operation window's
// Pick edges does (WO-1939 Engrave, WO-1940 V-carve, WO-1941 Chamfer): each click on an edge of the
// part adds it (a second click takes it off), and Done binds them with the window's closed-chain
// rule. The bound chain is the operation's source; store compute drops the part from the reach
// trim for it (WO-1941), so the chamfer bevels the edge the part holds.
import { useCamStore } from '../../store'
import { markCardPickArmed } from './cardPickArmed'
import type { FacePickViewportHandle } from '../../store'
import { bindModelEdgeChain, pickModelEdge, type ModelEdgeChainPick } from '../../store/slices/cardModelReferences'

interface EdgePick { geoId: string; kind: 'face' | 'edge'; index: number; isModelEdge?: boolean }

interface PickViewport extends FacePickViewportHandle {
  setBrepPickMode?(kind: 'edge' | null, callback?: ((sel: EdgePick, nowSelected: boolean) => void) | null, allowedGeoId?: string | null): void
  setPickedBrepSelections?(sels: unknown[]): void
}

const viewport = (): PickViewport | null => ((window as unknown as Record<string, unknown>).__cncViewport as PickViewport | undefined) ?? null

export interface EdgeChainPickState {
  /** The edges picked so far, by stable id, and the part they are on. */
  readonly geoId: string | null
  readonly edgeIds: readonly string[]
  /** Why the last click (or Done) gave nothing; the pick stays armed. */
  readonly error: string | null
}

export interface EdgeChainPickSession {
  /** Binds the picked edges; the pick ends when they bind. Null when no edge is picked. */
  finish(): ModelEdgeChainPick | null
  stop(): void
}

/** Arms the edge pick, on `solidId` when the card already has a modelled part, else on any.
 *  Returns null when no viewport can pick edges. */
export function startEdgeChainPick(opType: string, solidId: string | null, onState: (state: EdgeChainPickState) => void): EdgeChainPickSession | null {
  const vp = viewport()
  if (!vp?.setBrepPickMode) return null
  vp.setPickedBrepSelections?.([])
  const token = useCamStore.getState().beginFacePickBodySelection(vp)
  const unmark = markCardPickArmed()
  let live = true
  let geoId: string | null = solidId
  let edgeIds: string[] = []
  const stop = () => {
    if (!live) return
    live = false
    unmark()
    viewport()?.setBrepPickMode?.(null)
    useCamStore.getState().endFacePickBodySelection(token, viewport())
  }
  vp.setBrepPickMode('edge', (sel, nowSelected) => {
    if (!live) return
    const picked = pickModelEdge(sel, edgeIds.length > 0 ? geoId : solidId)
    if ('error' in picked) {
      onState({ geoId, edgeIds, error: picked.error })
      return
    }
    geoId = picked.geoId
    edgeIds = nowSelected
      ? (edgeIds.includes(picked.edgeStableId) ? edgeIds : [...edgeIds, picked.edgeStableId])
      : edgeIds.filter(id => id !== picked.edgeStableId)
    onState({ geoId, edgeIds, error: null })
  }, solidId)
  return {
    finish: () => {
      if (!live || geoId === null || edgeIds.length === 0) return null
      const bound = bindModelEdgeChain(opType, geoId, edgeIds)
      if ('error' in bound) {
        onState({ geoId, edgeIds, error: bound.error })
        return bound
      }
      stop()
      useCamStore.getState().retargetFacePickBodySelection(bound.geoId)
      return bound
    },
    stop,
  }
}

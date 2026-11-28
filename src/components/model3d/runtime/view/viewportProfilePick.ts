// P1-86: the view's half of runtime/profileTarget.ts. While a tool waits for a profile (Extrude
// open), the pointer move outlines the sketch region a click there would take, and the click hands
// that same region to the tool: one resolver (resolve below) for both, the way the armed profile
// pick (usePickHandlers resolveProfilePick) and the pick preview census (pickPreview.ts) require.
import { useCallback, useEffect, useRef } from 'react'
import type { WorkbenchScope } from '../scope'
import { pickProfileRegion, profilePickKey, type ProfilePickCandidate } from '../../workbench/profileRegionPicker'
import { profilePickCandidates } from '../workbenchDiagnostics'
import { offerProfileTarget, profileTargetAllowedIds, profileTargetHolds, subscribeProfileTarget } from '../profileTarget'
import { disposeProfileRegionPickOutline, makeProfileRegionPickOutline } from '../pickModes'
import { PROFILE_PICK_HOVER_COLOR, PROFILE_PICK_RENDER_ORDER, PROFILE_PICK_UNPICK_COLOR, PROFILE_PICK_UNPICK_WIDTH_PX } from '../sketchOutlinePaint'

type Outline = NonNullable<ReturnType<typeof makeProfileRegionPickOutline>>

export function useViewportProfilePick(deps: Pick<WorkbenchScope, 'dag' | 'computeUi4Ray' | 'sketchLinesRef' | 'runtimeRef'>) {
  const { dag, computeUi4Ray, sketchLinesRef, runtimeRef } = deps
  const hoverRef = useRef<{ key: string; unpick: boolean; outline: Outline | null } | null>(null)

  const clearHover = useCallback((): void => {
    const current = hoverRef.current
    hoverRef.current = null
    if (current?.outline == null) return
    runtimeRef.current?.removeObject(current.outline)
    disposeProfileRegionPickOutline(current.outline)
    runtimeRef.current?.requestRender()
  }, [runtimeRef])
  useEffect(() => { const off = subscribeProfileTarget(clearHover); return () => { off(); clearHover() } }, [clearHover])

  /** The visible region under the pointer that a waiting tool would take; undefined when no tool waits. */
  const resolve = (x: number, y: number): ProfilePickCandidate | null | undefined => {
    const allowedIds = profileTargetAllowedIds()
    if (allowedIds === null) return undefined
    const ray = computeUi4Ray(x, y)
    if (ray === null) return null
    const candidates = profilePickCandidates(dag, allowedIds)
      .filter((candidate) => sketchLinesRef.current.get(candidate.sketchId)?.visible === true)
    const hit = pickProfileRegion(candidates, ray)
    if (hit === null) return null
    const key = profilePickKey(hit.sketchId, hit.profileSelector)
    return candidates.find((candidate) => candidate.key === key) ?? null
  }

  /** Pointer move: outline the region a click would take. False when no tool waits (the move goes on as before). */
  const hoverViewportProfile = (x: number, y: number): boolean => {
    const hit = resolve(x, y)
    if (hit === undefined) { clearHover(); return false }
    // P2-26: a region the tool already holds is outlined in the plain sketch colour: the click unpicks it
    const unpick = hit !== null && profileTargetHolds({ sketchId: hit.sketchId, profileSelector: hit.profileSelector })
    if ((hoverRef.current?.key ?? null) === (hit?.key ?? null) && (hoverRef.current?.unpick ?? false) === unpick) return true
    clearHover()
    if (hit === null) return true
    const outline = unpick
      ? makeProfileRegionPickOutline(hit.profile, PROFILE_PICK_UNPICK_COLOR, PROFILE_PICK_UNPICK_WIDTH_PX)
      : makeProfileRegionPickOutline(hit.profile, PROFILE_PICK_HOVER_COLOR, 3.5)
    // drawn over the picked outline it covers
    if (outline !== null && unpick) outline.renderOrder = PROFILE_PICK_RENDER_ORDER + 1
    hoverRef.current = { key: hit.key, unpick, outline }
    if (outline !== null) { runtimeRef.current?.addObject(outline); runtimeRef.current?.requestRender() }
    return true
  }

  /** Click: hand the region under the pointer to the waiting tool. False when nothing took it. */
  const offerViewportProfile = (x: number, y: number): boolean => {
    const hit = resolve(x, y)
    if (hit == null) return false
    const taken = offerProfileTarget({ sketchId: hit.sketchId, profileSelector: hit.profileSelector })
    // P2-26: the click turned take into give back (or back): the hover under the still pointer follows
    if (taken) { clearHover(); hoverViewportProfile(x, y) }
    return taken
  }

  return { hoverViewportProfile, offerViewportProfile }
}

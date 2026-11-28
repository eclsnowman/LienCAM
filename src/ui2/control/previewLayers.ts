// WO-3298 fix 2: what the Control preview's layer row does to the preview scene (New UI only).
// Toolpath hides or shows the drawn path; Model draws the project's model bodies where the program
// sees them (program coordinates: world position minus the setup's work origin, the same frame the
// intended stock block uses). Bodies are drawn only for a program posted from this project and
// only while the layer is on; turning it off, or leaving the New UI, puts the scene back.
// (The pose arithmetic is store/previewModelBodies.ts.)
import { useEffect, type MutableRefObject } from 'react'
import type { CNCViewport } from '../../lib/viewport/CNCViewport'
import { useCamStore } from '../../store'
import { previewModelBodies } from '../../store/previewModelBodies'

type Vec3 = { readonly x: number; readonly y: number; readonly z: number }

export interface PreviewLayerScene {
  /** The New UI is on: with it off the preview is today's and nothing here runs. */
  readonly on: boolean
  readonly toolpath: boolean
  /** The Model layer is on AND offered (the program was posted from this project). */
  readonly model: boolean
  readonly workOrigin: Vec3 | null
}

export function usePreviewLayerScene(vpRef: MutableRefObject<CNCViewport | null>, scene: PreviewLayerScene): void {
  const { on, toolpath, model, workOrigin } = scene
  const originKey = workOrigin ? `${workOrigin.x},${workOrigin.y},${workOrigin.z}` : ''
  const project = useCamStore(s => s.project)
  useEffect(() => {
    const vp = vpRef.current
    if (!vp || !on) return
    vp.setToolpathVisible(toolpath)
    return () => vp.setToolpathVisible(true)
  }, [vpRef, on, toolpath])
  useEffect(() => {
    const vp = vpRef.current
    if (!vp || !on || !model) return
    const drawn = previewModelBodies(useCamStore.getState().project, workOrigin)
    // in the frame first: the first body's auto-fit must frame it where it is drawn
    vp.setWorkpieceInProgramFrame(true)
    for (const body of drawn) vp.addModelBody(body.id, body.display, body.name, body.position, body.rotation, body.color)
    // bodies are in program coordinates: they ride in the program frame with the path and the stock
    vp.setWorkpieceVisible(true)
    return () => {
      for (const body of drawn) vp.removeSTL(body.id)
      vp.setWorkpieceVisible(false)
      vp.setWorkpieceInProgramFrame(false)
    }
    // keyed on the project (bodies, placements, active setup and its flip) and the work origin by value
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vpRef, on, model, originKey, project])
}

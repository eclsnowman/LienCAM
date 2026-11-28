// WO-3299: the two Sketch modes follow the sessions they stand for: `sketch.face` (Model) while the
// workbench has a sketch open on a plane or face and its page has published Finish and Cancel,
// `sketch.block` (Sketch) while a CAM block is open for edit. Mounted once at the root of the New UI
// as a registered window.
import { useEffect, useSyncExternalStore } from 'react'
import { useCamStore } from '../../store'
import { sketchSessionStore } from '../../components/model3d/workbench/sketchSessionStore'
import { subscribeSketchSessionCommands } from '../../components/sketch3d-shared/sessionCommands'
import { useWorkspaceRegistry, type Workspace, type WorkspaceRegistry } from '../registry'
import { hostCommands } from './session'
import { BLOCK_MODE, FACE_MODE } from './tools'

/** Enter or leave a mode so it follows the session it stands for. */
function followMode(registry: WorkspaceRegistry, workspace: Workspace, id: string, on: boolean): void {
  if (!registry.modes(workspace).some(m => m.id === id)) return
  const current = registry.activeMode(workspace)?.id
  if (on && current !== id) registry.enterMode(id)
  if (!on && current === id) registry.exitMode(workspace)
}

/** A model sketch gets the Sketch ribbon only once its page has published Finish and Cancel:
 *  every mode's Exit group finishes the session, and until then the workbench rail is the way
 *  out (the ribbon offers none). */
const faceOn = () => sketchSessionStore.getState().active && hostCommands('model') !== undefined
const blockOn = () => {
  const s = useCamStore.getState()
  return s.sketchBlockEditId !== null && s.viewer.mode === 'sketch'
}

/** Mounted once at the root of the New UI: the model-face mode follows the workbench's sketch
 *  session, and the block mode follows CAM block edit. */
export function SketchModeSync() {
  const registry = useWorkspaceRegistry()
  const session = useSyncExternalStore(sketchSessionStore.subscribe, () => sketchSessionStore.getState().active)
  const published = useSyncExternalStore(subscribeSketchSessionCommands, () => hostCommands('model') !== undefined)
  const face = session && published
  const block = useCamStore(s => s.sketchBlockEditId !== null && s.viewer.mode === 'sketch')
  useEffect(() => { followMode(registry, 'model', FACE_MODE, face) }, [registry, face])
  useEffect(() => { followMode(registry, 'sketch', BLOCK_MODE, block) }, [registry, block])
  // a mode leaves only with its session: when Exit removes it while the session is still open, it
  // comes straight back, so the Exit's own Finish runs with the mode in place and the mode goes when
  // the session has ended (or stays, if the session did not end)
  useEffect(() => registry.subscribe(() => {
    if (faceOn()) followMode(registry, 'model', FACE_MODE, true)
    if (blockOn()) followMode(registry, 'sketch', BLOCK_MODE, true)
  }), [registry])
  return null
}

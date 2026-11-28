// M3-B6: Design opens with no sketch made by itself. One part editor (11-02): a drawing tool armed
// while no part is open (from a key or command search) starts New part, the same New part the
// Design home offers: the part opens in the part editor and asks for its sketch plane first. It
// never starts a sketch in the old editor on the bed. The tool is put down, since the plane pick
// comes first. The Sketch registration mounts it with the New UI shell only.
import { useCamStore } from '../../store'
import { sketcherTools, sketcherToolStore } from '../../lib/sketch/sketcher'
import { newPart } from '../model/newPart'

/** Is Design showing with no part and no sketch open (the Design home)? */
function sketchViewWithNothingOpen(): boolean {
  const s = useCamStore.getState()
  return s.workspace === 'cam' && s.viewer.mode === 'sketch' && s.activeSketch === null && s.sketchBlockEditId === null
}

export function startSketchOnArm(): () => void {
  let starting = false
  return sketcherToolStore.subscribe(() => {
    const tool = sketcherToolStore.getState().tool
    if (starting || tool === 'select' || !sketchViewWithNothingOpen()) return
    starting = true
    try {
      sketcherTools.armTool('select')
      newPart()
    } finally {
      starting = false
    }
  })
}

// WO-3299: which sketch session the New UI's one Sketch workspace drives. A CAM sketch (the Sketch
// tab) and a sketch on a model plane or face (the Model workbench) are both sessions of the same
// sketcher package: the same tool engine (`sketcherTools`) and the same overlay port shape
// (`SketcherOverlaysPort`), implemented once per host. The ribbon reads and writes through the
// active host's port, so one button runs the same code in both places.
import { useSyncExternalStore } from 'react'
import { useCamStore } from '../../store'
import { camOverlaysPort } from '../../components/viewport/camOverlaysPort'
import { workbenchOverlaysPort } from '../../components/model3d/workbench/workbenchOverlaysPort'
import type { SolverAvailability } from '../../components/model3d/workbench/solverAvailability'
import { sketchSessionStore } from '../../components/model3d/workbench/sketchSessionStore'
import {
  sketchSessionCommands, sketchSessionCommandsVersion, subscribeSketchSessionCommands,
  type SketchSessionCommands, type SketchSessionHost,
} from '../../components/sketch3d-shared/sessionCommands'
import type { SketcherOverlaysPort } from '../../lib/sketch/sketcher'
import type { Sketch, SolveStatus } from '../../lib/sketch/types'
import type { SketchEntryCandidate } from '../../lib/sketch/entryChooser'
import { design } from '../context-menu/editPart'

export type SketchHost = SketchSessionHost

type CamState = ReturnType<typeof useCamStore.getState>

/** The live session, read from the store states: a CAM sketch while the CAM viewer is in Sketch
 *  mode with a document open; a model sketch while the Model workbench has a session open. */
export function sketchHostOf(cam: CamState, modelSessionActive: boolean): SketchHost | null {
  if (cam.workspace === 'cam' && cam.viewer.mode === 'sketch' && cam.activeSketch !== null) return 'cam'
  if (cam.workspace === 'part' && modelSessionActive) return 'model'
  return null
}

export function activeSketchHost(): SketchHost | null {
  return sketchHostOf(useCamStore.getState(), sketchSessionStore.getState().active)
}

export function useSketchHost(): SketchHost | null {
  const modelActive = useSyncExternalStore(sketchSessionStore.subscribe, () => sketchSessionStore.getState().active)
  return useCamStore(s => sketchHostOf(s, modelActive))
}

export function portFor(host: SketchHost): SketcherOverlaysPort {
  return host === 'cam' ? camOverlaysPort : workbenchOverlaysPort
}

/** What the strip, the cards and the constraint buttons show, from either host. */
export interface SketchView {
  readonly host: SketchHost
  readonly sketch: Sketch | null
  readonly selectedIds: readonly string[]
  /** The current definition verdict (CAM: the live solve, else the stored one). */
  readonly status: SolveStatus | null
  /** A stored Model verdict is unusable until its solver is ready. */
  readonly solverAvailability?: SolverAvailability
  readonly glyphsVisible: boolean
  readonly blockEditId: string | null
}

function useModelSession<T>(read: (s: ReturnType<typeof sketchSessionStore.getState>) => T): T {
  return useSyncExternalStore(sketchSessionStore.subscribe, () => read(sketchSessionStore.getState()))
}

/** The active session's view, or null with no session open. Hooks run for both hosts every time
 *  (same order on every render); only the active host's values are returned. */
export function useSketchView(): SketchView | null {
  const host = useSketchHost()
  const camSketch = useCamStore(s => s.activeSketch)
  const camSelected = useCamStore(s => s.sketchSelectedIds)
  const camLive = useCamStore(s => s.sketchSolveStatus)
  const camGlyphs = useCamStore(s => s.sketchGlyphsVisible)
  const camBlock = useCamStore(s => s.sketchBlockEditId)
  const modelSketch = useModelSession(s => s.sketch)
  const modelAvailability = useModelSession(s => s.solverAvailability)
  const modelSelected = useModelSession(s => s.selectedIds)
  const modelGlyphs = useModelSession(s => s.glyphsVisible)
  const modelBlock = useModelSession(s => s.blockEditId)
  if (host === 'cam') {
    return { host, sketch: camSketch, selectedIds: camSelected, status: camLive ?? camSketch?.solveStatus ?? null, glyphsVisible: camGlyphs, blockEditId: camBlock }
  }
  if (host === 'model') {
    return { host, sketch: modelSketch, selectedIds: modelSelected, status: modelAvailability === 'ready' ? modelSketch?.solveStatus ?? null : null, solverAvailability: modelAvailability, glyphsVisible: modelGlyphs, blockEditId: modelBlock }
  }
  return null
}

/** The same view read once, outside React (a command's availability() and run()). */
export function sketchViewNow(): SketchView | null {
  const cam = useCamStore.getState()
  const model = sketchSessionStore.getState()
  const host = sketchHostOf(cam, model.active)
  if (host === 'cam') {
    return { host, sketch: cam.activeSketch, selectedIds: cam.sketchSelectedIds, status: cam.sketchSolveStatus ?? cam.activeSketch?.solveStatus ?? null, glyphsVisible: cam.sketchGlyphsVisible, blockEditId: cam.sketchBlockEditId }
  }
  if (host === 'model') {
    return { host, sketch: model.sketch, selectedIds: model.selectedIds, status: model.solverAvailability === 'ready' ? model.sketch?.solveStatus ?? null : null, solverAvailability: model.solverAvailability, glyphsVisible: model.glyphsVisible, blockEditId: model.blockEditId }
  }
  return null
}

/** Finish, Cancel and Image for a host: CAM's are its store actions; a model session's are what
 *  the workbench page published (undefined until it does). */
export function hostCommands(host: SketchHost): SketchSessionCommands | undefined {
  if (host === 'cam') {
    return {
      finish: () => useCamStore.getState().finishSketch(),
      cancel: () => useCamStore.getState().cancelActiveSketch(),
    }
  }
  return sketchSessionCommands('model')
}

/** Re-render when a host publishes or withdraws its commands. */
export function useHostCommandsVersion(): number {
  return useSyncExternalStore(subscribeSketchSessionCommands, sketchSessionCommandsVersion)
}

/** The part editor opens its sketches with "Show constraints" OFF: only the selected or hovered
 *  item's constraint badges (and every conflict) are drawn. Flip to true to show them all again.
 *  The old UI's Model workbench shares the session store and keeps its own default (on). */
export const PART_SKETCH_SHOWS_ALL_CONSTRAINTS = false

let partSketchDefaultApplied = false
/** Applied once when the part editor first mounts, so a later "Show constraints" choice sticks. */
export function applyPartSketchConstraintDefault(): void {
  if (partSketchDefaultApplied) return
  partSketchDefaultApplied = true
  sketchSessionStore.glyphsFocus = true
  sketchSessionStore.setGlyphsVisible(PART_SKETCH_SHOWS_ALL_CONSTRAINTS)
}

export function toggleGlyphs(host: SketchHost): void {
  if (host === 'cam') useCamStore.getState().toggleSketchGlyphs()
  else sketchSessionStore.toggleGlyphsVisible()
}

/** New sketch: today's chooser action, a blank document on its own new part. */
export function startNewSketch(): void {
  const s = useCamStore.getState()
  if (s.activeSketch !== null) s.finishSketch()
  useCamStore.getState().startNewSketch()
}

/** Open a sketch from the list. One part editor (11-02): the sketch opens in its part's editor,
 *  exactly as Edit part opens it, never in the old sketch editor on the bed. A sketch open in the
 *  old editor is finished first, the same bake path leaving the Sketch tab takes, so nothing drawn
 *  is lost. */
export function openSketch(row: SketchEntryCandidate): void {
  const s = useCamStore.getState()
  if (s.activeSketch !== null) s.finishSketch()
  design.editPart({ partId: row.geoId, partKind: 'geometry' })
}

// WO-3300 (UI M2 W2-7a): the model-face sketch session's Finish, Cancel and reference image, published
// through the sketch session seam (WO-3299) while the runtime is mounted, so the New UI's Sketch
// ribbon runs the same Finish, Cancel and Image the old rail runs. Publishing draws nothing: with
// the New UI switch off nobody reads it.
import { useEffect, useLayoutEffect, useRef } from 'react'
import { publishSketchSessionCommands } from '../../sketch3d-shared/sessionCommands'
import type { WorkbenchScope } from './scope'

type SessionHandlers = Pick<WorkbenchScope, 'finishPackageSketch' | 'cancelPackageSketch' | 'insertReferenceImage'>

export function usePublishSketchSession(w: SessionHandlers): void {
  // the handlers change with every render; the published commands read the sketchSessionHandlersRef ones
  const sketchSessionHandlersRef = useRef(w)
  useLayoutEffect(() => { sketchSessionHandlersRef.current = w })
  useEffect(() => publishSketchSessionCommands('model', {
    finish: () => { void sketchSessionHandlersRef.current.finishPackageSketch() },
    cancel: () => { void sketchSessionHandlersRef.current.cancelPackageSketch() },
    insertReferenceImage: (file: File) => sketchSessionHandlersRef.current.insertReferenceImage(file),
  }), [])
}

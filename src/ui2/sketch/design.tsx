// M3-B6: while the New UI shows, a drawing tool armed with no sketch open starts one. (The 2D
// sketch rows and the Design-to-CAM sketch return went with the one part editor, #286: a part's
// sketches are its own steps, opened in the part editor.)
import { useEffect } from 'react'
import { startSketchOnArm } from './armStarts'

/** M3-B6: while the New UI shows, a drawing tool armed with no sketch open starts one. */
export function SketchOnArm() {
  useEffect(() => startSketchOnArm(), [])
  return null
}

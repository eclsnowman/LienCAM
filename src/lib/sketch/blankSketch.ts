import type { Sketch } from './types'
import { makeSketchLayer } from './layers'

// Blank sketch document for a fresh sketch-mode entry.
//
// Entering sketch mode with no document used to leave activeSketch null,
// which made EVERY tool click a silent no-op (the user could not draw a
// single line). A fresh entry always gets a blank document so tools always
// have a target.
//
// The owning Layer2D is REAL from the moment sketching starts (Stage 5):
// the store creates a "Sketch N" layer in the sketches container and passes
// its id here, so the layer shows in the GEOMETRY panel immediately and the
// bake on finish/exit has a concrete destination.
//
// WO-3357: a sketch holds many layers. The blank document starts with ONE
// layer whose id is `layerId` (the 2D layer it bakes to) and makes it current.
export function createBlankSketch(
  layerId: string,
  newId: () => string = () => crypto.randomUUID(),
  layerName = 'Layer 1',
): Sketch {
  return {
    id: `sketch-${newId()}`,
    layers: [makeSketchLayer(layerId, layerName)],
    currentLayerId: layerId,
    entities: [],
    constraints: [],
    dimensions: [],
    // Definition state is UNKNOWN until a real solve produces a verdict.
    // Seeding a blank document with dof 0 made solver absence look like a
    // successful "Fully defined" result (WO-201).
    solveStatus: null,
  }
}

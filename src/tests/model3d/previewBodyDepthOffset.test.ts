import { describe, expect, it } from 'vitest'
import { MODELED_BODY_VISUAL_POLICY, createModeledBodyMaterial } from '../../lib/viewport/lighting/bodyVisualStyle'
import {
  EXTRUDE_PREVIEW_BODY_ID, REVOLVE_PREVIEW_BODY_ID, HOLE_PREVIEW_BODY_ID,
  PREVIEW_BODY_DEPTH_OFFSET, stylePreviewBodyMaterial,
} from '../../components/model3d/runtime/previewTypes'

// Audit A3: a new-body Extrude preview from the profile that made an existing
// body lies on that body. Both used the same 1.5/1.5 depth offset, so their
// surfaces fought and showed stripes. A preview now sits nearer than every body.
describe('preview body depth offset (A3)', () => {
  it('pulls the Extrude, Revolve and Hole previews in front of a live body', () => {
    for (const id of [EXTRUDE_PREVIEW_BODY_ID, REVOLVE_PREVIEW_BODY_ID, HOLE_PREVIEW_BODY_ID]) {
      const material = createModeledBodyMaterial({ vertexColors: true })
      stylePreviewBodyMaterial(id, material)
      expect(material.polygonOffset).toBe(true)
      expect(material.polygonOffsetFactor).toBeLessThan(MODELED_BODY_VISUAL_POLICY.material.polygonOffsetFactor)
      expect(material.polygonOffsetUnits).toBeLessThan(MODELED_BODY_VISUAL_POLICY.material.polygonOffsetUnits)
    }
  })

  it('keeps the preview behind its own edges (offset stays positive)', () => {
    expect(PREVIEW_BODY_DEPTH_OFFSET.factor).toBeGreaterThan(0)
    expect(PREVIEW_BODY_DEPTH_OFFSET.units).toBeGreaterThan(0)
  })

  it('leaves a real part body on the shared policy', () => {
    const material = createModeledBodyMaterial({ vertexColors: true })
    stylePreviewBodyMaterial('extrude-1', material)
    expect(material.polygonOffsetFactor).toBe(MODELED_BODY_VISUAL_POLICY.material.polygonOffsetFactor)
    expect(material.polygonOffsetUnits).toBe(MODELED_BODY_VISUAL_POLICY.material.polygonOffsetUnits)
  })
})

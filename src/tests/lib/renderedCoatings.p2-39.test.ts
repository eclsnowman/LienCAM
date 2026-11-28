import { expect, it } from 'vitest'
import * as THREE from 'three'
import { createRenderedMaterial, DEFAULT_RENDERED_SURFACE, renderedSurfaceScalars, type RenderedFinish } from '../../lib/viewport/renderedMaterials'
import { createTraceMaterial, disposeTraceMaterial } from '../../lib/viewport/renderedTraceFinish'

it('uses the same colour-independent coating response in raster and trace, including powder coat', () => {
  const rendered = createRenderedMaterial(new THREE.MeshStandardMaterial())
  const responses = []
  for (const finish of ['smooth', 'anodized', 'painted', 'powderCoat'] as RenderedFinish[]) {
    const surface = { ...DEFAULT_RENDERED_SURFACE, finish, color: '#cc1428' }
    const scalars = renderedSurfaceScalars(surface)
    rendered.update(surface)
    const raster = rendered.material as THREE.MeshPhysicalMaterial
    const trace = createTraceMaterial(surface)
    expect(raster.color.getHex()).toBe(0xcc1428)
    expect(trace.color.equals(raster.color)).toBe(true)
    expect(trace.metalness).toBe(raster.metalness)
    expect(trace.roughness).toBe(raster.roughness)
    expect(trace.clearcoat).toBe(scalars.clearcoat)
    expect(raster.clearcoat ?? 0).toBe(scalars.clearcoat)
    if (scalars.clearcoat) expect(trace.clearcoatRoughness).toBe(raster.clearcoatRoughness)
    responses.push([trace.metalness, trace.roughness, trace.clearcoat, trace.clearcoatRoughness].join('|'))
    disposeTraceMaterial(trace)
  }
  expect(new Set(responses).size).toBe(4)
  for (const material of rendered.materials) material.dispose()
})

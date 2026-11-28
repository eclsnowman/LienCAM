import { expect, it } from 'vitest'
import * as THREE from 'three'
import { AppearanceStore } from '../../components/model3d/appearance/appearanceStore'
import { applyFaceAppearance } from '../../components/model3d/appearance/applyAppearance'
import type { CachedBody, SelectionState } from '../../viewport3d'
import { createRenderedMaterial, DEFAULT_RENDERED_SURFACE, RENDERED_METALS } from '../../lib/viewport/renderedMaterials'
import { createTraceMesh, disposeTraceMaterial } from '../../lib/viewport/renderedTraceFinish'
import { partRenderedSurface } from '../../lib/viewport/partAppearance'

it('keeps body paint, face paint and material fallback through Rendered and the trace bake', () => {
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([0,0,0, 1,0,0, 0,1,0, 2,0,0, 3,0,0, 2,1,0], 3))
  geometry.setIndex([0,1,2,3,4,5])
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(18), 3))
  const cached = { geometry, triFace: [0,1], faceIds: ['face-a', 'face-b'] } as unknown as CachedBody
  const resting = { highlightFor: () => 'none' } as unknown as SelectionState
  const appearance = new AppearanceStore()
  appearance.setBodyColor('plate', [0.8, 0.02, 0.02])
  appearance.setFaceColor('face-b', [0.02, 0.18, 0.9])
  const source = new THREE.MeshStandardMaterial({ vertexColors: true })
  const body = new THREE.Mesh(geometry, source)
  const rendered = createRenderedMaterial(source)
  rendered.update(DEFAULT_RENDERED_SURFACE)
  const shader = { uniforms: {}, vertexShader: '#include <common>\n#include <begin_vertex>', fragmentShader: '#include <common>\n#include <color_fragment>' }
  rendered.material.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer)
  for (const paintedBody of [true, false]) {
    if (!paintedBody) appearance.clearBodyColor('plate')
    applyFaceAppearance(cached, 'plate', resting, appearance)
    const trace = createTraceMesh(body, DEFAULT_RENDERED_SURFACE)
    const colors = trace.geometry.getAttribute('color')
    expect(colors, 'trace must carry the painted face and body colours').toBeDefined()
    const expectedBody = new THREE.Color(paintedBody ? '#cc0505' : RENDERED_METALS.aluminium.color)
    const expectedFace = new THREE.Color().setRGB(0.02, 0.18, 0.9, THREE.SRGBColorSpace)
    expect(colors.getX(0)).toBeCloseTo(expectedBody.r, 3)
    expect(colors.getY(3)).toBeCloseTo(expectedFace.g, 5)
    expect(colors.getZ(3)).toBeCloseTo(expectedFace.b, 5)
    expect(trace.material.vertexColors).toBe(true)
    expect(trace.material.color.getHex()).toBe(0xffffff)
    const paint = geometry.getAttribute('appearanceColor') as THREE.BufferAttribute
    const version = paint.version
    applyFaceAppearance(cached, 'plate', resting, appearance)
    expect(paint.version, 'a resting repaint must preserve a converged trace').toBe(version)
    trace.geometry.dispose(); disposeTraceMaterial(trace.material)
  }
  expect(shader.vertexShader).toContain('appearanceColor')
  expect(shader.fragmentShader).toContain('mix(diffuseColor.rgb, vAppearanceColor.yzw, vAppearanceColor.x)')
  for (const material of rendered.materials) material.dispose()
  geometry.dispose(); source.dispose()
  // Setup gets the per-body paint mirrored onto its geometry row, while the
  // Design part owns the material/finish shared by all its bodies.
  const project = {
    geometry: [{ id: 'body-row', format: 'model', partItemId: 'part', color: '#cc1428' }],
    modelItems: [{ id: 'part', material: 'brass' }], setups: [],
  } as unknown as Parameters<typeof partRenderedSurface>[0]
  expect(partRenderedSurface(project, 'body-row')).toMatchObject({ metal: 'brass', color: '#cc1428' })
})

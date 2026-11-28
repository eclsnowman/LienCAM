import { expect, it } from 'vitest'
import * as THREE from 'three'
import { createRenderedGeometry, disposeRenderedGeometry } from '../../lib/viewport/renderedGeometry'
import { RenderedDisplay } from '../../lib/viewport/renderedDisplay'
import { createTraceMesh, disposeTraceMaterial } from '../../lib/viewport/renderedTraceFinish'
import { createBodyEdgeOverlay } from '../../viewport3d/bodyPresentation'
import { DEFAULT_RENDERED_SURFACE } from '../../lib/viewport/renderedMaterials'
import { createRenderedStudio } from '../../lib/viewport/renderedStudio'
import { buildTraceLighting, applyTraceLighting } from '../../lib/viewport/renderedTraceLighting'

it('rounds faceted display normals in both renderers without rounding a rim or changing paint and picks', () => {
  const source = new THREE.CylinderGeometry(5, 5, 3, 32).toNonIndexed()
  source.computeVertexNormals() // the STL's per-facet normals
  const original = source.getAttribute('normal').array.slice()
  const paint = new THREE.Float32BufferAttribute(new Float32Array(source.getAttribute('position').count * 4).fill(0.2), 4)
  source.setAttribute('appearanceColor', paint)
  const display = createRenderedGeometry(source)
  const p = source.getAttribute('position'), n = display.getAttribute('normal')
  for (let i = 0; i < p.count; i++) {
    if (Math.abs(original[i * 3 + 1]) < 0.5) {
      // A circular wall normal points radially, including at facet seams.
      expect(new THREE.Vector3(n.getX(i), n.getY(i), n.getZ(i)).dot(
        new THREE.Vector3(p.getX(i), 0, p.getZ(i)).normalize())).toBeGreaterThan(0.999)
    } else expect(Math.abs(n.getY(i))).toBe(1) // the cap stays planar
  }
  expect(display.getAttribute('position')).toBe(p)
  expect(display.getAttribute('appearanceColor')).toBe(paint)
  expect(source.getAttribute('normal').array).toEqual(original)
  const body = new THREE.Mesh(display, new THREE.MeshStandardMaterial())
  const trace = createTraceMesh(body, { ...DEFAULT_RENDERED_SURFACE, finish: 'smooth' })
  expect(trace.geometry.getAttribute('normal').array).toEqual(n.array)
  expect(trace.geometry.getAttribute('color').getX(0)).toBeCloseTo(0.2 * 0.2 + new THREE.Color(0xb9bdc4).r * 0.8)
  trace.geometry.dispose(); disposeTraceMaterial(trace.material)
  body.material.dispose(); disposeRenderedGeometry(display); source.dispose()
})

it('hides resting body edges during all Rendered passes and restores them even after a draw fails', () => {
  const scene = new THREE.Scene()
  const resting = createBodyEdgeOverlay(new THREE.BufferGeometry(), { color: 0xffffff, fat: false })
  const picked = createBodyEdgeOverlay(new THREE.BufferGeometry(), { color: 0xff8800, fat: false, userData: { isInteractionOverlay: true } })
  const hidden = resting.clone(); hidden.visible = false
  const grid = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial())
  scene.add(resting, picked, hidden, grid)
  const display = Object.assign(Object.create(RenderedDisplay.prototype), { active: true, scene, entries: new Map() }) as {
    active: boolean; withMaterials<T>(draw: () => T): T
  }
  expect(() => display.withMaterials(() => {
    expect(resting.visible, 'resting STL topology must not cover rendered surfaces').toBe(false)
    expect(picked.visible && grid.visible).toBe(true)
    throw new Error('draw failed')
  })).toThrow('draw failed')
  expect(resting.visible).toBe(true); expect(hidden.visible).toBe(false)
  display.active = false
  display.withMaterials(() => expect(resting.visible).toBe(true))
})

it('carries the fitted finite softboxes into the trace instead of replacing them with distant flat light', () => {
  const studio = createRenderedStudio(), scene = new THREE.Scene()
  scene.add(studio.group)
  const body = new THREE.Mesh(new THREE.BoxGeometry(70, 70, 4), new THREE.MeshStandardMaterial())
  body.position.set(135, 235, 7); body.updateMatrixWorld(true)
  // Design deliberately has no shadow-casting directional light. The finite
  // studio must still be fitted through the actual display entry point.
  const display = Object.assign(Object.create(RenderedDisplay.prototype), {
    active: true, studio, entries: new Map([[body, { rendered: { material: body.material } }]]),
    receiver: new THREE.Mesh(), shadowDirty: true,
  }) as { fitShadow(): void }
  display.fitShadow()
  expect((studio.group.children[0] as THREE.RectAreaLight).width).toBeCloseTo(77)
  studio.group.visible = true
  const lighting = buildTraceLighting({ data: new Float32Array(8 * 4 * 4), width: 8, height: 4 }, scene, 0.5, 0)
  const trace = new THREE.Scene(), undo = applyTraceLighting(trace, lighting)
  expect(lighting.lights).toHaveLength(2)
  for (let i = 0; i < 2; i++) {
    const light = lighting.lights[i] as THREE.RectAreaLight
    const source = studio.group.children[i] as THREE.RectAreaLight
    expect(light).toBeInstanceOf(THREE.RectAreaLight)
    expect(light.position.equals(source.position)).toBe(true)
    expect(light.quaternion.angleTo(source.quaternion)).toBeLessThan(1e-6)
    expect([light.width, light.height, light.intensity]).toEqual([source.width, source.height, source.intensity])
    expect(trace.children).toContain(light)
  }
  undo(); expect(trace.children).toHaveLength(0)
  lighting.dispose(); studio.dispose()
  body.geometry.dispose(); body.material.dispose()
})

it('detaches borrowed GPU buffers before disposal while preserving the source and freeing only owned normals', () => {
  const source = new THREE.BoxGeometry(2, 2, 2)
  const position = source.getAttribute('position'), normal = source.getAttribute('normal'), index = source.index
  for (const name of ['color', 'appearanceColor', 'geo23Ao']) source.setAttribute(name, position.clone())
  const attributes = { ...source.attributes }
  const display = createRenderedGeometry(source), ownedNormal = display.getAttribute('normal')
  const borrowed = createRenderedGeometry(display) // tracing an already smoothed display borrows its normal too
  let borrowedDisposed = false, displayDisposed = false
  borrowed.addEventListener('dispose', () => {
    borrowedDisposed = true
    expect(borrowed.attributes).toEqual({})
    expect(borrowed.index).toBeNull()
  })
  disposeRenderedGeometry(borrowed)
  expect(borrowedDisposed).toBe(true)
  expect(display.getAttribute('normal')).toBe(ownedNormal)
  display.addEventListener('dispose', () => {
    displayDisposed = true
    expect(display.attributes).toEqual({ normal: ownedNormal })
    expect(display.index).toBeNull()
  })
  disposeRenderedGeometry(display)
  expect(displayDisposed).toBe(true)
  expect(ownedNormal).not.toBe(normal)
  expect(Object.keys(source.attributes)).toEqual(Object.keys(attributes))
  for (const [name, attribute] of Object.entries(attributes)) expect(source.getAttribute(name)).toBe(attribute)
  expect(source.index).toBe(index)
  source.dispose()
})

import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { buildStlModelBodyModel, createStlModelBodyPresentation } from '../../components/model3d/workbench/stlModelBody'
import { planStlFeatureEdits } from '../../components/model3d/workbench/stlFeatureEdits'
import { createMeshEditRecord, resolveEditedStlMesh } from '../../mesh/edit'
import * as blends from '../../mesh/recognition/edgeBlends'
import * as round from '../../mesh/recognition/recognize'
import { inspectCone } from '../../mesh/recognition/surfaces'
import * as topology from '../../mesh/recognition/topology'

it('moves the Full Suite bottom via cached face preparation without rediscovering unrelated features and replays the same solid', () => {
  const project = JSON.parse(readFileSync('Example Projects/Full Suite.camproject', 'utf8'))
  const plate = project.geometry.find((g: { name: string }) => g.name === 'Plate')
  const bytes = Buffer.from(project.binaries[plate.id].stl, 'base64')
  const args = { geoId: plate.id, name: plate.name, bytes, meshEdits: undefined }
  const body = buildStlModelBodyModel(args)
  const bottom = body.features.find((f) => f.target.family === 'flat' && f.target.face.plane.normal[2] < -.999)
  if (!bottom || bottom.target.family !== 'flat') throw new Error('Full Suite Plate has no bottom face')
  expect(bottom.target.face.areaMm2).toBeCloseTo(3437.1, 0)
  const edgeSpy = vi.spyOn(blends, 'recognizeEdgeBlends')
  const roundSpy = vi.spyOn(round, 'recognizeMeshFeatures')
  const weldSpy = vi.spyOn(topology, 'weldMesh')
  try {
    // First drag sample prepares and caches the face without whole-body
    // recognition; the subsequent drag sample reuses that cached preparation.
    const warm = planStlFeatureEdits(body, [{ tool: 'push-pull', feature: bottom, distanceMm: 1.5 }])
    expect(warm.ok).toBe(true)
    expect(weldSpy).toHaveBeenCalledTimes(1)
    weldSpy.mockClear()

    const plan = planStlFeatureEdits(body, [{ tool: 'push-pull', feature: bottom, distanceMm: 2 }])
    expect(plan.ok).toBe(true)
    // The former multi-second recognition passes were on every drag frame,
    // even though the bottom meets only walls parallel to its move.
    expect(edgeSpy).not.toHaveBeenCalled()
    expect(roundSpy).not.toHaveBeenCalled()
    expect(weldSpy).not.toHaveBeenCalled()
    if (!plan.ok) throw new Error(plan.reason)
    expect(plan.edits[0].edit.parameters).toEqual({ distanceMm: 2 })
    const record = createMeshEditRecord(body.mesh, { ...plan.edits[0].edit, sourceFacetIds: body.sourceFacetIds })
    const committed = resolveEditedStlMesh(bytes, [record])
    expect(committed.stopped).toBeUndefined()
    expect(committed.mesh).toEqual(plan.mesh)
    expect(committed.sourceFacetIds).toEqual(plan.sourceFacetIds)
    const moved = topology.weldMesh(committed.mesh)
    expect(Math.min(...moved.positions.filter((_, i) => i % 3 === 2))).toBe(-2)
    expect(Math.max(...moved.positions.filter((_, i) => i % 3 === 2))).toBe(4)
    expect(moved.edges.every((e) => e.facets.length === 2)).toBe(true)
    // Include the selectable-body rebuild, whose old cone inspection spent
    // thousands of residual evaluations per facet after the journal write.
    const reopened = buildStlModelBodyModel({ ...args, meshEdits: [record] })
    expect(reopened.mesh).toEqual(plan.mesh)
    expect(reopened.features.map((f) => f.kind)).toEqual(body.features.map((f) => f.kind))
    // The packed preview normal builder must preserve the existing rendered
    // normals exactly, including smoothing around all five bores.
    const shown = createStlModelBodyPresentation(reopened)
    const reference = new THREE.BufferGeometry()
    reference.setAttribute('position', new THREE.BufferAttribute(reopened.positions, 3))
    toCreasedNormals(reference, THREE.MathUtils.degToRad(30))
    try { expect(shown.mesh.geometry.getAttribute('normal').array).toEqual(reference.getAttribute('normal').array) }
    finally { shown.dispose(); reference.dispose() }
    // The direct whole-facet cone minimum must retain an interior axis hit:
    // a vertex-only shortcut would miss this 1/sqrt(2) chord deviation.
    const triangle = topology.weldMesh({ positions: new Float32Array([-1, -1, 0, 1, -1, 0, 0, 1, 0]), indices: new Uint32Array([0, 1, 2]) })
    expect(inspectCone(triangle, [0], { origin: [0, 0, 0], axis: [0, 0, 1], referenceStationMm: 0,
      radiusMm: 1, radialSlope: 1, materialSide: 'outward' }, .25).maxDeviationMm).toBeCloseTo(1 / Math.sqrt(2), 10)
    // Preparation survives drag samples, but not an in-place source change.
    const z = body.mesh.indices[bottom.facets[0] * 3] * 3 + 2
    const beforeZ = body.mesh.positions[z]
    try {
      body.mesh.positions[z] += 1
      expect(planStlFeatureEdits(body, [{ tool: 'push-pull', feature: bottom, distanceMm: 2 }]).ok).toBe(false)
    } finally { body.mesh.positions[z] = beforeZ }
  } finally {
    edgeSpy.mockRestore()
    roundSpy.mockRestore()
    weldSpy.mockRestore()
  }
// P4-98: safety/geometry assertions above own acceptance; this only bounds a hang.
}, 60_000)

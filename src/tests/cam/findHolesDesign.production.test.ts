// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { createElement } from 'react'
import { createLocalGeomService } from '../../geom'
import { useCamStore } from '../../store'
import { OperationCreateCard, requestOperationCreate, cancelOperationCreate, useOperationCreateTarget } from '../../ui2/operation-card'
import * as importedModel from '../../lib/cam/geometry/occt/model/modelClient'
import type { ImportedGeometry, Setup } from '../../types'
import { extractSketchProfile } from '../../components/model3d/workbench/sketchProfile'
import { resolveProfileSelector } from '../../components/model3d/workbench/regionSelector'
import { buildExtrudeRequest } from '../../components/model3d/workbench/extrudeParams'
import type { Sketch, SketchEntity } from '../../lib/sketch/sketcher'
import { linkPartToSetup } from '../../store/slices/setup'
import { shown } from '../support/oneOpenSection'

it('Find holes reads a Design block with a 20 mm through hole and a 6 mm blind hole', async () => {
  const client = createLocalGeomService()
  await client.init()
  try {
    const corners = [[0, 0], [100, 0], [100, 60], [0, 60]]
    const entities: SketchEntity[] = corners.map(([x, y], i) => ({ id: `e${i}`, kind: 'line', construction: false,
      start: { x, y }, end: { x: corners[(i + 1) % 4][0], y: corners[(i + 1) % 4][1] } }))
    entities.push({ id: 'circle', kind: 'circle', construction: false, center: { x: 20, y: 30 }, radius: 10 })
    const sketch: Sketch = { id: 'S1', entities, layers: [], currentLayerId: 'L1', constraints: [], dimensions: [], solveStatus: null }
    const profile = await extractSketchProfile(sketch, { origin: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 0, z: 1 }, xDir: { x: 1, y: 0, z: 0 } }, 'S1')
    if (!profile.ok) throw new Error(profile.refusal.message)
    const selected = resolveProfileSelector(profile.regions, { kind: 'whole-sketch' })
    if (!selected.ok) throw new Error(selected.message)
    const build = buildExtrudeRequest({ featureId: 'F1', payload: { direction: 'up', boolMode: 'newBody' },
      profiles: selected.profiles, distance: 15, lookupTarget: () => undefined, modelItemId: 'legacy' })
    if (!build.ok) throw new Error(build.reason)
    const through = await client.makeExtrude(build.req)
    expect(through.ok).toBe(true)
    const snapshots = await client.snapshotsFor(through.body!)
    const top = Object.entries(snapshots).find(([, f]) => f.type === 'plane' && f.normal![2] > 0.99 && Math.abs(f.centroid[2] - 15) < 1e-6)![0]
    const blind = await client.makeHole({ featureId: 'blind', body: through.body!, face: top,
      points: [{ x: 60, y: 30, z: 15 }], style: { kind: 'simple', diameter: 6 }, depth: { kind: 'blind', distance: 5 } })
    expect(blind.ok).toBe(true)
    useCamStore.getState().newProject()
    const modelItemId = useCamStore.getState().addModelItem()
    ;(window as unknown as Record<string, unknown>).__solidsWorkbenchHooks = {
      modelItemId, getBodyHandle: (id: string) => id === 'blind' ? blind.body! : undefined, client,
    }
    useCamStore.getState().syncModelBodies({ modelItemId, live: [{ bodyId: 'blind', name: 'Part 1' }],
      derived: [{ bodyId: 'blind', version: 1, stableIds: Object.keys(await client.snapshotsFor(blind.body!)),
        display: { positions: [], normals: [], indices: [], edgePositions: [], edgeOffsets: [], bbox: { min: [0, 0, 0], max: [100, 60, 15] } } }] })
    const geo = useCamStore.getState().project.geometry.find(g => g.modelBody?.ref.bodyId === 'blind')!
    // The journey imports a freeform STEP after modelling, then links Part 1.
    // Its empty scan is a control: Find holes must never silently choose it ahead of Part 1.
    const imported = { ...geo, id: 'imported', name: 'Freeform', type: 'brep', format: 'step', modelBody: undefined } as ImportedGeometry
    const importedScan = vi.spyOn(importedModel, 'deriveHoles').mockResolvedValue([])
    useCamStore.setState(s => ({ project: { ...s.project, geometry: [...s.project.geometry, imported],
      activeSetupId: 'setup', setups: [{ id: 'setup', name: 'Setup A', operations: [], notes: '',
        stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
        wcs: { id: 'wcs', label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 15 },
          xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 } },
      } as Setup] } }))
    expect(linkPartToSetup('setup', { partId: modelItemId, partKind: 'model-item' })).not.toBeNull()
    act(() => requestOperationCreate('drill'))
    render(createElement(OperationCreateCard))
    const findHoles = shown('operation-card-find-holes')
    await act(async () => { fireEvent.click(findHoles) })
    await waitFor(() => expect(useOperationCreateTarget.getState()?.draft.params).toMatchObject({ geometryId: geo.id }))
    expect(importedScan).not.toHaveBeenCalled()
    const landed = useCamStore.getState().project.geometry.find(g => g.id === geo.id)!
    expect(landed.layers2d!.flatMap(l => l.holes ?? []).map(h => ({ diameter: h.diameter, topZ: h.topZ, bottomZ: h.bottomZ, through: h.through }))
      .sort((a, b) => a.diameter - b.diameter)).toEqual([
      { diameter: 6, topZ: 15, bottomZ: 10, through: false },
      { diameter: 20, topZ: 15, bottomZ: 0, through: true },
    ])
  } finally {
    cleanup()
    cancelOperationCreate()
    vi.restoreAllMocks()
    delete (window as unknown as Record<string, unknown>).__solidsWorkbenchHooks
    await client.terminate()
  }
}, 60_000)

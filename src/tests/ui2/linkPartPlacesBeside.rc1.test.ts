// @vitest-environment jsdom
// rc1 (G5 step 5 retake on b08193cd62): Setup > Link part put a Design part on the bed exactly where
// it was drawn, on top of a part the setup already held. The journey's Contour on the Design part was
// then refused for cutting into that other part. Link part lands a part beside the setup's parts, as
// every other "add a part to a setup" route does (addPartsToSetup).
import { describe, expect, it } from 'vitest'
import type { CommandContext } from '../../commands/types'
import type { ImportedGeometry, Setup } from '../../types'

const { useCamStore } = await import('../../store')
const { workspaceRegistry } = await import('../../ui2/registry/default')
const { geometryWorldBounds } = await import('../../store/dispatchGeo')
const { linkPartToSetup } = await import('../../store/slices/setup')

const state = () => useCamStore.getState()
const pose = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }

/** A 40 x 20 flat part file at the origin. */
function part(id: string): ImportedGeometry {
  return {
    id, name: id, filename: `${id}.dxf`, type: 'curves_2d', format: 'dxf', loaded: true, ...pose,
    layers2d: [{ id: 'L', name: 'Layer', visible: true }],
    loops: [{ id: `${id}-o`, layerId: 'L', closed: true, type: 'contour', area: 800,
      points: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 20 }, { x: 0, y: 20 }] }],
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 40, y: 20, z: 0 }, size: { x: 40, y: 20, z: 0 }, center: { x: 20, y: 10, z: 0 } },
  } as unknown as ImportedGeometry
}

describe('Setup > Link part', () => {
  it('lands the part beside the parts the setup already holds, not on top of one', async () => {
    const setup = {
      id: 'setup-a', name: 'Setup A', notes: '', operations: [], partLinks: [],
      stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
      wcs: { id: 'wcs-a', label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 0 },
        xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 } },
    } as unknown as Setup
    useCamStore.setState(s => ({ project: { ...s.project, geometry: [part('held'), part('drawn')], setups: [setup], activeSetupId: setup.id } }))
    linkPartToSetup(setup.id, { partId: 'held', partKind: 'geometry' })

    const result = await workspaceRegistry.commandRegistry.run('setup.linkPart',
      { workspace: 'setup', setupId: setup.id, partId: 'drawn' } as unknown as CommandContext)
    expect(result.ran).toBe(true)

    const box = (id: string) => geometryWorldBounds(state().project.geometry.find(g => g.id === id)!, [])!
    const held = box('held'), drawn = box('drawn')
    const overlap = drawn.min.x < held.max.x && held.min.x < drawn.max.x && drawn.min.y < held.max.y && held.min.y < drawn.max.y
    expect(overlap, `drawn part at x ${drawn.min.x}..${drawn.max.x}, held part at x ${held.min.x}..${held.max.x}`).toBe(false)
  })
})

// @vitest-environment jsdom
//
// M3-B2 round 8 (new-user audit round 2, A6 and item 3): an open operation no longer paints the
// part it cuts solid orange over its own toolpath. The part gets the light highlight (the outline,
// no fill) and turns see-through, so the operation's toolpath reads on top of it; every other part
// and stock box stays dimmed, and closing the card gives everything back.
import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { CNCViewport } from '../../lib/viewport/CNCViewport'

type Focus = { partIds: string[]; stockIds: string[] } | null
type Probe = { setOperationFocus(f: Focus): void; partInteractionVariant(id: string): string | null }

function scene() {
  const vp = Object.create(CNCViewport.prototype) as InstanceType<typeof CNCViewport>
  const body = () => {
    const group = new THREE.Group()
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(10, 10, 10), new THREE.MeshStandardMaterial())
    mesh.userData.isBodyPresentationMesh = true
    group.add(mesh)
    return { group, material: mesh.material }
  }
  const tray = body(), other = body(), stock = body()
  Object.assign(vp, {
    partGroups: new Map([['tray', tray.group], ['other', other.group]]), partMaterials: new Map(),
    geometry2dGroups: new Map(), fixedStockBoxes: new Map([['auto-1', stock.group]]),
    partPickSelectedIds: new Set(), projectedLoopGroups: new Map(), partPickGlowGroups: new Map(),
  })
  vi.spyOn(vp as unknown as { paintPartHighlight(id: string, on: boolean): void }, 'paintPartHighlight').mockImplementation(() => undefined)
  return { vp: vp as unknown as Probe, tray, other }
}

describe('M3-B2 r8 an open operation shows its toolpath over its part', () => {
  it('the part it cuts gets the light highlight, not the solid selected fill', () => {
    const { vp } = scene()
    vp.setOperationFocus({ partIds: ['tray'], stockIds: ['auto-1'] })
    expect(vp.partInteractionVariant('tray')).toBe('hovered')
  })

  it('the part it cuts turns see-through so the toolpath reads on top; the rest stays dimmed; closing gives it all back', () => {
    const { vp, tray, other } = scene()
    vp.setOperationFocus({ partIds: ['tray'], stockIds: ['auto-1'] })
    expect(tray.material.transparent).toBe(true)
    expect(tray.material.opacity).toBeGreaterThan(0.4)
    expect(tray.material.opacity).toBeLessThan(0.7)
    expect(tray.material.depthWrite, 'the toolpath behind its faces is not hidden').toBe(false)
    expect(other.material.opacity).toBeLessThan(0.2)
    vp.setOperationFocus(null)
    expect([tray.material.opacity, tray.material.transparent, tray.material.depthWrite]).toEqual([1, false, true])
    expect(vp.partInteractionVariant('tray')).toBeNull()
  })
})

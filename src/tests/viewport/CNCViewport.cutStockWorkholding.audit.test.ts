// Simulate audit (restore lane): Cut stock mode hides the parts for the carved stock, and the vise
// used to go with them (workholding parts live in workpieceGroup). It now stays under the Fixtures
// toggle; Fixtures off still hides it, and leaving Cut stock gives the parts back.
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { CNCViewport } from '../../lib/viewport/CNCViewport'

interface Harness {
  setWorkpieceVisible: CNCViewport['setWorkpieceVisible']
  setFixturesVisible: CNCViewport['setFixturesVisible']
  workpieceGroup: THREE.Group
  partGroups: Map<string, THREE.Group>
}

function harness(): { vp: Harness; part: THREE.Group; hiddenPart: THREE.Group; vise: THREE.Group } {
  const vp = Object.create(CNCViewport.prototype)
  const part = new THREE.Group(); const hiddenPart = new THREE.Group(); const vise = new THREE.Group()
  hiddenPart.visible = false // the operator hid it before Simulate
  const workpieceGroup = new THREE.Group().add(part, hiddenPart, vise)
  Object.assign(vp, {
    workpieceGroup,
    partGroups: new Map([['part', part], ['hidden', hiddenPart], ['vise', vise]]),
    _worldPlaneLoopGroups: new Map(), _geoLocalLoopGroups: new Map(),
    isPartWorkholding: (id: string) => id === 'vise',
  })
  return { vp: vp as Harness, part, hiddenPart, vise }
}

describe('Simulate audit: Cut stock keeps the workholding', () => {
  it('Fixtures on: the vise shows in Cut stock, the parts hide, and come back after', () => {
    const { vp, part, hiddenPart, vise } = harness()
    vp.setFixturesVisible(true)
    vp.setWorkpieceVisible(true, { workholdingOnly: true })
    expect(vp.workpieceGroup.visible).toBe(true)
    expect(vise.visible).toBe(true)
    expect(part.visible).toBe(false)
    vp.setWorkpieceVisible(true)
    expect(part.visible).toBe(true)
    // a part the operator hid stays hidden: Cut stock gives back only what it hid
    expect(hiddenPart.visible).toBe(false)
  })

  it('Fixtures off: the vise stays hidden in Cut stock too', () => {
    const { vp, part, vise } = harness()
    vp.setFixturesVisible(false)
    vp.setWorkpieceVisible(true, { workholdingOnly: true })
    expect(vise.visible).toBe(false)
    expect(part.visible).toBe(false)
    vp.setFixturesVisible(true)
    expect(vise.visible).toBe(true)
  })

  it('Model off hides everything, Cut stock or not (unchanged)', () => {
    const { vp } = harness()
    vp.setWorkpieceVisible(false, { workholdingOnly: true })
    expect(vp.workpieceGroup.visible).toBe(false)
  })
})

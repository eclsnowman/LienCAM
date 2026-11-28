// @vitest-environment jsdom
//
// M3 B11 round 4 (from the owner's drive: "How can I tell it would actually cut the part in the correct
// stock?"): an open Operation card says what it cuts and the view shows it.
// - The line under the card's header: "Cuts Plate · in Auto Stock 1 · Setup 1", and a warning
//   line when a part it cuts is not a member of the setup's stock ("Plate is not in Auto Stock 1").
// - The view: the operation's parts show in the light highlight, see-through (M3-B2 r8), and every other part and stock box is dimmed;
//   closing the card gives the view back. Only stored data is read; nothing about the cut changes.
import * as THREE from 'three'
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportedGeometry, Operation, PhysicalStock, Setup, Tool } from '../../types'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v),
  removeItem: (k: string) => memory.delete(k), clear: () => memory.clear(),
} })

const { useCamStore } = await import('../../store')
const card = await import('../../ui2/operation-card')
const { CNCViewport } = await import('../../lib/viewport/CNCViewport')

const box = { min: { x: 0, y: 0, z: 0 }, max: { x: 100, y: 80, z: 20 }, size: { x: 100, y: 80, z: 20 }, center: { x: 50, y: 40, z: 10 } }
const autoStock = { id: 'auto-1', name: 'Auto Stock 1', mode: 'derived', bounds: box, position: { x: 0, y: 0, z: 0 } } as unknown as PhysicalStock
const otherStock = { id: 'stock-2', name: 'Stock 2', mode: 'explicit', bounds: box, position: { x: 200, y: 0, z: 0 } } as unknown as PhysicalStock
const flat = { id: 'flat', name: '6 mm flat', type: 'flat_end_mill', diameter: 6, fluteLength: 25, shankDiameter: 6, overallLength: 60,
  numberOfFlutes: 2, feedsAndSpeeds: { default: { feedRate: 1200, plungeRate: 400, rpm: 12000 } } } as unknown as Tool
const square = (x: number, y: number, s: number) => [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }]
const part = (id: string, name: string, stockId: string) => ({ id, name, filename: `${name}.svg`, loaded: true, type: 'curves_2d', format: 'svg', stockId,
  boundingBox: box, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
  loops: [{ id: `${id}-sq`, closed: true, type: 'contour', area: 400, points: square(10, 10, 20) }] }) as unknown as ImportedGeometry

function seed(plateStock: string) {
  const setup = { id: 'setup-1', name: 'Setup 1', notes: '', operations: [],
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
    wcs: { id: 'wcs-1', label: 'G54', fixtureOffset: 54, stockId: autoStock.id, origin: { x: 0, y: 0, z: 20 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
      originBinding: { kind: 'stock_corner', stockId: autoStock.id, cornerIndex: 4 } },
  } as unknown as Setup
  useCamStore.setState({ toolLibrary: [flat], computeOperationToolpath: vi.fn(),
    project: { ...useCamStore.getState().project, setups: [setup], activeSetupId: setup.id, stocks: [autoStock, otherStock],
      geometry: [part('plate', 'Plate', plateStock), part('upper', 'Upper', otherStock.id)] } })
}

function storedPocketOnPlate(): Operation {
  act(() => card.requestOperationCreate('pocket_2d'))
  const target = card.editDraft(card.useOperationCreateTarget.getState()!, 'params.geometryId', 'plate')
  const made = card.createFromDraft(target)
  if (!made.ok) throw new Error(made.reason)
  act(() => useCamStore.getState().setActiveOperation(made.id))
  return useCamStore.getState().project.setups[0].operations[0]
}

const focus = vi.fn()
beforeEach(() => {
  act(() => useCamStore.getState().newProject())
  card.cancelOperationCreate()
  focus.mockClear()
  ;(window as unknown as Record<string, unknown>).__cncViewport = { setOperationFocus: focus }
})
afterEach(() => { cleanup(); delete (window as unknown as Record<string, unknown>).__cncViewport })

describe('M3 B11 the card says what it cuts', () => {
  it('names the part, its stock and the setup under the header', () => {
    seed(autoStock.id)
    storedPocketOnPlate()
    render(<card.OperationPropertiesCard />)
    const line = screen.queryByTestId('operation-card-target')
    expect(line?.textContent, 'the line under the header').toBe('Cuts Plate · in Auto Stock 1 · Setup 1')
    expect(line?.getAttribute('data-tone')).toBeNull()
  })

  it('warns, in that one line, when the part is not in the setup\'s stock', () => {
    seed(otherStock.id)
    storedPocketOnPlate()
    render(<card.OperationPropertiesCard />)
    const line = screen.queryByTestId('operation-card-target')
    expect(line?.textContent).toBe('Plate is not in Auto Stock 1')
    expect(line?.getAttribute('data-tone')).toBe('warn')
  })

  it('says it while creating too, from the picked geometry', () => {
    seed(autoStock.id)
    act(() => card.requestOperationCreate('pocket_2d'))
    render(<card.OperationCreateCard />)
    expect(screen.queryByTestId('operation-card-target')?.textContent).toBe('In Auto Stock 1 · Setup 1')
    act(() => card.useOperationCreateTarget.setState(card.editDraft(card.useOperationCreateTarget.getState()!, 'params.geometryId', 'plate'), true))
    expect(screen.queryByTestId('operation-card-target')?.textContent).toBe('Cuts Plate · in Auto Stock 1 · Setup 1')
  })
})

describe('M3 B11 the view shows what the open card cuts', () => {
  it('focuses the view on the operation\'s part and stock, and gives it back on close', () => {
    seed(autoStock.id)
    storedPocketOnPlate()
    const view = render(<card.OperationPropertiesCard />)
    expect(focus).toHaveBeenLastCalledWith({ partIds: ['plate'], stockIds: [autoStock.id] })
    view.unmount()
    expect(focus).toHaveBeenLastCalledWith(null)
  })

  it('the viewport dims every other part body and stock box and shows the cut part in the light highlight', () => {
    const vp = Object.create(CNCViewport.prototype) as InstanceType<typeof CNCViewport>
    const body = () => {
      const group = new THREE.Group()
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(10, 10, 10), new THREE.MeshStandardMaterial())
      mesh.userData.isBodyPresentationMesh = true
      group.add(mesh)
      return { group, material: mesh.material }
    }
    const plate = body(), upper = body(), cutStock = body(), spare = body()
    Object.assign(vp, {
      partGroups: new Map([['plate', plate.group], ['upper', upper.group]]), partMaterials: new Map(),
      geometry2dGroups: new Map(), fixedStockBoxes: new Map([['auto-1', cutStock.group], ['stock-2', spare.group]]),
      partPickSelectedIds: new Set(), projectedLoopGroups: new Map(), partPickGlowGroups: new Map(),
    })
    vi.spyOn(vp as unknown as { paintPartHighlight(id: string, on: boolean): void }, 'paintPartHighlight').mockImplementation(() => undefined)
    const set = (vp as unknown as { setOperationFocus?(f: { partIds: string[]; stockIds: string[] } | null): void }).setOperationFocus
    set?.call(vp, { partIds: ['plate'], stockIds: ['auto-1'] })
    expect(upper.material.opacity, 'a part the operation does not cut is dimmed').toBeLessThan(0.5)
    expect(spare.material.opacity, 'a stock it does not cut is dimmed').toBeLessThan(0.5)
    // M3-B2 r8 (audit round 2, A6): the cut part gets the light highlight and turns see-through, so
    // the operation's toolpath reads on top of it (it was the solid selected fill)
    expect(plate.material.opacity).toBeGreaterThan(0.4)
    expect(cutStock.material.opacity).toBe(1)
    expect((vp as unknown as { partInteractionVariant(id: string): string | null }).partInteractionVariant('plate')).toBe('hovered')
    set?.call(vp, null)
    expect([upper.material.opacity, upper.material.transparent, upper.material.depthWrite]).toEqual([1, false, true])
    expect([spare.material.opacity, spare.material.transparent]).toEqual([1, false])
  })
})

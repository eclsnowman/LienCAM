// @vitest-environment jsdom
//
// Review C-04: on a setup whose only part is a mesh (an STL or OBJ), a 2D type has nothing to pick:
// no outlines, and Pick on part takes B-rep faces only, so its button is not shown. The card said
// "Use Pick on part below" over an empty Geometry list. It now says plainly that a mesh has no
// outlines or holes, that 2D operations need a STEP part or a sketch, and offers the whole-part
// rough in one click. With a STEP part loaded the old note and Pick on part stay as they were.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportedGeometry, PhysicalStock, Setup, Tool } from '../../types'
import { openSection } from '../support/oneOpenSection'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v),
  removeItem: (k: string) => memory.delete(k), clear: () => memory.clear(),
} })

const { useCamStore } = await import('../../store')
const card = await import('../../ui2/operation-card')

const stock = { id: 'stock-1', name: 'Stock 1', mode: 'explicit',
  bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 60, y: 60, z: 10 }, size: { x: 60, y: 60, z: 10 }, center: { x: 30, y: 30, z: 5 } },
  position: { x: 0, y: 0, z: 0 } } as PhysicalStock
const flat = { id: 'flat', name: '6 mm flat', type: 'flat_end_mill', diameter: 6, fluteLength: 25, shankDiameter: 6, overallLength: 60,
  numberOfFlutes: 2, feedsAndSpeeds: { default: { feedRate: 1200, plungeRate: 400, rpm: 12000 } } } as unknown as Tool
const part = (type: 'mesh' | 'brep', name: string) => ({ id: name, name, filename: name, loaded: true, type,
  format: type === 'mesh' ? 'stl' : 'step', stockId: stock.id, boundingBox: stock.bounds,
  position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }) as unknown as ImportedGeometry

function seed(geometry: ImportedGeometry[]) {
  const setup = { id: 'setup-1', name: 'Setup 1', notes: '', operations: [],
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
    wcs: { id: 'wcs-1', label: 'G54', fixtureOffset: 54, stockId: stock.id, origin: { x: 0, y: 0, z: 10 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
      originBinding: { kind: 'stock_corner', stockId: stock.id, cornerIndex: 4 } },
  } as unknown as Setup
  useCamStore.setState({ toolLibrary: [flat], computeOperationToolpath: vi.fn(),
    project: { ...useCamStore.getState().project, setups: [setup], activeSetupId: setup.id, stocks: [stock], geometry } })
}

beforeEach(() => {
  act(() => useCamStore.getState().newProject())
  card.cancelOperationCreate()
})
afterEach(() => { cleanup(); card.cancelOperationCreate() })

describe('review C-04: 2D operations on an STL part', () => {
  // WO-3388 step 3 repin: a Contour, Pocket or 2D Adaptive clearing cuts an STL's edge chains (the
  // window's admission), and a Drill or Bore detects an STL's holes (follow-up slice 1), so the STL
  // is a source for them (stlChains.wo3388); the types that cannot use an STL keep this note
  for (const opType of ['chamfer', 'engrave', 'vcarve']) {
    it(`${opType} on a mesh says a 2D operation needs a STEP part or a sketch, not "Use Pick on part"`, () => {
      seed([part('mesh', 'NEMA17 plate.stl')])
      act(() => card.requestOperationCreate(opType))
      render(<card.OperationCreateCard />)
      openSection('opschema-group-geometry')
      const note = screen.queryByTestId('operation-card-geometry-mesh')
      expect(note, 'the Geometry row explains the mesh').not.toBeNull()
      expect(note!.textContent).toContain('2D operations need a STEP part or a sketch')
      expect(screen.queryByText(/Use Pick on part below|Use Find holes below/), 'no pointer to a button that is not there').toBeNull()
      expect(screen.queryByTestId('operation-card-face-pick-start')).toBeNull()
    })
  }

  it('offers the whole-part rough on the mesh in one click', () => {
    seed([part('mesh', 'NEMA17 plate.stl')])
    act(() => card.requestOperationCreate('chamfer'))
    render(<card.OperationCreateCard />)
    openSection('opschema-group-geometry')
    const rough = screen.queryByTestId('operation-card-mesh-rough')
    expect(rough, 'the 3D way in sits beside the note').not.toBeNull()
    fireEvent.click(rough!)
    expect(card.useOperationCreateTarget.getState()?.opType).toBe('adaptive_3d')
  })

  it('a STEP part keeps the old note and its Pick on part button', () => {
    seed([part('brep', 'Tray.step'), part('mesh', 'Fixture.stl')])
    act(() => card.requestOperationCreate('contour_2d'))
    render(<card.OperationCreateCard />)
    openSection('opschema-group-geometry')
    expect(screen.queryByTestId('operation-card-geometry-mesh')).toBeNull()
    expect(screen.queryByTestId('operation-card-face-pick-start')).not.toBeNull()
  })
})

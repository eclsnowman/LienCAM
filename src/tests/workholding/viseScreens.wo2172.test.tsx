// @vitest-environment jsdom
// The New UI vise card edits per-setup jaws, retaining resolver draw and undo coverage.
const mem = new Map<string, string>()
const memStorage: Storage = {
  get length() { return mem.size },
  clear: () => mem.clear(),
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  key: (i: number) => Array.from(mem.keys())[i] ?? null,
  removeItem: (k: string) => { mem.delete(k) },
  setItem: (k: string, v: string) => { mem.set(k, String(v)) },
}
Object.defineProperty(globalThis, 'localStorage', { value: memStorage, configurable: true })

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, cleanup, act, fireEvent, within } from '@testing-library/react'
import { typedMock } from '../support/typedMock'
import type { ImportedGeometry, Vec3 } from '../../types'

vi.mock('../../lib/stlCache', () => typedMock<typeof import('../../lib/stlCache')>({
  cacheSTL: vi.fn(async () => {}),
  loadCachedSTL: vi.fn(async () => null),
  removeCachedSTL: vi.fn(async () => {}),
}))
vi.mock('../../lib/stepCache', () => typedMock<typeof import('../../lib/stepCache')>({
  cacheStep: vi.fn(async () => {}),
  loadCachedStep: vi.fn(async () => null),
  loadCachedStepDisplay: vi.fn(async () => null),
  removeCachedStep: vi.fn(async () => {}),
}))

const { PropertiesPanel } = await import('../support/newUiSurfaces')
const { addWorkholdingSetup, seedVise, inputOf, openingOf, cardMenu } = await import('../support/workholdingUi')
const { SetupsSection: DesignTree } = await import('../../ui2/setup/sections')
const { browserFrame } = await import('../../ui2/browser/frameState')
const { useCamStore } = await import('../../store')
const { useUiPrefs } = await import('../../store/uiPrefs')
const { applyViseDrawPoses } = await import('../../components/workholding/viseViewport')
const { resolveWorkholding, resolveWorkholdingPlacements } = await import('../../lib/workholding/resolveWorkholding')
const { poseToMat4 } = await import('../../lib/workholding/pose')

afterEach(cleanup)

const ZERO = { x: 0, y: 0, z: 0 }

function body(id: string, name: string, position: Vec3): ImportedGeometry {
  return {
    id, name, filename: `${id}.stl`, type: 'mesh', format: 'stl',
    boundingBox: {
      min: { x: -50, y: -10, z: 0 }, max: { x: 50, y: 10, z: 40 },
      size: { x: 100, y: 20, z: 40 }, center: { x: 0, y: 0, z: 20 },
    },
    position, rotation: ZERO, loaded: true, workholding: true,
  } as ImportedGeometry
}

function state() { return useCamStore.getState() }
function instance() { return state().project.workholding?.instances[0] }

/** World bounds of the jaw from the one resolver (its shape is the row's bounding box here). */
async function jawBounds(): Promise<number[]> {
  const { bodies } = await resolveWorkholding(state().project, state().project.activeSetupId)
  const jaw = bodies.find((b) => b.geometryId === 'geo-jaw')!
  const p = jaw.mesh.positions
  let minY = Infinity, maxY = -Infinity, minX = Infinity, maxX = -Infinity
  for (let i = 0; i + 2 < p.length; i += 3) {
    minX = Math.min(minX, p[i]); maxX = Math.max(maxX, p[i])
    minY = Math.min(minY, p[i + 1]); maxY = Math.max(maxY, p[i + 1])
  }
  return [minX, maxX, minY, maxY].map((n) => Math.round(n * 1000) / 1000)
}

function typeInto(input: HTMLElement, text: string) {
  fireEvent.focus(input)
  fireEvent.change(input, { target: { value: text } })
  fireEvent.blur(input)
}

beforeEach(() => {
  act(() => {
    state().newProject()
    addWorkholdingSetup()
    browserFrame.reset()
    useUiPrefs.setState({
      treeStockExpanded: true, treeGeometryExpanded: true, treeSetupsExpanded: true,
      collapsedPartIds: [], collapsedFolderIds: [], collapsedNestIds: [],
      expandedSeedIds: [], expandedSetupIds: [], expandedStockIds: [],
    })
    state().addGeometry(body('geo-fixed', 'Fixed body', ZERO))
    state().addGeometry(body('geo-jaw', 'Moving jaw', { x: 0, y: 50, z: 0 }))
    state().setSelectedGeometry('geo-fixed')
  })
  delete (window as unknown as { __cncViewport?: unknown }).__cncViewport
})

async function makeViseThroughThePanel() {
  seedVise()
  render(<PropertiesPanel />)
}

describe('WO-2172: vise opening on the New UI card', () => {
  it('Opening 20 / 5 / 80: the jaw moves by exactly the change; 80 is set to 60 and the field shows 60', async () => {
    const before = await jawBounds()
    expect(before).toEqual([-50, 50, 40, 60])
    const depth = state().projectHistory.length
    await makeViseThroughThePanel()

    expect(state().projectHistory.length).toBe(depth + 1)
    expect(instance()?.jointValuesMm).toEqual({ moving: 0 })
    expect(state().project.workholding?.definitions[0].name).toBe('Bench vise')
    const props = screen.getByTestId('gear-card')
    expect(within(props).getByTestId('gear-card-template').textContent).toBe('Bench vise')
    expect(await jawBounds()).toEqual(before) // making it moved nothing

    const field = () => inputOf('gear-card-jaw-setup-a')
    expect(Number(field().value)).toBe(0)
    typeInto(field(), '20')
    expect(openingOf()).toBe(20)
    expect(Number(field().value)).toBe(20)
    expect(await jawBounds()).toEqual([-50, 50, 60, 80])

    typeInto(field(), '5')
    expect(openingOf()).toBe(5)
    expect(await jawBounds()).toEqual([-50, 50, 45, 65])

    typeInto(field(), '80')
    expect(openingOf()).toBe(60)
    expect(Number(field().value)).toBe(60)
    expect(await jawBounds()).toEqual([-50, 50, 100, 120])
    // At 60 already: typing 80 again uses 60 again, writes nothing, still shows 60.
    const d = state().projectHistory.length
    typeInto(field(), '80')
    expect(Number(field().value)).toBe(60)
    expect(state().projectHistory.length).toBe(d)

    // Undo / redo through the store the toolbar calls; the field follows.
    act(() => { state().undo() })
    expect(Number(field().value)).toBe(5)
    act(() => { state().redo() })
    expect(Number(field().value)).toBe(60)
  })

  it('inch display: the opening is typed in inches and stored in mm', async () => {
    act(() => { state().setDisplayUnits('inch') })
    await makeViseThroughThePanel()
    typeInto(inputOf('gear-card-jaw-setup-a'), '1')
    expect(openingOf()).toBeCloseTo(25.4, 9)
    expect(Number(inputOf('gear-card-jaw-setup-a').value)).toBe(1)
    act(() => { state().setDisplayUnits('mm') })
  })

  it('the New UI table row selects the vise and its card removes it without deleting its source bodies', async () => {
    await makeViseThroughThePanel()
    cleanup()
    const id = instance()!.id
    render(<><DesignTree /><PropertiesPanel /></>)
    const row = screen.getByTestId(`browser-row-table-item:bed-1:${id}`)
    act(() => { state().setSelectedGeometry(null) })
    fireEvent.click(row)
    expect(state().viewer.selectedGeometryId).toBe('geo-fixed')
    cardMenu('gear-card')
    fireEvent.click(screen.getByTestId('gear-card-remove'))
    expect(state().project.workholding?.instances).toEqual([])
    expect(screen.queryByTestId(`browser-row-table-item:bed-1:${id}`)).toBeNull()
    expect(state().project.geometry.map(g => g.id)).toEqual(['geo-fixed', 'geo-jaw'])
    expect(state().project.geometry.every(g => g.workholding)).toBe(true)
  })

  it('the viewport draws each vise body at the resolver\'s pose, and puts it back at its row pose when the vise is removed', async () => {
    await makeViseThroughThePanel()
    const id = instance()!.id
    act(() => { state().setWorkholdingJointValue(id, 'moving', 25) })
    const calls: Array<[string, Vec3, Vec3]> = []
    const shown: Array<[string, boolean]> = []
    const vp = {
      setPartTransform: (gid: string, p: Vec3, r: Vec3) => { calls.push([gid, p, r]) },
      setSTLVisible: (gid: string, v: boolean) => { shown.push([gid, v]) },
    }
    applyViseDrawPoses(vp)
    const { placements } = resolveWorkholdingPlacements(state().project, state().project.activeSetupId)
    for (const placement of placements) {
      const drawn = calls.filter(([gid]) => gid === placement.geometryId).at(-1)!
      const m = poseToMat4({ position: drawn[1], rotation: drawn[2] })
      m.forEach((v, i) => expect(v).toBeCloseTo(placement.worldFromComponent[i], 9))
    }
    expect(calls.find(([gid]) => gid === 'geo-jaw')![1]).toEqual({ x: 0, y: 75, z: 0 })

    // Removed: the jaw goes back to its row pose (where CAM has it).
    act(() => { state().removeWorkholding(id) })
    calls.length = 0
    applyViseDrawPoses(vp)
    expect(calls.find(([gid]) => gid === 'geo-jaw')![1]).toEqual({ x: 0, y: 50, z: 0 })
    expect(shown.every(([, v]) => v)).toBe(true)
  })
})

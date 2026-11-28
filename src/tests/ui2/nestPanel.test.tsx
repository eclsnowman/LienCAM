// @vitest-environment jsdom
// Owner 2026-11-08: quantities on each row, fixed and auto stock, shared seed toolpaths.
import { BoxGeometry } from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { ImportedGeometry, Operation, Setup, Tool, ToolpathMove } from '../../types'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return mem.size }, clear: () => mem.clear(),
  getItem: (k: string) => mem.get(k) ?? null, key: (i: number) => [...mem.keys()][i] ?? null,
  removeItem: (k: string) => { mem.delete(k) }, setItem: (k: string, v: string) => { mem.set(k, String(v)) },
} })
const { useCamStore } = await import('../../store')
const { useUiPrefs } = await import('../../store/uiPrefs')
const { workspaceRegistry } = await import('../../ui2/registry')
const { NestHost } = await import('../../ui2/setup/NestHost')
const { NestCard } = await import('../../ui2/setup/NestCard')
const { nestBus } = await import('../../ui2/setup/nestBus')

function part(id: string, height = 0): ImportedGeometry {
  return { id, name: id, filename: `${id}.svg`, loaded: true,
    type: height ? 'mesh' : 'curves_2d', format: height ? 'stl' : 'svg',
    position: { x: 0, y: 0, z: 100 }, rotation: { x: 0, y: 0, z: 0 },
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 12, y: 8, z: height }, size: { x: 12, y: 8, z: height }, center: { x: 6, y: 4, z: height / 2 } },
    loops: height ? undefined : [{ id: `${id}-loop`, layerId: 'L', closed: true, type: 'contour', area: 96,
      points: [{ x: 0, y: 0 }, { x: 12, y: 0 }, { x: 12, y: 8 }, { x: 0, y: 8 }] }],
  } as ImportedGeometry
}
let picked: ((id: string) => void) | null = null
const selections: string[][] = []
const state = () => useCamStore.getState()
function edit(testId: string, value: string) {
  const input = within(screen.getByTestId(testId)).getByRole('textbox')
  fireEvent.change(input, { target: { value } })
  fireEvent.blur(input)
}
function mode(value: string) { fireEvent.change(within(screen.getByTestId('nest-solver')).getByRole('combobox'), { target: { value } }) }
function include(id: string) { fireEvent.click(within(screen.getByTestId(`nest-part-check-${id}`)).getByRole('checkbox')) }
function open(parts: ImportedGeometry[]) {
  act(() => { for (const geo of parts) state().addGeometry(geo) })
  render(<><NestHost /><NestCard /></>)
  act(() => { state().openModal('new-nest') })
}

beforeEach(() => {
  state().newProject()
  state().closeModal()
  useUiPrefs.setState({ lastNestSettings: null })
  selections.length = 0
  picked = null
  const box = new BoxGeometry(12, 8, 30).toNonIndexed()
  ;(window as unknown as Record<string, unknown>).__cncViewport = {
    setPartPickMode: vi.fn((callback) => { picked = callback }),
    setPartPickSelection: vi.fn(ids => selections.push(ids)),
    collectLocalPositions: () => box.attributes.position.array,
  }
})
afterEach(() => {
  cleanup()
  workspaceRegistry.exitMode('setup')
  nestBus.publish(null)
  delete (window as unknown as Record<string, unknown>).__cncViewport
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('Nest panel', () => {
  it('shows every checkbox and Qty directly on its row and keeps viewport picks in sync', () => {
    open([part('Clamp'), part('Bracket')])
    const row = screen.getByTestId('nest-part-row-Clamp')
    expect(within(row).getByRole('textbox', { name: 'Qty Clamp' })).toBeTruthy()
    expect(row.closest('.kit-section-body')?.parentElement?.textContent).not.toMatch(/fallback/)
    expect(screen.queryByText(/choose.by.name/i)).toBeNull()
    include('Clamp')
    expect(selections.at(-1)).toEqual(['Clamp'])
    edit('nest-part-qty-Clamp', '5')
    act(() => { picked?.('Bracket') })
    expect(within(screen.getByTestId('nest-part-check-Bracket')).getByRole('checkbox')).toHaveProperty('checked', true)
    expect(nestBus.get()!.sources).toEqual([{ geometryId: 'Clamp', quantity: 5 }, { geometryId: 'Bracket', quantity: 1 }])
    act(() => { picked?.('Clamp') })
    expect(within(screen.getByTestId('nest-part-check-Clamp')).getByRole('checkbox')).toHaveProperty('checked', false)
    expect(within(row).getByRole('textbox')).toHaveProperty('value', '5')
  })

  it('keeps Add part wired to its file picker when Parts is collapsed', () => {
    open([])
    const click = vi.spyOn(HTMLInputElement.prototype, 'click')
    fireEvent.click(screen.getByTestId('nest-add-part'))
    expect(click).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: /^Parts$/ }))
    expect(screen.queryByTestId('nest-add-part')).toBeNull()
    expect(nestBus.get()!.fileInputRef.current?.isConnected).toBe(true)
    act(() => { nestBus.get()!.handleAddPart() })
    expect(click).toHaveBeenCalledTimes(2)
  })

  it('labels an independent original and the included nest seed plainly', () => {
    open([part('Drawing')])
    include('Drawing')
    act(() => { nestBus.get()!.handleCalculate() })
    const nest = nestBus.get()!.provisional!
    act(() => { state().applyNestResult(nest.id, {
      placements: [{ partId: nest.sources[0].geometryId, instanceId: 'placed', x: 5, y: 5, rotationDeg: 0, depth: 0 }],
      sheetUsed: nest.sheet, unplaced: [], utilization: 0.1,
    }) })
    act(() => { nestBus.get()!.handleAccept() })
    act(() => { state().setNestEditTarget(nest.id); state().openModal('new-nest') })
    expect(screen.getByRole('checkbox', { name: 'Drawing (original)' })).toHaveProperty('checked', false)
    expect(screen.getByRole('checkbox', { name: 'Drawing (nest seed)' })).toHaveProperty('checked', true)
  })

  it('keeps the nest identity across edit and recalculate', () => {
    open([part('Drawing')])
    include('Drawing')
    mode('fixSheet-exact')
    edit('nest-part-qty-Drawing', '3')
    const finishPack = () => {
      const nest = nestBus.get()!.provisional!
      const seed = nest.sources[0]
      act(() => { state().applyNestResult(nest.id, {
        placements: Array.from({ length: seed.quantity }, (_, i) => ({ partId: seed.geometryId,
          instanceId: `placed-${i}`, x: 5 + i * 20, y: 5, rotationDeg: 0, depth: 0 })),
        sheetUsed: nest.sheet, unplaced: [], utilization: 0.1,
      }) })
    }
    act(() => { nestBus.get()!.handleCalculate() })
    finishPack()
    const original = nestBus.get()!.provisional!
    act(() => { nestBus.get()!.handleAccept() })
    act(() => { state().setNestEditTarget(original.id); state().openModal('new-nest') })
    edit(`nest-part-qty-${original.sources[0].geometryId}`, '4')
    act(() => { nestBus.get()!.handleCalculate() })
    finishPack()
    act(() => { nestBus.get()!.handleCalculate() })
    finishPack()
    const beforeAccept = state().projectHistory.length
    act(() => { nestBus.get()!.handleAccept() })
    expect(state().project.nests).toHaveLength(1)
    const kept = state().project.nests![0]
    expect(kept.id).toBe(original.id)
    expect(kept.name).toBe(original.name)
    expect(kept.placements).toHaveLength(4)
    expect(kept.sources[0].quantity).toBe(4)
    expect(state().project.geometry.filter(g => g.ownerNestId === original.id).map(g => g.id)).toEqual(kept.sources.map(src => src.geometryId))
    expect(state().projectHistory).toHaveLength(beforeAccept)
  })

  it('derives Auto Stock from the included held 3D part, with allowance and a reversible override', () => {
    open([part('Tall', 30), part('Drawing')])
    include('Tall')
    include('Drawing')
    mode('fixQty-none')
    edit('nest-top-allowance', '2')
    expect(nestBus.get()!.thickness).toBe(32)
    expect(screen.getByTestId('nest-derived-thickness').textContent).toMatch(/32/)
    expect(screen.queryByTestId('nest-thickness')).toBeNull()
    fireEvent.click(within(screen.getByTestId('nest-thickness-override')).getByRole('checkbox'))
    edit('nest-thickness', '38')
    expect(nestBus.get()!.thickness).toBe(38)
    edit('nest-top-allowance', '3')
    expect(nestBus.get()!.thickness).toBe(38)
    fireEvent.click(within(screen.getByTestId('nest-thickness-override')).getByRole('checkbox'))
    expect(nestBus.get()!.thickness).toBe(33)
    include('Tall')
    expect(nestBus.get()!.thickness).toBe(3)
    mode('fixQty-width')
    expect(nestBus.get()!.thickness).toBe(3)
    mode('fixQty-height')
    expect(nestBus.get()!.thickness).toBe(3)
  })

  it('sizes a turned part in its held pose and preserves fixed plate thickness when switching modes', () => {
    const turned = part('Turned', 30)
    turned.rotation.x = 90
    open([turned])
    include('Turned')
    mode('fixSheet-exact')
    edit('nest-thickness', '25')
    mode('fixQty-none')
    edit('nest-top-allowance', '2')
    expect(nestBus.get()!.thickness).toBeCloseTo(10)
    mode('fixSheet')
    expect(nestBus.get()!.thickness).toBe(25)
    expect(screen.queryByTestId('nest-top-allowance')).toBeNull()
    mode('fixSheet-exact')
    expect(nestBus.get()!.thickness).toBe(25)
  })

  it('starts derived sizing when an edited fixed plate is changed to auto stock', () => {
    open([part('Drawing')])
    include('Drawing')
    mode('fixSheet-exact')
    edit('nest-thickness', '25')
    act(() => { nestBus.get()!.handleCalculate() })
    const id = nestBus.get()!.provisionalId!
    act(() => { state().closeModal() })
    act(() => { state().setNestEditTarget(id); state().openModal('new-nest') })
    mode('fixQty-none')
    expect(nestBus.get()!.thicknessOverride).toBeNull()
    expect(nestBus.get()!.thickness).toBe(state().project.sceneStock.autoOffsetZTop)
    expect(screen.getByTestId('nest-derived-thickness')).toBeTruthy()
  })

  it('keeps consumed imported drawings editable through repeated Calculate and uses the derived thickness', () => {
    open([part('Drawing')])
    include('Drawing')
    act(() => { nestBus.get()!.setFreshIds(new Set(['Drawing'])) })
    mode('fixQty-none')
    edit('nest-top-allowance', '6')
    edit('nest-part-qty-Drawing', '3')
    const historyBefore = state().projectHistory.length
    act(() => { nestBus.get()!.handleCalculate() })
    const first = nestBus.get()!
    expect(first.displayGeos).toHaveLength(1)
    expect(first.sources).toHaveLength(1)
    expect(first.sources[0].quantity).toBe(3)
    expect(first.provisional!.thickness).toBe(6)
    expect(state().project.geometry.some(g => g.id === 'Drawing')).toBe(false)
    edit(`nest-part-qty-${first.displayGeos[0].id}`, '7')
    act(() => { nestBus.get()!.handleCalculate() })
    expect(nestBus.get()!.displayGeos).toHaveLength(1)
    expect(nestBus.get()!.sources[0].quantity).toBe(7)
    expect(state().project.nests).toHaveLength(1)
    expect(state().projectHistory).toHaveLength(historyBefore + 1)
  })

  it('computes one seed toolpath and transforms it across every nested copy without more CAM dispatches', async () => {
    const { smartHeightAuthorityFixture } = await import('../helpers/smartHeightAuthorityFixture')
    const { collectToolpathSections } = await import('../../lib/cam/nesting/nestRuntime')
    open([part('Drawing')])
    include('Drawing')
    mode('fixSheet-exact')
    edit('nest-part-qty-Drawing', '3')
    act(() => { nestBus.get()!.handleCalculate() })
    let nest = nestBus.get()!.provisional!
    const seedId = nest.sources[0].geometryId
    const placements = [
      { partId: seedId, instanceId: 'a', x: 10, y: 20, rotationDeg: 0, depth: 0 },
      { partId: seedId, instanceId: 'b', x: 50, y: 30, rotationDeg: 90, depth: 0 },
      { partId: seedId, instanceId: 'c', x: 90, y: 60, rotationDeg: 180, depth: 0 },
    ]
    act(() => { state().applyNestResult(nest.id, { placements, sheetUsed: nest.sheet, unplaced: [], utilization: 0.1 }) })
    nest = state().project.nests!.find(n => n.id === nest.id)!
    expect(nest.boundStockId).toBeTruthy()
    const heights = { clearanceHeight: 30, clearanceHeightMode: 'absolute', retractHeight: 28, feedHeight: 25,
      topHeight: 20, topHeightMode: 'absolute', bottomHeight: -2, bottomHeightMode: 'absolute' } as Operation['heights']
    const params = { geometryId: seedId, side: 'outer', direction: 'climb' }
    const operation = { id: 'seed-op', name: 'Profile', type: 'contour_2d', enabled: true, status: 'pending',
      toolId: 'tool', geometrySelections: [], heights, params,
      passes: { stepdown: 1, stepover: 1, stockToLeave: 0, finishPasses: 0, springPasses: 0 },
      linking: { entryType: 'plunge', rampAngle: 2, rampLength: 5, leadInRadius: 0, leadOutRadius: 0, },
      smartHeight: smartHeightAuthorityFixture('contour_2d', { setupId: 'setup', heights, params, geometryIds: [seedId] }),
    } as Operation
    const setup = { id: 'setup', name: 'Setup', notes: '', operations: [operation],
      stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: 'aluminum' },
      wcs: { id: 'wcs', label: 'G54', fixtureOffset: 54, stockId: nest.boundStockId,
        origin: { x: 0, y: 0, z: 0 }, xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 } },
    } as Setup
    const seedMoves: ToolpathMove[] = [
      { type: 'rapid', x: 0, y: 0, z: 30, role: 'rapid' },
      { type: 'feed', x: 1, y: 0, z: -2, feed: 200, role: 'cut' },
      { type: 'arc_cw', x: 2, y: 1, z: -2, cx: 1, cy: 1, feed: 200, role: 'cut' },
      { type: 'rapid', x: 2, y: 1, z: 30, role: 'rapid' },
    ]
    const posted = vi.fn()
    class CamWorker {
      onmessage: ((event: MessageEvent) => void) | null = null
      onerror = null
      postMessage(message: unknown) {
        posted(message)
        queueMicrotask(() => this.onmessage?.({ data: { type: 'TOOLPATH_COMPLETE', moves: seedMoves, computeTimeMs: 1 } } as MessageEvent))
      }
      terminate() {}
    }
    vi.stubGlobal('Worker', CamWorker)
    act(() => { useCamStore.setState(s => ({ toolLibrary: [{ id: 'tool', name: 'End mill', type: 'flat_end_mill', diameter: 2,
      fluteLength: 40, shankDiameter: 2, overallLength: 60, numberOfFlutes: 2, material: 'carbide', coating: 'none', notes: '',
      feedsAndSpeeds: { default: { rpm: 10000, feedRate: 200, plungeRate: 100, depthOfCut: 1, stepover: 1 } } } satisfies Tool],
      project: { ...s.project, setups: [setup], activeSetupId: setup.id, activeOperationId: operation.id,
        nests: s.project.nests!.map(n => n.id === nest.id ? { ...n, placements, status: 'ready' as const, origin: { x: 100, y: 200 } } : n) },
    })) })
    await act(async () => { await state().computeOperationToolpath(setup.id, operation.id) })
    const project = state().project
    const computed = project.setups[0].operations[0]
    expect(computed.status, computed.errorMessage).toBe('ready')
    expect(posted).toHaveBeenCalledTimes(1)
    expect(project.setups[0].operations).toHaveLength(1)
    const storedMoves = structuredClone(computed.toolpathMoves)
    const sections = collectToolpathSections([computed], project.geometry, project.nests!)
    expect(sections).toHaveLength(1)
    const arcs = sections[0].moves.filter(m => m.type === 'arc_cw')
    expect(arcs).toHaveLength(3)
    for (const [i, expected] of [[0, [112, 221, 111, 221]], [1, [149, 232, 149, 231]], [2, [188, 259, 189, 259]]] as const) {
      expect(arcs[i].x).toBeCloseTo(expected[0])
      expect(arcs[i].y).toBeCloseTo(expected[1])
      expect(arcs[i].cx).toBeCloseTo(expected[2])
      expect(arcs[i].cy).toBeCloseTo(expected[3])
      expect(arcs[i]).toMatchObject({ z: -2, feed: 200, role: 'cut' })
    }
    expect(computed.toolpathMoves).toEqual(storedMoves)
    collectToolpathSections([computed], project.geometry, project.nests!)
    expect(posted).toHaveBeenCalledTimes(1)
  })

})

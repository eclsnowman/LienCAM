// @vitest-environment jsdom
//
// WO-3309 (UI M2 W2-6b): the New UI Sketch workspace's Import, Fit arcs, Derive and Export. The
// lane registers its ribbon groups, its Properties cards and the `sketch.import` command; each
// card does what today's sketch import window, export window, tree layer optimiser and slice
// buttons do. Driven through the real cards with the real store and a document port.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
// The store's sketch solver runs in a worker; jsdom has none. This one never answers, so the
// document keeps exactly what was committed (the solve only moves points).
vi.stubGlobal('Worker', class { onmessage = null; onerror = null; postMessage() {} terminate() {} })
const { useCamStore } = await import('../../store')
const { useUiPrefs } = await import('../../store/uiPrefs')
const { sketcherTools, bindSketcherDocument } = await import('../../lib/sketch/sketcher')
const { createBlankSketch } = await import('../../lib/sketch/blankSketch')
const { liftLoops } = await import('../../lib/sketch/lift')
const { resolveMessage } = await import('../../notices')
const mod = await import('../../ui2/sketch-import/registration')
const { registration } = mod
type Sketch = import('../../lib/sketch/types').Sketch
type SketchDocumentPort = import('../../lib/sketch/sketcher/ports').SketchDocumentPort
type MessageKey = import('../../notices/types').MessageKey

function dxf(pairs: Array<[number | string, string]>): string {
  return pairs.map(([c, v]) => `${c}\n${v}`).join('\n') + '\n'
}
const RECT = (layer: string, x: number, y: number, w: number, h: number): Array<[number, string]> => [
  [0, 'LINE'], [8, layer], [10, `${x}`], [20, `${y}`], [11, `${x + w}`], [21, `${y}`],
  [0, 'LINE'], [8, layer], [10, `${x + w}`], [20, `${y}`], [11, `${x + w}`], [21, `${y + h}`],
  [0, 'LINE'], [8, layer], [10, `${x + w}`], [20, `${y + h}`], [11, `${x}`], [21, `${y + h}`],
  [0, 'LINE'], [8, layer], [10, `${x}`], [20, `${y + h}`], [11, `${x}`], [21, `${y}`],
]
const DRAWING = dxf([
  [0, 'SECTION'], [2, 'ENTITIES'],
  ...RECT('Cut', 0, 0, 100, 60),
  [0, 'CIRCLE'], [8, 'Cut'], [10, '150.0'], [20, '30.0'], [40, '8.0'],
  ...RECT('Engrave', 20, 20, 30, 15),
  ...RECT('Engrave', 20, 20, 30, 15),
  [0, 'ENDSEC'], [0, 'EOF'],
])

interface PortSpy { sketch: () => Sketch; appends: number; steps: number; notices: string[]; cleared: boolean }
function bindPort(start?: Sketch): PortSpy {
  let sketch = start ?? createBlankSketch('layer-1')
  const spy = { appends: 0, steps: 0, notices: [] as string[], cleared: false }
  bindSketcherDocument({
    getSketch: () => sketch,
    ensureSketch: () => sketch,
    notice: (m: string) => { spy.notices.push(m) },
    beginStep: () => { spy.steps++ },
    append: (commit: { entities: Sketch['entities']; constraints: Sketch['constraints'] }) => {
      spy.appends++
      sketch = { ...sketch, entities: [...sketch.entities, ...commit.entities], constraints: [...sketch.constraints, ...commit.constraints] }
    },
    replace: (next: Partial<Sketch>, opts?: { clearSelection?: boolean }) => { sketch = { ...sketch, ...next }; spy.cleared = opts?.clearSelection === true },
  } as unknown as SketchDocumentPort)
  return { ...spy, sketch: () => sketch, get appends() { return spy.appends }, get steps() { return spy.steps }, get cleared() { return spy.cleared } }
}

const CARD_MODALS = { import: 'ui2.sketch-import', fitArcs: 'ui2.sketch-fit-arcs', derive: 'ui2.sketch-derive', export: 'ui2.sketch-export' } as const

/** Open a card the way its ribbon button does and assert the Properties slot shows it. */
function openAndMount(card: keyof typeof CARD_MODALS, testId: string): HTMLElement {
  act(() => useCamStore.getState().openModal(CARD_MODALS[card]))
  render(<OpenCard />)
  const el = screen.queryByTestId(testId)
  expect(el, `${card} card is mounted`).not.toBeNull()
  return el!
}

/** Mount the card the store says is open, the way the shell's Properties slot does. */
function OpenCard() {
  const active = useCamStore(s => s.activeModal)
  const card = (registration.propertiesCards ?? []).find(c => c.matches({ ...useCamStore.getState(), activeModal: active }))
  return card ? <card.Component /> : <div data-testid="no-card" />
}

function polygonCircleGeometry() {
  const points = Array.from({ length: 720 }, (_, i) => ({ x: 20 * Math.cos(i * Math.PI / 360), y: 20 * Math.sin(i * Math.PI / 360) }))
  const v = (x: number, y: number, z: number) => ({ x, y, z })
  return {
    id: 'geo-1', name: 'Plate', filename: 'plate.dxf', type: 'curves_2d', format: 'dxf', loaded: true,
    position: v(0, 0, 0), rotation: v(0, 0, 0),
    boundingBox: { min: v(-20, -20, 0), max: v(20, 20, 0), size: v(40, 40, 0), center: v(0, 0, 0) },
    loops: [{ id: 'loop-1', points, closed: true, type: 'contour', layerId: 'layer-1', area: 1256 }],
    layers2d: [{ id: 'layer-1', name: 'Outline', color: '#ffffff', visible: true }],
  }
}

beforeAll(() => { useCamStore.getState().closeModal() }, 60_000)
beforeEach(() => { act(() => useCamStore.getState().closeModal()) })
afterEach(() => { cleanup(); vi.restoreAllMocks(); bindSketcherDocument(null); act(() => useCamStore.setState({ activeSketch: null })) })

describe('WO-3309 registration', () => {
  it('adds Insert (Import, Derive, Fit arcs) to Sketch and declares sketch.import and sketch.export', () => {
    expect(registration.owner).toBe('sketch-import')
    const groups = registration.ribbonGroups ?? []
    expect(groups.map(g => [g.id, g.workspace, g.actions.map(a => a.id)])).toEqual([
      ['sketch-import.insert', 'sketch', ['sketch-import.import', 'sketch-import.derive', 'sketch-import.fit-arcs']],
    ])
    expect(groups[0].actions[0].commandId).toBe('sketch.import')
    const command = (registration.commands ?? []).find(c => c.id === 'sketch.import')
    expect(command?.place).toBe('sketch')
    expect(command?.availability({ workspace: 'setup' }).ready).toBe(true)
    // M3 File/Help: Export is File > Send out > Export sketch, the same card
    expect((registration.commands ?? []).find(c => c.id === 'sketch.export')?.place).toBe('sketch')
    expect((registration.propertiesCards ?? []).map(c => c.id)).toEqual(
      ['sketch-import.import', 'sketch-import.fitArcs', 'sketch-import.derive', 'sketch-import.export'])
  })

  it('each ribbon button opens its own card in the Properties slot, and only that one', () => {
    const actions = (registration.ribbonGroups ?? []).flatMap(g => g.actions)
    for (const [action, cardId] of [['import', 'import'], ['derive', 'derive'], ['fit-arcs', 'fitArcs']] as const) {
      const button = actions.find(a => a.id === `sketch-import.${action}`)
      expect(button?.run, `${action} button`).toBeTypeOf('function')
      act(() => button!.run!())
      const state = useCamStore.getState()
      expect((registration.propertiesCards ?? []).filter(c => c.matches(state)).map(c => c.id)).toEqual([`sketch-import.${cardId}`])
    }
    act(() => useCamStore.getState().closeModal())
    expect((registration.propertiesCards ?? []).some(c => c.matches(useCamStore.getState()))).toBe(false)
  })

  it('has every word in en, de, es and fr', async () => {
    const keys = new Set<MessageKey>()
    for (const g of registration.ribbonGroups ?? []) { keys.add(g.captionKey); for (const a of g.actions) keys.add(a.labelKey) }
    for (const c of registration.propertiesCards ?? []) if (c.titleKey) keys.add(c.titleKey)
    for (const c of registration.commands ?? []) { keys.add(c.labelKey); if (c.helpKey) keys.add(c.helpKey) }
    expect(keys.size).toBeGreaterThanOrEqual(8)
    const english = Object.keys((await import('../../i18n/locales/en/ui2-sketch-import.wo3309')).default)
    for (const lang of ['de', 'es', 'fr']) {
      const words = (await import(`../../i18n/locales/${lang}/ui2-sketch-import.wo3309.ts`)).default as Record<string, string>
      expect(Object.keys(words).sort()).toEqual(english.slice().sort())
      expect(Object.values(words).every(w => w.trim().length > 0)).toBe(true)
    }
    for (const k of keys) expect(resolveMessage(k)).not.toBe(k.slice(k.indexOf(':') + 1))
  })
})

describe('WO-3309 Import card', () => {
  it('reads a DXF into a result per layer, then Import commits it to the open sketch as one step', async () => {
    const port = bindPort()
    openAndMount('import', 'sketch-import-card')
    fireEvent.change(screen.getByTestId('sketch-import-input'), { target: { files: [new File([DRAWING], 'plate.dxf')] } })
    const result = await screen.findByTestId('sketch-import-result')
    expect(within(result).getByTestId('sketch-import-closed').textContent).toBe('3')
    expect(within(result).getByTestId('sketch-import-merged').textContent).toBe('4')
    expect(screen.getByTestId('sketch-import-layer-Cut').textContent).toContain('2')
    expect(screen.getByTestId('sketch-import-layer-Engrave').textContent).toContain('1')
    expect(port.appends).toBe(0)
    fireEvent.click(screen.getByTestId('sketch-import-commit'))
    expect(port.steps).toBe(1)
    expect(port.appends).toBe(1)
    expect(port.sketch().entities.map(e => e.kind).sort()).toEqual(['circle', ...Array(8).fill('line')])
    expect(port.notices.at(-1)).toContain('plate.dxf')
    expect(useCamStore.getState().activeModal).toBeNull()
  })

  it('keeps each drawing layer on its entities through Import, Finish and reopening the sketch', async () => {
    const { camSketchDocumentPort } = await import('../../store')
    const layer = useCamStore.getState().createSketchLayer()
    // WO-3357: a sketch records the part it was opened from, as startNewSketch does; one with no
    // owner is re-homed on a new part at Finish.
    const ownerGeometryId = useCamStore.getState().project.geometry.find(g => g.layers2d?.some(l => l.id === layer.id))?.id
    act(() => useCamStore.getState().setActiveSketch({ ...createBlankSketch(layer.id), ownerGeometryId }))
    bindSketcherDocument(camSketchDocumentPort)
    openAndMount('import', 'sketch-import-card')
    fireEvent.change(screen.getByTestId('sketch-import-input'), { target: { files: [new File([DRAWING], 'plate.dxf')] } })
    await screen.findByTestId('sketch-import-result')
    fireEvent.click(screen.getByTestId('sketch-import-commit'))
    const layersOf = () => useCamStore.getState().activeSketch!.entities
      .filter(e => e.kind !== 'point' && !e.construction).map(e => (e as { layer?: string }).layer)
    const committed = layersOf()
    expect(committed).toHaveLength(9)
    expect(committed.filter(l => l === 'Cut')).toHaveLength(5)
    expect(committed.filter(l => l === 'Engrave')).toHaveLength(4)
    act(() => useCamStore.getState().finishSketch())
    expect(useCamStore.getState().activeSketch).toBeNull()
    const owner = useCamStore.getState().project.geometry.find(g => g.layers2d?.some(l => l.id === layer.id))
    act(() => { useCamStore.getState().openSketchForLayer(layer.id, owner?.id) })
    const reopened = layersOf()
    expect(reopened.filter(l => l === 'Cut')).toHaveLength(5)
    expect(reopened.filter(l => l === 'Engrave')).toHaveLength(4)
    act(() => useCamStore.getState().cancelActiveSketch())
  })

  // Repinned (review A-11): a picture no longer goes straight into the sketch through today's
  // import; the card traces it, shows it, and Import commits it (src/tests/ui2/pictureImport.a11).
  // Other files still go to today's route, which says what it did with them.
  it('keeps a picture in the card for a preview, and passes any other file to today\'s import', async () => {
    bindPort()
    act(() => useUiPrefs.setState({ dxfKeepOrigin: true }))
    const trace = vi.spyOn(sketcherTools, 'importFileIntoSketch').mockResolvedValue(undefined)
    openAndMount('import', 'sketch-import-card')
    const other = new File(['x'], 'notes.txt')
    fireEvent.change(screen.getByTestId('sketch-import-input'), { target: { files: [other] } })
    await waitFor(() => expect(trace).toHaveBeenCalledExactlyOnceWith(other, { keepOrigin: true, traceWidthMm: 100, traceThreshold: 128 }))
    const picture = new File(['png'], 'logo.png')
    fireEvent.change(screen.getByTestId('sketch-import-input'), { target: { files: [picture] } })
    await new Promise(r => setTimeout(r, 50))
    expect(trace).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('sketch-import-card')).not.toBeNull()
    act(() => useUiPrefs.setState({ dxfKeepOrigin: false }))
  })
})

describe('WO-3309 Fit arcs card', () => {
  it('shows the pieces before and after for the layer and Apply writes the fitted loops', () => {
    act(() => useCamStore.setState(s => ({ project: { ...s.project, geometry: [polygonCircleGeometry() as never] } })))
    openAndMount('fitArcs', 'sketch-fit-arcs-card')
    expect(screen.getByTestId('sketch-fit-arcs-before').textContent).toBe('720 lines, 0 arcs')
    expect(screen.getByTestId('sketch-fit-arcs-after').textContent).not.toContain(' 0 arcs')
    fireEvent.click(screen.getByTestId('sketch-fit-arcs-apply'))
    const loops = useCamStore.getState().project.geometry[0].loops!
    expect(loops).toHaveLength(1)
    expect(loops[0].segments?.some(s => s.type === 'arc')).toBe(true)
    expect(useCamStore.getState().activeModal).toBeNull()
  })

  it('fits the open sketch\'s lines into arcs as one undo step', () => {
    const points = polygonCircleGeometry().loops[0].points
    const lifted = liftLoops([{ id: 'c', points, closed: true, type: 'contour', layerId: 'L', area: 0 }])
    const open = { ...createBlankSketch('layer-1'), entities: lifted.entities, constraints: lifted.constraints }
    const port = bindPort(open)
    act(() => useCamStore.setState(s => ({ activeSketch: open, project: { ...s.project, geometry: [] } })))
    openAndMount('fitArcs', 'sketch-fit-arcs-card')
    expect(screen.getByTestId('sketch-fit-arcs-before').textContent).toBe('720 lines, 0 arcs')
    fireEvent.click(screen.getByTestId('sketch-fit-arcs-apply'))
    expect(port.steps).toBe(1)
    // a whole circle of fitted arcs comes back as one circle entity
    expect(port.sketch().entities.map(e => e.kind)).toEqual(['circle'])
    expect(port.cleared, 'the replaced lines leave the selection').toBe(true)
    expect(useCamStore.getState().activeModal).toBeNull()
    act(() => useCamStore.setState({ activeSketch: null }))
  })
})

describe('WO-3309 Derive card', () => {
  it('slices the chosen STL part through the viewport and Project edges arms the Project tool', () => {
    const enterSlicePlaneMode = vi.fn()
    ;(window as unknown as Record<string, unknown>).__cncViewport = { enterSlicePlaneMode }
    act(() => useCamStore.setState(s => ({ project: { ...s.project, geometry: [{ ...polygonCircleGeometry(), id: 'stl-1', name: 'Bracket', format: 'stl' } as never] } })))
    const arm = vi.spyOn(sketcherTools, 'armTool').mockImplementation(() => {})
    openAndMount('derive', 'sketch-derive-card')
    fireEvent.click(screen.getByTestId('sketch-derive-slice'))
    expect(enterSlicePlaneMode).toHaveBeenCalledOnce()
    expect(enterSlicePlaneMode.mock.calls[0][0]).toBe('stl-1')
    fireEvent.click(screen.getByTestId('sketch-derive-project'))
    expect(arm).toHaveBeenCalledExactlyOnceWith('project')
    delete (window as unknown as Record<string, unknown>).__cncViewport
  })
})

describe('WO-3309 Export card', () => {
  it('exports DXF and SVG and prints with the chosen paper, orientation and scale', () => {
    const dxfOut = vi.spyOn(sketcherTools, 'exportSketchDxf').mockResolvedValue(undefined)
    const svgOut = vi.spyOn(sketcherTools, 'exportSketchSvg').mockResolvedValue(undefined)
    const print = vi.spyOn(sketcherTools, 'printSketch').mockImplementation(() => {})
    openAndMount('export', 'sketch-export-card')
    fireEvent.click(screen.getByTestId('sketch-export-dxf'))
    fireEvent.click(screen.getByTestId('sketch-export-svg'))
    fireEvent.change(within(screen.getByTestId('sketch-export-paper')).getByRole('combobox'), { target: { value: 'A4' } })
    fireEvent.click(within(screen.getByTestId('sketch-export-orientation')).getByRole('radio', { name: resolveMessage('ui2-sketch-import.wo3309:landscape') }))
    fireEvent.click(within(screen.getByTestId('sketch-export-scale')).getByRole('radio', { name: resolveMessage('ui2-sketch-import.wo3309:fitToPage') }))
    fireEvent.click(screen.getByTestId('sketch-export-print'))
    const name = dxfOut.mock.calls[0][0]
    expect(name).toBeTruthy()
    expect(svgOut).toHaveBeenCalledExactlyOnceWith(name)
    expect(print).toHaveBeenCalledExactlyOnceWith(name, { paper: 'A4', orientation: 'landscape', scale: 'fit' })
  })
})

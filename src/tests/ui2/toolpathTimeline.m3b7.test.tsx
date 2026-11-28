// @vitest-environment jsdom
//
// M3 B7 round 4 (the owner's drive with the Full Suite sample, 10-31): the Toolpath strip is the job
// timeline (option A): one bar per operation as long as its run time, grey until generated, a
// press selects, names that do not fit are counted as "+n more", then the total, how many are
// generated and Generate all. While toolpaths generate it says which operation is computing and
// how far, how many of the run are done and for how long; a failed operation's bar is red and
// pressing it shows why; the run's summary stays until the next action. The status pill shows no
// Design tool hint outside Design, and a stock picked in Toolpath gets the kit stock card.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Operation, Setup } from '../../types'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v),
  removeItem: (k: string) => memory.delete(k), clear: () => memory.clear(),
} })

const { useCamStore } = await import('../../store')
const { OpStrip } = await import('../../ui2/toolpath/OpStrip')
const { OperationsSection } = await import('../../ui2/toolpath/OperationsSection')
const { ConsolePill } = await import('../../ui2/home/ConsolePill')
const { registration: toolpathRegistration } = await import('../../ui2/toolpath/registration')
// the run tracker is new: without it the tests fail at their expects, not at load
const RUN = '../../ui2/toolpath/generationRun'
const runModule = await import(/* @vite-ignore */ RUN).catch(() => ({})) as Partial<typeof import('../../ui2/toolpath/generationRun')>

const op = (id: string, extra: Partial<Operation> = {}) =>
  ({ id, name: id.toUpperCase(), type: 'pocket', enabled: true, status: 'pending', toolId: 'none', params: {}, ...extra }) as unknown as Operation
const setup = (operations: Operation[]) => ({
  id: 's1', name: 'Setup 1', notes: '', operations,
  stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
  wcs: { id: 'wcs-s1', label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 0 },
    xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 }, originBinding: { kind: 'manual' } },
}) as unknown as Setup

function seed(operations: Operation[]): void {
  const s = useCamStore.getState()
  useCamStore.setState({
    toolpathBatch: null, consoleEvents: [],
    project: { ...s.project, setups: [setup(operations)], activeSetupId: 's1', activeOperationId: null, beds: undefined },
  })
  useCamStore.getState().setWorkspace('cam')
  useCamStore.getState().setViewerMode('toolpath')
}
function patchOps(patch: Record<string, Partial<Operation>>): void {
  const s = useCamStore.getState()
  useCamStore.setState({ project: { ...s.project, setups: s.project.setups.map(x => ({ ...x, operations: x.operations.map(o => ({ ...o, ...(patch[o.id] ?? {}) })) })) } })
}
const three = () => [op('a', { status: 'ready', estimatedCutTimeMs: 60_000 }), op('b', { estimatedCutTimeMs: 120_000 }), op('c')]

beforeEach(() => { runModule.resetGenerationRun?.() })
afterEach(() => { cleanup() })

describe('M3 B7 the job timeline', () => {
  it('draws one bar per operation as long as its run time, grey until generated, with the total', () => {
    seed(three())
    render(<OpStrip />)
    const bar = (id: string) => screen.getByTestId(`ui2-opstrip-${id}`)
    // C has no estimate yet: it counts as the mean of the known ones (90 s)
    expect(['a', 'b', 'c'].map(id => bar(id).style.getPropertyValue('--seg-w')), 'widths by run time, in seconds').toEqual(['60', '120', '90'])
    expect(['a', 'b', 'c'].map(id => bar(id).getAttribute('data-state'))).toEqual(['ready', 'pending', 'pending'])
    expect(screen.queryByTestId('ui2-timeline-total')?.textContent, 'the job total').toBe('4:30')
    expect(screen.getByTestId('ui2-opstrip-sum').textContent).toBe('1 of 3 generated')
    expect(screen.queryByTestId('ui2-opstrip-generate-all'), 'Generate all at the end').not.toBeNull()
  })

  it('a press on a bar selects that operation, and the time reads where it starts', () => {
    seed(three())
    render(<OpStrip />)
    fireEvent.click(screen.getByTestId('ui2-opstrip-b'))
    expect(useCamStore.getState().project.activeOperationId).toBe('b')
    expect(screen.getByTestId('ui2-opstrip-b').getAttribute('aria-pressed')).toBe('true')
    expect(screen.queryByTestId('ui2-timeline-time')?.textContent, 'B starts after A').toBe('1:00')
  })

  it('names that do not fit their bar are counted as "+n more"', () => {
    seed(three())
    const wide = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollWidth')
    Object.defineProperty(HTMLElement.prototype, 'scrollWidth', { configurable: true, get(this: HTMLElement) { return this.dataset.opName === 'b' || this.dataset.opName === 'c' ? 200 : 0 } })
    try {
      render(<OpStrip />)
      expect(screen.queryByTestId('ui2-timeline-more')?.textContent).toBe('+2 more')
    } finally {
      if (wide) Object.defineProperty(HTMLElement.prototype, 'scrollWidth', wide)
      else delete (HTMLElement.prototype as { scrollWidth?: number }).scrollWidth
    }
  })
})

describe('M3 B7 the timeline while toolpaths generate', () => {
  it('names the operation computing with its share, counts the run, fills its bar, then sums the run up', () => {
    seed(three())
    render(<OpStrip />)
    act(() => {
      useCamStore.setState({ toolpathBatch: { id: 'run-1', total: 2, completed: 0 } })
      patchOps({ b: { status: 'computing', progress: 0.42 }, c: { status: 'computing' } })
    })
    // WO-3375 repin: what is computing, how far, the count and the time are on the one progress card
    // (src/tests/ui2/longJobs.wo3375.test.tsx); the strip keeps the bars and the summary
    expect(screen.queryByTestId('ui2-timeline-run'), 'no second progress surface on the strip').toBeNull()
    expect(screen.queryByTestId('ui2-timeline-fill-b')?.style.getPropertyValue('--fill'), 'B\'s bar fills as it goes').toBe('42%')
    act(() => {
      patchOps({ b: { status: 'ready', progress: undefined }, c: { status: 'error', progress: undefined, errorMessage: 'The tool is wider than the pocket.' } })
      useCamStore.setState({ toolpathBatch: null })
    })
    expect(screen.queryByTestId('ui2-timeline-run')).toBeNull()
    expect(screen.queryByTestId('ui2-timeline-summary')?.textContent, 'the run in one line').toMatch(/^1 generated in \d+:\d\d, 1 error$/)
    expect(screen.getByTestId('ui2-opstrip-c').getAttribute('data-state'), 'a failed operation is red').toBe('error')
    // pressing the red bar selects it: the summary gives way to why it failed
    fireEvent.click(screen.getByTestId('ui2-opstrip-c'))
    expect(screen.queryByTestId('ui2-timeline-summary')).toBeNull()
    expect(screen.queryByTestId('ui2-timeline-error')?.textContent).toBe('C: The tool is wider than the pocket.')
  })

  it('a tree row shows its share while it computes', () => {
    seed(three())
    patchOps({ b: { status: 'computing', progress: 0.42 } })
    render(<OperationsSection />)
    expect(screen.getByTestId('ui2-op-b').textContent).toContain('42%')
  })
})

describe('M3 B7 the status pill belongs to the workspace', () => {
  it('a Design tool hint shows in Design only; in Toolpath the pill shows the latest line for every workspace', () => {
    seed(three())
    act(() => {
      useCamStore.getState().addConsoleEvent({ source: 'app', severity: 'info', message: 'Opened Full Suite' })
      useCamStore.getState().addConsoleEvent({ source: 'workbench', severity: 'info', message: 'Fillet: select edges in the viewport.' })
    })
    render(<ConsolePill />)
    expect(screen.getByTestId('ui2-console-pill').textContent, 'Toolpath').toContain('Opened Full Suite')
    act(() => useCamStore.getState().setWorkspace('part'))
    expect(screen.getByTestId('ui2-console-pill').textContent, 'Design').toContain('Fillet: select edges in the viewport')
  })
})

describe('M3 B7 the stock card in Toolpath', () => {
  it('a picked Auto Stock shows the kit card of the setup that cuts it, not the old Properties form', () => {
    // W3: the stock is edited only in its setup's card, so a picked stock opens that card
    seed(three())
    const s = useCamStore.getState()
    useCamStore.setState({ project: { ...s.project,
      setups: s.project.setups.map(x => ({ ...x, wcs: { ...x.wcs, stockId: 'auto-1' } })),
      sceneStock: { ...s.project.sceneStock, autoStocks: [{ id: 'auto-1', name: 'Auto Stock 1', autoOffsetXY: 2, autoOffsetZTop: 1 }] } } })
    useCamStore.setState({ viewer: { ...useCamStore.getState().viewer, selectedStockId: 'auto-1' } })
    const reg = toolpathRegistration.propertiesCards?.find(c => c.workspace === 'toolpath' && c.kind === 'stock')
    expect(reg?.matches(useCamStore.getState()), 'a Toolpath card for a picked stock').toBe(true)
    const Component = reg!.Component
    render(<Component />)
    // WO-3384 repin (spec 6.6, the old look not a behaviour): Auto / Fixed is a Segmented (radio), no longer choice chips
    expect(screen.getByTestId('setup-stock-kind-auto').getAttribute('aria-checked')).toBe('true')
    expect(screen.getByTestId('setup-stock-name').querySelector('input')!.value).toBe('Auto Stock 1')
  })
})

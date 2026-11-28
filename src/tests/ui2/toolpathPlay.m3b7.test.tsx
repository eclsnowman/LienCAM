// @vitest-environment jsdom
//
// M3 B7: Simulate folds into Toolpath as Play mode (the owner's ruling, 10-30): one click on the
// operation being edited plays it in place (its card stays, the strip becomes playback); Play
// mode runs the whole job. Play is the simulate workspace, inside the Toolpath tab, so the one
// SimulationPanel clock plays it; these tests stand a fake clock behind simController.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportedGeometry, Operation, PhysicalStock, Setup, Tool } from '../../types'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v),
  removeItem: (k: string) => memory.delete(k), clear: () => memory.clear(),
} })

const { useCamStore } = await import('../../store')
const sim = await import('../../components/simulation/simController')
// without Play mode the module is missing: every test then fails at its first expect, not at load
const PLAY_MODULE = '../../ui2/toolpath/play'
const play = await import(/* @vite-ignore */ PLAY_MODULE).catch(() => ({}) as Partial<typeof import('../../ui2/toolpath/play')>) as typeof import('../../ui2/toolpath/play')
const hasPlay = () => expect(typeof play.playOperation, 'Play mode (src/ui2/toolpath/play.ts)').toBe('function')
const card = await import('../../ui2/operation-card')
const { OperationPropertiesCard } = await import('../../ui2/operation-card/OperationCard')
const { registration: opCardRegistration } = await import('../../ui2/operation-card/registration')
const { registration: toolpathRegistration } = await import('../../ui2/toolpath/registration')
const { TOOLPATH_COMMANDS } = await import('../../ui2/toolpath/commands')
const { OpStrip } = await import('../../ui2/toolpath/OpStrip')
const { OperationsSection } = await import('../../ui2/toolpath/OperationsSection')
const { PanelSlot } = await import('../../ui2/shell/cards')
const { frameMetrics } = await import('../../ui2/shell/layout')
const { panelPrefs } = await import('../../ui2/shell/prefs')
const { resolveMessage } = await import('../../notices')

const stock = { id: 'stock-1', name: 'Stock 1', mode: 'explicit',
  bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 100, y: 80, z: 20 }, size: { x: 100, y: 80, z: 20 }, center: { x: 50, y: 40, z: 10 } },
  position: { x: 0, y: 0, z: 0 } } as PhysicalStock
const drill = { fluteLength: 25, shankDiameter: 6, overallLength: 60, numberOfFlutes: 2, id: 'drill', name: '5 mm drill', type: 'drill', diameter: 5, angleFromAxisDeg: 59 } as unknown as Tool
const circle = (cx: number, cy: number, r: number) => Array.from({ length: 48 }, (_, i) => ({ x: cx + r * Math.cos(i * Math.PI / 24), y: cy + r * Math.sin(i * Math.PI / 24) }))
const part = { id: 'part-1', name: 'Part.svg', filename: 'Part.svg', loaded: true, type: 'curves_2d', format: 'svg', stockId: stock.id,
  boundingBox: stock.bounds, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
  loops: [{ id: 'hole', closed: true, type: 'circle', area: Math.PI * 16, points: circle(60, 40, 4), circle: { cx: 60, cy: 40, r: 4 } }] } as unknown as ImportedGeometry

const move = { type: 'linear', from: { x: 0, y: 0, z: 5 }, to: { x: 1, y: 0, z: 5 } }
const op = (id: string, status: Operation['status'], moves = 1) =>
  ({ id, name: id.toUpperCase(), type: 'drill', enabled: true, status, toolId: 'drill', params: {}, toolpathMoves: Array.from({ length: moves }, () => move) }) as unknown as Operation

const computeOperationToolpath = vi.fn()

function seed(operations: Operation[]): void {
  const setup = { id: 'setup-1', name: 'Setup 1', notes: '', operations,
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
    wcs: { id: 'wcs-1', label: 'G54', fixtureOffset: 54, stockId: stock.id, origin: { x: 0, y: 0, z: 20 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
      originBinding: { kind: 'stock_corner', stockId: stock.id, cornerIndex: 4 } },
  } as unknown as Setup
  useCamStore.setState({ toolLibrary: [drill], computeOperationToolpath,
    project: { ...useCamStore.getState().project, setups: [setup], activeSetupId: setup.id, activeOperationId: null, stocks: [stock], geometry: [part] } })
  useCamStore.getState().setWorkspace('cam')
  useCamStore.getState().setViewerMode('toolpath')
}

type Fake = { [K in keyof import('../../components/simulation/simController').SimActions]: ReturnType<typeof vi.fn> }
function armClock(): Fake {
  const fake: Fake = {
    play: vi.fn(), pause: vi.fn(), rewind: vi.fn(), skipEnd: vi.fn(), seek: vi.fn(), setSpeedIdx: vi.fn(),
    setTrailMode: vi.fn(), setTrailSeconds: vi.fn(), setStockSim: vi.fn(),
  }
  sim.publishSimActions(fake)
  return fake
}
/** What the panel publishes once it has built frames for these operations. */
const framesFor = (...ids: string[]) => sim.publishSimState({
  idle: false, totalMs: ids.length * 1000,
  ops: ids.map((id, i) => ({ id, name: id, startMs: i * 1000, endMs: (i + 1) * 1000 })),
})
const flush = () => act(async () => { await Promise.resolve() })

beforeEach(() => { sim.resetSimController(); computeOperationToolpath.mockClear() })
afterEach(() => {
  cleanup()
  if (play.getPlayScope?.() != null) play.exitPlayMode()
  sim.resetSimController()
  card.cancelOperationCreate()
})

describe('M3 B7 one click plays the operation being edited, in place', () => {
  it('selects it, enters Play inside the Toolpath tab and plays it once its frames are built', async () => {
    hasPlay()
    seed([op('a', 'ready'), op('b', 'ready')])
    const clock = armClock()
    framesFor('a', 'b') // the strip still holds the whole job: not what was asked for
    play.playOperation('setup-1', 'b')
    await flush()
    expect(useCamStore.getState().project.activeOperationId).toBe('b')
    expect(useCamStore.getState().viewer.mode).toBe('simulation')
    expect(play.getPlayScope()).toEqual({ kind: 'operation', opId: 'b' })
    expect(clock.play).not.toHaveBeenCalled()
    framesFor('b')
    expect(clock.rewind).toHaveBeenCalledTimes(1)
    expect(clock.play).toHaveBeenCalledTimes(1)
    framesFor('b', 'b') // a later rebuild does not start it again
    framesFor('b')
    expect(clock.play).toHaveBeenCalledTimes(1)
  })

  it('generates an operation that was never generated, then plays it (rule 11: it can, so it does)', async () => {
    hasPlay()
    seed([op('a', 'pending', 0)])
    const clock = armClock()
    play.playOperation('setup-1', 'a')
    expect(computeOperationToolpath).toHaveBeenCalledWith('setup-1', 'a')
    // frames for it while it is still being generated are not the ones to play
    useCamStore.setState(s => ({ project: { ...s.project, setups: s.project.setups.map(st => ({ ...st, operations: [op('a', 'computing')] })) } }))
    framesFor('a')
    expect(clock.play).not.toHaveBeenCalled()
    // generated: the store has its moves, the panel publishes its frames
    useCamStore.setState(s => ({ project: { ...s.project, setups: s.project.setups.map(st => ({ ...st, operations: [op('a', 'ready')] })) } }))
    framesFor('a')
    expect(clock.play).toHaveBeenCalledTimes(1)
  })

  it('the operation card has the Play button, and the card stays in Play while that operation plays', async () => {
    hasPlay()
    seed([])
    act(() => card.requestOperationCreate('drill'))
    let draft = card.editDraft(card.useOperationCreateTarget.getState()!, 'toolId', 'drill')
    draft = card.editDraft(draft, 'params.geometryId', 'part-1')
    draft = card.selectDraftLoops(draft, ['hole'])
    const made = card.createFromDraft(draft)
    expect(made.ok).toBe(true)
    act(() => card.cancelOperationCreate())
    const stored = useCamStore.getState().project.setups[0].operations[0]
    act(() => useCamStore.getState().setActiveOperation(stored.id))
    render(<OperationPropertiesCard />)
    const button = screen.getByTestId('operation-card-play')
    expect(button.getAttribute('aria-label') ?? button.textContent).toContain(resolveMessage('ui2-operation-card.wo3295:card.play'))
    const playing = opCardRegistration.propertiesCards!.find(c => c.id === 'operation-card.playing')!
    expect(playing.workspace).toBe('simulate')
    expect(playing.matches(useCamStore.getState())).toBe(false)
    fireEvent.click(button)
    await flush()
    expect(play.getPlayScope()).toEqual({ kind: 'operation', opId: stored.id })
    expect(useCamStore.getState().viewer.mode).toBe('simulation')
    expect(playing.matches(useCamStore.getState())).toBe(true)
    // its order puts it ahead of the Simulation card (100)
    expect(playing.order).toBeLessThan(100)
  })
})

describe('M3 B7 Play mode runs the whole job', () => {
  it('clears the selection, plays every enabled operation from the start, and Back restores it', async () => {
    hasPlay()
    seed([op('a', 'ready'), { ...op('off', 'ready'), enabled: false } as Operation, op('b', 'ready')])
    useCamStore.getState().setActiveOperation('b')
    const clock = armClock()
    framesFor('b') // the strip still holds the one selected operation
    play.enterPlayMode()
    await flush()
    expect(useCamStore.getState().project.activeOperationId).toBeNull()
    expect(useCamStore.getState().viewer.mode).toBe('simulation')
    expect(clock.play).not.toHaveBeenCalled()
    framesFor('a', 'b')
    expect(clock.rewind).toHaveBeenCalledTimes(1)
    expect(clock.play).toHaveBeenCalledTimes(1)
    sim.publishSimState({ playing: true })
    play.exitPlayMode()
    expect(clock.pause).toHaveBeenCalledTimes(1)
    expect(useCamStore.getState().viewer.mode).toBe('toolpath')
    expect(useCamStore.getState().project.activeOperationId).toBe('b')
    expect(play.getPlayScope()).toBeNull()
  })

  it('leaving Play by another route forgets what was playing and stops waiting', async () => {
    hasPlay()
    seed([op('a', 'ready')])
    const clock = armClock()
    play.enterPlayMode()
    useCamStore.getState().setViewerMode('toolpath')
    expect(play.getPlayScope()).toBeNull()
    framesFor('a')
    expect(clock.play).not.toHaveBeenCalled()
  })
})

describe('M3 B7 registration', () => {
  it('the Toolpath ribbon stays the M1 picture; the strip has Play job, and the way back is the Toolpaths | Simulate switch (M3 B12)', async () => {
    hasPlay()
    const groups = toolpathRegistration.ribbonGroups ?? []
    expect(groups.filter(g => g.workspace === 'toolpath').map(g => g.id)).toEqual(['toolpath-2d', 'toolpath-3d', 'toolpath-generate'])
    // M3 B12: the Play ribbon's own Back to Toolpath group gave way to the switch first in both ribbons
    expect(groups.find(g => g.id === 'toolpath-play-exit')).toBeUndefined()
    const commands = new Map(TOOLPATH_COMMANDS.map(c => [c.id, c]))
    expect(commands.get('toolpath.playJob')?.run).toBe(play.enterPlayMode)
    expect(commands.get('toolpath.exitPlay')?.run).toBe(play.exitPlayMode)
    // the strip's Play, where the playback strip has its own
    seed([op('a', 'ready'), op('b', 'ready')])
    armClock()
    render(<OpStrip />)
    const button = screen.getByTestId('ui2-opstrip-play')
    expect(button.getAttribute('aria-label') ?? button.textContent).toContain('Play job')
    fireEvent.click(button)
    await flush()
    expect(play.getPlayScope()).toEqual({ kind: 'job', restoreOpId: null })
    expect(useCamStore.getState().viewer.mode).toBe('simulation')
  })

  it('in Play the tree rows show cut times, the one under the playhead how far it is, and passed ones done', () => {
    hasPlay()
    seed([{ ...op('a', 'ready'), estimatedCutTimeMs: 84_000 } as Operation, { ...op('b', 'ready'), estimatedCutTimeMs: 252_000 } as Operation])
    expect(play.formatPlayTime(84_000)).toBe('1:24')
    expect(play.formatPlayTime(3_725_000)).toBe('1:02:05')
    useCamStore.getState().setViewerMode('simulation')
    sim.publishSimState({ idle: false, totalMs: 336_000, positionMs: 84_000 + 139_000,
      ops: [{ id: 'a', name: 'A', startMs: 0, endMs: 84_000 }, { id: 'b', name: 'B', startMs: 84_000, endMs: 336_000 }] })
    render(<OperationsSection />)
    const rowA = screen.getByTestId('ui2-op-a'), rowB = screen.getByTestId('ui2-op-b')
    expect(rowA.textContent).toContain('1:24')
    expect(rowB.textContent).toContain('2:19 / 4:12')
    expect(screen.getByTestId('ui2-setup-setup-1').textContent).toContain('5:36')
    cleanup()
    useCamStore.getState().setViewerMode('toolpath')
    render(<OperationsSection />)
    expect(screen.getByTestId('ui2-op-b').textContent).not.toContain('4:12')
  })

  it('Play job needs an operation to play, with the reason Generate all already gives', () => {
    hasPlay()
    seed([])
    const job = TOOLPATH_COMMANDS.find(c => c.id === 'toolpath.playJob')!
    expect(job.availability({} as never)).toEqual({ ready: false, reason: 'ui2-toolpath-post.wo3296:reasonNoOperations' })
    seed([op('a', 'ready')])
    expect(job.availability({} as never)).toEqual({ ready: true })
  })
})

describe('M3 B7 the folded Browser rail', () => {
  it('shows each setup and the active setup operations, the selected one marked, and a press selects it', () => {
    seed([op('a', 'ready'), op('b', 'ready')])
    useCamStore.getState().setActiveOperation('b')
    panelPrefs.set('toolpath', 'browser', { folded: true })
    render(<PanelSlot side="browser" workspace="toolpath" metrics={frameMetrics(1440, 900)} logicalWidth={1440} testId="slot">{() => <OperationsSection />}</PanelSlot>)
    expect(screen.queryByTestId('slot-rail-item-setup-setup-1')?.getAttribute('aria-label'), 'the setup on the rail').toBe('Setup 1')
    expect(screen.getByTestId('slot-rail-item-a').getAttribute('aria-label')).toBe('A')
    expect(screen.getByTestId('slot-rail-item-b').getAttribute('aria-current')).toBe('true')
    expect(screen.getByTestId('slot-rail-item-a').getAttribute('aria-current')).toBeNull()
    fireEvent.click(screen.getByTestId('slot-rail-item-a'))
    expect(useCamStore.getState().project.activeOperationId).toBe('a')
    panelPrefs.set('toolpath', 'browser', { folded: false })
  })
})

describe('the folded Browser rail while an operation computes (the owner 11-02 3D job walk)', () => {
  it('a progress write does not rebuild the rail: one commit per write, not a second for the panel', async () => {
    const { Profiler } = await import('react')
    seed([{ ...op('a', 'computing'), progress: 0 } as Operation, op('b', 'ready')])
    let commits = 0
    render(<Profiler id="slot" onRender={() => { commits++ }}>
      <PanelSlot side="browser" workspace="toolpath" metrics={frameMetrics(1440, 900)} logicalWidth={1440} testId="slot">{() => <OperationsSection />}</PanelSlot>
    </Profiler>)
    await flush()
    commits = 0
    // a 3D compute writes its progress many times a second; each write is one store change
    for (let i = 1; i <= 20; i++) {
      await act(async () => { useCamStore.getState().updateOperation('setup-1', 'a', { progress: i / 20 } as Partial<Operation>) })
    }
    // before the fix each write gave a new rail and the panel slot committed again for it
    // (the run of nested commits that hit "Maximum update depth exceeded" on the knob sample)
    expect(commits).toBeLessThanOrEqual(20)
  })
})

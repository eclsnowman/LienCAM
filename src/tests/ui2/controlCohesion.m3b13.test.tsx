// Owner 2026-11-09 9:01 AM CT: Intended stock joins the shared Show rows.
// @vitest-environment jsdom
// Owner 2026-11-09 8:21 AM CT: retain the rail/cube; move layer toggles into Show.
// These integration checks exercise the existing camera, preference and fit handlers.
// The B13 work-offset note and Connect behavior are retained.
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { CNCViewport } from '../../lib/viewport/CNCViewport'
import { typedMock } from '../support/typedMock'

type Spies = Record<string, ReturnType<typeof vi.fn>>
const harness = vi.hoisted(() => {
  const instances: Spies[] = []
  class FakeViewport {
    renderToolpath = vi.fn()
    setToolMarkerPosition = vi.fn()
    dispose = vi.fn()
    setStockVisible = vi.fn()
    setWorkpieceVisible = vi.fn()
    setMachineVisible = vi.fn()
    showToolMarker = vi.fn()
    setActiveToolpathSegment = vi.fn()
    setMachinePreviewCoordinateFrame = vi.fn()
    fitToolpath = vi.fn()
    fitToolpathPreservingView = vi.fn()
    fitProgramPointsPreservingView = vi.fn(() => true)
    fitBoundsPreservingView = vi.fn()
    setIntendedStock = vi.fn()
    setToolpathVisible = vi.fn()
    addModelBody = vi.fn()
    removeSTL = vi.fn()
    updateToolGeometry = vi.fn()
    setWorkpieceInProgramFrame = vi.fn()
    setCameraView = vi.fn()
    setOrbitFocus = vi.fn()
    getCamera = vi.fn(() => ({ quaternion: { x: 0, y: 0, z: 0, w: 1 } }))
    saveCameraState = vi.fn(() => ({ position: { x: 0, y: 0, z: 1 }, target: { x: 0, y: 0, z: 0 }, zoom: 1 }))
    restoreCameraState = vi.fn()
    constructor() { instances.push(this as unknown as Spies) }
  }
  return { instances, FakeViewport, connect: vi.fn<(kind: string, baud?: number) => Promise<void>>() }
})

vi.mock('../../lib/viewport/CNCViewport', () => typedMock<typeof import('../../lib/viewport/CNCViewport')>({
  CNCViewport: harness.FakeViewport as unknown as typeof CNCViewport,
}))
vi.mock('../../lib/machine/machineSession', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/machine/machineSession')>()
  return typedMock<typeof import('../../lib/machine/machineSession')>({ ...actual, connectMachine: harness.connect })
})

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    get length() { return mem.size },
    clear: () => mem.clear(),
    getItem: (k: string) => mem.get(k) ?? null,
    key: (i: number) => Array.from(mem.keys())[i] ?? null,
    removeItem: (k: string) => { mem.delete(k) },
    setItem: (k: string, v: string) => { mem.set(k, String(v)) },
  } satisfies Storage,
  configurable: true,
})
Object.defineProperty(globalThis, 'requestAnimationFrame', { value: vi.fn(() => 1), configurable: true })
Object.defineProperty(globalThis, 'cancelAnimationFrame', { value: vi.fn(), configurable: true })

const { ProgramPreview, REMAINING_PATH_PREF_KEY, TOOL_FOLLOW_PREF_KEY } = await import('../../components/machine/ProgramPreview')
const { ControlPage } = await import('../../components/machine/ControlPage')
const { useMachineControl } = await import('../../store/machineControlStore')
const { useUiPrefs } = await import('../../store/uiPrefs')
const { usePreviewLayers } = await import('../../store/slices/control')


/** An element that must be there: a missing one fails at this expectation, not inside a query. */
function need(testId: string): HTMLElement {
  const el = screen.queryByTestId(testId)
  expect(el, testId).not.toBeNull()
  return el as HTMLElement
}

/** The program-start reader (a module of this change), loaded inside the test that needs it. */
async function reader() {
  // a computed path: the file is resolved when the test runs, so its absence fails here, not at load
  const path = ['..', '..', 'ui2', 'control', 'programMismatch'].join('/')
  const mod = await (import(/* @vite-ignore */ path) as Promise<typeof import('../../ui2/control/programMismatch')>).catch(() => null)
  expect(mod, 'the program-start reader').not.toBeNull()
  return mod!
}

const PROGRAM = 'G90 G17 G21\nG55\n(S99 in a comment is not a speed)\nT1 M6\nS18000 M3\nG0 Z5\nG0 X0 Y0\nG1 Z-1 F300\nG1 X40 Y0 F800\nM30\n'

function mountPreview(programText = PROGRAM) {
  useMachineControl.setState({
    programText,
    programContext: null,
    job: { ...useMachineControl.getState().job, name: 'pocket.nc' },
    connectionPhase: 'disconnected',
    activeWcs: 'G54',
  })
  render(<ProgramPreview />)
  return harness.instances[harness.instances.length - 1]
}

beforeEach(() => {
  cleanup()
  mem.clear()
  harness.instances.length = 0
  harness.connect.mockReset()
  usePreviewLayers.setState({ toolpath: true, model: false })
  useUiPrefs.setState({ collapsedPropsGroups: {}, machineSpindleRpm: 10000 })

})
afterEach(() => { cleanup();  })

describe('M1: the Control preview keeps its permanent rail, layers and cube', () => {
  it('keeps the shared cube beside the permanent TOP/FRT/RGT/ISO rail', async () => {
    const vp = mountPreview()
    await act(async () => {})
    expect(document.querySelector('.control-preview-view-rail')).not.toBeNull()
    const cube = need('control-preview-cube')
    expect(cube.getAttribute('data-kit')).toBe('ViewCube')
    const top = cube.querySelector<HTMLButtonElement>('.kit-viewcube-face[data-view="top"]')!
    fireEvent.click(top)
    expect(vp.setCameraView).toHaveBeenLastCalledWith('top')
  })

  it('names every cube face in a tooltip', async () => {
    mountPreview()
    await act(async () => {})
    const faces = [...need('control-preview-cube').querySelectorAll<HTMLElement>('.kit-viewcube-face')]
    expect(faces).toHaveLength(6)
    for (const face of faces) expect(face.getAttribute('data-tooltip') ?? '', face.dataset.view).toMatch(/\S/)
    expect(faces.find(f => f.dataset.view === 'top')?.getAttribute('data-tooltip')).toBe('Top view')
  })

  it.each([PROGRAM, ''])('keeps layers in shared Show rows, with no duplicate camera bar (program=%s)', async program => {
    mountPreview(program)
    await act(async () => {})
    const row = need('control-layer-row')
    expect(row.querySelector('[data-row]')).toBeNull()
    const show = need('control-preview-show')
    fireEvent.click(show.querySelector('.kit-showcard-header')!)
    expect([...show.querySelectorAll<HTMLElement>('.kit-showcard-options [data-row]')].map(r => r.dataset.row)).toEqual(['stock', 'toolpath', 'grid', 'intendedStock'])
    expect(row.querySelector('[data-testid="program-preview-grid-label"]')).not.toBeNull()
    // Owner 2026-11-09: the existing Show rows own layers and the move legend.
    expect(screen.getAllByTestId('control-preview-show')).toHaveLength(1)
    expect(screen.getAllByTestId('control-layer-row')).toHaveLength(1)
    expect(screen.queryByTestId('control-preview-camera-bar')).toBeNull()
  })

  it('calls the existing view, follow, remaining and fit handlers from the labeled rail', async () => {
    const vp = mountPreview()
    await act(async () => {})
    const buttons = [...need('control-preview-rail').querySelectorAll<HTMLButtonElement>('button')]
    expect(buttons.map(b => b.textContent)).toEqual(['TOP', 'FRT', 'RGT', 'ISO', 'FOL', 'ALL', 'MCH', 'PGM'])
    for (const view of ['top', 'front', 'right', 'iso']) {
      fireEvent.click(need(`control-preview-view-${view}`))
      expect(vp.setCameraView).toHaveBeenLastCalledWith(view)
    }
    fireEvent.click(need('control-preview-remaining-path'))
    expect(useUiPrefs.getState().collapsedPropsGroups[REMAINING_PATH_PREF_KEY]).toBe(true)
    expect(need('control-preview-remaining-path').textContent).toBe('REM')
    fireEvent.click(need('control-preview-remaining-path'))
    expect(useUiPrefs.getState().collapsedPropsGroups[REMAINING_PATH_PREF_KEY]).toBe(false)
    fireEvent.click(need('control-preview-tool-follow'))
    expect(useUiPrefs.getState().collapsedPropsGroups[TOOL_FOLLOW_PREF_KEY]).toBe(true)
    fireEvent.click(need('control-preview-fit-program'))
    expect(vp.fitProgramPointsPreservingView).toHaveBeenCalled()
    // The default sample machine supplies its declared table bounds.
    expect(need('control-preview-fit-machine').getAttribute('aria-disabled')).toBeNull()
    fireEvent.click(need('control-preview-fit-machine'))
    expect(vp.fitBoundsPreservingView).toHaveBeenCalled()
  })
})

describe('M3 B13: the program-vs-machine note', () => {
  it('reads the program\'s own start: its first offset word, comments skipped', async () => {
    const { programStart } = await reader()
    expect(programStart(PROGRAM)).toEqual({ wcs: 'G55' })
    expect(programStart('G0 X0\nG1 X1 F100\n')).toEqual({ wcs: null })
    expect(programStart('(G56) G0 X0\nS 12000.5 M3\nG57\n')).toEqual({ wcs: 'G57' })
    expect(programStart('G54.1 P2\nG0 X0\n').wcs).toBeNull()
    // packed words (no spaces) still name the offset; S words do not affect it
    expect(programStart('N10G21G90G55\nG0X0Y0\n').wcs).toBe('G55')
    expect(programStart('M5 S0\nG55\nM3 S18000\n')).toEqual({ wcs: 'G55' })
  })

  // Architect 11-18 (owner: no prose under rows): the sentence moved to the program's work-offset
  // button (amber mark + tooltip) and Cycle Start's console line (wcsMismatchIndicator.obs).
  it('writes no work-offset note under the preview when the program cuts in another offset', async () => {
    mountPreview()
    await act(async () => {})
    expect(screen.queryByTestId('control-program-mismatch')).toBeNull()
    expect(document.body.textContent).not.toContain('This program cuts in G55; G54 is active now.')
    const { programWcsMismatchSentence } = await reader()
    expect(programWcsMismatchSentence(PROGRAM, 'G54')).toBe('This program cuts in G55; G54 is active now.')
  })

  it('says nothing when they agree, or when the program names no offset and no speed', async () => {
    useUiPrefs.setState({ machineSpindleRpm: 18000 })
    useMachineControl.setState({ activeWcs: 'G55' })
    render(<ProgramPreview />)
    useMachineControl.setState({ programText: PROGRAM, activeWcs: 'G55', job: { ...useMachineControl.getState().job, name: 'pocket.nc' } })
    await act(async () => {})
    expect(screen.queryByTestId('control-program-mismatch')).toBeNull()
    const { programMismatch } = await reader()
    expect(programMismatch({ wcs: null }, 'G54')).toBeNull()
  })

  // Owner owner note, 2026-11-07 7:33 AM Central: "My machine can go up to 24000rpm. Whats the problem?"
  // The program's S word is independent of the manual Spindle card speed.
  it('shows no notice when program S differs from the manual Spindle card', async () => {
    mountPreview('G54\nS12936 M3\nG0 X0 Y0\nM30\n')
    await act(async () => {})
    expect(useUiPrefs.getState().machineSpindleRpm).toBe(10000)
    expect(screen.queryByTestId('control-program-mismatch')).toBeNull()
  })

  it('says nothing about spindle speed on a laser, plasma or knife machine (S is not a spindle speed there)', async () => {
    const { useCamStore, controlMachine } = await import('../../store')
    const machine = controlMachine(useCamStore.getState())
    const kept = machine?.kind
    if (machine) machine.kind = 'laser'
    try {
      mountPreview()
      await act(async () => {})
      expect(screen.queryByTestId('control-program-mismatch-rpm')).toBeNull()
      expect(screen.queryByTestId('control-program-mismatch-wcs')).toBeNull()
    } finally {
      if (machine) machine.kind = kept
    }
  })
})

describe('M3 B13: Connect says what it found', () => {
  beforeEach(() => {
    Object.defineProperty(navigator, 'serial', { value: {}, configurable: true })
    // a regular window: the Machine module is open (compact windows fold it to one line)
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 })
    useMachineControl.setState({ connectionPhase: 'disconnected', consoleLines: [] })
  })
  afterEach(() => { Reflect.deleteProperty(navigator, 'serial') })

  async function pressConnect() {
    render(<ControlPage />)
    const kind = document.querySelector<HTMLSelectElement>('[data-testid="control-kind-select"]')
    if (kind) fireEvent.change(kind, { target: { value: 'serial' } })
    await act(async () => { fireEvent.click(need('control-connect')) })
  }

  it('says to pick the port while the browser list is open', async () => {
    let finish!: () => void
    harness.connect.mockImplementation(() => new Promise<void>(resolve => { finish = resolve }))
    await pressConnect()
    expect(harness.connect).toHaveBeenCalledWith('serial', expect.anything())
    expect(need('control-connect-note').textContent).toBe("Pick the controller's port in the list the browser opened.")
    await act(async () => { finish() })
    expect(screen.queryByTestId('control-connect-note')).toBeNull()
  })

  it('says no machine is connected, in the panel and the console, when no port was picked', async () => {
    harness.connect.mockRejectedValue(new DOMException('No port selected by the user.', 'NotFoundError'))
    await pressConnect()
    const note = need('control-connect-note')
    expect(note.textContent).toMatch(/^No machine connected: no port was picked\./)
    expect(screen.queryByTestId('control-connect-error')).toBeNull()
    expect(useMachineControl.getState().consoleLines.some(l => /No machine connected/.test(l.text))).toBe(true)
  })
})

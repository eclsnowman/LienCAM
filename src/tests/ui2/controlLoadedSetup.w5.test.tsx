// @vitest-environment jsdom
// W5 (workflow plan decision 4): Control's header names the bed and setup of the loaded program,
// "Bed 1 · Setup A", in the New UI's machine bar. A plain G-code file names no setup, and with the
// switch off the bar is today's. The harness is controlCohesion.m3b13's (fake viewport, no machine).
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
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

const { ControlPage } = await import('../../components/machine/ControlPage')
const { useMachineControl } = await import('../../store/machineControlStore')
const { useCamStore } = await import('../../store')


/** An element that must be there: a missing one fails at this expectation, not inside a query. */
function need(testId: string): HTMLElement {
  const el = screen.queryByTestId(testId)
  expect(el, testId).not.toBeNull()
  return el as HTMLElement
}

const setup = (id: string, name: string) => ({ id, name, operations: [], wcs: { id: `wcs-${id}`, label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 0 }, xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 } }, stock: null, notes: '' })
/** The run context a posted program carries (the shape controlLayers.wo3298 uses). */
const postedFrom = (id: string, name: string) => ({
  version: 1,
  project: { id: useCamStore.getState().project.id, name: 'p' },
  setup: { id, name },
  wcs: { fixtureOffset: 54, label: 'G54', origin: { x: 0, y: 0, z: 0 } },
  stock: { id: 'k1', name: 'Block', material: null, mode: 'explicit', coordinateSpace: 'world', position: { x: 0, y: 0, z: 0 }, bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 10 } } },
  intent: { digest: 'x', toolDigest: 'x', postDigest: 'x' },
  postedAt: 0,
}) as never
const PROGRAM = 'G21 G90 G54\nG0 X0 Y0 Z5\nG1 Z-1 F300\nG1 X40 Y0 F800\nM30\n'

beforeEach(() => {
  cleanup()
  mem.clear()
  harness.instances.length = 0
  harness.connect.mockReset()
  useCamStore.getState().newProject()
  useCamStore.setState(s => ({
    project: {
      ...s.project,
      setups: [setup('setup-a', 'Setup A'), setup('setup-b', 'Setup B'), setup('setup-c', 'Setup C')] as never,
      beds: [
        { id: 'bed-1', name: 'Bed 1', setupIds: ['setup-a', 'setup-b'], tableItemIds: [] },
        { id: 'bed-2', name: 'Bed 2', setupIds: ['setup-c'], tableItemIds: [] },
      ],
      activeSetupId: 'setup-a',
    },
  }))
  useMachineControl.setState({ programText: null, programContext: null, stagedProgram: null })

})
afterEach(() => { cleanup();  })

describe('usage sweep C14 retained program status', () => {
  it('says stopped and ready to restart when the loaded program is unarmed', async () => {
    useMachineControl.setState({ programText: PROGRAM, stagedProgram: null,
      job: { ...useMachineControl.getState().job, phase: 'empty', totalLines: 0, ackedLines: 0 } })
    render(<ControlPage />)
    await act(async () => {})
    expect(need('control-progress-text').textContent).toBe('Stopped, ready to restart')
    expect(useMachineControl.getState().programText).toBe(PROGRAM)
  })
})

describe('W5: the Control header names the bed and setup of the loaded program', () => {
  it('reads "Bed 1 · Setup A" for a program posted from Setup A', async () => {
    useMachineControl.setState({ programText: PROGRAM, programContext: postedFrom('setup-a', 'Setup A') })
    render(<ControlPage />)
    await act(async () => {})
    expect(need('control-loaded-setup').textContent).toBe('Bed 1 · Setup A')
  })

  it('names the second bed for a setup on it, and follows a rename', async () => {
    useMachineControl.setState({ programText: PROGRAM, programContext: postedFrom('setup-c', 'Setup C') })
    render(<ControlPage />)
    await act(async () => {})
    expect(need('control-loaded-setup').textContent).toBe('Bed 2 · Setup C')
    act(() => useCamStore.getState().updateSetup('setup-c', { name: 'Sheet 1' }))
    expect(need('control-loaded-setup').textContent).toBe('Bed 2 · Sheet 1')
  })

  it('a staged toolpath program names its setup too', async () => {
    useMachineControl.setState({
      stagedProgram: { program: { steps: [] }, setups: [{ setupName: 'Setup B', setupId: 'setup-b', wcs: 'G54', firstStepId: 0 }] } as never,
    })
    render(<ControlPage />)
    await act(async () => {})
    expect(need('control-loaded-setup').textContent).toBe('Bed 1 · Setup B')
  })

  it('shows nothing for a plain G-code file', async () => {
    useMachineControl.setState({ programText: PROGRAM, programContext: null })
    render(<ControlPage />)
    await act(async () => {})
    expect(screen.queryByTestId('control-loaded-setup')).toBeNull()

  })
})

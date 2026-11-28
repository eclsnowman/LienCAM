import { fixturePath } from '../../../tools/lib/evidence-paths.mjs'
// @vitest-environment jsdom
//
// WO-3353: a machine with no usable safe Z says so on the Machine and Post cards, Set it opens the
// field pre-filled with a recommendation from the machine's geometry (never set silently), the
// shipped sample carries that safe Z, and a machine that already had one posts the same bytes.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useCamStore } from '../../store'
import { createDefaultControllerDefinition, machineSafeZ, type MachineConfig } from '../../types'
import { createSampleMachine } from '../../lib/machine/sampleMachine'
import { emitProgram } from '../../lib/post/emit'
import { GRBL_CONFIG } from '../../lib/post/dialects/grbl'
import { resolveFeedrates } from '../../lib/cam/feedrates'
import { resolveSpindle, resolveCoolant } from '../../lib/post/resolve'
import { SafeZNotice } from '../../ui2/machine/SafeZNotice'
import { hasUsableSafeZ, recommendSafeZ } from '../../ui2/machine/safeZ'
import { MachineWindow, closeMachineWindow, openMachineWindow } from '../../ui2/machine'
import { PostCardSlot } from '../../ui2/post/PostSlots'
import { makeMachine, makeOp, makeTool, makeWcs, move } from '../post/helpers'

vi.mock('../../lib/machine/machineSession', async importOriginal => {
  const { typedMock } = await import('../support/typedMock')
  return typedMock<typeof import('../../lib/machine/machineSession')>({
    ...(await importOriginal<typeof import('../../lib/machine/machineSession')>()),
    estopNeedsReset: () => false,
  })
})

const state = () => useCamStore.getState()
const id = (testId: string) => screen.queryByTestId(testId)
/** The safe Z field's input (the kit field carries the test id on its input or its wrapper). */
const field = (where: string) => { const el = id(`safe-z-${where}-field`)!; return (el.tagName === 'INPUT' ? el : el.querySelector('input')!) as HTMLInputElement }

/** The sample as it shipped before this order: no safe Z. */
function sampleWithoutSafeZ(): MachineConfig {
  const { safeZMachine: _gone, ...rest } = createSampleMachine()
  void _gone
  return rest
}

function seed(machine: MachineConfig) {
  act(() => {
    useCamStore.setState({ machineLibrary: [machine], project: { ...state().project, machine }, machineChoiceRequired: false, activeModal: null })
  })
}

beforeEach(() => { closeMachineWindow() })
afterEach(() => { cleanup(); closeMachineWindow() })

describe('WO-3353 recommendation from the machine geometry', () => {
  it('a GRBL gantry router: 5 mm under the top of Z travel (machine Z0 at the top) = Z-5', () => {
    expect(recommendSafeZ(sampleWithoutSafeZ())).toEqual({ z: -5, shape: 'gantry', below: 5 })
  })

  it('a column mill whose zero is at the bottom: raised Z near the top of its travel', () => {
    const mill = makeMachine({
      type: 'vertical_mill', controller: 'linuxcnc', travel: { x: 500, y: 300, z: 400 },
      homeConvention: { x: { homesToward: 'max', machineZeroAt: 'min' }, y: { homesToward: 'max', machineZeroAt: 'min' }, z: { homesToward: 'max', machineZeroAt: 'min' } },
    })
    expect(recommendSafeZ(mill)).toEqual({ z: 395, shape: 'column', below: 5 })
  })

  it('a multi-axis machine (A enabled) gets the warning but no recommendation', () => {
    const def = createDefaultControllerDefinition()
    const fourAxis = { ...sampleWithoutSafeZ(), controllerDefinition: { ...def, axes: def.axes.map(a => (a.axis === 'A' ? { ...a, enabled: true } : a)) } }
    expect(hasUsableSafeZ(fourAxis)).toBe(false)
    expect(recommendSafeZ(fourAxis)).toBeNull()
  })

  it('a custom-shaped machine or one whose top of Z is unknown gets no recommendation', () => {
    expect(recommendSafeZ({ ...sampleWithoutSafeZ(), type: 'custom' })).toBeNull()
    expect(recommendSafeZ(makeMachine({ controller: 'uccnc' }))).toBeNull()
  })
})

describe('WO-3353 the Machine and Post cards', () => {
  it('no safe Z: the Post card warns; Set it pre-fills the recommendation with why; Save writes it', () => {
    seed(sampleWithoutSafeZ())
    render(<PostCardSlot />)
    expect(id('safe-z-post-warning')).not.toBeNull()
    expect(id('safe-z-post-editor')).toBeNull()
    fireEvent.click(id('safe-z-post-set')!)
    // pre-filled, not saved: the machine still has none until the operator saves
    expect(field('post').value).toBe('-5.0')
    expect(id('safe-z-post-why')!.textContent).toMatch(/under the top of Z travel/)
    expect(machineSafeZ(state().project.machine)).toBeNull()
    fireEvent.click(id('safe-z-post-save')!)
    expect(machineSafeZ(state().project.machine)).toEqual({ z: -5, from: 'typed' })
    expect(machineSafeZ(state().machineLibrary[0])).toEqual({ z: -5, from: 'typed' })
    expect(id('safe-z-post-warning')).toBeNull()
  })

  it('Cancel leaves the machine without a safe Z', () => {
    seed(sampleWithoutSafeZ())
    render(<PostCardSlot />)
    fireEvent.click(id('safe-z-post-set')!)
    fireEvent.click(id('safe-z-post-cancel')!)
    expect(machineSafeZ(state().project.machine)).toBeNull()
    expect(id('safe-z-post-warning')).not.toBeNull()
  })

  it('a machine with no recommendation opens an empty field that cannot be saved empty', () => {
    seed({ ...sampleWithoutSafeZ(), type: 'custom' })
    render(<SafeZNotice machine={state().project.machine} where="post" />)
    fireEvent.click(id('safe-z-post-set')!)
    expect(field('post').value).toBe('')
    expect(id('safe-z-post-why')!.textContent).toMatch(/No recommendation/)
    fireEvent.click(id('safe-z-post-save')!)
    expect(machineSafeZ(state().project.machine)).toBeNull()
  })

  it('no safe Z: the Machine window Overview tile warns; with a safe Z it does not', () => {
    seed(sampleWithoutSafeZ())
    act(() => { openMachineWindow() })
    const view = render(<MachineWindow />)
    expect(id('safe-z-machine-warning')).not.toBeNull()
    expect(id('safe-z-machine-set')).not.toBeNull()
    view.unmount()
    seed(createSampleMachine())
    render(<MachineWindow />)
    expect(id('machine-overview-card-machine')).not.toBeNull()
    expect(id('safe-z-machine-warning')).toBeNull()
  })

  it('a machine with a usable safe Z: no warning on the Post card', () => {
    seed(createSampleMachine())
    render(<PostCardSlot />)
    expect(id('safe-z-post-warning')).toBeNull()
  })
})

describe('WO-3353 the sample machine and the post', () => {
  const twoMoves = () => makeOp({
    id: 'op1', name: 'Profile', toolId: 't1',
    toolpathMoves: [move({ type: 'rapid', x: 10, y: 20, z: 5, role: 'rapid' }), move({ type: 'feed', x: 30, y: 20, z: 5, feed: 2000, role: 'cut' })],
  })
  const post = (machine: MachineConfig) => {
    const op = twoMoves()
    const tool = makeTool({ id: 't1', toolNumber: 1 })
    const p = { op, tool, feeds: resolveFeedrates(tool, op.feedrateOverride, machine.rapidRate), spindle: resolveSpindle(op, tool, machine), coolant: resolveCoolant(tool, machine), moves: op.toolpathMoves ?? [] }
    return emitProgram({ machine, setup: { wcs: makeWcs(), operations: [p] } }, GRBL_CONFIG).lines.join('\n') + '\n'
  }

  it('the shipped sample carries the recommended safe Z, so its program starts at it', () => {
    const sample = createSampleMachine()
    expect(machineSafeZ(sample)?.z).toBe(recommendSafeZ(sampleWithoutSafeZ())?.z)
    const gcode = post(sample)
    expect(gcode).not.toMatch(/safe Z is missing/)
    expect(gcode).toMatch(/^G53 G0 Z-5\.?0*$/m)
  })

  it('a machine that already had a safe Z posts byte-identical G-code (golden captured on the base commit)', () => {
    const golden = readFileSync(fixturePath(resolve(process.cwd(), 'src/tests/fixtures/WO-3353/had-safe-z.grbl.nc')), 'utf8').replace(/\r\n/g, '\n')
    expect(post(makeMachine({ controller: 'grbl', safeZMachine: -10 }))).toBe(golden)
  })
})

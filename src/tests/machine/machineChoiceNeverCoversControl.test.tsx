// @vitest-environment jsdom
//
// 11-18 MACHINE SEAT: an unbound Untitled project dropped the "Choose a machine for this project"
// card over Control's jog pad, and a Y+ press landed on the card. The owner: no blocking pop-ups, never
// cover machine controls; rule 11: if the software can do it, it does; never switch silently.
//
// On Control only (elsewhere the card drops from the pill as before):
// - An EMPTY project with an obvious answer (the connected library machine, else the default, else
//   the only machine) is bound for the operator, and one console line names the machine.
// - A project with authored content, or no obvious answer, keeps its question; on Control the card
//   is not drawn and one console line points at the machine name instead.

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { createElement } from 'react'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    get length() { return mem.size },
    clear: () => mem.clear(),
    getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
    key: (i: number) => Array.from(mem.keys())[i] ?? null,
    removeItem: (k: string) => { mem.delete(k) },
    setItem: (k: string, v: string) => { mem.set(k, String(v)) },
  } satisfies Storage,
})

const { useCamStore } = await import('../../store')
const { useMachineControl } = await import('../../store/machineControlStore')
// Registers the subscription under test.
const { __resetMachineChoiceNoticeForTest, MACHINE_CHOICE_ASK } = await import('../../lib/machine/machineSession')
const { GENERIC_MACHINE_ID, obviousMachineChoice } = await import('../../lib/machine/machineChoice')
const { MachineChoiceCard } = await import('../../ui2/machine')

import type { MachineConfig } from '../../types'

const PREFIX = 'cover-'
let lienCnc: MachineConfig
let shopRouter: MachineConfig
let generic: MachineConfig

// this change's lines only (a connection made before the question can carry the WO-1065 "moved" line)
const consoleTexts = () => useMachineControl.getState().consoleLines.map((l) => l.text)
  .filter((t) => t.startsWith('Project machine:') || t === MACHINE_CHOICE_ASK)

function addMachines(...machines: MachineConfig[]) {
  for (const m of machines) useCamStore.getState().addMachineToLibrary(m)
}

/** The project opens unbound: the generic placeholder and the question in ONE write, as the store's
 *  own open and New project do (WO-2690). */
function openUnbound(workspace: 'cam' | 'control' = 'control') {
  act(() => {
    useCamStore.setState({ workspace })
    useCamStore.setState((s) => ({ project: { ...s.project, machine: generic }, machineChoiceRequired: true }))
  })
}

beforeEach(() => {
  useCamStore.getState().newProject()
  useCamStore.setState((s) => ({
    machineChoiceRequired: false,
    machineLibrary: s.machineLibrary.filter((m) => !m.id.startsWith(PREFIX)),
    appSettings: { ...s.appSettings, defaultMachineId: null },
    workspace: 'cam',
  }))
  const base = useCamStore.getState().project.machine
  generic = { ...structuredClone(base), id: GENERIC_MACHINE_ID, name: 'Sample hobby router (GRBL)' }
  lienCnc = { ...structuredClone(base), id: `${PREFIX}liencnc`, name: 'LienCNC V2', controller: 'uccnc' }
  shopRouter = { ...structuredClone(base), id: `${PREFIX}shop`, name: 'Shop Router', controller: 'grbl' }
  useMachineControl.setState({ consoleLines: [] })
  __resetMachineChoiceNoticeForTest()
})

afterEach(() => {
  cleanup()
  useCamStore.getState().setControlSessionMachine(null)
  useCamStore.setState((s) => ({
    machineChoiceRequired: false,
    machineLibrary: s.machineLibrary.filter((m) => !m.id.startsWith(PREFIX)),
    appSettings: { ...s.appSettings, defaultMachineId: null },
    workspace: 'cam',
  }))
})

describe('the machine choice never covers Control', () => {
  it('an empty project with one machine in the library is bound to it, and the console says so', () => {
    addMachines(lienCnc)
    openUnbound()
    const s = useCamStore.getState()
    expect(s.machineChoiceRequired).toBe(false)
    expect(s.project.machine.id).toBe(lienCnc.id)
    expect(consoleTexts()).toEqual(['Project machine: LienCNC V2 (only one in library).'])
  })

  it('the default wins over library order', () => {
    addMachines(shopRouter, lienCnc)
    useCamStore.getState().setDefaultMachineId(lienCnc.id)
    openUnbound()
    expect(useCamStore.getState().project.machine.id).toBe(lienCnc.id)
    expect(consoleTexts()).toEqual(['Project machine: LienCNC V2 (your default).'])
  })

  it('the connected machine wins over the default', () => {
    addMachines(shopRouter, lienCnc)
    useCamStore.getState().setDefaultMachineId(shopRouter.id)
    useCamStore.getState().setControlSessionMachine(lienCnc)
    openUnbound()
    expect(useCamStore.getState().project.machine.id).toBe(lienCnc.id)
    expect(consoleTexts()).toEqual(['Project machine: LienCNC V2 (connected).'])
  })

  it('two machines, no default: the question stays; on Control no card is drawn and one line points to it', () => {
    addMachines(shopRouter, lienCnc)
    openUnbound()
    expect(useCamStore.getState().machineChoiceRequired).toBe(true)
    render(createElement(MachineChoiceCard))
    expect(screen.queryByTestId('machine-choice-card')).toBeNull()
    // another store write does not repeat the line
    act(() => { useCamStore.setState({ machineChoiceRequired: true }) })
    expect(consoleTexts()).toEqual([MACHINE_CHOICE_ASK])
  })

  it('off Control nothing is bound for the operator and the card still drops from the pill', () => {
    addMachines(lienCnc)
    openUnbound('cam')
    expect(useCamStore.getState().project.machine.id).toBe(GENERIC_MACHINE_ID)
    render(createElement(MachineChoiceCard))
    expect(screen.getByTestId('machine-choice-card')).not.toBeNull()
    expect(consoleTexts()).toEqual([])
  })

  it('a project with authored content is never bound for the operator', () => {
    const project = { ...useCamStore.getState().project, setups: [{} as never] }
    expect(obviousMachineChoice({ project, machineLibrary: [lienCnc], defaultMachineId: lienCnc.id })).toBeNull()
    expect(obviousMachineChoice({ project: useCamStore.getState().project, machineLibrary: [lienCnc] })?.reason).toBe('only')
  })

  it('connected to a real machine outside the library: ask; connected to the sample placeholder: go on', () => {
    const project = useCamStore.getState().project
    expect(obviousMachineChoice({ project, machineLibrary: [lienCnc], connectedMachineId: 'elsewhere' })).toBeNull()
    expect(obviousMachineChoice({ project, machineLibrary: [lienCnc], connectedMachineId: GENERIC_MACHINE_ID })?.machine.id).toBe(lienCnc.id)
  })
})

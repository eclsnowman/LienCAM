// @vitest-environment jsdom
//
// M3 B7, from the first-time-user review of ui/m2 (findings 1, 5 and 10): Send to Control sends
// (the active setup loads in Control through its Load ▸ Setup and the Control tab opens), Play
// shows the cut (stock removal comes on as Play starts, unless the operator turned it off in Play),
// and the Play ribbon's way back is a real button with its icon.
import { afterEach, describe, expect, it } from 'vitest'
import type { Setup } from '../../types'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v),
  removeItem: (k: string) => memory.delete(k), clear: () => memory.clear(),
} })

const { useCamStore } = await import('../../store')
const { POST_COMMANDS } = await import('../../ui2/post/commands')
const play = await import('../../ui2/toolpath/play')
const { registration: toolpathRegistration } = await import('../../ui2/toolpath/registration')
// without the hand-off the module is missing: the test then fails at its expect, not at load
const HANDOFF = '../../components/machine/setupForControl'
const handoff = await import(/* @vite-ignore */ HANDOFF).catch(() => ({})) as Partial<typeof import('../../components/machine/setupForControl')>

const setup = (id: string) => ({
  id, name: id, notes: '', operations: [],
  stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
  wcs: { id: `wcs-${id}`, label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 0 },
    xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 }, originBinding: { kind: 'manual' } },
}) as unknown as Setup

function seed(): void {
  const s = useCamStore.getState()
  useCamStore.setState({ activeModal: null, project: { ...s.project, setups: [setup('a'), setup('b')], activeSetupId: 'b', activeOperationId: null } })
  useCamStore.getState().setWorkspace('cam')
  useCamStore.getState().setViewerMode('toolpath')
  useCamStore.getState().setStockSimEnabled(false)
}

afterEach(() => { if (play.getPlayScope() !== null) play.exitPlayMode() })

describe('M3 B7 Send to Control sends', () => {
  it('with the Post card closed, one press loads the active setup in Control and opens the Control tab', () => {
    seed()
    POST_COMMANDS.find(c => c.id === 'post.sendToControl')!.run({} as never)
    expect(useCamStore.getState().activeModal, 'not the Post card').toBeNull()
    expect(useCamStore.getState().workspace, 'the Control tab').toBe('control')
    expect(handoff.takeSetupForControl?.(), 'Control loads the active setup through Load ▸ Setup').toBe('b')
  })
})

describe('M3 B7 Play shows the cut', () => {
  it('stock removal comes on as Play starts, and an operator who turns it off in Play keeps it off', () => {
    seed()
    play.enterPlayMode()
    expect(useCamStore.getState().viewer.stockSimEnabled, 'Play shows stock removal').toBe(true)
    useCamStore.getState().setStockSimEnabled(false)
    play.exitPlayMode()
    play.enterPlayMode()
    expect(useCamStore.getState().viewer.stockSimEnabled, 'the operator turned it off').toBe(false)
    useCamStore.getState().setStockSimEnabled(true)
    play.exitPlayMode()
  })
})

describe('M3 B7 the Play ribbon', () => {
  it('M3 B12: the way back is the Toolpaths | Simulate switch, so no Back to Toolpath group is left', () => {
    expect(toolpathRegistration.ribbonGroups?.find(g => g.id === 'toolpath-play-exit')).toBeUndefined()
  })
})

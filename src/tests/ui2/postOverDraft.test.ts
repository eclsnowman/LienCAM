// @vitest-environment jsdom
//
// Post with a new operation's card open (rule 11: a press never does nothing). The Toolpath
// ribbon's Post, Export G-code and Send to Control open Post in the Properties slot; with a new
// operation's card open, the draft's card used to win the slot, so Post showed nothing and said
// nothing. Post now shows over the draft, closing Post brings the untouched draft back, and a new
// operation asked for while Post is open closes Post.
import { afterEach, describe, expect, it } from 'vitest'
import type { PhysicalStock, Setup } from '../../types'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v),
  removeItem: (k: string) => memory.delete(k), clear: () => memory.clear(),
} })

const { useCamStore } = await import('../../store')
const { createWorkspaceRegistry } = await import('../../ui2/registry/registry')
const { registration: postRegistration } = await import('../../ui2/post/registration')
const { registration: opCardRegistration } = await import('../../ui2/operation-card/registration')
const { POST_MODAL, togglePost } = await import('../../ui2/post/commands')
const { requestOperationCreate, cancelOperationCreate, useOperationCreateTarget } = await import('../../ui2/operation-card/createTarget')

const stock = { id: 'stock-1', name: 'Stock 1', mode: 'explicit',
  bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 100, y: 80, z: 20 }, size: { x: 100, y: 80, z: 20 }, center: { x: 50, y: 40, z: 10 } },
  position: { x: 0, y: 0, z: 0 } } as PhysicalStock
const setup = { id: 'setup-1', name: 'Setup 1', notes: '', operations: [],
  stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
  wcs: { id: 'wcs-1', label: 'G54', fixtureOffset: 54, stockId: stock.id, origin: { x: 0, y: 0, z: 20 },
    xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
    originBinding: { kind: 'stock_corner', stockId: stock.id, cornerIndex: 4 } },
} as unknown as Setup

function seed(): void {
  useCamStore.setState({ project: { ...useCamStore.getState().project, setups: [setup], activeSetupId: setup.id, stocks: [stock] } })
}

/** The card the Toolpath Properties slot shows now (the shell's own pick: first match by order). */
function shownCard(): string | undefined {
  const registry = createWorkspaceRegistry()
  // the two cards' own entries (the ribbon groups need the shell's groups, not this question)
  registry.register({ owner: 'operation-card', propertiesCards: opCardRegistration.propertiesCards })
  registry.register({ owner: 'post', propertiesCards: postRegistration.propertiesCards })
  const state = useCamStore.getState()
  return registry.propertiesCards('toolpath').find(c => c.matches(state))?.id
}

afterEach(() => {
  cancelOperationCreate()
  if (useCamStore.getState().activeModal === POST_MODAL) useCamStore.getState().closeModal()
})

describe('Post over a new operation card', () => {
  it('Post shows over the draft, and closing Post brings the untouched draft back', () => {
    seed()
    requestOperationCreate('pocket')
    const draft = useOperationCreateTarget.getState()
    expect(shownCard()).toBe('operation-card.create')
    togglePost()
    // Owner 2026-11-10 F28: the Post modal leaves the draft's Properties card intact.
    expect(useCamStore.getState().activeModal).toBe(POST_MODAL)
    expect(shownCard()).toBe('operation-card.create')
    togglePost()
    expect(shownCard()).toBe('operation-card.create')
    expect(useOperationCreateTarget.getState(), 'the draft is kept as it was').toBe(draft)
  })

  it('a new operation asked for while Post is open closes Post and shows its card', () => {
    seed()
    togglePost()
    expect(useCamStore.getState().activeModal).toBe(POST_MODAL)
    requestOperationCreate('contour')
    expect(useCamStore.getState().activeModal).not.toBe(POST_MODAL)
    expect(shownCard()).toBe('operation-card.create')
  })
})

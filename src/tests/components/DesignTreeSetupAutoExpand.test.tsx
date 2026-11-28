// @vitest-environment jsdom
// The New UI Operations tree starts open; mounting preserves existing frame choices.
const mem = new Map<string, string>()
const memStorage: Storage = {
  get length() { return mem.size },
  clear: () => mem.clear(),
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  key: (i: number) => Array.from(mem.keys())[i] ?? null,
  removeItem: (k: string) => { mem.delete(k) },
  setItem: (k: string, v: string) => { mem.set(k, String(v)) },
}
Object.defineProperty(globalThis, 'localStorage', { value: memStorage, configurable: true })

import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { render, screen, cleanup, act } from '@testing-library/react'

const { OperationsSection: DesignTree } = await import('../../ui2/toolpath/OperationsSection')
const { browserFrame, isOpen } = await import('../../ui2/browser/frameState')
const { useCamStore } = await import('../../store')
const { useUiPrefs } = await import('../../store/uiPrefs')

afterEach(cleanup)

beforeEach(() => {
  act(() => {
    useCamStore.getState().newProject()
    // Fresh uiPrefs each test so persisted expand state doesn't leak across runs.
    useUiPrefs.setState({ expandedSetupIds: [] })
    browserFrame.reset()
    useCamStore.setState(s => ({ workspace: 'cam', viewer: { ...s.viewer, mode: 'toolpath' } }))
  })
})

function addSetupWithOneOp(setupId: string, opId: string) {
  useCamStore.getState().addSetup({
    id: setupId,
    name: 'Setup 1',
    wcs: {
      id: 'wcs-1', label: 'G54', fixtureOffset: 54,
      origin: { x: 0, y: 0, z: 0 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
    },
    stock: { type: 'auto' },
    operations: [{
      id: opId,
      name: 'Contour',
      type: 'contour_2d',
      enabled: true,
      status: 'unconfigured',
      toolId: '',
      geometrySelections: [],
      heights: {},
      passes: {},
      linking: {},
      params: {},
    }],
    notes: '',
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any)
}

describe('DesignTree CVU-1: active setup auto-expands on project load', () => {
  it('shows the active setup\'s operation rows on first mount, with NO manual expand click', () => {
    act(() => { addSetupWithOneOp('setup-1', 'op-1') })
    // addSetup makes it the active setup (project.activeSetupId === 'setup-1').
    expect(useCamStore.getState().project.activeSetupId).toBe('setup-1')
    // Sanity: uiPrefs starts with NO persisted expansion for this setup.
    expect(useUiPrefs.getState().expandedSetupIds).not.toContain('setup-1')

    render(<DesignTree />)

    // A user following "load -> click a toolpath" must see the op row already --
    // no click on the setup header required.
    expect(screen.getByText('Contour')).not.toBeNull()
    expect(screen.getByTestId('ui2-op-op-1')).not.toBeNull()
  })

  it('keeps an unrelated setup collapse choice', () => {
    act(() => {
      addSetupWithOneOp('setup-1', 'op-1')
      browserFrame.toggle('ops-setup-some-other-setup-id')
    })
    render(<DesignTree />)
    expect(screen.getByText('Contour')).not.toBeNull()
    expect(isOpen(browserFrame.get(), 'ops-setup-setup-1')).toBe(true)
    expect(isOpen(browserFrame.get(), 'ops-setup-some-other-setup-id')).toBe(false)
  })

  it('mounting an already open setup does not rewrite the frame preferences', () => {
    act(() => {
      addSetupWithOneOp('setup-1', 'op-1')
      browserFrame.open('ops-setup-setup-1')
    })
    const before = browserFrame.get()
    render(<DesignTree />)
    expect(browserFrame.get()).toBe(before)
    expect(screen.getByTestId('ui2-op-op-1')).not.toBeNull()
  })
})

// @vitest-environment jsdom
// The New UI Operations Browser retains each operation status inside folders.
// Classic-only collapsed-row rollup badges were removed under ADR-0040.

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

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, act, fireEvent } from '@testing-library/react'

const { OperationsSection } = await import('../../ui2/toolpath/OperationsSection')
const { browserFrame } = await import('../../ui2/browser/frameState')
const { useCamStore } = await import('../../store')
const { useUiPrefs } = await import('../../store/uiPrefs')

afterEach(cleanup)

beforeEach(() => {
  act(() => {
    useCamStore.getState().newProject()
    browserFrame.reset()
    useUiPrefs.setState({
      expandedSetupIds: [],
      collapsedFolderIds: [],
      collapsedNestIds: [],
      collapsedOperationFolderIds: [],
    })
  })
})

const WCS = {
  id: 'wcs-1', label: 'G54', fixtureOffset: 54,
  origin: { x: 0, y: 0, z: 0 },
  xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
}

function makeOp(id: string, status: string, extra: Record<string, unknown> = {}) {
  return {
    id, name: id, type: 'pocket_2d', enabled: true, status,
    toolId: '', geometrySelections: [], heights: {}, passes: {}, linking: {}, params: {},
    ...extra,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any
}

// Owner 2026-10-31 / ADR-0040: Classic's collapse-only rollup icons and its
// uiPrefs expansion state are gone. The live Operations Browser still shows
// the operation's own status, including inside folders.
describe('New UI operation status inside a folder', () => {
  it('keeps the error on the operation row and updates it when the operation is repaired', () => {
    act(() => useCamStore.getState().addSetup({
      id: 'setup-1', name: 'Setup 1', wcs: WCS, stock: null,
      operations: [makeOp('op-error', 'error')], notes: '',
    } as never))
    const folder = useCamStore.getState().addOperationFolder('setup-1', 'Roughing')
    act(() => useCamStore.getState().setOperationFolderId('setup-1', 'op-error', folder))
    render(<OperationsSection />)
    expect(screen.getByTestId('ui2-op-op-error').getAttribute('data-status')).toBe('err')
    fireEvent.click(screen.getByTestId(`ui2-folder-${folder}`).querySelector('button[aria-label="Collapse"]')!)
    expect(screen.queryByTestId('ui2-op-op-error')).toBeNull()
    act(() => useCamStore.getState().updateOperation('setup-1', 'op-error', { status: 'ready' }))
    fireEvent.click(screen.getByTestId(`ui2-folder-${folder}`).querySelector('button[aria-label="Expand"]')!)
    expect(screen.getByTestId('ui2-op-op-error').getAttribute('data-status')).toBe('ok')
  })
})

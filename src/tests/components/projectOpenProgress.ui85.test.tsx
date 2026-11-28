// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { typedMock } from '../support/typedMock'



const mem = new Map<string, string>()
const memStorage: Storage = {
  get length() { return mem.size },
  clear: () => mem.clear(),
  getItem: (key) => mem.get(key) ?? null,
  key: (index) => Array.from(mem.keys())[index] ?? null,
  removeItem: (key) => { mem.delete(key) },
  setItem: (key, value) => { mem.set(key, String(value)) },
}
Object.defineProperty(globalThis, 'localStorage', { value: memStorage, configurable: true })

vi.mock('../../components/viewport/Viewport', () => typedMock<typeof import('../../components/viewport/Viewport')>({
  Viewport: () => <div data-testid="viewport-stub" />,
}))
vi.mock('../../components/model3d/runtime/ModelSceneRuntime', () => typedMock<typeof import('../../components/model3d/runtime/ModelSceneRuntime')>({
  ModelSceneRuntime: () => <div data-testid="model-workspace-stub" />,
}))

const { default: App } = await import('../../App')
const { useCamStore } = await import('../../store')
const { statusLine } = await import('../../ui2/home/statusLine')
afterEach(cleanup)
// Owner 2026-10-28 F6 / WO-3463: Classic TopToolbar FileReader ownership is retired.
// Store-level read ownership remains in src/tests/store/projectOpenProgress.ui85.test.ts.
describe('New UI accessible project-open progress', () => {
  it('shows live opening progress in the app bar in both workspaces', async () => {
    act(() => { useCamStore.getState().newProject() })
    render(<App />)
    act(() => { useCamStore.getState().beginProjectOpen() })
    const status = screen.getByTestId('ui2-open-progress')
    expect(status.getAttribute('role')).toBe('status')
    expect(status.getAttribute('aria-live')).toBe('polite')
    expect(status.textContent).toMatch(/Opening.*Reading project file/)
    expect(statusLine()).toMatch(/Opening - Reading project file/)
    expect(screen.getByTestId('ui2-appbar').getAttribute('aria-busy')).toBe('true')
    act(() => { useCamStore.getState().setWorkspace('part') })
    await waitFor(() => expect(screen.getByTestId('model-workspace-stub')).toBeTruthy())
    expect(screen.getByTestId('ui2-open-progress').textContent).toMatch(/Opening.*Reading project file/)
    expect(screen.getByTestId('ui2-appbar').getAttribute('aria-busy')).toBe('true')
  })
})

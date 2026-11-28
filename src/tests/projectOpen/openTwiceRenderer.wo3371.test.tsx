// @vitest-environment jsdom
// WO-3371, the page's half: a browser tab asks before opening a project another tab holds;
// the desktop's "Open read-only" shows Read-only right beside the project name; the
// desktop's Reload answer reopens the file from disk. Through the production routes:
// browseProject (File > Open) and the app bar's ProjectName.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { typedMock } from '../support/typedMock'
vi.mock('../../lib/stlCache', () => typedMock<typeof import('../../lib/stlCache')>({
  cacheSTL: vi.fn().mockResolvedValue(undefined), loadCachedSTL: vi.fn().mockResolvedValue(null), removeCachedSTL: vi.fn().mockResolvedValue(undefined),
}))
const { useCamStore } = await import('../../store')
const { ConfirmModal } = await import('../../ui2/confirm/ConfirmModal')
const { ProjectName } = await import('../../ui2/home/ProjectName')
const { browseProject } = await import('../../lib/projectOpen/actions')
const { resetOpenGuardForTest } = await import('../../lib/project/openGuard')

const current = readFileSync('Example Projects/Adaptive Clearing Shapes.camproject', 'utf8')
const other = readFileSync('examples/01-fixture-plate/fixture-plate.camproject', 'utf8')
const otherId = JSON.parse(other).id as string

/** A browser's Web Locks: names held by "another tab" are not available. */
function stubLocks(heldElsewhere: string[]) {
  const held = new Set(heldElsewhere)
  const request = vi.fn(async (name: string, _options: unknown, callback: (lock: unknown) => unknown) => {
    if (held.has(name)) return callback(null)
    held.add(name)
    return callback({ name })
  })
  vi.stubGlobal('navigator', { ...navigator, locks: { request } })
  return request
}

/** File > Open in a browser: the operator picks this file in the file chooser. */
function pickFile(text: string) {
  const make = document.createElement.bind(document)
  vi.spyOn(document, 'createElement').mockImplementation(((tag: string, options?: ElementCreationOptions) => {
    const element = make(tag, options)
    if (tag === 'input') {
      vi.spyOn(element as HTMLInputElement, 'click').mockImplementation(() => {
        const file = new File([text], 'plate.camproject', { type: 'application/json' })
        Object.defineProperty(element, 'files', { value: [file] })
        ;(element as HTMLInputElement).onchange?.(new Event('change'))
      })
    }
    return element
  }) as typeof document.createElement)
}

beforeEach(async () => {
  await act(async () => { await useCamStore.getState().loadProjectFromFile(current) })
  useCamStore.setState({ activeModal: null, machineChoiceRequired: false })
  resetOpenGuardForTest()
})
afterEach(() => {
  cleanup()
  useCamStore.getState().resolveConfirm(false)
  vi.restoreAllMocks(); vi.unstubAllGlobals()
})

describe('a browser tab', () => {
  it('opening a project another tab holds says so in one line; Cancel keeps this one', async () => {
    stubLocks([`liencam-project:${otherId}`])
    pickFile(other)
    render(<ConfirmModal />)
    const before = useCamStore.getState().project.id
    let opened: Promise<string | undefined> = Promise.resolve(undefined)
    act(() => { opened = browseProject() })
    await screen.findByTestId('confirm-dialog')
    expect(screen.getByTestId('confirm-dialog').textContent).toContain('This project is already open in another tab.')
    fireEvent.click(screen.getByTestId('confirm-dialog-cancel'))
    expect(await opened).toBeUndefined()
    expect(useCamStore.getState().project.id).toBe(before)
  })

  it('Open anyway opens it', async () => {
    stubLocks([`liencam-project:${otherId}`])
    pickFile(other)
    render(<ConfirmModal />)
    let opened: Promise<string | undefined> = Promise.resolve(undefined)
    act(() => { opened = browseProject() })
    await screen.findByTestId('confirm-dialog')
    expect(screen.getByTestId('confirm-dialog-confirm').textContent).toBe('Open anyway')
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'))
    await act(async () => { await opened })
    expect(useCamStore.getState().project.id).toBe(otherId)
  })

  it('a project no other tab holds opens with no question, and this tab then holds it', async () => {
    const request = stubLocks([])
    pickFile(other)
    render(<ConfirmModal />)
    await act(async () => { await browseProject() })
    expect(screen.queryByTestId('confirm-dialog')).toBeNull()
    expect(useCamStore.getState().project.id).toBe(otherId)
    expect(request.mock.calls.map(([name]) => name)).toContain(`liencam-project:${otherId}`)
  })
})

describe('the desktop app', () => {
  function host(file: { path: string; text: string; readOnly?: boolean }) {
    const listeners: Array<(path: string) => void> = []
    const stub = {
      openProjectFile: vi.fn(async () => file), recentProjects: vi.fn(async () => []),
      rememberProject: vi.fn(async () => {}), removeRecentProject: vi.fn(async () => {}),
      onProjectReload: (listener: (path: string) => void) => { listeners.push(listener); return () => {} },
    }
    vi.stubGlobal('liencamHost', stub)
    return { stub, reload: (path: string) => listeners.forEach((listener) => listener(path)) }
  }

  it('Open read-only shows Read-only right beside the project name', async () => {
    host({ path: 'C:/parts/plate.camproject', text: other, readOnly: true })
    render(<span className="ui2-docname"><ProjectName /></span>)
    expect(screen.queryByTestId('ui2-doc-read-only')).toBeNull()
    await act(async () => { await browseProject() })
    const tag = screen.getByTestId('ui2-doc-read-only')
    expect(tag.textContent).toBe('Read-only')
    expect(tag.previousElementSibling?.getAttribute('data-testid')).toBe('ui2-doc-name-text')
  })

  it('an ordinary open shows no mark', async () => {
    host({ path: 'C:/parts/plate.camproject', text: other })
    render(<ProjectName />)
    await act(async () => { await browseProject() })
    expect(useCamStore.getState().project.id).toBe(otherId)
    expect(screen.queryByTestId('ui2-doc-read-only')).toBeNull()
  })

  it('Reload (Save found the file changed on disk) reopens the file from disk without asking to save', async () => {
    const { stub, reload } = host({ path: 'C:/parts/plate.camproject', text: other })
    render(<><ProjectName /><ConfirmModal /></>)
    act(() => { reload('C:/parts/plate.camproject') })
    await waitFor(() => expect(useCamStore.getState().project.id).toBe(otherId))
    expect(stub.openProjectFile).toHaveBeenCalledWith('C:/parts/plate.camproject')
    expect(screen.queryByTestId('confirm-dialog')).toBeNull()
  })
})

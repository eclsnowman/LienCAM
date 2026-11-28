// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { typedMock } from '../support/typedMock'
vi.mock('../../lib/stlCache', () => typedMock<typeof import('../../lib/stlCache')>({
  cacheSTL: vi.fn().mockResolvedValue(undefined), loadCachedSTL: vi.fn().mockResolvedValue(null), removeCachedSTL: vi.fn().mockResolvedValue(undefined),
}))
const picture = 'data:image/png;base64,aGVsbG8='
vi.mock('../../lib/projectOpen/thumbnail', () => typedMock<typeof import('../../lib/projectOpen/thumbnail')>({ captureProjectThumbnail: vi.fn(async () => 'data:image/png;base64,aGVsbG8=') }))
const { DemoExamplePickerModal, DEMO_EXAMPLES, ProjectStartupFlow } = await import('../support/newUiSurfaces')
const { TopToolbar } = await import('../support/newUiSurfaces')
const { ConfirmModal } = await import('../../ui2/confirm/ConfirmModal')

const { HelpCenterModal } = await import('../support/newUiSurfaces')
const { useCamStore, liveProjectSaveState } = await import('../../store')
const { useUiPrefs } = await import('../../store/uiPrefs')
const { observeProjectOpen } = await import('../support/observeProjectOpen')
const { setHomeExamples, setHomeAtStart } = await import('../../ui2/home/homeModel')
const stopObserving: Array<() => void> = []
const { useProjectPicker } = await import('../../lib/projectOpen/picker')
const { openProjectText } = await import('../../lib/projectOpen/actions')
const { projectThumbnail } = await import('../../lib/projectOpen/host')
const current = readFileSync('Example Projects/Adaptive Clearing Shapes.camproject', 'utf8')
const replacement = readFileSync('examples/01-fixture-plate/fixture-plate.camproject', 'utf8')
const replacementId = JSON.parse(replacement).id
let host: ReturnType<typeof makeHost>
function makeHost() {
  return {
    openProjectFile: vi.fn(async () => ({ path: 'C:/parts/plate.camproject', text: replacement })),
    recentProjects: vi.fn(async () => [
      { path: 'C:/parts/plate.camproject', name: 'Plate', openedAt: '2026-10-10T12:00:00.000Z', thumbnail: picture },
      { path: 'C:/parts/missing.camproject', name: 'Missing', openedAt: '2026-10-09T12:00:00.000Z', missing: true },
    ]),
    rememberProject: vi.fn(async () => {}), removeRecentProject: vi.fn(async () => {}),
    saveFile: vi.fn(async (_name: string, _data: string | Uint8Array): Promise<string | null> => 'C:/parts/saved.camproject'),
  }
}
beforeEach(async () => {
  await act(async () => { await useCamStore.getState().loadProjectFromFile(current) })
  useCamStore.setState({ activeModal: null, machineChoiceRequired: false })
  useUiPrefs.getState().setProjectOpenDirectly(false)
  useProjectPicker.getState().close()
  setHomeExamples(true)
  setHomeAtStart(false)
  host = makeHost()
  vi.stubGlobal('liencamHost', host)
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, text: async () => replacement })))
})
afterEach(() => {
  for (const stop of stopObserving.splice(0)) stop()
  cleanup()
  useCamStore.getState().resolveConfirm(false)
  useProjectPicker.getState().close()
  vi.restoreAllMocks(); vi.unstubAllGlobals()
})
function picker() {
  const opened = vi.fn()
  stopObserving.push(observeProjectOpen(opened))
  render(<><DemoExamplePickerModal onDismiss={() => {}} onOpened={opened} /><ConfirmModal /></>)
  return opened
}
// Re-pinned 11-05 (rule 7): the recent card's path moved from title to the themed data-tooltip
// (c4a1e4ecb2, titleTooltip debt paid to 0); the card is found by that tooltip now.
function recentCard(path: string): HTMLElement {
  const name = path.endsWith('/missing.camproject') ? 'Missing' : 'Plate'
  const el = [...document.querySelectorAll<HTMLElement>('.ui2-start-job')].find(row => row.querySelector('.ui2-start-title')?.textContent === name)?.querySelector<HTMLElement>('.ui2-start-card')
  if (!el) throw new Error(`no recent card for ${path}`)
  return el
}
const findRecentCard = (path: string) => waitFor(() => recentCard(path))
async function choose(choice: 'cancel' | 'alt' | 'confirm') {
  await screen.findByTestId('confirm-dialog')
  fireEvent.click(screen.getByTestId(`confirm-dialog-${choice}`))
}
it('lists cached desktop pictures, folder and missing-file removal without reading any project', async () => {
  picker()
  await screen.findByText('Plate')
  expect(host.openProjectFile).not.toHaveBeenCalled()
  fireEvent.focus(recentCard('C:/parts/plate.camproject'))
  expect((await screen.findByRole('tooltip')).textContent).toContain('C:/parts/plate.camproject')
  expect(recentCard('C:/parts/missing.camproject').hasAttribute('disabled')).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Remove Missing from list' }))
  await waitFor(() => expect(host.removeRecentProject).toHaveBeenCalledWith('C:/parts/missing.camproject'))
  expect(document.querySelector('.ui2-start-job img')?.getAttribute('src')).toBe(picture)
})
it('web exposes Examples and Browse without path recents; Full Suite is first', () => {
  vi.stubGlobal('liencamHost', undefined)
  picker()
  expect(screen.queryByText('Recent projects')).toBeNull()
  expect(screen.getByRole('button', { name: 'Browse...' })).toBeTruthy()
  expect(DEMO_EXAMPLES[0].label).toBe('Full Suite')
  expect(document.querySelector('[data-testid="ui2-start-examples"] .ui2-start-card')?.textContent).toContain('Full Suite')
})
it('returning users can hide and reveal examples with the persisted New UI choice', async () => {
  picker()
  await screen.findByText('Plate')
  const show = screen.getByTestId('ui2-start-show-examples').querySelector('input')!
  expect(show.checked).toBe(true)
  expect(screen.getByRole('button', { name: /Full Suite/ })).toBeTruthy()
  fireEvent.click(show)
  expect(show.checked).toBe(false)
  expect(screen.queryByRole('button', { name: /Full Suite/ })).toBeNull()
  fireEvent.click(show)
  expect(show.checked).toBe(true)
  expect(screen.getByRole('button', { name: /Full Suite/ })).toBeTruthy()
})
it('first-time desktop visitors keep examples visible after recents load', async () => {
  host.recentProjects.mockResolvedValueOnce([])
  picker()
  expect(await screen.findByRole('button', { name: /Full Suite/ })).toBeTruthy()
  expect((screen.getByTestId('ui2-start-show-examples').querySelector('input') as HTMLInputElement).checked).toBe(true)
})
it('the explicit Help Examples route stays expanded for returning users', async () => {
  render(<DemoExamplePickerModal initialSection="examples" onDismiss={() => {}} onOpened={() => {}} />)
  await screen.findByText('Plate')
  expect(screen.getByRole('button', { name: /Full Suite/ })).toBeTruthy()
})
it('File Open reaches the desktop browser and Home reaches the shared start window', async () => {
  host.openProjectFile.mockResolvedValueOnce(null as never)
  render(<><TopToolbar /><ProjectStartupFlow /></>)
  fireEvent.click(screen.getByTestId('ui2-home'))
  fireEvent.click(screen.getByTestId('ui2-home-open'))
  await waitFor(() => expect(host.openProjectFile).toHaveBeenCalledOnce())
  expect(useProjectPicker.getState().section).toBeNull()
  fireEvent.click(screen.getByTestId('ui2-home-page'))
  await screen.findByRole('dialog', { name: 'Home' })
})
it('both Help entry points open the shared picker on Examples even when bypass is enabled', () => {
  useUiPrefs.getState().setProjectOpenDirectly(true)
  useCamStore.getState().openModal('help')
  render(<HelpCenterModal />)
  const buttons = screen.getAllByRole('button', { name: 'Open an example project' })
  expect(buttons).toHaveLength(1)
  fireEvent.click(buttons[0])
  expect(useProjectPicker.getState().section).toBe('examples')
  expect(useCamStore.getState().activeModal).toBeNull()
})
it('browse cancellation keeps the picker and original project', async () => {
  host.openProjectFile.mockResolvedValueOnce(null as never)
  const before = useCamStore.getState().project
  const opened = picker()
  fireEvent.click(screen.getByRole('button', { name: 'Browse...' }))
  await waitFor(() => expect(host.openProjectFile).toHaveBeenCalledOnce())
  expect(opened).not.toHaveBeenCalled()
  expect(useCamStore.getState().project).toBe(before)
})
describe.each(['recent', 'browse', 'example'])('%s preserves the real unsaved-work guard', (route) => {
  async function start() {
    act(() => useCamStore.getState().updateProjectMeta({ name: 'Unsaved work' }))
    const opened = picker()
    if (route === 'recent') fireEvent.click(await findRecentCard('C:/parts/plate.camproject'))
    else fireEvent.click(screen.getByRole('button', { name: route === 'browse' ? 'Browse...' : /Fixture Plate/ }))
    return opened
  }
  it('Cancel retains changes, starts no replacement, and writes no recent', async () => {
    const opened = await start()
    await choose('cancel')
    await waitFor(() => expect(screen.queryByTestId('confirm-dialog')).toBeNull())
    expect(useCamStore.getState().project.name).toBe('Unsaved work')
    expect(useCamStore.getState().projectOpen).toBeNull()
    expect(opened).not.toHaveBeenCalled()
    expect(host.rememberProject).not.toHaveBeenCalled()
  })
  it('Discard opens the selected project; only disk files enter Recents', async () => {
    const opened = await start()
    await choose('alt')
    await waitFor(() => expect(opened).toHaveBeenCalled())
    expect(useCamStore.getState().project.id).toBe(replacementId)
    expect(host.saveFile).not.toHaveBeenCalled()
    expect(host.rememberProject).toHaveBeenCalledTimes(route === 'example' ? 0 : 1)
  })
  it('Save captures the edited project and picture before replacement', async () => {
    const opened = await start()
    await choose('confirm')
    await waitFor(() => expect(opened).toHaveBeenCalled())
    const saved = JSON.parse(String(host.saveFile.mock.calls[0]?.[1]))
    expect(saved.name).toBe('Unsaved work')
    expect(saved.thumbnail).toBe(picture)
    expect(host.rememberProject).toHaveBeenCalledWith(expect.objectContaining({ path: 'C:/parts/saved.camproject', thumbnail: picture }))
  })
  it('a cancelled save preserves all edits and never replaces', async () => {
    host.saveFile.mockResolvedValue(null)
    const opened = await start()
    await choose('confirm')
    await waitFor(() => expect(host.saveFile).toHaveBeenCalled())
    expect(opened).not.toHaveBeenCalled()
    expect(useCamStore.getState().project.name).toBe('Unsaved work')
    expect(host.rememberProject).not.toHaveBeenCalled()
  })
})
describe.each(['recent', 'browse'])('%s reopens the current disk path after the unsaved-work decision', (route) => {
  const path = 'C:/parts/plate.camproject'
  async function start() {
    await act(async () => { await useCamStore.getState().loadProjectFromFile(replacement) })
    let disk = replacement
    host.openProjectFile.mockImplementation(async () => ({ path, text: disk }))
    host.saveFile.mockImplementation(async (_name, data) => {
      disk = String(data)
      return path
    })
    act(() => useCamStore.getState().updateProjectMeta({ name: 'Same-path unsaved edit' }))
    const opened = picker()
    if (route === 'recent') fireEvent.click(await findRecentCard(path))
    else fireEvent.click(screen.getByRole('button', { name: 'Browse...' }))
    await screen.findByTestId('confirm-dialog')
    return { opened, disk: () => JSON.parse(disk) }
  }
  it('Save then reopen loads the just-saved contents from the same path', async () => {
    const { opened, disk } = await start()
    await choose('confirm')
    await waitFor(() => expect(opened).toHaveBeenCalledOnce())
    expect(host.saveFile).toHaveBeenCalledOnce()
    expect(disk().name).toBe('Same-path unsaved edit')
    expect(useCamStore.getState().project.name).toBe(disk().name)
    expect(liveProjectSaveState()).toBe('clean')
    expect(host.openProjectFile).toHaveBeenCalledExactlyOnceWith(route === 'recent' ? path : undefined)
  })
  it('Cancel reads nothing and keeps the edited project', async () => {
    const { opened } = await start()
    expect(host.openProjectFile).not.toHaveBeenCalled()
    await choose('cancel')
    await waitFor(() => expect(screen.queryByTestId('confirm-dialog')).toBeNull())
    expect(host.openProjectFile).not.toHaveBeenCalled()
    expect(opened).not.toHaveBeenCalled()
    expect(useCamStore.getState().project.name).toBe('Same-path unsaved edit')
  })
  it('Discard reads the existing disk contents only after the choice', async () => {
    const { opened, disk } = await start()
    expect(host.openProjectFile).not.toHaveBeenCalled()
    await choose('alt')
    await waitFor(() => expect(opened).toHaveBeenCalledOnce())
    expect(host.saveFile).not.toHaveBeenCalled()
    expect(useCamStore.getState().project.name).toBe(disk().name)
  })
  it('cancelling Save reads nothing and preserves the edited project', async () => {
    const { opened } = await start()
    host.saveFile.mockResolvedValue(null)
    await choose('confirm')
    await waitFor(() => expect(host.saveFile).toHaveBeenCalledOnce())
    expect(host.openProjectFile).not.toHaveBeenCalled()
    expect(opened).not.toHaveBeenCalled()
    expect(useCamStore.getState().project.name).toBe('Same-path unsaved edit')
  })
})
it('rejects a malformed file without promoting its recent entry', async () => {
  const before = useCamStore.getState().project
  await expect(openProjectText('{}', 'C:/parts/bad.camproject')).rejects.toThrow('could not be opened')
  expect(useCamStore.getState().project).toBe(before)
  expect(host.rememberProject).not.toHaveBeenCalled()
})
it('file-only thumbnails stay outside dirty comparisons and reject external image URLs', async () => {
  await openProjectText(JSON.stringify({ ...JSON.parse(replacement), thumbnail: picture }), 'C:/parts/plate.camproject')
  expect(liveProjectSaveState()).toBe('clean')
  expect(useCamStore.getState().project).not.toHaveProperty('thumbnail')
  expect(host.rememberProject).toHaveBeenCalledWith(expect.objectContaining({ thumbnail: picture }))
  expect(projectThumbnail('https://example.com/tracking.png')).toBeUndefined()
  expect(projectThumbnail('data:image/svg+xml;base64,abcd')).toBeUndefined()
  expect(projectThumbnail(`data:image/png;base64,${'A'.repeat(400_000)}`)).toBeUndefined()
})

it('ships a generated picture for every bundled example', () => {
  expect(DEMO_EXAMPLES.length).toBeGreaterThan(0)
  expect(DEMO_EXAMPLES.every((example) => typeof example.thumbnail === 'string')).toBe(true)
})

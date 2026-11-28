// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

// The title still mounts through the production New UI root and save path.
vi.mock('../../ui2/shell', async () => {
  const { typedMock } = await import('../support/typedMock')
  return typedMock<typeof import('../../ui2/shell')>({
    Ui2Shell: (await import('../../ui2/confirm/ConfirmModal')).ConfirmModal,
  })
})
const { Ui2Root } = await import('../../ui2/Ui2Root')
const { useCamStore, liveProjectSaveState } = await import('../../store')
const { clearProjectSaveBaseline } = await import('../../store/projectSaveBaseline')
const { createBlankSketch } = await import('../../lib/sketch/blankSketch')
const holder = await import('../../doc/documentHolder')
const { InMemoryDocumentStorage } = await import('../../doc/persist')

afterEach(() => {
  cleanup()
  holder.disposeDocumentAutosave()
  delete (globalThis as { liencamHost?: unknown }).liencamHost
  vi.restoreAllMocks()
})

// Review 7157111347: move all ten accepted title assertions out of p71,
// retaining cancelled/failed/racing Save, model-only, recovered and draft states.
it('shows the project name and unsaved mark through every accepted save state', async () => {
  useCamStore.getState().newProject()
  const saveFile = vi.fn<(...args: unknown[]) => Promise<string | null>>(async () => '/projects/plate.camproject')
  ;(globalThis as { liencamHost?: unknown }).liencamHost = { saveFile }
  const root = render(<Ui2Root />)
  expect(document.title).toBe(`${useCamStore.getState().project.name} - LienCAM`)
  act(() => { useCamStore.getState().updateProjectMeta({ name: 'Window plate' }) })
  await waitFor(() => expect(document.title).toBe('Window plate * - LienCAM'))

  saveFile.mockResolvedValueOnce(null)
  await act(async () => { await useCamStore.getState().saveProjectToFile() })
  expect(document.title).toBe('Window plate * - LienCAM')
  const failure = new Error('disk full')
  saveFile.mockRejectedValueOnce(failure)
  await act(async () => { await useCamStore.getState().saveProjectToFile().catch(() => {}) })

  let finish!: (filename: string) => void
  saveFile.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  let saving!: ReturnType<ReturnType<typeof useCamStore.getState>['saveProjectToFile']>
  act(() => { saving = useCamStore.getState().saveProjectToFile() })
  await waitFor(() => expect(saveFile).toHaveBeenCalledTimes(3))
  act(() => { useCamStore.getState().updateProjectMeta({ notes: 'Changed during save' }) })
  await act(async () => { finish('/projects/plate.camproject'); await saving })
  expect(document.title).toBe('Window plate * - LienCAM')

  await act(async () => { await useCamStore.getState().saveProjectToFile() })
  await waitFor(() => expect(document.title).toBe('Window plate - LienCAM'))
  const unregister = holder.registerLiveDocument(() => null, undefined, false)
  holder.startDocumentAutosave({ documentId: 'window-plate', storage: new InMemoryDocumentStorage() })
  act(() => { holder.markDocumentDirty() })
  await waitFor(() => expect(document.title).toBe('Window plate * - LienCAM'))
  holder.disposeDocumentAutosave()
  unregister()
  await act(async () => { await useCamStore.getState().saveProjectToFile() })
  expect(document.title).toBe('Window plate - LienCAM')
  root.unmount()

  clearProjectSaveBaseline()
  const recovered = render(<Ui2Root />)
  expect(document.title).toBe('Window plate * - LienCAM')
  recovered.unmount()
  useCamStore.getState().newProject()
  render(<Ui2Root />)
  const cleanTitle = document.title
  const sketch = createBlankSketch('draft-layer')
  act(() => { useCamStore.setState({ activeSketch: { ...sketch, entities: [
    { id: 'draft-line', kind: 'line', construction: false, start: { x: 0, y: 0 }, end: { x: 10, y: 0 } },
  ] } }) })
  expect(liveProjectSaveState()).toBe('clean')
  await waitFor(() => expect(document.title).toBe(cleanTitle.replace(' - LienCAM', ' * - LienCAM')))
  act(() => { useCamStore.setState({ activeSketch: null }) })
  await waitFor(() => expect(document.title).toBe(cleanTitle))
})

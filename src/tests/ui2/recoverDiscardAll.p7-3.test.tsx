// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { strToU8 } from 'fflate'
import { useCamStore } from '../../store'
import { documentIdForProject, setDocumentStorage } from '../../doc/documentHolder'
import { autosaveDataKey, autosaveStateKey } from '../../doc/persist/autosave'
import { InMemoryDocumentStorage } from '../../doc/persist/storage'
import { LibraryWindows } from '../../ui2/home/LibraryWindows'
import { useLibraryWindow } from '../../ui2/home/libraryStores'
import { noteJob, resetJobLedgerForTest } from '../../ui2/home/jobLedger'
import { ConfirmModal } from '../../ui2/confirm/ConfirmModal'

afterEach(() => {
  cleanup()
  useLibraryWindow.getState().hide()
  useCamStore.getState().resolveConfirm(false)
  setDocumentStorage(null)
  resetJobLedgerForTest()
  vi.restoreAllMocks()
})

it('asks once before discarding every closed-project recovery, including copies outside the recent ledger', async () => {
  localStorage.clear()
  resetJobLedgerForTest()
  const storage = new InMemoryDocumentStorage()
  setDocumentStorage(storage)
  const activeId = useCamStore.getState().project.id
  const ids = ['bracket', 'plate', 'older-than-ledger', activeId, 'clean-checkpoint']
  for (const id of ids) {
    const documentId = documentIdForProject(id)
    await storage.write(autosaveDataKey(documentId), new Uint8Array([1, 2, 3]))
    await storage.write(autosaveStateKey(documentId), strToU8(JSON.stringify({ unclean: id !== 'clean-checkpoint', revision: 7 })))
  }
  await storage.write('unrelated.bin', new Uint8Array([9]))
  for (const id of ids.slice(0, 2)) noteJob({ id, name: id, beds: 1, setups: 1, machines: ['Mill'], needsRecalc: 0, ready: 1, ops: 1, seenAt: new Date().toISOString() })
  const before = storage.keys()
  const project = useCamStore.getState().project
  const confirm = vi.spyOn(useCamStore.getState(), 'requestConfirm')
  useLibraryWindow.getState().show('recover')
  render(<><LibraryWindows /><ConfirmModal /></>)
  await screen.findByTestId('ui2-lib-restore-bracket')
  const discard = screen.getByRole('button', { name: 'Discard all' })
  fireEvent.click(discard)
  fireEvent.click(discard)
  expect(confirm).toHaveBeenCalledTimes(1)
  expect(storage.keys()).toEqual(before)
  await act(async () => { fireEvent.click(screen.getByTestId('confirm-dialog-cancel')) })
  expect(storage.keys()).toEqual(before)
  fireEvent.click(discard)
  expect(confirm).toHaveBeenCalledTimes(2)
  await act(async () => { fireEvent.click(within(screen.getByTestId('confirm-dialog')).getByRole('button', { name: 'Discard all' })) })
  expect(confirm).toHaveBeenCalledTimes(2)
  for (const id of ids.slice(0, 3)) {
    expect(await storage.read(autosaveDataKey(documentIdForProject(id)))).toBeUndefined()
    expect(await storage.read(autosaveStateKey(documentIdForProject(id)))).toBeUndefined()
  }
  expect(storage.keys()).toEqual(before.filter(key => !ids.slice(0, 3).some(id => key.includes(encodeURIComponent(documentIdForProject(id))))))
  expect(screen.getByTestId('ui2-lib-recover').textContent).toContain('Nothing to recover')
  expect(useCamStore.getState().project).toBe(project)
})

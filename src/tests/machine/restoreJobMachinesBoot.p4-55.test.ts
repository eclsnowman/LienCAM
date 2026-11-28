// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'

it('boots with the restore module imported first and restores into the bound store', async () => {
  vi.resetModules()
  // main.tsx can load the restore before the store. Its job-ledger dependency
  // initializes the store before the restore module's own body has run.
  const { restoreJobMachines } = await import('../../lib/machine/restoreJobMachines')
  const { useCamStore } = await import('../../store')
  const machine = {
    ...structuredClone(useCamStore.getState().machineLibrary[0]),
    id: 'restore-first-boot',
    name: 'Restore first boot',
  }
  useCamStore.setState({ machineLibrary: [], removedMachineIds: [], consoleEvents: [] })

  await expect(restoreJobMachines([async () => [{ machine }]])).resolves.toEqual([machine.name])
  expect(useCamStore.getState().machineLibrary).toEqual([machine])
})

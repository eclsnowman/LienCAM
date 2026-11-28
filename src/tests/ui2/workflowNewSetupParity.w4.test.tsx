// @vitest-environment jsdom
// W4: `setup.newSetup` with a name (no card) stores the setup the Setup card's Create stores when
// it opens for a new setup and the person changes nothing but the name. One case per stock the
// card picks: the one stock holding the parts, and no stock at all (the derived box). Each case
// creates through the real SetupModal and through the command, and compares the two records
// without the ids each one mints.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { CommandContext } from '../../commands/types'
import type { PhysicalStock, Setup, Vec3 } from '../../types'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return mem.size }, clear: () => mem.clear(), key: (i: number) => [...mem.keys()][i] ?? null,
  getItem: (k: string) => mem.get(k) ?? null, removeItem: (k: string) => { mem.delete(k) }, setItem: (k: string, v: string) => { mem.set(k, String(v)) },
} })

const { SetupModal } = await import('../support/newUiSurfaces')
const { useCamStore } = await import('../../store')
const { workspaceRegistry } = await import('../../ui2/registry/default')

const box = (min: Vec3, max: Vec3) => ({
  min, max, size: { x: max.x - min.x, y: max.y - min.y, z: max.z - min.z },
  center: { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, z: (min.z + max.z) / 2 },
})
const plate: PhysicalStock = { id: 'plate-stock', name: 'Plate', mode: 'explicit',
  bounds: box({ x: 0, y: 0, z: 0 }, { x: 100, y: 60, z: 12 }), position: { x: 10, y: 20, z: 0 } } as PhysicalStock
const VIEW_BOX = { min: { x: 10, y: 20, z: 0 }, max: { x: 110, y: 80, z: 12 } }

function install(stocks: PhysicalStock[]): void {
  ;(window as unknown as Record<string, unknown>).__cncViewport = { getStockBounds: () => VIEW_BOX }
  act(() => {
    useCamStore.setState(s => ({ activeModal: null, editingSetupId: null, project: { ...s.project, stocks, setups: [], activeSetupId: null,
      geometry: (stocks.length > 0 ? [{ id: 'part-1', name: 'Part', stockId: stocks[0].id }] : []) as unknown as typeof s.project.geometry } }))
  })
}

/** The record without the ids each path mints. A part link's id is minted from its setup's id
 *  (link-<setup id>-<part id>, src/lib/project/beds.ts), so the setup id is taken out of it too. */
function comparable(setup: Setup) {
  const { id, wcs, ...rest } = JSON.parse(JSON.stringify(setup)) as Setup
  const { id: _wcsId, ...wcsRest } = wcs
  const partLinks = rest.partLinks?.map(l => ({ ...l, id: l.id.replace(id, '<setup>') }))
  return { ...rest, ...(partLinks === undefined ? {} : { partLinks }), wcs: wcsRest }
}

async function viaCard(): Promise<Setup> {
  render(<SetupModal />)
  act(() => { useCamStore.getState().openModal('new-setup') })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^OK$/ })) })
  expect(useCamStore.getState().activeModal).toBeNull()
  cleanup()
  return useCamStore.getState().project.setups.at(-1)!
}

async function viaCommand(name: string): Promise<Setup> {
  const result = await workspaceRegistry.commandRegistry.run('setup.newSetup', { workspace: 'setup', name } as CommandContext)
  expect(result).toEqual({ ran: true })
  expect(useCamStore.getState().activeModal).toBeNull()
  return useCamStore.getState().project.setups.at(-1)!
}

beforeEach(() => { act(() => { useCamStore.getState().closeModal() }) })
afterEach(() => {
  cleanup()
  delete (window as unknown as Record<string, unknown>).__cncViewport
})

describe('W4: New setup with no card stores what the card stores', () => {
  for (const [label, stocks] of [['the one stock holding the part', [plate]], ['no stock (the derived box)', []]] as const) {
    it(`on ${label}`, async () => {
      install([...stocks])
      const card = await viaCard()
      install([...stocks])
      const command = await viaCommand(card.name)
      expect(comparable(command)).toEqual(comparable(card))
      expect(useCamStore.getState().project.activeSetupId).toBe(command.id)
    })
  }
})

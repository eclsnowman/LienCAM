// @vitest-environment jsdom
// Owner 11-24 / ADR-0040: caches and status signatures cannot own mirror facts.
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import type { MachineConfig } from '../../types'

const data = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (key: string) => data.get(key) ?? null,
  setItem: (key: string, value: string) => { data.set(key, value) },
  removeItem: (key: string) => { data.delete(key) },
  clear: () => data.clear(),
  key: (index: number) => [...data.keys()][index] ?? null,
  get length() { return data.size },
} })
const { adoptMachineDocument, useCamStore } = await import('../../store')
const { useMachineActions } = await import('../../store/machineActionsStore')
const { resolveBuiltinLines } = await import('../../lib/machine/machineActions')
const { definitionSignature } = await import('../../components/machine/definition/useMachineDefinitionPanel')
const profile = (): MachineConfig => JSON.parse(readFileSync('docs/machine/profiles/LienCNCV2.machine.json', 'utf8'))

it('definition status compares the same authority before and after mirror removal', () => {
  const raw = profile()
  expect(definitionSignature(raw)).toBe(definitionSignature(adoptMachineDocument(raw)))
})

it('action persistence drops masked overrides and parks while the runtime view uses the record', () => {
  const library = useCamStore.getState().machineLibrary
  const actions = useMachineActions.getState().byMachine
  try {
    const record = { ...profile(), id: 'p3-19-action-cache', actionOverrides: { spindleCw: ['M301'] } }
    useCamStore.getState().addMachineToLibrary(record)
    const stale = { overrides: { spindleCw: ['M999'] }, custom: [], parks: [{ id: 'old', label: 'Old', x: 1, y: 2, z: 3 }], toolChangeParkId: 'old', safeZMachine: 777 }
    useMachineActions.setState({ byMachine: { [record.id]: stale } })
    expect(resolveBuiltinLines(stale, record.controller, 'spindleCw', record)).toEqual(['M301'])
    const options = useMachineActions.persist.getOptions()
    const written = options.partialize?.(useMachineActions.getState())
    expect(written?.byMachine[record.id]?.overrides).toEqual({})
    expect(written?.byMachine[record.id]?.parks).toBeUndefined()
    expect(written?.byMachine[record.id]).not.toHaveProperty('safeZMachine')
    expect(written?.byMachine[record.id]?.toolChangeParkId).toBeUndefined()
    const loaded = options.merge?.({ byMachine: { [record.id]: stale } }, useMachineActions.getState())
    expect(loaded?.byMachine[record.id]?.overrides).toEqual({ spindleCw: ['M301'] })
    expect(loaded?.byMachine[record.id]?.parks).toBeUndefined()
  } finally {
    useCamStore.setState({ machineLibrary: library })
    useMachineActions.setState({ byMachine: actions })
  }
})

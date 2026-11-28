// @vitest-environment jsdom
// WO-2211 follow-up (#1152): on a new card draft, switching to a tool with no library stepover goes
// back to the flat default, as the window does; it no longer keeps the previous tool's stepover.
import { act } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Setup, Tool } from '../../types'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v),
  removeItem: (k: string) => memory.delete(k), clear: () => memory.clear(),
} })

const { useCamStore } = await import('../../store')
const { editDraftValue, newOperationDraft } = await import('../../store/slices/toolpaths')
const { defaultsFor } = await import('../../lib/opschema')
const { schema3dFor } = await import('../../lib/opschema/schemas/3d')

const ball = { type: 'ball_end_mill', diameter: 6, fluteLength: 25, shankDiameter: 6, overallLength: 60, numberOfFlutes: 2 }
const tools = [
  { ...ball, id: 'with', name: 'Ball 6 (library stepover)', feedsAndSpeeds: { default: { feedRate: 1200, plungeRate: 400, spindleSpeed: 12000, stepover: 0.4 } } },
  { ...ball, id: 'without', name: 'Ball 6', feedsAndSpeeds: { default: { feedRate: 1200, plungeRate: 400, spindleSpeed: 12000 } } },
] as unknown as Tool[]

beforeEach(() => {
  act(() => useCamStore.getState().newProject())
  const setup = { id: 'setup-1', name: 'Setup 1', notes: '', operations: [],
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
    wcs: { id: 'wcs-1', label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 0 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 } } } as unknown as Setup
  useCamStore.setState({ toolLibrary: tools, computeOperationToolpath: vi.fn(),
    project: { ...useCamStore.getState().project, setups: [setup], activeSetupId: setup.id } })
})

describe('WO-2211 a card draft follows the chosen tool\'s stepover', () => {
  it.each(['parallel_3d', 'steep_shallow_3d', 'adaptive_3d'])('%s: a tool without one goes back to the default', type => {
    const stepover = (d: unknown) => ((d as { params: Record<string, unknown> }).params).stepover
    const flat = defaultsFor(schema3dFor(type as never)!, { toolDiameter: 6 })['params.stepover']
    let draft = newOperationDraft('setup-1', type)
    draft = editDraftValue(draft, 'toolId', 'with')
    expect(stepover(draft)).not.toBe(flat)
    draft = editDraftValue(draft, 'toolId', 'without')
    expect(stepover(draft)).toBe(flat)
  })
})

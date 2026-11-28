// B-05 slice 4 (configurations on for everyone): what the captures found.
//   1. The placed part's card (with its Shape section) opens for the project's first 3D part, whose
//      body rows carry no item id: the setup tree already counts those rows as that part's.
//   2. An operation out of date because its part's copy switched configuration says so on its card,
//      by name: "Project Model switched from Standard to Short". An edit of the part still shows the
//      plain Part changed pill, as before.
import { describe, expect, it } from 'vitest'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v),
  removeItem: (k: string) => memory.delete(k), clear: () => memory.clear(),
} })

const { operationState } = await import('../../ui2/operation-card/operationState')
const { linkOfSelection } = await import('../../ui2/setup/objectCards')
import type { Project } from '../../types'

const pose = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }
const body = (id: string, over: Record<string, unknown> = {}) => ({ id, name: id, format: 'model', ...over })

describe('B-05 slice 4: the surfaces configurations show', () => {
  it('a body row of the first 3D part (no item id) selects its placed copy', () => {
    const project = {
      activeSetupId: 's1',
      geometry: [body('modelbody:F1'), body('modelbody:G1', { modelItemId: 'item-2' }), { id: 'dxf-1', name: 'dxf-1', format: 'dxf' }],
      setups: [{ id: 's1', name: 'Setup 1', operations: [], partLinks: [
        { id: 'l-legacy', partId: 'legacy', partKind: 'model-item', pose },
        { id: 'l-two', partId: 'item-2', partKind: 'model-item', pose },
      ] }],
    } as unknown as Project
    expect(linkOfSelection(project, 'modelbody:F1')?.link.id).toBe('l-legacy')
    expect(linkOfSelection(project, 'modelbody:G1')?.link.id, 'a part with an item id, as before').toBe('l-two')
    expect(linkOfSelection(project, 'dxf-1'), 'a file part this setup does not place').toBeNull()
  })

  it('a configuration switch says which part and from what to what; a part edit keeps the plain pill', () => {
    const switched = { id: 'o', name: 'Face 1', type: 'face', status: 'outdated', params: {},
      outdatedReason: { kind: 'configuration', partName: 'Project Model', from: 'Standard', to: 'Short' } } as never
    expect(operationState(switched).pill.label).toBe('Part changed')
    expect(operationState(switched).reason).toBe('Project Model switched from Standard to Short')
    const edited = { id: 'o', name: 'Face 1', type: 'face', status: 'outdated', params: {}, outdatedReason: { kind: 'parts' } } as never
    expect(operationState(edited).reason).toBeUndefined()
  })
})

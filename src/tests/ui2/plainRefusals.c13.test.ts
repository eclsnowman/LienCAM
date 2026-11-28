// Workflow review C-13: refusals on the operation cards used the engines' words ("...island
// roughing contour does not fit inside the outer tool-center envelope... Refusing to emit a
// wall-overcutting toolpath."). The card and the design tree now say what to do instead.
import { describe, expect, it } from 'vitest'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v),
  removeItem: (k: string) => memory.delete(k), clear: () => memory.clear(),
} })

const { plainReason } = await import('../../ui2/operation-card/plainReason')
const { operationState } = await import('../../ui2/operation-card/operationState')

const ISLAND = 'Pocket: island clearance is too narrow for the selected tool and radial stock to leave. The complete island roughing contour does not fit inside the outer tool-center envelope. Use a smaller tool, reduce stock to leave, or change the geometry. Refusing to emit a wall-overcutting toolpath.'
const BORE = 'Bore: loop 3 is not round enough for circular bore milling. Use a circular loop or pick a 3D cylindrical bore face.'

describe('C-13 refusals say what to do', () => {
  it('the narrow pocket gap: use a smaller tool', () => {
    expect(plainReason(ISLAND)).toBe('A gap in this pocket is narrower than the tool. Use a smaller tool')
  })
  it('a Bore on a loop that is not round: pick round holes only', () => {
    expect(plainReason(BORE)).toBe('Pick round holes only under Geometry')
  })
  it('Contour and Chamfer before geometry: pick what to cut', () => {
    for (const m of ['Chamfer Smart Height requires at least one selected edge loop.', 'Chamfer Smart Height requires at least one selected closed edge loop.',
      'Contour Smart Height requires at least one closed outline.', 'Engrave Smart Height requires selected geometry.']) {
      expect(plainReason(m), m).toBe('Pick what to cut under Geometry; the heights follow from it')
    }
  })
  it('a stored failed operation shows the plain words on its card', () => {
    const op = { id: 'p1', name: 'Pocket 1', type: 'pocket_2d', status: 'error', errorMessage: ISLAND, params: {} } as never
    expect(operationState(op).reason).toBe('A gap in this pocket is narrower than the tool. Use a smaller tool')
  })
  it('a message with no plain words is shown as it is', () => {
    expect(plainReason('Something else went wrong.')).toBe('Something else went wrong.')
  })
})

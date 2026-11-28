// Review B-17: the Gear tool's second click sets the pitch radius. Before, the gear was sized only
// by teeth x module wherever you clicked (a click 60 px out drew a gear ~330 px across). Teeth stay
// as typed and the module follows, so the panel shows the teeth and module the gear was drawn with.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Vec2 } from '../../lib/sketch/types'
import { expandBlocksForGeometry } from '../../lib/sketch/blocks'
import { toolPreview } from '../../lib/sketch/tools/toolMachine'
import { toolStepStatus } from '../../lib/sketch/tools/toolSteps'
import { ensureClipperReady } from '../../lib/cam/face2d/clipperOffset'

class StubWorker { onmessage = null; onerror = null; postMessage(): void {} terminate(): void {} }
vi.stubGlobal('Worker', StubWorker)
vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined })
let store: typeof import('../../store').useCamStore
let tools: typeof import('../../lib/sketch/sketcher').sketcherTools
let toolStore: typeof import('../../lib/sketch/sketcher').sketcherToolStore
beforeAll(async () => {
  ;({ useCamStore: store } = await import('../../store'))
  ;({ sketcherTools: tools, sketcherToolStore: toolStore } = await import('../../lib/sketch/sketcher'))
  await ensureClipperReady()
})
beforeEach(() => {
  store.getState().startNewSketch()
  toolStore.setState({ constructionMode: false, chain: null })
  tools.setGearParams({ teeth: 20, module: 2, pressureAngle: 20, rootFillet: 0.3 })
})

const center = { x: 4, y: 1 }
const away = (r: number): Vec2 => ({ x: center.x, y: center.y + r })
const dist = (p: Vec2): number => Math.hypot(p.x - center.x, p.y - center.y)

describe('Review B-17: the second click sets the gear pitch radius', () => {
  it('the hover preview tip circle follows the cursor distance (pitch + one module)', () => {
    tools.armTool('gear'); tools.click(center, 0.05, null, false)
    const st = toolStore.getState()
    for (const r of [5, 30]) { // module r / 10 is exact to 0.001 mm at these radii
      const pts = toolPreview(st, away(r), { gearParams: st.gearParams })!
      // 20 teeth at pitch radius r: module = r / 10, tip = r + module.
      expect(Math.max(...pts.map(dist))).toBeCloseTo(r + r / 10, 3)
    }
  })

  it('the click draws the pitch circle through the click and the panel shows the module used', () => {
    tools.armTool('gear'); tools.click(center, 0.05, null, false)
    tools.click(away(30), 0.05, null, false, () => store.getState().pushHistory())
    const sk = store.getState().activeSketch!
    const pitch = sk.entities.find((e) => e.kind === 'circle') as { radius: number }
    expect(pitch.radius).toBeCloseTo(30, 6)
    const flat = expandBlocksForGeometry(sk.entities, sk.constraints, sk.blockDefs).entities.filter((e) => !e.construction)
    const tips = flat.flatMap((e) => (e.kind === 'line' ? [e.start, e.end] : e.kind === 'arc' ? [e.center] : []))
    expect(Math.max(...tips.map(dist))).toBeLessThanOrEqual(33 + 1e-6)
    expect(toolStore.getState().gearParams).toMatchObject({ teeth: 20, module: 3 })
  })

  it('the prompt says the click sets the pitch radius', () => {
    tools.armTool('gear'); tools.click(center, 0.05, null, false)
    expect(toolStepStatus(toolStore.getState())!.prompt).toBe('Click to set the pitch radius and rotation')
  })

  it('rounds the module to 0.001 mm so the panel reads cleanly', () => {
    tools.armTool('gear'); tools.click(center, 0.05, null, false)
    tools.click(away(6.62194), 0.05, null, false, () => store.getState().pushHistory())
    expect(toolStore.getState().gearParams.module).toBe(0.662)
  })
})

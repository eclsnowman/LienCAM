// G7 (edit-in-view audit): Gear's driving value in the view. While the gear
// is being sized, the near-cursor box shows the MODULE its second click bakes
// (B-17); a typed module places that click where it bakes exactly that module.

import { describe, it, expect } from 'vitest'
import { drawValueScalar, gearRimForModule } from '../../lib/sketch/tools/drawValue'
import { gearParamsAt, DEFAULT_GEAR_PARAMS } from '../../lib/sketch/tools/gearTool'
import type { ToolState } from '../../lib/sketch/tools/toolMachine'

const gear: ToolState = { tool: 'gear', chain: { kind: 'gear', center: { x: 5, y: 5 } } }
const params = { ...DEFAULT_GEAR_PARAMS, teeth: 24 }

describe('G7 gear module in the view', () => {
  it('shows the module the click would bake', () => {
    const cursor = { x: 5, y: 35 } // pitch radius 30 -> module 2 * 30 / 24 = 2.5
    expect(drawValueScalar(gear, cursor, { gearParams: params }))
      .toEqual({ kind: 'length', value: 2.5, anchor: { x: 5, y: 5 } })
    expect(drawValueScalar(gear, { x: 5, y: 5 }, { gearParams: params })).toBeNull()
    expect(drawValueScalar({ tool: 'gear', chain: null }, cursor, { gearParams: params })).toBeNull()
  })

  it('a typed module lands the click at the pitch radius along the cursor, and the click bakes that module', () => {
    const rim = gearRimForModule(gear, { x: 15, y: 5 }, 1.75, params)!
    expect(rim.x).toBeCloseTo(5 + 1.75 * 24 / 2, 9)
    expect(rim.y).toBeCloseTo(5, 9)
    expect(gearParamsAt({ x: 5, y: 5 }, rim, params).module).toBe(1.75)
  })

  it('refuses a module that is not positive, and other tools', () => {
    for (const v of [0, -1, NaN]) expect(gearRimForModule(gear, { x: 15, y: 5 }, v, params)).toBeNull()
    expect(gearRimForModule({ tool: 'line', chain: null }, { x: 1, y: 1 }, 2, params)).toBeNull()
  })
})

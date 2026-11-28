// WO-3275 debt pay-down (11-04): screens take CAM engine rules through store seams, not lib/cam
// (UI standard 10). Each seam re-exports the engine's own function, so behaviour is byte-identical:
// the seam IS the engine function, and the screen that used to import lib/cam now imports none.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import * as store from '../../store'
import * as reachFrame from '../../lib/cam/reachShortfallFrame'
import * as modelOrigin from '../../lib/cam/modelOrigin'

const imports = (file: string) => [...readFileSync(file, 'utf8').matchAll(/\bimport\s+(?!type\b)[^'"]*?from\s*['"]([^'"]+)['"]/g)].map(m => m[1])

describe('WO-3275 store seams', () => {
  it('reach shortfall: the notice reads isDepthShort through the store, the same function', () => {
    expect(store.isDepthShort).toBe(reachFrame.isDepthShort)
    expect(imports('src/components/cam/ReachShortfallNotice.tsx').filter(s => /lib\/cam/.test(s))).toEqual([])
  })

  it('STL tools: useStlTools reads isStlBackedMeshFormat through the store, the same function', () => {
    expect(store.isStlBackedMeshFormat).toBe(modelOrigin.isStlBackedMeshFormat)
    expect(imports('src/components/model3d/runtime/tools/useStlTools.ts').filter(s => /lib\/cam/.test(s))).toEqual([])
  })
})

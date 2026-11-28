// Review B-19 (rank 74): "Same padded card style as other Properties cards". The Inspect card's slot
// carries the kit card inset, and the Parameters panel's own heading is not drawn under the card
// title that already names it.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const src = (p: string) => readFileSync(join(__dirname, '../..', p), 'utf8')

describe('B-19: Inspect card inset', () => {
  const css = src('ui2/model/model.css')
  it('pads the inspect slot with the kit spacing tokens', () => {
    expect(css).toMatch(/\.ui2-model-inspect-slot\s*\{\s*padding:\s*var\(--sp4\)\s+var\(--sp5\);\s*\}/)
  })
  it('hides the Parameters panel heading inside the card', () => {
    expect(css).toMatch(/\.ui2-model-inspect-slot \.params-table-title\s*\{\s*display:\s*none;\s*\}/)
    expect(src('components/model3d/params/ParametersTable.tsx')).toContain('className="params-table-title"')
  })
})

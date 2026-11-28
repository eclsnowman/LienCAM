// @vitest-environment jsdom
// Part editor audit (W2d captions): a folded ribbon group draws one big button named by the group's
// caption, so its caption row stays empty (no caption twice) and the button carries the ▾.
// Evidence: src/tests/evidence/RIBBON-FOLD.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { RibbonGroup } from '../../components/kit'

const src = path.resolve(__dirname, '../..')
const read = (f: string) => readFileSync(path.join(src, f), 'utf8')

describe('a folded ribbon group shows its caption once', () => {
  it('marks a folded group and hides its caption from the reader', () => {
    const { getByTestId } = render(<RibbonGroup caption="Symmetry" testId="g" folded><button type="button">Symmetry</button></RibbonGroup>)
    const g = getByTestId('g')
    expect(g.hasAttribute('data-folded')).toBe(true)
    expect(g.querySelector('.kit-ribbongroup-caption')?.getAttribute('aria-hidden')).toBe('true')
    const open = render(<RibbonGroup caption="Select" testId="h"><button type="button">All</button></RibbonGroup>).getByTestId('h')
    expect(open.hasAttribute('data-folded')).toBe(false)
    expect(open.querySelector('.kit-ribbongroup-caption')?.hasAttribute('aria-hidden')).toBe(false)
  })

  it('the band passes the fold, and the style hides the caption and draws the ▾ on the button', () => {
    expect(read('ui2/shell/RibbonBand.tsx')).toMatch(/testId=\{`ui2-group-\$\{g\.id\}`\} folded=\{folded\.has\(g\.id\)\}/)
    const css = read('components/kit/actions/actions.css')
    expect(css).toMatch(/\.kit-ribbongroup\[data-folded\] > \.kit-ribbongroup-caption \{ visibility: hidden; \}/)
    expect(css).toMatch(/\.kit-ribbongroup\[data-folded\] \.kit-buttonwrap\[data-form="big"\] \.kit-button-label::after/)
  })
})

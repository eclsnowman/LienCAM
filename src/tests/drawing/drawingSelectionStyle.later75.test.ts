// @vitest-environment jsdom
// LATER-75 review: the broken-balloon ring rule must not replace the selected-annotation blue fill, and
// unselected balloon text stays black. Loads the real drawing stylesheet.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

const CSS = readFileSync(join(__dirname, '../../components/model3d/drawing/drawing.css'), 'utf8')
const SVG = 'http://www.w3.org/2000/svg'

function mount(markup: string) {
  const style = document.createElement('style')
  style.textContent = CSS
  document.head.appendChild(style)
  const svg = document.createElementNS(SVG, 'svg')
  svg.innerHTML = markup
  document.body.appendChild(svg)
  return svg
}

describe('drawing selection styles with balloon anchoring', () => {
  afterEach(() => { document.head.innerHTML = ''; document.body.innerHTML = '' })

  it('keeps selected dimension and balloon text blue', () => {
    const svg = mount(`<g class="drawing-dim is-selected"><text class="drawing-dim-text">10</text></g>
      <g class="drawing-balloon is-selected"><text class="drawing-balloon-text">1</text></g>`)
    const texts = [...svg.querySelectorAll('text')]
    expect(texts).toHaveLength(2)
    for (const text of texts) expect(getComputedStyle(text).fill).toMatch(/1060d0|16, 96, 208/)
  })

  it('does not stroke selected dimension text orange', () => {
    const svg = mount('<g class="drawing-dim is-selected"><text class="drawing-dim-text">10</text></g>')
    expect(getComputedStyle(svg.querySelector('text')!).stroke).not.toMatch(/c25400|194, 84, 0/)
  })

  it('colours only a broken balloon ring orange, and leaves unselected balloon text unblued', () => {
    const svg = mount(`<g class="drawing-balloon is-broken"><circle class="drawing-balloon-ring" /><text class="drawing-balloon-text">2</text></g>
      <g class="drawing-balloon"><circle class="drawing-balloon-ring" /></g>`)
    const rings = svg.querySelectorAll('circle')
    expect(getComputedStyle(rings[0]).stroke).toMatch(/c25400|194, 84, 0/)
    expect(getComputedStyle(rings[1]).stroke).not.toMatch(/c25400|194, 84, 0/)
    expect(getComputedStyle(svg.querySelector('text')!).fill).not.toMatch(/1060d0|16, 96, 208/)
  })
})

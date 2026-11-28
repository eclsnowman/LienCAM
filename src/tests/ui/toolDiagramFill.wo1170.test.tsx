// @vitest-environment jsdom

import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { ToolDiagram, type ToolDiagramProps } from '../support/newUiSurfaces'

const standard: ToolDiagramProps = {
  type: 'drill', diameter: 3, shankDiameter: 3, overallLength: 100,
  fluteLength: 70, shoulderLength: 78, lengthBelowHolder: 85,
  angleFromAxisDeg: 59, coating: 'none',
}

const wide: ToolDiagramProps = {
  type: 'slitting_saw', diameter: 80, shankDiameter: 12, overallLength: 60,
  fluteLength: 2, shoulderLength: 20, lengthBelowHolder: 35,
  neckDiameter: 6, coating: 'none',
}

afterEach(cleanup)

describe('New UI tool drawing fill and dimensions', () => {
  it.each([
    ['standard', standard, 'standard'],
    ['wide', wide, 'wide'],
  ] as const)('%s layout keeps its large profile area while the viewBox grows around dimensions', (_name, props, _layout) => {
    const { container } = render(<ToolDiagram {...props} />)
    const svg = container.querySelector('svg')
    expect(svg?.getAttribute('role')).toBe('img')
    const points = [...(svg?.querySelectorAll('.tl-dw-flute, .tl-dw-shank') ?? [])]
      .flatMap(p => (p.getAttribute('points') ?? '').split(' ').map(pair => pair.split(',').map(Number)))
    expect(points.length).toBeGreaterThan(3)
    const xs = points.map(p => p[0]), ys = points.map(p => p[1])
    const width = Math.max(...xs) - Math.min(...xs)
    const height = Math.max(...ys) - Math.min(...ys)
    expect(width >= 180 || height >= 300).toBe(true)
    const [, , viewWidth, viewHeight] = (svg?.getAttribute('viewBox') ?? '').split(/\s+/).map(Number)
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(0)
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(0)
    expect(Math.max(...xs)).toBeLessThan(viewWidth)
    expect(Math.max(...ys)).toBeLessThan(viewHeight)
    for (const dimension of ['cutter', 'shank', 'lf', 'oal']) {
      expect(svg?.querySelector(`[data-testid="tl-dim-${dimension}"]`)).not.toBeNull()
    }
  })
})

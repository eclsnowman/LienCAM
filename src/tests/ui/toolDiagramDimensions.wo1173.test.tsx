// @vitest-environment jsdom

import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { ToolDiagram, type ToolDiagramProps } from '../support/newUiSurfaces'
import type { Tool } from '../../types'
import { buildToolProfile } from '../../lib/tool/toolProfile'

const fixtures: Array<{ name: string; props: ToolDiagramProps }> = [
  {
    name: 'standard flat end mill',
    props: {
      type: 'flat_end_mill', diameter: 6, shankDiameter: 8, overallLength: 50,
      fluteLength: 18, shoulderLength: 22, lengthBelowHolder: 28, coating: 'tin',
    },
  },
  {
    name: 'hairline drill',
    props: {
      type: 'drill', diameter: 3, shankDiameter: 3, overallLength: 100,
      fluteLength: 70, shoulderLength: 78, lengthBelowHolder: 85,
      angleFromAxisDeg: 59, coating: 'none',
    },
  },
  {
    name: 'wide face mill',
    props: {
      type: 'face_mill', diameter: 50, shankDiameter: 16, overallLength: 80,
      fluteLength: 8, shoulderLength: 20, lengthBelowHolder: 40, coating: 'tialn',
    },
  },
  {
    name: 'wide slitting saw',
    props: {
      type: 'slitting_saw', diameter: 80, shankDiameter: 12, overallLength: 60,
      fluteLength: 2, shoulderLength: 20, lengthBelowHolder: 35,
      neckDiameter: 6, coating: 'none',
    },
  },
  {
    name: 'realistic v bit with cone taller than flute',
    props: {
      type: 'v_bit', diameter: 12, shankDiameter: 6, overallLength: 50,
      fluteLength: 10, shoulderLength: 16, lengthBelowHolder: 25,
      angleFromAxisDeg: 30, coating: 'none',
    },
  },
  {
    name: 'extreme v bit with cone taller than flute',
    props: {
      type: 'v_bit', diameter: 32, shankDiameter: 8, overallLength: 80,
      fluteLength: 18, shoulderLength: 28, lengthBelowHolder: 45,
      angleFromAxisDeg: 15, coating: 'none',
    },
  },
  {
    name: 'extreme chamfer mill with cone taller than flute',
    props: {
      type: 'chamfer_mill', diameter: 32, shankDiameter: 8, overallLength: 90,
      fluteLength: 15, shoulderLength: 25, lengthBelowHolder: 50,
      angleFromAxisDeg: 30, coating: 'none',
    },
  },
  {
    name: 'extreme countersink with cone taller than flute',
    props: {
      type: 'countersink', diameter: 50, shankDiameter: 12, overallLength: 80,
      fluteLength: 12, shoulderLength: 22, lengthBelowHolder: 45,
      angleFromAxisDeg: 45, coating: 'none',
    },
  },
]

function asTool(props: ToolDiagramProps): Tool {
  return { id: 'test', name: '', numberOfFlutes: 0, material: 'carbide', notes: '', feedsAndSpeeds: {}, ...props }
}
function line(svg: SVGSVGElement, id: string) {
  const group = svg.querySelector(`[data-testid="${id}"]`)!
  const path = group.querySelector('path')!
  const coords = path.getAttribute('d')!.match(/-?\d+(?:\.\d+)?/g)!.map(Number)
  expect(coords).toHaveLength(4)
  expect(coords.every(Number.isFinite)).toBe(true)
  expect(path.getAttribute('marker-start')).toMatch(/^url\(#/)
  expect(path.getAttribute('marker-end')).toBe(path.getAttribute('marker-start'))
  return { group, x1: coords[0], y1: coords[1], x2: coords[2], y2: coords[3] }
}
afterEach(cleanup)

// Owner 2026-10-31 / ADR-0040: New UI dimensions are boxed paths, not Classic
// extension lines. Lbh and the tip-angle flank leader belonged only to Classic.
describe('New UI ToolDrawing dimensions', () => {
  it.each(fixtures)('$name keeps dimensions attached to the drawn tool profile', ({ props }) => {
    const { container } = render(<ToolDiagram {...props} />)
    const svg = container.querySelector('svg')!
    const polygons = [...svg.querySelectorAll<SVGPolygonElement>('.tl-dw-shank, .tl-dw-flute')]
    const points = polygons.flatMap(p => p.getAttribute('points')!.split(' ').map(point => point.split(',').map(Number)))
    expect(points.length).toBeGreaterThan(3)
    expect(points.flat().every(Number.isFinite)).toBe(true)
    const top = Math.min(...points.map(p => p[1]))
    const bottom = Math.max(...points.map(p => p[1]))
    const left = Math.min(...points.map(p => p[0]))
    const right = Math.max(...points.map(p => p[0]))
    const cx = (left + right) / 2
    const profile = buildToolProfile(asTool(props))
    const maxZ = Math.max(...profile.vertices.map(v => v.z))
    const scale = (bottom - top) / maxZ
    const oal = line(svg, 'tl-dim-oal')
    expect(oal.y1).toBeCloseTo(top, 0)
    expect(oal.y2).toBeCloseTo(bottom, 0)
    const flute = line(svg, 'tl-dim-lf')
    expect(flute.y1).toBeCloseTo(bottom - profile.fluteTopZ * scale, 0)
    expect(flute.y2).toBeCloseTo(bottom, 0)
    expect(oal.x1).toBeGreaterThan(flute.x1)
    expect(flute.x1).toBeGreaterThan(right)
    const cutter = line(svg, 'tl-dim-cutter')
    expect(cutter.x1).toBeCloseTo(cx - props.diameter / 2 * scale, 0)
    expect(cutter.x2).toBeCloseTo(cx + props.diameter / 2 * scale, 0)
    expect(cutter.y1).toBe(cutter.y2)
    expect(cutter.y1).toBeGreaterThan(bottom)
    const shank = line(svg, 'tl-dim-shank')
    expect(shank.x1).toBeCloseTo(cx - props.shankDiameter / 2 * scale, 0)
    expect(shank.x2).toBeCloseTo(cx + props.shankDiameter / 2 * scale, 0)
    expect(shank.y1).toBeLessThan(top)
    for (const { group } of [oal, flute, cutter, shank]) {
      expect(group.querySelector('rect')).toBeTruthy()
      expect(group.querySelector('text')!.textContent).toMatch(/\d/)
      expect(group.querySelector('text')!.getAttribute('text-anchor')).toBe('middle')
    }
  })
})

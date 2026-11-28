// @vitest-environment jsdom
//
// One part editor batch 2 (11-02): the X, Y and Z axes are drawn through the part's origin (view
// furniture: never a pick target), and the view cube carries a Display styles button so the look
// is one click from where the view is turned. Old-fail: on the base there is no axis glyph and the
// cube has no Display styles button.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import * as THREE from 'three'
import { ViewCube } from '../../components/kit'
import type { ViewPreset } from '../../components/kit'
import * as glyphs from '../../components/model3d/workbench/genesisGlyphs'

afterEach(cleanup)
const LABELS: Record<ViewPreset, string> = { top: 'Top', bottom: 'Bottom', front: 'Front', back: 'Back', left: 'Left', right: 'Right', iso: 'Iso' }

describe('origin axes and the display styles button', () => {
  it('draws each axis through the origin (solid stub on +, dashed both ways), that a pick never hits', () => {
    const ids = (glyphs as { AXIS_LINE_IDS?: readonly string[] }).AXIS_LINE_IDS ?? []
    expect(ids).toEqual(['axis:X', 'axis:Y', 'axis:Z'])
    const build = (glyphs as { buildAxisLineGlyph?: (id: string) => THREE.Object3D | null }).buildAxisLineGlyph
    expect(typeof build).toBe('function')
    const x = build!('axis:X') as THREE.Object3D
    const xs: number[] = []
    const off: number[] = []
    const lines: THREE.Line[] = []
    x.traverse(o => {
      if (!(o instanceof THREE.Line)) return
      lines.push(o)
      const pos = o.geometry.getAttribute('position')
      for (let k = 0; k < pos.count; k++) { xs.push(pos.getX(k)); off.push(Math.abs(pos.getY(k)), Math.abs(pos.getZ(k))) }
    })
    expect(lines.length).toBeGreaterThanOrEqual(2)
    expect(lines.some(l => l.material instanceof THREE.LineDashedMaterial)).toBe(true)
    expect(Math.min(...xs)).toBeLessThan(0)
    expect(Math.max(...xs)).toBeGreaterThan(0)
    expect(Math.max(...off)).toBe(0)
    const hits: THREE.Intersection[] = []
    const ray = new THREE.Raycaster(new THREE.Vector3(0, 0, 10), new THREE.Vector3(0, 0, -1))
    for (const l of lines) l.raycast(ray, hits)
    expect(hits).toHaveLength(0)
    expect(build!('XY')).toBeNull()
  })

  it('the cube has a Display styles button, with its tooltip, that opens the styles', () => {
    const open = vi.fn()
    render(<ViewCube testId="cube" faceLabels={LABELS} onView={() => {}} {...({ onDisplayStyles: open } as object)} />)
    const btn = screen.getByTestId('cube-look')
    expect(btn.getAttribute('data-tooltip')).toBe('Display styles')
    fireEvent.click(btn)
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('without a handler the cube shows no Display styles button', () => {
    render(<ViewCube testId="cube" faceLabels={LABELS} onView={() => {}} />)
    expect(screen.queryByTestId('cube-look')).toBeNull()
  })
})

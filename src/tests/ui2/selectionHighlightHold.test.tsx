// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { PartAppearanceFields } from '../../ui2/model/PartAppearanceFields'
import { selectionHighlightHidden } from '../../lib/viewport/selectionHighlightHold'
import { useCamStore } from '../../store'

afterEach(cleanup)

it('hides the selection highlight while the Appearance material panel is open and brings it back on close', () => {
  useCamStore.getState().newProject()
  const row = { id: 'p', name: 'Part', filename: 'p.svg', format: 'svg', type: 'curves_2d', loaded: true,
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 0 }, size: { x: 10, y: 10, z: 0 }, center: { x: 5, y: 5, z: 0 } } }
  useCamStore.setState(s => ({ project: { ...s.project, geometry: [row as never] } }))
  expect(selectionHighlightHidden()).toBe(false)
  const a = render(<PartAppearanceFields partId="p" />)
  const b = render(<PartAppearanceFields partId="p" />)
  expect(selectionHighlightHidden()).toBe(true)
  a.unmount()
  expect(selectionHighlightHidden()).toBe(true)
  b.unmount()
  expect(selectionHighlightHidden()).toBe(false)
})

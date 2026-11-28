// @vitest-environment jsdom
// Plan step P3-11 (the owner 11-22 'UI Request'): with no parts, the 'No parts yet' line sits inside the
// first bed's empty space, beside New part / Import part, so it never pushes BED 1 down. With parts it
// is not drawn.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { useCamStore } from '../../store'
import { DesignHome } from '../../ui2/model/DesignHome'
import { clearRecentParts } from '../../ui2/model/designHomeActions'
import { closeOpenPart } from '../../ui2/model/openPart'
import { endPartOpening } from '../../ui2/model/partOpening'
import { TABROW_SLOT_ID } from '../../ui2/shell/RibbonBand'

const base = useCamStore.getState()
const pose = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }
const box = { min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 10 }, size: { x: 10, y: 10, z: 10 }, center: { x: 5, y: 5, z: 5 } }
const setup = (id: string, name: string, partLinks: unknown[] = []) => ({
  id, name, notes: '', operations: [], partLinks,
  stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
  wcs: { id: `wcs-${id}`, label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 0 },
    xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 } },
})
const withProject = (over: Record<string, unknown>) => useCamStore.setState({
  workspace: 'cam', activeModal: null, activeSketch: null, sketchBlockEditId: null, activeModelItemId: null,
  viewer: { ...base.viewer, mode: 'sketch', selectedGeometryId: null },
  project: { ...base.project, modelItems: [], geometry: [], ...over } as never,
})
const home = () => render(<><div id={TABROW_SLOT_ID} /><DesignHome /></>)
const twoBeds = {
  beds: [
    { id: 'bed-1', name: 'Bed 1', setupIds: ['s-a'], tableItemIds: [] },
    { id: 'bed-2', name: 'Bed 2', setupIds: [], tableItemIds: [] },
  ],
  setups: [setup('s-a', 'Setup A')], activeSetupId: 's-a',
}

beforeEach(() => { closeOpenPart(); endPartOpening(); clearRecentParts() })
afterEach(() => { cleanup(); closeOpenPart(); useCamStore.setState(base, true) })

describe('P3-11: the empty line never pushes BED 1 down', () => {
  it('no parts: the line is inside the first bed, after New part / Import part, and nothing sits above the first bed', () => {
    withProject(twoBeds)
    home()
    const lines = screen.getAllByTestId('design-home-empty')
    expect(lines).toHaveLength(1)
    const bed1 = screen.getByTestId('design-home-bed-bed-1')
    expect(bed1.contains(lines[0])).toBe(true)
    expect(screen.getByTestId('design-home-bed-bed-2').contains(lines[0])).toBe(false)
    const body = bed1.querySelector('.ui2-dhome-bedbody')!
    expect(lines[0].parentElement).toBe(body)
    expect(body.firstElementChild?.getAttribute('data-testid')).toBe('design-home-start-bed-1')
    expect(screen.getByTestId('design-home').firstElementChild).toBe(bed1)
  })

  it('a project with no beds still gets a bed to hold the line (the home never loses it)', () => {
    withProject({ beds: [], setups: [], activeSetupId: null })
    home()
    expect(screen.getAllByTestId('design-home-empty')).toHaveLength(1)
    expect(screen.getByTestId('design-home').firstElementChild?.classList.contains('ui2-dhome-bed')).toBe(true)
  })

  it('with parts: no empty line anywhere', () => {
    withProject({
      ...twoBeds,
      geometry: [{ id: 'g-plate', name: 'Plate.step', filename: 'Plate.step', type: 'mesh', format: 'step', loaded: true, boundingBox: box, ...pose }],
      setups: [setup('s-a', 'Setup A', [{ id: 'l1', partId: 'g-plate', partKind: 'geometry', pose, turn: 'none' }])],
    })
    home()
    expect(screen.queryByTestId('design-home-empty')).toBeNull()
  })
})

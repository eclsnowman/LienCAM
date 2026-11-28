// @vitest-environment jsdom
//
// Part configurations proof: imports only what ui/m2 had before the lane, so on the old source it
// fails at its assertions (no configuration switch, no Used in N places, no Shape row on the placed
// part's card) and passes once the lane is in. Configurations are on for everyone (B-05 slice 4).
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { useCamStore } from '../../store'
import type { ImportedGeometry } from '../../types'
import { PartCard } from '../../ui2/model/PartCard'
import { PartLinkCard } from '../../ui2/setup/objectCards'

const base = useCamStore.getState()
const pose = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }
const box = { min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 10 }, size: { x: 10, y: 10, z: 10 }, center: { x: 5, y: 5, z: 5 } }

function project() {
  const setup = (id: string, name: string, partLinks: unknown[]) => ({
    id, name, notes: '', operations: [], partLinks,
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
    wcs: { id: `wcs-${id}`, label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 0 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 } },
  })
  const link = (id: string) => ({ id, partId: 'm-plate', partKind: 'model-item', pose, turn: 'none' })
  return {
    ...base.project,
    modelItems: [{ id: 'm-plate', name: 'Plate', documentState: 'empty' }],
    geometry: [{ id: 'g-plate', name: 'Plate body', filename: 'Plate', type: 'mesh', format: 'model', loaded: true, boundingBox: box, ...pose, modelItemId: 'm-plate', modelBody: { bodyId: 'b1' } } as unknown as ImportedGeometry],
    setups: [setup('s-a', 'Setup A', [link('la1')]), setup('s-b', 'Setup B', [link('lb1')])],
    activeSetupId: 's-a',
  } as never
}

beforeAll(() => { window.history.replaceState(null, '', '/?newui=1') })
beforeEach(() => {
  useCamStore.setState({ project: project(), workspace: 'part', activeModelItemId: 'm-plate', activeSketch: null } as never)
})
afterEach(() => { cleanup(); useCamStore.setState(base, true) })

describe('part configurations proof', () => {
  it('the part card shows the configuration being edited', () => {
    render(<PartCard partId="m-plate" />)
    expect(screen.queryByTestId('design-config-switch')?.textContent).toBe('Default ▾')
  })

  it('the part card says how many places use the part', () => {
    render(<PartCard partId="m-plate" />)
    expect(screen.queryByTestId('design-places-chip')?.textContent).toBe('Used in 2 places ▾')
  })

  it('the placed part\'s card in Setup picks its configuration', () => {
    useCamStore.setState(s => ({ workspace: 'cam', viewer: { ...s.viewer, selectedGeometryId: 'g-plate' } }) as never)
    render(<PartLinkCard />)
    expect(screen.queryByTestId('link-card-shape')?.textContent ?? 'no Shape section').toContain('Configuration')
  })
})

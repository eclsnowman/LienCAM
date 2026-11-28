// @vitest-environment jsdom
//
// Design redo step 3 proof (feature-proof.json): reached only through modules that exist on the old
// source, so each test fails at an assertion there.
// 1. With no part open, Design's view carries the Design home (old: the small New part / Import card).
// 2. The home lists the parts by bed and setup, and a part in two setups shows in both.
// 3. The part switcher groups its parts under bed › setup headings and has a Find field.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useCamStore } from '../../store'
import { registration as sketchRegistration } from '../../ui2/sketch/registration'
import { ModelTitle } from '../../ui2/model/ModelSwitcher'
import { closeOpenPart } from '../../ui2/model/openPart'
import { TABROW_SLOT_ID } from '../../ui2/shell/RibbonBand'

const base = useCamStore.getState()
const pose = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }
const box = { min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 10 }, size: { x: 10, y: 10, z: 10 }, center: { x: 5, y: 5, z: 5 } }
const geo = (id: string, name: string, format: string, over: Record<string, unknown> = {}) =>
  ({ id, name, filename: name, type: 'mesh', format, loaded: true, boundingBox: box, ...pose, ...over })

function project() {
  const setup = (id: string, name: string, partLinks: unknown[]) => ({
    id, name, notes: '', operations: [], partLinks,
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
    wcs: { id: `wcs-${id}`, label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 0 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 } },
  })
  const link = (id: string, partId: string) => ({ id, partId, partKind: 'model-item', pose, turn: 'none' })
  return {
    ...base.project,
    beds: [{ id: 'bed-1', name: 'Bed 1', setupIds: ['s-a', 's-b'], tableItemIds: [] }],
    modelItems: [{ id: 'm-bracket', name: 'Bracket', documentState: 'empty' }, { id: 'm-cover', name: 'Cover', documentState: 'empty' }],
    geometry: [
      geo('g-bracket', 'Bracket body', 'model', { modelItemId: 'm-bracket', modelBody: { bodyId: 'b1' } }),
      geo('g-cover', 'Cover body', 'model', { modelItemId: 'm-cover', modelBody: { bodyId: 'b2' } }),
    ],
    setups: [setup('s-a', 'Setup A', [link('l1', 'm-bracket')]), setup('s-b', 'Setup B', [link('l2', 'm-bracket')])],
    activeSetupId: 's-a',
  } as never
}

beforeEach(() => {
  closeOpenPart()
  useCamStore.setState({
    workspace: 'cam', activeModal: null, activeSketch: null, sketchBlockEditId: null, activeModelItemId: null,
    project: project(), viewer: { ...base.viewer, mode: 'sketch', selectedGeometryId: null },
  })
})
afterEach(() => { cleanup(); closeOpenPart(); useCamStore.setState(base, true) })

const homeOverlay = () => (sketchRegistration.viewOverlays ?? []).find(o => o.id === 'design-home')

describe('Design redo step 3 proof: Design home and the part switcher', () => {
  it('with no part open, Design\'s view carries the Design home', () => {
    const overlay = homeOverlay()
    expect(overlay, 'the Design home is registered on Design\'s view').toBeDefined()
    const Home = overlay!.Component
    render(<><div id={TABROW_SLOT_ID} /><Home /></>)
    expect(screen.getByTestId('design-home')).toBeTruthy()
    expect(screen.getByTestId('design-home-header')).toBeTruthy()
  })

  it('the home lists the parts by bed and setup; a part in two setups shows in both', () => {
    const Home = homeOverlay()?.Component
    expect(Home).toBeDefined()
    render(<><div id={TABROW_SLOT_ID} />{Home && <Home />}</>)
    const bed = screen.getByTestId('design-home-bed-bed-1')
    expect(bed.textContent).toContain('Bed 1')
    expect(screen.getByTestId('design-home-part-s-a-m-bracket')).toBeTruthy()
    expect(screen.getByTestId('design-home-part-s-b-m-bracket')).toBeTruthy()
    expect(screen.getByTestId('design-home-part-loose-m-cover')).toBeTruthy()
  })

  it('the part switcher groups its parts under bed › setup headings and has a Find field', () => {
    useCamStore.setState({ workspace: 'part', activeModelItemId: 'm-bracket' })
    render(<ModelTitle tree />)
    fireEvent.click(screen.getByTestId('model-switcher-title'))
    const menu = screen.getByTestId('model-switcher-switch-menu')
    expect([...menu.querySelectorAll('.ui2-switcher-group')].map(g => g.textContent)).toEqual(['Bed 1 › Setup A', expect.any(String)])
    expect(screen.queryByTestId('model-switcher-find')).not.toBeNull()
  })
})

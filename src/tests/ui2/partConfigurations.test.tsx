// @vitest-environment jsdom
//
// Part configurations (shared-parts lane, approved plan "Part configurations", picture 15): UI and
// data shape behind the Configurations switch, against the screens' stub until the data lane lands.
// - The part bar: "⚙ <configuration> ▾" (the configuration being edited: every configuration with
//   "default · N places", New configuration, Configuration table...) and "Used in N places ▾" (the
//   places, then Save as new part). Off: the bar is exactly as before.
// - A placed part's card in Setup: Shape · Configuration. Switching is one undo step that marks the
//   setup's operations outdated with "<part> switched from <old> to <new>" (binding rule 5, B-05); Undo and Redo bring the
//   configuration back with the project.
// - Deleting a configuration placed parts use asks first and moves them to the default (rule 4);
//   the last configuration cannot be deleted.
// - A step that uses a switched-off step is off with it and says which (rule 1); only parameters
//   are overridden (rule 6); Make default keeps every placed copy on the configuration it uses.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { resolveMessage } from '../../notices'
import type { MessageKey } from '../../notices/types'
import { outdatedReasonText, useCamStore } from '../../store'
import { partChanged } from '../../ui2/toolpath/partChanged'
import { FeatureDag } from '../../doc'
import { createDocumentArchive } from '../../doc/persist/format'
import { clearLoadedDocument, stashLoadedDocument } from '../../doc/documentHolder'
import type { ImportedGeometry } from '../../types'
import { PartCard } from '../../ui2/model/PartCard'
import { EMPTY_SNAPSHOT, setModelPort, type FeatureRow, type ModelSnapshot } from '../../ui2/model/modelPort'
import { configState, resetConfigurations, editingOf } from '../../ui2/model/configurations/state'
import { stepStates, placesOf } from '../../ui2/model/configurations/model'
import {
  canDelete, configurationOfLink, deleteConfiguration, makeDefault, makeUnique, newConfiguration, setOf, setOverride, setStepOn, switchConfiguration,
} from '../../ui2/model/configurations/actions'
import { ConfigTable } from '../../ui2/model/configurations/ConfigTable'
import { LinkConfigurationSection } from '../../ui2/model/configurations/LinkConfiguration'
import { configTablePart, closeConfigTable } from '../../ui2/model/configurations/tableOpen'

const c = (key: string, vars?: Record<string, string | number>) => resolveMessage(`ui2-design.configs:${key}` as MessageKey, vars as Record<string, string>)
const base = useCamStore.getState()
const pose = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }
const box = { min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 10 }, size: { x: 10, y: 10, z: 10 }, center: { x: 5, y: 5, z: 5 } }
const geo = (id: string, name: string, format: string, over: Record<string, unknown> = {}) =>
  ({ id, name, filename: name, type: 'mesh', format, loaded: true, boundingBox: box, ...pose, ...over }) as unknown as ImportedGeometry
const op = (id: string, status: string) => ({ id, name: id, type: 'pocket_2d', status, toolpathMoves: status === 'ready' ? [] : undefined })

/** Plate (made in Design) is placed twice in Setup A and once in Setup B; Setup B has a computed
 *  Pocket, Setup A a computed Contour and a pending Drill. */
function project() {
  const setup = (id: string, name: string, partLinks: unknown[], operations: unknown[]) => ({
    id, name, notes: '', operations, partLinks,
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
    wcs: { id: `wcs-${id}`, label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 0 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 } },
  })
  const link = (id: string) => ({ id, partId: 'm-plate', partKind: 'model-item', pose, turn: 'none' })
  return {
    ...base.project,
    modelItems: [{ id: 'm-plate', name: 'Plate', documentState: 'empty' }],
    geometry: [geo('g-plate', 'Plate body', 'model', { modelItemId: 'm-plate', modelBody: { bodyId: 'b1' } })],
    setups: [
      setup('s-a', 'Setup A', [link('la1'), link('la2')], [op('contour', 'ready'), op('drill', 'pending')]),
      setup('s-b', 'Setup B', [link('lb1')], [op('pocket', 'ready')]),
    ],
    activeSetupId: 's-a',
  } as never
}

const feature = (id: string, name: string, consumes: string[] = []): FeatureRow =>
  ({ id, kind: 'feature', name, suppressed: false, inheritedSuppressed: false, rolledBack: false, hidden: false, degraded: false, genesis: false, consumes }) as FeatureRow

const snapshot: ModelSnapshot = {
  ...EMPTY_SNAPSHOT,
  features: [feature('f-base', 'Base'), feature('f-fillet', 'Fillet 2', ['f-base']), feature('f-holes', 'Holes')],
  parameters: [{ name: 'thick', expression: '12', value: 12 }, { name: 'hole_d', expression: 'thick / 2', value: 6 }],
}

let unport: () => void = () => {}
beforeEach(() => {
  resetConfigurations()
  closeConfigTable()
  useCamStore.setState({ project: project(), workspace: 'part', activeModelItemId: 'm-plate', activeSketch: null, projectHistory: [], projectFuture: [] } as never)
  unport = setModelPort({ snapshot: () => snapshot, subscribe: () => () => {}, actions: {} })
})
afterEach(() => { cleanup(); unport(); resetConfigurations(); useCamStore.setState(base, true) })

const opStatus = (setupId: string, id: string) => {
  const o = useCamStore.getState().project.setups.find(s => s.id === setupId)?.operations.find(x => x.id === id)
  return { status: o?.status, reason: o?.outdatedReason?.kind }
}

// option C (the owner 11-05, rule 7 repin): the part bar is gone; its configuration switch and
// "Used in N places" are on the open part's card (PartCard)
describe('part configurations: the part card', () => {
  it('shows the configuration being edited and "Used in 3 places", each with a hover tip', () => {
    render(<PartCard partId="m-plate" />)
    const sw = screen.getByTestId('design-config-switch')
    expect(sw.textContent).toBe(`${c('defaultName')} ▾`)
    const tipOf = (el: HTMLElement, tip: string) => { fireEvent.focus(el); expect(document.body.textContent).toContain(tip); fireEvent.blur(el) }
    tipOf(sw, c('tipSwitch'))
    const chip = screen.getByTestId('design-places-chip')
    expect(chip.textContent).toBe(`${c('usedInN', { n: 3 })} ▾`)
    tipOf(chip, c('tipPlaces'))
    // the old Used in chip and the copy icon give way to the menu
    expect(screen.queryByTestId('design-used-in')).toBeNull()
    expect(screen.queryByTestId('design-copy-to-edit')).toBeNull()
  })

  it('the switch menu lists each configuration with "default · N places", then New configuration and the table', () => {
    render(<PartCard partId="m-plate" />)
    fireEvent.click(screen.getByTestId('design-config-switch'))
    const menu = screen.getByTestId('design-config-menu')
    expect(menu.textContent).toContain(c('menuCaption'))
    expect(within(menu).getByTestId('design-config-config-default').textContent).toBe(`${c('defaultName')}${c('defaultTag')} · ${c('placesN', { n: 3 })}`)
    fireEvent.click(within(menu).getByTestId('design-config-new'))
    expect(setOf('m-plate').configurations.map(x => x.name)).toEqual([c('defaultName'), c('newName', { n: 2 })])
    expect(screen.getByTestId('design-config-switch').textContent, 'the new one is the one being edited').toBe(`${c('newName', { n: 2 })} ▾`)
    fireEvent.click(screen.getByTestId('design-config-switch'))
    expect(screen.getByTestId(`design-config-config-${editingOf('m-plate')}`).textContent).toBe(`${c('newName', { n: 2 })}${c('placesN', { n: 0 })}`)
    fireEvent.click(screen.getByTestId('design-config-table'))
    expect(configTablePart()).toBe('m-plate')
  })

  it('"Used in" lists every place and offers Save as new part', () => {
    render(<PartCard partId="m-plate" />)
    fireEvent.click(screen.getByTestId('design-places-chip'))
    const menu = screen.getByTestId('design-places-menu')
    expect(menu.textContent).toContain(c('placesCaption', { n: 3 }))
    const rows = within(menu).getAllByRole('menuitem').map(r => r.textContent)
    expect(rows).toEqual([
      c('placeRow', { bed: 'Bed 1', name: 'Setup A' }), c('placeRow', { bed: 'Bed 1', name: 'Setup A' }), c('placeRow', { bed: 'Bed 1', name: 'Setup B' }), c('saveAsNew'),
    ])
    expect(within(menu).getByTestId('design-places-save-as-new').getAttribute('data-tooltip')).toBe(c('tipSaveAsNew'))
  })
})

describe('part configurations: switching a placed copy (rule 5)', () => {
  it('is one undo step that marks that setup\'s computed operations outdated, naming the switch', () => {
    const id = newConfiguration('m-plate')
    const before = useCamStore.getState().projectHistory.length
    expect(switchConfiguration('m-plate', 's-b', 'lb1', id)).toBe(true)
    expect(useCamStore.getState().projectHistory.length - before).toBe(1)
    expect(configurationOfLink('m-plate', 's-b', 'lb1').id).toBe(id)
    expect(configurationOfLink('m-plate', 's-a', 'la1').id, 'other places keep theirs').toBe('default')
    expect(opStatus('s-b', 'pocket')).toEqual({ status: 'outdated', reason: 'configuration' })
    const reason = useCamStore.getState().project.setups.find(s => s.id === 's-b')?.operations.find(x => x.id === 'pocket')?.outdatedReason
    expect(reason).toEqual({ kind: 'configuration', partName: 'Plate', from: c('defaultName'), to: c('newName', { n: 2 }) })
    expect(partChanged({ status: 'outdated', outdatedReason: reason }), 'the Toolpath list still says Part changed: regenerate').toBe(true)
    expect(outdatedReasonText(reason!)).toBe(`Plate switched from ${c('defaultName')} to ${c('newName', { n: 2 })}`)
    expect(opStatus('s-a', 'contour'), 'another setup is untouched').toEqual({ status: 'ready', reason: undefined })
    // Undo puts back the configuration with the project; Redo brings it again
    act(() => { useCamStore.getState().undo() })
    expect(configurationOfLink('m-plate', 's-b', 'lb1').id).toBe('default')
    act(() => { useCamStore.getState().redo() })
    expect(configurationOfLink('m-plate', 's-b', 'lb1').id).toBe(id)
  })

  it('B-05 slice 3: a pick on a step the new configuration switches off is refused by name, and switching back clears it', () => {
    const dag = new FeatureDag()
    dag.insertNode({ id: 'f-base', kind: 'feature', consumes: [], payload: { opType: 'extrude', name: 'Base' } })
    dag.insertNode({ id: 'f-fillet', kind: 'feature', consumes: ['f-base'], payload: { opType: 'fillet', name: 'Fillet 2' } })
    stashLoadedDocument(createDocumentArchive({ dag, elementMapDeltas: [] }), 'm-plate')
    try {
      const pick = (stableIds: string[]) => useCamStore.setState(st => ({ project: { ...st.project, setups: st.project.setups.map(s => s.id !== 's-b' ? s
        : { ...s, operations: s.operations.map(o => ({ ...o, modelReferences: [{ bodyId: 'f-base', modelItemId: 'm-plate', stableIds, role: 'boundary' }] })) }) } }) as never)
      pick(['f-base:XTR:cap1', 'f-fillet:FIL:S1.e2'])
      const id = newConfiguration('m-plate')
      setStepOn('m-plate', id, 'f-fillet', false)
      const short = setOf('m-plate').configurations.find(x => x.id === id)!.name
      const note = () => useCamStore.getState().project.setups.find(s => s.id === 's-b')?.operations[0].modelReferenceNote
      expect(switchConfiguration('m-plate', 's-b', 'lb1', id)).toBe(true)
      expect(note()).toBe(`pocket uses a face of Fillet 2, which is off in ${short}. Pick another face, or use ${c('defaultName')}.`)
      expect(opStatus('s-b', 'pocket'), 'it keeps its last toolpath, outdated').toEqual({ status: 'outdated', reason: 'configuration' })
      act(() => { useCamStore.getState().undo() })
      expect(note(), 'Undo takes the refusal back with the switch').toBeUndefined()
      act(() => { useCamStore.getState().redo() })
      expect(switchConfiguration('m-plate', 's-b', 'lb1', 'default')).toBe(true)
      expect(note(), 'back on a configuration that makes the face').toBeUndefined()
      pick(['f-base:XTR:cap1'])
      expect(switchConfiguration('m-plate', 's-b', 'lb1', id)).toBe(true)
      expect(note(), 'a pick the configuration keeps is not refused').toBeUndefined()
    } finally {
      clearLoadedDocument('m-plate')
    }
  })

  it('B-05 slice 2: each copy\'s choice is saved on its part link, and Undo restores both copies\' choices', () => {
    const id = newConfiguration('m-plate')
    const linkOf = (setupId: string, linkId: string) =>
      useCamStore.getState().project.setups.find(s => s.id === setupId)?.partLinks?.find(l => l.id === linkId)
    expect(switchConfiguration('m-plate', 's-a', 'la1', id)).toBe(true)
    expect(switchConfiguration('m-plate', 's-b', 'lb1', id)).toBe(true)
    expect(linkOf('s-a', 'la1')?.configurationId).toBe(id)
    expect(linkOf('s-b', 'lb1')?.configurationId).toBe(id)
    expect(linkOf('s-a', 'la2'), 'a copy never switched writes no key').not.toHaveProperty('configurationId')
    act(() => { useCamStore.getState().undo() })
    expect(configurationOfLink('m-plate', 's-b', 'lb1').id).toBe('default')
    expect(configurationOfLink('m-plate', 's-a', 'la1').id).toBe(id)
    act(() => { useCamStore.getState().undo() })
    expect(configurationOfLink('m-plate', 's-a', 'la1').id).toBe('default')
    expect(JSON.stringify(useCamStore.getState().project.setups)).not.toContain('configurationId')
    act(() => { useCamStore.getState().redo(); useCamStore.getState().redo() })
    expect(configurationOfLink('m-plate', 's-a', 'la1').id).toBe(id)
    expect(configurationOfLink('m-plate', 's-b', 'lb1').id).toBe(id)
  })

  it('the placed part\'s card picks the configuration from a list', () => {
    const id = newConfiguration('m-plate')
    render(<LinkConfigurationSection setupId="s-a" link={{ id: 'la2', partId: 'm-plate' }} />)
    const section = screen.getByTestId('link-card-shape')
    expect(section.textContent).toContain(c('secShape'))
    const select = within(section).getByTestId('link-card-configuration').querySelector('select') as HTMLSelectElement
    expect(select.getAttribute('aria-label')).toBe(c('fieldConfiguration'))
    fireEvent.change(select, { target: { value: id } })
    expect(configurationOfLink('m-plate', 's-a', 'la2').id).toBe(id)
    expect(opStatus('s-a', 'contour')).toEqual({ status: 'outdated', reason: 'configuration' })
    expect(opStatus('s-a', 'drill'), 'a pending operation stays pending').toEqual({ status: 'pending', reason: undefined })
  })

  it('Make unique gives one place its own copy of the configuration it uses: one undo step, toolpaths kept', () => {
    render(<LinkConfigurationSection setupId="s-b" link={{ id: 'lb1', partId: 'm-plate' }} />)
    const steps = useCamStore.getState().projectHistory.length
    fireEvent.click(screen.getByTestId('link-card-make-unique'))
    expect(useCamStore.getState().projectHistory.length - steps).toBe(1)
    const own = configurationOfLink('m-plate', 's-b', 'lb1')
    expect(own.name).toBe(c('uniqueName', { name: 'Setup B' }))
    expect(configurationOfLink('m-plate', 's-a', 'la1').id).toBe('default')
    expect(opStatus('s-b', 'pocket'), 'the same shape: nothing to recompute').toEqual({ status: 'ready', reason: undefined })
    expect(makeUnique('m-plate', 's-a', 'la1')).not.toBeNull()
    expect(configurationOfLink('m-plate', 's-a', 'la1').name).toBe(c('uniqueName', { name: 'Setup A' }))
    expect(makeUnique('m-plate', 's-a', 'la2')).not.toBeNull()
    expect(configurationOfLink('m-plate', 's-a', 'la2').name, 'a second place in the same setup gets its own name').toBe(c('uniqueNameN', { name: 'Setup A', n: 2 }))
  })

})

describe('part configurations: delete, default (rules 4 and 6)', () => {
  it('the last configuration cannot be deleted', () => {
    expect(canDelete('m-plate')).toBe(false)
    expect(deleteConfiguration('m-plate', 'default')).toBe(false)
  })

  it('a configuration in use is deleted only after the operator agrees to move its places', async () => {
    const id = newConfiguration('m-plate')
    switchConfiguration('m-plate', 's-b', 'lb1', id)
    const requestConfirm = vi.fn(async () => false)
    useCamStore.setState({ requestConfirm } as never)
    render(<ConfigTable partId="m-plate" />)
    fireEvent.click(screen.getByTestId(`config-more-${id}`))
    await act(async () => { fireEvent.click(screen.getByTestId(`config-menu-${id}-delete`)) })
    expect(requestConfirm).toHaveBeenCalledWith(expect.objectContaining({
      title: c('deleteUsedTitle', { name: c('newName', { n: 2 }) }),
      body: c('deleteUsedBody', { places: c('placeRow', { bed: 'Bed 1', name: 'Setup B' }), target: c('defaultName') }),
      confirmLabel: c('moveAndDelete'),
    }))
    expect(setOf('m-plate').configurations).toHaveLength(2)
    useCamStore.setState({ requestConfirm: vi.fn(async () => true) } as never)
    fireEvent.click(screen.getByTestId(`config-more-${id}`))
    await act(async () => { fireEvent.click(screen.getByTestId(`config-menu-${id}-delete`)) })
    expect(setOf('m-plate').configurations.map(x => x.id)).toEqual(['default'])
    expect(configurationOfLink('m-plate', 's-b', 'lb1').id).toBe('default')
    expect(useCamStore.getState().project.setups.find(s => s.id === 's-b')?.operations.find(x => x.id === 'pocket')?.outdatedReason,
      'the moved place says it went from the deleted configuration to the default')
      .toEqual({ kind: 'configuration', partName: 'Plate', from: c('newName', { n: 2 }), to: c('defaultName') })
  })

  it('Make default keeps every placed copy on the configuration it uses', () => {
    const id = newConfiguration('m-plate')
    makeDefault('m-plate', id)
    expect(setOf('m-plate').defaultConfigurationId).toBe(id)
    for (const p of placesOf(useCamStore.getState().project, 'm-plate')) expect(configurationOfLink('m-plate', p.setupId, p.linkId).id).toBe('default')
  })

  it('an override is kept per configuration and cleared by an empty value', () => {
    const id = newConfiguration('m-plate')
    setOverride('m-plate', id, 'param:thick', '15')
    expect(configState().parts['m-plate'].configurations.find(x => x.id === id)?.valueOverrides, 'keyed by the parameter id').toEqual({ 'param:thick': '15' })
    setOverride('m-plate', id, 'param:thick', '')
    expect(configState().parts['m-plate'].configurations.find(x => x.id === id)?.valueOverrides).toEqual({})
  })
})

describe('part configurations: the table (rules 1 and 6)', () => {
  it('a step that uses a switched-off step is off with it and says which', () => {
    const states = stepStates(snapshot.features, { suppressedStepIds: ['f-base'] })
    expect(states.get('f-base')).toEqual({ on: false })
    expect(states.get('f-fillet')).toEqual({ on: false, because: expect.objectContaining({ id: 'f-base', name: 'Base' }) })
    expect(states.get('f-holes')).toEqual({ on: true })
  })

  it('draws a column per configuration, parameter values (yellow where they differ) and steps on or off', () => {
    const id = newConfiguration('m-plate')
    render(<ConfigTable partId="m-plate" />)
    const table = screen.getByTestId('config-table')
    expect(table.textContent).toContain(c('preview'))
    expect(within(table).getByTestId(`config-col-${id}`).textContent).toBe(`⚙ ${c('newName', { n: 2 })} ✓`)
    const input = within(table).getByTestId(`config-value-thick-${id}`).querySelector('input') as HTMLInputElement
    expect(input.placeholder, 'empty = the formula').toBe('12')
    const steps = useCamStore.getState().projectHistory.length
    fireEvent.change(input, { target: { value: '1' } })
    fireEvent.change(input, { target: { value: '15' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(useCamStore.getState().projectHistory.length - steps, 'a typed value is one undo step').toBe(1)
    expect(setOf('m-plate').configurations.find(x => x.id === id)?.valueOverrides, 'keyed by the parameter id').toEqual({ 'param:thick': '15' })
    const cell = input.closest('td')
    expect(cell?.getAttribute('data-differs')).toBe('true')
    expect(cell?.getAttribute('data-tooltip')).toBe(c('tipDiffers'))
    // switch Base off in the new configuration: Fillet 2 goes off with it and says why
    fireEvent.click(within(table).getByTestId(`config-stepbtn-f-base-${id}`))
    const fillet = within(table).getByTestId(`config-stepbtn-f-fillet-${id}`)
    expect(fillet.textContent).toBe(c('stepOffWith', { name: 'Base' }))
    fireEvent.focus(fillet)
    expect(document.body.textContent, 'the reason is its hover line').toContain(c('tipStepOffWith', { name: 'Base', config: c('newName', { n: 2 }) }))
    fireEvent.blur(fillet)
    fireEvent.click(fillet)
    expect(setOf('m-plate').configurations.find(x => x.id === id)?.suppressedStepIds, 'a cascaded step is not switched by a click').toEqual(['f-base'])
    expect(within(table).getByTestId('config-stepbtn-f-fillet-default').textContent).toBe(c('stepOn'))
    setStepOn('m-plate', id, 'f-base', true)
  })
})

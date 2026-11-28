import { act, fireEvent, screen, within } from '@testing-library/react'
import { useCamStore } from '../../store'
import { gearStateIn } from '../../lib/project/beds'
import { connectAppUnitPrefs } from '../../lib/units/format/appPrefs'
import { makeWcs, makeStock } from '../post/helpers'

/** New UI jaws belong to a setup. Seed one rather than driving the deleted Classic Make form. */
export function addWorkholdingSetup() {
  const s = useCamStore.getState()
  connectAppUnitPrefs()
  s.setDisplayUnits('mm')
  s.setWorkspace('cam')
  s.setViewerMode('setup')
  s.addSetup({ id: 'setup-a', name: 'Setup A', wcs: makeWcs(), stock: makeStock(), operations: [], notes: '' })
}
export const inputOf = (id: string) => within(screen.getByTestId(id)).getByRole('textbox') as HTMLInputElement
export function typeField(id: string, value: string) {
  const input = inputOf(id)
  fireEvent.focus(input)
  fireEvent.change(input, { target: { value } })
  fireEvent.blur(input)
}
export function openingOf(index = 0) {
  const p = useCamStore.getState().project
  const setup = p.setups.find(s => s.id === p.activeSetupId)!
  return gearStateIn(setup, p.workholding!.instances[index]).jointValuesMm.moving
}
export function cardMenu(id: string) {
  fireEvent.click(within(screen.getByTestId(id)).getByRole('button', { name: 'More' }))
}
export function seedVise(openingMm = 0) {
  act(() => {
    const s = useCamStore.getState()
    s.makeVise({ name: 'Bench vise', fixedGeometryId: 'geo-fixed', jawGeometryId: 'geo-jaw',
      slide: { kind: 'jaw-axis', axis: 'y' }, minMm: 0, maxMm: 60, openingNowMm: openingMm, setupId: s.project.activeSetupId })
    s.setSelectedGeometry('geo-fixed')
  })
}

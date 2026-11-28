// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useCamStore } from '../../store'
import { PartAppearanceFields } from '../../ui2/model/PartAppearanceFields'
import { partRenderedSurface, withPartAppearance } from '../../lib/viewport/partAppearance'
import type { ImportedGeometry } from '../../types'
import { newSetupAroundParts } from '../../ui2/setup/setupWorkflow'

afterEach(() => { cleanup(); Reflect.deleteProperty(globalThis, 'liencamHost') })

it('saves the Appearance material and finish with imported and Design parts and opens them again', async () => {
  useCamStore.getState().newProject()
  const row: ImportedGeometry = {
    id: 'appearance-part', name: 'Imported part', filename: 'part.svg', format: 'svg', type: 'curves_2d', loaded: true,
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 0 }, size: { x: 10, y: 10, z: 0 }, center: { x: 5, y: 5, z: 0 } },
  }
  useCamStore.setState(s => ({ project: { ...s.project, geometry: [row],
    modelItems: [{ id: 'design-part', name: 'Design part', documentState: 'empty' }],
  } }))
  newSetupAroundParts([{ partId: row.id, partKind: 'geometry' }])
  // P2-38: stock appearance now resolves catalogue IDs; display-name guessing is removed.
  useCamStore.setState(s => ({ project: { ...s.project, setups: s.project.setups.map(setup => ({
    ...setup, stock: { ...setup.stock, material: 'stainless-304' },
  })) } }))
  // The kit NumberField commits on blur or Enter, as every number box does.
  render(<PartAppearanceFields partId={row.id} />)
  expect(partRenderedSurface(useCamStore.getState().project, row.id).metal).toBe('stainless')
  fireEvent.click(screen.getByRole('combobox', { name: 'Material' }))
  fireEvent.click(screen.getByRole('option', { name: 'Copper (C110)' }))
  fireEvent.change(screen.getByRole('combobox', { name: 'Finish' }), { target: { value: 'brushed' } })
  fireEvent.change(screen.getByLabelText('Finish size'), { target: { value: '2' } })
  fireEvent.blur(screen.getByLabelText('Finish size'))
  fireEvent.change(screen.getByLabelText('Finish intensity'), { target: { value: '0.7' } })
  fireEvent.blur(screen.getByLabelText('Finish intensity'))
  fireEvent.change(screen.getByLabelText('Finish angle'), { target: { value: '45' } })
  fireEvent.blur(screen.getByLabelText('Finish angle'))
  act(() => { useCamStore.setState(s => ({ project: withPartAppearance(s.project, 'design-part', {
    material: 'plastic', finish: { finish: 'cast', size: 3, strength: 0.5, angle: 30 },
  }) })) })
  let saved = ''
  Object.assign(globalThis, { liencamHost: { saveFile: async (_name: string, data: string) => { saved = data; return 'appearance.camproject' } } })
  await act(async () => { expect(await useCamStore.getState().saveProjectToFile()).toBe('saved') })
  await act(async () => {
    useCamStore.getState().newProject()
    await useCamStore.getState().loadProjectFromFile(saved)
  })
  const project = useCamStore.getState().project
  expect(partRenderedSurface(project, row.id)).toEqual({ metal: 'copper', finish: 'brushed', size: 2, strength: 0.7, angle: 45 })
  expect(partRenderedSurface(project, 'design-part')).toEqual({ metal: 'plastic', finish: 'cast', size: 3, strength: 0.5, angle: 30 })
  expect(screen.getByRole('combobox', { name: 'Material' }).textContent).toBe('Copper (C110)')
})

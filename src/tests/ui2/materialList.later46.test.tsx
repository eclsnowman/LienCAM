// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MATERIAL_CATALOGUE, MATERIAL_CATEGORIES, materialById } from '../../lib/materials/catalogue'
import { partRenderedSurface } from '../../lib/viewport/partAppearance'
import { RENDERED_FINISHES, RENDERED_METALS } from '../../lib/viewport/renderedMaterials'
import { PartAppearanceFields } from '../../ui2/model/PartAppearanceFields'
import { DocumentFields } from '../../ui2/model/documentSettings'
import { useCamStore } from '../../store'

afterEach(cleanup)

it('gives every material a density with source, a category and a look', () => {
  expect(MATERIAL_CATALOGUE.length).toBeGreaterThanOrEqual(29)
  expect(new Set(MATERIAL_CATALOGUE.map(m => m.id)).size).toBe(MATERIAL_CATALOGUE.length)
  for (const m of MATERIAL_CATALOGUE) {
    expect(m.label, m.id).not.toBe('')
    expect(m.densityGPerCm3, m.id).toBeGreaterThan(0.1)
    expect(m.densitySource, m.id).not.toBe('')
    expect(MATERIAL_CATEGORIES, m.id).toContain(m.category)
    expect(RENDERED_METALS[m.defaultRenderedLook], m.id).toBeDefined()
    if (m.defaultFinish) expect(RENDERED_FINISHES, m.id).toContain(m.defaultFinish)
    if (m.category === 'wood' && m.id !== 'mdf') expect(m.defaultFinish, m.id).toBe('wood')
  }
})

it('shows the same grouped list in the Design and Appearance Material pickers', () => {
  useCamStore.getState().newProject()
  const row = { id: 'p', name: 'Part', filename: 'p.svg', format: 'svg', type: 'curves_2d', loaded: true,
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 0 }, size: { x: 10, y: 10, z: 0 }, center: { x: 5, y: 5, z: 0 } } }
  useCamStore.setState(s => ({ project: { ...s.project, geometry: [row as never] } }))
  const labels = (name: string) => {
    fireEvent.click(screen.getByRole('combobox', { name }))
    const rows = within(screen.getByRole('listbox')).getAllByRole('option').map(o => o.textContent ?? '')
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' })
    return rows.filter(r => !r.startsWith('From machining'))
  }
  const doc = render(<DocumentFields />)
  const design = labels('Material')
  doc.unmount()
  render(<PartAppearanceFields partId="p" />)
  const appearance = labels('Material')
  expect(appearance).toEqual(design)
  expect(new Set(appearance)).toEqual(new Set(MATERIAL_CATALOGUE.map(m => m.label)))
  fireEvent.click(screen.getByRole('combobox', { name: 'Material' }))
  expect(screen.getAllByRole('group').length).toBeGreaterThanOrEqual(MATERIAL_CATEGORIES.length)
})

it('a picked material sets the look and finish; woods start with wood grain; a picked finish wins', () => {
  useCamStore.getState().newProject()
  const row = { id: 'p', name: 'Part', filename: 'p.svg', format: 'svg', type: 'curves_2d', loaded: true,
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 0 }, size: { x: 10, y: 10, z: 0 }, center: { x: 5, y: 5, z: 0 } } }
  useCamStore.setState(s => ({ project: { ...s.project, geometry: [row as never] } }))
  render(<PartAppearanceFields partId="p" />)
  fireEvent.click(screen.getByRole('combobox', { name: 'Material' }))
  fireEvent.click(screen.getByRole('option', { name: 'Walnut' }))
  let surface = partRenderedSurface(useCamStore.getState().project, 'p')
  expect(surface.metal).toBe(materialById('walnut')!.defaultRenderedLook)
  expect(surface.finish).toBe('wood')
  fireEvent.change(screen.getByRole('combobox', { name: 'Finish' }), { target: { value: 'smooth' } })
  surface = partRenderedSurface(useCamStore.getState().project, 'p')
  expect(surface.finish).toBe('smooth')
  fireEvent.click(screen.getByRole('combobox', { name: 'Material' }))
  fireEvent.click(screen.getByRole('option', { name: 'Brass (C360)' }))
  expect(partRenderedSurface(useCamStore.getState().project, 'p')).toMatchObject({ metal: 'brass', finish: 'smooth' })
})

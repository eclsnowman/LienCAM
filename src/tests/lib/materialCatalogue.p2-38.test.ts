import { expect, it } from 'vitest'
import { MATERIAL_CATALOGUE, materialById } from '../../lib/materials/catalogue'
import { BUILTIN_MATERIALS, customMaterial } from '../../components/model3d/massProperties/materialDensity'
import { computeMassGrams } from '../../components/model3d/massProperties/massProperties'
import { defaultPartMaterial, partRenderedSurface } from '../../lib/viewport/partAppearance'
import { RENDERED_METALS } from '../../lib/viewport/renderedMaterials'
import type { Project } from '../../types'

it('keeps the original nine Design materials with mass and resolves their unchanged default looks by ID', () => {
  // P2-38 baseline: the Design table and name-guessed looks on main.
  const before = [
    ['al-6061', 2.70, 'aluminium'], ['steel-1018', 7.87, 'steel'],
    ['stainless-304', 8.00, 'stainless'], ['brass-c360', 8.50, 'brass'],
    ['copper-c110', 8.96, 'copper'], ['titanium-grade5', 4.43, 'titanium'],
    ['abs', 1.04, 'plastic'], ['pla', 1.24, 'plastic'], ['nylon-pa6', 1.14, 'plastic'],
  ] as const
  expect(BUILTIN_MATERIALS).toBe(MATERIAL_CATALOGUE)
  expect(MATERIAL_CATALOGUE.map(m => m.id)).toEqual(expect.arrayContaining(before.map(([id]) => id)))
  const project = { geometry: [], modelItems: [], setups: [] } as unknown as Project
  for (const [id, density, look] of before) {
    const material = materialById(id)!
    expect(material.label).not.toBe('')
    expect(material.category).toBe(look === 'plastic' ? 'plastic' : 'metal')
    expect(material.densitySource).not.toBe('')
    expect(computeMassGrams(125000, material.densityGPerCm3)).toBeCloseTo(125 * density, 10)
    expect(RENDERED_METALS[material.defaultRenderedLook]).toBeDefined()
    project.designSettings = { materialId: id }
    expect(defaultPartMaterial(project, 'part')).toBe(look)
    expect(partRenderedSurface(project, 'part').metal).toBe(look)
    // Display names do not become identities, even in a translated catalogue.
    expect(materialById(material.label)).toBeUndefined()
  }
  expect(materialById('stainless steel custom')).toBeUndefined()
  project.designSettings = { materialId: 'stainless steel custom' }
  expect(defaultPartMaterial(project, 'part')).toBe('aluminium')
  project.designSettings = { materialId: customMaterial(3.2).id }
  expect(defaultPartMaterial(project, 'part')).toBe('aluminium')
})

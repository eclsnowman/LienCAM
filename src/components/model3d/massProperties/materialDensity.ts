import { textFor } from '../../../i18n'
import type { Material } from '../../../lib/materials/catalogue'

// Preserve the mass-panel API while the catalogue owns all built-in values.
export { MATERIAL_CATALOGUE as BUILTIN_MATERIALS, materialById, type Material } from '../../../lib/materials/catalogue'

const workbenchText = textFor('sketch-and-model-workbench')
export const CUSTOM_MATERIAL_ID = 'custom'

export function customMaterial(densityGPerCm3: number): Material {
  return { id: CUSTOM_MATERIAL_ID, label: workbenchText('materialDensity.custom'), densityGPerCm3 }
}

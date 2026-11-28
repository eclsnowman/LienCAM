import { textFor } from '../../i18n'
import { MATERIAL_CATEGORIES, materialsInCategory } from './catalogue'

const workbenchText = textFor('sketch-and-model-workbench')

/** The one material list, grouped by category: every Material picker shows these rows. */
export function materialPickerOptions() {
  return MATERIAL_CATEGORIES.flatMap(category => materialsInCategory(category).map(m => ({
    value: m.id, label: m.label, group: workbenchText(`materialDensity.category.${category}` as 'materialDensity.abs'),
  })))
}

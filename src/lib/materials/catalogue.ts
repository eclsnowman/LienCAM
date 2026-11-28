import { textFor } from '../../i18n'
import type { RenderedFinish, RenderedMetal } from '../viewport/renderedMaterials'

const workbenchText = textFor('sketch-and-model-workbench')

/** Material identity and density are shared by Design, mass properties and Rendered. */
export interface Material {
  readonly id: string
  /** Localized material name; evaluated when read so locale changes still apply. */
  readonly label: string
  readonly densityGPerCm3: number
}

export const MATERIAL_CATEGORIES = ['metal', 'plastic', 'wood', 'composite', 'foam'] as const
export type MaterialCategory = typeof MATERIAL_CATEGORIES[number]

export interface CatalogueMaterial extends Material {
  readonly category: MaterialCategory
  readonly densitySource: string
  readonly defaultRenderedLook: RenderedMetal
  /** The finish a part with this material starts with (a finish the part picked wins). Absent = machined. */
  readonly defaultFinish?: RenderedFinish
}

const UI4 = 'Design UI-4 density table; nominal room-temperature value, unchanged.'
const HANDBOOK = 'Typical handbook / supplier datasheet value; nominal, varies a little by lot.'
const WOOD = 'Typical air-dried (about 12% moisture) handbook value; varies by board and moisture.'

/** Display order inside a category is the order of this table. Labels live in the
 * 'materialDensity' text group, one key per material id. */
const m = (id: string, labelKey: string, category: MaterialCategory, densityGPerCm3: number,
  defaultRenderedLook: RenderedMetal, densitySource: string, defaultFinish?: RenderedFinish): CatalogueMaterial => ({
  id, get label() { return workbenchText(`materialDensity.${labelKey}` as 'materialDensity.abs') },
  category, densityGPerCm3, defaultRenderedLook, densitySource, ...(defaultFinish ? { defaultFinish } : {}),
})

export const MATERIAL_CATALOGUE: readonly CatalogueMaterial[] = [
  m('al-6061', 'aluminum6061', 'metal', 2.70, 'aluminium', UI4),
  m('al-7075', 'aluminum7075', 'metal', 2.81, 'aluminium', HANDBOOK),
  m('al-5052', 'aluminum5052', 'metal', 2.68, 'aluminium', HANDBOOK),
  m('steel-1018', 'steel1018Mild', 'metal', 7.87, 'steel', UI4),
  m('stainless-304', 'stainlessSteel304', 'metal', 8.00, 'stainless', UI4),
  m('brass-c360', 'brassC360', 'metal', 8.50, 'brass', UI4),
  m('copper-c110', 'copperC110', 'metal', 8.96, 'copper', UI4),
  m('titanium-grade5', 'titaniumGrade5', 'metal', 4.43, 'titanium', UI4),
  m('acrylic', 'acrylic', 'plastic', 1.18, 'acrylic', HANDBOOK, 'smooth'),
  m('polycarbonate', 'polycarbonate', 'plastic', 1.20, 'polycarbonate', HANDBOOK, 'smooth'),
  m('hdpe', 'hdpe', 'plastic', 0.95, 'whitePlastic', HANDBOOK),
  m('uhmw', 'uhmw', 'plastic', 0.93, 'whitePlastic', HANDBOOK),
  m('acetal', 'acetal', 'plastic', 1.41, 'whitePlastic', HANDBOOK),
  m('nylon-pa6', 'nylonPA6', 'plastic', 1.14, 'plastic', UI4),
  m('abs', 'abs', 'plastic', 1.04, 'plastic', UI4),
  m('pla', 'pla', 'plastic', 1.24, 'plastic', UI4),
  m('pvc', 'pvc', 'plastic', 1.40, 'greyPlastic', HANDBOOK),
  m('ptfe', 'ptfe', 'plastic', 2.16, 'whitePlastic', HANDBOOK),
  m('mdf', 'mdf', 'wood', 0.75, 'mdf', WOOD, 'fine'),
  m('plywood-birch', 'plywoodBirch', 'wood', 0.68, 'birch', WOOD, 'wood'),
  m('plywood-baltic-birch', 'plywoodBalticBirch', 'wood', 0.68, 'birch', WOOD, 'wood'),
  m('pine', 'pine', 'wood', 0.42, 'pine', WOOD, 'wood'),
  m('red-oak', 'redOak', 'wood', 0.74, 'oak', WOOD, 'wood'),
  m('hard-maple', 'hardMaple', 'wood', 0.70, 'maple', WOOD, 'wood'),
  m('walnut', 'walnut', 'wood', 0.61, 'walnut', WOOD, 'wood'),
  m('cherry', 'cherry', 'wood', 0.58, 'cherry', WOOD, 'wood'),
  m('g10-fr4', 'g10', 'composite', 1.85, 'g10', HANDBOOK, 'smooth'),
  m('carbon-sheet', 'carbonSheet', 'composite', 1.55, 'carbonSheet', HANDBOOK, 'carbon'),
  m('tooling-foam', 'toolingFoam', 'foam', 0.48, 'foam', 'Mid-density (about 0.48 g/cm^3) tooling board datasheet value; boards run 0.3 to 0.75.', 'fine'),
]

/** The materials of one category, in table order. */
export const materialsInCategory = (category: MaterialCategory) => MATERIAL_CATALOGUE.filter(x => x.category === category)

/** Old saved parts stored a look key as their material; show it as the nearest catalogue material. */
export const LEGACY_LOOK_MATERIAL: Readonly<Record<string, string>> = {
  aluminium: 'al-6061', steel: 'steel-1018', stainless: 'stainless-304', brass: 'brass-c360',
  copper: 'copper-c110', titanium: 'titanium-grade5', plastic: 'abs', glass: 'acrylic',
}

/** Exact catalogue IDs only: display names and free-text stock are not identities. */
export function materialById(id: string | undefined): CatalogueMaterial | undefined {
  return MATERIAL_CATALOGUE.find(m => m.id === id)
}

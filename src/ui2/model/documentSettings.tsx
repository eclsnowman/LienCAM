// Option C (the owner 11-05): the Document settings left the tree for the open part's Properties
// card (PartCard), where they are one folded section: Units, Grid, Mesh tolerance and Material, one
// short row each. Units and Grid are the app's own settings (the model is stored in mm); Mesh
// tolerance and Material belong to this document and are saved with it.
import { useText } from '../../i18n'
import { GroupedSelect, NumberField, PropRow, Segmented, Select } from '../../components/kit'
import { useCamStore } from '../../store'
import { MATERIAL_CATALOGUE } from '../../lib/materials/catalogue'
import { materialPickerOptions } from '../../lib/materials/pickerOptions'
import type { DesignMeshTolerance } from '../../types/designDoc'
import type { Units } from '../../types'
import { setDesignSettings, useDesignSettings } from './designDoc'
import './docViews.css'

const TOLERANCES: readonly DesignMeshTolerance[] = ['standard', 'fine', 'finest']

/** The Document rows. */
export function DocumentFields() {
  const t = useText('ui2-design.docviews')
  const quality = useText('export-quality.wo3351')
  const units = useCamStore(s => s.appSettings.displayUnits)
  const setUnits = useCamStore(s => s.setDisplayUnits)
  const grid = useCamStore(s => s.viewer.gridSpacing)
  const setGrid = useCamStore(s => s.setGridSpacing)
  const doc = useDesignSettings()
  const help = (text: string, label: string) => ({ text, label })
  return (
    <div className="ui2-doc-settings" data-testid="model-document">
      <PropRow label={t('units')} testId="model-document-units" help={help(t('unitsHelp'), t('units'))}>
        <Segmented<Units>
          ariaLabel={t('units')}
          value={units}
          options={[{ value: 'mm', label: 'mm' }, { value: 'inch', label: 'in' }]}
          onChange={setUnits}
        />
      </PropRow>
      <PropRow label={t('grid')} testId="model-document-grid">
        <NumberField ariaLabel={t('grid')} quantity="length" value={grid} min={0.01} onChange={v => { if (v !== null && v > 0) setGrid(v) }} />
      </PropRow>
      <PropRow label={t('meshTolerance')} testId="model-document-tolerance" help={help(t('meshToleranceHelp'), t('meshTolerance'))}>
        <Select<DesignMeshTolerance>
          ariaLabel={t('meshTolerance')}
          value={doc.meshTolerance ?? 'standard'}
          options={TOLERANCES.map(v => ({ value: v, label: quality(v) }))}
          onChange={v => setDesignSettings({ meshTolerance: v })}
        />
      </PropRow>
      <PropRow label={t('material')} testId="model-document-material" help={help(t('materialHelp'), t('material'))}>
        <GroupedSelect
          ariaLabel={t('material')}
          value={doc.materialId ?? MATERIAL_CATALOGUE[0].id}
          options={materialPickerOptions()}
          onChange={v => setDesignSettings({ materialId: v })}
        />
      </PropRow>
    </div>
  )
}

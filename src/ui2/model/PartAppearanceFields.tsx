import { useEffect } from 'react'
import { useCamStore } from '../../store'
import { GroupedSelect, NumberField, PropRow, Select } from '../../components/kit'
import { useText } from '../../i18n'
import { holdSelectionHighlightHidden } from '../../lib/viewport/selectionHighlightHold'
import { LEGACY_LOOK_MATERIAL } from '../../lib/materials/catalogue'
import { materialPickerOptions } from '../../lib/materials/pickerOptions'
import { appearanceOwner, defaultPartMaterialEntry, partRenderedSurface, withPartAppearance } from '../../lib/viewport/partAppearance'
import { GRAIN_DIRECTIONS, RENDERED_FINISHES, type GrainDirection, type RenderedFinish } from '../../lib/viewport/renderedMaterials'
import type { PartAppearance } from '../../types/parts'

/** The Appearance tool edits the part, including every placed copy of a Design part. */
export function PartAppearanceFields({ partId }: { partId: string | null }) {
  const t = useText('sketch-and-model-workbench')
  // The orange selection outline hides the real material look while this panel is open.
  useEffect(() => holdSelectionHighlightHidden(), [])
  const project = useCamStore(s => s.project)
  const owner = partId === null ? undefined : appearanceOwner(project, partId)
  if (!owner || partId === null) return null
  const surface = partRenderedSurface(project, partId)
  const { metal: _metal, color: _color, ...finish } = surface
  const change = (patch: Partial<PartAppearance>) => {
    const store = useCamStore.getState()
    store.pushHistory()
    useCamStore.setState(s => ({ project: withPartAppearance(s.project, partId, patch) }))
  }
  const word = (key: RenderedFinish | 'material' | 'finish' | 'defaultMaterial' | 'size' | 'strength' | 'angle' | 'grain' | GrainDirection) => t(`AppearancePanel.${key}`)
  return <div data-testid="part-appearance-fields">
    <div className="ui2-part-appearance-name">{owner.name}</div>
    <PropRow label={word('material')}>
      <GroupedSelect ariaLabel={word('material')} value={owner.materialId ?? (owner.material ? LEGACY_LOOK_MATERIAL[owner.material] : undefined) ?? ''} options={[
        { value: '', label: `${word('defaultMaterial')} (${defaultPartMaterialEntry(project, partId).label})` },
        ...materialPickerOptions(),
      ]} onChange={value => change({ materialId: value === '' ? undefined : value, material: undefined })} />
    </PropRow>
    <PropRow label={word('finish')}>
      <Select ariaLabel={word('finish')} value={finish.finish} options={RENDERED_FINISHES.map(value => ({ value, label: word(value) }))}
        onChange={value => change({ finish: { ...finish, finish: value as RenderedFinish } })} />
    </PropRow>
    {finish.finish === 'wood' && <PropRow label={word('grain')}>
      <Select ariaLabel={word('grain')} value={finish.grain ?? 'auto'} options={GRAIN_DIRECTIONS.map(value => ({ value, label: word(value) }))}
        onChange={value => change({ finish: { ...finish, grain: value as GrainDirection } })} />
    </PropRow>}
    {(finish.finish === 'wood' ? ['size', 'strength'] as const : ['size', 'strength', 'angle'] as const).map(key => <PropRow key={key} label={word(key)}>
      <NumberField testId={`part-appearance-${key}`}
        ariaLabel={t(`AppearancePanel.${({ size: 'finishSizeLabel', strength: 'finishStrengthLabel', angle: 'finishAngleLabel' } as const)[key]}`)}
        quantity={key === 'angle' ? 'angle' : 'none'} precision={key === 'angle' ? 0 : 2} value={finish[key]} step={key === 'angle' ? 15 : 0.1}
        min={key === 'size' ? 0.01 : key === 'strength' ? 0 : undefined} max={key === 'strength' ? 4 : undefined}
        onChange={value => {
          if (value === null || !Number.isFinite(value)) return
          change({ finish: { ...finish, [key]: key === 'size' ? Math.max(0.01, value) : key === 'strength' ? Math.max(0, Math.min(4, value)) : value } })
        }} />
    </PropRow>)}
  </div>
}

// Part editor audit (11-04): a part with a solid (a model body) picked in Setup showed the old
// "PROPERTIES" form, also right after Edit part > Done. It now gets a kit card like the other Setup
// cards: the part's name and size, its Position and Rotation (the part's placement, so every body of
// the part moves together), Edit part as the footer's ghost and Remove in the card's menu. Edits
// apply as you change them, through the same store actions the old form called.
import { NestContextSection } from './NestContextSection'
import { useMemo } from 'react'
import { Button, Card, NumberField, PropRow, Section, TextField } from '../../components/kit'
import { useText } from '../../i18n'
import { units } from '../../lib/units'
import { useCamStore } from '../../store'
import type { ImportedGeometry } from '../../types'
import { isModelOriginGeometry, resolveOwningModelItemId } from '../../store/slices/setup'
import { isWorkholdingGeometry } from '../../store/dispatchGeo'
import { commitModelItemPlacementAxis, modelItemPlacementOf, removeModelItemRow } from '../../components/panels/PropertiesPanel'
import { design } from '../context-menu/editPart'

type State = ReturnType<typeof useCamStore.getState>

const AXES = ['x', 'y', 'z'] as const
const AXIS_TEXT = { x: 'fieldX', y: 'fieldY', z: 'fieldZ' } as const

/** The picked body of a part with a solid, or null. */
export function pickedModelBody(s: State): ImportedGeometry | null {
  const id = s.viewer.selectedGeometryId
  const geo = id === null ? undefined : s.project.geometry.find(g => g.id === id)
  return geo !== undefined && isModelOriginGeometry(geo) && !isWorkholdingGeometry(geo) ? geo : null
}

export function ModelPartCard() {
  const t = useText('ui2-setup.wo3294')
  const w = useText('ui2-setup.m3b8')
  const menuWords = useText('ui2-context-menu.m3b3')
  const geo = useCamStore(pickedModelBody)
  const itemId = resolveOwningModelItemId(geo)
  const item = useCamStore(s => s.project.modelItems?.find(m => m.id === itemId))
  const placements = useCamStore(s => s.project.modelItemPlacements)
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the placement record is what changes
  const placement = useMemo(() => (geo ? modelItemPlacementOf(geo) : null), [geo, placements])
  const bodies = useCamStore(s => (itemId === undefined ? 0 : s.project.geometry.filter(g => resolveOwningModelItemId(g) === itemId).length))
  if (geo === null || itemId === undefined) return null
  const store = useCamStore.getState()
  const name = item?.name ?? geo.name
  const close = () => store.setSelectedGeometry(null)
  const ref = { partId: itemId, partKind: 'model-item' as const }
  const size = geo.boundingBox.size
  const menu = (
    <Button kind="momentary" form="text" emphasis="danger" testId="model-part-card-remove" label={menuWords('remove')}
      onPress={() => { void removeModelItemRow(itemId, name).then(() => { if (pickedModelBody(useCamStore.getState()) === null) close() }) }} />
  )
  return (
    <div className="ui2-setup-card ui2-objcard" data-testid="model-part-card">
      <Card
        title={name} icon="stock-model" tag={bodies > 1 ? { label: t('bodyCount', { n: bodies }), tone: 'accent', testId: 'model-part-card-tag' } : undefined}
        headerContent={<span className="kit-card-title" data-fit="" data-tooltip={name}>{name}</span>}
        menuLabel={w('more')} menu={menu}
        onClose={close} closeLabel={w('close')}
        footer={design.canEditPart(ref) ? { ghost: { label: menuWords('editInDesign'), onPress: () => design.editPart(ref) } } : undefined}
      >
        <div className="ui2-card-body ui2-objcard-body">
          <NestContextSection />
          <PropRow label={t('fieldName')}>
            <TextField testId="model-part-name" ariaLabel={t('fieldName')} value={name}
              onChange={v => { if (v.trim() !== '' && v.trim() !== name) store.renameModelItem(itemId, v.trim()) }} />
          </PropRow>
          <PropRow label={t('fieldSize')}>
            <span data-testid="model-part-size" className="ui2-readout">
              {AXES.map(a => units.formatLength(size[a], { withUnit: false, trim: true })).join(' x ')} {units.unitLabel('length')}
            </span>
          </PropRow>
          {placement !== null && (
            <>
              <Section caption={t('secPosition')} defaultOpen testId="model-part-position">
                {AXES.map(axis => (
                  <PropRow key={axis} label={t(AXIS_TEXT[axis])}>
                    <NumberField testId={`model-part-position-${axis}`} ariaLabel={`${t('secPosition')} ${t(AXIS_TEXT[axis])}`}
                      quantity="length" value={placement.position[axis]}
                      onChange={v => { if (v !== null) commitModelItemPlacementAxis(geo, 'position', axis, v) }} />
                  </PropRow>
                ))}
              </Section>
              <Section caption={t('secRotation')} defaultOpen testId="model-part-rotation">
                {AXES.map(axis => (
                  <PropRow key={axis} label={t(AXIS_TEXT[axis])}>
                    <NumberField testId={`model-part-rotation-${axis}`} ariaLabel={`${t('secRotation')} ${t(AXIS_TEXT[axis])}`}
                      quantity="angle" value={placement.rotation[axis]}
                      onChange={v => { if (v !== null) commitModelItemPlacementAxis(geo, 'rotation', axis, v) }} />
                  </PropRow>
                ))}
              </Section>
            </>
          )}
        </div>
      </Card>
    </div>
  )
}

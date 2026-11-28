// Review A-26 (rank 74): a picked layer showed the old Properties form ("Properties" over "PROPERTIES",
// values pinned to the far right, a grid of buttons with a red Delete). It now has a card in the kit
// style of the other Setup cards: its name and part in the header, Name, Colour, Loops and Locked as
// property rows that apply as you change them (no OK or Cancel), Edit in Design as the footer's ghost,
// and Convert to model and Delete in the card's menu.
import type { CSSProperties } from 'react'
import './layerCard.css'
import { Button, Card, PropRow, Section, TextField, Toggle } from '../../components/kit'
import { useText } from '../../i18n'
import { useCamStore } from '../../store'
import type { ImportedGeometry, Layer2D } from '../../types'
import { design } from '../context-menu/editPart'
import { colourPicker, convertToModel, deleteLayer, redraw } from './layerCommands'

/** The picked layer and its part, or null. */
export function pickedLayer(s: ReturnType<typeof useCamStore.getState>): { geo: ImportedGeometry; layer: Layer2D } | null {
  const { selectedLayerId, selectedLayerGeoId } = s.viewer
  if (selectedLayerId === null || selectedLayerGeoId === null) return null
  const geo = s.project.geometry.find(g => g.id === selectedLayerGeoId)
  const layer = geo?.layers2d?.find(l => l.id === selectedLayerId)
  return geo && layer ? { geo, layer } : null
}

const sketchFormat = (g: ImportedGeometry): boolean => g.format === 'dxf' || g.format === 'svg' || g.format === 'sketch'

export function LayerCard() {
  const t = useText('ui2-setup-tree.m3b1')
  const w = useText('ui2-setup.m3b8')
  const menuWords = useText('ui2-context-menu.m3b3')
  // select the stable store objects, not a new pair each render
  const geo = useCamStore(s => s.project.geometry.find(g => g.id === s.viewer.selectedLayerGeoId))
  const layerId = useCamStore(s => s.viewer.selectedLayerId)
  const layer = geo?.layers2d?.find(l => l.id === layerId)
  if (geo === undefined || layer === undefined) return null
  const store = useCamStore.getState()
  const loops = (geo.loops ?? []).filter(l => l.layerId === layer.id).length
  const editable = sketchFormat(geo) && !layer.projectionPlane && layer.locked !== true
  const close = () => store.setSelectedLayer(null)
  const menu = (
    <>
      {editable && (
        <Button kind="momentary" form="text" emphasis="ghost" testId="layer-card-convert" label={t('layerCardConvert')}
          onPress={() => { void convertToModel(geo.id, layer.id) }} />
      )}
      <Button kind="momentary" form="text" emphasis="danger" testId="layer-card-delete" label={t('layerCardDelete')}
        onPress={() => { close(); deleteLayer(geo.id, layer.id) }} />
    </>
  )
  return (
    <div className="ui2-setup-card ui2-objcard" data-testid="layer-card">
      <Card
        title={layer.name} icon="layer" tag={{ label: geo.name, tone: 'accent', testId: 'layer-card-tag' }}
        headerContent={<span className="kit-card-title" data-fit="" data-tooltip={layer.name}>{layer.name}</span>}
        menuLabel={w('more')} menu={menu}
        onClose={close} closeLabel={w('close')}
        footer={editable && design.canEditPart({ partId: geo.id, partKind: 'geometry' })
          ? { ghost: { label: menuWords('editInDesign'), onPress: () => design.editPart({ partId: geo.id, partKind: 'geometry' }) } }
          : undefined}
      >
        <div className="ui2-card-body ui2-objcard-body">
          <Section caption={t('layerCardSection')} defaultOpen testId="layer-card-layer">
            <PropRow label={t('layerCardName')}>
              <TextField testId="layer-card-name" ariaLabel={t('layerCardName')} value={layer.name}
                onChange={v => { if (v.trim() !== '') store.updateGeometryLayer(geo.id, layer.id, { name: v.trim() }) }} />
            </PropRow>
            <PropRow label={t('layerCardColour')}>
              <span className="ui2-objcard-row">
                <span className="ui2-layer-swatch ui2-layer-card-swatch" style={{ '--ui2-swatch': layer.color } as CSSProperties} />
                <Button kind="momentary" form="text" emphasis="ghost" testId="layer-card-colour" label={layer.color}
                  hint={t('layerCardColourTip', { name: layer.name })}
                  onPress={() => colourPicker.pick(layer.color, color => { store.updateGeometryLayer(geo.id, layer.id, { color }); redraw(geo.id) },
                    document.querySelector('[data-testid="layer-card-colour"]'))} />
              </span>
            </PropRow>
            <PropRow label={t('layerCardLoops')}><span className="ui2-readout" data-testid="layer-card-loops">{loops}</span></PropRow>
            <PropRow label={t('layerCardLocked')}>
              <Toggle testId="layer-card-locked" ariaLabel={t('layerCardLocked')} label="" on={layer.locked === true}
                onChange={on => store.updateGeometryLayer(geo.id, layer.id, { locked: on })} />
            </PropRow>
          </Section>
        </div>
      </Card>
    </div>
  )
}

// One sketch environment (11-02, owner: "where are my layer controls for 2D?"; then: "the layers
// should be a ribbon drop down, not a stack in the design tree"): while a sketch is open in the part
// editor, the ribbon's Layers button names the current layer and opens the list under it, so the
// tree keeps its height. Every layer is a row with its colour,
// how many items are on it, an eye and a lock that always show; the current layer (where new lines
// land) is the selected row, and its properties open under it: name, colour, line look, weight, and
// Cut or Reference (a reference layer is drawn but never reaches Toolpath). "Move here" moves the
// selected lines onto a layer. Every change is one sketch undo step (WO-3357's layer edits on the
// live sketch, through the workbench sketch's one write path).
import { useRef, useSyncExternalStore } from 'react'
import { Glyph } from '../../components/kit/actions/Glyph'
import { textFor, useText } from '../../i18n'
import { useCamStore } from '../../store'
import { BrowserRow, Button, Select } from '../../components/kit'
import { sketchSessionStore } from '../../components/model3d/workbench/sketchSessionStore'
import { commitWorkbenchSketchEdit } from '../../components/model3d/workbench/workbenchSketchDocumentPort'
import {
  addSketchLayer, deleteSketchLayer, entitiesOnLayer, makeSketchLayer, renameSketchLayer, setCurrentSketchLayer,
  setSketchLayerProps, type SketchLayerEdit,
} from '../../lib/sketch/layers'
import type { Sketch, SketchLayer, SketchLineLook } from '../../lib/sketch/types'
import { IconButton } from './parts'
import { RibbonDropPanel, useDropMenu } from '../ribbon-menu/RibbonDropMenu'
import { asNumber } from '../../theme/viewportColors'
import { stripWorkbenchOrigin } from '../../components/model3d/workbench/workbenchOriginAnchor'
import { movableTo, moveSelectionToLayer, selectedItemCount } from './sketchLayerMoves'

const LOOKS: readonly SketchLineLook[] = ['solid', 'dashed', 'dotted', 'center']
const WEIGHTS = [{ px: 1, key: 'thin' }, { px: 2, key: 'medium' }, { px: 3, key: 'heavy' }] as const
/** New layers take the next colour, so two layers never start alike (from the viewport tokens). */
const PALETTE_TOKENS = ['--vp-loop-default', '--vp-machine-border', '--vp-axis-y', '--vp-axis-x', '--vp-construction-plane', '--vp-wcs-origin', '--sketch-badge']
const paletteColor = (i: number): string => `#${asNumber(PALETTE_TOKENS[i % PALETTE_TOKENS.length]).toString(16).padStart(6, '0')}`
/** Sets a CSS custom property on an element (the lint rule keeps raw values out of style props). */
const cssVar = (name: string, value: string) => (el: HTMLElement | null) => { el?.style.setProperty(name, value) }

const live = () => sketchSessionStore.getState()

function useOpenSketch(): { sketch: Sketch | null; selected: readonly string[] } {
  const sketch = useSyncExternalStore(sketchSessionStore.subscribe, () => (live().active ? live().sketch : null), () => null)
  const selected = useSyncExternalStore(sketchSessionStore.subscribe, () => live().selectedIds, () => live().selectedIds)
  return { sketch, selected }
}

/** Apply one layer edit to the open sketch as one undo step; a refusal is shown, never swallowed. */
function edit(f: (s: Sketch) => SketchLayerEdit): void {
  const s = live().sketch
  if (s === null) return
  const r = f(s)
  if (r.ok) commitWorkbenchSketchEdit(r.sketch)
  else sketchSessionStore.getDeps()?.notice(r.message, 'warning')
}

function nextName(sketch: Sketch, word: (n: number) => string): string {
  const used = new Set(sketch.layers.map(l => l.name))
  let n = sketch.layers.length + 1
  while (used.has(word(n))) n++
  return word(n)
}

function newLayer(word: (n: number) => string): void {
  edit(s => addSketchLayer(s, makeSketchLayer(crypto.randomUUID(), nextName(s, word), { color: paletteColor(s.layers.length) }), { makeCurrent: true }))
}

/** The panel's New layer, for the sketch's empty-space right-click (more than one way in). */
export function newSketchLayer(): void {
  const t = textFor('ui2-design.layers')
  newLayer(n => t('newLayerName', { n }))
}

/** Delete the current layer. An empty layer goes at once; a layer still holding lines asks first,
 *  and its lines move to the next layer (deleting drawn lines is never a side effect of removing
 *  a layer: select them and Delete). The last layer stays: a sketch always has one. */
async function deleteCurrentLayer(): Promise<void> {
  const s = live().sketch
  if (s === null) return
  const t = textFor('ui2-design.layers')
  const layer = s.layers.find(l => l.id === s.currentLayerId) ?? s.layers[0]
  if (s.layers.length <= 1) { sketchSessionStore.getDeps()?.notice(t('onlyLayer'), 'warning'); return }
  const to = s.layers.find(l => l.id !== layer.id)!
  const count = entitiesOnLayer(stripWorkbenchOrigin(s), layer.id).length
  if (count > 0) {
    const ok = await useCamStore.getState().requestConfirm({
      title: t('deleteTitle', { name: layer.name }), body: t('deleteBody', { count, to: to.name }),
      confirmLabel: t('deleteMove'), cancelLabel: t('cancel'), tone: 'danger',
    })
    if (!ok) return
  }
  // the origin's anchor point and axes sit on whichever layer was current when they were placed;
  // they are never the operator's items, so they always move with the layer's lines (11-02 walk:
  // an empty new layer was refused as "still holds 3 items")
  edit(sk => deleteSketchLayer(sk, layer.id, { moveTo: to.id }))
}

/** The ribbon's Layers group while a sketch is open in the part editor: one button that names the
 *  current layer (its colour beside it) and opens the layer list under it. */
export function LayersRibbonGroup() {
  const t = useText('ui2-design.layers')
  const { sketch } = useOpenSketch()
  const drop = useDropMenu()
  const wrap = useRef<HTMLSpanElement>(null)
  if (sketch === null || !Array.isArray(sketch.layers) || sketch.layers.length === 0) return null
  const current = sketch.layers.find(l => l.id === sketch.currentLayerId) ?? sketch.layers[0]
  return (
    <div className="ui2-sketch-group" data-testid="sketch-group-layers">
      <span ref={el => { wrap.current = el; el?.style.setProperty('--layer-color', current.color) }} className="ui2-sketch-fold ui2-layers-wrap" {...drop.wrapProps}>
        <Button kind="momentary" form="big" icon="layer" testId="sketch-layers-button" label={current.name}
          hint={t('current')} onPress={() => drop.toggle(wrap.current)} />
      </span>
      {drop.anchor !== null && <LayersPanel anchor={drop.anchor} sketch={sketch} onClose={drop.close} />}
    </div>
  )
}

/** The layer list, dropped under the ribbon button: the rows, the current layer's properties under
 *  its row, and New layer. Closes on Escape or a press outside it. */
function LayersPanel({ anchor, sketch, onClose }: { anchor: HTMLElement; sketch: Sketch; onClose(): void }) {
  const t = useText('ui2-design.layers')
  const { selected } = useOpenSketch()
  const word = (n: number) => t('newLayerName', { n })
  const currentName = (sketch.layers.find(l => l.id === sketch.currentLayerId) ?? sketch.layers[0]).name
  return (
    <RibbonDropPanel anchor={anchor} label={t('sectionLayers')} testId="sketch-layers-panel" className="ui2-layers-panel" onClose={onClose}>
      <div className="ui2-layers-head">
        <span>{t('sectionLayers')}</span>
        <span className="ui2-layers-head-actions">
          <IconButton label={t('newLayer')} testId="model-layers-new" onPress={() => newLayer(word)}>
            <Glyph id="plus" size={14} aria-hidden="true" />
          </IconButton>
          <IconButton label={sketch.layers.length > 1 ? t('deleteTip', { name: currentName }) : t('onlyLayer')} testId="model-layers-delete"
            onPress={() => { void deleteCurrentLayer() }}>
            <Glyph id="delete" size={14} aria-hidden="true" />
          </IconButton>
        </span>
      </div>
      {selectedItemCount(sketch, selected) > 0 && (
        <p className="ui2-layers-hint" data-testid="model-layers-move-hint">{t('moveHint', { count: selectedItemCount(sketch, selected) })}</p>
      )}
      <div role="tree" aria-label={t('sectionLayers')} data-testid="model-layers">
        {sketch.layers.map(l => <LayerRow key={l.id} sketch={sketch} layer={l} selected={selected} />)}
      </div>
    </RibbonDropPanel>
  )
}

function LayerRow({ sketch, layer, selected }: { sketch: Sketch; layer: SketchLayer; selected: readonly string[] }) {
  const t = useText('ui2-design.layers')
  const current = sketch.currentLayerId === layer.id
  // the editor's own origin and axes are on no layer
  const count = entitiesOnLayer(stripWorkbenchOrigin(sketch), layer.id).length
  const movable = movableTo(sketch, selected, layer.id)
  return (
    <div role="none" className="ui2-layer" data-current={current} data-testid={`model-layer-${layer.id}`}>
      <div role="none" data-tooltip={current ? t('current') : t('makeCurrent')}>
        <BrowserRow
          testId={`model-layer-row-${layer.id}`}
          depth={1}
          name={layer.name}
          meta={String(count)}
          muted={!layer.visible}
          selected={current}
          onSelect={() => edit(s => setCurrentSketchLayer(s, layer.id))}
          after={(
            <span className="ui2-layer-chips">
              <span className="ui2-layer-swatch" ref={cssVar('--ui2-swatch', layer.color)} aria-hidden="true" />
              {layer.reference === true && <span className="ui2-layer-ref" data-tooltip={t('refTip')}>{t('reference')}</span>}
            </span>
          )}
          actions={(
            <>
              {movable.length > 0 && (
                // always shown while something is selected (the row's other actions wait for hover)
                <span className="ui2-model-eye">
                  <Button kind="momentary" form="small" icon="list-tree" testId={`model-layer-move-${layer.id}`}
                    label={t('moveCount', { count: movable.length })} hint={t('moveHere', { name: layer.name })}
                    onPress={() => moveSelectionToLayer(layer.id)} />
                </span>
              )}
              <span className={layer.locked ? 'ui2-model-eye ui2-model-eye-off' : 'ui2-model-eye'}>
                <IconButton label={layer.locked ? t('unlock', { name: layer.name }) : t('lock', { name: layer.name })}
                  testId={`model-layer-lock-${layer.id}`} pressed={layer.locked}
                  onPress={() => edit(s => setSketchLayerProps(s, layer.id, { locked: !layer.locked }))}>
                  {layer.locked ? <Glyph id="lock" size={14} aria-hidden="true" /> : <Glyph id="lock-open" size={14} aria-hidden="true" />}
                </IconButton>
              </span>
              <span className={layer.visible ? 'ui2-model-eye' : 'ui2-model-eye ui2-model-eye-off'}>
                <IconButton label={layer.visible ? t('hide', { name: layer.name }) : t('show', { name: layer.name })}
                  testId={`model-layer-eye-${layer.id}`}
                  onPress={() => edit(s => setSketchLayerProps(s, layer.id, { visible: !layer.visible }))}>
                  {layer.visible ? <Glyph id="eye" size={14} aria-hidden="true" /> : <Glyph id="eye-off" size={14} aria-hidden="true" />}
                </IconButton>
              </span>
            </>
          )}
        />
      </div>
      {current && <LayerProps layer={layer} />}
    </div>
  )
}

/** The current layer's properties, under its row. */
function LayerProps({ layer }: { layer: SketchLayer }) {
  const t = useText('ui2-design.layers')
  const set = (props: Parameters<typeof setSketchLayerProps>[2]) => edit(s => setSketchLayerProps(s, layer.id, props))
  return (
    <div className="ui2-layer-props" data-testid={`model-layer-props-${layer.id}`}>
      <label className="ui2-layer-field">
        <span>{t('rename')}</span>
        <input className="ui2-layer-name" defaultValue={layer.name} key={layer.name} aria-label={t('rename')}
          data-testid={`model-layer-name-${layer.id}`}
          onBlur={e => { if (e.currentTarget.value.trim() !== layer.name) edit(s => renameSketchLayer(s, layer.id, e.currentTarget.value)) }}
          onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }} />
      </label>
      <label className="ui2-layer-field" data-tooltip={t('color')}>
        <span>{t('color')}</span>
        <input type="color" className="ui2-layer-color" value={layer.color} aria-label={t('color')}
          data-testid={`model-layer-color-${layer.id}`} onChange={e => set({ color: e.currentTarget.value })} />
      </label>
      <div className="ui2-layer-field">
        <span>{t('look')}</span>
        <Select testId={`model-layer-look-${layer.id}`} ariaLabel={t('look')} value={layer.lineLook}
          options={LOOKS.map(v => ({ value: v, label: t(v) }))} onChange={v => set({ lineLook: v })} />
      </div>
      <div className="ui2-layer-field">
        <span>{t('weight')}</span>
        <Select testId={`model-layer-weight-${layer.id}`} ariaLabel={t('weight')} value={String(layer.lineWeight ?? 1)}
          options={WEIGHTS.map(w => ({ value: String(w.px), label: t(w.key) }))} onChange={v => set({ lineWeight: Number(v) })} />
      </div>
      <div className="ui2-layer-field" data-tooltip={t('refTip')}>
        <span>{t('role')}</span>
        <Select testId={`model-layer-role-${layer.id}`} ariaLabel={t('role')} value={layer.reference === true ? 'reference' : 'cut'}
          options={[{ value: 'cut', label: t('cut') }, { value: 'reference', label: t('reference') }]}
          onChange={v => set({ reference: v === 'reference' })} />
      </div>
    </div>
  )
}

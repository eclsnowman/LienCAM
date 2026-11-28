// One part editor (11-02 replay of the owner's Leadscrew edit): while a sketch is open in the part
// editor, the Properties card speaks for the sketch's selection instead of saying "Nothing
// selected" over 32 picked lines. It counts what is picked by kind and names its layer.
// Option C (the owner 11-05: "having sketch close out in the Properties panel makes sense. Just make
// sure it is easy to find and see for a new user."): the card's header carries the sketch's Cancel
// and Finish, Finish as the accent button, beside the sketch's name.
import { useState, useSyncExternalStore } from 'react'
import { useText } from '../../i18n'
import { resolveMessage } from '../../notices'
import type { MessageKey } from '../../notices/types'
import { Button, Card, NumberField, PropRow, Select } from '../../components/kit'
import { hostCommands } from '../sketch/session'
import { freeCurves } from '../sketch/freeCurves'
import { FreeCurvesList } from '../sketch/FreeCurvesList'
import { workbenchSketchDocumentPort } from '../../components/model3d/workbench/workbenchSketchDocumentPort'
import { moveSelectionToLayer } from './sketchLayerMoves'
import { sketchSessionStore } from '../../components/model3d/workbench/sketchSessionStore'
import type { Sketch } from '../../lib/sketch/types'
import { sketcherTools, useSketcherTool } from '../../lib/sketch/sketcher'
import { maxGearRootFillet, type GearParams } from '../../lib/sketch/tools/gearTool'

const live = () => sketchSessionStore.getState()

/** The open sketch while a sketch session is live in the part editor, else null. */
export function useLiveSketch(): Sketch | null {
  return useSyncExternalStore(sketchSessionStore.subscribe, () => (live().active ? live().sketch : null), () => null)
}

const KINDS = ['line', 'arc', 'circle'] as const
/** The Layer field's value while the selection spans several layers. */
const MIXED = ''

/** The open sketch's Cancel and Finish, in its card's header. */
function SketchExit() {
  const wb = useText('sketch-and-model-workbench')
  const own = useText('ui2-sketch.wo3299')
  const run = (what: 'finish' | 'cancel') => {
    if (!live().active) return
    const cmds = hostCommands('model')
    if (what === 'finish') cmds?.finish()
    else cmds?.cancel()
  }
  return (
    <span className="ui2-model-sketch-exit">
      <Button kind="momentary" form="text" emphasis="ghost" testId="model-sketch-cancel" label={wb('SketchChrome.cancel')} hint={own('cancelHint')} onPress={() => run('cancel')} />
      <Button kind="momentary" form="text" emphasis="primary" icon="check" testId="model-sketch-finish" label={wb('SketchChrome.finish')} hint={own('finishHint')} onPress={() => run('finish')} />
    </span>
  )
}

export function SketchSelectionCard({ sketch }: { sketch: Sketch }) {
  const t = useText('ui2-model.wo3310')
  const exit = <SketchExit />
  const title = t('sketchCard')
  const selected = useSyncExternalStore(sketchSessionStore.subscribe, () => live().selectedIds, () => live().selectedIds)
  const ids = new Set(selected)
  const picked = sketch.entities.filter(e => ids.has(e.id))
  const points = selected.length - picked.length
  // Review B-17: the gear's teeth and module sit in the panel while Gear is armed. Its second click
  // sets the pitch radius, and the module shown here follows it.
  const gearArmed = useSketcherTool(s => s.tool) === 'gear'
  // P10-7: the curves that can still move, from the stored verdict once the solver is ready
  const ready = useSyncExternalStore(sketchSessionStore.subscribe, () => live().solverAvailability === 'ready', () => false)
  const free = freeCurves(sketch, ready ? sketch.solveStatus ?? null : null)
  // the list is not up all the time, only after the owner presses to see what is unconstrained
  const [showFree, setShowFree] = useState(false)
  const freeList = free.length === 0 ? null : (
    <>
      <Button kind="latched" form="small" testId="sketch-free-toggle" label={resolveMessage('ui2-sketch.wo3299:dofChip' as MessageKey, { n: String(sketch.solveStatus?.dof ?? 0) })} on={showFree} onToggle={setShowFree} />
      {showFree && <FreeCurvesList curves={free} selectedIds={selected} onSelect={id => workbenchSketchDocumentPort.setSelection([id])} />}
    </>
  )
  if (gearArmed) return <Card title={title} testId="model-sketch-card" headerTools={exit}><GearFields /></Card>
  if (selected.length === 0) {
    return <Card title={title} testId="model-sketch-card" headerTools={exit}><p className="ui2-model-hint" data-tooltip={t('sketchNone')}>{t('sketchNoneShort')}</p>{freeList}</Card>
  }
  const count = (k: string) => picked.filter(e => e.kind === k).length
  const other = picked.length - KINDS.reduce((n, k) => n + count(k), 0)
  const layerIds = new Set(picked.map(e => e.layerId ?? sketch.currentLayerId))
  const layerId = layerIds.size === 1 ? [...layerIds][0] : undefined
  return (
    <Card title={title} testId="model-sketch-card" headerTools={exit}>
      <PropRow testId="model-sketch-selected" label={t('sketchSelected')}>{t('sketchItems', { count: selected.length })}</PropRow>
      {count('line') > 0 && <PropRow testId="model-sketch-lines" label={t('kindLine')}>{count('line')}</PropRow>}
      {count('arc') > 0 && <PropRow testId="model-sketch-arcs" label={t('kindArc')}>{count('arc')}</PropRow>}
      {count('circle') > 0 && <PropRow testId="model-sketch-circles" label={t('kindCircle')}>{count('circle')}</PropRow>}
      {other > 0 && <PropRow testId="model-sketch-other" label={t('kindOther')}>{other}</PropRow>}
      {points > 0 && <PropRow testId="model-sketch-points" label={t('kindPoint')}>{points}</PropRow>}
      {picked.length > 0 && (
        // The owner 11-02: more than one way to move drawn lines to another layer; picking one here moves them
        <PropRow testId="model-sketch-layer" label={t('sketchLayer')}>
          <Select testId="model-sketch-layer-select" ariaLabel={t('sketchLayer')} value={layerId ?? MIXED}
            options={[...(layerId === undefined ? [{ value: MIXED, label: t('sketchLayers') }] : []), ...sketch.layers.map(l => ({ value: l.id, label: l.name }))]}
            onChange={v => { if (v !== MIXED) moveSelectionToLayer(v) }} />
        </PropRow>
      )}
      {freeList}
    </Card>
  )
}

const ANGLES: readonly { value: GearParams['pressureAngle']; key: string }[] = [
  { value: 14.5, key: '145Deg' }, { value: 20, key: '20Deg' }, { value: 25, key: '25Deg' },
]

/** Review B-17: the gear's settings as kit rows, each value beside its label. */
function GearFields() {
  const w = useText('sketch-and-model-workbench')
  const p = useSketcherTool(s => s.gearParams)
  const set = (patch: Partial<GearParams>) => sketcherTools.setGearParams(patch)
  return (
    <div data-testid="gear-row">
      <PropRow testId="model-gear-teeth" label={w('SketchToolbox.teeth')}>
        <NumberField ariaLabel={w('SketchToolbox.gearTeeth')} quantity="count" min={6} max={200} step={1} value={p.teeth}
          onChange={v => { if (v !== null) set({ teeth: v }) }} />
      </PropRow>
      <PropRow testId="model-gear-module" label={w('SketchToolbox.moduleMm')}>
        <NumberField ariaLabel={w('SketchToolbox.gearModule')} quantity="none" precision={3} min={0.01} max={100} step={0.1} value={p.module}
          onChange={v => { if (v !== null) set({ module: v }) }} />
      </PropRow>
      <PropRow testId="model-gear-angle" label={w('SketchToolbox.pressureAngle')}>
        <Select ariaLabel={w('SketchToolbox.gearPressureAngle')} value={String(p.pressureAngle)}
          options={ANGLES.map(a => ({ value: String(a.value), label: w(`SketchToolbox.${a.key}` as 'SketchToolbox.20Deg') }))}
          onChange={v => set({ pressureAngle: Number(v) as GearParams['pressureAngle'] })} />
      </PropRow>
      <PropRow testId="model-gear-fillet" label={w('SketchToolbox.rootFilletMm')}>
        <NumberField ariaLabel={w('SketchToolbox.gearRootFillet')} quantity="none" precision={3} min={0} max={maxGearRootFillet(p)} step={0.1} value={p.rootFillet}
          onChange={v => { if (v !== null) set({ rootFillet: v }) }} />
      </PropRow>
    </div>
  )
}

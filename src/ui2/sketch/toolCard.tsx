// WO-3299: the Sketch card in Properties, as the M1 picture draws it. Its header names the armed tool
// ("Line", a "drawing" badge while a drawing tool is armed, close puts the pointer back to Select);
// its footer has Construction, Cancel (Esc) and Done (Enter), the same engine calls today's prompt
// bar makes. The sections: Input (the tool's kind, the step it waits for and today's option rows:
// fillet radius, chamfer setback, offset distance, polygon sides, gear, pattern counts, closed spline,
// rotated rectangle, conic rho, text), Sketch (plane, units, grid), Snap (the three snaps), Status
// (degrees of freedom, profiles, what is left to define), then Selection (one block's scale and
// rotation, Bezier joints, conic rho), Measure and the reference images. Each row is today's, so it
// does exactly what it does in the toolbox.
import { useMemo, type ReactNode } from 'react'
import { Button, Card, NumberField, PropRow, Section, Segmented, Toggle } from '../../components/kit'
import { resolveMessage } from '../../notices'
import type { MessageKey } from '../../notices/types'
import { useCamStore } from '../../store'
import { sketcherTools, useSketcherTool } from '../../lib/sketch/sketcher'
import type { Sketch, SketchBlockEntity } from '../../lib/sketch/types'
import { buildBrowserModel } from '../../lib/sketch/browserModel'
import type { SketchToolId } from '../../lib/sketch/tools/toolMachine'
import type { Units } from '../../lib/ui/unitFormat'
import {
  BezierJointRow, ChamferSetbackRow, CircularPatternRow, ConicDrawRhoRow, ConicRhoRow, FilletRadiusRow, GearRow, LinearPatternRow,
  OffsetDistanceRow, PolygonSidesRow, RectRotatedRow, SplineClosedRow, TextInputRow,
} from '../../components/panels/sketch/SketchToolbox'
import { BlockPropertiesRow } from '../../components/panels/sketch/BlockPropertiesRow'
import { SketchMeasureReadout } from '../../components/panels/sketch/SketchMeasureReadout'
import { ReferenceImage2dEditor } from '../../components/panels/sketch/ReferenceImage2d'
import { useOpenSketchName, usePrompt, useSketchCardHead } from './heads'
import { isEmptySketch, sketchProfiles } from './profiles'
import { hostCommands, useHostCommandsVersion, useSketchView } from './session'
import { familyOf } from './tools'

const own = (key: string, params?: Record<string, string>) => resolveMessage(`ui2-sketch.wo3299:${key}` as MessageKey, params)
const wb = (key: string, params?: Record<string, string>) => resolveMessage(`sketch-and-model-workbench:SketchToolbox.${key}` as MessageKey, params)

const OPTIONS: Partial<Record<SketchToolId, () => ReactNode>> = {
  fillet: () => <FilletRadiusRow />,
  chamfer: () => <ChamferSetbackRow />,
  offset: () => <OffsetDistanceRow />,
  polygon: () => <PolygonSidesRow />,
  gear: () => <GearRow />,
  conic: () => <ConicDrawRhoRow />,
  text: () => <TextInputRow />,
  spline: () => <SplineClosedRow />,
  'spline-control': () => <SplineClosedRow />,
  bezier: () => <SplineClosedRow />,
  'rect-corner': () => <RectRotatedRow />,
  'rect-center': () => <RectRotatedRow />,
  'pattern-linear': () => <LinearPatternRow />,
  'pattern-circular': () => <CircularPatternRow />,
}

function InputSection({ tool, editingText }: { tool: SketchToolId; editingText: boolean }) {
  const prompt = usePrompt()
  const family = familyOf(tool)
  const options = OPTIONS[editingText ? 'text' : tool]
  if (tool === 'select' && !editingText) return null
  return (
    <Section
      caption={own('input')}
      summary={prompt.kind === 'armed' ? own('step', { n: String(prompt.stepNumber), of: String(prompt.stepCount) }) : undefined}
      defaultOpen
      testId="sketch-card-options"
    >
      {family !== undefined && family.tools.length > 1 && (
        <PropRow label={own('mode')} testId="sketch-card-mode">
          <Segmented
            testId="sketch-card-mode-choice"
            ariaLabel={own('mode')}
            value={tool}
            options={family.tools.map(t => ({ value: t.id, label: resolveMessage(t.labelKey) }))}
            onChange={id => sketcherTools.armTool(id)}
          />
        </PropRow>
      )}
      {prompt.kind === 'armed' && (
        <p className="ui2-sketch-card-prompt" data-testid="sketch-card-prompt">
          {prompt.prompt}
          {prompt.operandText !== null && <span className="ui2-sketch-card-operands"> · {prompt.operandText}</span>}
        </p>
      )}
      {options?.()}
    </Section>
  )
}

function SketchSection() {
  const name = useOpenSketchName()
  const units = useCamStore(s => s.appSettings.displayUnits)
  const setUnits = useCamStore(s => s.setDisplayUnits)
  const gridSpacing = useCamStore(s => s.viewer.gridSpacing)
  return (
    <Section caption={own('sketch')} summary={name ?? undefined} defaultOpen testId="sketch-card-sketch">
      <PropRow label={own('plane')} testId="sketch-card-plane">
        <span className="ui2-sketch-card-value">{own('planeXY')}</span>
      </PropRow>
      <PropRow label={own('units')} testId="sketch-card-units">
        <Segmented
          testId="sketch-card-units-choice"
          ariaLabel={own('units')}
          value={units}
          options={[{ value: 'mm', label: 'mm' }, { value: 'inch', label: 'in' }] satisfies { value: Units; label: string }[]}
          onChange={u => setUnits(u)}
        />
      </PropRow>
      <PropRow label={own('grid')} testId="sketch-card-grid">
        <NumberField
          testId="sketch-grid-spacing"
          ariaLabel={own('gridSpacing')}
          quantity="length"
          value={gridSpacing}
          min={1}
          step={1}
          onChange={v => { if (v !== null) useCamStore.getState().setGridSpacing(v) }}
        />
      </PropRow>
    </Section>
  )
}

const SNAPS = [
  { flag: 'entity', key: 'entitySnaps' },
  { flag: 'grid', key: 'gridSnap' },
  { flag: 'inference', key: 'inference' },
] as const

function SnapSection() {
  const entity = useSketcherTool(s => s.snapEntity)
  const grid = useSketcherTool(s => s.snapGrid)
  const inference = useSketcherTool(s => s.snapInference)
  const on = [entity, grid, inference]
  const count = on.filter(Boolean).length
  return (
    <Section caption={own('snap')} summary={own('snapsOn', { n: String(count), of: String(SNAPS.length) })} defaultOpen testId="sketch-card-snap">
      <div className="ui2-sketch-card-snaps">
        {SNAPS.map((s, i) => (
          <Toggle key={s.flag} testId={`sketch-snap-${s.flag}`} ariaLabel={wb(s.key)} label={wb(s.key)} on={on[i]} onChange={() => sketcherTools.toggleSnapFlag(s.flag)} />
        ))}
      </div>
    </Section>
  )
}

function StatusSection() {
  const view = useSketchView()
  const prompt = usePrompt()
  const sketch = view?.sketch ?? null
  const profiles = useMemo(() => (sketch ? sketchProfiles(sketch) : []), [sketch])
  const status = view?.status ?? null
  const dof = status === null || status.solveFailed ? null : status.dof
  const closed = profiles.filter(p => p.closed).length
  const hint = isEmptySketch(sketch) ? own('emptyChip')
    : status === null ? wb('notSolved')
    : status.solveFailed ? wb('solveFailed2')
    : status.conflicting.length > 0 ? wb('overDefinedConflicting', { length: String(status.conflicting.length) })
    : status.dof === 0 ? wb('fullyDefined')
    : own('dofHint', { n: String(status.dof) })
  return (
    <Section caption={own('status')} defaultOpen testId="sketch-card-status">
      <PropRow label={own('dofLabel')} testId="sketch-card-dof">
        <span className="ui2-sketch-card-value" data-tone={dof === 0 ? 'ok' : 'warn'}>{dof === null ? '–' : String(dof)}</span>
      </PropRow>
      <PropRow label={own('profiles')} testId="sketch-card-profiles">
        <span className="ui2-sketch-card-value">{own('closedCount', { count: String(closed) })}</span>
      </PropRow>
      <p className="ui2-sketch-card-hint" data-testid="sketch-card-hint">{prompt.kind === 'armed' && dof !== 0 ? `${hint} ${prompt.prompt}` : hint}</p>
    </Section>
  )
}

/** One Finish (the owner 11-05): the sketch's Cancel and Finish live here, in the card's header,
 *  Finish the accent button; the ribbon has no Exit group. While a block is open they finish or
 *  cancel the block. Esc still cancels. */
export function SketchCardExit() {
  const view = useSketchView()
  const block = useCamStore(s => s.sketchBlockEditId !== null)
  useHostCommandsVersion()
  if (view === null) return null
  if (block) {
    const s = () => useCamStore.getState()
    return (
      <span className="ui2-model-sketch-exit">
        <Button kind="momentary" form="text" emphasis="ghost" testId="sketch-card-block-cancel" label={own('cancelBlock')} onPress={() => { if (s().sketchBlockEditId !== null) s().cancelSketchBlockEdit() }} />
        <Button kind="momentary" form="text" emphasis="primary" icon="check" testId="sketch-card-block-finish" label={own('finishBlock')} onPress={() => { if (s().sketchBlockEditId !== null) s().finishSketchBlockEdit() }} />
      </span>
    )
  }
  const cmds = hostCommands(view.host)
  if (cmds === undefined) return null
  return (
    <span className="ui2-model-sketch-exit">
      <Button kind="momentary" form="text" emphasis="ghost" testId="sketch-cancel" label={resolveMessage('sketch-and-model-workbench:SketchChrome.cancel' as MessageKey)} hint={own('cancelHint')} onPress={() => cmds.cancel()} />
      <Button kind="momentary" form="text" emphasis="primary" icon="check" testId="sketch-finish" label={resolveMessage('sketch-and-model-workbench:SketchChrome.finish' as MessageKey)} hint={own('finishHint')} onPress={() => cmds.finish()} />
    </span>
  )
}

export function SketchToolCard() {
  const { onClose, closeLabel, ...head } = useSketchCardHead()
  const body = <SketchCardBody />
  const exit = <SketchCardExit />
  // the card draws its own frame (the registry's `frame: 'own'`): the armed tool's name, close and footer
  return onClose && closeLabel !== undefined
    ? <Card {...head} testId="ui2-properties" headerTools={exit} onClose={onClose} closeLabel={closeLabel}>{body}</Card>
    : <Card {...head} testId="ui2-properties" headerTools={exit}>{body}</Card>
}

/** Why a selected constraint or projected piece is red in the Browser (a pierce with no crossing, a
 *  projected piece whose model source is gone). The Browser row shows a red dot only (Owner 11-18:
 *  no text under a row); selecting the row brings its sentence here. */
export function SelectionReasons({ sketch, selectedIds }: { sketch: Sketch | null; selectedIds: readonly string[] }) {
  const liveStatus = useCamStore(s => s.sketchSolveStatus)
  const reasons = useMemo(() => {
    if (!sketch) return []
    const model = buildBrowserModel(sketch, liveStatus ?? sketch.solveStatus ?? null)
    return [
      ...model.groups.flatMap(g => g.rows).filter(r => r.unresolved !== undefined && selectedIds.includes(r.id)).map(r => ({ id: r.id, text: r.unresolved! })),
      ...model.references.filter(r => r.status === 'unresolved' && selectedIds.includes(r.entityId)).map(r => ({ id: r.entityId, text: r.detail })),
    ]
  }, [sketch, liveStatus, selectedIds])
  return <>{reasons.map(r => <p key={r.id} className="ui2-sketch-reason" role="status" data-testid={`sketch-card-reason-${r.id}`}>{r.text}</p>)}</>
}

function SketchCardBody() {
  const tool = useSketcherTool(s => s.tool)
  const measureOpen = useSketcherTool(s => s.measureOpen)
  const sketch = useCamStore(s => s.activeSketch)
  const selectedIds = useCamStore(s => s.sketchSelectedIds)
  const units = useCamStore(s => s.appSettings.displayUnits)
  const editingText = useCamStore(s => s.sketchTextEditId != null)
  const images = useCamStore(s => s.project.referenceImages2d)
  const block: SketchBlockEntity | null = sketch && selectedIds.length === 1
    ? (() => { const e = sketch.entities.find(x => x.id === selectedIds[0]); return e?.kind === 'block' ? e : null })()
    : null
  return (
    <div className="ui2-sketch-card" data-testid="sketch-card">
      <InputSection tool={tool} editingText={editingText} />
      <SketchSection />
      <SnapSection />
      <StatusSection />
      {selectedIds.length > 0 && (
        <Section caption={own('selection')} defaultOpen testId="sketch-card-selection">
          <SelectionReasons sketch={sketch} selectedIds={selectedIds} />
          <BlockPropertiesRow
            block={block}
            onSetScale={v => { if (block) useCamStore.getState().setSketchBlockScale(block.id, v) }}
            onSetRotationDeg={v => { if (block) useCamStore.getState().setSketchBlockRotation(block.id, v) }}
          />
          <BezierJointRow sketch={sketch} selectedIds={selectedIds} />
          <ConicRhoRow sketch={sketch} selectedIds={selectedIds} />
        </Section>
      )}
      {measureOpen && (
        <Section caption={wb('measure')} defaultOpen testId="sketch-card-measure">
          <SketchMeasureReadout sketch={sketch} selectedIds={selectedIds} displayUnits={units} />
        </Section>
      )}
      {(images?.length ?? 0) > 0 && (
        <Section caption={own('image')} defaultOpen testId="sketch-card-image">
          <ReferenceImage2dEditor />
        </Section>
      )}
    </div>
  )
}

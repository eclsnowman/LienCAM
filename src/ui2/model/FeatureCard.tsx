// WO-3310: the card of a feature that is running (a new Fillet, an edited Extrude), as the approved
// M1 picture draws it. It replaces the Properties card until OK or Cancel and is a whole kit Card
// (spec 6.3): the tool's icon, title, the new/editing pill, the menu and close in the header; the
// tool's fields in sections in feature order (Input, Extent, Result, then options, spec 6.4); and
// Preview, Cancel and OK in the footer. The fields come from the runtime through the port; a field
// with no `setField` behind it is read-only, and a control with no action behind it is not drawn.
// The tool's prompt is the one prompt bar at the top centre of the view (PromptOverlay).
import { Glyph } from '../../components/kit/actions/Glyph'
import { useText } from '../../i18n'
import { Card, EmptyState, NumberField, PromptBar, PropRow, ReadOnlyValue, Section, Segmented, Select, Toggle, Button, type CardAction } from '../../components/kit'
import { resolveMessage } from '../../notices'
import { NO_VALUE } from '../../lib/units'
import { formatKitQuantity } from '../../components/kit/inputs/formatQuantity'
import { useModelActions, useModelSnapshot, type CardField, type CardSection, type ModelActions } from './modelPort'
import { IconButton } from './parts'
import { InspectCard } from './InspectCard'
import { useInspectState } from '../../components/model3d/runtime/inspectSlot'
import { MODE_SLOT_ID, useCardPanel } from '../../components/model3d/runtime/modeSlot'
import { useModelRuntimeState } from '../../components/model3d/runtime/modelRuntimeTools'
import { SketchSelectionCard, useLiveSketch } from './sketchSelectionCard'
import { newPart } from './newPart'
import { useEnterApplies } from './enterApplies'
import { useOpenPartId } from './openPart'
import { PartCard } from './PartCard'
import { DesignSelectionCard, useDesignSelection } from './selectionCards'

// the opschema renderer's own words for a field shown but not editable here
const NOT_EDITABLE = { ready: false, reason: 'ui2-opschema.wo3283:readOnly' } as const

function PickField({ field, act }: { field: Extract<CardField, { kind: 'reference' }>; act: ModelActions }) {
  const t = useText('ui2-model.wo3310')
  const state = field.active === true ? 'active' : field.value === null ? 'empty' : 'filled'
  const activate = act.activateField === undefined || state === 'active' ? undefined : () => act.activateField?.(field.id)
  return (
    <div
      className="ui2-model-pick"
      role={activate ? 'button' : 'group'}
      tabIndex={activate ? 0 : undefined}
      aria-label={field.label}
      data-testid={`model-field-${field.id}`}
      data-state={state}
      onClick={activate}
      onKeyDown={activate ? e => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); activate() } } : undefined}
    >
      {field.value === null
        ? <span className="ui2-model-pick-empty">{field.placeholder}</span>
        : (
          <>
            <Glyph id="cube" size={14} aria-hidden="true" />
            <span className="ui2-model-pick-name" data-tooltip={field.value}>{field.value}</span>
            {field.count !== undefined && <span className="ui2-model-pick-count">{field.count}</span>}
            {act.setField !== undefined && (
              <IconButton label={`${t('clearField')} ${field.label}`} testId={`model-field-clear-${field.id}`} onPress={() => act.setField?.(field.id, null)}>
                <span className="ui2-model-x" aria-hidden="true" />
              </IconButton>
            )}
          </>
        )}
    </div>
  )
}

function FieldValue({ field, act }: { field: CardField; act: ModelActions }) {
  const t = useText('ui2-model.wo3310')
  const set = act.setField
  const availability = set === undefined ? NOT_EDITABLE : undefined
  const testId = `model-field-${field.id}`
  switch (field.kind) {
    case 'reference':
      return <PickField field={field} act={act} />
    case 'choice':
      // Spec 6.5: two to four exclusive choices share one segmented field.
      if (set === undefined) return <ReadOnlyValue testId={testId} value={field.options.find(o => o.value === field.value)?.label ?? field.value} />
      if (field.options.length > 4) return <Select testId={testId} ariaLabel={field.label} availability={availability} value={field.value} options={field.options} onChange={v => set?.(field.id, v)} />
      return <Segmented testId={testId} ariaLabel={field.label} availability={availability} value={field.value} options={field.options} onChange={v => set?.(field.id, v)} />
    case 'select':
      if (set === undefined) return <ReadOnlyValue testId={testId} value={field.options.find(o => o.value === field.value)?.label ?? field.value} />
      return <Select testId={testId} ariaLabel={field.label} availability={availability} value={field.value} options={field.options} onChange={v => set?.(field.id, v)} />
    case 'number': {
      if (set === undefined) return <ReadOnlyValue testId={testId} value={field.value === null ? NO_VALUE : formatKitQuantity(field.quantity, field.value, { precision: field.precision, prefs: field.unitPrefs })} />
      // B-04: a drivable size also takes a parameter name or a formula
      const formula = field.drivable === true && set !== undefined && act.setFieldFormula !== undefined ? act.setFieldFormula : undefined
      return (
        <NumberField testId={testId} ariaLabel={field.label} availability={availability} value={field.value} quantity={field.quantity} precision={field.precision} unitPrefs={field.unitPrefs} onChange={v => set?.(field.id, v)}
          {...(formula === undefined ? {} : { formula: field.expression, onFormula: (text: string | null) => formula(field.id, text), formulaHint: t('formulaHint') })} />
      )
    }
    case 'toggle':
      return <Toggle testId={testId} ariaLabel={field.label} label={field.label} availability={availability} on={field.on} onChange={on => set?.(field.id, on)} />
  }
}

function CardSectionView({ section, act }: { section: CardSection; act: ModelActions }) {
  // a section of checkboxes sits two to a row, without a label column (spec 6.5)
  const toggles = section.fields.length > 0 && section.fields.every(f => f.kind === 'toggle')
  return (
    <Section testId={`model-card-section-${section.id}`} caption={section.caption} summary={section.summary} defaultOpen={section.open ?? true}>
      {toggles
        ? <div className="ui2-model-toggles">{section.fields.map(f => <FieldValue key={f.id} field={f} act={act} />)}</div>
        // a checkbox in a mixed section carries its own words: no row label above it (LATER-63)
        : section.fields.map(f => f.kind === 'toggle'
          ? <FieldValue key={f.id} field={f} act={act} />
          : <PropRow key={f.id} testId={`model-row-${f.id}`} label={f.label}><FieldValue field={f} act={act} /></PropRow>)}
    </Section>
  )
}

export function FeatureCard() {
  const t = useText('ui2-model.wo3310')
  // one Finish (the owner 11-05): every tool card's accent button is the part editor's Finish
  const finish = useText('sketch-and-model-workbench')('SketchChrome.finish')
  const d = useText('ui2-design.m3b6')
  const { running } = useModelSnapshot()
  const act = useModelActions()
  useEnterApplies(running, act)
  const inspect = useInspectState()
  const sketch = useLiveSketch()
  const runtimeMode = useModelRuntimeState().mode
  const cardPanel = useCardPanel()
  const openPart = useOpenPartId()
  const selection = useDesignSelection()
  // B-07: Form or Relief open: the runtime draws the mode's own palette (with its Cancel and
  // Finish) in this card, so the view keeps its size; the reference image's panel the same way
  const slotMode = runtimeMode ?? cardPanel
  // One Finish (11-05): a tool's own panel drawn in this card (inCardTool.tsx) wins over the
  // feature card, which steps aside for it (the panel shows what the card cannot)
  if ((running === null && slotMode !== null) || cardPanel === 'tool') {
    return <div className="ui2-model-card ui2-model-mode-slot" data-testid="model-mode-slot" data-mode={slotMode} id={MODE_SLOT_ID} />
  }
  // an Inspect tool's card stands where the idle Properties card stands; a running feature wins
  if (running === null && inspect.tool !== null) return <InspectCard tool={inspect.tool} />
  // a sketch open in the part editor: the card speaks for its selection
  if (running === null && sketch !== null) return <SketchSelectionCard sketch={sketch} />
  // option C (the owner 11-05): with no tool or sketch open, the open part's own card (PartCard)
  // P1-87/P1-90: a face, edge or body selected in Design is named here; nothing selected, the part
  if (running === null && openPart !== null) return selection !== null ? <DesignSelectionCard selection={selection} /> : <PartCard partId={openPart} />
  // WO-3384 (spec 7.2): nothing selected keeps the card's size: one line, then the one command, New part
  if (running === null) {
    return (
      <div className="ui2-model-card" data-testid="model-properties-idle-card">
        <Card title={t('properties')} testId="model-properties-idle">
          <EmptyState testId="model-properties-empty" line={t('emptyProperties')} command={{ label: d('newPart'), onPress: () => { newPart() } }} />
        </Card>
      </div>
    )
  }
  const action = (label: string, run: (() => void) | undefined, extra?: Partial<CardAction>): CardAction | undefined =>
    run === undefined ? undefined : { label, onPress: run, ...extra }
  const menu = running.menu !== undefined && running.menu.length > 0 && act.cardMenu !== undefined
    ? running.menu.map(m => (
      <Button key={m.id} kind="momentary" form="text" emphasis="ghost" testId={`model-card-menu-${m.id}`} label={m.label} onPress={() => act.cardMenu?.(m.id)} />
    ))
    : undefined
  return (
    <div className="ui2-model-card" data-testid="model-feature-card" data-feature={running.kind} data-mode={running.mode}>
      <Card
        title={resolveMessage(running.titleKey)}
        icon={running.icon}
        tag={{ tone: 'accent', label: running.mode === 'edit' ? t('cardTitleEditing') : t('cardTitleNew'), testId: 'model-card-pill' }}
        menu={menu}
        menuLabel={t('cardMenu')}
        onClose={act.cancel === undefined ? undefined : () => act.cancel?.()}
        closeLabel={t('closeCard')}
        // One Finish (the owner 11-05: "Finish on the tool card"; reviewer 1 on #562): the tool's Cancel
        // and Finish stay on this card while it asks for a pick too; the prompt bar over the view says
        // what to pick and shows Esc, with no second Cancel or Finish (W2d's one set, now on the card)
        footer={{
          ghost: action(t('preview'), act.preview),
          cancel: action(t('cancel'), act.cancel),
          primary: action(finish, act.apply, running.applyBlocked === undefined ? undefined : { availability: { ready: false, reason: running.applyBlocked } }),
        }}
      >
        {running.sections !== undefined && (
          <div className="ui2-model-card-sections" data-testid="model-card-sections">
            {running.sections.map(s => <CardSectionView key={s.id} section={s} act={act} />)}
          </div>
        )}
      </Card>
    </div>
  )
}

/** The one prompt bar of the running tool, at the top centre of the view (spec 9): the prompt and
 *  Esc. Its Cancel and Finish are on the tool's Properties card (one Finish, 11-05). Drawn only
 *  while the tool waits for something. */
export function PromptOverlay() {
  const { running } = useModelSnapshot()
  const act = useModelActions()
  if (running === null || running.prompt === undefined || running.prompt === '') return null
  return (
    <PromptBar
      testId="model-prompt-bar"
      prompt={running.prompt}
      step={running.step}
      onCancel={act.cancel}
      cancelOnCard
    />
  )
}

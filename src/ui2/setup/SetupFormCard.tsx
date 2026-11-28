// WO-3294: the Setup card, drawn as the M1 picture's "Work origin" card docked in Properties. The
// Setup host (./SetupDialog) runs `useSetupForm`, the same form logic the hosted Setup window runs: same
// stock binding, same origin picks in the viewport, same second-side plan, same save through
// `setup.add` / `setup.update`. This file draws the controls from the kit; every one writes to that one form.
import { useEffect, useRef, useState } from 'react'
import { Button, Card, NumberField, PropRow, Section, Segmented, Select, TextField, Toggle, WarnSign } from '../../components/kit'
import { describeOriginSource, useCamStore, type OriginSourceStatus } from '../../store'
import {
  FIXTURE_STACK_TYPES, FLIP_AXES, G_OFFSETS, SUPPORT_PLANE_MODES, fixtureStackItem, useSetupForm,
} from '../../components/modals/useSetupForm'
import { conflictingWorkOffsetClaim } from '../../lib/post/workOffsets'
import { readableInternalIds } from '../../lib/operatorLabels'
import { units } from '../../lib/units'
import type { FlipAxis } from '../../lib/cam/flipSetup'
import type { FixtureStackItemType, SetupSupportPlaneMode } from '../../lib/cam/types'
import type { HeightPlaneName } from '../../types'
import type { MessageKey } from '../../notices/types'
import { useText } from '../../i18n'
import { useSetupFormBus } from './setupBus'
import { openHelpTopic } from '../../help/helpOpen'
import { CornerPlate, OriginModes, OriginReadout } from './OriginPicker'
import { NewSetupStockChoice, existingStocksOf, initialStockChoice, nextFreeRegister, type StockChoice } from './NewSetupStockChoice'
import { discardCardStock } from './cardStock'
import './setup.css'

const AXES = ['x', 'y', 'z'] as const

const len = (v: number): string => units.formatLength(v, { withUnit: false, trim: true })

/** Why Save is off: the first of the kernel's save gates (setupAuthoringDecision) that fails, named. */
function saveBlockReason(f: ReturnType<typeof useSetupForm>['setupAuthoringFacts']): MessageKey {
  if (!f.heightsResolved) return 'ui2-setup.wo3294:reasonSetupHeights'
  if (f.fixtureStackError != null) return 'ui2-setup.wo3294:reasonSetupFixtureStack'
  if (f.mustPickStock && (f.originMode === 'corner' || f.originMode === 'bore')) return 'ui2-setup.wo3294:reasonSetupPickStock'
  if (f.originMode === 'bore' && !f.boreBound) return 'ui2-setup.wo3294:reasonSetupPickBore'
  if (f.secondSide === 'refused') return 'ui2-setup.wo3294:reasonSetupSecondSideRefused'
  return 'ui2-setup.wo3294:reasonSetupSecondSideCorner'
}


/** The Work origin card, docked in Properties while the Setup form is open (M1 picture 1-setup): the
 *  setup's name as the header pill (Rename in the ⋯ menu), then Position, Orientation, Stock,
 *  Workholding (the fixture stack), Heights and Display sections, with Cancel and OK in the footer. */
export function SetupFormCard() {
  const form = useSetupFormBus()
  const t = useText('ui2-setup.wo3294')
  const [renaming, setRenaming] = useState(false)
  // a stock the New setup card made and its setup did not keep (Cancel, Esc) goes again
  const open = form !== null && form.isOpen
  useEffect(() => { if (!open) discardCardStock() }, [open])
  if (form === null || !form.isOpen) return null
  const { words, canSave, handleSave, handleClose, project } = form
  const name = form.name.trim() === '' ? words('SetupModal.setup_1') : form.name
  return (
    <div className="ui2-setup-card" data-testid="setup-form-card">
      <Card
        title={t('cardWorkOrigin')} icon="work-origin" testId="setup-work-origin-card"
        status={{ label: name, tone: 'accent', testId: 'setup-pill' }}
        menuLabel={t('cardMenu')}
        menu={<button type="button" role="menuitem" className="ui2-rowmenu-item kit-menuitem" data-testid="setup-rename" onClick={() => setRenaming(true)}>{t('menuRename')}</button>}
        onClose={handleClose} closeLabel={words('SetupModal.cancel')}
        footer={{
          cancel: { label: words('SetupModal.cancel'), onPress: handleClose },
          primary: { label: t('buttonOk'), availability: canSave ? undefined : { ready: false, reason: saveBlockReason(form.setupAuthoringFacts) }, onPress: () => { void handleSave() } },
        }}
      >
        <div className="ui2-card-body ui2-setup-form" data-testid="setup-modal-basics">
          {renaming && (
            <PropRow label={words('SetupModal.name')}>
              <TextField testId="setup-name" ariaLabel={words('SetupModal.name')} value={form.name} placeholder={words('SetupModal.setup_1')} onChange={form.setName} />
            </PropRow>
          )}
          <PositionSection form={form} project={project} />
          <OrientationSection form={form} project={project} />
          <StockSection form={form} />
          <FixtureSection form={form} />
          <HeightsSection form={form} />
          <DisplaySection />
        </div>
      </Card>
    </div>
  )
}

/** Display: the view's own Show stock and Axes switches (the same flags the Show card drives). */
function DisplaySection() {
  const t = useText('ui2-setup.wo3294')
  const showStock = useCamStore(s => s.viewer.showStock)
  const showAxes = useCamStore(s => s.viewer.showAxes)
  const toggle = useCamStore(s => s.toggleViewerFlag)
  return (
    <Section caption={t('sectionDisplay')} defaultOpen>
      <div className="ui2-setup-display">
        <Toggle testId="setup-show-stock" ariaLabel={t('displayShowStock')} label={t('displayShowStock')} on={showStock} onChange={() => toggle('showStock')} />
        <Toggle testId="setup-show-axes" ariaLabel={t('displayAxes')} label={t('displayAxes')} on={showAxes} onChange={() => toggle('showAxes')} />
      </div>
    </Section>
  )
}

type Form = ReturnType<typeof useSetupForm>

function stockLabel(form: Form, st: { name: string; mode?: string }): string {
  return form.words('SetupModal.stockOption', { name: st.name, mode: st.mode === 'explicit' ? form.words('SetupModal.fixed') : form.words('SetupModal.auto') })
}

function PositionSection({ form, project }: { form: Form; project: Form['project'] }) {
  const { words, secondSideLocked, originMode, origin } = form
  const t = useText('ui2-setup.wo3294')
  const helpWords = useText('ui2-panels.m3b4')
  const w = useText('ui2-setup.m3b8')
  const held = secondSideLocked ? { ready: false as const, reason: 'ui2-setup.wo3294:reasonSecondSide' as const, lock: true } : undefined
  const offsetOptions = G_OFFSETS.map(n => {
    const inUse = form.usedOffsets.has(n)
    const owner = inUse ? conflictingWorkOffsetClaim(project, n, form.offsetStockId, form.editingSetupId_ ?? undefined) : undefined
    return {
      value: String(n),
      label: inUse
        ? words('SetupModal.g_in_use', { value1: n, value2: owner ? words('SetupModal.offsetOwner', { kind: words(`SetupModal.ownerKinds.${owner.kind}`), name: owner.name }) : '' })
        : `G${n}`,
    }
  })
  const sharedOwner = form.sharedOffsetOwner
  return (
    <Section caption={t('sectionPosition')} summary={`G${form.fixture}`} defaultOpen>
      <PropRow
        label={t('fieldOriginAt')} stacked
        help={{ text: helpWords('originHelp'), label: helpWords('helpFor', { field: t('fieldOriginAt') }), testId: 'setup-origin-help', onPress: () => openHelpTopic('setup-wcs') }}
      >
        <OriginModes form={form} held={held} />
      </PropRow>

      {originMode === 'corner' && (
        <>
          {/* first in Stock corner, as in the Edit Setup window: click the stock in the view */}
          {/* P11-14 (owner 11-25): a pick that failed, or no stock to pick, is a sign beside the pick */}
          <span className="kit-signed">
            <Button
              kind="momentary" form="small" icon="crosshair" label={words('SetupModal.pick_stock_and_origin_in_viewport')} testId="setup-pick-stock-corner"
              hint={w('hintPickInView')}
              availability={secondSideLocked ? { ready: false, reason: 'ui2-setup.wo3294:reasonSecondSide' } : form.selectableStocks.length === 0 ? { ready: false, reason: 'ui2-setup.wo3294:reasonNoStockToPick' } : undefined}
              onPress={form.handleStartStockCornerPick}
            />
            {form.stockPickError && <WarnSign tone="error" testId="setup-stock-pick-error" text={form.stockPickError} />}
            {!form.stockBounds && <WarnSign testId="setup-no-stock-bounds" text={words('SetupModal.no_stock_bounds_available_import_geometry_first')} />}
          </span>
          {form.stockBounds && (
            <>
              <Segmented
                testId="setup-corner-face" ariaLabel={words('SetupModal.top_z')} value={form.cornerFace} availability={held}
                options={[{ value: 'top', label: words('SetupModal.top_z') }, { value: 'bottom', label: words('SetupModal.bottom_z0') }]}
                onChange={v => form.handleFaceToggle(v)}
              />
              <CornerPlate form={form} held={held} />
            </>
          )}
        </>
      )}

      {originMode === 'snap' && (
        <>
          <Button kind="momentary" form="small" label={form.snapGeoId ? words('SetupModal.re_pick_vertex') : words('SetupModal.pick_vertex')} testId="setup-pick-vertex" onPress={form.handleStartVertexPick} />
          {form.snapGeoId && (
            <p className="ui2-hint" data-testid="setup-snap-picked">
              {originSourceText(form, describeOriginSource(project.geometry, form.snapGeoId, 'vertex', form.originSourceUnresolved))}
              {' '}{words('SetupModal.point_x')}{len(origin.x)}{words('SetupModal.y_2')}{len(origin.y)}{words('SetupModal.z_2')}{len(origin.z)}
            </p>
          )}
          {!form.snapGeoId && form.snapVertexPicked && (
            <p className="ui2-hint">{words('SetupModal.picked_no_tracking_x_y_z', { value1: len(origin.x), value2: len(origin.y), value3: len(origin.z) })}</p>
          )}
        </>
      )}

      {originMode === 'bore' && (
        <>
          <span className="kit-signed">
            <Button
              kind="momentary" form="small" testId="setup-circular-pick-button" availability={held}
              label={form.boreBinding ? words('SetupModal.re_pick_circle_cylinder') : words('SetupModal.pick_circle_cylinder')}
              onPress={form.handleStartBorePick}
            />
            {form.borePickError && <WarnSign tone="error" testId="setup-bore-pick-error" text={readableInternalIds(form.borePickError)} />}
            {form.boreBinding && form.mustPickStock && <WarnSign testId="setup-circular-must-pick-stock" text={words('SetupModal.this_feature_has_no_confirmed_stock_select')} />}
          </span>
          {form.boreBinding?.targetKind === 'cylinder' && form.boreBinding.topOrigin && form.boreBinding.bottomOrigin && (
            <Segmented
              testId="setup-bore-end-toggle" ariaLabel={words('SetupModal.top_2')} value={form.boreEnd} availability={held}
              options={[{ value: 'top', label: words('SetupModal.top_2') }, { value: 'bottom', label: words('SetupModal.bottom_2') }]}
              onChange={v => form.handleBoreEndChange(v)}
            />
          )}
          {form.boreBinding && (
            <p className="ui2-hint" data-testid="setup-bore-picked">
              {originSourceText(form, describeOriginSource(project.geometry, form.boreBinding.geoId, form.boreBinding.targetKind === 'circle' ? 'circle_center' : 'bore_center', form.originSourceUnresolved))}
              {' '}{words('SetupModal.dia')}{len(form.boreBinding.diameter)} {units.unitLabel('length')}
              {' '}{words('SetupModal.x0_y0_center_z0')}{form.boreBinding.targetKind === 'circle' ? words('SetupModal.circle_plane') : form.boreEnd === 'bottom' ? words('SetupModal.bottom_3') : words('SetupModal.top_3')}
            </p>
          )}
          {!form.boreBinding && !form.borePickError && <p className="ui2-hint" data-testid="setup-bore-not-picked" data-tooltip={words('SetupModal.pick_a_circular_edge_bore_cylinder_or')}>{words('SetupModal.pick_circle')}</p>}
        </>
      )}

      {originMode === 'manual' && AXES.map(axis => (
        <PropRow key={axis} label={axis.toUpperCase()}>
          <NumberField
            testId={`setup-origin-${axis}`} ariaLabel={`${words('SetupModal.origin')} ${axis.toUpperCase()}`} quantity="length"
            value={origin[axis]} onChange={v => { if (v !== null) form.applyOrigin({ ...origin, [axis]: v }) }}
          />
        </PropRow>
      ))}

      <OriginReadout form={form} />
          <PropRow label={t('fieldRegister')}>
        <Select
          testId="stock-work-offset-select" ariaLabel={words('SetupModal.setup_work_offset')} value={String(form.fixture)}
          options={offsetOptions} availability={held}
          onChange={v => form.setFixture(parseInt(v, 10) as typeof form.fixture)}
        />
      </PropRow>
      {form.usedOffsets.has(form.fixture) && !secondSideLocked && (
        <p className="ui2-hint" data-testid="setup-shared-work-offset-note">
          {words('SetupModal.shared_work_offset_note', { value1: form.fixture, value2: sharedOwner ? words('SetupModal.offsetOwner', { kind: words(`SetupModal.ownerKinds.${sharedOwner.kind}`), name: sharedOwner.name }) : '' })}
        </p>
      )}
    </Section>
  )
}

function StockSection({ form }: { form: Form }) {
  const { words, secondSideLocked, originMode } = form
  const t = useText('ui2-setup.wo3294')
  const held = secondSideLocked ? { ready: false as const, reason: 'ui2-setup.wo3294:reasonSecondSide' as const, lock: true } : undefined
  const choosing = !form.isEditMode && !secondSideLocked
  // nothing is chosen (or made) until the operator picks; a project with stocks starts on them
  // (with no stock of its own yet, the empty auto stock a new project starts with reads as Auto)
  const [choice, setChoice] = useState<StockChoice | ''>(() => initialStockChoice(form.project, form.selectedStockId))
  // Existing lists real stocks only (picture check 11-05): never an empty auto stock nothing cuts
  const existing = choosing ? existingStocksOf(form.project) : form.selectableStocks
  const pickFirst = choosing && choice === 'existing' && form.selectedStockId !== null && !existing.some(st => st.id === form.selectedStockId)
  const firstId = existing[0]?.id ?? null
  const select = form.handleStockSelect
  useEffect(() => { if (pickFirst) select(firstId) }, [pickFirst, firstId, select])
  // a new setup starts on the next free work offset, whatever stock it picks (the stock's own
  // offset is shared by every setup on it, so a second setup on Stock 1 would repeat G54)
  const free = choosing ? nextFreeRegister(form.project) : null
  const taken = choosing && form.project.setups.some(s => s.wcs.fixtureOffset === form.fixture)
  const setFixture = form.setFixture
  // (only when the stock changes: an offset the operator picks by hand, shared on purpose, stays)
  const offsetFor = useRef<string | null | undefined>(undefined)
  useEffect(() => {
    if (!choosing || offsetFor.current === form.selectedStockId) return
    offsetFor.current = form.selectedStockId
    if (taken && free !== null) setFixture(free)
  })
  if (!choosing && originMode !== 'corner' && originMode !== 'bore') return null
  const stockOptions = existing.map(st => ({ value: st.id, label: stockLabel(form, st) }))
  const current = form.selectableStocks.find(st => st.id === form.selectedStockId)
  return (
    <Section caption={t('sectionStock')} summary={current ? stockLabel(form, current) : undefined} defaultOpen testId="setup-new-stock">
      {choosing && <NewSetupStockChoice form={form} choice={choice} setChoice={setChoice} />}
      {originMode === 'corner' && (
        <>
          {form.hasStockPicker && (!choosing || choice === 'existing') && (
            <PropRow label={words('SetupModal.stock')}>
              <span className="kit-signed">
                <Select
                  testId="setup-stock-select" ariaLabel={words('SetupModal.stock')} value={form.selectedStockId ?? ''} availability={held}
                  options={[...(form.selectedStockId === null ? [{ value: '', label: words('SetupModal.select_a_stock') }] : []), ...stockOptions]}
                  onChange={v => form.handleStockSelect(v || null)}
                />
                {/* Owner 11-05: a stock corner with no stock says so, and points at the Stock choice;
                    P11-14: as a sign on that choice */}
                {form.mustPickStock && <WarnSign testId="setup-must-pick-stock" text={choosing ? t('stockCornerNeedsStock') : words('SetupModal.select_the_stock_this_setup_machines')} />}
              </span>
            </PropRow>
          )}
          {form.mustPickStock && !(form.hasStockPicker && (!choosing || choice === 'existing')) && (
            <WarnSign testId="setup-must-pick-stock" text={choosing ? t('stockCornerNeedsStock') : words('SetupModal.select_the_stock_this_setup_machines')} />
          )}
        </>
      )}
      {originMode === 'bore' && (
        <>
          {form.hasStockPicker && (
            <PropRow label={words('SetupModal.stock_containing_this_feature')}>
              <Select
                testId="setup-circular-stock-select" ariaLabel={words('SetupModal.stock_containing_this_feature')} value={form.selectedStockId ?? ''} availability={held}
                options={[...(form.selectedStockId === null ? [{ value: '', label: words('SetupModal.select_a_stock') }] : []), ...stockOptions]}
                onChange={v => form.handleCircularStockSelect(v || null)}
              />
            </PropRow>
          )}
        </>
      )}
    </Section>
  )
}

function originSourceText(form: Form, status: OriginSourceStatus): string {
  const { words } = form
  if (status.state === 'unresolved') return words('SetupModal.not_tracking_using_the_last_known_point', { value1: status.reason })
  return status.state === 'tracking'
    ? words('SetupModal.tracking', { value1: status.sourceName })
    : words('SetupModal.fixed_point_on_follows_its_placement_not', { value1: status.sourceName })
}

const HEIGHT_ROWS = [
  ['clearance', 'heightClearance', 1],
  ['retract', 'heightRetract', 0.5],
  ['feed', 'heightFeed', 0.5],
  ['top', 'heightTop', 0.5],
  ['bottom', 'heightBottom', 0.5],
] as const satisfies readonly (readonly [HeightPlaneName, string, number])[]

function HeightsSection({ form }: { form: Form }) {
  const { words } = form
  const t = useText('ui2-setup.wo3294')
  return (
    // folded, but it opens by itself when the heights have an error that holds OK back
    <Section key={form.projectedSetupHeights.error ? 'error' : 'ok'} caption={words('SetupModal.default_operation_heights')} defaultOpen={Boolean(form.projectedSetupHeights.error)}
      // P11-14: the heights' error is a sign on the section's caption line, its words on hover
      actions={form.projectedSetupHeights.error ? <WarnSign tone="error" testId="setup-default-heights-error" text={form.projectedSetupHeights.error} /> : undefined}>
      <div data-testid="setup-default-heights-section">
        {HEIGHT_ROWS.map(([plane, key, step]) => (
          <PropRow key={plane} label={t(key)}>
            <NumberField
              testId={`setup-height-${plane}`} ariaLabel={words('SetupModal.setup_default_height', { value1: plane })} quantity="length" step={step}
              value={form.setupHeightIntent[plane].offset} onChange={v => { if (v !== null) form.setSetupHeightOffset(plane, v) }}
            />
          </PropRow>
        ))}
      </div>
    </Section>
  )
}

function FixtureSection({ form }: { form: Form }) {
  const { words, fixtureStack, resolvedSupportPlane } = form
  const t = useText('ui2-setup.wo3294')
  const planeLine = resolvedSupportPlane.resolved
    ? `${words('SetupModal.grid')}${resolvedSupportPlane.name}${words('SetupModal.at_z')}${len(resolvedSupportPlane.z)} ${units.unitLabel('length')} | ${resolvedSupportPlane.wcsLabel}${words('SetupModal.z')}${resolvedSupportPlane.wcsOffsetZ >= 0 ? '+' : ''}${len(resolvedSupportPlane.wcsOffsetZ)}`
    : words('SetupModal.unresolved_grid_fallback')
  return (
    // folded, but it opens by itself when the stack has an error that holds OK back
    <Section key={form.fixtureStackError ? 'error' : 'ok'} caption={t('sectionWorkholding')} summary={t('fixtureSummary', { n: fixtureStack.length })} defaultOpen={Boolean(form.fixtureStackError)}>
      <PropRow label={words('SetupModal.grid_support_plane')}>
        <Select
          testId="setup-support-plane-mode" ariaLabel={words('SetupModal.grid_support_plane')} value={form.supportPlaneMode}
          options={SUPPORT_PLANE_MODES.map(o => ({ value: o.value, label: o.label }))}
          onChange={v => form.setSupportPlaneMode(v as SetupSupportPlaneMode)}
        />
      </PropRow>
      {form.supportPlaneMode === 'custom' && (
        <PropRow label={words('SetupModal.custom_support_plane_z')}>
          <NumberField testId="setup-custom-plane-z" ariaLabel={words('SetupModal.custom_support_plane_z')} quantity="length" step={0.5} value={form.customPlaneZ} onChange={v => { if (v !== null) form.setCustomPlaneZ(v) }} />
        </PropRow>
      )}
      <PropRow label={t('fieldPlaneOffset')}>
        <NumberField testId="setup-plane-offset" ariaLabel={words('SetupModal.support_plane_signed_offset')} quantity="length" step={0.5} value={form.supportPlaneOffset} onChange={v => { if (v !== null) form.setSupportPlaneOffset(v) }} />
      </PropRow>
      <span className="kit-signed">
        <p className="ui2-readout" data-testid="setup-support-plane-readout">{planeLine}</p>
        {form.fixtureStackError && <WarnSign tone="error" testId="setup-fixture-stack-error" text={form.fixtureStackError} />}
      </span>
      <div data-testid="setup-fixture-stack">
        {fixtureStack.map((item, index) => (
          <div key={item.id} className="ui2-fixture-row" data-testid="setup-fixture-stack-row">
            <TextField ariaLabel={words('SetupModal.fixture_layer_name', { value1: index + 1 })} value={item.name} onChange={v => form.updateFixtureStackItem(item.id, { name: v })} />
            <Select
              ariaLabel={words('SetupModal.fixture_layer_type', { value1: index + 1 })} value={item.type}
              options={FIXTURE_STACK_TYPES.map(o => ({ value: o.value, label: o.label }))}
              onChange={v => form.updateFixtureStackItem(item.id, { type: v as FixtureStackItemType })}
            />
            <NumberField
              ariaLabel={words('SetupModal.fixture_layer_height', { value1: index + 1 })} quantity="length" min={0} step={0.5}
              value={item.height} onChange={v => { if (v !== null) form.updateFixtureStackItem(item.id, { height: v }) }}
            />
            <Toggle ariaLabel={words('SetupModal.show_fixture_layer', { value1: index + 1 })} label={words('SetupModal.show')} on={item.visible} onChange={on => form.updateFixtureStackItem(item.id, { visible: on })} />
            <div className="ui2-card-actions">
              <Button kind="momentary" form="small" label={words('SetupModal.down')} onPress={() => form.moveFixtureStackItem(index, -1)} availability={index === 0 ? { ready: false, reason: 'ui2-setup.wo3294:reasonAtEdge' } : undefined} />
              <Button kind="momentary" form="small" label={words('SetupModal.up')} onPress={() => form.moveFixtureStackItem(index, 1)} availability={index === fixtureStack.length - 1 ? { ready: false, reason: 'ui2-setup.wo3294:reasonAtEdge' } : undefined} />
              <Button kind="momentary" form="small" emphasis="danger" label={words('SetupModal.remove')} onPress={() => form.setFixtureStack(current => current.filter(row => row.id !== item.id))} />
            </div>
          </div>
        ))}
      </div>
      <Button kind="momentary" form="small" label={words('SetupModal.add_fixture_layer')} testId="setup-add-fixture-layer" onPress={() => form.setFixtureStack(current => [...current, fixtureStackItem()])} />
    </Section>
  )
}


function OrientationSection({ form, project }: { form: Form; project: Form['project'] }) {
  const { words } = form
  const t = useText('ui2-setup.wo3294')
  const helpWords = useText('ui2-panels.m3b4')
  return (
    <Section caption={t('sectionOrientation')} summary={form.flipOfSetupId ? t('orientationFlipped') : undefined} defaultOpen>
      {AXES.map(axis => (
        <PropRow key={axis} label={t('machiningTurnAbout', { axis: axis.toUpperCase() })}
          help={axis !== 'x' ? undefined : { text: t('machiningOrientationHelp'),
            label: helpWords('helpFor', { field: t('sectionOrientation') }), testId: 'setup-machining-help',
            onPress: () => openHelpTopic('setup-wcs', 'machining-direction') }}>
          <NumberField testId={`setup-machining-${axis}`} ariaLabel={`${t('sectionOrientation')} ${axis.toUpperCase()}`}
            quantity="angle" value={form.machiningRotation[axis]}
            onChange={value => { if (value !== null) form.setMachiningRotation({ ...form.machiningRotation, [axis]: value }) }} />
        </PropRow>
      ))}
      {!form.isEditMode && project.setups.length > 0 && (
        <>
          <PropRow label={words('SetupModal.second_side_of')}>
            <span className="kit-signed">
              <Select
                testId="setup-second-side-of" ariaLabel={words('SetupModal.second_side_of')} value={form.flipOfSetupId ?? ''}
                options={[{ value: '', label: words('SetupModal.not_a_second_side') }, ...project.setups.map(s => ({ value: s.id, label: s.name }))]}
                onChange={v => form.applySecondSide(v || null, form.flipAxis)}
              />
              {form.secondSide?.ok === false && <WarnSign tone="error" testId="setup-second-side-refusal" text={form.secondSide.message} />}
            </span>
          </PropRow>
          {form.flipOfSetupId && (
            <PropRow label={words('SetupModal.turned_about')}>
              <Select
                testId="setup-second-side-axis" ariaLabel={words('SetupModal.turned_about')} value={form.flipAxis}
                options={FLIP_AXES.map(o => ({ value: o.value, label: o.label }))}
                onChange={v => form.applySecondSide(form.flipOfSetupId, v as FlipAxis)}
              />
            </PropRow>
          )}
        </>
      )}
    </Section>
  )
}

// WO-3294: the Nest card (Properties, while Nest mode is on). Every control writes to the form the
// Nest host runs, so Calculate, Keep nest and Exit do what the shipped Nest window's buttons do.
import { Button, NumberField, PropRow, Section, Select, Toggle, Tooltip, WarnSign } from '../../components/kit'
import { DEFAULT_PICK, nestRecordStatus, tx } from '../../components/modals/useNestForm'
import { isExactChoice, type SolverChoice } from '../../components/modals/nestPicker'
import { formatElapsedSeconds } from '../../lib/format'
import { units } from '../../lib/units'
import type { NestStyle } from '../../lib/cam/nesting/types'
import { useText } from '../../i18n'
import { useNestFormBus, type NestForm } from './nestBus'
import './setup.css'

const NEST_FILE_TYPES = '.stl,.obj,.svg,.dxf,.step,.stp'

export function NestCard() {
  const form = useNestFormBus()
  if (form === null || !form.isOpen) return null
  return (
    <div className="ui2-card-body" data-testid="nest-card">
      <PartsSection form={form} />
      <SheetSection form={form} />
      <StyleSection form={form} />
      <SpacingSection form={form} />
      <ResultSection form={form} />
      <Actions form={form} />
      <input
        ref={form.fileInputRef} type="file" accept={NEST_FILE_TYPES} hidden tabIndex={-1} aria-hidden="true"
        onChange={event => { void form.handleFilePicked(event) }}
      />
    </div>
  )
}

function PartsSection({ form }: { form: NestForm }) {
  const { displayGeos, pick, selectedPartIds } = form
  const t = useText('ui2-setup.wo3294')
  // Design parts D5: the Nest mode takes 3D parts too (each by its outline from above).
  const parts3d = form.parts3d
  const taller = form.tallerThanSheet ?? []
  return (
    <Section caption={tx('NestModal.Parts')} defaultOpen>
      {displayGeos.length === 0 ? (
        <p className="ui2-hint" data-tooltip={parts3d ? t('nestNoParts3d') : tx('NestModal.No_nestable_parts_Add_a_2D_part_DXF_SVG')}>{t('nestNoPartsShort')}</p>
      ) : displayGeos.length > 0 && (
        <>
          <Button
            kind="momentary" form="small" testId="nest-pick-parts-in-viewport"
            label={t('nestPickParts', { count: selectedPartIds.length })}
            onPress={() => { form.startPartPicking() }}
          />
          <div className="ui2-nest-part-head" aria-hidden="true"><span>{t('nestPart')}</span><span>{tx('NestModal.Qty')}</span><span>{t('nestLock')}</span></div>
          <div data-testid="nest-parts-list">
            {displayGeos.map(geo => {
              const p = pick[geo.id] ?? DEFAULT_PICK
              const label = t(geo.ownerNestId ? 'nestSeedName' : 'nestOriginalName', { name: geo.name })
              const off = p.included ? undefined : { ready: false as const, reason: 'ui2-setup.wo3294:reasonNestPartNotIncluded' as const }
              return (
                <div key={geo.id} className="ui2-nest-part" data-testid={`nest-part-row-${geo.id}`}>
                  {parts3d?.has(geo.id) ? (
                    <span className="ui2-nest-part-name">
                      <Toggle testId={`nest-part-check-${geo.id}`} ariaLabel={label} label={label} on={p.included} onChange={on => form.setRow(geo.id, { included: on })} />
                      <Tooltip text={t('nestPart3dTip')}>
                        <span className="ui2-nest-part-badge" data-testid={`nest-part-3d-${geo.id}`} tabIndex={0}>{t('nestPart3d')}</span>
                      </Tooltip>
                      {/* P11-15 (owner 11-25): a 3D part taller than the sheet is a sign on its row, words on hover */}
                      {taller.includes(geo.name) && <WarnSign testId={`nest-taller-than-sheet-${geo.id}`} text={t('nestTallerThanSheet', { names: geo.name })} />}
                    </span>
                  ) : (
                    <Toggle testId={`nest-part-check-${geo.id}`} ariaLabel={label} label={label} on={p.included} onChange={on => form.setRow(geo.id, { included: on })} />
                  )}
                  <NumberField
                    testId={`nest-part-qty-${geo.id}`} ariaLabel={`${tx('NestModal.Qty')} ${geo.name}`} quantity="count" min={1} step={1} value={p.quantity} availability={off}
                    onChange={v => { if (v !== null) form.setRow(geo.id, { quantity: Math.max(1, Math.round(v)) }) }}
                  />
                  <Tooltip text={t('nestLockHelp')}>
                    <Toggle ariaLabel={t('nestLockPart', { name: geo.name })} label="" on={p.locked} availability={off} onChange={locked => form.setRow(geo.id, { locked })} />
                  </Tooltip>
                </div>
              )
            })}
          </div>
        </>
      )}
      <Button kind="momentary" form="small" label={tx('NestModal.Add_part')} testId="nest-add-part" onPress={form.handleAddPart} />
    </Section>
  )
}

function SheetSection({ form }: { form: NestForm }) {
  const { solver, sheet, sheetIn, maxSheets, sheetsAuto } = form
  const t = useText('ui2-setup.wo3294')
  const solverOptions: { value: SolverChoice; label: string }[] = [
    { value: 'fixSheet-exact', label: t('nestFixedExact') },
    { value: 'fixSheet', label: t('nestFixedFill') },
    { value: 'fixQty-none', label: t('nestAutoSize') },
    { value: 'fixQty-width', label: t('nestAutoWidth') },
    { value: 'fixQty-height', label: t('nestAutoHeight') },
  ]
  return (
    <Section caption={t('nestStock')} defaultOpen>
      <PropRow label={t('nestSize')} stacked help={{ label: t('nestSize'), text: t('nestSizeHelp') }}>
        <Select testId="nest-solver" ariaLabel={t('nestSize')} value={solver} options={solverOptions} onChange={v => form.setSolver(v)} />
      </PropRow>
      {sheetIn.width && (
        <PropRow label={t('nestWidth')}>
          <NumberField testId="nest-sheet-width" ariaLabel={tx('NestModal.Sheet_width')} quantity="length" min={1} step={1} value={sheet.width} onChange={v => { if (v !== null) form.setSheet(s => ({ ...s, width: v })) }} />
        </PropRow>
      )}
      {sheetIn.height && (
        <PropRow label={t('nestLength')}>
          <NumberField testId="nest-sheet-height" ariaLabel={tx('NestModal.Sheet_height')} quantity="length" min={1} step={1} value={sheet.height} onChange={v => { if (v !== null) form.setSheet(s => ({ ...s, height: v })) }} />
        </PropRow>
      )}
      {solver === 'fixSheet-exact' && (
        <>
          <PropRow label={t('nestMaxPlates')}>
            <NumberField testId="nest-modal-max-sheets" ariaLabel={tx('NestModal.Max_sheets')} quantity="count" min={1} step={1} value={maxSheets} onChange={v => { if (v !== null) form.setMaxSheets(Math.max(1, Math.round(v))) }} />
          </PropRow>
          {maxSheets > 1 && (
            <>
              <Toggle testId="nest-modal-sheets-auto" ariaLabel={t('nestAutoPlates')} label={t('nestAutoPlates')} on={sheetsAuto} onChange={form.setSheetsAuto} />
              {!sheetsAuto && (
                <PropRow label={tx('NestModal.Max_sheets')}>
                  <NumberField testId="nest-modal-sheets-count" ariaLabel={tx('NestModal.Max_sheets')} quantity="count" min={1} step={1} value={form.sheetsCount} onChange={v => { if (v !== null) form.setSheetsCount(Math.max(1, Math.round(v))) }} />
                </PropRow>
              )}
            </>
          )}
        </>
      )}
      {form.autoStock && (
        <PropRow label={t('nestTopAllowance')} help={{ label: t('nestTopAllowance'), text: t('nestThicknessHelp') }}>
          <NumberField testId="nest-top-allowance" ariaLabel={t('nestTopAllowance')} quantity="length" min={0} step={0.5} value={form.topAllowance} onChange={v => { if (v !== null) form.setTopAllowance(v) }} />
        </PropRow>
      )}
      <PropRow label={t('nestThickness')} help={{ label: t('nestThickness'), text: t('nestThicknessHelp') }}>
        {form.autoStock && form.thicknessOverride === null ? (
          <span className="ui2-readout" data-testid="nest-derived-thickness">{units.format('length', form.thickness, { withUnit: true })}</span>
        ) : (
          <NumberField testId="nest-thickness" ariaLabel={t('nestThickness')} quantity="length" min={0.001} step={1} value={form.thickness} onChange={v => { if (v !== null && v > 0) form.setThickness(v) }} />
        )}
      </PropRow>
      {form.autoStock && (
        <Toggle testId="nest-thickness-override" ariaLabel={t('nestOverrideThickness')} label={t('nestOverrideThickness')} on={form.thicknessOverride !== null} onChange={on => form.setThicknessOverride(on ? form.autoThickness : null)} />
      )}
      <PropRow label={tx('NestModal.Cut_order')} help={{ label: tx('NestModal.Cut_order'), text: t('nestReuseHelp') }}>
        <Select
          testId="nest-modal-machining-order" ariaLabel={tx('NestModal.Cut_order')} value={form.machiningOrder}
          options={[{ value: 'by-operation', label: t('nestByOperation') }, { value: 'by-part', label: tx('NestModal.By_part') }]}
          onChange={v => form.setMachiningOrder(v)}
        />
      </PropRow>
      {solver === 'fixQty-none' && (
        <>
          <Toggle testId="nest-ratio-lock" ariaLabel={tx('NestModal.Constrain_to_sheet_ratio_W_H')} label={t('nestLockRatio')} on={form.ratioLocked} onChange={form.setRatioLocked} />
          {form.ratioLocked && (
            <PropRow label={t('nestRatio')}>
              <div className="ui2-pair">
                <NumberField ariaLabel={tx('NestModal.Sheet_ratio_W_H')} quantity="count" min={0.1} step={0.5} value={form.ratioW} onChange={v => form.setRatioW(v !== null && v > 0 ? v : 1)} />
                <NumberField ariaLabel={tx('NestModal.Sheet_ratio_W_H')} quantity="count" min={0.1} step={0.5} value={form.ratioH} onChange={v => form.setRatioH(v !== null && v > 0 ? v : 1)} />
              </div>
            </PropRow>
          )}
        </>
      )}
    </Section>
  )
}

function StyleSection({ form }: { form: NestForm }) {
  const t = useText('ui2-setup.wo3294')
  return (
    <Section caption={tx('NestModal.Style')} defaultOpen>
      <PropRow label={tx('NestModal.Rotation')}>
        <Select
          testId="nest-style" ariaLabel={tx('NestModal.Rotation')} value={form.style}
          options={[{ value: 'ninety', label: t('nestQuarterTurns') }, { value: 'arbitrary', label: tx('NestModal.Arbitrary_angle') }]}
          onChange={v => form.setStyle(v as NestStyle)}
        />
      </PropRow>
      {form.style === 'arbitrary' && (
        <PropRow label={t('nestAngles')}>
          <NumberField testId="nest-rotation-count" ariaLabel={tx('NestModal.Orientation_samples')} quantity="count" min={2} step={1} value={form.rotationCount} onChange={v => { if (v !== null) form.setRotationCount(Math.max(2, Math.round(v))) }} />
        </PropRow>
      )}
    </Section>
  )
}

function SpacingSection({ form }: { form: NestForm }) {
  const t = useText('ui2-setup.wo3294')
  const rows = [
    ['partGap', 'NestModal.Part_gap'], ['sheetMargin', 'NestModal.Sheet_margin'], ['windowGap', 'NestModal.Window_gap'],
  ] as const
  return (
    <Section caption={tx('NestModal.Spacing')} defaultOpen>
      {rows.map(([key, label]) => (
        <PropRow key={key} label={tx(label)} help={{ label: tx(label), text: t(key === 'partGap' ? 'nestGapHelp' : key === 'sheetMargin' ? 'nestMarginHelp' : 'nestWindowHelp') }}>
          <NumberField
            testId={`nest-spacing-${key}`} ariaLabel={tx(label)} quantity="length" min={0} step={0.5} value={form.spacing[key]}
            onChange={v => { if (v !== null) form.setSpacing(s => ({ ...s, [key]: v })) }}
          />
        </PropRow>
      ))}
    </Section>
  )
}

function ResultSection({ form }: { form: NestForm }) {
  const { status, isPacking, provisional, multiSheetActive, sheetChain, effectiveCap, nameById, lastCalcSolver } = form
  if (status === 'idle') return null
  const exact = lastCalcSolver ? isExactChoice(lastCalcSolver) : true
  const last = sheetChain.length > 0 ? sheetChain[sheetChain.length - 1] : undefined
  const neverPlaced = multiSheetActive && last !== undefined && nestRecordStatus(last) === 'ready' && last.unplaced.length > 0 && sheetChain.length >= effectiveCap
    ? last.unplaced.map(u => `${nameById.get(u.partId) ?? u.partId} x${u.count}`).join(', ')
    : null
  return (
    <Section caption={tx('NestModal.Result')} defaultOpen
      // P11-14 (owner 11-25): a failed nest, or parts no sheet can hold, is a sign on the caption line
      actions={status === 'error' || neverPlaced !== null ? (
        <>
          {status === 'error' && <WarnSign tone="error" testId="nest-modal-failed" text={tx('NestModal.Nesting_failed', { p1: provisional?.error ?? tx('NestModal.unknown_error') })} />}
          {neverPlaced !== null && <WarnSign testId="nest-modal-never-placed" text={tx('NestModal.Does_not_fit_on_any_sheet_max', { p1: effectiveCap, p2: neverPlaced })} />}
        </>
      ) : undefined}>
      {isPacking && (
        <p className="ui2-hint" data-testid="nest-result-packing">
          {tx('NestModal.Packing', { p1: formatElapsedSeconds(form.packElapsedMs) })} {tx('NestModal.Complex_parts_can_take_10_30s')}
        </p>
      )}
      {status === 'ready' && provisional && (!multiSheetActive || sheetChain.length <= 1) && (
        <Summary
          placed={provisional.placements.length} left={provisional.unplaced.reduce((a, u) => a + u.count, 0)} utilization={provisional.utilization}
          sources={provisional.sources} placements={provisional.placements} nameById={nameById} exact={exact}
        />
      )}
      {multiSheetActive && sheetChain.length > 1 && (
        <div data-testid="nest-modal-sheet-list">
          {sheetChain.map((rec, i) => (
            <PropRow key={rec.id} label={tx('NestModal.Sheet', { p1: i + 1 })}>
              <span className="ui2-readout" data-testid={`nest-modal-sheet-row-${i + 1}`}>
                {tx('NestModal.x_mm', { p1: rec.sheet.width, p2: rec.sheet.height })} {nestRecordStatus(rec) === 'computing' ? tx('NestModal.Packing_status') : tx('NestModal.Census_placed', { p1: rec.placements.length })}
              </span>
            </PropRow>
          ))}
        </div>
      )}
    </Section>
  )
}

function Summary(p: {
  placed: number; left: number; utilization: number; exact: boolean; nameById: Map<string, string>
  sources: readonly { geometryId: string; quantity: number }[]; placements: readonly { partId: string }[]
}) {
  const t = useText('ui2-setup.wo3294')
  const placedById = new Map<string, number>()
  for (const pl of p.placements) placedById.set(pl.partId, (placedById.get(pl.partId) ?? 0) + 1)
  const requested = p.sources.reduce((a, s) => a + s.quantity, 0)
  const shortfall = p.exact ? Math.max(0, requested - p.placed) : 0
  return (
    <div data-testid="nest-result">
      <span className="kit-signed">
        <p className="ui2-readout">
          {t('nestSummary', { placed: p.placed, left: p.left, percent: units.format('percent', p.utilization * 100, { precision: 1 }) })}
        </p>
        {shortfall > 0 && <WarnSign testId="nest-result-shortfall" text={tx('NestModal.Couldn_t_fit_all_parts_didn_t_fit_Increase', { p1: shortfall })} />}
      </span>
      {p.sources.map(src => (
        <PropRow key={src.geometryId} label={p.nameById.get(src.geometryId) ?? src.geometryId}>
          <span className="ui2-readout">{placedById.get(src.geometryId) ?? 0}{p.exact ? ` / ${src.quantity}` : ''}</span>
        </PropRow>
      ))}
    </div>
  )
}

function Actions({ form }: { form: NestForm }) {
  const t = useText('ui2-setup.wo3294')
  const { canCalculate, canAccept, isPacking, provisionalId } = form
  return (
    <div className="ui2-card-actions">
      <Button kind="momentary" form="small" label={tx('NestModal.Cancel_2')} testId="nest-cancel" onPress={form.handleDismiss} />
      <Button
        kind="momentary" form="small" emphasis={canAccept ? 'secondary' : 'primary'} testId="nest-calculate"
        label={provisionalId ? tx('NestModal.Re_calculate') : tx('NestModal.Calculate')}
        availability={!canCalculate ? { ready: false, reason: 'ui2-setup.wo3294:reasonNestNoParts' } : isPacking ? { ready: false, reason: 'ui2-setup.wo3294:reasonNestPacking' } : undefined}
        onPress={form.handleCalculate}
      />
      <Button
        kind="momentary" form="small" emphasis="primary" label={t('actKeepNest')} testId="nest-accept"
        availability={canAccept ? undefined : { ready: false, reason: 'ui2-setup.wo3294:reasonNestCalculateFirst' }}
        onPress={form.handleAccept}
      />
    </div>
  )
}


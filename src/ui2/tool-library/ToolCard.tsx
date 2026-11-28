import { formatKitQuantity } from '../../components/kit/inputs/formatQuantity'
// WO-3302: the Tool card: General, Cutter, Profile, Cutting data, Post and the material guide, as
// kit sections. It edits the view-model's draft; nothing here writes to the store.
import { Button, Card, PropRow, Section, Tooltip } from '../../components/kit'
import { useText } from '../../i18n'
import { normalizeToolCutHand } from '../../lib/tool/cutHand'
import { probeContactOf, probeInputOf } from '../../lib/tool/probeTool'
import { fieldRelevanceForType, toolTypeMeta, TOOL_TYPE_ORDER } from '../../lib/tool/toolMeta'
import { buildToolProfile } from '../../lib/tool/toolProfile'
import { surfaceSpeedFromDisplay, surfaceSpeedLabel, surfaceSpeedToDisplay } from '../../lib/ui/unitFormat'
import { units } from '../../lib/units'
import { useCamStore } from '../../store'
import { CUT_REASON, RUBBING_CHIP_THICKNESS_MM, programmedCutFor, type Estimate } from '../../store/slices/tools'
import type { ProbeContact, ProbeInput, ToolCoating, ToolCutHand, ToolMaterial, ToolType } from '../../types'
import { MenuItem, NumRow, SelectRow, TextRow } from './fields'
import { COOLANTS, TOOL_COATINGS, TOOL_MATERIALS, derivedCutting, feedForFeedPerTooth, plungeForPerRev, profileSteps, rpmForSurfaceSpeed } from './model'
import type { ToolLibraryVm } from './useToolLibrary'

const COATING_KEYS: Record<ToolCoating, 'none_uncoated' | 'tin_gold' | 'ticn_grey_gold' | 'tialn_violet' | 'dlc_black' | 'zrn_pale_gold'> = {
  none: 'none_uncoated', tin: 'tin_gold', ticn: 'ticn_grey_gold', tialn: 'tialn_violet', dlc: 'dlc_black', zrn: 'zrn_pale_gold',
}

/** The hobby material guide's rows (vc m/min, fz mm/tooth), conservative for 1 to 3 HP machines. */
const GUIDE = [
  { mat: 'softwood', note: 'any_carbide_o_flute_also_good', vc: '350–700', fz: '0.06–0.15' },
  { mat: 'hardwood', note: 'sharp_tools_watch_grain_direction', vc: '200–400', fz: '0.04–0.10' },
  { mat: 'mdf_plywood', note: 'vacuum_dust_abrasive_on_tools', vc: '300–600', fz: '0.06–0.15' },
  { mat: 'acrylic_pmma', note: 'o_flute_preferred_air_blast_avoid_heat', vc: '100–250', fz: '0.04–0.10' },
  { mat: 'hdpe_nylon', note: 'good_chip_clearing_avoid_sticky_chips', vc: '150–300', fz: '0.05–0.15' },
  { mat: 'abs_pom', note: 'watch_heat_buildup_use_sharp_tools', vc: '100–200', fz: '0.04–0.10' },
  { mat: 'foam_rigid', note: 'any_speed_vacuum_dust_collection_essential', vc: '500–1500', fz: '0.15–0.40' },
  { mat: 'aluminium_6061', note: 'air_mist_coolant_clear_chips_aggressively', vc: '50–150', fz: '0.010–0.025' },
  { mat: 'brass', note: '2_flute_carbide_no_coolant_ok', vc: '50–100', fz: '0.010–0.025' },
  { mat: 'mild_steel', note: 'very_rigid_setup_flood_coolant_if_possible', vc: '15–40', fz: '0.008–0.018' },
  { mat: 'carbon_fibre', note: 'diamond_coated_bits_vacuum_never_flood', vc: '100–200', fz: '0.020–0.050' },
] as const

export function ToolCard({ vm }: { vm: ToolLibraryVm }) {
  const own = useText('ui2-tool-library.wo3302')
  const w = useText('setup-stock-tools-machine-post')
  const displayUnits = useCamStore(s => s.appSettings.displayUnits)
  const draft = vm.draft
  if (!draft) {
    return (
      <Card testId="tl-tool-card" title={own('toolCard')}>
        <div className="tl-empty" data-testid="tl-empty">
          <p>{own('emptyTitle')}</p>
          <Button kind="momentary" testId="tl-empty-new" label={own('emptyNew')} emphasis="primary" onPress={vm.newTool} />
        </div>
      </Card>
    )
  }
  const feeds = draft.feedsAndSpeeds?.default
  const isProbe = draft.type === 'probe'
  const meta = toolTypeMeta(draft.type)
  const relevance = fieldRelevanceForType(draft.type)
  const { patch, patchFeeds } = vm
  const len = (v: number) => units.formatLength(v, { trim: true })
  const lbh = draft.lengthBelowHolder ?? Math.max(draft.fluteLength, draft.shoulderLength ?? 0)
  const derived = feeds ? derivedCutting(draft, feeds) : null
  const steps = profileSteps(draft)
  const fluteTop = buildToolProfile(draft).fluteTopZ
  const perSide = meta.angleInputStyle === 'perSide'
  const angleShown = draft.angleFromAxisDeg ?? (perSide ? 5 : 59)

  return (
    <Card
      testId="tl-tool-card"
      title={own('toolCard')}
      icon="show-tool"
      tag={draft.toolNumber !== undefined ? { tone: 'accent', label: w('ToolLibraryModal.t', { value1: draft.toolNumber }) } : undefined}
      menuLabel={own('toolActions')}
      menu={(
        <>
          <MenuItem id="new-tool" label={own('menuNewTool')} onPress={vm.newTool} />
          {vm.selectedId !== null && <MenuItem id="duplicate-tool" label={own('menuDuplicateTool')} onPress={vm.duplicateTool} />}
          {vm.selectedId !== null && <MenuItem id="delete-tool" label={own('menuDeleteTool')} onPress={vm.deleteTool} />}
          <MenuItem id="export-tool" label={own('menuExportTool')} onPress={vm.exportTool} />
        </>
      )}
    >
      <Section testId="tl-section-general" caption={w('ToolLibraryModal.general')}>
        <TextRow id="name" label={w('ToolLibraryModal.name')} value={draft.name} onChange={v => patch({ name: v })} />
        <SelectRow
          id="type" label={w('ToolLibraryModal.type')} value={draft.type}
          options={TOOL_TYPE_ORDER.map((t: ToolType) => ({ value: t, label: vm.typeLabel(t) }))}
          onChange={v => vm.patchType(v)}
          warning={draft.declaredTypeRaw === undefined ? undefined : own('typeUnknown', { type: draft.declaredTypeRaw })}
        />
        <SelectRow
          id="material" label={w('ToolLibraryModal.material')} value={draft.material}
          options={TOOL_MATERIALS.map((m: ToolMaterial) => ({ value: m, label: w(`ToolLibraryModal.${m}`) }))}
          onChange={v => patch({ material: v })}
        />
        <TextRow id="vendor" label={w('ToolLibraryModal.vendor')} value={draft.vendor ?? ''} placeholder={w('ToolLibraryModal.e_g_tool_vendor')} onChange={v => patch({ vendor: v })} />
        <Section testId="tl-section-general-more" caption={own('more')} defaultOpen={false}>
        <SelectRow
          id="coating" label={w('ToolLibraryModal.coating')} value={draft.coating ?? 'none'}
          options={TOOL_COATINGS.map(c => ({ value: c, label: w(`ToolLibraryModal.${COATING_KEYS[c]}`) }))}
          onChange={v => patch({ coating: v })}
        />
        <SelectRow
          id="holder" label={w('ToolLibraryModal.holder_2')} value={draft.holderId ?? ''}
          options={[{ value: '', label: w('ToolLibraryModal.none') }, ...vm.holders.map(h => ({ value: h.id, label: h.name }))]}
          onChange={v => patch({ holderId: v === '' ? undefined : v })}
        />
        <TextRow id="productId" label={w('ToolLibraryModal.product_id')} value={draft.productId ?? ''} placeholder={w('ToolLibraryModal.e_g_cm_102_2')} onChange={v => patch({ productId: v })} />
        <TextRow id="notes" label={w('ToolLibraryModal.notes')} value={draft.notes ?? ''} placeholder={w('ToolLibraryModal.tool_notes_material_recommendations_storage_location')} onChange={v => patch({ notes: v })} />
        </Section>
      </Section>

      <Section
        testId="tl-section-cutter" caption={w('ToolLibraryModal.cutter')}
        summary={own('cutterSummary', { diameter: len(draft.diameter), flutes: draft.numberOfFlutes, flute: len(draft.fluteLength), overall: len(draft.overallLength) })}
      >
        <NumRow diameter id="diameter" label={isProbe ? w('ToolLibraryModal.ball_tip_diameter') : w('ToolLibraryModal.diameter')} value={draft.diameter} quantity="length" min={0.1} step={0.5} onChange={v => v !== null && patch({ diameter: v })} />
        {!isProbe && (
          <NumRow id="flutes" label={w('ToolLibraryModal.flutes')} value={draft.numberOfFlutes} quantity="count" min={1} step={1} precision={0} onChange={v => v !== null && patch({ numberOfFlutes: Math.max(1, Math.round(v)) })} />
        )}
        <NumRow id="flute" label={isProbe ? w('ToolLibraryModal.stylus_length_from_tip') : own('fluteLength')} value={draft.fluteLength} quantity="length" min={0.1} step={0.5} onChange={v => v !== null && patch({ fluteLength: v })} />
        <NumRow id="overall" label={own('overall')} value={draft.overallLength} quantity="length" min={1} step={1} onChange={v => v !== null && patch({ overallLength: v })} />
        {draft.type === 'bull_nose' && (
          <NumRow id="corner" label={w('ToolLibraryModal.corner_radius')} value={draft.cornerRadius ?? 0} quantity="length" min={0} step={0.1} onChange={v => v !== null && patch({ cornerRadius: v })} />
        )}
        {meta.hasAngle && (
          <>
            <NumRow
              id="angle" quantity="angle" min={1} step={1}
              label={perSide ? w('ToolLibraryModal.taper_angle_per_side') : w('ToolLibraryModal.included_tip_angle')}
              value={perSide ? angleShown : angleShown * 2}
              onChange={v => v !== null && patch({ angleFromAxisDeg: perSide ? v : v / 2 })}
              help={perSide ? w('ToolLibraryModal.enter_the_per_side_angle_axis_to') : w('ToolLibraryModal.enter_the_included_angle_tip_to_tip')}
            />
          </>
        )}
        {isProbe && (
          <>
            <NumRow diameter id="neck" label={w('ToolLibraryModal.stem_diameter')} value={draft.neckDiameter ?? null} quantity="length" min={0} step={0.1} optional onChange={v => patch({ neckDiameter: v ?? undefined })} />
            <SelectRow
              id="probe-input" label={w('ToolLibraryModal.probe_input')} value={String(probeInputOf(draft))}
              options={[{ value: '1', label: w('ToolLibraryModal.probe_1') }, { value: '2', label: w('ToolLibraryModal.probe_2') }]}
              onChange={v => patch({ probeInput: Number(v) as ProbeInput })}
            />
            <SelectRow
              id="probe-contact" label={w('ToolLibraryModal.contact')} value={probeContactOf(draft)}
              options={[{ value: 'normally_open', label: w('ToolLibraryModal.open_no') }, { value: 'normally_closed', label: w('ToolLibraryModal.closed_nc') }]}
              onChange={(v: ProbeContact) => patch({ probeContact: v })}
            />
            <NumRow id="probe-x" precision={displayUnits === 'inch' ? 5 : 3} label={w('ToolLibraryModal.calibrated_radius_x')} value={draft.probeEffectiveRadiusX ?? null} quantity="length" min={0} step={0.01} optional onChange={v => patch({ probeEffectiveRadiusX: v ?? undefined })} help={w('ToolLibraryModal.blank_calibrated_radius_the_ball_radius_is')} />
            <NumRow id="probe-y" precision={displayUnits === 'inch' ? 5 : 3} label={w('ToolLibraryModal.calibrated_radius_y')} value={draft.probeEffectiveRadiusY ?? null} quantity="length" min={0} step={0.01} optional onChange={v => patch({ probeEffectiveRadiusY: v ?? undefined })} help={w('ToolLibraryModal.blank_calibrated_radius_the_ball_radius_is')} />
          </>
        )}
        {!isProbe && relevance.neckDiameter && (
          <>
            <NumRow diameter id="neck" label={w('ToolLibraryModal.neck_diameter')} value={draft.neckDiameter ?? 0} quantity="length" min={0} step={0.1} onChange={v => v !== null && patch({ neckDiameter: v })} />
          </>
        )}
        {relevance.neckTransitionAngle && (
          <NumRow id="neck-angle" label={w('ToolLibraryModal.neck_transition_angle_from_axis')} value={draft.neckTransitionAngleDeg ?? 30} quantity="angle" min={1} step={1} onChange={v => v !== null && patch({ neckTransitionAngleDeg: v })} />
        )}
        {draft.type === 'tap' && (
          <>
            <NumRow id="tap-pitch" label={own('tapPitch')} value={draft.threadPitch ?? null} quantity="length" min={0} step={0.05} optional onChange={v => patch({ threadPitch: v ?? undefined, threadTpi: undefined })} />
            <NumRow id="tap-tpi" label={own('tapTpi')} value={draft.threadTpi ?? null} quantity="count" min={0} step={0.5} precision={3} optional onChange={v => patch({ threadTpi: v ?? undefined })} />
          </>
        )}
        {relevance.threadPitch && (
          <>
            <NumRow id="teeth" label={w('ToolLibraryModal.thread_teeth_vertical')} value={draft.threadTeethCount ?? 1} quantity="count" min={1} step={1} precision={0} onChange={v => v !== null && patch({ threadTeethCount: Math.max(1, Math.round(v)) })} help={w('ToolLibraryModal.1_tooth_single_point_cutter_more_full')} />
            <NumRow id="form-angle" label={w('ToolLibraryModal.thread_form_angle_included')} value={draft.threadFormAngleDeg ?? 60} quantity="angle" min={10} step={1} onChange={v => v !== null && patch({ threadFormAngleDeg: v })} />
            <NumRow id="pitch" label={w('ToolLibraryModal.thread_pitch_blank_plain_cylinder')} value={draft.threadPitch ?? null} quantity="length" min={0} step={0.05} optional onChange={v => patch({ threadPitch: v ?? undefined })} help={w('ToolLibraryModal.1_tooth_single_point_cutter_more_full')} />
          </>
        )}
        <Section testId="tl-section-cutter-more" caption={own('more')} defaultOpen={false}>
        <NumRow diameter id="shank" label={w('ToolLibraryModal.shank_diameter')} value={draft.shankDiameter} quantity="length" min={0.1} step={0.5} onChange={v => v !== null && patch({ shankDiameter: v })} />
        <NumRow id="shoulder" label={w('ToolLibraryModal.shoulder_length_from_tip')} value={draft.shoulderLength ?? 0} quantity="length" min={0} step={0.5} onChange={v => v !== null && patch({ shoulderLength: v })} />
        <NumRow id="lbh" label={w('ToolLibraryModal.length_below_holder')} value={lbh} quantity="length" min={0} step={1} onChange={v => v !== null && patch({ lengthBelowHolder: v })} />
        </Section>
      </Section>

      <Section
        testId="tl-section-profile" caption={own('secProfile')}
        summary={own('stepsSummaryShank', { count: steps.length, shank: units.formatLength(draft.shankDiameter, { withUnit: false, trim: true }) })}
      >
        <div className="tl-steps" role="table" aria-label={own('secProfile')}>
          <div className="tl-step tl-step-head" role="row">
            <span role="columnheader">{own('stepFromTip')}</span>
            <span role="columnheader">{own('stepLower')}</span>
            <span role="columnheader">{own('stepUpper')}</span>
            <span role="columnheader">{own('stepLength')}</span>
          </div>
          {steps.map((s, i) => {
            const from = steps.slice(0, i).reduce((z, p) => z + p.length, 0)
            const name = Math.abs(s.upperDiameter - s.lowerDiameter) > 1e-6 && from >= fluteTop - 1e-6
              ? own('dimTaper')
              : from < fluteTop - 1e-6 ? own('stepFlutes') : own('stepShank')
            return (
              <div
                key={i} className="tl-step" role="row" data-testid={`tl-step-${i}`}
                data-lower={s.lowerDiameter} data-upper={s.upperDiameter} data-length={s.length}
              >
                <span role="cell" className="tl-step-name">{name}</span>
                <span role="cell" className="tl-step-v">{formatKitQuantity('length', s.lowerDiameter, { withUnit: false, diameter: true })}</span>
                <span role="cell" className="tl-step-v">{formatKitQuantity('length', s.upperDiameter, { withUnit: false, diameter: true })}</span>
                <span role="cell" className="tl-step-v">{units.formatLength(s.length, { withUnit: false, precision: 2 })}</span>
              </div>
            )
          })}
        </div>
      </Section>

      {feeds && derived && (
        <Section
          testId="tl-section-cutting" caption={own('secCutting')} defaultOpen={false}
          summary={own('cuttingSummary', { rpm: units.formatSpeed(feeds.rpm), feed: units.formatFeed(feeds.feedRate) })}
        >
          <NumRow id="rpm" label={w('ToolLibraryModal.spindle_speed_rpm')} value={feeds.rpm} quantity="speed" min={100} step={500} onChange={v => v !== null && patchFeeds({ rpm: v })} />
          <NumRow
            id="surface" label={w('ToolLibraryModal.surface_speed', { value1: surfaceSpeedLabel(displayUnits) })}
            value={surfaceSpeedToDisplay(derived.surfaceSpeed, displayUnits)} quantity="none" precision={displayUnits === 'inch' ? 0 : 1}
            onChange={v => { const rpm = v === null ? null : rpmForSurfaceSpeed(draft, surfaceSpeedFromDisplay(v, displayUnits)); if (rpm !== null) patchFeeds({ rpm }) }}
          />
          <NumRow id="feed" label={w('ToolLibraryModal.cutting_feed')} value={feeds.feedRate} quantity="feed" min={0} step={100} onChange={v => v !== null && patchFeeds({ feedRate: v })} />
          <NumRow
            id="fpt" label={w('ToolLibraryModal.feed_per_tooth', { value1: units.unitLabel('length') })} value={derived.feedPerTooth} quantity="length" precision={displayUnits === 'inch' ? 5 : 4}
            onChange={v => { const feed = v === null ? null : feedForFeedPerTooth(draft, feeds, v); if (feed !== null) patchFeeds({ feedRate: feed }) }}
          />
          <NumRow id="leadin" label={w('ToolLibraryModal.lead_in_feed')} value={feeds.leadInFeedrate ?? feeds.feedRate} quantity="feed" min={0} step={50} onChange={v => v !== null && patchFeeds({ leadInFeedrate: v })} />
          <NumRow id="leadout" label={w('ToolLibraryModal.lead_out_feed')} value={feeds.leadOutFeedrate ?? feeds.feedRate} quantity="feed" min={0} step={50} onChange={v => v !== null && patchFeeds({ leadOutFeedrate: v })} />
          <NumRow id="traverse" label={w('ToolLibraryModal.fast_traverse_feed')} value={feeds.fastTraverseFeedrate ?? 3000} quantity="feed" min={0} step={50} onChange={v => v !== null && patchFeeds({ fastTraverseFeedrate: v })} />
          <NumRow id="finish" label={w('ToolLibraryModal.finish_feed')} value={feeds.finishFeedrate ?? feeds.feedRate} quantity="feed" min={0} step={50} onChange={v => v !== null && patchFeeds({ finishFeedrate: v })} />
          <NumRow id="ramp" label={w('ToolLibraryModal.ramp_feed')} value={feeds.rampFeedrate ?? feeds.feedRate * 0.5} quantity="feed" min={0} step={50} onChange={v => v !== null && patchFeeds({ rampFeedrate: v })} />
          <NumRow id="ramp-angle" label={w('ToolLibraryModal.ramp_angle')} value={feeds.rampAngle ?? 2} quantity="angle" min={0.5} step={0.5} onChange={v => v !== null && patchFeeds({ rampAngle: v })} />
          <NumRow id="plunge" label={w('ToolLibraryModal.plunge_feed', { value1: units.unitLabel('feed') })} value={feeds.plungeRate} quantity="feed" min={0} step={50} onChange={v => v !== null && patchFeeds({ plungeRate: v })} />
          <NumRow
            id="plunge-rev" label={w('ToolLibraryModal.plunge_per_rev', { value1: units.unitLabel('length') })} value={derived.plungePerRev} quantity="length" precision={displayUnits === 'inch' ? 5 : 4}
            onChange={v => { const plunge = v === null ? null : plungeForPerRev(feeds, v); if (plunge !== null) patchFeeds({ plungeRate: plunge }) }}
          />
          <SelectRow
            id="coolant" label={w('ToolLibraryModal.coolant')} value={feeds.coolant ?? 'none'}
            options={COOLANTS.map(c => ({ value: c, label: w(`ToolLibraryModal.${c}`) }))}
            onChange={v => patchFeeds({ coolant: v })}
          />
          {!isProbe && <ProgrammedCut vm={vm} />}
        </Section>
      )}

      <Section testId="tl-section-post" caption={w('ToolLibraryModal.post')} defaultOpen={false} summary={own('postSummary', { tool: draft.toolNumber ?? '–' })}>
        <NumRow id="toolNumber" label={w('ToolLibraryModal.tool_number')} value={draft.toolNumber ?? null} quantity="count" min={1} step={1} precision={0} optional onChange={v => patch({ toolNumber: v === null ? undefined : Math.round(v) })} help={w('ToolLibraryModal.tool_number_controls_the_t_word_cutting')} />
        <SelectRow
          id="cutHand" label={w('ToolLibraryModal.cutting_hand')} value={normalizeToolCutHand(draft.cutHand)}
          options={[{ value: 'right', label: w('ToolLibraryModal.right_hand_cutting_standard') }, { value: 'left', label: w('ToolLibraryModal.left_hand_cutting_reverse_spindle') }]}
          onChange={(v: ToolCutHand) => patch({ cutHand: v })}
          help={w('ToolLibraryModal.tool_number_controls_the_t_word_cutting')}
        />
      </Section>

      <Section testId="tl-section-guide" caption={own('secGuide')} summary={own('guideSummary')} defaultOpen={false}>
        <table className="tl-guide">
          <thead>
            <tr data-tooltip={w('ToolLibraryModal.vc_surface_speed_m_min_use_with')}>
              <th>{w('ToolLibraryModal.material')}</th>
              <th>{w('ToolLibraryModal.vc_m_min')}</th>
              <th>{w('ToolLibraryModal.fz_mm_tooth')}</th>
            </tr>
          </thead>
          <tbody>
            {GUIDE.map(r => (
              <tr key={r.mat}>
                <td>
                  <Tooltip text={w(`ToolLibraryModal.${r.note}`)}><span tabIndex={0}>{w(`ToolLibraryModal.${r.mat}`)}</span></Tooltip>
                </td>
                <td>{r.vc}</td>
                <td>{r.fz}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>
    </Card>
  )
}

/** The advisory programmed cut of the tool's own preset (WO-3227): what the programmed depth,
 *  stepover, speed and feed ask of a flat end mill cutting on its side. Read-only results. */
function ProgrammedCut({ vm }: { vm: ToolLibraryVm }) {
  const t = useText('tool-cut-calculator.wo3227')
  const draft = vm.draft
  const feeds = draft?.feedsAndSpeeds?.default
  if (!draft || !feeds) return null
  const load = programmedCutFor(draft, feeds)
  const why = (e: Estimate<number>): string | undefined => {
    if (e.status !== 'unavailable') return undefined
    switch (e.reason) {
      case CUT_REASON.shape: return t('notApplicableShape')
      case CUT_REASON.depthOverFlutes: return t('notApplicableDepth')
      case CUT_REASON.noSpindle: return t('needsSpindle')
      case CUT_REASON.noContact: return t('noContact')
      case CUT_REASON.stepoverOverDiameter: return t('stepoverOverDiameter')
      default: return t('needsNumbers')
    }
  }
  const chip = (v: number) => units.formatLength(v, { precision: 4 })
  const row = (label: string, e: Estimate<number>, show: (v: number) => string) => (
    <PropRow label={label} key={label}>
      <span className="tl-value" data-testid="programmed-cut-value">{e.status === 'unavailable' ? `— ${why(e)}` : show(e.value)}</span>
    </PropRow>
  )
  const whole = load.maxChipMm.status === 'unavailable' && (load.maxChipMm.reason === CUT_REASON.shape || load.maxChipMm.reason === CUT_REASON.depthOverFlutes)
  return (
    <div data-testid="tl-programmed-cut" className="tl-programmed">
      <p className="tl-subhead" data-tooltip={t('trust')}>{t('title')}</p>
      <NumRow id="depth" label={t('depthOfCut')} value={feeds.depthOfCut} quantity="length" min={0} step={0.5} onChange={v => v !== null && vm.patchFeeds({ depthOfCut: v })} />
      <NumRow id="stepover" label={t('stepover')} value={feeds.stepover} quantity="length" min={0} step={0.5} onChange={v => v !== null && vm.patchFeeds({ stepover: v })} />
      {whole ? <p className="tl-hint">{why(load.maxChipMm)}</p> : (
        <>
          {row(t('engagementAngle'), load.engagementAngleRad, v => `${Math.round(v * 180 / Math.PI)}${t('degrees')}`)}
          {row(t('maxChip'), load.maxChipMm, chip)}
          {row(t('meanChip'), load.meanChipMm, chip)}
          {row(t('removalRate'), load.removalRateCm3Min, cm3 => `${Number(cm3.toPrecision(3))} ${t('removalUnitMm')}`)}
          {load.rubbing && <p className="tl-hint">{t('rubbing', { value: chip(RUBBING_CHIP_THICKNESS_MM) })}</p>}
        </>
      )}
    </div>
  )
}

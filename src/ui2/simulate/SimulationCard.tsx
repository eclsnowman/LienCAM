// WO-3297 (UI M2 W2-4): the Simulation card, the Properties card of the Simulate workspace.
// M3 B12 (toolpath-simulate.png, callout 4): Now is the live readout the shipped panel showed in
// its bottom bar (the operation, the move "CUT @ 1200 mm/min", the tool's WCS X, Y, Z), each in a
// fixed-width cell of tabular figures so nothing shifts as digits change; then Results, the
// deviation check, the section and the feed estimate. Path display, stock removal and the display
// modes moved to the Show card (SimulationShow) and the ribbon. Engine and resolution notices keep
// their words and show as the pill at the top.
import { useText, textFor } from '../../i18n'
import { Pill, PropRow, Section, Select, NumberField, Slider, Toggle, Button } from '../../components/kit'
import { WarnSign } from '../../components/kit/inputs/WarnSign'
import type { Units } from '../../types'
import { SectionControls } from '../view/SectionControls'
import { useDeviationSnapshot, deviationActions } from '../../components/simulation/deviationController'
import { useToolpathFeedEstimate, displayCycleTimes } from '../../components/toolpath/ToolpathFeedEstimatePanel'
import { simActions, type SimMove, type SimSnapshot } from '../../components/simulation/simController'
import { useCamStore } from '../../store'
import { feedLabel, fmtDim, fmtFeed, unitLabel } from '../../lib/ui/unitFormat'
import { formatDurationHMS } from '../../lib/format'
import { useOpenSections, setSectionOpen } from './cardState'
import { formatClock, useSimulate } from './useSimulate'
import './simulate.css'


const feedText = textFor('cam-operations-new-operation')

function DeviationSection() {
  const t = useText('ui2-simulate-view.wo3297')
  const dev = useText('simulation-deviation')
  const shell = useText('app-shell-settings-menus')
  const d = useDeviationSnapshot()
  const act = deviationActions()
  // LATER-13: Deviation can be switched on while the simulation plays (the stock is coloured as it
  // is cut); the class amounts are the exact end check's and show only at the end.
  if (!d.armed) return <p className="ui2-sim-hint" data-testid="sim-deviation-hint" data-tooltip={t('devNeedsEnd')}>{t('devNeedsEndShort')}</p>
  return (
    <div className="ui2-sim-section" data-testid="sim-deviation">
      <Toggle testId="sim-deviation-enable" ariaLabel={t('devEnable')} label={t('devEnable')} on={d.enabled} onChange={on => act?.setEnabled(on)} />
      {d.enabled && (
        <>
          <PropRow label={t('devCell')}>
            <Select ariaLabel={dev('cellSizeAria')} value={String(d.cellMm)} onChange={v => act?.setCell(Number(v))}
              options={[0.25, 0.5, 1, 2].map(v => ({ value: String(v), label: String(v) }))} />
          </PropRow>
          <PropRow label={t('devTolerance')}>
            <NumberField ariaLabel={dev('toleranceAria')} quantity="length" min={0} max={10} step={0.05} value={d.toleranceMm} onChange={v => v !== null && act?.setTolerance(v)} />
          </PropRow>
          <PropRow label={t('devScale')}>
            <Slider ariaLabel={dev('scaleAria')} min={0.1} max={10} step={0.1} value={d.scaleMm} onChange={v => act?.setScale(v)} />
          </PropRow>
          <PropRow label={t('devOpacity')}>
            <Slider ariaLabel={dev('opacityAria')} min={0} max={1} step={0.05} value={d.opacity} onChange={v => act?.setOpacity(v)} />
          </PropRow>
          <ul className="ui2-sim-legend" aria-label={dev('legendAria')}>
            {d.legend.map(row => (
              <li key={row.kind} data-testid={`sim-deviation-legend-${row.kind}`}>
                <span className="ui2-sim-swatch" ref={el => el?.style.setProperty('--ui2-swatch', row.color)} aria-hidden="true" />
                <span>{row.label}</span>
                {d.atEnd && row.amount !== '' && <span className="ui2-sim-amount">{row.amount}</span>}
              </li>
            ))}
          </ul>
          {d.status !== '' && <p role="status" data-testid="sim-deviation-status">{d.status}</p>}
          {d.progress !== null && (
            <div className="ui2-sim-progress">
              <progress max={1} value={d.progress} data-testid="sim-deviation-progress" />
              <Button kind="momentary" form="small" label={shell('ConfirmModal.cancel')} onPress={() => act?.cancel()} testId="sim-deviation-cancel" />
            </div>
          )}
          {d.summaryLines.map(line => <p key={line} className="ui2-sim-hint">{line}</p>)}
          {d.skippedText !== '' && <span className="ui2-sim-warn"><WarnSign text={d.skippedText} testId="sim-deviation-skipped" /></span>}
          {d.checkedLine !== '' && <p className="ui2-sim-hint" aria-live="polite" data-testid="sim-deviation-checked">{d.checkedLine}</p>}
          <Button kind="momentary" form="small" label={t('devAgain')} onPress={() => act?.compareAgain()} testId="sim-deviation-again" />
        </>
      )}
    </div>
  )
}

function FeedSection({ sim }: { sim: SimSnapshot }) {
  const t = useText('ui2-simulate-view.wo3297')
  useText('cam-operations-new-operation')
  const units = useCamStore(s => s.appSettings.displayUnits)
  // review (Simulate audit): with the setup picked, not one operation, the card said "Generate an
  // operation" over a generated, played job; it now reads the operation under the playhead
  const model = useToolpathFeedEstimate(operationSegmentAt(sim)?.id)
  if (!model) return <p className="ui2-sim-hint" data-testid="sim-feed-empty">{t(sim.idle ? 'noFeed' : 'noFeedPick')}</p>
  const times = displayCycleTimes(model.operation.estimatedCutTimeMs, model.estimate)
  const rows: [string, string, string][] = [
    [feedText('ToolpathFeedEstimatePanel.Operation'), model.operation.name, 'sim-feed-operation'],
    [feedText('ToolpathFeedEstimatePanel.Commanded_feed'), `${fmtFeed(model.rates.feedRate, units)} ${feedLabel(units)}`, 'sim-feed-commanded'],
  ]
  if (model.estimate?.estimatedFeed) {
    const r = model.estimate.estimatedFeed
    rows.push([feedText('ToolpathFeedEstimatePanel.Estimated_real_feed_min_typical'), `${fmtFeed(r.minMmMin, units)} / ${fmtFeed(r.typicalMmMin, units)} ${feedLabel(units)}`, 'sim-feed-real'])
  } else {
    rows.push([feedText('ToolpathFeedEstimatePanel.Estimated_real_feed'), model.error ?? feedText('ToolpathFeedEstimatePanel.Acceleration_not_set_in_the_machine_definition'), 'sim-feed-real'])
  }
  rows.push([feedText('ToolpathFeedEstimatePanel.Theoretical_cycle_time'), times.theoreticalMs != null ? formatDurationHMS(times.theoreticalMs) : '--', 'sim-feed-theoretical'])
  if (times.estimatedMs !== undefined) rows.push([feedText('ToolpathFeedEstimatePanel.Estimated_cycle_time'), formatDurationHMS(times.estimatedMs), 'sim-feed-estimated'])
  if (model.rpm && model.rpm > 0 && model.tool.numberOfFlutes > 0) {
    const commanded = model.rates.feedRate / (model.rpm * model.tool.numberOfFlutes)
    const real = model.estimate?.estimatedFeed ? model.estimate.estimatedFeed.typicalMmMin / (model.rpm * model.tool.numberOfFlutes) : null
    rows.push([feedText('ToolpathFeedEstimatePanel.Chipload_commanded_estimated'),
      feedText('ToolpathFeedEstimatePanel.tooth', { p1: fmtDim(commanded, units, 4), p2: real != null ? ` / ${fmtDim(real, units, 4)}` : ' / --', p3: unitLabel(units) }), 'sim-feed-chipload'])
  }
  return (
    <div className="ui2-sim-section" data-testid="sim-feed">
      {rows.map(([label, value, id]) => (
        // the estimate's method is the real-feed row's (?) tooltip, not a paragraph under the rows (owner 11-18)
        <PropRow key={id} label={label} help={id === 'sim-feed-real' && model.estimate ? { text: feedText('ToolpathFeedEstimatePanel.Acceleration_and_corner_limits_modelled_fitted_to_seven_measured'), label } : undefined}>
          <span className="ui2-sim-value" data-testid={id}>{value}</span>
        </PropRow>
      ))}
    </div>
  )
}

/** The move as the shipped badge writes it: the role in capitals, then the feed in display units. */
export function formatMove(move: SimMove | null, units: Units): string {
  if (move === null) return '\u2013'
  return `${move.role.replace(/_/g, ' ').toUpperCase()} @ ${fmtFeed(move.speedMmPerMin, units)} ${feedLabel(units)}`
}

/** One WCS axis in display units, three decimals, or a dash before the first frame. */
export function formatAxis(value: number | undefined, units: Units): string {
  return value === undefined || !Number.isFinite(value) ? '\u2013' : fmtDim(value, units, 3)
}

/** Results describe the scope actually loaded, and only say complete at the end. */
export function resultsSummary(sim: Pick<SimSnapshot, 'idle' | 'positionMs' | 'totalMs'>,
  t: (key: 'sumSoFar' | 'sumDoneOperation' | 'sumDoneSetup' | 'sumDoneJob') => string,
  scope: 'operation' | 'setup' | 'job' = 'setup'): string {
  if (sim.idle) return ''
  if (sim.totalMs <= 0 || sim.positionMs < sim.totalMs) return t('sumSoFar')
  return t(scope === 'operation' ? 'sumDoneOperation' : scope === 'job' ? 'sumDoneJob' : 'sumDoneSetup')
}

export function operationSegmentAt(sim: Pick<SimSnapshot, 'ops' | 'positionMs'>): SimSnapshot['ops'][number] | undefined {
  return sim.ops.find(o => sim.positionMs >= o.startMs && sim.positionMs < o.endMs) ?? (sim.ops.length > 0 && sim.positionMs >= sim.ops[sim.ops.length - 1].endMs ? sim.ops[sim.ops.length - 1] : undefined)
}

export function operationAt(sim: Pick<SimSnapshot, 'ops' | 'positionMs' | 'opName'>): string {
  return operationSegmentAt(sim)?.name ?? sim.opName ?? '\u2013'
}

function NowSection({ sim, units }: { sim: SimSnapshot; units: Units }) {
  const t = useText('ui2-simulate-view.wo3297')
  const axes = [['x', t('rowWcsX'), sim.work?.x], ['y', t('rowWcsY'), sim.work?.y], ['z', t('rowWcsZ'), sim.work?.z]] as const
  return (
    <>
      <PropRow label={t('rowOperation')}>
        <span className="ui2-sim-value ui2-sim-text" data-testid="sim-now-operation">{operationAt(sim)}</span>
      </PropRow>
      <PropRow label={t('rowMove')}>
        <span className="ui2-sim-value ui2-sim-fixed ui2-sim-fixed-move" data-testid="sim-now-move">{formatMove(sim.move, units)}</span>
      </PropRow>
      {axes.map(([axis, label, value]) => (
        <PropRow key={axis} label={label}>
          <span className="ui2-sim-value ui2-sim-fixed ui2-sim-fixed-num" data-testid={`sim-now-${axis}`}>{formatAxis(value, units)}</span>
        </PropRow>
      ))}
    </>
  )
}

/** Simulate audit: each workholding contact as a button that pauses and puts the playhead on it,
 *  with the console's sentence for what touches where. Read from the panel's own contact report. */
function ContactList({ sim }: { sim: SimSnapshot }) {
  const t = useText('ui2-simulate-view.wo3297')
  const list = sim.contact.list ?? []
  if (list.length === 0) return null
  const act = simActions()
  return (
    <ol className="ui2-sim-hits" data-testid="sim-contact-list" aria-label={t('rowContact')}>
      {list.map((hit, i) => (
        <li key={i} className="ui2-sim-hit">
          <Button kind="momentary" form="small" testId={`sim-contact-hit-${i}`} label={t('contactGo', { time: formatClock(hit.atMs), op: hit.opName })}
            onPress={() => { act?.pause(); act?.seek(hit.atMs) }} />
          <span className="ui2-sim-hint">{hit.text}</span>
        </li>
      ))}
    </ol>
  )
}

export function SimulationCard() {
  const t = useText('ui2-simulate-view.wo3297')
  const { sim } = useSimulate()
  const open = useOpenSections()
  // SimulationPanel plays the selected operation, otherwise the active setup (not every setup).
  const scope = useCamStore(s => s.project.activeOperationId === null ? 'setup' : 'operation')
  const units = useCamStore(s => s.appSettings.displayUnits)
  const sectionOn = useCamStore(s => s.viewer.sectionEnabled)
  const dev = useDeviationSnapshot()
  if (sim.frameError !== null) {
    return (
      <div className="ui2-sim-empty" role="alert" data-testid="sim-frame-error">
        <strong>{t('errorTitle')}</strong>
        <span>{sim.frameError}</span>
      </div>
    )
  }
  return (
    <div className="ui2-sim-card" data-testid="sim-card">
      {sim.notes.map(note => (
        <div key={note.kind} className="ui2-sim-pill" data-testid="sim-note">
          <Pill tone="warn" label={note.kind === 'engine' ? t('cardEngine') : t('cardResolution')} />
          <span>{note.text}</span>
        </div>
      ))}
      {sim.idle && (
        <div className="ui2-sim-empty" data-testid="sim-empty">
          <strong>{sim.opName ? t('emptyTitleOp', { op: sim.opName }) : t('emptyTitle')}</strong>
          <span>{t('emptyBody')}</span>
        </div>
      )}
      <Section caption={t('secNow')} open={open.now} onToggle={o => setSectionOpen('now', o)} testId="sim-section-now">
        <NowSection sim={sim} units={units} />
      </Section>
      <Section caption={t('secResults')} summary={resultsSummary(sim, t, scope)} open={open.results} onToggle={o => setSectionOpen('results', o)} testId="sim-section-results">
        <PropRow label={t('rowElapsed')}>
          <span className="ui2-sim-value ui2-sim-fixed" data-testid="sim-elapsed">{formatClock(sim.positionMs)} / {formatClock(sim.totalMs)}</span>
        </PropRow>
        <PropRow label={t('rowContact')}>
          <span className="ui2-sim-value" data-testid="sim-contact" data-hits={sim.contact.hits}
            data-tone={!sim.contact.checked ? 'neutral' : sim.contact.hits > 0 ? 'warn' : 'ok'}>
            {!sim.contact.checked ? t('contactNotChecked') : sim.contact.hits > 0 ? t('contactHits', { count: sim.contact.hits }) : t('contactNone')}
          </span>
        </PropRow>
        <ContactList sim={sim} />
        <PropRow label={t('rowMinRemaining')}>
          <span className="ui2-sim-value ui2-sim-fixed" data-testid="sim-min-remaining">
            {dev.minRemainingMm === null ? '\u2013' : `${fmtDim(dev.minRemainingMm, units, 3)} ${unitLabel(units)}`}
          </span>
        </PropRow>
      </Section>
      <Section caption={t('secDeviation')} summary={dev.enabled ? t('sumOn') : t('sumOff')} open={open.deviation} onToggle={o => setSectionOpen('deviation', o)} testId="sim-section-deviation">
        <DeviationSection />
      </Section>
      <Section caption={t('secSection')} summary={sectionOn ? t('sumOn') : t('sumOff')} open={open.section} onToggle={o => setSectionOpen('section', o)} testId="sim-section-section">
        <SectionControls />
      </Section>
      <Section caption={t('secFeed')} open={open.feed} onToggle={o => setSectionOpen('feed', o)} testId="sim-section-feed">
        <FeedSection sim={sim} />
      </Section>
    </div>
  )
}

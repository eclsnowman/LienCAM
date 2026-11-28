import { machineControllerDefinition } from '../../types'
import { useLiveControlGates } from './useLiveControlGates'
import { catalogChildren } from './definition/catalogText'
import { TabHeading } from '../../ui2/control/TabHeading'
import { textFor, useText } from '../../i18n'
const controlText = textFor('control-screens-not-probing')

// OffsetsPanel - work coordinate systems (MACHINE-CONTROL plan, stage 8).
// CANONICAL-LOCATION rule (Operator 2026-07-31): this panel is about WHICH
// system is active and WHAT is stored - selection + tables only. Zeroing
// lives with the DRO (Position panel); homing lives with motion (Jog panel).

import { ChevronDown, ChevronRight } from './controlIcons'
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import {
  controlMachine,
  useCamStore,
  type WorkOffsetSyncState,
} from '../../store'
import { useMachineControl } from '../../store/machineControlStore'
import { useUiPrefs } from '../../store/uiPrefs'
import {
  machineWorkOffsetWriteInFlight,
  selectWorkOffset,
  setWorkOffsetValue,
  setWorkRotation,
  subscribeMachineWorkOffsetWrite,
  subscribeToolChangeHold,
  subscribeWorkRotations,
  loadedProgramText,
  toolChangeHoldActive,
  workRotations,
  WORK_OFFSET_WRITE_BUSY,
  type WcsId,
} from '../../lib/machine/machineSession'
import { useDisplayUnits } from './useDisplayUnits'
import { fmtMachineLength, parseDimToMm, unitLabel, type Units } from '../../lib/ui/unitFormat'
import { shownWorkOffsets, workOffsetsInText } from './programWorkOffsets'
import { NumCell } from './NumCell'
import { programMismatch, programStart, wcsMismatchSentence } from '../../ui2/control/programMismatch'
import { enabledControlAxes, isRotaryAxis, type ControlAxis } from '../../lib/machine/controller'
import { AXIS_NAMES } from '../../types'
import './offsetsRotation.css'

export const WCS_LIST: readonly WcsId[] = ['G54', 'G55', 'G56', 'G57', 'G58', 'G59']
export const WORK_OFFSET_AXES = ['X', 'Y', 'Z'] as const

/** Physical work-offset actions share this gate. Editing an offline record is
 * not a physical action: it stays available so it can be pushed later. */
export function canActOnWorkOffsets(
  connected: boolean,
  machineState: string,
  jobPhase: string,
): boolean {
  const streaming = jobPhase === 'streaming' || jobPhase === 'paused'
  return connected && machineState === 'idle' && !streaming
}

export function parseWorkOffsetValue(
  text: string,
  units: Units,
  axis: ControlAxis = 'X',
): number | null {
  const value = isRotaryAxis(axis)
    ? Number(text.trim().replace(/\s*(deg|degree|degrees)\s*$/i, ''))
    : parseDimToMm(text, units)
  return Number.isFinite(value) ? value : null
}

function formatWorkOffsetValue(value: number, units: Units, axis: ControlAxis): string {
  return isRotaryAxis(axis) ? value.toFixed(3) : fmtMachineLength(value, units)
}

/** Reuse the WO-947 provenance markers rather than inventing a second visual
 * language for whether a durable value has reached the machine. WO-1182: the
 * marker attribute is the ONLY trace of sync state the operator sees - no
 * sentence, no second number, no legend (Operator: "they want to put in their
 * offsets and have them obeyed. we don't need to tell them how the sausage is
 * made"). */
export function workOffsetMarkerAttributes(state: WorkOffsetSyncState | undefined) {
  return {
    'data-wired': state === 'sent' || state === 'restored' ? '' : undefined,
    'data-not-sent': state === 'not-sent' || state === 'adopted-from-profile' ? '' : undefined,
    'data-not-applied': state === 'bridge-differs' || state === 'unknown' ? '' : undefined,
  }
}

/**
 * One editable offset register cell: type a value (in display units) and it
 * writes the controller's WCS register through its typed intent when present,
 * or the acknowledged text compatibility route, then re-reads.
 * Uncontrolled with a value-derived key so the shared durable record and
 * controller refreshes replace an idle field.
 */
function OffsetCell({
  wcs,
  axis,
  valueMm,
  units,
  controllerCanTakeWrite,
  machineId,
  writeBusy,
  allowEmptyInput,
  storedState,
  compactZeros = false,
}: {
  wcs: WcsId
  axis: ControlAxis
  valueMm: number | undefined
  units: Units
  /** The controller may receive the existing typed write now. When it may
   * not, a valid edit updates the durable record for a later Push instead. */
  controllerCanTakeWrite: () => boolean
  machineId: string
  storedState: WorkOffsetSyncState | undefined
  /** WO-1042: an offset write on this machine is awaiting its receipt. Only one
   * may be in flight, so every offset control is disabled until it lands. */
  writeBusy: boolean
  /** Disconnected has no controller readback, but it must still offer a first
   * durable entry. Connected missing registers keep their established dash. */
  allowEmptyInput: boolean
  compactZeros?: boolean
}) {
  // A disconnected controller intentionally has no readback. Its blank durable
  // record is still editable; a connected controller's absent register stays
  // rendered as its established dash.
  const shown = valueMm === undefined
    ? (allowEmptyInput ? '' : null)
    : compactZeros && valueMm === 0 ? '0' : formatWorkOffsetValue(valueMm, units, axis)
  const cell = shown === null
    ? <span>-</span>
    : (
      <NumCell
        key={valueMm}
        className={`control-offset-input${compactZeros && valueMm === 0 ? ' ui2-offset-zero' : ''}`}
        shown={shown}
        editable={!writeBusy}
        testId={`control-offset-${wcs.toLowerCase()}-${axis.toLowerCase()}`}
        onCommit={(text) => {
          const mm = parseWorkOffsetValue(text, units, axis)
          if (mm === null) return false
          if (mm === valueMm) return false
          if (controllerCanTakeWrite()) return setWorkOffsetValue(wcs, axis, mm, undefined, { typed: true })
          const key = axis.toLowerCase() as Lowercase<ControlAxis>
          useCamStore.getState().setMachineWorkOffset(machineId, wcs, { [key]: mm }, 'not-sent')
        }}
      />
    )
  // The hint hangs off a WRAPPER rather than off the input: a disabled control
  // does not reliably fire the hover a tooltip needs (WO-929), and the wrapper
  // is a grid item standing exactly where the input stood, so the row keeps its
  // shape. It is rendered ONLY while a write awaits its receipt, and it clears
  // on that receipt. WO-1547: every controller has a route for these writes.
  const hint = writeBusy ? WORK_OFFSET_WRITE_BUSY : null
  const liveCell = hint
    ? <span aria-disabled={writeBusy || undefined} data-tooltip={hint}>{cell}</span>
    : cell
  if (storedState === undefined) return liveCell
  // One number per axis. The sync state survives only as the marker attribute.
  return (
    <span data-offset-value-pair="" {...workOffsetMarkerAttributes(storedState)}>
      {liveCell}
    </span>
  )
}

/** WO-2202: a work rotation as both offsets tables show it - degrees, three
 * places, like a rotary axis cell. */
export function formatWorkRotation(degrees: number): string {
  return degrees.toFixed(3)
}

/** WO-2202: typed degrees ("30", "-0.73", "12 deg"); blank is no change. */
export function parseWorkRotation(text: string): number | null {
  const trimmed = text.trim().replace(/\s*(deg|degree|degrees)\s*$/i, '')
  if (trimmed === '') return null
  const value = Number(trimmed)
  return Number.isFinite(value) ? value : null
}

/**
 * WO-2202 (Operator ruling 2026-09-29: "see and even edit this in the offsets panel and
 * offsets tab"): one work system's rotation, degrees CCW seen from +Z
 * (docs/design/WCS-ROTATION.md), in the same cell the X Y Z registers use.
 * The number is the controller's REPORT (machineSession.workRotations, 0 when
 * it reports none) - never the typed text: a commit goes to the controller
 * through setWorkRotation (0 clears) and the field goes straight back to the
 * report, which then shows whatever the controller says it now holds. A
 * controller that cannot rotate reports 0; typing into it gets the session's
 * console line saying so. Disconnected there is no report: a dash.
 */
export function WorkRotationCell({
  wcs,
  connected,
  className,
  wrapperClassName = 'offsets-rotation-value',
  testId,
  compactZeros = false,
}: {
  wcs: WcsId
  connected: boolean
  className?: string
  wrapperClassName?: string
  testId: string
  compactZeros?: boolean
}) {
  const rotations = useSyncExternalStore(subscribeWorkRotations, workRotations, workRotations)
  if (!connected) return <span className={wrapperClassName} data-testid={testId}>-</span>
  const degrees = rotations[wcs] ?? 0
  const formatted = formatWorkRotation(degrees)
  const shown = compactZeros && degrees === 0 ? '0' : formatted
  return (
    <span className={wrapperClassName} data-rotated={degrees !== 0 ? '' : undefined}>
      <NumCell
        className={compactZeros && degrees === 0 ? `${className ?? 'control-offset-input'} ui2-offset-zero` : className}
        shown={shown}
        testId={testId}
        onCommit={(text) => {
          const value = parseWorkRotation(text)
          if (value !== null && formatWorkRotation(value) !== formatted) void setWorkRotation(wcs, value)
          return false
        }}
      />
    </span>
  )
}

const ROTATION_HEAD_TOOLTIP = controlText('OffsetsPanel.text001')
  + controlText('OffsetsPanel.text002')

/** WO-3298: the New UI's header for this card (the Run layout): the Active / All choice as two
 *  latched buttons in the header (the same choice as today's chevron), and the layout's fold to
 *  one line, which keeps the active system's offsets readable in the header. */
export interface OffsetsPanelUi2 {
  readonly folded: boolean
  onFold(): void
  readonly words: { active: string; all: string; fold: string; open: string }
}

export function OffsetsPanel({ ui2 }: { ui2?: OffsetsPanelUi2 } = {}) {
  useText('control-screens-not-probing')
  const machine = useCamStore(controlMachine)
  const axes = enabledControlAxes(machineControllerDefinition(machine))
  const connected = useMachineControl((s) => s.connectionPhase) === 'connected'
  const activeWcs = useMachineControl((s) => s.activeWcs)
  const offsets = useMachineControl((s) => s.offsets)
  const probe = useMachineControl((s) => s.probe)
  const storedOffsets = useCamStore((s) => s.machineWorkOffsets[controlMachine(s).id])
  const machineId = useCamStore((s) => controlMachine(s).id)
  // WO-1042: the machine session owns this fact because the bridge call
  // outlives this panel. One offset write may be in flight per machine, so
  // while one is, every cell here is dead - the session refuses a second one.
  const writeBusy = useSyncExternalStore(
    subscribeMachineWorkOffsetWrite,
    () => machineWorkOffsetWriteInFlight(machineId),
    () => machineWorkOffsetWriteInFlight(machineId),
  )
  const units = useDisplayUnits()

  const collapsed = useUiPrefs((s) => s.machineOffsetsCollapsed)

  // WO-1330: at a tool-change hold every cell writes LIVE, so its commit reaches
  // `setWorkOffsetValue` and the session's one answer about which frame and axis
  // this hold sets (`workOffsetWriteRefusal`). This panel keeps no copy of that
  // rule; a refused commit puts the old value back and the console says why.
  const toolChangeHold = useSyncExternalStore(
    subscribeToolChangeHold,
    toolChangeHoldActive,
    () => false,
  )
  const liveGates = useLiveControlGates(() => {
    const state = useMachineControl.getState()
    const allowed = canActOnWorkOffsets(connected, state.machineState, state.job.phase)
    return { select: { allowed, disabled: !allowed, refusal: null } }
  })
  const controllerCanTakeWrite = () => {
    const state = useMachineControl.getState()
    return canActOnWorkOffsets(connected, state.machineState, state.job.phase)
      || (toolChangeHold && connected && state.machineState === 'idle')
  }
  const activeOffsetReported = connected && activeWcs !== null && offsets[activeWcs] !== undefined

  // Owner 11-18: by default (not "All 6") the rows are the work offsets the loaded program runs
  // in, plus the active one - with no program, the active one only (Operator 2026-07-31). A
  // system picked in the selector shows too, until another program loads. Every row stays
  // inline-editable; "All 6" shows the six.
  // Architect 11-18 (no prose under rows): the program's own starting work offset, when another
  // one is active, wears an amber mark on its button; the sentence is its tooltip, and Cycle
  // Start says it once in the console. The program still runs as written.
  const programText = useMachineControl((s) => s.programText)
  const stagedProgram = useMachineControl((s) => s.stagedProgram)
  const jobName = useMachineControl((s) => s.job.name)
  const programWcs = useMemo(() => {
    const text = programText ?? loadedProgramText()
    const used = text ? workOffsetsInText(text) : new Set<WcsId>()
    for (const setup of stagedProgram?.setups ?? []) used.add(setup.wcs)
    return used
  }, [programText, stagedProgram, jobName])
  const programStartWcs = useMemo(
    () => programStart(programText ?? loadedProgramText() ?? '').wcs,
    [programText, jobName],
  )
  const elsewhere = programStartWcs === null ? null : programMismatch({ wcs: programStartWcs }, activeWcs)?.wcs ?? null
  const elsewhereSaid = elsewhere === null ? null : wcsMismatchSentence(elsewhere.program, elsewhere.active)
  const markOf = (wcs: WcsId) => (elsewhere?.program === wcs
    ? { className: ' control-wcs-program-elsewhere', tooltip: elsewhereSaid! }
    : null)
  const [picked, setPicked] = useState<ReadonlySet<WcsId>>(() => new Set())
  useEffect(() => { setPicked(new Set()) }, [programWcs])
  const shownList: readonly WcsId[] = collapsed
    ? shownWorkOffsets(new Set([...programWcs, ...picked, ...(elsewhere ? [elsewhere.program] : [])]), activeWcs)
    : WCS_LIST
  const pickWcs = (wcs: WcsId) => {
    setPicked((prev) => prev.has(wcs) ? prev : new Set([...prev, wcs]))
    selectWorkOffset(wcs)
  }
  // WO-2202: the rotation column follows the axes; the 3-axis grid is in
  // offsetsRotation.css.
  const rowGrid = axes.length === 3
    ? undefined
    : { gridTemplateColumns: controlText('OffsetsPanel.text003', { value1: String(axes.length) }) }

  // WO-3298: the New UI's one-line readout of the active system (its tooltip is the same text)
  const foldedReadout = activeWcs
    ? [activeWcs, ...axes.map((axis) => {
        const v = connected ? offsets[activeWcs]?.[AXIS_NAMES.indexOf(axis)] : undefined
        return v === undefined ? '-' : fmtMachineLength(v, units)
      })].join(' ')
    : '-'

  return (
    <section className="panel control-panel">
      {ui2 ? (
        <div className="panel-header">
          <TabHeading tab="offsets">{controlText('OffsetsPanel.text004')}</TabHeading>
          {ui2.folded ? (
            <span className="control-version" data-testid="control-offsets-folded-values" data-tooltip={foldedReadout}>
              {foldedReadout}
            </span>
          ) : (
            <span className="ui2-offsets-show" role="group">
              <button
                type="button"
                className="ui2-offsets-show-btn"
                aria-pressed={collapsed}
                data-testid="control-offsets-show-active"
                onClick={() => useUiPrefs.setState({ machineOffsetsCollapsed: true })}
              >{ui2.words.active}</button>
              <button
                type="button"
                className="ui2-offsets-show-btn"
                aria-pressed={!collapsed}
                data-testid="control-offsets-show-all"
                onClick={() => useUiPrefs.setState({ machineOffsetsCollapsed: false })}
              >{ui2.words.all}</button>
            </span>
          )}
          <button
            className="panel-action-btn"
            data-testid="control-offsets-fold"
            aria-expanded={!ui2.folded}
            aria-label={ui2.folded ? ui2.words.open : ui2.words.fold}
            data-tooltip={ui2.folded ? ui2.words.open : ui2.words.fold}
            onClick={ui2.onFold}
          >
            {ui2.folded ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
          </button>
        </div>
      ) : (
        <div className="panel-header">
          <span className="panel-title">{controlText('OffsetsPanel.text004')}</span>
          {collapsed && !activeWcs && <span className="control-offsets-meta">-</span>}
          <button
            className="panel-action-btn"
            data-testid="control-offsets-toggle"
            onClick={() => useUiPrefs.setState({ machineOffsetsCollapsed: !collapsed })}
            data-tooltip={
              collapsed ? controlText('OffsetsPanel.text005') : controlText('OffsetsPanel.text006')
            }
            aria-label={collapsed ? controlText('OffsetsPanel.text007') : controlText('OffsetsPanel.text008')}
          >
            {collapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
          </button>
        </div>
      )}
      {!ui2?.folded && (
      <div className="panel-body control-offsets-body">
        {(!collapsed || ui2) && (
          // WO-1046: these stay LIVE on a controller with no text path.
          // `selectWorkOffset` goes through `selectWcs`, which is a CALL on
          // every backend (the bridge sends a `selectWcs` frame), so this
          // control has a route whatever the hello said about text.
          <div className="control-wcs-row">
            {WCS_LIST.map((wcs) => (
              <button
                key={wcs}
                className={`control-chip-btn control-wcs-chip ${activeOffsetReported && activeWcs === wcs ? 'control-chip-active' : ''}${markOf(wcs)?.className ?? ''}`}
                data-testid={`control-wcs-${wcs.toLowerCase()}`}
                ref={liveGates.bind('select')}
                data-tooltip={markOf(wcs)?.tooltip ?? controlText('OffsetsPanel.text009', { value1: String(wcs) })}
                onClick={() => pickWcs(wcs)}
              >
                {wcs}
              </button>
            ))}
          </div>
        )}
        <div className="control-offsets-table" data-testid="control-offsets-table">
          <div
            className="control-offsets-row control-offsets-head offsets-rotation-row"
            style={rowGrid}
          >
            {/* "Active" heads the column only while it holds the active row alone. */}
            <span>{collapsed && shownList.length <= 1 ? controlText('OffsetsPanel.text010') : ''}</span>
            {axes.map((axis) => (
              <span key={axis}>{axis}{isRotaryAxis(axis) ? ' (deg)' : ''}</span>
            ))}
            <span className="offsets-rotation-head" data-tooltip={ROTATION_HEAD_TOOLTIP}>{controlText('OffsetsPanel.text011')}</span>
          </div>
          {shownList.map((wcs) => {
            const v = offsets[wcs]
            const stored = storedOffsets?.[wcs]
            return (
              <div
                key={wcs}
                className={`control-offsets-row offsets-rotation-row ${activeOffsetReported && activeWcs === wcs ? 'control-offsets-active' : ''}`}
                style={rowGrid}
              >
                {ui2 ? <button
                  type="button"
                  className={`control-chip-btn control-wcs-chip control-offsets-label${markOf(wcs)?.className ?? ''}`}
                  data-testid={`control-wcs-row-${wcs.toLowerCase()}`}
                  data-wcs={wcs}
                  aria-pressed={activeOffsetReported && activeWcs === wcs}
                  ref={liveGates.bind('select')}
                  data-tooltip={markOf(wcs)?.tooltip ?? controlText('OffsetsPanel.text009', { value1: String(wcs) })}
                  onClick={() => selectWorkOffset(wcs)}
                  {...workOffsetMarkerAttributes(stored?.state === 'unknown' ? stored.state : undefined)}
                >{wcs}</button> : <span
                  className={`control-offsets-label${markOf(wcs)?.className ?? ''}`}
                  data-wcs={wcs}
                  {...(markOf(wcs) ? { 'data-tooltip': markOf(wcs)!.tooltip } : {})}
                  {...workOffsetMarkerAttributes(stored?.state === 'unknown' ? stored.state : undefined)}
                >
                  {wcs}
                </span>}
                {axes.map((axis) => (
                  <OffsetCell
                    key={axis}
                    wcs={wcs}
                    axis={axis}
                    // WO-1266: connected, this table shows what the controller
                    // REPORTED and nothing else - a slot it has not reported
                    // is a dash, never this computer's remembered number and
                    // never an unsent edit (that intent lives on the Offsets
                    // tab beside its Push button). Disconnected, this compact
                    // machine-status card shows dashes; the editable durable
                    // record remains available in the Offsets workspace.
                    valueMm={connected ? v?.[AXIS_NAMES.indexOf(axis)] : undefined}
                    units={units}
                    controllerCanTakeWrite={controllerCanTakeWrite}
                    machineId={machineId}
                    writeBusy={writeBusy}
                    allowEmptyInput={false}
                    storedState={stored?.state}
                    compactZeros={!!ui2}
                  />
                ))}
                <WorkRotationCell
                  wcs={wcs}
                  connected={connected}
                  compactZeros={!!ui2}
                  testId={`control-offset-${wcs.toLowerCase()}-rot`}
                />
              </div>
            )
          })}
          {collapsed && shownList.length === 0 && (
            <div className="control-offsets-row offsets-rotation-row">
              <span className="control-offsets-label">{controlText('OffsetsPanel.text012')}</span>
              <span>-</span>
              <span>-</span>
              <span>-</span>
              <span>-</span>
            </div>
          )}
        </div>
        {!collapsed && !ui2 && (
          <div className="control-offsets-meta">
            <span>({unitLabel(units)})</span>
            <span>{catalogChildren(controlText('OffsetsPanel.text014', { value1: '\u0000value1\u0000', value2: '\u0000value2\u0000' }), { value1: ' ', value2: probe
                ? `${probe.values.map((v) => fmtMachineLength(v, units)).join(', ')}${probe.success ? '' : ' (failed)'}`
                : '-' })}</span>
          </div>
        )}
      </div>
      )}
    </section>
  )
}

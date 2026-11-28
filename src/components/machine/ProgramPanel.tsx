import { createPreviewContent } from './programPreviewContent'
import { fillMachineText, machineTextNode } from './LiveMachineText'
import { useJobControls, useJobControlMachineState } from './useJobControls'
import { useLiveControlGates } from './useLiveControlGates'
import { Button } from '../kit'
import { onEscapeClose } from '../ui/escapeClosers'
import { Toggle } from '../kit'
import { prepareProgramContextAdoption } from '../../lib/machine/programContext'
import { i18n } from '../../i18n'
import sourceMessages from '../../i18n/locales/en/console-and-operator-messages'
import { adoptSetupLoad, beginSetupLoadActivity, bindSetupLoadComparison, observeSetupLoadInputs, preparedSetupLoadComparison, preparedSourceProgram, prepareSetupLoadOffThread, prepareTransferLoadOffThread, yieldSetupLoadTask, type PreparedTransferLoad, publishSetupLoadAnalysis, setupLoadParserIdentity, setupLoadParserTables, setupLoadTimingIdentity, type SetupLoadMessage } from '../../lib/machine/setupLoadPreparation'
import { catalogChildren, liveCatalog } from './definition/catalogText'
import { useText } from '../../i18n'
import { controlText } from './controlText'

// ProgramPanel - load, stream, and WATCH a g-code program.
//
// LAYOUT LAW (Operator 2026-07-31, HARD): the path VISUALIZATION is first-class -
// it owns the panel. Everything else is compact chrome around it or a
// transient overlay ON it:
//   [ compact controls row: source / recent / file / skipped / run-from / view toggles ]
//   [ PREVIEW (dominant)                          | line-list rail   ]
//   [ mode + utility bar / progress (motion lives in the global bar) ]
// Transient state (run-from plan, tool-change hold, job error) renders as
// overlay cards on the preview - they never resize it.
// WO-115: the PROGRAM header strip (title + lint status + Info/Lines) is gone;
// its load-bearing facts (file name, skipped count) and the Info/Lines view
// toggles moved into the controls row below, so the panel starts at preview.

import {
  Fragment,
  useCallback,
  cloneElement,
  useEffect,
  useLayoutEffect,
  useMemo,
  memo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react'
import { ChevronDown, ChevronUp, FileUp, FolderGit2, Scan, SquareParking } from './controlIcons'
import { isNewUiOn, subscribeNewUi } from '../../ui2/newUiSwitch'
import { ProgramBarMore } from '../../ui2/control/ProgramBarMore'
import { useProgramActionsSlot } from '../../ui2/control/programActionsSlot'
import { createPortal } from 'react-dom'
import { SetupNotesButton } from './SetupNotesButton'
import { GcodeEditor, type GcodeEditorJump, type GcodeEditorToolRequest } from '../gcode/GcodeEditor'
import { GcodeLineMenu, type GcodeLineMenuItem } from '../gcode/GcodeLineMenu'
import { lineChanges, markFromRefusal, readerMarks, withLineEndingsOf, type GcodeLineMark } from '../gcode/gcodeEditing'
import { describeEdit, programContextForEdit, subscribeProgramForControl, takeProgramForControl } from '../gcode/editedProgram'
import { subscribeSetupForControl, takeSetupForControl } from './setupForControl'
import { saveFile } from '../../lib/saveFile'
import { controlMachine, useCamStore } from '../../store'
import { useUiPrefs } from '../../store/uiPrefs'
import {
  executingProgramMoveId,
  executingProgramMoveShown,
  isListedStep,
  listedStepCount,
  useMachineControl,
} from '../../store/machineControlStore'
import {
  applyToolLengthOffset,
  toolLengthAgainstWorkZeroTool,
  armEpoch,
  armProgramFromLine,
  runFromLineToolCheck,
  registerCycleStartLineRequest,
  type RunFromLineToolChoice,
  beginClampPause,
  beginGuidedToolChange,
  cancelGuidedToolChangeByOperator,
  programM0HoldLine,
  programAwaitingOffsetsText,
  programPartsTransportState,
  programToolChangeCanStop,
  cancelMaterialFitTrace,
  combinedSetupProgramActive,
  continueClampPause,
  continueGuidedToolChange,
  continueGuidedToolChangeAfterRetry,
  guidedToolMeasureState,
  lastToolLengthWorkOffsetWrite,
  retryGuidedToolMeasure,
  controllerCanRunToolpathProgram,
  controllerCapabilities,
  controllerNeedsToolpathProgram,
  ESTOP_BLOCKS_MOTION,
  estopNeedsReset,
  getMachineController,
  captureSetupLoadPreparation,
  invalidateSetupLoadPreparation,
  loadGcodeFile,
  reportLoadPreparationRefusal,
  sessionLoadOutcome,
  subscribeSessionLoadOutcome,
  setupLoadStagedText,
  prepareSetupTransferAdoption,
  freezeSetupSimulator,
  setupLoadSimulatorInput,
  loadedFileRefusedAtLoad,
  loadedProgramRunsThroughOffsetChanges,
  loadedProgramText,
  loadSetupToolpathProgram,
  loadSetupsToolpathProgram,
  noHomeSwitchesRefusal,
  operatorStopState,
  pausedProgramReadout,
  prepareMaterialFitTrace,
  referenceToolMeasuredIn,
  refusedFileView,
  runFromReview,
  subscribeArmEpoch,
  subscribeWorkRotations,
  workRotations,
  subscribeEstopNeedsReset,
  subscribeOperatorStop,
  subscribeRunFromReview,
  stagedProgramContext,
  stagedGeometryProgramPath,
  restageLoadedProgram,
  standaloneMdiJob,
  textProgramHoldLine,
  textToolChangeResumeLine,
  textM6WasAnswered,
  manualToolChangeZOwed,
} from '../../lib/machine/machineSession'
import { machineHasNoHomeSwitches, type Project, type Tool } from '../../types'
import { defaultTraceFeed } from '../../lib/machine/materialFit'
import { isSendableGcodeLine } from '../../lib/gcode/text'
import { fmtMachineLength, unitLabel, type Units } from '../../lib/ui/unitFormat'
import { useDisplayUnits } from './useDisplayUnits'
import { ProbeLamp, useProbeSignals } from './ProbeLamp'
import { parkCarrierMachine, useMachineActions } from '../../store/machineActionsStore'
import { machineParkList, machineSafeZValue, toolChangeMacroPark, toolChangePark } from '../../lib/machine/machineActions'
import { saveMachineToolRecord, useMachineToolTable } from '../../store/machineToolTableStore'
import {
  EMPTY_TOOL_TABLE,
  findTool,
  machineProbeOverride,
  resolveProbeConfig,
  toolOffsetLine,
} from '../../lib/machine/toolTable'
import type { ToolChangeStep } from '../../store/machineControlStore'
import type { RunFromLinePlan } from '../../lib/machine/runFromLine'
import {
  listPrograms,
  readProgram,
  saveProgram,
  type RecentProgramMeta,
} from '../../lib/machine/programLibrary'
import { setupEnabledCutTimeMs } from '../../lib/cam/operationSuppression'
import { machineCutTimeMotion } from '../../lib/simulation/machineCutTimeMotion'
import { programRunEstimateFromPrepared, stagedProgramRunEstimate, textProgramRunEstimate } from '../../lib/machine/programRunEstimate'
import { lintGcode, type LintFinding } from '../../lib/gcode'
import {
  GRBL_CONFIG,
  importProgramContextFromGcode,
  postProject,
} from '../../lib/post'
import { resolveDeclaredController } from '../../lib/machine/machineChoice'
import {
  buildProgramContext,
  compareProgramContext,
  computeMotionDigest,
  deriveOperationProgress,
  isMultiSetupProgramContext,
  operationKindLabel,
  programContextSetupChipLabel,
  programContextSetups,
  programIntentIdentity,
  type OperationProgressState,
  type OperationProgressStatus,
  type ProgramContextV1,
  type ProgramContextComparison,
} from '../../lib/machine/programContext'

/** Plain-words status for each row of the expanded operation list. The
 *  active operation inherits the run state so a hold or error:N reads
 *  'held' / 'failed' on the row it happened in. */
/** Whole seconds since `startMs`, at least 1. Reads the clock at each render, as the inline form did. */
/** WO-1989: an axis the program left at a machine position has no work value;
 *  it stays where the prelude leaves it (audit 10: Z at the prelude's own last
 *  Z move, if any) until the program moves it. */
function resumeAxis(value: number | null, units: Units, rest: string | null = null): string {
  return value === null ? controlText('ProgramPanel.text002', { value1: String(rest ?? controlText('ProgramPanel.text001')) }) : fmtMachineLength(value, units)
}

/** The run length: start to end, never `Date.now()` - WO-2236, a readout
 *  that kept growing after the run ended ("1/1 done in 195s" for a ~4 s move,
 *  because it read the elapsed time since start at every render instead of
 *  the run's own end stamp). */
function runLengthSeconds(startMs: number, endMs: number): number {
  return Math.max(1, Math.round((endMs - startMs) / 1000))
}

function operationItemStatus(status: OperationProgressStatus, state: OperationProgressState): string {
  if (status === 'active' && state === 'held') return 'held'
  if (status === 'active' && state === 'failed') return 'failed'
  return status
}
import { ProgramPreview } from './ProgramPreview'
import { textProgramInsight, stagedProgramInsight } from '../../lib/gcode/programInsight'
import { useSelectAllOnClick } from '../ui/selectAllOnClick'
import {
  centeredScrollTop,
  initialFollowScroll,
  isFollowing,
  markApplied,
  observeScroll,
} from './followScroll'
import { ProgramDivider, useProgramPreviewPercent } from './ProgramDivider'
import {
  fileLinesListing,
  programListingKinds,
  programListingIndex,
  ProgramListingRow,
  type ProgramListingActions,
  stagedProgramListing,
  type ProgramListingLine,
} from './ProgramListing'
import { RunClock, newLiveRunClock, sampleLiveRunClock } from './RunClock'
import { currentOperatorTransport, cycleStartArmingFromLine1, deriveOperatorProgramPercent } from '../../lib/machine/operatorTransport'
import { buildProgramPath, placeMachineFrameFromReported, type PlaceMachineFrame } from '../../lib/machine/programPath'
import { arcSweep } from '../../lib/program/buildMachineProgram'
import type { ProgramStep } from '../../lib/machine/controller'

/** Lines rendered around the live cursor (windowed - programs can be 100k+ lines). */
const FOLLOW_WINDOW = 40
const LISTING_OVERSCAN = 10

interface ProgramDistanceSeries {
  /** Text programs key distance to raw source lines; staged programs to move count. */
  mode: 'source-line' | 'move-count'
  cursors: number[]
  cumulative: number[]
  total: number
}

function pointDistance(
  a: { x: number; y: number; z: number },
  b: { x: number; y: number; z: number },
): number {
  return Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)
}

/** Distance in the same sampled 3D path ProgramPreview draws. */
function textProgramDistance(programText: string, placeMachineFrame: PlaceMachineFrame): ProgramDistanceSeries {
  const prepared = preparedSourceProgram(programText)
  if (prepared && !prepared.preview.moves.some(move => move.coordinateFrame === 'machine' && move.kind === 'feed')) return prepared.distance
  const path = buildProgramPath(programText, placeMachineFrame)
  const cursors: number[] = []
  const cumulative: number[] = []
  let total = 0
  for (let index = 1; index < path.moves.length; index++) {
    total += pointDistance(path.moves[index - 1], path.moves[index])
    const line = path.moveLines[index]
    if (cursors.at(-1) === line) cumulative[cumulative.length - 1] = total
    else {
      cursors.push(line)
      cumulative.push(total)
    }
  }
  return { mode: 'source-line', cursors, cumulative, total }
}

const ARC_PLANE_AXES = {
  xy: ['x', 'y', 'z'],
  xz: ['x', 'z', 'y'],
  yz: ['y', 'z', 'x'],
} as const

function stagedStepDistance(
  step: ProgramStep,
  from: { x: number; y: number; z: number },
  to: { x: number; y: number; z: number },
): number {
  if (step.kind !== 'arc') return step.kind === 'line' ? pointDistance(from, to) : 0
  const [u, v, w] = ARC_PLANE_AXES[step.plane]
  const radius = Math.hypot(from[u] - step.centre[u], from[v] - step.centre[v])
  if (!(radius > 0)) return pointDistance(from, to)
  const startAngle = Math.atan2(from[v] - step.centre[v], from[u] - step.centre[u])
  const endAngle = Math.atan2(to[v] - step.centre[v], to[u] - step.centre[u])
  return Math.hypot(Math.abs(arcSweep(startAngle, endAngle, step.clockwise)) * radius, to[w] - from[w])
}

/** Distance in the staged geometry program, including true planar/helical arc length. */
function stagedProgramDistance(stagedProgram: NonNullable<ReturnType<typeof useMachineControl.getState>['stagedProgram']>): ProgramDistanceSeries {
  const cursors: number[] = []
  const cumulative: number[] = []
  const position = { x: 0, y: 0, z: 0 }
  let total = 0
  for (let index = 0; index < stagedProgram.program.steps.length; index++) {
    const step = stagedProgram.program.steps[index]
    if (step.kind === 'line' || step.kind === 'arc') {
      const to = {
        x: step.to.x ?? position.x,
        y: step.to.y ?? position.y,
        z: step.to.z ?? position.z,
      }
      total += stagedStepDistance(step, position, to)
      Object.assign(position, to)
    }
    cursors.push(index + 1)
    cumulative.push(total)
  }
  return { mode: 'move-count', cursors, cumulative, total }
}

function completedProgramDistance(
  series: ProgramDistanceSeries,
  ackedSourceLine: number,
  ackedMoves: number,
): number {
  const cursor = series.mode === 'source-line' ? ackedSourceLine : ackedMoves
  let low = 0
  let high = series.cursors.length - 1
  let found = -1
  while (low <= high) {
    const middle = (low + high) >>> 1
    if (series.cursors[middle] <= cursor) {
      found = middle
      low = middle + 1
    } else {
      high = middle - 1
    }
  }
  return found >= 0 ? series.cumulative[found] : 0
}

const TC_STEP_LABEL: Record<ToolChangeStep, string> = liveCatalog(() => ({
  stopping: controlText('ProgramPanel.text003'),
  parking: controlText('ProgramPanel.parking'),
  'awaiting-swap': controlText('ProgramPanel.text004'),
  probing: controlText('ProgramPanel.text005'),
  arming: controlText('ProgramPanel.text006'),
  ready: controlText('ProgramPanel.text007'),
  failed: controlText('ProgramPanel.stopped'),
}))

/** The owner 11-20: the tool-change card's one instruction line. The session's own sentence is in the console. */
function toolChangeShortLine(
  tc: NonNullable<ReturnType<typeof useMachineControl.getState>['toolChange']>,
  measure: ReturnType<typeof guidedToolMeasureState>,
): string {
  const tool = tc.tool !== null ? `T${tc.tool}` : null
  if (tc.step === 'failed') {
    const end = tc.message.search(/[.;](\s|$)/)
    return end < 0 ? tc.message : tc.message.slice(0, end)
  }
  if (tc.step === 'ready') {
    return measure?.measured === true
      ? controlText('ProgramPanel.tcLineMeasured', { tool: tool ?? controlText('ProgramPanel.tcTheTool') })
      : controlText('ProgramPanel.tcLineCycleStart')
  }
  if (tc.mode === 'clampPause') return controlText('ProgramPanel.tcLineClamps')
  if (measure?.missed === true) return controlText('ProgramPanel.tcLineMissed')
  if (tc.measureFirst !== undefined) return controlText('ProgramPanel.tcLineLeaveIn', { tool: `T${tc.measureFirst.tool}` })
  return tool !== null ? controlText('ProgramPanel.tcLineInstall', { tool }) : controlText('ProgramPanel.tcLineSwap')
}

interface LoadedMeta {
  load: { lines: unknown[]; skipped: number; overlongLines: number[] }
  lint: LintFinding[]
}

/** Geometry programs have no exported G-code context, but their staged view
 * already carries the exact setup boundaries accepted by the controller. */
export function stagedSetupChipLabel(
  stagedProgram: ReturnType<typeof useMachineControl.getState>['stagedProgram'],
  moveId: number | null,
  doing: string = controlText('ProgramPanel.sectionRunning'),
): string | null {
  if (!stagedProgram || stagedProgram.setups.length < 2) return null
  if (moveId === null) return stagedProgram.setups.map(({ setupName }) => setupName).join(' + ')
  // WO-2580: by place in the program, not by id - a dwell's id is numbered
  // after every motion id, wherever it sits.
  const order = stagedStepOrder(stagedProgram)
  const at = order.get(moveId) ?? moveId
  const placeOf = (id: number) => (order.has(moveId) ? order.get(id) ?? Infinity : id)
  const active = stagedProgram.setups.reduce((current, candidate) =>
    placeOf(candidate.firstStepId) <= at ? candidate : current)
  return controlText('ProgramPanel.text008', { value1: String(active.setupName), value2: String(active.wcs), value3: String(doing) })
}

const stagedStepOrders = new WeakMap<object, Map<number, number>>()
function stagedStepOrder(stagedProgram: NonNullable<ReturnType<typeof useMachineControl.getState>['stagedProgram']>): Map<number, number> {
  let order = stagedStepOrders.get(stagedProgram.program)
  if (!order) {
    order = new Map(stagedProgram.program.steps.map((step, index) => [step.id, index]))
    stagedStepOrders.set(stagedProgram.program, order)
  }
  return order
}

/** WO-2519: the move the header's section is read from. Between a program's
 *  parts - an M0, a tool change - the board names no move, and the header
 *  listed every section ("File section 1 + File section 2 + ..."; machine
 *  session 2026-10-03, F7); the program is still in the section of the move
 *  it finished last. Before a start there is none, and every section is named. */
export function stagedSetupChipMoveId(
  job: Pick<ReturnType<typeof useMachineControl.getState>['job'], 'phase' | 'ackedSourceLine'>,
  executingMoveId: number | null,
): number | null {
  if (executingMoveId !== null) return executingMoveId
  const active = job.phase === 'streaming' || job.phase === 'paused'
  return active && job.ackedSourceLine > 0 ? job.ackedSourceLine : null
}

/** WO-2651 items 2 and 12: the controller holds the program while it runs or
 *  is held - at an M0, a tool change, between parts - so nothing is applied
 *  or inserted under it. Read live at the gesture, not from the last render. */
function programRunsOrHolds(
  s: Pick<ReturnType<typeof useMachineControl.getState>, 'job' | 'machineState' | 'toolChange'>,
): boolean {
  return s.job.phase === 'streaming' || s.job.phase === 'paused'
    || s.machineState === 'run' || s.machineState === 'hold' || s.toolChange !== null
}

/** A fresh nonce for editor jump/tool requests (WO-2651); event handlers only. */
let editorSeq = 0
const nextEditorSeq = () => ++editorSeq


interface ListingWindow {
  listRef: RefObject<HTMLDivElement | null>
  windowStart: number
  listPadding: number
  contentHeight: number
  rowTop(index: number): number
  visible: ProgramListingLine[]
}

function ProgramListingFrame({ lines, insertAfter, listingIndex, programText, refusedFile, refusedMark, refusedRow,
  runFromLine, startedAt, moveColours, readListingCursor, children }: {
  lines: ProgramListingLine[]
  insertAfter: { listingLine: number } | null
  listingIndex: ReturnType<typeof programListingIndex>
  programText: string | null
  refusedFile: ReturnType<typeof refusedFileView>
  refusedMark: GcodeLineMark | null
  refusedRow: number
  runFromLine: number | ''
  startedAt: number | null
  moveColours: boolean
  readListingCursor(): { cursor: number | null; cursorLine: number; shownCursorRow: number }
  children(window: ListingWindow): ReactNode
}) {
  const listRef = useRef<HTMLDivElement | null>(null)
  const followRef = useRef(initialFollowScroll())
  const [listGeometry, setListGeometry] = useState({ rowHeight: 18, height: 0, padding: 0 })
  const [listScrollTop, setListScrollTop] = useState(0)
  const actualScrollTop = useRef(0)
  const { rowHeight, height: listHeight, padding: listPadding } = listGeometry
  const insertRow = insertAfter === null ? -1 : listingIndex.source.get(insertAfter.listingLine) ?? -1
  const rowTop = (index: number) => listPadding + (index + (insertRow >= 0 && insertRow < index ? 1 : 0)) * rowHeight
  const contentHeight = (lines.length + (insertRow >= 0 ? 1 : 0)) * rowHeight + 2 * listPadding
  const windowSize = Math.max(FOLLOW_WINDOW, Math.ceil(listHeight / rowHeight) + 2 * LISTING_OVERSCAN)
  const windowStart = Math.max(0, Math.min(
    Math.max(0, lines.length - windowSize),
    Math.floor(Math.max(0, listScrollTop - listPadding) / rowHeight / LISTING_OVERSCAN) * LISTING_OVERSCAN - LISTING_OVERSCAN,
  ))
  const visible = useMemo(() => lines.slice(windowStart, windowStart + windowSize), [lines, windowStart, windowSize])

  useLayoutEffect(() => {
    const el = listRef.current
    if (!el) return
    const measure = () => {
      const row = el.querySelector<HTMLElement>('.gcode-line')
      const measured = row?.getBoundingClientRect().height ?? 0
      const padding = Number(getComputedStyle(el).paddingTop.replace('px', '')) || 0
      setListGeometry((old) => {
        const next = { rowHeight: measured || old.rowHeight, height: el.clientHeight, padding }
        return old.rowHeight === next.rowHeight && old.height === next.height && old.padding === next.padding ? old : next
      })
    }
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(el)
    const row = el.querySelector('.gcode-line')
    if (row) observer?.observe(row)
    return () => observer?.disconnect()
  }, [lines.length])

  const rememberListScroll = (top: number) => {
    actualScrollTop.current = top
    setListScrollTop(old => {
      const bucket = (value: number) => Math.floor(Math.max(0, value - listPadding) / rowHeight / LISTING_OVERSCAN)
      return bucket(old) === bucket(top) ? old : top
    })
  }
  const scrollToRow = (index: number) => {
    const el = listRef.current
    if (!el || index < 0) return
    const top = centeredScrollTop(rowTop(index), rowHeight, listHeight, contentHeight)
    followRef.current = markApplied(followRef.current, top)
    // Reading scrollTop here forces all pending run-start DOM changes through
    // style/layout inside React's commit. Scroll events already tell us where
    // the list stands; a cursor still at the top has nothing to scroll.
    if (actualScrollTop.current === top) return
    el.scrollTop = top
    // Assigning scrollTop can dispatch asynchronously; render the target now.
    rememberListScroll(top)
  }

  useEffect(() => {
    followRef.current = initialFollowScroll()
  }, [startedAt])

  useEffect(() => {
    const el = listRef.current
    if (!el) return
    el.scrollTop = 0
    actualScrollTop.current = 0
    setListScrollTop(0)
  }, [programText, refusedFile])

  const refusedLine = refusedRow >= 0 ? refusedMark?.line ?? null : null
  useEffect(() => {
    if (refusedLine !== null) scrollToRow(refusedRow)
  }, [refusedFile, refusedLine, rowHeight, listHeight])

  useEffect(() => {
    if (runFromLine === '' || !Number.isInteger(runFromLine)) return
    scrollToRow(listingIndex.source.get(runFromLine) ?? -1)
  }, [runFromLine, rowHeight, listHeight])

  const highlightedRow = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    let previousCursor = ''
    let previousStartedAt = useMachineControl.getState().job.startedAt
    let previousRow = -2
    let followFrame = 0
    let appearanceFrame = 0
    let appearanceTimer: ReturnType<typeof setTimeout> | undefined
    const cancelAppearance = () => {
      if (appearanceFrame) cancelAnimationFrame(appearanceFrame)
      appearanceFrame = 0
      clearTimeout(appearanceTimer)
      appearanceTimer = undefined
    }
    const sync = () => {
      const { cursor, cursorLine, shownCursorRow } = readListingCursor()
      const job = useMachineControl.getState().job
      if (job.startedAt !== previousStartedAt) {
        previousStartedAt = job.startedAt
        followRef.current = initialFollowScroll()
      }
      const list = listRef.current
      const running = job.phase === 'streaming' || job.phase === 'paused'
      if (list && list.hasAttribute('data-running') !== running) {
        if (running) list.setAttribute('data-running', 'true')
        else list.removeAttribute('data-running')
      }
      // Keep row gestures locked immediately. Restyling every listing row is
      // display work: let the first live DRO frame paint before that cascade.
      if (list && !running) {
        cancelAppearance()
        for (const row of list.querySelectorAll('[data-running-painted]')) row.removeAttribute('data-running-painted')
      } else if (list && list.querySelector('.gcode-line:not([data-running-painted])') && !appearanceFrame && appearanceTimer === undefined) {
        const paintAppearance = () => {
          appearanceTimer = undefined
          // Restyle a bounded number of rows, rather than invalidating the
          // whole listing subtree in the next DRO frame.
          const rows = list.querySelectorAll('.gcode-line:not([data-running-painted])')
          const batch = typeof requestAnimationFrame === 'function' ? 8 : rows.length
          for (const row of [...rows].slice(0, batch)) row.setAttribute('data-running-painted', 'true')
          if (rows.length > batch) appearanceFrame = requestAnimationFrame(() => {
            appearanceFrame = 0
            appearanceTimer = setTimeout(paintAppearance, 0)
          })
        }
        if (typeof requestAnimationFrame !== 'function') paintAppearance()
        else appearanceFrame = requestAnimationFrame(() => {
          appearanceFrame = requestAnimationFrame(() => {
            appearanceFrame = 0
            appearanceTimer = setTimeout(paintAppearance, 0)
          })
        })
      }
      const key = `${job.startedAt}:${cursor}:${cursorLine}`
      if (key !== previousCursor) {
        previousCursor = key
        if (job.phase === 'streaming' && cursorLine > 0 && isFollowing(followRef.current, Date.now())) {
          cancelAnimationFrame(followFrame)
          followFrame = requestAnimationFrame(() => {
            if (useMachineControl.getState().job.phase === 'streaming' && isFollowing(followRef.current, Date.now())) scrollToRow(cursorLine - 1)
          })
        }
      }
      if (previousRow === shownCursorRow && (shownCursorRow < 0 ||
        (highlightedRow.current?.isConnected && highlightedRow.current.classList.contains('gcode-line-hl')))) return
      previousRow = shownCursorRow
      const row = shownCursorRow >= 0
        ? listRef.current?.querySelector<HTMLElement>(`[data-listing-row="${shownCursorRow}"]`) ?? null : null
      if (row !== highlightedRow.current) {
        highlightedRow.current?.classList.remove('gcode-line-hl')
        highlightedRow.current?.removeAttribute('data-live-cursor')
        highlightedRow.current = row
        row?.setAttribute('data-live-cursor', 'true')
      }
      // A React commit can replace className on the same row while changing
      // pickability or a menu target. Restore the live cursor only if needed.
      if (row && !row.classList.contains('gcode-line-hl')) row.classList.add('gcode-line-hl')
    }
    sync()
    const off = useMachineControl.subscribe(sync)
    return () => { off(); cancelAnimationFrame(followFrame); cancelAppearance() }
  })
  return (
    <div
      ref={listRef}
      className="control-gcode-list"
      data-testid="control-gcode-list"
      data-move-colours={moveColours ? 'true' : 'false'}
      // Focusable by script only: the line menu hands keyboard focus back here.
      tabIndex={-1}
      style={{
        '--control-gcode-line-number-width': `${Math.max(1, String(lines.length).length)}ch`,
      } as CSSProperties}
      onScroll={(e) => {
        // A run OR a feed hold has follow behavior to override: browsing
        // during a hold must arm the same idle window, or resuming right
        // after would snap-recenter (WO-040 finding 3). Idle browsing is
        // free.
        rememberListScroll(e.currentTarget.scrollTop)
        const phase = useMachineControl.getState().job.phase
        if (phase !== 'streaming' && phase !== 'paused') return
        followRef.current = observeScroll(
          followRef.current,
          e.currentTarget.scrollTop,
          Date.now(),
        )
      }}
    >
      {children({ listRef, windowStart, listPadding, contentHeight, rowTop, visible })}
    </div>
  )
}

function LiveProgramContext({ read, staleness, skipped }: {
  read(): { label: string; tooltip: string | null }
  staleness: string
  skipped?: number
}) {
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const host = ref.current!
    const text = machineTextNode(host)
    const sync = () => {
      const next = read()
      if (text.data !== next.label) text.data = next.label
      const tooltip = next.tooltip ?? ''
      if (host.getAttribute('data-tooltip') !== tooltip) host.setAttribute('data-tooltip', tooltip)
    }
    sync()
    return useMachineControl.subscribe(sync)
  }, [read])
  return <span ref={ref} className="control-program-context" data-testid="control-program-context"
    data-staleness={staleness} data-skipped={skipped} />
}

function liveProgramTiming() {
  const { job, machineState } = useMachineControl.getState()
  return { phase: pausedProgramReadout() !== null || (job.phase === 'streaming' && machineState === 'hold') ? 'paused' as const : job.phase,
    startedAt: job.startedAt, pausedAt: job.pausedAt }
}

const ProgramProgressReadout = memo(function ProgramProgressReadout({ programEstimateMs, ownMoveEstimate, resumedEstimate, programDistance,
  loadPending, loadReason, sessionLoadRefusal, newUi, hasProgram }: {
  programEstimateMs: number | null
  ownMoveEstimate: ReturnType<typeof textProgramRunEstimate> | null
  resumedEstimate: boolean
  programDistance: ProgramDistanceSeries
  loadPending: boolean
  loadReason: string | null
  sessionLoadRefusal: string | null
  newUi: boolean
  hasProgram: boolean
}) {
  const t = useText('control-screens-not-probing')
  const words = useMemo(() => ({
    moves: controlText('ProgramPanel.progressMoves', { value1: '\u0000value1\u0000', value2: '\u0000value2\u0000', value3: '\u0000value3\u0000' }),
    finished: controlText('ProgramPanel.text131', { value1: '\u0000value1\u0000' }),
    nextTool: controlText('ProgramPanel.text132', { value1: '\u0000value1\u0000', value2: '\u0000value2\u0000' }),
    ready: controlText('ProgramPanel.progressStateReady'), done: controlText('ProgramPanel.progressStateDone'),
    stateMove: controlText('ProgramPanel.progressStateMove', { value1: '\u0000value1\u0000', value2: '\u0000value2\u0000' }),
    statePaused: controlText('ProgramPanel.progressStatePaused', { value1: '\u0000value1\u0000', value2: '\u0000value2\u0000' }),
    refused: controlText('ProgramPanel.loadRefusedShort'), loaded: controlText('ProgramPanel.loadedUnarmed'), empty: controlText('ProgramPanel.text133'),
  }), [t])
  const progressClock = useRef(newLiveRunClock())
  const fill = useRef<HTMLDivElement>(null)
  const label = useRef<HTMLSpanElement>(null)
  const stateLabel = useRef<HTMLSpanElement>(null)
  const history = useRef({ programText: null as string | null, armedFromLine: null as number | null,
    startedAt: null as number | null, lastTextCursor: 1, textRunStart: 1, lastExecutingTextLine: null as number | null })
  const computeProgress = useCallback((tick = false) => {
    const s = useMachineControl.getState()
    const { job, machineState, programText, stagedProgram, executingMoveId, singleBlock, armedFromLine } = s
    const streaming = job.phase === 'streaming' || job.phase === 'paused'
    if (history.current.programText !== programText || history.current.armedFromLine !== armedFromLine) {
      history.current.programText = programText
      history.current.armedFromLine = armedFromLine
      history.current.lastTextCursor = armedFromLine ?? 1
      history.current.textRunStart = armedFromLine ?? 1
      history.current.lastExecutingTextLine = null
    }
    if (history.current.startedAt !== job.startedAt) {
      history.current.startedAt = job.startedAt
      history.current.textRunStart = armedFromLine ?? 1
      history.current.lastExecutingTextLine = null
    }
    if (programText !== null && job.ackedSourceLine > 0) history.current.lastTextCursor = job.ackedSourceLine + 1
    const operatorStop = operatorStopState()
    const stoppedAt =
      operatorStop !== null
      && operatorStop.name === job.name
      && (job.phase === 'empty' || job.phase === 'ready')
      // WO-2609 kit / sweep 11-18 O-b: once the Stop has staged the whole file
      // again from its first line, its old count is no longer the ready
      // program - the row starts over. The stop sentence keeps where it stopped.
      && !operatorStop.rearmed
        ? operatorStop
        : null
    // WO-2519: in a kept stop - an MDI line or a jog in it, and the way back to
    // it - the readouts are the paused program's, not the stop's own.
    const paused = pausedProgramReadout()
    // WO-2562: count directly from the controller's executing step, in the
    // file's numbering. Boundary and settled Single Block counts are terminal.
    const executingIndex = executingMoveId === null || stagedProgram === null
      ? -1 : stagedStepOrder(stagedProgram).get(executingMoveId) ?? -1
    const activeMove = (job.phase === 'streaming' || job.phase === 'paused')
      && programPartsTransportState() === null
      && !(singleBlock && machineState !== 'run') && executingIndex >= 0
    // WO-2580: counted as the file's moves - a stop-only section's dwell is not one.
    const shownAcked = listedStepCount(
      stagedProgram,
      Math.max(0, paused ? paused.done : stoppedAt ? stoppedAt.ackedMoves : activeMove ? executingIndex : job.ackedLines),
    )
    const shownTotal = listedStepCount(stagedProgram, paused ? paused.total : stoppedAt ? stoppedAt.totalMoves : job.totalLines)
    // WO-2684 review: on the text door an ACK is not execution - GRBL acks a
    // line when it parses it, while the moves before it still run. The cursor
    // is the line the controller names executing; between named moves, the last
    // one it named this run (counted in full until it names the next).
    const holdsSeenNow = s.holdsSeen
    const executingTextLine = programText !== null && executingMoveId !== null && executingMoveId > 0 ? executingMoveId : null
    if (executingTextLine !== null) history.current.lastExecutingTextLine = executingTextLine
    // Held at the file's own M0/M1/M6 the moves before it have run - but a
    // pause SENT is not a pause reached (review 10-08: a Feed Hold halfway into
    // a cut, GRBL unable to name the line, its M0 already sent). The stop is
    // reached when the controller has named the last move before it and the
    // machine stands where that move ends. Position alone is not history: an
    // earlier cut can cross the same point (review 10-08, round 3).
    const heldAtLine = machineState === 'hold' && programText !== null
      ? textProgramHoldLine(programText, job, holdsSeenNow) : null
    const heldAtEnd = heldAtLine === null ? null : ownMoveEstimate?.endBefore(heldAtLine) ?? null
    const namedSoFar = executingTextLine ?? history.current.lastExecutingTextLine
    const heldAtStands = (!!heldAtEnd && !!s.wpos
      && Math.abs(s.wpos.x - heldAtEnd.x) <= 0.05 && Math.abs(s.wpos.y - heldAtEnd.y) <= 0.05
      && Math.abs(s.wpos.z - heldAtEnd.z) <= 0.05)
    const heldAtReached = heldAtStands && heldAtEnd !== null
      && namedSoFar !== null && namedSoFar >= heldAtEnd.cursor
    const textCursor = (): number => {
      if (executingTextLine !== null) return executingTextLine
      if (heldAtLine !== null && heldAtReached) return heldAtLine
      if (history.current.lastExecutingTextLine !== null) return history.current.lastExecutingTextLine
      // A controller that names no executing line: its ACKs are all there is.
      if (controllerCapabilities()?.executingMoveId !== true) {
        return job.ackedSourceLine > 0 ? job.ackedSourceLine + 1 : history.current.lastTextCursor
      }
      return history.current.textRunStart
    }
    // WO-2684: Est. remaining is the time to run the moves still left - held at
    // an M0, a tool change or a Feed Hold too (desk 10-08: "Est. remaining 0s"
    // at v80-m0.nc's M0 with a 4 s move to come). A kept stop reads the move it
    // paused in.
    const remainingCursor = paused?.cursor ?? (stagedProgram
      ? executingMoveId ?? job.ackedSourceLine + 1
      : textCursor())
    const progressPhase = paused !== null || (job.phase === 'streaming' && machineState === 'hold') ? 'paused' : job.phase
    const progressElapsedMs = sampleLiveRunClock(progressClock.current, progressPhase, job.startedAt, job.pausedAt, null, tick)?.elapsedMs ?? null
    const shownDistance = completedProgramDistance(
      programDistance,
      paused?.cursor ?? stoppedAt?.line ?? job.ackedSourceLine,
      shownAcked,
    )
    // A Run from line / Step Back job gets a fresh startedAt, but the estimate
    // still describes the whole program. Do not divide the resumed slice's clock
    // by that whole-program estimate; its absolute source-line distance remains
    // comparable with the whole program and is the truthful fallback.
    const progressEstimateMs = paused !== null || (armedFromLine !== null && armedFromLine > 1)
      ? null
      : programEstimateMs
    const pct = deriveOperatorProgramPercent({
      phase: progressPhase,
      elapsedMs: progressElapsedMs,
      estimatedMs: progressEstimateMs,
      completedDistance: shownDistance,
      totalDistance: programDistance.total,
      completedMoves: shownAcked,
      totalMoves: shownTotal,
    })
    const nextToolChange = streaming
      ? job.toolChanges.find((tc) => tc.sourceLine > job.ackedSourceLine)
      : undefined
    const stateText = loadPending || sessionLoadRefusal || shownTotal <= 0 ? words.empty
      : progressPhase === 'complete' ? words.done
      : shownAcked > 0 ? fillMachineText(progressPhase === 'paused' ? words.statePaused : words.stateMove,
        { value1: shownAcked, value2: shownTotal }) : words.ready
    return { pct, remainingCursor, stateText, showLeft: shownAcked > 0 && progressPhase !== 'complete', text: loadPending ? loadReason : sessionLoadRefusal ? words.refused : shownTotal > 0
                // F15 (beta rehearsal 11-10; Architect ruling): the count is moves (read for Run from
                // line) and the percent is running time (WO-2040), each labelled so they never read as one fraction
                ? `${fillMachineText(words.moves, { value1: shownAcked, value2: shownTotal, value3: pct })}${
                    paused === null && job.phase === 'complete' && job.startedAt !== null && job.endedAt != null
                      ? fillMachineText(words.finished, { value1: runLengthSeconds(job.startedAt, job.endedAt) })
                      : ''
                  }${nextToolChange ? fillMachineText(words.nextTool, { value1: nextToolChange.label, value2: nextToolChange.sourceLine }) : ''}`
                : newUi && hasProgram
                  ? words.loaded
                  : words.empty }
  }, [programEstimateMs, ownMoveEstimate, programDistance, loadPending, loadReason, sessionLoadRefusal, newUi, hasProgram, words])
  const readProgress = useMemo(() => {
    let previous: unknown[] = []
    let value: ReturnType<typeof computeProgress>
    return (tick = false) => {
      const state = useMachineControl.getState()
      const inputs = [state.job, state.machineState, state.programText, state.stagedProgram,
        state.executingMoveId, state.singleBlock, state.armedFromLine, state.holdsSeen, state.wpos,
        operatorStopState(), pausedProgramReadout(), programPartsTransportState()]
      if (tick || inputs.some((input, index) => input !== previous[index])) {
        value = computeProgress(tick)
        previous = inputs
      }
      return value
    }
  }, [computeProgress])
  useLayoutEffect(() => {
    const text = machineTextNode(label.current!)
    const stateText = stateLabel.current ? machineTextNode(stateLabel.current) : null
    const sync = (tick = false) => {
      const next = readProgress(tick)
      const transform = `scaleX(${next.pct / 100})`
      if (fill.current!.style.transform !== transform) fill.current!.style.transform = transform
      const shown = next.text ?? ''
      if (text.data !== shown) text.data = shown
      if (stateText && stateText.data !== next.stateText) stateText.data = next.stateText
    }
    sync()
    const off = useMachineControl.subscribe(() => sync())
    const offStop = subscribeOperatorStop(() => sync(true))
    const timer = setInterval(() => sync(true), 500)
    return () => { off(); offStop(); clearInterval(timer) }
  }, [readProgress])
  const movesLeft = useMemo(() => ownMoveEstimate
    ? { estimate: ownMoveEstimate, cursor: () => readProgress().remainingCursor } : undefined, [ownMoveEstimate, readProgress])
  const showLeft = useCallback(() => readProgress().showLeft, [readProgress])
  return <>
    <div className="control-progress-bar"><div ref={fill} data-testid="control-progress-fill" className="control-progress-fill" /></div>
    <span ref={label} className="control-progress-text" data-testid="control-progress-text" />
    {newUi && <span ref={stateLabel} className="control-progress-state" data-testid="control-progress-state" />}
    {newUi && <RunClock leftOnly visible={showLeft} phase="empty" startedAt={null} pausedAt={null} readTiming={liveProgramTiming}
      estimatedMs={resumedEstimate && ownMoveEstimate ? null : programEstimateMs} movesLeft={movesLeft} />}
    <RunClock phase="empty" startedAt={null} pausedAt={null} readTiming={liveProgramTiming}
      estimatedMs={resumedEstimate && ownMoveEstimate ? null : programEstimateMs} movesLeft={movesLeft} />
  </>
})

export function ProgramPanel() {
  const liveStart = useRef(false)
  const moveColours = useUiPrefs((s) => s.programListingColours) === true
  const probeSignals = useProbeSignals()
  const t = useText('control-screens-not-probing')
  const connected = useMachineControl((s) => s.connectionPhase) === 'connected'
  const machineState = useJobControlMachineState(true, liveStart)
  const job = useJobControls(true, liveStart)
  // WO-3127: ordinary requested Disconnect keeps its failed lifecycle but
  // reports in the console. Use the current fault's presentation fact so
  // clearing history cannot resurrect it or an old info row hide a new fault.
  // WO-1663: after the operator's own Stop the progress stays where they
  // stopped it until CYCLE START runs the program again - not a reset count.
  const programText = useMachineControl((s) => s.programText)
  const stagedProgram = useMachineControl((s) => s.stagedProgram)
  const singleBlock = useMachineControl((s) => s.singleBlock)
  const programContext = useMachineControl((s) => s.programContext)
  const surfaceMesh = useMachineControl((s) => s.surfaceMesh)
  const activeTool = useMachineControl((s) => s.activeTool)
  const toolChange = useMachineControl((s) => s.toolChange)
  const fitTrace = useMachineControl((s) => s.fitTrace)
  const homed = useMachineControl((s) => s.homed)
  const units = useDisplayUnits()
  const machine = useCamStore(controlMachine)
  const parkMachine = useCamStore(parkCarrierMachine)
  const project = useCamStore((s) => s.project)
  const toolLibrary = useCamStore((s) => s.toolLibrary)
  // The posting view of the project: the live root tool library is the truth the
  // post resolves tools from (project.toolLibrary is only a save-time snapshot).
  const liveProject = useMemo(() => ({ ...project, toolLibrary }), [project, toolLibrary])
  const machineId = machine?.id ?? 'default'
  const actionsCfg = useMachineActions((s) => s.byMachine[machineId])
  const toolTable = useMachineToolTable((s) => s.byMachine[machineId]?.table ?? EMPTY_TOOL_TABLE)
  // rc1 (S13): every probing route reads the ONE record (Definition > Probing, the Tools tab's
  // overrides, the active pad) off the Control machine, connected or not - never the tool-table
  // cache, which can hold a value the record no longer states.
  const probeOverride = useMemo(() => machineProbeOverride(machine), [machine])
  const probeCfg = useMemo(
    () => resolveProbeConfig(machine?.probing, probeOverride),
    [machine?.probing, probeOverride],
  )

  const setups = useCamStore((s) => s.project.setups)
  // WO-414 batch 3 (R6, Operator 2026-08-21 Approve): the Setup dropdown, "Load
  // setup", "Open file..." and "Recent" are ONE "Load" button that opens a
  // small in-flow menu (setups to post, Open file..., recent programs). The
  // bar is one row at rest. The menu renders in flow under the bar (no
  // positioned surface, no overlay), closes on a choice, Escape or a press
  // outside it.
  const [loadMenuOpen, setLoadMenuOpen] = useState(false)
  const loadMenuRef = useRef<HTMLDivElement | null>(null)
  const [loadError, setLoadErrorState] = useState<string | null>(null)
  // WO-414 batch 3 (R13 Approve): a load error / run-from refusal is ALSO
  // written to the console, so it survives the next click; on screen it is
  // one short red line that clears on the next load or plan.
  const setLoadError = (text: string | null) => {
    setLoadErrorState(text)
    if (text) useMachineControl.getState().pushConsole('tx', text, 'error')
  }
  const loadOutcome = useSyncExternalStore(subscribeSessionLoadOutcome, sessionLoadOutcome, () => null)
  // A refused file can become ready after its offsets/tool length are fixed.
  // Read the same live verdict as CYCLE START; never mirror a call's return.
  const sessionRefusalLifted = loadOutcome?.status === 'refused' && loadOutcome.refusedFile && (
    loadedFileRefusedAtLoad()
      ? currentOperatorTransport().action === 'arm-start' || cycleStartArmingFromLine1()
      : job.name === loadOutcome.name && job.phase !== 'empty')
  const sessionLoadRefusal = loadOutcome?.status === 'refused' && !sessionRefusalLifted ? loadOutcome.reason : null
  const shownLoadError = loadError ?? sessionLoadRefusal
  const loadPending = loadOutcome?.status === 'pending'
  const projectId = project.id
  useEffect(() => { setLoadErrorState(null) }, [projectId, loadOutcome?.id])
  // Saving a deferred file follows its eventual acceptance, just like immediate Load.
  const saveAfterLoad = useRef<{ id: number; name: string; text: string } | null>(null)
  useEffect(() => {
    const pending = saveAfterLoad.current
    if (!pending || !loadOutcome || loadOutcome.status === 'pending') return
    saveAfterLoad.current = null
    if (loadOutcome.id === pending.id && loadOutcome.status === 'accepted') void saveProgram(pending.name, pending.text).then(refreshRecent)
  }, [loadOutcome])
  const [meta, setMeta] = useState<LoadedMeta | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [recent, setRecent] = useState<RecentProgramMeta[]>([])
  const [runFromLine, setRunFromLine] = useState<number | ''>('')
  const runFromStartPending = useRef(false)
  const runFromBeforeEdit = useRef<number | ''>('')
  const runFromSelectAll = useSelectAllOnClick()
  const [runFromPlan, setRunFromPlan] = useState<RunFromLinePlan | null>(null)
  const [runFromError, setRunFromError] = useState<string | null>(null)
  // WO-2810: the tool pop-up - the line's tool differs from the last known one.
  const [runFromToolAsk, setRunFromToolAsk] = useState<
    (NonNullable<ReturnType<typeof runFromLineToolCheck>> & { line: number; hadArm: boolean }) | null
  >(null)
  const armedFromLine = useMachineControl((s) => s.armedFromLine)
  const stagedNumbering = useMachineControl((s) => s.stagedNumbering)
  const offsets = useMachineControl((s) => s.offsets)
  const activeWcs = useMachineControl((s) => s.activeWcs)
  const operationListExpanded = useMachineControl((s) => s.operationListExpanded)
  const programPreviewPercent = useProgramPreviewPercent()

  const refreshRecent = () => {
    void listPrograms().then(setRecent)
  }
  useEffect(refreshRecent, [])

  // The Load menu closes on Escape or a press anywhere outside it (a choice
  // closes it itself). No backdrop element, no positioned surface.
  useEffect(() => {
    if (!loadMenuOpen) return
    const onPress = (event: MouseEvent) => {
      const host = loadMenuRef.current
      if (host && event.target instanceof Node && !host.contains(event.target)) setLoadMenuOpen(false)
    }
    document.addEventListener('mousedown', onPress)
    const unregister = onEscapeClose(() => setLoadMenuOpen(false))
    return () => { document.removeEventListener('mousedown', onPress); unregister() }
  }, [loadMenuOpen])

  const ed = useText('gcode-editor')
  const [editing, setEditing] = useState<{
    name: string
    /** The loaded text the edit started from. */
    base: string
    text: string
    /** The setup information `base` was loaded (or posted) with. */
    context: ProgramContextV1 | null
    /** A load's own refusal of this exact text, marked at its line. */
    refusal: { text: string; mark: GcodeLineMark } | null
    note: string | null
  } | null>(null)
  const [editorOpen, setEditorOpen] = useState(false)
  const [editorJump, setEditorJump] = useState<GcodeEditorJump | null>(null)
  const [editorTool, setEditorTool] = useState<GcodeEditorToolRequest | null>(null)
  const [lineMenu, setLineMenu] = useState<{ x: number; y: number; line: number; sourceLine: number | null; pickable: boolean } | null>(null)
  /** Insert line's inline field: after listing row `listingLine`, staged
   *  after the program's line `editLine`. */
  const [insertAfter, setInsertAfter] = useState<{ listingLine: number; editLine: number } | null>(null)
  const [insertText, setInsertText] = useState('')
  const [liveMarks, setLiveMarks] = useState<GcodeLineMark[]>([])
  const programHeld = programRunsOrHolds({ job, machineState, toolChange })
  const stagedListingText = editing !== null && editing.text !== editing.base && programText !== null && !programHeld
    ? editing.text : null
  // WO-2651: staged edits to a text program show in its listing (marked as
  // staged) until Apply or Discard - never while it runs, when the listing
  // follows the controller.
  const listingShowsStaged = stagedListingText !== null
  const jobName = job.name
  // WO-3186: a file his Load refused for a reason outside it (a line below the
  // Z travel at this G54) is still listed - its own lines, none a step the
  // controller holds, so no row offers Run from here - with the refusing line
  // marked. The refusal itself is unchanged and so is what CYCLE START reads.
  const refusedFile = programText === null && stagedProgram === null ? refusedFileView() : null
  const waitingText = programAwaitingOffsetsText()
  const lines = useMemo<ProgramListingLine[]>(() => {
    if (stagedListingText !== null) {
      return stagedListingText.split(/\r?\n/).map((text, index) => ({ text, moveId: null, lineNumber: index + 1 }))
    }
    if (programText) {
      return programText.split(/\r?\n/).map((text, index) => ({ text, moveId: index + 1, lineNumber: index + 1 }))
    }
    if (refusedFile !== null) {
      return refusedFile.text.split(/\r?\n/).map((text, index) => ({ text, moveId: null, lineNumber: index + 1 }))
    }
    if (!stagedProgram) return waitingText === null ? []
      : waitingText.split(/\r?\n/).map((text, index) => ({ text, moveId: null, lineNumber: index + 1 }))
    // WO-2580: a step that is no line of the file has no row.
    const staged = stagedProgramListing(stagedProgram).filter((line) => line.moveId === null || isListedStep(stagedProgram, line.moveId))
    // WO-2680: an opened file lists every line of the file (a posted program
    // and a toolpath list their staged moves, as before).
    const plainFileText = jobName !== null && !jobName.endsWith(' (posted)') && !jobName.endsWith(' (toolpath)')
      && stagedProgram.sourceLines !== undefined
      ? loadedProgramText() : null
    return plainFileText === null ? staged : fileLinesListing(staged, plainFileText.split(/\r?\n/))
  }, [programText, stagedProgram, stagedListingText, refusedFile, waitingText, jobName, t])
  // Full-file modal context is computed only when the listing changes, never
  // on cursor/follow updates. Comment spans are made only for visible rows.
  const listingKinds = useMemo(() => {
    const prepared = !listingShowsStaged ? preparedSourceProgram(programText) : null
    if (prepared?.listingKinds?.length === lines.length) return prepared.listingKinds
    const rawFile = jobName !== null && !jobName.endsWith(' (posted)') && !jobName.endsWith(' (toolpath)')
      && stagedProgram?.sourceLines !== undefined && loadedProgramText() !== null
    return programListingKinds(lines, listingShowsStaged || programText !== null || rawFile || refusedFile !== null
      ? [] : stagedProgram?.program.steps)
  }, [lines, stagedProgram, listingShowsStaged, programText, jobName, refusedFile])
  const listingIndex = useMemo(() => programListingIndex(lines), [lines])
  // WO-3186: the line the refusal names, the way the editor marks a load's refusal.
  const refusedMark = refusedFile?.refusal ? markFromRefusal(refusedFile.refusal) : null
  const refusedRow = refusedMark === null ? -1 : listingIndex.source.get(refusedMark.line) ?? -1
  const stagedRows = useMemo(() => {
    if (stagedListingText === null || programText === null) return null
    const rows = new Set<number>()
    for (const h of lineChanges(programText, stagedListingText).hunks) {
      for (let n = h.afterStart; n < h.afterStart + h.afterCount; n++) rows.add(n)
    }
    return rows
  }, [stagedListingText, programText])
  const runFromContext = stagedProgram ? stagedProgramContext() : null
  // A file's source lines exist even without a LienCAM stock/context envelope.
  const runFromText = programText ?? (stagedProgram ? loadedProgramText() : null)
  const runFromLines = useMemo(() => runFromText?.replace(/\r?\n$/, '').split(/\r?\n/) ?? [], [runFromText])
  const hasProgram = programText !== null || stagedProgram !== null
  // WO-2560: a kept file awaiting offsets has a name but no executable listing.
  // Hide these readouts only while the session's standalone typed line owns
  // the job; absence of text/listing does not identify an MDI line.
  const showProgramReadouts = !standaloneMdiJob()
  // The loaded program's context compared against the LIVE project, LIVE post
  // config, and loaded text: current, project changed, or program changed
  // (never mutates the snapshot).
  // A loaded program may be several megabytes. Hash it only when the text
  // changes; project edits still recompute the manufacturing-intent side.
  const loadedMotionDigest = useMemo(
    () => preparedSourceProgram(programText)?.motionDigest ?? computeMotionDigest(programText ?? ''),
    [programText],
  )
  // WO-396: the comparison re-runs only when something the digest READS moved.
  // `liveProject` is a fresh object on every project replacement (selecting an
  // operation replaces the project to change activeOperationId), and each run
  // re-resolves every section and re-hashes every move; keyed on the identity
  // tuple instead, a tree click costs nothing and a real edit (any of those
  // references replaced) still recomputes the true digest on the next render.
  // The dependency list below IS programIntentIdentity(project, toolLibrary), spelled
  // out (the hook rule wants a literal; a length test pins it); PROGRAM_INTENT_PROJECT_FIELDS in
  // programContext.ts is the single source and its Proxy test pins the read set.
  /** The post dialect this project's MACHINE declares. Identity resolution is
   *  shared with every control and post route, so an unknown or legacy value
   *  is a refusal rather than a guessed dialect (ADR-0003).
   *
   *  It has to be shared by the POST and the COMPARISON, because the post
   *  config is part of the hashed program intent (programContext.ts:517). Post
   *  a program with one dialect and compare it against another and the hashes
   *  can never match, so the panel would report "the project changed" forever
   *  on a program nobody had touched. */
  const controllerResolution = useMemo(
    () => resolveDeclaredController(project.machine),
    [project.machine],
  )
  const postConfigForProject = controllerResolution.ok ? controllerResolution.dialect : null

  const intentIdentity = programIntentIdentity(project, toolLibrary)
  const intentProject = useMemo(
    () => liveProject,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on what the digest reads, not on the project object (WO-396)
    [intentIdentity[0], intentIdentity[1], intentIdentity[2], intentIdentity[3], intentIdentity[4], intentIdentity[5], intentIdentity[6], intentIdentity[7], intentIdentity[8], intentIdentity[9], intentIdentity[10]],
  )
  // WO-398: an unknown fault in the comparison is shown as its own state, never as
  // a plausible 'project changed'. The library throws; the panel stays up and says so.
  const contextComparison = useMemo<ProgramContextComparison | 'comparison-failed'>(() => {
    if (!postConfigForProject) return programContext ? 'comparison-failed' : 'no-context'
    try {
      return preparedSetupLoadComparison(programContext, intentProject, programText, postConfigForProject)?.comparison
        ?? compareProgramContext(programContext, intentProject, programText, postConfigForProject, loadedMotionDigest)
    } catch (err) {
      console.error(controlText('ProgramPanel.text009'), err)
      return 'comparison-failed'
    }
  }, [programContext, intentProject, programText, loadedMotionDigest, postConfigForProject])
  // WO-382: publish the verdict to the store so the cycle log can name the
  // operation an event happened in - only ever for a 'current' context. Keyed on
  // the context too: a re-load of the same text with a fresh snapshot clears the
  // store's verdict and this must re-publish even when the word is unchanged.
  useEffect(() => {
    useMachineControl.getState().setProgramContextVerdict(contextComparison)
  }, [contextComparison, programContext])
  // WO-382: where in the plan the controller is - derived ONLY from the
  // streamer's acked source line (plus the armed start line while nothing has
  // been acked yet) mapped through the verified spans. A stale, foreign or
  // unverifiable program gets nothing: the line-only UI stands, no error.
  const operationHeadline = useMachineControl(s => contextComparison === 'current'
    ? deriveOperationProgress(programContext, programText, {
        phase: s.job.phase === 'streaming' && s.machineState === 'hold' ? 'paused' : s.job.phase,
        ackedSourceLine: s.job.ackedSourceLine, armedFromLine,
      })?.headline ?? null : null)
  const operationProgress = useMemo(
    () =>
      contextComparison === 'current'
        ? deriveOperationProgress(programContext, programText, {
            // A feed hold leaves the streamer 'streaming' (it only stops
            // filling); the machine's own Hold state is what the operator sees.
            phase: job.phase === 'streaming' && machineState === 'hold' ? 'paused' : job.phase,
            ackedSourceLine: job.ackedSourceLine,
            armedFromLine,
          })
        : null,
    [contextComparison, programContext, programText, job.phase, operationHeadline, armedFromLine, machineState],
  )
  const streaming = job.phase === 'streaming' || job.phase === 'paused'
  const operationRow = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const sync = () => {
      if (!operationRow.current || contextComparison !== 'current') return
      const current = useMachineControl.getState()
      const progress = deriveOperationProgress(programContext, programText, {
        phase: current.job.phase === 'streaming' && current.machineState === 'hold' ? 'paused' : current.job.phase,
        ackedSourceLine: current.job.ackedSourceLine, armedFromLine: current.armedFromLine,
      })
      if (progress && operationRow.current.dataset.state !== progress.state) operationRow.current.dataset.state = progress.state
    }
    sync()
    return useMachineControl.subscribe((next, previous) => {
      if (next.job.phase !== previous.job.phase || next.machineState !== previous.machineState) sync()
    })
  })
  const runFromInline = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const sync = () => {
      const phase = useMachineControl.getState().job.phase
      const running = phase === 'streaming' || phase === 'paused'
      const node = runFromInline.current
      if (!node) return
      if (node.hidden !== running) node.hidden = running
      const display = running ? 'none' : ''
      if (node.style.display !== display) node.style.display = display
    }
    sync()
    return useMachineControl.subscribe((next, previous) => { if (next.job.phase !== previous.job.phase) sync() })
  })
  // The post-bound context identifies the exact setup(s) in this loaded
  // program. Only a current context may read the live project's operation
  // estimates; a foreign/stale file has no trustworthy program estimate and
  // the clock says so instead of borrowing some other setup's number.
  const programEstimateMs = useMemo(() => {
    let estimateContext = programContext
    if (estimateContext) {
      if (contextComparison !== 'current') return null
    } else {
      // Geometry controllers intentionally keep programText null. Their
      // verified post context is bound to the exact staged listing beside the
      // store; compare that source text before borrowing live project totals.
      const staged = stagedProgram ? stagedProgramContext() : null
      if (!staged || !postConfigForProject) return null
      try {
        if (compareProgramContext(
          staged.context,
          intentProject,
          staged.text,
          postConfigForProject,
          computeMotionDigest(staged.text),
        ) !== 'current') return null
      } catch {
        return null
      }
      estimateContext = staged.context
    }
    const setupIds = programContextSetups(estimateContext).map(({ setup }) => setup.id)
    const programSetups = setupIds.map((id) => project.setups.find((setup) => setup.id === id))
    if (programSetups.some((setup) => setup === undefined)) return null
    if (programSetups.some((setup) => setup!.operations.some((operation) =>
      operation.enabled
      && operation.status === 'ready'
      && (operation.estimatedCutTimeMs === undefined || operation.estimatedCutTimeMsError !== undefined)))) {
      return null
    }
    const motion = machineCutTimeMotion(machine)
    const total = programSetups.reduce((sum, setup) => sum + setupEnabledCutTimeMs(
      setup!.operations,
      {
        geometry: project.geometry,
        nests: project.nests ?? [],
        rapidRate: machine.rapidRate,
        motion,
        partGrid: { project, setup: setup! },
      },
    ), 0)
    return Number.isFinite(total) && total > 0 ? total : null
  }, [
    contextComparison,
    programContext,
    stagedProgram,
    postConfigForProject,
    intentProject,
    project.setups,
    project.geometry,
    project.nests,
    machine,
  ])

  // WO-2279: context decides whether CAM totals describe this file; it never
  // decides whether the file's own commanded moves can be timed. Keep this
  // separate from programEstimateMs, which also feeds WO-2236's percentage.
  const ownMoveEstimate = useMemo(() => {
    try {
      if (programText !== null) {
        const dialect: 'uccnc' | 'linuxcnc' | 'grbl' | 'generic' = machine.controller === 'uccnc' || machine.controller === 'linuxcnc'
          ? machine.controller : machine.controller === 'grbl' ? 'grbl' : 'generic'
        const workOffsets = Object.fromEntries(Object.entries(offsets).map(([wcs, v]) =>
          [wcs, { x: v[0] ?? 0, y: v[1] ?? 0, z: v[2] ?? 0 }]))
        const reader = {
          dialect, sessionWcs: 'G54' as const, initialPosition: { x: 0, y: 0, z: 0 },
          machineDefinition: machine, machineUnits: 'mm' as const, workOffsets, macroMCodes: 'report' as const,
        }
        const prepared = preparedSourceProgram(programText)
        return prepared?.timingIdentity === setupLoadTimingIdentity(machine, reader)
          ? programRunEstimateFromPrepared(prepared.timing)
          : textProgramRunEstimate(programText, machine, reader)
      }
      return stagedProgram ? stagedProgramRunEstimate(stagedProgram.program.steps, machine) : null
    } catch {
      // Display only: an unplannable file must not affect staging or motion.
      return null
    }
  }, [programText, stagedProgram, machine, offsets])
  // Same source identity as preview; never re-parse on cursor/clock renders.
  const insightText = programText ?? (stagedProgram?.sourceLines ? loadedProgramText() : null)
  const insight = useMemo(() => insightText !== null ? preparedSourceProgram(insightText)?.insight ?? textProgramInsight(insightText)
    : stagedProgram ? stagedProgramInsight(stagedProgram.program.steps, stagedGeometryProgramPath()?.workBounds ?? null) : null,
  [insightText, stagedProgram])
  const resumedEstimate = stagedNumbering !== null || (armedFromLine !== null && armedFromLine > 1)

  // Run-from only arms a program. The global CYCLE START owns motion; close
  // this local review card once that canonical action starts the job.
  useEffect(() => {
    if (!runFromPlan) return
    const sync = () => {
      const current = useMachineControl.getState().job
      if (current.phase !== 'ready' && current.startedAt !== null) setRunFromPlan(null)
    }
    sync()
    return useMachineControl.subscribe(sync)
  }, [runFromPlan])

  // WO-082: any OTHER surface can now arm the program - the transport row's
  // "Re-arm from start" is deliberately outside this panel. This card says
  // "the machine will move to X/Y/Z and start at line N"; once a different arm
  // has replaced that job the card is a false statement about MOTION, so it
  // must not survive one. The arm epoch is the session's own signal that the
  // armed job was replaced.
  const epoch = useSyncExternalStore(subscribeArmEpoch, armEpoch, armEpoch)
  const seenEpoch = useRef(epoch)
  useEffect(() => {
    if (seenEpoch.current === epoch) return
    seenEpoch.current = epoch
    runFromStartPending.current = false
    setRunFromPlan(null)
    setRunFromError(null)
    setRunFromToolAsk(null)
  }, [epoch])

  // WO-051: Back lives in the transport STEP row, but its re-arm uses this
  // existing run-from review surface. Mirror the session event into the same
  // plan/error fields so target, positioning prelude, spindle restart and
  // plunge cautions stay visible before canonical CYCLE START owns motion.
  const externalReview = useSyncExternalStore(subscribeRunFromReview, runFromReview, runFromReview)
  // Operator 2026-09-14 ("A: Flash, all motion off"): Park + clamp parks - motion.
  const estopLatched = useSyncExternalStore(subscribeEstopNeedsReset, estopNeedsReset, () => true)
  const seenReview = useRef(externalReview.revision)
  useEffect(() => {
    if (seenReview.current === externalReview.revision) return
    seenReview.current = externalReview.revision
    if (externalReview.source === 'step-back') {
      setRunFromPlan(externalReview.plan)
      setRunFromError(externalReview.error)
      return
    }
    // A source:null revision is an explicit lifecycle clear, not an event to
    // ignore. ProgramPanel mirrors the external Step Back authority into its
    // local plan/error fields, so stopped/disconnect/reconnect must clear both
    // rendered mirrors as well as the session snapshot.
    setRunFromPlan(null)
    setRunFromError(null)
  }, [externalReview])

  // WO-382: tell the store which program line the armed job starts at, so the
  // operation display and the 'started' log row name the right operation for a
  // mid-program arm. Every setProgram (a full re-load, cancel, re-arm from top)
  // resets it to null; only an actual mid-program arm sets it.
  useEffect(() => {
    const line = runFromPlan?.startLine ?? (toolChange?.step === 'ready' ? toolChange.resumeLine : null)
    if (line !== null && line !== undefined) useMachineControl.getState().setArmedFromLine(line)
  }, [runFromPlan, toolChange])
  // WO-382: the recovery review names the operation the armed start sits in.
  const runFromOperation = useMemo(
    () =>
      runFromPlan && contextComparison === 'current'
        ? deriveOperationProgress(programContext, programText, {
            phase: 'ready',
            ackedSourceLine: 0,
            armedFromLine: runFromPlan.startLine,
          })?.operationLabel ?? null
        : null,
    [runFromPlan, contextComparison, programContext, programText],
  )

  // The owner 11-20: what a run-from start does first is said in the console (at most three lines) when
  // the box opens; the box itself keeps one line and the prompt.
  const runFromSaid = useRef<RunFromLinePlan | null>(null)
  useEffect(() => {
    if (!runFromPlan || streaming) { if (!runFromPlan) runFromSaid.current = null; return }
    if (runFromSaid.current === runFromPlan) return
    runFromSaid.current = runFromPlan
    const control = useMachineControl.getState()
    const toolSaid = runFromPlan.tool
      ? ' ' + controlText('ProgramPanel.text106', { value1: String(runFromPlan.tool.number), value2: ' ', value3: String(runFromPlan.tool.changedOnLine), value4: activeTool !== null && activeTool > 0 && activeTool !== runFromPlan.tool.number
        && runFromPlan.tool.changedOnLine < runFromPlan.startLine
        ? controlText('ProgramPanel.text105', { value1: String(activeTool) })
        : '' })
      : ''
    const operation = runFromOperation ? ' ' + controlText('ProgramPanel.text104', { value1: runFromOperation }) : ''
    control.pushConsole('rx', `${controlText('ProgramPanel.runFromLineTitle', { line: String(runFromPlan.startLine), tool: '' })}: ${runFromLines[runFromPlan.startLine - 1] ?? ''}.${operation}${toolSaid}`, 'info')
    const resume = controlText('ProgramPanel.text107', { value1: resumeAxis(runFromPlan.resumePosition.x, units), value2: ' ', value3: resumeAxis(runFromPlan.resumePosition.y, units), value4: ' ', value5: resumeAxis(runFromPlan.resumePosition.z, units, runFromPlan.zRest) })
    control.pushConsole('rx', `${resume}. ${controlText('ProgramPanel.runFromFirst')} ${runFromPlan.prelude.join(' ')}`, 'info')
    if (runFromPlan.warnings.length > 0) control.pushConsole('rx', runFromPlan.warnings.join(' '), 'warn')
  }, [runFromPlan, streaming, runFromOperation, runFromLines, activeTool, units])

  const inputRequestEpoch = useRef(0)
  const preparingSetup = useRef<AbortController | null>(null)
  const cancelSetupPreparation = () => {
    inputRequestEpoch.current++
    preparingSetup.current?.abort()
    preparingSetup.current = null
    invalidateSetupLoadPreparation()
  }
  useEffect(() => () => { preparingSetup.current?.abort(); invalidateSetupLoadPreparation() }, [])

  const applyProgram = (
    name: string,
    text: string,
    save = true,
    context: ProgramContextV1 | null = null,
    runThroughOffsetChanges = false,
    // WO-2833: the editor's Apply of the loaded program is not a new Load - a refused edit keeps it.
    editsLoadedProgram = false,
    preparedTransfer?: PreparedTransferLoad,
  ): { door: 'text' | 'program'; ok: boolean; pending?: boolean; reason: string | null } => {
    cancelSetupPreparation()
    // WO-1335: THE FILE DOOR IS CHOSEN BY THE CONTROLLER, in the same place and
    // for the same reason `loadFromSetup` chooses the setup door.
    //
    // Operator, 2026-09-11, at the machine: "A CNC control software that cannot load
    // the most standard file format for controlling a CNC is not complete." On
    // his AXBB-E this function used to hand posted text to a controller with no
    // interpreter: nothing staged, no console line, and the program loaded
    // before it stayed loaded. A geometry controller now gets the file
    // INTERPRETED into the staged program it does run.
    //
    // A file loaded this way has no line list (nothing is streaming lines) and
    // no source-line streamer. The geometry route publishes its accepted staged
    // moves for the read-only list and controller-id highlight; lint / skipped
    // chips still describe source lines that are not being streamed, so `meta`
    // is cleared exactly as the toolpath door clears it.
    // WO-1977: the session picks the door - including the interpreter for a
    // file this controller's own text reader refuses but its program route
    // can run (a CAM-posted file on "Simulate LienCNC").
    setLoadErrorState(null)
    const outcome = loadGcodeFile(name, text, context, { runThroughOffsetChanges, editsLoadedProgram, preparedTransfer })
    if (outcome.door === 'program') {
      setMeta(null)
      setRunFromPlan(null)
      setRunFromError(null)
      if (save && outcome.pending) saveAfterLoad.current = { id: sessionLoadOutcome()!.id, name, text }
      else if (save && outcome.ok) void saveProgram(name, text).then(refreshRecent)
      return { door: 'program', ok: outcome.ok, pending: outcome.pending, reason: outcome.reason }
    }
    const load = outcome.load
    // WO-2464: comments are read the way the ACTIVE controller reads them (a LinuxCNC post's ';' is valid
    // RS274NGC); an undeclared controller keeps the GRBL reading.
    const activeDialect = resolveDeclaredController(machine)
    const commentStyle = (activeDialect.ok ? activeDialect.dialect : GRBL_CONFIG).capabilities.comment
    const lint = preparedTransfer?.sourceText === text && preparedTransfer.commentStyle === commentStyle
      && preparedTransfer.parserIdentity === setupLoadParserIdentity()
      ? preparedTransfer.lint : lintGcode(text, { commentStyle })
    setMeta({ load, lint })
    setLoadError(null)
    setRunFromPlan(null)
    setRunFromError(null)
    if (save) void saveProgram(name, text).then(refreshRecent)
    // The text door always takes the text; a line its checks stop at is the
    // readiness reason ("Line N: ..."), which the editor marks.
    const readiness = useMachineControl.getState().programReadiness
    return { door: 'text', ok: true, reason: readiness.ready ? null : readiness.reason }
  }

  // Plan a mid-program start. Takes the line explicitly so a per-line gesture
  // can plan in one action: setRunFromLine is async, so reading it back here
  // would plan the PREVIOUS target.
  //
  // WO-082: line 1 is no longer a dead end. armProgramFromLine routes a
  // "that IS the program start" refusal to a normal arm-from-the-top, so the
  // operator who types 1 gets an armed program instead of "use Start instead"
  // next to a Start they had no way to reach.
  // WO-087: async because routing to an arm-from-the-top may first have to
  // reset the controller. The refusal still lands in the same field.
  // WO-414 batch 3 (R14 Approve): the "armed from the beginning" advice is a
  // console line the moment it arises, not a box under the bar that never
  // cleared on its own. R13: a refusal is ALSO written to the console.
  //
  // WO-2810 (Operator 10-14): "we can inform and pause for confirmations they
  // understand, but we don't want hard blockers." When the line's tool is not
  // the last known one, ONE pop-up comes first and nothing is armed until the
  // operator answers it: run the program's tool change first, or start now.
  const planRunFrom = async (line: number | '' = runFromLine, toolChoice?: RunFromLineToolChoice) => {
    runFromStartPending.current = false
    const hadArm = runFromPlan !== null || useMachineControl.getState().armedFromLine !== null
    setRunFromError(null)
    setRunFromPlan(null)
    setRunFromToolAsk(null)
    if (line === '' || !runFromText) return
    setRunFromLine(line)
    if (toolChoice === undefined) {
      const check = runFromLineToolCheck(line)
      if (check !== null) {
        setRunFromToolAsk({ ...check, line, hadArm })
        return
      }
    }
    const armed = await armProgramFromLine(line, toolChoice)
    if (!armed.ok) {
      setRunFromError(armed.reason)
      useMachineControl.getState().pushConsole('tx', controlText('ProgramPanel.text010', { value1: String(line), value2: String(armed.reason) }), 'error')
      return
    }
    if (armed.from === 'top') {
      useMachineControl.getState().pushConsole(
        'tx',
        controlText('ProgramPanel.text011', { value1: String(line) }) +
          controlText('ProgramPanel.text012'),
        'info',
      )
      return
    }
    // The text door's tool change runs now; its card arms the line after it.
    if (armed.from === 'toolChange') return
    setRunFromPlan(armed.plan)
  }

  // WO-2810: Cancel on the tool pop-up sends nothing. A line armed before it
  // was asked is put back to the whole program, as the plan's own Cancel does.
  const cancelRunFromToolAsk = () => {
    runFromStartPending.current = false
    const ask = runFromToolAsk
    setRunFromToolAsk(null)
    if (ask?.hadArm) restageLoadedProgram()
  }

  const cancelRunFrom = () => {
    runFromStartPending.current = false
    restageLoadedProgram()
    setRunFromPlan(null)
    setRunFromError(null)
  }

  // Read the current field even while the tool question is open. Taking the
  // request consumes the draft, so a later resume continues the selected job.
  useLayoutEffect(() => registerCycleStartLineRequest(() => {
    if (!runFromToolAsk && !runFromStartPending.current) return null
    return {
      line: runFromLine,
      dismiss: () => {
        runFromStartPending.current = false
        setRunFromToolAsk(null)
        setRunFromLine('')
        setRunFromPlan(null)
        setRunFromError(null)
      },
    }
  }))

  // WO-1506: the shared decode-and-diagnose step both raw-program entry
  // points (file, recent) call before applyProgram. `loadFromFile` already
  // did this; `loadFromRecent` called applyProgram with no context at all,
  // dropping a verified setup block loading the exact same bytes back from
  // Recent. A rejection reason now also reaches the operator's own console,
  // not only devtools - matching how this file already reports other
  // load-time refusals (e.g. `planRunFrom` above).
  const decodeProgramContext = (text: string): ProgramContextV1 | null => {
    const imported = importProgramContextFromGcode(text)
    if (imported.warning) {
      console.warn(controlText('ProgramPanel.text013', { value1: String(imported.warning) }))
      useMachineControl.getState().pushConsole('rx', imported.warning, 'warn')
    }
    return imported.context
  }

  const loadFromRecent = (id: string) => {
    cancelSetupPreparation()
    const epoch = inputRequestEpoch.current
    const sessionCurrent = captureSetupLoadPreparation()
    const entry = recent.find((r) => r.id === id)
    if (!entry) return
    void readProgram(id).then((text) => {
      if (epoch !== inputRequestEpoch.current || !sessionCurrent()) return
      if (text !== null) applyProgram(entry.name, text, false, decodeProgramContext(text))
      else reportLoadPreparationRefusal(entry.name, controlText('ProgramPanel.text014'))
    })
  }

  // An operator Load or Open file always starts clean: a staged edit of the
  // program being replaced is dropped and the console says so - even when the
  // new file's text is identical or it is the same file opened again (machine
  // seat desk kit note, 10-07 1:25 AM). The effect above stays the backstop for
  // loads from elsewhere (Send to Control).
  // The project a Load setup read (review 10-07, sixth): a setup staged from its
  // toolpaths has no program text, so the editor posts it - from THIS snapshot
  // (project state is immutable, so the reference is the loaded revision), never
  // from a project regenerated since. Bound to the staged program it produced.
  const loadedSetupSource = useRef<{ project: Project; toolLibrary: Tool[]; setupIds: string; runThrough: boolean } | null>(null)
  const stagedSetupIds = (staged: typeof stagedProgram) => (staged?.setups ?? []).map((x) => x.setupId ?? '').join('|')
  const currentSetupSource = () => ({ project: useCamStore.getState().project, toolLibrary: useCamStore.getState().toolLibrary })
  const rememberLoadedSetupSource = (source: { project: Project; toolLibrary: Tool[] }, ids: readonly string[], ok: boolean, runThrough = false) => {
    // A failed Load leaves the loaded program in place, so it leaves its source too (review 10-07, seventh).
    if (ok) loadedSetupSource.current = { ...source, setupIds: ids.join('|'), runThrough }
  }

  const dropStagedEditForLoad = (incoming: string) => {
    if (!editing) return
    if (editing.text !== editing.base) {
      useMachineControl.getState().pushConsole('tx', ed('control.stagedDropped', { old: editing.name, now: incoming }), 'warn')
    }
    setEditing(null)
    setEditorOpen(false)
  }

  const loadFromSetup = async (setupId: string) => {
    cancelSetupPreparation()
    const preparation = new AbortController()
    preparingSetup.current = preparation
    const finishActivity = beginSetupLoadActivity(preparation.signal)
    let stopWatchingInputs = () => {}
    try {
    const sessionCurrent = captureSetupLoadPreparation()
    const requestCurrent = () => !preparation.signal.aborted && preparingSetup.current === preparation && sessionCurrent()
    dropStagedEditForLoad(useCamStore.getState().project.setups.find((x) => x.id === setupId)?.name ?? setupId)
    const st = useCamStore.getState()
    const setup = st.project.setups.find((s) => s.id === setupId)
    if (!setup) {
      reportLoadPreparationRefusal(setupId, controlText('ProgramPanel.text015'))
      return
    }
    // WO-2332, late QA 11-27: a reopened project's model references are checked here, as Post
    // Process checks them on open. Without it Send to Control and Load ▸ Setup refused every
    // setup with a modeled hole or face until Post had been opened once.
    if (st.modelRefsVerifiedSinceLoad !== true) {
      await useCamStore.getState().verifyModelReferences()
      if (!requestCurrent()) return
    }
    // WO-1267: THE DOOR IS CHOSEN BY THE CONTROLLER, ONCE, HERE.
    //
    // A controller with no G-code interpreter (Operator's AXBB-E) cannot be given
    // text at all, so posting one for it produced an empty armed job and a
    // "Re-arm from start" that was lit and did nothing. Its setups go through
    // the toolpath door instead - the door WO-1019 built and left without a
    // handle. Everything below this line is the TEXT route and is unchanged:
    // a controller that runs G-code still posts, still binds a program
    // context, still gets its line list and its run-from-line.
    if (controllerNeedsToolpathProgram()) {
      const loaded = await loadSetupToolpathProgram(setupId)
      // After the load: Load recomputes outdated operations, so the revision it staged is
      // the project as it stands now (review 10-07, eighth).
      rememberLoadedSetupSource(currentSetupSource(), [setupId], loaded.ok)
      // A toolpath program has no TEXT, so it has no lint findings and no line
      // count - `meta` is what the lint/skipped chips read, and leaving the
      // previous program's there would describe a program that is no longer
      // loaded. The session's own readiness sentence is what says what happened.
      setMeta(null)
      setRunFromPlan(null)
      setRunFromError(null)
      return
    }
    // WO-3125: post once in the worker before staging. The store consumes
    // its canonical currentness only while the detached raw/ABA witness holds.
    // Recomputed operations retire that snapshot and receive a fresh post.
    const capturePreparation = () => {
      const freshState = useCamStore.getState()
      const projectForPost = { ...freshState.project, toolLibrary: freshState.toolLibrary }
      const resolution = resolveDeclaredController(projectForPost.machine)
      if (!resolution.ok) {
        throw new Error(resolution.reason)
      }
      const target = controlMachine(freshState)
      const workOffsets = Object.fromEntries(Object.entries(useMachineControl.getState().offsets).map(([wcs, v]) =>
        [wcs, { x: v[0] ?? 0, y: v[1] ?? 0, z: v[2] ?? 0 }]))
      const dialect = target.controller === 'uccnc' || target.controller === 'linuxcnc'
        ? target.controller : target.controller === 'grbl' ? 'grbl' : 'generic'
      const parserIdentity = setupLoadParserIdentity()
      const postIdentity = JSON.stringify(resolution.dialect)
      const generation = freshState.control.sessionGeneration
      const captureInputs = (state: ReturnType<typeof useCamStore.getState>) => {
        const currentPost = resolveDeclaredController(state.project.machine)
        return {
          project: state.project,
          toolLibrary: state.toolLibrary,
          setupId,
          machine: controlMachine(state),
          post: currentPost.ok ? currentPost.dialect : resolution.dialect,
          modelRefsVerifiedSinceLoad: state.modelRefsVerifiedSinceLoad,
          parserIdentity: setupLoadParserIdentity(),
        }
      }
      const inputWitness = observeSetupLoadInputs(captureInputs(freshState))
      // Observe raw store writes as well as immutable reference replacements,
      // but invalidate only a value this request actually reads.  The witness is
      // sticky so an observed edit-away/edit-back cannot launder an old worker
      // result into adoption.
      const inputsChanged = (recheck = false) => inputWitness.changed(captureInputs(useCamStore.getState()), recheck)
      stopWatchingInputs()
      stopWatchingInputs = useCamStore.subscribe(() => { inputsChanged() })
      return { freshState, projectForPost, resolution, target, parserIdentity, postIdentity, generation, inputsChanged,
        message: { request: {
          project: projectForPost, setupId, post: resolution.dialect,
          modelRefsVerifiedSinceLoad: freshState.modelRefsVerifiedSinceLoad, machine: target,
          reader: { dialect, sessionWcs: 'G54', initialPosition: { x: 0, y: 0, z: 0 },
            machineDefinition: target, machineUnits: 'mm', workOffsets, macroMCodes: 'report' },
          tables: setupLoadParserTables(),
        }, messages: { ...sourceMessages, ...i18n.getResourceBundle(i18n.language, 'console-and-operator-messages') } } satisfies SetupLoadMessage }
    }
    let snapshot: ReturnType<typeof capturePreparation> | undefined
    let prepared: Awaited<ReturnType<typeof prepareSetupLoadOffThread>>
    let preparedBeforeStaging: typeof prepared | undefined
    let preparedTransfer: PreparedTransferLoad | undefined
    try {
      const staging = await useCamStore.getState().stageOperationsForEmission(setupId, undefined, async () => {
        await yieldSetupLoadTask()
        if (!requestCurrent()) throw new DOMException('Aborted', 'AbortError')
        snapshot = capturePreparation()
        preparedBeforeStaging = await prepareSetupLoadOffThread(snapshot.message, preparation.signal)
        if (!requestCurrent() || snapshot.inputsChanged()) throw new DOMException('Aborted', 'AbortError')
        return new Map(preparedBeforeStaging.freshness)
      }, (_entry, message) => useMachineControl.getState().pushConsole('rx', message, 'info'))
      if (!requestCurrent()) return
      // Staging and the request's one detached raw/ABA witness are both required,
      // but they do not need to monopolize the same renderer task.
      await yieldSetupLoadTask()
      if (!requestCurrent()) return
      // The exact project view the post resolves tools/stocks from - read AFTER
      // recomputation, or reuse the fenced worker snapshot when no input changed.
      if (!snapshot || staging.recomputed.length || snapshot.inputsChanged()) {
        snapshot = capturePreparation()
        preparedBeforeStaging = undefined
      }
      prepared = preparedBeforeStaging ?? await prepareSetupLoadOffThread(snapshot.message, preparation.signal)
      const { target, parserIdentity, inputsChanged } = snapshot
      await yieldSetupLoadTask()
      if (!requestCurrent() || inputsChanged() || parserIdentity !== setupLoadParserIdentity()) return
      if (prepared.posted.ok && prepared.posted.combined) {
        const sourceText = prepared.posted.combined.gcode
        const activeDialect = resolveDeclaredController(target)
        preparedTransfer = await prepareTransferLoadOffThread({ sourceText,
          stagedText: setupLoadStagedText(sourceText), simulator: setupLoadSimulatorInput(), tables: setupLoadParserTables(),
          commentStyle: (activeDialect.ok ? activeDialect.dialect : GRBL_CONFIG).capabilities.comment,
        }, preparation.signal, { ...sourceMessages, ...i18n.getResourceBundle(i18n.language, 'console-and-operator-messages') }, prepared)
        prepared = preparedTransfer.sourceResult ?? prepared
        await yieldSetupLoadTask()
        if (!requestCurrent() || inputsChanged() || parserIdentity !== setupLoadParserIdentity()) return
        freezeSetupSimulator(preparedTransfer)
        await yieldSetupLoadTask()
        if (!requestCurrent() || inputsChanged() || parserIdentity !== setupLoadParserIdentity()) return
        await prepareSetupTransferAdoption(preparedTransfer, preparation.signal)
        await yieldSetupLoadTask()
        await prepareProgramContextAdoption(sourceText, preparation.signal)
        await yieldSetupLoadTask()
      }
      // WO-3292: the full raw/ABA scan of the read-set takes its own task. The
      // store subscription (a full scan per publication) stays live until the
      // commit task below, which rechecks the same intent references.
      if (!requestCurrent() || (snapshot && snapshot.inputsChanged())) return
      await yieldSetupLoadTask()
    } catch (error) {
      if (!requestCurrent() || (error instanceof DOMException && error.name === 'AbortError')) return
      // A failed preparation has adopted nothing and leaves the current file.
      reportLoadPreparationRefusal(setup.name, error instanceof Error ? error.message : String(error))
      return
    }
    // The commit's own store writes (its tool-table fill) are not inputs.
    stopWatchingInputs()
    if (!snapshot) return
    const { projectForPost, resolution, parserIdentity, postIdentity, generation, inputsChanged } = snapshot
    const now = useCamStore.getState()
    const currentPost = resolveDeclaredController(now.project.machine)
    if (!requestCurrent() || inputsChanged(true) || now.control.sessionGeneration !== generation
      || parserIdentity !== setupLoadParserIdentity() || !currentPost.ok
      || postIdentity !== JSON.stringify(currentPost.dialect)) return
    const result = prepared.posted
    if (!result.ok || !result.combined) {
      const firstErrors = result.diagnostics
        .filter((d) => d.level === 'error')
        .slice(0, 3)
        .map((d) => d.message)
        .join(' ')
      reportLoadPreparationRefusal(setup.name,
        controlText('ProgramPanel.text017', { value1: String(setup.name), value2: String(firstErrors || controlText('ProgramPanel.text016')) }) +
          controlText('ProgramPanel.text018'),
      )
      return
    }
    if (!result.combined.operationSpans) {
      reportLoadPreparationRefusal(setup.name, controlText('ProgramPanel.text019'))
      return
    }
    if (!prepared.context || !prepared.analysis) throw new Error('Setup preparation omitted its source facts.')
    publishSetupLoadAnalysis(prepared.analysis)
    const { gcode } = result.combined
    adoptSetupLoad(() => applyProgram(controlText('ProgramPanel.text020', { value1: String(setup.name) }), gcode, true, prepared.context, false, false, preparedTransfer))
    const adoptedContext = useMachineControl.getState().programContext
    // Binding uses the captured intent revision; tool-table persistence changes
    // only the four non-posted machine fields (checked by the consumer).
    if (adoptedContext && useMachineControl.getState().programText === result.combined.gcode) {
      bindSetupLoadComparison(prepared, adoptedContext, projectForPost, resolution.dialect)
    }
    } finally { stopWatchingInputs(); preparation.abort(); finishActivity() }
  }

  // WO-1323: EVERY SETUP, IN PROJECT ORDER, AS ONE PROGRAM.
  //
  // Item 5.5's third run - "both setups, ONE posted program: does the machine
  // SWITCH between them mid-program" - had no entry point at all: this menu
  // offered setups singly and `loadFromSetup` loads exactly one. The session
  // plans the program as one stage per setup and switches the frame at each
  // boundary once the outgoing setup's retract has been reported reached.
  //
  // OFFERED ONLY ON THE GEOMETRY ROUTE, and only with more than one setup to
  // combine. A G-code controller already has the Post Process modal's combined
  // program for this, and offering a second, differently-built answer to the
  // same question from the operator's Load menu is how two routes to one
  // machine start disagreeing about what the part is.
  //
  // WO-1329, Operator FROM THE MACHINE 2026-09-11: "The conditions for whether it
  // continues through G54 into G55 versus not should realistically only depend
  // on whether the tool changes between those setups... I would recommend that
  // the checkbox be ON by default." So this box is on when the panel opens, it
  // is a property of THIS load and nothing else (not the project, not the
  // machine), and turning it off gives WO-1323's hold at every boundary. It
  // cannot make a tool-change program continuous: WO-1330 makes that boundary a
  // tool-change SEQUENCE the operator works inside, and the box does not decide
  // it - the load line says so in as many words.
  const loadFromAllSetups = async () => {
    cancelSetupPreparation()
    const ids = useCamStore.getState().project.setups.map((s) => s.id)
    dropStagedEditForLoad(useCamStore.getState().project.setups.map((x) => x.name).join(', '))
    const loaded = await loadSetupsToolpathProgram(ids, { runThrough: continueThroughSetups })
    rememberLoadedSetupSource(currentSetupSource(), ids, loaded.ok, continueThroughSetups)
    setMeta(null)
    setRunFromPlan(null)
    setRunFromError(null)
  }
  const canLoadAllSetups = setups.length > 1 && controllerCanRunToolpathProgram()
  const [continueThroughSetups, setContinueThroughSetups] = useState(true)

  // WO-381: a LienCAM-exported file may carry its setup information as a
  // comment-only LCX1 block after program end. Recover it from the RAW text
  // (before the streamer strips comments) and bind it exactly as a direct load
  // would; on any refusal the file loads as an ordinary no-context program with
  // one advisory warning - the chip then reads 'No setup information'.
  const loadFromFile = (file: File) => {
    cancelSetupPreparation()
    const epoch = inputRequestEpoch.current
    const sessionCurrent = captureSetupLoadPreparation()
    dropStagedEditForLoad(file.name)
    void file.text().then((text) => {
      if (epoch !== inputRequestEpoch.current || !sessionCurrent()) return
      applyProgram(file.name, text, true, decodeProgramContext(text))
    })
  }

  // WO-1335 / WO-2651: a program sent from the Post Process screen goes through
  // the SAME load an opened file does - the door, the checks, the console line.
  const applyProgramRef = useRef(applyProgram)
  applyProgramRef.current = applyProgram
  useEffect(() => {
    const take = () => {
      const sent = takeProgramForControl()
      if (!sent) return
      // A hand-edited post carries its setup information through the edit.
      const context = sent.base !== undefined && sent.base !== sent.text
        ? programContextForEdit(sent.base, sent.text)
        : decodeProgramContext(sent.text)
      applyProgramRef.current(sent.name, sent.text, true, context)
    }
    take()
    return subscribeProgramForControl(take)
    // decodeProgramContext reads only the console store; mount-once is the point.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // M3 B7: a setup sent from another workspace (Send to Control) loads through Load ▸ Setup.
  const loadFromSetupRef = useRef(loadFromSetup)
  useEffect(() => { loadFromSetupRef.current = loadFromSetup })
  useEffect(() => {
    const take = () => {
      const setupId = takeSetupForControl()
      if (setupId !== null) void loadFromSetupRef.current(setupId)
    }
    // taken once the panel has settled: a load started during its first mount is cancelled
    // with that mount (the panel cancels a preparation it leaves behind)
    let timer = setTimeout(take)
    const stop = subscribeSetupForControl(() => { clearTimeout(timer); timer = setTimeout(take) })
    return () => { clearTimeout(timer); stop() }
  }, [])

  // ---- WO-2651: EDIT THE LOADED PROGRAM ----
  //
  // Operator ruling, 2026-10-06: "Edit at post processor stage, or on control screen."
  // Apply re-reads the edited text through `applyProgram` - the load path an
  // opened file takes - so the listing, the 3D preview, the tool list,
  // run-from-line and the tool-change stops all follow the edited text, on
  // every controller (text door: simulator, GRBL, LinuxCNC; file door: the
  // UCCNC bridge). While a program runs or is held the controller holds it, so
  // nothing is applied under it and the editor is read-only: a real cannot
  // (rule 11).
  //
  // Amendment (Operator ruling, 10-06 ~11:00 PM CT): "what I don't wanna do is add more UI
  // elements for editing." So there is no Edit button: a right-click on a
  // listing line opens the line menu - Run from here (the existing plan),
  // Insert line (an inline field in the listing), Find / Replace and Go to line
  // (the editor over the preview, with that tool open). Edits are STAGED; the
  // one compact Apply / Discard place in the controls row shows only while
  // there are staged edits.
  const stagedEdits = editing !== null && editing.text !== editing.base
  const editingText = editorOpen ? editing?.text ?? null : null
  useEffect(() => {
    if (editingText === null) return
    const timer = setTimeout(() => setLiveMarks(readerMarks(editingText, machine)), 250)
    return () => clearTimeout(timer)
  }, [editingText, machine])
  const editorMarks = useMemo(() => {
    const refused = editing?.refusal && editing.refusal.text === editing.text ? [editing.refusal.mark] : []
    return [...refused, ...liveMarks.filter((m) => !refused.some((r) => r.line === m.line))]
  }, [editing, liveMarks])
  const stagedSummary = useMemo(
    () => (editing && editing.text !== editing.base ? describeEdit(editing.base, editing.text) : null),
    [editing],
  )
  // A program loaded in its place (another file, a setup, Apply itself) ends
  // an edit of the old one only when nothing is staged; staged edits stay
  // until Apply or Discard - but only while that program is still the one
  // loaded. A DIFFERENT program loaded drops the old program's edit and says
  // so: Apply must never load or run the program the operator replaced
  // (machine seat desk kit 10-07 12:50 AM, RED 1).
  useEffect(() => {
    if (!editing) return
    const loaded = loadedProgramText()
    const replaced = loaded !== null
      ? loaded !== editing.base && loaded !== editing.text
      : (job.name ?? 'program') !== editing.name
    if (replaced) {
      if (editing.text !== editing.base) {
        useMachineControl.getState().pushConsole('tx', ed('control.stagedDropped', { old: editing.name, now: job.name ?? 'program' }), 'warn')
      }
      setEditing(null)
      setEditorOpen(false)
      return
    }
    if (!stagedEdits && !editorOpen) setEditing(null)
  }, [job.name, programText, stagedProgram]) // eslint-disable-line react-hooks/exhaustive-deps

  // A run started with edits still staged runs the loaded program, not the
  // staged one; say so once per run (machine seat desk kit note, 10-07 1:25 AM).
  const phaseBeforeRun = useRef(job.phase)
  useEffect(() => {
    const before = phaseBeforeRun.current
    phaseBeforeRun.current = job.phase
    // A START leaves 'ready' for a run phase (a fast job can go straight to
    // 'complete'); a resume is paused -> streaming and does not repeat this.
    const started = job.phase === 'streaming' || job.phase === 'paused' || job.phase === 'complete' || job.phase === 'failed'
    if (before !== 'ready' || !started || !stagedEdits || !stagedSummary) return
    useMachineControl.getState().pushConsole('tx', ed('control.stagedNotRun', { summary: stagedSummary }), 'warn')
  }, [job.phase]) // eslint-disable-line react-hooks/exhaustive-deps

  /** The text to edit: the loaded program's, or - for setups staged from
   *  their toolpaths, which have none - the same setups posted for this
   *  machine's controller, exactly as Load setup posts one. */
  const textToEdit = (): { text: string; note: string | null; context: ProgramContextV1 | null } | { refused: string } => {
    const loaded = loadedProgramText()
    if (loaded !== null) {
      return { text: loaded, note: null, context: useMachineControl.getState().programContext ?? stagedProgramContext()?.context ?? null }
    }
    const st = useCamStore.getState()
    const snap = loadedSetupSource.current
    const source = snap && stagedProgram && snap.setupIds === stagedSetupIds(stagedProgram) ? snap : { project: st.project, toolLibrary: st.toolLibrary }
    const projectForPost = { ...source.project, toolLibrary: source.toolLibrary }
    const resolution = resolveDeclaredController(projectForPost.machine)
    if (!resolution.ok) return { refused: resolution.reason }
    // By setup id - two setups may share a display name (review 10-07); a name is the
    // fallback only for a record without an id.
    const chosen = (stagedProgram?.setups ?? []).flatMap((staged) => projectForPost.setups
      .filter((s) => (staged.setupId ? s.id === staged.setupId : s.name === staged.setupName)).slice(0, 1))
    if (chosen.length === 0) return { refused: ed('control.editNothingTip') }
    const posted = postProject(projectForPost, chosen, resolution.dialect, {
      mode: 'combined',
      pauseBetweenSetups: false,
      baseName: 'control',
      ext: 'nc',
      modelRefsVerifiedSinceLoad: st.modelRefsVerifiedSinceLoad,
    })
    if (!posted.ok || !posted.combined) {
      const firstError = posted.diagnostics.find((d) => d.level === 'error')?.message ?? controlText('ProgramPanel.text016')
      return { refused: firstError }
    }
    // The setup information Load setup binds to the same post (item 9).
    const freshSetup = chosen.length === 1 ? chosen[0] : null
    const context = freshSetup && posted.combined.operationSpans
      ? buildProgramContext(projectForPost, freshSetup, resolution.dialect, posted.combined.gcode, posted.combined.operationSpans)
      : null
    return { text: posted.combined.gcode, note: ed('control.postedForEdit', { controller: resolution.dialect.label }), context }
  }

  /** The edit in progress, started from the loaded program if there is none. */
  const ensureEditing = (): NonNullable<typeof editing> | null => {
    if (editing) return editing
    const source = textToEdit()
    if ('refused' in source) {
      setLoadError(ed('control.postRefused', { reason: source.refused }))
      return null
    }
    if (source.note) useMachineControl.getState().pushConsole('tx', source.note, 'info')
    const started = { name: job.name ?? 'program', base: source.text, text: source.text, context: source.context, refusal: null, note: source.note }
    setLiveMarks([])
    setEditing(started)
    return started
  }

  /** Open the editor over the preview, at a LISTING line (mapped into the
   *  edit's numbering) and with a tool open. */
  const openEditor = (listed: number | null = null, tool: GcodeEditorToolRequest['kind'] | null = null) => {
    const current = ensureEditing()
    if (!current) return
    setInsertAfter(null)
    setEditorOpen(true)
    const line = listed === null ? null : editLineOf(current, listed)
    if (line !== null) setEditorJump({ line, seq: nextEditorSeq() })
    if (tool !== null && (tool !== 'insert' || line !== null)) setEditorTool({ kind: tool, line: line ?? undefined, seq: nextEditorSeq() })
  }

  /** A line of the loaded program, in the staged text's numbering: every
   *  change wholly above it moves it by what that change added or removed. */
  const stagedLineOf = (current: NonNullable<typeof editing>, loadedLine: number): number => {
    let shift = 0
    for (const h of lineChanges(current.base, current.text).hunks) {
      const above = h.beforeCount === 0 ? h.beforeStart <= loadedLine : h.beforeStart + h.beforeCount - 1 < loadedLine
      if (above) shift += h.afterCount - h.beforeCount
    }
    return loadedLine + shift
  }

  /** A listing line's program line, in the edit's numbering. A text listing
   *  with staged edits shows the staged text itself; otherwise the listing
   *  shows the loaded program, whose numbers the staged text has moved. */
  const editLineOf = (current: NonNullable<typeof editing>, listed: number): number =>
    programText !== null && listingShowsStaged ? listed : stagedLineOf(current, listed)

  /** Insert line, from the listing's inline field: stage `line` after the
   *  program's line `after` (listing numbering). */
  const stageInsertedLine = (after: number, line: string) => {
    if (programRunsOrHolds(useMachineControl.getState())) return
    const current = ensureEditing()
    if (!current) return
    const at = editLineOf(current, after)
    const rows = current.text.split(/\r?\n/)
    rows.splice(Math.min(Math.max(0, at), rows.length), 0, line)
    setEditing({ ...current, text: withLineEndingsOf(current.base, rows.join('\n')) })
  }

  const applyEdit = () => {
    if (!editing || programRunsOrHolds(useMachineControl.getState()) || editing.text === editing.base) return
    const summary = describeEdit(editing.base, editing.text)
    // Item 9: the program's setup information follows the edit (its spans
    // moved, its digest the edited text's) rather than being dropped.
    const context = programContextForEdit(editing.base, editing.text, editing.context)
    // A comment cannot revoke the loaded program's run-through choice (review 10-07, ninth).
    const snap = loadedSetupSource.current
    // The loaded program's own record first (it survives every Apply - review 10-07, tenth);
    // a setup load through the toolpath queue keeps it on the snapshot instead.
    const runThrough = loadedProgramRunsThroughOffsetChanges()
      || (!!snap && !!stagedProgram && snap.setupIds === stagedSetupIds(stagedProgram) && snap.runThrough)
    const outcome = applyProgramRef.current(editing.name, editing.text, true, context, runThrough, true)
    if (outcome.pending) return
    if (outcome.door === 'program' && !outcome.ok) {
      // Refused whole: the program loaded before is still the loaded one.
      useMachineControl.getState().pushConsole('tx', ed('control.refused', { reason: outcome.reason ?? '' }), 'error')
      setEditing({ ...editing, refusal: { text: editing.text, mark: markFromRefusal(outcome.reason ?? '') } })
      setEditorOpen(true)
      return
    }
    useMachineControl.getState().pushConsole('tx', ed('control.edited', { summary }), 'info')
    const lineReason = outcome.reason !== null && /^line \d+/i.test(outcome.reason) ? outcome.reason : null
    if (lineReason !== null) {
      // Loaded, and its checks stop at a line: keep the editor open on it.
      setEditing({ ...editing, base: editing.text, context, refusal: { text: editing.text, mark: markFromRefusal(lineReason) }, note: null })
      setEditorOpen(true)
      return
    }
    setEditing(null)
    setEditorOpen(false)
  }

  const discardEdits = () => {
    setEditing(null)
    setEditorOpen(false)
    setInsertAfter(null)
  }

  const saveEdited = () => {
    if (!editing) return
    const name = /\.[A-Za-z0-9]{1,6}$/.test(editing.name) ? editing.name : `${editing.name}.nc`
    void saveFile(name, editing.text, 'text/plain')
    useMachineControl.getState().pushConsole('tx', ed('control.savedFile', { name }), 'info')
  }

  /** Run from here, from a line menu: the existing plan, exactly as the
   *  hover button and the From line field reach it. */
  const runFromHere = (line: number) => {
    setEditorOpen(false)
    setRunFromLine(line)
    void planRunFrom(line)
  }

  // A setup staged from its toolpaths lists steps, not text lines, so its
  // listing lines open the editor (the setup posted as text) without a line.
  const listingHasText = programText !== null || (stagedProgram !== null && loadedProgramText() !== null)

  /** Insert line from the listing: the inline field under that row, or -
   *  with the editor open, or no text line to put it after - the editor's
   *  own Insert line. */
  const insertFromListing = (listingLine: number, editLine: number | null) => {
    if (editorOpen || editLine === null) {
      openEditor(editLine, 'insert')
      return
    }
    if (!ensureEditing()) return
    setInsertText('')
    setInsertAfter({ listingLine, editLine })
  }

  /** The right-click menu of one listing line (the operator's amendment, 10-06). */
  const listingMenuItems = (menu: NonNullable<typeof lineMenu>): GcodeLineMenuItem[] => {
    const editLine = listingHasText ? menu.sourceLine ?? menu.line : null
    const items: GcodeLineMenuItem[] = []
    if (runFromText && !streaming) {
      items.push({
        id: 'runfrom',
        label: ed('menu.runFromHere'),
        disabled: !menu.pickable,
        onSelect: () => { if (menu.sourceLine !== null) runFromHere(menu.sourceLine) },
      })
    }
    if (!programHeld) {
      items.push({ id: 'insert', label: ed('menu.insertLine'), separated: true, onSelect: () => insertFromListing(menu.line, editLine) })
    }
    items.push(
      { id: 'find', label: programHeld ? ed('menu.find') : ed('menu.findReplace'), separated: programHeld, onSelect: () => openEditor(editLine, 'find') },
      { id: 'goto', label: ed('menu.goToLine'), onSelect: () => openEditor(editLine, 'goto') },
    )
    return items
  }

  /** The editor's own line menu leads with Run from here while the editor
   *  shows exactly the program the plan reads. */
  const editorLineActions = (line: number) => {
    if (!runFromText || streaming || !editing || stagedEdits || editing.base !== runFromText) return []
    const text = runFromLines[line - 1] ?? ''
    return [{
      id: 'runfrom',
      label: ed('menu.runFromHere'),
      disabled: line < 2 || !isSendableGcodeLine(text),
      onSelect: runFromHere,
    }]
  }

  /** Close the editor. Staged edits stay staged (the Apply / Discard place
   *  keeps them); an edit with none ends with it. */
  const closeEditor = () => {
    setEditorOpen(false)
    if (!stagedEdits) setEditing(null)
  }

  const stagedPlace = stagedEdits ? (
    <span className="gce-staged" data-testid="control-editor-staged">
      <span className="gce-control-summary" data-testid="control-editor-summary">{stagedSummary}</span>
      <Button native
        emphasis="primary" className="gce-btn"
        data-testid="control-editor-apply"
        disabled={programHeld}
        data-tooltip={programHeld ? ed('control.runningReadOnly') : ed('control.applyTip')}
        onClick={applyEdit}
      >
        {ed('control.apply')}
      </Button>
      <Button native
        emphasis="ghost" className="gce-btn"
        data-testid="control-editor-discard"
        data-tooltip={ed('control.discardTip')}
        onClick={discardEdits}
      >
        {ed('control.discard')}
      </Button>
    </span>
  ) : null

  // Holding at a tool change: the hold is AT the change's own line, or it is
  // not a tool change. WO-1997: a cursor window near an M6 read the post's M0
  // after it as the same M6 again; the session names the pause held at.
  const holdsSeen = useMachineControl((s) => s.holdsSeen)
  const heldLine = machineState === 'hold' && programText ? textProgramHoldLine(programText, job, holdsSeen) : null
  const holdingToolChange = heldLine === null || textM6WasAnswered(heldLine)
    ? undefined
    : job.toolChanges.find((tc) => tc.sourceLine === heldLine)
  // The owner 11-26 (beta safety): with no tool setter and no accurate tool table, the change waits
  // for the new tool's Z zero - the pop-up says so, as the status line and CYCLE START do.
  const zeroOwed = holdingToolChange && heldLine !== null
    ? manualToolChangeZOwed({ line: heldLine, tool: holdingToolChange.tool }, programText, false)
    : null


  // Guided tool change (stage 12): prerequisites, checked up front so the
  // button explains exactly what is missing instead of failing later.
  // WO-1670: parks and safe Z are the machine definition's.
  const parkList = machineParkList(parkMachine, actionsCfg)
  const tcPark = toolChangePark(parkMachine, actionsCfg, parkList)
  // WO-1681 fix round 2: the macro flag is the one source now - the pre-1681
  // wiring-store `toolChangeParkId` fallback is gone.
  const automaticM6Park = toolChangeMacroPark(parkMachine, parkList)
  const safeZ = machineSafeZValue(parkMachine, actionsCfg)
  // WO-2016: the same answer Load gave when it said a reference is needed.
  const referenceMeasured = referenceToolMeasuredIn(toolTable)
  const guidedBlocked = !holdingToolChange
    ? null
    : holdingToolChange.tool === null
      ? controlText('ProgramPanel.text021')
      : !tcPark
        ? controlText('ProgramPanel.text022')
        : safeZ === null
          ? controlText('ProgramPanel.text023')
          : !homed
            ? controlText('ProgramPanel.text024')
            : !referenceMeasured
              ? controlText('ProgramPanel.text025')
              : null

  const onGuided = () => {
    if (!holdingToolChange || guidedBlocked || !tcPark) return
    void beginGuidedToolChange({
      tool: holdingToolChange.tool,
      resumeLine: textToolChangeResumeLine(programText ?? '', holdingToolChange.sourceLine),
      park: tcPark,
      safeZMachine: safeZ,
    })
  }

  // WO-1369: M6 invokes the configured tool-change macro. The program has
  // already reached its controller hold, so this effect is the M6 event wire;
  // the operator is asked only for the physical cutter swap that software
  // cannot perform. Comment-only M6 text and the legacy M0 "change tool"
  // convention retain their existing manual Guided change button.
  const automaticM6 = useRef<string | null>(null)
  const automaticM6ResumesTextProgram = useRef(false)
  const holdingM6 = holdingToolChange && programText
    ? /(?:^|\s)M0?6(?:\s|$)/i.test(
        (programText.split(/\r?\n/)[holdingToolChange.sourceLine - 1] ?? '')
          .replace(/\([^)]*\)/g, ' ')
          .replace(/;.*$/, ''),
      )
    : false
  useEffect(() => {
    if (!holdingToolChange || !holdingM6 || toolChange) {
      if (machineState !== 'hold') automaticM6.current = null
      return
    }
    const key = `${job.name ?? 'program'}:${holdingToolChange.sourceLine}:${holdsSeen}`
    if (automaticM6.current === key) return
    automaticM6.current = key
    // A sole ordinary park is still available to the manual Guided button,
    // but only an explicitly selected TC park opts this machine into M6 motion.
    if (automaticM6Park === null) return
    if (guidedBlocked !== null || tcPark === null) {
      automaticM6ResumesTextProgram.current = false
      useMachineControl.getState().pushConsole(
        'rx',
        controlText('ProgramPanel.text026', { value1: String(holdingToolChange.sourceLine), value2: String(guidedBlocked) }),
        'error',
      )
      return
    }
    useMachineControl.getState().pushConsole(
      'rx',
      controlText('ProgramPanel.text027', { value1: String(holdingToolChange.sourceLine), value2: String(tcPark.label), value3: String(holdingToolChange.tool) })
        + controlText('ProgramPanel.text028'),
      'info',
    )
    automaticM6ResumesTextProgram.current = true
    onGuided()
  }, [automaticM6Park, guidedBlocked, holdingM6, holdingToolChange, holdsSeen, job.name, machineState, tcPark, toolChange])

  // Every measure of the guided change - Continue's first one and each Retry -
  // records the tool and applies its length the same way.
  const applyMeasuredOffset = (tool: number | null | undefined) => (probedMachineZ: number) => {
    if (tool === null || tool === undefined) {
      return { ok: false, reason: controlText('ProgramPanel.text029') }
    }
    const tools = useMachineToolTable.getState()
    // WO-2042: the REFERENCE tool re-measured mid-program. Every other tool's
    // offset is its reading minus the reference's, and the work zero was set
    // against the reference's old reading - so the work zero moves by the
    // difference with it, and no tool cuts anywhere new. Recording the new
    // reading alone (09-26: 48.263 -> 48.292) shifted every tool 0.029 mm.
    const before = tools.tableFor(machineId)
    const previousRef = before.reference === tool ? findTool(before, tool) : undefined
    const previousRefZ = previousRef?.probedMachineZ ?? null
    const refShiftMm = previousRefZ === null ? 0 : probedMachineZ - previousRefZ
    const record = () => {
      useMachineToolTable.getState().recordProbedZ(machineId, tool, probedMachineZ, Date.now())
      if (machine) saveMachineToolRecord(machine)
    }
    // The table never holds the Ref's new reading without the work zero that
    // goes with it: the session records it (`commit`) only once the machine has
    // accepted the work-zero write. Until then the old reading stands; the
    // Ref's own offset is 0 against either reading.
    if (previousRefZ === null) record()
    const line = toolOffsetLine(tools.tableFor(machineId), tool)
    const applied = line.ok && applyToolLengthOffset(line.deltaMm, refShiftMm, tool)
    if (!line.ok) return { ok: false, reason: line.reason }
    if (!applied) return { ok: false, reason: controlText('ProgramPanel.text030') }
    const mm = (v: number) => fmtMachineLength(v, units)
    const signed = (v: number) => {
      const shown = mm(v).replace(/^-(?=[0.]+$)/, '')
      return `${shown.startsWith('-') ? '' : '+'}${shown} ${unitLabel(units)}`
    }
    // WO-2522: the offset change printed is the write the controller takes, not the
    // Ref's shift - on 10-03 a UC100 G54 went 100 -> 100.01 while this line said
    // -0.04, because that controller holds the last tool's length in G54 Z too.
    const write = previousRefZ === null ? null : lastToolLengthWorkOffsetWrite()
    const lengthTakenOut = write === null ? 0 : line.deltaMm - write.toolLengthPartMm
    const refSentence = getMachineController().capabilities.gcodeText === false
      ? controlText('ProgramPanel.referenceOffsetsUnchanged')
      : previousRefZ === null
        ? ''
        : controlText('ProgramPanel.referenceChanged', { value1: String(tool), value2: signed(refShiftMm) })
        + controlText('ProgramPanel.referencePrevious', { value1: mm(previousRefZ), value2: unitLabel(units) })
        + (write === null
          ? controlText('ProgramPanel.referenceOffsetsUnchanged')
          : controlText('ProgramPanel.referenceOffsetChanged', { value1: write.wcs, value2: signed(write.toZ - write.fromZ) })
            + controlText('ProgramPanel.referenceOffsetRange', { value1: mm(write.fromZ), value2: mm(write.toZ), value3: unitLabel(units) })
            + (Number(mm(lengthTakenOut)) === 0
              ? '.'
              : controlText('ProgramPanel.referencePreviousLength', { value1: mm(lengthTakenOut), value2: unitLabel(units) })
                + controlText('ProgramPanel.referenceControllerLength')))
    // WO-2025: the one line that says what the measure found and what was applied;
    // the session prints it once the controller has confirmed the offset.
    return {
      ok: true,
      commit: previousRefZ === null ? undefined : record,
      report: controlText('ProgramPanel.text031', { value1: String(tool), value2: String(mm(probedMachineZ)), value3: String(unitLabel(units)) })
        // P4-MACHINE-TLO-FIRST-TOOL: the length printed is the tool's difference
        // to the tool the work Z was set with - what the work offsets moved by.
        + controlText('ProgramPanel.text032', { value1: String(mm(getMachineController().capabilities.gcodeText === false
          ? useMachineControl.getState().tlo ?? 0 : toolLengthAgainstWorkZeroTool(line.deltaMm))), value2: String(unitLabel(units)) })
        + refSentence,
    }
  }

  // WO-1996: a missed measure keeps the card at its M6. Retry measures again;
  // Continue from the M6 resumes once a retry has measured the tool.
  const onGuidedRetry = () => {
    void retryGuidedToolMeasure(probeCfg, applyMeasuredOffset(toolChange?.tool))
  }

  const onGuidedContinue = () => {
    const tool = toolChange?.tool
    const resumeLine = toolChange?.resumeLine ?? 1
    const resumeTextProgram = automaticM6ResumesTextProgram.current
    const retried = toolChange?.step === 'ready'
    void (async () => {
      const continued = retried
        ? await continueGuidedToolChangeAfterRetry()
        : await continueGuidedToolChange(probeCfg, applyMeasuredOffset(tool))
      if (!continued) return
      automaticM6ResumesTextProgram.current = false
      // Geometry M6 resumes its held part inside continueGuidedToolChange, and
      // a manually-invoked guided change keeps its established two-gesture
      // behavior. Only an M6-driven text streamer needs this final release.
      if (!resumeTextProgram || programText === null) return
      if (getMachineController().startJob()) return
      const message = controlText('ProgramPanel.text035')
      useMachineControl.getState().setToolChange({
        step: 'failed',
        mode: 'toolChange',
        tool: tool ?? null,
        resumeLine,
        message,
        warnings: [],
      })
      useMachineControl.getState().pushConsole('rx', message, 'error')
    })()
  }

  const m0HeldRef = useRef<{ line: number; cursor: number | null } | null>(null)
  const readListingCursor = () => {
    const { job, executingMoveId, stoppedAtMoveId } = useMachineControl.getState()
    const paused = pausedProgramReadout()
    const streaming = job.phase === 'streaming' || job.phase === 'paused'
    const m0HeldAt = m0HeldRef.current
    const cursor = executingProgramMoveId({ job, stagedProgram, executingMoveId, stoppedAtMoveId }, paused)
    // WO-2683: held at the file's M0, the lit row is the M0's own line - the
    // line that holds - not the move before it (machine seat 10-08, v80-m0.nc:
    // lit on line 6, held on line 7). Only a listing of the file's lines has it.
    // CYCLE START at the M0 runs on, but until the controller names the next
    // move the move it names is still the one before the M0 - the M0 stays lit
    // rather than the highlight stepping back to it. Another boundary holding
    // next (a tool change with no move between) is no longer the M0: it keeps
    // its own highlight.
    const heldM0 = listingShowsStaged || !executingProgramMoveShown(job.phase, paused) ? null : programM0HoldLine()
    const otherBoundaryHolds = heldM0 === null && programPartsTransportState()?.held === true
    const m0HeldNow = heldM0 !== null
      ? (m0HeldAt?.line === heldM0 && m0HeldAt.cursor === cursor ? m0HeldAt : { line: heldM0, cursor })
      : m0HeldAt !== null && (!streaming || listingShowsStaged || otherBoundaryHolds || cursor !== m0HeldAt.cursor)
        ? null
        : m0HeldAt
    m0HeldRef.current = m0HeldNow
    const m0HoldLine = m0HeldNow?.line ?? null
    const m0HoldRow = m0HoldLine === null
      ? -1
      : listingIndex.source.get(m0HoldLine) ?? -1
    const cursorLine = m0HoldRow >= 0
      ? m0HoldRow + 1
      : cursor === null
        ? 0
        : (listingIndex.move.get(cursor) ?? -1) + 1
    return { cursor, cursorLine,
      shownCursorRow: m0HoldRow >= 0 || executingProgramMoveShown(job.phase, paused) ? cursorLine - 1 : -1 }
  }
  // WO-3263: the distance runs over the same path the preview draws, G53 feed
  // moves included, placed by the same reported offsets and rotations.
  const rotations = useSyncExternalStore(subscribeWorkRotations, workRotations, workRotations)
  // WO-3298: Park + clamp and Fit trace, named once. Switch off they open the progress row as
  // today; in the New UI they sit in the program bar beside From line (CONTROL-LAYOUT 1.3).
  const newUi = useSyncExternalStore(subscribeNewUi, isNewUiOn, () => false)
  // With no open edit/review, startup changes only live controls/readouts.
  // Those update immediately; preserve React edges for every open card,
  // held/single-block state, terminal event, and changed program/configuration.
  liveStart.current = newUi && !editing && !editorOpen && !loadMenuOpen && !lineMenu && !insertAfter
    && !runFromPlan && !runFromToolAsk && !operationListExpanded && !loadPending && !sessionLoadRefusal
    && hasProgram && pausedProgramReadout() === null && programPartsTransportState() === null
  // Owner 11-18: Fit trace and Park + clamp live in the Macros card when it is open (else in this bar)
  const programActionsSlot = useProgramActionsSlot()
  const hasMachineFrameMoves = useMemo(() => programText !== null && /G\s*0*53(?![\d.])/i.test(programText), [programText])
  const machinePlacementKey = hasMachineFrameMoves
    ? JSON.stringify([activeWcs, offsets, rotations])
    : ''
  const placeMachineFrame = useMemo(
    () => placeMachineFrameFromReported(offsets, activeWcs, rotations),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on what the placement reads, only for a program that has G53
    [machinePlacementKey],
  )
  const programDistance = useMemo(
    () => programText
      ? textProgramDistance(programText, placeMachineFrame)
      : stagedProgram
        ? stagedProgramDistance(stagedProgram)
        : { mode: 'move-count', cursors: [], cumulative: [], total: 0 } satisfies ProgramDistanceSeries,
    [programText, stagedProgram, placeMachineFrame],
  )

  // WO-414 (Operator 2026-08-21, from the same conversation: "the top bar names
  // the setup twice"): a program posted from a setup used to show its name
  // ("Setup 4 (posted)") AND the context chip named the same setup again
  // ("Setup: Setup 4 (G57)"). When the context chip is CURRENT for a posted
  // program, it already says everything the name span said, so the name span
  // drops and the chip becomes the one place that says it: "Setup 4 (G57) -
  // posted" for one setup, "Setup: A -> B (G54, G55) - posted" for several
  // (the WO-412 form keeps its "Setup: " label there - it is naming a list,
  // not standing in for a single program name). A plain file load (no setup,
  // or a stale/foreign context) still shows job.name as its own span.
  const postedFromSetup = !!job.name && job.name.endsWith(' (posted)')
  const openedFileListing = !!job.name && !!stagedProgram && !job.name.endsWith(' (toolpath)')
  const fileSectionFrames = openedFileListing
    ? stagedProgram.setups.map((setup) => setup.wcs).join(' -> ')
    : ''
  const fileSectionLabel = openedFileListing
    ? controlText(stagedProgram.setups.length === 1 ? 'ProgramPanel.fileSectionSingular' : 'ProgramPanel.fileSectionPlural', { value1: String(job.name), value2: String(stagedProgram.setups.length), value3: fileSectionFrames })
    : null
  const mergeSetupChip = postedFromSetup && contextComparison === 'current' && !!programContext
  const mergedIsMulti = mergeSetupChip && isMultiSetupProgramContext(programContext)
  const mergedChipLabel = mergeSetupChip
    ? mergedIsMulti
      ? controlText('ProgramPanel.text036', { value1: String(programContextSetupChipLabel(programContext)) })
      : (() => {
          const only = programContextSetups(programContext)[0]
          return controlText('ProgramPanel.text037', { value1: String(only.setup.name), value2: String(only.wcs.label) })
        })()
    : null
  const bindingSentence = mergedIsMulti
    ? controlText('ProgramPanel.text038', { value1: String(isMultiSetupProgramContext(programContext) ? programContext.setups.length : 0) })
    : controlText('ProgramPanel.text039')
  const mergedChipTooltip = mergeSetupChip
    ? `${mergedChipLabel}${
        meta ? controlText('ProgramPanel.text040', { value1: String(meta.load.lines.length), value2: String(meta.load.skipped) }) : ''
      }. ${bindingSentence}`
    : null
  // The combined-setup run exists from successful load through its final
  // stage. The narrower transport snapshot exists only between parts, so it
  // cannot decide whether this chip belongs before start or during a stage.
  // Opened-file listings have no combined-setup run and keep their file label.
  // WO-2680: a plain file the session split into sections at its M0s and
  // output words is still one file. With no section to name - before the
  // start, after a Stop - its header names the file ("v68-m7-m9.nc - 3
  // sections"), never every internal section ("File section 1 + File section
  // 2 + ..."; machine seat 10-08). A posted program keeps its header.
  const sectionWords = useMemo(() => ({ finished: controlText('ProgramPanel.sectionFinished'), held: controlText('ProgramPanel.sectionHeld'),
    running: controlText('ProgramPanel.sectionRunning'), ready: controlText('ProgramPanel.sectionReady'),
    tooltip: controlText('ProgramPanel.text060', { value1: '\u0000value1\u0000' }) }), [t])
  const readStagedChipLabel = useCallback((s: ReturnType<typeof useMachineControl.getState>) => {
    const job = s.job
    const paused = pausedProgramReadout()
    const cursor = executingProgramMoveId(s, paused)
    const chipMoveId = stagedSetupChipMoveId(job, cursor)
    const plainFileNamesItself = openedFileListing && !postedFromSetup && chipMoveId === null
    const sectionChipLabel = paused !== null && paused.cursor !== null
      ? stagedSetupChipLabel(stagedProgram, paused.cursor, paused.state)
      : job.phase === 'complete' && stagedProgram
        ? stagedSetupChipLabel(stagedProgram, stagedProgram.program.steps.at(-1)?.id ?? null, sectionWords.finished)
      : (combinedSetupProgramActive() || armedFromLine !== null) && !plainFileNamesItself
        // WO-2580: the section of the move the controller is at - the highlight's.
        ? stagedSetupChipLabel(stagedProgram, chipMoveId,
            job.phase === 'paused' || s.machineState === 'hold' ? sectionWords.held
              : job.phase === 'streaming' || s.machineState === 'run' ? sectionWords.running : sectionWords.ready)
        : null
    // WO-2680 (review): while it runs, holds, pauses or finishes, the file's
    // name still leads; the section and its state follow it
    // ("v68-m7-m9.nc - File section 2 (G54) running").
    return sectionChipLabel !== null && openedFileListing && !postedFromSetup
      ? `${job.name} - ${sectionChipLabel}`
      : sectionChipLabel
  }, [openedFileListing, postedFromSetup, stagedProgram, armedFromLine, sectionWords])

  const contextFallback = mergeSetupChip
    ? mergedChipLabel
  : openedFileListing
    ? fileSectionLabel
  : contextComparison === 'no-context' || !programContext
    ? controlText('ProgramPanel.text068')
    : contextComparison === 'comparison-failed'
      ? controlText('ProgramPanel.text069')
    : contextComparison === 'current'
      // WO-412: "Setup: A -> B (G54, G55)" for a multi-setup program.
      ? programContextSetupChipLabel(programContext)
      : contextComparison === 'project-changed'
        ? controlText('ProgramPanel.text070')
        : controlText('ProgramPanel.text071')
  const contextTooltip = mergeSetupChip
      ? mergedChipTooltip
    : openedFileListing
      ? controlText(stagedProgram.setups.length === 1 ? 'ProgramPanel.stagedSectionSingular' : 'ProgramPanel.stagedSectionPlural', { value1: String(stagedProgram.setups.length), value3: String(fileSectionFrames) })
    : contextComparison === 'no-context'
      ? controlText('ProgramPanel.text062')
      : contextComparison === 'comparison-failed'
        ? controlText('ProgramPanel.text063')
      : contextComparison === 'current'
        ? isMultiSetupProgramContext(programContext)
          ? controlText('ProgramPanel.text064', { value1: String(programContext.setups.length) })
          : controlText('ProgramPanel.text065')
        : contextComparison === 'project-changed'
          ? controlText('ProgramPanel.text066')
          : controlText('ProgramPanel.text067')

  const liveProgramGates = useLiveControlGates(() => {
    const current = useMachineControl.getState()
    const running = current.job.phase === 'streaming' || current.job.phase === 'paused'
    const gate = (disabled: boolean) => ({ disabled, allowed: !disabled, refusal: null })
    return {
      load: gate(running),
      park: gate(!running || !!current.toolChange || !tcPark || safeZ === null || !current.homed || estopNeedsReset()),
      fit: gate(current.connectionPhase !== 'connected' || running || current.machineState !== 'idle'
        || !(current.programText !== null || current.stagedProgram !== null) || !current.homed
        || safeZ === null || !!current.toolChange || !!current.fitTrace),
    }
  })
  const parkClampButton = (
    <Button native
      emphasis="ghost"
      data-testid="control-clamp-pause"
      ref={liveProgramGates.bind('park')}
      data-tooltip={
        estopLatched
          ? ESTOP_BLOCKS_MOTION
          : !tcPark || safeZ === null
          ? controlText('ProgramPanel.text115')
          : !homed
            ? machineHasNoHomeSwitches(machine)
              ? noHomeSwitchesRefusal(
                  controlText('ProgramPanel.text116'),
                )
              : controlText('ProgramPanel.text117')
            : controlText('ProgramPanel.text118')
      }
      onClick={() => {
        if (!tcPark) return
        // Capture the resume anchor BEFORE the stop clears progress. A
        // few already-executed buffered lines may re-run: air cutting,
        // the safe direction.
        const resumeLine = Math.max(2, useMachineControl.getState().job.ackedSourceLine)
        void beginClampPause({ resumeLine, park: tcPark, safeZMachine: safeZ })
      }}
    >{newUi && <SquareParking size={13} />}{controlText('ProgramPanel.text119')}</Button>
  )
  const fitTraceButton = (
    <Button native
      emphasis="ghost"
      data-testid="control-fittrace"
      ref={liveProgramGates.bind('fit')}
      data-tooltip={
        !hasProgram
          ? controlText('ProgramPanel.text120')
          : safeZ === null
            ? controlText('ProgramPanel.text121')
            : !homed && connected
              ? machineHasNoHomeSwitches(machine)
                ? noHomeSwitchesRefusal(
                    controlText('ProgramPanel.text122'),
                  )
                : controlText('ProgramPanel.text123')
              : controlText('ProgramPanel.text124')
      }
      onClick={() => {
        const rapid = controlMachine(useCamStore.getState()).rapidRate ?? 3000
        const prepared = prepareMaterialFitTrace(safeZ, defaultTraceFeed(rapid))
        if (!prepared.ok) setLoadError(prepared.reason ?? controlText('ProgramPanel.text125'))
        else setLoadError(null)
      }}
    >
      <Scan size={13} />{controlText('ProgramPanel.text126')}
    </Button>
  )
  const programError = (
    (loadPending || (shownLoadError ?? runFromError)) && (
          <div
            className="control-connect-error control-load-error-line"
            data-testid="control-load-error"
            style={loadPending ? { color: 'var(--text-muted)' } : undefined}
            data-tooltip={(loadPending ? loadOutcome?.reason : shownLoadError ?? runFromError) ?? undefined}
          >
            {loadPending ? loadOutcome?.reason : shownLoadError !== null && shownLoadError === sessionLoadRefusal
              ? controlText('ProgramPanel.loadRefusedShort')
              : shownLoadError ?? runFromError}
          </div>
        )
  )
  // Owner 2026-11-09: Load and display chips share one row; keep every loaded-program action.
  const loadControls = (
    <>
          {/* WO-414 batch 3b (Operator 2026-08-21, verbatim: "it should be much
              simpler... a pop-out, not having to move things around on the
              screen"): the Load menu is a floating popover anchored under this
              button, absolutely positioned OVER the content - nothing below
              or beside it reflows when it opens or closes. Same floating-
              surface treatment as the intended-stock popover in
              ProgramPreview.tsx (.control-intended-stock-popover). */}
          <div className="control-load-menu-anchor" ref={loadMenuRef} onKeyDown={(event) => { if (loadMenuOpen && event.key === 'Escape') setLoadMenuOpen(false) }}>
            <Button native
              className={`modal-btn modal-btn-primary control-load-menu-btn ${loadMenuOpen ? 'control-chip-active' : ''}`} emphasis="ghost"
              data-testid="control-load-menu"
              aria-haspopup="menu"
              aria-expanded={loadMenuOpen}
              ref={liveProgramGates.bind('load')}
              onClick={() => setLoadMenuOpen((v) => !v)}
              data-tooltip={controlText('ProgramPanel.text041')}
            >
              <FolderGit2 size={13} />{controlText('ProgramPanel.text042')}<ChevronDown size={12} />
            </Button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".nc,.gcode,.ngc,.tap,.txt"
              data-testid="control-file-input"
              style={{ display: 'none' }}
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) loadFromFile(f)
                e.target.value = ''
              }}
            />
            {loadMenuOpen && (
              <div className="control-load-menu" role="menu" data-testid="control-load-menu-panel">
                <div className="control-load-menu-group" data-testid="control-load-menu-setups">
                  <span className="control-load-menu-label">{controlText('ProgramPanel.text043')}</span>
                  {setups.length === 0 ? (
                    <span className="control-load-menu-empty">{controlText('ProgramPanel.text044')}</span>
                  ) : (
                    setups.map((s) => (
                      <button
                        key={s.id}
                        role="menuitem"
                        className="control-load-menu-item"
                        data-testid={`control-load-setup-item-${s.id}`}
                        data-tooltip={controlText('ProgramPanel.text045', { value1: String(s.name) })}
                        onClick={() => {
                          setLoadMenuOpen(false)
                          void loadFromSetup(s.id)
                        }}
                      >
                        {s.name}
                      </button>
                    ))
                  )}
                  {canLoadAllSetups && (
                    <button
                      role="menuitem"
                      className="control-load-menu-item"
                      data-testid="control-load-all-setups"
                      // WO-1329 audit: the help text follows the box next to it.
                      // With the box ticked - which is how the menu opens - this
                      // action loads a program that does NOT hold, so it must not
                      // promise a stop the operator would then wait for.
                      data-tooltip={
                        controlText('ProgramPanel.text047', { value1: String(setups.length) })
                        + (continueThroughSetups
                          ? controlText('ProgramPanel.text048')
                            + controlText('ProgramPanel.text049')
                          : controlText('ProgramPanel.text050'))
                      }
                      onClick={() => {
                        setLoadMenuOpen(false)
                        void loadFromAllSetups()
                      }}
                    >{catalogChildren(controlText('ProgramPanel.text046', { value1: '\u0000value1\u0000' }), { value1: setups.length })}</button>
                  )}
                  {canLoadAllSetups && (
                    <span
                      className="control-load-menu-item"
                      data-tooltip={
                        controlText('ProgramPanel.text051')
                        + controlText('ProgramPanel.text052')
                        + controlText('ProgramPanel.text053')
                      }
                    >
                      <Toggle
                        on={continueThroughSetups}
                        label={controlText('ProgramPanel.text054')}
                        ariaLabel={controlText('ProgramPanel.text054')}
                        inputTestId="control-load-all-setups-continue"
                        onChange={setContinueThroughSetups}
                      /></span>
                  )}
                </div>
                <div className="control-load-menu-group control-load-menu-divider">
                  <button
                    role="menuitem"
                    className="control-load-menu-item"
                    data-testid="control-open-file"
                    data-tooltip={controlText('ProgramPanel.text055')}
                    onClick={() => {
                      setLoadMenuOpen(false)
                      fileInputRef.current?.click()
                    }}
                  >
                    <FileUp size={13} />{controlText('ProgramPanel.text056')}</button>
                </div>
                <div
                  className="control-load-menu-group control-load-menu-divider"
                  data-testid="control-load-menu-recent"
                >
                  <span className="control-load-menu-label">{catalogChildren(controlText('ProgramPanel.text057', { value1: '\u0000value1\u0000' }), { value1: recent.length })}</span>
                  {recent.length === 0 ? (
                    <span className="control-load-menu-empty">{controlText('ProgramPanel.text058')}</span>
                  ) : (
                    // Cap the visible list to ~7 - a scrolling wall of every
                    // program ever loaded is not a "pick something recent" menu.
                    recent.slice(0, 7).map((r) => (
                      <button
                        key={r.id}
                        role="menuitem"
                        className="control-load-menu-item"
                        data-testid={`control-recent-item-${r.id}`}
                        data-tooltip={`${r.name} - ${new Date(r.savedAt).toLocaleString()} (${Math.ceil(r.size / 1024)}k)`}
                        onClick={() => {
                          setLoadMenuOpen(false)
                          loadFromRecent(r.id)
                        }}
                      >
                        {r.name}
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
    </>
  )
  const notesControls = useMemo(() => <SetupNotesButton insight={insight} estimatedMs={programEstimateMs ?? ownMoveEstimate?.totalMs ?? null} units={units} />,
    [insight, programEstimateMs, ownMoveEstimate?.totalMs, units])
  // Owner 11-18 (round 2): the New UI hides the program line under the toolbar (Control CSS). It shows
  // only to warn: the program no longer matches the project, the check failed, or mesh compensation is on.
  const programReadoutsWarn = contextComparison === 'project-changed' || contextComparison === 'program-changed'
    || contextComparison === 'comparison-failed' || !!surfaceMesh?.active
  const programReadouts = useMemo(() => (
    <span className="control-program-details" data-warn={programReadoutsWarn || undefined} style={newUi ? undefined : { display: 'contents' }}>
          {showProgramReadouts && job.name && !mergeSetupChip && !openedFileListing && (
            <span
              className="control-program-name"
              data-testid="control-program-name"
              data-skipped={meta ? meta.load.skipped : undefined}
              data-tooltip={
                meta
                  ? controlText('ProgramPanel.text059', { value1: String(job.name), value2: String(meta.load.lines.length), value3: String(meta.load.skipped) })
                  : job.name
              }
            >
              {job.name}
            </span>
          )}
          {showProgramReadouts && job.name && (
            <LiveProgramContext
              staleness={contextComparison}
              skipped={mergeSetupChip && meta ? meta.load.skipped : undefined}
              read={() => {
                const live = readStagedChipLabel(useMachineControl.getState())
                return { label: live ?? contextFallback ?? '',
                  tooltip: live ? fillMachineText(sectionWords.tooltip, { value1: live }) : contextTooltip }
              }}
            />
          )}
          {surfaceMesh?.active && (
            // WO-416 (Operator: "Do not ever apply a huge vertical pixel stealing
            // banner across the entire screen ... don't do that again"): the
            // full-width "MESH COMPENSATION ACTIVE" strip that used to sit
            // under the tab row is gone. This is the whole replacement - one
            // chip in the row that already exists, zero new rows. Clicking it
            // opens MeshViewerModal, a Mainsail-style orbitable flatness view.
            <button
              type="button"
              className="control-mesh-chip"
              data-testid="control-mesh-chip"
              data-tooltip={controlText('ProgramPanel.text072', { value1: String(surfaceMesh.pointsX), value2: String(surfaceMesh.pointsY) })}
              onClick={() => useCamStore.getState().openModal('mesh-viewer')}
            >
              <span className="control-mesh-chip-dot" aria-hidden="true" />{controlText('ProgramPanel.text073')}{surfaceMesh.pointsX}{controlText('ProgramPanel.text074')}{surfaceMesh.pointsY}
            </button>
          )}
    </span>
  ), [programReadoutsWarn, newUi, showProgramReadouts, job.name, mergeSetupChip, openedFileListing, meta,
    contextComparison, readStagedChipLabel, contextFallback, contextTooltip, sectionWords, surfaceMesh, t])
  const programControls = (!newUi || hasProgram) ? <span className="control-program-actions">
            {newUi && !programActionsSlot && <ProgramBarMore>{fitTraceButton}{parkClampButton}</ProgramBarMore>}
            {!!runFromText && runFromLines.length > 0 && (
              <span ref={node => {
                runFromInline.current = node
                if (!node) return
                const phase = useMachineControl.getState().job.phase
                node.hidden = phase === 'streaming' || phase === 'paused'
                node.style.display = node.hidden ? 'none' : ''
              }} className="control-runfrom-inline">
                <span className="control-field-label">{controlText('ProgramPanel.text075')}</span>
                <input
                  className="mform-input mform-input-sm control-runfrom-input"
                  data-testid="control-runfrom-input"
                  type="text"
                  inputMode="numeric"
                  // 1 is accepted (WO-082): it arms the program from the top
                  // rather than bottoming the spinner out above the only line
                  // an operator restarting a scrapped part actually wants.
                  value={runFromLine}
                  min={1}
                  max={runFromLines.length}
                  placeholder={controlText('ProgramPanel.text076')}
                  onFocus={(event) => {
                    runFromBeforeEdit.current = runFromLine
                    runFromSelectAll.onFocus(event)
                  }}
                  onMouseUp={runFromSelectAll.onMouseUp}
                  onChange={(event) => {
                    runFromStartPending.current = true
                    const value = Number(event.target.value)
                    setRunFromLine(Number.isFinite(value) && event.target.value !== '' ? value : '')
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') event.currentTarget.blur()
                    if (event.key === 'Escape') {
                      setRunFromLine(runFromBeforeEdit.current)
                      event.currentTarget.blur()
                    }
                  }}
                />
                <Button native
                  emphasis="ghost"
                  data-testid="control-runfrom-plan"
                  disabled={runFromLine === ''}
                  onClick={() => void planRunFrom()}
                  data-tooltip={controlText('ProgramPanel.text077')}
                >{controlText('ProgramPanel.text078')}</Button>
              </span>
            )}
          </span> : null
  const listingActions = useRef<ProgramListingActions>(null!)
  useLayoutEffect(() => {
    listingActions.current = {
      pick(sourceLine, editLine, pickable) {
        if (pickable && sourceLine !== null) {
          runFromStartPending.current = true
          setRunFromLine(sourceLine)
        }
        if (editing && editorOpen && editLine !== null) setEditorJump({ line: editLineOf(editing, editLine), seq: nextEditorSeq() })
      },
      edit: openEditor,
      menu(e, line, editLine, sourceLine, pickable) {
        if (line === null && editLine === null) return
        e.preventDefault()
        setLineMenu({ x: e.clientX, y: e.clientY, line: line ?? editLine ?? 1, sourceLine, pickable })
      },
      run: line => { void planRunFrom(line) },
      insert: stageInsertedLine,
    }
  })
  const refusedLineNumber = refusedMark?.line ?? null
  const refusedMessage = refusedMark?.message ?? null
  const renderListingRows = ({ visible, windowStart }: ListingWindow) => visible.map((line, i) => {
    const lineNo = line.lineNumber
    // Line 1 can never be a resume target: there is no modal state
    // to reconstruct ahead of it. Rows the streamer would drop at
    // load (comments, blanks, '%' program markers) get no gesture;
    // the streamer's own predicate decides (WO-006 finding 3,
    // WO-021 % hole).
    // A file staged as moves with no setup information still
    // lists each step at its own file line - the line the From line box plans
    // from - so Run from here uses it (desk kit RED 2, 10-07: it was disabled
    // on every row of an imported .nc on the UCCNC route).
    const sourceLine = programText ? lineNo
      : line.moveId === null ? null
        : runFromContext?.lineOfStep(line.moveId) ?? (stagedProgram && loadedProgramText() !== null ? lineNo : null)
    const sourceText = sourceLine === null ? '' : runFromLines[sourceLine - 1] ?? ''
    // WO-2651: a listing showing staged edits is not the program
    // the plan reads; Apply first.
    const pickable = !!runFromText
      && !listingShowsStaged
      && sourceLine !== null
      && sourceLine >= 2
      && isSendableGcodeLine(sourceText)
    // WO-2651: the program line this row edits (null: a setup
    // staged from toolpaths lists steps, not text lines).
    const editLine = listingHasText ? sourceLine ?? lineNo : null
    const staged = lineNo !== null && stagedRows?.has(lineNo)
    const refused = refusedLineNumber !== null && lineNo === refusedLineNumber
    return (
      <Fragment key={windowStart + i}>
      <ProgramListingRow
        line={line} row={windowStart + i} kind={listingKinds[windowStart + i]}
        pickable={pickable} staged={Boolean(staged)}
        refusal={refused ? refusedMessage : null}
        menuTarget={lineMenu !== null && lineNo !== null && lineMenu.line === lineNo}
        sourceLine={sourceLine} editLine={editLine} actions={listingActions}
      />
      {insertAfter !== null && insertAfter.listingLine === lineNo && (
        // WO-2651: Insert line's inline field, under its row. Enter
        // stages the line (Apply loads it); Escape drops it.
        <div className="gcode-line gcode-line-insert">
          <span className="gcode-lineno">+</span>
          <input
            autoFocus
            className="mform-input mform-input-sm mform-input-mono gce-insert-input"
            data-testid="control-insert-line-input"
            aria-label={ed('menu.insertLine')}
            placeholder={ed('menu.insertPlaceholder', { line: insertAfter.listingLine })}
            value={insertText}
            spellCheck={false}
            onChange={(e) => setInsertText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                if (insertText.trim() !== '') listingActions.current.insert(insertAfter.listingLine, insertText)
                setInsertAfter(null)
              } else if (e.key === 'Escape') {
                e.preventDefault()
                e.stopPropagation()
                setInsertAfter(null)
              }
            }}
            onBlur={() => setInsertAfter(null)}
          />
        </div>
      )}
      </Fragment>
    )
  })

  const [previewContent] = useState(createPreviewContent)
  // The owner 11-20 ("only what you must act on stays on screen"): the card shows only at the steps the
  // operator acts on (the swap, the resume, a stop); stopping, parking, probing and re-arming are
  // console lines. The card says one short line; the session's full sentence goes to the console.
  const toolChangeSaid = useRef<string | null>(null)
  useEffect(() => {
    if (!toolChange) { toolChangeSaid.current = null; return }
    const key = `${toolChange.step}|${toolChange.message}`
    if (toolChangeSaid.current === key) return
    toolChangeSaid.current = key
    const control = useMachineControl.getState()
    const recent = control.consoleLines.slice(-6).map((line) => line.text)
    const said = [toolChange.message, ...toolChange.warnings].filter((text) => text && !recent.includes(text))
    for (const text of said) control.pushConsole('rx', text, toolChange.step === 'failed' ? 'error' : 'info')
  }, [toolChange])
  const runFromBox = runFromPlan && !streaming && (
              <div
                className={`${newUi ? '' : 'control-overlay-card control-overlay-bottom '}control-runfrom-plan`}
                data-testid="control-runfrom-planbox"
              >
                {/* the owner 11-20 ("not writing novels in the middle of my UI"): one line and the prompt;
                    what the start does first went to the console when this box opened. */}
                <div className="control-runfrom-title" data-testid="control-runfrom-title">
                  {controlText('ProgramPanel.runFromLineTitle', { line: String(runFromPlan.startLine), tool: runFromPlan.tool ? ` (T${runFromPlan.tool.number})` : '' })}
                </div>
                <div className="control-runfrom-actions">
                  {/* WO-2671: one plain next step - what to press and how to back out.
                      No direction word: CYCLE START is not "above" at every layout. */}
                  <span className="control-next-action-inline" data-testid="control-runfrom-next-step">
                    {catalogChildren(controlText('ProgramPanel.text109', { value1: '\u0000value1\u0000', value2: '\u0000value2\u0000' }), { value1: runFromPlan.startLine, value2: singleBlock ? controlText('ProgramPanel.text108') : '' })}
                  </span>
                  <Button native emphasis="ghost" onClick={cancelRunFrom}>
                    {controlText('ProgramPanel.text110')}
                  </Button>
                </div>
              </div>
            )
  // Owner 2026-11-21 (#1504): a 'ready' with no measured retry is information only; its message
  // and warnings are console lines (the effect above), and no card shows. A retry's Continue keeps it.
  const informationalToolChange = toolChange?.step === 'ready' && guidedToolMeasureState()?.measured !== true
  const toolChangeActs = toolChange !== null && !informationalToolChange
    && (toolChange.step === 'awaiting-swap' || toolChange.step === 'ready' || toolChange.step === 'failed')
  const toolChangeLine = !toolChange ? '' : toolChangeShortLine(toolChange, guidedToolMeasureState())
  const holdCard = toolChange && toolChangeActs && (
    <div
      className={`control-overlay-card control-overlay-top control-toolchange-banner ${
        toolChange.step === 'failed' ? 'control-tc-failed' : ''
      }`}
      data-testid="control-toolchange-card"
    >
      <div className="control-tc-header">
        <span className="control-tc-title">
          {toolChange.mode === 'clampPause' ? controlText('ProgramPanel.text085') : controlText('ProgramPanel.text086')}
          {toolChange.tool !== null ? ` - T${toolChange.tool}` : ''}
          {toolChange.step === 'failed' && ` (${TC_STEP_LABEL[toolChange.step]})`}
        </span>
        {toolChange.mode === 'toolChange' && (
          <ProbeLamp kind="probe" value={probeSignals.probe} testId="toolchange-lamp-probe" />
        )}
      </div>
      <span data-testid="control-tc-message" data-full-message={toolChange.message}>{toolChangeLine}</span>
      <span className="control-tc-actions">
        {toolChange.mode === 'toolChange' && toolChange.step === 'awaiting-swap'
          && guidedToolMeasureState()?.missed === true && (
          <button
            className="modal-btn modal-btn-primary"
            data-testid="control-tc-retry"
            onClick={onGuidedRetry}
          >{catalogChildren(controlText('ProgramPanel.text088', { value1: '\u0000value1\u0000' }), { value1: toolChange.tool !== null ? ` T${toolChange.tool}` : '' })}</button>
        )}
        {toolChange.mode === 'toolChange' && toolChange.step === 'ready'
          && guidedToolMeasureState()?.measured === true && (
          <button
            className="modal-btn modal-btn-primary"
            data-testid="control-tc-continue"
            onClick={onGuidedContinue}
          >{controlText('ProgramPanel.text089')}</button>
        )}
        {toolChange.step === 'awaiting-swap' && guidedToolMeasureState() === null && (
          <button
            className="modal-btn modal-btn-primary"
            data-testid="control-tc-continue"
            onClick={() => {
              if (toolChange.mode === 'clampPause') continueClampPause()
              else onGuidedContinue()
            }}
          >
            {toolChange.mode === 'clampPause'
              ? controlText('ProgramPanel.text090')
              : controlText('ProgramPanel.text091', { value1: String(toolChange.measureFirst !== undefined
                ? ` T${toolChange.measureFirst.tool}`
                : toolChange.tool !== null ? ` T${toolChange.tool}` : '') })}
          </button>
        )}
        {(toolChange.step === 'awaiting-swap' ||
          toolChange.step === 'ready' ||
          toolChange.step === 'failed') && (
          <button
            className="modal-btn modal-btn-ghost"
            data-testid="control-tc-cancel"
            onClick={() => {
              automaticM6ResumesTextProgram.current = false
              cancelGuidedToolChangeByOperator()
            }}
          >
            {programToolChangeCanStop() ? controlText('ProgramPanel.stopProgram') : toolChange.step === 'failed' ? controlText('ProgramPanel.text092') : controlText('ProgramPanel.text093')}
          </button>
        )}
      </span>
    </div>
  )

  useLayoutEffect(() => {
    previewContent.set(newUi ? { holdCard, loadControls, notesControls, programReadouts, programControls, programError } : {})
  })

  return (
    <section className="panel control-panel control-program-panel">
      <div className="panel-body control-program-body">
        {!newUi && <div className="control-program-source">{loadControls}{notesControls}{programReadouts}{programControls}</div>}
        {newUi && programActionsSlot && createPortal(<>{cloneElement(fitTraceButton, { className: 'control-macro-btn macro-neutral' })}{cloneElement(parkClampButton, { className: 'control-macro-btn macro-neutral' })}</>, programActionsSlot)}
        {/* WO-1182: the transfer check's refusals, warnings and notes live in
            the console only (COHESION-STANDARD s13); nothing is repeated here. */}
        {!newUi && programError}

        {/* THE first-class surface: preview + optional narrow rail. */}
        <div className="control-program-main">
          <div className="control-preview-stage">
            <ProgramPreview content={previewContent} />

            {editing && editorOpen && (
              <div className="control-overlay-card gce-control-card" data-testid="control-program-editor">
                <div className="gce-control-head">
                  <span className="gce-control-title">{ed('control.title', { name: editing.name })}</span>
                  {stagedPlace}
                  <span className="gce-control-actions">
                    <Button native
                      emphasis="ghost"
                      data-testid="control-editor-save"
                      data-tooltip={ed('control.saveFileTip')}
                      onClick={saveEdited}
                    >
                      {ed('control.saveFile')}
                    </Button>
                    <Button native
                      emphasis="ghost"
                      data-testid="control-editor-close"
                      data-tooltip={stagedEdits ? ed('control.closeStagedTip') : ed('control.closeTip')}
                      onClick={closeEditor}
                    >
                      {ed('control.close')}
                    </Button>
                  </span>
                </div>
                {editing.note && <div className="gce-control-note" data-testid="control-editor-note">{editing.note}</div>}
                <GcodeEditor
                  value={editing.text}
                  onChange={(text) => setEditing((current) => current && { ...current, text: withLineEndingsOf(current.base, text) })}
                  readOnly={programHeld}
                  readOnlyReason={programHeld ? ed('control.runningReadOnly') : null}
                  marks={editorMarks}
                  jumpTo={editorJump}
                  tool={editorTool}
                  lineActions={editorLineActions}
                  onEscape={closeEditor}
                  testId="control-gcode-editor"
                />
              </div>
            )}
            {/* WO-2651: the ONE compact Apply / Discard place, only while
                edits are staged - over the preview, never a row. */}
            {stagedPlace && !editorOpen && (
              <div className="control-overlay-card gce-staged-card">{stagedPlace}</div>
            )}

            {holdingToolChange && !toolChange && (
              <div
                className="control-overlay-card control-overlay-top control-toolchange-banner"
                data-testid="control-toolchange-banner"
              >
                <span>{controlText('ProgramPanel.text079')}{' '}
                  {holdingToolChange.tool !== null ? `T${holdingToolChange.tool}` : controlText('ProgramPanel.text080')}
                  {/* WO-2016: T0 is a controller's "no tool reported", not a tool in the spindle. */}
                  {activeTool !== null && activeTool > 0 ? controlText('ProgramPanel.text081', { value1: String(activeTool) }) : ''}{zeroOwed
                    ? controlText('ProgramPanel.toolChangeSetZ', { value1: zeroOwed.wcs })
                    : controlText('ProgramPanel.text082')}</span>
                <Button native
                  emphasis="primary" className="control-tc-guided-btn"
                  data-testid="control-guided-toolchange"
                  disabled={!!guidedBlocked}
                  data-tooltip={
                    guidedBlocked ??
                    controlText('ProgramPanel.text083')
                  }
                  onClick={onGuided}
                >{controlText('ProgramPanel.text084')}</Button>
              </div>
            )}

            {!newUi && holdCard}

            {fitTrace && (
              <div
                className={`control-overlay-card control-overlay-top control-toolchange-banner ${
                  fitTrace.step === 'failed' ? 'control-tc-failed' : ''
                }`}
                data-testid="control-fittrace-card"
              >
                <span className="control-tc-title">{catalogChildren(controlText('ProgramPanel.text094', { value1: '\u0000value1\u0000' }), { value1: fitTrace.step === 'confirm'
                    ? controlText('ProgramPanel.fitReady')
                    : fitTrace.step === 'tracing'
                      ? controlText('ProgramPanel.fitTracing')
                      : fitTrace.step === 'done'
                        ? controlText('ProgramPanel.fitFinished')
                        : controlText('ProgramPanel.fitStopped') })}</span>
                <span data-testid="control-fittrace-message">{fitTrace.message}</span>
                <span className="control-fittrace-bounds" data-testid="control-fittrace-bounds">{catalogChildren(controlText('ProgramPanel.text095', { value1: '\u0000value1\u0000', value2: '\u0000value2\u0000', value3: '\u0000value3\u0000', value4: '\u0000value4\u0000', value5: '\u0000value5\u0000', value6: '\u0000value6\u0000', value7: '\u0000value7\u0000', value8: '\u0000value8\u0000', value9: '\u0000value9\u0000', value10: '\u0000value10\u0000' }), { value1: fmtMachineLength(fitTrace.bounds.minX, units), value2: ' ', value3: fmtMachineLength(fitTrace.bounds.maxX, units), value4: fmtMachineLength(fitTrace.bounds.minY, units), value5: ' ', value6: fmtMachineLength(fitTrace.bounds.maxY, units), value7: unitLabel(units), value8: fmtMachineLength(fitTrace.bounds.maxX - fitTrace.bounds.minX, units), value9: ' ', value10: fmtMachineLength(fitTrace.bounds.maxY - fitTrace.bounds.minY, units) })}</span>
                {fitTrace.step === 'confirm' && (
                  <div className="control-runfrom-prelude">
                    {fitTrace.lines.map((cmd, i) => (
                      <span key={i} className="control-runfrom-cmd">
                        {cmd}
                      </span>
                    ))}
                  </div>
                )}
                <span className="control-tc-actions">
                  {fitTrace.step === 'confirm' && (
                    <span className="control-next-action-inline">
                      {controlText('ProgramPanel.text096')}
                    </span>
                  )}
                  {fitTrace.step !== 'tracing' && (
                    <Button native
                      emphasis="ghost"
                      data-testid="control-fittrace-cancel"
                      onClick={cancelMaterialFitTrace}
                    >
                      {fitTrace.step === 'confirm' ? controlText('ProgramPanel.text097') : controlText('ProgramPanel.text098')}
                    </Button>
                  )}
                </span>
              </div>
            )}

            {job.error && !job.error.consoleOnly && (
              <div
                className="control-overlay-card control-overlay-top control-connect-error"
                data-testid="control-job-error"
              >
                {/* WO-423 (contract v3): a text-streaming backend knows which
                    LINE failed, a geometry backend which MOVE, and a backend
                    with no firmware alarm numbers has no code. Say whichever
                    is actually known rather than printing "line null". */}
                {job.error.line !== null
                  ? controlText('ProgramPanel.text099', { value1: String(job.error.line) })
                  : job.error.moveId !== null
                    ? controlText('ProgramPanel.text100', { value1: String(job.error.moveId) })
                    : controlText('ProgramPanel.text101')}
                {job.error.code !== null ? controlText('ProgramPanel.text102', { value1: String(job.error.code) }) : ': '}
                {job.error.message}
              </div>
            )}

            {runFromToolAsk && !runFromPlan && !streaming && (
              <div data-kit="Surface"
                className="control-overlay-card control-overlay-bottom control-runfrom-plan"
                data-testid="control-runfrom-toolask"
                role="alertdialog"
                aria-labelledby="control-runfrom-toolask-title"
              >
                <div className="control-runfrom-title" id="control-runfrom-toolask-title" data-testid="control-runfrom-toolask-title">
                  {controlText('ProgramPanel.runFromToolTitle', { line: String(runFromToolAsk.startLine), tool: String(runFromToolAsk.expects) })}
                </div>
                <div className="control-homed-hint" data-testid="control-runfrom-toolask-lastknown">
                  {runFromToolAsk.lastKnown === null
                    ? controlText('ProgramPanel.runFromToolUnknown')
                    : controlText('ProgramPanel.runFromToolLastKnown', { tool: String(runFromToolAsk.lastKnown) })}
                </div>
                <div className="control-homed-hint" data-testid="control-runfrom-toolask-owner">
                  {controlText('ProgramPanel.runFromToolOwner', { line: String(runFromToolAsk.startLine) })}
                </div>
                {/* Both choices weigh the same: the operator owns the start. */}
                <div className="control-runfrom-actions" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                  <Button native
                    emphasis="primary"
                    data-testid="control-runfrom-toolask-change"
                    style={{ whiteSpace: 'normal', height: 'auto' }}
                    onClick={() => void planRunFrom(runFromToolAsk.line, 'tool-change-first')}
                  >
                    {controlText('ProgramPanel.runFromToolChangeFirst', { tool: String(runFromToolAsk.expects), line: String(runFromToolAsk.startLine) })}
                  </Button>
                  <Button native
                    emphasis="primary"
                    data-testid="control-runfrom-toolask-now"
                    style={{ whiteSpace: 'normal', height: 'auto' }}
                    onClick={() => void planRunFrom(runFromToolAsk.line, 'start-now')}
                  >
                    {controlText('ProgramPanel.runFromToolStartNow', { line: String(runFromToolAsk.startLine) })}
                  </Button>
                  <Button native emphasis="ghost" data-testid="control-runfrom-toolask-cancel" onClick={cancelRunFromToolAsk}>
                    {controlText('ProgramPanel.text110')}
                  </Button>
                </div>
              </div>
            )}

            {!newUi && runFromBox}
          </div>

          <ProgramDivider previewPercent={programPreviewPercent} />

          <div className="control-program-listing-area" style={newUi ? undefined : { display: 'contents' }}>
          {newUi && runFromBox}
          <ProgramListingFrame lines={lines} insertAfter={insertAfter} listingIndex={listingIndex}
            programText={programText} refusedFile={refusedFile} refusedMark={refusedMark} refusedRow={refusedRow}
            runFromLine={runFromLine} startedAt={job.startedAt} moveColours={moveColours}
            readListingCursor={readListingCursor}>
            {window => {
              const { listRef, windowStart, listPadding, contentHeight, rowTop, visible } = window
              return <>
            {!hasProgram && refusedFile === null && waitingText === null ? (
              <div className="panel-empty">{controlText('ProgramPanel.text111')}</div>
            ) : lines.length === 0 ? (
              <div className="panel-empty">{controlText('ProgramPanel.text112')}</div>
            ) : (
              <>
              <div aria-hidden="true" style={{ height: rowTop(windowStart) - listPadding }} />
              {renderListingRows(window)}
              <div aria-hidden="true" style={{ height: Math.max(0, contentHeight - listPadding - rowTop(windowStart + visible.length)) }} />
              </>
            )}
            {lineMenu && (
              <GcodeLineMenu
                at={{ x: lineMenu.x, y: lineMenu.y }}
                title={ed('menu.title', { line: lineMenu.line })}
                items={listingMenuItems(lineMenu)}
                onClose={() => setLineMenu(null)}
                returnFocusTo={() => listRef.current}
                testId="control-line-menu"
              />
            )}
              </>
            }}
          </ProgramListingFrame>
          </div>
        </div>

        <div className="control-transport">
          {/* WO-048 Operator NOTE 3: the single-block explainer moved NEXT TO its
              control - the STEP row under the Single Block toggle - so this
              progress row starts at Park + clamp. */}
          {!newUi && parkClampButton}
          {!newUi && fitTraceButton}
          {(showProgramReadouts || loadPending) && <div className="control-progress">
            {operationProgress && (
              <span
                ref={operationRow}
                className="control-operation"
                data-testid="control-operation"
                data-state={operationProgress.state}
                data-operation-index={operationProgress.current?.index ?? 0}
                data-operation-status={operationProgress.current?.status ?? 'none'}
                data-expanded={operationListExpanded ? 'true' : 'false'}
              >
                <span className="control-operation-headline" data-testid="control-operation-headline">
                  {operationProgress.headline}
                </span>
                {/* Operator review 2026-08-20: "collapse details by default, expand
                    for details" - the per-operation list is a disclosure under
                    the row (same chevron family as the panel headers), not a
                    tooltip. The choice lives in machineControlStore for the
                    session (never persisted). */}
                <button
                  type="button"
                  className="panel-action-btn control-operation-toggle"
                  data-testid="control-operation-toggle"
                  aria-expanded={operationListExpanded}
                  aria-controls="control-operation-list"
                  aria-label={operationListExpanded ? controlText('ProgramPanel.text127') : controlText('ProgramPanel.text128')}
                  data-tooltip={
                    operationListExpanded
                      ? controlText('ProgramPanel.text129')
                      : controlText('ProgramPanel.text130', { value1: String(operationProgress.total) })
                  }
                  onClick={() => useMachineControl.getState().setOperationListExpanded(!operationListExpanded)}
                >
                  {operationListExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                </button>
              </span>
            )}
            <ProgramProgressReadout programEstimateMs={programEstimateMs} ownMoveEstimate={ownMoveEstimate}
              resumedEstimate={resumedEstimate} programDistance={programDistance} loadPending={loadPending}
              loadReason={loadOutcome?.reason ?? null} sessionLoadRefusal={sessionLoadRefusal}
              newUi={newUi} hasProgram={hasProgram} />
          </div>}
          {operationProgress && operationListExpanded && (
            <ol
              id="control-operation-list"
              className="control-operation-list"
              data-testid="control-operation-list"
              aria-label={controlText('ProgramPanel.text134')}
            >
              {operationProgress.entries.map((e) => (
                <li
                  key={e.index}
                  className="control-operation-item"
                  data-testid="control-operation-item"
                  data-status={operationItemStatus(e.status, operationProgress.state)}
                  data-operation-index={e.index}
                >
                  <span className="control-operation-item-index">{e.index}.</span>
                  <span className="control-operation-item-name">
                    {e.setup && isMultiSetupProgramContext(programContext) ? `${e.setup.name}: ` : ''}
                    {e.operation.name} ({operationKindLabel(e.operation.type)})
                  </span>
                  <span className="control-operation-item-lines">{catalogChildren(controlText('ProgramPanel.text135', { value1: '\u0000value1\u0000', value2: '\u0000value2\u0000' }), { value1: e.operation.startLine, value2: e.operation.endLine })}</span>
                  <span className="control-operation-item-status" data-testid="control-operation-item-status">
                    {operationItemStatus(e.status, operationProgress.state)}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
    </section>
  )
}

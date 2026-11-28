import { fmtDim, unitLabel } from '../../lib/ui/unitFormat'
import { useDisplayUnits } from './useDisplayUnits'
import { catalogChildren } from './definition/catalogText'
import { useText } from '../../i18n'
import { controlText } from './controlText'

// ToolGlance - the at-a-glance TOOL readout in the left column's TOOL panel
// (WO-048, from the WO-036 uix=12 prototype Operator approved): current tool,
// the program's used-tools chips in first-use order, and a Change tool
// button. Full detail stays in the Tools / Probe sub-view; the button jumps
// there via the onChangeTool callback ControlPage wires to its view state.

import { useShallow } from 'zustand/react/shallow'
import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Replace } from './controlIcons'
import { findToolChanges, loadedProgramText, subscribeToolChangeHold, toolChangeHoldActive, toolLengthAgainstWorkZeroTool } from '../../lib/machine/machineSession'
import { controlMachine, useCamStore } from '../../store'
import { useMachineControl } from '../../store/machineControlStore'
import { useMachineToolTable } from '../../store/machineToolTableStore'
import { EMPTY_TOOL_TABLE, findTool, toolOffsetLine, type MachineToolTable } from '../../lib/machine/toolTable'
import { authorize } from '../../lib/machine/operatorAuthority'
import { currentToolOf } from '../../lib/machine/currentTool'
import { programToolUses } from '../../lib/machine/programTools'
import { isNewUiOn, subscribeNewUi } from '../../ui2/newUiSwitch'

/**
 * Which tool is in the spindle right now, and what the table says about it.
 *
 * Extracted for WO-184: the TOOL panel's COLLAPSED header shows the same
 * identity this glance shows expanded, and two copies of the mid-run rule
 * below would drift the moment one of them was touched.
 */
export function useCurrentTool() {
  // Mid-run the truth is the last T word the stream has passed - the
  // controller's $G tool report is only polled between jobs, so the store's
  // activeTool lags while a program is running/held. Outside a job the newer
  // of the two wins, by event stamp (WO-2878: MDI T3 M6 or Measure T3 after a
  // finished program reads T3, even when the store already said 3).
  const currentTool = useMachineControl(currentToolOf)
  const machineId = useCamStore((s) => controlMachine(s).id ?? 'default')
  const table = useMachineToolTable((s) => s.byMachine[machineId]?.table ?? EMPTY_TOOL_TABLE)

  return {
    currentTool,
    entry: currentTool !== null ? findTool(table, currentTool) : undefined,
    table,
  }
}

/** The tool's table description ("6mm flat", "3mm"), or '' if it has none. */
export function toolDescription(entry: ReturnType<typeof useCurrentTool>['entry']): string {
  if (!entry) return ''
  return [entry.dia !== null ? `${entry.dia}mm` : null, entry.note || null].filter(Boolean).join(' ')
}

/** Owner 11-18 13:27Z: the New UI Tool card lists 4-5 tools with each one's TLO, no scroll: at
 *  most this many rows, fewer when the column would otherwise scroll (measured, never a window
 *  size); the rest sit behind "+N", which opens the tool table. */
export const TOOL_LIST_ROWS = 6

/** The Tool card's column title ("TLO mm"), on the card's heading line so the list spends no row on it. */
export function ToolListUnitHead() {
  const units = useDisplayUnits()
  return <span className="control-tool-head-tlo" aria-hidden="true">{controlText('ToolGlance.text010', { value1: unitLabel(units) })}</span>
}
const TOOL_LIST_MIN_ROWS = 2

/** The length a tool takes in the register when it goes in: its setter difference to the work-Z
 *  tool, the same number Apply and the guided change use. null = not measured. Display only. */
function toolLengthOf(table: MachineToolTable, tool: number): number | null {
  const line = toolOffsetLine(table, tool)
  return line.ok ? toolLengthAgainstWorkZeroTool(line.deltaMm) : null
}

/** The tools the card lists, in order: the program's tools in first-use order, then the tool in
 *  the spindle; with no program, the spindle tool and then the table's measured tools. */
export function toolListOrder(programTools: readonly number[], spindle: number | null, table: MachineToolTable): number[] {
  const list = [...programTools]
  if (spindle !== null && !list.includes(spindle)) list.push(spindle)
  if (programTools.length === 0) {
    for (const entry of [...table.tools].sort((a, b) => a.tool - b.tool)) {
      if (entry.probedMachineZ !== null && !list.includes(entry.tool)) list.push(entry.tool)
    }
  }
  return list
}

export function ToolGlance({ onChangeTool }: { onChangeTool: () => void }) {
  useText('control-screens-not-probing')
  const connected = useMachineControl((s) => s.connectionPhase) === 'connected'
  const { currentTool, entry, table } = useCurrentTool()
  const toolChanges = useMachineControl(s => s.job.toolChanges)
  const newUi = useSyncExternalStore(subscribeNewUi, isNewUiOn, () => false)
  const tlo = useMachineControl((s) => s.tlo)
  const units = useDisplayUnits()
  const listRef = useRef<HTMLDivElement | null>(null)
  const [rowCap, setRowCap] = useState(TOOL_LIST_ROWS)
  // WO-1979: the button only opens the Tools tab; it keeps the "Change tool"
  // wording while a guided tool change is actually running.
  const toolChangeHold = useSyncExternalStore(
    subscribeToolChangeHold,
    toolChangeHoldActive,
    () => false,
  )
  // Tools this PROGRAM uses, in first-use order: every tool it calls (the scan that fills
  // the tool table, which also reads a GRBL post's "( change tool to T2 )" comment), then
  // any the tool-change list adds (a change recorded at a resume).
  const programText = useMachineControl((s) => s.programText)
  const stagedProgram = useMachineControl((s) => s.stagedProgram)
  // The file door keeps its source outside programText, just as ProgramPanel reads it.
  // Geometry-only posts name their tools and listing lines in the staged steps.
  const loadedText = useMemo(() => programText ?? (stagedProgram?.sourceLines ? loadedProgramText() : null), [programText, stagedProgram])
  const programUses = useMemo(() => loadedText ? programToolUses(loadedText)
    : stagedProgram?.program.steps.flatMap((step, index) => step.kind === 'toolChange'
      ? [{ tool: step.toolNumber, line: index + 1 }] : []) ?? [], [loadedText, stagedProgram])
  const changes = useMemo(() => toolChanges.length ? toolChanges : loadedText ? findToolChanges(loadedText) : [], [toolChanges, loadedText])
  const used: number[] = [...new Set(programUses.map((use) => use.tool))]
  for (const tc of toolChanges) {
    if (tc.tool !== null && !used.includes(tc.tool)) used.push(tc.tool)
  }
  const nextUse = useMachineControl(useShallow(s => {
    const ackedLine = s.job.ackedSourceLine
    const sourceLine = stagedProgram?.sourceLines ? stagedProgram.sourceLines[ackedLine] ?? 0 : ackedLine
    const next = changes.find(tc => tc.tool !== null && tc.sourceLine > sourceLine)
    const nextStep = stagedProgram?.program.steps.find(step => step.kind === 'toolChange' && step.id > ackedLine)
    return next ? { tool: next.tool!, line: next.sourceLine }
      : loadedText ? programUses.find(use => use.line > sourceLine)
        : nextStep?.kind === 'toolChange' ? { tool: nextStep.toolNumber, line: stagedProgram!.program.steps.indexOf(nextStep) + 1 } : undefined
  }))
  const upcomingTools = useMachineControl(useShallow(s => used.filter(tool => {
    const line = toolChanges.find(tc => tc.tool === tool)?.sourceLine
      ?? programUses.find(use => use.tool === tool)?.line
    return line !== undefined && line > s.job.ackedSourceLine
  })))
  const nextEntry = nextUse ? findTool(table, nextUse.tool) : undefined

  // The column never scrolls for this list: the free height under the column's last card decides
  // how many rows show (a fixed point - one row's height per row), re-read whenever any card in
  // the column changes size.
  const [, remeasure] = useState(0)
  useLayoutEffect(() => {
    const col = listRef.current?.closest<HTMLElement>('.control-col-scroll')
    if (!col || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => remeasure((n) => n + 1))
    observer.observe(col)
    for (const child of col.children) observer.observe(child)
    return () => observer.disconnect()
  }, [newUi])
  useLayoutEffect(() => {
    const list = listRef.current
    const col = list?.closest<HTMLElement>('.control-col-scroll')
    const last = col?.lastElementChild
    const row = list?.querySelector<HTMLElement>('.control-tool-row')
    if (!list || !col || !last || !row) return
    const rowH = row.getBoundingClientRect().height + 2
    if (rowH <= 2) return
    const top = col.getBoundingClientRect().top
    const extent = last.getBoundingClientRect().bottom - top + col.scrollTop
      + (Number.parseFloat(getComputedStyle(col).paddingBottom) || 0)
    const free = col.clientHeight - extent
    const step = free < 0 ? -Math.ceil(-free / rowH) : Math.floor(free / rowH)
    const rendered = list.querySelectorAll('.control-tool-row').length
    const next = Math.max(TOOL_LIST_MIN_ROWS, Math.min(TOOL_LIST_ROWS, (step === 0 ? rowCap : rendered + step)))
    if (next !== rowCap) setRowCap(next)
  })

  if (newUi) {
    const programLoaded = loadedText !== null || stagedProgram !== null || toolChanges.length > 0
    const order = toolListOrder(used, currentTool, table)
    const rows = rowCap
    let shown = order.slice(0, order.length > rows ? rows - 1 : rows)
    // the spindle tool always has its row, even past the cap
    if (currentTool !== null && !shown.includes(currentTool)) shown = [...shown.slice(0, -1), currentTool]
    const more = order.length - shown.length
    const len = (v: number | null) => v === null ? '--' : fmtDim(v, units, 3)
    return (
      <div className="control-tool-list" data-testid="control-tool-glance" role="list" ref={listRef}>
        {currentTool === null && (
          <div className="control-tool-row" role="listitem">
            <span className="control-tool-row-t" data-testid="control-tool-glance-current">--</span><span />
            <span className="control-tool-row-tlo" data-testid="control-tool-glance-tlo">{len(tlo)}</span>
          </div>
        )}
        {shown.map((t) => {
          const inSpindle = t === currentTool
          const changeLine = toolChanges.find(tc => tc.tool === t)?.sourceLine
            ?? programUses.find(use => use.tool === t)?.line
          const isNext = programLoaded && nextUse?.tool === t
          const state = inSpindle ? 'spindle'
            : programLoaded && used.includes(t) && !upcomingTools.includes(t) && !isNext ? 'done' : 'idle'
          const tip = isNext ? controlText('ToolGlance.text005', { value1: String(t), value2: String(nextUse!.line) })
            : inSpindle ? controlText('ToolGlance.text004', { value1: String(t) })
              : upcomingTools.includes(t) ? controlText('ToolGlance.text005', { value1: String(t), value2: String(changeLine) })
                : state === 'done' ? controlText('ToolGlance.text006', { value1: String(t) }) : undefined
          const entryOf = findTool(table, t)
          return (
            <div key={t} role="listitem" className="control-tool-row" data-state={state} data-next={isNext || undefined}
              data-testid={isNext ? 'control-tool-glance-next' : `control-tool-row-${t}`} data-tooltip={tip}>
              <span className="control-tool-row-t" data-testid={inSpindle ? 'control-tool-glance-current' : undefined}>{`T${t}`}</span>
              <span className="control-tool-row-desc">{toolDescription(entryOf)}</span>
              <span className="control-tool-row-tlo" data-testid={inSpindle ? 'control-tool-glance-tlo' : `control-tool-tlo-${t}`}>
                {len(inSpindle ? tlo : toolLengthOf(table, t))}
              </span>
            </div>
          )
        })}
        {more > 0 && (
          <button type="button" className="control-tool-row control-tool-row-more" data-testid="control-tool-list-more"
            data-tooltip={controlText('ToolGlance.text007')} onClick={onChangeTool}>{`+${more}`}</button>
        )}
      </div>
    )
  }

  return (
    <div className="control-tool-glance" data-testid="control-tool-glance">
      <span className="control-tool-glance-label">{controlText('ToolGlance.text001')}</span>
      <span className="control-tool-glance-current" data-testid="control-tool-glance-current">
        {currentTool !== null ? `T${currentTool}` : '--'}
      </span>
      {toolDescription(entry) && (
        <span className="control-tool-glance-desc">{toolDescription(entry)}</span>
      )}
      {/* Owner 11-18: the tool length in force sits beside the tool it belongs to (the Work
          offsets card no longer carries it), in the display units, to the register's 3 places. */}
      <span className="control-tool-glance-spindle" data-testid="control-tool-glance-tlo">
        {controlText('ToolGlance.text010', { value1: tlo === null ? '--' : `${fmtDim(tlo, units, 3)} ${unitLabel(units)}` })}
      </span>
      {newUi && (loadedText !== null || stagedProgram !== null || toolChanges.length > 0) && <>
      <span className="control-tool-glance-next" data-testid="control-tool-glance-next">
        <span>{controlText('ToolGlance.text011')}</span><span>{nextUse ? controlText('ToolGlance.text012', {
          value1: nextUse.tool, value2: toolDescription(nextEntry), value3: nextUse.line,
        }) : '--'}</span>
      </span>
      </>}
      {used.length > 0 && (
        <span className="control-tool-glance-used" data-testid="control-tool-glance-used">
          <span className="control-tool-glance-usedlabel">{controlText('ToolGlance.text002')}</span>
          {used.map((t) => {
            const changeLine = toolChanges.find(tc => tc.tool === t)?.sourceLine
              ?? programUses.find(use => use.tool === t)?.line
            const upcoming = upcomingTools.includes(t)
            return (
              <span
                key={t}
                className={`control-tool-glance-chip ${
                  t === currentTool ? 'control-tool-glance-chip-active' : ''
                }`}
                data-tooltip={
                  t === currentTool
                    ? controlText('ToolGlance.text004', { value1: String(t) })
                    : upcoming
                      ? controlText('ToolGlance.text005', { value1: String(t), value2: String(changeLine) })
                      : controlText('ToolGlance.text006', { value1: String(t) })
                }
              >{catalogChildren(controlText('ToolGlance.text003', { value1: '\u0000value1\u0000' }), { value1: t })}</span>
            )
          })}
        </span>
      )}
      <button
        className="modal-btn modal-btn-ghost control-tool-glance-change"
        data-testid="control-tool-glance-change"
        disabled={authorize('toolGlance', { connected }).disabled}
        data-tooltip={controlText('ToolGlance.text007')}
        onClick={onChangeTool}
      >
        <Replace size={13} /> {toolChangeHold ? controlText('ToolGlance.text008') : controlText('ToolGlance.text009')}
      </button>
    </div>
  )
}

import { useLiveControlGates } from './useLiveControlGates'
import { textFor, useText } from '../../i18n'
const controlText = textFor('control-screens-not-probing')

// MacroPanel - user-defined machine buttons (MACHINE-CONTROL stage 9).
// Renders whatever the operator wired up in the Machine Actions modal,
// color-coded per the contract. Confirm-flagged buttons ARM on first press
// and fire on the second within a short window - a glove-friendly guard,
// no modal on the operating surface.

import { cloneElement, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { ChevronDown, ChevronUp, ParkingSquare, Settings2, SquarePen } from './controlIcons'
import { isNewUiOn, subscribeNewUi } from '../../ui2/newUiSwitch'
import { setProgramActionsSlot } from '../../ui2/control/programActionsSlot'
import { HeadingButton } from '../../ui2/control/TabHeading'
import { useMacroFold, type MacroFoldItem } from '../../ui2/control/useMacroFold'
import type { MacroCell } from '../../ui2/control/macroFold'
import { controlMachine, useCamStore } from '../../store'
import { useMachineControl } from '../../store/machineControlStore'
import { parkCarrierMachine, useMachineActions } from '../../store/machineActionsStore'
import {
  machineSafeZValue,
} from '../../lib/machine/machineActions'
import {
  ESTOP_BLOCKS_MOTION,
  estopNeedsReset,
  noHomeSwitchesRefusal,
  runParkMove,
  subscribeEstopNeedsReset,
} from '../../lib/machine/machineSession'
import {
  activeMacroRun,
  continueHeldMacro,
  runUserMacro,
  stopUserMacro,
  subscribeMacroRun,
} from '../../lib/machine/macros/macroRuntime'
import { machineHasNoHomeSwitches, type MachineMacro } from '../../types'
import {
  ControlCollapsedReadout,
  ControlPanelCollapseToggle,
  useControlPanelCollapsed,
} from './ControlPanelCollapseToggle'
import { MacroEditor, editableMacroButtons } from './MacroEditor'

import { machineOutputList } from '../../lib/machine/machineOutputs'
import { selectedMacroOutput } from '../../lib/machine/macros/macroOutputSelection'
import { outputReadbackOn, watchOutputPins } from '../../lib/machine/outputPinWatch'

const ARM_WINDOW_MS = 3000

export function MacroPanel({ onOpenActions, rpm: _rpm }: { onOpenActions: () => void; rpm: number }) {
  useText('control-screens-not-probing')
  const machine = useCamStore(controlMachine)
  const machineId = machine?.id ?? 'default'
  const newUi = useSyncExternalStore(subscribeNewUi, isNewUiOn, () => false)
  const storedActions = useMachineActions((s) => s.byMachine[machineId])
  const parkMachine = useCamStore(parkCarrierMachine)
  const buttons = useMemo(() => editableMacroButtons(parkMachine, storedActions), [parkMachine, storedActions])
  const visibleButtons = buttons.filter(({ macro }) => !macro.hidden)
  const userMacros = useMemo(() => buttons.filter((button) => !button.park && !button.macro.hidden)
    .map((button) => button.macro), [buttons])
  const fallbackParks = visibleButtons.flatMap((button) => button.park ? [button.park] : [])
  const safeZ = machineSafeZValue(parkMachine, storedActions)
  const macroRun = useSyncExternalStore(subscribeMacroRun, activeMacroRun, () => null)
  const outputPins = useMachineControl((s) => s.outputPins)
  const macroOutputs = useMemo(() => {
    const outputs = machineOutputList(machine)
    return new Map(userMacros.map((macro) => [
      macro.id, selectedMacroOutput(outputs, macro.drivesOutput),
    ]))
  }, [machine, userMacros])
  useEffect(() => watchOutputPins(
    [...macroOutputs.values()].flatMap((output) => output ? [output.pin] : []),
  ), [macroOutputs])
  const connected = useMachineControl((s) => s.connectionPhase) === 'connected'
  const homed = useMachineControl((s) => s.homed)
  // Operator 2026-09-14 ("A: Flash, all motion off"): a park is motion.
  const estopLatched = useSyncExternalStore(subscribeEstopNeedsReset, estopNeedsReset, () => true)
  const liveGates = useLiveControlGates(() => {
    const state = useMachineControl.getState()
    const canAct = connected && state.job.phase !== 'streaming' && state.job.phase !== 'paused'
    const canPark = canAct && !estopLatched && state.machineState === 'idle' && homed
    return {
      park: { disabled: !canPark, allowed: !!canPark, refusal: null },
      macro: { disabled: !canAct || macroRun !== null, allowed: canAct && macroRun === null, refusal: null },
      running: { disabled: false, allowed: true, refusal: null },
    }
  })
  const [parkError, setParkError] = useState<string | null>(null)

  const [macroEditorOpen, setMacroEditorOpen] = useState(false)
  const [armedId, setArmedId] = useState<string | null>(null)
  const armTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const collapsed = useControlPanelCollapsed('macros')
  // P2-6 (owner 11-19): a long name gets the cells it needs, the column shows the rows it has room for
  // and the last macros wait behind "N more"; Continue / Stop always show while a macro runs.
  const keepItems: MacroFoldItem[] = [
    ...(macroRun !== null && macroRun.phase === 'held' ? [{ name: controlText('MacroPanel.text023') }] : []),
    ...(macroRun !== null ? [{ name: controlText('MacroPanel.text025') }] : []),
  ]
  const foldItems: MacroFoldItem[] = [
    ...visibleButtons.map(({ macro: m, park: p }): MacroFoldItem => ({
      name: m.name,
      short: parkShortName(m.name),
      glyph: !!p,
      // The tool-change chip beside position macros is gone (owner 11-20: a Machine setting).
      besideWidth: 0,
    })),
    ...keepItems,
  ]
  const { gridRef: macroGridRef, layout: foldLayout, open: foldOpen, setOpen: setFoldOpen } =
    useMacroFold(newUi && !collapsed, machineId, foldItems, keepItems.length)
  const cellOf = new Map<number, MacroCell>(foldLayout ? foldLayout.shown.map((i, k) => [i, foldLayout.cells[k]]) : [])
  const shownButtons = foldLayout ? visibleButtons.filter((_, i) => cellOf.has(i)) : visibleButtons
  const hiddenButtons = foldLayout ? visibleButtons.filter((_, i) => !cellOf.has(i)) : []
  const cellStyle = (cell: MacroCell | undefined) =>
    cell ? { gridRow: String(cell.row), gridColumn: `${cell.col} / span ${cell.span}` } : undefined
  const keepCell = (k: number) => cellOf.get(visibleButtons.length + k)
  useEffect(
    () => () => {
      if (armTimer.current !== null) clearTimeout(armTimer.current)
    },
    [],
  )
  useEffect(() => {
    if (armedId !== null && !userMacros.some((m) => m.id === armedId)) {
      setArmedId(null)
      if (armTimer.current !== null) clearTimeout(armTimer.current)
    }
  }, [armedId, userMacros])

  // WO-1707: every macro's own press - a folded custom button's confirm-first
  // flag arms on the first press and fires on the second within the window,
  // the same guard the old custom-button grid gave; a plain macro fires at
  // once, as it always has.
  const pressMacro = (m: MachineMacro) => {
    if (m.confirm && armedId !== m.id) {
      setArmedId(m.id)
      if (armTimer.current !== null) clearTimeout(armTimer.current)
      armTimer.current = setTimeout(() => setArmedId(null), ARM_WINDOW_MS)
      return
    }
    setArmedId(null)
    if (armTimer.current !== null) clearTimeout(armTimer.current)
    runUserMacro(m)
  }

  return (
    <section className="panel control-panel">
      <div className="panel-header">
        {/* UI-DESIGN-RULES 6.1 row 4: in the New UI the heading is the button to the macro editor
            (gear inside); the pen and the body's "Add macros" button go */}
        {newUi
          ? <HeadingButton label={controlText('MacroPanel.text001')} hint={controlText('MacroPanel.text003')}
              onPress={() => setMacroEditorOpen(true)} testId="control-macros-edit" />
          : <span className="panel-title">{controlText('MacroPanel.text001')}</span>}
        {/* WO-184: folded, Macros used to show NOTHING. What is worth a glance
            is WHAT IS WIRED UP - how many buttons are waiting behind the fold
            - so an empty rig reads as empty rather than as a panel that
            happens to be shut. Both counts come from the per-machine actions
            store, so configuring one updates this live. */}
        {collapsed && (
          <ControlCollapsedReadout testId="control-macros-collapsed-values">
            {fallbackParks.length === 0 && userMacros.length === 0
              ? controlText('MacroPanel.text002')
              : [
                  fallbackParks.length > 0 ? `${fallbackParks.length} park${fallbackParks.length === 1 ? '' : 's'}` : null,
                  userMacros.length > 0 ? `${userMacros.length} macro${userMacros.length === 1 ? '' : 's'}` : null,
                ]
                  .filter(Boolean)
                  .join(' - ')}
          </ControlCollapsedReadout>
        )}
        {/* WO-184: the gear is a CONTROL, and a collapsed panel keeps only
            READINGS - it also stole the header width the readout needs. It
            folds with the body; the transport bar's "Machine actions" button
            reaches the same modal while Macros is shut. */}
        {!collapsed && !newUi && (
          <button
            className="panel-action-btn"
            data-testid="control-macros-edit"
            onClick={() => setMacroEditorOpen(true)}
            data-tooltip={controlText('MacroPanel.text003')}
            aria-label={controlText('MacroPanel.text004')}
          >
            <SquarePen size={13} />
          </button>
        )}
        {/* 6.1 round 2 (owner 11-18 17:28Z: "what is the difference between the gear and the slider"):
            in the New UI machine actions open from the Spindle heading, so Macros has one door */}
        {!collapsed && !newUi && (
          <button
            className="panel-action-btn"
            data-testid="control-actions-gear"
            onClick={onOpenActions}
            data-tooltip={controlText('MacroPanel.text005')}
            aria-label={controlText('MacroPanel.text006')}
          >
            <Settings2 size={13} />
          </button>
        )}
        {/* WO-116: same Work offsets chevron as every other rail panel. An
            ARMED confirm button survives the fold - armedId is state on this
            panel, which stays mounted; the arm window still times out. */}
        <ControlPanelCollapseToggle
          panel="macros"
          testId="control-macros-toggle"
          collapseTip={controlText('MacroPanel.text007')}
          expandTip={controlText('MacroPanel.text008')}
        />
      </div>
      {!collapsed && (
      <div className="panel-body control-macro-body">
        {/* Owner 11-18: the loaded program's Fit trace and Park + clamp, drawn here by the Program module */}
        {newUi && <div className="control-macro-grid ui2-macro-program-actions" data-testid="control-macro-program-actions" ref={setProgramActionsSlot} />}
        {parkError && (
          <div className="control-park-error" data-testid="control-park-error">
            {parkError}
          </div>
        )}
        {visibleButtons.length > 0 ? (
          <div className="control-macro-grid" data-testid="control-user-macro-grid" ref={macroGridRef}
            data-macro-rows={foldLayout?.rows}>
            {shownButtons.map(({ macro: m, park: p }) => {
              const cell = cellOf.get(visibleButtons.findIndex((b) => b.macro.id === m.id))
              if (p) return (
              <button
                key={m.id}
                style={cellStyle(cell)}
                className={`control-macro-btn macro-${m.color ?? 'green'}`}
                data-testid={`control-park-${p.id}`}
                ref={liveGates.bind('park')}
                data-tooltip={
                  connected && estopLatched
                    ? ESTOP_BLOCKS_MOTION
                    : !homed && connected
                    ? machineHasNoHomeSwitches(machine)
                      ? noHomeSwitchesRefusal(
                          controlText('MacroPanel.text009'),
                        )
                      : controlText('MacroPanel.text010')
                    : controlText('MacroPanel.text011', { value1: String(p.x), value2: String(p.y) })
                }
                onClick={() => {
                  const r = runParkMove(p, safeZ)
                  setParkError(r.ok ? null : (r.reason ?? controlText('MacroPanel.text012')))
                }}
              >
                <ParkingSquare size={12} /> <span className="control-macro-name" data-short={parkShortName(m.name)}>{m.name}</span>
              </button>
              )
              const running = macroRun?.macroId === m.id
              const outputOn = connected && outputReadbackOn(macroOutputs.get(m.id), outputPins) === true
              const armed = armedId === m.id
              const macroButton = (
                <button
                  className={`control-macro-btn ${running || armed ? 'macro-armed' : `macro-${m.color ?? 'cyan'}`} ${outputOn ? 'control-latched' : ''}`}
                  data-testid={`control-user-macro-${m.id}`}
                  ref={liveGates.bind(running ? 'running' : 'macro')}
                  aria-pressed={m.drivesOutput ? outputOn : running}
                  // The running label says more than a name; it wraps rather than clips.
                  style={{
                    ...(running ? { whiteSpace: 'normal' as const } : {}),
                    ...cellStyle(cell),
                  }}
                  data-tooltip={
                    running
                      ? controlText('MacroPanel.text013', { value1: String(m.name) })
                      : controlText('MacroPanel.text014', { value1: String(m.name), value2: String(m.mCode !== undefined ? ` (M${m.mCode})` : '') })
                  }
                  onClick={() => {
                    if (!running) pressMacro(m)
                  }}
                >
                  <span className="control-macro-name" data-short={running ? undefined : parkShortName(m.name)}>{running
                    ? `${m.name} - ${macroRun.phase === 'held' ? 'holding' : 'running'}`
                    : armed
                      ? controlText('MacroPanel.text015')
                      : m.name}</span>
                </button>
              )
              // The owner 11-20: which park the tool change uses is a setting (Machine > Definition,
              // "Tool change parks at"), not a run-screen chip.
              return cloneElement(macroButton, { key: m.id })
            })}
            {macroRun !== null && macroRun.phase === 'held' && (
              <button
                className="control-macro-btn macro-green"
                style={cellStyle(keepCell(0))}
                data-testid="control-user-macro-continue"
                data-tooltip={controlText('MacroPanel.text022', { value1: String(macroRun.name) })}
                onClick={() => continueHeldMacro()}
              >{controlText('MacroPanel.text023')}</button>
            )}
            {macroRun !== null && (
              <button
                className="control-macro-btn macro-red"
                style={cellStyle(keepCell(macroRun.phase === 'held' ? 1 : 0))}
                data-testid="control-user-macro-stop"
                data-tooltip={controlText('MacroPanel.text024', { value1: String(macroRun.name) })}
                onClick={() => stopUserMacro()}
              >{controlText('MacroPanel.text025')}</button>
            )}
            {foldLayout?.toggle && (
              <button
                className="control-macro-btn macro-neutral control-macro-more"
                data-macro-toggle={foldOpen ? 'less' : 'more'}
                data-testid="control-macros-more"
                style={cellStyle(foldLayout.toggle)}
                aria-expanded={foldOpen}
                data-tooltip={foldOpen
                  ? controlText('MacroPanel.text031')
                  : controlText('MacroPanel.text029', { value1: String(hiddenButtons.length), value2: hiddenButtons.map((b) => b.macro.name).join(', ') })}
                onClick={(event) => {
                  const grid = event.currentTarget.parentElement
                  setFoldOpen(!foldOpen)
                  // opened past the column's foot: the column scrolls so the last row shows
                  if (!foldOpen) requestAnimationFrame(() => grid?.scrollIntoView?.({ block: 'nearest' }))
                }}
              >
                {foldOpen ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                <span className="control-macro-name">{foldOpen
                  ? controlText('MacroPanel.text030')
                  : controlText('MacroPanel.text028', { value1: String(hiddenButtons.length) })}</span>
              </button>
            )}
          </div>
        ) : !newUi && (
          <button
            className="modal-btn modal-btn-ghost control-macro-empty"
            data-testid="control-macros-empty"
            data-tooltip={controlText('MacroPanel.text026')}
            onClick={() => setMacroEditorOpen(true)}
          >{controlText('MacroPanel.text027')}</button>
        )}
      </div>
      )}
      <MacroEditor open={macroEditorOpen} onClose={() => setMacroEditorOpen(false)} />
    </section>
  )
}

/** "Park 1" -> "P1": the short form a narrow macro button shows instead of "Par...". */
function parkShortName(name: string): string | undefined {
  const m = /^park\s*(\S{1,2})$/i.exec(name.trim())
  return m ? `P${m[1]}` : undefined
}

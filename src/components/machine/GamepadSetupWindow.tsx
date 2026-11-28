import { useWindowEscape } from './gamepadArt/useWindowEscape'
import { Toggle } from '../kit'
import styles from './gamepadArt/windowStyles.module.css'
// WO-3260: the "Set up gamepad" window. Opened from Settings > Gamepad and
// from the gear beside the gamepad toggle in the JOG title bar (the owner,
// 2026-11-01: "a simple button to define the gamepad. Then it would have a
// pop-up modal with a more visual interface, perhaps even showing a controller
// with light up buttons as they're pressed").
//
// Round 3 (the owner, 2026-11-03: "Still looks bad. Try again ... it could
// easily change the layout based on what controller was plugged in"): the
// picture is gamepadArt/GamepadArt - a true-to-shape illustration in the
// family the Gamepad id names (Xbox, PlayStation or generic, with a picker to
// override), every control named in a callout joined by a leader line, and
// the pressed control lit. The rows use that family's own button names.
//
// Step and Continuous are both taught here, side by side, with one shared
// deadman: no mode switch on the pad.
//
// NOTHING HERE MOVES THE MACHINE. The window is a .modal-backdrop, and the
// Control hook drops its arm while any dialog is open; this only reads the pad
// through the same snapshot provider and names what a press would do.

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Gamepad2, X } from './controlIcons'
import { useText } from '../../i18n'
import { useUiPrefs, GAMEPAD_ADJUSTMENTS, GAMEPAD_BUTTON_ACTION_SLOTS, GAMEPAD_BUILTIN_BUTTON_ACTIONS, DEFAULT_GAMEPAD_BUTTON_ACTIONS, readGamepadAdjustments, readGamepadButtonActions, type GamepadControlPrefs, type GamepadAdjustment, type GamepadButtonActionSlot, type GamepadButtonActionId, type GamepadBuiltinButtonAction } from '../../store/uiPrefs'
import { gamepadMacroChoices } from '../../lib/machine/gamepadButtonActions'
import { ThemedListbox } from '../ui/ThemedListbox'
import { NumericInput } from '../ui/NumericInput'
import {
  BUTTON_PARTS, GamepadArt, PAD_STYLES, detectPadStyle, padPartOf, rawKey,
  type InputDescription, type PadPart, type PadStyle,
} from './gamepadArt'
import {
  GAMEPAD_DEAD_ZONE_MAX,
  GAMEPAD_DEAD_ZONE_MIN,
  GAMEPAD_JOG_AXES,
  GAMEPAD_JOG_DIRECTIONS,
  capturedRawInput,
  connectedGamepads,
  deadmanHeld,
  emptyGamepadJogPrefs,
  findGamepad,
  noGamepadMappings,
  gamepadContinuousSpeedScale,
  gamepadFingerprint,
  gamepadMappingClash,
  gamepadSetMappings,
  gamepadSnapshots,
  normalizeGamepadAxis,
  readGamepadGesture,
  readGamepadJogPrefs,
  standardGamepadJogPrefs,
  sameRawInput,
  type GamepadJogDirection,
  type GamepadJogSet,
  type GamepadRawInput,
  type GamepadSnapshot,
  type GamepadSnapshotProvider,
} from '../../lib/machine/gamepadJogInput'

type HoldWords = ReturnType<typeof useText<'gamepad-jog-hold.wo3260'>>

type PartKey = keyof typeof import('../../i18n/locales/en/gamepad-jog-hold.wo3260').default

/** The family's own name for a drawn part: Xbox letters and bumpers,
 *  PlayStation shapes and L1/R2, or plain positions for a generic pad. */
function styledPartName(part: PadPart, style: PadStyle, t: HoldWords): string {
  const shared: Partial<Record<PadPart, PartKey>> = {
    DUp: 'partDUp', DDown: 'partDDown', DLeft: 'partDLeft', DRight: 'partDRight', LS: 'partLS', RS: 'partRS',
  }
  const sharedKey = shared[part]
  if (sharedKey !== undefined) return t(sharedKey)
  if (part === 'Touchpad') return t(style === 'playstation' ? 'psPartTouchpad' : 'partTouchpad')
  const prefix = style === 'playstation' ? 'psPart' : style === 'generic' ? 'genPart' : 'part'
  return t(`${prefix}${part}` as PartKey)
}

/** The drawn part's name for a raw input, or null when the layout has none. */
function partName(input: GamepadRawInput, style: PadStyle, t: HoldWords): string | null {
  if (input.kind === 'button') {
    const part = BUTTON_PARTS[input.index]
    return part === undefined ? null : styledPartName(part, style, t)
  }
  const stick = input.index < 2 ? 'LS' : input.index < 4 ? 'RS' : null
  if (stick === null) return null
  const horizontal = input.index % 2 === 0
  const way = horizontal ? (input.sign === 1 ? 'Right' : 'Left') : (input.sign === 1 ? 'Down' : 'Up')
  return t(`part${stick}${way}` as PartKey)
}

function rawName(input: GamepadRawInput, t: HoldWords): string {
  return input.kind === 'button'
    ? t('rawButton', { index: input.index })
    : t('rawAxis', { index: input.index, sign: input.sign === 1 ? '+' : '-' })
}

function padSignature(pads: readonly GamepadSnapshot[]): string {
  return pads.map((pad) => `${pad.index}|${pad.id}|${pad.buttons.map((b) => (b.pressed ? 1 : 0)).join('')}|${pad.axes.map((a) => Math.round(a * 100)).join(',')}`).join(';')
}

type Slot = { set: GamepadJogSet; direction: GamepadJogDirection } | 'deadman' | GamepadAdjustment | GamepadButtonActionSlot

const isActionSlot = (slot: Slot): slot is GamepadButtonActionSlot =>
  typeof slot === 'string' && (GAMEPAD_BUTTON_ACTION_SLOTS as readonly string[]).includes(slot)

/** P2-13: the catalogue key for a built-in action's name. */
const ACTION_KEY: Record<GamepadBuiltinButtonAction, PartKey> = {
  homeAll: 'actHomeAll', homeX: 'actHomeX', homeY: 'actHomeY', homeZ: 'actHomeZ', safeZ: 'actSafeZ', unlock: 'actUnlock',
  gotoXY0: 'actGotoXY0', spindleCw: 'actSpindleCw', spindleCcw: 'actSpindleCcw', spindleOff: 'actSpindleOff',
  coolantMist: 'actCoolantMist', coolantFlood: 'actCoolantFlood', coolantOff: 'actCoolantOff',
}

function sameSlot(a: Slot | null, b: Slot): boolean {
  if (a === null) return false
  if (typeof a === 'string' || typeof b === 'string') return a === b
  return a.set === b.set && a.direction === b.direction
}

const LIT = 'var(--accent)'
const TEACH = 'var(--warning)'

// ── The window ───────────────────────────────────────────────────────────

/** What the window's live pad lights: the pressed parts, the sticks and the
 *  raw inputs ("button:7", "axis:0:+") that are active past the dead zone. */
function livePad(pad: GamepadSnapshot | null, deadZone: number) {
  const lit = new Set<PadPart>()
  const active = new Set<string>()
  const sticks = { LS: { x: 0, y: 0 }, RS: { x: 0, y: 0 } }
  if (pad === null) return { lit, active, sticks }
  pad.buttons.forEach((b, i) => {
    if (!b.pressed) return
    active.add(`button:${i}`)
    const part = BUTTON_PARTS[i]
    if (part !== undefined) lit.add(part)
  })
  const axis = (i: number) => {
    const raw = pad.axes[i]
    return raw === undefined || !Number.isFinite(raw) ? 0 : Math.max(-1, Math.min(1, raw))
  }
  pad.axes.forEach((_, i) => {
    const n = normalizeGamepadAxis(axis(i), deadZone)
    if (n !== 0) active.add(`axis:${i}:${n > 0 ? '+' : '-'}`)
  })
  sticks.LS = { x: axis(0), y: axis(1) }
  sticks.RS = { x: axis(2), y: axis(3) }
  if (normalizeGamepadAxis(axis(0), deadZone) !== 0 || normalizeGamepadAxis(axis(1), deadZone) !== 0) lit.add('LS')
  if (normalizeGamepadAxis(axis(2), deadZone) !== 0 || normalizeGamepadAxis(axis(3), deadZone) !== 0) lit.add('RS')
  return { lit, active, sticks }
}

export function GamepadSetupWindow({
  onClose,
  provider = gamepadSnapshots,
  pollMs = 50,
}: {
  onClose: () => void
  provider?: GamepadSnapshotProvider
  pollMs?: number
}) {
  const t = useText('gamepad-jog-hold.wo3260')
  const stored = useUiPrefs((s) => s.gamepadJog)
  const setGamepadJog = useUiPrefs((s) => s.setGamepadJog)
  // Nothing saved yet (or saved by another version): the Xbox layout's
  // defaults are filled in, so the first Apply is all a standard pad needs.
  const [draft, setDraft] = useState<GamepadControlPrefs>(() => {
    const read = readGamepadJogPrefs(stored)
    return read.status === 'ok'
      ? { ...read.prefs, adjustments: readGamepadAdjustments(stored), buttonActions: readGamepadButtonActions(stored) }
      : { ...standardGamepadJogPrefs(), buttonActions: { ...DEFAULT_GAMEPAD_BUTTON_ACTIONS } }
  })
  const [pads, setPads] = useState<GamepadSnapshot[]>([])
  const [teaching, setTeaching] = useState<Slot | null>(null)
  const [stolen, setStolen] = useState<string[]>([])
  useEffect(() => {
    if (stolen.length === 0) return
    const timer = setTimeout(() => setStolen([]), 900)
    return () => clearTimeout(timer)
  }, [stolen])
  const [clash, setClash] = useState<string | null>(null)
  // The picture follows the pad the browser names; the picker overrides it
  // for this visit (a view choice, not part of the stored mapping).
  const [styleOverride, setStyleOverride] = useState<PadStyle | null>(null)
  const baseline = useRef<GamepadSnapshot | null>(null)
  const signature = useRef('')
  const teachingRef = useRef<Slot | null>(null)
  const fingerprint = draft.deviceFingerprint ?? (pads.length > 0 ? gamepadFingerprint(pads[0]) : null)
  const fingerprintRef = useRef<string | null>(fingerprint)
  useEffect(() => { fingerprintRef.current = fingerprint }, [fingerprint])

  const assignRef = useRef<(slot: Slot, input: GamepadRawInput | null) => void>(() => {})
  const assignSlot = (slot: Slot, input: GamepadRawInput | null) => assignRef.current(slot, input)

  const beginTeach = (slot: Slot | null, from: GamepadSnapshot | null) => {
    teachingRef.current = slot
    baseline.current = from
    setTeaching(slot)
  }

  useEffect(() => {
    // Teach: the first input that moved from where it rested when Teach was
    // pressed. Read in the poll, so nothing waits on a render.
    const capture = (now: readonly GamepadSnapshot[]) => {
      const slot = teachingRef.current
      if (slot === null) return
      const target = findGamepad(now, fingerprintRef.current)
      if (target === null) return
      if (baseline.current === null || baseline.current.index !== target.index) {
        baseline.current = target
        return
      }
      const got = capturedRawInput(baseline.current, target, slot === 'deadman')
      if (got === null) return
      assignSlot(slot, got)
      setClash(null)
      beginTeach(null, null)
    }
    const poll = () => {
      const next = connectedGamepads(provider())
      capture(next)
      const sig = padSignature(next)
      if (sig === signature.current) return
      signature.current = sig
      setPads(next)
    }
    poll()
    const timer = setInterval(poll, pollMs)
    return () => clearInterval(timer)
  }, [provider, pollMs])

  const frame = useRef<HTMLDivElement>(null)
  const onKeyDownCapture = useWindowEscape(true, 'gamepad-setup', onClose, frame)

  const pad = findGamepad(pads, fingerprint)
  const asleep = pads.length === 0
  const detectedStyle = detectPadStyle(pad?.id ?? fingerprint)
  const style = styleOverride ?? detectedStyle
  const layoutName = (which: PadStyle) => t(which === 'xbox' ? 'layoutXbox' : which === 'playstation' ? 'layoutPlaystation' : 'layoutGeneric')
  const partLabel = (part: PadPart) => styledPartName(part, style, t)
  const groupLabel = (part: PadPart) =>
    part === 'LS' ? t('groupLS') : part === 'RS' ? t('groupRS') : part === 'DUp' ? t('groupDpad') : t('groupFace')

  const slotId = (slot: Slot) => typeof slot === 'string' ? slot : `${slot.set}-${slot.direction}`
  const allSlots: Slot[] = ['deadman', ...GAMEPAD_ADJUSTMENTS, ...GAMEPAD_BUTTON_ACTION_SLOTS,
    ...(['step', 'continuous'] as const).flatMap((set) => GAMEPAD_JOG_DIRECTIONS.map((direction) => ({ set, direction }))),
  ]
  const getInput = (prefs: GamepadControlPrefs, slot: Slot) => slot === 'deadman' ? prefs.deadman
    : isActionSlot(slot) ? prefs.buttonActions?.[slot]?.input ?? null
    : typeof slot === 'string' ? prefs.adjustments?.[slot] ?? null : gamepadSetMappings(prefs, slot.set)[slot.direction]
  const writeInput = (prefs: GamepadControlPrefs, slot: Slot, input: GamepadRawInput | null): GamepadControlPrefs => {
    if (slot === 'deadman') return { ...prefs, deadman: input?.kind === 'button' ? input : null }
    if (isActionSlot(slot)) return { ...prefs, buttonActions: { ...prefs.buttonActions, [slot]: { input, action: prefs.buttonActions?.[slot]?.action ?? null } } }
    if (typeof slot === 'string') return { ...prefs, adjustments: { ...prefs.adjustments, [slot]: input } }
    return slot.set === 'step'
      ? { ...prefs, mappings: { ...prefs.mappings, [slot.direction]: input } }
      : { ...prefs, continuous: { ...(prefs.continuous ?? noGamepadMappings()), [slot.direction]: input } }
  }
  const setSlot = (slot: Slot, input: GamepadRawInput | null) => {
    const taken = input === null ? [] : allSlots.filter((other) => !sameSlot(other, slot) && sameRawInput(getInput(draft, other), input))
    let next = draft
    for (const other of taken) next = writeInput(next, other, null)
    setDraft(writeInput(next, slot, input))
    setStolen(taken.map(slotId))
    setClash(null)
  }
  // The poll reads the latest draft via this ref; it does not install a new timer per edit.
  useEffect(() => { assignRef.current = setSlot })

  const apply = () => {
    const found = gamepadMappingClash(draft)
    if (found !== null) {
      const role = (set: GamepadJogSet | undefined, direction: GamepadJogDirection) =>
        `${set === 'continuous' ? t('continuousTitle') : t('stepTitle')} ${direction}`
      setClash(found.kind === 'deadman-is-direction'
        ? t('clashDeadman', { direction: role(found.set, found.direction) })
        : t('clashShared', { first: role(found.firstSet, found.first), second: role(found.secondSet, found.second) }))
      return
    }
    // P2-13: action buttons are stored only once one of them runs something; with none, a stored
    // setup reads back exactly as it was written (the defaults offer View and Menu, running nothing).
    const { buttonActions, ...rest } = draft
    const anyAction = Object.values(buttonActions ?? {}).some((entry) => entry?.action != null)
    setGamepadJog(anyAction ? { ...rest, buttonActions, deviceFingerprint: fingerprint } : { ...rest, deviceFingerprint: fingerprint })
    onClose()
  }

  const { lit, active, sticks } = livePad(pad, draft.deadZone)
  const gesture = pad === null ? null : readGamepadGesture(pad, draft)
  const deadman = pad !== null && deadmanHeld(pad, draft)
  const slotInput = (slot: Slot) => getInput(draft, slot)
  const teachParts = new Set<PadPart>()
  if (teaching !== null) {
    const part = padPartOf(slotInput(teaching))
    if (part !== null) teachParts.add(part)
  }

  const roleName = (slot: Slot) => slot === 'deadman'
    ? t('deadman')
    : isActionSlot(slot) ? t('actionSlot', { n: GAMEPAD_BUTTON_ACTION_SLOTS.indexOf(slot) + 1 })
    : typeof slot === 'string' ? t(slot) : `${slot.set === 'step' ? t('stepTitle') : t('continuousTitle')} ${slot.direction}`

  // P2-13: what an action button can run - the built-ins, then this machine's macros and parks.
  const macroChoices = gamepadMacroChoices()
  const actionName = (id: GamepadButtonActionId): string => (GAMEPAD_BUILTIN_BUTTON_ACTIONS as readonly string[]).includes(id)
    ? t(ACTION_KEY[id as GamepadBuiltinButtonAction])
    : macroChoices.find((c) => c.id === id)?.name ?? t('actMacroGone')
  const actionOptions = [
    { value: '', label: t('actionNone') },
    ...GAMEPAD_BUILTIN_BUTTON_ACTIONS.map((id) => ({ value: id, label: t(ACTION_KEY[id]) })),
    ...macroChoices.map((c) => ({ value: c.id, label: c.name })),
  ]
  const setAction = (slot: GamepadButtonActionSlot, action: GamepadButtonActionId | null) => setDraft((d) => ({
    ...d, buttonActions: { ...d.buttonActions, [slot]: { input: d.buttonActions?.[slot]?.input ?? null, action } },
  }))

  // The callouts: every role a raw input carries, and whether that input is
  // being taught, active right now, mapped or free.
  const roles = new Map<string, string[]>()
  const addRole = (input: GamepadRawInput | null, text: string) => {
    if (input === null) return
    const key = rawKey(input)
    roles.set(key, [...(roles.get(key) ?? []), text])
  }
  addRole(draft.deadman, t('roleDeadman'))
  for (const action of GAMEPAD_ADJUSTMENTS) addRole(draft.adjustments?.[action] ?? null, t(action))
  for (const slot of GAMEPAD_BUTTON_ACTION_SLOTS) {
    const entry = draft.buttonActions?.[slot]
    if (entry?.action != null) addRole(entry.input, actionName(entry.action))
  }
  for (const set of ['step', 'continuous'] as const) {
    for (const direction of GAMEPAD_JOG_DIRECTIONS) {
      addRole(gamepadSetMappings(draft, set)[direction], set === 'step' ? t('roleStep', { direction }) : t('roleContinuous', { direction }))
    }
  }
  const teachingInput = teaching === null ? null : slotInput(teaching)
  const teachKey = teachingInput === null ? null : rawKey(teachingInput)
  const describe = (raw: string): InputDescription => {
    const text = roles.get(raw)
    if (raw === teachKey) return { text: text?.join(' \u00b7 ') ?? '\u2014', state: 'teach' }
    if (text === undefined) return { text: '\u2014', state: active.has(raw) ? 'lit' : 'off' }
    return { text: text.join(' \u00b7 '), state: active.has(raw) ? 'lit' : 'idle' }
  }

  const now: ReactNode = (() => {
    if (teaching !== null) return t('nowTeach', { role: roleName(teaching) })
    if (pad === null || gesture === null) return <span className="mform-hint">{t('nowWaiting')}</span>
    const motion = gesture.kind === 'neutral'
      ? t('nowNeutral')
      : gesture.kind === 'simultaneous'
        ? t('nowSimultaneous')
        : gesture.kind === 'diagonal'
          ? t('nowHold', { direction: gesture.moves.map((m) => `${m.axis}${m.sign === 1 ? '+' : '-'}`).join(' ') })
        : gesture.set === 'step'
          ? t('nowStep', { direction: `${gesture.axis}${gesture.sign === 1 ? '+' : '-'}` })
          : t('nowHold', { direction: `${gesture.axis}${gesture.sign === 1 ? '+' : '-'}` })
    return <>{t('nowDeadman', { state: deadman ? t('held') : t('released') })} {motion}</>
  })()

  const inputCell = (slot: Slot, input: GamepadRawInput | null) => {
    if (sameSlot(teaching, slot)) return <em className={styles.teaching}>{t('teaching')}</em>
    if (input === null) return <span className={`mform-hint ${styles.hint}`}>{t('unmapped')}</span>
    const full = partName(input, style, t)
    // Operator 11-21: one line in the mapping cell - a part with a short form shows
    // only that, "(LT) button 6"; the drawing's callouts keep the full name.
    const name = full?.match(/(\([^()]+\))\s*$/)?.[1] ?? full
    return (
      <>
        {name ?? rawName(input, t)}
        {name !== null && <span className={`mform-hint ${styles.rawInput}`}>{rawName(input, t)}</span>}
      </>
    )
  }

  const row = (slot: Slot, label: string, rowLit: boolean) => {
    const input = slotInput(slot)
    const isTeaching = sameSlot(teaching, slot)
    return (
      <div key={slotId(slot)} className={`${styles.teachRow} ${typeof slot === 'string' ? styles.teachRowWide : ''}`}
        data-testid={`gamepad-setup-row-${slotId(slot)}`}
        data-lit={rowLit ? '1' : '0'} data-stolen={stolen.includes(slotId(slot)) ? '1' : '0'}
        data-teaching={isTeaching ? '1' : '0'}
        style={{
          boxShadow: stolen.includes(slotId(slot)) ? 'inset 0 0 0 2px var(--warning)' : undefined,
          outline: isTeaching ? `2px solid ${TEACH}` : rowLit ? `2px solid ${LIT}` : undefined,
        }}>
        <span className={`mform-label ${styles.teachLabel}`} data-tooltip={label}>{label}</span>
        <span data-testid={`gamepad-setup-map-${slotId(slot)}`}
         className={styles.mappedInput}>
          {inputCell(slot, input)}
        </span>
        <button type="button" className={`modal-btn modal-btn-ghost ${styles.compactButton}`}
          data-testid={`gamepad-setup-teach-${slotId(slot)}`}
          disabled={pad === null && !isTeaching}
          onClick={() => beginTeach(isTeaching ? null : slot, isTeaching ? null : pad)}>
          {isTeaching ? t('cancelTeach') : t('teach')}
        </button>
        <button type="button" className={`modal-btn modal-btn-ghost ${styles.compactButton}`}
          data-testid={`gamepad-setup-clear-${slotId(slot)}`}
          disabled={input === null}
          onClick={() => setSlot(slot, null)}>
          {t('clear')}
        </button>
      </div>
    )
  }

  /** P2-13: one action slot - Slot N, the button taught for it (Teach, Clear), then what it runs (owner ruling 11-22). */
  const actionCell = (slot: GamepadButtonActionSlot) => {
    const input = slotInput(slot)
    const isTeaching = sameSlot(teaching, slot)
    const entry = draft.buttonActions?.[slot]
    const chosen = entry?.action ?? null
    const rowLit = input !== null && active.has(rawKey(input))
    const button = input === null ? null : partName(input, style, t) ?? rawName(input, t)
    return (
      <div key={slot} className={styles.actionCell} data-testid={`gamepad-setup-row-${slot}`}
        data-lit={rowLit ? '1' : '0'} data-stolen={stolen.includes(slot) ? '1' : '0'} data-teaching={isTeaching ? '1' : '0'}
        style={{
          boxShadow: stolen.includes(slot) ? 'inset 0 0 0 2px var(--warning)' : undefined,
          outline: isTeaching ? `2px solid ${TEACH}` : rowLit ? `2px solid ${LIT}` : undefined,
        }}>
        <span className={`mform-label ${styles.actionSlotName}`} data-testid={`gamepad-setup-slot-${slot}`}>
          {t('actionSlotShort', { n: GAMEPAD_BUTTON_ACTION_SLOTS.indexOf(slot) + 1 })}
        </span>
        <span data-testid={`gamepad-setup-map-${slot}`} className={`mform-label ${styles.actionButtonName}`} data-tooltip={button ?? undefined}>
          {isTeaching ? <em className={styles.teaching}>{t('teaching')}</em> : button ?? <span className={`mform-hint ${styles.hint}`}>{t('actionNotTaught')}</span>}
        </span>
        <button type="button" className={`modal-btn modal-btn-ghost ${styles.compactButton}`}
          data-testid={`gamepad-setup-teach-${slot}`}
          disabled={pad === null && !isTeaching}
          onClick={() => beginTeach(isTeaching ? null : slot, isTeaching ? null : pad)}>
          {isTeaching ? t('cancelTeach') : t('teach')}
        </button>
        <button type="button" className={`modal-btn modal-btn-ghost ${styles.compactButton}`}
          data-testid={`gamepad-setup-clear-${slot}`}
          disabled={input === null && chosen === null}
          onClick={() => setDraft((d) => ({ ...d, buttonActions: { ...d.buttonActions, [slot]: { input: null, action: null } } }))}>
          {t('clear')}
        </button>
        <span className={styles.actionPick}>
          <ThemedListbox
            testId={`gamepad-setup-action-${slot}`}
            ariaLabel={t('actionFor', { button: button ?? roleName(slot) })}
            value={chosen ?? ''}
            options={chosen !== null && !actionOptions.some((o) => o.value === chosen)
              ? [...actionOptions, { value: chosen, label: t('actMacroGone') }] : actionOptions}
            onChange={(picked) => setAction(slot, picked === '' ? null : picked as GamepadButtonActionId)}
          />
        </span>
      </div>
    )
  }

  const column = (set: GamepadJogSet) => {
    const scale = set === 'step' ? draft.speedScale : gamepadContinuousSpeedScale(draft)
    return (
      <div className={styles.mappingColumn} data-testid={`gamepad-setup-set-${set}`}>
        <div className={`mform-section-header ${styles.teachSection}`}>{set === 'step' ? t('stepTitle') : t('continuousTitle')}</div>
        {GAMEPAD_JOG_DIRECTIONS.map((direction) => row(
          { set, direction },
          direction,
          gesture?.kind === 'direction' && gesture.set === set
            && `${gesture.axis}${gesture.sign === 1 ? '+' : '-'}` === direction,
        ))}
        <div className={`mform-row ${styles.speedRow}`}>
          <label className="mform-label">{t('speed')}</label>
          <NumericInput
           className="mform-input mform-input-sm"
            ariaLabel={`${set === 'step' ? t('stepTitle') : t('continuousTitle')} ${t('speed')}`}
            value={Math.round(scale * 100)}
            min={1}
            max={100}
            step={5}
            onChange={(percent) => setDraft((d) => set === 'step'
              ? { ...d, speedScale: percent / 100 }
              : { ...d, continuousSpeedScale: percent / 100 })}
          />
        </div>
      </div>
    )
  }

  const padOptions = pads.map((p) => ({
    value: gamepadFingerprint(p),
    label: t('padOption', { name: p.id, slot: p.index }),
  }))

  // The owner 11-20: one screen - the drawing on the left, every teach row in one
  // dense column on the right, nothing below the fold at 1680x979.
  const dialog = (
    <div ref={frame} tabIndex={-1} onKeyDownCapture={onKeyDownCapture} className="modal-backdrop" data-testid="gamepad-setup-backdrop"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div data-testid="gamepad-setup-window" role="dialog" aria-label={t('windowTitle')}
       className={`modal-container ${styles.setupWindow}`}>
        <div className="modal-header">
          <Gamepad2 size={14} className="modal-header-icon" />
          <span className="modal-title">{t('windowTitle')}</span>
          <button type="button" className="modal-close-btn" aria-label={t('close')} data-tooltip={t('close')}
            data-testid="gamepad-setup-close" onClick={onClose}>
            <X size={14} />
          </button>
        </div>
        <div className={`modal-body ${styles.setupBody}`}>
         <div className={styles.padSide}>
          <div className={`mform-row ${styles.row}`}>
            <label className="mform-label">{t('pad')}</label>
            {pads.length === 0
              ? <span className={`mform-hint ${styles.hint}`} data-testid="gamepad-setup-no-pads">{t('padNone')}</span>
              : pads.length === 1
                ? <span className={styles.padName} data-testid="gamepad-setup-pad" data-tooltip={padOptions[0].label}>{padOptions[0].label}</span>
                : (
                  <ThemedListbox
                    testId="gamepad-setup-pad"
                    ariaLabel={t('pad')}
                    value={fingerprint ?? ''}
                    options={padOptions}
                    onChange={(chosen) => setDraft((d) => ({ ...d, deviceFingerprint: chosen }))}
                  />
                )}
            <span className={styles.spacer} />
            <label className={`mform-label ${styles.layoutLabel}`}>{t('layout')}</label>
            <span className={styles.layoutPick}>
            <ThemedListbox
              testId="gamepad-setup-layout"
              ariaLabel={t('layout')}
              value={style}
              options={PAD_STYLES.map((which) => ({
                value: which,
                label: which === detectedStyle && !asleep ? t('layoutDetected', { layout: layoutName(which) }) : layoutName(which),
              }))}
              onChange={(chosen) => setStyleOverride(chosen === detectedStyle ? null : chosen as PadStyle)}
            />
            </span>
          </div>
          {fingerprint !== null && pad === null && pads.length > 0 && (
            <div className="mform-hint" data-testid="gamepad-setup-pad-absent">{t('savedPadAbsent', { name: fingerprint })}</div>
          )}
          {asleep && (
            <div role="status" data-testid="gamepad-setup-wake"
             className={styles.wakeBanner}>
              <b>{t('wake')}</b>
            </div>
          )}
          <div className={styles.drawingBox}>
            <GamepadArt style={style} lit={lit} teach={teachParts} sticks={sticks} label={t('drawing')}
              partName={partLabel} groupName={groupLabel} describe={describe} />
          </div>
          <div className={styles.actionsBox} data-testid="gamepad-setup-actions">
            <div className={`mform-section-header ${styles.teachSection}`}>{t('actionsTitle')}</div>
            <div className={styles.actionGrid}>
              {GAMEPAD_BUTTON_ACTION_SLOTS.map((slot) => actionCell(slot))}
            </div>
          </div>
          <div className={`mform-row ${styles.liveRow}`} data-testid="gamepad-setup-now">
            <label className="mform-label">{t('now')}</label>
            <span>{now}</span>
          </div>
          <div className={`mform-row ${styles.deadZoneRow}`}>
            <label className="mform-label">{t('deadZone')}</label>
            <NumericInput
             className="mform-input mform-input-sm"
              ariaLabel={t('deadZone')}
              value={draft.deadZone}
              min={GAMEPAD_DEAD_ZONE_MIN}
              max={GAMEPAD_DEAD_ZONE_MAX}
              step={0.05}
              onChange={(deadZone) => setDraft((d) => ({ ...d, deadZone }))}
            />
            {GAMEPAD_JOG_AXES.map((axis) => (
              <span key={axis} className="op-check-label">
                <Toggle
                  on={draft.inverted[axis]}
                  label={t('invert', { axis })}
                  ariaLabel={t('invert', { axis })}
                  inputTestId={`gamepad-setup-invert-${axis}`}
                  onChange={(on) => setDraft((d) => ({ ...d, inverted: { ...d.inverted, [axis]: on } }))}
                />
              </span>
            ))}
          </div>
         </div>
         <div className={styles.teachSide} data-testid="gamepad-setup-teach-rows">
          <div className={`mform-section-header ${styles.teachSection}`}>{t('adjustmentsTitle')}</div>
          {GAMEPAD_ADJUSTMENTS.map((action) => row(action, t(action), slotInput(action) !== null && active.has(rawKey(slotInput(action)!))))}
          {row('deadman', t('deadman'), deadman)}
          {column('step')}
          {column('continuous')}
         </div>
        </div>
        <div className={`modal-footer ${styles.row}`}>
          {clash !== null && (
            <div className={`mform-hint ${styles.clash}`} role="alert" data-testid="gamepad-setup-clash">{clash}</div>
          )}
          <button type="button" className="modal-btn modal-btn-ghost" data-testid="gamepad-setup-defaults"
            onClick={() => { setDraft({ ...standardGamepadJogPrefs(fingerprint), buttonActions: { ...DEFAULT_GAMEPAD_BUTTON_ACTIONS } }); beginTeach(null, null); setClash(null) }}>
            {t('defaults', { layout: layoutName(style) })}
          </button>
          <button type="button" className="modal-btn modal-btn-ghost" data-testid="gamepad-setup-clear-all"
            onClick={() => { setDraft({ ...emptyGamepadJogPrefs(fingerprint), buttonActions: {} }); beginTeach(null, null); setClash(null) }}>
            {t('clearAll')}
          </button>
          <span className={styles.spacer} />
          <button type="button" className="modal-btn modal-btn-ghost" data-testid="gamepad-setup-cancel" onClick={onClose}>
            {t('cancel')}
          </button>
          <button type="button" className="modal-btn modal-btn-primary" data-testid="gamepad-setup-apply" onClick={apply}>
            {t('apply')}
          </button>
        </div>
      </div>
    </div>
  )
  // The owner 11-20: opened from the Jog panel header, the window sat inside the
  // Control column's stacking context, so the 3D view toolbar, view cube and
  // panel headers painted over it. It mounts on the New UI shell (its theme
  // tokens) above the whole page; without a shell it renders in place.
  const host = document.querySelector('[data-ui2]')
  return host === null ? dialog : createPortal(dialog, host)
}

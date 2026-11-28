// @vitest-environment jsdom
// WO-3260 round 3: the controller illustration. The picture follows the pad
// family the browser's Gamepad id names (Xbox, PlayStation, generic) with a
// picker to override; every control gets a callout joined by a leader line;
// the pressed control and its callout line light; the art is painted from the
// app's theme tokens only; the PlayStation layout puts both sticks low.
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

const { GamepadArt, detectPadStyle, padPartOf, rawKey, BUTTON_PARTS } = await import('../../components/machine/gamepadArt')
const { GamepadSetupWindow } = await import('../../components/machine/GamepadSetupWindow')
const { useUiPrefs } = await import('../../store/uiPrefs')

type PadPart = import('../../components/machine/gamepadArt').PadPart
type PadStyle = import('../../components/machine/gamepadArt').PadStyle
type GamepadSnapshot = import('../../lib/machine/gamepadJogInput').GamepadSnapshot

const ALL_PARTS: PadPart[] = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'View', 'Menu', 'Guide', 'DUp', 'DDown', 'DLeft', 'DRight', 'LS', 'RS']

function art(style: PadStyle, extra: Partial<Parameters<typeof GamepadArt>[0]> = {}) {
  return render(
    <GamepadArt
      style={style}
      lit={new Set()}
      teach={new Set()}
      sticks={{ LS: { x: 0, y: 0 }, RS: { x: 0, y: 0 } }}
      label="drawing"
      partName={(part) => `name:${part}`}
      groupName={(part) => `group:${part}`}
      describe={(raw) => (raw === 'button:7' ? { text: 'Deadman', state: 'lit' } : { text: '-', state: 'off' })}
      {...extra}
    />,
  )
}

const parts = (name: string) => document.querySelectorAll(`[data-pad-part="${name}"]`)
const litParts = () => Array.from(document.querySelectorAll('[data-pad-part][data-lit="1"]')).map((el) => el.getAttribute('data-pad-part')).sort()

afterEach(() => { cleanup() })

describe('WO-3260 round 3: which picture a Gamepad id gets', () => {
  it('names the Xbox family from the ids Chrome and Firefox write', () => {
    expect(detectPadStyle('Xbox 360 Controller (XInput STANDARD GAMEPAD)')).toBe('xbox')
    expect(detectPadStyle('Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b12)')).toBe('xbox')
    expect(detectPadStyle('045e-02ea-Microsoft X-Box One S pad')).toBe('xbox')
  })

  it('names the PlayStation family from DualShock and DualSense ids', () => {
    expect(detectPadStyle('Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)')).toBe('playstation')
    expect(detectPadStyle('DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)')).toBe('playstation')
    expect(detectPadStyle('054c-09cc-Wireless Controller')).toBe('playstation')
    expect(detectPadStyle('Sony PLAYSTATION(R)3 Controller')).toBe('playstation')
  })

  it('draws anything else generic, including no id at all', () => {
    expect(detectPadStyle('Desk Pad (STANDARD GAMEPAD)')).toBe('generic')
    expect(detectPadStyle('8BitDo Pro 2 (STANDARD GAMEPAD Vendor: 2dc8 Product: 6003)')).toBe('generic')
    expect(detectPadStyle('')).toBe('generic')
    expect(detectPadStyle(null)).toBe('generic')
  })

  it('maps the standard indices to parts, the touchpad press included', () => {
    expect(BUTTON_PARTS[17]).toBe('Touchpad')
    expect(padPartOf({ kind: 'button', index: 17 })).toBe('Touchpad')
    expect(padPartOf({ kind: 'axis', index: 3, sign: -1 })).toBe('RS')
    expect(padPartOf({ kind: 'button', index: 40 })).toBeNull()
    expect(rawKey({ kind: 'button', index: 7 })).toBe('button:7')
    expect(rawKey({ kind: 'axis', index: 0, sign: -1 })).toBe('axis:0:-')
  })
})

describe('WO-3260 round 3: the illustration', () => {
  it.each(['xbox', 'playstation', 'generic'] as const)('%s draws every standard part exactly once, one body, with a leader per callout', (style) => {
    art(style)
    expect(screen.getByTestId('gamepad-setup-drawing').getAttribute('data-pad-style')).toBe(style)
    expect(screen.getAllByTestId('gamepad-setup-body')).toHaveLength(1)
    for (const name of ALL_PARTS) expect(parts(name), name).toHaveLength(1)
    expect(parts('Touchpad')).toHaveLength(style === 'playstation' ? 1 : 0)
    const callouts = document.querySelectorAll('[data-callout]')
    expect(callouts.length).toBe(style === 'playstation' ? 12 : 11)
    expect(document.querySelectorAll('[data-leader]')).toHaveLength(callouts.length)
    // Every mappable standard input has its own callout line.
    const lines = new Set(Array.from(document.querySelectorAll('[data-callout-input]')).map((el) => el.getAttribute('data-callout-input')))
    for (let i = 0; i < (style === 'playstation' ? 18 : 17); i++) expect(lines.has(`button:${i}`), `button:${i}`).toBe(true)
    for (const raw of ['axis:0:-', 'axis:0:+', 'axis:1:-', 'axis:1:+', 'axis:2:-', 'axis:2:+', 'axis:3:-', 'axis:3:+']) expect(lines.has(raw), raw).toBe(true)
  })

  it('a callout line carries the role it is given and its state; its leader lights with it', () => {
    art('xbox')
    const line = document.querySelector('[data-callout-input="button:7"]')!
    expect(line.textContent).toBe('name:RTDeadman')
    expect(line.getAttribute('data-state')).toBe('lit')
    expect(document.querySelector('[data-leader="RT"]')!.getAttribute('data-state')).toBe('lit')
    expect(document.querySelector('[data-leader="LT"]')!.getAttribute('data-state')).toBe('idle')
    // Multi-input callouts carry the group title and an arrow per direction.
    expect(document.querySelector('[data-callout="DUp"]')!.textContent).toContain('group:DUp')
    expect(document.querySelector('[data-callout-input="button:12"]')!.textContent).toBe('↑-')
    expect(document.querySelector('[data-callout-input="axis:0:+"]')!.textContent).toBe('→-')
  })

  it('lights the pressed parts', () => {
    art('playstation', { lit: new Set(['Touchpad', 'DLeft']), teach: new Set(['RS']) })
    expect(litParts()).toEqual(['DLeft', 'RS', 'Touchpad'])
  })

  it('PlayStation puts both sticks low and the D-pad high; Xbox puts the left stick high', () => {
    const stickY = (part: 'LS' | 'RS') => Number(document.querySelector(`[data-pad-part="${part}"] circle`)!.getAttribute('cy'))
    const dpadY = () => Number(document.querySelector('[data-pad-part="DUp"] rect')!.getAttribute('y'))
    art('playstation')
    expect(stickY('LS')).toBeGreaterThan(dpadY() + 60)
    expect(Math.abs(stickY('LS') - stickY('RS'))).toBeLessThan(1)
    cleanup()
    art('xbox')
    expect(stickY('LS')).toBeLessThan(dpadY())
    expect(stickY('RS')).toBeGreaterThan(stickY('LS') + 60)
  })

  it('is painted from theme tokens only: no raw colour in the art source', () => {
    const source = readFileSync('src/components/machine/gamepadArt/GamepadArt.tsx', 'utf8')
    expect(source).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    expect(source).not.toMatch(/rgba?\(/)
    expect(source).not.toMatch(/(fill|stroke|stopColor|color)[=:]\s*["'](white|black|gray|grey|red|green|blue|yellow|orange)["']/)
  })
})

// ── The window names the rows and the picker by the detected family ─────────

const PS_ID = 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)'
let present = true
let pressed = new Set<number>()
let stamp = 0
function snapshot(): GamepadSnapshot {
  return {
    id: PS_ID,
    index: 0,
    connected: true,
    timestamp: stamp,
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 18 }, (_, i) => ({ pressed: pressed.has(i), value: pressed.has(i) ? 1 : 0 })),
  }
}
const provider = () => (present ? [snapshot()] : [])
async function padTo(press: number[]): Promise<void> {
  pressed = new Set(press)
  stamp += 1
  await act(async () => { await vi.advanceTimersByTimeAsync(60) })
}

describe('WO-3260 round 3: the window follows the pad family', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    present = true
    pressed = new Set()
    useUiPrefs.setState({ gamepadJog: null })
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('a DualSense gets the PlayStation picture, its own names in the rows, and the picker says so', async () => {
    render(<GamepadSetupWindow onClose={() => {}} provider={provider} pollMs={20} />)
    await padTo([])
    expect(screen.getByTestId('gamepad-setup-drawing').getAttribute('data-pad-style')).toBe('playstation')
    expect(screen.getByTestId('gamepad-setup-layout').textContent).toContain('PlayStation (detected)')
    expect(screen.getByTestId('gamepad-setup-map-deadman').textContent).toBe('R2button 7')
    expect(screen.getByTestId('gamepad-setup-map-step-Z+').textContent).toBe('R1button 5')
    expect(screen.getByTestId('gamepad-setup-map-step-X+').textContent).toBe('D-pad rightbutton 15')
    expect(screen.getByTestId('gamepad-setup-defaults').textContent).toBe('PlayStation layout defaults')
    // The touchpad press lights its part and its callout line; nothing else.
    await padTo([17])
    expect(litParts()).toEqual(['Touchpad'])
    expect(document.querySelector('[data-callout-input="button:17"]')!.getAttribute('data-state')).toBe('lit')
    // The deadman's callout names the role from the stored mapping.
    expect(document.querySelector('[data-callout-input="button:7"]')!.textContent).toBe('R2Deadman')
    expect(document.querySelector('[data-callout-input="button:15"]')!.textContent).toBe('→Step X+')
  })

  it('the picker overrides the picture and the names for this visit; the stored mapping is untouched', async () => {
    render(<GamepadSetupWindow onClose={() => {}} provider={provider} pollMs={20} />)
    await padTo([])
    const picker = screen.getByTestId('gamepad-setup-layout')
    fireEvent.click(picker)
    fireEvent.click(screen.getByRole('option', { name: 'Xbox' }))
    expect(screen.getByTestId('gamepad-setup-drawing').getAttribute('data-pad-style')).toBe('xbox')
    expect(screen.getByTestId('gamepad-setup-map-deadman').textContent).toBe('(RT)button 7')
    expect(screen.getByTestId('gamepad-setup-defaults').textContent).toBe('Xbox layout defaults')
    fireEvent.click(screen.getByTestId('gamepad-setup-apply'))
    const saved = useUiPrefs.getState().gamepadJog!
    expect(saved.deadman).toEqual({ kind: 'button', index: 7 })
    expect(JSON.stringify(saved)).not.toMatch(/xbox|playstation|layout|style/i)
  })

  it('with no pad seen yet the picture is generic and the picker marks nothing as detected', async () => {
    present = false
    render(<GamepadSetupWindow onClose={() => {}} provider={provider} pollMs={20} />)
    await padTo([])
    expect(screen.getByTestId('gamepad-setup-drawing').getAttribute('data-pad-style')).toBe('generic')
    expect(screen.getByTestId('gamepad-setup-layout').textContent).not.toContain('detected')
  })
})

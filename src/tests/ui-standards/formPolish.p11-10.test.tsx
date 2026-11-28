// @vitest-environment jsdom
//
// P11-10 (WO-3492): form polish. Dragging a number row's label changes its value (Shift fine, Ctrl
// coarse) in three kit fields; every text field shares one Cut/Copy/Paste/Select all menu; a field
// warning shows an outline plus a caption.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { NumberField, PropRow, TextField } from '../../components/kit'
import { TextEditMenuHost } from '../../components/kit/surfaces/TextEditMenu'
import { SCRUB_PX_PER_STEP } from '../../components/kit/inputs/scrub'
import { notices } from '../../notices'
import type { Quantity } from '../../lib/units/types'

const ROOT = join(__dirname, '..', '..', '..')

afterEach(() => { cleanup(); vi.restoreAllMocks(); document.documentElement.removeAttribute('data-kit-scrubbing') })

function Row({ quantity, start, step, onChange, precision, min, max, formula, blocked }: {
  quantity: Quantity; start: number; step?: number; onChange?: (v: number | null) => void; precision?: number
  min?: number; max?: number; formula?: string; blocked?: boolean
}) {
  const [value, setValue] = useState<number | null>(start)
  return (
    <PropRow label="Value" testId="row">
      <NumberField
        ariaLabel="Value" testId="field" quantity={quantity} value={value} step={step} precision={precision} min={min} max={max}
        formula={formula} onFormula={formula === undefined ? undefined : () => null}
        availability={blocked ? { ready: false, reason: 'sketch-and-model-workbench:SolidsWorkbenchPage.enterANumber' } : undefined}
        onChange={v => { setValue(v); onChange?.(v) }}
      />
    </PropRow>
  )
}

const label = () => screen.getByTestId('row').querySelector('.kit-proprow-label') as HTMLElement
const input = () => screen.getByTestId('field').querySelector('input') as HTMLInputElement
type Keys = { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean }
function drag(dx: number, keys: Keys = {}, release = true) {
  const el = label()
  fireEvent.pointerDown(el, { button: 0, isPrimary: true, pointerId: 1, clientX: 100, clientY: 10, ...keys })
  // two moves, the way a hand drags
  fireEvent.pointerMove(el, { pointerId: 1, clientX: 100 + dx / 2, clientY: 10, ...keys })
  fireEvent.pointerMove(el, { pointerId: 1, clientX: 100 + dx, clientY: 10, ...keys })
  if (release) fireEvent.pointerUp(el, { pointerId: 1, clientX: 100 + dx, clientY: 10, ...keys })
}

describe('P11-10 drag a number label to change its value', () => {
  const cases: { quantity: Quantity; start: number; step: number; precision?: number }[] = [
    { quantity: 'length', start: 10, step: 1, precision: 2 },
    { quantity: 'angle', start: 30, step: 1 },
    { quantity: 'feed', start: 500, step: 10 },
  ]
  for (const c of cases) {
    it(`${c.quantity}: normal, Shift fine and Ctrl coarse`, () => {
      const steps = 10
      const dx = steps * SCRUB_PX_PER_STEP
      const seen: (number | null)[] = []
      render(<Row quantity={c.quantity} start={c.start} step={c.step} precision={c.precision} onChange={v => seen.push(v)} />)
      expect(screen.getByTestId('row').hasAttribute('data-scrub')).toBe(true)
      drag(dx)
      expect(seen.at(-1)).toBeCloseTo(c.start + steps * c.step, 6)
      drag(-dx, { shiftKey: true })
      expect(seen.at(-1)).toBeCloseTo(c.start + steps * c.step - steps * c.step * 0.1, 6)
      drag(dx, { ctrlKey: true })
      expect(seen.at(-1)).toBeCloseTo(c.start + steps * c.step - steps * c.step * 0.1 + steps * c.step * 10, 6)
      expect(seen).toHaveLength(3)
    })
  }

  it('shows the value while dragging and keeps it only on release', () => {
    const onChange = vi.fn()
    render(<Row quantity="length" start={10} step={1} precision={2} onChange={onChange} />)
    drag(5 * SCRUB_PX_PER_STEP, {}, false)
    expect(input().value).toBe('15.00')
    expect(onChange).not.toHaveBeenCalled()
    expect(document.documentElement.hasAttribute('data-kit-scrubbing')).toBe(true)
    fireEvent.pointerUp(label(), { pointerId: 1, clientX: 120, clientY: 10 })
    expect(onChange).toHaveBeenCalledExactlyOnceWith(15)
    expect(document.documentElement.hasAttribute('data-kit-scrubbing')).toBe(false)
  })

  it('keeps the field decimals: a fine drag on a whole-number field moves in whole numbers', () => {
    const onChange = vi.fn()
    render(<Row quantity="count" start={4} step={1} precision={0} onChange={onChange} />)
    drag(30 * SCRUB_PX_PER_STEP, { shiftKey: true })
    expect(onChange).toHaveBeenCalledExactlyOnceWith(7)
  })

  it('Escape puts the old value back', () => {
    const onChange = vi.fn()
    render(<Row quantity="length" start={10} step={1} precision={2} onChange={onChange} />)
    drag(8 * SCRUB_PX_PER_STEP, {}, false)
    expect(input().value).toBe('18.00')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(input().value).toBe('10.00')
    fireEvent.pointerUp(label(), { pointerId: 1, clientX: 132, clientY: 10 })
    expect(onChange).not.toHaveBeenCalled()
  })

  it('stays inside the field minimum and maximum', () => {
    const onChange = vi.fn()
    render(<Row quantity="length" start={2} step={1} precision={2} min={0} max={5} onChange={onChange} />)
    drag(-20 * SCRUB_PX_PER_STEP)
    expect(onChange).toHaveBeenLastCalledWith(0)
    drag(40 * SCRUB_PX_PER_STEP)
    expect(onChange).toHaveBeenLastCalledWith(5)
  })

  it('a press without a drag puts the caret in the field and changes nothing', () => {
    const onChange = vi.fn()
    render(<Row quantity="length" start={10} step={1} onChange={onChange} />)
    fireEvent.pointerDown(label(), { button: 0, isPrimary: true, pointerId: 1, clientX: 100, clientY: 10 })
    fireEvent.pointerMove(label(), { pointerId: 1, clientX: 101, clientY: 10 })
    fireEvent.pointerUp(label(), { pointerId: 1, clientX: 101, clientY: 10 })
    expect(document.activeElement).toBe(input())
    expect(onChange).not.toHaveBeenCalled()
  })

  it('an unavailable field or one a formula drives does not drag', () => {
    const onChange = vi.fn()
    const { unmount } = render(<Row quantity="length" start={10} step={1} blocked onChange={onChange} />)
    expect(screen.getByTestId('row').hasAttribute('data-scrub')).toBe(false)
    drag(10 * SCRUB_PX_PER_STEP)
    unmount()
    render(<Row quantity="length" start={10} step={1} formula="h2" onChange={onChange} />)
    expect(screen.getByTestId('row').hasAttribute('data-scrub')).toBe(false)
    drag(10 * SCRUB_PX_PER_STEP)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('a row holding two numbers does not drag (the label names neither one)', () => {
    const onChange = vi.fn()
    render(
      <PropRow label="Size" testId="row">
        <NumberField ariaLabel="X" testId="field" quantity="length" value={1} onChange={onChange} />
        <NumberField ariaLabel="Y" quantity="length" value={2} onChange={onChange} />
      </PropRow>,
    )
    expect(screen.getByTestId('row').hasAttribute('data-scrub')).toBe(false)
    drag(10 * SCRUB_PX_PER_STEP)
    expect(onChange).not.toHaveBeenCalled()
  })
})

describe('P11-10 one text menu for every text field', () => {
  const host = (field: React.ReactNode) => render(<>{field}<TextEditMenuHost /></>)

  it('a right-click on a text field opens Cut, Copy, Paste and Select all', () => {
    host(<input aria-label="Name" defaultValue="Pocket 1" />)
    const el = screen.getByLabelText('Name') as HTMLInputElement
    el.setSelectionRange(0, 6)
    fireEvent.contextMenu(el, { clientX: 50, clientY: 60 })
    const menu = screen.getByTestId('kit-textmenu')
    expect([...menu.querySelectorAll('[role="menuitem"]')].map(b => b.textContent?.replace(/Ctrl\+.|⌘./, ''))).toEqual(['Cut', 'Copy', 'Paste', 'Select all'])
    expect(screen.getByTestId('kit-textmenu-cut').getAttribute('aria-disabled')).toBeNull()
  })

  it('the same menu serves the kit number and text fields and a text area', () => {
    host(
      <>
        <NumberField ariaLabel="Depth" testId="depth" quantity="length" value={3} onChange={() => {}} />
        <TextField ariaLabel="Note" testId="note" value="hi" onChange={() => {}} />
        <textarea aria-label="Notes" defaultValue="long" />
      </>,
    )
    for (const el of [screen.getByTestId('depth').querySelector('input')!, screen.getByTestId('note').querySelector('input')!, screen.getByLabelText('Notes')]) {
      fireEvent.contextMenu(el, { clientX: 10, clientY: 10 })
      expect(screen.getByTestId('kit-textmenu')).toBeTruthy()
      fireEvent.keyDown(screen.getByTestId('kit-textmenu'), { key: 'Escape' })
      expect(screen.queryByTestId('kit-textmenu')).toBeNull()
    }
  })

  it('says why Cut and Copy cannot run with nothing selected, and Cut and Paste on a locked field', () => {
    host(<><input aria-label="A" defaultValue="abc" /><input aria-label="B" defaultValue="abc" readOnly /></>)
    const a = screen.getByLabelText('A') as HTMLInputElement
    a.setSelectionRange(1, 1)
    fireEvent.contextMenu(a, { clientX: 10, clientY: 10 })
    expect(screen.getByTestId('kit-textmenu-cut').getAttribute('aria-disabled')).toBe('true')
    expect(screen.getByTestId('kit-textmenu-copy').getAttribute('aria-disabled')).toBe('true')
    expect(screen.getByTestId('kit-textmenu-paste').getAttribute('aria-disabled')).toBeNull()
    fireEvent.keyDown(screen.getByTestId('kit-textmenu'), { key: 'Escape' })
    const b = screen.getByLabelText('B') as HTMLInputElement
    b.setSelectionRange(0, 3)
    fireEvent.contextMenu(b, { clientX: 10, clientY: 10 })
    expect(screen.getByTestId('kit-textmenu-cut').getAttribute('aria-disabled')).toBe('true')
    expect(screen.getByTestId('kit-textmenu-copy').getAttribute('aria-disabled')).toBeNull()
    expect(screen.getByTestId('kit-textmenu-paste').getAttribute('aria-disabled')).toBe('true')
  })

  it('Select all selects the whole field', () => {
    host(<input aria-label="Name" defaultValue="Pocket 1" />)
    const el = screen.getByLabelText('Name') as HTMLInputElement
    el.setSelectionRange(2, 2)
    fireEvent.contextMenu(el, { clientX: 10, clientY: 10 })
    fireEvent.click(screen.getByTestId('kit-textmenu-select-all'))
    expect(document.activeElement).toBe(el)
    expect([el.selectionStart, el.selectionEnd]).toEqual([0, 8])
  })

  it('Copy and Cut put the selection on the clipboard; Cut and Paste edit the field through its change handler', async () => {
    let clip = ''
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn(async (t: string) => { clip = t }), readText: vi.fn(async () => clip) } })
    const seen: string[] = []
    function Field() {
      const [v, setV] = useState('Pocket 1')
      return <input aria-label="Name" value={v} onChange={e => { setV(e.target.value); seen.push(e.target.value) }} />
    }
    host(<Field />)
    const el = screen.getByLabelText('Name') as HTMLInputElement
    el.setSelectionRange(0, 6)
    fireEvent.contextMenu(el, { clientX: 10, clientY: 10 })
    fireEvent.click(screen.getByTestId('kit-textmenu-copy'))
    expect(clip).toBe('Pocket')
    el.setSelectionRange(6, 8)
    fireEvent.contextMenu(el, { clientX: 10, clientY: 10 })
    fireEvent.click(screen.getByTestId('kit-textmenu-cut'))
    expect(clip).toBe(' 1')
    expect(el.value).toBe('Pocket')
    el.setSelectionRange(0, 0)
    fireEvent.contextMenu(el, { clientX: 10, clientY: 10 })
    await act(async () => { fireEvent.click(screen.getByTestId('kit-textmenu-paste')) })
    expect(el.value).toBe(' 1Pocket')
    expect(seen).toEqual(['Pocket', ' 1Pocket'])
  })

  it('a paste the browser will not allow says how to paste instead', async () => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText: vi.fn(async () => { throw new Error('denied') }) } })
    const post = vi.spyOn(notices, 'post')
    host(<input aria-label="Name" defaultValue="x" />)
    fireEvent.contextMenu(screen.getByLabelText('Name'), { clientX: 10, clientY: 10 })
    await act(async () => { fireEvent.click(screen.getByTestId('kit-textmenu-paste')) })
    expect(post).toHaveBeenCalledWith({ level: 'cannot-do-this', key: 'text-edit-menu.p11-10:pasteBlocked' })
  })

  it('a screen with its own menu for the spot keeps it', () => {
    host(<div onContextMenu={e => e.preventDefault()}><input aria-label="Row name" defaultValue="x" /></div>)
    fireEvent.contextMenu(screen.getByLabelText('Row name'), { clientX: 10, clientY: 10 })
    expect(screen.queryByTestId('kit-textmenu')).toBeNull()
  })

  it('is mounted once at the app root and is the only text-field menu', () => {
    const root = readFileSync(join(ROOT, 'src/ui2/Ui2Root.tsx'), 'utf8')
    expect(root.match(/<TextEditMenuHost \/>/g)).toHaveLength(1)
    // the kit fields draw no menu of their own
    for (const f of ['src/components/kit/inputs/NumberField.tsx', 'src/components/kit/inputs/parts.tsx']) {
      expect(readFileSync(join(ROOT, f), 'utf8')).not.toMatch(/onContextMenu/)
    }
  })
})

describe('P11-10 a field warning is an outline plus a sign after the value; its words on hover and selection (the owner 11-25)', () => {
  it('NumberField: outline, a warn sign after the number and before the unit, words only in the hover tip', () => {
    render(<NumberField ariaLabel="Tool number" testId="tn" quantity="count" precision={0} value={3} warning="Shares T3 with Flat 6" onChange={() => {}} />)
    const field = screen.getByTestId('tn')
    expect(field.hasAttribute('data-warning')).toBe(true)
    const mark = screen.getByTestId('tn-warning-mark')
    expect(mark.querySelector('[data-icon="warn"]')).not.toBeNull()
    const order = [...field.children].map(c => c.className)
    expect(order.indexOf('kit-warning-mark')).toBeGreaterThan(order.findIndex(c => c === ''))
    expect(order.indexOf('kit-warning-mark')).toBeLessThan(order.indexOf('kit-unit'))
    const tip = screen.getByTestId('tn-warning')
    expect(tip.getAttribute('role')).toBe('tooltip')
    expect(tip.textContent).toBe('Shares T3 with Flat 6')
    expect(input2(field).getAttribute('aria-describedby')).toBe(tip.id)
  })

  it('takes no room under the field: the row does not grow', () => {
    render(<PropRow label="Depth" testId="row"><NumberField ariaLabel="Depth" quantity="length" value={3} warning="Deeper than the stock" onChange={() => {}} /></PropRow>)
    expect(screen.getByTestId('row').hasAttribute('data-refusal')).toBe(false)
  })

  it('TextField: outline and sign; none when there is no warning', () => {
    const { rerender } = render(<TextField ariaLabel="Name" testId="nm" value="" warning="Empty name" onChange={() => {}} />)
    expect(screen.getByTestId('nm').hasAttribute('data-warning')).toBe(true)
    expect(screen.getByTestId('nm-warning-mark')).toBeTruthy()
    expect(screen.getByTestId('nm-warning').textContent).toBe('Empty name')
    rerender(<TextField ariaLabel="Name" testId="nm" value="a" onChange={() => {}} />)
    expect(screen.getByTestId('nm').hasAttribute('data-warning')).toBe(false)
    expect(screen.queryByTestId('nm-warning')).toBeNull()
  })

  it('an entry that cannot be read takes the warning\'s place until it is fixed', () => {
    render(<NumberField ariaLabel="Depth" testId="d" quantity="length" value={3} warning="Deeper than the stock" onChange={() => {}} />)
    const el = input2(screen.getByTestId('d'))
    fireEvent.focus(el)
    fireEvent.change(el, { target: { value: 'abc' } })
    fireEvent.keyDown(el, { key: 'Enter' })
    expect(screen.getByTestId('d').hasAttribute('data-invalid')).toBe(true)
    expect(screen.queryByTestId('d-warning')).toBeNull()
  })

  it('the tip shows on hover and selection only, in the warning token', () => {
    const css = readFileSync(join(ROOT, 'src/components/kit/inputs/kit-inputs.css'), 'utf8')
    const block = css.slice(css.indexOf('P11-10: a field warning'), css.indexOf("P11-10: a number row's label"))
    expect(block).toMatch(/\[data-warning\][^}]*var\(--warn\)/)
    expect(block).toMatch(/\.kit-warning-tip \{[^}]*opacity: 0/)
    expect(block).toMatch(/:hover > \.kit-warning-tip,\s*\[data-ui2\] \.kit-field:focus-within > \.kit-warning-tip \{ opacity: 1/)
    expect(block).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(/i)
  })
})

describe('P11-10 a plain click in a number field types exactly as before (the owner 11-25)', () => {
  it('clicking the field selects its number and typing replaces it; the label drag stays out of the way', () => {
    const onChange = vi.fn()
    render(<Row quantity="length" start={10} step={1} precision={2} onChange={onChange} />)
    const el = input()
    // a press on the field itself, even one that wanders, is not a label drag
    fireEvent.pointerDown(el, { button: 0, isPrimary: true, pointerId: 1, clientX: 300, clientY: 10 })
    fireEvent.pointerMove(el, { pointerId: 1, clientX: 340, clientY: 10 })
    fireEvent.pointerUp(el, { pointerId: 1, clientX: 340, clientY: 10 })
    expect(el.value).toBe('10.00')
    expect(document.documentElement.hasAttribute('data-kit-scrubbing')).toBe(false)
    fireEvent.focus(el)
    expect([el.selectionStart, el.selectionEnd]).toEqual([0, el.value.length])
    fireEvent.change(el, { target: { value: '25' } })
    fireEvent.keyDown(el, { key: 'Enter' })
    expect(onChange).toHaveBeenCalledExactlyOnceWith(25)
  })

  it('arrow keys still step the value as before', () => {
    const onChange = vi.fn()
    render(<Row quantity="length" start={10} step={1} precision={2} onChange={onChange} />)
    fireEvent.keyDown(input(), { key: 'ArrowUp' })
    fireEvent.keyDown(input(), { key: 'ArrowDown', shiftKey: true })
    expect(onChange.mock.calls).toEqual([[11], [1]])
  })
})

const input2 = (field: HTMLElement) => field.querySelector('input') as HTMLInputElement

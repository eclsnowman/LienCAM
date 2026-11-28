// @vitest-environment jsdom
//
// P11-14 (owner 11-25, card answer on #2318): "Have a way to indicate the problem, have hover text
// for clarity at the area of the problem ... avoid writing novels across the UI ... keep messages
// brief, focus on what they need to do to rectify them." A warning beside a control is a sign whose
// words show on hover and keyboard focus, never printed on the card; the screens this sweep changed
// print no warning sentence any more.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { WarnSign } from '../../components/kit/inputs/WarnSign'
import { TOOLTIP_DELAY_MS } from '../../components/kit/surfaces/tooltip'

const ROOT = join(__dirname, '..', '..', '..')
const read = (file: string) => readFileSync(join(ROOT, file), 'utf8')

afterEach(() => { cleanup(); vi.useRealTimers() })

describe('P11-14 the warning sign', () => {
  it('draws no words; they are its hidden text and its tooltip', () => {
    render(<div data-ui2=""><WarnSign text="Cutting outside this outline cuts into the part: choose Cut inside." testId="sign" /></div>)
    const sign = screen.getByTestId('sign')
    // the words are there for screen readers, in a visually hidden span; only the glyph is drawn
    expect(sign.querySelector('.kit-sign-words')?.textContent).toMatch(/choose Cut inside/)
    expect(read('src/components/kit/inputs/warn-sign.css')).toMatch(/\.kit-sign-words \{ position: absolute; width: 1px; height: 1px; overflow: hidden; clip/)
    expect(sign.getAttribute('data-tooltip')).toMatch(/choose Cut inside/)
    expect(sign.tabIndex, 'reachable by keyboard so its words can be read without a mouse').toBe(0)
  })

  it('shows its words on hover after the one delay, and at once on keyboard focus', () => {
    vi.useFakeTimers()
    render(<div data-ui2=""><WarnSign text="Give one setup its own work offset" testId="sign" /></div>)
    const sign = screen.getByTestId('sign')
    fireEvent.mouseEnter(sign)
    expect(screen.queryByRole('tooltip')).toBeNull()
    act(() => { vi.advanceTimersByTime(TOOLTIP_DELAY_MS + 10) })
    expect(screen.getByRole('tooltip').textContent).toMatch(/its own work offset/)
    fireEvent.mouseLeave(sign)
    expect(screen.queryByRole('tooltip')).toBeNull()
    fireEvent.focus(sign)
    expect(screen.getByRole('tooltip').textContent).toMatch(/its own work offset/)
  })
})

describe('P11-14 the swept screens print no warning sentence', () => {
  it('Post: no sentence above the tool numbers, no note under a setup whose offset clashes', () => {
    const src = read('src/ui2/post/PostCard.tsx')
    expect(src).not.toMatch(/toolNumbersConflict/)
    expect(src).not.toMatch(/<p[^>]*ui2-post-scope-note/)
    expect(read('src/i18n/locales/en/setup-stock-tools-machine-post.ts')).not.toMatch(/"toolNumbersConflict"/)
  })

  it('Operation card: the into-the-part and drill-too-big words live in signs', () => {
    const src = read('src/ui2/operation-card/OperationCard.tsx')
    expect(src).not.toMatch(/<span>\{word\('card\.intoPart'\)\}<\/span>/)
    expect(src).toMatch(/<WarnSign text=\{word\('card\.intoPart'\)\}/)
    expect(src).not.toMatch(/className="opcard-warn"[^>]*data-testid="operation-card-drill-too-big"/)
  })

  it('every hover text says what to do', () => {
    const en = read('src/i18n/locales/en/ui2-operation-card.wo3295.ts')
    expect(en).toMatch(/intoPart: '[^']*: choose Cut inside\.'/)
    expect(en).toMatch(/drillTooBig: '[^']*: choose a smaller drill\.'/)
    const post = read('src/i18n/locales/en/setup-stock-tools-machine-post.ts')
    expect(post).toMatch(/"toolNumberSharesWith": "[^"]*: type another number for this program"/)
    expect(post).toMatch(/"conflicts_with": "[^"]*: give one setup its own work offset"/)
  })
})

describe('P11-14 round 2 (owner 11-25 "do the rest the same way"): no warning or error sentence printed in a card', () => {
  it('a field error floats only on hover and focus, with a red sign in the field; no row grows for it', () => {
    const css = read('src/components/kit/inputs/kit-inputs.css')
    expect(css).toMatch(/\.kit-error \{ border-color: var\(--err\); opacity: 0; visibility: hidden; \}/)
    expect(css).toMatch(/\.kit-field:hover > \.kit-error,\s*\[data-ui2\] \.kit-field:focus-within > \.kit-error \{ opacity: 1; visibility: visible; \}/)
    expect(css).not.toMatch(/kit-refusal-room/)
    expect(read('src/components/kit/inputs/NumberField.tsx')).toMatch(/data-tone="error"/)
  })

  it('the swept cards print no alert paragraph', () => {
    const swept = [
      'src/ui2/setup/SetupFormCard.tsx', 'src/ui2/setup/NestCard.tsx', 'src/ui2/setup/objectCards.tsx',
      'src/ui2/operation-card/OperationCard.tsx', 'src/ui2/operation-card/datumSlot.tsx', 'src/ui2/post/PostCard.tsx',
      'src/ui2/sketch-import/ImportCard.tsx', 'src/ui2/machine/areas/OutputsArea.tsx', 'src/ui2/machine/areas/PinField.tsx',
      'src/ui2/machine/areas/ControllerArea.tsx', 'src/ui2/settings/CommandShortcuts.tsx', 'src/ui2/model/stepsTree.tsx',
      'src/components/opschema/index.tsx',
    ]
    for (const file of swept) {
      const src = read(file)
      expect(src, file).not.toMatch(/className="ui2-alert"/)
      expect(src, file).not.toMatch(/className="opcard-(warn|note)" role="alert"/)
      expect(src, file).not.toMatch(/ui2-(post|machine-prose|sketch-import)-warn"/)
      expect(src, file).toMatch(/WarnSign/)
    }
  })

  it('an operation form issue is a red sign', () => {
    render(<div data-ui2=""><WarnSign tone="error" className="opschema-issue" text="Stepdown must be more than zero" testId="issue" /></div>)
    expect(screen.getByTestId('issue').getAttribute('data-tone')).toBe('error')
  })
})


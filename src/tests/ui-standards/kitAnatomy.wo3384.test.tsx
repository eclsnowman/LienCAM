// @vitest-environment jsdom
//
// WO-3384 (design W2b, spec v1.1 6.4, 6.5, 6.9 and 7.2; the owner 11-03 4:36 PM: "make the colors and highlight
// colors easy to differentiate ... at least as UI consistent in our menus ... We really need to have a
// standard look"). Every card is built from the same kit parts, and every menu draws one row:
// - every menu row in the New UI is the kit menu row; hover and keyboard focus are a neutral ground, the
//   current or chosen row is the selected look (accent ground, accent edge), and the two never match;
// - one section header: the caption in the caption token's case (true caps, as M1 draws it; WO-3392,
//   Architect 11-04), the summary beside it;
// - an empty card keeps its size and names its one command (Design Properties: New part);
// - a read-only value carries its action as an icon button beside it; notes are a card-wide text area.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { EmptyState, Notes, ReadOnlyValue } from '../../components/kit'

const ROOT = path.resolve('src')
const read = (rel: string) => readFileSync(path.join(ROOT, rel), 'utf8')
const files = (dir: string, ext: RegExp): string[] => readdirSync(path.join(ROOT, dir)).flatMap(name => {
  const rel = path.join(dir, name)
  return statSync(path.join(ROOT, rel)).isDirectory() ? files(rel, ext) : ext.test(name) ? [rel] : []
})
const SURFACES = read('components/kit/surfaces/surfaces.css')
/** The declarations of the first rule whose selector list matches. */
const rule = (css: string, selector: RegExp): string => {
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) if (selector.test(m[1])) return m[2]
  return ''
}

describe('WO-3384 one menu row', () => {
  it('draws every menu row in the New UI with the kit row', () => {
    const bare: string[] = []
    for (const f of [...files('ui2', /\.tsx$/), 'components/kit/surfaces/ContextMenu.tsx']) {
      const src = read(f)
      for (const m of src.matchAll(/role="menuitem(?:checkbox|radio)?"/g)) {
        // a selector string ('[role="menuitem"]') names rows, it draws none
        if (src[m.index - 1] === '[') continue
        // the element's own attributes: from its tag's start to its end
        const start = src.lastIndexOf('<', m.index)
        const end = src.indexOf('>', m.index)
        if (!/kit-menuitem|kit-ctxmenu-item/.test(src.slice(start, end))) bare.push(`${f}:${src.slice(0, m.index).split('\n').length}`)
      }
    }
    expect(bare).toEqual([])
  })

  it('makes hover neutral and the chosen row the accent, so the two never read alike', () => {
    const hover = rule(SURFACES, /kit-ctxmenu-item\):hover/)
    const chosen = rule(SURFACES, /kit-ctxmenu-item\):is\(\[data-on\][^)]*\)\s*$/)
    expect(hover).toContain('var(--ctl-hover)')
    expect(hover).not.toMatch(/--acc/)
    expect(chosen).toContain('var(--acc-soft)')
    expect(chosen).toMatch(/inset 2px 0 0 var\(--acc\)/)
    expect(chosen).toContain('var(--acc-ink)')
  })

  it('leaves no menu stylesheet painting its hover or current row its own way', () => {
    const own: string[] = []
    for (const f of [...files('ui2', /\.css$/), 'components/kit/surfaces/surfaces.css']) {
      for (const m of read(f).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const sel = m[1].trim()
        if (/kit-menuitem|:is\(\.kit-menuitem/.test(sel)) continue
        if (/(menuitem|ctxmenu-item|rowmenu-item)[^,]*(:hover|:focus\b|\[data-current|\[data-on|\[data-open)/.test(sel) && /--acc/.test(m[2])) own.push(`${f}: ${sel.split('\n').pop()}`)
      }
    }
    expect(own).toEqual([])
  })
})

describe('WO-3384 the sketch menu is the same menu (audit A7)', () => {
  it('draws the sketch right-click menu with the kit menu card, rows and states', () => {
    const card = rule(SURFACES, /\.sketch-context-menu\s*$/)
    expect(card).toContain('min-width: 248px')
    expect(card).toContain('var(--b1)')
    const hover = rule(SURFACES, /\.sketch-context-item:hover/)
    expect(hover).toContain('var(--ctl-hover)')
    expect(hover).not.toMatch(/--acc/)
    expect(rule(SURFACES, /\.sketch-context-item\[aria-checked='true'\]/)).toMatch(/inset 2px 0 0 var\(--acc\)/)
    // and only the kit draws it: no New UI stylesheet keeps a second look
    expect(files('ui2', /\.css$/).filter(f => /\.sketch-context-(menu|item)\b[^{]*\{/.test(read(f)))).toEqual([])
  })
})

describe('WO-3384 danger is a button, not a fill (spec 6.6)', () => {
  it('a card\'s danger primary is --err text on the secondary ground', () => {
    const danger = rule(SURFACES, /\.kit-card-primary\[data-danger='true'\]\s*$/)
    expect(danger).toContain('color: var(--err)')
    expect(danger).toContain('var(--ctl)')
    expect(danger).not.toMatch(/background:\s*var\(--err\)/)
  })
})

describe('WO-3384 no status colours on commands (spec 6.6)', () => {
  it('no Design or Setup stylesheet paints a button in --ok, --warn or --err', () => {
    const painted: string[] = []
    for (const f of [...files('ui2/model', /\.css$/), ...files('ui2/setup', /\.css$/)]) {
      for (const m of read(f).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const sel = m[1].trim().split('\n').pop() ?? ''
        // a ::before dot is a status beside the label, not the command's own paint
        if (/::?before|::?after/.test(sel)) continue
        if (/kit-button|button|-btn\b/.test(sel) && /(color|background)[^;]*var\(--(ok|warn|err)\)/.test(m[2])) painted.push(`${f}: ${sel}`)
      }
    }
    expect(painted).toEqual([])
  })
})

describe('WO-3384 one section header', () => {
  // Repinned (rule 7) by WO-3392: the Architect ruled on 11-04 that M1 wins over spec v1.1, so a caption
  // is true caps, set through the caption token (--cap-case, --cap-track), never small caps or a
  // literal uppercase of its own. The check is the same: one caption look, set in one place.
  it('sets the caption through the caption token and the summary beside it, in the kit and in every card', () => {
    const caption = rule(SURFACES, /^\s*\.kit-section-caption\s*$/m)
    expect(caption).toContain('text-transform: var(--cap-case)')
    expect(caption).toContain('letter-spacing: var(--cap-track)')
    expect(caption).not.toMatch(/small-caps|text-transform:\s*uppercase/)
    expect(rule(SURFACES, /^\s*\.kit-section-summary\s*$/m)).not.toMatch(/margin-left:\s*auto/)
    const upper = files('ui2', /\.css$/).filter(f => /kit-section-caption[^{]*\{[^}]*text-transform:\s*uppercase/.test(read(f)))
    expect(upper).toEqual([])
  })
})

describe('WO-3384 the anatomy parts', () => {
  it('an empty state is one line, then its one command as a secondary button', () => {
    const onPress = vi.fn()
    render(<EmptyState testId="empty" line="Select a part, sketch or feature" command={{ label: 'New part', onPress }} />)
    expect(screen.getByTestId('empty').textContent).toContain('Select a part, sketch or feature')
    const button = screen.getByTestId('empty-command')
    expect(button.getAttribute('data-emphasis') ?? button.closest('[data-emphasis]')?.getAttribute('data-emphasis')).toBe('secondary')
    fireEvent.click(button)
    expect(onPress).toHaveBeenCalledTimes(1)
  })

  it('a read-only value is not a field, and its action is an icon button beside it', () => {
    const onPress = vi.fn()
    render(<ReadOnlyValue testId="ro" value="Stock 1" action={{ glyph: 'edit', label: 'Edit in Setup', onPress }} />)
    expect(screen.getByTestId('ro').querySelector('input, textarea, select')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Edit in Setup' }))
    expect(onPress).toHaveBeenCalledTimes(1)
  })

  it('notes are a labelled text area that starts three lines tall', () => {
    const onChange = vi.fn()
    render(<Notes testId="notes" label="Notes" value="" onChange={onChange} />)
    const area = screen.getByLabelText('Notes') as HTMLTextAreaElement
    expect(area.tagName).toBe('TEXTAREA')
    expect(area.rows).toBe(3)
    fireEvent.change(area, { target: { value: 'a\nb' } })
    expect(onChange).toHaveBeenCalledWith('a\nb')
  })

  it('Design Properties with nothing selected is the empty state with New part, not a one-line strip', () => {
    const src = read('ui2/model/FeatureCard.tsx')
    expect(src).toMatch(/<EmptyState[^\n]*line=\{t\('emptyProperties'\)\}[^\n]*newPart\(\)/)
    expect(src).not.toMatch(/t\('selectionNone'\)<\/p>/)
  })
})

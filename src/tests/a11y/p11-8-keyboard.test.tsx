// @vitest-environment jsdom
//
// P11-8 accessibility: the browser lists are trees a screen reader names and walks, the arrow keys
// move between rows, the Control readouts have names, and the colours found low in the contrast
// walk read at least 4.5:1.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { BrowserRow, OwnTree, Section } from '../../components/kit'
import { LiveDroCell } from '../../components/machine/LiveDroCell'
import { THEMES } from '../../theme/tokens'

afterEach(cleanup)
const src = (path: string) => readFileSync(join(__dirname, '../..', path), 'utf8')

describe('P11-8 browser trees', () => {
  it('a section that holds rows is a tree named by its caption', () => {
    render(<Section caption="Steps"><BrowserRow depth={0} name="Sketch 1" /><BrowserRow depth={0} name="Extrude 1" /></Section>)
    const tree = screen.getByRole('tree')
    expect(tree.getAttribute('aria-labelledby')).toBeTruthy()
    expect(document.getElementById(tree.getAttribute('aria-labelledby')!)!.textContent).toBe('Steps')
    expect(tree.querySelectorAll('[role="treeitem"]')).toHaveLength(2)
  })

  it('a section without rows stays a plain section', () => {
    render(<Section caption="Depths"><span>3 mm</span></Section>)
    expect(screen.queryByRole('tree')).toBeNull()
  })

  it('a list that is its own tree is not wrapped in a second one', () => {
    render(<Section caption="Parts"><div role="tree" aria-label="Parts"><OwnTree><BrowserRow depth={0} name="Plate" /></OwnTree></div></Section>)
    expect(screen.getAllByRole('tree')).toHaveLength(1)
  })

  it('Down, Up, Home and End move focus between rows; the ends stay put', () => {
    render(
      <Section caption="Operations">
        <BrowserRow depth={0} name="Setup 1" expanded onToggle={() => {}} />
        <BrowserRow depth={1} name="Face" />
        <BrowserRow depth={1} name="Pocket" />
        <div hidden><BrowserRow depth={1} name="Folded away" /></div>
      </Section>,
    )
    const [setup, face, pocket] = screen.getAllByRole('treeitem')
    setup.focus()
    fireEvent.keyDown(setup, { key: 'ArrowUp' })
    expect(document.activeElement).toBe(setup)
    fireEvent.keyDown(setup, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(face)
    fireEvent.keyDown(face, { key: 'End' })
    expect(document.activeElement).toBe(pocket)
    fireEvent.keyDown(pocket, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(pocket)
    fireEvent.keyDown(pocket, { key: 'Home' })
    expect(document.activeElement).toBe(setup)
  })

  it('a row with a menu says so itself, so the tree holds only rows', () => {
    render(<Section caption="Steps"><BrowserRow depth={0} name="Sketch 1" hasMenu /><BrowserRow depth={0} name="Plain" /></Section>)
    const [withMenu, plain] = screen.getAllByRole('treeitem')
    expect(withMenu.getAttribute('aria-haspopup')).toBe('menu')
    expect(plain.hasAttribute('aria-haspopup')).toBe(false)
    expect(src('ui2/browser/BrowserTree.tsx')).toContain("const { 'aria-haspopup': _menuPopup, ...menu } = useRowMenu(")
    expect(src('ui2/toolpath/OperationsSection.tsx')).toContain("const { 'aria-haspopup': _menuPopup, ...rowMenu } = useRowMenu(")
  })

  it('the Setup/Design browser lists and the Operations list are trees', () => {
    expect(src('ui2/browser/BrowserSectionView.tsx')).toMatch(/role=\{nodes\.length === 0 \? undefined : 'tree'\}/)
    expect(src('ui2/toolpath/OperationsSection.tsx')).toMatch(/data-testid="ui2-operations" role="tree"/)
  })
})

describe('P11-8 Control names', () => {
  it('a DRO cell carries its spoken name', () => {
    render(<LiveDroCell className="control-dro-work" testId="w" ariaLabel="X work position" read={() => ({ shown: '0.000', editable: false })} onCommit={() => {}} />)
    expect(screen.getByRole('textbox', { name: 'X work position' })).toBeTruthy()
  })

  it('the work and machine readouts, the jog feed and the connection type are named', () => {
    const page = src('components/machine/ControlPage.tsx')
    expect(page).toContain("ariaLabel={controlText('ControlPage.workCellLabel'")
    expect(page).toContain("ariaLabel={controlText('ControlPage.machineCellLabel'")
    expect(page).toContain("aria-label={controlText('ControlPage.connectionKindLabel')}")
    expect(src('components/machine/JogPanel.tsx')).toContain("ariaLabel={controlText('JogPanel.jogFeedLabel')}")
    expect(src('components/machine/SpindlePanel.tsx')).toContain("ariaLabel={controlText('SpindlePanel.text045')}")
  })

  it('the Control screen has one main landmark (the shell\'s)', () => {
    const layout = src('ui2/control/ControlRunLayout.tsx')
    expect(layout).not.toMatch(/<main\b/)
    expect(layout).not.toMatch(/<aside\b/)
  })
})

// WCAG 2.x relative luminance and contrast ratio
const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
const mix = (a: string, b: string, t: number) => '#' + [1, 3, 5].map(i => Math.round(parseInt(a.slice(i, i + 2), 16) * t + parseInt(b.slice(i, i + 2), 16) * (1 - t)).toString(16).padStart(2, '0')).join('')

describe('P11-8 contrast', () => {
  it('the tab shortcut numbers use tx2 and read 4.5:1 on the tab row and the active tab', () => {
    expect(src('ui2/shell/shell.css')).toMatch(/\.ui2-tab-key \{[^}]*color: var\(--tx2\)/)
    for (const theme of Object.values(THEMES)) {
      expect(ratio(theme.tx2, theme.app), `${theme.name} row`).toBeGreaterThanOrEqual(4.5)
      expect(ratio(theme.tx2, theme.accSoft), `${theme.name} active`).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('the 2D part badge reads 4.5:1 on its own tint', () => {
    expect(src('ui2/model/model.css')).toContain("[data-definition='2d'] { color: color-mix(in srgb, var(--ok) 65%, var(--tx));")
    for (const theme of Object.values(THEMES)) {
      const ink = mix(theme.ok, theme.tx, 0.65)
      const ground = mix(theme.ok, theme.app, 0.16)
      expect(ratio(ink, ground), theme.name).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('a small primary button keeps its accent fill, so its white label never sits on a pale panel', () => {
    expect(src('components/kit/actions/actions.css')).toMatch(/\[data-form="small"\]\[data-emphasis="primary"\]:hover \{ --kit-bg: var\(--acc\); --kit-bd: var\(--acc\); \}/)
    for (const theme of Object.values(THEMES)) expect(ratio(theme.onAcc, theme.acc), theme.name).toBeGreaterThanOrEqual(4.5)
  })
})

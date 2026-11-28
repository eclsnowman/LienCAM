// @vitest-environment jsdom
//
// One Finish (the owner 11-05), the tool-card batch (Architect, after #556): under the New UI every
// tool's own panel (DialogShell's tools: Sweep, Loft, Mirror, Combine, Body copies, ...; and the Draft
// and Defeature command cards) is drawn in the Properties card: its fields, then ONE Cancel and ONE
// Apply in the card's footer. No floating card over the view, the ribbon or the Properties header, and
// no second set. Esc cancels. The old page draws its panels as before. The browser check at 1920 and
// 3840 px is ui2-layout/toolCards.oneFinish.
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { DialogShell } from '../../components/model3d/dialogs/DialogShell'
import { MODE_SLOT_ID, ModeCardHost, cardPanelNow, setCardPanel } from '../../components/model3d/runtime/modeSlot'
import { CardHostContext, usePublishRunningCard } from '../../components/model3d/runtime/runningCard'
import { FeatureCard } from '../../ui2/model/FeatureCard'
import { EMPTY_SNAPSHOT, setModelPort } from '../../ui2/model/modelPort'

afterEach(() => { cleanup(); setCardPanel(null) })

function Shell(props: { onApply?: () => void; onCancel?: () => void; applyDisabled?: boolean }) {
  return (
    <DialogShell title="Sweep" floatingPalette onApply={props.onApply ?? (() => {})} onCancel={props.onCancel ?? (() => {})} applyDisabled={props.applyDisabled}>
      <label>Twist <input data-testid="sweep-twist" type="text" defaultValue="0" /></label>
    </DialogShell>
  )
}

/** The New UI: the Properties card's slot, and the runtime's card host around the tool. */
function NewUi({ children, kind = null }: { children: React.ReactNode; kind?: string | null }) {
  return (
    <CardHostContext.Provider value={kind}>
      <ModeCardHost>
        <div data-ui2-card="properties"><div id={MODE_SLOT_ID} data-testid="slot" /></div>
        {children}
      </ModeCardHost>
    </CardHostContext.Provider>
  )
}

describe('a DialogShell tool under the New UI is the Properties card', () => {
  it('draws its fields and one Cancel and one Apply in the card, nothing floating', () => {
    const onApply = vi.fn(), onCancel = vi.fn()
    render(<NewUi><Shell onApply={onApply} onCancel={onCancel} /></NewUi>)
    const slot = screen.getByTestId('slot')
    const card = within(slot).getByTestId('dialog-shell')
    expect(card.getAttribute('data-kit')).toBe('Card')
    expect(within(card).getByTestId('sweep-twist')).toBeTruthy()
    // no floating palette and no scrim anywhere
    expect(document.querySelector('.modal-container, .modal-backdrop, [data-presentation]')).toBeNull()
    // one Cancel, one Apply (the card's X is its close, not a second Cancel)
    expect(card.querySelectorAll('.kit-card-cancel')).toHaveLength(1)
    expect(card.querySelectorAll('.kit-card-primary')).toHaveLength(1)
    expect(within(card).getAllByRole('button', { name: 'Cancel' }).filter(b => b.classList.contains('kit-card-cancel'))).toHaveLength(1)
    expect(within(card).getAllByRole('button', { name: 'Finish' })).toHaveLength(1)
    expect(within(card).queryByRole('button', { name: 'Apply' })).toBeNull()
    // the Properties card hands its slot to the tool
    expect(cardPanelNow()).toBe('tool')
    fireEvent.click(card.querySelector('.kit-card-primary')!)
    expect(onApply).toHaveBeenCalledTimes(1)
    fireEvent.click(card.querySelector('.kit-card-cancel')!)
    expect(onCancel).toHaveBeenCalledTimes(1)
  })

  it('Esc cancels, Enter in a field applies, and the slot goes back when it closes', () => {
    const onApply = vi.fn(), onCancel = vi.fn()
    const { unmount } = render(<NewUi><Shell onApply={onApply} onCancel={onCancel} /></NewUi>)
    fireEvent.keyDown(screen.getByTestId('sweep-twist'), { key: 'Enter' })
    expect(onApply).toHaveBeenCalledTimes(1)
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
    expect(onCancel).toHaveBeenCalledTimes(1)
    unmount()
    expect(cardPanelNow()).toBeNull()
  })

  it('an Apply that cannot run says why and does nothing (rule 11)', () => {
    const onApply = vi.fn()
    render(<NewUi><Shell onApply={onApply} applyDisabled /></NewUi>)
    const apply = screen.getByTestId('slot').querySelector<HTMLElement>('.kit-card-primary')!
    fireEvent.click(apply)
    expect(onApply).not.toHaveBeenCalled()
    expect(apply.getAttribute('aria-disabled') ?? apply.getAttribute('disabled')).not.toBeNull()
  })

  it('stands aside while the feature card stands in for the tool (no second set)', () => {
    function Publishes() {
      usePublishRunningCard({ kind: 'extrude', sections: [], setField: () => {}, apply: () => {}, cancel: () => {} })
      return null
    }
    render(<NewUi kind="extrude"><Publishes /><Shell /></NewUi>)
    expect(screen.getByTestId('slot').children).toHaveLength(0)
    expect(cardPanelNow()).toBeNull()
  })

  it('the old page keeps its floating palette', () => {
    render(<Shell />)
    expect(screen.getByTestId('dialog-shell').getAttribute('data-presentation')).toBe('floating-palette')
    expect(cardPanelNow()).toBeNull()
  })

  it('the Properties card gives a drawn tool its slot even while a feature is running', () => {
    const shown = { ...EMPTY_SNAPSHOT, loading: false, running: { kind: 'extrude', mode: 'create' as const, titleKey: 'model-runtime.wo3300:card.input' as const } }
    const undo = setModelPort({
      snapshot: () => shown,
      subscribe: () => () => {},
      actions: {},
    })
    try {
      act(() => setCardPanel('tool'))
      render(<FeatureCard />)
      expect(screen.getByTestId('model-mode-slot').getAttribute('data-mode')).toBe('tool')
    } finally { undo() }
  })
})

describe('every tool panel goes through the Properties card', () => {
  it('a dialog that draws a panel of its own draws it through DialogShell or InCardTool', () => {
    const dir = path.resolve('src/components/model3d/dialogs')
    const own = /className="modal-container"|-command-card"|floatingBox\(/
    const offenders: string[] = []
    let panels = 0
    for (const file of readdirSync(dir).filter(f => f.endsWith('.tsx'))) {
      const text = readFileSync(path.join(dir, file), 'utf8')
      const shell = text.includes('<DialogShell')
      if (!shell && !own.test(text)) continue
      panels += 1
      if (!shell && !text.includes('<InCardTool')) offenders.push(file)
      if (file === 'DialogShell.tsx' && !text.includes('<InCardTool')) offenders.push(file)
    }
    expect(panels).toBeGreaterThan(10)
    expect(offenders).toEqual([])
  })
})

describe('one word for Finish', () => {
  it('every tool card\'s accent button is the part editor\'s Finish (SketchChrome.finish), in en, de, es and fr', async () => {
    const shell = readFileSync(path.resolve('src/components/model3d/dialogs/inCardTool.tsx'), 'utf8')
    const card = readFileSync(path.resolve('src/ui2/model/FeatureCard.tsx'), 'utf8')
    for (const text of [shell, card]) expect(text).toContain("('SketchChrome.finish')")
    // the feature card's old OK key is gone, so the word lives in one place
    expect(card).not.toContain("t('apply')")
    for (const lang of ['en', 'de', 'es', 'fr']) {
      const catalog = (await import(`../../i18n/locales/${lang}/sketch-and-model-workbench.ts`)).default as Record<string, Record<string, string>>
      expect(catalog.SketchChrome?.finish, lang).toBeTruthy()
    }
  })
})

describe('reviewer 1 on #562: how-to on hover, Cancel and Finish on the card', () => {
  it('a tool card\'s how-to text is on its header "?", not always on screen', async () => {
    const { InCardTool } = await import('../../components/model3d/dialogs/inCardTool')
    render(<NewUi><InCardTool testId="t" title="Delete faces" cancelLabel="Cancel" closeLabel="Close" onCancel={() => {}} onApply={() => {}} help="Click faces in the viewport.">body</InCardTool></NewUi>)
    const card = within(screen.getByTestId('slot')).getByTestId('t')
    expect(card.textContent).not.toContain('Click faces in the viewport.')
    const help = within(card).getByTestId('tool-card-help')
    act(() => { help.focus() })
    expect(document.getElementById(help.getAttribute('aria-describedby') ?? '')?.textContent).toBe('Click faces in the viewport.')
  })
})

describe('second seat on #569: the Relief card says "click a flat face" once', () => {
  it('the face hint gives way to the notice that says the same', async () => {
    const { ReliefCard } = await import('../../components/model3d/relief/ReliefCard')
    const { useReliefStore } = await import('../../components/model3d/relief/reliefStore')
    const picture = { cols: 4, rows: 4, grey: new Float32Array(16).fill(0.5), bitDepth: 8 }
      useReliefStore.setState({ picture, image: { dataUrl: '', fileName: 'p.png', cols: 4, rows: 4, bitDepth: 8 }, settings: null, target: null, notice: 'Now click a flat face on the part to lay the picture on.' } as never)
    const session = { cancel: vi.fn(), apply: vi.fn(), openFile: vi.fn(), fileInputRef: { current: null }, settled: () => null } as never
    render(<ReliefCard session={session} />)
    const lines = [...screen.getByTestId('relief-status').querySelectorAll('p')].map(p => p.textContent ?? '')
    expect(lines.filter(l => /click a flat face on the part/i.test(l))).toHaveLength(1)
    act(() => useReliefStore.setState({ notice: null } as never))
    expect(screen.getByTestId('relief-face-hint')).toBeTruthy()
    useReliefStore.setState({ settings: null, picture: null, image: null, target: null, notice: null } as never)
  })
})

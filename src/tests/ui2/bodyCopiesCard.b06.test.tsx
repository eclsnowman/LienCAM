// @vitest-environment jsdom
//
// Workflow review B-06 (a): under the New UI, Body copies opens as the feature card in the right
// panel, not as the old page's blocking box (no pop-ups or blocking modals). The dialog keeps the
// values; the card shows them in Input, Direction and Copies, and its edits are the dialog's edits.
// The old page (no card host) still draws the dialog as before.
import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { createElement } from 'react'
import { CommandHistory, FeatureDag } from '../../doc'
import { BodyCopiesDialog } from '../../components/model3d/dialogs/BodyCopiesDialog'
import { CardHostContext, getRunningCard } from '../../components/model3d/runtime/runningCard'
import { resolveMessage } from '../../notices'
import type { MessageKey } from '../../notices/types'

afterEach(cleanup)
const w = (k: string) => resolveMessage(`body-copies.wo3246:${k}` as MessageKey)

function open(host: string | null) {
  const dag = new FeatureDag()
  const props = { dag, history: new CommandHistory(dag), bodyOptions: [{ id: 'F1', label: 'Plate' }, { id: 'F2', label: 'Boss' }], onApplied: () => {}, onClose: () => {} }
  return render(createElement(CardHostContext.Provider, { value: host }, createElement(BodyCopiesDialog, props)))
}
const field = (id: string) => getRunningCard()!.sections.flatMap(s => s.fields).find(f => f.id === id) as { value?: unknown; on?: boolean; label: string } | undefined

describe('B-06 (a): Body copies is a New UI card', () => {
  it('the card stands in for the dialog and carries its values', () => {
    open('body-copies')
    expect(screen.queryByTestId('body-copies-dialog'), 'no blocking box under the New UI').toBeNull()
    const card = getRunningCard()!
    expect(card.kind).toBe('body-copies')
    expect(card.sections.map(s => s.id)).toEqual(['input', 'row', 'members'])
    expect(field('source')?.value).toBe('F1')
    expect(field('direction')?.value).toBe('+x')
    expect(field('spacing')).toMatchObject({ value: 15, label: w('cardSpacing') })
    expect(field('count')).toMatchObject({ value: 4, label: w('cardCount') })
    expect(['member-1', 'member-2', 'member-3'].map(id => field(id)?.on)).toEqual([true, true, true])
    expect(card.applyBlocked).toBeUndefined()
  })

  it("the card's edits are the dialog's edits, and an impossible quantity blocks OK with the dialog's words", () => {
    open('body-copies')
    act(() => { getRunningCard()!.setField('source', 'F2') })
    act(() => { getRunningCard()!.setField('direction', '-y') })
    act(() => { getRunningCard()!.setField('spacing', 22.5) })
    act(() => { getRunningCard()!.setField('member-2', false) })
    expect(field('source')?.value).toBe('F2')
    expect(field('direction')?.value).toBe('-y')
    expect(field('spacing')?.value).toBe(22.5)
    expect(field('member-2')?.on).toBe(false)
    act(() => { getRunningCard()!.setField('member-2', true) })
    expect(field('member-2')?.on).toBe(true)
    act(() => { getRunningCard()!.setField('count', 1) })
    expect(getRunningCard()!.applyBlocked).toBe('body-copies.wo3246:invalid')
  })

  it('the old page, with no card host, draws the dialog as before', () => {
    open(null)
    expect(screen.getByTestId('body-copies-dialog')).toBeTruthy()
  })
})

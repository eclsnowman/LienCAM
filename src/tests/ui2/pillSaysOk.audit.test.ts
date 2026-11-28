// Part editor audit (11-04): in the New UI the status line said "set it in the panel, then Apply."
// while the card's button reads OK, and Hole's line ("Hole: click a face on the body to place the
// hole.") differed from the in-view bar ("Click a face to place the hole"). The New UI lines now name
// OK and use the bar's own sentence; the classic panel keeps its words.
// Repinned 11-06 (one Finish, the owner 11-05; Architect on #562): the card's button is Finish now,
// so the line names Finish. Still checks that the line names the card's own button.
import { describe, it, expect, afterEach } from 'vitest'
import { toolInUseLine, DRESS_UP_PICK_LINE } from '../../components/model3d/runtime/pickModes'


const NONE = { kind: 'none' } as never
const line = () => toolInUseLine('none', { kind: 'extrude', mode: 'create' } as never, NONE, NONE, NONE)?.line

afterEach(() => {  })

describe('the status line names the card\'s own button', () => {
  it('New UI: "then Finish."', () => {

    expect(line()).toMatch(/set it in the card, then Finish\.$/)

  })
  it('New UI: editing a step says "then Finish."', () => {
    const edit = () => toolInUseLine('none', { kind: 'extrude', mode: 'edit', featureId: 'F1' } as never, NONE, NONE, NONE)?.line

    expect(edit()).toMatch(/change it in the card, then Finish\.$/)

  })
  it('New UI: Hole\'s line is the in-view bar\'s sentence', () => {

    expect(DRESS_UP_PICK_LINE.hole).toBe('Click a face to place the hole.')

  })
})

// @vitest-environment jsdom
//
// Option C (the owner 11-05): "Do parts need to be done? ... If you switch parts, you just switch.
// Actions need to be done. Sketches need to be done." and "having sketch close out in the
// Properties panel makes sense. Just make sure it is easy to find and see for a new user."
// - No part bar and no part-level Done anywhere (overlay, command search, right-click menu).
// - A sketch's Cancel and Finish sit in its Properties card's header; Finish is the accent button.
// - One-list tree: Origin (folded), Steps, Bodies; each sketch and plane once, with its eye. An empty
//   group is not drawn. Document, Named views and Parameters are on the part's Properties card.
// - Revert part (Architect YES, 11-05) puts the part back as it opened, on the card and in the menu.
// - the owner's card answer (11-05, "Build as shown, one Finish"): picking another part while a sketch or
//   tool is open asks once (Finish, Cancel sketch, Keep editing), then opens it; the ribbon draws no
//   Exit group for a mode whose card carries its Finish and Cancel (sketch, block, Form, Relief).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { resolveMessage } from '../../notices'
import type { MessageKey } from '../../notices/types'
import { useCamStore } from '../../store'
import type { ImportedGeometry } from '../../types'
import { registration as modelRegistration } from '../../ui2/model/registration'
import { EMPTY_SNAPSHOT, setModelPort, type FeatureRow, type ModelSnapshot } from '../../ui2/model/modelPort'
import { FeatureCard } from '../../ui2/model/FeatureCard'
import { StepsSection } from '../../ui2/model/stepsTree'
import { BodiesSection } from '../../ui2/model/sections'
import { OriginSection } from '../../ui2/model/originSection'
import { SketchSelectionCard } from '../../ui2/model/sketchSelectionCard'
import { design } from '../../ui2/context-menu/editPart'
import { openPartId } from '../../ui2/model/openPart'
import { sketchSessionStore } from '../../components/model3d/workbench/sketchSessionStore'
import * as session from '../../ui2/sketch/session'
import { publishSketchSessionCommands } from '../../components/sketch3d-shared/sessionCommands'
import { createDefaultRegistry, createWorkspaceRegistry } from '../../ui2/registry'
import { WORKSPACES } from '../../commands/types'
import { registration as modesRegistration } from '../../ui2/model-modes/registration'
import { registration as sketchRegistration } from '../../ui2/sketch/registration'
import { SHELL_RIBBON_GROUPS } from '../../ui2/shell/ribbon'

const b = (key: string) => resolveMessage(`ui2-design.s2:${key}` as MessageKey)
const base = useCamStore.getState()
const pose = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }
const box = { min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 10 }, size: { x: 10, y: 10, z: 10 }, center: { x: 5, y: 5, z: 5 } }
const geo = (id: string, name: string, over: Record<string, unknown> = {}) =>
  ({ id, name, filename: name, type: 'mesh', format: 'model', loaded: true, boundingBox: box, ...pose, ...over }) as unknown as ImportedGeometry

function project() {
  const setup = (id: string, name: string, partLinks: unknown[]) => ({
    id, name, notes: '', operations: [], partLinks,
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
    wcs: { id: `wcs-${id}`, label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 0 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 } },
  })
  return {
    ...base.project,
    modelItems: [{ id: 'm-bracket', name: 'Bracket', documentState: 'empty' }],
    geometry: [geo('g-bracket', 'Bracket body', { modelItemId: 'm-bracket', modelBody: { bodyId: 'b1' } })],
    setups: [
      setup('s-a', 'Jaw 1', [{ id: 'l1', partId: 'm-bracket', partKind: 'model-item', pose, turn: 'none' }]),
      setup('s-b', 'Jaw 2', []),
    ],
    activeSetupId: 's-b',
  } as never
}

const row = (id: string, kind: FeatureRow['kind'], name: string, over: Partial<FeatureRow> = {}): FeatureRow =>
  ({ id, kind, name, genesis: false, hidden: false, suppressed: false, rolledBack: false, degraded: false, ...over }) as FeatureRow

const openModelItem = vi.fn(async (id: string) => { useCamStore.setState({ workspace: 'part', activeModelItemId: id }) })

beforeEach(() => {
  openModelItem.mockClear()
  useCamStore.setState({ project: project(), activeSketch: null, workspace: 'cam', activeModelItemId: null, openModelItem } as never)
})
let undoPort: (() => void) | null = null
const port = (snap: Partial<ModelSnapshot>, actions = {}) => {
  undoPort?.()
  const shown: ModelSnapshot = { ...EMPTY_SNAPSHOT, loading: false, ...snap }
  undoPort = setModelPort({ snapshot: () => shown, subscribe: () => () => {}, actions })
}
afterEach(() => { cleanup(); undoPort?.(); undoPort = null; useCamStore.setState(base, true) })

describe('no part-level Done', () => {
  it('registers no part bar and no Done or Discard command; Revert part is a command', () => {
    expect((modelRegistration.viewOverlays ?? []).map(o => o.id)).not.toContain('model-partbar')
    expect((modelRegistration.viewOverlays ?? []).map(o => o.id)).not.toContain('sketch-partbar')
    const ids = (modelRegistration.commands ?? []).map(c => c.id)
    expect(ids).not.toContain('design.done')
    expect(ids).not.toContain('design.discard')
    expect(ids).toContain('design.revert')
  })
})

describe('the one-list tree', () => {
  it('holds Origin, Steps and Bodies only', () => {
    expect((modelRegistration.browserSections ?? []).map(s => s.id)).toEqual(['model-origin', 'model-steps', 'model-bodies'])
  })

  it('draws no empty group, folds Origin, and gives a sketch or plane step its eye', () => {
    const toggleHidden = vi.fn()
    port({ features: [
      row('origin', 'datum', 'Origin', { genesis: true }),
      row('sk1', 'sketch', 'Sketch on XY'), row('ex1', 'feature', 'Extrude F1'), row('pl1', 'datum', 'Plane 1'),
    ] }, { toggleHidden })
    render(<><OriginSection /><StepsSection /><BodiesSection /></>)
    expect(screen.queryByTestId('model-section-bodies')).toBeNull()
    expect(screen.getByTestId('model-section-origin').getAttribute('data-open')).toBe('false')
    fireEvent.click(screen.getByTestId('model-step-hide-sk1'))
    expect(toggleHidden).toHaveBeenCalledWith('sk1')
    expect(screen.getByTestId('model-step-hide-pl1')).toBeTruthy()
    expect(screen.queryByTestId('model-step-hide-ex1')).toBeNull()
  })
})

describe("the part's Properties card", () => {
  it('names the part, links its setups, and carries Document, Named views, Parameters and Revert part', async () => {
    await act(async () => { design.editPart({ partId: 'm-bracket', partKind: 'model-item' }) })
    expect(openPartId()).toBe('m-bracket')
    port({ features: [row('sk1', 'sketch', 'Sketch on XY')] })
    render(<FeatureCard />)
    const card = screen.getByTestId('design-part-card')
    expect(within(card).getByText('Bracket')).toBeTruthy()
    for (const id of ['design-part-section', 'design-part-used-in', 'design-part-document', 'design-part-views', 'design-part-parameters']) {
      expect(within(card).getByTestId(id)).toBeTruthy()
    }
    expect(within(card).getByRole('button', { name: b('revert') })).toBeTruthy()
    // a setup it is used in goes there
    fireEvent.click(within(card).getByTestId('design-go-setup-s-a'))
    expect(useCamStore.getState().project.activeSetupId).toBe('s-a')
  })
})

describe("the sketch's card", () => {
  it('puts Cancel and Finish in its header, Finish the accent button', () => {
    const finish = vi.fn()
    const cancel = vi.fn()
    vi.spyOn(session, 'hostCommands').mockReturnValue({ finish, cancel } as never)
    sketchSessionStore.setState({ active: true, selectedIds: [] } as never)
    render(<SketchSelectionCard sketch={{ id: 'sk', entities: [], constraints: [], layers: [], currentLayerId: 'L' } as never} />)
    const finishBtn = screen.getByTestId('model-sketch-finish')
    expect(finishBtn.closest('.kit-card-header')).not.toBeNull()
    expect(finishBtn.getAttribute('data-emphasis')).toBe('primary')
    fireEvent.click(finishBtn)
    expect(finish).toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('model-sketch-cancel'))
    expect(cancel).toHaveBeenCalled()
    sketchSessionStore.setState({ active: false } as never)
  })
})

describe('one Finish', () => {
  it('draws no ribbon Exit for a sketch, a block, Form or Relief; Drawing keeps its Exit', () => {
    const registry = createWorkspaceRegistry()
    registry.register({ owner: 'shell', ribbonGroups: SHELL_RIBBON_GROUPS })
    registry.register(modesRegistration)
    registry.register(sketchRegistration)
    const exitIn = (w: 'model' | 'sketch') => registry.ribbonGroups(w).some(g => g.id === 'exit' || g.id === 'sketch.exit')
    expect(exitIn('sketch'), 'the Sketch tab').toBe(false)
    for (const id of ['form', 'relief', 'sketch.face']) {
      registry.enterMode(id)
      expect(exitIn('model'), id).toBe(false)
      registry.exitMode('model')
    }
    registry.enterMode('sketch.block')
    expect(exitIn('sketch'), 'block').toBe(false)
    registry.exitMode('sketch')
    registry.enterMode('drawing')
    expect(exitIn('model'), 'drawing keeps Exit drawing').toBe(true)
    registry.exitMode('model')
  })
})

describe('switching parts with a sketch open', () => {
  let unpublish: (() => void) | null = null
  afterEach(() => { unpublish?.(); unpublish = null; sketchSessionStore.setState({ active: false } as never) })
  const openSketch = () => {
    const finish = vi.fn(() => { sketchSessionStore.setState({ active: false } as never) })
    const cancel = vi.fn(() => { sketchSessionStore.setState({ active: false } as never) })
    unpublish = publishSketchSessionCommands('model', { finish, cancel })
    act(() => {
      useCamStore.setState({ workspace: 'part', activeModelItemId: 'm-other' } as never)
      sketchSessionStore.setState({ active: true } as never)
    })
    return { finish, cancel }
  }
  const answer = (choice: 'confirm' | 'alt' | 'cancel') => {
    const ask = vi.fn(async (_opts: Record<string, unknown>) => choice)
    useCamStore.setState({ requestConfirmChoice: ask } as never)
    return ask
  }
  beforeEach(() => {
    useCamStore.setState({ project: { ...(project() as object), modelItems: [{ id: 'm-bracket', name: 'Bracket', documentState: 'empty' }, { id: 'm-other', name: 'Other', documentState: 'empty' }] } as never })
  })

  it('asks once; Finish keeps the sketch, then the picked part opens', async () => {
    const { finish, cancel } = openSketch()
    const ask = answer('confirm')
    await act(async () => { design.editPart({ partId: 'm-bracket', partKind: 'model-item' }) })
    expect(ask).toHaveBeenCalledTimes(1)
    expect(ask.mock.calls[0][0]).toMatchObject({ title: b('askTitleSketch'), confirmLabel: b('askFinish'), altLabel: b('askCancelSketch'), cancelLabel: b('keepEditing') })
    expect(finish).toHaveBeenCalledTimes(1)
    expect(cancel).not.toHaveBeenCalled()
    expect(openModelItem).toHaveBeenCalledWith('m-bracket')
  })

  it('Cancel sketch throws it away, then the picked part opens', async () => {
    const { finish, cancel } = openSketch()
    answer('alt')
    await act(async () => { design.editPart({ partId: 'm-bracket', partKind: 'model-item' }) })
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(finish).not.toHaveBeenCalled()
    expect(openModelItem).toHaveBeenCalledWith('m-bracket')
  })

  it('Keep editing (or Esc) changes nothing', async () => {
    const { finish, cancel } = openSketch()
    answer('cancel')
    await act(async () => { design.editPart({ partId: 'm-bracket', partKind: 'model-item' }) })
    expect(finish).not.toHaveBeenCalled()
    expect(cancel).not.toHaveBeenCalled()
    expect(openModelItem).not.toHaveBeenCalled()
    expect(sketchSessionStore.getState().active).toBe(true)
  })

  it('with nothing open it just switches, with no question', async () => {
    const ask = answer('confirm')
    await act(async () => { design.editPart({ partId: 'm-bracket', partKind: 'model-item' }) })
    expect(ask).not.toHaveBeenCalled()
    expect(openModelItem).toHaveBeenCalledWith('m-bracket')
  })
})

// Architect ruling on #553: cardExit is additive and optional, and every mode keeps a way out. A mode
// with cardExit names here the card button that ends it (the card tests above and in sketch.wo3299
// press them); every other mode draws its ribbon Exit. A new mode fails this until it says which.
const CARD_EXITS: Record<string, string> = {
  'sketch.face': 'model-sketch-finish',
  'sketch.block': 'sketch-card-block-finish',
  form: 'form-finish',
  relief: 'relief-apply',
}

describe('every mode keeps a way out', () => {
  it('a card-exit mode names its card Finish; every other mode draws the ribbon Exit', () => {
    const registry = createDefaultRegistry()
    const modes = WORKSPACES.flatMap(w => registry.modes(w))
    expect(modes.length).toBeGreaterThan(0)
    for (const mode of modes) {
      if (mode.cardExit === true) {
        expect(CARD_EXITS[mode.id], `${mode.id}: its card's Finish`).toBeDefined()
        continue
      }
      registry.enterMode(mode.id)
      const exit = registry.ribbonGroups(mode.workspace).find(g => g.id === 'exit')
      expect(exit?.actions.some(a => a.id === 'exit'), `${mode.id}: the ribbon Exit`).toBe(true)
      registry.exitMode(mode.workspace)
    }
    expect(modes.filter(m => m.cardExit === true).map(m => m.id).sort()).toEqual(Object.keys(CARD_EXITS).sort())
  })
})

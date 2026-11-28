// @vitest-environment jsdom
//
// WO-3310 (UI M2 W2-7b): the Model workspace's part of the New UI, drawn as the approved M1 Model
// picture. The Browser card's header is the model's name with search and add; the Browser groups
// the model by kind (Bodies, Sketches, Construction, Parameters); the running feature's card is a
// whole card (icon, title, pill, menu, close; Input, Extent, Result, options; Preview, Cancel, OK);
// its prompt is the one prompt bar at the top centre of the view; the history chips and the one
// rollback marker are in the strip. All are views over a ModelPort; the tools are the model.*
// commands the runtime (WO-3300) registers. The shell draws a registered Browser header and a
// Properties card that owns its card (src/ui2/shell/cards.tsx).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { FeatureDag, ORIGIN_NODE_ID } from '../../doc'
import { resolveMessage } from '../../notices'
import type { MessageKey } from '../../notices/types'
import { useCamStore } from '../../store'
import { seedGenesisNodes } from '../../components/model3d/workbench/basePlanes'
import { createWorkspaceRegistry, RegistryConflictError, WorkspaceRegistryProvider } from '../../ui2/registry'
import { shellRegistration } from '../../ui2/registry/builtin'
import { RegistryBrowserCard, RegistryPropertiesCard } from '../../ui2/shell/cards'
import { registration } from '../../ui2/model/registration'
import { ModelHeaderActions, ModelSearch, ModelTitle } from '../../ui2/model/ModelSwitcher'
import { FeatureCard, PromptOverlay } from '../../ui2/model/FeatureCard'
import { HistoryStrip } from '../../ui2/model/HistoryStrip'
import { BodiesSection, ParameterRows } from '../../ui2/model/sections'
import { StepsSection } from '../../ui2/model/stepsTree'
import { closeOpenPart } from '../../ui2/model/openPart'
import { setBrowserSearching } from '../../ui2/model/browserFilter'
import { MODEL_TOOLS, toolWordKey } from '../../ui2/model/modelTools'
import {
  EMPTY_SNAPSHOT, createHostedModelPort, markerAfterRow, markerIndex, readHostedSnapshot, setModelPort,
  type CardSection, type FeatureRow, type ModelActions, type ModelPort, type ModelSnapshot, type RunningFeature,
} from '../../ui2/model/modelPort'

function snapshot(over: Partial<ModelSnapshot> = {}): ModelSnapshot {
  return { ...EMPTY_SNAPSHOT, ...over }
}

/** A port whose snapshot the test changes and whose actions it chooses. */
function fakePort(initial: ModelSnapshot, actions: ModelActions = {}) {
  let current = initial
  const listeners = new Set<() => void>()
  const port: ModelPort = {
    snapshot: () => current,
    subscribe: l => { listeners.add(l); return () => { listeners.delete(l) } },
    actions,
  }
  const restore = setModelPort(port)
  return { restore, set(next: ModelSnapshot) { current = next; act(() => { for (const l of [...listeners]) l() }) } }
}

// M3-D2: a part's 2D or 3D badge follows its name in the Parts menu
const badge2d = resolveMessage('ui2-design.m3b6:badge2d' as MessageKey)

const row = (id: string, kind: FeatureRow['kind'], name: string, over: Partial<FeatureRow> = {}): FeatureRow =>
  ({ id, kind, name, suppressed: false, inheritedSuppressed: false, rolledBack: false, hidden: false, degraded: false, genesis: false, ...over })

const features: FeatureRow[] = [
  row(ORIGIN_NODE_ID, 'datum', 'Origin', { genesis: true }),
  row('S1', 'sketch', 'Sketch 1', { meta: 'base' }),
  row('F1', 'feature', 'Extrude 1', { icon: 'extrude' }),
  row('S2', 'sketch', 'Sketch 2', { meta: 'top face' }),
  row('D1', 'datum', 'Mid plane', { hidden: true }),
  row('F2', 'feature', 'Fillet 1', { suppressed: true, rolledBack: true, icon: 'fillet' }),
]

const choice = (id: string, label: string, value: string, labels: readonly string[]) =>
  ({ kind: 'choice' as const, id, label, value, options: labels.map(l => ({ value: l, label: l })) })

/** The approved M1 picture's Extrude card. */
const EXTRUDE_SECTIONS: readonly CardSection[] = [
  { id: 'input', caption: 'Input', fields: [
    { kind: 'reference', id: 'profile', label: 'Profile', value: 'Sketch 2 · Ledge', placeholder: 'Pick a profile', count: 1 },
    { kind: 'reference', id: 'direction', label: 'Direction', value: 'Normal to profile', placeholder: 'Pick an edge', count: 1, active: true },
    { kind: 'reference', id: 'upTo', label: 'Up to', value: null, placeholder: 'Pick a face or vertex' },
  ] },
  { id: 'extent', caption: 'Extent', summary: 'distance · one side', fields: [
    choice('type', 'Type', 'Distance', ['Distance', 'Through', 'To face']),
    { kind: 'number', id: 'distance', label: 'Distance', value: 6, quantity: 'length', precision: 2 },
    choice('side', 'Direction', 'One side', ['One side', 'Symmetric', 'Two']),
  ] },
  { id: 'result', caption: 'Result', fields: [
    choice('operation', 'Operation', 'Join', ['Join', 'Cut', 'New body']),
    { kind: 'select', id: 'body', label: 'Body', value: 'B1', options: [{ value: 'B1', label: 'Body 1' }, { value: 'B2', label: 'Body 2' }] },
  ] },
  { id: 'second', caption: 'Second side', summary: 'off', open: false, fields: [] },
  { id: 'options', caption: 'Options', fields: [
    { kind: 'toggle', id: 'keepSketch', label: 'Keep sketch', on: true },
    { kind: 'toggle', id: 'livePreview', label: 'Live preview', on: false },
  ] },
]
const extrude: RunningFeature = {
  kind: 'extrude', mode: 'edit', featureId: 'F1', titleKey: 'ui2-model.wo3310:toolExtrude', icon: 'extrude', sections: EXTRUDE_SECTIONS,
}

afterEach(() => { cleanup(); setModelPort(undefined); setBrowserSearching(false) })

describe('WO-3310 registration', () => {
  it('owns the Model ribbon: Sketch, Create, Modify, Construct, Inspect, each button a model.* command of the runtime', () => {
    expect(registration.owner).toBe('model')
    const groups = registration.ribbonGroups ?? []
    expect(groups.map(g => g.id)).toEqual(['model-sketch', 'model-create', 'model-modify', 'model-construct', 'design-insert', 'model-inspect'])
    expect(groups.every(g => g.workspace === 'model')).toBe(true)
    expect([...groups.map(g => g.order)]).toEqual([...groups.map(g => g.order)].sort((a, b) => a - b))
    // the first takes over the shell's one Model group (New model moves to the Browser header)
    expect(groups[0].replaces).toBe('model')
    const ids = (g: string) => groups.find(x => x.id === g)?.actions.map(a => a.id)
    expect(ids('model-sketch')).toEqual(['newSketch'])
    // repinned 11-04 (rule 7): Feature pattern was reachable only through command search; it is now a
    // Create button (more than one way in)
    // repinned 11-05 (rule 7, review B-06 (a)): linear Body copies was on the old rail only, with no
    // command; it is a Create button now, after Combine
    expect(ids('model-create')).toEqual(['extrude', 'revolve', 'sweep', 'loft', 'hole', 'combine', 'bodyCopies', 'featurePattern'])
    // repinned 11-04 (rule 7, review B-06): body Mirror was a registered command with no row, so
    // nobody could find it; it is the last Modify button now
    expect(ids('model-modify')).toEqual(['fillet', 'chamfer', 'shell', 'draft', 'pushPull', 'moveHole', 'resizeHole', 'defeature', 'mirror'])
    // repinned 11-03 (rule 7): the plane variants were declared but drawn nowhere, so Plane at angle's
    // arc (#358) had no way in; they are now entries of the Construct caption's menu (band unchanged)
    // repinned LATER-6 (rule 7, the owner's 11-22 tryout found only Plane): every way to make a plane is
    // in the one Plane button's drop-down (a stack), where he looks; none hides in the caption menu
    expect(ids('model-construct')).toEqual(['plane', 'midplane', 'anglePlane', 'planeThrough', 'planeTwoEdges', 'tangentPlane', 'planePointParallel', 'planeEdgeNormal', 'axis', 'point', 'image'])
    const construct = groups.find(x => x.id === 'model-construct')?.actions ?? []
    expect(construct.filter(a => a.form === 'menu')).toEqual([])
    expect(construct.filter(a => a.stack === 'plane').map(a => a.id)).toEqual(['plane', 'midplane', 'anglePlane', 'planeThrough', 'planeTwoEdges', 'tangentPlane', 'planePointParallel', 'planeEdgeNormal'])
    expect(ids('model-inspect')).toEqual(['measure', 'section', 'mass', 'appearance', 'parameters'])
    // M3-D2: Insert, before Inspect: Import part, the same Import as Setup's
    expect(ids('design-insert')).toEqual(['design.importPart'])
    // M3-D2: Import part runs Setup's Import; every other button is a runtime model.* command
    const tools = groups.filter(g => g.id !== 'design-insert')
    const commandIds = tools.flatMap(g => g.actions.map(a => a.commandId))
    // the runtime's spelling (WO-3300 is the only registrar of model.*)
    expect(commandIds).toContain('model.newSketch')
    expect(commandIds).toContain('model.combine')
    expect(commandIds).toContain('model.plane')
    expect(commandIds.every(c => c?.startsWith('model.'))).toBe(true)
    expect(tools.flatMap(g => g.actions).every(a => a.run === undefined)).toBe(true)
    // repinned 11-02 (rule 7): the lane registers part commands for command search (more than one way
    // in); it still registers no model.* command (WO-3300 stays the only registrar). Option C (11-05,
    // repinned): no part-level Done; Revert part is the one part command
    expect((registration.commands ?? []).filter(c => c.id.startsWith('model.'))).toEqual([])
    expect((registration.commands ?? []).map(c => c.id)).toEqual(['design.revert'])
  })

  it('puts the header and the four groups in the Browser, its own card in Properties, the prompt at the top of the view and history in the strip', () => {
    expect((registration.browserHeaders ?? []).map(h => h.id)).toEqual(['model-header'])
    // Design redo step 2: only the open part's own groups. Option C (11-05, repinned): one list,
    // Origin, Steps and Bodies; Document, Named views and Parameters are on the part's card
    expect((registration.browserSections ?? []).map(s => s.id)).toEqual(['model-origin', 'model-steps', 'model-bodies'])
    expect((registration.propertiesCards ?? []).map(c => [c.kind, c.ownHeader])).toEqual([['model-feature', true]])
    // M3-B6: the view furniture of the other workspaces joins the prompt (cube, toolbar, Show card)
    // Option C (11-05, repinned): no part bar over the ribbon
    expect((registration.viewOverlays ?? []).map(o => [o.id, o.placement])).toEqual([
      ['model-prompt', 'top'], ['model-viewcube', 'left'], ['model-viewtoolbar', 'right'], ['model-showcard', 'right'],
    ])
    expect((registration.stripItems ?? []).map(s => s.id)).toEqual(['model-history'])
    const registry = createWorkspaceRegistry()
    registry.register(shellRegistration)
    registry.register(registration)
    expect(registry.browserHeader('model')?.id).toBe('model-header')
    expect(registry.browserHeader('toolpath')).toBeUndefined()
    expect(registry.viewOverlays('model', 'top').map(o => o.id)).toEqual(['model-prompt'])
  })

  it('has every label in English, German, Spanish and French', () => {
    const keys = new Set<MessageKey>()
    for (const g of registration.ribbonGroups ?? []) { keys.add(g.captionKey); g.actions.forEach(a => keys.add(a.labelKey)) }
    ;(registration.browserSections ?? []).forEach(s => { if (s.titleKey.startsWith('ui2-model.wo3310:')) keys.add(s.titleKey) }) // M3-B6: Parts has its own area
    ;(registration.browserHeaders ?? []).forEach(h => keys.add(h.titleKey))
    for (const t of MODEL_TOOLS) keys.add(toolWordKey(t.word))
    expect(keys.size).toBeGreaterThanOrEqual(36)
    const files = import.meta.glob('../../i18n/locales/*/ui2-model.wo3310.ts', { eager: true }) as Record<string, { default: Record<string, string> }>
    const langs = Object.keys(files).map(p => p.split('/').slice(-2)[0]).sort()
    expect(langs).toEqual(['de', 'en', 'es', 'fr'])
    const english = Object.keys(files['../../i18n/locales/en/ui2-model.wo3310.ts'].default)
    for (const lang of langs) {
      const own = files[`../../i18n/locales/${lang}/ui2-model.wo3310.ts`].default
      expect(Object.keys(own).sort(), lang).toEqual([...english].sort())
      for (const key of keys) expect(own[key.slice(key.indexOf(':') + 1)], `${lang} ${key}`).toBeTruthy()
    }
    for (const key of keys) expect(resolveMessage(key), key).not.toBe(key)
  })
})

describe('WO-3310 the shell cards (shared)', () => {
  function shellWith(...regs: Parameters<ReturnType<typeof createWorkspaceRegistry>['register']>[0][]) {
    const registry = createWorkspaceRegistry()
    registry.register(shellRegistration)
    for (const r of regs) registry.register(r)
    return registry
  }

  it('draws a registered Browser header in place of the word Browser, and the word without one', () => {
    useCamStore.setState({ project: { ...useCamStore.getState().project, modelItems: [{ id: 'm1', name: 'Bracket' }] } as never, activeModelItemId: 'm1', workspace: 'part' })
    fakePort(snapshot({ features }))
    render(<WorkspaceRegistryProvider registry={shellWith(registration)}><RegistryBrowserCard workspace="model" testId="browser" /></WorkspaceRegistryProvider>)
    const card = screen.getByTestId('browser')
    expect(card.getAttribute('aria-label')).toBe(resolveMessage('ui2-model.wo3310:modelBrowser'))
    // Option C (11-05, repinned): the card's title names the open part and switches parts
    expect(within(card).getByTestId('model-switcher-title').textContent).toBe('Bracket')
    expect(within(card).queryByText(resolveMessage('ui2-shell.wo3285:browser'))).toBeNull()
    expect(within(card).getByTestId('model-switcher-search')).toBeTruthy()
    expect([...card.querySelectorAll('[data-testid^="ui2-browser-section-"]')].map(e => e.getAttribute('data-testid')))
      .toEqual(['ui2-browser-section-model-origin', 'ui2-browser-section-model-steps', 'ui2-browser-section-model-bodies'])
    cleanup()
    render(<WorkspaceRegistryProvider registry={shellWith(registration)}><RegistryBrowserCard workspace="toolpath" testId="browser" fallback={<p>hosted</p>} /></WorkspaceRegistryProvider>)
    expect(screen.getByTestId('browser').getAttribute('aria-label')).toBe(resolveMessage('ui2-shell.wo3285:browser'))
    expect(screen.getByText('hosted')).toBeTruthy()
  })

  it('mounts a Properties card that owns its card bare, so cards never nest', () => {
    fakePort(snapshot({ running: extrude }), { cancel: vi.fn(), apply: vi.fn() })
    render(<WorkspaceRegistryProvider registry={shellWith(registration)}><RegistryPropertiesCard workspace="model" testId="props" /></WorkspaceRegistryProvider>)
    // the slot is a bare frame, not a kit Card: the one Card inside it is the feature card's own
    expect(screen.getByTestId('props').getAttribute('data-kit')).toBeNull()
    expect(screen.getByTestId('props').querySelectorAll('[data-kit="Card"]')).toHaveLength(1)
    const slot = screen.getByTestId('ui2-properties-card-model-feature')
    expect(slot.querySelectorAll('[data-kit="Card"]')).toHaveLength(1)
    expect(within(slot).getByRole('region', { name: resolveMessage('ui2-model.wo3310:toolExtrude') })).toBeTruthy()
  })

  it('holds one Browser header per workspace', () => {
    const registry = shellWith(registration)
    const again = { owner: 'other', browserHeaders: [{ id: 'other-header', workspace: 'model' as const, titleKey: 'ui2-model.wo3310:modelBrowser' as MessageKey, Title: () => null }] }
    expect(() => registry.register(again)).toThrow(RegistryConflictError)
  })
})

describe('WO-3310 the Browser header', () => {
  beforeEach(() => {
    const open = vi.fn(), rename = vi.fn(), add = vi.fn(() => 'm3')
    useCamStore.setState({
      project: { ...useCamStore.getState().project, modelItems: [{ id: 'm1', name: 'Bracket' }, { id: 'm2', name: 'Lid' }] } as never,
      activeModelItemId: 'm1',
      // Design redo step 2: the part Design has open is the one its model view shows
      workspace: 'part',
      openModelItem: open, renameModelItem: rename, addModelItem: add,
    })
  })

  it('names the model, and its menu opens another model, renames and makes a New model; there is no Finish', () => {
    render(<><ModelTitle /><ModelHeaderActions /></>)
    const title = screen.getByTestId('model-switcher-title')
    expect(title.textContent).toBe('Bracket')
    fireEvent.click(title)
    const menu = screen.getByTestId('model-switcher-switch-menu')
    // M3-B6 round 5: every part of the project, then Rename, New part and Import part
    expect(within(menu).getAllByRole('menuitem').map(i => i.textContent)).toEqual([`Bracket${badge2d}`, `Lid${badge2d}`, resolveMessage('ui2-model.wo3310:renameModel'), resolveMessage('ui2-design.m3b6:newPart'), resolveMessage('ui2-design.m3b6:importPart'), resolveMessage('ui2-design.s3:designHome')])
    fireEvent.click(screen.getByTestId('model-switcher-switch-open-m2'))
    expect(useCamStore.getState().openModelItem).toHaveBeenCalledWith('m2')
    fireEvent.click(screen.getByTestId('model-switcher-title'))
    fireEvent.click(screen.getByTestId('model-switcher-switch-rename'))
    const field = within(screen.getByTestId('model-switcher-name')).getByRole('textbox') as HTMLInputElement
    fireEvent.change(field, { target: { value: 'Bracket v2' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(useCamStore.getState().renameModelItem).toHaveBeenCalledWith('m1', 'Bracket v2')
    // Design redo step 2: New part is in the menu (the header's + went with the parts list)
    expect(screen.queryByTestId('model-switcher-new')).toBeNull()
    fireEvent.click(screen.getByTestId('model-switcher-title'))
    fireEvent.click(screen.getByTestId('model-switcher-switch-new'))
    expect(useCamStore.getState().addModelItem).toHaveBeenCalledTimes(1)
    expect(screen.queryByText(/finish/i)).toBeNull()
  })

  it('opening the current model from its menu does nothing, and Escape leaves a rename unchanged', () => {
    render(<ModelTitle />)
    fireEvent.click(screen.getByTestId('model-switcher-title'))
    fireEvent.click(screen.getByTestId('model-switcher-switch-open-m1'))
    expect(useCamStore.getState().openModelItem).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('model-switcher-title'))
    fireEvent.click(screen.getByTestId('model-switcher-switch-rename'))
    const field = within(screen.getByTestId('model-switcher-name')).getByRole('textbox')
    fireEvent.change(field, { target: { value: 'Other' } })
    fireEvent.keyDown(field, { key: 'Escape' })
    expect(useCamStore.getState().renameModelItem).not.toHaveBeenCalled()
    expect(screen.getByTestId('model-switcher-title').textContent).toBe('Bracket')
  })

  it('says so and offers New model when the project has none', () => {
    useCamStore.setState({ project: { ...useCamStore.getState().project, modelItems: [] } as never, activeModelItemId: null })
    render(<><ModelTitle /><ModelHeaderActions /></>)
    // M3-D2: with no part open its menu offers New part and Import. W2: the header says no part is
    // open (Design redo step 2: its menu lists the parts)
    expect(screen.getByTestId('model-switcher').textContent).toBe(resolveMessage('ui2-design.m3b6:noPartOpen'))
    fireEvent.click(screen.getByTestId('model-switcher-title'))
    fireEvent.click(screen.getByTestId('model-switcher-switch-new'))
    expect(useCamStore.getState().addModelItem).toHaveBeenCalledTimes(1)
  })

  // option C (11-05, rule 7 repin): one list; sketches and planes are Steps rows
  it('search opens a field under the header that filters every group, and closing it clears the search', () => {
    fakePort(snapshot({ features, bodies: [{ id: 'B1', name: 'Body 1', visible: true }], parameters: [{ name: 'ledge', expression: '6 mm', value: 6 }] }))
    render(<><ModelHeaderActions /><ModelSearch /><BodiesSection /><StepsSection /></>)
    expect(screen.queryByTestId('model-switcher-filter')).toBeNull()
    fireEvent.click(screen.getByTestId('model-switcher-search'))
    const field = within(screen.getByTestId('model-switcher-filter')).getByRole('textbox')
    fireEvent.change(field, { target: { value: '2' } })
    expect(screen.queryByTestId('model-step-S1')).toBeNull()
    expect(screen.getByTestId('model-step-S2')).toBeTruthy()
    expect(screen.queryByTestId('model-body-B1')).toBeNull()
    expect(screen.queryByTestId('model-step-D1')).toBeNull()
    fireEvent.keyDown(field, { key: 'Escape' })
    expect(screen.queryByTestId('model-switcher-filter')).toBeNull()
    expect(screen.getByTestId('model-step-S1')).toBeTruthy()
    expect(screen.getByTestId('model-body-B1')).toBeTruthy()
  })
})

describe('WO-3310 the Browser header, keyboard and pointer', () => {
  beforeEach(() => {
    useCamStore.setState({
      project: { ...useCamStore.getState().project, modelItems: [{ id: 'm1', name: 'Bracket' }, { id: 'm2', name: 'Lid' }] } as never,
      activeModelItemId: 'm1', openModelItem: vi.fn(), renameModelItem: vi.fn(), addModelItem: vi.fn(),
    })
  })

  it('Rename puts the focus in the name field, so Escape there leaves the name', () => {
    render(<ModelTitle />)
    fireEvent.click(screen.getByTestId('model-switcher-title'))
    fireEvent.click(screen.getByTestId('model-switcher-switch-rename'))
    const field = within(screen.getByTestId('model-switcher-name')).getByRole('textbox')
    expect(document.activeElement).toBe(field)
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' })
    expect(screen.getByTestId('model-switcher-title').textContent).toBe('Bracket')
    expect(useCamStore.getState().renameModelItem).not.toHaveBeenCalled()
  })

  it('a press outside closes the model menu without running an item', () => {
    render(<><ModelTitle /><p data-testid="elsewhere">x</p></>)
    fireEvent.click(screen.getByTestId('model-switcher-title'))
    expect(screen.getByTestId('model-switcher-switch-menu')).toBeTruthy()
    fireEvent.pointerDown(screen.getByTestId('elsewhere'))
    expect(screen.queryByTestId('model-switcher-switch-menu')).toBeNull()
    expect(useCamStore.getState().openModelItem).not.toHaveBeenCalled()
  })
})

// Option C (the owner 11-05, rule 7 repin): one list. The tree's groups are Origin, Steps and
// Bodies; each sketch and plane is a Steps row once, with its eye; Parameters are on the part's card.
describe('WO-3310 the Browser groups', () => {
  const groupRow = (id: string) => screen.getByTestId(`model-group-${id}`)

  it('group rows with their counts; the origin rows are not steps', () => {
    fakePort(snapshot({ features, bodies: [{ id: 'B1', name: 'Body 1', visible: true, meta: '6061' }] }))
    render(<><BodiesSection /><StepsSection /></>)
    expect([groupRow('bodies'), groupRow('steps')].map(r => r.querySelector('.kit-browserrow-meta')?.textContent)).toEqual(['1', '5'])
    expect(screen.queryByTestId(`model-step-${ORIGIN_NODE_ID}`)).toBeNull()
    expect(within(screen.getByTestId('model-body-B1')).getByText('6061')).toBeTruthy()
    expect(within(screen.getByTestId('model-step-S2')).getByText('top face')).toBeTruthy()
    // a hidden plane reads in the hint colour
    expect(screen.getByTestId('model-step-D1').getAttribute('data-muted')).toBe('true')
    fireEvent.click(groupRow('steps'))
    expect(screen.queryByTestId('model-step-S1')).toBeNull()
  })

  it('the parameters list each name with its value', () => {
    fakePort(snapshot({ parameters: [{ name: 'wall', expression: '2.5 mm', value: 2.5 }, { name: 'depth', expression: undefined, value: 6 }] }))
    render(<ParameterRows />)
    expect(within(screen.getByTestId('model-parameter-wall')).getByText('2.5 mm')).toBeTruthy()
    expect(within(screen.getByTestId('model-parameter-depth')).getByText('6')).toBeTruthy()
  })

  it('draws no empty group', () => {
    fakePort(snapshot({ features: [features[0]] }))
    render(<><BodiesSection /><StepsSection /></>)
    expect(screen.queryByTestId('model-section-bodies')).toBeNull()
    expect(screen.queryByTestId('model-section-steps')).toBeNull()
  })

  it('draws a row control only for an action the runtime gave, and runs it: select, the eye and the row menu', () => {
    const fake = fakePort(snapshot({ features, selectedId: 'S2', bodies: [{ id: 'B1', name: 'Body 1', visible: false }] }))
    const { rerender } = render(<><BodiesSection /><StepsSection /></>)
    expect(screen.queryByTestId('model-step-hide-S2')).toBeNull()
    expect(screen.queryByTestId('model-step-more-S2')).toBeNull()
    expect(screen.queryByTestId('model-body-visible-B1')).toBeNull()
    fake.restore()
    const select = vi.fn(), toggleHidden = vi.fn(), toggleSuppress = vi.fn(), editFeature = vi.fn(), toggleBodyVisible = vi.fn()
    fakePort(snapshot({ features, selectedId: 'S2', bodies: [{ id: 'B1', name: 'Body 1', visible: false }] }), { select, toggleHidden, toggleSuppress, editFeature, toggleBodyVisible })
    rerender(<><BodiesSection /><StepsSection /></>)
    expect(screen.getByTestId('model-step-S2').getAttribute('aria-selected')).toBe('true')
    fireEvent.click(screen.getByTestId('model-step-S1'))
    expect(select).toHaveBeenCalledWith('S1')
    fireEvent.click(screen.getByTestId('model-step-hide-S2'))
    expect(toggleHidden).toHaveBeenCalledWith('S2')
    // an extrude has no eye; a sketch and a plane do
    expect(screen.queryByTestId('model-step-hide-F1')).toBeNull()
    expect(screen.getByTestId('model-step-hide-D1')).toBeTruthy()
    fireEvent.click(screen.getByTestId('model-step-more-S2'))
    fireEvent.click(screen.getByTestId('model-history-menu-switch'))
    expect(toggleSuppress).toHaveBeenCalledWith('S2')
    fireEvent.click(screen.getByTestId('model-step-more-S2'))
    fireEvent.click(screen.getByTestId('model-history-menu-edit'))
    expect(editFeature).toHaveBeenCalledWith('S2')
    expect(select).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('model-body-B1').getAttribute('data-muted')).toBe('true')
    fireEvent.click(screen.getByTestId('model-body-visible-B1'))
    expect(toggleBodyVisible).toHaveBeenCalledWith('B1')
  })
})

describe('WO-3310 the feature card', () => {
  it('LATER-63: a checkbox in a section with other fields says its words once (Fillet Swap ends)', () => {
    const sections: readonly CardSection[] = [{ id: 'size', caption: 'Size', fields: [
      { kind: 'number', id: 'radiusEnd', label: 'End', value: 3, quantity: 'length', precision: 2 },
      { kind: 'toggle', id: 'flip', label: 'Swap ends', on: false },
    ] }]
    fakePort(snapshot({ running: { ...extrude, sections } }), { setField: vi.fn() })
    render(<FeatureCard />)
    const card = screen.getByTestId('model-feature-card')
    expect(within(card).getAllByText('Swap ends')).toHaveLength(1)
    expect(within(card).getByText('End')).toBeTruthy()
  })
  it('is a whole card as M1 draws it: icon, title, the editing pill, menu and close; Input, Extent, Result, Second side, Options; Preview, Cancel, OK', () => {
    const apply = vi.fn(), cancel = vi.fn(), preview = vi.fn(), cardMenu = vi.fn()
    fakePort(snapshot({ running: { ...extrude, menu: [{ id: 'reset', label: 'Reset values' }] } }), { apply, cancel, preview, cardMenu, setField: vi.fn() })
    render(<FeatureCard />)
    const card = screen.getByTestId('model-feature-card')
    expect(card.querySelectorAll('[data-kit="Card"]')).toHaveLength(1)
    const header = card.querySelector('.kit-card-header') as HTMLElement
    expect(header.querySelector('[data-icon="extrude"]')).not.toBeNull()
    expect(within(header).getByText(resolveMessage('ui2-model.wo3310:toolExtrude'))).toBeTruthy()
    expect(within(header).getByTestId('model-card-pill').textContent).toBe(resolveMessage('ui2-model.wo3310:cardTitleEditing'))
    expect([...card.querySelectorAll('[data-testid^="model-card-section-"]')].map(e => e.getAttribute('data-testid')?.slice('model-card-section-'.length)))
      .toEqual(['input', 'extent', 'result', 'second', 'options'])
    expect(within(screen.getByTestId('model-card-section-extent')).getByText('distance · one side')).toBeTruthy()
    // Second side starts folded and still tells its state
    expect(within(screen.getByTestId('model-card-section-second')).getByRole('button').getAttribute('aria-expanded')).toBe('false')
    expect(within(screen.getByTestId('model-card-section-second')).getByText('off')).toBeTruthy()
    expect(screen.getAllByTestId(/^model-row-/).map(r => r.querySelector('.kit-proprow-label')?.textContent))
      .toEqual(['Profile', 'Direction', 'Up to', 'Type', 'Distance', 'Direction', 'Operation', 'Body'])
    // the prompt is not in the card: it is the one prompt bar over the view
    expect(within(card).queryByTestId('model-prompt-bar')).toBeNull()
    fireEvent.click(within(card).getByRole('button', { name: resolveMessage('ui2-model.wo3310:preview') }))
    expect(preview).toHaveBeenCalledTimes(1)
    fireEvent.click(within(card).getByRole('button', { name: resolveMessage('sketch-and-model-workbench:SketchChrome.finish') }))
    expect(apply).toHaveBeenCalledTimes(1)
    fireEvent.click(within(card).getByRole('button', { name: resolveMessage('ui2-model.wo3310:cancel') }))
    fireEvent.click(within(card).getByRole('button', { name: resolveMessage('ui2-model.wo3310:closeCard') }))
    expect(cancel).toHaveBeenCalledTimes(2)
    fireEvent.click(within(card).getByRole('button', { name: resolveMessage('ui2-model.wo3310:cardMenu') }))
    fireEvent.click(screen.getByTestId('model-card-menu-reset'))
    expect(cardMenu).toHaveBeenCalledWith('reset')
  })

  it('edits each kind of field through setField', () => {
    const setField = vi.fn(), activateField = vi.fn()
    fakePort(snapshot({ running: extrude }), { setField, activateField })
    render(<FeatureCard />)
    fireEvent.click(within(screen.getByTestId('model-field-type')).getByRole('radio', { name: 'Through' }))
    expect(setField).toHaveBeenLastCalledWith('type', 'Through')
    fireEvent.change(within(screen.getByTestId('model-field-body')).getByRole('combobox'), { target: { value: 'B2' } })
    expect(setField).toHaveBeenLastCalledWith('body', 'B2')
    fireEvent.click(within(screen.getByTestId('model-field-livePreview')).getByRole('checkbox'))
    expect(setField).toHaveBeenLastCalledWith('livePreview', true)
    const distance = within(screen.getByTestId('model-field-distance')).getByRole('textbox')
    fireEvent.change(distance, { target: { value: '8' } })
    fireEvent.keyDown(distance, { key: 'Enter' })
    expect(setField).toHaveBeenLastCalledWith('distance', 8)
    fireEvent.click(screen.getByTestId('model-field-clear-profile'))
    expect(setField).toHaveBeenLastCalledWith('profile', null)
  })

  it('draws a choice of more than three as a list, so no choice is cut to a letter', () => {
    const setField = vi.fn()
    const end = choice('end', 'End', 'Blind', ['Blind', 'Symmetric', 'Up to next', 'Up to face', 'Up to body', 'Up to vertex', 'Through all'])
    fakePort(snapshot({ running: { ...extrude, sections: [{ id: 'extent', caption: 'Extent', fields: [end, choice('dir', 'Direction', 'Up', ['Up', 'Down', 'Both'])] }] } }), { setField })
    render(<FeatureCard />)
    expect(within(screen.getByTestId('model-field-end')).queryAllByRole('radio')).toHaveLength(0)
    fireEvent.change(within(screen.getByTestId('model-field-end')).getByRole('combobox'), { target: { value: 'Through all' } })
    expect(setField).toHaveBeenLastCalledWith('end', 'Through all')
    expect(within(screen.getByTestId('model-field-dir')).getAllByRole('radio')).toHaveLength(3)
  })

  it('draws the pick fields in their three states, and pressing a filled one makes it the active one', () => {
    const activateField = vi.fn()
    fakePort(snapshot({ running: extrude }), { activateField })
    render(<FeatureCard />)
    const state = (id: string) => screen.getByTestId(`model-field-${id}`).getAttribute('data-state')
    expect([state('profile'), state('direction'), state('upTo')]).toEqual(['filled', 'active', 'empty'])
    expect(within(screen.getByTestId('model-field-profile')).getByText('Sketch 2 · Ledge')).toBeTruthy()
    expect(within(screen.getByTestId('model-field-upTo')).getByText('Pick a face or vertex')).toBeTruthy()
    fireEvent.click(screen.getByTestId('model-field-profile'))
    expect(activateField).toHaveBeenCalledWith('profile')
    fireEvent.click(screen.getByTestId('model-field-direction'))
    expect(activateField).toHaveBeenCalledTimes(1)
    // with no setField there is nothing to clear
    expect(screen.queryByTestId('model-field-clear-profile')).toBeNull()
  })

  it('Enter on the clear button of a filled pick field clears it and does not make the field active', () => {
    const setField = vi.fn(), activateField = vi.fn()
    fakePort(snapshot({ running: extrude }), { setField, activateField })
    render(<FeatureCard />)
    const clear = screen.getByTestId('model-field-clear-profile')
    fireEvent.keyDown(clear, { key: 'Enter' })
    fireEvent.click(clear)
    expect(activateField).not.toHaveBeenCalled()
    expect(setField).toHaveBeenCalledWith('profile', null)
    fireEvent.keyDown(screen.getByTestId('model-field-profile'), { key: 'Enter' })
    expect(activateField).toHaveBeenCalledWith('profile')
  })

  it('reads its fields without setField: shown, not editable, nothing sent', () => {
    fakePort(snapshot({ running: extrude }), { apply: vi.fn() })
    render(<FeatureCard />)
    // Owner 2026-11-08 / W2b, spec 6.5: no setter is a read-only stat, not a disabled field.
    const type = screen.getByTestId('model-field-type')
    expect(type.getAttribute('data-kit')).toBe('ReadOnlyValue')
    expect(type.textContent).toBe('Distance')
    expect(type.querySelector('input, select, button')).toBeNull()
    expect(screen.getByTestId('model-field-distance').querySelector('input')).toBeNull()
    expect(screen.queryByRole('button', { name: resolveMessage('ui2-model.wo3310:preview') })).toBeNull()
    expect(screen.queryByRole('button', { name: resolveMessage('ui2-model.wo3310:closeCard') })).toBeNull()
  })

  it('does not run OK while the runtime names a reason it cannot, and shows that reason', () => {
    const apply = vi.fn()
    fakePort(snapshot({ running: { ...extrude, applyBlocked: 'ui2-model.wo3310:selectionNone' as MessageKey } }), { apply })
    render(<FeatureCard />)
    const ok = screen.getByRole('button', { name: resolveMessage('sketch-and-model-workbench:SketchChrome.finish') })
    expect(ok.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(ok)
    expect(apply).not.toHaveBeenCalled()
    fireEvent.focus(ok)
    expect(screen.getAllByRole('tooltip').map(tip => tip.textContent)).toContain(resolveMessage('ui2-model.wo3310:selectionNone'))
  })

  it('is the plain Properties card while nothing runs and no part is open', () => {
    fakePort(snapshot())
    // option C (11-05): with a part open the idle card is the part's own card (partEditorOptionC)
    act(() => { useCamStore.setState({ workspace: 'cam', activeModelItemId: null }); closeOpenPart() })
    render(<FeatureCard />)
    expect(screen.queryByTestId('model-feature-card')).toBeNull()
    // WO-3384 repin (spec 7.2, the old look not a behaviour): the empty Properties card says what would be
    // here ("Select a part, sketch or feature") instead of "Nothing selected", and offers New part
    expect(screen.getByTestId('model-properties-idle').textContent).toContain(resolveMessage('ui2-model.wo3310:emptyProperties'))
  })
})

// W2d (WO-3386, part editor audit B8; spec 9): one Cancel and one Finish while the tool asks for a pick.
// Repinned 11-06 (one Finish, the owner 11-05 "Finish on the tool card"; reviewer 1 on #562): the one
// set is on the card's footer, while the prompt shows too; the prompt bar has none (test below).
describe('W2d one Cancel and one Finish', () => {
  it('the card footer keeps Cancel and Finish while the prompt bar shows the prompt', () => {
    const fake = fakePort(snapshot({ running: { ...extrude, prompt: 'Pick the edges to round' } }), { apply: vi.fn(), cancel: vi.fn() })
    const { container } = render(<><FeatureCard /><PromptOverlay /></>)
    const during = [...container.querySelectorAll('.kit-card-footer button')].map(b => b.textContent)
    expect(during).toContain(resolveMessage('sketch-and-model-workbench:SketchChrome.finish'))
    expect(during).toContain(resolveMessage('ui2-model.wo3310:cancel'))
    // exactly one Cancel and one Finish on screen
    const all = [...container.querySelectorAll('button')].map(b => b.textContent)
    expect(all.filter(w => w === resolveMessage('ui2-model.wo3310:cancel'))).toHaveLength(1)
    expect(all.filter(w => w === resolveMessage('sketch-and-model-workbench:SketchChrome.finish'))).toHaveLength(1)
    fake.set(snapshot({ running: extrude }))
    const words = [...container.querySelectorAll('.kit-card-footer button')].map(b => b.textContent)
    expect(words).toContain(resolveMessage('sketch-and-model-workbench:SketchChrome.finish'))
    expect(words).toContain(resolveMessage('ui2-model.wo3310:cancel'))
  })
})

describe('WO-3310 the one prompt bar', () => {
  // repinned 11-06 (one Finish): the bar says what to pick and shows Esc; Cancel and Finish are on the card
  it('shows the running tool\'s prompt and Esc (Esc cancels), no buttons, and nothing while the tool waits for nothing', () => {
    const apply = vi.fn(), cancel = vi.fn()
    const fake = fakePort(snapshot({ running: { ...extrude, prompt: 'Pick the edges to round', step: { index: 1, count: 2 } } }), { apply, cancel })
    render(<PromptOverlay />)
    const bar = screen.getByTestId('model-prompt-bar')
    expect(screen.getAllByTestId('model-prompt-bar')).toHaveLength(1)
    expect(screen.getByText('Pick the edges to round')).toBeTruthy()
    expect(bar.querySelectorAll('button')).toHaveLength(0)
    fireEvent.keyDown(bar, { key: 'Escape' })
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(apply).not.toHaveBeenCalled()
    fake.set(snapshot({ running: extrude }))
    expect(screen.queryByTestId('model-prompt-bar')).toBeNull()
    fake.set(snapshot())
    expect(screen.queryByTestId('model-prompt-bar')).toBeNull()
  })
})

describe('WO-3310 history in the strip', () => {
  it('shows a chip per feature (not the origin rows), the one marker after the last active one, later ones dimmed, the edited one current', () => {
    // Design redo step 5: a chip press selects the step (the marker moves by drag, the step buttons
    // or Roll to here), so the lit chip is the selected one
    const moveMarker = vi.fn()
    const select = vi.fn()
    fakePort(snapshot({ features, marker: { kind: 'after', nodeId: 'F1' }, selectedId: 'F1', running: { ...extrude, featureId: 'F2' } }), { moveMarker, select })
    render(<HistoryStrip />)
    const chips = screen.getAllByTestId(/^model-history-chip-/).map(c => c.getAttribute('data-testid')?.slice('model-history-chip-'.length))
    expect(chips).toEqual(['S1', 'F1', 'S2', 'D1', 'F2'])
    const strip = screen.getByTestId('model-history')
    const order = [...strip.querySelectorAll('[data-testid]')].map(e => e.getAttribute('data-testid'))
    expect(order.indexOf('model-history-marker')).toBe(order.indexOf('model-history-chip-F1') + 1)
    expect(screen.getAllByTestId('model-history-marker')).toHaveLength(1)
    expect(screen.getByTestId('model-history-chip-F1').getAttribute('aria-pressed')).toBe('true')
    const holder = (id: string) => screen.getByTestId(`model-history-chip-${id}`).closest('.ui2-model-history-chip') as HTMLElement
    expect(holder('S2').getAttribute('data-after-marker')).toBe('true')
    expect(holder('F1').getAttribute('data-after-marker')).toBe('false')
    // the feature being edited is the current chip, full strength, with its name
    expect(holder('F2').getAttribute('data-current')).toBe('true')
    expect(holder('F2').getAttribute('data-after-marker')).toBe('false')
    expect(screen.getByTestId('model-history-chip-F2').textContent).toContain('Fillet 1')
    expect(screen.getByTestId('model-history-chip-F1').querySelector('[data-icon="extrude"]')).not.toBeNull()
    fireEvent.click(screen.getByTestId('model-history-chip-S1'))
    expect(select).toHaveBeenLastCalledWith('S1')
    fireEvent.click(screen.getByTestId('model-history-chip-F2'))
    expect(select).toHaveBeenLastCalledWith('F2')
    expect(moveMarker).not.toHaveBeenCalled()
  })

  it('reads the chips without a way to move the marker, and before the first feature shows the strip with the marker at the start', () => {
    const fake = fakePort(snapshot({ features, marker: { kind: 'end' } }))
    render(<HistoryStrip />)
    expect(screen.queryAllByRole('radio')).toHaveLength(0)
    expect(screen.getByTestId('model-history-chip-F2').getAttribute('data-marked')).toBe('true')
    fake.set(snapshot({ features: [features[0]] }))
    expect(screen.getByTestId('model-history')).toBeTruthy()
    expect(screen.queryAllByTestId(/^model-history-chip-/)).toHaveLength(0)
    expect(screen.getByTestId('model-history-marker')).toBeTruthy()
  })

  it('reads a marker after an origin row as the start', () => {
    fakePort(snapshot({ features, marker: { kind: 'after', nodeId: ORIGIN_NODE_ID } }), { moveMarker: vi.fn() })
    render(<HistoryStrip />)
    const order = [...screen.getByTestId('model-history').querySelectorAll('[data-testid]')].map(e => e.getAttribute('data-testid'))
    expect(order[0]).toBe('model-history-marker')
  })

  it('puts the start marker before the first chip and the end marker after the last', () => {
    const fake = fakePort(snapshot({ features, marker: { kind: 'start' } }), { moveMarker: vi.fn(), select: vi.fn() })
    render(<HistoryStrip />)
    const first = () => [...screen.getByTestId('model-history').querySelectorAll('[data-testid]')].map(e => e.getAttribute('data-testid'))
    expect(first()[0]).toBe('model-history-marker')
    for (const c of screen.getAllByTestId(/^model-history-chip-/)) expect(c.getAttribute('aria-pressed')).toBe('false')
    fake.set(snapshot({ features, marker: { kind: 'end' } }))
    expect(first().at(-1)).toBe('model-history-marker')
  })
})

describe('WO-3310 the one rollback marker', () => {
  it('puts the start marker below the origin rows, as the document does, and the end marker after the last row', () => {
    expect(markerIndex(features, { kind: 'start' })).toBe(1)
    expect(markerIndex(features.slice(1), { kind: 'start' })).toBe(0)
    expect(markerIndex(features, { kind: 'end' })).toBe(6)
    expect(markerIndex(features, { kind: 'after', nodeId: 'S1' })).toBe(2)
    expect(markerIndex(features, { kind: 'after', nodeId: 'gone' })).toBe(6)
    expect(markerAfterRow(features, 1)).toEqual({ kind: 'after', nodeId: 'S1' })
    expect(markerAfterRow(features, 5)).toEqual({ kind: 'end' })
  })
})

describe('WO-3310 the live model through the page hooks', () => {
  it('reads features in timeline order, suppression, hidden sketches, the marker and history from the hosted page', () => {
    const dag = new FeatureDag()
    dag.insertNode({ id: 'S1', kind: 'sketch', payload: { name: 'Base sketch' } })
    dag.insertNode({ id: 'F1', kind: 'feature', consumes: ['S1'] })
    dag.insertNode({ id: 'F2', kind: 'feature', consumes: ['F1'] })
    dag.setSuppressed('F1', true)
    dag.setHidden('S1', true)
    dag.setRollbackMarker({ kind: 'after', nodeId: 'F1' })
    const hooks = {
      dag,
      history: { canUndo: () => true, canRedo: () => false },
      paramTable: { names: () => ['width'], expressionOf: () => '40 mm', valueOf: () => 40 },
      getExportBodies: () => [{ id: 'B1', name: 'Body 1', mesh: false, visible: true }],
    }
    const snap = readHostedSnapshot(hooks as never, 'F2')
    expect(snap.features.map(f => [f.id, f.name, f.suppressed, f.inheritedSuppressed, f.rolledBack, f.hidden])).toEqual([
      ['S1', 'Base sketch', false, false, false, true],
      ['F1', 'F1', true, false, false, false],
      ['F2', 'F2', false, true, true, false],
    ])
    expect(snap.marker).toEqual({ kind: 'after', nodeId: 'F1' })
    expect(snap.bodies).toEqual([{ id: 'B1', name: 'Body 1', visible: true }])
    expect(snap.parameters).toEqual([{ name: 'width', expression: '40 mm', value: 40 }])
    expect(snap).toMatchObject({ selectedId: 'F2', canUndo: true, canRedo: false, running: null })
    expect(readHostedSnapshot(undefined, null)).toBe(EMPTY_SNAPSHOT)
  })
})

describe('WO-3310 the hosted port', () => {
  afterEach(() => { vi.useRealTimers(); delete (window as unknown as { __solidsWorkbenchHooks?: unknown }).__solidsWorkbenchHooks })

  it('keeps one snapshot until the model changes, tells listeners then, and carries the selection and the origin rows', () => {
    vi.useFakeTimers()
    const dag = new FeatureDag()
    seedGenesisNodes(dag)
    dag.insertNode({ id: 'S1', kind: 'sketch' })
    let selected: string | null = null
    ;(window as unknown as { __solidsWorkbenchHooks: unknown }).__solidsWorkbenchHooks = {
      dag, history: { canUndo: () => false, canRedo: () => false }, paramTable: { names: () => [], expressionOf: () => undefined, valueOf: () => undefined },
    }
    const port = createHostedModelPort(() => selected)
    const first = port.snapshot()
    expect(first.features.map(f => [f.id, f.genesis])).toEqual([[ORIGIN_NODE_ID, true], ['datum:XY', true], ['datum:XZ', true], ['datum:YZ', true], ['S1', false]])
    expect(port.snapshot()).toBe(first)
    const heard = vi.fn()
    const off = port.subscribe(heard)
    vi.advanceTimersByTime(300)
    expect(heard).not.toHaveBeenCalled()
    selected = 'S1'
    vi.advanceTimersByTime(150)
    expect(heard).toHaveBeenCalledTimes(1)
    expect(port.snapshot().selectedId).toBe('S1')
    dag.insertNode({ id: 'F1', kind: 'feature', consumes: ['S1'] })
    vi.advanceTimersByTime(150)
    expect(heard).toHaveBeenCalledTimes(2)
    expect(port.snapshot().features.map(f => f.id)).toEqual([ORIGIN_NODE_ID, 'datum:XY', 'datum:XZ', 'datum:YZ', 'S1', 'F1'])
    expect(markerIndex(port.snapshot().features, { kind: 'start' })).toBe(4)
    off()
    dag.insertNode({ id: 'F2', kind: 'feature', consumes: ['F1'] })
    vi.advanceTimersByTime(300)
    expect(heard).toHaveBeenCalledTimes(2)
    expect(port.actions).toEqual({})
  })

  it('tells every subscriber about one change, even when snapshot() read it first', () => {
    vi.useFakeTimers()
    const dag = new FeatureDag()
    seedGenesisNodes(dag)
    ;(window as unknown as { __solidsWorkbenchHooks: unknown }).__solidsWorkbenchHooks = {
      dag, history: { canUndo: () => false, canRedo: () => false }, paramTable: { names: () => [], expressionOf: () => undefined, valueOf: () => undefined },
    }
    const port = createHostedModelPort(() => null)
    port.snapshot()
    const a = vi.fn(), b = vi.fn(), c = vi.fn()
    const offs = [port.subscribe(a), port.subscribe(b), port.subscribe(c)]
    vi.advanceTimersByTime(300)
    dag.insertNode({ id: 'S1', kind: 'sketch' })
    // a view reading the snapshot between ticks must not swallow the change for the others
    expect(port.snapshot().features.map(f => f.id)).toContain('S1')
    vi.advanceTimersByTime(150)
    expect([a, b, c].map(f => f.mock.calls.length)).toEqual([1, 1, 1])
    dag.insertNode({ id: 'S2', kind: 'sketch' })
    vi.advanceTimersByTime(150)
    expect([a, b, c].map(f => f.mock.calls.length)).toEqual([2, 2, 2])
    offs[0]()
    dag.insertNode({ id: 'S3', kind: 'sketch' })
    vi.advanceTimersByTime(150)
    expect([a, b, c].map(f => f.mock.calls.length)).toEqual([2, 3, 3])
    offs[1](); offs[2]()
  })
})

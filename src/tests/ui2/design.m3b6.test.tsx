// @vitest-environment jsdom
//
// M3-B6 (new UI round M3, lane B6): the Design workspace. Sketch and Model are one Design tab whose
// home is the model view. Its Browser holds the project's parts library (every part made in Design
// and every imported solid, with the chips of the setups that link it) and the 2D sketches; a 2D
// sketch opens in the sketch editor (the band swaps) and Finish or Cancel brings back the model.
// Everything is reached through the lanes' registrations and the shell's Browser card, as the shell
// draws it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { resolveMessage } from '../../notices'
import type { MessageKey } from '../../notices/types'
import { useCamStore } from '../../store'
import { partLinksOf } from '../../lib/project/beds'
import { createWorkspaceRegistry, WorkspaceRegistryProvider, type WorkspaceRegistry } from '../../ui2/registry'
import { shellRegistration } from '../../ui2/registry/builtin'
import { RegistryBrowserCard } from '../../ui2/shell/cards'
import { registration as modelRegistration } from '../../ui2/model/registration'
import { registration as sketchRegistration } from '../../ui2/sketch/registration'
import { makeSketchLayer } from '../../lib/sketch/layers'

// M3-D2: each Parts menu row ends with the part's 2D or 3D badge (a model without a body yet is 2D)
const d2 = resolveMessage('ui2-design.m3b6:badge2d' as MessageKey)
const d3 = resolveMessage('ui2-design.m3b6:badge3d' as MessageKey)

const base = useCamStore.getState()
const pose = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }
const box = { min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 10 } }
const geo = (id: string, name: string, format: string, over: Record<string, unknown> = {}) =>
  ({ id, name, filename: name, type: 'mesh', format, boundingBox: box, ...pose, ...over })

/** A bracket made in Design (two bodies), a lid made in Design with no bodies yet, an imported
 *  clamp-plate STEP, the in-app sketches container with one 2D sketch, and a vise jaw shape. Setup A
 *  has no saved links (every part, as today); Setup B links the plate and the bracket model. */
function project() {
  const setup = (id: string, name: string, partLinks?: unknown[]) => ({ ...base.project.setups[0], id, name, operations: [], partLinks })
  return {
    ...base.project,
    modelItems: [{ id: 'm-bracket', name: 'Bracket' }, { id: 'm-lid', name: 'Lid' }],
    geometry: [
      geo('g-bracket-1', 'Bracket body 1', 'model', { modelItemId: 'm-bracket' }),
      geo('g-bracket-2', 'Bracket body 2', 'model', { modelItemId: 'm-bracket' }),
      geo('g-plate', 'Plate.step', 'step'),
      geo('g-sketches', 'Sketches', 'sketch', { layers2d: [{ id: 'L1', name: 'Outline', visible: true, color: '#fff' }] }),
      geo('g-jaw', 'Jaw', 'step'),
    ],
    workholding: { definitions: [{ id: 'vise', kind: 'vise', name: 'Vise', components: [{ id: 'jaw', geometryId: 'g-jaw' }] }], instances: [] },
    setups: [
      setup('s-a', 'Setup A'),
      setup('s-b', 'Setup B', [
        { id: 'l1', partId: 'g-plate', partKind: 'geometry', pose, turn: 'x' },
        { id: 'l2', partId: 'm-bracket', partKind: 'model-item', pose, turn: 'none' },
      ]),
    ],
    activeSetupId: 's-b',
  } as never
}

function designRegistry(): WorkspaceRegistry {
  const registry = createWorkspaceRegistry()
  registry.register(shellRegistration)
  registry.register(modelRegistration)
  registry.register(sketchRegistration)
  return registry
}

function renderDesignBrowser(registry = designRegistry()) {
  const windows = registry.windows()
  return render(
    <WorkspaceRegistryProvider registry={registry}>
      <RegistryBrowserCard workspace="model" testId="browser" />
      {/* option C (11-05): the parts switch is the Browser header's title again (no part bar) */}
      {windows.map(w => <w.Component key={w.id} />)}
    </WorkspaceRegistryProvider>,
  )
}

const openModelItem = vi.fn()
beforeEach(() => {
  openModelItem.mockReset()
  useCamStore.setState({ project: project(), workspace: 'part', activeModelItemId: 'm-bracket', openModelItem, activeSketch: null })
})
afterEach(() => { cleanup(); useCamStore.setState(base, true) })

// M3-B6 round 5: the parts library moved from a Browser group into the header's menu ("Editing
// Bracket"); the tree below shows only the part being edited
describe('M3-B6 the parts library in the Design header menu', () => {
  const openMenu = () => {
    fireEvent.click(screen.getByTestId('model-switcher-title'))
    return within(screen.getByTestId('model-switcher-switch-menu')).getAllByRole('menuitem')
  }
  // W2 (workflow plan step 6, approved 10-31) brought a Parts section back to the panel beside this
  // menu; designFindParts.w2 holds it
  it('lists every part made in Design, then every imported solid; no sketch container, no workholding shape', () => {
    renderDesignBrowser()
    const rows = openMenu().map(r => r.textContent)
    // the Design rethink (#280) groups the menu by setup, then the parts in no setup: Bracket and
    // Plate.step (linked in Setup B) come first, Lid (in no setup) after them
    const at = (name: string) => rows.findIndex(r => r?.startsWith(name))
    expect(at('Bracket')).toBe(0)
    expect(at('Plate.step')).toBeGreaterThan(at('Bracket'))
    expect(at('Lid')).toBeGreaterThan(at('Plate.step'))
    // every part is a Part (one part editor, 11-02): the menu never says "model"
    expect(rows.some(r => /model/i.test(r ?? '')), 'no "model" in the parts menu').toBe(false)
    expect(rows.some(r => r?.includes('Sketches') || r?.includes('Jaw'))).toBe(false)
  })

  it('names the setups that link each part, and marks an imported one', () => {
    renderDesignBrowser()
    openMenu()
    // Setup A has no saved links, so it holds every part row; Setup B links the bracket model and the plate
    expect(screen.getByTestId('model-switcher-switch-open-m-bracket').textContent).toBe(`Bracket · Setup A, Setup B${d2}`)
    expect(screen.getByTestId('model-switcher-switch-open-m-lid').textContent).toBe(`Lid${d2}`)
    expect(screen.getByTestId('model-switcher-switch-open-g-plate').textContent).toBe(`Plate.step · imported · Setup A, Setup B${d3}`)
  })

  it('a pick on a model opens it in Design; the open one is marked current', () => {
    renderDesignBrowser()
    openMenu()
    expect(screen.getByTestId('model-switcher-switch-open-m-bracket').getAttribute('data-current')).toBe('true')
    fireEvent.click(screen.getByTestId('model-switcher-switch-open-m-bracket'))
    expect(openModelItem).not.toHaveBeenCalled()
    openMenu()
    fireEvent.click(screen.getByTestId('model-switcher-switch-open-m-lid'))
    expect(openModelItem).toHaveBeenCalledWith('m-lid')
  })

  it('a link to a model follows every body it has: an edit that adds a body reaches each setup linking it', () => {
    renderDesignBrowser()
    const linked = () => partLinksOf(useCamStore.getState().project, useCamStore.getState().project.setups[1]).map(l => l.partId)
    expect(linked()).toEqual(['g-plate', 'm-bracket'])
    act(() => {
      const p = useCamStore.getState().project
      useCamStore.setState({ project: { ...p, geometry: [...p.geometry, geo('g-bracket-3', 'Bracket body 3', 'model', { modelItemId: 'm-bracket' })] } as never })
    })
    expect(linked()).toEqual(['g-plate', 'm-bracket'])
    openMenu()
    expect(screen.getByTestId('model-switcher-switch-open-m-bracket').textContent).toBe(`Bracket · Setup A, Setup B${d2}`)
  })
})

describe('M3-B6 Sketch is an edit mode of Design', () => {
  const finish = () => useCamStore.setState({ activeSketch: null })
  beforeEach(() => {
    // Design step 2 (one part on screen): the Browser lists the open part's sketches only, so open
    // the part the 2D sketch belongs to (its layer of the shared Sketches container), then come back
    // to the model view with that part still open
    act(() => {
      useCamStore.setState({
        workspace: 'cam', activeModelItemId: null,
        activeSketch: { id: 'sk', layers: [makeSketchLayer('L1', 'Outline')], currentLayerId: 'L1', ownerGeometryId: 'g-sketches' } as never,
        viewer: { ...useCamStore.getState().viewer, mode: 'sketch' },
      })
    })
    act(() => { useCamStore.setState({ activeSketch: null, workspace: 'part' }) })
    useCamStore.setState({
      openSketchForLayer: vi.fn(() => {
        useCamStore.setState({ activeSketch: { id: 'sk', layers: [makeSketchLayer('L1', 'Outline')], currentLayerId: 'L1', ownerGeometryId: 'g-sketches' } as never, viewer: { ...useCamStore.getState().viewer, mode: 'sketch' } })
        return true
      }),
      finishSketch: finish,
    })
  })

  // One part editor (11-02, #286): a part's sketches are its own steps; the shared container's 2D
  // sketches are parts of their own (opened with Edit part), never rows here. Option C (the owner
  // 11-05, rule 7 repin): one list, so there is no Sketches group, and an empty group is not drawn.
  it('Design\'s Browser lists the open part\'s own steps only, no other drawing\'s', () => {
    renderDesignBrowser()
    expect(screen.queryByTestId('model-section-sketches')).toBeNull()
    expect(screen.queryByTestId('design-sketch2d-L1')).toBeNull()
  })
})

describe('M3-B6 words', () => {
  it('has every Design word in English, German, Spanish and French', () => {
    const files = import.meta.glob('../../i18n/locales/*/ui2-design.m3b6.ts', { eager: true }) as Record<string, { default: Record<string, string> }>
    const langs = Object.keys(files).map(p => p.split('/').slice(-2)[0]).sort()
    expect(langs).toEqual(['de', 'en', 'es', 'fr'])
    const english = Object.keys(files['../../i18n/locales/en/ui2-design.m3b6.ts'].default)
    for (const lang of langs) expect(Object.keys(files[`../../i18n/locales/${lang}/ui2-design.m3b6.ts`].default).sort(), lang).toEqual([...english].sort())
    for (const key of english) expect(resolveMessage(`ui2-design.m3b6:${key}` as MessageKey)).not.toBe(`ui2-design.m3b6:${key}`)
  })
})

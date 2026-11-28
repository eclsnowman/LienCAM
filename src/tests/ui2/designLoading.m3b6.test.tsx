// @vitest-environment jsdom
//
// M3-B6 round 6 (audit round 2, A11): while a model is still opening, Design's Browser said
// "No bodies yet" for about ten seconds before the body appeared, which read as broken. An empty
// group now says the model is loading while the model is still opening: before a runtime has
// published its model, while the geometry kernel boots, and while an opened project's first
// rebuild runs. Option C (the owner 11-05, rule 7 repin): once the model is open an empty group is
// not drawn at all (it said it was empty before), and the tree has no Sketches or Construction group.
import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { resolveMessage } from '../../notices'
import { BodiesSection } from '../../ui2/model/sections'
import { StepsSection } from '../../ui2/model/stepsTree'
import { EMPTY_SNAPSHOT, createHostedModelPort, setModelPort, type ModelPort, type ModelSnapshot } from '../../ui2/model/modelPort'
import { createRuntimeModelPort } from '../../components/model3d/runtime/useModelPort'
import { workbenchText } from '../../components/model3d/runtime/workbenchBasics'

const LOADING = resolveMessage('app-shell-settings-menus:App.loadingModel')

function fakePort(initial: ModelSnapshot) {
  let current = initial
  const listeners = new Set<() => void>()
  const port: ModelPort = { snapshot: () => current, subscribe: l => { listeners.add(l); return () => { listeners.delete(l) } }, actions: {} }
  const restore = setModelPort(port)
  return { restore, set(next: ModelSnapshot) { current = next; act(() => { for (const l of [...listeners]) l() }) } }
}

/** The runtime's scope as the port reads it, with no model in it yet. */
function scope(over: Record<string, unknown> = {}) {
  return {
    folders: { list: () => [] },
    dialog: { kind: 'none' },
    // G13: the runtime scope always carries the dress-up pick mode (Draft's guided pick reads it)
    dressUpPickMode: { kind: 'none' },
    displayMode: 'shaded', zebra: false, curvature: false,
    visibilityStoreRef: { current: { snapshot: () => ({ hiddenBodyIds: new Set(), hiddenFaceIds: new Set(), isolate: null }), isolateActive: false } },
    selectedFaceIdsForUi4: [], selectedBodyIdsForVisibility: [],
    selectedId: null,
    workbenchText,
    status: workbenchText('SolidsWorkbenchPage.ready'),
    geometryInitFailed: false,
    documentSeedRef: { current: null },
    documentLoadStatus: null,
    initialDebugScene: undefined,
    debugSceneLoadStatus: null,
    ...over,
  }
}

const opening = (over: Record<string, unknown>) => createRuntimeModelPort(() => scope(over) as never).snapshot().loading === true

afterEach(() => { cleanup(); setModelPort(undefined) })

describe('M3-B6 r6 Design says the model is loading while it opens (audit A11)', () => {
  it('an empty group says the model is loading while it opens, then is not drawn once open', () => {
    const fake = fakePort({ ...EMPTY_SNAPSHOT, loading: true })
    render(<><BodiesSection /><StepsSection /></>)
    expect(screen.queryByTestId('model-bodies-loading')?.textContent).toBe(LOADING)
    expect(screen.queryByTestId('model-steps-loading')).not.toBeNull()
    fake.set({ ...EMPTY_SNAPSHOT })
    expect(screen.queryByTestId('model-bodies-loading')).toBeNull()
    expect(screen.queryByTestId('model-section-bodies')).toBeNull()
    expect(screen.queryByTestId('model-section-steps')).toBeNull()
    fake.restore()
  })

  it('a group with rows shows its rows while the model is still opening', () => {
    fakePort({ ...EMPTY_SNAPSHOT, loading: true, bodies: [{ id: 'B1', name: 'Body 1', visible: true }] })
    render(<BodiesSection />)
    expect(screen.queryByTestId('model-body-B1')).not.toBeNull()
    expect(screen.queryByTestId('model-bodies-loading')).toBeNull()
  })

  it('before any runtime has published its model, the model is still opening', () => {
    const hooks = (window as { __solidsWorkbenchHooks?: unknown }).__solidsWorkbenchHooks
    delete (window as { __solidsWorkbenchHooks?: unknown }).__solidsWorkbenchHooks
    try {
      expect(createHostedModelPort(() => null).snapshot().loading).toBe(true)
    } finally {
      (window as { __solidsWorkbenchHooks?: unknown }).__solidsWorkbenchHooks = hooks
    }
  })

  it("the runtime's port: opening while the kernel boots and while an opened project's first rebuild runs; open after", () => {
    expect(opening({ status: workbenchText('SolidsWorkbenchPage.booting') })).toBe(true)
    // a kernel that failed to load is not loading: the status line says it failed
    expect(opening({ status: 'failed', geometryInitFailed: true })).toBe(false)
    expect(opening({ documentSeedRef: { current: {} }, documentLoadStatus: null })).toBe(true)
    expect(opening({ documentSeedRef: { current: {} }, documentLoadStatus: 'ok' })).toBe(false)
    expect(opening({ initialDebugScene: {}, debugSceneLoadStatus: null })).toBe(true)
    expect(opening({ initialDebugScene: {}, debugSceneLoadStatus: 'ok' })).toBe(false)
    // a new, empty model is open as soon as the kernel is ready
    expect(opening({})).toBe(false)
  })
})

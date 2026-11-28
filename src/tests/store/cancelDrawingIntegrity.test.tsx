// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useCamStore } from '../../store'
import { ModelSceneRuntime, getModelRuntimeState } from '../../components/model3d/runtime'
import { createFakeGeomClient } from '../model3d/fakeGeomClient'
import { createFakeSceneRuntime } from '../model3d/fakeSceneRuntime'
import { stubCanvas2d } from '../model3d/stubCanvas2d'
import { design } from '../../ui2/context-menu/editPart'
import { endPartOpening, enterFlatPartSketch } from '../../ui2/model/partOpening'
import { SketchSelectionCard } from '../../ui2/model/sketchSelectionCard'
import { sketchSessionStore } from '../../components/model3d/workbench/sketchSessionStore'
import { resetDocumentHolder, setDocumentStorage } from '../../doc/documentHolder'
import { InMemoryDocumentStorage } from '../../doc/persist'
import { buildVCarveToolpath, ensureVCarveClipperReady } from '../../lib/cam/vcarve2d'
import { buildContourToolpath } from '../../lib/cam/contour2d'
import { ensureClipperReady } from '../../lib/cam/face2d/clipperOffset'
import type { WorkerRequestMsg } from '../../lib/cam/types'

const state = () => useCamStore.getState()
const base = state()
let restoreCanvas: (() => void) | undefined
afterEach(() => {
  cleanup(); endPartOpening(); resetDocumentHolder(); restoreCanvas?.()
  vi.unstubAllGlobals()
  useCamStore.setState(base, true)
})

it('name-sign drawing Cancel preserves the exact entry project, Undo and generated V-carve/contour moves', async () => {
  restoreCanvas = stubCanvas2d()
  setDocumentStorage(new InMemoryDocumentStorage())
  await ensureVCarveClipperReady()
  await ensureClipperReady()
  // Only the browser transport and rendering/kernel are substituted. Generate uses the
  // production store's selections, heights and payload, then the real 2D builders.
  vi.stubGlobal('Worker', class {
    onmessage: ((event: MessageEvent) => void) | null = null
    onerror = null
    postMessage(request: WorkerRequestMsg): void {
      if (request.type !== 'COMPUTE_VCARVE' && request.type !== 'COMPUTE_CONTOUR') {
        throw new Error(`Unexpected worker request: ${request.type}`)
      }
      queueMicrotask(() => {
        try {
          const moves = request.type === 'COMPUTE_VCARVE' ? buildVCarveToolpath(request.payload)
            : buildContourToolpath(request.payload)
          this.onmessage?.({ data: { type: 'TOOLPATH_COMPLETE', opId: request.payload.opId, moves, computeTimeMs: 1 } } as MessageEvent)
        } catch (error) {
          this.onmessage?.({ data: { type: 'TOOLPATH_ERROR', opId: request.payload.opId, message: String(error) } } as MessageEvent)
        }
      })
    }
    terminate(): void {}
  })
  await state().loadProjectFromFile(readFileSync('examples/05-name-sign/name-sign.camproject', 'utf8'))
  const setupId = state().project.setups[0].id
  const operations = state().project.setups[0].operations
  async function generate(id: string) {
    await state().computeOperationToolpath(setupId, id)
    const op = state().project.setups[0].operations.find(o => o.id === id)!
    expect(op.status, `${op.name}: ${op.errorMessage ?? ''}`).toBe('ready')
    expect(op.toolpathMoves!.length).toBeGreaterThan(0)
    return structuredClone(op.toolpathMoves)
  }
  const originalMoves = new Map<string, Awaited<ReturnType<typeof generate>>>()
  for (const op of operations) originalMoves.set(op.id, await generate(op.id))

  for (const name of ['lettering', 'profile']) {
    const drawing = state().project.geometry.find(g => g.name === name)!
    const originalLoops = structuredClone(drawing.loops)
    act(() => design.editPart({ partId: drawing.id, partKind: 'geometry' }))
    await waitFor(() => expect(state().workspace).toBe('part'))
    // Drive the opening handoff explicitly once the real runtime is ready; no polling timer
    // re-enters editFeature synchronously while its selection writes are being published.
    endPartOpening()
    const itemId = state().activeModelItemId!
    render(<ModelSceneRuntime modelItemId={itemId} embedded createClient={createFakeGeomClient} createSceneRuntime={createFakeSceneRuntime} />)
    await waitFor(() => expect(getModelRuntimeState().status).toMatch(/ready/i))
    await new Promise(resolve => setTimeout(resolve, 0))
    // Opening a legacy drawing prepares its Part/history before sketch entry.
    // Refresh the two dependent operations against those prepared inputs first.
    for (const op of operations) expect(await generate(op.id)).toEqual(originalMoves.get(op.id))
    const undoTarget = structuredClone(state().project)
    act(() => state().renameModelItem(itemId, `${name} drawing`))
    await new Promise(resolve => setTimeout(resolve, 0))
    const entry = state().project
    const before = structuredClone(entry)
    const history = [...state().projectHistory]
    act(() => { expect(enterFlatPartSketch()).toBe(true) })
    await waitFor(() => expect(sketchSessionStore.getState().active).toBe(true))
    render(<SketchSelectionCard sketch={sketchSessionStore.getState().sketch!} />)
    fireEvent.click(screen.getByTestId('model-sketch-cancel'))
    await waitFor(() => expect(sketchSessionStore.getState().active).toBe(false))
    expect(state().project).toBe(entry)
    expect(state().project).toEqual(before)
    act(() => state().setWorkspace('cam'))
    expect(state().project).toEqual(before)
    expect(state().project.geometry.find(g => g.id === drawing.id)!.loops).toEqual(originalLoops)
    expect(state().projectHistory).toEqual(history)
    const op = operations.find(o => o.params.geometryId === drawing.id)!
    expect(await generate(op.id)).toEqual(originalMoves.get(op.id))
    cleanup()
    if (name !== 'profile') continue
    act(() => state().undo())
    // History deliberately invalidates generated caches; the authored project and picks return.
    expect(state().project.geometry).toEqual(undoTarget.geometry)
    expect(state().project.modelItems).toEqual(undoTarget.modelItems)
    expect(state().projectHistory).toHaveLength(history.length - 1)
    act(() => state().redo())
    expect(state().project.geometry).toEqual(before.geometry)
    expect(state().project.modelItems).toEqual(before.modelItems)
    expect(state().project.setups[0].operations.map(o => o.params)).toEqual(before.setups[0].operations.map(o => o.params))
  }
})

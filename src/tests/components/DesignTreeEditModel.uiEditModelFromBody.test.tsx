// @vitest-environment jsdom
// Model-origin parts open their owning document through the New UI Browser.
// Menu, inline Edit part and double-click all reach the one part editor.

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, act, waitFor } from '@testing-library/react'

// In-memory localStorage shim BEFORE importing the store (zustand persist).
const mem = new Map<string, string>()
const memStorage: Storage = {
  get length() { return mem.size },
  clear: () => mem.clear(),
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  key: (i: number) => Array.from(mem.keys())[i] ?? null,
  removeItem: (k: string) => { mem.delete(k) },
  setItem: (k: string, v: string) => { mem.set(k, String(v)) },
}
Object.defineProperty(globalThis, 'localStorage', { value: memStorage, configurable: true })

const { PartsSection: DesignTree } = await import('../../ui2/setup/sections')
const { ContextMenuHost } = await import('../../ui2/context-menu/ContextMenuHost')
const { useCamStore } = await import('../../store')
const { useUiPrefs } = await import('../../store/uiPrefs')
type ImportedGeometry = import('../../types').ImportedGeometry

afterEach(cleanup)

const st = () => useCamStore.getState()

beforeEach(() => {
  act(() => {
    useCamStore.getState().newProject()
    // newProject() resets activeModelItemId but NOT workspace (it only
    // switches workspace on explicit navigation) -- force 'cam' so tests are
    // order-independent regardless of what a prior test in this file left it as.
    useCamStore.setState({ activeModal: null, workspace: 'cam' })
    useUiPrefs.setState({
      treeStockExpanded: true, treeGeometryExpanded: true, treeSetupsExpanded: true,
      collapsedPartIds: [], collapsedFolderIds: [], collapsedNestIds: [],
      expandedSeedIds: [], expandedSetupIds: [], expandedStockIds: [],
    })
  })
})

// Same shape as DesignTreeModelItemDelete.int17cC3.test.tsx's modelGeo helper.
function modelGeo(id: string, modelItemId: string, name: string): ImportedGeometry {
  return {
    id, name, filename: name, type: 'brep', format: 'model',
    boundingBox: {
      min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 1, z: 1 },
      size: { x: 1, y: 1, z: 1 }, center: { x: 0.5, y: 0.5, z: 0.5 },
    },
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, loaded: true,
    modelItemId,
    modelBody: {
      ref: { bodyId: `${id}-body`, stableIds: [`${id}-body:F0`], version: 1 },
      display: {
        positions: [0, 0, 0, 1, 0, 0, 1, 1, 0], normals: [0, 0, 1, 0, 0, 1, 0, 0, 1],
        indices: [0, 1, 2], edgePositions: [], edgeOffsets: [0],
        bbox: { min: [0, 0, 0], max: [1, 1, 1] },
      },
    },
  }
}

function seedModelOriginRow() {
  act(() => {
    useCamStore.setState((s) => ({
      project: {
        ...s.project,
        geometry: [modelGeo('gA1', 'item-a', 'Bracket')],
        modelItems: [{ id: 'item-a', name: 'Item A', documentState: 'empty' }],
      },
    }))
  })
}

function seedNonModelRow() {
  act(() => {
    useCamStore.getState().addGeometry({
      id: 'g1', name: 'PartOne', filename: 'p.dxf', type: 'curves_2d', format: 'dxf',
      boundingBox: {
        min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 0 },
        size: { x: 10, y: 10, z: 0 }, center: { x: 5, y: 5, z: 0 },
      },
      position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, loaded: true,
    })
  })
}

// Owner 2026-10-31 / ADR-0040: Edit part replaces Edit model; double-click opens
// the one part editor rather than the deleted Classic rename field.
const show = () => render(<><DesignTree /><ContextMenuHost /></>)
const row = () => screen.getByTestId('browser-row-part:gA1')

async function opened() {
  await waitFor(() => {
    expect(st().workspace).toBe('part')
    expect(st().activeModelItemId).toBe('item-a')
  })
}

describe('model-origin part navigation on the New UI', () => {
  it('the context menu opens the owning part in Design', async () => {
    seedModelOriginRow()
    show()
    fireEvent.contextMenu(row())
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit part' }))
    await opened()
  })
  it('double-click opens the owning part in Design', async () => {
    seedModelOriginRow()
    show()
    fireEvent.doubleClick(row())
    await opened()
  })
  it('the inline Edit part button opens the same owning part', async () => {
    seedModelOriginRow()
    show()
    fireEvent.click(screen.getByTestId('browser-action-edit-part-part:gA1'))
    await opened()
  })
  it('an empty drawing with no editable layer offers no Edit part', () => {
    seedNonModelRow()
    show()
    fireEvent.contextMenu(screen.getByTestId('browser-row-part:g1'))
    expect(screen.queryByRole('menuitem', { name: 'Edit part' })).toBeNull()
    expect(screen.queryByTestId('browser-action-edit-part-part:g1')).toBeNull()
  })
})

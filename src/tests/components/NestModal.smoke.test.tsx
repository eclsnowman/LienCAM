// @vitest-environment jsdom
// New UI Nest card lifecycle, form edits, calculation readiness and discard behavior.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, cleanup, act } from '@testing-library/react'
import { fireEvent } from '@testing-library/react'
import type { ImportedGeometry } from '../../types'

// jsdom's built-in localStorage is broken under vitest's node launch flags
// (`storage.setItem is not a function` — see the `--localstorage-file` warning),
// and the Zustand store uses persist() which writes on every set(). Install a
// minimal in-memory Storage shim BEFORE importing the store so its persist
// middleware has a working backend. Pure test scaffolding; no app change.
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

const { NestModal } = await import('../support/newUiSurfaces')
const { useCamStore } = await import('../../store')
const realCreateNest = useCamStore.getState().createNest
type CreateNestParams = Parameters<typeof realCreateNest>[0]

function nestableGeometry(id: string): ImportedGeometry {
  return {
    id,
    name: 'Keyboard Part',
    type: 'curves_2d',
    format: 'svg',
    loaded: true,
    loops: [{
      id: `${id}-outer`,
      points: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 10 }],
      closed: true,
      type: 'contour',
      layerId: `${id}-layer`,
      area: 100,
    }],
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0 },
    boundingBox: {
      min: { x: 0, y: 0, z: 0 },
      max: { x: 20, y: 10, z: 0 },
    },
  } as ImportedGeometry
}

function installCreateNestResult(status: 'computing' | 'ready') {
  const createNest = vi.fn((params: CreateNestParams) => {
    const id = `nest-keyflow-${status}`
    useCamStore.setState((s) => ({
      project: {
        ...s.project,
        nests: [...(s.project.nests ?? []), {
          id,
          name: `Keyboard ${status} nest`,
          sheet: { ...params.sheet },
          style: params.style,
          spacing: { ...params.spacing },
          seed: params.seed,
          solver: params.solver,
          rotationCount: params.rotationCount,
          sources: params.sources.map((source) => ({ ...source })),
          placements: [],
          unplaced: [],
          utilization: 0,
          status,
          thickness: params.thickness,
          machiningOrder: params.machiningOrder,
        }],
      },
    }))
    return id
  })
  useCamStore.setState({ createNest })
  return createNest
}

afterEach(() => {
  cleanup()
  useCamStore.setState({ createNest: realCreateNest })
  delete (window as unknown as Record<string, unknown>).__cncViewport
})

// The store is a process singleton; force activeModal closed before each test so
// the tests are order-independent (Test B opens it; without this reset a later
// test could inherit the open state).
beforeEach(() => {
  act(() => {
    useCamStore.getState().newProject()
    useCamStore.setState({ createNest: realCreateNest })
    useCamStore.getState().closeModal()
  })
})

describe('New UI Nest host and card', () => {
  it('mounts closed and survives repeated opens and closes', () => {
    render(<NestModal />)
    expect(screen.queryByTestId('nest-card')).toBeNull()
    for (let i = 0; i < 2; i++) {
      act(() => useCamStore.getState().openModal('new-nest'))
      expect(screen.getByTestId('nest-card')).toBeTruthy()
      act(() => useCamStore.getState().closeModal())
      expect(screen.queryByTestId('nest-card')).toBeNull()
    }
  })

  it('changes cut order and commits the numeric draft before Calculate', () => {
    const createNest = installCreateNestResult('ready')
    act(() => useCamStore.setState(s => ({ project: { ...s.project, geometry: [nestableGeometry('part')] } })))
    render(<NestModal />)
    act(() => useCamStore.getState().openModal('new-nest'))
    fireEvent.click(screen.getByTestId('nest-part-check-part').querySelector('input')!)
    const order = screen.getByTestId('nest-modal-machining-order').querySelector('select')!
    expect(order.value).toBe('by-operation')
    fireEvent.change(order, { target: { value: 'by-part' } })
    const width = screen.getByTestId('nest-sheet-width').querySelector('input')!
    fireEvent.focus(width)
    fireEvent.change(width, { target: { value: '425' } })
    fireEvent.blur(width)
    fireEvent.click(screen.getByTestId('nest-calculate'))
    expect(createNest).toHaveBeenCalledOnce()
    expect(createNest.mock.calls[0][0]).toMatchObject({ sheet: { width: 425 }, machiningOrder: 'by-part' })
    fireEvent.click(screen.getByTestId('nest-accept'))
    expect(useCamStore.getState().activeModal).toBeNull()
    expect(useCamStore.getState().project.nests).toHaveLength(1)
  })

  it('keeps Calculate inert without selected parts', () => {
    const createNest = installCreateNestResult('ready')
    render(<NestModal />)
    act(() => useCamStore.getState().openModal('new-nest'))
    expect(screen.getByTestId('nest-calculate').getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(screen.getByTestId('nest-calculate'))
    expect(createNest).not.toHaveBeenCalled()
  })

  it('shows packing, refuses premature Keep, and allows Keep when the result settles', () => {
    const createNest = installCreateNestResult('computing')
    act(() => useCamStore.setState(s => ({ project: { ...s.project, geometry: [nestableGeometry('part')] } })))
    render(<NestModal />)
    act(() => useCamStore.getState().openModal('new-nest'))
    fireEvent.click(screen.getByTestId('nest-part-check-part').querySelector('input')!)
    fireEvent.click(screen.getByTestId('nest-calculate'))
    expect(createNest).toHaveBeenCalledOnce()
    expect(screen.getByTestId('nest-result-packing')).toBeTruthy()
    expect(screen.getByTestId('nest-accept').getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(screen.getByTestId('nest-accept'))
    expect(useCamStore.getState().activeModal).toBe('new-nest')
    act(() => useCamStore.setState(s => ({ project: { ...s.project, nests: s.project.nests!.map(n => ({ ...n, status: 'ready' as const })) } })))
    expect(screen.queryByTestId('nest-result-packing')).toBeNull()
    fireEvent.click(screen.getByTestId('nest-accept'))
    expect(useCamStore.getState().activeModal).toBeNull()
  })

  it('Cancel discards a provisional nest through the current card action', () => {
    installCreateNestResult('ready')
    act(() => useCamStore.setState(s => ({ project: { ...s.project, geometry: [nestableGeometry('part')] } })))
    render(<NestModal />)
    act(() => useCamStore.getState().openModal('new-nest'))
    fireEvent.click(screen.getByTestId('nest-part-check-part').querySelector('input')!)
    fireEvent.click(screen.getByTestId('nest-calculate'))
    fireEvent.click(screen.getByTestId('nest-cancel'))
    expect(useCamStore.getState().activeModal).toBeNull()
    expect(useCamStore.getState().project.nests ?? []).toHaveLength(0)
  })
})

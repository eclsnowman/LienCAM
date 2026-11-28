// @vitest-environment jsdom
//
// wo3300: the New UI shell's Model workspace died with "Maximum update depth exceeded". The sketch
// suspend effect depends on setDialog and sets a fresh { kind: 'none' }; e71bd9eb58 (PR #559) made
// setDialog depend on the open dialog, so each set made a new setDialog, which ran the effect again,
// forever. setDialog keeps one identity while the dialog changes, and still reads the dialog that
// is open now (a datum palette's hover is cleared when it closes).
import { render, renderHook, act } from '@testing-library/react'
import { useEffect, useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { DialogState } from '../../components/model3d/runtime/previewTypes'
import { useWorkbenchPickState } from '../../components/model3d/runtime/useWorkbenchPickState'

type Scope = Parameters<typeof useWorkbenchPickState>[0]

function scope(dialog: DialogState, setDialogState: (d: DialogState) => void): Scope {
  return {
    ambientGenesisGlyphsRef: { current: { basePlanePickActive: false } },
    bumpUi4Repaint: vi.fn(),
    dialog,
    hiddenGenesisIds: [],
    lastHoverPlaneConsoleRef: { current: null },
    offsetPlaneFacePickArmed: false,
    offsetPlaneFaceProbeGenerationRef: { current: 0 },
    profilePickMode: null as never,
    runtimeState: null,
    setBasePlanePickFaceHover: vi.fn(),
    setDialogState,
    setHoveredBasePlaneNodeId: vi.fn(),
    setPlanePickStatus: vi.fn(),
    setProfilePickMode: vi.fn(),
    setProfilePickPreview: vi.fn(),
    setSketchMode: vi.fn(),
    sketchMode: { kind: 'none' },
    workbenchText: (key: string) => key,
  } as unknown as Scope
}

describe('wo3300: setDialog does not loop an effect that depends on it', () => {
  it('an effect that sets a fresh dialog through setDialog runs once, not forever', () => {
    let runs = 0
    function Host() {
      const [dialog, setDialogState] = useState<DialogState>({ kind: 'none' })
      const { setDialog } = useWorkbenchPickState(scope(dialog, setDialogState))
      // the shape of usePackageSketch's suspend effect; capped so the broken build fails here
      // instead of running the worker out of memory
      useEffect(() => { if (runs++ < 50) setDialog({ kind: 'none' }) }, [setDialog])
      return null
    }
    expect(() => render(<Host />)).not.toThrow()
    expect(runs).toBe(1)
  })

  it('keeps one setDialog while the dialog changes, and still clears hover when a datum palette closes', () => {
    let dialog: DialogState = { kind: 'none' }
    const setDialogState = (d: DialogState) => { dialog = d }
    const { result, rerender } = renderHook(() => useWorkbenchPickState(scope(dialog, setDialogState)))
    const first = result.current.setDialog
    act(() => first({ kind: 'axis', mode: 'create', axisType: 'edge' } as unknown as DialogState))
    rerender()
    expect(result.current.setDialog).toBe(first)
    act(() => result.current.setPickHoverInfo({ kind: 'face' } as never))
    expect(result.current.pickHoverInfo).not.toBeNull()
    act(() => result.current.setDialog({ kind: 'none' }))
    expect(result.current.pickHoverInfo).toBeNull()
  })
})

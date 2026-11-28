// @vitest-environment jsdom
//
// Workflow review B-22: after Form finished, the console pill still said "Pick a plane or a flat
// face...". The base-plane pick's hint line now ends with the pick (picked, cancelled, another
// tool), so the pill falls back to the line before it; the console card keeps it as history.
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useCamStore } from '../../store'
import { pillEvent } from '../../ui2/home/pillEvent'
import { endedToolHints } from '../../components/model3d/runtime/toolHintLines'
import { useWorkbenchPickState } from '../../components/model3d/runtime/useWorkbenchPickState'

type Scope = Parameters<typeof useWorkbenchPickState>[0]

function scope(): Scope {
  return {
    ambientGenesisGlyphsRef: { current: { basePlanePickActive: false } },
    bumpUi4Repaint: vi.fn(),
    dialog: { kind: 'none' },
    hiddenGenesisIds: [],
    lastHoverPlaneConsoleRef: { current: null },
    offsetPlaneFacePickArmed: false,
    offsetPlaneFaceProbeGenerationRef: { current: 0 },
    profilePickMode: null as never,
    runtimeState: null,
    setBasePlanePickFaceHover: vi.fn(),
    setDialogState: vi.fn(),
    setHoveredBasePlaneNodeId: vi.fn(),
    setPlanePickStatus: vi.fn(),
    setProfilePickMode: vi.fn(),
    setProfilePickPreview: vi.fn(),
    setSketchMode: vi.fn(),
    sketchMode: { kind: 'none' },
    workbenchText: (key: string) => key === 'SolidsWorkbenchPage.pickAPlaneOrAFlatFaceForThe' ? 'Pick a plane or a flat face for the new sketch' : key,
  } as unknown as Scope
}

describe('B-22: the base-plane pick hint ends with the pick', () => {
  it('the pill shows the pick line while picking, and the line before it after', () => {
    useCamStore.setState({ consoleEvents: [] })
    useCamStore.getState().addConsoleEvent({ severity: 'success', source: 'model', message: 'Extrude F1 applied' })
    const { result } = renderHook(() => useWorkbenchPickState(scope()))
    act(() => result.current.armBasePlanePick())
    const events = () => useCamStore.getState().consoleEvents
    expect(pillEvent(events(), 'design', endedToolHints())?.message).toBe('Pick a plane or a flat face for the new sketch')
    act(() => result.current.cancelBasePlanePick())
    expect(pillEvent(events(), 'design', endedToolHints())?.message).toBe('Extrude F1 applied')
    expect(events().map(e => e.message)).toContain('Pick a plane or a flat face for the new sketch')
  })
})

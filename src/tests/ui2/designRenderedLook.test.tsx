// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import { useCamStore } from '../../store'
import { setRenderedEnabled, setRenderedEnvironment, setRenderedExposure } from '../../lib/viewport/renderedPreferences'
import { withPartAppearance } from '../../lib/viewport/partAppearance'
import { useRenderedLook } from '../../components/model3d/runtime/useRenderedLook'
import type { SceneRuntime } from '../../components/model3d/sceneRuntime'
import type { RenderedSurface } from '../../lib/viewport/renderedMaterials'

afterEach(() => { cleanup(); act(() => { setRenderedEnabled(false); setRenderedEnvironment('default'); setRenderedExposure(0) }) })

// The Design editor draws through its own scene runtime, not the Setup viewport.
// Its Show card's Rendered look must reach that runtime with the open part's surface.
it('drives the Design runtime with the Rendered look and the open part material and finish', () => {
  useCamStore.getState().newProject()
  useCamStore.setState(s => ({ project: { ...s.project, modelItems: [{ id: 'design-part', name: 'Design part', documentState: 'empty' }] } }))
  const calls: Array<[boolean, RenderedSurface]> = []
  const looks: Array<{ environment: string; exposure: number } | undefined> = []
  const runtime = { setRendered: (active: boolean, surface: RenderedSurface, look?: { environment: string; exposure: number }) => { calls.push([active, surface]); looks.push(look) } } as unknown as SceneRuntime
  renderHook(() => useRenderedLook({ runtimeState: runtime, modelItemId: 'design-part' }))
  expect(calls.at(-1)?.[0]).toBe(false)

  act(() => setRenderedEnabled(true))
  expect(calls.at(-1)?.[0]).toBe(true)

  act(() => { useCamStore.setState(s => ({ project: withPartAppearance(s.project, 'design-part', {
    material: 'glass', finish: { finish: 'smooth', size: 1, strength: 1, angle: 0 },
  }) })) })
  expect(calls.at(-1)).toEqual([true, expect.objectContaining({ metal: 'glass', finish: 'smooth' })])

  // An unrelated store change does not re-send the same look.
  const sent = calls.length
  act(() => { useCamStore.setState(s => ({ project: { ...s.project, name: 'renamed' } })) })
  expect(calls).toHaveLength(sent)

  // Owner 11-22: in Design, changing Light or Exposure did nothing. Both reach the Design runtime.
  act(() => setRenderedEnvironment('outdoor'))
  expect(looks.at(-1)).toEqual({ environment: 'outdoor', exposure: 0 })
  act(() => setRenderedExposure(1.5))
  expect(looks.at(-1)).toEqual({ environment: 'outdoor', exposure: 1.5 })

  act(() => setRenderedEnabled(false))
  expect(calls.at(-1)?.[0]).toBe(false)
})

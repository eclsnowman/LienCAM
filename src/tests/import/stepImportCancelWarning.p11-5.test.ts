// @vitest-environment jsdom
// P11-5 review: exercise the import handler's continuation after Cancel.
import type { ChangeEvent } from 'react'
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { FeatureDag } from '../../doc'
import type { GeomClient } from '../../geom'
import { i18n } from '../../i18n'
import { typedMock } from '../support/typedMock'

// Form and Relief are unrelated sessions; keep the production import handler.
vi.mock('../../components/model3d/form/useFormSession', () => typedMock<typeof import('../../components/model3d/form/useFormSession')>({
  useFormSession: () => ({
    active: false, open: vi.fn(), finish: vi.fn(), cancel: vi.fn(),
    undo: vi.fn(), redo: vi.fn(), canUndo: false, canRedo: false, railSections: [],
  }),
}))
vi.mock('../../components/model3d/relief/useReliefSession', () => typedMock<typeof import('../../components/model3d/relief/useReliefSession')>({
  useReliefSession: () => ({
    active: false, open: vi.fn(), apply: vi.fn(), cancel: vi.fn(),
    openFile: async () => undefined, fileInputRef: { current: null },
    pickAt: vi.fn(), hoverAt: () => null, settled: () => null, railSections: [],
  }),
}))

const { useDialogsAndModes } = await import('../../components/model3d/runtime/useDialogsAndModes')
afterEach(cleanup)

it('a cancelled import posts no dropped-face warning when its probe completes', async () => {
  type Probe = Awaited<ReturnType<GeomClient['importStep']>>
  let completeProbe!: (probe: Probe) => void
  const importStep = vi.fn(() => new Promise<Probe>((resolve) => { completeProbe = resolve }))
  const addConsoleEvent = vi.fn()
  const kernelCancelEpochRef = { current: 0 }
  const dag = new FeatureDag()
  const client: Partial<GeomClient> = { importStep }
  // Only dependencies used by the cancelled import continuation are supplied.
  const scope: Partial<Parameters<typeof useDialogsAndModes>[0]> = {
    dag, dialog: { kind: 'none' }, kernelCancelEpochRef, addConsoleEvent,
    clientRef: { current: client as GeomClient },
    workbenchText: i18n.getFixedT('en', 'sketch-and-model-workbench'),
  }
  const { result } = renderHook(() => useDialogsAndModes(scope as Parameters<typeof useDialogsAndModes>[0], {} as Parameters<typeof useDialogsAndModes>[1]))
  const file = { name: 'broken.step', arrayBuffer: async () => new ArrayBuffer(0) }
  const event = { target: { files: [file], value: 'broken.step' } } as unknown as ChangeEvent<HTMLInputElement>
  let pending!: Promise<void>
  await act(async () => {
    pending = result.current.handleImportStepFileChange(event)
    await Promise.resolve()
  })
  expect(importStep).toHaveBeenCalledOnce()
  await act(async () => {
    kernelCancelEpochRef.current++
    completeProbe({ bodies: [], diagnostics: [{ code: 'OK', severity: 'warning', params: { reason: 'Import dropped 1 of 4 faces in the STEP file: face #73.' } }] })
    await pending
  })
  expect(addConsoleEvent).not.toHaveBeenCalled()
  expect(dag.nodeIds()).toEqual([])
})

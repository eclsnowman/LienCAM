// @vitest-environment jsdom
//
// Workflow review ranks 46-61, the Design batch:
//   B-09  New part opened its plane pick straight down (Top), where XZ and YZ are edge-on
//   B-18  after Finish sketch the view stayed straight down, so a new Extrude was edge-on
//   A-31  Escape did not cancel a running feature (Fillet) in Design
import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return mem.size }, clear: () => mem.clear(),
  getItem: (k: string) => mem.get(k) ?? null, key: (i: number) => [...mem.keys()][i] ?? null,
  removeItem: (k: string) => { mem.delete(k) }, setItem: (k: string, v: string) => { mem.set(k, String(v)) },
} })

const framing: Record<string, unknown> = await import('../../ui2/model/openFraming')
const { EMPTY_SNAPSHOT, modelPort } = await import('../../ui2/model/modelPort')
const { clearViewSelection } = await import('../../ui2/view/registration')
type ModelSnapshot = import('../../ui2/model/modelPort').ModelSnapshot
type ModelActions = import('../../ui2/model/modelPort').ModelActions

const origin = (id: string) => ({ id, name: id, kind: 'datum', suppressed: false, hidden: false, genesis: true }) as unknown as ModelSnapshot['features'][number]
const sketch = { id: 's1', name: 'Sketch 1', kind: 'sketch', suppressed: false, hidden: false, genesis: false } as unknown as ModelSnapshot['features'][number]
const newPartSnap: ModelSnapshot = { ...EMPTY_SNAPSHOT, features: [origin('origin'), origin('xy'), origin('xz'), origin('yz')] }
const extrude = (mode: 'create' | 'edit' = 'create') => ({ kind: 'extrude', mode, titleKey: 'x' }) as unknown as NonNullable<ModelSnapshot['running']>
/** The camera's orientation looking straight down (identity: forward is -Z), and from Iso. */
const TOP = [0, 0, 0, 1] as const
const ISO = [0.28, 0.12, 0.36, 0.88] as const

afterEach(() => { vi.restoreAllMocks() })

describe('B-09: a new part opens where every origin plane can be picked', () => {
  it('a part with only its origin planes opens in Iso; a 2D part still opens from the Top', () => {
    const openingView = framing.openingView as (s: ModelSnapshot) => string | null
    // before: 'top', where XZ and YZ are edge-on
    expect(openingView(newPartSnap)).toBe('iso')
    expect(openingView({ ...EMPTY_SNAPSHOT, features: [...newPartSnap.features, sketch] })).toBe('top')
  })
})

describe('B-18: a new Extrude started from a straight-down view turns to Iso', () => {
  const run = (quat: readonly number[]) => {
    const hook = framing.useFeatureFraming as ((snap: ModelSnapshot, act: ModelActions) => void) | undefined
    // before: no such framing, the view stayed straight down
    expect(hook, 'a feature framing hook').toBeTypeOf('function')
    const setCameraView = vi.fn()
    const act = { cameraQuaternion: () => quat as [number, number, number, number], setCameraView } as ModelActions
    const { rerender } = renderHook(({ snap }) => hook!(snap, act), { initialProps: { snap: EMPTY_SNAPSHOT } })
    rerender({ snap: { ...EMPTY_SNAPSHOT, running: extrude() } })
    rerender({ snap: { ...EMPTY_SNAPSHOT, running: extrude() } })
    return setCameraView
  }

  it('from straight down: once, to Iso', () => {
    const set = run(TOP)
    expect(set).toHaveBeenCalledTimes(1)
    expect(set).toHaveBeenCalledWith('iso')
  })

  it('from any other view: left as the operator set it', () => {
    expect(run(ISO)).not.toHaveBeenCalled()
  })
})

describe('A-31: Escape cancels the running feature in Design', () => {
  it('a running Fillet is cancelled by Escape', () => {
    const port = modelPort()
    vi.spyOn(port, 'snapshot').mockReturnValue({ ...EMPTY_SNAPSHOT, running: { kind: 'fillet', mode: 'create', titleKey: 'x' } as never })
    const cancel = vi.fn()
    const actions = port.actions as { cancel?: () => void }
    const before = actions.cancel
    actions.cancel = cancel
    try {
      void clearViewSelection.run({ workspace: 'model' } as never)
      // before: Escape in Design did nothing to the running feature
      expect(cancel).toHaveBeenCalledTimes(1)
    } finally { actions.cancel = before }
  })

  it('with nothing running, Escape cancels nothing', () => {
    const port = modelPort()
    vi.spyOn(port, 'snapshot').mockReturnValue(EMPTY_SNAPSHOT)
    const cancel = vi.fn()
    const actions = port.actions as { cancel?: () => void }
    const before = actions.cancel
    actions.cancel = cancel
    try {
      void clearViewSelection.run({ workspace: 'model' } as never)
      expect(cancel).not.toHaveBeenCalled()
    } finally { actions.cancel = before }
  })
})

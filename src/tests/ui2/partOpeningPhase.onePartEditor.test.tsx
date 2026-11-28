// @vitest-environment jsdom
//
// ONE-PART-EDITOR 11-03: a part open can take many seconds, and the opening bar said only
// "Opening <name>..." the whole time, with a stripe that froze whenever the page was busy. The pill
// now names the phase the open is in (the editor loading, its geometry kernel starting, the part's
// steps rebuilding) and the stripe runs as a transform, which the browser keeps moving on its own.

import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { useCamStore } from '../../store'
import { textFor } from '../../i18n'
import { EMPTY_SNAPSHOT, setModelPort } from '../../ui2/model/modelPort'
import { endPartOpening, openModelWithProgress, partOpening } from '../../ui2/model/partOpening'
import { PartOpeningBar } from '../../ui2/model/PartOpeningBar'
import * as runtime from '../../components/model3d/runtime/modelRuntimeTools'
import { workbenchText } from '../../components/model3d/runtime/workbenchBasics'

const t = textFor('ui2-design.m3b6')

afterEach(() => { endPartOpening(); cleanup(); vi.useRealTimers(); vi.restoreAllMocks() })

describe('the opening bar names the phase', () => {
  // Owner 2026-11-08: each bed is a completely different workspace.
  it('switching beds clears the previous bed part opening immediately', () => {
    useCamStore.setState(s => ({ workspace: 'cam', activeModelItemId: null,
      project: { ...s.project, activeBedId: 'bed-1' } }))
    openModelWithProgress('Bracket', 'm1', () => new Promise(() => {}))
    expect(partOpening()).not.toBeNull()
    useCamStore.setState(s => ({ project: { ...s.project, activeBedId: 'bed-2' } }))
    expect(partOpening()).toBeNull()
  })

  it('editor loading, then geometry starting, then steps rebuilding, then gone', () => {
    const ready = workbenchText('SolidsWorkbenchPage.ready')
    const base = { mounted: false, status: 'booting', busy: false, mode: null, picking: false, sections: [] }
    const spy = vi.spyOn(runtime, 'getModelRuntimeState').mockReturnValue(base)
    let loading = true
    setModelPort({ snapshot: () => (loading ? { ...EMPTY_SNAPSHOT, loading: true } : EMPTY_SNAPSHOT), subscribe: () => () => {}, actions: {} })
    useCamStore.setState(s => ({ workspace: 'cam', activeModelItemId: null, project: { ...s.project, modelItems: [{ id: 'm1', name: 'Bracket' }] } }))
    render(<PartOpeningBar />)
    vi.useFakeTimers()
    act(() => { openModelWithProgress('Bracket', 'm1', () => { useCamStore.setState({ workspace: 'part', activeModelItemId: 'm1' }) }) })
    const phase = () => screen.queryByTestId('ui2-part-opening-phase')?.textContent ?? null
    const step = () => act(() => { vi.advanceTimersByTime(150) })
    step()
    expect(screen.getByTestId('ui2-part-opening-words').textContent).toBe('Opening Bracket...')
    expect(phase()).toBe(t('openingPhaseEditor'))
    spy.mockReturnValue({ ...base, mounted: true })
    step()
    expect(phase()).toBe(t('openingPhaseGeometry'))
    spy.mockReturnValue({ ...base, mounted: true, status: ready })
    step()
    expect(phase()).toBe(t('openingPhaseSteps'))
    loading = false
    step()
    expect(partOpening()).toBeNull()
    expect(screen.queryByTestId('ui2-part-opening')).toBeNull()
  })

  it('before the store has opened the part, the pill shows only its name', () => {
    useCamStore.setState({ workspace: 'cam', activeModelItemId: null })
    render(<PartOpeningBar />)
    act(() => { openModelWithProgress('Bracket', 'm1', () => new Promise(() => {})) })
    expect(screen.getByTestId('ui2-part-opening-words').textContent).toBe('Opening Bracket...')
    expect(screen.queryByTestId('ui2-part-opening-phase')).toBeNull()
  })

  it('every phase has words in every language, short enough for one line', () => {
    const catalogs = import.meta.glob<Record<string, unknown>>('../../i18n/locales/*/ui2-design.m3b6.ts', { eager: true })
    expect(Object.keys(catalogs).length).toBeGreaterThanOrEqual(4)
    for (const [file, mod] of Object.entries(catalogs)) {
      const words = Object.values(mod).find(v => typeof v === 'object' && v !== null) as Record<string, string>
      for (const k of ['openingPhaseEditor', 'openingPhaseGeometry', 'openingPhaseSteps']) {
        expect(words[k], `${file} ${k}`).toBeTruthy()
        expect(words[k].length, `${file} ${k}`).toBeLessThanOrEqual(32)
      }
    }
  })
})

describe('the stripe keeps moving while the page is busy', () => {
  it('animates transform (run by the browser on its own), never left', () => {
    const css = readFileSync('src/ui2/model/model.css', 'utf8')
    const frames = /@keyframes ui2-part-opening-run \{([^}]*\}[^}]*)\}/.exec(css)?.[1] ?? ''
    expect(frames).toContain('transform')
    expect(frames).not.toMatch(/\bleft\s*:/)
  })
})

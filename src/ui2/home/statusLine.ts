import { activeBedOf } from '../../lib/project/bedMachines'
// WO-3304: the status line the classic footer showed (state, units, parts loaded) as one string for
// the console pill's tooltip, and the console lines the classic shell wrote when that state
// changed. The state words are the footer's own catalogue entries.
import { useEffect, useRef } from 'react'
import { textFor } from '../../i18n'
import { useCamStore } from '../../store'
import { activeBedBatch } from '../../store/bedWorkspace'
import type { Project } from '../../types'

import { isPartialResult } from '../toolpath/resultState'

type Counts = { partial: number; computing: boolean; failed: number; degraded: boolean; outdated: boolean; modelUnsupported: boolean }
export type StatusState = 'partial' | 'computing' | 'failed' | 'modelChanged' | 'computePending' | 'modelSourcePending' | 'ready'

export function statusCounts(project: Pick<Project, 'setups' | 'nests'>): Counts {
  const c: Counts = { partial: 0, computing: false, failed: 0, degraded: false, outdated: false, modelUnsupported: false }
  for (const setup of project.setups) {
    for (const op of setup.operations) {
      if (op.enabled && isPartialResult(op)) c.partial++
      if (op.status === 'computing') c.computing = true
      else if (op.enabled && op.status === 'error') c.failed++
      else if (op.enabled && op.status === 'degraded') c.degraded = true
      else if (op.enabled && op.status === 'outdated') c.outdated = true
      else if (op.enabled && op.status === 'unsupported') c.modelUnsupported = true
    }
  }
  if (!c.computing) c.computing = (project.nests ?? []).some(n => n.status === 'computing')
  return c
}

export function statusState(project: Pick<Project, 'setups' | 'nests'>): StatusState {
  const c = statusCounts(project)
  return c.computing ? 'computing' : c.failed > 0 ? 'failed' : c.degraded ? 'modelChanged'
    : c.outdated ? 'computePending' : c.modelUnsupported ? 'modelSourcePending' : c.partial > 0 ? 'partial' : 'ready'
}

const STATE_KEY = {
  partial: 'App.partial',
  computing: 'App.computing', modelChanged: 'App.modelChanged', computePending: 'App.computePending',
  modelSourcePending: 'App.modelSourcePending', ready: 'App.ready',
} as const

/** "Ready | Units: mm | 2 loaded", from the store. */
export function statusLine(): string {
  const shell = textFor('app-shell-settings-menus')
  const s = useCamStore.getState()
  const { failed } = statusCounts(s.project)
  const state = statusState(s.project)
  const first = s.projectOpen
    ? shell('App.opening', { message: s.projectOpen.message })
    : state === 'failed' ? shell('App.failedStatus', { count: failed }) : shell(STATE_KEY[state])
  const geometry = s.project.geometry.length
  return [
    first,
    shell('App.units', { value: s.appSettings.displayUnits === 'inch' ? 'in' : 'mm' }),
    geometry === 0 ? shell('App.noGeometryLoaded') : shell('App.loaded', { count: geometry }),
  ].join(' | ')
}

/** The classic shell's console lines for a state change: computing starts (info), a compute ends
 *  (success), an operation fails (error). The first render writes nothing.
 *  M3 B7 (audit P5): "Computing... (n operations)" counts the operations of the run (the batch's,
 *  or those computing), not every operation; and a compute that ends with operations out of date
 *  writes that state ("Compute pending"), so the pill does not keep saying "Computing...". */
export function useStatusTransitions(): void {
  const state = useCamStore(s => statusState(s.project))
  const opCount = useCamStore(s => s.project.setups.reduce((n, setup) => n + setup.operations.length, 0))
  const computingCount = useCamStore(s => activeBedBatch(s)?.total
    ?? s.project.setups.reduce((n, setup) => n + setup.operations.filter(op => op.status === 'computing').length, 0))
  const failedCount = useCamStore(s => statusCounts(s.project).failed)
  const add = useCamStore(s => s.addConsoleEvent)
  const bed = useCamStore(s => `${s.project.id}/${activeBedOf(s.project).id}`)
  const previous = useRef<{ bed: string; state: StatusState } | null>(null)
  useEffect(() => {
    const shell = textFor('app-shell-settings-menus')
    const prev = previous.current?.bed === bed ? previous.current.state : null
    if (prev !== null && prev !== state) {
      if (state === 'computing') add({ severity: 'info', source: 'app', message: shell('App.computingOperation', { count: Math.max(1, computingCount) }) })
      else if (state === 'ready' && prev === 'computing') add({ severity: 'success', source: 'app', message: shell('App.readyOperation', { count: opCount }) })
      else if (state === 'failed') add({ severity: 'error', source: 'app', message: shell('App.operationFailed', { count: failedCount }) })
      else if (prev === 'computing') add({ severity: 'info', source: 'app', message: shell(STATE_KEY[state]) })
    }
    previous.current = { bed, state }
  }, [bed, state, opCount, computingCount, failedCount, add])
}

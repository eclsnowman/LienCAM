// Review B-21: after a shared part grew in Design (15 to 40 mm), going back to Setup showed it cut
// off at the top: the view kept the old framing. The Setup view now fits again when what the active
// setup holds (its stock and its parts) has changed size since the view last framed it.
import { useEffect, useRef } from 'react'
import { useCamStore } from '../../store'
import { partLinksOf } from '../../lib/project/beds'
import { stockOfSetup } from '../../store/slices/setup'
import type { Project } from '../../types'
import { useActiveWorkspaceId } from '../shell/workspaces'

type Camera = { fitAll?(): void }
const camera = (): Camera | undefined => Reflect.get(window, '__cncViewport') as Camera | undefined

/** The active setup's extent, as text that changes when the stock or a part in it changes size. */
function setupExtentKey(project: Project): string {
  const setup = project.setups.find(s => s.id === project.activeSetupId)
  if (!setup) return ''
  const r = (v: number) => Math.round(v * 10)
  const parts = partLinksOf(project, setup).flatMap(l => project.geometry
    .filter(g => (l.partKind === 'geometry' ? g.id === l.partId : g.modelItemId === l.partId && g.configurationId === undefined))
    .map(g => { const s = g.boundingBox?.size; return s ? `${r(s.x)},${r(s.y)},${r(s.z)}` : '' }))
  return [setup.id, stockOfSetup(project, setup)?.size ?? '', ...parts].join('|')
}

/** Mounted with the Setup windows; draws nothing. */
export function SetupRefit() {
  const workspace = useActiveWorkspaceId()
  const key = useCamStore(s => setupExtentKey(s.project))
  const framed = useRef<string | null>(null)
  useEffect(() => {
    if (workspace !== 'setup') return
    // the first look frames as today; a later change of size (made here or in Design) fits again
    if (framed.current !== null && framed.current !== key && key !== '' && framed.current.split('|')[0] === key.split('|')[0]) {
      window.setTimeout(() => camera()?.fitAll?.(), 120)
    }
    framed.current = key
  }, [workspace, key])
  return null
}

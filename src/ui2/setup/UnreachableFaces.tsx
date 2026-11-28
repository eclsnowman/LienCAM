import { activeBedOf } from '../../lib/project/bedMachines'
// WO-3379, Owner 11-07: only show the Setup reach toggle when another side is needed. It tints the
// faces a cutter coming down the setup's tool axis cannot reach (they face down, or the part lies
// above them). The count labels the switch; its explanation is hover-only. No toolpath or G-code reads
// it. The view rebuilds a part's body when the project changes, so the tint is laid again then.
import { useEffect, useState, useSyncExternalStore } from 'react'
import { Toggle } from '../../components/kit'
import { useText } from '../../i18n'
import { useCamStore } from '../../store'
import { reach } from './unreachableState'

export function UnreachableFacesSection({ partIds }: { partIds: readonly string[] }) {
  const t = useText('ui2-setup-reach.wo3379')
  const on = useSyncExternalStore(reach.subscribe, reach.get)
  const project = useCamStore(s => s.project)
  const key = partIds.join('\n')
  const scope = `${project.id}/${activeBedOf(project).id}/${key}`
  const [count, setCount] = useState<{ scope: string; faces: number } | null>(null)
  const faces = count?.scope === scope ? count.faces : null
  useEffect(() => {
    const ids = key === '' ? [] : key.split('\n')
    // now, and again once the view has rebuilt bodies the project change replaced
    const run = () => { const r = reach.apply(ids, on); setCount(r ? { scope, faces: r.faces } : null) }
    run()
    const timers = [400, 1500].map(ms => window.setTimeout(run, ms))
    return () => { for (const id of timers) window.clearTimeout(id) }
  }, [on, key, project, scope])
  useEffect(() => () => { reach.apply(null) }, [])
  if (faces === null || faces === 0) return null
  return (
    <div className="ui2-setup-reach" data-testid="setup-card-reach" data-tooltip={t('explanation')}>
      <Toggle testId="setup-show-unreachable" ariaLabel={t('count', { count: faces })}
        label={t('count', { count: faces })} on={on} onChange={reach.set} />
    </div>
  )
}

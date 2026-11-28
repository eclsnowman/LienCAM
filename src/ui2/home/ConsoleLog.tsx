// The full console log, for support: every message of this run with its time, a severity filter and
// Clear. It lives in Help > Troubleshoot (the "Where error details live" page), next to Report a
// problem, not in the pill's small card: an operator reports a problem, they do not debug one.
import { useState } from 'react'
import { Button } from '../../components/kit'
import { readableInternalIds } from '../../lib/operatorLabels'
import { useText } from '../../i18n'
import { useCamStore } from '../../store'
import type { ConsoleEvent, ConsoleEventSeverity } from '../../store'
import { ConsoleEventActions } from './ConsoleEventActions'
import './home.css'

const SEVERITIES: readonly ConsoleEventSeverity[] = ['info', 'success', 'warning', 'error']

function entityClick(ref: ConsoleEvent['entityRef']): void {
  if (!ref) return
  const s = useCamStore.getState()
  if (ref.kind === 'op') s.setActiveOperation(ref.id)
  else if (ref.kind === 'geometry') s.setSelectedGeometry(ref.id)
  else if (ref.kind === 'setup') { s.setActiveSetup(ref.id); s.setSelectedGeometry(null) }
  else { const _exhaustive: never = ref.kind; void _exhaustive }
}

export function ConsoleLog() {
  const shell = useText('app-shell-settings-menus')
  const t = useText('ui2-settings-home.wo3304')
  const events = useCamStore(s => s.consoleEvents)
  const [filter, setFilter] = useState<ConsoleEventSeverity | 'all'>('all')
  const shown = [...(filter === 'all' ? events : events.filter(e => e.severity === filter))].reverse()
  const word = (f: ConsoleEventSeverity | 'all') => shell(`BottomConsole.${f}`)
  return (
    <section className="ui2-console-log" data-testid="ui2-console-log" aria-label={t('consoleTitle')}>
      <div className="ui2-console-bar">
        {(['all', ...SEVERITIES] as const).map(f => (
          <Button key={f} kind="choice" testId={`ui2-console-filter-${f}`} label={word(f)} selected={filter === f} onSelect={() => setFilter(f)} />
        ))}
        <span className="spacer" />
        <Button kind="momentary" testId="ui2-console-clear" label={shell('BottomConsole.clear')} onPress={() => useCamStore.getState().clearConsoleEvents()} />
      </div>
      <div className="ui2-console-list" data-testid="ui2-console-timeline">
        {shown.length === 0 && <div>{shell('BottomConsole.noEvents')}</div>}
        {shown.map(e => (
          <div key={e.id} className="ui2-console-event" data-severity={e.severity} data-clickable={e.entityRef ? 'true' : 'false'} data-testid={`ui2-console-event-${e.id}`} onClick={() => entityClick(e.entityRef)}>
            <time>{new Date(e.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</time>
            <span>{e.source}</span>
            <span>{readableInternalIds(e.message)}</span>
            <ConsoleEventActions event={e} />
          </div>
        ))}
      </div>
    </section>
  )
}

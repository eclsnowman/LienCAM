// WO-3304 (MISFIT-HOMES M15): the console pill at the end of the strip. It shows the latest console
// line with its severity, the unread-error count and, as its tooltip, the status line. Pressing it
// opens a small card above the strip: the newest warnings and errors, each with Save a copy (where the
// app kept the project) and Report this problem as icons, and Troubleshoot, where the full log lives
// (ConsoleLog). It replaces the classic bottom console in the New UI.
import { useMemo, useSyncExternalStore } from 'react'
import { useConsoleCard } from './consoleCard'
import { Button, Tooltip } from '../../components/kit'
import { readableInternalIds } from '../../lib/operatorLabels'
import { ConsoleEventActions } from './ConsoleEventActions'
import { useText } from '../../i18n'
import { selectUnreadConsoleErrorCount, useCamStore } from '../../store'
import { useRendererBuildCheck } from './homeModel'
import { statusLine, statusState, useStatusTransitions } from './statusLine'
import { useActiveTab } from '../shell/workspaces'
import { pillEvent } from './pillEvent'
import { briefStatus } from './briefStatus'
import { endedToolHints, subscribeToolHints, toolHintsVersion } from '../../components/model3d/runtime/toolHintLines'
import './home.css'

export function ConsolePill() {
  const t = useText('ui2-settings-home.wo3304')
  const shell = useText('app-shell-settings-menus')
  useRendererBuildCheck()
  useStatusTransitions()
  const events = useCamStore(s => s.consoleEvents)
  const unread = useCamStore(selectUnreadConsoleErrorCount)
  // the status line follows the store: re-read whenever the project, units or open progress change
  const project = useCamStore(s => s.project)
  useCamStore(s => s.appSettings.displayUnits)
  useCamStore(s => s.projectOpen)
  const tab = useActiveTab()
  const open = useConsoleCard(s => s.open)
  const setOpen = useConsoleCard(s => s.setOpen)
  const hintsVersion = useSyncExternalStore(subscribeToolHints, toolHintsVersion, toolHintsVersion)
  const latest = useMemo(() => pillEvent(events, tab, endedToolHints(), project), [events, tab, hintsVersion, project])
  const partial = statusState(project) === 'partial' && (!latest || latest.severity === 'success' || latest.severity === 'info')
  // the small card: the newest warnings and errors only (three at most); the whole log is in Troubleshoot
  const attention = useMemo(() => events.filter(e => e.severity === 'warning' || e.severity === 'error').slice(-3).reverse(), [events])
  const toggle = () => {
    if (!open) useCamStore.getState().markConsoleRead()
    setOpen(!open)
  }
  // P2-28: the pill shows about six words; its tooltip is that one line in full, nothing else.
  const full = partial ? shell('App.partial') : latest ? readableInternalIds(latest.message) : events.length > 0 ? statusLine().split(' | ')[0] : shell('BottomConsole.noEventsYet')
  return (
    <div className="ui2-console" data-testid="ui2-console">
      <Tooltip text={full} testId="ui2-console-tip">
        <button
          type="button"
          className="ui2-console-pill"
          data-testid="ui2-console-pill"
          data-severity={partial ? 'warning' : latest?.severity ?? 'none'}
          aria-expanded={open}
          aria-label={full}
          onClick={toggle}
        >
          <span className="ui2-console-dot" aria-hidden="true" />
          <span className="ui2-console-text" data-testid="ui2-console-text">{briefStatus(full)}</span>
          {unread > 0 && <span className="ui2-console-unread" data-testid="ui2-console-unread">{unread}</span>}
        </button>
      </Tooltip>
      {open && (
        <section className="kit-card ui2-console-card" data-testid="ui2-console-card" aria-label={t('consoleTitle')}>
          {attention.length === 0 && <div className="ui2-console-event">{full}</div>}
          {attention.map(e => (
            <div key={e.id} className="ui2-console-event" data-severity={e.severity} data-testid={`ui2-console-event-${e.id}`}>
              <Tooltip text={readableInternalIds(e.message)}><span className="ui2-console-msg">{readableInternalIds(e.message)}</span></Tooltip>
              <ConsoleEventActions event={e} />
            </div>
          ))}
          <div className="ui2-console-foot">
            <Button kind="momentary" form="small" testId="ui2-console-troubleshoot" label={shell('BottomConsole.troubleshoot')}
              onPress={() => { setOpen(false); useCamStore.getState().openModal('help-errors') }} />
          </div>
        </section>
      )}
    </div>
  )
}

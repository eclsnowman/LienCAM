import { useLayoutEffect, useRef } from 'react'
import { liveCatalog } from './definition/catalogText'
import { textFor, useText } from '../../i18n'
const controlText = textFor('control-screens-not-probing')

// CycleLogPanel - the cycle event log (UCCNC-hitlist tier 1): a plain
// start/stop history of program runs this session. Collapsed by default -
// it is a glance-when-needed view, and the left column's safety cluster and
// probe tools come first.

import { ChevronDown, ChevronUp } from './controlIcons'
import { useMachineControl, type CycleEvent } from '../../store/machineControlStore'
import { useUiPrefs } from '../../store/uiPrefs'

const EVENT_LABEL: Record<CycleEvent['event'], string> = liveCatalog(() => ({
  started: controlText('CycleLogPanel.text001'),
  paused: controlText('CycleLogPanel.text002'),
  resumed: controlText('CycleLogPanel.text003'),
  stopped: controlText('CycleLogPanel.text004'),
  completed: controlText('CycleLogPanel.text005'),
  failed: controlText('CycleLogPanel.text006'),
}))

function hms(at: number): string {
  return new Date(at).toLocaleTimeString()
}

export function CycleLogPanel() {
  useText('control-screens-not-probing')
  const countRef = useRef<HTMLSpanElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const collapsed = useUiPrefs((s) => s.machineCycleLogCollapsed)

  useLayoutEffect(() => {
    const count = countRef.current!
    const body = bodyRef.current
    const rows = new Map<number, { event: CycleEvent; node: HTMLDivElement }>()
    const empty = count.ownerDocument.createElement('div')
    empty.className = 'panel-empty'; empty.textContent = controlText('CycleLogPanel.text012')
    const sync = () => {
      const events = useMachineControl.getState().cycleEvents
      count.hidden = events.length === 0
      const number = String(events.length)
      if (count.textContent !== number) count.textContent = number
      if (!body) return
      const ids = new Set(events.map(event => event.id))
      for (const [id, row] of rows) if (!ids.has(id)) { row.node.remove(); rows.delete(id) }
      if (!events.length) { if (empty.parentNode !== body) body.append(empty); return }
      empty.remove()
      let before = body.firstChild
      for (const event of [...events].reverse()) {
        let row = rows.get(event.id)
        if (row && row.event !== event) { if (before === row.node) before = row.node.nextSibling; row.node.remove(); row = undefined }
        if (!row) {
          const node = body.ownerDocument.createElement('div')
          node.className = `control-cyclelog-row ${event.event === 'failed' ? 'control-cyclelog-failed' : ''}`
          const span = (className: string, text: string) => {
            const element = body.ownerDocument.createElement('span')
            element.className = className; element.textContent = text; node.append(element)
            return element
          }
          span('control-cyclelog-time', hms(event.at))
          span('control-cyclelog-event', EVENT_LABEL[event.event])
          const name = span('control-cyclelog-name', (event.name ?? '(unnamed)')
            + (event.line !== null ? controlText('CycleLogPanel.text013', { value1: String(event.line) }) : ''))
          if (event.operation !== null) {
            const operation = body.ownerDocument.createElement('span')
            operation.className = 'control-cyclelog-operation'; operation.dataset.testid = 'control-cyclelog-operation'
            operation.textContent = ` - ${event.operation}`; name.append(operation)
          }
          row = { event, node }; rows.set(event.id, row)
        }
        if (row.node !== before) body.insertBefore(row.node, before)
        before = row.node.nextSibling
      }
    }
    sync()
    let frame = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const cancel = () => { cancelAnimationFrame(frame); frame = 0; clearTimeout(timer); timer = undefined }
    const off = useMachineControl.subscribe((next, previous) => {
      if (next.cycleEvents === previous.cycleEvents) return
      cancel()
      // The event is already recorded. Building its display row must not
      // compete with the first DRO paint after a continuous Cycle Start.
      if (next.job.phase === 'streaming' && !next.singleBlock && typeof requestAnimationFrame === 'function') {
        frame = requestAnimationFrame(() => {
          frame = requestAnimationFrame(() => { frame = 0; timer = setTimeout(() => { timer = undefined; sync() }, 0) })
        })
      } else sync()
    })
    return () => { off(); cancel(); body?.replaceChildren() }
  })

  return (
    <section className="panel control-panel">
      <div className="panel-header">
        <span className="panel-title">{controlText('CycleLogPanel.text007')}</span>
        <span ref={countRef} className="control-cyclelog-count" hidden />
        <button
          className="panel-action-btn"
          data-testid="control-cyclelog-toggle"
          onClick={() => useUiPrefs.setState({ machineCycleLogCollapsed: !collapsed })}
          data-tooltip={collapsed ? controlText('CycleLogPanel.text008') : controlText('CycleLogPanel.text009')}
          aria-label={collapsed ? controlText('CycleLogPanel.text010') : controlText('CycleLogPanel.text011')}
        >
          {collapsed ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
        </button>
      </div>
      {!collapsed && (
        <div ref={bodyRef} className="panel-body control-cyclelog-body" data-testid="control-cyclelog" />
      )}
    </section>
  )
}

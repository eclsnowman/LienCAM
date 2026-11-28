// M3 Help (H3): Help lights up on a problem. A machine alarm, or an error in the console that has
// not been read, puts a red dot on the Help button. The dot pulses once (not with reduced motion)
// and then stays until the problem has been read: the alarm's Help row was opened, or the console
// was. While an alarm stands, the Help menu's first row opens that alarm's own row of the alarm
// table (the help-topic map's `code:` keys); an unread error's row opens the console. The light
// never blocks anything, so it adds no refusal (rule 11).
import { useEffect } from 'react'
import { create } from 'zustand'
import { selectUnreadConsoleErrorCount, useCamStore } from '../../store'
import { useMachineControl, type MachineAlarm } from '../../store/machineControlStore'
import { alarmKey, helpFor, type HelpRef } from '../../help/topicMap'
import { openHelpTopic } from '../../help/helpOpen'
import { openConsoleCard } from '../home/consoleCard'

export type HelpAlert =
  | { readonly kind: 'alarm'; readonly id: string; readonly code: number | null; readonly ref: HelpRef; readonly unread: boolean }
  | { readonly kind: 'error'; readonly id: string; readonly unread: true }

/** The alarm whose Help row was opened: the dot stays off for it until another alarm comes. */
export const useHelpAlertSeen = create<{ alarm: string | null }>(() => ({ alarm: null }))

const alarmId = (alarm: MachineAlarm): string => `alarm:${alarm.code ?? ''}:${alarm.message}`

/** What the Help button is lit for: a standing alarm first, then the newest unread console error. */
export function helpAlert(
  alarm: MachineAlarm | null,
  unreadError: { readonly count: number; readonly lastId: number },
  seenAlarm: string | null,
): HelpAlert | null {
  if (alarm !== null) {
    const id = alarmId(alarm)
    const ref = helpFor(alarmKey(alarm.code))
    if (ref !== undefined) return { kind: 'alarm', id, code: alarm.code, ref: { topic: ref.topic, ...(ref.anchor === undefined ? {} : { anchor: ref.anchor }) }, unread: id !== seenAlarm }
  }
  if (unreadError.count > 0) return { kind: 'error', id: `error:${unreadError.lastId}`, unread: true }
  return null
}

/** The live alert, for the app bar. A cleared alarm forgets that it was read, so the next one lights. */
export function useHelpAlert(): HelpAlert | null {
  const alarm = useMachineControl(s => s.alarm)
  const count = useCamStore(selectUnreadConsoleErrorCount)
  const lastId = useCamStore(s => s.consoleEvents.length === 0 ? 0 : s.consoleEvents[s.consoleEvents.length - 1].id)
  const seen = useHelpAlertSeen(s => s.alarm)
  useEffect(() => {
    if (alarm === null && seen !== null) useHelpAlertSeen.setState({ alarm: null })
  }, [alarm, seen])
  return helpAlert(alarm, { count, lastId }, seen)
}

/** Open what the alert is about: the alarm's row of the alarm table, or the console. Either reads it. */
export function openHelpAlert(alert: HelpAlert): void {
  if (alert.kind === 'alarm') {
    useHelpAlertSeen.setState({ alarm: alert.id })
    openHelpTopic(alert.ref.topic, alert.ref.anchor ?? null)
    return
  }
  openConsoleCard()
}

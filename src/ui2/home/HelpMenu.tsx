// WO-3304: the Help menu of the app bar, and the dot that says the desktop app has an update to offer.
// M3 File/Help: Help holds learning, telling us about a problem, and the app's own facts. First, a
// standing alarm or an unread error (H3: it also lights the button); then the section for what you
// are doing (F1), and What's this? (H2, Shift+F1); then Help center, the guided setup tour, the messages of this run; Report a problem; Connect an AI
// assistant and About. Save debug snapshot sits with Report a problem.
import { useText } from '../../i18n'
import { resolveMessage } from '../../notices'
import { useCamStore } from '../../store'
import { openReportProblem } from '../../components/modals/ReportProblemModal'
import { useGuidedSetup } from '../../components/modals/GuidedSetupModal'
import { useUpdateOffer } from '../../components/update/useUpdateOffer'
import { openUpdateWindow, pillVisible } from '../../lib/update/updateOffer'
import { openSettings } from '../settings/openSettings'
import { useAboutWindow } from './aboutWindow'
import { openHelpTopic } from '../../help/helpOpen'
import { contextHelp, topicTitle } from '../help/contextHelp'
import { openHelpAlert, useHelpAlert, type HelpAlert } from '../help/helpAlert'
import { startWhatsThis, WhatsThisLayer } from '../help/whatsThis'
import type { ContextMenuItem } from '../../components/kit'
import { useWorkspaceRegistry } from '../registry'
import { workspaceIdFor } from '../shell/workspaces'
import { PopMenu } from './PopMenu'

/** The Model runtime's own command: the Document group's Debug export of the old rail. */
const DEBUG_EXPORT = 'model.debugExport'

export function HelpMenu() {
  const t = useText('ui2-settings-home.wo3304')
  const words = useText('ui2-file-help.m3')
  const registry = useWorkspaceRegistry()
  // WO-3365 (main): the one offer store; the dot shows exactly when the classic pill would
  const offered = pillVisible(useUpdateOffer())
  // H3: an alarm or an unread error lights the button red; the problem outranks the update offer
  const alert = useHelpAlert()
  const alertLabel = (a: HelpAlert): string =>
    a.kind === 'error' ? words('errorRow') : a.code === null ? words('alarmRowNoCode') : words('alarmRow', { code: String(a.code) })
  return (
    <>
    <WhatsThisLayer registry={registry} />
    <PopMenu
      testId="ui2-help-menu"
      label={t('help')}
      icon="help"
      dot={alert?.unread === true
        ? { testId: 'ui2-help-alert-dot', label: alertLabel(alert), tone: 'alert', id: alert.id }
        : offered && { testId: 'ui2-update-dot', label: t('updateAvailable') }}
      items={close => {
        const row = (id: string, icon: string, label: string, run: () => void, band = 'help'): ContextMenuItem => (
          { id, testId: `ui2-help-${id}`, icon, label, band, run: () => { close(); run() } }
        )
        // Save debug snapshot: the Model runtime's command, dimmed with its reason until a model is open
        const spec = registry.commandRegistry.get(DEBUG_EXPORT)
        const s = useCamStore.getState()
        const ctx = { workspace: workspaceIdFor(s.workspace, s.viewer.mode) }
        const availability = spec?.availability?.(ctx) ?? { ready: true }
        const snapshot: ContextMenuItem = {
          id: 'snapshot', testId: 'ui2-help-snapshot', icon: 'save', label: t('debugSnapshot'), band: 'report',
          reason: availability.ready ? undefined : resolveMessage(availability.reason, availability.params),
          run: () => { close(); void registry.commandRegistry.run(DEBUG_EXPORT, ctx) },
        }
        // H1: the section for what is in front of the operator, named, first (F1 opens it too)
        const here = contextHelp(registry)
        return [
          ...(alert === null ? [] : [row('alert', 'warn', alertLabel(alert), () => openHelpAlert(alert), 'alert')]),
          { ...row('context', 'help', words('helpOn', { topic: topicTitle(here.topic) }), () => openHelpTopic(here.topic, here.anchor ?? null)), shortcut: 'F1' },
          { ...row('whatsthis', 'help', words('whatsThis'), startWhatsThis), shortcut: 'Shift+F1' },
          row('center', 'help', words('helpCenter'), () => useCamStore.getState().openModal('help')),
          row('tour', 'tour', words('guidedSetup'), () => useGuidedSetup.getState().show()),
          row('messages', 'messages', words('messages'), () => useCamStore.getState().openModal('help-errors')),
          ...(offered ? [row('update', 'download', t('updateAvailable'), openUpdateWindow, 'app')] : []),
          row('report', 'warn', words('reportProblem'), openReportProblem, 'report'),
          ...(spec === undefined ? [] : [snapshot]),
          row('assistant', 'assistant', words('connectAssistant'), () => openSettings('assistant'), 'app'),
          row('about', 'info', words('about'), () => useAboutWindow.getState().show(), 'app'),
        ]
      }}
    />
    </>
  )
}

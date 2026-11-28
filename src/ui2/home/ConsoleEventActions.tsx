// The two things an operator can do about a console warning or error, as icons with hover text:
// Save a copy (when the app kept their project), and Report this problem.
import { Button } from '../../components/kit'
import { failureFromConsoleEvent } from '../../lib/diagnostics'
import { openReportForFailure } from '../../components/modals/ReportProblemModal'
import { useText } from '../../i18n'
import type { ConsoleEvent } from '../../store'
import { hasKeptSessionProject, saveKeptSessionProject } from '../../store/refusedSessionProject'

export function ConsoleEventActions({ event: e }: { event: ConsoleEvent }) {
  const shell = useText('app-shell-settings-menus')
  const report = shell('ReportProblemModal.reportThisProblem')
  return (
    <span className="ui2-console-actions" onClick={event => event.stopPropagation()}>
      {e.action?.kind === 'save-kept-project' && hasKeptSessionProject() && (
        <Button kind="momentary" form="icon" icon="save" testId={`ui2-console-action-${e.id}`} label={e.action.label} hint={e.action.label}
          onPress={() => { void saveKeptSessionProject().catch((err: unknown) => console.warn(err)) }} />
      )}
      {(e.severity === 'warning' || e.severity === 'error') && (
        <Button kind="momentary" form="icon" icon="bug" testId={`ui2-console-report-${e.id}`} label={report} hint={report}
          onPress={() => { const failure = failureFromConsoleEvent(e.id); if (failure) void openReportForFailure(failure) }} />
      )}
    </span>
  )
}

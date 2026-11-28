// WO-3389 (design W3-2): the New UI's Help center, a kit Window like Settings. The page list holds
// the topics suggested for what the operator was doing, then every topic under its category; search
// in the header replaces the list with the matches. Open an example project and Report a problem
// sit at the footer's left end, About LienCAM beside Close. Escape closes Help, and only Help, through
// the one dialog stack (an About or a confirm opened over it takes Escape first).
import { useEffect, useRef } from 'react'
import { TextField, Window, type WindowNavItem } from '../../components/kit'
import { i18n, machineTranslationNote, textFor, useText } from '../../i18n'
import { ReportProblemModal, openReportProblem } from '../../components/modals/ReportProblemModal'
import { closeHelp, isHelpOpen, useHelpOpen } from '../../help/helpOpen'
import { useCamStore } from '../../store'
import { installDiagnostics } from '../../lib/diagnostics'
import { useProjectPicker } from '../../lib/projectOpen/picker'
import { HelpTopicPage } from './HelpTopicPage'
import { ConsoleLog } from '../home/ConsoleLog'
import { useHelpCenter } from './useHelpCenter'
import './helpCenter.css'

const shellText = textFor('app-shell-settings-menus')
/** A suggested topic's page-list id (the same topic is listed again under its category). */
const SUGGESTED = 's:'

function HelpCenterWindow({ onAbout }: { onAbout(): void }) {
  useText('app-shell-settings-menus')
  const t = useText('ui2-about-help.wo3389')
  const help = useHelpCenter()
  const frame = useRef<HTMLDivElement>(null)
  const openExamples = () => { closeHelp(); useProjectPicker.getState().show('examples') }
  const selectedId = help.selected?.id ?? null

  // the selected topic's row is in view in the page list (a hotlink may pick one far down). The
  // list settles its height after the topic loads, so the check runs again whenever the list resizes;
  // it scrolls only when the row is not wholly in sight, so the list's own captions stay put otherwise
  useEffect(() => {
    const nav = frame.current?.closest('.kit-window')?.querySelector<HTMLElement>('.kit-window-nav')
    if (!nav) return
    const reveal = () => {
      const row = nav.querySelector<HTMLElement>('[aria-current="page"]')
      if (!row) return
      const box = nav.getBoundingClientRect()
      const at = row.getBoundingClientRect()
      const top = box.top + nav.clientTop
      if (at.top < top || at.bottom > top + nav.clientHeight) nav.scrollTop += at.top - top - nav.clientHeight / 3
    }
    reveal()
    if (typeof ResizeObserver === 'undefined') return
    const watch = new ResizeObserver(reveal)
    watch.observe(nav)
    return () => watch.disconnect()
  }, [selectedId, help.open, help.suggested.length, help.searching])

  const nav: WindowNavItem[] = help.searching
    ? help.matches.map(e => ({ id: e.id, label: e.title, testId: `help-topic-${e.id}` }))
    : [
      ...help.suggested.map(e => ({ id: `${SUGGESTED}${e.id}`, label: e.title, group: shellText('HelpCenterModal.suggestedForWhatYouReDoing'), testId: `help-suggested-${e.id}` })),
      ...help.categories.flatMap(c => c.topics.map(e => ({ id: e.id, label: e.title, group: c.label, sub: true, testId: `help-topic-${e.id}` }))),
    ]
  const inSuggested = !help.searching && selectedId !== null && help.suggested.some(e => e.id === selectedId)
  const note = machineTranslationNote(i18n.language)

  return (
    <Window
      open
      testId="help-center"
      title={shellText('HelpCenterModal.helpAndTroubleshooting')}
      icon="help"
      closeLabel={shellText('HelpCenterModal.closeHelp')}
      onClose={closeHelp}
      panels
      headerExtra={(
        <span className="ui2-help-search">
          <TextField
            testId="help-search" ariaLabel={shellText('HelpCenterModal.searchHelpTopics')}
            placeholder={shellText('HelpCenterModal.searchSetupSimulationErrors')}
            value={help.query} onChange={help.setQuery}
          />
        </span>
      )}
      nav={nav}
      activeNav={selectedId === null ? undefined : inSuggested ? `${SUGGESTED}${selectedId}` : selectedId}
      onNav={id => help.select(id.startsWith(SUGGESTED) ? id.slice(SUGGESTED.length) : id)}
      footerStart={[
        { label: t('openExample'), onPress: openExamples },
        { label: shellText('HelpCenterModal.reportAProblem'), onPress: () => { closeHelp(); openReportProblem() } },
      ]}
      footer={{
        ghost: { label: shellText('HelpCenterModal.aboutLienCAM'), onPress: onAbout },
        primary: { label: t('close'), onPress: closeHelp },
      }}
    >
      <div className="ui2-help-page" ref={frame}>
        {note !== null && <p className="ui2-help-mt" lang={i18n.language} data-testid="help-machine-translation-note">{note}</p>}
        {help.searching && help.matches.length === 0
          ? <p className="ui2-help-summary" data-testid="help-no-results">{shellText('HelpCenterModal.noMatchingQuickHelpTopic')}</p>
          : <HelpTopicPage selected={help.selected} body={help.body} />}
        {help.selected?.id === 'error-details' && <ConsoleLog />}
      </div>
    </Window>
  )
}

/** Help, and Help > Report a problem (its own window, which can sit over Help). Help is mounted for
 *  the app's whole life, so it starts the diagnostic history too. */
export function HelpWindow({ onAbout }: { onAbout(): void }) {
  const help = useHelpCenterOpen()
  const confirming = useCamStore(s => s.confirmDialog !== null)
  useEffect(() => { installDiagnostics() }, [])
  return (
    <>
      {help && <div data-testid="help-layer" inert={confirming || undefined}><HelpCenterWindow onAbout={onAbout} /></div>}
      <ReportProblemModal />
    </>
  )
}

/** Whether Help is open (on its own, or over another window). */
function useHelpCenterOpen(): boolean {
  const activeModal = useCamStore(s => s.activeModal)
  const overlay = useHelpOpen(s => s.overlay)
  return isHelpOpen(activeModal, overlay)
}

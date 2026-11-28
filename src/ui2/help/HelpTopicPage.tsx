// WO-3389 (design W3-2): a Help topic on the New UI's Help page, in the kit's type and colours. The
// sections, figures, videos, example projects and anchors are the classic Help center's (HELP-1,
// WO-413, WO-2252); only the look is the New UI's.
import { useEffect, useRef, type ReactNode } from 'react'
import { Button } from '../../components/kit'
import { textFor, useText } from '../../i18n'
import { HelpFigure } from '../../components/modals/HelpFigure'
import { HelpVideo, openExample } from '../../components/modals/HelpCenterModal'
import { EngraveVcarveGuide } from '../../components/modals/EngraveVcarveGuide'
import { HelpShortcutMap } from './HelpShortcutMap'
import { useHelpOpen } from '../../help/helpOpen'
import type { HelpIndexEntry, HelpSection, HelpTopic } from '../../help/types'
import { assetUrl } from '../../lib/assetUrl'

const shellText = textFor('app-shell-settings-menus')
const VIDEO_FILE = /\.(mp4|webm)$/i

function videoOf(section: HelpSection, topic: HelpTopic) {
  if (section.kind !== 'image') return null
  const image = topic.images.find(i => i.slot === section.slot)
  return image && image.status === 'done' && VIDEO_FILE.test(image.file) ? image : null
}

/** A walkthrough: the video, "Open this example" under it, and its steps beside it. */
function Walkthrough({ topic, video, steps }: { topic: HelpTopic; video: { file: string; alt: string }; steps: string[] | null }) {
  useText('app-shell-settings-menus')
  const project = assetUrl(`help/${topic.id}/${video.file.replace(VIDEO_FILE, '.camproject')}`)
  return (
    <div className="ui2-help-walkthrough" data-testid="help-walkthrough">
      <div className="ui2-help-walkthrough-video">
        <HelpVideo src={assetUrl(`help/${topic.id}/${video.file}`)} alt={video.alt} />
        <Button
          kind="momentary" form="text" emphasis="primary" icon="folder" testId="help-open-example"
          label={shellText('HelpCenterModal.openThisExample')} onPress={() => void openExample(project)}
        />
      </div>
      {steps && <ol data-testid="help-walkthrough-steps">{steps.map(step => <li key={step}>{step}</li>)}</ol>}
    </div>
  )
}

function SectionBlock({ section, topic }: { section: HelpSection; topic: HelpTopic }) {
  switch (section.kind) {
    case 'paragraph': return <p>{section.text}</p>
    case 'steps': return <ol>{section.steps.map(step => <li key={step}>{step}</li>)}</ol>
    case 'tip': return <p className="ui2-help-tip">{shellText('HelpCenterModal.tip', { text: section.text })}</p>
    case 'warning': return <p className="ui2-help-warning">{section.text}</p>
    case 'image': {
      const image = topic.images.find(i => i.slot === section.slot)
      if (!image || image.status !== 'done') return null
      return <HelpFigure src={assetUrl(`help/${topic.id}/${image.file}`)} alt={image.alt} />
    }
    case 'heading':
      return <h4 className="ui2-help-heading" data-help-anchor={section.anchor} data-testid={`help-anchor-${section.anchor}`}>{section.text}</h4>
    case 'table':
      return (
        <div className="ui2-help-table-wrap">
          <table className="ui2-help-table">
            <thead><tr>{section.columns.map(c => <th key={c}>{c}</th>)}</tr></thead>
            <tbody>
              {section.rows.map((row, i) => (
                <tr key={row.anchor ?? i} data-help-anchor={row.anchor} data-testid={row.anchor ? `help-anchor-${row.anchor}` : undefined}>
                  {row.cells.map((cell, j) => (j === 0 ? <th key={j} scope="row">{cell}</th> : <td key={j}>{cell}</td>))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
  }
}

/** Every section in order; a video takes the steps section after it beside it. */
function TopicBody({ topic }: { topic: HelpTopic }) {
  const parts: ReactNode[] = []
  const sections = topic.sections
  for (let i = 0; i < sections.length; i++) {
    const video = videoOf(sections[i], topic)
    if (video) {
      const next = sections[i + 1]
      const steps = next?.kind === 'steps' ? next.steps : null
      parts.push(<Walkthrough key={i} topic={topic} video={video} steps={steps} />)
      if (steps) i++
      continue
    }
    parts.push(<SectionBlock key={i} section={sections[i]} topic={topic} />)
  }
  return <>{parts}{topic.id === 'keyboard-shortcuts' && <HelpShortcutMap />}<EngraveVcarveGuide operation={topic.id} /></>
}

/** The page: the topic's title and summary, then its body; a hotlink's anchor is scrolled to and
 *  marked once the body is on screen. */
export function HelpTopicPage({ selected, body }: { selected: HelpIndexEntry | null; body: HelpTopic | null }) {
  useText('app-shell-settings-menus')
  const requested = useHelpOpen(s => s.requested)
  const article = useRef<HTMLElement | null>(null)
  useEffect(() => {
    const root = article.current
    if (!root || !body || !requested || body.id !== requested.topicId) return
    root.querySelectorAll('.ui2-help-anchor').forEach(el => el.classList.remove('ui2-help-anchor'))
    if (!requested.anchor) { root.scrollTop = 0; return }
    const target = root.querySelector<HTMLElement>(`[data-help-anchor="${requested.anchor}"]`)
    if (!target) return
    target.classList.add('ui2-help-anchor')
    if (typeof target.scrollIntoView === 'function') target.scrollIntoView({ block: 'start' })
  }, [requested, body])
  return (
    <article className="ui2-help-topic" data-testid="help-topic-content" ref={article}>
      {selected === null ? (
        <>
          <h3>{shellText('HelpCenterModal.noTopicSelected')}</h3>
          <p className="ui2-help-summary">{shellText('HelpCenterModal.tryABroaderSearch')}</p>
        </>
      ) : (
        <>
          <h3>{selected.title}</h3>
          <p className="ui2-help-summary">{selected.summary}</p>
          {body !== null && <TopicBody topic={body} />}
        </>
      )}
      <p className="ui2-help-note">{shellText('HelpCenterModal.quickGuidanceForCurrentProductWorkflowsNotAnExhaustive')}</p>
    </article>
  )
}

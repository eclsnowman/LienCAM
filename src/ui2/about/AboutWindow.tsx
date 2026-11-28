// WO-3389 (design W3-2): the New UI's About window, a kit Window with three pages (About, Credits,
// Licence texts) in its page list. The words, links, credits and licence files are the classic
// About's (WO-2361); the legal lines and links come from the one place the classic window keeps them.
// It sits over Help, so closing it leaves Help and its topic as they were.
import { useEffect, useState } from 'react'
import { Button, WarnSign, Window } from '../../components/kit'
import { useText } from '../../i18n'
import creditsData from '../../about/credits.json'
import wordmark from '../../../brand/liencam-wordmark.svg'
import { ABOUT_COPYRIGHT_LINE, ABOUT_LICENCE_LINE, LICENCE_FILES, PROJECT_LINKS } from '../../components/modals/AboutModal'
import { assetUrl } from '../../lib/assetUrl'
import { APP_VERSION, BUILD_DATE, GIT_COMMIT_LABEL } from '../../version'
import './about.css'

type Page = 'about' | 'credits' | 'licences'
type LicenceText = { readonly file: string; readonly text?: string; readonly error?: string }
type Credits = Pick<typeof creditsData, 'categories' | 'entries'>

/** A project link: the desktop app opens it in the system browser, the web app in a new tab. */
function ProjectLink({ label, url, onFailed }: { label: string; url: string; onFailed(): void }) {
  return (
    <a
      className="ui2-about-link" href={url} target="_blank" rel="noopener noreferrer"
      onClick={event => {
        const host = (globalThis as typeof globalThis & { liencamHost?: { openProjectLink?: (url: string) => Promise<void> } }).liencamHost
        if (!host?.openProjectLink) return
        event.preventDefault()
        void host.openProjectLink(url).catch(onFailed)
      }}
    >{label}</a>
  )
}

function useLicenceTexts(on: boolean, attempt: number): LicenceText[] | null {
  const [texts, setTexts] = useState<LicenceText[] | null>(null)
  useEffect(() => {
    if (!on) return
    let live = true
    setTexts(null)
    void Promise.all(LICENCE_FILES.map(async (file): Promise<LicenceText> => {
      try {
        const response = await fetch(assetUrl(file))
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        return { file, text: await response.text() }
      } catch (error) {
        return { file, error: error instanceof Error ? error.message : String(error) }
      }
    })).then(all => { if (live) setTexts(all) })
    return () => { live = false }
  }, [on, attempt])
  return texts
}

export function AboutWindow({ open, onClose, credits = creditsData }: { open: boolean; onClose(): void; credits?: Credits }) {
  const t = useText('ui2-about-help.wo3389')
  const [page, setPage] = useState<Page>('about')
  const [linkFailed, setLinkFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const licences = useLicenceTexts(open && page === 'licences', attempt)
  useEffect(() => { if (open) { setPage('about'); setLinkFailed(false) } }, [open])
  return (
    <Window
      open={open}
      testId="about-modal"
      title={t('aboutTitle')}
      icon="info"
      closeLabel={t('close')}
      onClose={onClose}
      panels
      nav={[
        { id: 'about', label: t('pageAbout'), icon: 'info', testId: 'about-page-about' },
        { id: 'credits', label: t('pageCredits'), icon: 'library', testId: 'about-page-credits' },
        { id: 'licences', label: t('pageLicences'), icon: 'reference', testId: 'about-page-licences' },
      ]}
      activeNav={page}
      onNav={id => setPage(id as Page)}
      footer={{ primary: { label: t('close'), onPress: onClose } }}
    >
      <div className="ui2-about-page" data-testid={`about-${page}`}>
        {page === 'about' && (
          <div className="ui2-about-summary">
            <img className="ui2-about-wordmark" src={wordmark} alt="LienCAM" />
            <p className="ui2-about-version">{t('version', { version: APP_VERSION })}</p>
            <p className="ui2-about-links">
              <ProjectLink label={t('githubProject')} url={PROJECT_LINKS.project} onFailed={() => setLinkFailed(true)} />
              <ProjectLink label={t('releases')} url={PROJECT_LINKS.releases} onFailed={() => setLinkFailed(true)} />
              {/* P11-14 (owner 11-25): a link that would not open is a sign beside the links */}
              {linkFailed && <WarnSign tone="error" testId="ui2-about-link-failed" text={t('linkFailed')} />}
            </p>
            <dl className="ui2-about-build">
              <dt>{t('buildCommit')}</dt><dd>{GIT_COMMIT_LABEL}</dd>
              <dt>{t('buildDate')}</dt><dd>{BUILD_DATE}</dd>
            </dl>
            <p>{ABOUT_LICENCE_LINE}</p>
            <p>{ABOUT_COPYRIGHT_LINE}</p>
            <p className="ui2-about-muted">{t('seeCredits')}</p>
          </div>
        )}
        {page === 'credits' && credits.categories.map(category => (
          <section className="ui2-about-credits" key={category.id} aria-labelledby={`about2-category-${category.id}`}>
            <h3 id={`about2-category-${category.id}`}>{category.title}</h3>
            <p className="ui2-about-muted">{category.intro}</p>
            <ul>
              {credits.entries.filter(entry => entry.category === category.id).map(entry => (
                <li key={entry.id} data-testid="about-credit-row" data-credit-id={entry.id}>
                  <h4>{entry.link ? <a className="ui2-about-link" href={entry.link} target="_blank" rel="noopener noreferrer">{entry.name}</a> : entry.name}</h4>
                  <p>{entry.thanks}</p>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {page === 'licences' && (
          <div className="ui2-about-licences" aria-live="polite">
            {licences === null && <p className="ui2-about-muted">{t('loadingLicences')}</p>}
            {licences?.map(licence => (
              <section key={licence.file}>
                <h3>{licence.file}</h3>
                {licence.error
                  ? <p className="ui2-about-error" role="alert">{t('licenceFailed', { file: licence.file, error: licence.error })}</p>
                  : <pre>{licence.text}</pre>}
              </section>
            ))}
            {licences?.some(licence => licence.error) && (
              <Button kind="momentary" form="text" emphasis="secondary" label={t('retryLicences')} onPress={() => setAttempt(n => n + 1)} />
            )}
          </div>
        )}
      </div>
    </Window>
  )
}

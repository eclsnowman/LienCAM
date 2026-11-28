// WO-3375: the one progress card. Every long job (a STEP import, toolpath generation, a mesh edit,
// any route that starts one in src/lib/jobs/longJobs.ts) shows here once it has run about a second:
// what is running, what it is doing now, a bar when the share done is known, the time so far and
// Cancel when the job can be stopped. Cancel leaves the project as it was before the job started.
// It sits at the top of the work area, over every workspace, so it is the same card wherever the job
// started; a short job never shows.
import { useEffect, useState, useSyncExternalStore } from 'react'
import { useText } from '../../i18n'
import { Button } from '../../components/kit'
import { cancelLongJob, cancelLongJobOnEscape, longJobs, subscribeLongJobs, visibleLongJobs, type LongJob } from '../../lib/jobs/longJobs'
import { formatPlayTime } from '../toolpath/play'
import { installStoreJobs } from './storeJobs'
import './jobs.css'

/** A clock that ticks while `on` (the card's time so far, and the one-second threshold). */
function useClock(on: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!on) return
    const timer = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(timer)
  }, [on])
  return now
}

function JobRow({ job, now }: { job: LongJob; now: number }) {
  const t = useText('ui2-jobs.wo3375')
  const pct = job.progress === undefined ? undefined : Math.round(job.progress * 100)
  return (
    <div className="ui2-job" data-testid="ui2-job" data-job={job.id} data-cancelling={job.cancelling || undefined}>
      <div className="ui2-job-head">
        <span className="ui2-job-label" data-testid="ui2-job-label">{job.label}</span>
        {pct !== undefined && <span className="ui2-job-pct" data-testid="ui2-job-pct">{`${pct}%`}</span>}
        <span className="ui2-job-time" data-testid="ui2-job-elapsed">{formatPlayTime(Math.max(0, now - job.startedAt))}</span>
        {job.cancellable && (
          job.cancelling
            ? <span className="ui2-job-stopping" data-testid="ui2-job-stopping" role="status">{t('stopping')}</span>
            : <Button kind="momentary" emphasis="secondary" label={t('cancel')} hint={t('cancelTip')} testId="ui2-job-cancel"
                onPress={() => { void cancelLongJob(job.id) }} />
        )}
      </div>
      <span className="ui2-job-bar" role="progressbar" aria-label={job.label} aria-valuemin={0} aria-valuemax={100}
        aria-valuenow={pct} data-known={pct !== undefined} data-testid="ui2-job-bar">
        <span ref={el => { el?.style.setProperty('--job-fill', `${pct ?? 0}%`) }} />
      </span>
      {job.detail && <span className="ui2-job-detail" data-testid="ui2-job-detail">{job.detail}</span>}
    </div>
  )
}

export function JobCard() {
  const t = useText('ui2-jobs.wo3375')
  useEffect(() => { installStoreJobs() }, [])
  const jobs = useSyncExternalStore(subscribeLongJobs, longJobs, longJobs)
  const now = useClock(jobs.length > 0)
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || !cancelLongJobOnEscape(now)) return
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [now])
  const shown = visibleLongJobs(now, jobs)
  if (shown.length === 0) return null
  return (
    <section className="ui2-jobcard" data-testid="ui2-job-card" role="status" aria-live="polite" aria-label={t('card')}>
      {shown.map(job => <JobRow key={job.id} job={job} now={now} />)}
    </section>
  )
}

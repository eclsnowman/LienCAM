import { Select } from '../../components/kit'
import { simActions, useSimSnapshot } from '../../components/simulation/simController'
import { useText } from '../../i18n'

/** The playback strip owns the speed choices. */
export function PlaybackSpeed({ testId }: { testId: string }) {
  const t = useText('ui2-simulate-view.wo3297')
  const sim = useSimSnapshot()
  return <Select testId={testId} ariaLabel={t('speed')} value={String(sim.speedIdx)}
    onChange={v => simActions()?.setSpeedIdx(Number(v))}
    options={sim.speeds.map((speed, i) => ({ value: String(i), label: t('speedValue', { value: speed }) }))} />
}

/** Command search focuses speed in its single home (Owner 2026-11-10). */
export function focusPlaybackSpeed(): void {
  document.querySelector<HTMLSelectElement>('[data-testid="sim-strip-speed"] select')?.focus()
}

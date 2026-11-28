// P10-8: a closed folder (or setup) in the tree shows the worst problem among the rows inside it:
// an icon (red error, orange warning) with its words on hover. Icon only, no captions.
import { Icon } from '../../components/kit/actions/icon'
import { useText } from '../../i18n'
import './chips.css'

export type RolledTone = 'warn' | 'err'

/** The worst of the tones: an error beats a warning; 'ok' and no tone count for nothing. */
export function worstTone(tones: Iterable<string | undefined>): RolledTone | undefined {
  let worst: RolledTone | undefined
  for (const tone of tones) {
    if (tone === 'err') return 'err'
    if (tone === 'warn') worst = 'warn'
  }
  return worst
}

export function RolledMark({ tone, testId }: { tone: RolledTone | undefined; testId: string }) {
  const t = useText('ui2-setup.wo3294')
  if (tone === undefined) return null
  const words = t(tone === 'err' ? 'rolledErr' : 'rolledWarn')
  return <span className="ui2-browser-rolled" data-tone={tone} data-testid={testId} data-tooltip={words} aria-label={words}><Icon id="warn" /></span>
}

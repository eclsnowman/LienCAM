// WO-3297: the frame of the Simulation card, spec 6.3: the status pill beside the title and the
// footer (Reset, and the one primary action, Setup sheet).
import { useText } from '../../i18n'
import { useCamStore } from '../../store'
import { simActions, useSimSnapshot } from '../../components/simulation/simController'
import type { PropertiesCardChrome } from '../registry'
import { openSetupSheet } from './useSimulate'

export function useSimulationChrome(): PropertiesCardChrome {
  const t = useText('ui2-simulate-view.wo3297')
  const sim = useSimSnapshot()
  useCamStore(s => s.workspace)
  const atEnd = sim.totalMs > 0 && sim.positionMs >= sim.totalMs
  // M3 B12 (audit O1): To end moves the playhead at once, but the stock is cut in the background;
  // until it catches up the pill shows the same progress as the strip, never "finished" early
  const status = sim.idle
    ? { tone: 'neutral' as const, label: t('statusIdle') }
    : sim.playing
      ? { tone: 'accent' as const, label: t('statusRunning') }
      : sim.carvePct !== null
        ? { tone: 'accent' as const, label: t('carving', { pct: sim.carvePct }) }
        : atEnd
        ? { tone: 'ok' as const, label: t('statusDone') }
        : { tone: 'neutral' as const, label: t('statusPaused') }
  return {
    status,
    footer: {
      ghost: { label: t('footReset'), onPress: () => simActions()?.rewind() },
      primary: { label: t('footSetupSheet'), onPress: openSetupSheet },
    },
  }
}

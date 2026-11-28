// W3-4 (WO-3391) + the 11-04 sync of main: Settings > Machine and control > Gamepad, built from the kit.
// Main's WO-3260 moved the mapping (the pad, Step and Continuous sets, the deadman, the dead zone,
// inverts and speeds) into one "Set up gamepad" window that the JOG bar's gear opens too, and left
// Settings one button and one status line (the owner, 2026-11-01: "in settings there would be a
// simple button to define the gamepad"). This page is that row in kit form and opens the same
// window, so a capture stores the same mapping from either place. The on/off is the gamepad toggle
// in the JOG bar, so Settings carries no Enable. Nothing here moves the machine.
import { useState } from 'react'
import { Button, PropRow } from '../../components/kit'
import { GamepadSetupWindow } from '../../components/machine/GamepadSetupWindow'
import { useText } from '../../i18n'
import {
  GAMEPAD_JOG_DIRECTIONS, gamepadSetMappings, readGamepadJogPrefs, type GamepadSnapshotProvider,
} from '../../lib/machine/gamepadJogInput'
import { useUiPrefs } from '../../store/uiPrefs'

export function GamepadJogSection({ provider, pollMs }: { provider?: GamepadSnapshotProvider; pollMs?: number } = {}) {
  const t = useText('gamepad-jog-hold.wo3260')
  const read = readGamepadJogPrefs(useUiPrefs(s => s.gamepadJog))
  const [open, setOpen] = useState(false)
  const summary = read.status === 'unmapped'
    ? t('summaryNone')
    : read.status === 'unreadable'
      ? t('summaryUnreadable')
      : t('summaryMapped', {
        step: GAMEPAD_JOG_DIRECTIONS.filter(d => read.prefs.mappings[d] !== null).length,
        continuous: GAMEPAD_JOG_DIRECTIONS.filter(d => gamepadSetMappings(read.prefs, 'continuous')[d] !== null).length,
      })
  return (
    <PropRow label={t('settingsSection')} testId="settings-gamepad-jog">
      <div className="ui2-settings-inline">
        <Button kind="momentary" emphasis="secondary" icon="gamepad" testId="settings-gamepad-setup" label={t('setupOpen')} onPress={() => setOpen(true)} />
        <span className={read.status === 'unreadable' ? 'ui2-settings-hint ui2-settings-warn' : 'ui2-settings-hint'}
          data-testid="settings-gamepad-summary" role={read.status === 'unreadable' ? 'alert' : undefined}>{summary}</span>
      </div>
      {open && <GamepadSetupWindow onClose={() => setOpen(false)} provider={provider} pollMs={pollMs} />}
    </PropRow>
  )
}

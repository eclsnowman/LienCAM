// WO-3303: the machine pill of the app bar. It names the machine and its state (offline, not homed,
// ready, running, held) from the same derivation as today's status chip, and opens the Machine
// window. A project that opens without a known machine asks through a card dropped from the pill.
import { memo, useRef, useState } from 'react'
import { useText } from '../../i18n'
import { Button, Card, Pill, Tooltip, useStayInWindow, type Tone } from '../../components/kit'
import { useCamStore } from '../../store'
import { choosableMachines } from '../../lib/machine/machineChoice'
import { useMachineChipView } from '../../components/toolbar/MachineStatusChip'
import { openMachineWindow, useMachineWindowState } from './windowState'
import './machine.css'

const TONE: Record<string, Tone> = {
  offline: 'neutral', 'not-homed': 'warn', ready: 'ok', running: 'accent', held: 'warn', alarm: 'err', stopped: 'err',
}

export function MachinePill() {
  const t = useText('ui2-machine.wo3303')
  const name = useCamStore(s => s.project.machine.name)
  const { chip, label } = useMachineChipView()
  return (
    <span className="ui2-machine-pill" data-testid="machine-pill" data-state={chip.state}>
      {/* the full name stays in the tooltip when a tight app bar cuts it short */}
      <Tooltip text={name}>
        <Button kind="momentary" emphasis="ghost" testId="machine-pill-open" label={name} onPress={openMachineWindow} />
      </Tooltip>
      <span role="status" aria-live="polite" aria-label={t('pillState', { name, state: label })} data-testid="machine-pill-state-wrap">
        <Pill testId="machine-pill-state" tone={TONE[chip.state] ?? 'neutral'} label={label} />
      </span>
      <MachineChoiceCard />
    </span>
  )
}

/** The forced choice of a machine for the project (today's Machine choice prompt), as a card dropped
 *  from the pill. It closes only by choosing, as the prompt does. 11-18: never on Control, where it
 *  dropped over the jog pad; there the console line names the way in (machineSession.ts). */
export const MachineChoiceCard = memo(function MachineChoiceCard() {
  const t = useText('ui2-machine.wo3303')
  const required = useCamStore(s => s.machineChoiceRequired)
  const editing = useCamStore(s => s.activeModal === 'machine-config')
  const { open: windowOpen } = useMachineWindowState()
  const onControl = useCamStore(s => s.workspace === 'control')
  const setRequired = useCamStore(s => s.setMachineChoiceRequired)
  const library = useCamStore(s => s.machineLibrary)
  const defaultId = useCamStore(s => s.appSettings.defaultMachineId)
  const setProjectMachine = useCamStore(s => s.setProjectMachine)
  const [picked, setPicked] = useState<string | null>(null)
  const choices = choosableMachines(library).sort((a, b) => Number(b.id === defaultId) - Number(a.id === defaultId))
  const shown = required && !editing && !windowOpen && !onControl
  // 11-19: never past a window edge, at any size (owner: "hanging off the right side")
  const box = useRef<HTMLDivElement | null>(null)
  useStayInWindow(box, shown)
  // the operator's default leads and is chosen until they pick another
  if (!shown) return null
  const chosen = choices.find(m => m.id === picked) ?? choices.find(m => m.id === defaultId) ?? choices[0] ?? null
  return (
    <div ref={box} className="ui2-machine-choice" data-testid="machine-choice-card" role="dialog" aria-label={t('choiceTitle')}>
      <Card
        title={t('choiceTitle')}
        footer={{
          ghost: { label: t('choiceOpenLibrary'), onPress: openMachineWindow },
          primary: { label: t('choiceUse'), onPress: () => { if (chosen) { setProjectMachine({ ...chosen }); setRequired(false) } } },
        }}
      >
        {choices.length === 0 && <p className="ui2-machine-note" data-testid="machine-choice-empty" data-tooltip={t('choiceEmpty')}>{t('choiceEmptyShort')}</p>}
        {/* why the card asks is the choices' tooltip, not a sentence under the title (owner 11-18) */}
        <div className="ui2-machine-choices" role="group" aria-label={t('choiceTitle')} data-tooltip={t('choiceNote')}>
          {choices.map(m => (
            <Button
              key={m.id}
              kind="choice"
              testId={`machine-choice-${m.id}`}
              label={m.id === defaultId ? t('choiceDefault', { name: m.name }) : m.name}
              selected={m.id === chosen?.id}
              onSelect={() => setPicked(m.id)}
            />
          ))}
        </div>
      </Card>
    </div>
  )
})

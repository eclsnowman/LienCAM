// WO-3353: the "No safe Z" warning the Machine and Post cards carry. "Set it" opens the safe Z
// field pre-filled with the recommendation for this machine's shape and one line saying why; the
// operator saves it as shown, edits it first, or cancels. A machine with a usable safe Z shows
// nothing.
import { useState } from 'react'
import { Button, NumberField } from '../../components/kit'
import { useText } from '../../i18n'
import { units } from '../../lib/units'
import type { MachineConfig } from '../../types'
import './machine.css'
import { hasUsableSafeZ, recommendSafeZ, saveMachineSafeZ } from './safeZ'

export interface SafeZNoticeProps {
  readonly machine: MachineConfig
  /** Where the card sits, for test ids ("machine" or "post"). */
  readonly where: 'machine' | 'post'
  /** Called after the value is saved (the Machine window also folds it into an open draft). */
  readonly onSaved?: (z: number) => void
}

export function SafeZNotice({ machine, where, onSaved }: SafeZNoticeProps) {
  const t = useText('ui2-safe-z.wo3353')
  const [editing, setEditing] = useState(false)
  const recommended = recommendSafeZ(machine)
  const [value, setValue] = useState<number | null>(null)
  if (hasUsableSafeZ(machine)) return null
  const id = (part: string) => `safe-z-${where}-${part}`
  const below = recommended ? units.formatLength(recommended.below, { precision: 1, trim: true }) : ''
  const why = recommended === null ? t('whyNone') : recommended.shape === 'gantry' ? t('whyGantry', { below }) : t('whyColumn', { below })
  const usable = value !== null && Math.abs(value) >= 0.0005
  return (
    <div className="ui2-safe-z" role="status" data-testid={id('warning')}>
      <p className="ui2-safe-z-text">
        <strong>{t('title')}</strong> {t('body')}
      </p>
      {!editing && (
        <Button
          kind="momentary"
          testId={id('set')}
          label={t('setIt')}
          hint={t('setItTip')}
          onPress={() => { setValue(recommended?.z ?? null); setEditing(true) }}
        />
      )}
      {editing && (
        <div className="ui2-safe-z-edit" data-testid={id('editor')}>
          <label className="ui2-safe-z-field">
            <span>{t('field')}</span>
            <NumberField
              testId={id('field')}
              ariaLabel={t('field')}
              quantity="length"
              precision={1}
              optional
              value={value}
              onChange={setValue}
            />
          </label>
          <p className="ui2-safe-z-why" data-testid={id('why')}>{why}</p>
          <span className="ui2-safe-z-actions">
            <Button
              kind="momentary"
              emphasis="primary"
              testId={id('save')}
              label={t('save')}
              hint={t('saveTip')}
              availability={usable ? undefined : { ready: false, reason: 'ui2-safe-z.wo3353:needValue' }}
              onPress={() => {
                if (!usable || value === null) return
                saveMachineSafeZ(machine.id, value)
                onSaved?.(value)
                setEditing(false)
              }}
            />
            <Button kind="momentary" testId={id('cancel')} label={t('cancel')} hint={t('cancelTip')} onPress={() => setEditing(false)} />
          </span>
        </div>
      )}
    </div>
  )
}

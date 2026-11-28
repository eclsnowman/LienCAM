// W5 (workflow plan decision 4): the Control header names the bed and setup of the loaded
// program, "Bed 1 · Setup A" (loadedSetup.ts reads them). Nothing shows for a plain G-code file.
import { Glyph } from '../../components/kit/actions/Glyph'
import { useText } from '../../i18n'
import { useCamStore } from '../../store'
import { useMachineControl } from '../../store/machineControlStore'
import { loadedSetupLabel, loadedSetupsOf } from './loadedSetup'

/** The header label; nothing while no program from a setup is loaded. */
export function LoadedSetupLabel() {
  const t = useText('ui2-control.wo3298')
  const context = useMachineControl(s => s.programContext)
  const staged = useMachineControl(s => s.stagedProgram)
  const project = useCamStore(s => s.project)
  const label = loadedSetupLabel(project, loadedSetupsOf(context, staged), (key, values) => t(key, values))
  if (label === null) return null
  return (
    <span className="ui2-control-loaded-setup" data-testid="control-loaded-setup" data-tooltip={t('loadedSetupTip')}>
      <Glyph id="file-code" size={13} aria-hidden="true" />
      <span className="ui2-control-loaded-setup-text">{label}</span>
    </span>
  )
}

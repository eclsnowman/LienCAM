import { Button } from '../../../components/kit'

/** Explanations stay available on hover and in Help without occupying a settings row. */
export function ControllerHelp({ text }: { text: string }) {
  return <Button kind="momentary" form="icon" icon="help" label={text} hint={text} onPress={() => { void import('../../../help/helpOpen').then(m => m.openHelpTopic('machine-definition-catalog')) }} />
}

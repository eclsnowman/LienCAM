import { Button } from '../../components/kit'
import { useText } from '../../i18n'
import { useControlView } from '../../store/slices/control'

/** UI-DESIGN-RULES 6.1 (owner 11-18): a panel heading that opens its fuller place (a tab, the tool
 *  table, the macro editor). It looks like a button and carries the sliders icon (owner 17:53Z:
 *  sliders over the gear) inside the same button, after the words: one target that names the
 *  panel, opens its place and says "settings".
 *  The one heading-button of the New UI; every panel heading that opens a place uses it. */
export function HeadingButton({ label, hint, onPress, testId }: {
  label: string
  /** Where it goes, as the tooltip says it ("Open the Offsets tab"). */
  hint: string
  onPress: () => void
  testId?: string
}) {
  return (
    <span className="panel-title ui2-heading-button ui2-control-tab-heading">
      <Button kind="momentary" form="text" label={label} hint={hint} icon="sliders" onPress={onPress} testId={testId} />
    </span>
  )
}

/** Main card titles use the same view action as the top tabs, without changing sub-tabs. */
export function TabHeading({ tab, children, onPress, testId }: {
  tab: 'machine' | 'offsets' | 'tools'
  children: string
  /** Opens a particular place inside the tab (Machine: controller setup); default the tab itself. */
  onPress?: () => void
  testId?: string
}) {
  const t = useText('ui2-control-arrange.wo3308')
  const setView = useControlView(s => s.setView)
  return <HeadingButton label={children} hint={t(`openTab.${tab}`)} onPress={onPress ?? (() => setView(tab))}
    testId={testId ?? `control-heading-${tab}`} />
}

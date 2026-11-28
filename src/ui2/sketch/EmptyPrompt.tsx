// M3-B6: Design with nothing open. Design redo step 3: the in-view prompt (New part, Import) gave
// way to the Design home (src/ui2/model/DesignHome.tsx); the Properties card's hint stays.
import { useText } from '../../i18n'

/** The Properties card while no part is open: what to do, instead of an empty sketch's tools. */
export function NoSketchProperties() {
  const t = useText('ui2-design.m3b6')
  return <p className="ui2-model-hint" data-testid="design-no-sketch-properties">{t('startOrOpenPart')}</p>
}

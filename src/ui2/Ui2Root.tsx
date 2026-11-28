// WO-3275 (UI M2 Wave 0): the New UI skeleton. It owns the root element every token is scoped to
// ([data-ui2], tokens.ts) and the theme attribute; the shell inside is W1-H's (./shell/).
import { DEFAULT_UI2_THEME, tokenCss, UI2_THEME_ATTRIBUTE, type Ui2ThemeId } from '../theme/tokens'
import { memo, useEffect } from 'react'
import { colourSafeCss } from '../theme/colourSafe'
import { connectAppUnitPrefs } from '../lib/units/format/appPrefs'
import { Ui2Shell } from './shell'
import { useTooltipDelegate } from '../components/kit/surfaces/tooltip'
import { TextEditMenuHost } from '../components/kit/surfaces/TextEditMenu'
import { installProjectWindow } from './shell/projectWindow'
import { installProjectTitle } from './shell/projectTitle'

// Tooltip hover state belongs to the root overlay, not the workspace tree.
const Shell = memo(Ui2Shell)
const TOKEN_CSS = tokenCss()
// WO-3374: the colour-blind safe palette; every rule is inert until the switch puts its attribute on <html>.
const COLOUR_SAFE_CSS = colourSafeCss()

export function Ui2Root({ theme = DEFAULT_UI2_THEME }: { theme?: Ui2ThemeId }) {
  useEffect(() => { connectAppUnitPrefs() }, [])
  useEffect(installProjectWindow, [])
  useEffect(installProjectTitle, [])
  const attrs = { 'data-ui2': '', [UI2_THEME_ATTRIBUTE]: theme }
  // every control with no visible text shows its name on hover (M3-B4)
  const tips = useTooltipDelegate()
  return (
    <div className="ui2-root" data-testid="ui2-root" {...attrs} {...tips.props}>
      <style>{TOKEN_CSS}</style>
      <style>{COLOUR_SAFE_CSS}</style>
      <Shell />
      {tips.tip}
      {/* P11-10: every text field's one Cut/Copy/Paste/Select all menu */}
      <TextEditMenuHost />
    </div>
  )
}

// WO-3297: the 3D view paints its canvas, grid and part colours from the document's theme
// attributes, not from the shell's own tokens, so the view stayed dark in the Light theme. While
// the New UI is mounted the document wears the attributes of the picked shell theme, and gets its
// own back when the New UI goes away.
import { useEffect } from 'react'
import { applyColourSafe } from '../../theme/colourSafe'
import { readColourSafe } from './prefs'
import { UI_COLOR_MODE_DOM_ATTRIBUTE, UI_THEME_DOM_ATTRIBUTE, applyUiColorMode, applyUiTheme, type UiColorMode, type UiThemeId } from '../../theme/uiTheme'

const DOCUMENT_THEME: Readonly<Record<string, { theme: UiThemeId; mode: UiColorMode }>> = {
  dark: { theme: 'default', mode: 'dark' },
  amber: { theme: 'amber', mode: 'dark' },
  light: { theme: 'default', mode: 'light' },
}

export function useDocumentTheme(shellTheme: string): void {
  // WO-3374: the colour-blind safe palette, as stored, while the New UI is mounted.
  useEffect(() => {
    applyColourSafe(readColourSafe())
    return () => applyColourSafe(false)
  }, [])
  useEffect(() => {
    const root = document.documentElement
    const before = { theme: root.getAttribute(UI_THEME_DOM_ATTRIBUTE), mode: root.getAttribute(UI_COLOR_MODE_DOM_ATTRIBUTE) }
    const wanted = DOCUMENT_THEME[shellTheme] ?? DOCUMENT_THEME.dark
    applyUiTheme(wanted.theme)
    applyUiColorMode(wanted.mode)
    return () => {
      if (before.theme === null) root.removeAttribute(UI_THEME_DOM_ATTRIBUTE); else root.setAttribute(UI_THEME_DOM_ATTRIBUTE, before.theme)
      if (before.mode === null) root.removeAttribute(UI_COLOR_MODE_DOM_ATTRIBUTE); else root.setAttribute(UI_COLOR_MODE_DOM_ATTRIBUTE, before.mode)
    }
  }, [shellTheme])
}

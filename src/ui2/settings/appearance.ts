// WO-3304: the New UI's look (theme and interface scale) as the Settings window sees it. The shell
// owns the preferences (../shell/prefs.ts keeps them under their own keys and reads them at mount);
// this is the one channel the window uses to change them: write the keys, tell the shell.
import { useEffect, useState } from 'react'
import { type Ui2ThemeId } from '../../theme/tokens'
import { readColourSafe, readScaleChoice, readTheme, writeColourSafe, writeScaleChoice, writeTheme, type ScaleChoice } from '../shell/prefs'
import { applyColourSafe } from '../../theme/colourSafe'

export const LOOK_EVENT = 'liencam:ui2-look'

/** colourSafe (WO-3374): the colour-blind safe palette, applied to the whole document at once. */
export interface Look { readonly theme: Ui2ThemeId; readonly scale: ScaleChoice; readonly colourSafe: boolean }

export interface LookChange { readonly theme?: Ui2ThemeId; readonly scale?: ScaleChoice; readonly colourSafe?: boolean }

export function readLook(): Look {
  return { theme: readTheme(), scale: readScaleChoice(), colourSafe: readColourSafe() }
}

/** Store the change and tell every listener (the shell's app bar applies it to the live shell). */
export function changeLook(change: LookChange): void {
  if (change.theme !== undefined) writeTheme(change.theme)
  if (change.scale !== undefined) writeScaleChoice(change.scale)
  if (change.colourSafe !== undefined) { writeColourSafe(change.colourSafe); applyColourSafe(change.colourSafe) }
  window.dispatchEvent(new CustomEvent<LookChange>(LOOK_EVENT, { detail: change }))
}

/** The current look, following changes made anywhere (the Settings window, the app bar). */
export function useLook(): Look {
  const [look, setLook] = useState(readLook)
  useEffect(() => {
    const on = (event: Event) => {
      const change = (event as CustomEvent<LookChange>).detail
      setLook(current => ({ theme: change.theme ?? current.theme, scale: change.scale ?? current.scale, colourSafe: change.colourSafe ?? current.colourSafe }))
    }
    window.addEventListener(LOOK_EVENT, on)
    return () => window.removeEventListener(LOOK_EVENT, on)
  }, [])
  return look
}

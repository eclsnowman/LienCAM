// The LienCAM New UI icon set (WO-3286). One drawing grammar, generated from the icon source in
// src/tests/evidence/WO-3286/icons; every colour is a theme role, so a theme change recolours it.
import { ICON_DATA } from './iconData'
import { ICON_INTENT } from './iconIntent'

export type Ui2IconFamily = 'Setup' | 'Sketch' | 'Model' | 'Toolpath' | 'Simulate' | 'Post' | 'Drawing'
/** WO-3383 (spec 8.0): command solids in every band but Sketch; sketch flats only there. */
export type Ui2IconRegister = 'solid' | 'flat'
export interface Ui2IconIntent {
  /** What the command does, in the operator's words. */
  readonly does: string
  /** What the drawing shows. */
  readonly shows: string
  /** Ids of the icons this one must not be mistaken for. */
  readonly notConfusedWith: readonly string[]
}

export const UI2_ICON_IDS: readonly string[] = Object.keys(ICON_DATA)
export const UI2_ICON_FAMILY: Readonly<Record<string, Ui2IconFamily>> =
  Object.fromEntries(UI2_ICON_IDS.map(id => [id, ICON_DATA[id][0]]))
/** The register each icon is drawn in (spec 8.0), measured from the source when iconData.ts is generated. */
export const UI2_ICON_REGISTER: Readonly<Record<string, Ui2IconRegister>> =
  Object.fromEntries(UI2_ICON_IDS.map(id => [id, ICON_DATA[id][2]]))
export const UI2_ICON_INTENT: Readonly<Record<string, Ui2IconIntent>> = ICON_INTENT

/** The SVG body of an icon on the 48 grid (inside an `<svg viewBox="0 0 48 48">`); '' for an unknown id. */
export function ui2IconSvg(id: string): string {
  return ICON_DATA[id]?.[1] ?? ''
}

// React compares dangerouslySetInnerHTML by object identity, not text: a fresh { __html } each render
// rewrites the svg on every commit. One frozen object per icon id, built once from the icon set.
const NO_MARKUP = Object.freeze({ __html: '' })
const ICON_MARKUP: Readonly<Record<string, { readonly __html: string }>> =
  Object.fromEntries(UI2_ICON_IDS.map(id => [id, Object.freeze({ __html: ICON_DATA[id][1] })]))
/** The same markup as ui2IconSvg, as the one shared object to hand to dangerouslySetInnerHTML. */
export function ui2IconMarkup(id: string): { readonly __html: string } {
  return Object.hasOwn(ICON_MARKUP, id) ? ICON_MARKUP[id] : NO_MARKUP
}

export { Ui2Icon } from './Ui2Icon'

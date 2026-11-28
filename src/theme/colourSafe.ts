// WO-3374: the colour-blind safe palette. One switch (Settings > Appearance) puts the attribute
// below on the document; while it is there the toolpath move colours, the simulation's deviation
// colours and the New UI status colours (ok, warn, err) take the values in this file, in every
// theme. With the switch off nothing here applies and every colour is today's.
//
// The values were chosen and are checked by measurement, not by eye: every pair of meanings in a
// group, seen through a full-strength simulation of protanopia, deuteranopia and tritanopia
// (Machado, Oliveira and Fernandes 2009) and with normal vision, stays at least COLOUR_SAFE_FLOOR
// apart in CIEDE2000. The test src/tests/theme/colourSafe.wo3374.test.ts recomputes every pair.
// Each colour also stays readable on its own background (contrast below).
/** The attribute on <html> that turns the palette on, and its one value. */
export const COLOUR_SAFE_ATTRIBUTE = 'data-palette'
export const COLOUR_SAFE_VALUE = 'colour-safe'

/** The least CIEDE2000 difference any two meanings keep under every simulated deficiency. */
export const COLOUR_SAFE_FLOOR = 10

/** Toolpath move colours, by move role, on the dark and on the light canvas. Helix and ramp share
 *  a colour, as lead-in and lead-out do (the shipped palette merges them too). */
export interface MovePalette {
  readonly cut: string; readonly rapid: string; readonly fast: string; readonly ramp: string; readonly plunge: string
  readonly retract: string; readonly finish: string; readonly stepover: string; readonly wall: string; readonly lead: string
}
export const COLOUR_SAFE_MOVES: { readonly dark: MovePalette; readonly light: MovePalette } = {
  dark: {
    cut: '#21deff', rapid: '#ff0021', fast: '#788787', ramp: '#ffccab', plunge: '#ff21ba',
    retract: '#ccff21', finish: '#ff87ba', stepover: '#87cc54', wall: '#12ab78', lead: '#9987ff',
  },
  light: {
    cut: '#216666', rapid: '#ba1200', fast: '#1266de', ramp: '#cc6600', plunge: '#661266',
    retract: '#546645', finish: '#330021', stepover: '#214533', wall: '#009978', lead: '#3321ba',
  },
}

/** The simulation's deviation colours (one set: they lie on the simulated stock in every theme). */
export const COLOUR_SAFE_DEVIATION = {
  gouge: '#ab3345', residual: '#de7821', match: '#33deab', 'possible-residual': '#ffed21', unknown: '#cccced',
} as const

/** The New UI status colours per shell theme. */
export interface StatusPalette { readonly ok: string; readonly warn: string; readonly err: string }
export const COLOUR_SAFE_STATUS: { readonly dark: StatusPalette; readonly amber: StatusPalette; readonly light: StatusPalette } = {
  dark: { ok: '#78deab', warn: '#ffba21', err: '#ed5454' },
  amber: { ok: '#33ab66', warn: '#ed6612', err: '#ff8787' },
  light: { ok: '#216645', warn: '#875400', err: '#871221' },
}

/** The CSS custom properties each move colour sets: the viewport's role hues (tokens.css) and the
 *  New UI's legend swatches (tokens.ts MOVES). */
const MOVE_HUES: Readonly<Record<keyof MovePalette, readonly string[]>> = {
  cut: ['--hue-cut'], rapid: ['--hue-rapid'], fast: ['--hue-fast-traverse'], ramp: ['--hue-helix', '--hue-ramp'],
  plunge: ['--hue-plunge'], retract: ['--hue-retract'], finish: ['--hue-finish'], stepover: ['--hue-stepover'],
  wall: ['--hue-wall-follow'], lead: ['--hue-lead-in', '--hue-lead-out'],
}

function hueVars(p: MovePalette): string {
  return (Object.keys(MOVE_HUES) as (keyof MovePalette)[]).flatMap(k => MOVE_HUES[k].map(v => `${v}:${p[k]}`)).join(';')
}
function swatchVars(p: MovePalette): string {
  return (Object.keys(p) as (keyof MovePalette)[]).map(k => `--mv-${k}:${p[k]}`).join(';')
}

/** The palette as CSS. Every rule is under the attribute, so with it off nothing here matches. */
export function colourSafeCss(): string {
  const on = `:root[${COLOUR_SAFE_ATTRIBUTE}="${COLOUR_SAFE_VALUE}"]`
  const ui2 = (theme: keyof typeof COLOUR_SAFE_STATUS) => {
    const s = COLOUR_SAFE_STATUS[theme]
    const moves = theme === 'light' ? COLOUR_SAFE_MOVES.light : COLOUR_SAFE_MOVES.dark
    return `${on} [data-ui2][data-ui2-theme=${theme}]{--ok:${s.ok};--warn:${s.warn};--err:${s.err};${swatchVars(moves)}}`
  }
  return [
    `${on}{${hueVars(COLOUR_SAFE_MOVES.dark)}}`,
    `${on}[data-color-mode="light"]{${hueVars(COLOUR_SAFE_MOVES.light)}}`,
    ui2('dark'), ui2('amber'), ui2('light'),
  ].join('\n')
}

/** Turn the palette on or off for the whole document. The rules themselves are rendered by the
 *  New UI root next to the token CSS (Ui2Root.tsx); they only match while this attribute is on. */
export function applyColourSafe(on: boolean): void {
  if (typeof document === 'undefined') return
  if (on) document.documentElement.setAttribute(COLOUR_SAFE_ATTRIBUTE, COLOUR_SAFE_VALUE)
  else document.documentElement.removeAttribute(COLOUR_SAFE_ATTRIBUTE)
}

/** Whether the palette is on now. */
export function colourSafeOn(): boolean {
  return typeof document !== 'undefined' && document.documentElement?.getAttribute(COLOUR_SAFE_ATTRIBUTE) === COLOUR_SAFE_VALUE
}

/** Calls `changed` whenever the palette is switched; returns the unsubscribe. */
export function subscribeColourSafe(changed: () => void): () => void {
  if (typeof MutationObserver === 'undefined' || typeof document === 'undefined') return () => undefined
  const watch = new MutationObserver(changed)
  watch.observe(document.documentElement, { attributes: true, attributeFilter: [COLOUR_SAFE_ATTRIBUTE] })
  return () => watch.disconnect()
}

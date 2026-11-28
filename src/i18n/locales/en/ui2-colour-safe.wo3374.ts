// WO-3374: the colour-blind safe palette switch in Settings > Appearance.
const ui2ColourSafe = {
  section: 'Colour vision',
  colourSafe: 'Colour-blind safe colours',
  colourSafeHint: 'Toolpath, simulation and status colours stay distinct with red-green or blue-yellow colour blindness.',
} as const

export default ui2ColourSafe

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'ui2-colour-safe.wo3374': typeof ui2ColourSafe
  }
}

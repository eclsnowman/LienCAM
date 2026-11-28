// WO-3383 (spec 8.0): one line glyph on its own, for chrome (row actions, card header buttons, view tools):
// monochrome, the current colour, a 1.5 stroke on the 16 grid. The New UI draws these, never a stock icon set.
import { chromeGlyphMarkup } from './chromeGlyphs'

export interface GlyphProps {
  /** px; the glyph is drawn on a 16 grid */
  readonly size?: number
  readonly 'aria-hidden'?: boolean | 'true' | 'false'
}

// One static class and no style pass-through: a wrapper span carries any placement, so the overlay
// census can read every glyph's look from this file alone.
export function Glyph({ id, size = 16, 'aria-hidden': hidden = true }: GlyphProps & { readonly id: string }) {
  return (
    <svg className="kit-glyph" data-glyph-id={id} width={size} height={size} viewBox="0 0 16 16"
      fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"
      aria-hidden={hidden} focusable="false" dangerouslySetInnerHTML={chromeGlyphMarkup(id)} />
  )
}

/** A glyph as a component, for tables that hold components (a panel's card, fold and unfold glyphs). */
export function glyphComponent(id: string) {
  const G = (props: GlyphProps) => <Glyph id={id} {...props} />
  G.displayName = `Glyph(${id})`
  return G
}

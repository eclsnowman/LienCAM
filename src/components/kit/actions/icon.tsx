// WO-3318: keep the reserved slot for every id; draw only the shipped icon family.
// WO-3304: and the monochrome chrome glyphs of the M1 pictures for the ids the family lacks.
import type { IconId } from '../../../commands/types'
import { UI2_ICON_IDS, ui2IconMarkup } from '../../icons/ui2'
import { CHROME_GLYPHS, chromeGlyphMarkup } from './chromeGlyphs'
import './iconSmall.css'

const knownIcons = new Set(UI2_ICON_IDS)

export function Icon({ id }: { id: IconId }) {
  const known = knownIcons.has(id)
  const chrome = !known && Object.hasOwn(CHROME_GLYPHS, id) ? CHROME_GLYPHS[id] : undefined
  return (
    <span className="kit-icon" data-icon={id} data-glyph={known || chrome !== undefined || undefined} aria-hidden="true">
      {known && <svg viewBox="0 0 48 48" width="100%" height="100%" fill="currentColor" aria-hidden="true" focusable="false" dangerouslySetInnerHTML={ui2IconMarkup(id)} />}
      {chrome !== undefined && (
        <svg viewBox="0 0 16 16" width="100%" height="100%" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" dangerouslySetInnerHTML={chromeGlyphMarkup(id)} />
      )}
    </span>
  )
}

/** The interlock glyph of an unavailable control that an interlock holds (spec 7). */
export function LockGlyph({ label }: { label: string }) {
  return (
    <svg className="kit-lock" viewBox="0 0 12 12" role="img" aria-label={label}>
      <rect x="2.5" y="5.5" width="7" height="5" rx="1" fill="currentColor" />
      <path d="M4 5.5V4a2 2 0 0 1 4 0v1.5" fill="none" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  )
}

// @vitest-environment jsdom
//
// Icon audit #2 (11-04): field help had two looks in the New UI. Settings, Form and Setup's WCS row
// draw the kit help glyph (kit FieldHelp); the operation card's fields drew a text "?" in a ring.
// Now every field help is the kit help glyph, and the op card's keeps its rule (not a Tab stop).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { opSchema } from '../../lib/opschema'
import { POCKET_SCHEMA } from '../../lib/opschema/schemas'
import { OpSchemaForm } from '../../components/opschema'
import { FieldHelp } from '../../components/kit'

afterEach(cleanup)

describe('Icon audit #2: one field-help look', () => {
  it('the operation card\'s field help is the kit help glyph, not a text "?"', () => {
    const { container } = render(<OpSchemaForm schema={POCKET_SCHEMA} values={opSchema.defaultsOf(POCKET_SCHEMA)} onChange={vi.fn()} />)
    const helps = [...container.querySelectorAll<HTMLButtonElement>('.opschema-help')]
    expect(helps.length).toBeGreaterThan(0)
    for (const h of helps) {
      const name = h.getAttribute('aria-label') ?? ''
      // before: the button's text was "?"
      expect(h.textContent, name).toBe('')
      expect(h.querySelector('svg.kit-glyph[data-glyph-id="help"]'), name).not.toBeNull()
      expect(h.tabIndex, name).toBe(-1)
    }
  })

  it('the kit field help (Form, Setup WCS, Settings) draws the same glyph', () => {
    const { container } = render(<FieldHelp text="What this is" label="Help: Origin" testId="h" />)
    const button = container.querySelector('[data-testid="h"]')!
    expect(button.textContent).toBe('')
    expect(button.querySelector('svg.kit-glyph[data-glyph-id="help"]')).not.toBeNull()
  })
})

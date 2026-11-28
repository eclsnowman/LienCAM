// P2-28: the status line says the fault in about six words; the whole line is its tooltip only.
import { describe, expect, it } from 'vitest'
import { BRIEF_WORDS, briefStatus } from '../../ui2/home/briefStatus'
import consoleMessages from '../../i18n/locales/en/console-and-operator-messages'

const count = (s: string) => s.split(/\s+/).filter(Boolean).length

describe('P2-28 brief status line', () => {
  it('the owner example reads "Hole F4: face gone, pick again"', () => {
    expect(briefStatus('Hole F4 refused: the picked edge or face is no longer on the model - pick it again')).toBe('Hole F4: face gone, pick again')
  })
  it('short lines stay as they are', () => {
    expect(briefStatus('Toolpath failed')).toBe('Toolpath failed')
    expect(briefStatus('Ready (4 operations)')).toBe('Ready')
    expect(briefStatus('Computing... 2 / 5')).toBe('Computing... 2 / 5')
    expect(briefStatus('Opened Bracket.')).toBe('Opened Bracket')
    expect(briefStatus('Validating 3D model documents...')).toBe('Validating 3D model documents...')
  })
  it('keeps the first sentence and drops internal tags and asides', () => {
    expect(briefStatus('Boolean refused: "Body 1" could not be read as a mesh (bad header). Re-import it.')).toBe('Boolean: "Body 1" can\'t be read…')
    expect(briefStatus('[openStlInModelScreen] refused: no file')).toBe('refused: no file')
  })
  it('no English console line shows more than six words (plus an ellipsis)', () => {
    for (const message of Object.values(consoleMessages as Record<string, string>)) {
      const brief = briefStatus(message.replace(/\{\{\w+\}\}/g, 'X'))
      expect(count(brief), `${message} -> ${brief}`).toBeLessThanOrEqual(BRIEF_WORDS)
    }
  })
})

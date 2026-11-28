// Architect ruling 11-05 (#552): the "polarity held by another box" hover was three catalogue pieces
// joined in code (DefinitionFields text005 + text006 + text007); it is one key with {{value1}} now so
// the kit can show it as the box's reason. The operator reads byte-identical words in every language
// (none of de/es/fr translated the pieces, so each shows the English, as before).
import { describe, expect, it } from 'vitest'
import { i18n, textFor } from '../../i18n'

const OLD = (box: string) => `Negate - this machine states this polarity as ${box}, `
  + 'which is the value the exported profile follows. Edit it in that box; '
  + 'assigning this pin hands the polarity back to this checkbox.'

describe('one key for the polarity-held reason', () => {
  it('resolves to the old three pieces, byte for byte, in en, de, es and fr', async () => {
    const t = textFor('control-screens-not-probing')
    const was = i18n.language
    try {
      for (const lng of ['en', 'de', 'es', 'fr']) {
        await i18n.changeLanguage(lng)
        expect(t('DefinitionFields.polarityHeld', { value1: 'IOsetupsettings.Probepin2negate' }), lng)
          .toBe(OLD('IOsetupsettings.Probepin2negate'))
      }
    } finally { await i18n.changeLanguage(was) }
  })
})

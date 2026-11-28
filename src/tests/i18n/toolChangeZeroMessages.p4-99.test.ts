import { expect, it } from 'vitest'
import { applyLanguage, textFor } from '../../i18n'

it('preserves the tool-change zero messages and exact WCS in every available language', async () => {
  const t = textFor('english-guard-fixes.wo3335')
  try {
    for (const language of ['en', 'de', 'es', 'fr']) {
      await applyLanguage(language)
      expect([
        t('zWrittenAsTyped', { wcs: 'G55' }),
        t('zZeroSetInIncomingWcs', { wcs: 'G55' }),
      ], language).toEqual([
        'G55 Z was written as typed. Set Z zero with the fitted tool to finish the tool change.',
        'Z zero set in G55, the work offset the next section runs in.',
      ])
    }
  } finally {
    await applyLanguage('en')
  }
})

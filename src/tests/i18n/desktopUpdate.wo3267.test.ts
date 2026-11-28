import { describe, expect, it } from 'vitest'

const AREA = 'desktop-update.wo3267'

// WO-3267: the desktop update offer reads its text from the catalogue (WO-3365: the pill and the update window).
describe('WO-3267: desktop update offer text', () => {
  it('keeps the English wording word for word, with interpolated values', async () => {
    const { applyLanguage, textFor } = await import('../../i18n')
    await applyLanguage('en')
    const t = textFor(AREA)
    // WO-3365 repin: the floating offer's keys (offerAvailable*, notNow, download, downloadingPercent,
    // installExplanation, later) left with the floating box; the pill and window keys joined.
    expect([
      t('downloading', { version: '0.2.0' }),
      t('downloaded', { version: '0.2.0' }),
      t('showFileExplanation'),
      t('installAndRestart'), t('showFile'), t('close'), t('downloadAgain'),
      t('downloadFailed', { version: '0.2.0', error: 'offline' }),
      t('downloadedMatched', { version: '0.2.0' }),
      t('installChecking', { version: '0.2.0' }),
      t('installFailed', { version: '0.2.0', error: 'disk full' }),
      t('pillUpdateTo', { version: '0.2.0' }),
      t('pillDownloading', { version: '0.2.0', percent: 42 }),
      t('windowTitle', { version: '0.2.0' }),
      t('youHave', { currentVersion: '0.1.0' }),
      t('downloadingOf', { version: '0.2.0', received: '118', total: '192' }),
      t('speed', { speed: '4.1' }), t('timeLeft', { seconds: 18 }),
      t('skipVersion'), t('remindLater'), t('installWhenDownloaded'),
      t('restartText'),
    ]).toEqual([
      'Downloading LienCAM 0.2.0...',
      'LienCAM 0.2.0 is downloaded and checked.',
      'This copy cannot replace itself; LienCAM shows you the checked file to start instead.',
      'Install and restart', 'Show the file', 'Close', 'Download again',
      'LienCAM could not download 0.2.0 (offline); nothing was installed.',
      'LienCAM 0.2.0 downloaded and matched its published SHA-256 checksum.',
      'Checking LienCAM 0.2.0 again before installing...',
      'LienCAM could not install 0.2.0 (disk full); this copy is unchanged.',
      'Update to 0.2.0',
      'Update to 0.2.0: 42%',
      'LienCAM 0.2.0 is available',
      'you have 0.1.0',
      'Downloading LienCAM 0.2.0: 118 of 192 MB',
      '4.1 MB/s', 'about 18 s left',
      'Skip this version', 'Remind me later', 'Install and restart (when downloaded)',
      'Install and restart closes LienCAM and the machine bridge; a LienCAM window shows the install until the new version opens with your project. Settings, machine and tools are kept. After the restart, toolpaths regenerate (Regen All), and the machine needs Connect, then Home All.',
    ])
  })

  it.each(['de', 'es', 'fr'])('translates every key in %s and keeps placeholders', async language => {
    const { applyLanguage, textFor } = await import('../../i18n')
    const { ENGLISH_CATALOG, loadCatalog } = await import('../../i18n/catalogs')
    const { structuralIssues } = await import('../../../tools/i18n-freshness.mjs')
    const english = ENGLISH_CATALOG[AREA]
    expect(english, `English catalogue for ${AREA}`).toBeDefined()
    const translated = (await loadCatalog(language))[AREA]
    expect(translated, `${language} catalogue for ${AREA}`).toBeDefined()
    expect(Object.keys(translated).sort()).toEqual(Object.keys(english).sort())
    for (const [key, text] of Object.entries(english)) {
      expect(typeof translated[key], key).toBe('string')
      expect(translated[key], key).not.toBe(text)
      expect(structuralIssues(String(text), String(translated[key])), key).toEqual([])
    }
    try {
      await applyLanguage(language)
      const t = textFor(AREA)
      expect(t('downloadFailed', { version: '0.2.0', error: 'Error: <offline> & timeout' }))
        .toBe(String(translated.downloadFailed).replace('{{version}}', '0.2.0').replace('{{error}}', 'Error: <offline> & timeout'))
      expect(t('downloadingOf', { version: '0.2.0', received: '118', total: '192' }))
        .toBe(String(translated.downloadingOf).replace('{{version}}', '0.2.0').replace('{{received}}', '118').replace('{{total}}', '192'))
    } finally {
      await applyLanguage('en')
    }
  })
})

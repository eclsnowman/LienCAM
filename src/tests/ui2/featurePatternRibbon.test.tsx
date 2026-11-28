// @vitest-environment jsdom
//
// Feature pattern (WO-3247) had a command, model.featurePattern, but no ribbon button: only command
// search reached it. It is now a button in Design's Create group, with its icon and its word in
// every language (more than one way in).
import { describe, expect, it, vi } from 'vitest'

vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
const { registration } = await import('../../ui2/model/registration')
const { RIBBON_LOOK } = await import('../../ui2/shell/ribbonLook')
const { resolveMessage } = await import('../../notices')

describe('Feature pattern has a ribbon button', () => {
  it('Create holds a Pattern button that runs model.featurePattern, drawn with the feature-pattern icon', () => {
    const create = (registration.ribbonGroups ?? []).find(g => g.id === 'model-create')
    const button = create?.actions.find(a => a.commandId === 'model.featurePattern')
    // before: no button; command search was the only way in
    expect(button, 'a Create button for model.featurePattern').toBeDefined()
    expect(button!.form).toBeUndefined()
    expect(RIBBON_LOOK.get('model.featurePattern')).toMatchObject({ icon: 'feature-pattern' })
    expect(resolveMessage(button!.labelKey)).toBe('Pattern')
  })

  it('has its word in de, es and fr', async () => {
    for (const lang of ['de', 'es', 'fr']) {
      const words = (await import(`../../i18n/locales/${lang}/ui2-model.wo3310.ts`)).default as Record<string, string>
      expect(words.toolFeaturePattern?.trim().length ?? 0, lang).toBeGreaterThan(0)
    }
  })
})

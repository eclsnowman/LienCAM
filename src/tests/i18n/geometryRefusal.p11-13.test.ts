import { expect, it } from 'vitest'
import { applyLanguage } from '../../i18n'
import { loadCatalog } from '../../i18n/catalogs'
import english from '../../i18n/locales/en/geometry-refusal.p11-2'
import { plainDiagnosticText } from '../../components/model3d/runtime/workbenchDiagnostics'

it('shows all three geometry refusals in de/es/fr and preserves the limit number', async () => {
  const limit = 100000000
  const starts = {
    de: ['Die Extrusion', 'Die Körper', 'Die Bohrung'],
    es: ['La extrusión', 'Los cuerpos', 'El agujero'],
    fr: ["L'extrusion", 'Les corps', 'Le trou'],
  }
  try {
    for (const language of ['de', 'es', 'fr'] as const) {
      const catalog = (await loadCatalog(language))['geometry-refusal.p11-2']
      await applyLanguage(language)
      for (const [index, key] of (Object.keys(english) as (keyof typeof english)[]).entries()) {
        const label = `${language}.${key}`
        const template = catalog?.[key]
        expect.soft(typeof template, label).toBe('string')
        expect.soft(template, label).not.toBe(english[key])
        expect.soft(String(template).match(/{{\w+}}/g) ?? [], label)
          .toEqual(english[key].match(/{{\w+}}/g) ?? [])
        const message = plainDiagnosticText([{
          code: 'KERNEL_OP_FAILED', severity: 'error', params: { refusal: key, limit },
        }])
        expect.soft(message.startsWith(starts[language][index]), label).toBe(true)
        expect.soft(message, label).toBe(String(template).replace('{{limit}}', String(limit)))
        if (key === 'extrudeTooLong') expect.soft(message, label).toContain(`${limit} mm`)
        console.log(JSON.stringify({ language, refusal: key, message }))
      }
    }
  } finally {
    await applyLanguage('en')
  }
})

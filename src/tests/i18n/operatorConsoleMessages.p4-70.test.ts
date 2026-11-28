import { expect, it, vi } from 'vitest'

vi.resetModules()
const { default: messages, operatorText } = await import('../../i18n/locales/en/console-and-operator-messages')
const reason = 'Hold <&> $& {{raw}} to jog'
const cases = [
  {
    key: 'gamepadActionRefused',
    read: () => operatorText('gamepadActionRefused', { reason }),
    english: 'Gamepad: Hold <&> $& {{raw}} to jog',
  },
  {
    key: 'jogAtTravelLimit',
    read: () => operatorText('jogAtTravelLimit', { axis: 'X', limit: '28.7402 in' }),
    english: 'Jog X not sent: no room before the travel limit (28.7402 in).',
  },
  {
    key: 'jogShortenedToTravelLimit',
    read: () => operatorText('jogShortenedToTravelLimit', { axis: 'Y', limit: '730.125 mm' }),
    english: 'Jog shortened to the Y travel limit (730.125 mm).',
  },
  {
    key: 'gotoWorkXYZeroOutsideTravel',
    read: () => operatorText('gotoWorkXYZeroOutsideTravel', { axis: 'X', min: -0.125, max: 738.0625 }),
    english: 'Goto work XY zero: outside the X travel -0.125..738.0625.',
  },
] as const
const startup = cases.map(({ key, read }) => key in messages ? read() : undefined)
await import('../../store') // Installs textFor through the production boot contract.
const { i18n } = await import('../../i18n')

it('preserves the four operator console messages before and after production lookup installation', async () => {
  expect(startup).toEqual(cases.map(({ english }) => english))
  const checkEnglish = () => {
    for (const { key, read, english } of cases) {
      expect(messages, key).toHaveProperty(key)
      expect(read(), key).toBe(english)
    }
  }

  const originalLanguage = i18n.language
  const language = 'p4-70-test'
  try {
    await i18n.changeLanguage('en')
    checkEnglish()
    await i18n.changeLanguage(language) // No translations: all four fall back to English.
    checkEnglish()
    i18n.addResourceBundle(language, 'console-and-operator-messages', {
      gamepadActionRefused: 'Translated refusal: {{reason}}',
    })
    expect(operatorText('gamepadActionRefused', { reason }))
      .toBe('Translated refusal: Hold <&> $& {{raw}} to jog')
  } finally {
    await i18n.changeLanguage(originalLanguage)
    i18n.removeResourceBundle(language, 'console-and-operator-messages')
  }
})

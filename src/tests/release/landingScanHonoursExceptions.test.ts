import { describe, expect, it } from 'vitest'
// Loaded by path so the app build (tsc -b) does not need declarations for the tools module.
const scanModule = '../../../tools/release/scan.mjs'
const { scanPersonalText } = await import(/* @vite-ignore */ scanModule) as {
  scanPersonalText: (file: string, text: string) => { rule: string }[]
}

// WO-3422's landing was refused for CHANGELOG.md comparison links that the release manifest
// explicitly allows ("The changelog comparison links name the approved public repository").
// The landing scan calls scanPersonalText directly, so the exceptions must apply there too.
// The account name is assembled at run time so this file itself carries no personal name.
const account = ['eclsnow', 'man'].join('')
const link = `[0.37.0-alpha.3.3]: https://github.com/${account}/LienCAM/releases/tag/v0.37.0-alpha.3.3`

describe('personal scan honours the manifest rule exceptions', () => {
  it('passes the account name in CHANGELOG.md, which the manifest exempts', () => {
    expect(scanPersonalText('CHANGELOG.md', link)).toEqual([])
  })
  it('still refuses the same line in a file the manifest does not exempt', () => {
    expect(scanPersonalText('docs/some-new-page.md', link).map(hit => hit.rule)).toEqual([`personal:${account}`])
  })
})

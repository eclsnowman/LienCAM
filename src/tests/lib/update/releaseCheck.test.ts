import { describe, expect, it } from 'vitest'
import { compareVersions } from '../../../lib/update/releaseCheck'

// WO-3365 O2 repin: the renderer's own release-list read and its status-line line
// ("LienCAM X is available ... https://") are gone - the title-bar pill is the one
// update surface (updateExperience.wo3365). The semver order both sides share stays.

const current = '0.36.0-alpha.1'

describe('release semver precedence', () => {
  it.each([
    ['0.36.0-alpha.1', '0.36.0-alpha.2'],
    ['0.36.0-alpha.2', '0.36.0-beta.1'],
    ['0.36.0-beta.1', '0.36.0'],
    ['0.36.0', '0.37.0-alpha.1'],
    ['1.0.0-alpha', '1.0.0-alpha.1'],
    ['1.0.0-alpha.2', '1.0.0-alpha.10'],
    ['1.0.0-2', '1.0.0-alpha'],
    ['1.0.0-B', '1.0.0-a'],
    ['1.9.9', '1.10.0'],
    ['1.0.0-alpha.9007199254740992', '1.0.0-alpha.9007199254740993'],
  ])('%s < %s (and reverse)', (a, b) => {
    expect(compareVersions(a, b)).toBeLessThan(0)
    expect(compareVersions(b, a)).toBeGreaterThan(0)
  })
  it('ignores the tag prefix and build metadata', () => {
    expect(compareVersions('v0.36.0-alpha.1+build.2', current)).toBe(0)
    expect(compareVersions('1.0.0+abc', '1.0.0+def')).toBe(0)
  })
  it.each(['1.0', '01.0.0', '1.0.0-alpha.01', '1.0.0-', 'latest', '1.0.0+'])('ignores invalid version %s', tag => {
    expect(compareVersions(tag, current)).toBeNull()
    expect(compareVersions(current, tag)).toBeNull()
  })
})

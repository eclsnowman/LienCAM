import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseLinuxcncGatewayAddress } from '../../lib/machine/linuxcnc/gatewayTransport'

function evidence(mode: string) {
  return JSON.parse(execFileSync(process.execPath, [join(process.cwd(), 'src/tests/fixtures/WO-2356/slice.mjs'), mode], {
    cwd: process.cwd(), encoding: 'utf8', windowsHide: true, maxBuffer: 10 * 1024 * 1024,
  }))
}

const git = (...args: string[]) => execFileSync('git', args, {
  cwd: process.cwd(), encoding: 'utf8', windowsHide: true, maxBuffer: 20 * 1024 * 1024,
})


describe('WO-2356 personal information in library source', () => {
  it('has no personal attribution or LAN example hits, preserving legacy product database IDs', () => {
    // The scanner treats the hyphenated product name as a standalone surname.
    // WO-2402 explicitly exempts these persisted IDs in the real manifest.
    const report = evidence('scan')
    // WO-3208: measure the tracked inventory instead of pinning historical tree
    // growth. The scanner must still visit every library file and find zero hits.
    const files = git('ls-files', '-z', '--', 'src/lib').split('\0').filter(Boolean)
    expect(files.length).toBeGreaterThan(0)
    expect(report.files).toBe(files.length)
    expect(report.hits).toEqual([])
    expect(Object.entries(report.counts).filter(([rule]) => rule !== 'personal:lien').every(([, count]) => count === 0)).toBe(true)
  }, 30_000)

  it('detects a restored owner attribution through the real scanner and manifest', () => {
    expect(evidence('negative').counts['personal:eric']).toBe(1)
  }, 30_000)


  it('keeps gateway address parsing for local, LAN, documentation and IPv6 hosts', () => {
    expect(parseLinuxcncGatewayAddress('')).toEqual({ host: '127.0.0.1' })
    expect(parseLinuxcncGatewayAddress('192.168.1.20:8327')).toEqual({ host: '192.168.1.20', port: 8327 })
    expect(parseLinuxcncGatewayAddress('192.0.2.20:8327')).toEqual({ host: '192.0.2.20', port: 8327 })
    expect(parseLinuxcncGatewayAddress('::1')).toEqual({ host: '::1' })
    expect(() => parseLinuxcncGatewayAddress('bad host')).toThrow('is not a network address')
  })
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { applyHostPins, hostArch } from './receipts.mjs'

test('--write-host-pins writes only this host row, from the post-all result', () => {
  const pins = { source: 's', hosts: { x64: { files: [{ filename: 'a.nc', sha256: '1' }, { filename: 'b.nc', sha256: '2' }], differences: [] },
    arm64: { files: [{ filename: 'a.nc', sha256: 'arm' }], differences: [] } } }
  const result = { files: [{ filename: 'a.nc', sha256: '3' }], differences: ['b.nc'] }
  const full = applyHostPins(pins, result, { arch: 'x64' })
  assert.deepEqual(full.hosts.x64, { files: [{ filename: 'a.nc', sha256: '3' }], differences: ['b.nc'] })
  assert.deepEqual(full.hosts.arm64, pins.hosts.arm64)
  // An --only run replaces its own files and keeps the rest of the row.
  const only = applyHostPins(pins, result, { arch: 'x64', full: false })
  assert.deepEqual(only.hosts.x64.files.map(f => f.sha256), ['3', '2'])
  assert.deepEqual(only.hosts.x64.differences, [])
  assert.equal(applyHostPins(pins, result, { arch: 'arm64' }).hosts.arm64.files[0].sha256, '3')
  assert.equal(hostArch('arm64'), 'arm64')
  assert.equal(hostArch('x64'), 'x64')
})

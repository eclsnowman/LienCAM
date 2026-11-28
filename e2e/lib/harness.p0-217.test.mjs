import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { _electron } from 'playwright'
import { Journey } from './harness.mjs'

test('Journey.launch prepares every hidden window to paint without focus, including retries', async t => {
  const outDir = mkdtempSync(path.join(tmpdir(), 'liencam-p0-217-'))
  const originalLaunch = _electron.launch
  const journey = new Journey({ appPath: 'unused', outDir, shots: false })
  t.after(async () => {
    try { await journey.close() } finally {
      _electron.launch = originalLaunch
      rmSync(outDir, { recursive: true, force: true })
    }
  })
  const launches = []
  _electron.launch = async options => {
    // Each process gets a fresh window; a prior launch cannot supply its paint setup.
    const events = []
    const attempt = launches.length
    launches.push({ hidden: options.env.LIENCAM_TEST_HIDDEN_WINDOW, events })
    const window = {
      isMaximized: () => false,
      setContentSize: (width, height) => events.push(['size', width, height]),
      center: () => events.push(['center']),
      setOpacity: opacity => events.push(['opacity', opacity]),
      showInactive: () => events.push(['showInactive']),
      show: () => events.push(['show']),
      focus: () => events.push(['focus']),
    }
    const page = {
      on() {},
      bringToFront: async () => events.push(['bringToFront']),
      waitForLoadState: async () => {
        events.push(['load'])
        // Reach paint setup on the failed attempt too, then exercise launch's retry.
        if (attempt === 0) throw new Error('renderer not ready')
      },
      getByTestId: () => ({ waitFor: async () => {} }),
      // Journey.close looks for the app's save-changes question (none here).
      locator: () => ({ getByRole: () => ({ first: () => ({ isVisible: async () => false, click: async () => {} }) }) }),
      waitForTimeout: async () => {},
      evaluate: async () => [1920, 1080, 1],
    }
    return {
      process: () => ({}),
      firstWindow: async () => page,
      evaluate: async (callback, arg) => callback({ BrowserWindow: { getAllWindows: () => [window] } }, arg),
      close: async () => { events.push(['close']) },
    }
  }
  await journey.launch('profile-1')
  await journey.close()
  await journey.launch('profile-2')
  await journey.close()

  assert.equal(launches.length, 3, 'one retry and a subsequent launch')
  for (const [index, { hidden, events }] of launches.entries()) {
    assert.equal(hidden, '1')
    assert.deepEqual(events, [
      ['size', 1920, 1080], ['center'], ['opacity', 0], ['showInactive'], ['load'], ['close'],
    ], `launch ${index + 1}: missing paint setup or focus requested`)
  }
})

test('Journey.close does not hang on an unanswered save-changes question (beta freeze 11-27)', async t => {
  const outDir = mkdtempSync(path.join(tmpdir(), 'liencam-close-'))
  t.after(() => rmSync(outDir, { recursive: true, force: true }))
  const journey = new Journey({ appPath: 'unused', outDir, shots: false, closeWaitMs: 50 })
  const events = []
  let finish
  const closing = new Promise((resolve) => { finish = resolve })
  journey.app = {
    // The window asks the page; nobody answers, so close only finishes once the window is destroyed.
    close: () => { events.push('close'); return closing },
    evaluate: async (callback) => callback({ BrowserWindow: { getAllWindows: () => [{ destroy: () => { events.push('destroy'); finish() } }] } }),
    process: () => ({ kill: () => events.push('kill') }),
  }
  await journey.close()
  assert.deepEqual(events, ['close', 'destroy'])
  assert.equal(journey.app, null)
})

test('Journey.close kills the process when destroying the windows does not end it', async t => {
  const outDir = mkdtempSync(path.join(tmpdir(), 'liencam-close-'))
  t.after(() => rmSync(outDir, { recursive: true, force: true }))
  const journey = new Journey({ appPath: 'unused', outDir, shots: false, closeWaitMs: 50 })
  const events = []
  journey.app = {
    close: () => { events.push('close'); return new Promise(() => {}) },
    evaluate: async () => { events.push('destroy') },
    process: () => ({ kill: () => events.push('kill') }),
  }
  await journey.close()
  assert.deepEqual(events, ['close', 'destroy', 'kill'])
})

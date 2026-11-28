// The examples tools' Chromium: Playwright's own build, found or named with a clear failure.
// Playwright's default (which honours PLAYWRIGHT_BROWSERS_PATH); else that folder's newest build; else the
// usual shared install folders; else one line naming what to set.
import { existsSync, readdirSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright'

export const EXAMPLE_CHROMIUM_ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']

const BINARIES = [
  ['chrome-headless-shell-linux64', 'chrome-headless-shell'], ['chrome-linux', 'chrome'], ['chrome-linux64', 'chrome'],
  ['chrome-headless-shell-win64', 'chrome-headless-shell.exe'], ['chrome-win', 'chrome.exe'], ['chrome-win64', 'chrome.exe'],
  ['chrome-headless-shell-mac-arm64', 'chrome-headless-shell'], ['chrome-headless-shell-mac-x64', 'chrome-headless-shell'],
]

/** A Chromium executable under a Playwright browsers folder, newest build first. */
export function chromiumIn(folder) {
  if (!folder || !existsSync(folder)) return undefined
  const builds = readdirSync(folder).filter(name => /^chromium(_headless_shell)?-\d+$/.test(name))
    .sort((a, b) => Number(b.split('-').pop()) - Number(a.split('-').pop()))
  for (const build of builds) for (const [dir, exe] of BINARIES) {
    const file = path.join(folder, build, dir, exe)
    if (existsSync(file)) return file
  }
  return undefined
}

/** Resolve the executable, or throw one line that says how to fix it. */
export function resolveExampleChromium(env = process.env) {
  // Playwright's own build for this version (it already honours PLAYWRIGHT_BROWSERS_PATH) wins.
  let preferred
  try { preferred = chromium.executablePath() } catch { preferred = undefined }
  if (preferred && existsSync(preferred)) return preferred
  const named = env.PLAYWRIGHT_BROWSERS_PATH
  if (named && named !== '0') {
    const file = chromiumIn(named)
    if (!file) throw new Error(`PLAYWRIGHT_BROWSERS_PATH=${named} holds no Playwright Chromium build. Point it at the folder that contains chromium-NNNN, or run: npx playwright install chromium`)
    return file
  }
  const home = os.homedir()
  const candidates = ['/opt/pw-browsers', path.join(home, '.cache/ms-playwright'), path.join(home, 'Library/Caches/ms-playwright'),
    env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'ms-playwright')].filter(Boolean)
  for (const folder of candidates) {
    const file = chromiumIn(folder)
    if (file) return file
  }
  throw new Error(`No Playwright Chromium found (looked at ${[preferred, ...candidates].filter(Boolean).join(', ')}). ` +
    'Set PLAYWRIGHT_BROWSERS_PATH to the folder that contains chromium-NNNN, or run: npx playwright install chromium')
}

export const launchExampleBrowser = () =>
  chromium.launch({ headless: true, executablePath: resolveExampleChromium(), args: EXAMPLE_CHROMIUM_ARGS })

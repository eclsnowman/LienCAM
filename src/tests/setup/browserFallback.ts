// Browser tests (chromium.launch) fail on a machine whose installed Chromium is a
// different build than the one this repo's Playwright wants (the cloud box ships a
// newer build than package-lock pins). That is the machine, not the app, so launch
// retries once with any Chromium that is installed. Nothing changes when the
// expected build exists (CI, dev box), and with no Chromium at all the original
// error still surfaces. No skips: the real check stays alive.
import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'

function installedChromium(): string | undefined {
  const roots = [process.env.PLAYWRIGHT_BROWSERS_PATH, join(homedir(), '.cache', 'ms-playwright'), '/opt/pw-browsers']
  const wanted = [
    ['chromium_headless_shell-', 'chrome-headless-shell-linux64/chrome-headless-shell'],
    ['chromium-', 'chrome-linux64/chrome'],
    ['chromium-', 'chrome-linux/chrome'],
  ] as const
  for (const root of roots) {
    if (!root || !existsSync(root)) continue
    const dirs = readdirSync(root).sort().reverse()
    for (const [prefix, rel] of wanted) {
      for (const d of dirs) {
        const exe = join(root, d, rel)
        if (d.startsWith(prefix) && existsSync(exe)) return exe
      }
    }
  }
  return undefined
}

const original = chromium.launch.bind(chromium)
chromium.launch = (async (options?: Parameters<typeof original>[0]) => {
  try {
    return await original(options)
  } catch (error) {
    if (options?.executablePath || !/Executable doesn't exist/.test(String((error as Error)?.message))) throw error
    const executablePath = installedChromium()
    if (!executablePath) throw error
    return original({ ...options, executablePath })
  }
}) as typeof chromium.launch

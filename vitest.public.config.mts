import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import privateConfig from './vite.config.mts'
import { slowTestFiles } from './src/tests/setup/slowTier.mts'
// @ts-expect-error The release list tool is a Node ESM module.
import { buildPublicTestList, printPublicTestSummary } from './tools/release/public-tests.mjs'

const root = dirname(fileURLToPath(import.meta.url))
const list = buildPublicTestList(root)
const slow = new Set(slowTestFiles)
const defaultList = {
  kept: list.kept.filter((path: string) => !slow.has(path)),
  excluded: [
    ...list.excluded,
    ...list.kept.filter((path: string) => slow.has(path)).map((path: string) => ({
      path, reasons: ['slow tier: reviewed expensive regression'],
    })),
  ],
}
printPublicTestSummary(defaultList)
console.log(`slow tier: ${defaultList.excluded.length - list.excluded.length} public files; run src/tests/setup/slow.config.mts with LIENCAM_PUBLIC_TESTS=1`)

export default defineConfig({
  ...privateConfig,
  root,
  test: {
    ...(privateConfig as { test?: object }).test,
    include: defaultList.kept,
  },
})

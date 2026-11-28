import { fileURLToPath } from 'node:url'
import { configDefaults } from 'vitest/config'
import privateConfig from '../../../vite.config.mts'
import { slowTestFiles, filesWithSlowCases } from './slowTier.mts'
// @ts-expect-error The public selection tool is a Node ESM module.
import { buildPublicTestList } from '../../../tools/release/public-tests.mjs'

// A public nightly uses the same public-input selection as public CI.
const root = fileURLToPath(new URL('../../../', import.meta.url))
const publicFiles: string[] | undefined = process.env.LIENCAM_PUBLIC_TESTS === '1'
  ? buildPublicTestList(root).kept
  : undefined
const include = [...slowTestFiles, ...filesWithSlowCases].filter(file =>
  !publicFiles || publicFiles.includes(file))

export default {
  ...privateConfig,
  root,
  test: {
    ...(privateConfig as { test?: object }).test,
    name: 'slow',
    include,
    exclude: [...configDefaults.exclude],
    env: { LIENCAM_SLOW_TESTS: '1' },
  },
}

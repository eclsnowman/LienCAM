import { join } from 'node:path'

// Match WO-3452's host identity. An ARM path need not match an x64 path;
// each pinned host still runs the same metric bands and hard safety checks.
export const BENCHMARK_HOST = `${process.platform}-${process.arch}-node${process.versions.node.split('.')[0]}`
export function benchmarkBaselinePath(tier: 'full' | 'smoke'): string {
  const root = join(process.cwd(), 'src/tests/benchmark')
  // linux-x64-node22 (cloud lanes): measured at main 11-13; the root pin is the
  // dev-box capture and reads 117 vs 6 rough retracts on Linux even at its own commit.
  return BENCHMARK_HOST === 'linux-arm64-node22' || BENCHMARK_HOST === 'linux-x64-node22'
    ? join(root, 'host-pins', BENCHMARK_HOST, `baseline.${tier}.json`)
    : join(root, `baseline.${tier}.json`)
}

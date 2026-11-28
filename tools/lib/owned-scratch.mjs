import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

// Legacy --out / BENCH_OUT overrides must not create siblings beside the owning tree.
export function ownedScratchPath(value, root = process.cwd()) {
  const absolute = resolve(value), repo = resolve(root);
  const wt = dirname(repo).endsWith(`${sep}wt`) ? dirname(repo) : resolve(repo, '..', 'wt');
  const inTree = relative(repo, absolute), inWt = relative(wt, absolute);
  const inside = rel => rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
  return inside(inWt) && !inside(inTree) ? join(repo, '.test-scratch', 'external', inWt) : absolute;
}

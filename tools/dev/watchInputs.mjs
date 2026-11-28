import path from 'node:path'

// Watch build inputs, rather than a growing list of logs, captures and caches.
// Static test/evidence pages can still be served; ignoring them only disables HMR.
export function appWatchIgnored(root, { tests = false } = {}) {
  const directories = ['src', 'public', 'pendant/app', 'tools/dev']
  const files = new Set([
    'index.html', 'package.json', 'package-lock.json', 'vite.config.mts',
    'tsconfig.json', 'tsconfig.app.json', 'tsconfig.node.json',
  ])
  return (filename) => {
    const relative = path.relative(root, path.resolve(filename)).split(path.sep).join('/')
    if (!relative) return false
    if (relative === 'src/tests/evidence' || relative.startsWith('src/tests/evidence/')) return true
    if (!tests && (relative === 'src/tests' || relative.startsWith('src/tests/'))) return true
    return !files.has(relative) && !directories.some(directory =>
      relative === directory || relative.startsWith(`${directory}/`) || directory.startsWith(`${relative}/`))
  }
}

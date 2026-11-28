'use strict'

const path = require('node:path')
const PROFILE_ARG = '--liencam-update-profile='

// NSIS relaunches through the desktop shell, which does not inherit the
// launching process's environment. A base64url argument survives that boundary.
function profileArgument(folder) {
  return PROFILE_ARG + Buffer.from(path.resolve(folder), 'utf8').toString('base64url')
}

function resolveProfile(argv, env) {
  const argument = argv.find(value => value.startsWith(PROFILE_ARG))
  if (argument) {
    const encoded = argument.slice(PROFILE_ARG.length)
    const folder = Buffer.from(encoded, 'base64url').toString('utf8')
    // Never fall through to the normal profile on a damaged handoff.
    if (!encoded || !path.isAbsolute(folder) || folder.includes('\0') || profileArgument(folder) !== argument) {
      throw new Error('The update profile argument is invalid; no profile was opened.')
    }
    return folder
  }
  return env.LIENCAM_USER_DATA_DIR?.trim() || undefined
}

module.exports = { profileArgument, resolveProfile }

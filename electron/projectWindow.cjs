'use strict'

const closeRequests = new WeakMap()
const closeApprovals = new WeakMap()

// Ask the live renderer on every close, rather than trusting a cached dirty
// flag. A second close press cannot bypass an outstanding save or question.
function installProjectWindow(window, ipcMain, app) {
  let ready = false
  let pending = false
  let approved = false
  let onAllowed = null
  let onRefused = null
  let quitting = false
  const onBeforeQuit = () => { quitting = true }
  app.on('before-quit', onBeforeQuit)
  const fromWindow = event => event.sender === window.webContents
  const onReady = (event, active) => {
    if (fromWindow(event)) {
      ready = active === true
      if (!ready) refuse()
    }
  }
  const onResponse = (event, allow) => {
    if (!fromWindow(event) || !pending) return
    pending = false
    const proceed = onAllowed
    const refused = onRefused
    onAllowed = null
    onRefused = null
    if (allow !== true) { quitting = false; if (refused) refused(); return }
    approved = true
    try { proceed() } finally { approved = false }
  }
  ipcMain.on('liencam:project-close-ready', onReady)
  ipcMain.on('liencam:project-close-response', onResponse)
  // A question that can no longer be answered (renderer gone or not ready) counts as Cancel.
  const refuse = () => {
    const refused = pending ? onRefused : null
    pending = false
    onAllowed = null
    onRefused = null
    if (refused) refused()
  }
  const request = (proceed, refused) => {
    if (pending) { if (refused) refused(); return }
    if (!ready) { proceed(); return }
    pending = true
    onAllowed = proceed
    onRefused = refused || null
    window.webContents.send('liencam:project-close-request')
  }
  closeRequests.set(window, request)
  let approvedForExit = false
  closeApprovals.set(window, () => { approvedForExit = true })
  window.on('close', event => {
    if (approved || approvedForExit || !ready) return
    event.preventDefault()
    request(() => {
      const quit = quitting
      quitting = false
      window.close()
      // Native close prevention cancels app.quit. Retry the approved quit
      // too, including on systems where closing the last window stays resident.
      if (quit) app.quit()
    })
  })
  window.webContents.on('render-process-gone', () => { ready = false; refuse() })
  window.once('closed', () => {
    closeRequests.delete(window)
    closeApprovals.delete(window)
    app.removeListener('before-quit', onBeforeQuit)
    ipcMain.removeListener('liencam:project-close-ready', onReady)
    ipcMain.removeListener('liencam:project-close-response', onResponse)
  })
}

// Architect review 2026-11-25: the update route asks BEFORE it stops the machine bridge or
// starts the installer. Resolves true once the project is saved or discarded (or there is
// no live project question), false on Cancel, a failed save, or an unanswerable question.
function askProjectWindowClose(window) {
  const request = window && closeRequests.get(window)
  if (!request) return Promise.resolve(true)
  return new Promise(resolve => request(() => resolve(true), () => resolve(false)))
}

// After askProjectWindowClose said yes and the update route succeeded, the quit that
// follows closes the window without a second question.
function closeApproved(window) {
  const approve = window && closeApprovals.get(window)
  if (approve) approve()
}

module.exports = { installProjectWindow, askProjectWindowClose, closeApproved }

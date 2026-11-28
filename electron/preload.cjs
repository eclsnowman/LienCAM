'use strict'

const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('liencamHost', Object.freeze({
  platform: process.platform,
  ...(process.platform === 'linux' ? {
    controllerNetworkPorts: () => ipcRenderer.invoke('liencam:linux-controller-ports'),
    setupControllerNetwork: (input) => ipcRenderer.invoke('liencam:linux-controller-network', input),
    serialPermission: (port) => ipcRenderer.invoke('liencam:linux-serial-permission', port),
  } : {}),
  versions: Object.freeze({
    chrome: process.versions.chrome,
    electron: process.versions.electron,
  }),
  // WO-1259: the renderer passes the build provenance compiled INTO this bundle
  // so the main process can compare the renderer inputs' contents against the
  // revision this running code was actually built from.
  rendererBuildStatus: (provenance) => ipcRenderer.invoke('liencam:renderer-build-status', provenance),
  machineBridgeStatus: () => ipcRenderer.invoke('liencam:machine-bridge-status'),
  machineBridgeReady: (settings) => ipcRenderer.send('liencam:machine-bridge-ready', settings),
  machineBridgeRemember: (settings) => ipcRenderer.send('liencam:machine-bridge-remember', settings),
  // WO-3290: the operator's press reaches main, which ends a fresh Linux
  // install's wait for the first Connect only on a press.
  machineBridgeRestart: (settings, options) => options?.operatorPress === true
    ? ipcRenderer.invoke('liencam:machine-bridge-restart', settings, { operatorPress: true })
    : settings === undefined
      ? ipcRenderer.invoke('liencam:machine-bridge-restart')
      : ipcRenderer.invoke('liencam:machine-bridge-restart', settings),
  chooseMachinePath: (kind) => ipcRenderer.invoke('liencam:choose-machine-path', kind),
  setJobWakeLock: (active) => ipcRenderer.send('liencam:set-job-wake-lock', active === true),
  saveFile: (filename, data, saveId) => typeof saveId === 'string'
    ? ipcRenderer.invoke('liencam:save-file', filename, data, saveId)
    : ipcRenderer.invoke('liencam:save-file', filename, data),
  // P7-4: a long save's bytes written, and its Cancel (the old file stays whole).
  onSaveProgress: (listener) => {
    if (typeof listener !== 'function') return () => {}
    const handler = (_event, progress) => listener(progress)
    ipcRenderer.on('liencam:save-progress', handler)
    return () => ipcRenderer.removeListener('liencam:save-progress', handler)
  },
  cancelSave: (saveId) => ipcRenderer.invoke('liencam:save-cancel', saveId),
  onProjectCloseRequested: (listener) => {
    if (typeof listener !== 'function') return () => {}
    const handler = () => listener()
    ipcRenderer.on('liencam:project-close-request', handler)
    ipcRenderer.send('liencam:project-close-ready', true)
    return () => {
      ipcRenderer.removeListener('liencam:project-close-request', handler)
      ipcRenderer.send('liencam:project-close-ready', false)
    }
  },
  respondToProjectClose: (allow) => ipcRenderer.send('liencam:project-close-response', allow === true),
  // G19 (ADR-0061): the operator's data folder; every path stays inside it (userDataIpc.cjs).
  userData: Object.freeze({
    info: () => ipcRenderer.invoke('liencam:user-data:info'),
    read: (path) => ipcRenderer.invoke('liencam:user-data:read', path),
    write: (path, bytes) => ipcRenderer.invoke('liencam:user-data:write', path, bytes),
    list: () => ipcRenderer.invoke('liencam:user-data:list'),
    modifiedAt: (path) => ipcRenderer.invoke('liencam:user-data:modified', path),
    open: () => ipcRenderer.invoke('liencam:user-data:open'),
    change: () => ipcRenderer.invoke('liencam:user-data:change'),
  }),
  recentProjects: () => ipcRenderer.invoke('liencam:recent-projects'),
  openProjectFile: (path) => ipcRenderer.invoke('liencam:open-project-file', path),
  rememberProject: (project) => ipcRenderer.invoke('liencam:remember-project', project),
  removeRecentProject: (path) => ipcRenderer.invoke('liencam:remove-recent-project', path),
  // WO-3371: Save found the project changed on disk and the operator chose Reload.
  onProjectReload: (listener) => {
    if (typeof listener !== 'function') return () => {}
    const handler = (_event, path) => { if (typeof path === 'string') listener(path) }
    ipcRenderer.on('liencam:project-reload', handler)
    return () => ipcRenderer.removeListener('liencam:project-reload', handler)
  },
  openProjectLink: (url) => ipcRenderer.invoke('liencam:open-project-link', url),
  openIssueForm: (url) => ipcRenderer.invoke('liencam:open-issue-form', url),
  // WO-2883: the update route (electron/update/updater.cjs).
  update: Object.freeze({
    check: () => ipcRenderer.invoke('liencam:update-check'),
    download: (tag) => ipcRenderer.invoke('liencam:update-download', tag),
    install: () => ipcRenderer.invoke('liencam:update-install'),
    onProgress: (listener) => {
      const handler = (_event, progress) => listener(progress)
      ipcRenderer.on('liencam:update-progress', handler)
      return () => ipcRenderer.removeListener('liencam:update-progress', handler)
    },
  }),
  // WO-2911: a picture of this window for Report this problem; no arguments.
  captureApp: () => ipcRenderer.invoke('liencam:capture-app'),
  // WO-2995: the agent request channel. Main sends a request, the page runs it on
  // the model registry and answers by id. Only these two functions cross; the
  // renderer never sees the IPC event object.
  agent: Object.freeze({
    onRequest: (callback) => {
      if (typeof callback !== 'function') return () => {}
      const listener = (_event, request) => callback(request)
      ipcRenderer.on('liencam:agent-request', listener)
      return () => ipcRenderer.removeListener('liencam:agent-request', listener)
    },
    respond: (id, result) => ipcRenderer.invoke('liencam:agent-response', id, result),
  }),
  // WO-3010: the MCP server switch (Settings) and its state for the toolbar
  // indicator: { running, port, clientName }. The token never crosses.
  mcp: Object.freeze({
    getState: () => ipcRenderer.invoke('liencam:mcp-state'),
    setEnabled: (enabled) => ipcRenderer.invoke('liencam:mcp-set-enabled', enabled === true),
    onState: (callback) => {
      if (typeof callback !== 'function') return () => {}
      const listener = (_event, state) => callback(state)
      ipcRenderer.on('liencam:mcp-state-changed', listener)
      return () => ipcRenderer.removeListener('liencam:mcp-state-changed', listener)
    },
  }),
  // WO-3350: LienCAM's entry in the AI apps on this computer (Settings switch) and
  // what it did per app: { enabled, busy, automated, results: [{ id, name, status, detail }] }.
  mcpClients: Object.freeze({
    getState: () => ipcRenderer.invoke('liencam:mcp-clients-state'),
    setEnabled: (enabled) => ipcRenderer.invoke('liencam:mcp-clients-set-enabled', enabled === true),
    onState: (callback) => {
      if (typeof callback !== 'function') return () => {}
      const listener = (_event, state) => callback(state)
      ipcRenderer.on('liencam:mcp-clients-changed', listener)
      return () => ipcRenderer.removeListener('liencam:mcp-clients-changed', listener)
    },
  }),
}))


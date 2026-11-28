// WO-3267: desktop update offer text; WO-3365: the title-bar pill and the update window.

const words = {
  downloading: 'Downloading LienCAM {{version}}...',
  downloaded: 'LienCAM {{version}} is downloaded and checked.',
  showFileExplanation: 'This copy cannot replace itself; LienCAM shows you the checked file to start instead.',
  installAndRestart: 'Install and restart',
  showFile: 'Show the file',
  close: 'Close',
  downloadAgain: 'Download again',
  downloadFailed: 'LienCAM could not download {{version}} ({{error}}); nothing was installed.',
  downloadedMatched: 'LienCAM {{version}} downloaded and matched its published SHA-256 checksum.',
  installChecking: 'Checking LienCAM {{version}} again before installing...',
  installFailed: 'LienCAM could not install {{version}} ({{error}}); this copy is unchanged.',
  pillUpdateTo: "Update to {{version}}",
  pillDownloading: "Update to {{version}}: {{percent}}%",
  pillReady: "Install {{version}}",
  pillInstalling: "Installing {{version}}",
  windowTitle: "LienCAM {{version}} is available",
  youHave: "you have {{currentVersion}}",
  whatsNew: "What's new",
  downloadSize: "({{size}} download)",
  noNotes: "This release has no notes.",
  downloadStarts: "The download starts now.",
  downloadingOf: "Downloading LienCAM {{version}}: {{received}} of {{total}} MB",
  speed: "{{speed}} MB/s",
  timeLeft: "about {{seconds}} s left",
  timeLeftMinutes: "about {{minutes}} min left",
  keepWorking: "You can keep working; this window can be closed.",
  restartText: "Install and restart closes LienCAM and the machine bridge; a LienCAM window shows the install until the new version opens with your project. Settings, machine and tools are kept. After the restart, toolpaths regenerate (Regen All), and the machine needs Connect, then Home All.",
  skipVersion: "Skip this version",
  remindLater: "Remind me later",
  installWhenDownloaded: "Install and restart (when downloaded)",
  installingNow: "Installing LienCAM {{version}}: LienCAM closes now, and the install window shows progress until the new version opens.",
}

export default words

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'desktop-update.wo3267': typeof words
  }
}

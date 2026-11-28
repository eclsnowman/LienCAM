'use strict'

// WO-3365 O7: the LienCAM install window. On 11-01 the operator pressed Install and
// saw nothing for about 75 s while the 192 MB installer ran silently (/S). This
// window opens before LienCAM closes and stays until the new copy has a window, so
// from the press to the new window something LienCAM-owned always shows progress:
// the step, a moving bar and the seconds counting (it repaints every 250 ms).
//
// It is a small Windows Forms window run by the PowerShell that ships with Windows.
// It lives outside the install folder, so the installer replacing LienCAM never
// closes it. How it is started matters (measured on the dev box, 11-03): a child
// Node starts normally sits in libuv's kill-on-close job and dies the moment LienCAM
// exits, and a detached PowerShell has no console and exits at once. So LienCAM starts
// it through `cmd /c start`, which gives PowerShell its own (hidden) console outside
// the job. The script is a file in the hand-off folder, read by a short -Command (the
// execution policy does not apply to -Command, and no path is on the cmd line, so
// cmd's % expansion never touches it). The fresh-install wizard is unchanged (the installer still runs /S
// with --updated, exactly as before); this is the --updated route only.
//
// Hand-off files in <dir> (the update's own temp folder, never userData):
//   ready          written by the window once it is on screen
//   installer.pid  written by LienCAM once the installer started
//   cancel         written by LienCAM when the install did not go ahead

const fsp = require('node:fs/promises')
const path = require('node:path')

const READY_TIMEOUT_MS = 4000
const READY_POLL_MS = 100

/** A PowerShell single-quoted literal. */
function psQuote(value) {
  return `'${String(value).replace(/'/g, "''")}'`
}

/** The window's words (English; the renderer's language does not reach the main process yet). */
const WORDS = Object.freeze({
  title: 'Installing LienCAM {version}',
  closing: 'Closing LienCAM and the machine bridge...',
  installing: 'Replacing the app files. LienCAM opens again by itself, with your project.',
  starting: 'Starting LienCAM {version}...',
  failed: 'The installer stopped (code {code}), so LienCAM {version} may not be installed. Start LienCAM from the Start menu; if it does not start, run the installer again: {file}',
  elapsed: '{seconds} s',
  after: 'After the restart: toolpaths regenerate (Regen All), and the machine needs Connect, then Home All.',
  close: 'Close',
})

/**
 * The window's PowerShell. preview: 'closing' | 'installing' | 'starting' | 'failed' freezes that
 * step and, with snapshot, saves a PNG of the window and exits (evidence; nothing installs).
 */
function installWindowScript({ dir, version, file, parentPid, preview = '', snapshot = '' }) {
  const word = (key) => psQuote(WORDS[key])
  return `
$ErrorActionPreference = 'Stop'
$Dir = ${psQuote(dir)}
$Version = ${psQuote(version)}
$File = ${psQuote(file)}
$ParentPid = ${Number(parentPid) || 0}
$Preview = ${psQuote(preview)}
$Snapshot = ${psQuote(snapshot)}
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()
function Say([string]$text) { $text.Replace('{version}', $Version).Replace('{file}', $File) }
$bg = [System.Drawing.Color]::FromArgb(24, 27, 34)
$fg = [System.Drawing.Color]::FromArgb(230, 233, 239)
$dim = [System.Drawing.Color]::FromArgb(160, 167, 180)
$form = New-Object System.Windows.Forms.Form
$form.Text = (Say ${word('title')})
$form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false
$form.MinimizeBox = $false
$form.ControlBox = $false
$form.StartPosition = 'CenterScreen'
$form.TopMost = $true
$form.ShowInTaskbar = $true
$form.BackColor = $bg
$form.ForeColor = $fg
$form.Font = New-Object System.Drawing.Font('Segoe UI', 10)
$form.ClientSize = New-Object System.Drawing.Size(520, 196)
function Label([int]$y, [int]$h, $font, $color) {
  $l = New-Object System.Windows.Forms.Label
  $l.Location = New-Object System.Drawing.Point(20, $y)
  $l.Size = New-Object System.Drawing.Size(480, $h)
  $l.ForeColor = $color
  if ($font) { $l.Font = $font }
  $form.Controls.Add($l)
  $l
}
$head = Label 16 28 (New-Object System.Drawing.Font('Segoe UI', 13, [System.Drawing.FontStyle]::Bold)) $fg
$head.Text = (Say ${word('title')})
$bar = New-Object System.Windows.Forms.ProgressBar
$bar.Location = New-Object System.Drawing.Point(20, 54)
$bar.Size = New-Object System.Drawing.Size(480, 10)
$bar.Style = 'Marquee'
$bar.MarqueeAnimationSpeed = 25
$form.Controls.Add($bar)
$step = Label 74 40 $null $fg
$time = Label 116 20 $null $dim
$after = Label 140 40 (New-Object System.Drawing.Font('Segoe UI', 9)) $dim
$after.Text = ${word('after')}
$close = New-Object System.Windows.Forms.Button
$close.Text = ${word('close')}
$close.Size = New-Object System.Drawing.Size(90, 28)
$close.Location = New-Object System.Drawing.Point(410, 156)
$close.Visible = $false
$close.Add_Click({ $form.Close() })
$form.Controls.Add($close)
$script:started = Get-Date
$script:state = 'closing'
$script:installer = $null
$script:startingSince = $null
function Show-Step() {
  switch ($script:state) {
    'closing' { $step.Text = ${word('closing')} }
    'installing' { $step.Text = ${word('installing')} }
    'starting' { $step.Text = (Say ${word('starting')}) }
    'failed' {
      $step.Text = (Say ${word('failed')}).Replace('{code}', [string]$script:code)
      $step.Height = 112
      $time.Visible = $false
      $form.ClientSize = New-Object System.Drawing.Size(520, 236)
      $close.Location = New-Object System.Drawing.Point(410, 196)
      $bar.Style = 'Continuous'
      $bar.Value = 0
      $after.Visible = $false
      $form.ControlBox = $true
      $close.Visible = $true
    }
  }
  $seconds = [int]((Get-Date) - $script:started).TotalSeconds
  $time.Text = ${word('elapsed')}.Replace('{seconds}', [string]$seconds)
}
function Tick() {
  if (Test-Path -LiteralPath (Join-Path $Dir 'cancel')) { $form.Close(); return }
  $waited = ((Get-Date) - $script:started).TotalSeconds
  if ($script:state -eq 'closing') {
    $pidFile = Join-Path $Dir 'installer.pid'
    if (Test-Path -LiteralPath $pidFile) {
      $id = 0
      [void][int]::TryParse(((Get-Content -LiteralPath $pidFile -Raw) -as [string]).Trim(), [ref]$id)
      $script:installer = Get-Process -Id $id -ErrorAction SilentlyContinue
      if ($script:installer) { $null = $script:installer.Handle; $script:state = 'installing' }
      else { $script:state = 'starting'; $script:startingSince = Get-Date }
    } elseif ($waited -gt 90) { $form.Close(); return }
  } elseif ($script:state -eq 'installing') {
    if ($script:installer.HasExited) {
      $script:code = $script:installer.ExitCode
      if ($script:code -ne 0) { $script:state = 'failed' }
      else { $script:state = 'starting'; $script:startingSince = Get-Date }
    }
  } elseif ($script:state -eq 'starting') {
    $opened = Get-Process -Name 'LienCAM' -ErrorAction SilentlyContinue |
      Where-Object { $_.Id -ne $ParentPid -and $_.MainWindowHandle -ne [IntPtr]::Zero }
    if ($opened -or ((Get-Date) - $script:startingSince).TotalSeconds -gt 120) { $form.Close(); return }
  }
  Show-Step
}
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 250
$timer.Add_Tick({ if ($Preview -eq '') { Tick } else { Show-Step } })
$form.Add_Shown({
  if ($Preview -ne '') {
    $script:state = $Preview
    $script:code = 2
    $script:started = (Get-Date).AddSeconds(-38)
  }
  Show-Step
  $form.Activate()
  if ($Snapshot -ne '') {
    $form.Refresh()
    $bmp = New-Object System.Drawing.Bitmap($form.Width, $form.Height)
    $form.DrawToBitmap($bmp, (New-Object System.Drawing.Rectangle(0, 0, $form.Width, $form.Height)))
    $bmp.Save($Snapshot, [System.Drawing.Imaging.ImageFormat]::Png)
    $form.Close()
    return
  }
  try { Set-Content -LiteralPath (Join-Path $Dir 'ready') -Value '1' } catch { }
  $timer.Start()
})
[void]$form.ShowDialog()
`
}

/** powershell.exe arguments for a script (UTF-16LE base64, as -EncodedCommand expects); the evidence snapshots use it. */
function powershellArgs(script) {
  return ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')]
}

const SCRIPT_NAME = 'install-window.ps1'

/** cmd.exe arguments that start the window's PowerShell in its own console, run from the hand-off folder. */
function launchArgs() {
  const command = `& ([scriptblock]::Create([IO.File]::ReadAllText('${SCRIPT_NAME}')))`
  return ['/d', '/s', '/c', `start "" /min powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -Command "${command}"`]
}

/**
 * Opens the window and waits (at most READY_TIMEOUT_MS) for it to say it is on screen.
 * Resolves to { installerStarted(pid), cancel() }, or null when it could not start; the
 * caller installs either way.
 */
async function showInstallWindow({ version, file, spawn, parentPid, fs = fsp, sleep, readyTimeoutMs = READY_TIMEOUT_MS }) {
  const wait = sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
  const dir = path.join(path.dirname(file), 'install-window')
  await fs.rm(dir, { recursive: true, force: true })
  await fs.mkdir(dir, { recursive: true })
  await fs.writeFile(path.join(dir, SCRIPT_NAME), `﻿${installWindowScript({ dir, version, file, parentPid })}`, 'utf8')
  const child = await new Promise((resolve) => {
    let started
    try {
      started = spawn('cmd.exe', launchArgs(), { cwd: dir, detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true })
    } catch (error) {
      console.warn(`[LienCAM] update: the install window did not start (${error && error.message ? error.message : error})`)
      resolve(null)
      return
    }
    started.once('error', (error) => {
      console.warn(`[LienCAM] update: the install window did not start (${error && error.message ? error.message : error})`)
      resolve(null)
    })
    started.once('spawn', () => {
      try { started.unref() } catch { /* nothing holds it */ }
      resolve(started)
    })
  })
  if (!child) return null
  const ready = path.join(dir, 'ready')
  for (let waited = 0; waited < readyTimeoutMs; waited += READY_POLL_MS) {
    const there = await fs.access(ready).then(() => true, () => false)
    if (there) break
    await wait(READY_POLL_MS)
  }
  const write = (name, text) => fs.writeFile(path.join(dir, name), text).catch(() => undefined)
  return {
    installerStarted: (pid) => write('installer.pid', String(pid ?? '')),
    cancel: () => write('cancel', '1'),
  }
}

module.exports = { showInstallWindow, installWindowScript, powershellArgs, launchArgs, psQuote, WORDS, READY_TIMEOUT_MS, SCRIPT_NAME }

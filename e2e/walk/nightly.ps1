# Nightly functional walk on the dev box (P4-52). Runs from Task Scheduler with no
# Claude: updates its own worktree to origin/main, walks the app, posts the
# morning list to Mission Control. Register it once with register-nightly.ps1.
param(
  [string]$Repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path,
  [string]$Tree = "$Repo-walk",
  [string]$Runs = "$Repo-walk-runs",
  [int]$Keep = 14
)
$ErrorActionPreference = 'Stop'
git -C $Repo fetch --quiet origin main
if (-not (Test-Path $Tree)) {
  # Sparse: the walk never reads the 9 GB test evidence folder.
  git -C $Repo worktree add --no-checkout --detach $Tree origin/main
  git -C $Tree sparse-checkout set --no-cone '/*' '!/src/tests/evidence/'
}
git -C $Tree checkout --quiet --detach origin/main
$stamp = Join-Path $Tree 'node_modules\.walk-lock-hash'
$lock = (Get-FileHash (Join-Path $Tree 'package-lock.json')).Hash
if (-not (Test-Path $stamp) -or (Get-Content $stamp) -ne $lock) {
  Push-Location $Tree; npm ci --no-audit --no-fund; Pop-Location
  Set-Content $stamp $lock
}
New-Item -ItemType Directory -Force $Runs | Out-Null
$last = Get-ChildItem $Runs -Directory | Where-Object { Test-Path (Join-Path $_.FullName 'walk.json') } | Sort-Object Name | Select-Object -Last 1
$out = Join-Path $Runs (Get-Date -Format 'yyyy-MM-dd')
$walkArgs = @('e2e/walk/functional-walk.mjs', '--out', $out, '--post')
if ($last -and $last.FullName -ne $out) { $walkArgs += @('--last', $last.FullName) }
Push-Location $Tree
try { node @walkArgs } finally { Pop-Location }
Get-ChildItem $Runs -Directory | Sort-Object Name | Select-Object -SkipLast $Keep | Remove-Item -Recurse -Force

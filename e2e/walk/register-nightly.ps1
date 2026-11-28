# Register the nightly functional walk (P4-52) in Task Scheduler: every night at
# 02:30, as the signed-in user, no Claude. Run once on the dev box.
$script = Join-Path $PSScriptRoot 'nightly.ps1'
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$script`""
$trigger = New-ScheduledTaskTrigger -Daily -At '02:30'
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 2)
Register-ScheduledTask -TaskName 'LienCAM functional walk' -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
Write-Output 'Registered: LienCAM functional walk, daily 02:30'

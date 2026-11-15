param(
  [Parameter(Mandatory = $true)]
  [ValidateSet("register", "remove")]
  [string]$Action,
  [switch]$Approved,
  [string]$Executable = "",
  [string]$Argument = ""
)
$ErrorActionPreference = "Stop"
if (-not $Approved) {
  Write-Output "approval_required"
  exit 2
}
$taskName = "NoahMemoryBridgeSync"
if ($Action -eq "remove") {
  Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
  Write-Output "removed"
  exit 0
}
if ($Executable.Length -eq 0 -or $Argument.Length -eq 0) {
  Write-Output "task_invalid"
  exit 2
}
$taskAction = New-ScheduledTaskAction -Execute $Executable -Argument $Argument
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName $taskName -Action $taskAction -Trigger $trigger -Principal $principal -Settings $settings | Out-Null
Write-Output "registered"

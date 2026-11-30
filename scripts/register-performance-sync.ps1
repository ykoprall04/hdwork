# Run only during an approved installation, with an isolated identity/profile.
# EnvironmentFile contains private worker settings and must be readable by the task account.
[CmdletBinding(SupportsShouldProcess)]
param(
 [Parameter(Mandatory)][string]$Runtime,
 [Parameter(Mandatory)][string]$Node,
 [Parameter(Mandatory)][string]$EnvironmentFile,
 [string]$TaskName = 'HDWork2-Performance-Sync'
)
$ErrorActionPreference = 'Stop'
$nodePath = (Resolve-Path -LiteralPath $Node).Path
$runtimePath = (Resolve-Path -LiteralPath $Runtime).Path
$worker = (Resolve-Path -LiteralPath (Join-Path $runtimePath 'src/performance-sync/worker.js')).Path
$envPath = (Resolve-Path -LiteralPath $EnvironmentFile).Path
$action = New-ScheduledTaskAction -Execute $nodePath -Argument ('--env-file="' + $envPath + '" "' + $worker + '"') -WorkingDirectory $runtimePath
$poll = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 1)
$boot = New-ScheduledTaskTrigger -AtStartup
$principal = New-ScheduledTaskPrincipal -UserId 'NT AUTHORITY\NETWORK SERVICE' -LogonType ServiceAccount
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 2)
if ($PSCmdlet.ShouldProcess($TaskName, 'Register Performance Sync task')) {
 Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger @($boot, $poll) -Principal $principal -Settings $settings
}

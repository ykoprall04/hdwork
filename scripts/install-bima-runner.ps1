# Run as the Windows operator who will complete BIMA login.
[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$ConfigPath,
  [string]$Repository = (Split-Path -Parent $PSScriptRoot),
  [string]$TaskName = 'HDWork2-BIMA-Runner'
)
$ErrorActionPreference = 'Stop'
$config = (Resolve-Path -LiteralPath $ConfigPath).Path
$root = (Resolve-Path -LiteralPath $Repository).Path
$node = (Get-Command node.exe -CommandType Application).Source
$runner = Join-Path $root 'src\bima\runner.js'
if (!(Test-Path -LiteralPath $runner -PathType Leaf) -or
    !(Test-Path -LiteralPath (Join-Path $root 'frontend\node_modules\playwright\package.json') -PathType Leaf)) {
  throw 'Install the lockfile-managed frontend dependencies before registering the runner.'
}
$user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$action = New-ScheduledTaskAction -Execute $node -Argument ('"{0}" "{1}"' -f $runner,$config) -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings | Out-Null

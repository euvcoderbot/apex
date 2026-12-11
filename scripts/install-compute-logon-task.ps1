param(
    [switch]$Run,
    [string]$ComputeRoot = (Split-Path -Parent $PSScriptRoot),
    [string]$CacheRoot = $ComputeRoot,
    [string]$ReplayCache
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath $ComputeRoot).Path
$cache = (Resolve-Path -LiteralPath $CacheRoot).Path
$node = (Get-Command node.exe).Source
if (!(Test-Path -LiteralPath (Join-Path $root 'scripts/launch-local.mjs')) -or
    !(Test-Path -LiteralPath (Join-Path $root '.venv/Scripts/python.exe'))) {
    throw 'The compute checkout or Python environment is missing.'
}

if ($Run) {
    $env:APEX_CACHE_ROOT = $cache
    if ($ReplayCache) { $env:APEX_REPLAY_CACHE = (Resolve-Path -LiteralPath $ReplayCache).Path }
    $env:APEX_DATA = 'r2'
    $env:APEX_LAUNCHER_NO_BROWSER = '1'
    & $node (Join-Path $root 'scripts/launch-local.mjs') 'apex-local://start'
    exit $LASTEXITCODE
}

$user = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$runner = $MyInvocation.MyCommand.Path
$arguments = '-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "{0}" -Run -ComputeRoot "{1}" -CacheRoot "{2}"' -f $runner,$root,$cache
if ($ReplayCache) { $arguments += ' -ReplayCache "{0}"' -f (Resolve-Path -LiteralPath $ReplayCache).Path }
$action = New-ScheduledTaskAction -Execute (Get-Command powershell.exe).Source -Argument $arguments -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName 'ApexComputeAtLogon' -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force -Description 'Starts F1 Apex Data local compute for this user without opening a browser.' | Out-Null

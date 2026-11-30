# Starts Claus when Claude Desktop opens and stops it when Claude Desktop closes.
#
# It reacts to changes only, so the pet stays under your control:
#   Claude appears  -> start the pet (unless it is already running)
#   Claude is gone  -> stop the pet
# If you quit the pet from its tray menu while Claude stays open, it stays quit
# until the next time Claude opens.
#
# Only the desktop app counts. The Claude Code engines that also run as claude.exe
# are left out by their path (Test-ClaudeDesktop).
param(
  [string]$ProcessName = 'claude',
  [int]$IntervalSec = 3,
  [int]$GoneAfterPolls = 2,   # polls in a row without Claude before the pet is stopped (rides out app restarts)
  [string]$PetDir = (Split-Path -Parent $PSScriptRoot),
  [string]$MutexName = 'Local\ClaudePetWatcher'
)

$created = $false
$mutex = New-Object System.Threading.Mutex($true, $MutexName, [ref]$created)
if (-not $created) { exit 0 }   # one watcher is enough

$electron = Join-Path $PetDir 'node_modules\electron\dist\electron.exe'
if (-not (Test-Path $electron)) { exit 1 }

# Claude Desktop, wherever it is installed (Microsoft Store or the classic installer): any claude.exe except the Claude Code engines,
# which also run as claude.exe. Keep $EnginePaths the same as ENGINE_PATHS in claude-running.js (a test checks every helper).
$EnginePaths = @('*\claude-code\*', '*\.local\bin\*', '*\.local\share\claude\*', '*\npm\*', '*\node_modules\*', '*\WinGet\*', '*\scoop\*')
function Test-ClaudeDesktop([string]$Path) {
  if (-not $Path -or $Path -notlike '*\claude.exe') { return $false }
  foreach ($e in $EnginePaths) { if ($Path -like $e) { return $false } }
  return $true
}

function Test-Target {
  [bool](Get-Process -Name $ProcessName -ErrorAction SilentlyContinue |
    Where-Object { Test-ClaudeDesktop $_.Path } | Select-Object -First 1)
}
function Get-Pet {
  Get-Process -Name electron -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $electron }
}

$wasOpen = $false
$gone = 0
try {
  while ($true) {
    if (Test-Target) {
      $gone = 0
      if (-not $wasOpen) {
        $wasOpen = $true
        if (-not (Get-Pet)) {
          Start-Process -FilePath $electron -ArgumentList '.' -WorkingDirectory $PetDir
        }
      }
    } elseif ($wasOpen) {
      $gone++
      if ($gone -ge $GoneAfterPolls) {
        $wasOpen = $false
        Get-Pet | Stop-Process -Force -ErrorAction SilentlyContinue
      }
    }
    Start-Sleep -Seconds $IntervalSec
  }
} finally {
  $mutex.ReleaseMutex()
}

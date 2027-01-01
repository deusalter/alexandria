# Runs hidden while the Windows installer copies files so agent MCP helpers
# (Alexandria.exe running server\mcp\server.mjs inside the install folder)
# cannot restart and lock Alexandria.exe mid-update. Never touches an open
# Alexandria window or any other program.
param(
  [switch]$Once,
  [switch]$HasWindow
)

$cfgPath = Join-Path $PSScriptRoot 'guard-helpers.cfg'
if (-not (Test-Path -LiteralPath $cfgPath)) { exit 1 }

$cfg = @(Get-Content -LiteralPath $cfgPath -Encoding Unicode)
if ($cfg.Count -lt 3) { exit 1 }

$InstDir = [string]$cfg[0]
$RunFlag = [string]$cfg[1]
$SetupPid = 0
[void][int]::TryParse([string]$cfg[2], [ref]$SetupPid)

if ([string]::IsNullOrWhiteSpace($InstDir)) { exit 1 }

$prefix = $InstDir.TrimEnd('\') + '\'
$marker = Join-Path $InstDir '.alexandria-updating'
$oldExe = Join-Path $InstDir 'Alexandria.exe.old'
$oldAsar = Join-Path $InstDir 'resources\app.asar.old'
$searcher = New-Object System.Management.ManagementObjectSearcher(
  "SELECT ProcessId, ExecutablePath, CommandLine FROM Win32_Process WHERE Name = 'Alexandria.exe' OR Name = 'Alexandria.exe.old'"
)

if ($HasWindow) {
  try {
    foreach ($proc in $searcher.Get()) {
      $exe = [string]$proc['ExecutablePath']
      $CommandLine = [string]$proc['CommandLine']
      if ($exe -and $exe.StartsWith($prefix, [System.StringComparison]::OrdinalIgnoreCase) -and -not ($CommandLine -match 'server[\\/]mcp[\\/]server[.]mjs')) {
        exit 0
      }
    }
  } catch {}
  exit 1
}

function Stop-Helpers {
  try {
    foreach ($proc in $searcher.Get()) {
      $exe = [string]$proc['ExecutablePath']
      $CommandLine = [string]$proc['CommandLine']
      if ($exe -and $exe.StartsWith($prefix, [System.StringComparison]::OrdinalIgnoreCase) -and $CommandLine -match 'server[\\/]mcp[\\/]server[.]mjs') {
        try {
          Stop-Process -Id ([int]$proc['ProcessId']) -Force -ErrorAction SilentlyContinue
        } catch {}
      }
    }
  } catch {}
  foreach ($stale in @($oldExe, $oldAsar)) {
    if (Test-Path -LiteralPath $stale) {
      Remove-Item -LiteralPath $stale -Force -ErrorAction SilentlyContinue
    }
  }
}

if ($Once) {
  Stop-Helpers
  exit 0
}

if ([string]::IsNullOrWhiteSpace($RunFlag) -or $SetupPid -le 0) { exit 0 }

$deadline = [DateTime]::UtcNow.AddMinutes(15)
while ([DateTime]::UtcNow -lt $deadline) {
  if (-not (Test-Path -LiteralPath $RunFlag)) { break }
  try {
    $null = Get-Process -Id $SetupPid -ErrorAction Stop
  } catch {
    break
  }
  if ((Test-Path -LiteralPath $InstDir) -and -not (Test-Path -LiteralPath $marker)) {
    try {
      Set-Content -LiteralPath $marker -Value $SetupPid -Encoding Ascii -ErrorAction SilentlyContinue
    } catch {}
  }
  Stop-Helpers
  Start-Sleep -Milliseconds 40
}

Remove-Item -LiteralPath $marker -Force -ErrorAction SilentlyContinue

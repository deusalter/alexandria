# Runs hidden while the Windows installer copies files so agent MCP helpers
# (Alexandria.exe running server\mcp\server.mjs inside the install folder)
# cannot restart and lock Alexandria.exe mid-update. Never touches an open
# Alexandria window or any other program.
param(
  [string]$Cfg,
  [switch]$Once,
  [switch]$HasWindow
)

$cfgPath = if ($Cfg) { $Cfg } else { Join-Path $PSScriptRoot 'guard-helpers.cfg' }
if (-not (Test-Path -LiteralPath $cfgPath)) { exit 1 }

$lines = @([System.IO.File]::ReadAllLines($cfgPath, [System.Text.Encoding]::Unicode))
if ($lines.Count -lt 3) { exit 1 }

$InstDir = ([string]$lines[0]).Trim().TrimStart([char]0xFEFF)
$RunFlag = ([string]$lines[1]).Trim()
$SetupPid = 0
[void][int]::TryParse(([string]$lines[2]).Trim(), [ref]$SetupPid)

if ([string]::IsNullOrWhiteSpace($InstDir)) { exit 1 }

$prefix = $InstDir.TrimEnd('\') + '\'
$marker = Join-Path $InstDir '.alexandria-updating'

function Get-AlexProcesses {
  @(Get-CimInstance -ClassName Win32_Process -Filter "Name = 'Alexandria.exe' OR Name = 'Alexandria.exe.old'" -ErrorAction Stop)
}

if ($HasWindow) {
  try {
    foreach ($proc in (Get-AlexProcesses)) {
      try {
        $exe = [string]$proc.ExecutablePath
        if (-not $exe) { $exe = [string]$proc.Path }
        $CommandLine = [string]$proc.CommandLine
        if (-not $exe -or -not $exe.StartsWith($prefix, [System.StringComparison]::OrdinalIgnoreCase)) { continue }
        if ($CommandLine -match 'server[\\/]mcp[\\/]server[.]mjs') { continue }
        if ([string]::IsNullOrWhiteSpace($CommandLine)) {
          $live = Get-Process -Id ([int]$proc.ProcessId) -ErrorAction SilentlyContinue
          if (-not $live -or $live.MainWindowHandle -eq [IntPtr]::Zero) { continue }
        }
        exit 0
      } catch {
        continue
      }
    }
    exit 2
  } catch {
    exit 1
  }
}

function Stop-Helpers {
  try {
    foreach ($proc in (Get-AlexProcesses)) {
      try {
        $exe = [string]$proc.ExecutablePath
        if (-not $exe) { $exe = [string]$proc.Path }
        $CommandLine = [string]$proc.CommandLine
        if ($exe -and $exe.StartsWith($prefix, [System.StringComparison]::OrdinalIgnoreCase) -and $CommandLine -match 'server[\\/]mcp[\\/]server[.]mjs') {
          Stop-Process -Id ([int]$proc.ProcessId) -Force -ErrorAction SilentlyContinue
        }
      } catch {}
    }
  } catch {}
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

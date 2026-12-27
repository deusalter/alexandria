# Clicks through the installer's ordinary window as a person would, taking what is offered, and writes down every window it shows.
param([string]$setup, [string]$rest)
Add-Type @"
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class W {
  public delegate bool P(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(P p, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h, P p, IntPtr l);
  [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr h, out int pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr h);
  [DllImport("user32.dll")] public static extern int GetDlgCtrlID(IntPtr h);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, int m, IntPtr w, IntPtr l);
  public static string Text(IntPtr h) { var s = new StringBuilder(2048); GetWindowText(h, s, 2048); return s.ToString(); }
  public static List<IntPtr> Tops(int pid) { var r = new List<IntPtr>(); EnumWindows((h, l) => { int p; GetWindowThreadProcessId(h, out p); if (p == pid && IsWindowVisible(h)) r.Add(h); return true; }, IntPtr.Zero); return r; }
  public static List<IntPtr> Kids(IntPtr h) { var r = new List<IntPtr>(); EnumChildWindows(h, (c, l) => { r.Add(c); return true; }, IntPtr.Zero); return r; }
}
"@
if ($rest) { $p = Start-Process -FilePath $setup -ArgumentList $rest -PassThru } else { $p = Start-Process -FilePath $setup -PassThru }
$null = $p.Handle
$seen = @{}; $retries = 0
$end = (Get-Date).AddMinutes(5)
while (-not $p.HasExited -and (Get-Date) -lt $end) {
  Start-Sleep -Milliseconds 900
  foreach ($win in [W]::Tops($p.Id)) {
    $kids = [W]::Kids($win) | Where-Object { [W]::IsWindowVisible($_) }
    $words = @($kids | ForEach-Object { [W]::Text($_) } | Where-Object { $_.Trim() }) -join ' | '
    $sig = "[$([W]::Text($win))] $words"
    if (-not $seen.ContainsKey($sig)) { $seen[$sig] = 1; Write-Output ($sig -replace '\s+', ' ') }
    $button = @{}; foreach ($k in $kids) { if ([W]::IsWindowEnabled($k)) { $button[[W]::GetDlgCtrlID($k)] = $k } }
    $go = $null
    if ($button.ContainsKey(1)) { $go = $button[1] }                                      # Next, Install, Finish, OK
    elseif ($button.ContainsKey(4)) { $retries++; $go = $button[[int]$(if ($retries -lt 3) { 4 } else { 2 })] } # Retry, then Cancel
    if ($go) { [void][W]::PostMessage($go, 0x00F5, [IntPtr]0, [IntPtr]0) }
  }
}
if ($p.HasExited) { Write-Output "exit $($p.ExitCode)" } else { Write-Output 'STILL OPEN after five minutes'; $p.Kill() }

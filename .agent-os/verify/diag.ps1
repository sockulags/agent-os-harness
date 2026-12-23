
$ErrorActionPreference = "Continue"
([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
(Get-ItemProperty "HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\*" -ErrorAction SilentlyContinue | Where-Object { $_.name -like "*WebView2*" }) | Format-List name, pv
foreach ($try in @("--remote-debugging-port=0", "--remote-debugging-port=9333 --remote-allow-origins=*")) {
  $work = Join-Path $env:RUNNER_TEMP ("diag" + [Guid]::NewGuid().ToString("N").Substring(0,6))
  New-Item -ItemType Directory "$work\home", "$work\window" | Out-Null
  $env:HARNESS_HOME = "$work\home"; $env:WEBVIEW2_USER_DATA_FOLDER = "$work\window"; $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = $try
  $app = Start-Process target\debug\harness-desktop.exe -PassThru -RedirectStandardError "$work\err.txt" -RedirectStandardOutput "$work\out.txt"
  Start-Sleep 20
  "== $try exited: $($app.HasExited)"
  Get-Content "$work\err.txt", "$work\out.txt"
  Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Select-Object -First 3 -ExpandProperty CommandLine
  Get-ChildItem "$work\window" -Depth 1 | Select-Object -ExpandProperty FullName
  Get-ChildItem -Recurse "$work" -Filter "DevTools*" | Select-Object -ExpandProperty FullName
  Get-ChildItem "$env:LOCALAPPDATA" -Recurse -Filter "DevToolsActivePort" -ErrorAction SilentlyContinue | Select-Object -ExpandProperty FullName
  try { (Invoke-WebRequest http://127.0.0.1:9333/json/version -UseBasicParsing -TimeoutSec 5).Content } catch { "$_" }
  Get-ChildItem "$work\home" | Select-Object -ExpandProperty Name
  Stop-Process -Id $app.Id -Force; Start-Sleep 3
}
exit 0

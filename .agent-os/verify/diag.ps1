
$ErrorActionPreference = "Continue"
foreach ($try in @("policy", "basic user")) {
  $work = Join-Path $env:RUNNER_TEMP ("diag" + [Guid]::NewGuid().ToString("N").Substring(0,6))
  New-Item -ItemType Directory "$work\home", "$work\window" | Out-Null
  $env:HARNESS_HOME = "$work\home"; $env:WEBVIEW2_USER_DATA_FOLDER = "$work\window"; $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=0"
  $exe = Resolve-Path target\debug\harness-desktop.exe
  if ($try -eq "policy") { Start-Process $exe } else {
    Remove-Item "HKLM:\SOFTWARE\Policies\Microsoft\Edge\WebView2\AdditionalBrowserArguments" -Recurse
    runas /trustlevel:0x20000 "$exe"
  }
  Start-Sleep 15
  "== $try"
  (Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Select-Object -First 1 -ExpandProperty CommandLine) -replace ' --', "`n--"
  Get-ChildItem -Recurse "$work" -Filter "DevTools*" | Select-Object -ExpandProperty FullName
  Get-Process harness-desktop -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep 3
}
New-Item -Path "HKLM:\SOFTWARE\Policies\Microsoft\Edge\WebView2\AdditionalBrowserArguments" -Force | Out-Null
Set-ItemProperty -Path "HKLM:\SOFTWARE\Policies\Microsoft\Edge\WebView2\AdditionalBrowserArguments" -Name "harness-desktop.exe" -Value "--remote-debugging-port=0"
exit 0

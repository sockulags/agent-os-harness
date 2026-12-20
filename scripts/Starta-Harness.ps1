[CmdletBinding()]
param(
    [ValidateSet('Start','Check','Status','Dashboard')]
    [string] $Action = 'Start',
    [ValidateSet('agents','checks','all','manual')]
    [string] $Mode = 'all',
    [switch] $FewerGitWorkers
)
$ErrorActionPreference = 'Stop'
if ([Environment]::OSVersion.Platform -ne 'Win32NT' -or ![Environment]::Is64BitOperatingSystem) {
    throw 'Windows x64 required'
}
$app = Join-Path $PSScriptRoot 'harness-desktop.exe'
$bin = Join-Path $PSScriptRoot 'CrabOS-1.1.1'
$crab = Join-Path $bin 'crab.exe'
if ((Get-FileHash -LiteralPath $app -Algorithm SHA256).Hash -ne '03221ab684a9b45372b23859df988ecfaf62abfb12f3cf565613ebe49399a51b') {
    throw 'Unexpected Harness executable. Download a clean copy.'
}
if ((Get-FileHash -LiteralPath $crab -Algorithm SHA256).Hash -ne '602a41ac73326550d9df8ae962afcd508d3027be043e5667156b26dab03472cf') {
    throw 'Unexpected CrabOS executable. Download a clean copy.'
}
$profileRoot = Join-Path $env:LOCALAPPDATA 'Harness-CrabOS-Preview'
$vars = @('HARNESS_HOME','HARNESS_CRAB_EXE','HARNESS_CRAB_MODE','CRAB_HOME','Path')
$saved = @{}
foreach ($key in $vars) { $saved[$key] = [Environment]::GetEnvironmentVariable($key,'Process') }
try {
    $env:HARNESS_HOME = Join-Path $profileRoot 'harness'
    if ($FewerGitWorkers) {
        $env:HARNESS_HOME = Join-Path $profileRoot 'harness-light'
    }
    $env:CRAB_HOME = Join-Path $profileRoot 'queue'
    $env:HARNESS_CRAB_EXE = $crab
    $env:HARNESS_CRAB_MODE = $Mode
    $env:Path = "$bin;$env:Path"
    if ((& $crab --version) -ne 'crab 1.1.1') { throw 'Wrong version' }
    if ($Action -eq 'Check') {
        $test = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString() + '.txt')
        try {
            $process = Start-Process -FilePath $app -WorkingDirectory $PSScriptRoot -ArgumentList ('--self-check "' + $test + '"') -PassThru
            if (!$process.WaitForExit(60000) -or $process.ExitCode -ne 0 -or
                (Get-Content -LiteralPath $test -Raw).Trim() -ne '0.11.1') { throw 'Harness self-check failed' }
            Write-Output 'OK. Harness commit 59fedb9 and CrabOS 1.1.1'
        } finally {
            if (Test-Path -LiteralPath $test) { Remove-Item -LiteralPath $test }
        }
        return
    }
    [IO.Directory]::CreateDirectory($env:HARNESS_HOME) | Out-Null
    if (!(Test-Path -LiteralPath (Join-Path $env:CRAB_HOME 'agents/jobs.json'))) {
        & $crab --agents limit 4
        if ($LASTEXITCODE) { throw 'Cannot set preview agent capacity' }
    }
    if (!(Test-Path -LiteralPath (Join-Path $env:CRAB_HOME 'jobs.json'))) {
        & $crab reserve 2048 --defer-cpu 85
        if ($LASTEXITCODE) { throw 'Cannot reserve CPU and RAM' }
    }
    if ($Action -eq 'Status') {
        & $crab status --include-agents
        if ($LASTEXITCODE) { throw 'Status failed' }
        return
    }
    if ($Action -eq 'Dashboard') {
        & $crab dashboard
        return
    }
    if ($FewerGitWorkers) {
        $file = Join-Path $env:HARNESS_HOME 'settings.json'
        if (!(Test-Path -LiteralPath $file)) {
            $bytes = [Text.Encoding]::UTF8.GetBytes('{"threads":{"concurrentCheckoutWorkers":1}}')
            $stream = [IO.File]::Open($file, 'CreateNew', 'Write', 'None')
            try { $stream.Write($bytes, 0, $bytes.Length) } finally { $stream.Dispose() }
        }
        $settings = Get-Content -Raw -LiteralPath $file -Encoding UTF8 | ConvertFrom-Json
        if ($settings.threads.concurrentCheckoutWorkers -ne 1) {
            throw 'The separate harness-light profile was customized. No settings were changed.'
        }
    }
    Write-Output "Managed mode $Mode. Profile $env:HARNESS_HOME"
    Start-Process -FilePath $app -WorkingDirectory $PSScriptRoot
} finally {
    foreach ($key in $vars) { [Environment]::SetEnvironmentVariable($key,$saved[$key],'Process') }
}

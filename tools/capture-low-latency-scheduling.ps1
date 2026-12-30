param(
    [ValidateRange(1, 3)] [int]$Runs = 1,
    [string]$OutputDirectory = ''
)
$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$principal = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
if (!$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Open PowerShell as Administrator to capture Windows scheduling events. No trace was started.'
}
$wpr = Join-Path $env:WINDIR 'System32/wpr.exe'
if (!(Test-Path -LiteralPath $wpr)) { throw 'Windows Performance Recorder is unavailable.' }
if (!$OutputDirectory) {
    $OutputDirectory = Join-Path $repoRoot ('output/review/deadline-scheduling-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
}
$directory = [IO.Path]::GetFullPath($OutputDirectory)
if (Test-Path -LiteralPath $directory) { throw 'Use a new output directory to preserve previous evidence.' }
$app = Join-Path $repoRoot 'build/OpenStudio_artefacts/Release/OpenStudio.exe'
if (!(Test-Path -LiteralPath $app)) { throw 'Complete the Release build first.' }
if (Get-Process -Name MSBuild,cl,link,OpenStudio -ErrorAction SilentlyContinue) {
    throw 'Finish any build and close OpenStudio before the quiet scheduling capture. No trace was started.'
}
New-Item -ItemType Directory -Path $directory | Out-Null
$log = Join-Path $directory 'recorder.log'
$trace = Join-Path $directory 'scheduling.etl'
$status = & $wpr -status 2>&1 | Out-String
$status | Set-Content -LiteralPath $log
# Fail closed for active recordings or an unrecognised/localised response.
# Never cancel another application's WPR session.
if ($status -notmatch 'WPR is not recording') {
    throw 'Another Windows trace may be running. It was left untouched; see recorder.log.'
}
# Keep the symbols that belong to this capture even if a later build replaces
# Release output. Never symbolise an older trace with the current build's PDB.
$binaryDirectory = Join-Path $directory 'binary'
New-Item -ItemType Directory -Path $binaryDirectory | Out-Null
$binaryIdentity = (Get-FileHash -LiteralPath $app -Algorithm SHA256).Hash
Copy-Item -LiteralPath $app -Destination $binaryDirectory
$symbols = [IO.Path]::ChangeExtension($app, '.pdb')
if (Test-Path -LiteralPath $symbols) { Copy-Item -LiteralPath $symbols -Destination $binaryDirectory }
if ((Get-FileHash -LiteralPath (Join-Path $binaryDirectory 'OpenStudio.exe') -Algorithm SHA256).Hash -ne $binaryIdentity) {
    throw 'The executable changed while preserving trace symbols. No trace was started.'
}
$started = $false
try {
    $startResult = & $wpr -start GeneralProfile -start Audio -filemode 2>&1
    $startCode = $LASTEXITCODE
    $startResult | Add-Content -LiteralPath $log
    if ($startCode -ne 0) { throw "Windows could not start the trace (exit $startCode)." }
    $started = $true
    # Device-free fixtures only: no application window, user project, ASIO
    # device, recording input, or persistent audio setting is opened/changed.
    & (Join-Path $PSScriptRoot 'run-low-latency-review.ps1') -Configuration Release `
        -Runs $Runs -TraceDeadlineJobs -TraceColdStart -OutputDirectory (Join-Path $directory 'cold')
    & (Join-Path $PSScriptRoot 'run-low-latency-review.ps1') -Configuration Release `
        -Runs $Runs -TraceDeadlineJobs -OutputDirectory (Join-Path $directory 'steady')
    foreach ($phase in @('cold', 'steady')) {
        $manifest = Get-Content -Raw -LiteralPath (Join-Path $directory "$phase/qualification.json") | ConvertFrom-Json
        if ($manifest.executableSha256 -ne $binaryIdentity) {
            throw 'The executable changed during scheduling capture. Preserve the trace as exploratory evidence only.'
        }
    }
} finally {
    if ($started) {
        $stopResult = & $wpr -stop $trace 2>&1
        $stopCode = $LASTEXITCODE
        $stopResult | Add-Content -LiteralPath $log
        if ($stopCode -ne 0 -or !(Test-Path -LiteralPath $trace)) {
            throw "Windows could not save the trace (exit $stopCode). Inspect recorder.log before starting another recording."
        }
    }
}
@{ executableSha256 = $binaryIdentity; runs = $Runs; timing = 'diagnostic_only';
   hardwareAndListening = 'not_asserted'; symbolsPreserved = (Test-Path -LiteralPath $symbols) } |
    ConvertTo-Json | Set-Content -Encoding UTF8 -LiteralPath (Join-Path $directory 'capture.json')
Write-Host "Scheduling trace saved locally: $trace"
Write-Host 'This is diagnostic evidence; tracing does not qualify deadline performance.'

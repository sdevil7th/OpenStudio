param(
    [string]$AppPath = 'build/OpenStudio_artefacts/Release/OpenStudio.exe',
    [string]$Output = 'output/review/packaged-scrolling-20261114/baseline',
    [int]$Port = 9337,
    [switch]$VerticalProfile,
    [switch]$TimingOnly,
    [switch]$RetiredHeap,
    [switch]$MemoryChecksOnly,
    [switch]$AllocationProfile,
    [ValidateRange(0, 720)][double]$MemorySoakMinutes = 0,
    [ValidateSet('shared', 'unique', 'midi', 'mixed')][string]$SessionFixture = 'shared'
)
$ErrorActionPreference = 'Stop'
if ($AllocationProfile -and ($SessionFixture -ne 'mixed' -or $MemorySoakMinutes -gt 0 -or $MemoryChecksOnly -or $RetiredHeap)) {
    throw 'AllocationProfile requires the mixed fixture without endurance/short-path switches.'
}
if ($MemorySoakMinutes -gt 0 -and ($SessionFixture -ne 'mixed' -or $MemoryChecksOnly -or $RetiredHeap)) {
    throw 'MemorySoakMinutes requires the mixed fixture without short-path switches.'
}
$app = (Resolve-Path -LiteralPath $AppPath).Path
if (![Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($app)).Contains('--ui-performance-review')) {
    throw 'Rebuild the app with the explicit hardware-free UI review mode first.'
}
if ($MemorySoakMinutes -gt 0 -and ![Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($app)).Contains('--ui-review-timeout-seconds')) {
    throw 'Rebuild the app with the bounded endurance-review watchdog first.'
}
if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) { throw 'The review port is occupied.' }
$outputPath = [IO.Path]::GetFullPath((Join-Path (Get-Location).Path $Output))
New-Item -ItemType Directory -Force -Path $outputPath | Out-Null
$previousArgs = $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS
$previousProfile = $env:WEBVIEW2_USER_DATA_FOLDER
$previousPackaged = $env:OPENSTUDIO_FORCE_PACKAGED_UI
$owned = $null
try {
    # Isolated browser preferences; no saved projects, input devices or Vite.
    $env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $outputPath ('profile-' + [guid]::NewGuid().ToString('N'))
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=$Port"
    $env:OPENSTUDIO_FORCE_PACKAGED_UI = '1'
    Import-Module (Join-Path $PSScriptRoot 'OwnedDesktopProcess.psm1') -Force
    $appArguments = @('--ui-performance-review', '--report', (Join-Path $outputPath 'app.json'))
    if ($MemorySoakMinutes -gt 0) { $appArguments += @('--ui-review-timeout-seconds', [string]([int][Math]::Ceiling($MemorySoakMinutes * 60) + 300)) }
    $owned = Start-OwnedDesktopProcess -FilePath $app -ArgumentList $appArguments
    $extraArguments = @()
    if ($VerticalProfile) { $extraArguments += '--vertical-profile' }
    if ($TimingOnly) { $extraArguments += '--timing-only' }
    if ($RetiredHeap) { $extraArguments += '--retired-heap' }
    if ($MemoryChecksOnly) { $extraArguments += '--memory-checks-only' }
    if ($AllocationProfile) { $extraArguments += '--allocation-profile' }
    if ($MemorySoakMinutes -gt 0) { $extraArguments += @('--memory-soak-minutes', $MemorySoakMinutes.ToString([Globalization.CultureInfo]::InvariantCulture)) }
    $extraArguments += @('--session-fixture', $SessionFixture)
    & node (Join-Path $PSScriptRoot 'packaged-scrolling-review.mjs') --port $Port --output $outputPath --app $app @extraArguments
    if ($LASTEXITCODE -ne 0) { throw 'Packaged scrolling review failed; inspect its report.' }
} finally {
    if ($null -ne $owned) { $owned.Dispose() }
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = $previousArgs
    $env:WEBVIEW2_USER_DATA_FOLDER = $previousProfile
    $env:OPENSTUDIO_FORCE_PACKAGED_UI = $previousPackaged
}

param(
    [string]$AppPath = 'build/OpenStudio_artefacts/Debug/OpenStudio.exe',
    [string]$Output = 'output/playwright/voice-cloning-20261116',
    [Parameter(Mandatory=$true)][string]$Reference,
    [int]$Port = 9337
)
$ErrorActionPreference = 'Stop'
if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) { throw 'Review port is occupied.' }
$app = (Resolve-Path -LiteralPath $AppPath).Path
$referencePath = (Resolve-Path -LiteralPath $Reference).Path
$reviewOutput = [IO.Path]::GetFullPath((Join-Path (Get-Location).Path $Output))
New-Item -ItemType Directory -Force -Path $reviewOutput | Out-Null
$previousArgs = $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS
$previousProfile = $env:WEBVIEW2_USER_DATA_FOLDER
$previousPackaged = $env:OPENSTUDIO_FORCE_PACKAGED_UI
$owned = $null
try {
    Import-Module (Join-Path $PSScriptRoot 'OwnedDesktopProcess.psm1') -Force
    foreach ($phase in @('initial','recall')) {
        $env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $reviewOutput ('profile-' + [guid]::NewGuid().ToString('N'))
        $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=$Port"
        $env:OPENSTUDIO_FORCE_PACKAGED_UI = '1'
        $owned = Start-OwnedDesktopProcess -FilePath $app -ArgumentList @('--ui-performance-review', '--report', (Join-Path $reviewOutput ($phase + '-app.json')))
        & node (Join-Path $PSScriptRoot 'voice-cloning-ui-review.mjs') --phase $phase --port $Port --app $app --output $reviewOutput --reference $referencePath
        if ($LASTEXITCODE -ne 0) { throw ('Packaged cloning UI review failed: ' + $phase) }
        if(-not $owned.WaitForExit(15000)){throw 'Review app did not exit normally.'}
        $owned.Dispose(); $owned = $null
    }
} finally {
    if ($null -ne $owned) { $owned.Dispose() }
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = $previousArgs
    $env:WEBVIEW2_USER_DATA_FOLDER = $previousProfile
    $env:OPENSTUDIO_FORCE_PACKAGED_UI = $previousPackaged
}

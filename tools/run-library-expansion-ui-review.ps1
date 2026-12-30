param(
    [string]$AppPath = 'build/OpenStudio_artefacts/Release/OpenStudio.exe',
    [Parameter(Mandatory=$true)][string]$SourceAudio,
    [string]$Output = 'output/playwright/library-expansion-20261116',
    [int]$Port = 9337
)
$ErrorActionPreference = 'Stop'
if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) { throw 'Review port is occupied.' }
$app = (Resolve-Path -LiteralPath $AppPath).Path
$source = (Resolve-Path -LiteralPath $SourceAudio).Path
$reviewOutput = [IO.Path]::GetFullPath((Join-Path (Get-Location).Path $Output))
New-Item -ItemType Directory -Force -Path $reviewOutput | Out-Null
$previousArgs = $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS
$previousProfile = $env:WEBVIEW2_USER_DATA_FOLDER
$previousPackaged = $env:OPENSTUDIO_FORCE_PACKAGED_UI
$previousCatalog = $env:OPENSTUDIO_LIBRARY_CATALOG_PATH
$owned = $null
try {
    $env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $reviewOutput ('profile-' + [guid]::NewGuid().ToString('N'))
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=$Port"
    $env:OPENSTUDIO_FORCE_PACKAGED_UI = '1'
    $env:OPENSTUDIO_LIBRARY_CATALOG_PATH = Join-Path $reviewOutput ('catalog-' + [guid]::NewGuid().ToString('N') + '.json')
    Import-Module (Join-Path $PSScriptRoot 'OwnedDesktopProcess.psm1') -Force
    foreach ($phase in @('initial','restart')) {
        $env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $reviewOutput ('profile-' + [guid]::NewGuid().ToString('N'))
        $owned = Start-OwnedDesktopProcess -FilePath $app -ArgumentList @('--ui-performance-review', '--report', (Join-Path $reviewOutput ('app-' + $phase + '.json')))
        & node (Join-Path $PSScriptRoot 'library-expansion-ui-review.mjs') --port $Port --app $app --source $source --output $reviewOutput --phase $phase --catalog $env:OPENSTUDIO_LIBRARY_CATALOG_PATH
        if ($LASTEXITCODE -ne 0) { throw ('Packaged library expansion UI review failed: ' + $phase) }
        $owned.Dispose(); $owned = $null
        Start-Sleep -Milliseconds 400
    }
} finally {
    if ($null -ne $owned) { $owned.Dispose() }
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = $previousArgs
    $env:WEBVIEW2_USER_DATA_FOLDER = $previousProfile
    $env:OPENSTUDIO_FORCE_PACKAGED_UI = $previousPackaged
    $env:OPENSTUDIO_LIBRARY_CATALOG_PATH = $previousCatalog
}

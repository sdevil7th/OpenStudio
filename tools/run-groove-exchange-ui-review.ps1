param(
    [string]$AppPath = 'build/OpenStudio_artefacts/Release/OpenStudio.exe',
    [Parameter(Mandatory=$true)][string]$SourceAudio,
    [string]$Output = 'output/review/groove-exchange-20261116/ui',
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
$owned = $null
try {
    $env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $reviewOutput ('profile-' + [guid]::NewGuid().ToString('N'))
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=$Port"
    $env:OPENSTUDIO_FORCE_PACKAGED_UI = '1'
    Import-Module (Join-Path $PSScriptRoot 'OwnedDesktopProcess.psm1') -Force
    $owned = Start-OwnedDesktopProcess -FilePath $app -ArgumentList @('--ui-performance-review', '--report', (Join-Path $reviewOutput 'app.json'))
    & node (Join-Path $PSScriptRoot 'groove-exchange-ui-review.mjs') --port $Port --app $app --source $source --output $reviewOutput
    if ($LASTEXITCODE -ne 0) { throw 'Packaged groove exchange UI review failed.' }
} finally {
    if ($null -ne $owned) { $owned.Dispose() }
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = $previousArgs
    $env:WEBVIEW2_USER_DATA_FOLDER = $previousProfile
    $env:OPENSTUDIO_FORCE_PACKAGED_UI = $previousPackaged
}

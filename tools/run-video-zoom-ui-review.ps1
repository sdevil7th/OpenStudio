param([string]$AppPath='build/OpenStudio_artefacts/Debug/OpenStudio.exe',[string]$Output='output/playwright/video-zoom-20261117',[Parameter(Mandatory=$true)][string]$Source,[int]$Port=9351,[switch]$Dense,[string]$DenseRecall,[string]$ThumbnailFixtures,[switch]$FormatsOnly)
$ErrorActionPreference='Stop'
if(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue){throw 'Review port is occupied.'}
$app=(Resolve-Path -LiteralPath $AppPath).Path
$sourcePath=(Resolve-Path -LiteralPath $Source).Path
$reviewOutput=[IO.Path]::GetFullPath((Join-Path (Get-Location).Path $Output))
New-Item -ItemType Directory -Force -Path $reviewOutput | Out-Null
$previousArgs=$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS;$previousProfile=$env:WEBVIEW2_USER_DATA_FOLDER;$previousPackaged=$env:OPENSTUDIO_FORCE_PACKAGED_UI
$owned=$null
try{
    Import-Module (Join-Path $PSScriptRoot 'OwnedDesktopProcess.psm1') -Force
    $env:WEBVIEW2_USER_DATA_FOLDER=Join-Path $reviewOutput ('profile-'+[guid]::NewGuid().ToString('N'))
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port='+$Port
    $env:OPENSTUDIO_FORCE_PACKAGED_UI='1'
    $appArgs=@('--ui-performance-review','--report',(Join-Path $reviewOutput 'app.json'))
    if($Dense -or $DenseRecall){$appArgs+=@('--ui-review-timeout-seconds','360')}
    $owned=Start-OwnedDesktopProcess -FilePath $app -ArgumentList $appArgs
    $reviewScript=if($Dense -or $DenseRecall -or $FormatsOnly){'dense-video-timeline-review.mjs'}else{'video-zoom-ui-review.mjs'}
    $reviewArgs=@('--port',$Port,'--app',$app,'--output',$reviewOutput,'--source',$sourcePath)
    if($DenseRecall){$reviewArgs+=@('--recall',(Resolve-Path -LiteralPath $DenseRecall).Path);if($Dense){$reviewArgs+='--full-recall'}}
    if($ThumbnailFixtures){$reviewArgs+=@('--fixtures',(Resolve-Path -LiteralPath $ThumbnailFixtures).Path)}
    if($FormatsOnly){if(!$ThumbnailFixtures){throw 'Provide the explicit format fixtures.'};$reviewArgs+='--formats-only'}
    & node (Join-Path $PSScriptRoot $reviewScript) @reviewArgs
    if($LASTEXITCODE -ne 0){throw 'Packaged video zoom review failed.'}
    if(-not $owned.WaitForExit(15000)){throw 'Review app did not exit normally.'}
}finally{
    if($owned){$owned.Dispose()}
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=$previousArgs;$env:WEBVIEW2_USER_DATA_FOLDER=$previousProfile;$env:OPENSTUDIO_FORCE_PACKAGED_UI=$previousPackaged
}

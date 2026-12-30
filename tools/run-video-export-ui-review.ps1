param([string]$AppPath='build/OpenStudio_artefacts/Debug/OpenStudio.exe',[string]$Output='output/playwright/video-export-20261117',[Parameter(Mandatory=$true)][string]$Source,[string]$Hevc50Source,[int]$Port=9351,[switch]$DisplayGeometry,[switch]$Hdr10,[switch]$Hdr10Edit,[switch]$Hdr10Motion,[switch]$LongEdited,[string]$MinuteDeliveryParent,[switch]$ExpectMinuteRejection)
$ErrorActionPreference='Stop'
if(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue){throw 'Review port is occupied.'}
if($Hdr10Motion -and (Get-Process -Name OpenStudio -ErrorAction SilentlyContinue)){throw 'Skip active playback review while another OpenStudio instance is open.'}
$app=(Resolve-Path -LiteralPath $AppPath).Path
$sourcePath=(Resolve-Path -LiteralPath $Source).Path
$reviewOutput=if([IO.Path]::IsPathRooted($Output)){[IO.Path]::GetFullPath($Output)}else{[IO.Path]::GetFullPath((Join-Path (Get-Location).Path $Output))}
New-Item -ItemType Directory -Force -Path $reviewOutput | Out-Null
$previousArgs=$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS;$previousProfile=$env:WEBVIEW2_USER_DATA_FOLDER;$previousPackaged=$env:OPENSTUDIO_FORCE_PACKAGED_UI
$owned=$null
try{
    Import-Module (Join-Path $PSScriptRoot 'OwnedDesktopProcess.psm1') -Force
    $env:WEBVIEW2_USER_DATA_FOLDER=Join-Path $reviewOutput ('profile-'+[guid]::NewGuid().ToString('N'))
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port='+$Port
    $env:OPENSTUDIO_FORCE_PACKAGED_UI='1'
    $appArgs=@()
    if(-not $Hdr10Motion){$appArgs+=@('--ui-performance-review','--report',(Join-Path $reviewOutput 'app.json'))}
    if($LongEdited -or $MinuteDeliveryParent){$appArgs+=@('--ui-review-timeout-seconds','1100')}
    $owned=Start-OwnedDesktopProcess -FilePath $app -ArgumentList $appArgs
    $reviewArgs=@('--port',$Port,'--app',$app,'--output',$reviewOutput,'--source',$sourcePath)
    if($Hevc50Source){$reviewArgs+=@('--hevc50',(Resolve-Path -LiteralPath $Hevc50Source).Path)}
    if($DisplayGeometry){$reviewArgs+='--display-geometry'}
    if($Hdr10){$reviewArgs+='--hdr10'}
    if($Hdr10Edit){$reviewArgs+='--hdr10-edit'}
    if($Hdr10Motion){$reviewArgs+='--hdr10-motion'}
    if($LongEdited){$reviewArgs+='--long-edited'}
    if($MinuteDeliveryParent){
        $reviewArgs+=@('--minute-delivery',(Get-Item -LiteralPath $MinuteDeliveryParent -ErrorAction Stop).FullName)
        if($ExpectMinuteRejection){$reviewArgs+='--expect-space-rejection'}
    }
    & node (Join-Path $PSScriptRoot 'video-export-ui-review.mjs') @reviewArgs
    if($LASTEXITCODE -ne 0){throw 'Packaged linked-video UI review failed.'}
    if(-not $owned.WaitForExit(15000)){throw 'Review app did not exit normally.'}
}finally{
    if($owned){$owned.Dispose()}
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=$previousArgs;$env:WEBVIEW2_USER_DATA_FOLDER=$previousProfile;$env:OPENSTUDIO_FORCE_PACKAGED_UI=$previousPackaged
}

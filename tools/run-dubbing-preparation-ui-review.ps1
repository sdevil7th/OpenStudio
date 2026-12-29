param([string]$AppPath='build/OpenStudio_artefacts/Debug/OpenStudio.exe',[string]$Output='output/playwright/dubbing-preparation-20261117',[int]$Port=9351,[string]$WarmBatchArtificialReference,[switch]$TranslationOnly,[switch]$Multilingual)
$ErrorActionPreference='Stop'
if(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue){throw 'Review port is occupied.'}
$app=(Resolve-Path -LiteralPath $AppPath).Path
$reviewOutput=[IO.Path]::GetFullPath((Join-Path (Get-Location).Path $Output))
New-Item -ItemType Directory -Force -Path $reviewOutput | Out-Null
$previousArgs=$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS;$previousProfile=$env:WEBVIEW2_USER_DATA_FOLDER;$previousPackaged=$env:OPENSTUDIO_FORCE_PACKAGED_UI
$owned=$null
try{
    Import-Module (Join-Path $PSScriptRoot 'OwnedDesktopProcess.psm1') -Force
    $phases=if($TranslationOnly){@('translation')}elseif($WarmBatchArtificialReference){@('warm-batch')}else{@('initial','recall')}
    foreach($phase in $phases){
        $env:WEBVIEW2_USER_DATA_FOLDER=Join-Path $reviewOutput ('profile-'+[guid]::NewGuid().ToString('N'))
        $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port='+$Port
        $env:OPENSTUDIO_FORCE_PACKAGED_UI='1'
        $owned=Start-OwnedDesktopProcess -FilePath $app -ArgumentList @('--ui-performance-review','--report',(Join-Path $reviewOutput ($phase+'-app.json')))
        if($WarmBatchArtificialReference){
            & node (Join-Path $PSScriptRoot 'warm-clone-bridge-check.mjs') --port $Port --app $app --output $reviewOutput --artificial-reference (Resolve-Path -LiteralPath $WarmBatchArtificialReference).Path
        }else{
            & node (Join-Path $PSScriptRoot 'dubbing-preparation-ui-review.mjs') --phase $phase --port $Port --app $app --output $reviewOutput --multilingual ([int][bool]$Multilingual)
        }
        if($LASTEXITCODE -ne 0){throw ('Packaged dubbing preparation review failed: '+$phase)}
        if(-not $owned.WaitForExit(15000)){throw 'Review app did not exit normally.'}
        $owned.Dispose();$owned=$null
    }
}finally{
    if($owned){$owned.Dispose()}
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=$previousArgs;$env:WEBVIEW2_USER_DATA_FOLDER=$previousProfile;$env:OPENSTUDIO_FORCE_PACKAGED_UI=$previousPackaged
}

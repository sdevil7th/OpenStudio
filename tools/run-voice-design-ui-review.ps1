param([string]$AppPath='build/OpenStudio_artefacts/Debug/OpenStudio.exe',[string]$Output='output/playwright/voice-design-20261117',[int]$Port=9351,[switch]$ResumeInitial,[ValidateSet('all','recall')][string]$Phase='all')
$ErrorActionPreference='Stop'
if(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue){throw 'Review port is occupied.'}
$app=(Resolve-Path -LiteralPath $AppPath).Path
$reviewOutput=[IO.Path]::GetFullPath((Join-Path (Get-Location).Path $Output))
New-Item -ItemType Directory -Force -Path $reviewOutput | Out-Null
$previousArgs=$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS;$previousProfile=$env:WEBVIEW2_USER_DATA_FOLDER;$previousPackaged=$env:OPENSTUDIO_FORCE_PACKAGED_UI
$owned=$null
try{
    Import-Module (Join-Path $PSScriptRoot 'OwnedDesktopProcess.psm1') -Force
    $phases=if($Phase -eq 'recall'){@('recall')}else{@('initial','recall')}
    foreach($reviewPhase in $phases){
        $env:WEBVIEW2_USER_DATA_FOLDER=Join-Path $reviewOutput ('profile-'+[guid]::NewGuid().ToString('N'))
        $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port='+$Port
        $env:OPENSTUDIO_FORCE_PACKAGED_UI='1'
        $owned=Start-OwnedDesktopProcess -FilePath $app -ArgumentList @('--ui-performance-review','--ui-review-timeout-seconds','4200','--report',(Join-Path $reviewOutput ($reviewPhase+'-app.json')))
        $reviewArgs=@('--phase',$reviewPhase,'--port',$Port,'--app',$app,'--output',$reviewOutput)
        if($ResumeInitial -and $reviewPhase -eq 'initial'){$reviewArgs+='--resume'}
        & node (Join-Path $PSScriptRoot 'voice-design-ui-review.mjs') @reviewArgs
        if($LASTEXITCODE -ne 0){throw ('Packaged voice design review failed: '+$reviewPhase)}
        if(-not $owned.WaitForExit(15000)){throw 'Review app did not exit normally.'}
        $owned.Dispose();$owned=$null
    }
}finally{
    if($owned){$owned.Dispose()}
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=$previousArgs;$env:WEBVIEW2_USER_DATA_FOLDER=$previousProfile;$env:OPENSTUDIO_FORCE_PACKAGED_UI=$previousPackaged
}

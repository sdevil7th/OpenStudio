param([string]$AppPath='build/OpenStudio_artefacts/Debug/OpenStudio.exe',[string]$Output='output/playwright/speech-p12-20261117',[int]$Port=9351,[switch]$DirectedSpeech,[switch]$StockWordControls,[switch]$MultilingualDesign,[switch]$RemainingDesignLanguages,[string]$AlignmentFixtures,[string]$ManualOverlapFixtures,[string]$Movie,[switch]$ConversationAlignment)
$ErrorActionPreference='Stop'
if($ConversationAlignment -and (!$ManualOverlapFixtures -or !$Movie)){throw 'The conversational movie check needs the retained human fixtures and the supplied movie.'}
if(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue){throw 'Review port is occupied.'}
$app=(Resolve-Path -LiteralPath $AppPath).Path
$reviewOutput=[IO.Path]::GetFullPath((Join-Path (Get-Location).Path $Output))
New-Item -ItemType Directory -Force -Path $reviewOutput | Out-Null
$previousArgs=$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS;$previousProfile=$env:WEBVIEW2_USER_DATA_FOLDER;$previousPackaged=$env:OPENSTUDIO_FORCE_PACKAGED_UI
$owned=$null
try{
    Import-Module (Join-Path $PSScriptRoot 'OwnedDesktopProcess.psm1') -Force
    $env:WEBVIEW2_USER_DATA_FOLDER=Join-Path $reviewOutput ('profile-'+[guid]::NewGuid().ToString('N'))
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-address=127.0.0.1 --remote-debugging-port='+$Port
    $env:OPENSTUDIO_FORCE_PACKAGED_UI='1'
    $appArgs=@('--ui-performance-review','--report',(Join-Path $reviewOutput 'app.json'))
    if($RemainingDesignLanguages){$appArgs+=@('--ui-review-timeout-seconds','1800')}
    if($ConversationAlignment){
        $owned=Start-OwnedDesktopProcess -FilePath $app
    }else{
        $owned=Start-OwnedDesktopProcess -FilePath $app -ArgumentList $appArgs
    }
    $testFile=if($ManualOverlapFixtures){'manual-overlap-ui-review.mjs'}elseif($AlignmentFixtures){'dialogue-alignment-ui-review.mjs'}elseif($DirectedSpeech -or $StockWordControls -or $MultilingualDesign -or $RemainingDesignLanguages){'directed-speech-ui-review.mjs'}else{'speech-controls-ui-review.mjs'}
    $testArgs=@('--port',$Port,'--app',$app,'--output',$reviewOutput)
    if($AlignmentFixtures){$testArgs+=@('--fixtures',(Resolve-Path -LiteralPath $AlignmentFixtures).Path)}
    if($ManualOverlapFixtures){$testArgs+=@('--fixtures',(Resolve-Path -LiteralPath $ManualOverlapFixtures).Path,'--source',(Resolve-Path -LiteralPath $Movie).Path)}
    if($ConversationAlignment){$testArgs+='--conversation'}
    if($MultilingualDesign){$testArgs+='--multilingual'}
    if($StockWordControls){$testArgs+='--stock-words'}
    if($RemainingDesignLanguages){$testArgs+='--remaining-languages'}
    & node (Join-Path $PSScriptRoot $testFile) @testArgs
    if($LASTEXITCODE -ne 0){throw 'Packaged speech controls UI review failed.'}
    if(-not $owned.WaitForExit(15000)){throw 'Review app did not exit normally.'}
}finally{
    if($owned){$owned.Dispose()}
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=$previousArgs;$env:WEBVIEW2_USER_DATA_FOLDER=$previousProfile;$env:OPENSTUDIO_FORCE_PACKAGED_UI=$previousPackaged
}

param([Parameter(Mandatory)][string]$Source,[string]$Output='output/playwright/actual-video-acceptance-20261117',[string]$AppPath='build/OpenStudio_artefacts/Debug/OpenStudio.exe',[int]$Port=9351,[switch]$H264,[switch]$BundledOnly,[switch]$Dub,[switch]$PlaybackOnly,[switch]$DevRun,[switch]$SourceClock,[string]$OverlapFixture,[switch]$StereoPair)
$ErrorActionPreference='Stop'
if($OverlapFixture -and ($Dub -or $PlaybackOnly -or $SourceClock)){throw 'The overlap workflow uses its own two-speaker dub after the full video edit checks.'}
if($StereoPair -and !$OverlapFixture){throw 'The stereo-pair test uses the two verified voices from -OverlapFixture.'}
if($OverlapFixture){$OverlapFixture=(Resolve-Path -LiteralPath $OverlapFixture).Path}
if(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue){throw 'Review port is occupied.'}
if($DevRun -and ($BundledOnly -or (Get-NetTCPConnection -LocalPort 5183 -State Listen -ErrorAction SilentlyContinue))){throw 'Development acceptance requires a free Vite port and the ordinary toolchain PATH.'}
$app=(Resolve-Path -LiteralPath $AppPath).Path
$sourcePath=(Resolve-Path -LiteralPath $Source).Path
$reviewOutput=[IO.Path]::GetFullPath((Join-Path (Get-Location).Path $Output))
New-Item -ItemType Directory -Force -Path $reviewOutput | Out-Null
$previousArgs=$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS;$previousProfile=$env:WEBVIEW2_USER_DATA_FOLDER;$previousPackaged=$env:OPENSTUDIO_FORCE_PACKAGED_UI
$previousPath=$env:PATH;$nodeExe=(Get-Command node -CommandType Application | Select-Object -First 1).Source
$owned=$null
try {
 Import-Module (Join-Path $PSScriptRoot 'OwnedDesktopProcess.psm1') -Force
 $env:WEBVIEW2_USER_DATA_FOLDER=Join-Path $reviewOutput ('profile-'+[guid]::NewGuid().ToString('N'))
 $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-address=127.0.0.1 --remote-debugging-port='+$Port
 if($DevRun){$env:OPENSTUDIO_FORCE_PACKAGED_UI=$null}else{$env:OPENSTUDIO_FORCE_PACKAGED_UI='1'}
 if($BundledOnly){$env:PATH="$env:SystemRoot/System32;$env:SystemRoot;$(Split-Path -Parent $nodeExe)"}
 # Normal startup: the user's existing audio device must actually run. The UI-only
 # offline review flag deliberately is not used for this acceptance pass.
 $reviewArguments=@('--port',$Port,'--app',$app,'--output',$reviewOutput,'--source',$sourcePath)
 if($DevRun){
   $python=(Get-Command python -CommandType Application | Select-Object -First 1).Source
   $owned=Start-OwnedDesktopProcess -FilePath $python -ArgumentList @('build.py','dev','--run')
   $reviewArguments+='--dev'
   # A normal clean Debug build compiles JUCE and the native engine before CDP exists.
   $deadline=[DateTime]::UtcNow.AddMinutes(45)
   do {
     if($owned.WaitForExit(250)){throw "Development build or launch exited before WebView startup."}
     if([DateTime]::UtcNow -gt $deadline){throw "Development build or launch timed out before WebView startup."}
     try {$pages=Invoke-RestMethod -Uri "http://127.0.0.1:$Port/json/list" -TimeoutSec 1 -ErrorAction Stop} catch {$pages=$null}
   } until($pages)
   $devApp=@(Get-CimInstance Win32_Process -Filter "Name='OpenStudio.exe'" | Where-Object { $_.ParentProcessId -eq $owned.Id -and $_.ExecutablePath -eq $app })
   if($devApp.Count -ne 1){throw 'The developer launcher did not own the expected Debug app.'}
   [ordered]@{command='python build.py dev --run';launcherId=$owned.Id;appPid=$devApp[0].ProcessId;appPath=$devApp[0].ExecutablePath;fileVersion=(Get-Item -LiteralPath $app).VersionInfo.FileVersion;appSha256=(Get-FileHash -LiteralPath $app -Algorithm SHA256).Hash} |
     ConvertTo-Json | Set-Content -LiteralPath (Join-Path $reviewOutput 'dev-launch.json') -Encoding utf8
 }else{
   $entry=Join-Path (Split-Path -Parent $app) 'webui/index.html'
   [ordered]@{appPath=$app;fileVersion=(Get-Item -LiteralPath $app).VersionInfo.FileVersion
     appSha256=(Get-FileHash -LiteralPath $app -Algorithm SHA256).Hash
     frontendIndexSha256=(Get-FileHash -LiteralPath $entry -Algorithm SHA256).Hash} |
     ConvertTo-Json | Set-Content -LiteralPath (Join-Path $reviewOutput 'packaged-launch.json') -Encoding utf8
   $owned=Start-OwnedDesktopProcess -FilePath $app
 }
 if($H264){$reviewArguments+='--h264'}
 if($BundledOnly){$reviewArguments+='--bundled-only'}
 if($Dub){$reviewArguments+='--dub'}
 if($OverlapFixture){$reviewArguments+=@('--overlap-fixture',$OverlapFixture)}
 if($StereoPair){$reviewArguments+='--stereo-pair'}
 if($PlaybackOnly){$reviewArguments+='--playback-only'}
 $scriptName=if($SourceClock){'video-clock-ui-review.mjs'}else{'actual-video-acceptance.mjs'}
 & $nodeExe (Join-Path $PSScriptRoot $scriptName) @reviewArguments
 if($LASTEXITCODE -ne 0){throw 'Actual-video acceptance failed; inspect its saved evidence.'}
 if(-not $owned.WaitForExit(15000)){throw 'Acceptance app did not exit normally.'}
} finally {
 if($owned){$owned.Dispose()}
 $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=$previousArgs;$env:WEBVIEW2_USER_DATA_FOLDER=$previousProfile;$env:OPENSTUDIO_FORCE_PACKAGED_UI=$previousPackaged
 $env:PATH=$previousPath
 if($DevRun -and (Get-NetTCPConnection -LocalPort 5183 -State Listen -ErrorAction SilentlyContinue)){throw 'Vite is still listening after developer acceptance cleanup.'}
}

param([string]$AppPath='build/OpenStudio_artefacts/Release/OpenStudio.exe',[string]$Output='output/playwright/project-tabs-20261116',[int]$Port=9337)
$ErrorActionPreference='Stop'
if(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue){throw 'Review port is occupied.'}
$app=(Resolve-Path -LiteralPath $AppPath).Path
$reviewOutput=[IO.Path]::GetFullPath((Join-Path (Get-Location).Path $Output))
New-Item -ItemType Directory -Force -Path $reviewOutput | Out-Null
@'
import math,struct,sys,wave
from pathlib import Path
root=Path(sys.argv[1])
for name,hz in [('a',330),('b',550)]:
    with wave.open(str(root/f'source-{name}.wav'),'wb') as out:
        out.setnchannels(2);out.setsampwidth(2);out.setframerate(48000)
        out.writeframes(b''.join(struct.pack('<hh',*([int(3000*math.sin(2*math.pi*hz*i/48000))]*2)) for i in range(48000)))
'@ | python - $reviewOutput
if($LASTEXITCODE -ne 0){throw 'Could not prepare bounded audio fixtures.'}
$previousArgs=$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS
$previousProfile=$env:WEBVIEW2_USER_DATA_FOLDER
$previousPackaged=$env:OPENSTUDIO_FORCE_PACKAGED_UI
Import-Module (Join-Path $PSScriptRoot 'OwnedDesktopProcess.psm1') -Force
try{
    foreach($phase in @('initial','recall')){
        $owned=$null
        try{
            $env:WEBVIEW2_USER_DATA_FOLDER=Join-Path $reviewOutput ('profile-'+$phase+'-'+[guid]::NewGuid().ToString('N'))
            $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=$Port"
            $env:OPENSTUDIO_FORCE_PACKAGED_UI='1'
            $owned=Start-OwnedDesktopProcess -FilePath $app -ArgumentList @('--ui-performance-review','--report',(Join-Path $reviewOutput ('app-'+$phase+'.json')))
            & node (Join-Path $PSScriptRoot 'project-tabs-ui-review.mjs') --port $Port --app $app --output $reviewOutput --phase $phase
            if($LASTEXITCODE -ne 0){throw "Packaged project-tab $phase review failed."}
            if(-not $owned.WaitForExit(15000)){throw "The $phase review did not exit normally within fifteen seconds."}
            @{phase=$phase;normalAppExit=$true;deadlineQualification='pending'} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $reviewOutput ('lifecycle-'+$phase+'.json')) -Encoding utf8
        }finally{if($null -ne $owned){$owned.Dispose()}}
    }
}finally{
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=$previousArgs
    $env:WEBVIEW2_USER_DATA_FOLDER=$previousProfile
    $env:OPENSTUDIO_FORCE_PACKAGED_UI=$previousPackaged
}

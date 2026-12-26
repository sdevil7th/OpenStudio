param([string]$AppPath='build/OpenStudio_artefacts/Debug/OpenStudio.exe',[string]$Output='output/playwright/realtime-collaboration-20261117',[Parameter(Mandatory=$true)][string]$Source,[int]$OwnerPort=9337,[int]$GuestPort=9338)
$ErrorActionPreference='Stop'
if(Get-NetTCPConnection -LocalPort $OwnerPort,$GuestPort -State Listen -ErrorAction SilentlyContinue){throw 'Review ports are occupied.'}
$app=(Resolve-Path -LiteralPath $AppPath).Path
$sourcePath=(Resolve-Path -LiteralPath $Source).Path
$reviewOutput=[IO.Path]::GetFullPath((Join-Path (Get-Location).Path $Output))
New-Item -ItemType Directory -Force -Path $reviewOutput | Out-Null
$previousArgs=$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS;$previousProfile=$env:WEBVIEW2_USER_DATA_FOLDER;$previousPackaged=$env:OPENSTUDIO_FORCE_PACKAGED_UI
$owned=@()
try{
    Import-Module (Join-Path $PSScriptRoot 'OwnedDesktopProcess.psm1') -Force
    foreach($entry in @(@('owner',$OwnerPort),@('guest',$GuestPort))){
        $env:WEBVIEW2_USER_DATA_FOLDER=Join-Path $reviewOutput ('profile-'+[guid]::NewGuid().ToString('N'))
        $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port='+$entry[1]
        $env:OPENSTUDIO_FORCE_PACKAGED_UI='1'
        $owned+=Start-OwnedDesktopProcess -FilePath $app -ArgumentList @('--ui-performance-review','--report',(Join-Path $reviewOutput ($entry[0]+'-app.json')))
    }
    & node (Join-Path $PSScriptRoot 'collaboration-ui-review.mjs') --owner-port $OwnerPort --guest-port $GuestPort --app $app --output $reviewOutput --source $sourcePath
    if($LASTEXITCODE -ne 0){throw 'Packaged collaboration UI review failed.'}
    foreach($process in $owned){if(-not $process.WaitForExit(15000)){throw 'Review app did not exit normally.'}}
}finally{
    foreach($process in $owned){$process.Dispose()}
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=$previousArgs;$env:WEBVIEW2_USER_DATA_FOLDER=$previousProfile;$env:OPENSTUDIO_FORCE_PACKAGED_UI=$previousPackaged
}

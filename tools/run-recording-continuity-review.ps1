param(
    [Parameter(Mandatory=$true)][string]$Project,
    [Parameter(Mandatory=$true)][string]$Output,
    [string]$AppPath='build-release-windows/OpenStudio_artefacts/Release/OpenStudio.exe',
    [ValidateSet('all','cycle','punch-cycle','sustained','preview')][string]$Case='all',
    [int]$Port=9353
)
$ErrorActionPreference='Stop'
$source=(Resolve-Path -LiteralPath $Project).Path
$app=(Resolve-Path -LiteralPath $AppPath).Path
$device=Join-Path $env:APPDATA 'OpenStudio/audio_device_settings.xml'
$out=[IO.Path]::GetFullPath((Join-Path (Get-Location).Path $Output))
if(Test-Path -LiteralPath $out){throw "Use a fresh evidence directory: $out"}
if(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue){throw "Port $Port is occupied"}
New-Item -ItemType Directory -Path $out | Out-Null
$original=@((Get-FileHash -LiteralPath $source).Hash,(Get-FileHash -LiteralPath $device).Hash)
Copy-Item -LiteralPath $device -Destination (Join-Path $out 'audio_device_settings.xml')
Copy-Item -LiteralPath $source -Destination (Join-Path $out 'shared.osproj')
$saved=@{}
$values=@{
    OPENSTUDIO_RECORDING_CONTINUITY_DIRECTORY=$out
    OPENSTUDIO_PREVIEW_RESPONSE_TRACE='1'
    OPENSTUDIO_FORCE_PACKAGED_UI='1'
    WEBVIEW2_USER_DATA_FOLDER=(Join-Path $out 'profile')
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=('--remote-debugging-port='+$Port)
}
$owned=$null
try {
    foreach($key in $values.Keys){$saved[$key]=[Environment]::GetEnvironmentVariable($key);[Environment]::SetEnvironmentVariable($key,$values[$key])}
    Import-Module (Join-Path $PSScriptRoot 'OwnedDesktopProcess.psm1') -Force
    $owned=Start-OwnedDesktopProcess -FilePath $app
    & node (Join-Path $PSScriptRoot 'recording-continuity-review.mjs') --app $app --output $out --port $Port --case $Case
    if($LASTEXITCODE -ne 0){throw 'Recording review failed. See report.json.'}
    if(!$owned.WaitForExit(10000)){throw 'Review app did not exit'}
} finally {
    if($owned){$owned.Dispose()}
    foreach($key in $values.Keys){[Environment]::SetEnvironmentVariable($key,$saved[$key])}
    $after=@((Get-FileHash -LiteralPath $source).Hash,(Get-FileHash -LiteralPath $device).Hash)
    $same=$original[0] -eq $after[0] -and $original[1] -eq $after[1]
    @{unchanged=$same; before=$original; after=$after} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $out 'protected.json')
    $log=Join-Path $env:APPDATA 'OpenStudio/logs/OpenStudio_Startup.log'
    if(Test-Path -LiteralPath $log){(Get-Content -LiteralPath $log | Select-String 'Preview response review' | Select-Object -Last 12).Line | Set-Content -LiteralPath (Join-Path $out 'native-preview.txt')}
    if(!$same){throw 'Protected project or saved device settings changed'}
}

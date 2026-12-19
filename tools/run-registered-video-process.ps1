param(
    [Parameter(Mandatory)][string]$AppPath,
    [Parameter(Mandatory)][string]$Profile,
    [Parameter(Mandatory)][ValidateRange(1,65535)][int]$Port,
    [Parameter(Mandatory)][string]$Evidence,
    [Parameter(Mandatory)][string]$ExpectedPackage
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest

function Write-LaunchEvidence([hashtable]$Value) {
    # Rename within the same directory; the host never sees a partial JSON file.
    $path=[IO.Path]::GetFullPath($Evidence)
    [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($path)) | Out-Null
    $temp=$path+'.'+[Guid]::NewGuid().ToString('N')+'.tmp'
    try {
        [IO.File]::WriteAllText($temp,($Value | ConvertTo-Json),[Text.UTF8Encoding]::new($false))
        if([IO.File]::Exists($path)){
            [IO.File]::Replace($temp,$path,[System.Management.Automation.Language.NullString]::Value)
        }else{
            [IO.File]::Move($temp,$path)
        }
    } finally {
        if([IO.File]::Exists($temp)){[IO.File]::Delete($temp)}
    }
}

$childId=0
$owned=$null
$previous=@{}
try {
    if(-not ('OpenStudio.Qualification.VideoPackageActivation' -as [type])){
        Add-Type -Path (Join-Path $PSScriptRoot 'VideoPackageActivation.cs')
    }
    [OpenStudio.Qualification.VideoPackageActivation]::RequireTestPackage($ExpectedPackage)
    if([OpenStudio.Qualification.VideoPackageActivation]::FullName($PID) -cne $ExpectedPackage){
        throw 'Run this helper inside the registered disposable package with PreventBreakaway.'
    }
    $registration=Get-AppxPackage -Name ($ExpectedPackage.Split('_')[0])
    if(!$registration -or $registration.PackageFullName -cne $ExpectedPackage){throw 'The expected disposable package is not registered.'}
    $app=(Get-Item -LiteralPath $AppPath).FullName
    $registeredApp=[IO.Path]::GetFullPath((Join-Path $registration.InstallLocation 'OpenStudio.exe'))
    if(![string]::Equals($app,$registeredApp,[StringComparison]::OrdinalIgnoreCase)){
        throw 'The requested executable differs from the registered QA app.'
    }
    $fixedRuntime=Join-Path $registration.InstallLocation 'WebView2Runtime'
    if(!(Test-Path -LiteralPath (Join-Path $fixedRuntime 'msedgewebview2.exe') -PathType Leaf)){throw 'The fixed WebView2 runtime is missing.'}
    $privateProfile=[IO.Path]::GetFullPath($Profile)
    [IO.Directory]::CreateDirectory($privateProfile) | Out-Null
    Import-Module (Join-Path $PSScriptRoot 'OwnedDesktopProcess.psm1') -Force
    $environment=@{
        WEBVIEW2_BROWSER_EXECUTABLE_FOLDER=$fixedRuntime
        WEBVIEW2_USER_DATA_FOLDER=$privateProfile
        WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-address=127.0.0.1 --remote-debugging-port=$Port"
        OPENSTUDIO_FORCE_PACKAGED_UI='1'
        PATH="$env:SystemRoot\System32;$env:SystemRoot"
    }
    try {
        foreach($key in $environment.Keys){
            $previous[$key]=[Environment]::GetEnvironmentVariable($key,'Process')
            [Environment]::SetEnvironmentVariable($key,$environment[$key],'Process')
        }
        $owned=Start-OwnedDesktopProcess -FilePath $app
    } finally {
        foreach($key in $previous.Keys){[Environment]::SetEnvironmentVariable($key,$previous[$key],'Process')}
    }
    $childId=$owned.Id
    $process=Get-Process -Id $childId -ErrorAction Stop
    if(![string]::Equals($process.Path,$app,[StringComparison]::OrdinalIgnoreCase) -or
       [OpenStudio.Qualification.VideoPackageActivation]::FullName($childId) -cne $ExpectedPackage){
        throw 'The launched process has the wrong executable or Windows package identity.'
    }
    Write-LaunchEvidence @{processId=$childId;packageFullName=$ExpectedPackage;executable=$app}
    if(!$owned.WaitForExit(900000)){throw 'The registered video review exceeded 15 minutes.'}
    if($owned.ExitCode -ne 0){throw "The registered app exited with code $($owned.ExitCode)."}
}catch{
    Write-LaunchEvidence @{processId=$childId;error=$_.Exception.Message}
    throw
}finally{
    if($owned){$owned.Dispose()}
}

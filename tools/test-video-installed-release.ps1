param([Parameter(Mandatory=$true)][string]$QualificationRoot)
$ErrorActionPreference='Stop'
if($env:GITHUB_ACTIONS -ne 'true' -or -not $env:RUNNER_TEMP){throw 'This installer check is restricted to an isolated Windows CI runner.'}
$principal=New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if(-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){throw 'The production installer requires administrator access.'}
$root=(Resolve-Path -LiteralPath $QualificationRoot).Path
$inputManifest=Get-Content -Raw (Join-Path $root 'qualification-input.json')|ConvertFrom-Json
$version=[string]$inputManifest.applicationVersion
if($version -notmatch '^\d+\.\d+\.\d+$'){throw 'Invalid qualification version.'}
$evidence=New-Item -ItemType Directory -Force (Join-Path $root 'evidence')
$bundle=Join-Path $root 'bundle'
$prereqs=New-Item -ItemType Directory -Force (Join-Path $root 'thirdparty/windows-prereqs')
Copy-Item -Path (Join-Path $bundle 'prereqs/windows/*.exe') -Destination $prereqs.FullName
& (Join-Path $root 'tools/package-windows-release.ps1') -Version $version -SourceDir $bundle -OutputDir (Join-Path $root 'dist/windows')
$installer=Join-Path $root 'dist/windows/OpenStudio-Setup-x64.exe'
$installRoot=[IO.Path]::GetFullPath((Join-Path $env:RUNNER_TEMP 'OpenStudio-video-runtime-qualification'))
$tempRoot=[IO.Path]::GetFullPath($env:RUNNER_TEMP).TrimEnd('\')+'\'
if(-not $installRoot.StartsWith($tempRoot,[StringComparison]::OrdinalIgnoreCase) -or (Test-Path -LiteralPath $installRoot)){throw 'Installation target must be a fresh CI temporary directory.'}
$summary=[ordered]@{status='running';applicationVersion=$version;installerSha256=(Get-FileHash $installer).Hash.ToLowerInvariant();
    sourceBase=$inputManifest.sourceBase;localWorkingTree=$true;operatingSystem=[Environment]::OSVersion.VersionString;
    installedExecutable='';deadlineQualification='deferred';physicalAVSync='not_asserted';hardwareAudio='not_asserted';
    windows10And11Physical='not_asserted';signedDistribution='not_asserted'}
try {
    $p=Start-Process -FilePath $installer -WindowStyle Hidden -Wait -PassThru -ArgumentList @('/SP-','/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART',('/DIR="{0}"' -f $installRoot),('/LOG="{0}"' -f (Join-Path $evidence.FullName 'install.log')))
    if($p.ExitCode -ne 0){throw ('Installer failed: '+$p.ExitCode)}
    $exe=Join-Path $installRoot 'OpenStudio.exe';$summary.installedExecutable=$exe
    & (Join-Path $root 'tools/validate-runtime-bundle.ps1') -Platform windows -BundlePath $installRoot -ExpectedVersion $version -EnforceLeanBundle
    $p=Start-Process -FilePath $exe -WindowStyle Hidden -Wait -PassThru -ArgumentList @('--startup-self-test','--report',('"{0}"' -f (Join-Path $evidence.FullName 'startup-self-test.txt')))
    if($p.ExitCode -ne 0){throw 'Installed startup preflight failed.'}
    foreach($mode in @('normal','safe')){
        & (Join-Path $root 'tools/run-window-lifecycle-smoke.ps1') -AppPath $exe -StartupMode $mode -ReportPath (Join-Path $evidence.FullName ('lifecycle-'+$mode+'.json')) -TimeoutSeconds 300
    }
    $report=Join-Path $evidence.FullName 'production.json'
    $p=Start-Process -FilePath $exe -WindowStyle Hidden -Wait -PassThru -ArgumentList @('--production-regression-headless','--report',('"{0}"' -f $report))
    $native=Get-Content -Raw $report|ConvertFrom-Json
    if($p.ExitCode -ne 0 -or -not $native.overallPass){throw 'Installed video/native regression failed.'}
    $summary.productionChecks=$native.checks.Count
    Push-Location $root
    try {
        & (Join-Path $root 'tools/run-linked-video-ui-review.ps1') -AppPath $exe -Source 'fixtures/linked.mkv' -Output 'evidence/linked-ui'
        & (Join-Path $root 'tools/run-video-export-ui-review.ps1') -AppPath $exe -Source 'fixtures/export.mkv' -Output 'evidence/export-ui'
    } finally {Pop-Location}
    $summary.status='pass'
} catch {$summary.status='fail';$summary.error=$_.Exception.Message;throw}
finally {
    try {
        $uninstaller=Join-Path $installRoot 'unins000.exe'
        if(Test-Path -LiteralPath $uninstaller){
            $p=Start-Process -FilePath $uninstaller -WindowStyle Hidden -Wait -PassThru -ArgumentList @('/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART',('/LOG="{0}"' -f (Join-Path $evidence.FullName 'uninstall.log')))
            if($p.ExitCode -ne 0 -or (Test-Path -LiteralPath (Join-Path $installRoot 'OpenStudio.exe'))){throw 'Qualification uninstall failed.'}
            $summary.uninstall='pass'
        }
    } catch {$summary.status='fail';$summary.uninstall='fail';$summary.error=$_.Exception.Message;throw}
    finally {$summary|ConvertTo-Json -Depth 5|Set-Content (Join-Path $evidence.FullName 'summary.json') -Encoding UTF8}
}

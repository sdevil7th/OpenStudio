param(
    [Parameter(Mandatory)][string]$Package,
    [Parameter(Mandatory)][string]$Video,
    [Parameter(Mandatory)][string]$Output,
    [int]$Port = 9387
)
$ErrorActionPreference = 'Stop'
$archive = (Resolve-Path -LiteralPath $Package).Path
$source = (Resolve-Path -LiteralPath $Video).Path
$root = [IO.Path]::GetFullPath($Output)
if (Test-Path -LiteralPath $root) { throw 'Choose a fresh directory for this installed-package review.' }
$developerMode = (Get-ItemProperty 'HKLM:/SOFTWARE/Microsoft/Windows/CurrentVersion/AppModelUnlock' -ErrorAction SilentlyContinue).AllowDevelopmentWithoutDevLicense
if ($developerMode -ne 1) { throw 'This check requires existing Windows Developer Mode.' }
if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) { throw 'The review port is occupied.' }

$sdk = Get-ChildItem "${env:ProgramFiles(x86)}/Windows Kits/10/bin" -Directory |
    Where-Object Name -Match '^10\.0\.\d+\.0$' | Sort-Object { [version]$_.Name } -Descending |
    ForEach-Object { Join-Path $_.FullName 'x64/makeappx.exe' } | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
if (!$sdk) { throw 'Windows SDK MakeAppx is required.' }
$identity = 'OpenStudioVideoQA' + [guid]::NewGuid().ToString('N')
$before = @(Get-AppxPackage -Name 'SouravDas.OpenStudio' | ForEach-Object PackageFullName)
if (Get-AppxPackage -Name $identity) { throw 'The generated test identity is already in use.' }
$stage = Join-Path $root 'registered-layout'
$workflow = Join-Path $root 'video-workflow'
$profile = Join-Path $root 'webview-profile'
New-Item -ItemType Directory -Path $root,$workflow,$profile | Out-Null
& $sdk unpack /p $archive /d $stage *> (Join-Path $root 'unpack.log')
if ($LASTEXITCODE -ne 0) { throw 'Windows SDK could not unpack the candidate.' }

$manifestPath = Join-Path $stage 'AppxManifest.xml'
[xml]$manifest = Get-Content -LiteralPath $manifestPath -Raw
if ($manifest.Package.Identity.Name -ne 'SouravDas.OpenStudio') { throw 'Expected an OpenStudio Store archive.' }
$manifest.Package.Identity.Name = $identity
$manifest.Package.Properties.DisplayName = 'OpenStudio Video QA'
foreach ($appEntry in $manifest.Package.Applications.Application) {
    $visuals = $appEntry.SelectSingleNode('./*[local-name()="VisualElements"]')
    $visuals.SetAttribute('DisplayName', 'OpenStudio Video QA ' + $appEntry.Id)
    foreach ($extension in @($appEntry.ChildNodes | Where-Object LocalName -eq 'Extensions')) {
        [void]$appEntry.RemoveChild($extension)
    }
}
$manifest.Save($manifestPath)
# This disposable layout has a different identity. The canonical archive and
# its block map stay untouched. Windows builds its own map on loose registration.
foreach ($footprint in 'AppxBlockMap.xml','AppxSignature.p7x','[Content_Types].xml') {
    $file = Join-Path $stage $footprint
    if (Test-Path -LiteralPath $file -PathType Leaf) { Remove-Item -LiteralPath $file }
}
$app = Join-Path $stage 'OpenStudio.exe'
$fixed = Join-Path $stage 'WebView2Runtime'
foreach ($asset in $app,(Join-Path $fixed 'msedgewebview2.exe'),(Join-Path $stage 'ffprobe.exe')) {
    if (!(Test-Path -LiteralPath $asset -PathType Leaf)) { throw "Missing Store runtime asset: $asset" }
}
Add-Type -Path (Join-Path $PSScriptRoot 'VideoPackageActivation.cs')
$summary = [ordered]@{
    identity=$identity; archiveSha256=(Get-FileHash -LiteralPath $archive).Hash
    appSha256=(Get-FileHash -LiteralPath $app).Hash; ordinaryFullNameBefore=$before
    registration='pending'; activation='pending'; nativeUi='pending'; decoded='pending'
    cleanup='pending'; storeCertification='unverified'; productionStoreIdentity='unverified'
}
$registered = $null
$activated = 0
$launch = $null
try {
    Add-AppxPackage -Register $manifestPath
    $registered = Get-AppxPackage -Name $identity
    if (!$registered -or $registered.InstallLocation -ne $stage) { throw 'Windows did not register the intended layout.' }
    $summary.registration = $registered.PackageFullName
    $lifecycle = Join-Path $root 'activated-windows.json'
    $activated = [OpenStudio.Qualification.VideoPackageActivation]::Launch(($registered.PackageFamilyName + '!OpenStudio'),
        ('--window-lifecycle-harness --window-lifecycle-offline --report "' + $lifecycle + '"'))
    $process = Get-Process -Id $activated
    if ($process.Path -ne $app -or [OpenStudio.Qualification.VideoPackageActivation]::FullName($activated) -ne $registered.PackageFullName) {
        throw 'The activated DAW has the wrong executable or Windows package identity.'
    }
    if (!$process.WaitForExit(180000)) { throw 'The package activation lifecycle timed out.' }
    & (Join-Path $PSScriptRoot 'run-window-lifecycle-smoke.ps1') -ValidateOnly -ReportPath $lifecycle
    $summary.activation = 'pass'
    $summary.activatedProcessId = $activated
    $activated = 0

    # The Windows package context supplies the identity. The child sets its own
    # browser variables, so the normal activation broker and other apps keep
    # their existing environment. The canonical Store family chooses its fixed
    # browser automatically. Verify the actual runtime for this substitute family.
    $helper = Join-Path $PSScriptRoot 'run-registered-video-process.ps1'
    $launchEvidence = Join-Path $root 'video-process.json'
    $argsForHost = '-NoProfile -NonInteractive -WindowStyle Hidden -File "{0}" -AppPath "{1}" -Profile "{2}" -Port {3} -Evidence "{4}" -ExpectedPackage "{5}"' -f $helper,$app,$profile,$Port,$launchEvidence,$registered.PackageFullName
    Invoke-CommandInDesktopPackage -PackageFamilyName $registered.PackageFamilyName -AppId 'OpenStudio' -Command "$env:SystemRoot/System32/WindowsPowerShell/v1.0/powershell.exe" -Args $argsForHost -PreventBreakaway
    $until = [DateTime]::UtcNow.AddSeconds(70)
    do {
        $listener = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
        if (Test-Path -LiteralPath $launchEvidence) {
            $launch = Get-Content -LiteralPath $launchEvidence -Raw | ConvertFrom-Json
            if ($launch.error) { throw $launch.error }
            if ($listener -and $launch.processId) { break }
        }
        Start-Sleep -Milliseconds 300
    } while ([DateTime]::UtcNow -lt $until)
    if (!$launch.processId -or !$listener) { throw 'The package-context video process did not expose its test WebView.' }
    $activated = $launch.processId
    $process = Get-Process -Id $activated
    if ($process.Path -ne $app -or [OpenStudio.Qualification.VideoPackageActivation]::FullName($activated) -ne $registered.PackageFullName) {
        throw 'The interactive DAW has the wrong path or package identity.'
    }
    $summary.videoProcessId = $activated
    $browser = Get-Process -Id ($listener | Select-Object -First 1 -ExpandProperty OwningProcess)
    if ($browser.Path -ne (Join-Path $fixed 'msedgewebview2.exe')) { throw 'The running WebView does not belong to this package.' }
    $summary.webViewExecutable = $browser.Path
    $summary.webViewVersion = [Diagnostics.FileVersionInfo]::GetVersionInfo($browser.Path).ProductVersion
    & node (Join-Path $PSScriptRoot 'actual-video-acceptance.mjs') --port $Port --output $workflow --app $app --source $source --h264 --bundled-only --dub
    if ($LASTEXITCODE -ne 0 -or !$process.WaitForExit(15000)) { throw 'The activated app did not finish the real-video workflow.' }
    $summary.nativeUi = 'pass'
    & python (Join-Path $PSScriptRoot 'verify-actual-video.py') $workflow --source $source --ffmpeg (Join-Path $stage 'ffmpeg.exe') --ffprobe (Join-Path $stage 'ffprobe.exe') --expect-h264
    if ($LASTEXITCODE -ne 0) { throw 'Independent picture or sound verification failed.' }
    $summary.decoded = 'pass'
} catch {
    $summary.error = $_.Exception.Message
    throw
} finally {
    try {
        if ($activated -and (Get-Process -Id $activated -ErrorAction SilentlyContinue) -and
            [OpenStudio.Qualification.VideoPackageActivation]::FullName($activated) -eq $registered.PackageFullName) {
            Stop-Process -Id $activated
        }
    } finally {
        $owned = Get-AppxPackage -Name $identity
        if ($owned -and $owned.InstallLocation -eq $stage) { Remove-AppxPackage -Package $owned.PackageFullName }
        $after = @(Get-AppxPackage -Name 'SouravDas.OpenStudio' | ForEach-Object PackageFullName)
        $summary.ordinaryFullNameAfter = $after
        $summary.cleanup = if (!(Get-AppxPackage -Name $identity) -and ($after -join ',') -eq ($before -join ',')) { 'pass' } else { 'failed' }
        $summary | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $root 'result.json') -Encoding UTF8
        if ($summary.cleanup -ne 'pass') { throw 'The installed package inventory differs after the test.' }
    }
}

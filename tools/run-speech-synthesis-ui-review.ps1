param(
    [string]$AppPath = 'build/OpenStudio_artefacts/Debug/OpenStudio.exe',
    [string]$Output = 'output/playwright/speech-workspace-review',
    [int]$Port = 9337,
    [string]$ModelParent,
    [string]$BanglaPerformanceParent,
    [string]$ReferenceDirectory,
    [string]$QwenRuntime,
    [switch]$LiveAudio,
    [switch]$MeasureLoad,
    [ValidateRange(0,65536)][int]$PlaybackBufferSize = 0,
    [switch]$DonorReview,
    [switch]$DirectionReview
)
$ErrorActionPreference = 'Stop'
if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) { throw 'Review port is occupied.' }
$app = (Resolve-Path -LiteralPath $AppPath).Path
$reviewOutput = [IO.Path]::GetFullPath($Output)
if (Test-Path -LiteralPath (Join-Path $reviewOutput 'production-data')) { throw 'Choose a new review output directory.' }
if ($DirectionReview) {
    if (-not $LiveAudio -or -not $QwenRuntime) {
        throw 'Line performance review needs -LiveAudio and -QwenRuntime with VoiceDesign installed.'
    }
    if ($DonorReview -or $ReferenceDirectory -or $ModelParent -or $MeasureLoad) {
        throw 'Line performance uses a stock English picture cue. Run reference and load checks separately.'
    }
    if (-not (Test-Path -LiteralPath (Join-Path $QwenRuntime 'voice-design/ready.json') -PathType Leaf)) {
        throw 'The supplied Qwen runtime is missing its optional VoiceDesign model.'
    }
}
if ($DonorReview) {
    if (-not $ReferenceDirectory -or -not $QwenRuntime -or -not $ModelParent) {
        throw 'Donor review requires -ReferenceDirectory, -QwenRuntime and -ModelParent. Set -Output on a spare volume.'
    }
    if ($MeasureLoad) { throw 'The playback load run requires the separate synthetic Bengali fixtures.' }
    # Reject other recordings before staging a runtime or starting the application.
    $reference = Get-FileHash -LiteralPath (Join-Path $ReferenceDirectory 'ref-en.wav') -Algorithm SHA256
    if ($reference.Hash -ne 'a69b824be05c96edf567439284662811090f4543f0dbba1de9fd00e53c6acdf0') {
        throw 'Donor review is restricted to the verified Kyutai voice-donations/3973.wav excerpt.'
    }
}
if ($BanglaPerformanceParent -and ($ModelParent -or $DirectionReview -or $QwenRuntime -or $DonorReview -or -not $LiveAudio)) {
    throw 'Run the performed Bengali reference check separately with -LiveAudio and -ReferenceDirectory.'
}
if ([bool]($ModelParent -or $BanglaPerformanceParent) -ne [bool]$ReferenceDirectory) { throw 'Provide the model parent and fixture directory together.' }
if ($MeasureLoad -and (-not $LiveAudio -or -not $ModelParent)) { throw 'Load measurement requires live audio and IndicF5 fixtures.' }
if ($QwenRuntime -and -not $ReferenceDirectory -and -not $DirectionReview) { throw 'The Qwen sweep uses the same synthetic enrollment fixtures.' }
if ($PlaybackBufferSize -and -not $MeasureLoad) { throw 'The playback buffer override requires load measurement.' }
function Get-ReviewDeviceSettingsHash {
    $file = Join-Path ([Environment]::GetFolderPath('ApplicationData')) 'OpenStudio/audio_device_settings.xml'
    if (Test-Path -LiteralPath $file -PathType Leaf) {
        return (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash
    }
    return 'absent'
}
$settingsBefore = Get-ReviewDeviceSettingsHash
New-Item -ItemType Directory -Force -Path $reviewOutput | Out-Null
$voiceRoot = Join-Path $reviewOutput 'production-data/VoiceCloning'
if ($ModelParent -or $QwenRuntime -or $BanglaPerformanceParent) {
    New-Item -ItemType Directory -Force -Path $voiceRoot | Out-Null
}
if ($BanglaPerformanceParent) {
    $ReferenceDirectory = (Resolve-Path -LiteralPath $ReferenceDirectory).Path
    $parent = (Resolve-Path -LiteralPath $BanglaPerformanceParent).Path
    @{ parent = $parent } | ConvertTo-Json -Compress | Set-Content -Encoding ASCII -LiteralPath (Join-Path $voiceRoot 'banglabox-local.location.json')
}
if ($ModelParent) {
    $ModelParent = (Resolve-Path -LiteralPath $ModelParent).Path
    $ReferenceDirectory = (Resolve-Path -LiteralPath $ReferenceDirectory).Path
    @{ parent = $ModelParent } | ConvertTo-Json -Compress | Set-Content -Encoding ASCII -LiteralPath (Join-Path $voiceRoot 'indicf5-local.location.json')
}
if ($QwenRuntime) {
    $runtime = (Resolve-Path -LiteralPath $QwenRuntime).Path
    $copy = Join-Path $voiceRoot 'qwen3-tts-06b-cpu-v1'
    $drive = [IO.DriveInfo]::new([IO.Path]::GetPathRoot($copy))
    $requiredGiB = if ($DirectionReview) { 17 } else { 12 }
    if ($drive.Name -eq "$env:SystemDrive\" -or $drive.AvailableFreeSpace -lt ($requiredGiB * 1GB)) {
        throw "Use a spare volume with $requiredGiB GiB available for isolated model copies and test outputs."
    }
    New-Item -ItemType Directory -Path $copy | Out-Null
    # Stage model assets only. Never copy the voice vault, user previews or private descriptions.
    foreach ($entry in 'ready.json','model','env','licenses') {
        Copy-Item -LiteralPath (Join-Path $runtime $entry) -Destination $copy -Recurse
    }
    if ($DirectionReview) {
        $design = Join-Path $runtime 'voice-design'
        $designCopy = Join-Path $copy 'voice-design'
        New-Item -ItemType Directory -Path $designCopy | Out-Null
        foreach ($entry in 'ready.json','model','licenses') {
            Copy-Item -LiteralPath (Join-Path $design $entry) -Destination $designCopy -Recurse
        }
    }
}
$previousArgs = $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS
$previousProfile = $env:WEBVIEW2_USER_DATA_FOLDER
$previousPackaged = $env:OPENSTUDIO_FORCE_PACKAGED_UI
$owned = $null
try {
    Import-Module (Join-Path $PSScriptRoot 'OwnedDesktopProcess.psm1') -Force
    $ffmpeg = Join-Path (Split-Path -Parent $app) 'ffmpeg.exe'
    & $ffmpeg -v error -nostdin -f lavfi -i 'testsrc2=size=160x90:rate=24:duration=12' -an -c:v mpeg4 (Join-Path $reviewOutput 'picture.mp4')
    if ($LASTEXITCODE -ne 0) { throw 'Native review picture fixture could not be generated.' }
    if ($MeasureLoad) {
        & $ffmpeg -v error -nostdin -f lavfi -i 'anoisesrc=color=pink:sample_rate=48000:amplitude=0.04:duration=8:seed=42' -c:a pcm_s16le (Join-Path $reviewOutput 'load.wav')
        if ($LASTEXITCODE -ne 0) { throw 'The DAW load fixture could not be generated.' }
    }
    foreach ($phase in @('initial','recall')) {
        $env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $reviewOutput ('profile-' + [guid]::NewGuid().ToString('N'))
        $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=$Port"
        $env:OPENSTUDIO_FORCE_PACKAGED_UI = '1'
        $launchArguments = @('--ui-performance-review', '--isolated-production-review', '--report', (Join-Path $reviewOutput ($phase + '-app.json')))
        if ($LiveAudio) { $launchArguments += '--review-live-audio' }
        $owned = Start-OwnedDesktopProcess -FilePath $app -ArgumentList $launchArguments
        $reviewArguments = @('--phase', $phase, '--port', $Port, '--app', $app, '--output', $reviewOutput)
        if ($ReferenceDirectory) { $reviewArguments += @('--references', $ReferenceDirectory) }
        if ($BanglaPerformanceParent) { $reviewArguments += '--bangla-performance' }
        if ($DirectionReview) { $reviewArguments += '--direction-review' }
        elseif ($DonorReview) { $reviewArguments += '--donor-review' }
        elseif ($QwenRuntime) { $reviewArguments += '--qwen-languages' }
        if ($LiveAudio) { $reviewArguments += '--live-audio' }
        if ($MeasureLoad) { $reviewArguments += '--measure-load' }
        if ($PlaybackBufferSize) { $reviewArguments += @('--playback-buffer', $PlaybackBufferSize) }
        & node (Join-Path $PSScriptRoot 'speech-synthesis-ui-review.mjs') @reviewArguments
        if ($LASTEXITCODE -ne 0) { throw ('Packaged speech UI review failed: ' + $phase) }
        if(-not $owned.WaitForExit(15000)){throw 'Review app did not exit normally.'}
        $owned.Dispose(); $owned = $null
        if ((Get-ReviewDeviceSettingsHash) -ne $settingsBefore) {
            throw "Isolated $phase review changed saved device preferences. Check the device and channel selections."
        }
    }
    $verifyArguments = @('--ui', $reviewOutput, '--ffmpeg', $ffmpeg)
    if ($DonorReview) { $verifyArguments += '--donor-review' }
    if ($DirectionReview) { $verifyArguments += '--direction-review' }
    & python (Join-Path $PSScriptRoot 'verify-speech-audio.py') @verifyArguments
    if ($LASTEXITCODE -ne 0) { throw 'Independent speech audio verification failed.' }
} finally {
    if ($null -ne $owned) { $owned.Dispose() }
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = $previousArgs
    $env:WEBVIEW2_USER_DATA_FOLDER = $previousProfile
    $env:OPENSTUDIO_FORCE_PACKAGED_UI = $previousPackaged
}

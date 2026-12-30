param(
    [ValidateSet('Debug', 'Release')] [string]$Configuration = 'Release',
    [ValidateRange(1, 5)] [int]$Runs = 1,
    [string]$OutputDirectory = '',
    [switch]$TraceDeadlineJobs,
    [switch]$TraceColdStart,
    [ValidateSet('balanced', 'unbalanced')] [string]$ColdSerialLayout = '',
    [switch]$SampleColdPageFaults,
    [switch]$TraceSecondColdBlock,
    [switch]$TraceWorkingSet,
    [ValidateSet(0, 1, 16, 64)] [int]$ColdCacheSweepMiB = 0
)
$ErrorActionPreference = 'Stop'
if ($ColdSerialLayout) { $ColdSerialLayout = $ColdSerialLayout.ToLowerInvariant() }
$repoRoot = Split-Path -Parent $PSScriptRoot
if ($TraceColdStart -and -not $TraceDeadlineJobs) { throw 'TraceColdStart requires TraceDeadlineJobs.' }
if ($ColdSerialLayout -and -not $TraceColdStart) { throw 'ColdSerialLayout requires TraceColdStart.' }
if ($SampleColdPageFaults -and -not $TraceColdStart) { throw 'SampleColdPageFaults requires TraceColdStart.' }
if ($TraceSecondColdBlock -and -not $ColdSerialLayout) { throw 'TraceSecondColdBlock requires ColdSerialLayout.' }
if ($ColdCacheSweepMiB -ne 0 -and -not $TraceSecondColdBlock) { throw 'ColdCacheSweepMiB requires TraceSecondColdBlock.' }
if ($TraceWorkingSet -and -not $ColdSerialLayout) { throw 'TraceWorkingSet requires ColdSerialLayout.' }
$app = Join-Path $repoRoot "build/OpenStudio_artefacts/$Configuration/OpenStudio.exe"
if (-not (Test-Path -LiteralPath $app)) { throw "Build $Configuration first." }
if ($TraceDeadlineJobs -and -not [System.Text.Encoding]::ASCII.GetString([System.IO.File]::ReadAllBytes($app)).Contains('--trace-deadline-jobs')) {
    throw 'Complete a build with deadline job tracing before requesting instrumented evidence.'
}
if ($TraceColdStart -and -not [System.Text.Encoding]::ASCII.GetString([System.IO.File]::ReadAllBytes($app)).Contains('--trace-cold-start')) {
    throw 'Complete a build with cold-start tracing before requesting that evidence.'
}
if (-not $OutputDirectory) {
    $OutputDirectory = Join-Path $repoRoot ('output/review/low-latency-' + $Configuration + '-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
}
$directory = [System.IO.Path]::GetFullPath($OutputDirectory)
New-Item -ItemType Directory -Force -Path $directory | Out-Null
$identity = (Get-FileHash -LiteralPath $app -Algorithm SHA256).Hash
for ($index = 1; $index -le $Runs; $index++) {
    $reportPath = Join-Path $directory "run-$index.json"
    if (Test-Path -LiteralPath $reportPath) { throw "Refusing to overwrite existing evidence: $reportPath" }
    $start = [System.Diagnostics.ProcessStartInfo]::new()
    $start.FileName = $app
    $start.Arguments = '--low-latency-review-headless --report "' + $reportPath + '"'
    if ($TraceDeadlineJobs) { $start.Arguments += ' --trace-deadline-jobs' }
    if ($TraceColdStart) { $start.Arguments += ' --trace-cold-start' }
    # Do not inherit a diagnostic subset into an ordinary qualification matrix.
    $start.EnvironmentVariables.Remove('OPENSTUDIO_LOW_LATENCY_COLD_SERIAL_LAYOUT')
    if ($ColdSerialLayout) { $start.EnvironmentVariables['OPENSTUDIO_LOW_LATENCY_COLD_SERIAL_LAYOUT'] = $ColdSerialLayout }
    $start.EnvironmentVariables.Remove('OPENSTUDIO_LOW_LATENCY_SAMPLE_COLD_FAULTS')
    $start.EnvironmentVariables.Remove('OPENSTUDIO_LOW_LATENCY_TRACE_SECOND_COLD_BLOCK')
    $start.EnvironmentVariables.Remove('OPENSTUDIO_LOW_LATENCY_TRACE_WORKING_SET')
    $start.EnvironmentVariables.Remove('OPENSTUDIO_LOW_LATENCY_COLD_CACHE_SWEEP_MIB')
    if ($ColdCacheSweepMiB -ne 0) { $start.EnvironmentVariables['OPENSTUDIO_LOW_LATENCY_COLD_CACHE_SWEEP_MIB'] = [string]$ColdCacheSweepMiB }
    if ($TraceWorkingSet) { $start.EnvironmentVariables['OPENSTUDIO_LOW_LATENCY_TRACE_WORKING_SET'] = '1' }
    if ($SampleColdPageFaults) { $start.EnvironmentVariables['OPENSTUDIO_LOW_LATENCY_SAMPLE_COLD_FAULTS'] = '1' }
    if ($TraceSecondColdBlock) { $start.EnvironmentVariables['OPENSTUDIO_LOW_LATENCY_TRACE_SECOND_COLD_BLOCK'] = '1' }
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.WindowStyle = [System.Diagnostics.ProcessWindowStyle]::Hidden
    $start.RedirectStandardOutput = $true
    $start.RedirectStandardError = $true
    $process = [System.Diagnostics.Process]::Start($start)
    $outTask = $process.StandardOutput.ReadToEndAsync()
    $errTask = $process.StandardError.ReadToEndAsync()
    try {
        if (-not $process.WaitForExit(180000)) { $process.Kill(); throw 'Low-latency diagnostic timed out.' }
        $outTask.Result | Set-Content -Encoding UTF8 -LiteralPath (Join-Path $directory "run-$index.stdout.log")
        $errTask.Result | Set-Content -Encoding UTF8 -LiteralPath (Join-Path $directory "run-$index.stderr.log")
        $report = Get-Content -Raw -Encoding UTF8 -LiteralPath $reportPath | ConvertFrom-Json
        if ($process.ExitCode -ne 0 -or -not $report.overallPass) { throw "Playback/finite-output contracts failed: $reportPath" }
        if ($ColdSerialLayout -and ($report.coldSerialLayout -ne $ColdSerialLayout -or $report.scenarios.Count -ne 1)) {
            throw 'The executable did not run the requested fresh-process serial case. Rebuild before using this evidence.'
        }
        if ($null -eq $report.traceSecondColdBlock -or $null -eq $report.sampleColdPageFaults -or
            [bool]$report.traceSecondColdBlock -ne [bool]$TraceSecondColdBlock -or
            [bool]$report.sampleColdPageFaults -ne [bool]$SampleColdPageFaults) {
            throw 'The executable did not honour the requested diagnostic probes. Rebuild before using this evidence.'
        }
        if ($null -eq $report.traceWorkingSet -or [bool]$report.traceWorkingSet -ne [bool]$TraceWorkingSet) {
            throw 'The executable did not honor the requested working-set diagnostic mode. Rebuild before using this evidence.'
        }
        if ($null -eq $report.coldCacheSweepMiB -or $report.coldCacheSweepMiB -ne $ColdCacheSweepMiB) {
            throw 'The executable did not honor the cache-pressure diagnostic mode. Rebuild before using this evidence.'
        }
        if ($null -eq $report.coldCacheSweepChecksum -or
            [long]$report.coldCacheSweepChecksum -ne ([long]$ColdCacheSweepMiB * 1024 * 1024 / 64)) {
            throw 'The cache-pressure diagnostic did not read the requested prepared region completely.'
        }
        if ($TraceWorkingSet -and -not $report.scenarios[0].workingSet.valid) {
            throw "Working-set trace unavailable/incomplete; inspect retained report: $reportPath"
        }
        Write-Host "Run $index contracts passed; callback timings are diagnostic_only: $reportPath"
    } finally { $process.Dispose() }
}
if ((Get-FileHash -LiteralPath $app -Algorithm SHA256).Hash -ne $identity) {
    throw 'The executable changed during capture. Preserve these diagnostics, but do not qualify them as one build.'
}
@{ configuration = $Configuration; executableSha256 = $identity; runs = $Runs;
   callbackDiagnosticsBuild = $report.callbackDiagnosticsBuild;
   jobTimingCapture = [bool]$TraceDeadlineJobs;
   traceColdStart = [bool]$TraceColdStart;
   coldSerialLayout = $ColdSerialLayout;
   sampleColdPageFaults = [bool]$SampleColdPageFaults;
   traceSecondColdBlock = [bool]$TraceSecondColdBlock;
   traceWorkingSet = [bool]$TraceWorkingSet;
   coldCacheSweepMiB = $ColdCacheSweepMiB;
   timing = 'diagnostic_only'; hardwareAndListening = 'not_asserted'; addedDeviceBufferingSamples = 0 } |
    ConvertTo-Json | Set-Content -Encoding UTF8 -LiteralPath (Join-Path $directory 'qualification.json')

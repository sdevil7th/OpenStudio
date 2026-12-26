param(
    [ValidateSet('Debug', 'Release')] [string]$Configuration = 'Release',
    [ValidateRange(1, 5)] [int]$Runs = 1,
    [string]$OutputDirectory = ''
)
$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$app = Join-Path $repoRoot "build/OpenStudio_artefacts/$Configuration/OpenStudio.exe"
if (-not (Test-Path -LiteralPath $app)) { throw "Build $Configuration first." }
if (-not $OutputDirectory) {
    $OutputDirectory = Join-Path $repoRoot ('output/review/streaming-' + $Configuration + '-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
}
$directory = [System.IO.Path]::GetFullPath($OutputDirectory)
New-Item -ItemType Directory -Force -Path $directory | Out-Null
$identity = (Get-FileHash -LiteralPath $app -Algorithm SHA256).Hash
$failed = $false
for ($index = 1; $index -le $Runs; $index++) {
    $reportPath = Join-Path $directory "run-$index.json"
    if (Test-Path -LiteralPath $reportPath) { throw "Refusing to overwrite existing evidence: $reportPath" }
    $start = [System.Diagnostics.ProcessStartInfo]::new()
    $start.FileName = $app
    $start.Arguments = '--streaming-review-headless --report "' + $reportPath + '"'
    $start.UseShellExecute = $false; $start.CreateNoWindow = $true
    $start.WindowStyle = [System.Diagnostics.ProcessWindowStyle]::Hidden
    $start.RedirectStandardOutput = $true; $start.RedirectStandardError = $true
    $process = [System.Diagnostics.Process]::Start($start)
    $outTask = $process.StandardOutput.ReadToEndAsync(); $errTask = $process.StandardError.ReadToEndAsync()
    try {
        if (-not $process.WaitForExit(180000)) { $process.Kill(); throw 'Streaming review timed out.' }
        $outTask.Result | Set-Content -Encoding UTF8 -LiteralPath (Join-Path $directory "run-$index.stdout.log")
        $errTask.Result | Set-Content -Encoding UTF8 -LiteralPath (Join-Path $directory "run-$index.stderr.log")
        $report = Get-Content -Raw -Encoding UTF8 -LiteralPath $reportPath | ConvertFrom-Json
        $ok = $process.ExitCode -eq 0 -and $report.overallPass
        $failed = $failed -or -not $ok
        Write-Host "Run $index contracts pass=$ok; timing is diagnostic_only: $reportPath"
    } finally { $process.Dispose() }
}
@{ configuration = $Configuration; executableSha256 = $identity; runs = $Runs;
   contractsPass = -not $failed; timing = 'diagnostic_only'; hardwareAndListening = 'not_asserted' } |
    ConvertTo-Json | Set-Content -Encoding UTF8 -LiteralPath (Join-Path $directory 'qualification.json')
if ($failed) { exit 1 }

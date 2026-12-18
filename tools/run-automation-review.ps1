param(
    [ValidateSet('Debug', 'Release')] [string]$Configuration = 'Release',
    [ValidateRange(1, 5)] [int]$Runs = 1,
    [string]$OutputDirectory = ''
)
$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$app = Join-Path $repoRoot "build/OpenStudio_artefacts/$Configuration/OpenStudio.exe"
if (-not (Test-Path -LiteralPath $app)) { throw "Build $Configuration first." }
# Older executables ignore unknown flags and can launch the normal application.
# Refuse them before starting a fixture, including while a rebuild is pending.
if (-not [System.Text.Encoding]::ASCII.GetString([System.IO.File]::ReadAllBytes($app)).Contains('--automation-review-headless')) {
    throw 'This executable does not support the headless automation review. Complete its build first.'
}
if (-not $OutputDirectory) {
    $OutputDirectory = Join-Path $repoRoot ('output/review/automation-' + $Configuration + '-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
}
$directory = [System.IO.Path]::GetFullPath($OutputDirectory)
New-Item -ItemType Directory -Force -Path $directory | Out-Null
$identity = (Get-FileHash -LiteralPath $app -Algorithm SHA256).Hash
$results = @()
for ($index = 1; $index -le $Runs; $index++) {
    $name = "run-$index"
    $reportPath = Join-Path $directory ($name + '.json')
    if (Test-Path -LiteralPath $reportPath) { throw "Refusing to overwrite evidence: $reportPath" }
    $start = [System.Diagnostics.ProcessStartInfo]::new()
    $start.FileName = $app
    $start.Arguments = '--automation-review-headless --report "' + $reportPath + '"'
    $start.UseShellExecute = $false; $start.CreateNoWindow = $true
    $start.WindowStyle = [System.Diagnostics.ProcessWindowStyle]::Hidden
    $start.RedirectStandardOutput = $true; $start.RedirectStandardError = $true
    $process = [System.Diagnostics.Process]::Start($start)
    $outTask = $process.StandardOutput.ReadToEndAsync(); $errTask = $process.StandardError.ReadToEndAsync()
    try {
        if (-not $process.WaitForExit(180000)) { $process.Kill(); throw 'Automation review timed out.' }
        $outTask.Result | Set-Content -Encoding UTF8 -LiteralPath (Join-Path $directory ($name + '.stdout.log'))
        $errTask.Result | Set-Content -Encoding UTF8 -LiteralPath (Join-Path $directory ($name + '.stderr.log'))
        $report = Get-Content -Raw -Encoding UTF8 -LiteralPath $reportPath | ConvertFrom-Json
        $ok = $process.ExitCode -eq 0 -and $report.overallPass
        $results += @{ name = $name; pass = $ok; exitCode = $process.ExitCode; checks = @($report.checks).Count }
        Write-Host ($name + ' contracts pass=' + $ok)
    } finally { $process.Dispose() }
}
$failed = @($results | Where-Object { -not $_.pass }).Count -gt 0
@{ configuration = $Configuration; executableSha256 = $identity; results = $results;
   contractsPass = -not $failed; hardwareAndListening = 'not_asserted' } |
    ConvertTo-Json -Depth 6 | Set-Content -Encoding UTF8 -LiteralPath (Join-Path $directory 'qualification.json')
if ($failed) { exit 1 }

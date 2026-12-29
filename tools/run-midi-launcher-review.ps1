param(
    [string]$AppPath = 'build/OpenStudio_artefacts/Release/OpenStudio.exe',
    [string]$Output = 'output/review/midi-launcher-20261116'
)
$ErrorActionPreference = 'Stop'
$app = (Resolve-Path -LiteralPath $AppPath).Path
$directory = [IO.Path]::GetFullPath((Join-Path (Get-Location).Path $Output))
New-Item -ItemType Directory -Force -Path $directory | Out-Null
$reportPath = Join-Path $directory 'native.json'
$start = [Diagnostics.ProcessStartInfo]::new($app)
$start.UseShellExecute = $false; $start.CreateNoWindow = $true
$start.RedirectStandardOutput = $true; $start.RedirectStandardError = $true
foreach ($argument in @('--clip-launcher-regression-headless','--report',$reportPath)) { $start.ArgumentList.Add($argument) }
$process = [Diagnostics.Process]::Start($start)
$stdout = $process.StandardOutput.ReadToEndAsync(); $stderr = $process.StandardError.ReadToEndAsync()
try {
    if (-not $process.WaitForExit(120000)) { $process.Kill(); throw 'Native MIDI launcher review timed out.' }
    $stdout.Result | Set-Content -LiteralPath (Join-Path $directory 'stdout.log') -Encoding utf8
    $stderr.Result | Set-Content -LiteralPath (Join-Path $directory 'stderr.log') -Encoding utf8
    $report = Get-Content -LiteralPath $reportPath -Raw -Encoding utf8 | ConvertFrom-Json
    @{appSha256=(Get-FileHash -LiteralPath $app -Algorithm SHA256).Hash;checks=$report.checks.Count;pass=$report.overallPass;deadlineQualification='pending';subjectiveQuality='not_asserted'} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $directory 'identity.json') -Encoding utf8
    if ($process.ExitCode -ne 0 -or -not $report.overallPass) {
        $report.checks | Where-Object { -not $_.pass } | ConvertTo-Json -Compress
        throw 'Native MIDI/audio launcher review failed.'
    }
    @{pass=$true;checks=$report.checks.Count} | ConvertTo-Json -Compress
} finally { $process.Dispose() }

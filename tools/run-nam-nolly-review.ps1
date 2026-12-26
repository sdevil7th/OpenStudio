param(
    [Parameter(Mandatory=$true)][string]$Manifest,
    [string]$AppPath = 'build/OpenStudio_artefacts/Release/OpenStudio.exe',
    [string]$OutputRoot = 'output/review/nam-nolly-20261116',
    [string]$Label = 'comparison',
    [ValidateRange(10,600)][int]$TimeoutSeconds = 300
)
$ErrorActionPreference = 'Stop'
$app = (Resolve-Path -LiteralPath $AppPath).Path
if (![Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($app)).Contains('OPENSTUDIO_NAM_COMPARISON_REVIEW')) {
    throw 'Build the comparison-enabled executable first.'
}
$previousComparison = $env:OPENSTUDIO_NAM_COMPARISON_REVIEW
$previousCpuOnly = $env:OPENSTUDIO_NAM_TWO_RACK_CPU_ONLY
try {
    $env:OPENSTUDIO_NAM_COMPARISON_REVIEW = (Resolve-Path -LiteralPath $Manifest).Path
    $env:OPENSTUDIO_NAM_TWO_RACK_CPU_ONLY = '1'
    & (Join-Path $PSScriptRoot 'run-nam-rack-headless-regression.ps1') -SkipBuild -AppPath $app `
        -OutputRoot $OutputRoot -Label $Label -TimeoutSeconds $TimeoutSeconds
    if ($LASTEXITCODE -ne 0) {
        throw "NAM/Nolly review failed with exit code $LASTEXITCODE. Inspect the result; timings from an invalid case are not accepted."
    }
} finally {
    $env:OPENSTUDIO_NAM_COMPARISON_REVIEW = $previousComparison
    $env:OPENSTUDIO_NAM_TWO_RACK_CPU_ONLY = $previousCpuOnly
}

param([Parameter(Mandatory=$true)][string]$ReportPath)
$ErrorActionPreference = 'Stop'
$report = [IO.Path]::GetFullPath($ReportPath)
$all = @(Get-CimInstance Win32_Process)
$roots = @($all | Where-Object { $_.Name -eq 'OpenStudio.exe' -and $_.CommandLine -and $_.CommandLine.Contains($report) })
if ($roots.Count -ne 1) { throw 'Expected one owned packaged-review application.' }
$ids = [Collections.Generic.HashSet[int]]::new()
[void]$ids.Add([int]$roots[0].ProcessId)
do {
    $added = 0
    foreach ($candidate in $all) {
        if ($ids.Contains([int]$candidate.ParentProcessId) -and $ids.Add([int]$candidate.ProcessId)) { $added++ }
    }
} while ($added -gt 0)
$samples = @($all | Where-Object { $ids.Contains([int]$_.ProcessId) } | ForEach-Object {
    # CIM exposes private committed pages; working set includes shared pages and
    # must not be treated as additive physical memory across browser processes.
    [pscustomobject][ordered]@{ id=[int]$_.ProcessId; parent=[int]$_.ParentProcessId; name=$_.Name;
        privateBytes=[long]$_.PrivatePageCount; workingSet=[long]$_.WorkingSetSize;
        handles=[int]$_.HandleCount; threads=[int]$_.ThreadCount }
})
[ordered]@{ utc=[DateTime]::UtcNow.ToString('o'); processes=$samples;
    totalPrivateBytes=($samples | Measure-Object privateBytes -Sum).Sum;
    totalHandles=($samples | Measure-Object handles -Sum).Sum } | ConvertTo-Json -Depth 5 -Compress

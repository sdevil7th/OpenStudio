function Copy-StoreRuntimeDirectories {
    param(
        [Parameter(Mandatory = $true)][string]$SourceDir,
        [Parameter(Mandatory = $true)][string]$StageDir
    )

    $required = @('webui', 'effects', 'licenses', 'models', 'scripts', 'support-runtime')
    foreach ($directory in $required) {
        if (!(Test-Path -LiteralPath (Join-Path $SourceDir $directory) -PathType Container)) {
            throw "Missing runtime directory: $directory"
        }
    }
    foreach ($directory in $required) {
        if($directory -eq 'scripts'){
            $scripts=(Get-Item -LiteralPath (Join-Path $SourceDir $directory)).FullName
            $destination=Join-Path $StageDir $directory
            [IO.Directory]::CreateDirectory($destination)|Out-Null
            foreach($item in (Get-ChildItem -LiteralPath $scripts -File -Recurse)){
                $relative=$item.FullName.Substring($scripts.Length+1)
                if($relative -match '(^|[\\/])__pycache__[\\/]' -or $item.Extension -in @('.pyc','.pyo')){continue}
                $target=Join-Path $destination $relative
                [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target))|Out-Null
                Copy-Item -LiteralPath $item.FullName -Destination $target
            }
            continue
        }
        Copy-Item -LiteralPath (Join-Path $SourceDir $directory) -Destination $StageDir -Recurse
    }

    # A clean CMake build has no bundled presets directory. Preserve one when
    # supplied, but do not require developer-created preset files for packaging.
    $presets = Join-Path $SourceDir 'presets'
    if (Test-Path -LiteralPath $presets) {
        if (!(Test-Path -LiteralPath $presets -PathType Container)) {
            throw 'Runtime presets path must be a directory.'
        }
        Copy-Item -LiteralPath $presets -Destination $StageDir -Recurse
    }
}

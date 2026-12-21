# Shared by install_extension.ps1 and compile_and_install.ps1 (dot-sourced):
# the closing lines of an install - where the VSIX is, and, when it was built
# without a Dart SDK, the warning about what it lacks.
#
#   Write-TomVsixPath <extension dir>
#   Write-TomNoDartWarning <reason> <from-source $true|$false>
#   Write-TomLayerVsixSummary <extension dir> <platforms>
#   Write-TomLayerUnpushedWarning <extension dir>
#   Get-TomPlatformVsixes <extension dir>
#
# The last lines are owned by whichever script runs last (the wrapper when
# there is one, TOM_SKIP_FINISH_TS=1), so they are printed exactly once.

# The newest VSIX in the extension folder, as a full path ($null if none).
function Get-TomNewestVsix([string]$Dir) {
    $vsix = Get-ChildItem -Path $Dir -Filter '*.vsix' -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if ($vsix) { return $vsix.FullName }
    return $null
}

# The per-platform VSIX files in the extension folder (tom-ai-extension-<platform>.vsix,
# scripts/vsix-split.cjs), full paths, newest first (an empty array if none).
function Get-TomPlatformVsixes([string]$Dir) {
    Push-Location $Dir
    $saved = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $list = @(& node scripts/vsix-split.cjs list 2>$null | Where-Object { $_ })
    } finally {
        $ErrorActionPreference = $saved
        Pop-Location
    }
    return $list
}

function Write-TomVsixPath([string]$Dir) {
    $platformVsixes = @(Get-TomPlatformVsixes $Dir)
    if ($platformVsixes.Count -gt 0) {
        # One VSIX per platform: each installs only on the platform in its name.
        Write-Host ""
        Write-Host "One VSIX per platform (VS Code installs each only on its own platform):"
        foreach ($v in $platformVsixes) { Write-Host "   $v" }
        Write-Host "   On another machine: copy its platform's file there and run  code --install-extension <path-to>\tom-ai-extension-<platform>.vsix"
        $template = Join-Path $Dir 'workspace_template.zip'
        if (Test-Path $template) { Write-Host "Workspace template: $template (also inside each VSIX)" }
        return
    }
    $vsix = Get-TomNewestVsix $Dir
    if (-not $vsix) { return }
    Write-Host ""
    Write-Host "VSIX: $vsix"
    Write-Host "   On another machine: copy it there and run  code --install-extension <path-to>\$(Split-Path -Leaf $vsix)"
    # The workspace template the setup unpacks: inside the VSIX, and this copy beside it.
    $template = Join-Path $Dir 'workspace_template.zip'
    if (Test-Path $template) {
        Write-Host "Workspace template: $template (also inside the VSIX)"
    }
}

function Write-TomNoDartWarning([string]$Reason, [bool]$FromSource) {
    $platform = "$env:PROCESSOR_ARCHITECTURE"
    try {
        $ErrorActionPreference = 'Continue'
        $platform = (& node -p "process.platform + '-' + process.arch" 2>$null)
    } catch { }
    if ($FromSource) {
        $dartscript = "DartScript (tom_bs) is NOT in this VSIX for $platform."
    } else {
        $dartscript = "DartScript (tom_bs): only the prebuilt binaries bundled above."
    }
    $rule = '!' * 76
    $lines = @(
        '',
        "WARNING: BUILT WITHOUT A DART SDK ($Reason)",
        '',
        'CodeSpecs validation and mapping and the TomSpecs process checks',
        '(tomspecs) are NOT in this VSIX.',
        $dartscript,
        '',
        'On its first start the extension shows a page explaining what is',
        'missing and how to add it.',
        '',
        'To get them: install the Dart SDK (https://dart.dev/get-dart)',
        'and run compile_and_install again.',
        ''
    )
    Write-Host ""
    Write-Host $rule -ForegroundColor Red
    foreach ($line in $lines) {
        Write-Host ('!! {0,-70} !!' -f $line) -ForegroundColor Red
    }
    Write-Host $rule -ForegroundColor Red
}

# The closing block of the per-platform VSIX (create_all_vsix.ps1, from the
# binaries layer; one platform's, built from source, by create_windows_vsix.ps1): the VSIX
# and template paths, the binaries it carries per platform, and each binary's
# build stamp and freshness. $Platforms: comma-separated, '' for the default set.
function Write-TomLayerVsixSummary([string]$Dir, [string]$Platforms) {
    Write-Host ""
    Write-Host "-------- Private distribution VSIX (one per platform) --------"
    Write-TomVsixPath $Dir
    $vsixes = @(Get-TomPlatformVsixes $Dir)
    Push-Location $Dir
    $ErrorActionPreference = 'Continue'
    # Each VSIX: the binaries and build tools it carries for its platform.
    foreach ($vsix in $vsixes) {
        $platform = ([System.IO.Path]::GetFileNameWithoutExtension($vsix)) -replace '^tom-ai-extension-', ''
        Write-Host "   $(Split-Path -Leaf $vsix):"
        $contents = & node scripts/check-vsix-contents.cjs $vsix --target $platform
        foreach ($line in @($contents | Select-Object -Skip 1)) { Write-Host "$line" }
    }
    if ($Platforms) {
        $layer = & node scripts/binaries-layer.cjs report --platforms $Platforms
    } else {
        $layer = & node scripts/binaries-layer.cjs report
    }
    foreach ($line in @($layer)) { Write-Host "$line" }
    Pop-Location
}

# Binaries layer commits the remote does not have (each refused layer push of
# an install leaves one; the refusal itself scrolls past mid-build). Silent
# when the layer is level; counts only, never merges or pushes.
function Write-TomLayerUnpushedWarning([string]$Dir) {
    Push-Location $Dir
    $ErrorActionPreference = 'Continue'
    $out = & node scripts/binaries-layer.cjs unpushed
    foreach ($line in @($out)) { Write-Host "$line" -ForegroundColor Yellow }
    Pop-Location
}

# The VSIX as the GitHub Release of tom_binaries (scripts/vsix-release.cjs).
# Get-TomReleasePrecheck: run at the start of a create_*_vsix script; answers
# `ok <commit>` or `skip <why>`.
function Get-TomReleasePrecheck([string]$Dir, [bool]$NoRelease) {
    if ($NoRelease) { return 'skip --no-release given' }
    Push-Location $Dir
    $saved = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $line = (& node scripts/vsix-release.cjs precheck 2>$null) | Select-Object -First 1
    } finally {
        $ErrorActionPreference = $saved
        Pop-Location
    }
    if (-not $line) { return 'skip the tom_vscode checkout could not be checked' }
    return "$line"
}

# Publish-TomRelease: run at its end; uploads the VSIX and writes
# vscode_extension/vsix/README.md in tom_binaries, then publishes the MD Browser
# page bundle (tom_binaries/md_browser), or says why not.
function Publish-TomRelease([string]$Dir, [string]$Vsix, [string]$Script, [string]$Precheck, [bool]$NoRelease) {
    Write-Host ""
    Write-Host "-------- The VSIX as a download (GitHub Release of tom_binaries) --------"
    # $Vsix: one file, or several, one per line (the per-platform VSIX, Get-TomPlatformVsixes).
    $releaseArgs = @('scripts/vsix-release.cjs', 'publish', '--script', $Script, '--precheck', $Precheck)
    foreach ($v in @("$Vsix" -split "`r?`n" | Where-Object { $_ })) { $releaseArgs += @('--vsix', $v) }
    if ($NoRelease) { $releaseArgs += '--no-release' }
    Push-Location $Dir
    $saved = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        & node @releaseArgs
        Write-Host ""
        Write-Host "-------- The MD Browser page bundle (tom_binaries/md_browser) --------"
        # Published with the release, skipped when it is (scripts/md-browser-bundle.cjs).
        & node scripts/md-browser-bundle.cjs publish --precheck $Precheck
    } finally {
        $ErrorActionPreference = $saved
        Pop-Location
    }
}

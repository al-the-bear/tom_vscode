<#
.SYNOPSIS
    Package the three platform VSIX files from the binaries layer: one each
    for darwin-arm64, linux-x64 and win32-x64, tom-ai-extension-<platform>.vsix.
.DESCRIPTION
    create_all_vsix.ps1 [-Layer <dir>] [-Clone] [-NoRelease | --no-release]

    Each VSIX is packed with `vsce package --target` and carries only its
    platform's Dart binaries and build tools; VS Code installs each only on its
    own platform. The PowerShell counterpart of create_all_vsix.sh.

    1. The binaries layer: the workspace's tom_binaries checkout
       (..\..\..\tom_binaries), else -Layer <dir> (a tom_binaries checkout or
       its tom\ folder), else - -Clone, or when neither exists - a fresh
       shallow clone of https://github.com/al-the-bear/tom_binaries in
       .tom_binaries\ here (gitignored, not in the VSIX).
    2. The layer is brought level with its remote by a fast-forward of the
       layer checkout only (scripts/binaries-layer.cjs sync): uncommitted
       changes in a platform's folder, or a layer that has diverged from its
       remote, is refused with what to do; nothing else is pulled, merged or
       pushed.
    3. Every platform must have its tom_bs and tomspecs in the layer
       (binaries-layer.cjs require): a missing one stops the script. The build
       tools come from the layer too. The closing summary reports each
       binary's build stamp and how far it lags its sources here.
    4. The VSIX are built from this source; no Dart step runs.

    A platform's binaries are put into the layer by its own host:
    create_macos_vsix.sh, create_linux_vsix.sh, create_windows_vsix.ps1 or
    compile_and_install there.

    Every run publishes the VSIX files as the GitHub Release
    `vscode-extension-latest` of al-the-bear/tom_binaries (one asset per
    platform, with vscode_extension/vsix/README.md there;
    scripts/vsix-release.cjs) when the tom_vscode checkout has no local change
    and no unpushed commit; -NoRelease (--no-release) skips it. The VSIX files
    also stay here for a local install.
#>
param(
    [string]$Layer = '',
    [switch]$Clone,
    [switch]$NoRelease
)
$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $ScriptDir 'scripts/install_summary.ps1')
$PublicRepo = 'https://github.com/al-the-bear/tom_binaries.git'
$Platforms = 'darwin-arm64,linux-x64,win32-x64'
foreach ($Arg in $args) {
    if ($Arg -eq '--no-release') { $NoRelease = $true }
    else { Write-Error "Unknown option: $Arg (usage: create_all_vsix.ps1 [-Layer <dir>] [-Clone] [-NoRelease | --no-release])"; exit 1 }
}
# The release must name a commit anyone can check out: checked before anything is built.
$ReleasePrecheck = Get-TomReleasePrecheck $ScriptDir $NoRelease

Write-Host "-------- 1/3 The binaries layer --------"
$WorkspaceLayer = Join-Path $ScriptDir '..\..\..\tom_binaries'
if (-not $Layer -and -not $Clone -and (Test-Path (Join-Path $WorkspaceLayer 'tom'))) { $Layer = $WorkspaceLayer }
if (-not $Layer) {
    # This script's own cache: cloned fresh every run, never reset or merged.
    $CloneDir = Join-Path $ScriptDir '.tom_binaries'
    Write-Host "Cloning $PublicRepo (shallow) into .tom_binaries\..."
    if (Test-Path $CloneDir) { Remove-Item -Recurse -Force $CloneDir }
    & git clone --quiet --depth 1 $PublicRepo $CloneDir
    if ($LASTEXITCODE -ne 0) { Write-Error "git clone failed"; exit 1 }
    $Layer = $CloneDir
}
if (Test-Path (Join-Path $Layer 'tom')) { $Layer = Join-Path $Layer 'tom' }
if (-not (Test-Path $Layer)) { Write-Error "No binaries layer at $Layer"; exit 1 }
$Layer = (Resolve-Path $Layer).Path
Write-Host "Binaries layer: $Layer"

$Names = @('TOM_BINARIES_LAYER', 'TOM_LAYER_BINARIES', 'TOM_LAYER_PLATFORMS', 'TOM_LAYER_NO_SYNC', 'TOM_PACKAGE_ONLY', 'TOM_SPLIT_PLATFORMS', 'TOM_SKIP_FINISH_TS', 'TOM_NO_DART', 'TOM_NO_DART_REASON')
$env:TOM_BINARIES_LAYER = $Layer
try {
    Push-Location $ScriptDir
    $ErrorActionPreference = "Continue"
    Write-Host "Bringing it level with its remote (a fast-forward, nothing else)..."
    & node scripts/binaries-layer.cjs sync --platforms $Platforms
    $Synced = $LASTEXITCODE
    if ($Synced -eq 0) {
        Write-Host ""
        Write-Host "-------- 2/3 The binaries of every platform --------"
        & node scripts/binaries-layer.cjs require --platforms $Platforms
        $Complete = $LASTEXITCODE
    }
    $ErrorActionPreference = "Stop"
    Pop-Location
    if ($Synced -ne 0) { exit 1 }
    if ($Complete -ne 0) { exit 1 }

    Write-Host ""
    Write-Host "-------- 3/3 The VSIX, one per platform --------"
    $env:TOM_LAYER_BINARIES = '1'
    $env:TOM_LAYER_PLATFORMS = $Platforms
    # Synced above: install_extension.ps1 does not sync again.
    $env:TOM_LAYER_NO_SYNC = '1'
    $env:TOM_PACKAGE_ONLY = '1'
    $env:TOM_SPLIT_PLATFORMS = '1'
    $env:TOM_SKIP_FINISH_TS = '1'
    $env:TOM_NO_DART = '1'
    $env:TOM_NO_DART_REASON = 'create_all_vsix: the binaries come from the layer'
    & (Join-Path $ScriptDir 'install_extension.ps1')
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    Write-TomLayerVsixSummary $ScriptDir $Platforms
} finally {
    foreach ($name in $Names) { Remove-Item "Env:$name" -ErrorAction SilentlyContinue }
}
Publish-TomRelease $ScriptDir "$((Get-TomPlatformVsixes $ScriptDir) -join "`n")" 'create_all_vsix.ps1' $ReleasePrecheck $NoRelease
Write-Host "Finished at $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')"

<#
.SYNOPSIS
    Package the win32-x64 VSIX on this Windows x64 machine, its Dart binaries
    built from source here; install nothing.
.DESCRIPTION
    create_windows_vsix.ps1 [-NoRelease | --no-release]

    Runs only on Windows x64: elsewhere it stops and names the script for that
    machine (create_macos_vsix.sh, create_linux_vsix.sh) or create_all_vsix.
    Needs the Dart SDK: tom_bs, tomspecs and md_export are built from source
    (the d4rt, bridge and ai_build checkouts) and put into the binaries layer,
    tom_binaries\tom\win32-x64\ (committed there and pushed), where
    create_all_vsix takes them. The build tools come from the layer.

    One VSIX, tom-ai-extension-win32-x64.vsix (`vsce package --target`),
    checked, with the workspace template beside it. Every run publishes it as
    an asset of the GitHub Release `vscode-extension-latest` of
    al-the-bear/tom_binaries (the other platforms' assets stay) when the
    tom_vscode checkout has no local change and no unpushed commit;
    -NoRelease (--no-release) skips it. To build and install here, use
    compile_and_install.ps1.

    It ends with the VSIX path, the template path, the binaries the VSIX
    carries and their build stamps (scripts/binaries-layer.cjs report).
#>
param([switch]$NoRelease)
$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$Platform = 'win32-x64'
foreach ($Arg in $args) {
    if ($Arg -eq '--no-release') { $NoRelease = $true }
    else { Write-Error "Unknown option: $Arg (usage: create_windows_vsix.ps1 [-NoRelease | --no-release])"; exit 1 }
}

# Windows x64 only: $IsWindows (PowerShell 7; Windows PowerShell 5 has no
# such variable and runs only on Windows) and the machine's architecture (a
# 32-bit process on a 64-bit machine reports it in PROCESSOR_ARCHITEW6432).
$OnWindows = if (Test-Path variable:IsWindows) { $IsWindows } else { $env:OS -eq 'Windows_NT' }
$Arch = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
if (-not $OnWindows -or $Arch -ne 'AMD64') {
    $Here = if ($OnWindows) { "Windows $Arch" } else { "$(uname -s) $(uname -m)" }
    $Hint = if (-not $OnWindows -and "$(uname -s)" -eq 'Darwin') { 'use create_macos_vsix.sh or create_all_vsix.ps1' }
        elseif (-not $OnWindows -and "$(uname -s)" -eq 'Linux') { 'use create_linux_vsix.sh or create_all_vsix.ps1' }
        else { 'use create_all_vsix.ps1' }
    Write-Host "create_windows_vsix.ps1 builds the win32-x64 VSIX and must run on Windows x64; this is $Here - $Hint." -ForegroundColor Red
    exit 1
}

. (Join-Path $ScriptDir 'scripts/install_summary.ps1')
# The release must name a commit anyone can check out: checked before anything is built.
$ReleasePrecheck = Get-TomReleasePrecheck $ScriptDir $NoRelease

Push-Location $ScriptDir
$ErrorActionPreference = "Continue"
$null = & node scripts/find-dart.cjs
$Found = ($LASTEXITCODE -eq 0)
$ErrorActionPreference = "Stop"
Pop-Location
if (-not $Found) {
    Write-Host "create_windows_vsix.ps1 builds tom_bs, tomspecs and md_export from source and needs the Dart SDK, which was not found." -ForegroundColor Red
    Write-Host "Without Dart: create_all_vsix.ps1 packs every platform's VSIX with the binaries from tom_binaries."
    exit 1
}

$Names = @('TOM_BRIDGE_FROM_SOURCE', 'TOM_PACKAGE_ONLY', 'TOM_SPLIT_PLATFORMS', 'TOM_SKIP_FINISH_TS')
$env:TOM_BRIDGE_FROM_SOURCE = '1'
$env:TOM_PACKAGE_ONLY = '1'
# One VSIX, tom-ai-extension-win32-x64.vsix, for this host's platform only (bin\ holds no other).
$env:TOM_SPLIT_PLATFORMS = '1'
$env:TOM_SKIP_FINISH_TS = '1'
try {
    & (Join-Path $ScriptDir 'install_extension.ps1')
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} finally {
    foreach ($name in $Names) { Remove-Item "Env:$name" -ErrorAction SilentlyContinue }
}

$Vsix = Join-Path $ScriptDir "tom-ai-extension-$Platform.vsix"
if (-not (Test-Path $Vsix)) { Write-Error "No tom-ai-extension-$Platform.vsix was packed (see above)"; exit 1 }
Write-TomLayerVsixSummary $ScriptDir $Platform
Publish-TomRelease $ScriptDir $Vsix 'create_windows_vsix.ps1' $ReleasePrecheck $NoRelease
Write-Host "Finished at $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')"

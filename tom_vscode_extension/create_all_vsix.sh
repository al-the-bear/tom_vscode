#!/bin/bash

# Package the three platform VSIX files from the binaries layer: one each for
# darwin-arm64, linux-x64 and win32-x64, tom-ai-extension-<platform>.vsix,
# packed with `vsce package --target`, each with only that platform's Dart
# binaries and build tools. VS Code installs each only on its own platform.
#
#   ./create_all_vsix.sh [--layer <dir>] [--clone] [--no-release]
#
# 1. The binaries layer: the workspace's tom_binaries checkout
#    (../../../tom_binaries), else --layer <dir> (a tom_binaries checkout or
#    its tom/ folder), else — --clone, or when neither exists — a fresh
#    shallow clone of https://github.com/al-the-bear/tom_binaries in
#    .tom_binaries/ here (gitignored, not in the VSIX).
# 2. The layer is brought level with its remote by a fast-forward of the
#    layer checkout only (scripts/binaries-layer.cjs sync): uncommitted
#    changes in a platform's folder, or a layer that has diverged from its
#    remote, is refused with what to do; nothing else is pulled, merged or
#    pushed.
# 3. Every platform must have its tom_bs and tomspecs in the layer
#    (binaries-layer.cjs require): a missing one stops the script. The
#    build tools (buildkit, d4rtgen, reflectiongenerator, testkit) come from
#    the layer too. The closing summary reports each binary's build stamp and
#    how far it lags its sources here (binaries-layer.cjs report).
# 4. The VSIX are built from this source (TypeScript, the SOM pack, the
#    resources, the workspace template); no Dart step runs.
#
# A platform's binaries are put into the layer by its own host:
# create_macos_vsix.sh, create_linux_vsix.sh, create_windows_vsix.ps1 or
# compile_and_install there.
#
# Every run publishes the VSIX files as the GitHub Release
# `vscode-extension-latest` of al-the-bear/tom_binaries (one asset per
# platform, with vscode_extension/vsix/README.md there;
# scripts/vsix-release.cjs) when the tom_vscode checkout has no local change
# and no unpushed commit; --no-release skips it. The VSIX files also stay here
# for a local install. It ends with the VSIX paths, the template path, the
# binaries each VSIX carries and each binary's build stamp and freshness.

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/install_summary.sh
source "$SCRIPT_DIR/scripts/install_summary.sh"
PUBLIC_REPO="https://github.com/al-the-bear/tom_binaries.git"
PLATFORMS="darwin-arm64,linux-x64,win32-x64"

LAYER=""
CLONE=0
NO_RELEASE=0
while [ $# -gt 0 ]; do
    case "$1" in
        --no-release) NO_RELEASE=1; shift ;;
        --layer) LAYER="${2:-}"; [ -n "$LAYER" ] || { echo "❌ --layer needs a directory"; exit 1; }; shift 2 ;;
        --clone) CLONE=1; shift ;;
        -h|--help) awk 'NR > 2 && /^#/ { sub(/^# ?/, ""); print; next } NR > 2 { exit }' "$0"; exit 0 ;;
        *) echo "❌ Unknown option: $1 (usage: $0 [--layer <dir>] [--clone] [--no-release])"; exit 1 ;;
    esac
done
# The release must name a commit anyone can check out: checked before anything is built.
RELEASE_PRECHECK="$(tom_release_precheck "$SCRIPT_DIR" "$NO_RELEASE")"

echo "──────── 1/3 The binaries layer ────────"
if [ -z "$LAYER" ] && [ "$CLONE" != "1" ] && [ -d "$SCRIPT_DIR/../../../tom_binaries/tom" ]; then
    LAYER="$SCRIPT_DIR/../../../tom_binaries"
fi
if [ -z "$LAYER" ]; then
    # This script's own cache: cloned fresh every run, never reset or merged.
    CLONE_DIR="$SCRIPT_DIR/.tom_binaries"
    echo "📥 Cloning $PUBLIC_REPO (shallow) into .tom_binaries/..."
    rm -rf "$CLONE_DIR"
    git clone --quiet --depth 1 "$PUBLIC_REPO" "$CLONE_DIR"
    LAYER="$CLONE_DIR"
fi
[ -d "$LAYER/tom" ] && LAYER="$LAYER/tom"
if [ ! -d "$LAYER" ]; then
    echo "❌ No binaries layer at $LAYER"
    exit 1
fi
LAYER="$(cd "$LAYER" && pwd)"
echo "📦 Binaries layer: $LAYER"
export TOM_BINARIES_LAYER="$LAYER"

echo "🔄 Bringing it level with its remote (a fast-forward, nothing else)..."
( cd "$SCRIPT_DIR" && node scripts/binaries-layer.cjs sync --platforms "$PLATFORMS" ) || exit 1

echo ""
echo "──────── 2/3 The binaries of every platform ────────"
( cd "$SCRIPT_DIR" && node scripts/binaries-layer.cjs require --platforms "$PLATFORMS" ) || exit 1

echo ""
echo "──────── 3/3 The VSIX, one per platform ────────"
export TOM_LAYER_BINARIES=1
export TOM_LAYER_PLATFORMS="$PLATFORMS"
# Synced above: install_extension.sh does not sync again.
export TOM_LAYER_NO_SYNC=1
export TOM_PACKAGE_ONLY=1
export TOM_SPLIT_PLATFORMS=1
export TOM_SKIP_FINISH_TS=1
export TOM_NO_DART=1
export TOM_NO_DART_REASON="create_all_vsix: the binaries come from the layer"
"$SCRIPT_DIR/install_extension.sh"

tom_print_layer_vsix_summary "$SCRIPT_DIR" "$PLATFORMS"
tom_release_publish "$SCRIPT_DIR" "$(tom_platform_vsixes "$SCRIPT_DIR")" "$(basename "$0")" "$RELEASE_PRECHECK" "$NO_RELEASE"
echo "🕒 Finished at $(date '+%Y-%m-%d %H:%M:%S %Z')"
exit 0

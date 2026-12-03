#!/bin/bash

# Package the linux-x64 VSIX on this Linux x64 machine, its Dart binaries
# built from source here; install nothing.
#
#   ./create_linux_vsix.sh [--no-release]
#
# Runs only on Linux x64: elsewhere it stops and names the script for that
# machine (create_macos_vsix.sh, create_windows_vsix.ps1) or create_all_vsix.sh.
# Needs the Dart SDK: tom_bs, tomspecs and md_export are built from source
# (the d4rt, bridge and ai_build checkouts) and put into the binaries layer,
# tom_binaries/tom/linux-x64/ (committed there and pushed), where
# create_all_vsix.sh takes them. The build tools come from the layer.
#
# One VSIX, tom-ai-extension-linux-x64.vsix (`vsce package --target`),
# checked, with the workspace template beside it. Every run publishes it as an
# asset of the GitHub Release `vscode-extension-latest` of
# al-the-bear/tom_binaries (the other platforms' assets stay) when the
# tom_vscode checkout has no local change and no unpushed commit; --no-release
# skips it. To build and install here, use compile_and_install.sh.
#
# It ends with the VSIX path, the template path, the binaries the VSIX
# carries and their build stamps (scripts/binaries-layer.cjs report).

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/create_platform_vsix.sh
source "$SCRIPT_DIR/scripts/create_platform_vsix.sh"
tom_create_platform_vsix linux-x64 "$(basename "$0")" "$@"
exit 0

#!/bin/bash

# Development reinstall script for tom_vscode_extension extension
# This script marks the installation as a "test reinstall" which triggers
# a reminder notification when VS Code reloads

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"
# One build at a time on this checkout (qrfix5): npm test, a compile or another install refuses while this runs.
# shellcheck source=scripts/build_lock.sh
source "$SCRIPT_DIR/scripts/build_lock.sh"
tom_build_lock_acquire "reinstall_for_testing.sh"
trap 'tom_build_lock_release' EXIT

echo "🔧 Reinstalling tom_vscode_extension for testing..."

# Create marker file to indicate this is a test reinstall
MARKER_FILE="$HOME/.vscode-tom-test-reinstall"
echo "$(date +%s)" > "$MARKER_FILE"
echo "📍 Created test reinstall marker: $MARKER_FILE"
echo ""

# Check Node.js version
if ! command -v node &> /dev/null; then
    echo "❌ Error: Node.js is not installed"
    exit 1
fi

CURRENT_NODE_VERSION=$(node --version | sed 's/v//')
NODE_MAJOR_VERSION=$(echo "$CURRENT_NODE_VERSION" | cut -d. -f1)

echo "📋 Current Node.js version: v$CURRENT_NODE_VERSION"

# Check if Node.js version is >= 20
if [ "$NODE_MAJOR_VERSION" -lt 20 ]; then
    echo "⚠️  Node.js version $NODE_MAJOR_VERSION is below the required version 20"
    
    # Check if nvm is installed
    if [ -s "$HOME/.nvm/nvm.sh" ]; then
        echo "✅ Node Version Manager (nvm) is installed"
        
        # Load nvm
        export NVM_DIR="$HOME/.nvm"
        [ -s "$NVM_DIR/nvm.sh" ] && \. "$NVM_DIR/nvm.sh"
        
        # Check if Node 20 is already installed
        if nvm list | grep -q "v20"; then
            echo "📦 Node.js 20 is already installed, switching to it..."
            nvm use 20
        else
            echo "📦 Installing Node.js 20 (LTS)..."
            nvm install 20
            nvm use 20
        fi
        
        # Get new version
        CURRENT_NODE_VERSION=$(node --version | sed 's/v//')
        echo "✅ Now using Node.js v$CURRENT_NODE_VERSION"
    else
        echo "❌ Error: Node Version Manager (nvm) is not installed"
        echo "Please install Node.js >= 20 or install nvm first"
        exit 1
    fi
else
    echo "✅ Node.js version meets requirements (>= 20)"
fi

echo ""

# Install / update dependencies (the provider SDKs are devDependencies: for the
# types and the tests, not for the VSIX).
echo "📦 Installing npm dependencies..."
npm install

if [ $? -ne 0 ]; then
    echo "❌ npm install failed"
    exit 1
fi

# Compile TypeScript
echo "📦 Compiling TypeScript..."
npm run compile

if [ $? -ne 0 ]; then
    echo "❌ Compilation failed"
    exit 1
fi

echo ""
echo "✅ Extension compiled successfully!"

# Check if VS Code CLI is available
# shellcheck source=scripts/find_code_cli.sh
source "$SCRIPT_DIR/scripts/find_code_cli.sh"
CODE_CLI=""
if CODE_CLI="$(tom_find_code_cli)"; then
    echo "🧩 VS Code CLI: $CODE_CLI"
else
    echo "⚠️  VS Code CLI not found (not on PATH, not in the VS Code installation; set TOM_CODE_CLI to its path). Extension compiled but not installed."
    echo "   Press F5 to test in Extension Development Host"
    exit 0
fi

# Check if vsce is available (globally or via npx)
if command -v vsce &> /dev/null; then
    VSCE_CMD="vsce"
else
    echo "📦 Using npx to run @vscode/vsce..."
    VSCE_CMD="npx --yes @vscode/vsce"
fi

# Uninstall old version(s)
echo ""
echo "🗑️  Uninstalling old version..."
"$CODE_CLI" --uninstall-extension tom.dartscript-vscode 2>/dev/null || true
"$CODE_CLI" --uninstall-extension tom.tom-ai-extension 2>/dev/null || true

# Remove old VSIX files to prevent stale packaging
rm -f *.vsix

# ── Bundle bridge binaries for all platforms ─────────────────────────────────
WORKSPACE_ROOT="$(cd "$SCRIPT_DIR/../../.." && pwd)"
TOM_BIN_DIR="$WORKSPACE_ROOT/tom_binaries/tom"
BUNDLED_BINARIES="tom_bs"

echo "📦 Bundling bridge binaries..."
# Clean previous bin/ to avoid stale binaries
rm -rf "$SCRIPT_DIR/bin"

TOTAL_BUNDLED=0
for PLAT_SPEC in "darwin-arm64:" "linux-x64:" "win32-x64:.exe"; do
    PLAT_ID="${PLAT_SPEC%%:*}"
    PLAT_EXT="${PLAT_SPEC#*:}"
    SRC_DIR="$TOM_BIN_DIR/$PLAT_ID"
    DST_DIR="$SCRIPT_DIR/bin/$PLAT_ID"
    if [ ! -d "$SRC_DIR" ]; then
        echo "  ⚠️  Source not found: $PLAT_ID — skipping"
        continue
    fi
    mkdir -p "$DST_DIR"
    for BIN in $BUNDLED_BINARIES; do
        SRC="$SRC_DIR/${BIN}${PLAT_EXT}"
        if [ -f "$SRC" ]; then
            cp "$SRC" "$DST_DIR/${BIN}${PLAT_EXT}"
            chmod +x "$DST_DIR/${BIN}${PLAT_EXT}"
            TOTAL_BUNDLED=$((TOTAL_BUNDLED + 1))
            echo "  ✔ $PLAT_ID/${BIN}${PLAT_EXT}"
        else
            echo "  ⚠️  Missing: $PLAT_ID/${BIN}${PLAT_EXT}"
        fi
    done
done
echo "  Bundled $TOTAL_BUNDLED binaries across 5 platforms"

# The provider SDKs (the Anthropic SDK and the Agent SDK with its Claude CLI)
# are devDependencies: not in the VSIX; the extension installs them on request
# (Provider SDKs page).

# Package as VSIX
echo ""
echo "📦 Packaging extension as VSIX..."
# The README's relative links are rewritten against the package's folder in its
# repository (package.json `repository`; vsce itself would drop the folder).
$VSCE_CMD package --skip-license --allow-package-secrets privatekey --baseContentUrl "$(node scripts/vsix-base-url.cjs content)" --baseImagesUrl "$(node scripts/vsix-base-url.cjs images)"

if [ $? -eq 0 ]; then
    # Find the generated VSIX file
    VSIX_FILE=$(ls -t *.vsix 2>/dev/null | head -n 1)
    
    if [ -n "$VSIX_FILE" ]; then
        echo ""
        echo "✅ Package created: $VSIX_FILE"
        echo ""
        echo "🚀 Installing extension in VS Code..."
        "$CODE_CLI" --install-extension "$VSIX_FILE"
        
        if [ $? -eq 0 ]; then
            echo ""
            echo "✅ Extension installed successfully!"
            echo ""
            echo "🔄 Reloading VS Code window..."
            echo "   Please manually reload: Cmd+Shift+P → 'Developer: Reload Window'"
            echo ""
            echo "🔔 The reminder notification will appear ~2 seconds after reload."
        else
            echo "❌ Failed to install extension"
            exit 1
        fi
    else
        echo "❌ Could not find generated VSIX file"
        exit 1
    fi
else
    echo "❌ Failed to package extension"
    exit 1
fi

echo "🕒 Finished at $(date '+%Y-%m-%d %H:%M:%S %Z')"

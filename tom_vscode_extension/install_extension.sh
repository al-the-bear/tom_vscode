#!/bin/bash

# Install script for tom_vscode_extension extension
#
#   ./install_extension.sh [--no-dart] [--package-only]
#                          [--binaries-only] [--layer-binaries] [--no-layer]
#
# --no-dart builds as on a machine without a Dart SDK (also TOM_NO_DART=1):
# no Dart step runs, and the VSIX carries no tomspecs and, from
# source, no tom_bs. Without the option the same happens when no Dart SDK is
# found (scripts/find-dart.cjs). The extension then loses only DartScript and
# CodeSpecs validation; everything else works.
# --package-only (also TOM_PACKAGE_ONLY=1) builds and checks the VSIX but does
# not uninstall the old one or install it (the create_*_vsix scripts use it).
# --binaries-only (also TOM_BINARIES_ONLY=1; from source only) builds tom_bs and
# tomspecs for this host and puts them into the binaries layer —
# no npm, no TypeScript, no VSIX (compile_and_install.sh --binaries-only).
# --layer-binaries (also TOM_LAYER_BINARIES=1) builds nothing with Dart: tom_bs
# and tomspecs for every platform come from the binaries layer
# (TOM_LAYER_PLATFORMS=a,b,... narrows them; create_all_vsix.sh). The layer is
# first fast-forwarded to its remote (scripts/binaries-layer.cjs sync; a dirty
# or diverged layer stops the install; TOM_LAYER_NO_SYNC=1 skips it).
# TOM_SPLIT_PLATFORMS=1 (with --package-only; every create_*_vsix script sets
# it) packs one VSIX per platform bin/ holds,
# tom-ai-extension-<platform>.vsix, each with only that platform's binaries
# and build tools (vsce package --target; scripts/vsix-split.cjs).
# A from-source build puts the binaries it built into the binaries layer,
# tom_binaries/tom/<platform>/, commits them there and pushes
# (scripts/binaries-layer.cjs publish). --no-layer (also TOM_NO_LAYER=1)
# leaves the layer alone.

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"
# shellcheck source=scripts/install_summary.sh
source "$SCRIPT_DIR/scripts/install_summary.sh"
# shellcheck source=scripts/find_code_cli.sh
source "$SCRIPT_DIR/scripts/find_code_cli.sh"
# One build at a time on this checkout (qrfix5): npm test, a compile or another install refuses while this runs.
# shellcheck source=scripts/build_lock.sh
source "$SCRIPT_DIR/scripts/build_lock.sh"
tom_build_lock_acquire "install_extension.sh"
trap 'tom_build_lock_release' EXIT

for ARG in "$@"; do
    case "$ARG" in
        --no-dart) export TOM_NO_DART=1; TOM_NO_DART_REASON="${TOM_NO_DART_REASON:---no-dart given}" ;;
        --package-only) export TOM_PACKAGE_ONLY=1 ;;
        --binaries-only) export TOM_BINARIES_ONLY=1 ;;
        --layer-binaries) export TOM_LAYER_BINARIES=1 ;;
        --no-layer) export TOM_NO_LAYER=1 ;;
        -h|--help) sed -n '3,30p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
        *) echo "❌ Unknown option: $ARG (usage: $0 [--no-dart] [--package-only] [--binaries-only] [--layer-binaries] [--no-layer])"; exit 1 ;;
    esac
done
PACKAGE_ONLY="${TOM_PACKAGE_ONLY:-0}"
NO_DART="${TOM_NO_DART:-0}"
[ "$NO_DART" = "1" ] && TOM_NO_DART_REASON="${TOM_NO_DART_REASON:-TOM_NO_DART=1}"
FROM_SOURCE="${TOM_BRIDGE_FROM_SOURCE:-0}"
BINARIES_ONLY="${TOM_BINARIES_ONLY:-0}"
LAYER_BINARIES="${TOM_LAYER_BINARIES:-0}"
NO_LAYER="${TOM_NO_LAYER:-0}"
if [ "$BINARIES_ONLY" = "1" ] && { [ "$FROM_SOURCE" != "1" ] || [ "$NO_DART" = "1" ] || [ "$LAYER_BINARIES" = "1" ]; }; then
    echo "❌ --binaries-only builds the binaries from source with Dart (compile_and_install.sh --binaries-only)"
    exit 1
fi
if [ "${TOM_SPLIT_PLATFORMS:-0}" = "1" ] && [ "$PACKAGE_ONLY" != "1" ]; then
    echo "❌ One VSIX per platform (TOM_SPLIT_PLATFORMS=1) is packaging only (--package-only): a VSIX of another platform cannot be installed here"
    exit 1
fi
if [ "$LAYER_BINARIES" = "1" ] && [ "$FROM_SOURCE" = "1" ]; then
    echo "❌ --layer-binaries takes the binaries from the layer; it does not build from source"
    exit 1
fi

echo "🔧 Installing tom_vscode_extension..."

# Node.js >= 20: from PATH, else from nvm (its default, else Node 20); without
# one the install stops here (scripts/node_and_dart.sh, vscimpb157).
# shellcheck source=scripts/node_and_dart.sh
source "$SCRIPT_DIR/scripts/node_and_dart.sh"
tom_ensure_node || exit 1

echo ""

# The Dart SDK: tomspecs (and, from source, tom_bs) are compiled
# below. Find it now — also when `dart` is not on PATH (Flutter's Dart,
# DART_SDK, FLUTTER_ROOT, known locations; scripts/find-dart.cjs). Without one
# the install goes on in no-Dart mode: every Dart step is skipped, and the
# closing warning says what the VSIX lacks.
if [ "$NO_DART" = "1" ]; then
    echo "⚠️  No-Dart mode ($TOM_NO_DART_REASON): the Dart steps are skipped."
else
    echo "🔎 Looking for the Dart SDK..."
    # Only find-dart's "not found" (1) means no Dart; a lookup that could not run (2) stops the install.
    if DART_DIR="$(tom_find_dart "$SCRIPT_DIR")"; then
        export PATH="$DART_DIR:$PATH"
        echo "✅ Dart SDK: $DART_DIR"
    elif [ $? -eq 1 ]; then
        NO_DART=1
        export TOM_NO_DART=1
        export TOM_NO_DART_REASON="no Dart SDK found"
        echo "⚠️  No Dart SDK found: building without DartScript and CodeSpecs validation (see the warning at the end)."
    else
        exit 1
    fi
fi
# Refused now rather than after the build: a build without Dart nobody asked for
# does not replace an installed extension that has tom_bs (vscimpb157).
if [ "$PACKAGE_ONLY" != "1" ] && [ "$BINARIES_ONLY" != "1" ]; then
    tom_refuse_degrading_install || exit 1
fi
echo ""

# From source: the bridge is compiled against its pubspec.lock, which is
# machine-local and which `dart pub get` never moves. A lock behind the tom_*
# releases the regenerated bridges need fails only at `dart compile exe`, after
# the whole build — so upgrade the bridge's frozen tom_* packages now, in
# seconds (pub.dev, else the pub cache; scripts/bridge-lock-preflight.cjs).
if [ "$FROM_SOURCE" = "1" ] && [ "$NO_DART" != "1" ]; then
    echo "🔎 Checking the bridge's tom_* resolutions..."
    node scripts/bridge-lock-preflight.cjs --fix || exit 1
    echo ""
fi

# Binaries only: none of the extension's own build — straight to the Dart
# binaries below.
if [ "$BINARIES_ONLY" != "1" ]; then
# Build the TomSpecs SOM TypeScript pair (tom_ai/ai_build) into the two
# tarballs package.json depends on. Must run before `npm install`: the VSIX has
# to carry real copies of both packages, never a link into ai_build.
echo "📦 Building the TomSpecs SOM packages..."
# An ai_build elsewhere (TOM_SOM_AI_BUILD, e.g. an export of its HEAD): the SOM
# packages and the CodeSpecs CLIs come from there, while the extension's tests
# read tom_ai/ai_build's working tree; say so, the two may differ.
if [ -n "${TOM_SOM_AI_BUILD:-}" ]; then
    echo "ℹ️  TOM_SOM_AI_BUILD=$TOM_SOM_AI_BUILD: the SOM packages and the CodeSpecs CLIs are built from there;"
    echo "   the extension's tests read tom_ai/ai_build's working tree, which may differ from it."
fi
node scripts/build-som-packages.cjs
if [ $? -ne 0 ]; then
    echo "❌ Building the TomSpecs SOM packages failed"
    exit 1
fi

# Install / update dependencies (the provider SDKs among the devDependencies:
# for the types and the tests; they do not go into the VSIX).
echo "📦 Installing npm dependencies..."
npm install

if [ $? -ne 0 ]; then
    echo "❌ npm install failed"
    exit 1
fi

# The model just packed must be the one installed: npm can keep a stale
# tarball, and the extension would then ship an old TomSpecs model.
node scripts/check-som-installed.cjs || exit 1

# Compile TypeScript
echo "📦 Compiling TypeScript..."
npm run compile

if [ $? -ne 0 ]; then
    echo "❌ Compilation failed"
    exit 1
fi

echo ""
echo "✅ Extension compiled successfully!"

# The VS Code CLI installs the VSIX. Without it (or with --package-only) the
# VSIX is still built (its path is printed at the end), only the uninstall and
# the install are skipped.
CODE_CLI=""
if [ "$PACKAGE_ONLY" = "1" ]; then
    echo "📦 Package only: the VSIX is built and checked, not installed."
elif CODE_CLI="$(tom_find_code_cli)"; then
    echo "🧩 VS Code CLI: $CODE_CLI"
else
    CODE_CLI=""
    echo "⚠️  VS Code CLI \`code\` not found (not on PATH, not in the VS Code installation; set TOM_CODE_CLI to its path): the VSIX is built but not installed."
fi

# vsce 4 (through npx, whatever vsce is installed globally): `--readme-path` puts MARKETPLACE.md
# into the VSIX as its README, the page the Marketplace and the Extensions view show.
VSCE_CMD="npx --yes @vscode/vsce@4"

# Uninstall old version(s)
if [ -n "$CODE_CLI" ]; then
    echo ""
    echo "🗑️  Uninstalling old version..."
    "$CODE_CLI" --uninstall-extension tom.dartscript-vscode 2>/dev/null || true
    "$CODE_CLI" --uninstall-extension tom.tom-ai-extension 2>/dev/null || true
fi

# Remove old VSIX files to prevent stale packaging
rm -f *.vsix
fi # BINARIES_ONLY

# ── Bundle bridge binaries ───────────────────────────────────────────────────
# Default: copy prebuilt binaries for all 5 platforms out of the binaries layer
# (tom_binaries). When TOM_BRIDGE_FROM_SOURCE=1 (set by compile_and_install.sh):
# resolve deps, regenerate the d4rt bridges, and compile the bridge for THIS
# host from source — bundling only that one binary, built into the extension's
# local bin/ (never $TOM_BINARY_PATH or a PATH-resolved location).
WORKSPACE_ROOT="$(cd "$SCRIPT_DIR/../../.." && pwd)"
TOM_BIN_DIR="$WORKSPACE_ROOT/tom_binaries/tom"
BRIDGE_DIR="$WORKSPACE_ROOT/tom_ai/vscode/tom_vscode_bridge"
BUNDLED_BINARIES="tom_bs"

# The binaries are put together in bin.staging/ and replace bin/ only when every
# step that writes them succeeded (vscimpb105): a step that fails (a CodeSpecs
# CLI that does not compile, a layer without a binary) stops the install and
# leaves bin/ — the previous binaries and their stamps — as it was. Starting
# from an empty folder keeps stale binaries out, as the clean of bin/ did.
BIN_STAGE="$SCRIPT_DIR/bin.staging"
rm -rf "$BIN_STAGE"
mkdir -p "$BIN_STAGE"
# The node steps (the layer bundle and publish, the CodeSpecs CLIs, the build
# tools, the tom_bs provenance check) write and read there too.
export TOM_BINARIES_EXT_BIN="$BIN_STAGE"
tom_bin_kept_on_failure() {
    if [ "$1" != "0" ] && [ -d "$BIN_STAGE" ]; then
        echo ""
        echo "ℹ️  The install stopped before its binaries were complete: bin/ is unchanged, the previous"
        echo "   binaries and stamps are kept (the partial build is in bin.staging/, cleared by the next install)."
    fi
}
trap 'tom_bin_kept_on_failure $?; tom_build_lock_release' EXIT

if [ "$LAYER_BINARIES" = "1" ]; then
    # Every platform's tom_bs, tomspecs and md_export from the binaries layer, as
    # its hosts left them (create_macos_vsix.sh, create_linux_vsix.sh,
    # create_windows_vsix.ps1, compile_and_install there); how current each is,
    # is reported by create_all_vsix.sh.
    # The layer fast-forwarded to its remote first: the other hosts' binaries
    # pulled; a dirty or diverged layer stops here (scripts/binaries-layer.cjs
    # sync; TOM_LAYER_NO_SYNC=1 skips it).
    if [ "${TOM_LAYER_NO_SYNC:-0}" != "1" ]; then
        echo "🔄 Bringing the binaries layer level with its remote..."
        node scripts/binaries-layer.cjs sync || exit 1
    fi
    echo "📦 Bundling tom_bs, tomspecs and md_export from the binaries layer..."
    LAYER_ARGS=()
    [ -n "${TOM_LAYER_PLATFORMS:-}" ] && LAYER_ARGS=(--platforms "$TOM_LAYER_PLATFORMS")
    node scripts/binaries-layer.cjs bundle "${LAYER_ARGS[@]}" || exit 1
elif [ "$FROM_SOURCE" = "1" ] && [ "$NO_DART" = "1" ]; then
    # Without Dart there is nothing to compile tom_bs with: this VSIX carries no
    # bridge for the host, and the extension runs without DartScript.
    echo "📦 No Dart: no tom_bs is built for this host (DartScript will not be available)."
    echo "📦 No Dart ($TOM_NO_DART_REASON): the build tools' staleness check is skipped."
elif [ "$FROM_SOURCE" = "1" ]; then
    if ! command -v dart &> /dev/null; then
        echo "❌ Error: Dart SDK not found — cannot compile the bridge from source"
        exit 1
    fi
    GEN_DIR="$WORKSPACE_ROOT/tom_ai/d4rt/tom_d4rt_generator"
    GEN_PKG_CONFIG="$GEN_DIR/.dart_tool/package_config.json"

    # 0) The tom build tools in the binaries layer (buildkit, d4rtgen,
    #    reflectiongenerator, testkit, issuekit): each one whose build commit
    #    lags behind its package's source is rebuilt there, each package's
    #    versioner stamp committed by path; the rebuilt ones are named for the
    #    layer commit below (scripts/stale-build-tools.cjs). A failed build
    #    stops the install, as a failed tom_bs build does.
    echo "📦 Checking the tom build tools in the binaries layer..."
    TOOLS_PLAT="$(node -e 'process.stdout.write(process.platform + "-" + process.arch)')"
    ( cd "$SCRIPT_DIR" && node scripts/stale-build-tools.cjs --record "$BIN_STAGE/$TOOLS_PLAT/build-tools.rebuilt.json" ) || {
        echo "❌ Error: rebuilding a stale build tool failed (see above)"
        exit 1
    }

    # Map the running host to VS Code's platform-vs naming.
    case "$(uname -s)" in
        Darwin) BRIDGE_OS="darwin" ;;
        Linux)  BRIDGE_OS="linux" ;;
        *)      echo "❌ Unsupported host OS for from-source build: $(uname -s)"; exit 1 ;;
    esac
    case "$(uname -m)" in
        x86_64|amd64)   BRIDGE_ARCH="x64" ;;
        arm64|aarch64)  BRIDGE_ARCH="arm64" ;;
        *)              echo "❌ Unsupported host arch for from-source build: $(uname -m)"; exit 1 ;;
    esac
    BRIDGE_PLAT="$BRIDGE_OS-$BRIDGE_ARCH"
    DST_DIR="$BIN_STAGE/$BRIDGE_PLAT"
    mkdir -p "$DST_DIR"

    # 1) Versioner: increment the bridge build number and (re)generate
    #    lib/src/version.versioner.dart (compilation fails if it's missing).
    #    The versioner lives only inside buildkit, so prefer a prebuilt
    #    buildkit binary (PATH, then the tom_binaries layer); fall back to
    #    running it from buildkit's source via `dart run` so a fresh checkout
    #    with only the Dart SDK still works. `-R --project` targets the bridge
    #    from the workspace root without cd-ing into it.
    echo "📦 Running versioner (build number + version.versioner.dart)..."
    BUILDKIT_BIN=""
    if command -v buildkit &> /dev/null; then
        BUILDKIT_BIN="buildkit"
    elif [ -n "${TOM_BINARY_PATH:-}" ] && [ -x "$TOM_BINARY_PATH/$BRIDGE_PLAT/buildkit" ]; then
        BUILDKIT_BIN="$TOM_BINARY_PATH/$BRIDGE_PLAT/buildkit"
    elif [ -x "$HOME/tac/tom_binaries/tom/$BRIDGE_PLAT/buildkit" ]; then
        BUILDKIT_BIN="$HOME/tac/tom_binaries/tom/$BRIDGE_PLAT/buildkit"
    fi
    if [ -n "$BUILDKIT_BIN" ]; then
        ( cd "$WORKSPACE_ROOT" && "$BUILDKIT_BIN" -R --project tom_vscode_bridge :versioner )
    else
        echo "  ℹ buildkit binary not found — running versioner from source"
        BUILDKIT_DIR="$WORKSPACE_ROOT/tom_ai/basics/tom_build_kit"
        ( cd "$BUILDKIT_DIR" && dart pub get )
        ( cd "$WORKSPACE_ROOT" && dart --packages="$BUILDKIT_DIR/.dart_tool/package_config.json" "$BUILDKIT_DIR/bin/buildkit.dart" -R --project tom_vscode_bridge :versioner )
    fi

    # 2) Resolve dependencies for both the generator and the bridge.
    echo "📦 Resolving Dart dependencies (generator + bridge)..."
    ( cd "$GEN_DIR" && dart pub get )
    ( cd "$BRIDGE_DIR" && dart pub get )

    # 3) Regenerate the d4rt bridges for the bridge package. d4rtgen processes
    #    the project in its current directory, so run it from the bridge dir;
    #    --packages runs the generator's entrypoint directly from its source,
    #    without requiring it on PATH or as a dependency of the bridge.
    echo "📦 Regenerating d4rt bridges..."
    ( cd "$BRIDGE_DIR" && dart --packages="$GEN_PKG_CONFIG" "$GEN_DIR/bin/d4rtgen.dart" )

    # 4) Compile the bridge binary for THIS host straight into the extension's
    #    local bin/ — no $TOM_BINARY_PATH, no PATH lookup, no shared location.
    echo "📦 Compiling bridge binary from source for $BRIDGE_PLAT ..."
    for BIN in $BUNDLED_BINARIES; do
        ( cd "$BRIDGE_DIR" && dart compile exe "bin/${BIN}.dart" -o "$DST_DIR/${BIN}" )
        chmod +x "$DST_DIR/${BIN}"
        echo "  ✔ $BRIDGE_PLAT/${BIN} (from source)"
    done

    # 5) The regeneration and the versioner leave tracked files modified on
    #    every build. Put back what changed only by its time stamp (the
    #    bridges' `// Generated:` line, the version stamp when the version is
    #    the same); name what really changed, to be committed with the bridge.
    echo "📦 Checking what the regeneration changed..."
    node "$SCRIPT_DIR/scripts/bridge-generated-churn.cjs" "$BRIDGE_DIR"
else
    echo "📦 Bundling bridge binaries..."
    # The prebuilt tom_bs binaries are not rebuilt: compile_and_install.sh is
    # the install route on every host, and this one serves a machine without
    # the d4rt and bridge checkouts.
    echo "  ℹ The prebuilt tom_bs binaries in tom_binaries are not kept current; compile_and_install.sh builds a current one for this host."
    TOTAL_BUNDLED=0
    for PLAT_SPEC in "darwin-arm64:" "linux-x64:" "win32-x64:.exe"; do
        PLAT_ID="${PLAT_SPEC%%:*}"
        PLAT_EXT="${PLAT_SPEC#*:}"
        SRC_DIR="$TOM_BIN_DIR/$PLAT_ID"
        DST_DIR="$BIN_STAGE/$PLAT_ID"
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
    # The prebuilt binaries are only as fresh as the bridges they were built
    # from. With Dart at hand, say when the committed bridges lag behind the
    # scripting API (BRIDGE-FRESH-01, ~6 s); a warning, not a stop.
    if [ "$NO_DART" != "1" ] && command -v dart &> /dev/null; then
        # The bridge's lock decides what the bridge's tests run against: name
        # frozen tom_* resolutions (a warning; from source upgrades them).
        echo "📦 Checking the bridge's tom_* resolutions..."
        ( cd "$SCRIPT_DIR" && node scripts/bridge-lock-preflight.cjs --warn ) || true
        echo "📦 Checking that the committed d4rt bridges are fresh..."
        ( cd "$SCRIPT_DIR" && node scripts/check-bridge-fresh.cjs > /dev/null 2>&1 ) \
            && echo "  ✔ the committed bridges match the scripting API" \
            || echo "  ⚠️  The committed bridges of tom_vscode_bridge are stale or could not be checked (npm run check:bridges): tom_bs may lack scripting-API members. compile_and_install.sh rebuilds them."
    fi
    # Which bridge source the host's prebuilt tom_bs was built from (the
    # versioner stamp it prints on start), against the committed bridge sources:
    # a warning when it is older; compile_and_install.sh builds a fresh one.
    echo "📦 Checking which bridge source the prebuilt tom_bs was built from..."
    ( cd "$SCRIPT_DIR" && node scripts/check-tom-bs-provenance.cjs ) | sed 's/^/  /' || true
fi

# ── Bundle tomspecs for THIS host ──────
# The CodeSpecs tools (validate, trace over a trio) and the TomSpecs process
# check tools run tom_specs_clitool's tomspecs as a compiled binary from
# bin/<platform>/ — never via `dart run`. It is compiled here from
# tom_ai/ai_build, like tom_bs above in from-source mode, with the Dart SDK found at the start of this script. Without Dart the VSIX
# does not carry it: CodeSpecs validation and the process checks are unavailable.
if [ "$LAYER_BINARIES" = "1" ]; then
    : # taken from the binaries layer above
elif [ "$NO_DART" = "1" ]; then
    echo "📦 No Dart: tomspecs is not built (CodeSpecs validation and mapping and the TomSpecs process checks will not be available)."
else
    ( cd "$SCRIPT_DIR" && node scripts/build-validate-codespecs.cjs ) || {
        echo "❌ Error: building tomspecs failed"
        exit 1
    }
    # md_export (tom_md_export): the MD Browser's HTML and PDF export. Optional: without it the
    # Export writes the .readable.md only, so a failed build warns and the install goes on.
    ( cd "$SCRIPT_DIR" && node scripts/build-md-export.cjs ) || echo "⚠️  Building md_export failed: the MD Browser's HTML / PDF export will not be available."
fi

# ── The tom build tools (buildkit, d4rtgen, reflectiongenerator, testkit) ───
# Bundled as the last fallback (src/services/buildTools.ts): built by their own
# repositories, so every VSIX takes them from the binaries layer — this host's
# platform for a from-source or no-Dart build, the layer's platforms
# (TOM_LAYER_PLATFORMS) for --layer-binaries. A layer without them: the VSIX
# goes without them, with a warning (scripts/binaries-layer.cjs tools).
if [ "$BINARIES_ONLY" != "1" ]; then
    echo ""
    echo "📦 Bundling the tom build tools from the binaries layer..."
    TOOL_ARGS=()
    if [ "$LAYER_BINARIES" = "1" ]; then
        [ -n "${TOM_LAYER_PLATFORMS:-}" ] && TOOL_ARGS=(--platforms "$TOM_LAYER_PLATFORMS")
    else
        TOOL_ARGS=(--platforms "$(node -e 'process.stdout.write(process.platform + "-" + process.arch)')")
    fi
    ( cd "$SCRIPT_DIR" && node scripts/binaries-layer.cjs tools "${TOOL_ARGS[@]}" ) || true
fi

# ── Put the binaries built from source into the binaries layer ──────────────
# tom_binaries/tom/<platform>/ always holds the latest build of the host that
# built it, so a VSIX for several platforms can take theirs from there
# (scripts/binaries-layer.cjs publish: copy, build stamps, commit those files,
# push). A refused push leaves the commit local and is not fatal here.
if [ "$FROM_SOURCE" = "1" ] && [ "$NO_DART" != "1" ] && [ "$NO_LAYER" != "1" ]; then
    echo ""
    echo "📦 Putting this host's binaries into the binaries layer..."
    set +e
    ( cd "$SCRIPT_DIR" && node scripts/binaries-layer.cjs publish )
    PUBLISH_STATUS=$?
    set -e
    if [ "$PUBLISH_STATUS" = "1" ]; then
        echo "❌ Putting the binaries into the binaries layer failed (see above)"
        exit 1
    fi
fi
# The rebuilt build tools' record is publish's input only (consumed there; left by --no-layer).
rm -f "$BIN_STAGE"/*/build-tools.rebuilt.json
# Every binary is in place: bin.staging/ becomes bin/.
rm -rf "$SCRIPT_DIR/bin"
mv "$BIN_STAGE" "$SCRIPT_DIR/bin"
unset TOM_BINARIES_EXT_BIN
trap 'tom_build_lock_release' EXIT

if [ "$BINARIES_ONLY" = "1" ]; then
    echo ""
    echo "✅ Binaries built for this host and put into the binaries layer (no VSIX: --binaries-only)."
    exit 0
fi

# The provider SDKs (the Anthropic SDK and the Agent SDK with its Claude CLI)
# are not in the VSIX: they are devDependencies, which vsce leaves out, and the
# extension installs them on request (Provider SDKs page).

# ── The workspace template ───────────────────────────────────────────────────
# What @T: Setup New Workspace Folder unpacks: the workspace's config,
# guidelines, CLAUDE.md and the generic _ai folders, checked for personal files
# and literal secrets. Built into resources/ (packed into the VSIX) and copied
# beside the VSIX (scripts/build-workspace-template.cjs).
echo ""
echo "📦 Building the workspace template..."
( cd "$SCRIPT_DIR" && node scripts/build-workspace-template.cjs --copy-to "$SCRIPT_DIR" ) || {
    echo "❌ Building the workspace template failed (see above)"
    exit 1
}

# One VSIX per platform (TOM_SPLIT_PLATFORMS=1, the create_*_vsix scripts):
# `vsce package --target <platform>` for each platform bin/ holds (a
# from-source build: this host's only),
# each with only its own bin/<platform>/ (scripts/vsix-split.cjs), each
# checked; nothing is installed. VS Code installs a VSIX only on its platform.
if [ "${TOM_SPLIT_PLATFORMS:-0}" = "1" ]; then
    echo ""
    echo "📦 Packaging one VSIX per platform..."
    ( cd "$SCRIPT_DIR" && node scripts/vsix-split.cjs package --vsce "$VSCE_CMD" ) || {
        echo "❌ Packaging the per-platform VSIX files failed (see above)"
        exit 1
    }
    if [ "${TOM_SKIP_FINISH_TS:-0}" != "1" ]; then
        tom_print_vsix_path "$SCRIPT_DIR"
        echo "🕒 Finished at $(date '+%Y-%m-%d %H:%M:%S %Z')"
    fi
    exit 0
fi

# Package as VSIX
echo ""
echo "📦 Packaging extension as VSIX..."
# The README's relative links are rewritten against the package's folder in its
# repository (package.json `repository`; vsce itself would drop the folder).
# The remote control's certificate authority key (remote/ca/ca.key) ships on purpose (remote/ca/README.md):
# vsce's secret scan is told that private key is meant.
$VSCE_CMD package --skip-license --allow-package-secrets privatekey --readme-path MARKETPLACE.md --baseContentUrl "$(node scripts/vsix-base-url.cjs content)" --baseImagesUrl "$(node scripts/vsix-base-url.cjs images)"

if [ $? -eq 0 ]; then
    # Find the generated VSIX file
    VSIX_FILE=$(ls -t *.vsix 2>/dev/null | head -n 1)
    
    if [ -n "$VSIX_FILE" ]; then
        echo ""
        echo "✅ Package created: $VSIX_FILE"
        # The VSIX must be self-contained: SOM packages as real files, no symlinks.
        if ! node scripts/check-vsix-contents.cjs "$VSIX_FILE"; then
            echo "❌ The VSIX is not self-contained; not installing it"
            exit 1
        fi
        if [ -n "$CODE_CLI" ]; then
            # A build without Dart nobody asked for does not replace an installed extension that has tom_bs (vscimpb157).
            tom_refuse_degrading_install || exit 1
            echo ""
            echo "🚀 Installing extension in VS Code..."
            if "$CODE_CLI" --install-extension "$VSIX_FILE"; then
                # The default profile above; every profile with its own extension list that already has Tom AI
                # here (code --install-extension reaches only the default profile; scripts/vscode-profiles.cjs).
                while IFS= read -r tom_profile; do
                    [ -n "$tom_profile" ] || continue
                    echo "🚀 Installing into the VS Code profile \"$tom_profile\"..."
                    if ! "$CODE_CLI" --install-extension "$VSIX_FILE" --profile "$tom_profile"; then
                        echo "❌ Failed to install extension into the profile \"$tom_profile\""
                        exit 1
                    fi
                done < <(node scripts/vscode-profiles.cjs targets)
                echo ""
                echo "✅ Extension installed successfully!"
                echo ""
                echo "🔄 Reloading VS Code window..."
                echo "   Please manually reload: Cmd+Shift+P → 'Developer: Reload Window'"
            else
                echo "❌ Failed to install extension"
                exit 1
            fi
        elif [ "$PACKAGE_ONLY" = "1" ]; then
            echo ""
            echo "📦 Package only: not installed (install the VSIX with \`code --install-extension\`, path below)."
        else
            echo ""
            echo "⚠️  Not installed: no VS Code CLI found — not on PATH, not in the VS Code installation (set TOM_CODE_CLI to its path, or install the VSIX by hand, path below)."
        fi
    else
        echo "❌ Could not find generated VSIX file"
        exit 1
    fi
else
    echo "❌ Failed to package extension"
    exit 1
fi

# The closing lines: the VSIX path, the no-Dart warning, the finish time and
# the warning again, so it is the last thing on screen. A wrapper
# (compile_and_install.sh) sets TOM_SKIP_FINISH_TS=1 and prints them itself,
# so they appear once.
if [ "${TOM_SKIP_FINISH_TS:-0}" != "1" ]; then
    tom_print_layer_unpushed_warning "$SCRIPT_DIR"
    tom_print_vsix_path "$SCRIPT_DIR"
    [ "$NO_DART" = "1" ] && tom_print_no_dart_warning "$TOM_NO_DART_REASON" "$FROM_SOURCE"
    echo "🕒 Finished at $(date '+%Y-%m-%d %H:%M:%S %Z')"
    [ "$NO_DART" = "1" ] && tom_print_no_dart_warning "$TOM_NO_DART_REASON" "$FROM_SOURCE"
fi
exit 0

# Shared by create_macos_vsix.sh and create_linux_vsix.sh (sourced, bash): one
# VSIX for this host's platform, its Dart binaries built from source here.
# (create_windows_vsix.ps1 is the PowerShell counterpart.)
#
#   tom_vsix_host_platform            darwin-arm64 / linux-x64 / win32-x64, or "<uname -s> <uname -m>"
#   tom_create_platform_vsix <platform> <script name> [--no-release]
#
# The platform comes from `uname -s` / `uname -m` (a test fakes them on PATH).

# The VSIX platform of this host (`uname`), or its `uname -s uname -m` when it is none of the three.
tom_vsix_host_platform() {
    local os arch
    os="$(uname -s)"
    arch="$(uname -m)"
    case "$os/$arch" in
        Darwin/arm64) echo "darwin-arm64" ;;
        Linux/x86_64|Linux/amd64) echo "linux-x64" ;;
        MINGW*/x86_64|MSYS*/x86_64|CYGWIN*/x86_64) echo "win32-x64" ;;
        *) echo "$os $arch" ;;
    esac
}

# How a platform is named in the messages, and which script builds it.
tom_vsix_platform_label() {
    case "$1" in
        darwin-arm64) echo "macOS arm64 (Apple silicon)" ;;
        linux-x64) echo "Linux x64" ;;
        win32-x64) echo "Windows x64" ;;
        *) echo "$1" ;;
    esac
}
tom_vsix_platform_script() {
    case "$1" in
        darwin-arm64) echo "create_macos_vsix.sh" ;;
        linux-x64) echo "create_linux_vsix.sh" ;;
        win32-x64) echo "create_windows_vsix.ps1" ;;
        *) echo "" ;;
    esac
}

# Stops (exit 1) unless this host is <platform>; the message names this host and the script for it.
tom_require_vsix_platform() {
    local want="$1" script="$2" here hint other
    here="$(tom_vsix_host_platform)"
    [ "$here" = "$want" ] && return 0
    other="$(tom_vsix_platform_script "$here")"
    if [ -n "$other" ]; then hint="use $other or create_all_vsix.sh"; else hint="use create_all_vsix.sh"; fi
    echo "❌ $script builds the $want VSIX and must run on $(tom_vsix_platform_label "$want"); this is $(uname -s) $(uname -m) — $hint."
    exit 1
}

tom_create_platform_vsix() {
    local platform="$1" script="$2" dir no_release=0 precheck vsix
    shift 2
    dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
    for arg in "$@"; do
        case "$arg" in
            --no-release) no_release=1 ;;
            -h|--help) awk 'NR > 2 && /^#/ { sub(/^# ?/, ""); print; next } NR > 2 { exit }' "$dir/$script"; exit 0 ;;
            *) echo "❌ Unknown option: $arg (usage: $script [--no-release])"; exit 1 ;;
        esac
    done
    tom_require_vsix_platform "$platform" "$script"
    # shellcheck source=scripts/install_summary.sh
    source "$dir/scripts/install_summary.sh"
    # The release must name a commit anyone can check out: checked before anything is built.
    precheck="$(tom_release_precheck "$dir" "$no_release")"
    if ! ( cd "$dir" && node scripts/find-dart.cjs > /dev/null ); then
        echo "❌ $script builds tom_bs, tomspecs and md_export from source and needs the Dart SDK, which was not found."
        echo "   Without Dart: create_all_vsix.sh packs every platform's VSIX with the binaries from tom_binaries."
        exit 1
    fi

    export TOM_BRIDGE_FROM_SOURCE=1
    export TOM_PACKAGE_ONLY=1
    # One VSIX, tom-ai-extension-<platform>.vsix, for this host's platform only (bin/ holds no other).
    export TOM_SPLIT_PLATFORMS=1
    export TOM_SKIP_FINISH_TS=1
    "$dir/install_extension.sh"

    vsix="$dir/$(cd "$dir" && node -e "process.stdout.write(require('./scripts/vsix-split.cjs').vsixName('$platform'))")"
    if [ ! -f "$vsix" ]; then
        echo "❌ No $(basename "$vsix") was packed (see above)."
        exit 1
    fi
    tom_print_layer_vsix_summary "$dir" "$platform"
    tom_release_publish "$dir" "$vsix" "$script" "$precheck" "$no_release"
    echo "🕒 Finished at $(date '+%Y-%m-%d %H:%M:%S %Z')"
}

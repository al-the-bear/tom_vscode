# Reinstall Extension Workflow

Use this workflow after changing extension code when the runtime doesn't reflect expected behavior.

## Steps

1. Typecheck: `npx tsc --noEmit`. Fix all errors and Problems-pane warnings first.
2. Install the updated extension in the target VS Code host with
   `compile_and_install.sh` / `.ps1` — the install route on every host. It
   builds `tom_bs` from the bridge sources for that host and puts it, with
   `tomspecs`, into the binaries layer (below). The prebuilt `tom_bs`
   binaries in `tom_binaries` are only as current as the last from-source build
   on each platform's host, so `install_extension.*`, which bundles them, is
   only for a machine without the d4rt and bridge checkouts, and its bridge may
   lack newer scripting-API members (`npm run binaries:report` says per
   platform). It installs into the default VS Code profile and into every
   profile with its own extension list that already has Tom AI
   (`scripts/vscode-profiles.cjs`, tests `vscodeProfiles.test.ts` VP-1 – VP-3).
3. Reload the VS Code window (`Developer: Reload Window`). Until it is reloaded, a window runs the build it started with: its status bar says **Reload: newer Tom AI build**, and `tomAi_getWorkspaceInfo` answers `build.reloadNeeded: true` (`tomAi_getQuestWindowStatus` per window). A live check of a new feature reads that first and stops with "reload first" instead of testing old code.
4. Re-run the affected command or open the affected view.

The tom_vscode_bridge d4rt bridges: a from-source install
(`compile_and_install.*`) regenerates them and runs the versioner, then
`scripts/bridge-generated-churn.cjs` puts back every file that changed only by
its time or build stamp and names the bridge files that really changed — commit
those with the bridge; a build leaves nothing else modified. The prebuilt
install runs `npm run check:bridges` (the bridge's
BRIDGE-FRESH-01 test, ~6 s) and warns when the committed bridges lag behind the
scripting API, since the prebuilt `tom_bs` was built from them. It then says which bridge source the
host's prebuilt `tom_bs` itself was built from (`npm run check:tom-bs`,
`scripts/check-tom-bs-provenance.cjs`): `tom_bs` prints its versioner stamp
(`[BSTART] Version: 1.0.0+38.42e69c0 (…)`) when started with an empty stdin, and
the bridge files whose content changed since that commit — the stamp and the
generators' `// Generated:` lines ignored — are named in a warning. The install
goes on; `compile_and_install` builds a fresh `tom_bs`.

The tom_* resolutions of the build's locks: `tom_vscode_bridge/pubspec.lock`
and `tom_d4rt_generator/pubspec.lock` (the build runs the d4rt generator from
its own checkout, with that lock) are machine-local (gitignored) and
`dart pub get` never moves them, so a host can hold a tom_* release that meets
every declared lower bound and still lacks an API the regenerated bridges call
— which used to fail only at `dart compile exe`, after the whole build — or a
fix the generator needs (`tom_analyzer_shared` 0.8.1, whose summaries no longer
drop a package's analyzer-excluded files). `scripts/bridge-lock-preflight.cjs`
compares each hosted tom_* package of both locks (the generator's when that
checkout is there; a folder argument checks that one package only) with its
newest release: pub.dev's latest (`PUB_HOSTED_URL`
when set), or, when pub.dev cannot be reached, the newest version in the local
pub cache — a floor, since a cold cache under-reports; a package neither can
answer for is named as not measured and never counted behind. From source
(`compile_and_install.*`) it runs right after the Dart SDK is found, before
anything is built, with `--fix`: `dart pub upgrade` of the whole lock when a
tom_* package is behind (naming only those packages left them where the lock's
other packages held them: the bridge's build_runner and test kept analyzer 10
and with it tom_d4rt_generator 1.52.0), then names any package still behind (a version constraint can hold
it, which is reported, not fatal); a failing upgrade stops the install. The
prebuilt route runs it with `--warn` beside `check:bridges`: it names the
packages and the upgrade command and goes on. By hand:
`npm run check:bridge-lock` (`node scripts/bridge-lock-preflight.cjs --warn`;
add `--offline` to read only the cache). Tests: BLP-1 – BLP-7 (`bridgeLockPreflight.test.ts`).

The install scripts (`install_extension.sh` / `.ps1`, `compile_and_install.*`)
build the TomSpecs SOM packages from the sibling `tom_ai/ai_build/` checkout
(`npm run som:pack`) before `npm install`. An install fails at that step when
ai_build is missing or does not build; `TOM_SOM_AI_BUILD` points it at another
location. Working by hand, run `npm run som:pack` before `npm install` whenever
the SOM sources changed: npm otherwise keeps the old tarball. The script packs
ai_build's working tree and warns about uncommitted changes in it; another
session's work in progress would otherwise end up in the extension. Use
`npm run som:pack -- --from-head` to pack only what is committed, and
`TOM_SOM_FROM_HEAD=1 ./compile_and_install.sh` for an install while a release
is in flight in ai_build (CS-2-B names it when the packed model is ahead of
ai_build's HEAD). Right after
`npm install` the scripts run `scripts/check-som-installed.cjs`
(`npm run som:check`): the installed model's `modelHash` must equal the one the
pack recorded, so an install never ships a model npm kept from an earlier pack.
Between installs, the CodeSpecs freshness test (CS-2-B) fails once ai_build's
model moves on; `npm run som:pack && npm install` (what every install does)
brings the checkout level. Which bundled copies an ai_build change has made
stale — the SOM packages, the CodeSpecs resources, the `tomspecs` binary — is
answered by buildkit's rule `release.bundled-copies`, configured in this
package's `buildkit.yaml` (run by hand from the agent container's root:
`buildkit :check --path tom_ai/vscode/tom_vscode_extension --rule
release.bundled-copies`), which compares each copy with ai_build's HEAD and
names its repack command; `som:pack` records the commit it
packed in `vendor/tom_som/versions.json` (`aiBuild`) for it. The install
scripts also compile `tomspecs` (tom_specs_clitool's binary, which the tools call) into
`bin/<platform>/` (`npm run codespecs:build`; with `TOM_SOM_FROM_HEAD=1`, or by hand
`npm run codespecs:build -- --from-head`, from an export of ai_build's committed HEAD, stamped
with that commit and `dirty: false`) with the Dart SDK, and beside it `md_export`
(tom_md_export's binary, the MD Browser's HTML / PDF export; `npm run mdexport:build`,
`scripts/build-md-export.cjs`) — optional: a failed `md_export` build only warns, and without it
the Export writes the `.readable.md` alone. Both install
scripts look for it first (`scripts/find-dart.cjs`): `dart` on
PATH, then `DART_SDK`, `FLUTTER_ROOT`, the folder of `flutter` on PATH, and
known locations (`~/Desktop/development/flutter/bin`, `~/flutter/bin`,
`/opt/flutter/bin`, `/opt/homebrew/bin`, …; on Windows `~\flutter\bin`, `C:\src\flutter\bin`,
`C:\tools\dart-sdk\bin`, …), and put the found folder on PATH for the rest of
the install. When none holds `dart` (or `--no-dart` / `-NoDart` is given,
or `TOM_NO_DART=1`), the install goes on in no-Dart mode: the bridge-lock
preflight, the from-source bridge build, the bridge freshness checks and the
`tomspecs` build are skipped, and the scripts end with a red warning
before and after the Finished line. `TOM_FIND_DART_DISABLE=1` makes
`find-dart.cjs` find nothing, to take the not-found route on a machine with
Dart. The wrappers (`compile_and_install.*`) settle the mode before calling the
base script and print the closing lines (`scripts/install_summary.sh` / `.ps1`):
the VSIX path, the warning, the finish time, the warning again. Beside each binary the build writes
`<name>.build.json` (`tomspecs.build.json`), a hash of its source; `npm run codespecs:check`
(and the test CV-8) say when tom_specs_clitool moved on since, so the binaries
need `npm run codespecs:build` again. The stamp names the clitool's commit
(`clitool.head`, `dirty`) only when ai_build is the top level of its own git
repository; an export of it (`git archive HEAD` into a folder passed as
`TOM_SOM_AI_BUILD`) has no `.git`, and its stamp carries `head: null`,
`dirty: null` and a `note` instead of the enclosing repository's commit
(`isOwnGitRepo` in `scripts/codespecs-binary-stamp.cjs`). With
`TOM_SOM_AI_BUILD` set, the install says that the SOM packages and the CLIs
come from there while the extension's tests read `tom_ai/ai_build`'s working
tree. The stamps are not packaged.

**Stale build tools are rebuilt.** A from-source build (`compile_and_install.*`)
runs `scripts/stale-build-tools.cjs` before it builds `tom_bs`. For each
build tool the VSIX bundles (`BUILD_TOOLS` of `scripts/binaries-layer.cjs`:
`buildkit`, `d4rtgen`, `reflectiongenerator`, `testkit`, `issuekit`) it reads
the build commit from this host's layer binary (`--version`,
`<version>+<build>.<commit>`) and finds the package that builds it from every
`buildkit.yaml` under `tom_ai/` (`compiler: executables:`, no hard-coded map).
The tool is stale when the binary is missing, its build commit is not an
ancestor of that package repository's `HEAD`, or a commit touching the
package's `lib/`, `bin/` or `pubspec.yaml` came after it — the versioner's
stamp (`lib/**/*.versioner.dart`, committed after each build) left out. A
stale tool is rebuilt in its package with `buildkit --scan . --not-recursive
:versioner --force :compiler --force` (`:pubget` first without a `package_config.json`),
`TOM_BINARY_PATH` set to the layer. `buildkit` goes first; its package opts
out of being compiled by buildkit (`skip-compile-with-buildkit`), so it gets
the versioner from its source and `dart compile exe` to `buildkit.new`, the
running one set aside as `buildkit.old` (ignored by `tom_binaries`). Each
package's regenerated `version.versioner.dart` is committed in its repository
by path; one that had changes before the build is held and named. A rebuild
counts as failed when the build exits non-zero or the binary's `--version` does
not change; the summary names each tool (current, rebuilt old → new, failed
with the output's tail) and a failure stops the install. The rebuilt tools are
written to `bin.staging/<platform>/build-tools.rebuilt.json`, which `publish`
consumes: it commits each binary, its `<tool>.buildkit.json` and its project's
step record (`.buildkit/steps/<project>.json`) with `tom_bs` and the CLIs.
`--no-layer` still rebuilds into the layer and commits nothing there; the
record is removed before `bin.staging/` becomes `bin/`. Without Dart the
check is skipped with one line. `npm run tools:check` reports without
rebuilding. Tests: `staleBuildTools.test.ts` (ST-1 – ST-5).

**A failed binary step keeps `bin/`.** `build-validate-codespecs.cjs`
compiles all three CLIs into `out/codespecs-build/<platform>/` and copies
them with their stamps into `bin/<platform>/` only when every one built; a
failure leaves the binaries and stamps there as they were and says so. The
install scripts put every binary together in `bin.staging/`
(`TOM_BINARIES_EXT_BIN` for the node steps: the layer bundle, the CLIs, the
build tools, the layer publish, the tom_bs provenance check) and replace
`bin/` with it only after the last of those steps; a step that fails stops
the install as before, and the closing message says that `bin/` is unchanged
and the previous binaries and stamps are kept (sh: an EXIT trap; ps1: a
`try` / `finally`). The install does not go on to package with the old
binaries: a failure still stops it. `bin.staging/` is gitignored and never
packaged; the next install clears it. Tests: `codespecs-binary-stamp.test.ts`
(BS-5, BS-6), `installBinStaging.test.ts` (IB-1 – IB-3). After packaging,
`node scripts/check-vsix-contents.cjs` confirms that the VSIX carries the SOM
packages as real files and no symlinks, and lists per platform which of
`tom_bs` / `tomspecs` it carries (informational: a VSIX without them
is valid). It fails a VSIX that carries a provider SDK (anything under
`node_modules/@anthropic-ai/`, or a `bin/<platform>/claude[.exe]`). Both help
pages it requires (`resources/dart_binaries/missing_dart_binaries.md`,
`resources/agent_sdk/missing_agent_sdk_cli.md`) are what a window shows when
one of those is missing; it also requires the provider manifest and the
Provider SDKs page.

**Provider SDKs are not packaged.** `@anthropic-ai/sdk` and
`@anthropic-ai/claude-agent-sdk` are devDependencies (types, tests), which
vsce leaves out. The extension installs them on request (Provider SDKs page,
`src/handlers/providerSdks-handler.ts`; `src/services/providerInstaller.ts`:
tarballs from the npm registry, integrity-checked, unpacked into a staging
folder, swapped in, recorded in `providers-state.json`) into
`<globalStorage>/providers/<provider>/node_modules`, at the versions of
`resources/providers/providers.json`. That manifest is written from
`package-lock.json` by `npm run providers:manifest`
(`scripts/build-provider-manifest.cjs`): every provider's roots, their
dependency closure, the per-platform CLI packages (os / cpu / libc), each with
tarball URL and integrity. After an `npm install` that moves an SDK version,
run it again and commit the manifest (`npm run providers:check`, test PS-1).
At run time `src/services/providerRuntime.ts` loads `@anthropic-ai/sdk` with a
`require` rooted in the provider folder and the Agent SDK by its `sdk.mjs` file
URL; the CLI is handed to the SDK as `pathToClaudeCodeExecutable`. In a
development checkout, when no provider is installed, the devDependencies
stand in (`TOM_PROVIDER_SDKS_NO_DEV_FALLBACK=1` turns that off, as a VSIX
runs). Tests: `providerSdks.test.ts` (PRSD-1 – PRSD-6, a local registry),
`providerSdksPage.test.ts` (PSP-1 – PSP-4), `agentSdkCli.test.ts` (ASC-1 – ASC-5).

Before packaging, both installers build the workspace template
(`scripts/build-workspace-template.cjs`, `npm run template:build`) in two
parts. `root/`, from the root (`--root`, default the nearest folder above the
extension with `.tom/tom_root.yaml`): `.tom/tom_root.yaml`, the config (its
issue / test panel repositories and command lines emptied: `genericConfig`),
`.tom/json-schema/workspaces/`, the root guidelines with `workspace_agents.md`,
CLAUDE.md, an AGENTS.md stub the build writes (`ROOT_AGENTS_STUB`), `_ai`
roles / role types / processes / schemas / format-version.yaml and
the starting quest `tomai_introduction`, plus `.tom/workspace_template.json`
(type `dart`, version 2, both parts' files, the `{{root}}` token).
`workspace/`, from the workspace folder (`--workspace`, default the
container): an empty `.tom/`, AGENTS.md, CLAUDE.md (its import of the shared
file written as `@{{root}}/…`) and `_agent_guidelines/` without this
workspace's projects and checks guidelines, the ones that only point into its
packages, and the transition copies of root guidelines (links to them point to
the root's copy through the token). `.github/copilot-instructions.md` is not
packed. From the quest it
leaves out what its use on this machine writes (`history/`, `session-todo.*`,
the host's `config/extension_config`, `config/process-state`); anywhere else such host-bound
files, and literal secrets, make it refuse and write nothing. The result is
`resources/workspace_template.zip` (in the VSIX, required by
`check-vsix-contents.cjs`) and a copy beside the VSIX; @T: Setup New Workspace
Folder unpacks it. Markdown is packed without its `<!-- workspace-specific -->`
blocks (CLAUDE.md and its mirror end with the workspace's own part, which the
template leaves out) and without list items or table rows linking to a
left-out file (`templateFileData`, `EXCLUDED_PATHS`).

**Packaging without installing** (private distribution), five scripts, all
through `install_extension.*` in its package-only mode (`--package-only` /
`-PackageOnly` / `TOM_PACKAGE_ONLY=1`: no uninstall, no prompt, no
`code --install-extension`), each packing one VSIX per platform
(`TOM_SPLIT_PLATFORMS=1`, below):

- **`create_all_vsix.sh` / `.ps1`** — the three platforms' VSIX from the
  binaries layer, no Dart step: the layer is the workspace's `tom_binaries`
  checkout, `--layer <dir>` (`-Layer`), or with `--clone` (`-Clone`, or when
  neither exists) a fresh shallow clone of the public `al-the-bear/tom_binaries`
  into `.tom_binaries/` (never reset: removed and cloned again). It runs
  `binaries-layer.cjs sync` (a fast-forward of the layer checkout only; a dirty
  or diverged layer refused), then `binaries-layer.cjs require --platforms
  darwin-arm64,linux-x64,win32-x64` (a missing `tom_bs` / `tomspecs` refused),
  then one package-only run with `TOM_LAYER_BINARIES=1`, `TOM_LAYER_PLATFORMS`
  and `TOM_LAYER_NO_SYNC=1`.
- **`create_macos_vsix.sh`, `create_linux_vsix.sh`** (through
  `scripts/create_platform_vsix.sh`) **and `create_windows_vsix.ps1`** — this
  host's platform only: the platform checked first (`uname -s` / `uname -m`;
  `$IsWindows` and `PROCESSOR_ARCHITECTURE`), a wrong one refused naming the
  script for this machine; the Dart SDK required; a from-source package-only run
  (`TOM_BRIDGE_FROM_SOURCE=1`), which puts the binaries into the layer
  (`publish`) where `create_all_vsix` takes them. A fresh `bin.staging/` holds
  only this platform, so one `tom-ai-extension-<platform>.vsix` is packed.

They end with the VSIX paths, the template path, the per-platform report of
`check-vsix-contents.cjs --target` and `binaries-layer.cjs report`. Tests:
`createVsixScripts.test.ts` (CS-1 – CS-7: the order of the steps, create_all's
refusals run for real on a throw-away layer, the platform check run with a faked
`uname`, the old scripts' names gone).

**The VSIX as a download.** Every `create_*_vsix` script (sh and ps1) ends
with `scripts/vsix-release.cjs` (`tom_release_precheck` / `tom_release_publish`
in `scripts/install_summary.sh`, `Get-TomReleasePrecheck` / `Publish-TomRelease`
in the `.ps1` one): at its start `precheck` records whether the tom_vscode
checkout is clean and pushed (the release must name a commit anyone can check
out); at its end `publish` uploads the VSIX files as assets of the GitHub
Release `vscode-extension-latest` of `al-the-bear/tom_binaries` (`gh release
create` the first time, `gh release upload --clobber` and `gh release edit`
after): each per-platform VSIX as its own asset,
`tom-ai-extension-<platform>.vsix` (`--vsix` once per file; a file naming no
platform is refused) — `create_all_vsix` three, a single-platform script one,
the other assets kept and listed (a leftover single `tom-ai-extension.vsix` as
an older build no longer made) — links
`https://github.com/al-the-bear/tom_binaries/releases/download/vscode-extension-latest/tom-ai-extension-<platform>.vsix` —
and writes `vscode_extension/vsix/README.md` there (commit, date, size,
script, one download per platform with the Dart binaries and build tools it
carries and their stamps, the release's other assets listed), committed and
pushed in the tom_binaries checkout, else through the GitHub API. Skipped with
a warning, the VSIX left local and the script still succeeding: `--no-release`
/ `-NoRelease`, a dirty or unpushed checkout, HEAD moved during the build, no
`gh`, no login that may push. Before bundling from the layer, `install_extension.*`
runs `binaries-layer.cjs sync`, a refusal fatal (`TOM_LAYER_NO_SYNC=1` skips it;
`create_all_vsix` syncs itself first). Tests: `vsixRelease.test.ts` (VR-1 –
VR-6), `binariesLayer.test.ts` (BL-7, BL-13).

**Versions and the download page.** After the latest release, the same run
uploads its files into the release of the version in `package.json`,
`vscode-extension-v<version>` (created the first time without GitHub's
*latest* mark, `--clobber` after), and rebuilds the download page from every
version release: `vscode_extension/README.md` and `docs/index.html` (GitHub
Pages, <https://al-the-bear.github.io/tom_binaries/>) in tom_binaries, newest
version first, committed by path and pushed (`scripts/vsix-versions.cjs`;
`node scripts/vsix-versions.cjs page` rebuilds the page alone). Raise the
version before a VSIX meant for others. Tests: `vsixVersions.test.ts`
(VV-1 – VV-5).

**The Visual Studio Marketplace.** A new version release starts the workflow
`.github/workflows/tomai_publish.yml` in tom_binaries: it downloads the
release's per-platform VSIX, checks their version against the tag and
publishes each with `vsce publish --oidc --packagePath <file>` (the
Marketplace's trusted publishing: the publisher `peter-nicolai-alexis-kyaw`
has a policy for al-the-bear/tom_binaries and this workflow; no token is
stored). Run it by hand for an existing release: `gh workflow run
tomai_publish.yml -R al-the-bear/tom_binaries -f
tag=vscode-extension-v<version>`. A rebuild of an already published version
replaces the release's files but cannot be published again (the Marketplace
refuses a version twice): raise the version.

**One VSIX per platform.** Every `create_*_vsix` script sets
`TOM_SPLIT_PLATFORMS=1` (with package-only; `install_extension.*` refuses it
otherwise): after `bin/<platform>/` is filled (every platform's from the layer,
or this host's built from source), `scripts/vsix-split.cjs package` first
removes the per-platform VSIX of platforms it does not pack (an earlier run's),
then runs, for each platform `bin/` holds,
`vsce package --target <platform> --ignoreFile .vsix-split/vscodeignore-<platform>
-o tom-ai-extension-<platform>.vsix` (the ignore file is `.vscodeignore` plus
the other platforms' `bin/<p>/**`; nothing is moved; it lives outside `out/`, which each
`vsce package` wipes through its prepublish compile, and goes when the packing is done) and checks it with
`check-vsix-contents.cjs <vsix> --target <platform>` (another platform's `bin/`
fails it). The summary (`tom_print_layer_vsix_summary` / `Write-TomLayerVsixSummary`)
lists every VSIX (`tom_platform_vsixes` / `Get-TomPlatformVsixes`, `vsix-split.cjs
list`). `compile_and_install.*` keeps one VSIX without a target. Tests:
`vsixSplit.test.ts` (VSSP-1 – VSSP-7).

**Typst in the layer.** `md_export`'s PDF engine is not built here: `node scripts/binaries-layer.cjs typst
<version>` downloads Typst's official release for each of `DEFAULT_PLATFORMS`, checks each archive against the
release's sha256 digest, puts `typst[.exe]` with `typst.source.json` (version, asset, url, sha256) into
`tom_binaries/tom/<platform>/`, commits exactly those files and pushes. `binaries-layer.cjs tools` bundles it
with the build tools (`EXTERNAL_TOOLS`), its `typst.bundle.json` naming the release; the MD Browser's Export
passes it to md_export (`--typst`). Run it again with a newer version to update it.

**The binaries layer** (`tom_binaries/tom/<platform>/`): every from-source build
(`TOM_BRIDGE_FROM_SOURCE=1`: `compile_and_install.*` and the single-platform create scripts) ends its
Dart part with `node scripts/binaries-layer.cjs publish`: it copies this host's
`tom_bs`, the clitool binary `tomspecs` with its `<name>.build.json` and, when it was built, `md_export` with
`md_export.build.json` (a hash of tom_md_export's lib/, bin/ and pubspec.yaml, CRLF normalised; its untracked
pubspec.lock is left out, so every host hashes alike) there (deleting the retired clitool binaries, `RETIRED_CLITOOL_BINARIES` of `scripts/codespecs-binary-stamp.cjs`, from that folder in the same commit), writes
`tom_bs.build.json` (the versioner stamp `tom_bs` prints on start, its build
time, the host, and `bridgeSourceHash`: the bridge's lib/ and bin/ Dart files
and pubspec.yaml as built, without the versioner file and the `// Generated:`
lines, CRLF normalised; kept when the binary is byte-identical), commits exactly those
files (`git commit -- <paths>`, nothing else in the layer) and pushes. A refused
push exits 3: the commit stays local, the install goes on, and nothing pulls
the layer. Such commits pile up, one per install, and the refusal scrolls past
mid-build, so the closing lines of every install (`install_extension.*`,
`compile_and_install.*`, also with `--binaries-only`) repeat it:
`binaries-layer.cjs unpushed` fetches, counts the layer's commits not on its
remote and says to push them with `/tom_push_binaries`; silent when the layer
is level. It never merges, rebases or pushes. `--no-layer` / `-NoLayer` / `TOM_NO_LAYER=1` skips it.
`--binaries-only` / `-BinariesOnly` (`TOM_BINARIES_ONLY=1`) builds only the two
binaries and publishes them: SOM pack, npm, TypeScript, the Agent SDK CLI, the
template and vsce are skipped. `--layer-binaries` / `-LayerBinaries`
(`TOM_LAYER_BINARIES=1`, `TOM_LAYER_PLATFORMS=a,b`) builds nothing with Dart
and bundles every platform's two binaries from the layer
(`binaries-layer.cjs bundle`; the stamps stay out of the VSIX).
`binaries-layer.cjs report` (`npm run binaries:report`) gives, per platform,
each binary's stamp and whether it is older than the sources here: `tom_bs`
is current when its `bridgeSourceHash` is the bridge sources' hash here
(uncommitted edits included), else `check-tom-bs-provenance.cjs`'s
`changedSince` on its stamp's commit decides,
each clitool binary through its stamp's source hash against
`codespecs-binary-stamp.cjs`'s `sourceHash` (of that binary) now.

The layer is public, so its build stamps and commit messages name the
platform, never the host. Binaries are built and bundled for darwin-arm64,
linux-x64 and win32-x64 (`binaries-layer.cjs` `DEFAULT_PLATFORMS`): each
platform's host refreshes its own folder — `create_<platform>_vsix` or
`compile_and_install` (`--binaries-only` for the binaries alone) there — and
`create_all_vsix` collects them. Tests: `binariesLayer.test.ts` (BL-1 – BL-13
against throw-away git repositories).

**The details page is `MARKETPLACE.md`**, the users' overview (prerequisites, getting started,
the panels, Dart scripting): every installer packs it as the VSIX's `readme.md`
(`vsce package --readme-path MARKETPLACE.md`, vsce 4 through `npx --yes @vscode/vsce@4`),
and `.vscodeignore` leaves `README.md` (this repository's documentation) out, since
vsce refuses both in one VSIX. *@T: Show Extension Help* opens the same overview.

`vsce package` rewrites the README's relative links into absolute ones for the
extension's details page. Every installer passes the base URLs from
`node scripts/vsix-base-url.cjs content|images`, which reads package.json's
`repository` (the tom_vscode repo, folder `tom_vscode_extension`, branch
`main`). vsce's own guess from that field would drop the folder, so the URLs are
never hard-coded in a script and never left to vsce (VB-1 – VB-3).

## When required

- Changes to `package.json` contributions (commands, menus, keybindings, custom editors, activation events).
- Activation-time wiring changes (new handlers, new service singletons).
- Webview resource / runtime mismatches (changed HTML builders, new codicon / script references).
- Stale command metadata in host instance after renames.
- JSON Schema changes in `config/tom_vscode_extension.schema.json` (settings UI caches schemas).

## What doesn't need reinstall

- Pure logic changes inside handler methods — a reload window is usually enough.
- Markdown doc updates — no reload needed.
- Config file edits under `_ai/` — hot-reloaded by file watchers.

## Verification

- Command appears with updated title / keybinding in the palette.
- Panel / view naming and sections are updated (`@CHAT`, `@WS`, `@TOM`).
- No activation errors in "Extension Host" output or "Tom Debug" output channel.
- For chat changes: send a test prompt and confirm trails land in the session's folder, `_ai/quests/<quest>/history/<host>/sessions/<session>/` (`live-trail.md`, `trail/`), and the turn in the host trail `history/trail.<host>.md`.

## Unattended runs on Windows (over SSH)

`compile_and_install.ps1` runs unattended: it sets `TOM_BRIDGE_FROM_SOURCE=1`,
which also auto-confirms the package prompt. Running it with its output sent to
a log works under Windows PowerShell 5.1 and PowerShell 7:

```powershell
& .\compile_and_install.ps1 *> C:\Code\al_the_bear\inhouse\second_wind\enterprise_flutter\tom_agent_container\ztmp\<quest>_<yymmdd>_<todo-id>_install.log
```

`install_extension.ps1` keeps `$ErrorActionPreference = "Stop"`. Under PS 5.1
that preference turns any line a native program writes to stderr into a
terminating `NativeCommandError`, but only when output is redirected. For that
reason every native call (`npm`, `dart`, `node`, `nvm`, `vsce`, `code`) runs
through the script's `Invoke-Native { ... }`, which sets `Continue` for that
call alone, and is followed by a `$LASTEXITCODE` check. The extension test
`src/utils/__tests__/installScriptNativeCalls.test.ts` fails if a native call is
added without the wrapper. If you add a native call, wrap it and check its exit
code.

A build takes several minutes, so start it in a way that outlives the SSH
session:

- **Use a WMI-created process.** `Invoke-CimMethod -ClassName Win32_Process
  -MethodName Create` starts a process that is not a child of the SSH session,
  so it keeps running after the session closes. Do the redirection at the
  `cmd.exe` level, so that PowerShell's stream handling does not decide what
  reaches the log:

  ```powershell
  Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
    CommandLine = 'cmd.exe /c powershell.exe -NoProfile -ExecutionPolicy Bypass -File C:\Code\al_the_bear\inhouse\second_wind\enterprise_flutter\tom_agent_container\tom_ai\vscode\tom_vscode_extension\compile_and_install.ps1 > C:\Code\al_the_bear\inhouse\second_wind\enterprise_flutter\tom_agent_container\ztmp\<quest>_<yymmdd>_<todo-id>_install.log 2>&1'
    CurrentDirectory = 'C:\Code\al_the_bear\inhouse\second_wind\enterprise_flutter\tom_agent_container\tom_ai\vscode\tom_vscode_extension'
  }
  ```

  (The container sits at `C:\Code\al_the_bear\inhouse\second_wind\enterprise_flutter\tom_agent_container` on legiondary01: the
  workspace is mirrored at the same shape under every fleet root.) Name the log
  by the ztmp rule (`<quest>_<yymmdd>_<todo-id>_install.log`). The log is
  UTF-8 (cmd.exe's redirection), apart from PowerShell's error records.
  Then follow the log
  (`Get-Content ...\<quest>_<yymmdd>_<todo-id>_install.log -Tail 20`), and
  delete it once the todo is done. The run has succeeded when the log ends
  with `Installation complete!` and the `Finished at` line.
- **Do not use `Start-Process`** from an SSH session for this. Its process is a
  child of the session and is killed when the session ends, which leaves a
  half-built `bin/` and no error.
- `npm install` has no timeout. If the log stops moving for several minutes at
  `Installing npm dependencies...`, kill the process tree and start the run
  again.

## After the reload

A test reinstall (`reinstall_for_testing.sh`) queues a *Reload finished* prompt at
the front of the window's run once the reloaded extension is active: the changes
are in effect, and the agent that reinstalled goes on with its task. See
[restart_debugging_flow.backup.md](restart_debugging_flow.backup.md) if the
reload doesn't fix the issue.

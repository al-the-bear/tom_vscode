# @Tom VS Code Extension

> **Tom VS Code** — part of the Tom Framework by Peter Nicolai Alexis Kyaw.
> Licensed BSD-3-Clause. See [LICENSE](LICENSE).

The **`@Tom`** VS Code extension — an AI-assisted development cockpit. It adds
a multi-model chat panel (Anthropic profiles on the direct API, the Agent SDK,
VS Code LM or a local LLM), a prompt queue, timed requests, a shared tool registry, a standalone MCP server, the
status page, and the **CLI Integration Server** that lets out-of-process Dart
clients drive the live window. This is the product of the Tom VS Code repo.

---

## Overview

`@Tom` turns a normal VS Code window into a unified AI workspace:

- **Multi-model chat** — Anthropic (direct SDK, Agent SDK, VS Code LM, or a local
  LLM through an Anthropic profile on a Local LLM configuration), in
  a dedicated bottom-panel subpanel.
- **Prompt queue orchestration** — queue work with pre-prompts, follow-ups,
  repeat support, and automation toggles.
- **Timed requests** — interval / scheduled prompts that enqueue automatically.
- **Tool registry + MCP server** — the same MCP-style tools the panels use,
  published to external MCP clients over HTTP.
- **TomSpecs tools** — read, search, edit (model-checked, in atomic batches),
  validate and render TomSpecs specifications, check plain DocSpecs Markdown, and
  take a specification through Phase 4 (CodeSpecs gate, extracts, verdicts, todo
  tree, step context, validation and tracing) — see
  [doc/tomspecs_agent_workflow.md](doc/tomspecs_agent_workflow.md).
- **Scripting surface** — the CLI Integration Server exposes the extension to the
  [`tom_vscode_scripting_api`](../tom_vscode_scripting_api/README.md) Dart client
  and the [`tom_vscode_bridge`](../tom_vscode_bridge/README.md) server.
- **Workspace tooling** — markdown/guideline browsing, quest navigation, a
  per-window status page, and D4rt/bridge/CLI runtime integration.

---

## Installation

### Prerequisites

| Software | Version | Notes |
| --- | --- | --- |
| Dart SDK | ≥ 3.10.4 (< 4.0) | Compiles `tomspecs` and the `tom_bs` bridge binary, runs the d4rt generator. Need not be on `PATH`: the installer also finds Flutter's Dart, `DART_SDK`, `FLUTTER_ROOT` and the usual install folders (`scripts/find-dart.cjs`). Without one the build goes on without `tom_bs` and `tomspecs` (no DartScript, no CodeSpecs validation) and ends with a warning; `--no-dart` (PowerShell `-NoDart`) builds that way on purpose |
| Node.js | ≥ 20 (LTS) | Enforced by the installer; the extension targets Node v25 — install/switch with nvm |
| nvm | latest | Recommended — lets the installer install/switch to a supported Node automatically |
| VS Code | ≥ 1.96.0 | `engines.vscode` in `package.json` |
| `code` CLI | — | Installs the VSIX: `code` on `PATH` (VS Code → *Shell Command: Install 'code' command in PATH*), else the CLI inside the VS Code installation (macOS `/Applications` or `~/Applications`, Linux `/usr/share/code` or `/snap/bin`, Windows `%LOCALAPPDATA%` or `%ProgramFiles%`; Insiders after Stable), or `TOM_CODE_CLI` naming it. The installer prints the one it uses; without one the VSIX is only packaged |
| `@vscode/vsce` | 4.x | Run through `npx --yes @vscode/vsce@4` (a global vsce is not used): `--readme-path` needs vsce 4 |

The from-source build also needs two sibling Tom projects present on disk (see
[Directory Layout](#directory-layout)):

- **`tom_vscode_bridge`** — the bridge whose `tom_bs` binary is compiled (ships
  in the same repo as this extension).
- **`tom_d4rt_generator`** — the d4rt bridge generator, part of the **d4rt
  repo**, which must be cloned as a sibling under `tom_ai/d4rt/`.

Every build (from source or not) also needs the **TomSpecs SOM TypeScript
pair** from the **ai_build repo** (`tom_ai/ai_build/`):
`tom_som_typescript_runtime` and `tom_som_typescript_v0`. The spec tools load
the TomSpecs model through them. They are not on npm:
`scripts/build-som-packages.cjs` (`npm run som:pack`) builds both and packs them
into `vendor/tom_som/` (gitignored), and `package.json` depends on those two
tarballs. Installed from tarballs, the packages are real files in
`node_modules` and so travel inside the VSIX; the installed extension never
reads from ai_build. The script also copies the CodeSpecs area catalogue
(`tom_specs_model/generated-doc/codespecs/codespecs_areas.json`), tom_code_specs'
vocabulary (`tom_code_specs/lib/src/annotations/vocabulary.dart`, the hook
catalogue CodeSpecs validate checks 40 and 41 need), the two CodeSpecs
workflow guides (`tom_specs_model/doc/codespecs_prompt.md` and
`tom_ai/ai_build/tom_core_codespecs/doc/codespecs_mapping.md`) and the CodeSpecs
derivation contract (`tom_ai/ai_build/tom_core_codespecs/doc/codespecs_derivation_contract.md`)
to `resources/codespecs/`
(gitignored), which the VSIX carries too.

The CodeSpecs validate and trace tools, the TomSpecs process check tools
(`tomAi_specImportAnswers`, `tomAi_specRequiredFields`, …), the TomSpecs
document-set tools (`tomAi_specSyncReport`, `tomAi_specBackfill`, …) and the
CodeSpecs map tool (`tomAi_specCodeSpecsMap`, Phase 4's stage 5) run
`tomspecs`, ai_build's `tom_specs_clitool` binary, with one command each
(`:codespecs-validate`, `:spec-<check>`, `:spec-sync-report` …, `:ir-map`;
`src/services/tomspecsCalls.ts`), compiled into
`bin/<platform>/` from `tom_ai/ai_build/tom_specs_clitool`. `:ir-map` formats
the Dart its mapper writes itself (`dart_style` is linked in), so CodeSpecs
mapping needs no Dart SDK either. `scripts/build-validate-codespecs.cjs`
(`npm run codespecs:build`) compiles it for the host from
`bin/tomspecs.dart` with `dart compile exe`; the install scripts run it. The
installed extension never runs `dart run` for it. It is taken over only when it
compiles: otherwise the binary and stamp already in `bin/<platform>/` stay, and an
install stops with `bin/` unchanged (it puts the binaries together in
`bin.staging/` and replaces `bin/` only when every binary step succeeded).
`TOM_SOM_AI_BUILD` points the script at another ai_build location. ai_build is
shared with other sessions, so the script lists any uncommitted changes in the
paths it packs, and `npm run som:pack -- --from-head` packs ai_build's committed
HEAD instead of its working tree; `npm run codespecs:build -- --from-head`
likewise compiles `tomspecs` from an export of HEAD (the clitool and the
siblings its overrides resolve, in the workspace's `ztmp/`) and stamps that
commit with `dirty: false`, the form a release uses. `TOM_SOM_FROM_HEAD=1`
before an install script (`TOM_SOM_FROM_HEAD=1 ./compile_and_install.sh`)
makes the install do both.

All other Dart dependencies (`tom_d4rt`, `tom_vscode_scripting_api`,
`tom_build_base`, `analyzer`, …) are resolved from pub.dev by `dart pub get`.

### Preferred: build from source for the current platform

`compile_and_install.sh` / `.ps1` is the recommended installer. It performs a
fully local build for the host platform only:

```bash
bash compile_and_install.sh      # macOS / Linux
pwsh compile_and_install.ps1     # Windows
```

Options (bash / PowerShell):

- `--no-dart` / `-NoDart` (or `TOM_NO_DART=1`): builds as on a machine
  without a Dart SDK (below);
- `--binaries-only` / `-BinariesOnly`: builds `tom_bs` and `tomspecs`
  for this host, puts them into the binaries layer (step 5) and stops — no
  npm, no TypeScript, no VSIX, nothing installed;
- `--no-layer` / `-NoLayer` (or `TOM_NO_LAYER=1`): leaves the binaries layer
  alone (step 5 skipped: stale build tools are still rebuilt into it in
  step 2, but not committed).

It runs end to end:

1. Checks Node: from `PATH`, else from nvm (its default, else the newest Node
   it has, else it installs Node 20; also when the Node on `PATH` is below
   20). Without one it stops before anything is built, saying
   `node not found`. Then it looks for the Dart SDK
   (`scripts/find-dart.cjs`). Only "not found" means a build without Dart; a
   lookup that could not run stops the install. It builds the TomSpecs SOM packages
   from ai_build's current state (`npm run som:pack`), installs npm deps, checks
   that the installed model is the one just packed (`npm run som:check` — the
   install stops if npm kept a stale copy), compiles the TypeScript.
2. Rebuilds the stale tom build tools in the binaries layer
   (`scripts/stale-build-tools.cjs`): for `buildkit`, `d4rtgen`,
   `reflectiongenerator`, `testkit` and `issuekit`, the build commit of this
   host's layer binary (its `--version`, `<version>+<build>.<commit>`) against
   the package that declares it under `compiler: executables:` in its
   `buildkit.yaml`. A tool is stale when its binary is missing, its build
   commit is not in the history of the package repository's `HEAD`, or a
   commit touching the package's `lib/`, `bin/` or `pubspec.yaml` came after
   it (the versioner's own stamp, `*.versioner.dart`, does not count). A stale
   tool is rebuilt in its package with `buildkit :versioner --force :compiler --force` into the
   layer; `buildkit` itself, which is not compiled by buildkit, with its
   versioner and `dart compile exe`, swapped in beside the running one (first,
   so the others are built by the current one). Each package's new
   `version.versioner.dart` is committed in its repository by path (held and
   named when it had changes before the build). A summary names each tool:
   current, rebuilt (old → new version) or failed with the tail of its build
   output; a failed build stops the install, like a failed `tom_bs` build.
   `npm run tools:check` reports the same and rebuilds nothing. Then
   `dart pub get` for the generator and the bridge.
3. Regenerates the d4rt bridges for `tom_vscode_bridge`.
4. `dart compile exe bin/tom_bs.dart` straight into the extension's local
   `bin/<platform>/` — it never relies on `$TOM_BINARY_PATH` or needs any tool
   on `PATH` — and the same for `tomspecs` from
   `tom_specs_clitool` (`npm run codespecs:build`) and, optional, `md_export`
   from `tom_md_export` (`npm run mdexport:build`; the MD Browser's HTML / PDF
   export; a failed build only warns).
5. Puts them into the binaries layer, `tom_binaries/tom/<platform>/`, with
   their build stamps (`tom_bs.build.json`: the versioner stamp, build time,
   host and a hash of the bridge sources it was built from;
   `tomspecs.build.json` and `md_export.build.json`: the source hash), commits exactly
   those files there — and the build tools rebuilt in step 2, each with its
   `<tool>.buildkit.json` and its project's step record — and pushes
   (`scripts/binaries-layer.cjs publish`). The
   layer so always holds the latest build of each platform's host, which
   multi-platform VSIXes take (below). A push the remote refuses (the layer is
   behind it) leaves the commit local and the install goes on; nothing pulls
   the layer on its own.
6. Bundles the tom build tools for this host from the binaries layer
   (`scripts/binaries-layer.cjs tools`): `buildkit` (builds, the versioner as
   `buildkit :versioner`, the project list as `buildkit :projects`), `d4rtgen`,
   `reflectiongenerator`, `testkit` (which the TomSpecs process records its
   test runs with) and `issuekit`, each with a `<tool>.bundle.json` stamp (size, sha256, the
   layer commit; not packaged). They are built by their own repositories (step
   2 rebuilds the stale ones on this host), so every VSIX takes them from the
   layer; without a layer the VSIX goes without
   them, with a warning. The extension looks for each tool in the configured
   places, the workspace's layer, `$TOM_BINARY_PATH` and PATH first, and uses
   its bundled copy only when none has it, so a tom repository works with the
   extension alone.
7. Builds the workspace template (`npm run template:build`) in two parts: `root/`
   (the root's `.tom`, guidelines with the shared `workspace_agents.md`,
   CLAUDE.md, an AGENTS.md stub, the root's skills `.claude/skills/` with the
   fleet and repos schemas, and the generic `_ai` folders) and `workspace/`
   (a workspace folder's `.tom`, AGENTS.md, CLAUDE.md and guidelines), checked
   for personal files, literal secrets, the root's own setup (`.tom/fleet.yaml`,
   `.tom/machine_id`, `repos.yaml`: never packed) and, in every text file, the
   private names of the building root's fleet (`fleet_setup.py private-re`), as `resources/workspace_template.zip`
   (in the VSIX) and a copy beside it.
8. Packages the VSIX (bundling only the host `tom_bs`, `tomspecs` and the build tools),
   checks that it is self-contained (`scripts/check-vsix-contents.cjs`: the SOM
   packages present as real files, no symlinks; the install stops otherwise;
   which of `tom_bs` / `tomspecs` and of the build tools it carries per platform is listed,
   and for which platforms it carries the Agent SDK CLI),
   and installs it via the VS Code CLI (`code` on PATH, else the installation's own; without one it is only packaged).
9. Prints the VSIX's path, to install the same file on other machines with
   `code --install-extension <file>`.

Without a Dart SDK, or with `./compile_and_install.sh --no-dart`
(`.\compile_and_install.ps1 -NoDart`), steps 2–5 are skipped: the VSIX has no
`tom_bs` and no `tomspecs` for the host, and a red warning before and
after the closing line says so. When no Dart SDK was found and `--no-dart` was
not given, `compile_and_install.sh` / `install_extension.sh` do not install such
a build over an installed extension that carries `tom_bs` for this platform:
they stop before building and say how to go on (Dart on `PATH`, or `--no-dart`
on purpose). Such a VSIX lacks two things only:

- **DartScript** (`tom_bs`): the Dart bridge, running `.dart` / D4rt scripts,
  the CLI integration server, the bridge-side Agent SDK, the bridge debug
  logging, process monitor, Print Configuration and Run Tests;
- **`tomspecs`**: CodeSpecs validation (`tomAi_specCodeSpecsValidate`, the
  back-link agreement of `tomAi_specCodeSpecsTrace` and the validation stage of
  `tomAi_specCodeSpecsStatus`), the TomSpecs process checks
  (`tomAi_specImportAnswers`, `tomAi_specRequiredFields`,
  `tomAi_specQuestionRegister`, `tomAi_specFeatureRegister`,
  `tomAi_specProjectIdeaCoverage`, `tomAi_specAuthorizationCheck` and
  `tomAi_specCoverage`), the TomSpecs document set (`tomAi_specSyncReport`,
  `tomAi_specBackfill`, `tomAi_specPrefill`, `tomAi_specDeriveFields`,
  `tomAi_specRenameId`) and CodeSpecs mapping (`tomAi_specCodeSpecsMap`).

Everything else works: the chat panel and its transports, the prompt queue,
the tools, quests, todos and processes, TomSpecs editing.

The VSIX carries no model provider's SDK: the Anthropic SDK and the Agent SDK
with its Claude CLI are devDependencies (for the types and the tests), which
vsce leaves out, and the extension installs them on request (see
[Provider SDKs](#provider-sdks) below).

The installers install into the default VS Code profile and into every other profile
that keeps its own extension list and already has Tom AI (`code --install-extension
<vsix> --profile <name>`; `scripts/vscode-profiles.cjs` reads the profiles from VS
Code's `storage.json`). A profile without Tom AI stays without it: install it there
once by hand, and later builds reach it too. `TOM_VSCODE_USER_DIR` names another
user data folder (e.g. VS Code Insiders').

After install, reload VS Code: `Cmd/Ctrl+Shift+P` → **Developer: Reload Window**.

### Alternative: bundle prebuilt binaries for all platforms

`install_extension.sh` / `.ps1` builds the same VSIX but bundles prebuilt
`tom_bs` binaries copied from `tom_binaries/tom/<platform>/` (it does **not**
compile the bridge). **They are only as current as the last from-source build
on each platform's host** (step 5 above); a platform nobody rebuilt lags the
bridge sources, so a script using a newer part of the scripting API can fail
through it (`npm run binaries:report` says, per platform).
`compile_and_install` is the install route on every host; this one is for a
machine without the d4rt and bridge checkouts. It compiles
`tomspecs` when a Dart SDK is found (without one, or with
`--no-dart`, it leaves it out as above), and it
says which bridge source the bundled `tom_bs` was built from
(`npm run check:tom-bs`) and that it lags:

```bash
bash install_extension.sh        # macOS / Linux
pwsh install_extension.ps1       # Windows
```

### Private distribution: the create_*_vsix scripts

To hand the extension to other machines, package VSIX files without
installing them. There is one VSIX per platform — darwin-arm64, linux-x64,
win32-x64 — `tom-ai-extension-<platform>.vsix`, packed with `vsce package
--target <platform>` (`scripts/vsix-split.cjs`); each carries only its own
platform's Dart binaries (`tom_bs`, `tomspecs`, `md_export`) and build tools
(`buildkit`, `d4rtgen`, `reflectiongenerator`, `testkit`), and VS Code installs
it only on that platform.

**All three, from the binaries layer** (no Dart SDK needed; Node.js 20+, npm and
git):

```bash
bash create_all_vsix.sh                  # the workspace's tom_binaries checkout, else a clone
bash create_all_vsix.sh --clone          # a fresh clone of the public repository
bash create_all_vsix.sh --layer <dir>    # another tom_binaries checkout (or its tom/ folder)
pwsh create_all_vsix.ps1                 # Windows (-Clone, -Layer <dir>)
```

1. **The layer:** the public repository
   [al-the-bear/tom_binaries](https://github.com/al-the-bear/tom_binaries)
   (`tom/<platform>/`) — the workspace's checkout when there is one, else a fresh
   shallow clone into `.tom_binaries/` beside the script (gitignored, not in the
   VSIX).
2. **Pulled first:** the layer checkout is fast-forwarded to its remote
   (`scripts/binaries-layer.cjs sync`) — nothing else is pulled, merged or
   pushed. A layer with uncommitted changes, or one that has diverged from its
   remote, is refused with what to do; commits of its own only are packed as
   they are and named.
3. **Every platform's binaries:** a platform whose `tom_bs` or `tomspecs` the
   layer lacks stops the script (`binaries-layer.cjs require`).
4. **Built from source, no Dart step:** TypeScript, the SOM pack, the resources
   and the workspace template; the binaries come from the layer.

**One platform, built here** (needs the Dart SDK and the d4rt, bridge and
ai_build checkouts):

```bash
bash create_macos_vsix.sh                # on macOS arm64 (Apple silicon): darwin-arm64
bash create_linux_vsix.sh                # on Linux x64: linux-x64
pwsh create_windows_vsix.ps1             # on Windows x64: win32-x64
```

Each checks that it runs on its platform (`uname -s` / `uname -m`; `$IsWindows`
and the architecture) and otherwise stops, naming the script for this machine.
It builds `tom_bs`, `tomspecs` and `md_export` from source and puts them into
the binaries layer (committed there and pushed), where `create_all_vsix` takes
them: each platform's host keeps its platform current in the layer. To build
and install on this machine, use `compile_and_install` (above).

Every create script ends with the VSIX paths, the workspace template's path
(`workspace_template.zip`, beside the VSIX and inside it as
`resources/workspace_template.zip`), what each VSIX carries (checked by
`scripts/check-vsix-contents.cjs <vsix> --target <platform>`: another platform's
`bin/` fails it) and each binary's build stamp and whether it is older than the
sources here (`binaries-layer.cjs report`). Every one publishes its VSIX
(below); `--no-release` / `-NoRelease` keeps them local.

The layer's build stamps (`tom_bs.build.json`, `tomspecs.build.json`)
and its commit messages name the platform, never the host: the repository is
public. The Dart binaries are not byte-reproducible across checkouts: a Dart
executable embeds the absolute path of the checkout it was compiled in (its
entry-point URI), so the same sources built in another folder differ in those
bytes; what a binary was built from is what its stamp says.

With the VSIX release, every create script also publishes the MD Browser page
as a bundle for other hosts into `tom_binaries/md_browser/`
(`scripts/md-browser-bundle.cjs publish`; skipped with the release): the page,
`media/shared/`, the vendored `marked`, `mermaid` and codicons, and a manifest
with the bundle version, the protocol version and the source commit. Unlike
the Dart binaries it is reproducible byte for byte
(`node scripts/md-browser-bundle.cjs check`). How a host pulls and checks it:
`_agent_guidelines/md_browser_bundle.md`.

### Provider SDKs

The extension does not carry the model providers' SDKs (their licences do not
let it redistribute them, and most users need one or two providers). It
installs them on request into its global storage
(`<globalStorage>/providers/<provider>/node_modules`), where they stay across
extension updates:

- **The Provider SDKs page** (`@T: Provider SDKs`, the **Provider SDKs** button
  on the Status Page) lists every provider with a checkbox, the installed
  versions and the versions this build is tested with. Checking or unchecking
  and **Install / Uninstall** installs or removes them; **Check for updates**
  asks the npm registry for newer releases, shown as an **update to …** tag
  (marked *(new major)* when the API may change) that installs that update;
  **Update all** installs every one found; **install this build's versions**
  goes back. Nothing updates by itself.
- **When no provider is installed** the page opens when the extension starts.
- **The Anthropic provider** is the direct API SDK (`@anthropic-ai/sdk`, also
  used for history compaction and memory extraction) and the Agent SDK
  (`@anthropic-ai/claude-agent-sdk`) with its Claude CLI for this platform,
  plus their dependencies — about ten packages.
- **How:** the packages are downloaded straight from the npm registry (no npm
  or Node needed on the machine), each checked against its integrity, unpacked
  into a staging folder and swapped in when all are there; a failure leaves
  the installed provider as it was. The pinned set is
  `resources/providers/providers.json`, written from `package-lock.json` by
  `npm run providers:manifest` (`npm run providers:check` compares). What is
  installed, at which versions, is recorded in `providers-state.json` there.
- A development checkout (tests, F5) uses its own devDependencies when no
  provider is installed.

### Installing the VSIX on another machine

Every released version is on the **download page**,
<https://al-the-bear.github.io/tom_binaries/> (the same as
`vscode_extension/README.md` in `al-the-bear/tom_binaries`): the newest version
first, each with one VSIX per platform. Each version is a GitHub Release of
`al-the-bear/tom_binaries`, `vscode-extension-v<version>`, and the newest build
is also the release `vscode-extension-latest`. The latest files, for the
machine you install on:

| Machine | Download |
| --- | --- |
| macOS, Apple silicon | <https://github.com/al-the-bear/tom_binaries/releases/download/vscode-extension-latest/tom-ai-extension-darwin-arm64.vsix> |
| Linux x64 | <https://github.com/al-the-bear/tom_binaries/releases/download/vscode-extension-latest/tom-ai-extension-linux-x64.vsix> |
| Windows x64 | <https://github.com/al-the-bear/tom_binaries/releases/download/vscode-extension-latest/tom-ai-extension-win32-x64.vsix> |

VS Code refuses a VSIX packed for another platform (`vsce package
--target`); each carries that platform's Dart binaries and build tools. A
single `tom-ai-extension.vsix` that may still be in the release is an older
build no longer made. The release's `vscode_extension/vsix/README.md` lists
every file with the commit it was built from, its size, the script that packed
it and the binaries and build tools each carries, with their build stamps.
Every `create_*_vsix` script replaces its files — `create_all_vsix` all three,
a single-platform script its own; the other platforms' stay — when the
tom_vscode checkout it builds from has no local change and no unpushed commit
(otherwise it says so and keeps the VSIX local); `--no-release` /
`-NoRelease` leaves the release alone. It needs the GitHub CLI (`gh`) logged
in with an account that may write to the repository; without it the script
warns and the VSIX stays local.

The same run puts its files into the release of the version in `package.json`
(`vscode-extension-v<version>`; a rebuild of a version replaces its files) and
rebuilds the download page from the version releases
(`scripts/vsix-versions.cjs`, `node scripts/vsix-versions.cjs page` alone):
`vscode_extension/README.md` and `docs/index.html` (GitHub Pages) in
tom_binaries. Raise the version in `package.json` before a VSIX meant for
others, so every published version keeps its own downloads.

**A release that changes a published schema** publishes it into the schema tree
of tom_binaries (its `schemas/README.md` holds the rules): the flow-facet schema
of the process definitions, `process-flow`, which this extension owns. The
schema's `$id` is set to the raw URL of its new version (a new minor for an
additive change, a new major for a breaking one); then, in a clone of
tom_binaries, `python3 schemas/publish_schema.py --id process-flow --version
<major>.<minor> --source <the schema file>`, pushed with `tom_push_binaries`.

The extension is also on the **Visual Studio Marketplace** (publisher
`peter-nicolai-alexis-kyaw`): every version release is published there by the
workflow `tomai_publish.yml` of tom_binaries (see `_agent_guidelines/reinstall_extension.md`). Its details page is [MARKETPLACE.md](MARKETPLACE.md), the users' overview the VSIX carries as its readme.

**Installing from the VS Code UI** is the same as the command line: the
Extensions view's `…` menu, **Install from VSIX…**. It replaces the installed
Tom AI extension of any version (same publisher and name) and asks to reload.

Both installers end with the VSIX's path. Copy that file (or the download) to
another machine and install it there (no checkout, Node or Dart needed):

```bash
code --install-extension <path-to>/tom-ai-extension-<platform>.vsix   # a create_*_vsix VSIX
code --install-extension <path-to>/tom-ai-extension-<version>.vsix    # compile_and_install
```

Add `--profile <name>` to install into a VS Code profile other than the default one.

What runs there depends on the binaries the VSIX carries for that machine's
platform. The extension checks them when it starts, for the platform it runs
on (`src/services/dartBinariesStatus.ts`):

- `tom_bs` (DartScript) and `tomspecs` (TomSpecs process checks, CodeSpecs
  validation and mapping): for the build machine's platform, when it
  had a Dart SDK;
- the provider SDKs (the Anthropic API and Agent SDK transports): never in
  the VSIX; each machine installs them on its own Provider SDKs page, for its
  own platform.

A `compile_and_install` VSIX built on macOS and installed on Windows therefore
has no DartScript and no CodeSpecs validation there (the per-platform VSIX of
the create scripts carry their own platform's binaries); everything else works
once the provider SDKs are installed. When something is missing:

- **DartScript / CodeSpecs validation:** the page
  **@T: Missing Dart Binaries (DartScript / CodeSpecs validation)** opens once
  per build and platform, filled for that machine (what is missing, how to
  install Dart, build or configure the binaries); a status-bar item
  *Dart binaries missing* opens it again, and the Status Page has a
  **Dart binaries** section. A DartScript command answers *"Restart Bridge
  needs DartScript, which is not available on win32-x64: the tom_bs binary is
  missing."* (its own name and platform) with a **What does this mean?**
  button.
  `tomAi_specCodeSpecsValidate` answers `binaryMissing` with how to get the
  binary; Trace and Status skip validation and warn, the user once per tool
  and window session.
- **The tom build tools** (`buildkit`, `d4rtgen`, `reflectiongenerator`,
  `testkit`): bundled for the same platforms as the binaries, and used only
  when no configured file, workspace binaries layer, `$TOM_BINARY_PATH` or
  PATH has the tool. Without one the project list comes from the extension's
  own JavaScript listing; the page and the Status Page's **Dart binaries**
  section say where each tool was found.
- **Provider SDK:** an Anthropic prompt fails before it runs, naming the
  missing SDK (or the Agent SDK's CLI for this platform), with **Install
  provider SDKs** (the Provider SDKs page) and **What does this mean?**
  (**@T: Missing Agent SDK (provider SDK or Claude CLI not installed)**).

**Prebuilt binaries for such a machine** (built there, or copied from a
machine of the same platform) are configured per platform in the workspace's
`.tom/tom_vscode_extension.json`; a configured file that exists is used before
the bundled one:

```json
{
  "bridge": {
    "executables": {
      "tom_bs": { "win32-x64": "C:\\tom\\tom_bs.exe" },
      "tomspecs": { "win32-x64": "C:\\tom\\tomspecs.exe" }
    }
  }
}
```

The keys are platforms (`darwin-arm64`, `linux-x64`, `win32-x64`, …), a family
wildcard (`darwin-*`) or `*`; values may use `~`, `${home}`,
`${workspaceFolder}`, `${env:NAME}` and `${binaryPath}`. `tom_bs` is the
executable the bridge profile names (`bridge.profiles.<profile>.executable`).
After configuring, **@T: Restart Bridge** picks up `tom_bs`; no reload is
needed.

### After installing: set up a workspace, start with the introduction quest

In a folder without `.tom/`, the extension's panels offer **Setup new
workspace folder** (also `@T: Setup New Workspace Folder` and the top of the
Status Page, beside **Create new quest**): it unpacks the workspace template the VSIX carries
(`resources/workspace_template.zip`) into a folder you pick or create, as one of five setups:

- **A new root with a first workspace folder**: the root (`.tom/tom_root.yaml`, the shared guidelines,
  `_ai`) in the folder you pick, the workspace folder in a subfolder you name, its `_ai` a link to the
  root's; the introduction quest opens through the workspace folder.
- **A new root alone**: the root only (`.tom/tom_root.yaml`, the shared guidelines, `_ai`); workspace
  folders are added below it later with the next setup.
- **A workspace folder in an existing root**: the folder must lie inside a root (else the setup refuses);
  its `_ai` is linked to the root's. Then it offers to update the root's guidelines and skills from this template.
- **A standalone workspace folder**: root and workspace folder in one, without `tom_root.yaml`.
- **Clone a workspace**: a root from a workspace's repository list (`repos.yaml`) — its root repository cloned
  into an empty folder, or the template's root part with a `repos.yaml` you pick; then the repo-based quests you
  check out and the repositories you clone (checked: those your quests name; a repository inside another brings
  that one; upstreams at their pin), and the list's `links:` (each workspace folder's `_ai`).

- **The Agent State** of a new root, a standalone folder or a clone comes from the template, from a clone of an
  existing Agent State repository (its git URL), or from a link to a clone on this machine (a junction on Windows).
- **An interrupted setup** (the window closed, a clone failed) is offered at the next start: **Continue the
  setup** goes on after the last step done without asking again, **Start over** forgets it.

- **A folder that is not empty** shows what is in it first; **Set up anyway**
  goes on.
- **A file that already exists** is asked about one by one: **Overwrite**,
  **Skip**, **Overwrite All** or **Skip All** for the rest, or **Cancel**
  (the files written so far stay). The end shows what was written,
  overwritten and skipped.
- **The template carries every level's guidelines** — the root's shared rules with the files their rule
  headings point to, and the workspace folder's own; the build refuses a template in which a rule heading's
  `[file.md § n]` names no file inside it. Each folder records what the template wrote of its guidelines
  (`.tom/workspace_template_files.json`); **@T: Update Workspace Guidelines** later brings them up to a newer
  extension's template, after an analysis, keeping the files you changed unless you overwrite all (or reset).
- **The root's skills** (`.claude/skills/`) come with the root part, executable, without the root's own setup:
  every skill but `tom_clone` and `tom_setup_workspace` stops until `/tom_setup_workspace` has written
  `.tom/fleet.yaml` (the introduction quest's todo **Set up the workspace**). The guidelines update covers them
  at the root level too.
- **Adapt the configuration afterwards.** `.tom/tom_vscode_extension.json`
  comes from the machine the VSIX was built on: its bridge profiles' paths,
  `bridge.executables`, the Local LLM endpoint and the name of the API key's
  environment variable. The setup offers to open it.
- **Then open** the introduction quest or the folder, each in a new window,
  or stay.

The template brings the quest **tomai_introduction**, the workspace's
starting quest: open `_ai/quests/tomai_introduction/tomai_introduction.code-workspace`
(the setup offers to). Its overview opens by itself the first time (once per
quest and machine), describes every feature and links to a page about each;
its todos are a guided first tour, run in the prompt queue (a todo walk over
`intro*`) or one by one in the chat. While no quest is open, the panels show
a *No quest is open* banner with **Create new quest** (`@T: Create New
Quest`) and **Setup new workspace folder**.

### After installing: the `_ai` format migration

The `_ai` files carry a format version: `_ai/format-version.yaml` (shared,
versioned) and `_ai/local/format-version.<host>.yaml` for this machine's own
files (queue, chat variables, sessions; not versioned). When a window starts it
compares both with the version its build understands:

- **files older, unstamped, or this machine's own files behind:** Tom AI does
  not start; every panel shows the versions and **Upgrade the workspace…**, and
  the page **Upgrade the workspace** opens by itself (also `@T: Migrate _ai
  Formats`). It shows a dry run of what changes, warns that it cannot be undone
  and that everyone sharing the workspace must upgrade Tom AI too, and migrates
  on **Migrate now** — no checkout and no Node needed. Reload the window
  afterwards: it then starts normally;
- **files newer:** a newer build migrated them on another machine; Tom AI does
  not start, and the panels name the version to install.

One migration runs at a time on a machine; another window says *Migration is
already running in another window*. Once it is done, the other windows pause
their runs and show **Reload required**: the prompts still running, each with
Interrupt, and Reload window. Their panels show only that the window needs a
reload, and new chat sends are refused until it is reloaded.

The migration merges with buildkit's `_ai` merge drivers (`buildkit
:merge-driver <driver>` on scratch copies), so it needs neither git nor
registered drivers. The buildkit is the build tools' one: the workspace's
binaries layer, `$TOM_BINARY_PATH`, the PATH, then the copy the extension
bundles in `bin/<platform>/`; it must be 1.103.0 or later. The same six drivers
serve git: the page (and Setup New Workspace Folder) registers them —
globally with `buildkit :merge-drivers --register`, the registration the fleet
skills make, or for the `_ai` repository with the same lines, `"<buildkit>"
:merge-driver <driver> %O %A %B %L %P` — and binds them in
`_ai/.gitattributes`. Another buildkit's registration, or the fleet's Node
bundle in `tom_binaries/merge_drivers/` on a host with an older buildkit,
counts as the same drivers and is left as it is; a window offers to update
drivers whose buildkit or bundle is gone. In a checkout the same migration runs from the
command line (in this folder, after `npm run compile`):

```bash
npm run migrate:ai-formats              # dry run: lists every change
npm run migrate:ai-formats -- --apply   # does it
```

It brings every quest to the current formats in one run and writes the stamps
last, once nothing is left as a problem; what it reports and leaves as it is on
purpose (a note) does not stop them. Format version 12 gives every folder
quest's record `quest.yaml` its `key` (the initials of the quest id's parts,
extended while taken, the quests taken in the order of their ids) and a quest
that already has a specification (a spec root in one of its repositories, up
to four levels below it) its one product, named after the specification
folder's `README.md`; a quest with two specification folders is a note and
gets none, and a repo-based quest's record (in its own repository) is left.
Format version 13 renames each quest's attention notes `quest_refresh.<quest>.md`
to `quest_keeper.<quest>.md`, removes the old count-based refresh's `questRefresh`
settings and state from the workspace configuration and the quests' extension
configurations, and carries its prompt over as the quest keeper's heartbeat
template `questKeeperHeartbeat.prompt`. Format version 14 moves the old run state files into
todos: every `config/process-state.<quest>[.<run>].yaml` whose process is set becomes a todo
`proc<n>_<date code>-<run>` carrying that process — titled by the run's `process-subject`, else
`<process> (run <run>)`; its position, the process's declared run parameters and the run's name as
its lane in the todo's `processes` entry; `migrated_from` naming the file — and this machine's open
queue items of the process (its Proceed prompts, the process-move marker, process items) are linked
to it. Every state file, with a process or not, moves to `config/migrated/`; a file that does not
parse stays and is reported. The dry run lists every todo it would create, and one notification and
an entry in each quest's Q&A journal list what moved. On every other machine, the first start of the
build gives those todos the run variables and links the queue items that machine holds, and migrates
a state file still in a quest's `config/` (one a todo names already, as a reconcile may bring back,
moves without a todo). Format version 15 cleans each machine's queue settings
(`_ai/queue/queue-settings.yaml`, machine-local): the file once kept one `runs:` list for every quest,
and each quest's own entry (`runs-by-quest.<quest>`) started as a copy of it, so every quest held every
quest's runs — since format version 14 those copies show as runs of every window (PROCESS, RUNS, the
run pickers). Each quest's entry now keeps only the runs it uses (the standard runs, its todos' process
lanes, its sessions `<session>@<run>`, its run state files, its queue items on this machine), and the
old shared `runs:` is split among the quests that use its runs and removed. An open window keeps the
removed runs in memory until it is reloaded. Format version 16 retires a todo's `scope.project`:
in every todo file under `_ai` (live, archived and deleted siblings, `workspace.todo.yaml`, the
session todo lists) its project is added to `scope.projects` when that list lacks it, and the key is
removed; the todo tools refuse it from then on. The step `issues-into-quests` runs `issuekit :migrate-issues` in the
workspace folder while its `buildkit_master.yaml` has `issuekit: issue_tracking:` without `migrated:`.
It moves the old layout's issues into their quests, and issuekit writes `migrated:` and its report. The
step's issuekit is the one the build-tool lookup finds. A missing issuekit, a missing GitHub token or a
failed run is a note, so the stamps are written all the same; issuekit then migrates before its own
first issue command. A change to an `_ai` format raises `AI_FORMAT_VERSION`
(`src/utils/aiFormatVersion.ts`) and adds its step to the migration. After a reconcile brings older files
to another machine, that machine's window opens the page there too (its own
stamp is behind).

### Directory Layout

Both installer scripts resolve the workspace root as **three levels above** the
extension folder (`tom_vscode_extension/../../..`) and expect the layout below.
The `tom_vscode_*` projects live in the **tom_vscode** repo (mounted at
`tom_ai/vscode/`); the `tom_d4rt*` projects live in the separate **d4rt** repo
(cloned at `tom_ai/d4rt/`):

```text
<workspace-root>/                      # parent of tom_ai (e.g. tom_agent_container)
├── tom_ai/
│   ├── vscode/                        # tom_vscode repo
│   │   ├── tom_vscode_extension/      # ← this extension (scripts live here)
│   │   │   ├── compile_and_install.sh / .ps1
│   │   │   ├── install_extension.sh / .ps1
│   │   │   └── bin/<platform>/tom_bs  # build output (gitignored)
│   │   ├── tom_vscode_bridge/         # bridge source → compiled to tom_bs
│   │   └── tom_vscode_scripting_api/  # bridged scripting API
│   ├── d4rt/                          # d4rt repo (separate clone, sibling of vscode/)
│   │   ├── tom_d4rt_generator/        # d4rtgen — regenerates the d4rt bridges
│   │   └── tom_d4rt/                  # d4rt interpreter runtime
│   └── ai_build/                      # ai_build repo (sibling of vscode/)
│       ├── tom_som_typescript_runtime/ # SOM runtime → vendor/tom_som/*.tgz
│       └── tom_som_typescript_v0/     # SOM typed facade, meta, schemas
└── tom_binaries/                      # binaries layer: each platform's latest from-source build
    └── tom/<platform>/                # tom_bs, tomspecs, md_export and their *.build.json stamps; typst (+ typst.source.json)
```

`<platform>` is VS Code's platform id: `darwin-arm64`, `linux-x64` or `win32-x64`, the
platforms the binaries are built for (a VSIX carries them for no other).

---

## Features

### Chat panels

The bottom **@CHAT** panel (`tomAi.chatPanel`) hosts the chat subpanel and the **Logs** section:

| Subpanel | Transport |
| --- | --- |
| ANTHROPIC/LLM | Per profile: direct Anthropic SDK, Agent SDK, VS Code LM, or a Local LLM configuration (`anthropic-handler`, `agent-sdk-transport`, `localLlm-handler`). |

Every session's prompt gets the quest's compacted history
(`_ai/quests/<quest>/history/compacted_history.md`), which each machine builds
for itself from every machine's prompt/answer trail and the quest's archived
todos. **Rebuild history and memory** under the chat input builds it and
extracts memory candidates in one run; after a reconcile brought another
machine's newer turns, a notice offers it. **Promote memory** (setting
`tomAi.memory.promoteMemoryButton`) queues a prompt that promotes the memory
candidates you choose into the curated memory files.

Alongside it: **@WS** (`tomAi.wsPanel`, workspace) in the bottom panel, and the
**@TOM** sidebar for the quest (process, quest notes, quest and session todos),
the **@TOM WS** sidebar for the workspace (VS Code and workspace notes,
workspace todos, the todo log, window status), and the **@TOM INFO** sidebar:
the active quest's notes on their own (`tomAi.questNotesPanel`, with a
dropdown of the quest's notes files `_ai/quests/<quest>/notes/*.md`, an
**Edit** tab, a text area, and a **View** tab, rendered as the MD Browser
renders it; you can drag it into the secondary side bar), and **RUNS**
(`tomAi.runsOverview`): every process run of every window on this machine with
its subject, position and state (running, paused, idle, or waiting for you, an
event or a task, with what it waits for), **USER NOTIFICATIONS**
(`tomAi.userNotifications`): every ask, message, suggestion, decision, todo
and queue hold directed at you, open asks shown until answered (an answer an
agent gave with `tomAi_answerUser` opens in the **Q&A** page, `@T: Q&A`,
where its suggested todos are added with a click), and
**NOTIFICATIONS**
(`tomAi.notifications`): what agents and you did to queues and todos in every
window — items queued and deleted, todos created, edited and moved on —, merged
and filterable.

A quest's process can also be moved from a document in the MD Browser.
A review's results carry **Finish review round** (`${finish-review-round}`
in a step's prompt). A gate's result carries the buttons of the decision
after the gate, gate passed or gate failed (`${gate-decision}` in a gate's
prompt, `tomAi_askInMdBrowser` with `gateDecision`). One click ends the
gate's step and takes the decision as the PROCESS view's Decide… does.
The PROCESS view's Runs list also resets a run: **Reset Process** puts it
back to the start of its process and clears the run parameters the process
declares; **Reset Run** clears everything process-related.
Beside Back, **Back to the start of the current phase** runs the phase's
cycle again from its first step (the steps' iterations counted on, the
phase iteration kept), and **Back to the start of the previous phase** takes
the process to the first step of the phase before, that phase's iteration
counted on, so the round folders continue either way. Both are choices of
the decision too: the current phase's at every decision inside the phase,
and after a gate both (*Gate failed — back to the start of …*), which suits a
gate that is a phase of its own. The moves go to the quest's Q&A journal.
A step may be a **decision step** (`decision:`): when the step before it has
finished it chooses where the process goes next, any step or phase —
automatically from the chat variables, by you at Decide…, or judged by the
agent (`tomAi_setProcessState {decide}`). Jumps count the iterations on and
are listed in the PROCESS view, the state file and the quest's Q&A journal.
A process need not be a straight line: a phase may name the phases that
follow it (`next:`, with conditions; `[]` ends the process), so branches may
meet again or end on their own, and a **goto** step (`goto:`) passes the
other alternative. The PROCESS view shows the flow and the path taken.

### @TOM VSC: resource-hungry extensions

The **@TOM VSC** sidebar (view RESOURCES, `tomAi.vscResources`) tames the
extensions that eat memory and CPU — language servers, analysers and other
helper processes — without the Extensions view. VS Code cannot switch one
extension off, so the view works on what can be controlled:

- **Processes** — the helper processes of this window's extension host,
  grouped by the extension that started them (read from their command lines:
  the Dart analysis server, tsserver, git, an installed extension's server, …),
  with memory, CPU and age. **Pause** (SIGSTOP) stops one, or all of an
  extension's: no CPU any more, the system may compress or swap its idle
  memory, and the extension does not notice, so nothing restarts it — but its
  editor features (completion, diagnostics, go to definition) wait until you
  **Resume** (SIGCONT) it, where it stopped. **Kill** (SIGTERM, asks first) is
  for a hung process; the extension may start it again. On Windows, which has
  no pause signal, only Kill is offered. Nothing of another window, and never
  the extension host itself, can be paused or killed.
- **Profiles** — a VS Code profile has its own set of enabled extensions, so a
  lean profile is the supported way to turn extensions off: the view opens
  the profile picker, creates a profile from the current one, or opens the
  profiles editor. Switching restarts the extension host, not the window.
- **Settings (this workspace)** — toggles for the biggest consumers:
  `dart.onlyAnalyzeProjectsWithOpenFiles`, `ztmp` in
  `dart.analysisExcludedFolders`, `git.autoRepositoryDetection`,
  `git.repositoryScanMaxDepth`, `git.openRepositoryInParentFolders`, and
  `ztmp/`, `build/`, `.dart_tool/`, `node_modules/` in `files.watcherExclude`
  and `search.exclude`; each tooltip says what it saves and the lean value.

The view refreshes every 10 s while it is visible and does nothing while
hidden. A status-bar item (`$(server-process) 1.6 GB in 3 processes`, the
largest groups in its tooltip) shows the total of the window's helper
processes, refreshed every 30 s; a click opens the view.

### Highlights

| Area | Capabilities |
| --- | --- |
| Prompt Queue | One-file-per-entry YAML storage; auto-send / auto-start / auto-pause / auto-continue / restart; repeat with prefix/suffix placeholders; watchdog health checks. |
| Timed Requests | Interval and scheduled firing; `sentCount`-based `sendMaximum` auto-pause; repeat config; global schedule-slot filtering; all fires enqueue through the Prompt Queue (single dispatch path). |
| Browsing | Markdown Browser with a grouped document picker, quest filters, line anchors, and auto-reload. |
| Status | RUNS (@TOM) shows every run of every window from the window-state files, and *Reload needed* at its top while this window runs an older build than the one installed. |
| MCP server | Standalone MCP server publishing the tool registry over HTTP — see [doc/mcp_server.md](doc/mcp_server.md). |
| TomSpecs | 36 tools over TomSpecs, DocSpecs and CodeSpecs documents, readers on the MCP read-only floor, writers behind approval — see [doc/tomspecs_agent_workflow.md](doc/tomspecs_agent_workflow.md). |

### Output channels

`Tom Prompt Queue` · `Tom Timed Requests` · `Tom Extension Debug Log` · `Tom Tests` ·
`Tom Dartbridge Log` · `Tom Tool Log` · `Tom AI Anthropic Chat` ·
`Tom AI Anthropic Chat Responses` · `Tom AI Compaction and Memory Extraction` ·
`Tom AI: MCP Server` · `Tom AI Local Log`.

---

## Commands

Open the command palette and type `@T:` to discover commands.

| Group | Commands |
| --- | --- |
| Core AI | Send to Anthropic/LLM · Send to Anthropic/LLM (Default Template) · Send to Anthropic/LLM (Pick Template) |
| Queue & timer | Open Prompt Queue · Recent Prompts · Open Timed Requests · Open Prompt Templates · Open Reusable Prompts |
| Workspace & runtime | Open in Markdown Browser · Extension Status Page · Restart Bridge · Start / Stop Tom CLI Integration Server · Start Process Monitor |

### Keybindings

High-use shortcuts (full list in [doc/quick_reference.md](doc/quick_reference.md)):

| Shortcut | Action |
| --- | --- |
| `Ctrl+Shift+0` | Focus @CHAT |
| `Ctrl+Shift+9` | Focus @WS |
| `Ctrl+Shift+6` | Open Prompt Queue |
| `Ctrl+Shift+7` | Open Timed Requests |
| `Ctrl+Shift+5` | Open Raw Trail Viewer |
| `Ctrl+Shift+\` | Maximize toggle |

---

## Architecture

The extension activates `onStartupFinished` (`src/extension.ts`) and is layered:
handlers own webview wiring, services own side-effects, utils are pure.

| Folder | Role |
| --- | --- |
| `config/` | Configuration schemas + defaults (`sendToChatConfig.ts`, `tom_vscode_extension.schema.json`). |
| `extension.ts` | Activation entry point. |
| `handlers/` | Per-subsystem handlers — chatPanel, anthropic, agent-sdk-transport, localLlm, queueEditor, statusPage, mcpServer, … |
| `managers/` | Long-lived state managers (e.g. `promptQueueManager`, `timerEngine`). |
| `services/` | Pure side-effect services — trail, tool-result store, history compaction, memory, drafts. |
| `storage/` | Disk-backed stores (`panelYamlStore`, notepad stores). |
| `tools/` | MCP-style tool surface — shared tool registry, tool executors, chat-enhancement / issue / test tools. |
| `types/` | Shared type declarations. |
| `utils/` | Pure helpers — `variableResolver`, `tomAiConfiguration`, `fsUtils`, `workspacePaths`, `retryWithBudget`. |
| `vscode-bridge.ts` | External bridge surface consumed by `tom_vscode_bridge`. |

### Key components

| Component | Role |
| --- | --- |
| `promptQueueManager` (managers) | The single dispatch path; owns queue state, automation, and watchdog recovery. |
| `anthropic-handler` / `agent-sdk-transport` (handlers) | Anthropic direct-SDK and Agent-SDK transports. |
| `shared-tool-registry` (tools) | The MCP-style tool surface shared by panels and the MCP server. |
| `mcpServer-handler` (handlers) | Standalone MCP server lifecycle and HTTP surface. |
| CLI Integration Server | TCP server (`19900`–`19909`) the scripting API connects to (hosted via the bridge). |
| `extensionConfigStore` (managers) | Section-scoped reads/writes of the per-quest config files. |

> **Configuration invariant.** Any change to the configuration shape must update
> **both** `src/config/sendToChatConfig.ts` (the TypeScript shape) and
> `src/config/tom_vscode_extension.schema.json` (the JSON Schema) in lockstep.

---

## Queue and timed-request behavior

- **Prompt Queue** — one-file-per-entry YAML storage; automation toggles for flow
  behavior; repetition with prefix/suffix placeholders; watchdog health checks
  that resume parked items and restart a stalled drain.
- **Todo claims** — in todo iteration (a `<prefix>*` repeat count) the runner
  writes `status: in-progress` onto the todo it dispatches, before the send,
  and records the status it overwrote. Once that dispatch's answer arrives the
  todo's status is the agent's. If the run is stopped, interrupted, errors,
  or the item is removed before the answer arrives, the runner puts the prior
  status back — only when the todo still holds the runner's `in-progress`; a
  status anyone else wrote meanwhile is left alone. A Resend of that prompt
  claims the todo again. The claim is persisted with the queue item, so a
  reload does not lose it.
- **Timed Requests** — interval and scheduled firing modes; `sendMaximum` with
  `sentCount`-based auto-pause; repeat configuration; global
  schedule-slot filtering; every fire enqueues through the Prompt Queue.

Full model: [doc/multi_transport_prompt_queue_revised.md](doc/multi_transport_prompt_queue_revised.md).

---

## Development

```bash
npm run som:pack     # first, on a fresh checkout or after the SOM packages changed; then npm install
npm run codespecs:build  # compile tomspecs into bin/<platform>/ (needs a Dart SDK); the CodeSpecs and process-check tests run them
npm run codespecs:check  # are those binaries built from tom_specs_clitool's current source? (their build stamps)
npm run check:tom-bs     # which bridge source the prebuilt tom_bs was built from, and whether the bridge changed since
npm run binaries:report  # per platform in tom_binaries: tom_bs / tomspecs build stamps and whether they are older than the sources
npm run check:bridges    # tom_vscode_bridge's bridges_fresh_test.dart: are the committed d4rt bridges what the generator writes now
npm run check:bridge-lock  # scripts/bridge-lock-preflight.cjs --warn: is a tom_* package of the bridge's pubspec.lock behind its newest release (a from-source install runs it with --fix)
npm run compile      # wipe out/, tsc -p ./, copy config json to out/config/, write out/build-info.json
npm run watch        # incremental rebuild
npm test             # every stage: compile, typecheck media, lint media, each test:<area> suite, tool-coverage audit; a summary per stage and the slowest test files at the end
npm run test:timing-method  # on demand: the self-tests of the Markdown Browser's linear-time check (after a change to the check)
```

`npm run som:pack` also removes the installed SOM packages and their lockfile
entries: npm keeps a `file:` tarball whose name and version did not change even
when its content did, so the next `npm install` would otherwise keep the old
build.

`npm run compile` wipes `out/` first (`scripts/clean-out.cjs`), so the build
output is a pure function of `src/`: `tsc` never removes an output whose source
was deleted, and the test scripts glob `out/**/__tests__/*.test.js`, so a
deleted test would otherwise keep running from its old build.

`npm test` (`scripts/run-test-stages.cjs`) runs every stage — `compile`,
`typecheck:media`, `lint:media`, each `test:*` script of package.json in its
order, `audit:tools` last — whatever the earlier ones did (only a failed
`compile` skips the stages after it), and ends with a summary: each stage with
its result, time and counts, the 20 slowest test files, and per stage the time
in its tests, the time outside them (process start-up and module loading) and
its slowest file. Every test's duration is written to `out/test-timings.json`
(the stages, each file's time, each test's time); `compile` wipes it with the
rest of `out/`.
`src/tools/__tests__/mcp-all-tools.test.ts`, in `test:tools`, calls every
registered tool through the standalone MCP server in a sandbox workspace
(`_agent_guidelines/tool_testing.md`).

One build at a time on a checkout: `npm test`, `npm run compile`, `npm run
codespecs:build` and the install scripts hold `.build.lock` (pid, command, start
time; `scripts/build-lock.cjs`) while they run, and a second one stops with
`✖ <command> (pid N) is running on this checkout since HH:MM:SS — wait for it`.
Their own nested steps pass (`TOM_BUILD_LOCK_HOLDER`); a lock whose process no
longer runs is taken over.

Run the extension host for manual testing: open this project in VS Code, press
`F5`, and test commands in the Extension Development Host.

> Reloading the window alone does **not** pick up source changes — it reloads the
> *installed* VSIX (`~/.vscode/extensions/peter-nicolai-alexis-kyaw.tom-ai-extension-<version>/`;
> a stack trace pointing there means the extension was not reinstalled since the
> edit). Repackage + reinstall first (`compile_and_install.sh`; `reinstall_for_testing.sh`
> also marks it a test reinstall, which queues a *Reload finished* prompt at the front of the window's run after the reload,
> telling the agent that reinstalled that the new build runs), then reload.

Every compile writes `out/build-info.json` (commit, dirty, build time). A window
compares the build it runs with the installed one
(`src/services/buildStatusService.ts`): when a newer one is installed it shows
**Reload: newer Tom AI build** in the status bar, an **Extension build** section
on the Status Page and **Reload needed** at the top of RUNS (with **Reload window**). Agents read it as
`build.reloadNeeded` in `tomAi_getWorkspaceInfo`, and per window in
`tomAi_getQuestWindowStatus`.

---

## Ecosystem

- [`tom_vscode_scripting_api`](../tom_vscode_scripting_api/README.md) — the typed
  Dart client that drives this extension over the CLI Integration Server.
- [`tom_vscode_bridge`](../tom_vscode_bridge/README.md) — the Dart bridge server
  this extension launches (`tom_bs`).
- [`tom_vscode_shared`](../tom_vscode_shared/README.md) /
  [`tom_vscode_workflow`](../tom_vscode_workflow/README.md) — the shared
  TypeScript libraries the extension is built from.
- [Repository map](../README.md) — the whole Tom VS Code ecosystem at a glance.

---

## Further documentation

User-facing guides live in [`doc/`](doc/). Contributors also have the
extension's development guidelines, the `_agent_guidelines/` folder in the
source tree; they are not part of this documentation.

| Document | Covers |
| --- | --- |
| [doc/user_guide.md](doc/user_guide.md) | Complete feature guide. |
| [doc/quick_reference.md](doc/quick_reference.md) | Shortcuts, panels, command map. |
| [doc/extension_analysis.md](doc/extension_analysis.md) | Cross-component architecture analysis. |
| [doc/anthropic_sdk_integration.md](doc/anthropic_sdk_integration.md) | Anthropic direct + Agent SDK integration. |
| [doc/mcp_server.md](doc/mcp_server.md) | Standalone MCP server — config, auth, lifecycle, security. |
| [doc/tomspecs_agent_workflow.md](doc/tomspecs_agent_workflow.md) | Recipe: editing a TomSpecs specification and taking it through Phase 4 with the tools. |
| [doc/llm_tools.md](doc/llm_tools.md) | The LLM tool surface, the TomSpecs tools in §4.23–§4.25. |
| [doc/multi_transport_prompt_queue_revised.md](doc/multi_transport_prompt_queue_revised.md) | The current prompt-queue model. |
| [doc/llm_configuration.md](doc/llm_configuration.md) | Local LLM + Anthropic + history-compaction settings. |
| [doc/placeholder_engine.md](doc/placeholder_engine.md) | Placeholder engine reference. |

---

## Status

| | |
| --- | --- |
| Name / publisher | `tom-ai-extension` (`@Tom`) · `peter-nicolai-alexis-kyaw` |
| Version | 0.2.1 (every published VSIX raises it) |
| VS Code engine | `^1.96.0` |
| Node.js | ≥ 20 (targets v25) |
| Tests | About 1,000 test files (`npm test` runs every stage — the build, the tools, services, utils, managers and handlers suites and the tool-coverage audit — and summarizes each, with the slowest files) |
| License | BSD-3-Clause |

---

## Resources

- [VS Code Extension API](https://code.visualstudio.com/api)
- [Language Model API](https://code.visualstudio.com/api/extension-guides/language-model)
- [Chat API](https://code.visualstudio.com/api/extension-guides/chat)

## License

Part of the Tom Framework by Peter Nicolai Alexis Kyaw, BSD-3-Clause. See
[LICENSE](LICENSE).
</content>

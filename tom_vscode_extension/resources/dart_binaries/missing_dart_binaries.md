# Missing Dart binaries: DartScript, CodeSpecs validation and mapping, TomSpecs process checks

Five features of the Tom AI extension run programs compiled from Dart:

- **DartScript** runs `tom_bs`, the Dart bridge.
- **CodeSpecs validation** runs `tomspecs :codespecs-validate`.
- **TomSpecs process checks** run `tomspecs :spec-<check>`.
- **CodeSpecs mapping** (tomAi_specCodeSpecsMap, Phase 4's stage 5) runs `tomspecs :ir-map`.

- **The MD Browser's HTML and PDF export** (Export on a TomSpecs document) runs
  `md_export` of tom_md_export. It is optional: without it the Export writes the
  `.readable.md` and says the HTML / PDF step is not available. Its PDF runs
  Typst, bundled beside it (`typst`, from Typst's official release); a Typst at
  `/opt/homebrew/bin`, `/usr/local/bin` or `~/.cargo/bin` is taken when none is
  bundled.

`tomspecs` is tom_specs_clitool's one binary.

A VSIX carries them only for the platforms it was built with. A VSIX built
without a Dart SDK has none, and one built on macOS has none for Windows or
Linux.

## This machine

Platform: **{{platform}}**. Missing: {{missing}}.

{{statusTable}}

Run **@T: Missing Dart Binaries (DartScript / CodeSpecs validation)** from the
Command Palette to see this page again; the Status Page has the same table in
its **Dart binaries** section.

## The tom build tools

The VSIX also carries four tom build tools as the last fallback, so a tom
repository works with the extension alone: `buildkit` (builds, the versioner as
`buildkit :versioner`, the project list as `buildkit :projects`), `d4rtgen`
(D4rt bridges), `reflectiongenerator` (reflection code) and `testkit` (test runs
and baselines, which the TomSpecs process records). A fifth, `issuekit` (issues
and tests; the `_ai` format migration runs its `:migrate-issues`), is looked for
the same way but is not bundled yet. Each is looked for in turn, and the first
place that has it wins: `bridge.executables.<tool>`, the folder
`bridge.binaryPath`, the workspace's binaries layer
(`tom_binaries/tom/<platform>/`), `$TOM_BINARY_PATH/<platform>/`, PATH, and
last the copy bundled with the extension (`{{binDir}}`).

{{buildToolsTable}}

A VSIX takes them from the binaries layer of the machine that built it; one
built where no layer was checked out has none. Without them the project list
comes from the extension's own JavaScript listing, and the Telegram `bk` / `tk`
commands need the tool on one of the other places.

## What does not work without them

Without `tom_bs` (DartScript):

- the Dart bridge (**@T: Restart Bridge**, **@T: Switch Bridge Profile...**);
- running `.dart` and D4rt scripts (**@T: Execute File**, **@T: Execute as
  Script**, the `.dart` menus);
- the CLI integration server (**@T: Start Tom CLI Integration Server**);
- the bridge-side Agent SDK (Dart code asking the Agent SDK);
- **@T: Toggle Bridge Debug Logging**, **@T: Start Tom Process Monitor**,
  **@T: Print Configuration**, **@T: Run Tests**;
- the scripting tools that work through the bridge.

Without `tomspecs`:

- CodeSpecs validation: `tomAi_specCodeSpecsValidate` (the 41 checks over a
  generated trio), the agreement part of `tomAi_specCodeSpecsTrace` over code
  folders, the validation stage of `tomAi_specCodeSpecsStatus`;
- CodeSpecs mapping: `tomAi_specCodeSpecsMap` answers `binaryMissing` and
  names this page. The units can still be mapped with
  `dart run tom_specs_clitool:tomspecs :ir-map …` from a tom_specs_clitool
  checkout;
- the TomSpecs process checks: `tomAi_specImportAnswers`,
  `tomAi_specRequiredFields`, `tomAi_specQuestionRegister`,
  `tomAi_specFeatureRegister`, `tomAi_specProjectIdeaCoverage`,
  `tomAi_specAuthorizationCheck` and `tomAi_specCoverage` answer
  `binaryMissing`.

Without `md_export` (optional, no warning):

- the MD Browser's Export writes the `.readable.md` only; HTML and PDF are not
  written. Import works without it.

## What keeps working

Everything else: the chat panels and their transports, the prompt queue and
timed requests, the tools, quests, todos and processes, TomSpecs editing, and
the CodeSpecs steps that need no binary — extraction, the gate, the verdicts
and the todo planning.

## Install the Dart SDK

Dart **3.10.4 or newer** (below 4.0). The official instructions are at
<https://dart.dev/get-dart>. A Flutter SDK works too: it carries Dart in its
`bin/` folder.

- **macOS** (Homebrew):

  ```sh
  brew tap dart-lang/dart
  brew install dart
  ```

- **Windows**: Chocolatey `choco install dart-sdk`, or with winget look up the
  package with `winget search "Dart SDK"` and install it; or unpack the SDK
  zip from <https://dart.dev/get-dart/archive> and put its `bin` on `Path`.
- **Linux** (Debian / Ubuntu, apt):

  ```sh
  sudo apt-get update && sudo apt-get install apt-transport-https
  wget -qO- https://dl-ssl.google.com/linux/linux_signing_key.pub \
    | sudo gpg --dearmor -o /usr/share/keyrings/dart.gpg
  REPO=https://storage.googleapis.com/download.dartlang.org/linux/debian
  KEY=/usr/share/keyrings/dart.gpg
  echo "deb [signed-by=$KEY arch=amd64] $REPO stable main" \
    | sudo tee /etc/apt/sources.list.d/dart_stable.list
  sudo apt-get update && sudo apt-get install dart
  ```

The extension never needs Dart at run time: Dart only builds the binaries.

## Build the binaries on this machine

A binary runs only on the platform it was compiled on, so build them on this
machine. With the workspace checked out (`tom_ai/vscode`, `tom_ai/ai_build`,
`tom_ai/d4rt`), from `tom_ai/vscode/tom_vscode_extension/`:

- `./compile_and_install.sh` (macOS, Linux) or `.\compile_and_install.ps1`
  (Windows) builds them all, packages a new VSIX and installs it;
- `npm run codespecs:build` builds only `tomspecs`, into the checkout's
  `bin/{{platform}}/`;
- `npm run mdexport:build` builds only `md_export`, into the same folder.

Without the full workspace, compile each one where its sources are:

```sh
# tom_bs, in tom_ai/vscode/tom_vscode_bridge
dart pub get
dart compile exe bin/tom_bs.dart -o tom_bs

# tomspecs, in tom_ai/ai_build/tom_specs_clitool
dart pub get
dart compile exe bin/tomspecs.dart -o tomspecs
```

On Windows name the outputs `tom_bs.exe` and `tomspecs.exe`.

## Use binaries you already have

Either way, the extension checks again on the next command; for the bridge run
**@T: Restart Bridge**.

### Configure them

In the workspace's `.tom/tom_vscode_extension.json`, give each binary a path
per platform in `bridge.executables`. The key is the platform
(`darwin-arm64`, `darwin-x64`, `linux-x64`, `linux-arm64`, `win32-x64`), a
family wildcard (`darwin-*`) or `*`. A configured file that exists is used
before the bundled one.

```json
{
  "bridge": {
    "executables": {
      "tom_bs": {
        "darwin-arm64": "~/.tom/bin/darwin-arm64/tom_bs",
        "linux-x64": "/opt/tom/bin/tom_bs",
        "win32-x64": "C:\\tools\\tom\\tom_bs.exe"
      },
      "tomspecs": {
        "darwin-arm64": "~/.tom/bin/darwin-arm64/tomspecs",
        "linux-x64": "/opt/tom/bin/tomspecs",
        "win32-x64": "C:\\tools\\tom\\tomspecs.exe"
      }
    }
  }
}
```

The values may use `~`, `${home}`, `${workspaceFolder}`, `${env:NAME}` and
`${binaryPath}` (the per-platform folder in `bridge.binaryPath`). `tom_bs` is
the executable the bridge profile names (`bridge.profiles.<profile>.executable`,
normally `tom_bs`).

### Or copy them into the extension

Put them into this platform's folder of the installed extension:

`{{binDir}}`

On macOS and Linux make them executable (`chmod +x`). On macOS a downloaded
file may also need `xattr -d com.apple.quarantine <file>`. Installing a new
VSIX replaces this folder, so configuring them is the lasting way.

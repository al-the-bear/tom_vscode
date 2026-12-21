# The MD Browser page bundle

The MD Browser's page (`media/markdownBrowser/`) as a platform-independent bundle for hosts other than the editor, such as Webwork's `tom_md_browser`. It is published in the binaries layer, `tom_binaries/md_browser/` (<https://github.com/al-the-bear/tom_binaries>, branch `main`). A host takes a copy of it, checks its version, fills one template and answers the page's messages (`PROTOCOL.md`; the conformance fixtures in `tom_ai/vscode/tom_vscode_extension/conformance/md_browser/` hold a host to the same answers as the editor). This file is the bundle's `README.md` as well.

## 1. What the bundle holds

| Path | What |
| --- | --- |
| `manifest.json` | The bundle's version, the protocol version, the source commit and every file with its size and sha256 (§ 2) |
| `index.template.html` | The page, composed: every location under `{{bundleUri}}`, the document picker filled in; the host fills three tokens (§ 4) |
| `page/` | The page's own files (`media/markdownBrowser/`): `index.html` with all its tokens, the scripts and the styles |
| `shared/` | The shared webview components the page loads (`media/shared/`) |
| `vendor/marked/`, `vendor/mermaid/`, `vendor/codicons/` | The vendored libraries (`marked.umd.js`, `mermaid.min.js`, `codicon.css` with `codicon.ttf`), each with its licence |
| `picker/` | The document picker's markup, styles and script as the page uses them (prefix `mdBrowser`) |
| `protocol.json` | The protocol as data: `protocolVersion`, `capabilities`, `pickerPrefix`, `pageMessages` and `hostMessages` (each message with its capability) |
| `PROTOCOL.md` | The protocol: `doc/md_browser_page_protocol.md` of the extension |
| `README.md` | This file |

The bundle holds nothing of a platform: the same files serve every host and every operating system.

## 2. The manifest

| Key | Meaning |
| --- | --- |
| `format` | The bundle's layout version (1). Raised when its folders, the template's tokens or the manifest change shape |
| `bundleVersion` | `<protocol>.<yyyymmdd>.<hhmm>+<hash>`: the protocol version, the source commit's date and time (UTC) and the first 12 characters of `contentHash`. Ordered by date within a protocol version; a different content always has a different version |
| `protocolVersion` | The page's protocol version (`PROTOCOL.md` § 2): a host answers exactly this one |
| `sourceCommit`, `sourceDate` | The tom_vscode commit the bundle is built from (the last commit that changed one of its sources) and its date |
| `vendored` | The versions of `marked`, `mermaid` and `codicons` |
| `entry`, `tokens` | `index.template.html` and the tokens a host fills: `bundleUri`, `cspSource`, `nonce` |
| `contentHash` | sha256 over every file's path and sha256, sorted by path (the manifest left out) |
| `files` | Every file but the manifest: `path`, `size`, `sha256` |

The manifest holds no time of the build: the same sources give the same bundle, byte for byte.

## 3. Pulling a copy and checking it

A host keeps its own copy (in its repository, or fetched when it builds) and updates it on purpose, never at run time.

1. **Fetch.** From a tom_binaries checkout, copy `md_browser/` as a whole. Without one, take only that folder (`git clone --depth 1 --filter=blob:none --sparse git@github.com:al-the-bear/tom_binaries.git` and `git sparse-checkout set md_browser`: the repository holds every platform's binaries), or read `md_browser/manifest.json` and then each file its `files` lists from `https://raw.githubusercontent.com/al-the-bear/tom_binaries/main/md_browser/<path>`.
2. **Check the protocol.** `protocolVersion` must be the version the host implements. A copy with another version is not taken: the host follows the protocol's change first (`PROTOCOL.md`), then takes the copy. The page names its version in `webviewReady` too; a host refuses a page of another version at run time (§ 2 of the protocol).
3. **Check the files.** Every file `files` lists exists with its `sha256`; nothing else is in the folder. A copy that fails this is incomplete and is not used.
4. **Check the layout.** `format` must be the one the host fills (1); a new format changes how § 4 is done.
5. **Record what is held.** Keep the copy's `bundleVersion` with it (the manifest itself is the record). A newer bundle is one whose `bundleVersion` differs; read the commits since `sourceCommit` in tom_vscode (`git log <sourceCommit>.. -- media/markdownBrowser media/shared`) to see what changed.
6. **Run the conformance fixtures** against the host after an update (`conformance/md_browser/README.md` of the extension).

## 4. Showing the page

The host serves the bundle folder at a URL its web view can load (a file URL, a local server, an asset path) and fills `index.template.html`:

- `{{bundleUri}}` — the URL of the bundle folder, no trailing slash;
- `{{cspSource}}` — what the page's content security policy admits its styles, scripts, fonts and images from (the origin of `{{bundleUri}}`);
- `{{nonce}}` — a fresh random value per page: every script tag of the template carries it.

Then it puts its own script first in `<head>`, with the same nonce, before any page script runs. That script publishes:

- `window.__INIT__` — `{protocolVersion, capabilities, content?}`: the protocol version (from `protocol.json`), the capabilities the host answers (the page hides the controls of the others), and optionally an `mdContent` message to render before the first round trip;
- `window.__tomVscodeApi` — `{postMessage(msg), getState(), setState(state)}`: the page posts its messages to `postMessage`; the host answers by posting host messages to the page's window (`window.postMessage(msg, '*')`).

The page's styles read the editor's theme variables (`--vscode-*`); a host defines the ones it wants in a stylesheet of its own. `fillMdBrowserBundleTemplate` in `src/handlers/mdBrowserBundle.ts` does exactly this; its test (`mdBrowserBundle.dom.test.ts`) shows the page from a written bundle in a plain HTML host.

## 5. Publishing it

The extension's build writes the bundle with `scripts/md-browser-bundle.cjs` (after `npm run compile`):

| Command | Does |
| --- | --- |
| `node scripts/md-browser-bundle.cjs publish [--no-push]` | Writes `tom_binaries/md_browser/` (changed files written, files no longer in the bundle removed), commits those paths in tom_binaries and pushes. Refused while a source of the bundle holds a local change. A refused push leaves the commit local (exit 3): push it with `/tom_push_binaries` |
| `node scripts/md-browser-bundle.cjs check` | Whether `tom_binaries/md_browser/` is complete and is the bundle these sources build (exit 1 naming the difference) |
| `node scripts/md-browser-bundle.cjs write --out <dir>` | The bundle into any folder, to try it out |

Every release publishes it: the `create_*_vsix` scripts run `publish` beside the VSIX release (`scripts/install_summary.sh` `tom_release_publish`, `install_summary.ps1` `Publish-TomRelease`), skipped when the release is (`--no-release`, or a tom_vscode checkout with local changes or unpushed commits). `TOM_BINARIES_ROOT` names another tom_binaries checkout.

The bundle's sources are `media/markdownBrowser/`, `media/shared/`, the composer and the picker (`src/utils/mdBrowserPage.ts`, `src/utils/webviewLoader.ts`, `src/handlers/documentPicker.ts`), the protocol (`src/utils/mdBrowserProtocol.ts`, `doc/md_browser_page_protocol.md`), this file, `src/handlers/mdBrowserBundle.ts` and `package-lock.json` (the vendored versions): `MD_BROWSER_BUNDLE_SOURCES`.

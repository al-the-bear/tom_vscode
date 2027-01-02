# LLM Tools — Transport Inventory

This document is the source of truth for every tool available to LLM chat surfaces in the Tom VS Code extension. Tools are grouped by family, and each row carries a per-transport recommendation for default enablement.

## 1. Transports

Four transports call into tools. Each is the `transport` of an Anthropic configuration, chosen through an Anthropic profile (the @CHAT ANTHROPIC/LLM subpanel and the prompt queue):

- **Anthropic Agent SDK** — `transport: 'agentSdk'` on an Anthropic configuration. Wraps `@anthropic-ai/claude-agent-sdk`. When `profile.useBuiltInTools = true`, Claude Code's built-in preset (`Read`, `Write`, `Edit`, `MultiEdit`, `Glob`, `Grep`, `Bash`/`BashOutput`/`KillBash`, `WebFetch`, `WebSearch`, `NotebookEdit`, `TaskCreate` / `TaskUpdate` / `TaskGet` / `TaskList`, `Task`, `AskUserQuestion`, `ExitPlanMode`, `SlashCommand`, …) is exposed; our extension tools that duplicate a built-in (`DUPLICATES_OF_CLAUDE_CODE_BUILTINS` in `anthropic-handler.ts`) are suppressed to avoid confusion. Our own MCP server runs next to the preset and surfaces the rest.
- **Anthropic API (direct)** — `transport: 'direct'`. `@anthropic-ai/sdk`. No SDK preset — we implement every capability ourselves.
- **Local LLM (Ollama / OpenAI-compatible)** — `transport: 'localLlm'`, an Anthropic profile on a Local LLM configuration; the Anthropic handler runs the tool loop and `LocalLlmManager.callLocalLlmOnce` (`localLlm-handler.ts`) makes each call. Ollama or OpenAI-compatible tool calling. Because smaller open models call tools less reliably, we default to a trimmed, read-only subset (`READ_ONLY_TOOLS` in `src/tools/tool-executors.ts`).
- **VS Code LM** — `transport: 'vscodeLm'`, the **VS Code Language Model API** (`vscode.lm.*`). The VS Code LM API is a programmatic LLM interface comparable to the Anthropic API: the extension hands over messages + tools and receives the model's response. A human is present, so user-interaction tools (`tomAi_askUser`, `tomAi_askUserPicker`, `tomAi_notifyUser`) apply.

Every transport reads tool enablement from the active configuration / profile — the recommendations below are *defaults*, not hard-coded behaviour. Flip a tool on or off per-profile via the Global Template Editor.

A Dart **script** can also reach the exact same tool registry over the bridge (`TomToolsApi`) — see [§9 Scripting-API access and gating](#9-scripting-api-access-and-gating). It is gated by the same active-profile rule described there.

## 2. Legend

| symbol | meaning |
| --- | --- |
| ✅ | recommended active by default for this transport |
| ⚪ | available, off by default — enable per-profile when needed |
| 🔁 | prefer the Agent SDK built-in equivalent (suppressed automatically when `useBuiltInTools = true`) |
| ❌ | not applicable on this transport |
| 🔌 | stub — requires host handler integration before it works |

## 3. Native capabilities (what the model brings to the table)

| Transport | Native text / tool-use | Extended thinking | Prompt caching | Vision / docs | Server-side tools (`web_search`, `code_execution`, `computer_use`, `text_editor_20250429`) | Preset built-in toolset |
| --- | :---: | :---: | :---: | :---: | :---: | :---: |
| Anthropic Agent SDK | ✅ | ✅ | ✅ | available but unused | ❌ not surfaced | ✅ Claude Code preset (opt-in) |
| Anthropic API (direct) | ✅ | ✅ | ✅ | `tomAi_readFile` shows images and PDFs | ❌ not surfaced | ❌ |
| Local LLM (Ollama / OpenAI-compatible) | ✅ | ❌ | ❌ | model-dependent | ❌ | ❌ |
| VS Code LM | ✅ | provider-managed | provider-managed | model-dependent | ❌ | the provider's own tools are invisible to us |

We deliberately **do not** surface Anthropic's server-side `code_execution`, `computer_use`, or `text_editor_20250429` — they run outside the workspace and bypass our approval gate.

## 4. Tools by family

Each table lists every tool in the family with a per-transport default.

### 4.1 Files (read / write / search)

Paths: a relative path is resolved against the **workspace folder** (the window's first folder, `utils/workspaceLayout.ts`); an absolute path is accepted inside the workspace folder or any other root folder of the window, and refused outside them (`isInsideWorkspace`, `src/tools/__tests__/multiRootWorkspaceFolder.test.ts`). The file open in the editor does not change it.

| Tool | Purpose | Agent SDK | Anthropic API | Local LLM | VS Code LM |
| --- | --- | :---: | :---: | :---: | :---: |
| `tomAi_readFile` | Read file (optional line range, line numbers; 2000 lines / 200 000 characters without a range). On the direct API an image (png, jpg, gif, webp) comes back as an image block and a PDF as a document block the model sees (`executeRich`; up to 3.75 MB / 16 MB); other transports get the text. | 🔁 | ✅ | ✅ | ✅ |
| `tomAi_createFile` | Create a file (approval). | 🔁 | ✅ | ⚪ | ✅ |
| `tomAi_editFile` | Find-replace edit (approval). | 🔁 | ✅ | ⚪ | ✅ |
| `tomAi_multiEditFile` | Batched find-replace (approval). | 🔁 | ✅ | ⚪ | ✅ |
| `tomAi_deleteFile` | Delete a file (approval). | 🔁 | ✅ | ⚪ | ⚪ |
| `tomAi_moveFile` | Rename / move a file (approval). | 🔁 | ✅ | ⚪ | ⚪ |
| `tomAi_listDirectory` | List directory entries. | 🔁 | ✅ | ✅ | ✅ |
| `tomAi_findFiles` | Glob file search: skips what git ignores, as the text search does (`includeIgnored` lists it), walks from a glob's fixed folder. | 🔁 | ✅ | ✅ | ✅ |
| `tomAi_findTextInFiles` | Content search (grep): case-insensitive, context lines, follows symlinked folders such as `_ai`, skips what git ignores (`includeIgnored` searches it), 20 s budget. | 🔁 | ✅ | ✅ | ✅ |
| `tomAi_applyEdit` | Transactional multi-file WorkspaceEdit (atomic undo). | ✅ | ✅ | ⚪ | ✅ |

On the direct API these tools, with the shell and git tools of §4.2 and §4.8,
are what a todo walk has in place of Claude Code's built-ins: Read →
`tomAi_readFile`, Edit → `tomAi_editFile` / `tomAi_multiEditFile`, Write →
`tomAi_createFile`, Bash → `tomAi_runCommand` / `tomAi_runCommandStream`, Grep →
`tomAi_findTextInFiles`, Glob → `tomAi_findFiles` / `tomAi_listDirectory`. A
direct profile with `toolsEnabled` gets all of them; only an Agent SDK profile
with `useBuiltInTools` hides them in favour of Claude Code's own
(`DUPLICATES_OF_CLAUDE_CODE_BUILTINS`). Their limits are set for that use: a
read without a range stops at 2000 lines, a command returns its output's head
and tail past 30 000 characters, and a text search reads every file (no file
cap) until it has its matches or 20 s have passed, saying so when it stopped
early (`src/tools/__tests__/direct-tool-coverage.test.ts`, DT-1 – DT-9).

Like Claude Code's Grep and Glob (ripgrep), the text search and `tomAi_findFiles`
skip what git ignores, by the same rules: the
`.gitignore` of every folder, relative to that folder, a deeper one overriding
an outer one and `!` re-including; a repository's `.git/info/exclude`; and the
`.gitignore` files above the workspace root up to its repository's root. Unlike
ripgrep, a folder that is a repository of its own (holds `.git`) is searched
even when the outer `.gitignore` lists it, under its own rules only — the
workspace mounts `_ai` that way and its root `.gitignore` lists `/_ai`, so
ripgrep would never search the quest files. `includeIgnored: true` searches
everything (build output, `ztmp/`, the `_ai` queue files). Files are read
asynchronously, 32 at a time, so a long search does not block the extension
host; a file is checked for a null byte in its first 8 KB before it is read
whole, and split into lines only when the whole text can match
(`src/tools/__tests__/findTextGitignore.test.ts`, GI-1 – GI-6). On the
tom_agent_container root a search through every file takes about 10 s
(76,000 files; with ignored files included it is over 200,000).

`tomAi_findFiles` walks the workspace itself (not VS Code's search, which
reads no ignore files), from the glob's fixed folder when it has one:
`tom_ai/vscode/**/*.ts` walks `tom_ai/vscode` only, a folder git ignores lists
nothing unless `includeIgnored`. Measured on the tom_agent_container root: 100
hits of `**/*.md` in about 40 ms, a glob under `tom_ai/vscode/` in about 20 ms,
and a glob that matches nothing anywhere walks every non-ignored folder in
about 1.7 s (VS Code's ripgrep: 0.3 s). Two differences to ripgrep remain:
hidden files and folders (`.github`, `.tom`) are listed, and a tracked file
whose name an ignore pattern matches is skipped, since the walk reads no git
index (`src/tools/__tests__/findFilesGitignore.test.ts`, FG-1 – FG-5).

### 4.2 Shell and tasks

| Tool | Purpose | Agent SDK | Anthropic API | Local LLM | VS Code LM |
| --- | --- | :---: | :---: | :---: | :---: |
| `tomAi_runCommand` | Shell command; returns at most 30 000 characters per stream (head and tail). | 🔁 | ✅ | ⚪ | ✅ |
| `tomAi_runCommandStream` | Spawn, return handle + initial output. | ⚪ | ✅ | ⚪ | ✅ |
| `tomAi_readCommandOutput` | Poll stdout / stderr / exit. | ⚪ | ✅ | ⚪ | ✅ |
| `tomAi_killCommand` | Signal a running handle. | ⚪ | ✅ | ⚪ | ✅ |
| `tomAi_runTask` | Execute a task from `tasks.json`. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_runDebugConfig` | Launch a `launch.json` debug config. | ✅ | ✅ | ⚪ | ⚪ |

### 4.3 Web

| Tool | Purpose | Agent SDK | Anthropic API | Local LLM | VS Code LM |
| --- | --- | :---: | :---: | :---: | :---: |
| `tomAi_fetchWebpage` | HTTP GET + return text. | 🔁 | ✅ | ✅ | ✅ |
| `tomAi_webSearch` | Web search via local backend. | 🔁 | ✅ | ✅ | ✅ |

### 4.4 VS Code commands and IDE navigation

| Tool | Purpose | Agent SDK | Anthropic API | Local LLM | VS Code LM |
| --- | --- | :---: | :---: | :---: | :---: |
| `tomAi_runVscodeCommand` | Execute command ID (string args). | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_runVscodeCommandTyped` | Execute command ID (typed args, safe-list hints). | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_listCommands` | Discover command IDs (filtered). | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_openFile` | `showTextDocument` with optional selection. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_closeEditor` | Close every text / diff tab of a file (every group, or the active one) without focusing anything; a tab with unsaved changes is kept and reported, or saved first with `save: true` — never discarded. Approval. | ✅ | ✅ | ✅ | ✅ |

**DartScript commands without `tom_bs`.** A command that needs the Dart bridge
(`tomAi.bridge.restart`, `tomAi.bridge.switchProfile`, `tomAi.executeFile`,
`tomAi.executeScript`, `tomAi.cliServer.start`, `tomAi.cliServer.startCustomPort`,
`tomAi.bridge.toggleDebug`, `tomAi.startProcessMonitor`,
`tomAi.printConfiguration`, `tomAi.runTests`) run through
`tomAi_runVscodeCommand` on a platform without `tom_bs` (neither bundled nor
configured in `bridge.executables`) returns, as its `result`,
`{ok: false, code: "dartScriptUnavailable", error, help, page}`: `error` is
`"<feature> needs DartScript, which is not available on <platform>: the tom_bs binary is missing."`
(the feature's name and the platform filled in), `help` is `Run command tomAi.showDartBinariesHelp`, `page`
the page that command opens. Nothing is started; the user sees the same error
with a **What does this mean?** button. `tomAi_getWorkspaceInfo` (`dartBinaries`)
says beforehand whether `tom_bs` is there.

**The Anthropic transports without their SDK.** No VSIX carries the provider
SDKs: the Provider SDKs page (`tomAi.providerSdks`) installs the Anthropic
provider — the direct API SDK, the Agent SDK and its Claude CLI for this
platform. Without it a prompt on an Anthropic profile fails before it runs,
naming the missing SDK (or the CLI) and the page `tomAi.showAgentSdkCliHelp`
opens; other transports are not affected.

### 4.5 Editor and workspace context

| Tool | Purpose | Agent SDK | Anthropic API | Local LLM | VS Code LM |
| --- | --- | :---: | :---: | :---: | :---: |
| `tomAi_getWorkspaceInfo` | Workspace + quest + git + `build` (the build this window runs, the installed one, `reloadNeeded`) + `dartBinaries` (this platform; `tom_bs` and `tomspecs` each `configured` / `bundled` / `missing`). No project list unless asked for: `include` adds `projects` (the list as `tomAi_listProjects` answers it, unfiltered — buildkit's listing, else the JavaScript port with `projectsFallback` saying why; `projectsError` only when both fail — with `projectsSource`; without it buildkit is not run; to narrow the list use `tomAi_listProjects`' filters), `layout` (the window's TomLayout: root, workspace folder, standalone, `aiRoot`, config layers, guideline folders, overrides set, `aiMissing`), `workspaceFolders` (`workspaceFolderScan`: the root's workspace folders — folders with an `_ai` entry and a `.tom` or CLAUDE.md, ztmp, node_modules, build and hidden folders skipped — relative to the root; cached per window, `refresh: true` scans again — and, with `projects`, lists the projects again for every window) and `quests` (every quest with the workspace folder recorded when a window opened it, and the `_ai/workspaces/` lists naming it, `listedBy`) and `repos` (see below). | ✅ | ✅ | ✅ | ✅ |
| `tomAi_getActiveEditor` | Active file, selection, cursor, visible range. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_getOpenEditors` | All open tabs with dirty / pinned flags; an MD Browser tab is `kind: "mdBrowser"` with its file and `panelId`. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_listMdBrowserPanels` | The open MD Browser panels (static, live, and the tabs restored after a reload — `dormant` until shown, with the file remembered for them): file, live mode, title, column, active / visible, unsaved in-place edits, dormant, the heading the reader has in view (`heading`: `{line, id, fullId, text, level}`, `line` 0-based) and the last change of the file's text the page saw (`lastChange`: `{at, cause}`, `cause` the page's request — `applyEdit`, `reviewMark`, … — or `external`). Read-only. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_openInMdBrowser` | Open a `.md` file in the MD Browser; `reuse` (default) brings a panel already showing it to the front and renders it again; `live`, `viewColumn`, `preserveFocus`; `reveal` scrolls to an item and highlights it (`{line}` 1-based, or `{id}`: a heading's section id, a question, comment or conflict id; `kind: proposedAnswer`; `markup` / `occurrence` an inline mark). Answers the panel id. Approval. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_closeMdBrowser` | Close MD Browser panels by `panelId`, `filePath`, or `under` a folder except `exceptFilePath`; a panel with unsaved in-place edits is kept unless `force`. Approval. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_getActiveQuest` | Resolve the active quest ID. | ✅ | ✅ | ✅ | ✅ |

### 4.6 Diagnostics

| Tool | Purpose | Agent SDK | Anthropic API | Local LLM | VS Code LM |
| --- | --- | :---: | :---: | :---: | :---: |
| `tomAi_getErrors` | Snapshot the Problems panel (legacy, flat). | ⚪ | ⚪ | ⚪ | ⚪ |
| `tomAi_getProblems` | Structured Problems panel with filters. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_readOutputChannel` | Read this window's output channels (the queue's sends, retries and errors; Anthropic turns; the compaction log's `history scope:` lines; every other extension's channels) from the files VS Code writes. Without `channel`: the channels and the extension-host runs. With it: the last `maxLines` lines, filtered by `grep` (text or `regex`), with `context`; `run: 1` reads the run before the last window reload. | ✅ | ✅ | ✅ | ✅ |

> VS Code has no API to read an output channel, but it writes every channel of an extension host to disk as it goes — `<logs>/<launch>/window<N>/exthost/output_logging_<YYYYMMDDTHHMMSS>/<n>-<channel name>.log`, one `output_logging_*` folder per extension-host run (a window reload starts a new one). `tomAi_readOutputChannel` finds its own window's `exthost` folder from `context.logUri` (`src/utils/outputChannelLogs.ts`), so no path is platform-specific. Channels do not share a timestamp format, so it filters by text, not by time. A file name cannot hold a `:`, so VS Code writes `Tom AI: MCP Server` to `…-Tom AI MCP Server.log`; names are compared without such characters, so either spelling finds it, and the extension's own channels are listed under the name they were created with (`OWN_CHANNEL_NAMES`). Terminal scrollback stays out of reach: for captured command output use `tomAi_runCommand` (one-shot) or `tomAi_runCommandStream` + `tomAi_readCommandOutput`.

### 4.7 Language server (symbols, refactor, rename)

| Tool | Purpose | Agent SDK | Anthropic API | Local LLM | VS Code LM |
| --- | --- | :---: | :---: | :---: | :---: |
| `tomAi_findSymbol` | Workspace symbol search. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_gotoDefinition` | Resolve definition at a position. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_findReferences` | References to a symbol. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_getCodeActions` | List quick-fixes / refactors (preview only). | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_getCodeActionsCached` | Same, but returns cacheable `actionId`s. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_applyCodeAction` | Apply a cached `actionId` (approval). | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_rename` | LSP-safe workspace rename (approval). | ✅ | ✅ | ⚪ | ✅ |

### 4.8 Git

| Tool | Purpose | Agent SDK | Anthropic API | Local LLM | VS Code LM |
| --- | --- | :---: | :---: | :---: | :---: |
| `tomAi_gitRead` | Read-only (status, diff, log, blame). | ✅ | ✅ | ✅ | ✅ |
| `tomAi_gitShow` | `git show <ref>[:path]`. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_gitWrite` | Allow-listed git writes (approval). | ⚪ | ✅ | ⚪ | ✅ |

All three run in the workspace root unless given `cwd`: a workspace-relative or
absolute folder inside the root, such as a nested repository (`tom_ai/vscode`,
the `_ai` mount). A `cwd` that leaves the root is refused before git runs
(`src/tools/__tests__/git-tools.test.ts`, gitReadImpl — cwd and the nested
repository test).

### 4.8a Release branches and worktrees

A release in the revisioning modes `releasebranch-strict` and `releasebranch-free` works its code on a branch `release/<version>` per repository of the release, each in its own **worktree** beside the main clone. The repositories are those of kind code, fork, ai and binaries in the Tom root's `repos.yaml`; an upstream repository is never branched.

- **Cut from** the base release's tag (the release's `PRM` names its base; that release's `tag`, else its version); an initial development without a base from `origin/<followed>` (the branch the repository follows, `main` for most).
- **The worktree** is `<main clone folder>@<branch with / replaced by ->`, e.g. `tom_ai/vscode@release-1.2.0`. Relative paths from it resolve to the other repositories' main clones. A parent repository's nested repositories are symlinks to their main clones inside it (excluded in the repository's `info/exclude`). The worktree is kept out of the parent repository's status (its `.git/info/exclude`), and the workspace folder's tracked `.vscode/settings.json` keeps it out of Dart analysis (`dart.analysisExcludedFolders`) and every worktree out of search and file watching (`**/*@*/**`), so it is not in the Problems pane; the checks run in the worktree on the command line. The build tools and the project listing never enter a folder with `@`.
- **The line's branch** (the release model merges a release into it at R4): the product's **main line** — its newest line, the highest major with a release in work or released — lives in the branch each repository follows (`main` for most); every **other line** (a maintained older line such as `1.x` once `2.x` started) lives in `line/<line>`, e.g. `line/1.x`. `tomAi_createBranch` takes it as the default `into` from the release's `PRM` line and the product's other `PRM`s, and makes `line/<line>` on the remote when it is missing: cut from the line's last release tag (the newest released release of the line: its `PRM` tag, else its version), no worktree, nothing local moved; answered as `lineBranches` and in the BRANCH LOG. A line with no released release to cut it from is refused (`lineBaseMissing`): name `into`. The queue's branch creator (a unit in a release-branch mode) does the same.
- **Merged** into its line's branch (the recorded `into`: the followed branch for the main line, `line/<line>` for another) with `tomAi_mergeBranch`, step by step; only when the main clone follows that branch is it fast-forwarded (when clean and on it), else a clean-up prompt goes to the quest's `quest-keeper` run. Nothing is stashed, reset, cleaned or forced.
- **Recorded** per machine in the branch registry and the BRANCH LOG (`<globalStorage>/branches/`): every creation, reuse, push, merge, conflict, fast-forward, publish, removal and refusal, with the run and who did it. The project listing is invalidated after a create, merge and remove.

| Tool | Purpose | Agent SDK | Anthropic API | Local LLM | VS Code LM |
| --- | --- | :---: | :---: | :---: | :---: |
| `tomAi_createBranch` | `release` (`<product>@<version>`), `repository?` (a repos.yaml path or its remote; default every repository of the release: its product's packages and the quest's default resources), `kind?` (`release`), `into?` (the line's branch; default the followed one for the product's main line, `line/<line>` for another line, made from the line's last release tag when missing). Fetches, `git worktree add -b release/<version> <folder> <base>`, links the nested repositories, writes the exclusions, pushes with upstream, records and logs. An existing branch of the same release is reused (`reused`; `recreated` when its worktree had been deleted by hand); a remote branch of it is taken over on a machine that has none. Refused, nothing made: `notBranchable` (upstream), `notCloned`, `unknownRepository`, `branchTaken` (the registry gives the name to another release), `worktreeFolderTaken`, `baseTagMissing`, `lineBaseMissing` (the line's branch is missing and the line has no release tag to cut it from), `releaseClosed` (released or withdrawn), and the release lookup's codes. Answers `{ok, release, line, baseTag \| base, lineBranches?: [{repository, branch, created \| existed, from?, sha}], branches: [{repository, branch, worktree, absoluteWorktree, base, baseSha, into, created \| reused, pushed, nested, warnings?}], refused?}` (approval). | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_listBranches` | The registry joined with the worktrees: per branch repository, branch, kind, release, worktree, into, base and `baseSha`, nested links, run, state (`active`, `merged`, `worktree-missing`, `removed`), `mergedSha`, `ahead` / `behind` its line branch, `dirty`, `lastCommit` and `review` (`{passed, checked, reason?}`). A worktree deleted by hand is pruned and shown `worktree-missing`. Filters `release`, `repository`; `includeRemoved`. Read-only. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_mergeBranch` | `repository`, `branch`, `into?`, `publish?`, `published?`. Answers the step it stopped at: `conflicts` (with `conflicts`, the files; resolve them in the worktree — generated files from the side with the newer build, an application's `pubspec.lock` from the side changed last —, commit, call again), `commit-merge`, `tests` (origin/`into` was merged in: run the analysis and tests on the merged state, call again), `publish` (`publishOrder`: the publishable packages of the worktree in dependency order; commit versions and changelogs, publish, call again with `published: true`), `merged` (`pushedSha`, pushed as a fast-forward; `alreadyMerged` on a second run; `mainClone` `fastForwarded`, `upToDate` or `behind` with `mainCloneReason` and `cleanUpItem`). A line branch that moved during the push is merged in again. Refused: `reviewNotPassed` (the last review of the branch's units — a release branch: its release todo's groups — has not passed; with the review off the merge goes on and its log names *review off* with the level it comes from), `worktreeDirty`, `worktreeMissing`, `unknownBranch`, `unknownTarget` (approval). | ⚪ | ✅ | ⚪ | ✅ |
| `tomAi_removeBranch` | `repository`, `branch`, `deleteRemote?` (default true). Removes the links, the worktree (`git worktree remove`, never forced), the local branch and the remote one, the exclusions; kept (`removed: false`, `kept: worktree \| branch`, `reason`, `unmergedCommits`) while the worktree has uncommitted changes or the branch has commits not in its line branch — ask the user then (approval). | ⚪ | ✅ | ⚪ | ✅ |

### 4.8b Resource leases

A queue item's work is protected by leases: before it is sent, the queue claims the resources its todo names in the repositories' lease tables (`refs/tom-leases/table`), so no other run, on this machine or another, works on them meanwhile (`llm_configuration.md`, *Resource leases*). The system aspect `leases` goes with the prompts of an item that claims: work only in claimed resources. An item held before its work runs (a blocked todo, an open decision) gives back every lease it holds and claims them again before it is sent — a group process too, when its loop holds at a blocked member: it claims its group's again before the loop goes on; a walk claims a todo's leases before it claims the todo, so a lane waiting for one leaves the todo's status alone and retries by its own timer (30 s growing to 2 min). The tools work for the queue item the turn runs in; a turn outside the queue is refused (`noItem`).

| Tool | Purpose | Agent SDK | Anthropic API | Local LLM | VS Code LM |
| --- | --- | :---: | :---: | :---: | :---: |
| `tomAi_claimLeases` | `resources` (the resource notation), `reason`, `waitMinutes?` (0 to 15, default 15): claims what the turn needs beyond what its item claimed. While another run holds one, it tries again (30 s growing to 2 min) up to `waitMinutes`, then answers `timeout` with `heldBy` (resource, held resource, holder, stale) and `handedOver: true`: the claim is handed over to the item — do not edit those resources, do not set the todo blocked, end the turn with a note of what is left; after the turn the item waits for them as before its work was sent (the holder shown, **Proceed anyway** the user's) and sends its last stage again in its session with a note naming what is claimed and what is not protected. Without `handedOver` (no sending item to take it over) do not edit those resources and record a follow-up todo. Released with the current todo's leases when a walk or process loop takes its next todo, with the item's other leases when its work ends, when it is held before its work runs (a blocked todo, an open decision), or by `tomAi_releaseLeases`: nothing outlives its turn. Refused: `noItem`, `noResources`, `noReason`, `invalidWait`, `invalidResource`. Answers `{ok, claimed, waitedMinutes, notCoordinated?}`. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_releaseLeases` | `resources?`: gives back what `tomAi_claimLeases` claimed for the item (all without it); the item's own leases stay until its work ends. Answers `{ok, released, notHeld?}`. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_listLeases` | The item's leases by scope (`item`; `group`: what a group names itself, or everything with `leases: whole-group`; `todo`: the running member's or walk todo's; `hold`; `tool`), what it waits for, works on unprotected or uncoordinated, unknown packages; with `repository` (a repos.yaml path, its remote or a resource of it) that repository's lease table, each lease with its holder and `stale` (30 minutes without renewal; it still holds), a release lease with `release` {product, line, releaseTodo, lane}. Read-only. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_claimReleaseLease` | `product`, `line` (`<major>.x`; `1` and a version are read as their line), `release?` (default false): claims the release lease `named://release/<product>@<line>` for the release todo of the calling queue item (the todo its process runs on), or gives it back with `release: true`. The todo's `tom_specs` variables `release-version` / `release-line` must name the same product and line (`releaseMismatch`). Never waits: a held lease is refused (`held`) with `holder` {quest, releaseTodo, lane, machine, claimedAt, renewedAt, stale}; a stale lease still refuses until the user frees it. An emergency release (`release-kind` emergency) claims none. The holder is the lane `rel-<product>-<major>_<minor>_<patch>` and the release todo; renewed with the window's leases, released when the release's `tom_specs` process completes, the release is withdrawn, its process is reset or the release todo is deleted (each in the resource log). Refused also: `noItem`, `noReleaseTodo`, `invalidLine`, `notCoordinated`, `failed`. | ✅ | ✅ | ⚪ | ✅ |

Everything that happens to the leases goes to this machine's **resource log** (`<globalStorage>/leases/resource-log.jsonl`, the last 5000 entries): claims and releases, waits, Proceed anyway with the leases it overrode, missed renewals, stale leases seen, freed and lost leases, git errors, refusing remotes, a process switching its run's leases.

### 4.8c Agent collaboration

Runs on one machine talk in **agent groups** through each group's supervisor; every message is an **exchange** (`x-<yymmdd>-<n>`) kept in the machine's store (`<globalStorage>/collab/`) and delivered by the addressee's window: into its waiting turn, with `urgent` into its running Agent SDK turn, else as a message item at the front of its lane, else its quest's inbox (the prompt queue's design, § 4.26). A run's **home group** is its chat variable `agent-group`, else the group of the release it works for — a release lane, or a run whose sending queue item works on a todo of the release: `<product>@<version>`; a partner quest's run working a pointer of the release: `<product>@<version>/<quest>` — else `default`, which the quest's `quest-master` run supervises; a release's group is supervised by the release lane as `release_master`, a partner group by the partner quest's `quest-master` run. **A release's groups** are written by the release start (`tomAi_startRelease`) and each partner placement (`tomAi_placePartnerMember`; the partner's `tomAi_acceptPartnerMember` enters its quest master from its window), confirmed with the start, never per group; they go when the release ends or is withdrawn, their open exchanges ending with *release ended* or *release withdrawn*, and a partner group with the partner's last placement in the release (*partner placement ended*). Every tool takes `group`, by default the caller's home group; a run working in several groups names it (`ambiguousGroup`, with its groups). **The role rules:** a collaborator sends only to its group's supervisor, a supervisor to any collaborator of a group it supervises; a group without a supervisor refuses every send (`noSupervisor`). There is no supervisor across quests: a question across quests goes quest master to quest master, then to the user. A group loses its supervisor when it releases the role or its window is gone for 90 seconds: the group's open exchanges end with *no supervisor any more*. Group, role and exchange events are **Agents** entries of @TOM INFO › NOTIFICATIONS; the run cards (@TOM › RUNS, `tomAi_getQuestWindowStatus`) carry each run's `agent` part: home group, role, supervised groups with parents, open exchanges, current todo, leases held. Prompts of a run in a group carry the system aspect `agent_role` (`collaborator`, `supervisor`, `supervisor-with-parent`).

| Tool | Purpose | Agent SDK | Anthropic API | Local LLM | VS Code LM |
| --- | --- | :---: | :---: | :---: | :---: |
| `tomAi_getCollaborators` | `group?`: the group's supervisor and collaborators (its runs, and the supervisors of its child groups), each with its run card; its parent; whether you are its supervisor. Refused: `noCaller`, `unknownGroup`, `ambiguousGroup`, `notInGroup`. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_sendToAgent` | `to` (`supervisor`, or `<quest>/<run>` from a supervisor), `kind` (`ask`, `tell`, `wait`), `text`, `data?`, `waitForAnswer?` (default true for ask and wait, no timeout), `urgent?` (only when the addressee's running prompt would otherwise do wrong work), `group?`: opens an exchange and delivers it (`delivered` waiting, urgent, queued, inbox, or pending: the addressee's window delivers it). Waiting, it answers `{answer, data, from}`, or `exchangeEnded` with the reason. Refused: `onlyToSupervisor`, `notACollaborator`, `notInGroup`, `noSupervisor`, `invalidAddressee`, `invalidKind`, `noText`. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_placeMessage` | `run`, `text`, `mode?` (`turn` into the lane's waiting or running turn — `noTurn` when none; `nextPrompt` into the lane's digest, carried once by the next prompt of its process as *Release events since the last step* — `noProcess` when none is in progress; `front` / `end` an item at the front, behind a sending item, or the end of the lane; `auto`, the default, the rules the extension applies to release events), `data?` (`data.kind` classifies it), `release?`, `quest?` (another quest's lane: only `auto`, through its inbox, placed there by the rules; else `otherQuest`): a coordinator — the quest master above all — places a message where it judges it best. Refused also: `unknownRun`, `usageError`, `notAvailable`. Answers `{ok, quest, run, mode, delivered, item?}`. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_answerAgent` | `exchangeId`, `text`, `data?`: answers an exchange addressed to you; a sender waiting for it gets it at once. Refused: `notTheAddressee`, `notOpen` (with its state: answering twice), `tellHasNoAnswer`, `unknownExchange`. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_closeExchange` | `exchangeId`, `reason`: ends an open exchange you sent or received. Refused: `notYours`, `notOpen`, `noReason`, `unknownExchange`. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_getInbox` | `mode?` (`summary`, `details`), `group?`: your open exchanges to and from you, oldest first; a supervisor's across all its groups, plus its collaborators' open asks, those it may not answer marked `userOnly`. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_answerForUser` | `askId`, `answer`, `choice?`: as a supervisor — or as the deputy the deputy setting handed an agent's ask of a queued process to (07_cex4: whatever its groups; a question's answer marked *answered for the user by …*) — answers a collaborator's question, picker (by an item's label, else as the user's own entry) or MD Browser ask (by a button's id or label), in any window of this machine. Never a tool approval or plan proposal (`userOnly`); an ask raised inside a queued process waits for the user until the deputy setting hands it over (`queuedProcess`, DP-402). Refused also: `notASupervisor`, `notYourGroup`, `unknownAsk`, `noSuchChoice`, `askGone`. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_claimSupervisorRole` | `group?` (created when missing), `parentGroup?`, `reason`: you become the group's supervisor once the user confirms (no timeout). Refused: `supervised` (naming the supervisor), `cycle`, `declined`, `noReason`. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_releaseSupervisorRole` | `group?` (needed when you supervise several): ends the role there; its open exchanges end with *no supervisor any more*. Refused: `notASupervisor`, `ambiguousGroup`. | ✅ | ✅ | ⚪ | ✅ |

`tomAi_createProcessRun` takes `agentGroup` (the lane's `agent-group`) and `agentRole: supervisor` (the new lane supervises that group once the user confirms; this window's quest only), answered as `agentRole`.

### 4.9 Notebook

| Tool | Purpose | Agent SDK | Anthropic API | Local LLM | VS Code LM |
| --- | --- | :---: | :---: | :---: | :---: |
| `tomAi_notebookEdit` | Insert / replace / delete cells (approval). | 🔁 | ✅ | ⚪ | ⚪ |
| `tomAi_notebookRun` | Execute cells or the whole notebook. | ✅ | ✅ | ⚪ | ⚪ |

### 4.10 Guidelines

Guidelines split into two scopes:

- **Global** — two levels: the root's guidelines, then the workspace folder's (`utils/guidelineFolders.ts`, from the window's layout). A file of the same relative path in the workspace folder wins; the list and search tools name each file once with its `level` (`root` / `workspace`); root == workspace folder is one level. Each level is read under both folder names, `_agent_guidelines/` first, then `_copilot_guidelines/` (a file in both is taken from `_agent_guidelines/`). Each level's index is `index_root.md` / `index_workspace.md`, else its `index.md`; `tomAi_readGlobalGuideline` without a file and its description at activation show both, the root's first.
- **The root's own documents** — the `*.md` files directly in the root folder (the folder with `.tom/tom_root.yaml`), e.g. `repo_skills_userguide.md`: listed and searched with `level: rootDocument`, and the last place a bare name is looked up. A document in a folder of the root is read by its root-relative path (`tomAi_readGlobalGuideline "sysadm/machines.md"`, a rule heading `## [sysadm/machines.md] …`): after the guidelines' own path, before a guideline found only by its file name.
- **Project** — `{projectPath}/_agent_guidelines/` and `{projectPath}/_copilot_guidelines/` inside each project folder (recursive, both read, not layered). Discover projectPath values via `tomAi_listProjects`.

**Rule headings.** Instruction and guideline files name a rule's detail file in its heading without a path: `## [repo_skills_userguide.md § 5] Reconciles are started by the user` (root `_agent_guidelines/workspace_agents.md` § How the rules are written). `tomAi_readGlobalGuideline` takes that reference as it stands, the brackets included or not: a bare name is looked up in the workspace folder's guidelines, then the root's (nested folders included in both; at each level `_agent_guidelines/` before `_copilot_guidelines/`, then the shorter path), then the root's own documents, and the first match is read (`filesNamed`). A root guideline at the same relative path as a workspace one is overridden, not a duplicate. `§ <n>` (`5`, `3.1`: the heading starting with that number) or `§ <title>` (any case, without its number; else the one heading starting with it) returns only that section, to the next heading of its level, with a line naming the file and the heading; a section that is not there returns the whole file with its headings listed. A name found in more than one place is read from the first, and the answer names the others (file names are meant to be unique across these places).

**Local references.** A rule heading names a project-local guideline where it is: `## [local:<project path>/_agent_guidelines/<file> § n] rule`, the project path relative to the workspace folder (`## [local:tom_ai/d4rt/tom_d4rt/_agent_guidelines/bridging.md § 2] …`; the root choice `guideline_authoring/rules` says when to write one). `tomAi_readGlobalGuideline` and `tomAi_readProjectGuideline` (which then needs no `projectPath`) read it directly: the file at that path in the project's `_agent_guidelines/`, else its `_copilot_guidelines/`, whatever folder name the reference writes, and the section after `§` as above. It is never looked up by its file name: a missing file answers the paths looked for (both folder names, relative to the workspace folder). A reference with no guidelines folder in it, an absolute path or `..` is refused with the form to write. The workspace template's bracket check reports a `local:` bracket outside `<!-- workspace-specific -->` markers: the template carries no project.

A requested path (with folders) that does not exist is looked up by its file name (the workspace's first); the file is read and a VS Code warning names the requested and the found path, so the stale path can be corrected where it came from.

Guidelines are not read from `_copilot_tomai/` or `_copilot_local/`.

| Tool | Purpose | Agent SDK | Anthropic API | Local LLM | VS Code LM |
| --- | --- | :---: | :---: | :---: | :---: |
| `tomAi_readGlobalGuideline` | Read a guideline or root document — the file a rule heading names, by its bare name and `§` section, on every level in order; a path in both levels (the workspace's wins); a local reference `local:<project path>/_agent_guidelines/<file> § n` from that project's guidelines folder. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_listGlobalGuidelines` | List all global guidelines recursively, then the root's own documents. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_searchGlobalGuidelines` | Grep inside the global guidelines (both levels, each path once) and the root's own documents. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_readProjectGuideline` | Read a single project guideline, optionally its `§` section; a local reference `local:<project path>/_agent_guidelines/<file> § n` without `projectPath`. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_listProjectGuidelines` | List a project's guidelines recursively. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_searchProjectGuidelines` | Grep inside one project's guidelines (both folder names). | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_getAspectGuidelines` | The guideline aspects (`_ai/aspect_guidelines/`) with their choices, every level's choices for a quest, run, role, todo (with its group and release) or queue item, and the selection with the level deciding each aspect, cut at a `level`; `settable` lists what a caller may set at a level, `warnings` the alternatives that meet (read-only). | ⚪ | ⚪ | ⚪ | ⚪ |

**Aspect guideline choices.** Each aspect (language, night mode, …; a folder `_ai/aspect_guidelines/<aspect>/` with its `aspect.yaml` and one `<choice>.md` per choice) gets one choice per level, lowest winning: the aspect's default (`aspectDefault`) < workspace (`workspace_aspects.md` / `.yaml` of the Tom root and the workspace folders down to the window's, the nearer winning) < quest default (`aspectGuidelines:` in the quest's shared `config/extension_config.<quest>.yaml`) < window (the per-host `config/extension_config.<host>.<quest>.yaml`, `aspectGuidelines.window`) < run (its queue settings, `runs.<run>.guidelines`) < role type (`role-type.yaml` `guidelines`) < role (`role-config.yaml` `guidelines`) < process type (the top-level process's `guidelines` entry for the type running the prompt) < package types (the types of the todo's `scope.projects`) < item (the queue item; a @CHAT send carries its panel's sticky choices, `aspectGuidelines.chat.<panel>`) < release (the release todo in the todo's chain) < group (the group whose walk or loop sends the todo) < todo (the todo's `guidelines`). A release todo's `guidelines` set the levels below it with `group:<aspect>` and `todo:<aspect>` keys, a group's with `todo:<aspect>` (applied at that level before its own entry); the todo tools check the keys against the todo's kind and a queue item takes none. Write `+choice` at release, group and todo unless a plain choice is meant to override. `tomAi_getAspectGuidelines` takes `groupId` (default the group holding `todoId`) and `settable` (`release`, `group`, `todo`, `item`, `processType`, `packageType`: the aspects a caller may set there, never an extension-set one, with their choices and the prefixed keys of the level) and answers `warnings` when an automatic or chain level adds a choice beside another level's (both texts are sent); the setting tools answer the same as `guidelineWarnings`. A level maps an aspect to a choice's short name, a list of choices (replacing the levels below's; every entry with `+`: added to them, `["+react"]`), or `remove` (nothing is sent for it); an aspect a level does not name inherits. Agents set the item and todo levels with the `guidelines` argument of `tomAi_addQueueItem`, `tomAi_updateQueueItem`, `tomAi_sendItemToQuest`, `tomAi_createQuestTodo` and `tomAi_updateQuestTodo` (replaced as a whole; `{}` or `null` removes it; an unknown aspect or choice is refused with the ones there are). The window, run and quest-default levels and the all-windows change are the user's: @T: Set Guideline Choices as Quest Default, @T: Clear Quest Default Guideline Choices, and the guideline selector. `tomAi_getAspectGuidelines` answers `aspects: [{id, label, placement, default?, choices, packageBound?}]` (`packageBound`: a language aspect sent, for a todo naming packages, only through a package type of `_ai/aspect_guidelines/package_types/`; `context.packageTypes` names the todo's types), the stored `levels`, the `level` it cut at and `selection: [{aspect, choice, choices?, fromByChoice?, from, file?, guidelineFile?, conditional?, conditions?, removeWhen?}]` — `choice` the first choice sent, `remove` or `null`, `choices` every one sent when there are several (with `fromByChoice` and `files`), `conditional` whether a `when` / `remove_when` decided it, `conditions: [{choice, when, holds}]` and `removeWhen: {expression, holds}` (evaluated for the context: `prompt.kind` todo with a `todoId`, queue with an `itemId`, else chat), `from` the deciding level (`aspectDefault` for the aspect's default), `file` where the choice's text is (its own text in `_ai/aspect_guidelines/`, or a guideline file `_agent_guidelines/aspects/<aspect>/<choice>.md` of the root or a workspace folder, then `guidelineFile: true`) — plus `ignored: [{level, aspect, choice}]` for entries naming no choice of an aspect, and the store's `problems`; `workspace: {files, sources, problems}` names the workspace level's files, where each entry comes from and its broken paths. The Proceed template's *Work you queue* section tells a process step's agent to name `role` and `guidelines` on the secondary work it queues (a review, a fix in another area, research, a task for another quest) and to leave them out when the work should run like the step, which then runs as the step's role with the guideline choices of its run, role and quest.

### 4.11 Quest todos (YAML-backed)

| Tool | Purpose | Agent SDK | Anthropic API | Local LLM | VS Code LM |
| --- | --- | :---: | :---: | :---: | :---: |
| `tomAi_listQuestTodos` | List quest todos (filterable by status / file / tags / `overdue`; an item carries its `due` and `overdue: true` when it is, its `profile` and `chat_variables` when set, its `product` and `group_kind`; a reference entry is listed through its record, with `ref`, `recordQuest` and `refFindings`; `cross_quest` on a todo another quest names or queues, as on `tomAi_getQuestTodo`; see [The release model in the todo tools](#the-release-model-in-the-todo-tools)). | ✅ | ✅ | ✅ | ✅ |
| `tomAi_getQuestTodo` | Fetch a single quest todo by id (with `part_of`, the groups it belongs to, derived; a dated todo with `overdue`, derived from `due` and its status; `profile` and `chat_variables` when set; the release model's keys, `processes`, `release`, `release_phase` and `change_item` included; a reference entry answers its record's fields with `ref`, `recordQuest` and `refFindings`; `cross_quest`, derived, when other quests name it — `from`: each quest with how (`ref` entry, `comprised_of`, `blocked_by`, `dependencies`, a partner `placement`, a `member` through its group `via`) and its todo — or have it queued — `queued`: the quest, run, item, status, what it waits for, `running` when the item runs it now, from the windows' heartbeats on this machine —, and `text`, the marker in one line). | ✅ | ✅ | ✅ | ✅ |
| `tomAi_createQuestTodo` | Create a new quest todo (`role`: the role it runs in, a folder of `_ai/roles/`; `guidelines`: its aspect guideline choices; `profile`: the Anthropic profile it is done with — one this window does not have is a `warning`, not a refusal; `chat_variables`: `{values, restore}`, set while it runs; the release model's keys the general tools own; `id` and `ref` alone: a reference entry). It files directly in any quest; a todo of **another quest** that the user did not ask for and no process or `on_done` files is suggested instead (`tomAi_suggestTodo`). | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_suggestTodo` | Suggest a todo for a quest instead of filing it: `quest`, `todo` (the complete record, checked as `tomAi_createQuestTodo` checks it: as given, and as **Add todo** will create it once stored and read back — so an accepted suggestion can always be added; the id against the schema's rule only, since it is chosen again when added), `reason`, `actions` (the Q&A editor's entry actions, kept with the suggestion; a list that does not read is refused, `invalidActions`). Kept in `todos-suggested.<quest>.todo.yaml` with `filed_by` — in no todo list, no walk and no id group, its id not reserved — until the user adds it from the Q&A editor's **Suggested todos** tab (he picks the id and where it goes: as it is, an id group, a group todo, a new group todo or a new prefix) or dismisses it. USER NOTIFICATIONS tells him. Refused: `noQuest`, `unknownQuest`, `incompleteRecord`, `invalidActions`, `refused` (an open suggestion with that id). | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_listSuggestedTodos` | The suggested todos of `quest` (default every quest), newest first, by `state`: `open` (default), `added` (`addedAs`), `dismissed` (`dismissedReason`) or `all`; each with its origin (`filedBy`), `at`, `reason` and record. Read-only. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_dismissSuggestedTodo` | Withdraw open suggestion `id` of `quest` with a `reason`: it moves to `todos-suggested-deleted.<quest>.todo.yaml`, recoverable. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_updateQuestTodo` | Patch fields on a quest todo (`role`; `''` removes it; `guidelines`, `{}` / `null` removes them; `profile`, `''` removes it; `chat_variables`, `null` / `{}` removes them; the release model's keys the general tools own). `status: completed` without a `completed_date` writes today's date unless the todo has one. A reference entry is refused, naming its record. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_moveQuestTodo` | Move between YAML files within a quest. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_transferTodos` | Move todos into a quest's own todo file (the same or another quest) or into `workspace.todo.yaml`, from any todo file of a quest (session and topic files included) or from the workspace file; the reference entries to a todo moved to another quest point there. A group todo leaving its quest takes its live members along (and theirs; `withMembers`), and the links between the moved todos and those that stayed are quest-qualified (`relinked`). Per-id refusals in `skipped`. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_moveToProduct` | Set or clear the `product` of todos of one quest (a product id of the quest, or `""` for the quest itself); nothing changes file. Refused per todo: a reference entry, a release todo's tree, a candidates group, a change item (its release in work, or only planned). | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_renameTodoPrefix` | Rename a todo group's prefix (everything before its ids' number; a leading number belongs to it, `001_cleanup`) in one step: the group's live todos renamed, every `blocked_by` / `dependencies` / `comprised_of` / `phases` reference following (other quests' `<quest>/<id>` too), the reference entries to it in every quest (their `ref` and id, and what names them there), a cancelled stub per old id committed at HEAD in the `-deleted` sibling so the `_ai` commit guard accepts it (a never committed id gets none); new ids the todo schema's id pattern refuses are refused with the rule named; reports the documents still naming the old prefix; `dryRun` goes through the same steps and answers the same references and stubs | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_renameQuestTodo` | Rename one todo (`questId`, `todoId`, `newId`): every field kept, `[renamed from <old>]` in its notes, every `blocked_by` / `dependencies` / `comprised_of` / `phases` reference following (other quests' `<quest>/<id>` too), the reference entries to it in every quest (their `ref` and id, and what names them there), a cancelled stub under the old id in the `-deleted` sibling when that id was committed at HEAD; `group` also places it at the end of that id group; refuses what the todo panel's ID edit refuses (empty, a space or a path character, an id the todo schema's id pattern refuses — the rule named —, an id the quest has, archived ones too); `dryRun` counts the references and writes nothing | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_deleteQuestTodo` | HARD-delete a quest todo (not recoverable — prefer `tomAi_deleteQuestTodos`). | ⚪ | ⚪ | ⚪ | ⚪ |
| `tomAi_archiveQuestTodos` | Move completed todos to the `-archived` sibling file (`todoIds` or `allCompleted`); one without `completed_date` is archived with its `updated` date, else today's. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_deleteQuestTodos` | Move non-completed todos to the `-deleted` sibling file (recoverable; `todoIds` or `allCancelled`). | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_listWorkspaceQuestTodos` | The todos of every quest under `_ai/quests/`: each quest's live `*.todo.yaml` files (no archived, deleted or suggested ones), `questId` the quest folder, `sourceFile` relative to it; nothing else of the tree. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_getCombinedTodos` | Aggregate quest + session in one call. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_listQuests` | The window's workspace quests (`_ai/workspaces/<workspace>.yaml`, every quest without a list) or, with `all: true` / `scope: "all"`, every quest folder under `_ai/quests/`; each `{id, key, shortDescription, repositories, products}` (`key`, `repositories` and `products` from the quest's `quest.yaml`; plus `overviewFile`, `todoFileCount` with `includeOverview`), the answer naming `workspace`, `workspaceFile`, `workspaceSource` (list / recorded / all), `listApplied`, `unknownQuests`, `allCount`. | ✅ | ✅ | ✅ | ✅ |

**Repeated todos.** Create and update take `repeat` (the rule: `manual`,
`after` with `every` and `unit`, `daily`, `weekly` with `weekdays`, `monthly` /
`yearly` with `day` — 1-31 or `last` —, `nth` + `weekday` or `working_day`,
yearly with `month`; optional `time`, `until`, `count`; `null` removes it). A
repeated todo set to `completed` is written as `waiting-for-repeat` with
`next_repeat` and `repeat_count` and a line in its notes (the writers do it,
`utils/todoRepeat.ts`); once its count or `until` is reached it completes. The
same write moves its dates (`utils/todoRemind.ts` `moveWithRepeat`): `due`
becomes the day of `next_repeat` (`due_reminded` removed), `at` reminders move
by the same step (without a `due`, from the previous `next_repeat` or the day
it was created), every `reminders` entry loses `acknowledged` and
`snoozed_until`; a `manual` rule moves them when it is repeated by hand. The
todo check every window of the todo's quest runs by itself (managers/timerEngine.ts, services/todoScheduleCheck.ts:
at the moment the next todo acts, on a todo file change, at the latest after `todoPanel.todoCheckMaxWaitMinutes`, with
the global timer switch off too) moves due ones back to `not-started` and sends the due reminders.

**Reminders.** Create and update take `remind` (a reminder schedule: the
`repeat` rule forms but `manual`; `null` removes it) and `reminders` (one-shot
`{at}` / `{before, time}` entries, the whole list replaced; `null` or `[]`
removes it). The writers keep `next_remind` and `remind_count` (a new or
changed rule starts again from now; a tool that sets them is refused) and
compute `next_remind` again when `repeat` brings the todo back. The same
controller tick that releases repeated todos sends, in a window of the todo's
quest, what each todo has due — the `due` date's reminder, a `remind` moment,
`reminders` entries — as one notification, each recorded first with a
check-and-set under the todo file's lock (`markDueReminded`, `markRemindSent`,
`markReminderEntrySent`; `services/todoDueReminders.ts`,
`utils/todoRemind.ts`).

Archive/delete naming rule: the sibling file is derived by suffixing the
**first dot-segment** of the source name (`todos.myquest.todo.yaml` →
`todos-archived.myquest.todo.yaml` / `todos-deleted.myquest.todo.yaml`).
Archive moves only `status: completed` todos (stamped `archived:`); delete
moves only non-completed todos (stamped `deleted:`). Files whose first
segment already ends in `-archived`/`-deleted` are terminal and refuse both
operations. Both moves are **idempotent by id**: archiving a todo already
present in the target replaces it in place rather than adding a second copy,
and the result reports those ids under `replaced`. See
`_agent_guidelines/todo_files_and_panel.md`.

**Dates are dates.** The todo schema declares `due`, `created`, `updated`,
`completed_date`, `archived` and `deleted` as `format: date`, and the shared
todo model (Worktracker, the Webwork todo-file editor) refuses anything else.
The writers (`src/utils/todoDates.ts`) write a timestamp a caller passes as the
date it names in its own offset (`2026-10-20T12:37:25+0200` → `2026-10-20`),
refuse a value that is not a date with nothing written, stamp `created` /
`updated` / completion / archive dates with the **local** date, and rewrite a
timestamped `created` already on a todo as its date when the todo is updated.

**Orchestration fields.** `tomAi_createQuestTodo` and `tomAi_updateQuestTodo`
take the schema's Worktracker fields `execution_role`, `qa_role`,
`orchestration_role`, `bundle_id`, `derived_from` and `feedback_source`
(optional strings): they are written, read back by every reader, verified after
the write like the other fields, and kept by an update that does not name them;
`''` removes one.

**The user's own todos.** Both write tools take `user_action` (boolean): `true`
marks a todo only the user can do (a review, an answer, a look at a screen). It
is written as `user_action: true`, read back and verified, kept by an update
that does not name it, and removed by `false`. A `prefix*` queue walk passes
such a todo instead of sending it to an agent, and the todo panel marks it 👤.

**Publish conditions.** Both write tools take `blocked_until` (a list of
`<package> >= <x.y.z>` or `<package> > <x.y.z>`, the todo schema's pattern):
the releases a blocked todo waits for, met when pub.dev's latest satisfies them
(the `buildkit :check` rule `todos.blocks`). It is written, read back and verified, kept by an
update that does not name it, replaced by one that does, and removed by `[]`. An
entry in another form is refused (`ok: false`) with nothing written, since no
reader could ever find it met. The extension checks the conditions of blocked
todos every 15 minutes (`todoBlocking.versionCheckMinutes`), at window start,
after a todo file changed and on *@T: Check version blocks now*: a met condition
leaves the list, a todo met throughout is released (`not-started`, or
`decision-needed` with open decisions). The queue's unblock reads the same
versions: a walk releases a `blocked` todo whose conditions are met.

### 4.11a Id generation

| Tool | Purpose | Agent SDK | Anthropic API | Local LLM | VS Code LM |
| --- | --- | :---: | :---: | :---: | :---: |
| `tomAi_generateIdPrefix` | Date-based, letters-only code that makes hand-authored ids collision-free. | ✅ | ✅ | ✅ | ✅ |

Hand-authored ids used to collide: two sessions — or two machines — inventing
`vex1` on different days produced the same id for unrelated work, and because
the `_ai` layer is shared fleet-wide the clash surfaced only after a merge. The
tool takes no input and stamps a 4-letter code derived from the **local** clock,
which the model appends to the base id the user supplied:
`<baseId>_<prefix>-<short-description>` (e.g. `vex1_agäo-add-retry-backoff`).

| Position | Field | Mapping |
| --- | --- | --- |
| 1 | Year | `a`=2026 … `z`=2051 |
| 2 | Month | `a`=January … `l`=December |
| 3 | Day of month | `a`=1 … `z`=26, then `ä`=27, `ñ`=28, `ö`=29, `ß`=30, `ü`=31 |
| 4 | Hour | `a`=0 … `x`=23 (24-hour clock) |

The code is **deterministic within a clock hour** — two calls in the same hour
return the same code by design, so re-running a step reproduces the id instead
of minting a second one. Uniqueness across time comes from the hour changing;
uniqueness within an hour comes from the base id. Years outside `a`–`z` and
invalid dates are rejected with an error envelope rather than emitting
`undefined` letters. The five extended day letters are single UTF-16 code units,
which keeps the code exactly four characters and safe to index positionally.

Implementation: `src/tools/id-prefix-tools.ts` (pure `buildIdPrefix` /
`describeIdPrefixParts` encoder plus the tool wrapper). The workspace-wide rule
that this tool must be called before inventing **any** id lives in the shared
`workspace_agents.md`, which every workspace folder's `CLAUDE.md` imports.

The tool is reachable under both profile shapes: it is in `ALL_SHARED_TOOLS`
(so `toolsEnabled: true` profiles get it) and in `AVAILABLE_LLM_TOOLS` under the
**Ids** category, so allow-list profiles can tick it in every picker.

### 4.11b Skills

| Tool | Purpose | Agent SDK | Anthropic API | Local LLM | VS Code LM |
| --- | --- | :---: | :---: | :---: | :---: |
| `tomAi_loadSkill` | Load a skill: its `SKILL.md`, folder, allowed tools and files. | 🔁 | ✅ | ✅ | ✅ |

A skill is Claude Code's `.claude/skills/<name>/SKILL.md`: frontmatter (`name`,
`description`, `allowed-tools`) and a Markdown body, with supporting files
beside it. Skills are found in the workspace's own `.claude/skills/` and in
every parent folder's — the nearest skill of a name wins, a symlinked skill
folder counts — exactly as the panel's `/skill` completion finds them.

On **direct, Local LLM and VS Code LM** the system prompt gets a `## Skills`
section: one line per skill, its name and description (cut at 300
characters), and the instruction to call `tomAi_loadSkill` with the name before
a task a skill matches. The section is the aspect guideline **`skills`**
(`_ai/aspect_guidelines/skills/`, choice `all`, default `all`, its text
`${skills-list}`): *Remove* on a level (a workspace, a quest default, a role,
…) sends no skills list, and `tomAi_loadSkill` keeps working either way. The
list is filled only when the send carries
`tomAi_loadSkill` — the tool is in the core set, so it is never deferred, but a
profile with an allow-list gets it (and the section) once it ticks the tool
(category **Skills**). The tool answers the skill's folder, its
`allowed-tools` (shown, not enforced: Tool Approval still decides), its files
(relative, sub-folders included; read them with `tomAi_readFile`) and the
whole `SKILL.md`; an unknown name answers the skills there are.

On the **Agent SDK** the SDK loads skills itself (its Skill tool, the project
setting source): no section is added, and `tomAi_loadSkill` is a duplicate of
a built-in (suppressed with `useBuiltInTools`).

Implementation: `src/services/skills.ts` (discovery, frontmatter, the section,
`loadSkillImpl`; vscode-free), `src/tools/skill-tools.ts`. Tests:
`skill-tools.test.ts` (SK-1..4, a fixture workspace),
`skills-system-prompt.test.ts` (SSP-1/2, through `sendMessage`).

### 4.11c Tools of external MCP servers

The extension is also an MCP **client** (`src/services/externalMcp.ts`): the MCP servers Claude Code is configured with give their tools to the **direct** and **Local LLM** tool loops.

- **Configuration**, as Claude Code keeps it: the workspace's `.mcp.json` (project), `~/.claude.json` `mcpServers` (user) and `projects[<workspace>].mcpServers` (local); local wins over project over user. A server is `{command, args, env}` (stdio) or `{type: "http" | "sse", url, headers}`; `${VAR}` and `${VAR:-default}` are expanded.
- **Approval of project servers**, as in Claude Code: a `.mcp.json` server runs only when the settings approve it — `enableAllProjectMcpServers`, or its name in `enabledMcpjsonServers` — and it is not in `disabledMcpjsonServers` (`~/.claude/settings.json`, `.claude/settings.json`, `.claude/settings.local.json`). Approving a server in Claude Code writes these settings; until then the status line says it is not approved.
- **Tools** are named `mcp__<server>__<tool>` (characters outside `[A-Za-z0-9_-]` as `_`, at most 64), with the server's description and input schema. A tool with `readOnlyHint` is a reader; every other one is a writer, approved like ours (Tool Approval, Accept edits, plan mode, hooks). A call answers the result's text; an error result is an error.
- **When**: a direct or Local LLM send (not an isolated one — a sub-agent gets only the tools it is given) connects what is configured and not connected yet, before the tool plan — on direct the tools are deferred and found by tool search. Servers stay up; a changed configuration restarts its server; one that does not start is left out with a message in the status line and the Tom Tool Log, and tried again after a minute; deactivation stops them.
- **Elsewhere**: the Agent SDK reads `.mcp.json` and the user's servers itself; VS Code LM gets VS Code's own MCP tools from VS Code.

Tests: `externalMcp.test.ts` (EXMC-1..4, a fixture stdio server), `external-mcp-transports.test.ts` (EMT-1/2, a Local LLM send end to end).

### 4.11d Suggested todos

A todo an agent notices for **another quest** on its own initiative is a **suggestion** (`tomAi_suggestTodo`), not a todo of that quest: the user did not ask for it and no process files it. Todos filed on the user's behalf — his prompt asks for one, a process step files todos, an `on_done` — are filed with `tomAi_createQuestTodo` (the guideline `quest_todos.md` states the rule).

- **The store**: `todos-suggested.<quest>.todo.yaml` in the quest folder (`managers/suggestedTodoStore.ts`), the record with `filed_by` (the suggesting quest, run, session and todo) and `created`; the reason is a `[suggestion] …` line of its notes. The file is none of the quest's todo files (`isSuggestedTodoFile`, utils/todoArchiveNames.ts): no listing scope admits it (`ALL_TODO_FILES` neither, only `showSuggestedFiles`), so no todo list, walk, id group or id check sees it. Added: moved to `todos-suggested-archived.<quest>.todo.yaml` (`[added as <id> <date>]`); dismissed: moved to `todos-suggested-deleted.<quest>.todo.yaml` (`[dismissed <date>] <reason>`). The `_ai` commit guard reads the three files as the quest's family for references and as no live todos.
- **The review**: the Q&A editor's **Suggested todos** tab lists the open suggestions of the selected quests and the answers' suggested todos (`tomAi_answerUser` `suggestedTodos`) not added yet. **Add todo** (`handlers/todoAddFlow.ts`) asks the id (prefilled, checked as the todo panel's ID edit checks, a fresh date code on its button) and where it goes (as it is, an id group, a group todo, a new group todo, a new prefix — the todo panel's move pickers, `handlers/todoPlacement.ts`), files it through `tomAi_createQuestTodo`'s create — the record built by `recordToCreate` (`utils/suggestedTodoRecord.ts`): what the store and the reader own taken out (`filed_by`, `created`, `updated`, `deleted`, `archived`, `_extra`, the store's note lines, keys read back empty), the dates as `YYYY-MM-DD`; the same record the suggest check checked — with the suggestion's `filed_by` and `[suggested by <quest>/<todo>]` in its notes, and writes `[suggested todo added to <quest> as <id>]` into the origin todo's notes. A stored suggestion the create check refuses (one stored before this check) is marked in the tab with the reason, and **Add todo** opens its file at the record for editing instead of the pickers. USER NOTIFICATIONS gets a `todoSuggested` row per new suggestion; the quest keeper's heartbeat lists the quest's open ones.

Tests: `suggestedTodoStore.test.ts` (SGS-1..5, SGT-1..4), `suggestedTodoAdd.test.ts` (SGA-1..7), `qaSuggested.dom.test.ts` (QSD-1..4).

### 4.12 Session todos (per session)

A session todo belongs to the session the call runs in: a step the agent notes
for itself while carrying out a quest todo (work that outlives the session is a
quest todo). Each session keeps them in
`_ai/quests/<quest>/history/<host>/sessions/<session>/session-todos.todo.yaml`,
machine-local (not versioned) and deleted with the session. A call that runs in
no session (an MCP client) works on the session the SESSION TODOS view
shows, else `default`.

| Tool | Purpose | Agent SDK | Anthropic API | Local LLM | VS Code LM |
| --- | --- | :---: | :---: | :---: | :---: |
| `tomAi_addSessionTodo` | Add a session self-reminder (persistent per-host file). | ✅ | ✅ | ✅ | ✅ |
| `tomAi_listSessionTodos` | List session todos. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_getAllSessionTodos` | Counts + all items. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_updateSessionTodo` | Patch fields. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_deleteSessionTodo` | Delete. | ⚪ | ⚪ | ⚪ | ⚪ |

### 4.13 Workspace metadata

| Tool | Purpose | Agent SDK | Anthropic API | Local LLM | VS Code LM |
| --- | --- | :---: | :---: | :---: | :---: |
| `tomAi_listProjects` | The projects as the build tools see them, from `buildkit :projects --all --json` in the workspace root and in every nested buildkit workspace below it (merged; `nested` says how each was listed), every project of the tree: `{id, name, path, absolutePath, language, type, natures, version?, description?}`. Optional filters `under`, `language`, `type`, `name` and `compact: true` (each entry `{id, path, type}`; with any of them the answer adds `total`); `refresh: true` lists now instead of the listing every window shares (5 minutes, listed again when a project file appears or goes). buildkit is looked for in turn — `bridge.executables.buildkit`, `bridge.binaryPath` (passed with a note when its `${env:…}` variable is unset, as in a VS Code started from the Dock), the workspace's binaries layer, `$TOM_BINARY_PATH/<platform>/`, PATH (never `~/.tom/bin`). Without one, or when it cannot list (a buildkit before tom_build_kit 1.19.0 has no `:projects`), the extension's JavaScript port of the same rules lists them (`discoveredFrom` says so; `fallback` `{kind, reason, searched, binary?, buildkitError?, hint}`), and a notification once per reason shows the diagnostic and how to fix it. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_listRepositories` | The repositories of the Tom root's `repos.yaml`, composed with the `repos.yaml` of every workspace cloned here: `{path, name, url, kind, branch?, pin?, cloned, workspaceFolder?, workspace?, present?, projects?}` per entry — `kind` and `under` filters, `includeProjects` adds the buildkit project ids inside each (the Tom root and every nested buildkit workspace inside a repository listed; `projectRoots`, `projectsErrors` per root). Without repos.yaml `{ok: false, error, file}`. Read-only (MCP read-only floor). | ✅ | ✅ | ✅ | ✅ |
| `tomAi_getDefaultResources` | A quest's default resources (`defaultResources` of its `config/extension_config.<quest>.yaml`) in the resource notation, each with its folder on this machine (`folder` relative to the Tom root, `absoluteFolder`; left out when its repository is not cloned here or it is no `git://` resource). They are the last step of the resource lookup (an item whose todo names neither packages nor resources, nor its group or release, claims them), the folders whose `README.md` and `doc/*.md` the quest keeper's read-in names, and the quests a merge or tag of their repository reaches. `quest` default this window's. Read-only. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_setDefaultResources` | Set them: `resources` replaces the list; `add`, `remove` and `addProjects` (full project names: each package's folder as `git://<server>/<owner>/<repository>#<path>/`, through `resourceOfProject`) edit it. Entries are normalised and kept once; an entry that is no resource, a package not listed, ambiguous or in no listed repository is refused with its reason (`refused`) and nothing is written; `[]` removes the list. The @TOM QUEST view DEFAULT RESOURCES edits the same list. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_listProducts` | A quest's products (its `quest.yaml` `products`) with folder, repository, folder state, projects, releases, candidates count, release todos, findings and whether each may be removed; `questId` default this window's quest, `"*"` every quest. Read-only. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_createProduct` | Add a product to a quest (`id`, `name`, `description`, `folder`, `projects`; `createFolder` makes `releases/` and a `README.md`). Refused: a duplicate id, a folder outside the quest's repositories, a folder in use. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_updateProduct` | Change a product's name, description, folder or projects; refused when the record changed since `expectedRevision`. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_moveProduct` | Move a product and its todos (its own, its candidates group, its release todos) to another quest; reference entries follow. Refused while a release is in work, and when the target has the id. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_listDocuments` | Files in a document category: `prompts` (the active quest's saved prompts, `_ai/quests/<quest>/prompt`; `exists: false` in a window without a quest), `roles` (`_ai/roles`), `guidelines`. | ✅ | ✅ | ✅ | ✅ |

### 4.14 Issues (bottom-panel WS tab, Issues subpanel)

Bugs / feature requests / work items tracked via the Issues subpanel.

| Tool | Purpose | Agent SDK | Anthropic API | Local LLM | VS Code LM |
| --- | --- | :---: | :---: | :---: | :---: |
| `tomAi_listIssueRepos` | Discover repos configured for Issues. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_listIssues` | List with state / label / substring filters. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_getIssue` | Fetch one + optional comments. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_listIssueComments` | Comments only. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_createIssue` | Open a new issue (approval). | ⚪ | ✅ | ⚪ | ✅ |
| `tomAi_addIssueComment` | Comment on an issue (approval). | ⚪ | ✅ | ⚪ | ✅ |
| `tomAi_setIssueStatus` | Change status — uses statuses from the Issues panel config (approval). | ⚪ | ✅ | ⚪ | ✅ |
| `tomAi_toggleIssueLabel` | Toggle a label; key=value labels replace prior value (approval). | ⚪ | ✅ | ⚪ | ✅ |
| `tomAi_acceptIssue` | Accept a GitHub report as INCOMING ISSUES' Accept does — the issue-evaluation process's Accept (`quest?`, `report` `<owner>/<repo>#<n>`, `product?`, `severity?`, `category?` F / D / B, default F, `rootCause?` F1–F5 for F, `duplicateOf?` `<quest>/<id>`). `issuekit :accept` creates the issue item in the owning product's issue file and marks the report (label `tom-issue:<id>`, its body line, the comment *Accepted as …*); the candidate is filed in the product's candidates group through the candidates write path (the issue's text quoted and linked, the category and root cause, the candidate flow's `source` `issue:<report>`, the todo's `origin_correlation_id` (the report) and `internal_correlation_id` (the issue id)) and recorded on the item with `issuekit :link --candidate`. A candidate or change item with the same cause — `duplicateOf`, or one filed earlier for the same issue or report — is linked instead (`--change-item` for a change item), and no second candidate is filed. A repository holding projects of several of the quest's products needs `product` (`productNeeded`; the view asks). A quest without a product: the issue without a candidate (`note`). Answers `{ok, issue, already, product, candidate, duplicate}`; refused: `invalidReport`, `invalidCategory`, `rootCauseWithoutF`, `invalidRootCause`, `unknownProduct`, `unknownDuplicate`, `issuekit`, `issuekitMissing`. | ⚪ | ✅ | ⚪ | ✅ |
| `tomAi_reviseIssueCandidate` | Revise an accepted issue item's candidate — the issue evaluation's *Revise the candidate* and *Duplicate of …* on an item (`quest?`, `issue`, `category?` F / D / B, `rootCause?` F1–F5 for F, `""` clears it, `product?`, `withdraw?`). The category and root cause are written into the candidate flow's data (`setCandidateVariables`; a category other than F drops the root cause). An item without a candidate (an internal issue, a report accepted without one) gets one filed through the candidates write path and recorded with `issuekit :link`. `product` another product of the quest moves the item to that product's issue file (`issuekit :move-issue --product`), withdraws its candidate (the candidate flow `withdrawn`) and files a new one in that product's candidates group with the same category and root cause. `withdraw: true` withdraws the issue's own candidate (the issue is a duplicate of another). Refused, nothing changed: a candidate a release has taken (`taken`: the item or the candidate names a change item; release planning changes it then), `invalidCategory`, `rootCauseWithoutF`, `invalidRootCause`, `unknownProduct`, `productNeeded`, `archived`, `unknownIssue`. Answers `{ok, issue, action (revised, filed, moved, withdrawn, unchanged), candidate?, product?, withdrawn?}`. A product move stands once `issuekit :move-issue` has run: when the old candidate cannot be withdrawn the answer carries `withdrawError` and nothing is filed (the item never has two live candidates); when the new candidate is refused it carries `candidateError` (the item has moved, its old candidate is withdrawn, it has no live candidate), each naming the state left behind and the refusal's code. | ⚪ | ✅ | ⚪ | ✅ |
| `tomAi_issueClosingSteps` | The closing steps of a release (`quest?`, `release` `<product>@<x.y.z>`), in its release run: per change item that came from an issue (the item's `issue.change_items` names it) and that the release's delivery record says is delivered — `issuekit :verify` (passed when the issue is at `verifying`), your confirmation of the fix (a modal question to you, human-only), `issuekit :resolve --fix "Delivered by the change item …"`; an internal issue then `:close`; a report from outside: the fix commented on the report, the label `awaiting-confirmation`, and the reporter's **confirmation todo** (`isscnf_<date code>-<issue id>`, `user_action`, tag `issue-confirmation`, the correlation ids, `due` in 14 days). The issue stays `resolved` while the reporter is asked: closing it would close the report through the mirror. An issue already resolved or ended is passed. Answers `{ok, release, steps: [{issue, changeItem, outcome, detail?, confirmationTodo?}]}`, `outcome` closed, awaitingConfirmation, verifyFailed, notConfirmed, notDelivered or failed; refused: `invalidRelease`, `noDeliveryRecord`. | ⚪ | ✅ | ⚪ | ✅ |
| `tomAi_issueConfirmation` | The reporter's answer (`quest?`, `issue`, `answer` confirmed / notFixed / silent, `quote?`): **confirmed** closes the issue and so its report (the mirror) and takes the label off; **notFixed** (with `quote`, the reporter's words) reopens the issue (`issuekit :reopen --by tool`), takes the label off and files a new candidate referencing the change item (category F, root cause F2, recorded with `:link`); **silent** closes the issue as fixed, with a comment on the report, once the confirmation todo's due date has passed (`notDue` before) — the todo reminders do it when that date rings. The confirmation todo is completed with the answer in its notes; the closed issue can be reopened. Answers `{ok, issue, answer, candidate?}`; refused: `unknownIssue`, `noReport`, `noConfirmation`, `notDue`, `missingQuote`, `issuekit`. | ⚪ | ✅ | ⚪ | ✅ |

The issue items of a quest (`issues[-archived][.<product>].<quest>.todo.yaml`) change only through issuekit: `tomAi_setFlowStatus` refuses an issue item and the flow `issue` (`issueItem`), because the mirror to the GitHub report would not run. Starting an emergency release for an issue is yours alone: no tool does it (ACCEPTED ISSUES' and INCOMING ISSUES' *Start emergency release*).

### 4.15 Tests (bottom-panel WS tab, Tests subpanel — testkit)

Parallel to §4.14 but scoped to the **Tests** subpanel (test reports, flaky-test tickets). Same `IssueProvider` transport, different repos + different semantics.

| Tool | Purpose | Agent SDK | Anthropic API | Local LLM | VS Code LM |
| --- | --- | :---: | :---: | :---: | :---: |
| `tomAi_listTestRepos` | Discover repos configured for Tests. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_listTests` | List test-kit items with filters. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_getTest` | Fetch one + optional comments. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_listTestComments` | Comments only. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_createTest` | File a new test report (approval). | ⚪ | ✅ | ⚪ | ✅ |
| `tomAi_addTestComment` | Comment on a test-kit item (approval). | ⚪ | ✅ | ⚪ | ✅ |
| `tomAi_setTestStatus` | Change status (approval). | ⚪ | ✅ | ⚪ | ✅ |
| `tomAi_toggleTestLabel` | Toggle a label (approval). | ⚪ | ✅ | ⚪ | ✅ |

### 4.16 Chat variables

| Tool | Purpose | Agent SDK | Anthropic API | Local LLM | VS Code LM |
| --- | --- | :---: | :---: | :---: | :---: |
| `tomAi_readChatVariable` | Read a chat variable. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_writeChatVariable` | Write a chat variable (own change log — no approval). | ✅ | ✅ | ⚪ | ✅ |

**The revisioning mode** comes with every prompt as two built-in variables: `revisioning-mode` (`main`, `releasebranch-strict` or `releasebranch-free`) and `revisioning-mode-source` (`release-todo`, `group`, `todo`, `quest` or `default`) — the mode of the queue item being sent (a process item's todo, a queued todo or group), else the window quest's. They are read like any variable (`${revisioning-mode}`, `tomAi_readChatVariable`) and in a process's `when:` conditions (`when: { var: revisioning-mode, equals: main }`), on a queued process's first step too. Two stops before a unit starts: a process whose `revisioning_mode` leaves out the unit's mode (the error names both), and a unit in a release-branch mode that belongs to no release (no release todo up its chain, no release run queuing it). `tomAi_getRevisioningMode` / `tomAi_setRevisioningMode` (§ 4.26) read and set the quest's mode.

### 4.17 Memory (`_ai/quests/<quest>/memory/`)

The quest's memory is one folder in the quest folder, `_ai/quests/<quest>/memory/`, shared by every session and every host; there is no session level and no memory shared across quests. It holds two kinds of file:

| Kind | Files | Written by |
| --- | --- | --- |
| **curated** facts | every file that is not a candidates file: `facts.md` (the default), a profile's bucket `facts-<suffix>.md`, any other name | deliberately: the memory tools, the user's `Remember:` / `Forget:`, the Memory panel |
| **candidates** | `candidates.<host>.md`, one per host (`<host>` the host slug) | the automatic memory extraction, on that host only |

A candidate is one stamped line, `- <time> [<host>] {session=<session> file=<curated file>} <fact>`: it names the session it was extracted in (empty when the extraction ran in none) and the curated file it is meant for (the extraction template's target file). The extraction never writes a curated file.

The tools work on the folder's files by name; the default file is `facts.md`. A candidates file is addressed like any file: read it with `tomAi_readMemory {file: "candidates.<host>.md"}`; to promote a candidate, save the fact into its curated file (`tomAi_saveMemory` / `tomAi_updateMemory`) and remove its line from the candidates file — what the prompt of the chat panel's **Promote memory** button asks the agent to do for the candidates you choose. `suffix` restricts a read or a list to exactly `facts-<suffix>.md`. A call with `scope: "shared"` is refused (code `noSharedMemory`).

| Tool | Purpose | Agent SDK | Anthropic API | Local LLM | VS Code LM |
| --- | --- | :---: | :---: | :---: | :---: |
| `tomAi_readMemory` | Read a memory file by name (a curated file or a candidates file); without `file` every file, the curated ones first, each under `### quest/<file> [curated]` or `### quest/<file> [candidates of host <host>]`. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_listMemory` | List the memory files, the curated ones first: one `quest/<file> [curated]` or `quest/<file> [candidates of host <host>]` per line. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_saveMemory` | Append to a memory file, or replace a section of it (approval). | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_updateMemory` | Replace a section of a memory file (approval). | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_forgetMemory` | Delete a memory file, or clear a section of it (approval). | ⚪ | ⚪ | ⚪ | ⚪ |

What a prompt gets injected (`${memory}`): the curated files, newest first, then this host's candidates under their own heading (`### candidates/candidates.<host>.md — …`), within `anthropic.memory.maxInjectedTokens`; other hosts' candidates are not injected. With a profile's memory suffix: only `facts-<suffix>.md` and this host's candidates meant for that file.

### 4.18 User interaction

| Tool | Purpose | Agent SDK | Anthropic API | Local LLM | VS Code LM |
| --- | --- | :---: | :---: | :---: | :---: |
| `tomAi_notifyUser` | Notification (the quest's Telegram when set up on this machine, else VS Code). | ✅ | ✅ | ✅ | ✅ |
| `tomAi_needsAttention` | What the user must act on, into the Q&A editor's **Needs attention** tab (the machine-wide store `~/.tom/attention/`, which scripts write too): `op` `post` (`title`, `text`, `mode` `notify` or `wait` — wait blocks until the user clicks or dismisses, `timeoutMinutes` —, `actions`), `list`, `get`, `close`. See § `tomAi_needsAttention`. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_answerUser` | Give the user an answer **without waiting**: for a question a prompt asks beside the work. `title`, `answer` (Markdown), optionally `question`, `suggestedPrompts`, `suggestedTodos` (complete todo records, checked as `tomAi_createQuestTodo` checks them, as given and as **Add todo** will create them; the id against the schema's rule only) and `replaces` (an earlier answer's id). Decisions go into `answer` as question blocks in the review syntax; the Q&A page offers their options as buttons, Send prompt and Give me more details. Returns at once; the answer is stored for the machine, logged to the quest's Q&A journal and shown in the Q&A page. See [`tomAi_answerUser`](#tomai_answeruser). | ✅ | ✅ | ✅ | ✅ |
| `tomAi_readyForReload` | The parking place of a reload round (*Prepare all windows for reload*): a running prompt the window tells to park finishes the tool call in hand and calls it **instead of an ask**, with `note` (what it was doing, what it does next). Blocks; the window is ready once every running prompt has called it (or waits in an ask or `tomAi_waitFor`); answers `{outcome: reloaded, message}` after the reload (continue where you left off), `{outcome: cancelled}` on Cancel; outside a round `{notRequested: true}` at once. See [`tomAi_readyForReload`](#tomai_readyforreload). | ✅ | ✅ | ✅ | ✅ |
| `tomAi_waitFor` | Wait on something outside the turn that only time resolves (pub.dev's 12 versions in 24 h, a rate window): `reason` (one line, shown on the queue item), `until` (ISO or `HH:MM`) or `minutes`, at most 48 h, optional `details`. Blocks; answers `{ok, outcome: elapsed / interrupted / cancelled / message, waited, message}` — `interrupted`: the user moved on from the queue (Continue), end the turn with a note of what is still to do; the item steps back and its stage is sent again later; `message`: the user wrote to the waiting turn from its queue item (`message` is his text, with `until`, `remaining` and an `instruction`): read it, act on it if needed, then call the tool again with the same `until` to go on waiting. See [`tomAi_waitFor`](#tomai_waitfor). | ✅ | ✅ | ✅ | ✅ |
| `tomAi_askUser` | **THE** way to ask the user and get an answer. Blocking: asks up to 15 questions in a webview + Telegram and returns the user's verbatim reply. Waits **indefinitely** by default — the block *is* the pause, so a prompt running in the queue holds there until the user answers. Pass `timeoutMinutes` to continue automatically instead. `choices` adds buttons — an answer, a move of the quest's process (made by the extension on the click), a branch or subprocess of the current step — at a `{{choice:<id>}}` marker or under their question. One open question per process run: questions of different runs stand side by side in the Q&A editor (a tab per run); Telegram replies name the run (`<run>: answer`) when several are open. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_askUserPicker` | `showQuickPick` selection — requires a human. Same indefinite-by-default wait and optional `timeoutMinutes`. One picker per process run at a time; while another run's QuickPick is on screen, it is answered in the Q&A editor. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_askInMdBrowser` | Ask through a document: a `.md` file opens in the MD Browser with the agent's `buttons` (`{id, label}`, 1–8) and a *Keep this file* checkbox (`keepFile`, on by default) in its top area. Blocking like `tomAi_askUser` — the queue holds until a button is clicked; one such ask per process run (another run's ask opens beside it; two runs asking about one file get two panels); optional `timeoutMinutes`. Answers `{button, label, keepFile, fileDeleted, file, panelId}` (`button: null` with `timedOut`, `closed` or `cancelled`); an unchecked file is deleted, and its panel closed, when the flow goes on. For questionnaires, choices, confirmations, reviews. `finishReviewRound: true` adds the **Finish review round** button (only at a review, or while the running step leads to one): its click closes that panel, confirms the review, moves the process on and queues the next step's prompt or opens the decision. `reopenDecision: true` adds the decision's own choices (`decide-<n>`; a click takes it, answered as `decisionTaken`) and **Back to the decision** (only at a process decision): its click reopens the decision; the advice notes of Grill me / Explain a decision use it. `gateDecision: true` (in a gate's prompt: while the running step is a gate, or at its decision) adds the choices of the decision after the gate (`decide-<n>`: gate passed / failed, go on / repeat): a click ends the gate's step and takes the choice as Decide… does, the document staying open; `decisionTaken`, `gate` and `summary` report it. | ✅ | ✅ | ⚪ | ✅ |

**The picker always allows a free-text answer.** An **"Other…"** entry is appended to `items` automatically (`src/services/free-text-picker.ts`); taking it opens an input box and the typed text becomes the selection, with `label` and `value` both set to it. The entry is pinned (`alwaysShow`), so typing an answer that matches no item cannot filter it away. Pressing Enter then submits the typed text directly. That holds even though the pinned "Other…" row is the highlighted one at that point: a selection made only of pinned rows, with text in the box, counts as the text. The input box only opens for a user who picks "Other…" with nothing typed. A list of options is a guess about what the answer might be, and the real answer is regularly none of them — so `selected.value` may be text that was never among the offered items, and callers must not assume otherwise. The Agent SDK's built-in `AskUserQuestion` interceptor uses the same affordance.

Both log to the quest's **Q&A journal** (`qa.<host>.<quest>.md`, one file per machine; the Q&A editor, `@T: Questions and Answers`, shows every machine's): the question when it is asked, with the choices offered, and the answer as a block naming it when it comes — the answer given, or that the wait timed out or was dismissed.

### 4.19 Planning and delegation

| Tool | Purpose | Agent SDK | Anthropic API | Local LLM | VS Code LM |
| --- | --- | :---: | :---: | :---: | :---: |
| `tomAi_enterPlanMode` | Enter plan mode for the calling turn's process run: its write tools are refused until the user leaves it; other runs are not affected. | 🔁 | ✅ | ⚪ | ⚪ |
| `tomAi_exitPlanMode` | Propose the plan (shown in the Q&A editor's Questions tab and in the @CHAT panel); the user accepts it (plan mode ends for that run) or asks to keep planning. | 🔁 | ✅ | ⚪ | ⚪ |
| `tomAi_spawnSubagent` | Run a nested conversation with a narrower tool set, or as a `.claude/agents` definition (`agent`). | 🔁 | ⚪ | ⚪ | ⚪ |

**A question ends with the prompt that asked it.** An Anthropic send owns the questions its tool calls ask (`services/askOwners.ts`, `runAsAskOwner` around `AnthropicHandler.sendMessage`): a `tomAi_askUser`, an Agent SDK `AskUserQuestion` with choices or a `tomAi_askInMdBrowser` still open when the send ends — stopped, aborted, failed — is cancelled (the answer says the prompt has ended) and its panel closes (an MD Browser file that is kept keeps its panel, the bar cleared). The pickers end the same way: a `tomAi_askUserPicker` QuickPick, or the QuickPick / input box of an Agent SDK `AskUserQuestion` without choices, still open then closes as on Escape — the tool answers `dismissed: true`, the Agent SDK question falls back to its autonomous answer. A **cancelled** send (Stop, the queue's Continue or Resend) ends them at once, not only when it settles, and so do the other waits a tool call can block in: the tool approval closes as unanswered, a `tomAi_exitPlanMode` plan closes undecided (`promptEnded: true`, plan mode stays on). On the direct API, Local LLM and VS Code LM the tool loop also races every tool call against the cancel (`utils/cancelRace.ts`): a tool that does not listen cannot hold the cancelled turn — the call answers `cancelled: the prompt was ended`, no further model round is sent, and a late result is dropped. A question asked outside a send (an MCP client) ends only by its answer, timeout or cancel. The question panel is kept per question: when a question resolves, its panel and any stale one close; a stale panel that posts an answer closes with a note; a choice the panel cannot carry out still answers (with the error). Tests: `askPanelClose.test.ts` (ASPACL-1..6), `live-user-prompter.test.ts` (the pickers), `cancelEndsBlockedTools.serial.test.ts` (CEBT-1..7, the cancel).

**Plan mode** gates writes on every transport (`src/tools/planning-tools.ts`). While it is on, every write tool — a `tomAi_*` tool that is not `readOnly`, and Claude Code's writing built-ins (`Bash`, `Write`, `Edit`, …; an unknown built-in counts as one) — answers "plan mode: read and plan only — present your plan and call tomAi_exitPlanMode" instead of running; reading tools and `tomAi_askUser` / `tomAi_askUserPicker` / `tomAi_notifyUser` still run. On direct, Local LLM and VS Code LM the refusal happens in the extension's own tool loop (`runTool`) before any approval; on the Agent SDK in `canUseTool`, in the MCP tool handlers (which run without `canUseTool` under `bypassPermissions`), and through the SDK's own `plan` permission mode — set at the start of a send while plan mode is on, and passed on with `setPermissionMode` when it changes during one. **Only the user ends it:** `tomAi_exitPlanMode {plan}` (or the SDK's `ExitPlanMode`) shows the plan in the Q&A editor on the run's tab and as the ANTHROPIC/LLM panel's overlay with *Accept and leave plan mode* / *Keep planning* (an optional note goes back with Keep planning) and waits; either answers it. The panel's plan-mode badge (the panel's run) leaves it directly. Plan mode is per process run: the flag is keyed by the calling turn's run (`currentInteractionRun`), so a turn of one run in plan mode does not refuse another run's writes; a queued prompt that enters it waits for the user's decision like `tomAi_askUser`. Tests: `planning-tools.test.ts` (PL-1..4), `plan-mode-tool-loop.test.ts` (PMTL-1..3), `agent-sdk-plan-mode.test.ts` (ASPM-1..4).

**Sub-agents and Claude Code's subagent definitions.** `tomAi_spawnSubagent` runs an independent conversation through the Anthropic handler on the default configuration (`isDefault`, else the first), with approval off and, without an allow-list, the read-only tools. `agent: "<name>"` runs it as a Claude Code definition — `.claude/agents/<name>.md` in the workspace or a parent folder, the nearest of a name winning (`src/services/agentDefinitions.ts`): the body is the system prompt; `tools` the allow-list, Claude Code's built-ins mapped to ours (`Read` → `tomAi_readFile`, `Edit` → `tomAi_editFile`, `Write` → `tomAi_createFile`, `Grep` → `tomAi_findTextInFiles`, `Glob` → `tomAi_findFiles`, `Bash` → `tomAi_runCommand`, …; `mcp__tom-ai__…` loses its prefix), the rest named in the answer's `notes`; `model` (alias, id or `inherit`) picks the configuration with that model, the default's transport first — an id no configuration has runs on the default with that model on direct and the Agent SDK, anything else on the default with a note. `systemPrompt` / `enabledTools` passed explicitly win. The answer adds `agent`, `model` and `notes`. Its progress shows in the status line: started, each tool call, done with rounds and calls. On the **Agent SDK** the same definitions go into the SDK's `agents` option (our tools under their `mcp__tom-ai__` names; no `tools` when the file states none, so the SDK gives the parent's), so its own Task tool delegates to them; those sub-agents report started / their tool calls / done in the status line too (`src/utils/subagentProgress.ts`). Tests: `agentDefinitions.test.ts` (AD-1..4), `subagent-definitions.test.ts` (SUDE-1..5).

### 4.20 Prompt orchestration — prompt queue, pre-prompts, timed requests, templates

These tools drive the **prompt queue**, the timed requests and the prompt templates. They are *not* relevant to how the calling chat receives its own responses — they stage and dispatch prompts that the queue sends through an Anthropic profile (whose configuration is direct API, Agent SDK, VS Code LM or a Local LLM). The `⚪` across all transports is intentional: whether to surface them is a user-workflow decision, not a per-transport default.

**Queue-item fields:** per-item `repeatCount` + `repeatPrefix` + `repeatSuffix` (main-prompt repeats with `${repeatNumber}`/`${repeatIndex}` placeholder expansion), `templateRepeatCount` (whole-template re-runs), pre-prompts (sent before the main prompt), per-follow-up `repeatCount`, and **chat-variable-driven counters** — any `repeatCount` accepts either a literal number or the name of a chat variable whose value the manager resolves at send time and decrements each iteration — or `<prefix>*`, which walks the quest's todos whose id starts with the prefix (the prefix may hold digits, `p2s2ss3-*`, but must not end in one: such a value is refused with `code: invalidTodoPrefix`; the item's text names the todo each dispatch picked with `${repeatTodoId}`, `${repeatTodoTitle}` and `${repeatNumber}`).

**Sessions.** An item runs in a named session (`session`; `<name>.session.json` in this machine's folder of the quest's history, `history/<host>/`): unset, the queue default, else the queue's own `default`. Sessions belong to the machine they run on: each host lists and runs its own. On the Agent SDK transport the session holds the SDK conversation; on the direct API transport it chooses the history the send reads and writes (every session its own, in `history/<host>/sessions/<name>/`). A session's `contributesToTrailAndMemory` says whether its prompt/answer turns go into this machine's trail `history/trail.<host>.md` and so into memory and the quest's history; given on creation (`tomAi_createSession`, a spec's `contributesToTrailAndMemory`, `newSession` of `tomAi_sendItemToQuest`), else the base's setting, else on. A session has a lifetime — `continue`, `per-prompt` (every prompt starts again; `fork-from-base` is the old name) or `per-iteration` (one conversation per repeat round or `<prefix>*` todo, its pre-prompts and follow-ups included) — with or without a base, so a prepared base (spec read, guidelines loaded) serves every todo of an iteration without the todos changing each other's context, and optionally a profile, which its prompts run with unless the item names its own (item → session → queue default). An item's `session` may be a spec `{name, basedOn, mode, profile, contributesToTrailAndMemory}`: a missing session is created from it before the first send; a malformed spec or a profile that cannot continue the session's conversation is refused (code `invalidSession` for a malformed spec). **Done notification.** An item may carry a `doneNotificationPrompt` (`tomAi_addQueueItem`, `tomAi_updateQueueItem`, `tomAi_sendItemToQuest`, the CLI's `queue.addVce`): when the item is finished — every pre-prompt, repetition, `<prefix>*` todo, follow-up and template iteration done, or ended in an error that will not recover (no API key, a refused request, an exhausted retry schedule; not a quota or rate limit being waited out) — the prompt is queued ahead of every other pending item, with the item's profile and session, once per run of the item. `${itemOutcome}` in it reads `done` or `error: <message>`; the item's "pause after this" moves to it; `doneNotificationDisabled` keeps the prompt but does not queue it.

**The informed session.** `default@quest-keeper` is the `quest-keeper` run's default session (`continue`, the quest's queue default profile; the role `quest_keeper`), reserved in the SESSIONS view with its state — *not read in*, *reading in*, *informed*, *read-in failed*, *compacting* — its read-in summary and **Inform now**. The first time it is needed (an item whose session is based on it, directly or through another, comes up to be sent: planning, the quest master, a release run, a review, the judge; the first heartbeat with something to report; Inform now) its **read-in prompt** is queued once at the front of the hidden `quest-keeper` lane, as the item kind `keeperKind: read-in`: the compact trail, the open todos, the todos archived in the last 30 days, overview, notes and progress, and the `README.md` and `doc/*.md` of the projects `defaultResources` (the quest's `config/extension_config.<quest>.yaml`) names; its answer ends with `## Summary`, which is kept and shown. Inform now queues it again, unless one is open. An item based on it waits — it stays pending, and `tomAi_listQueue` and the queue editor say why (`waitsFor`) — for the read-in (a failed one is retried like any item), for the what-changed prompts still to run in the keeper's lane and for a running compaction. **Compaction** follows each what-changed prompt and each heartbeat: the keeper writes the quest's state under `## Summary`, its conversation is started again, and a re-seed prompt at the front of the lane gives the new conversation the read-in summary and the last three compaction summaries. The state is this machine's (`history/<host>/quest-keeper.state.json`): another machine reads in again.

**Another quest's queue.** `tomAi_sendItemToQuest` puts a prompt into the queue of another quest's window on this machine: an inbox file in the shared queue folder, which the target window claims (so one window takes it), queues with its own defaults and deletes — at once, or when a window of that quest starts. `anthropicProfileId`, `session` (an existing session of the target quest) or `newSession` (`{basedOn?, name?, lifetime?, profile?, contributesToTrailAndMemory?}`: based on `basedOn`, or fresh with `name`; without a name a temporary session, deleted when the item and its notification are done; the trail setting unset: the base's) override the target's defaults; `${senderQuest}` in the text and the notification prompt is the sending quest. The answer's `targetRunning` says whether a window of that quest has a live heartbeat (written every 30 s into its window-state file). **Before sending,** `tomAi_getQuestWindowStatus` (read-only) says which windows run on this machine and what each is doing — alive by the heartbeat, pid, CLI / MCP server, the subsystems with a prompt out, role, process position, the ANTHROPIC/LLM panel's profile and session, the queue (auto-send, paused, counts per status, default profile / session, the item being sent with its stage, profile and session) — each quest's sessions (the SESSIONS view's list: base, lifetime, profile, last model, whether it has a conversation, `contributesToTrailAndMemory: false` for a session whose turns stay out of the trail, temporary `tmp-*` ones, the implicit `default` and `chat`, and the profile an item without its own runs with in each), and the profiles a sent item may name (`isDefault`, `noApiKey`). Every profile is `{id, name, model, transport}`; an id the config no longer holds is `unknownProfile: true`. `quest` narrows it to one quest (an unknown one is refused, a quest with no window still lists its sessions); `includeGone` adds windows without a live heartbeat.

Timed-request entries take `repeatCount`, `repeatPrefix`, `repeatSuffix` and `sendMaximum` (auto-pause after N sends); `scheduledTimes` takes the manager's native `{time:"HH:MM", date?:"YYYY-MM-DD"}` shape.

**Targets and timer groups.** An entry fires into its quest's run `run` (default `default`), in the session `session` when given; `process` names the process its prompt belongs to. Each window's timer holds only its quest's entries (the store is `<host>_<quest>.timed.yaml`) and fires them into its own lanes. An entry may belong to a timer group (`group`, created on first use): a group has its own switch, an `owner` (`{kind, id?}`, kind `user`, `extension`, `quest-keeper`, `release` — a release run's group, `release/<product>@<version>` — or `todo`) and may be a **system group** (`groupSystem: true` when created): its entries fire with the global switch `timerActivated` off and outside the global time slots, and its own switch stops them. A slot due while the target run is paused (its auto-send off) is skipped, nothing is queued for later; a slot missed while the window was closed is skipped; a slot due while the entry's previous item still waits is dropped. Each skip is recorded on the entry (`lastSkippedAt`, `lastSkipReason`: `run paused`, `missed`, `in flight`) and the next slot comes on the entry's schedule.

**Another quest.** Every timed-request tool takes `quest`: the call runs on that quest's timed requests — through its window when one is open on this machine (a window request its timer carries out; no answer within 20 s is an error, `windowNoAnswer`), else in its store file, which its window reads when it opens. The answer is the tool's own with `quest` and `via` (`window` or `store file`); an unknown quest is refused (`unknownQuest`).

| Tool | Purpose | Agent SDK | Anthropic API | Local LLM | VS Code LM |
| --- | --- | :---: | :---: | :---: | :---: |
| `tomAi_addQueueItem` | Stage a prompt, or a control item (`control`: start / pause / interrupt / resume a run, silence / unsilence the workspace, notify the user); `processItem: true` marks a process step's own work (the todos it completes reach the quest keeper as one what-changed prompt at its end); accepts prePrompts, per-item repeat, follow-ups, `session` (the named session it runs in), `role` (the role it runs as, a folder of `_ai/roles/`; an unknown one is refused), `guidelines` (its aspect guideline choices, the item level), `doneNotificationPrompt` and where it goes (`doneNotificationQuest`, `doneNotificationRun`); records the calling agent's quest, run and session as the item's `queuedBy` (where a todo it completes sends its done notification); `run` queues it in that run of the quest (its session `<session>@<run>`), from any caller — from a running Proceed into another run the item is not the Proceed's work and its process-move marker does not wait for it; unset, the Proceed's run, else the window's; queued into `planning` by hand it answers `confirmNeeded` until `confirm: true`. `process: {id, todo, input?}` queues a **process item**: it runs the whole process on the todo, prompt after prompt, the todo's `processes` entry marked `queuedBy` with the item (no text; refused in the `default` lane and when the process does not fit the todo, `processRefused`). `process` as a **string** (a process id or `none`) with `todo`, `group` or a `<prefix>*` repeatCount names the process that runs it. Unset means the work type, looked up when it runs. A todo or group runs the process on itself, and a walk starts it on each walked todo when it reaches it (with the work type: each todo's own). The answer carries `processChoice` (`none`, `workType`, `explicit`). It is refused when the input does not fit (`processInputMismatch`), for another process than a release lane's work type (`workTypeLocked`), for a process in progress on the todo in another lane (`processInOtherLane`), and in the `default` lane (`defaultLaneNoProcess`). An agent's process for a todo or group that differs from its work type is a proposal the user picks, as with `workType`. `workType` pins the item's **work type**: a process id or `none` it runs with instead of the one it would look up when it starts (`tomAi_getWorkType`). A TODO / GROUP item then runs as a process item on its todo; a prompt runs through the process on a prompt todo in its session's todo list. Refused where no work type is looked up (`workTypeNotApplied`: a walk, a repeat, the `default` lane) and where it does not fit (`invalidWorkType`). A pin of a TODO / GROUP item that differs from its effective work type is a proposal: the user picks, and the answer carries `workType` (what was pinned), `workTypeProposal` and `workTypeDecidedBy: "user"` (`declined` when they keep the effective one). | ⚪ | ⚪ | ⚪ | ⚪ |
| `tomAi_addQueueFollowUp` | Append a follow-up; accepts `repeatCount`. | ⚪ | ⚪ | ⚪ | ⚪ |
| `tomAi_addQueuePrePrompt` | Append a pre-prompt (sent before the main prompt). | ⚪ | ⚪ | ⚪ | ⚪ |
| `tomAi_updateQueuePrePrompt` | Patch pre-prompt fields by (itemId, index). | ⚪ | ⚪ | ⚪ | ⚪ |
| `tomAi_removeQueuePrePrompt` | Remove a pre-prompt by index. | ⚪ | ⚪ | ⚪ | ⚪ |
| `tomAi_sendQueuedPrompt` | Send one staged prompt. | ⚪ | ⚪ | ⚪ | ⚪ |
| `tomAi_resendQueueItem` | Send an item's last dispatched stage again (same id, counters untouched). An item stopped for lack of credit carries `outOfBudget` in the answer (and in `tomAi_listQueue`); `profileId` continues it on another Anthropic profile, as the queue editor's Continue on profile does — the out-of-budget prompt, the item's session unless that profile cannot continue it (then `default`), later stages on that profile (`budgetFallback`). The same for an item stopped by a subscription limit (weekly / 5-hour: `subscriptionLimit` with the profile, the limit and its reset; without an answer it resumes by itself at the reset). `allWaiting: true` (no `queueItemId`) is Retry all waiting: every item parked for a limit — of `run`, of `profileId` when given (an item parked before its profile was recorded counts for every profile) — back to pending in its order (`released`); a turn that succeeds on a profile releases its parked items by itself. | ⚪ | ⚪ | ⚪ | ⚪ |
| `tomAi_listQueue` | List queue items, each with its `kind` (todo, group, prefix, iteration, chat, prompt) and its process run; its work type pin (`workType`), what its start did with its work type (`workTypeApplied`: a process, `none`, `skipped`) and, until it starts, `workTypeLine` (`work type: X (source)`); a sending walk whose running todo names its own profile with `iterationProfile`; a GROUP item with its `members` and their marker (→ being sent, ✓ sent with its outcome, ☑ will be sent, ☐ will not); a walk's own stages as `walkStages` (`[{stage, answered}]`: `group start`, `finished: <todo>`, `group end`, `review: <todo>`), and `walkStageInFlight` while one is sent; also the queue settings of a run (`run`, default the window's: `autoSendEnabled`, all of them as `settings`) and every run's auto-send (`runs`). A process item shows its `process`, `processProgress` (status, prompts, levels) and `processHold`; a step's child its `processChild`. and `processPosition` (where its process stands). | ⚪ | ⚪ | ⚪ | ⚪ |
| `tomAi_updateQueueItem` | Patch item fields incl. repeat / `session` (`''` = the queue default) / `role` (`''` = none of its own) / `guidelines` (`{}` = none); `doneNotificationPrompt`, `doneNotificationDisabled`, `doneNotificationQuest` and `doneNotificationRun` (`''` resets) also while the item is sending; `letNextGoFirst` lets the next item of an iteration item's lane go first (a sending one after its running iteration; a held item, iterating or not, moves behind the next pending item keeping its hold; `false` cancels); `groupSelection` (member ids) the members a GROUP item's walk sends, while it is staged, pending or sending; `process` the process of a todo, group or walk item (a process id, `none`, `''` for the work type; checked as on `tomAi_addQueueItem`; the answer's `process` and `processChoice`); `workType` the item's work type pin (a process id or `none`, checked as on `tomAi_addQueueItem`, a TODO / GROUP pin that differs a proposal the user picks; `''` removes it), only on a staged or pending item that has not started; `run` moves a staged or pending item to that run of the quest (the end of its queue, its session renamed to `<session>@<run>`; the answer's `run: {from, to}`), refused (`runMoveRefused`) for a sending item and an item of a Proceed run, and for a run the quest does not have. | ⚪ | ⚪ | ⚪ | ⚪ |
| `tomAi_listSessions` | The quest's named sessions on this machine: mode, base, `contributesToTrailAndMemory`, whether they have a conversation, how the next prompt in each starts. Reads only. | ⚪ | ⚪ | ⚪ | ⚪ |
| `tomAi_createSession` | Create a session of this machine, fresh or based on another, with a lifetime (`continue`, `per-prompt`, `per-iteration`), optionally a `profile` (stored with its model) and `contributesToTrailAndMemory` (unset: the base's, without a base true). No approval prompt. | ⚪ | ⚪ | ⚪ | ⚪ |
| `tomAi_setQueueItemStatus` | Toggle staged / pending. | ⚪ | ⚪ | ⚪ | ⚪ |
| `tomAi_getQuestWindowStatus` | The windows on this machine (alive, servers, role, process position, panel profile and session, queue summary with the item being sent, `build`, `dartBinaries`, every run with its state and subject), each quest's sessions with their profiles, and the Anthropic profiles. Reads only. Each run also carries `processItem` — the lane's open process item: its id, process, todo, position and hold. | ⚪ | ⚪ | ⚪ | ⚪ |
| `tomAi_sendItemToQuest` | Queue a prompt (or a control item, `control`) in another quest's window on this machine (inbox file), optionally with a profile, a `role`, `guidelines` (aspect guideline choices; an unknown one is refused, `unknownGuidelines`), an existing or new session of that quest, its process `run` there (a run it lacks is refused), a todo walk there (`repeatCount: "<prefix>*"`, `todoIdPattern`), a done-notification prompt (with `doneNotificationQuest` / `doneNotificationRun`: where it is queued, e.g. back in this quest) and pause-after; answers `targetRunning`. `process: {id, todo, input?}` with a `run` other than `default`: a process item there. `process` as a string (a process id or `none`) with `todo`, `group` or a `<prefix>*` repeatCount: the process that runs it there (unset: its work type), refused as on `tomAi_addQueueItem`; another quest's release lane refuses every process but `none`. | ⚪ | ⚪ | ⚪ | ⚪ |
| `tomAi_removeQueueItem` | Delete. | ⚪ | ⚪ | ⚪ | ⚪ |
| `tomAi_updateQueueFollowUp` | Patch follow-up incl. repeat. | ⚪ | ⚪ | ⚪ | ⚪ |
| `tomAi_removeQueueFollowUp` | Remove a follow-up. | ⚪ | ⚪ | ⚪ | ⚪ |
| `tomAi_addTimedRequest` | Create a timed entry (interval or scheduled) with repeat / sendMaximum, its target (`run`, `session`, `process`), `group` (with `groupSystem` and `owner` for a new group) and `owner`; `quest`: another quest's. | ⚪ | ⚪ | ⚪ | ⚪ |
| `tomAi_listTimedRequests` | List timed entries with their target, group, owner and last skipped slot, and the timer groups (switch, system mark, owner, entry count); `group`: one group's; `quest`: another quest's. | ⚪ | ⚪ | ⚪ | ⚪ |
| `tomAi_updateTimedRequest` | Patch timed entry; schedule slots use `{time:"HH:MM", date?:...}`; the target and `group` too (`""` clears one); `quest`: another quest's. | ⚪ | ⚪ | ⚪ | ⚪ |
| `tomAi_removeTimedRequest` | Remove a timed entry, or with `group` a whole timer group with its entries (`removedEntries`); `quest`: another quest's. | ⚪ | ⚪ | ⚪ | ⚪ |
| `tomAi_setTimerEngineState` | Enable / disable the timer engine; with `group`, that timer group's own switch; `quest`: another quest's. | ⚪ | ⚪ | ⚪ | ⚪ |
| `tomAi_listPromptTemplates` | List prompt templates (the seeded ones include `with-asking`, `execute-todo`, `explain-todo`; `with-context` and `with-role-banner` are retired, and a reference to them resolves to `default-raw`). | ⚪ | ⚪ | ⚪ | ⚪ |
| `tomAi_createPromptTemplate` | Create a new prompt template. | ⚪ | ⚪ | ⚪ | ⚪ |
| `tomAi_updatePromptTemplate` | Patch (optionally rename) a prompt template. | ⚪ | ⚪ | ⚪ | ⚪ |
| `tomAi_deletePromptTemplate` | Delete a prompt template. | ⚪ | ⚪ | ⚪ | ⚪ |

**Missing API key.** The tools that queue, change or send an item answer a `warning` when a stage of it runs on an Anthropic profile whose configuration uses the direct API and whose key variable (`anthropic.apiKeyEnvVar`) is not in this VS Code's environment — one line per cause, naming the stages. The item is queued all the same. See `multi_transport_prompt_queue_revised.md` §4.17a.

**Remaining gap** (a manager feature with no tool): engine-wide `TimerScheduleSlot` (awake/asleep windows with weekday / first-weekday / last-weekday / day-of-month patterns). Add if a workflow needs LLM-driven control of it.

### 4.22 Past tool access (session-scoped history lookup)

Session-scoped pull access to earlier tool calls + their full results. Backed by the Anthropic handler's in-memory `ToolTrail` ring buffer (default 40 entries, 100 kB per entry). The injected `[Tool history — last N calls]` block at the top of every outgoing user message already summarises the most recent calls and includes a **replay key** per line; these tools let the agent look up the full result on demand, or grep across the buffer.

The buffer is **session-scoped** (cleared on `Clear session history`) and **Anthropic-only** — the Local LLM handler maintains its own unrelated conversation state, so these tools return an informative message there instead of wrong data. Read-only; never prompt for approval.

| Tool | Purpose | Agent SDK | Anthropic API | Local LLM | VS Code LM |
| --- | --- | :---: | :---: | :---: | :---: |
| `tomAi_listPastToolCalls` | List recent tool calls with replay keys. Optional filters: `toolName`, `sinceRound`, `limit` (default 20, max 200). | ✅ | ✅ | ⚪ | ⚪ |
| `tomAi_getToolUseStats` | Calls, total / mean / median / maximum duration and errors per tool on this machine (every window and transport), with each tool's slowest calls — the TOOL USE view of @TOM VSC. Optional: `period` (hour, day, week, all), `quest`, `transport`, `tool`, `sortBy` (count, total, mean, median, max, errors, tool), `limit` (default 30), `slowest` (default 3, max 20). Read-only. | ✅ | ✅ | ⚪ | ⚪ |
| `tomAi_searchPastToolResults` | Regex search across past result bodies; returns snippets with replay keys. Arguments: `pattern`, optional `toolName`, `caseSensitive`, `limit`, `contextChars`. | ✅ | ✅ | ⚪ | ⚪ |
| `tomAi_readPastToolResult` | Return the body of a past tool call by its replay key (e.g. `t14`), paged by `offset` / `length` (default 30,000 chars; the answer gives `resultSize` and `nextOffset`). Its answers are never cut inline. A key the stored results' retention removed (older than `trail.toolResultsMaxAgeDays`, beyond `trail.toolResultsMaxPerSession`) answers `pruned: true` with *pruned by retention*, not *not found*. | ✅ | ✅ | ⚪ | ⚪ |

Tool results are per session: each session keeps them in `history/<host>/sessions/<session>/trail/tool_results/`, and its keys continue past the stored ones, so a key never names two results; `tomAi_readPastToolResult` reads the running session's first. `tomAi_listPromptPairs` lists every session's turns of this machine's trail as subsystem `anthropic:<session>` (the filter `anthropic` matches them all).

**`sessions`.** The tools that read per-session storage take an optional `sessions` — a session name, a list of names, or `"all"`; an unknown session is refused (code `unknownSession`) with the sessions there are. Without it they work on the session the call runs in:

- `tomAi_listPromptPairs` / `tomAi_getPromptPair`: those sessions' Anthropic pairs (other subsystems are always included); a call that runs in no session (Local LLM, an MCP client) reads every session; the answer names the `sessions` read.
- `tomAi_listPastToolCalls` / `tomAi_searchPastToolResults` / `tomAi_readPastToolResult`: without `sessions` the caller's in-memory ring buffer; with them every result the chosen sessions stored on disk (evicted ones included), each entry and hit tagged with its `session` (keys are per session; a read names the session it came from, `alsoIn` the others holding the key).

The memory tools take no `sessions`: the quest memory has no session level (§4.17).

**Every call, every transport: the Tom Tool Log.** Each tool call an agent makes writes one line to the *Tom Tool Log* output channel (`src/utils/toolCallLog.ts`): `<ISO time> [tool-call] <transport> <tool> <ms> ms <chars> chars ok` (or `error: <first line>`). The transport is `direct`, `vscodeLm` or `localLlm` for the Anthropic handler's own tool loop, `agentSdk` for the Agent SDK's in-process MCP server, and `mcp` for the standalone MCP server's clients. `tomAi_readOutputChannel {channel: 'Tom Tool Log', grep: '<tool>'}` answers how long a tool takes and which call failed in any session; `run: 1` reads the run before the last window reload. The ToolTrail (the tools above) covers the ANTHROPIC/LLM panel and the queue on every transport, the Agent SDK's included (with full results); calls of standalone MCP clients are only in the log, since their conversations are not an Anthropic session.

**Counted: the tool-use store and `tomAi_getToolUseStats`.** Each call the Tom Tool Log writes is also recorded in the machine's tool-use store (`src/services/toolUseStore.ts`: one JSON line per call — tool, transport, the window's quest and id, end time, duration, result size, ok or the error's first line — in the extension's global storage, shared by the windows of the machine under the notification log's lock; the last 30 days, at most 100,000 calls). `tomAi_getToolUseStats` answers the aggregation (`src/utils/toolUseStats.ts`) the TOOL USE view of @TOM VSC shows: `{ok, filter, calls, totalMs, errors, tools: [{tool, count, totalMs, meanMs, medianMs, maxMs, errors, lastAt, slowest: [{at, ms, quest, transport, window, ok, chars, error?}]}], quests, transports, oldest, newest, stored}` (with `truncated` and `toolCount` when `limit` cut the list). Filters: `period` (`hour`, `day`, `week`, `all`, default all), `quest`, `transport`, `tool`; `sortBy` (`total` default, `count`, `mean`, `median`, `max`, `errors`, `tool`). Use it to find the tools whose calls are slow or fail often.

Typical usage: the injected history block shows `14:23:05 [t14] R3 tomAi_readFile(src/foo.ts) → export function foo …`. Past tool N returned content the model now wants verbatim → `tomAi_readPastToolResult({ key: "t14" })` returns the file content it saw earlier, no tool re-run — a result longer than one page (30,000 characters by default) is read on with `offset: nextOffset` until `nextOffset` is null.

### 4.23 TomSpecs (SOM) documents

The order an agent uses these tools in, as a recipe, is
[tomspecs_agent_workflow.md](tomspecs_agent_workflow.md). Every reader is on the
MCP read-only floor and every writer needs approval; a test holds both halves
(`spec-tools-surface.test.ts`). The pickers group them as TomSpecs, TomSpecs
(edit), DocSpecs and CodeSpecs.

Read and reflect on TomSpecs documents — `*.tomspecs.yaml` and SOM-rendered
`*.md` (headings carry `<!--[SECTIONID]-->`) — through the bundled SOM runtime,
instead of reading the raw file and guessing at paths. Each call loads the file
(a file open in an editor is read from its buffer); the model is parsed once per
extension host. All are read-only, so the MCP server's unauthenticated floor
includes them.

Paths are document paths: the root section id, then field segments (a field's
`@SectionId`, else its name) and list items `<LIST>-<n>`, e.g.
`SBP/introductionAndScope/requirements/functionalRequirements/FRE-REQU-LST-1`.
Take them from `tomAi_specOutline` rather than composing them. A path that does
not resolve returns `{ok:false, code:"unresolvedPath", nearest:{path, kind,
children}}`, the nearest node that does, so the agent can correct itself. In a
document, a list item resolves only when the list holds it.

| Tool | Purpose | Agent SDK | Anthropic API | Local LLM | VS Code LM |
| --- | --- | :---: | :---: | :---: | :---: |
| `tomAi_specListDocuments` | The model's document roots, and the SOM documents under a folder (default the workspace) with their root, model-version stamp and editability. Searched with VS Code's file search (`search: "findFiles"`, 1–1.5 s for the whole workspace in the extension host on mbp), else by walking the folders; `timeBudgetMs` (default 10 s, max 120 s) bounds it and `stoppedBy` says why a list is truncated. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specOutline` | The instance tree under a path: kind, section id, headline, codeSpec, units, filled, item counts; depth-limited and paged. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specGetSection` | One node with its values: a leaf's value, a form's typed fields with enum domains, a list's items, a section's values, forms and children; always its codeSpec and `units` when set. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specReflect` | The model at a path or class: kinds, types, form fields, annotations, doc comments; with a file, the children `checkAddNode` accepts there now. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specSearch` | Query one document (runtime `SpecQueryEngine`): text or portable pattern, kinds, class, `@SectionId`, path glob, `@MapsTo` / `@DetailedIn`, empty / non-empty, AND-combined. First page + cursor. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specSearchIterate` | The next page of a search cursor; re-runs the query when the file changed since. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specValidate` | Is it valid now? The three tiers of `tomspecs :spec-validate` (decode, DocSpecs schema, instance) in its report shape, each finding with the `path` to fix — the generation-unit codes of validation phase 8 (`unknownUnit`, `unitsUnrouted`, `duplicateUnitId`, `unitBuildsNothing`, `unitAreaMalformed`) among the instance findings, and `danglingProseReference` (a section id a text names that resolves to nothing). `files` validates fragments of one document as one; `path` scopes the findings. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specRender` | The document, or one subtree, as the DocSpecs Markdown a reader sees; the switches of `tomspecs :spec-render` (`drop`, `unmark`, `appendix`, `appendixReferences`, `headingDivs`) give a stripped rendition with its readable header and counts per kind; `withoutAnnotations` is `drop: ["comments"]`. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specAnnotations` | The review annotations (SOM §11.9) of the document or a subtree — or of a plain annotated Markdown file, such as a merged team review: comments (id, author, change time, text, the paragraph they follow), questions (topic, options, recommended, answer, open, the members' individual `answers`), inline marks (`M-<n>`, old / new text, change time, `authors`, `votes`), conflicts (base, alternatives with their members, decision), with counts, the `marksRevision` and the runtime's annotation findings. With `dir` instead of `file`: every SOM document under the folder with its counts and number of findings, and the totals — no lists (`maxResults`, `timeBudgetMs`, `truncated` as for `tomAi_specListDocuments`). | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specExtractAnswers` | A review round's `answers.md` (SOM §11.9.7) from one or more documents: the answered questions and the comments, each with its section-id chain and rendition line; each inline comment thread as one entry, its passage and each comment with its author and time (`includeCommentThreads`, default true); the open questions (`includeOpen`) and inline marks (`includeMarks`) on request; counts per document and in total. The text `tomspecs :spec-answers` writes; writes nothing. | ✅ | ✅ | ⚪ | ✅ |

**Validation.** `tomAi_specValidate` answers in the report shape of
`tomspecs :spec-validate --json` (`spec-validation`/1): `{passed, summary, root {type,
sectionId, title, schemaId, schemaVersion}, tiers [{tier, ran, findings}],
notRun, violations [{tier, code, severity, file, line, location, message}]}`.
The extension adds `path` to each violation: the document path to fix, in the
form the edit tools take. An instance finding states its path. A schema finding
names a line of the rendition; its path is the section that line falls under,
from the heading map the runtime renders with (a section id alone would not do,
since it repeats: every requirement has a FRED form). The edit tools'
`validation` is the instance tier only.

**Edits.** These tools write files: `readOnly: false` and `requiresApproval: true`,
so they pass the approval gate and the MCP server offers them only to
authenticated clients. Every change goes through the runtime's `SpecEditor`,
`SpecNodeCreator` and `SpecDocument`. A wrong path, a value of the wrong type, an
enum name outside its domain, a child the model does not allow, or a section id
that breaks its pattern or collides is refused, and a refused edit writes
nothing. Each call loads, edits and saves the file in its own format. It takes
`expectedRevision` (refused when the file changed since it was read) and
`dryRun` (returns a `diff`, writes nothing). **The model version stamp is
kept** (SOM §4.2, the runtime's `somWriteStamp`): a document stamped with an
older model of the same major (a project that adopts a newer model only at a
gate) keeps its `modelVersion`, and a Markdown document its `<!-- docspec:
…/<version> -->` header, on every write; `upgradeModelVersion: true` restamps
it with the model's version. A document without a stamp gets the model's, and a
newer or another major's stamp stays read-only (`readOnly`). `tomAi_specConvert`
keeps the source's stamp the same way, and the set writers' own refusal of a
stamp (`notEditable` from tomspecs) is answered as `modelTooNew`. A YAML file
keeps its own layout: only the values an edit changes (and the stamp, when it is
upgraded) are written anew; every other key keeps its place and every other
value its text and scalar style, even in a file another encoder wrote. Large documents work the same: on
the 16 MB Tom UAM Blueprint a write tool takes a few seconds.

| Tool | Purpose | Agent SDK | Anthropic API | Local LLM | VS Code LM |
| --- | --- | :---: | :---: | :---: | :---: |
| `tomAi_specCreateDocument` | A new, empty document for one model root, in the format its file name says. Refuses an existing file. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specSetContent` | A content or scalar value; null or `""` clears it. A value a typed leaf cannot read is refused as `wrongValue` with the leaf's name, type and enum domain, as `tomAi_specSetFormField` answers (the batch's `setContent` and `addNode`'s `content` alike). `marked: true` writes text as a change the reviewer accepts or rejects (see *Review annotations*), attributed (`{@author}`) to `author` — by default `agent_<role>`, the role you work in (the user's member id only to write down what the user said); `""` to nobody; a change that cannot be marked throughout is refused (`markInexact`), marks stay outside the reading notation (`markAcrossNotation`). A Markdown value (content, a `String` form field that is no code, enum or reference field) is stored in its canonical form (SOM §11.3, *Markdown inside a value*), and a text that differs from the value only in form is no change and no change mark; `tomAi_specSetFormField` writes the same way. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specSetFormField` | One form field, typed by its declaration: int, double, bool or enum name. A wrong value comes back with the field's type and domain. `marked: true` on a String field writes the new text as a marked change. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specSetHeadline` | A section's stored headline; null returns it to its default title. One line: a line break is refused (`invalidHeadline`), since it would end the Markdown heading. `marked: true` writes it as a change the reviewer accepts or rejects. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specSetCodeSpec` | The heading-level `codeSpec=` routing marker. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specSetUnits` | A section's generation units (SOM §11.2), beside `codeSpec`: a list of unit ids or a comma-joined string; null, `""` or `[]` clears them. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specAddNode` | A child or a list item (id generated from the pattern, or given), optionally populated with `content`, form `fields` and its `headline` in the same call (a refused value or headline refuses the whole add). A refusal lists the legal children. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specSetItemSectionId` | Rename a list item's section id; the pattern prefix and list uniqueness are checked. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specMoveListItem` | Reorder within a list or move to a list of the same element class; returns the `renamed` map, and YAML review entries follow their items. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specRemoveListItem` | Remove a list item and everything under it. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specClearSection` | Remove every value under a path. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specConvert` | Write the other format (`*.tomspecs.yaml` ↔ `*.tomspecs.md`) beside or over the source. Refuses unfaithful Markdown unless `import: true` (Markdown → YAML: a rendition whose only problem is that rendering it again gives other text becomes the document of record; answers `imported`, `renditionDiffers`); a YAML source's review entries need `dropReview`, since Markdown has none. YAML → Markdown over a rendition holding review annotations the YAML lacks is refused (`renditionHoldsReview`, with the `losses`) unless `force: true`. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specApplyEdits` | **The preferred way to make more than one change:** up to 200 of the edits above (`{op, …}`), in order, on one document. One approval, one write, one undo step, all or nothing. `addNode` can bind `as: "req"` for later `$req/…` paths; a move re-points bound names and refuses a stale literal path. The approval prompt shows the op counts and paths. | ✅ | ✅ | ⚪ | ✅ |

**Review annotations.** Questions, reviewer comments and inline marks live in
content and form-field values (SOM §11.9): `> ⬆️ **C-12** (author, time): text`,
`> **❓ BQ-81 — topic:** …` with options and `> **Answer:**`, and the CriticMarkup
marks `{++…++}`, `{--…--}`, `{~~old~>new~~}`, `{==…==}{>>…<<}`, `{>>…<<}`. Every
comment or inline comment the tools write or edit records its change time (SOM
§11.9.10, e.g. `2026-11-07T14:05+01:00`, minutes in the writer's offset) — in a
comment block's header, or in the attribution token after an inline comment
(`{@agent_spec_author 2026-11-07T14:05+01:00}`); so do a question's header, a
team answer's marker and a marked change's token. Each writer takes `at` to
record another time than the call's (a change made earlier); a malformed one is
refused. These
tools read and edit them through the runtime's `SpecReviewAnnotations`, never by
parsing the Markdown, in YAML and Markdown documents alike. The writers share the
edit cycle above (revision, dry run with diff, validation) and are batch ops of
`tomAi_specApplyEdits` under the same names (`insertComment`, `insertQuestion`,
`setAnswer`, `editComment`, `assignCommentIds`, `resolveAnnotation`,
`decideMarks`, `removeAllAnnotations`). Paragraphs are the blank-line separated
blocks of a value, counted from 0 (-1: the start).

**Marked writes.** `tomAi_specSetContent`, `tomAi_specSetFormField` and
`tomAi_specSetHeadline` (and the batch's `setContent` / `setFormField` /
`setHeadline`) take `marked: true`: the new value is written with its
differences against the value there now as inline marks
(`SpecReviewAnnotations.setMarked`), so accepting every mark gives the new value
and rejecting every mark the old one. A value that already holds marks is
compared from its original, so editing a passage again updates its mark.

- **Typed values** (an enum, `int`, `double`, `num`, `bool`) take marks too
  (SOM §11.9.3): the value is given as the text its type reads (an enum name,
  a number, a boolean), and while the change is under review the field reads
  as its old value — for the validator, tomAi_specGetSection and every typed
  read. Accepting the mark writes the new value. A value the type cannot read
  is refused as `wrongValue`, as without `marked`.
- **A headline** takes inline marks under the reserved field `@headline`, the
  name the mark listing gives it. It stays one line (`invalidHeadline`).
  While marked, links in it are read from the old headline (the validator's
  `linkValuePending` note).

A marked write is marked throughout or refused: a difference that sits in
fenced code, or text holding mark delimiters, cannot be marked, and the write
is refused (`markInexact`) instead of reaching the value unmarked. A mark stays
outside the reading notation (SOM §14): when the word-level marks would cross
the boundary of a citation `(-> FR-64)`, a span or a div, the changed lines are
marked whole; when that does not reproduce both versions either, the write is
refused (`markAcrossNotation`). Nothing is written then, in a batch the whole
batch. Without `author` the marks are signed `agent_<role>`, as the comment
tools sign: give the user's member id only to write down what the user said.
tomAi_specDecideMarks, tomAi_specRemoveAllAnnotations and tomAi_specAnnotations
treat typed and headline marks as any other.

| Tool | Purpose | Agent SDK | Anthropic API | Local LLM | VS Code LM |
| --- | --- | :---: | :---: | :---: | :---: |
| `tomAi_specInsertComment` | A comment block after a paragraph of a value — by number (`afterParagraph`) or by its text (`afterTextStart` / `afterTextContains`, refused when no or several paragraphs match); the next free `C-<n>` unless `id` is given. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specInsertQuestion` | A question block directly after a comment (`afterComment`) or after a paragraph (by number or by its text, as insertComment); the recommended option bold. Its value, as insertComment's: a content value, a form's `field`, or a narrative section's own text (its path; tomAi_specGetSection shows it as the section's `value`). | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specSetAnswer` | Write a question's answer after `**Answer:**`; `""` reopens it. `author` writes a review member's individual answer `**Answer (<id>):**` (SOM §11.9.8) — by default the user's member id when one is set (Configuration editor, Team review); `""` writes the team answer. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specEditComment` | Replace a comment's text; id and author stay, the change time becomes the edit's. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specAssignCommentIds` | Give every comment without an id the next free one; answers them as `assigned`. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specResolveAnnotation` | Remove one comment or question by id once it has been applied (a qualified `SBP C-12` too). | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specDecideMarks` | Accept / reject / leave marks by `M-<n>` id at a `marksRevision` (a stale one is refused), or `all` under a path. Deciding a change with a comment keeps the comment and records `accepted` / `rejected` in its quote. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specCommentChange` | Comment on a change mark by its `M-<n>` id (SOM §11.9.3): a change comment `{>> [~~ old ~> new ~~] why? <<}` right after the change, quoting it so it stays understandable once the change is decided; answers its `commentId`. One per change; `author` and the change time are written in the attribution token after it. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specEditMarkComment` | Replace the comment of an inline mark by id — a `{>> comment <<}`, a change comment (its quote kept) or a commented highlight; the change time becomes the edit's. Comment blocks (`C-<n>`) are `tomAi_specEditComment`'s. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specRemoveAllAnnotations` | Every inline mark accepted, every conflict's decision applied, every comment, question and conflict block removed, in the whole document — the document once a round is integrated. Answers what it `removed` (counted before); refused (`conflictUndecided`) while a conflict is undecided. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specWriteAnswers` | Write `tomAi_specExtractAnswers`' text to a step folder's `answers.md` (`output`): `status` new / changed / unchanged; other text is refused without `overwrite`; annotations the runtime cannot read are refused (`annotationsMalformed`); `dryRun` returns the diff. Not a batch op. | ✅ | ✅ | ⚪ | ✅ |

**Team review rounds** (SOM §11.9.8, §11.9.9). A review is files only, in the
one layout the round tools, the MD Browser's team review and Webwork share
(`_agent_guidelines/team_review_layout.md` of the extension):
`reviews/<name>/review.yaml` (the documents, members, coordinator, author,
guests, `nextRound` — the guests accepted for the next round only, which
team_document_review's Hand Back writes and every round tool keeps — and the
rounds with their team, date, `sent` marks and merge) and one `round-<n>/` per
round: `outbound/base/<file>` (the documents as sent to everyone, the merge
base), `outbound/<member>/<file>` (only when that member gets something
different), `returned/<member>/<file>` (what each member sent back; nothing is
written into it) and `consolidated/<file>` with `merge-report.json`. A round
folder of the layout before (`round.yaml`, `base.<ext>`, copies at the top,
`merged/`) is converted in place on first use. They work on TomSpecs documents
and on plain annotated Markdown through the runtime's `mergeReviews`; a plain
Markdown copy is matched by heading path.

| Tool | Purpose | Agent SDK | Anthropic API | Local LLM | VS Code LM |
| --- | --- | :---: | :---: | :---: | :---: |
| `tomAi_specReviewRoundCreate` | A review of one or more documents (`file`, `files`) in `<storage>/reviews/<name>/`, or with `review` an existing review's next round: `review.yaml` and `round-<n>/outbound/base/`. The team is `members`, else the document's own review team, else the solution blueprint's team for its document type, else its default team (approval). | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specReviewRoundStatus` | The state read from the folder, per member: `prepared`, `sent` (review.yaml's mark), `returned` (in `returned/<member>/`; `changed`), `valid` (reads, structure fits the base — else its `problem`), annotation `counts` per document; guests; `consolidated` (merged, every conflict decided). Read-only but for a conversion. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specMergeReviews` | Merge the returned copies into `consolidated/` with `merge-report.json`: attributed marks and votes, individual answers, conflicts, unanimous decisions applied, guest questions, a draft revision entry (approval). | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specDecideConflicts` | Write conflict decisions after `**Decision:**`: a letter `(a)`, `(base)` or rewritten text; `""` reopens (approval). TomSpecs documents and plain Markdown. | ✅ | ✅ | ⚪ | ✅ |

`tomAi_specAnnotations` lists the conflicts (`conflicts`: base, alternatives
with their members, decision), each question's individual answers (`answers`)
and each mark's `authors` and `votes`; its counts include `conflicts`,
`openConflicts` and `unresolvedQuestions`. It reads a merged plain Markdown file
too, through the same runtime (the whole text as one value, as the merge reads
it): no `path`, no `marksRevision`, each entry's `line` the file line (1-based). `tomAi_specExtractAnswers` adds each
document's `individualAnswers` and an *Individual answers* section to
`answers.md`. `tomAi_specRemoveAllAnnotations` applies the conflict decisions
and is refused (`conflictUndecided`) while one is undecided.

Every edit answers `{ok, written, revision, …, validation}`. `validation` compares
the runtime's `validateDocument` before and after the edit across the whole
document: `introduced`, `resolved`, the errors `underPath`, and the `total`. It is
document-wide because a stated count (`countOf`) usually sits outside the list
that changed. For YAML, the answer also lists `staleReviewPaths`, review entries
left without a node.

A document with no values is written with its root key
(`document:\n  SBP D00SolutionBlueprint: {}`), so the file still says which
document it is.

Every document answer carries the document's `format`, `stamp`, `editability`,
`readOnlyReason` and `revision`. A Markdown file whose import does not reproduce
it loads read-only and says so, because a save would rewrite it: a hand-formatted
file, or one hitting an import defect. The revision is what a later edit passes
as `expectedRevision`.

One limit remains: the Markdown import keeps a list item's section id only when it
differs from the id its pattern would generate . The Markdown
does not show the difference. Converting such a file to YAML, or moving items in
it, can therefore change those items' ids.

The TomSpecs editor ships the same capabilities on its own MCP servers under
other names. The extension keeps its `tomAi_spec*` convention; each tool
description names its counterpart:

| Extension | TomSpecs editor |
| --- | --- |
| `tomAi_specListDocuments` | `model_list_documents` |
| `tomAi_specOutline` | `doc_outline` |
| `tomAi_specGetSection` | `doc_get_content`, `doc_get_form_field`, `doc_section_meta` |
| `tomAi_specReflect` | `doc_reflect`, `model_get_section`, `model_children` |
| `tomAi_specSearch` | `doc_search` |
| `tomAi_specSearchIterate` | `doc_search_iterate` |
| `tomAi_specSetContent` | `doc_set_content` |
| `tomAi_specSetFormField` | `doc_set_form_field` |
| `tomAi_specAddNode` | `doc_add_node`, `doc_add_list_item` |
| `tomAi_specValidate` | `tomspecs :spec-validate` (tom_specs_clitool), same tiers and report |
| `tomAi_specRemoveListItem` | `doc_remove_list_item` |

**Search specifics.** The `text` dimension searches stored values (content,
scalar list items, every form field) and the node's headline, which is the
stored headline or, when the document sets none, the model's doc comment, so
model prose can match too. `sectionIdExact` / `sectionIdPrefix` match a node's
section id: the model's `@SectionId`, and for a list item its own id — the
stored one, else the list's `@SectionIdPattern` with the 1-based position, the
id its heading and `tomAi_specOutline` show. `FRE-REQU-ORDER-CAPTURE` finds that
item; the list's id `FRE-REQU-LST` finds only the list. With `regex: true` the
pattern is the runtime's portable subset (`.` `*` `+` `?` `[...]` `^` `$`,
`\` + punctuation). `(`, `)`, `|`, `{`, `}` are literals; `\d`, `\w` and any
other `\` + letter are rejected with `code: "patternError"`. A cursor is the
only state in the spec tools: at most 32 stay open, each closes after 10 minutes
without use, and one that has returned every match closes at once. Each cursor
remembers the file revision its matches come from, and iterating after the file
changed runs the query again (`rerun: true`) and starts over.

### 4.23a TomSpecs process checks (`tomspecs :spec-<check>`)

The checks a TomSpecs project runs at a gate beyond the three validation tiers,
one tool per check of tom_specs_clitool's process checks (its
`doc/process_checks.md`), each run as a command of the one clitool binary,
`tomspecs :spec-<check>` (`:spec-import-answers`, `:spec-required-fields`,
`:spec-question-register`, `:spec-feature-register`, `:spec-blueprint-coverage`,
`:spec-idea-coverage`, `:spec-authorization`, `:spec-coverage`,
`:spec-fill-frem`, `:spec-status`;
`src/services/tomspecsCalls.ts`). The
binary is compiled from `tom_ai/ai_build/tom_specs_clitool/bin/tomspecs.dart`
into `<extension>/bin/<platform>/` by `npm run codespecs:build` (the install
scripts run it; a Dart SDK is needed at build time only). A check reads the project's data from `<spec root>/checks/`: the
spec root is the nearest folder above the document holding `checks/`, else the
document folder's parent; `specRoot` names it.

Every answer is `{ok, check, outcome, exitCode, findingCount, findings: [{kind,
text}], summary}`: one finding per line the check reports, `kind` the line's
tag; `summary` the check's counts. `outcome` is `clean` (exit 0) or `findings`
(exit 1), both `ok: true`; `usageError` (exit 2: wrong arguments, or the
project lacks the data a check requires — the error names the file) and
`refused` (exit 2 with `REFUSED` lines: an import refused) are `ok: false`, as
is `binaryMissing` (no `tomspecs` for this platform and none configured as
`bridge.executables.tomspecs`; with `expected`, `help` and `page`, like
`tomAi_specCodeSpecsValidate`).

| Tool | Description | Agent SDK | Direct | VS Code LM | Local LLM |
| --- | --- | --- | --- | --- | --- |
| `tomAi_specImportAnswers` | The answers typed into a document's rendition (`*.tomspecs.md`), into its YAML in place and verified, the rendition regenerated (`import-answers`). A rendition that differs in more than answers is `refused` unless `allowOtherEdits`; `section` (a document path or a heading's anchor) imports that section's edits instead — form fields typed per the model, list items added, removed or reordered, headlines — and refuses an edit anywhere else (`summary.sectionEdits`). The check runs on copies; the changed files are written through the store — refused when dirty in an editor or changed since read (`expectedRevision` for the YAML), `dryRun` answers the diffs. `summary.imported` lists each answer (question id, id path, first line), `files` what changed and was written. Approval. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specRequiredFields` | Every form holds the fields the model marks required; int, bool and enum fields hold values of their type; the Blueprint's ISO/IEC 25010 cross-map (`I25CV`) has one entry per characteristic. Findings `MISSING` / `TYPE` / `ISO25010`; `summary` {forms, missing, badTypes, iso25010}. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specQuestionRegister` | A question index file against the document's question blocks (`checks/question_register.yaml`: prefixes, count columns, statuses; defaults without it). Findings `REGISTER`; `summary` {indexRows, blocks, waiting, waitingStarred, findings, answeredNotApplied}. `write: true` rewrites the index's counts, the sentence below them and the id range, through the store (`expectedRevision`, `dryRun`). Approval. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specFeatureRegister` | Every functional requirement linked by exactly one feature; every linked id and prototype feature resolving; the stated total matching. Findings `FEATURES`; `summary` {features, functionalRequirements, prototypeFeatures, findings}. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specBlueprintCoverage` | The Blueprint's upper-level lists against its lower levels: every requirement (FRE, TERQ, SECRQ, ORRQ) named by exactly one in-scope item; every handler a custom authorization requirement names declared in the access handler registry, and every declared one named; every operation naming a screen among its caller screens (`SVOCT.callerScreens`) named by an action of that screen (`SCRAC.operations`), and the other way round. Findings `COVERAGE` (`<rule> [<id>] — <message>`); `summary` {requirements, inScopeItems, handlers, operations, screenActions, findings}. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specProjectIdeaCoverage` | Every Project Idea id cited by a requirement's source, carried by a covered id, or excluded by a record (`checks/project_idea_coverage.yaml`, or `exclusions`). Findings: `uncovered` ids, `UNKNOWN` exclusions; `summary.entries` the ids not plainly covered (`all`: every id), `summary.classes` the count per class. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specAuthorizationCheck` | Operations, the role matrix, screens and use cases agree (`checks/authorization_cross_check.yaml`, required), over a document set: `file`, `files` (a Phase 3 set such as IFM, XDS, ISC, SAS) or `specRoot` alone (every `*.tomspecs.yaml` of its `documents/`), each list read from the document that holds it. One finding per item, `kind` the check (A … J, J screen access); `summary.sources` the document each list came from (the `LISTS` line), `summary.checks` the count per check, `summary.warnings` the warning checks (G, I), `summary.notes` the consistent other-actor steps and the steps waiting for an open question. An input holding none of the lists is refused with `code: nothingToCheck`, never a clean result. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specCoverage` | How much of the model the document fills, per configured row, against a full-model sample, and the class of every empty section (`checks/coverage_rows.yaml`, `checks/coverage_reasons.yaml`, required). `summary.table` the report's lines; `tsv: true` adds the TSV. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specStatus` | A spec root's status matrix (`status`, run with `--dry-run`: writes nothing): every document of the spec root in the document quality sequence — `status` DRAFT, REVIEW, VERIFY or ACCEPTED with the stage marks — and the counts behind it (open questions, comments, marks, schema / instance / set findings), its last review round and its gate, per phase with the phase's sentence; `summary` one line per phase. `noSpecRoot` for a folder without `documents/*.tomspecs.yaml` and the process's folders. The Process status editor writes the same matrix to `<spec-root>/quality/status.md`. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specFillFrem` | Every functional requirement's `FREM` (version, last modified, modified by) from the document's git history (`fill-frem`): the document revision of the commit that last changed the requirement. It reads the git history, so it runs on the document where it is, not on a copy: the store's checks are made first — refused when the document or its rendition is dirty in an editor, or the document changed since read (`expectedRevision`) — and the command writes the document (staged, read back) and the rendition (`rendition`, default the `*.tomspecs.md` beside it) in the same run; `dryRun` writes nothing. `summary.fills` lists each requirement (`changes`: false when already right) with the revision entry and commit; findings `REVISION` (a commit without its own revision entry), `NOREVISION`, `DUPLICATE` — the fills are written all the same. The document must be committed; a long history takes minutes (30-minute limit). `files` lists what was written. Approval. | ✅ | ✅ | ⚪ | ✅ |

`:spec-render` and `:spec-accept-marks` have no tools: `tomAi_specValidate`
runs the same tiers, and `tomAi_specDecideMarks` with `all: "accept"` accepts
every mark (on a 16 MB YAML too). On Tom UAM's Blueprint the tools give the
results `dart pub global run tom_specs_clitool:tomspecs` gives (the tool
test SK-6 compares them with the bundled binary's own run).

### 4.23b TomSpecs document set (`spec_checks`)

A project's specification documents read side by side: the Blueprint and the
Phase 3 documents it is detailed in (`@DetailedIn`, `@SyncedWith`), the document
set of the runtimes (`SpecDocumentSet`, `tom_specs_model_rules.md` §9.7): the
validation and the four operations on it. The tools run the bundled `tomspecs`
document-set commands (`:spec-sync-report`, `:spec-backfill`, `:spec-prefill`,
`:spec-derive-fields`, `:spec-rename-id`; `spec_sync_cli.dart` in
tom_specs_clitool) with `--json` and read the one JSON object they print
(`readSpecJsonRun`, `src/services/spec-checks.ts`).

**The set.** Every tool takes exactly one of `files` (the documents,
`*.tomspecs.yaml` or SOM Markdown; files of one root are fragments, assembled) and
`specRoot` (the spec root of the tom_specs process, e.g. `tom_uam/tom_specs`:
every `*.tomspecs.yaml` / `*.docspecs.yaml` directly in
`phase2_solution_blueprint/` and `phase3_detailed_specifications/`, **never in
their step folders**, which hold copies of the same documents). A document is
named by its file name, so two files of one name in a set are refused. `pairs`
takes the section ids of the `@DetailedIn` classes (`FR`, …).

**How they run.** The documents are staged (`src/tools/spec-staging.ts`, the
helper the process checks share): read through the document store (an
editor's buffer when open), copied into a scratch folder of `ztmp/` that is
removed whatever happens, and the command runs on the copies; paths in its
output are named as the files they stand for. Each document's `revision` is
the one its copy was made from.

**How a write runs: in stages, never showing an intermediate state**
(part-tools section 4 of the section_automation idea). The command writes the
copies (its own stage in a scratch folder, `--stage-folder`). The tool then
checks what changed: each changed document's new stage — its YAML and its
rendition `<stem>.tomspecs.md`, each through a temporary file and a rename — is
written complete in the write's scratch folder in `ztmp/`, and only then are the
document of record and its rendition written, through the store; the scratch
folder goes when the write ends. **No step folder gets a copy**: a step folder of
the tom_specs process holds no copy of the documents, only the revision they
stood at (the tom_specs process's step folders). A caller that wants a copy names
`stageFolder`: the stage is kept there, its rendition relinked to the documents
of record, and the answer names it (`stageFolders`). Before
anything runs, a document whose revision differs from `expectedRevision` /
`expectedRevisions` is refused (`revisionConflict`), a document stamped with a
newer model than the extension's (`modelTooNew`); a written document dirty in an
editor is refused (`dirtyInEditor`), and for `tomAi_specBackfill` a read one too;
a Markdown document or one assembled from fragments is read, never written
(`readOnly`). `dryRun` answers the changes and the `diff`, cut at 2,000 lines
(`diffTruncated`, `diffLinesLeftOut`), and writes nothing. The lists (`changes`,
`left`, `findings`, `unresolved`) hold at most `limit` (200) entries, with their
counts (`changesCount`, …) always complete. Every operation is idempotent: a
second run writes nothing (`written: false`, `changeCount: 0`).

**A rendition holding review annotations is kept.** A reviewer answers questions
and writes comments in a document's rendition; they reach the YAML only through
`tomAi_specImportAnswers`. So the rendition of record lies beside each copy, and
tomspecs refuses to write over one that holds review annotations the YAML lacks
— an answer to a question (the team's or a member's), a comment block, an inline
comment (a reply in a thread): `renditionHoldsReview`, with `file` (the
rendition), `record` (the YAML), `losses` (`[{kind, id, section, text}]`, `kind`
one of `answer`, `individualAnswer`, `comment`, `reply`) and the `remedy`.
Nothing is written. Import them first, or pass `force: true` (tomspecs'
`--force`) to discard them on purpose. `tomAi_specNormalize`, a batch pass,
leaves such a document as it is, names it in `refusedDocuments` (its entry
`refused: {code, file, losses, remedy}`) and writes the others. The same holds
for `tomAi_specConvert` (YAML → Markdown with `overwrite`) and the MD Browser's
readable import (`tom_specs_clitool/doc/process_checks.md`, *A rendition holding
review annotations*).

**Refusals** `{ok: false, code, error}`: `binaryMissing` (no `tomspecs` for this
platform, with `expected`, `help` and `page`), `binaryOutdated` (the bundled
binary does not know the command: rebuild the extension's binaries with
`./compile_and_install.sh` and reload the window), `setRefused` (the set cannot
be built: no Blueprint, two documents of one root, a document with no root or
two, the CodeSpecs projection — `refusal`, `documents` as files, `className`),
`usageError` (an unknown pair, neither or both of `files` / `specRoot`, a spec
root without documents), `timedOut` (past `SPEC_CHECKS_TIMEOUT_MS`, 5 minutes),
`failed` (the command ended otherwise, e.g. a crash: its stderr in `error`). The
writes add `setHasMarks` (backfill on a set holding marks or comment / question
blocks: `placeCount`, `placeCountsByDocument`, `places`), `readOnly`,
`dirtyInEditor`, `revisionConflict`, `modelTooNew`, `exists`
(prefill: a new target appeared meanwhile; renameId: `to` exists), `rootMismatch`
(prefill: the target holds another root) and `verification` (the command's YAML
did not decode back to the document: nothing is written).

| Tool | Description | Agent SDK | Direct | VS Code LM | Local LLM |
| --- | --- | --- | --- | --- | --- |
| `tomAi_specBackfill` | The Phase 3 documents' values into the Blueprint as plain values (`:spec-backfill`): no marks, no author; writes the Blueprint only, staged. `path` narrows it to a Blueprint path. A set holding marks is refused (`setHasMarks`). `changes` (value, element added / removed, derived, revision), `left` (the findings it does not resolve, with their reason), `leftCountsByCode`, `validation`, `rendition`; `dryRun` the diff. Approval. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specDeriveFields` | The derived places of one document (`:spec-derive-fields`): inverses, extracted links, derived values, summaries, counts; as review marks signed `agent_<role>` (default; `author`, `at`) or plain (`marked: false`). `dryRun` with `changeCount: 0` is the check "nothing left to derive". Approval. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specImpactWalk` | The impact walk of a change (tom_specs change mode, Phase 0 › impact), in-process on tom_som_typescript_runtime (`specImpactWalk`; the command line's `:spec-impact-walk`): every section of every document root of the model, filled or not, the roots the project never created included (`present: false`), with path, section-id chain, kind, class, values, items and CodeSpecs routing; and the project's level (documents, extracts, gate record, IR, gates, tests, code, the phases reached). `files` or `specRoot` (its `documents/`, in the older layout its phase folders); `roots`, `filled`, `routing`, `path` narrow the rows, `limit` (200) / `offset` page them; `out` writes the whole Markdown table of the selected roots and § Level. Read-only. A `release` (`<product>@<version>`, § 4.23c) walks the release's own `documents/`. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specNormalize` | Every value of the documents in its canonical Markdown form (`:spec-normalize`, SOM §11.3; the one-time pass): per case what changed, and the worklist of what the normalizer leaves (`worklist` writes it as Markdown). No change marks, also in a release in work; refused when a document is dirty in an editor; `dryRun` writes nothing. Approval. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specPrefill` | A Phase 3 document started from the Blueprint (`:spec-prefill`): every pair it holds nothing of filled once, then its derived places; `root`, `target` (default under `specRoot`: `<project>.<abbreviation>.tomspecs.yaml`). Filled, never overwritten (`rootMismatch`, `exists`); `findings` are the agent's work list. Approval. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specRenameId` | A section id renamed in every document of the set at once (`:spec-rename-id`): the item's id and every link naming it; refused when `to` exists. Every changed document staged and written. Approval. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specLint` | A document's Markdown values against the shared lint rules (`:spec-lint`): each value in its canonical form linted by markdownlint-cli2 with the nearest `.markdownlint-cli2.yaml` (MD024, MD041 left out). Read-only. `files` or a `release`; per document the value count, the findings (path, field, line, column, rule, description) and the placeholders left in values (path, field, line, marker; warnings, `clean` is about the findings), `limit` (200) per document; `strict` (a placeholder fails the run, `passed`), `specRoot` (its `checks/placeholders.yaml`); a document dirty in an editor is linted as its editor holds it (`readFromEditor`); `markdownlintMissing` when npx is missing. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specTextReferences` | The identifiers the texts of a document set name, against its registries (`:spec-text-references`): code spans (section ids, `Entity.attribute`, `EnumName.value`, and the kinds of the project's patterns in `<specRoot>/checks/text_references.yaml`), use-case extensions and REST shapes in operations and interfaces that are not REST. Read-only; warnings only (the command always exits 0). `files` or a `release`, `specRoot`; the report's `values`, `identifiers`, `counts` per warning and `warnings` (code, document, path, field, id, message), `limit` (200); a document dirty in an editor is read as its editor holds it (`readFromEditor`). | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specSyncReport` | The document-set validation (`:spec-sync-report`): pair by pair, the Blueprint against the Phase 3 documents, and each document's own findings (`validateDocument`, `validateLinks`; a bare section id of another document's registry, or a link into the set, written in a text and resolving in no document of the set: `crossProseReferenceDangling`). Read-only. A `specRoot` that is a release folder brings its release document (`*.prm.tomspecs.yaml`) into the set, so the release's findings (`prmDelivery`, …) appear. `documents` with name, file, root, revision, model version and `dirty` (open with unsaved changes: reported, not refused); `countsByCode` / `countsByResolution` / `findingCount` cover the whole set; `codes`, `resolutions`, `includeInfo` filter the listed findings, `limit` (200) / `offset` page them; `output` writes the full report JSON (a gate's evidence). One document in `files`: its link check, every pair not started. | ✅ | ✅ | ⚪ | ✅ |

### 4.23c TomSpecs releases (`tomspecs :spec-release-create` …)

A product's specification lives in **release folders**: `<product folder>/releases/<version>/`, each with its release document `<product>.prm.tomspecs.yaml` (the `PRM`), its own copy of the documents in `documents/`, its step folders, `impact/` and `change_report/`. The release tools each run one bundled `tomspecs` release command (`spec_release_cli.dart` in tom_specs_clitool) with `--json`, in the product folder (so the commands that read git find its repository), and answer its JSON as `result`, every path in it a workspace path an agent can open (`tomAi_openInMdBrowser`).

**Releases by name, never by path.** Every tool takes a release as `<product>@<version>` (e.g. `tom_uam@1.2.0`): the product by its id in the window quest's record (`products:` of `quest.yaml`), its folder from there, the release folder `<product folder>/releases/<version>/`, the `PRM` that folder's `<product>.prm.tomspecs.yaml` (else its one `*.prm.tomspecs.yaml`). A version alone names the quest's only product. An agent never passes a release folder. Refused before anything runs: `malformedRelease`, `noQuest` (the window has no quest), `unknownProduct` (with `products`), `productAmbiguous` (a version alone in a quest with several products, with `products`), `noProduct`, `productWithoutFolder`, `unknownRelease` (with `releases`, the releases there are), `prmMissing`, `prmInvalid`.

**What the folder record forbids** is refused before the command runs: a writing tool on a released or withdrawn release (`releaseClosed`: the folder is the record); `tomAi_specRoundEnd` in an initial development (`initialDevelopment`: there are no change marks); `tomAi_releaseReport` before the base is released (`baseNotReleased`); a document the command writes or reads dirty in an editor (`dirtyInEditor`). The commands write through their own stage (a folder appears complete or not at all) and check revisions themselves; `dryRun` passes `--dry-run`, which answers what would be written.

**The command's own answers:** its refusal `{ok: false, code, refusal, error}` (the command's code, e.g. `baseNotReleased`, `outNotEmpty`, `walkMismatch`); `binaryMissing` (no `tomspecs` for this platform, with `expected`, `help` and `page`); `binaryOutdated` (rebuild the extension's binaries with `./compile_and_install.sh`, reload the window); `usageError`; `timedOut` (past 5 minutes); `failed`. Findings (exit 1: the diff's sides differ, the impact set's `missingVerdict`) answer `ok: true` with `outcome: "findings"`.

| Tool | Description | Agent SDK | Direct | VS Code LM | Local LLM |
| --- | --- | --- | --- | --- | --- |
| `tomAi_createReleaseFolder` | A release folder created from its base release's folder (`:spec-release-create --to --from --releases --product --version --kind --line`): `product` (default the quest's only one), `version`, `kind` (initial, emergency, patch, minor, major), `line`, `base` (a released version; absent for the initial development). `releaseExists` before it runs. Approval. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specRoundEnd` | The end of a review round (`:spec-round-end --release --from-commit --out --prm`): the round change report into the step folder (`stepFolder`, default the release's current one), then the release change marks removed (`reportOnly`: the report only); the documents' revisions as `--expected-revision`. `releaseClosed`, `initialDevelopment`, `noStepFolder`, `dirtyInEditor`, `revisionConflict`. Approval. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specDiff` | Two versions of a release's documents compared (`:spec-diff`), read-only: each side `{release, round?, ref?}` — the working tree, the end commit of a round report, a git ref; `path`, `marks`. Answers `equal`. `unknownRound`. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_releaseImpact` | The release's impact set: `impact/impact_set.yaml` read; with `write`, `:spec-impact-set` writes it from `impact/walk.json` (written by `:spec-impact-walk` when missing, or with `rewalk`) and `impact/verdicts.yaml`, with `impact/evaluation.md`, the extracts, back-links and test map when they exist. `releaseClosed`, `verdictsMissing`. Approval. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_releaseReport` | The release's change report into its `change_report/` (`:spec-release-report --release --base --base-ref --out --prm`): the base release's folder and tag, `--from-empty` for the initial development; the extracts and `irspecs/` when they exist (`ir`), `code` / `tests` folders, `overwrite`. `releaseClosed`, `baseNotReleased`. Approval. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_takeIn` | Another line's released release (`from`) taken into a release in work (`release`) up to the end of its Phase 3 (`:spec-take-in --release --from --base [--impact] --phase --releases --report`): the common base from both base chains, the impact set when there is one, the phase from the release todo; the overlap report `impact/take_in_<version>.md`, the conflicts `X-<n>` decided with `tomAi_specDecideConflicts`. `pastPhase3` (replay instead), `releaseClosed`, `notReleased`, `productMismatch`, `noCommonBase`; outside a release's lane it asks (`declined`). Details below (§ 10). | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_replay` | Another line's released release (`items`) replayed (`:spec-replay`): with `owe` into a release in work (`onto`), the owed replay recorded in its `PRM`; otherwise onto a released release, the next free patch version on its line created with the replayed items `proposed`, each a todo in its change-set group named in the `PRM` and by `change_item`. `notReleased`, `notInWork`, `productMismatch`; outside a release's lane it asks (`declined`). Details below (§ 10). | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_addDependencyChange` | One dependency change written into a release's `PRM` (`DEPCH`) with the next `DEP-<n>`, then filed at once: `provider` (`PRV-PROV-<n>` or its name), `form` (default from the provider's kind), `interface` (a document path of ours), `neededBy` {changeItems, features, stages, deferred, byContract, byImplementation}, `todo` {title, description, priority, due}; in a release in work release change marks attributed to `changeItems`. `neededBy.release`: a later release of the product that needs the entry. `existing`: todos that already do the work, recorded for the entry (their `source` set, `--applied`) instead of filed. Details below (§ 10). | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_fileDependencyChanges` | A release's dependency changes filed (`:spec-dep-update --plan-out`, then `--applied`): only the plan's `create` and `place`, for `entries` (default every unfiled one); todos in the owning product's quest, a candidate placed in the provider's candidates group, a change group in the partner's quest through its quest master; each entry all or nothing. Details below (§ 10). | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_syncDependencies` | A release's whole dependency update (`:spec-dep-update`: file, back-sync, check, planning state into the `PRM`) with its plan applied (`create`, `place`, `update`, `messages`); answers the findings, the proposals for a person and the derived feature / stage readiness; `askProposals` puts each proposal to the user and applies the answer, or writes it as a question. Details below (§ 10). | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_checkSyncPoints` | The release's shared sections checked against each partner (`:spec-sync-check --partner <its release folder from the PRM's points> --agreed <release>/sync/<partner>/ --result results/sync-check.<partner>.json`): one verdict per section; a partner not on this machine `partnerUnavailable`. `fileCandidates`, `agree`, `decide` (with `point`) write; outside a process step they ask. Details below (§ 10). | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_consolidate` | A major of a product consolidated (`:spec-consolidate --releases … --major --out <product folder>/consolidation/major-<n>.md`): delivered, not delivered, open dependency changes, findings; `major` default the newest released release's, `open` shows the report. Details below (§ 10). | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_majorBaseline` | A new major's history reset (`:spec-major-baseline --previous <newest released release of the previous major> [--consolidation]`, staged); `clarifications` writes the worklist into the step folder and opens it, `checkClarifications` checks the merge. Outside a process step it asks. Details below (§ 10). | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specTrace` | A change item traced to its sections, codeSpecs, tests, implementation and verification, or a section back to its items (`:spec-trace` with the release's extracts, back-links, tests map, evidence and phase). Read-only. Details below (§ 10). | ✅ | ✅ | ✅ | ✅ |
| `tomAi_releaseNotes` | A release's notes (`:spec-release-notes`, the base from the PRM) written to `ztmp/<quest>_<yymmdd>_<release todo>_release-notes/` and opened in the MD Browser. Details below (§ 10). | ✅ | ✅ | ✅ | ✅ |
| `tomAi_releaseView` | What the documents say for a release (`:spec-release-view`, `later` marked or omitted) written to `ztmp/<quest>_<yymmdd>_<release todo>_release-view/` and opened in the MD Browser. Details below (§ 10). | ✅ | ✅ | ✅ | ✅ |
| `tomAi_defectCheck` | A release's defect check: `derivation` (`:spec-derivation-check`), `suite` (`:spec-suite-check` over the product's projects) or `regression` (`:spec-regression`: today's runs against the base release's frozen baseline; `final`, `freeze`); the last result in `results/<check>.json`. Details below (§ 10). | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_defectRedGreen` | A category F item's red-green evidence (`:spec-red-green --repo <the product's code repository> --base-ref <the base release's tag>`), `repeat` runs per side. Outside a process step it asks. Details below (§ 10). | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_migrateSpecRoot` | A product's spec root moved into `releases/1.0.0/` (`:spec-root-migrate --version 1.0.0 --refs <quest folder> --refs <product repository> --providers`) and the quest's tom_specs process todo made the release todo of `<product>@1.0.0`, its lane renamed, the release lease claimed, one commit per repository; a dry run's estimate first, a two-hour limit with a cancellable progress notification, everything undone when it stops. Details below (§ 10). | ✅ | ✅ | ⚪ | ✅ |

**The release-wide tools** (`tomAi_checkSyncPoints` … `tomAi_migrateSpecRoot`, tools/release-wide-tools.ts) follow the same convention and take a product as its id or `<product>@<quest>`. A product folder whose repository is not cloned on this machine is refused (`repositoryNotCloned`), and so is a missing binary (`binaryMissing`). Each check writes its last result into the release folder, `results/<check>.json` (`--result`), which the release views read; the writing commands stage their writes (`--stage-folder`, a scratch folder). A tool that needs the release's process reads its release todo (`group_kind: release`) and its `tom_specs` entry, never a run state file. A writing call made by the process step that owns it writes; outside a process step it is an ask you confirm (`declined`).

`tomAi_specImpactWalk` (§ 4.23b) takes a `release` too: the release's own `documents/` are walked and its folder gives the level, as `:spec-impact-walk --documents` does.

### 4.23d Writing in a release in work (release change marks)

A document in a release folder's `documents/` (`<product folder>/releases/<version>/documents/`, § 4.23c) belongs to that release; its release document (`*.prm.tomspecs.yaml` beside `documents/`) says whether its writes are marked (the runtime's `specChangeMode`). In a **release in work** — status `inWork`, not the initial development, with a change set holding an item — every specification write tool writes **release change marks**, never plain text: each change is an inline change mark followed by the attribution token and the change-item token (`{++ new ++}{@alice 2026-12-10T10:00+01:00}{#CHI-ITEM-3}`, SOM §11.9.3), and the changed section's heading change ids (`changes:`, SOM §11.2) gain the items. They go through the runtime's write path (`SpecChangeWriter`): a value is marked against its round original; a new node gets the items in its own heading and its values plain; a removed item puts them on its list's heading; a moved or renamed item, a `codeSpec` or `units` change, put them on the item's or the section's heading; a cleared section's values are marked deleted.

| Tools | In a release in work |
| --- | --- |
| `tomAi_specSetContent`, `tomAi_specSetFormField`, `tomAi_specSetHeadline`, `tomAi_specSetCodeSpec`, `tomAi_specSetUnits`, `tomAi_specAddNode`, `tomAi_specSetItemSectionId`, `tomAi_specMoveListItem`, `tomAi_specRemoveListItem`, `tomAi_specClearSection`, `tomAi_specApplyEdits` | Written through `SpecChangeWriter` (`src/tools/spec-release-marks.ts`, the edit cycle `runEdit`); a batch's one `changeItems` marks every edit |
| `tomAi_specBackfill`, `tomAi_specPrefill`, `tomAi_specDeriveFields`, `tomAi_specRenameId` | The bundled tomspecs runs with `--prm <release document> --change-items <items>` |
| `tomAi_specNormalize` | No change marks: a normalization changes the Markdown form of a value, not what it says, so it is no edit |
| `tomAi_specImportAnswers` | With `allowOtherEdits` or `section` (an import that edits the text): `--prm` and `--change-items`; answers alone are annotations |
| `tomAi_specDecideMarks`, `tomAi_specRemoveAllAnnotations`, a batch's `decideMarks` / `removeAllAnnotations` | An accepted reviewer's proposal becomes a release change mark: the proposal is rejected, then the value as it reads with it accepted (every other proposal rejected, the release's own marks accepted) is written through `SpecChangeWriter`, which keeps the other proposals and updates the section's heading change ids (the runtime's `SpecReviewAnnotations` with the release's `SpecChangeWriter`, SOM §11.9.3; `services/review-marks.ts` `decideMarksInRelease` calls it). A rejection, a comment removed or a highlight's comment taken are written as they are and need no change item. Removing every annotation keeps the release change marks (the round end removes them, after its report): the proposals accepted as release change marks, the comment and question blocks removed; a document with conflict blocks is refused there (`conflictInRelease`) |
| The MD Browser (a file of `releases/<version>/documents/`) | A block edit that changes the text is written as release change marks, the block's annotations as edited (an answer written with it kept), the proposals it does not touch kept; an edit of annotations only (an answer, an option pick, a proposed answer, a comment, a proposal from track changes) is written as it is — decided on the quote block the edited lines fall in, as the file holds it, since an answer is posted as its own lines only (`releaseLineEdit`); a text edit that also adds or removes a comment or question block is refused (`mixedEdit`: one after the other). Accept, Accept all and a member's Accept turn the proposals into release change marks; Reject stays plain. The change items come from `active-change-items`; the rendition's heading change ids are not updated there (the YAML's are, by the tools) |
| The holder edit (a section copy edited with its holder, `@SameAs`) | The import of the edited holder and the refresh of the copies run with `--prm` and `--change-items` (the copies then marked too, not `--unmarked`) |

**The change items** a write serves come from the tool's `changeItems` argument (a list, or comma-separated: `["CHI-ITEM-3"]`, `"CHI-ITEM-3,CHI-ITEM-7"`), else from the run's chat variable **`active-change-items`** (comma-separated; the release run's steps set it, or `tomAi_writeChatVariable`). The answer names them: `changeMarks: {release, changeItems}`.

**Refusals**, nothing written: `noActiveChangeItem` (a text write in a release in work with neither `changeItems` nor `active-change-items`; the message names both ways); `changeMarksRequired` (`marked: false`, or a batch entry with it, in a release in work: no change may escape the round report); `releasedFolder` (a write into a released or withdrawn release: its folder is the record); `changeItemInvalid` and `reviewMarkInTheWay` (the runtime's: an item that is neither `CHI-ITEM-<n>` nor `<version>:CHI-ITEM-<n>`, or named twice; a change through a reviewer's proposal).

**What stays as it is:** `marked: true` is still a reviewer's proposal — a review mark without a change-item token, decided in a review; it and the annotation tools (comments, questions, answers, rejections, decisions on conflicts) need no change item — only accepting a proposal does. A release change mark is never decided in a review (the MD Browser shows it without buttons). Outside a release folder, in the initial development, in a planned release and in a release without a change set the tools write plain.

### 4.23e Release planning: candidates and change sets

Everything a release of a product might take waits as a **candidate** in the product's candidates group (`candidates.<quest>.todo.yaml`, `group_kind: candidates`); a release's **change set** is a change-set group in it (`group_kind: change_set`, `release`), and each taken candidate is a change item of the release's `PRM` (`CHI-ITEM-<n>`) with `change_item: <product>@<version>#CHI-ITEM-<n>` on the todo. The todo side is written by the candidates write path (`src/services/releaseCandidates.ts`), the `PRM` by `tomspecs :spec-change-set`; the planning service is `src/services/releasePlanning.ts`, which RELEASE PLANNING and INCOMING REQUESTS call for your own actions. A release is `<product>@<version>`, a product its id or `<product>@<quest>`; no tool takes a path.

**Who decides.** A refusal of a request is always yours; an agent may accept a request for consideration, or recommend refusing it. A change set is always finalised by a person: an agent's `add` never takes (in a release in work the item is written `proposed`, in a planned release `proposedFor` is recorded on the candidate), and `confirm` asks you which proposals to take. Dropping or moving an item that already has specification written for it (from `specified` on) is your decision too: the agent's call asks you, and what you do not decide is answered `needsUser`. Outside the `planning` run and a release run's planning step (the tom_specs step `planning` of a `rel-…` lane) the writing tools ask you before they write (`declined`).

**Three kinds of release.** *In work* (its `PRM` not `planned`): the `PRM` item and the todo's `change_item` in one operation — the command as a dry run (it names the new items), the todo side, the command's write; a failing write restores the todo side. *Planned* (its `PRM` `planned`): the todo moves into the change-set group; the items are written when the release starts (`materialiseChangeSet`). *A product without a specification* (no product folder): the change-set group and `change_item` with `CHI-ITEM-<n>` counted from the release's todos; the kind is the one the change-set group records (`source: release-plan:<kind>/<line>`).

**The categories a kind takes** (the runtime's `K_RELEASE_CATEGORY_TABLE`): emergency D and F (urgent: confirmed in the planning review), patch A (fix-sized: confirmed), D, F; minor A, B, C (not blocked), D, F; major all six; the initial development none.

| Tool | Description | Agent SDK | Direct | VS Code LM | Local LLM |
| --- | --- | --- | --- | --- | --- |
| `tomAi_proposeChangeItem` | Add a candidate (`product`): `todo` — an own todo of the product's quest (only the membership; flow `accepted`, category B) or another quest's `<quest>/<id>` (a pointer in the candidates file; `proposed`, A; the requester's tracking flow `filed`) —, or `title` + `text` (a todo filed in the provider's candidates file with `body` / `body_type`, a pointer to it in your quest; `proposed`, A; from the product's own quest `accepted`, B). `category`, `rootCause` (F only), `reason`, `neededBy {release, byContract?, byImplementation?}`. Answers the candidate, its record, group and flow. Refused: `unknownProduct`, `alreadyCandidate`, `otherProduct`, `changeItem`, `pointerToPointer`, `rootCauseWithoutF`, `refDeleted`, `idRefused`, `missingTodo`; `declined`. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_decideCandidate` | Decide a proposed candidate (`product`, `candidate`): `decision: accept` (agents too), `refuse` (yours only: an agent's is `userOnly`; the `reason` goes to the notes), `recommendRefuse` (written to the notes and to the candidate's data, `recommendation: refuse`). The requester's tracking flow follows (`accepted`, `refused`); a refusal cancels the record. Refused: `notACandidate`, `notProposed`, `missingReason`; `declined`. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_planReleaseCandidates` | The candidates of a `product` — own todos, requests, stage and deferred groups with their features, the change sets' members — each with its member, record, holder and its kind, status, flow, category, data and `blockedBy`; with `release`, `canTake` and `why` (the kind refuses the category, blocked naming its blockers, in this or another release's change set, not accepted, finished) and `confirm` (`fixSized` for an A item of a patch, `urgent` for an item of an emergency), the flagged ones in `flagged`. Refused: `unknownRelease`, `releaseClosed`, `initialDevelopment`, `otherProduct`. Read-only. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_planChangeSet` | Plan a `release`'s change set, all or nothing: `add`, `remove`, `move`, `confirm`; every item answered with its status (`taken`, `proposed`, `removed`, `dropped`, `moved`, `declined`, `needsUser`, `proposalWithdrawn`), its `CI` id and `changeItem`, or its refusal. Details below (§ 10). | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_syncSpecTodos` | A product's candidates group kept level with its specification's open scope (`:spec-candidates-sync`): one group per stage and one for the deferred features inside the candidates group, the features as candidates (flow `accepted`, category C, `blocked_by` their dependency changes), updated, moved and cancelled as the specification changes; a taken candidate never touched. `release` the folder read (default the newest in work or released). Details below (§ 10). | ✅ | ✅ | ⚪ | ✅ |

### 4.24 Plain DocSpecs Markdown

Markdown that declares a DocSpecs schema (`<!-- docspec: <id>/<version> -->`)
but is not a SOM spec: quest documents, project specifications. Parsing,
validation and the section replace are the runtime's (`DocSpecsDocument`,
`DocSpecsSchema`, `DocSpecsValidator`). Files go through the same store as the
spec tools, so the text is read from an open editor's buffer, and a write is
refused when the file is dirty or has changed since it was read.

| Tool | Purpose | Agent SDK | Anthropic API | Local LLM | VS Code LM |
| --- | --- | :---: | :---: | :---: | :---: |
| `tomAi_docspecsValidate` | Check the document against its declared schema. A declared schema found nowhere (`unknownSchema`), a declaration below the title (`headerNotFirst`) and a missing header (`noSchemaDeclared`) are findings. Schema keys the runtime ignores are listed (`ignoredByRuntime`): their constraints are not checked. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_docspecsOutline` | The section tree with line ranges; with a schema, the required sections and those missing. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_docspecsGetSection` | One section's own body (up to its first subsection), by id. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_docspecsReplaceSection` | Replace one section's own body (approval). Every other byte is kept, and fenced blocks are respected. A body that would add a heading or leave a fence open is refused. Answers the validation it introduced or resolved; `dryRun` returns a diff. | ✅ | ✅ | ⚪ | ✅ |

The schema is looked up in this order:

1. an explicit `schema` argument (`<id>/<version>` or a schema file);
2. `.tom/docspecs-schema/<id>/<id>.<version>.docspecs-schema.yaml`, or the
   same file in a suffixed folder `<id>.<suffix>/` (`schema-test.sct/`), in the
   document's folder or the nearest folder above it, up to the workspace root;
3. the schemas generated from the SOM model, so SOM-rendered Markdown validates
   too.

`docspec: none` declares no schema.

**The current form and the legacy one.** The runtime reads the current DocSpecs
form: `<!-- docspec: <id>/<major>.<minor> -->` on the first line and an
`<!--[ID]-->` id on every heading (the DocSpecs specification, Schema
Declaration). The workspace's documents and `.tom/docspecs-schema/` schemas are
in that form. A document still in the legacy form — `# [id] Title` headings, a
`<!-- schema=name-1.0 -->` field — reads as all `malformedHeading`, and a
declaration written below the title is not read at all (`headerNotFirst`); both
answers carry a `migrationHint` naming the conversion,
`_bin/migrate_docspecs.py doc <file> --assign-ids --write`.
The `buildkit :check` rule `docs.docspecs` validates every declaring document
of the workspace with the same rules.

### 4.24a Questions in plain Markdown

Any Markdown document written in the review syntax — the quest's completions
and clarification documents, a questionnaire opened with
`tomAi_askInMdBrowser` — not only TomSpecs specs. A question block is
`> **❓ CC-125 — topic:** text` (in a block of several, the later ones
`> **CC-126 — topic:** text`), its options `> - (a) …` (the recommended one
bold, `**(b)**`, else the one saying "recommended", else the letter of a
`*Recommendation:* (c)` line), and `> **Answer:**` with the answer after it.
The tools read and write on the MD Browser's own parser,
`media/shared/mdQuestions.js`: the browser loads it as a script, the host runs
the same file in a `vm` context (`src/utils/mdQuestions.ts`), so a question
reads the same in both. Fenced code is not read, so an example of the syntax in
a code block is no question, and a conflict block of a merged team review
(`> ⚖️ **X-1 — topic:**`) is none either. In a merged team review a question's
individual answers above its team answer (`> **Answer (alice, bob):** (a)`, a
trailing change time is no member) are its `answers`; the conflicts, and the
marks with their authors, are listed by `tomAi_specAnnotations`, which reads a
plain Markdown file too. Writes take the save path of every edit: the text
of an open editor, refused when the file is dirty there or changed since
`expectedRevision`; `dryRun` returns the diff. For TomSpecs documents the
`tomAi_spec*` annotation tools read the questions with the runtime.

| Tool | Purpose | Agent SDK | Anthropic API | Local LLM | VS Code LM |
| --- | --- | :---: | :---: | :---: | :---: |
| `tomAi_mdQuestions` | Every question block of a Markdown file: `id`, `topic`, `text`, `line`, `options`, `recommended`, `answer`, `open`, `answerLine` (null without an Answer line), `proposed` (a proposed answer under it) and `answers` (the members' individual answers in a merged team review: `members`, `answer`, `letter`, `line`; absent without them). `id` / `openOnly` narrow it; `revision` for the writers. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_mdSetAnswer` | Write a question's answer after its `**Answer:**` (approval): `option` writes the letter first (`(b) because …`), `answer` the text; `""` clears it. A duplicate id needs `line`. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_mdProposeAnswer` | Write a proposal under the question, after its answer and a bare `>` line, as `> **Proposed answer** (<source>, <date>): …` (approval); the answer stays open for the user to accept, edit or discard it. A proposal already there is replaced. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_mdInsertQuestion` | Insert a question block — the agent's proposal question in a plain Markdown review — after the paragraph holding `afterTextContains`, after line `afterLine`, or at the end: header with its change time, options (the recommended one bold), `*Recommendation:*`, `*Assumption:*`, an empty `> **Answer:**` (approval). An id the file has, or an anchor missing or there twice, is refused. For TomSpecs documents `tomAi_specInsertQuestion`. | ✅ | ✅ | ⚪ | ✅ |

### 4.25 CodeSpecs (Phase 4: a filled spec becomes code-generation inputs)

These tools run the runtime's `CodeSpecsExtractor` over one TomSpecs document
and the CodeSpecs area catalogue. `npm run som:pack` copies the catalogue from
`tom_specs_model`, tom_code_specs' `vocabulary.dart` (the hook catalogue of
validate's checks 40 and 41), and the derivation contract from
`tom_core_codespecs`, into `resources/codespecs/`, together with the two
workflow guides (`codespecs_prompt.md` from `tom_specs_model`,
`codespecs_mapping.md` from `tom_core_codespecs`); all of them ship in the VSIX. The checks over generated code
run `tomspecs :codespecs-validate` (tom_specs_clitool's binary, compiled with
`dart compile exe`), which ships in `bin/<platform>/` beside `tom_bs`.

The concepts:

- An **area** (`CE-…`, 27 in all) is one kind of generated artefact.
- A **slice** (7) is a group of areas emitted into one project.
- An **authoring step** (31) is a place in the order artefacts are written.
- **Routing:** every class node is routed by its model annotations:
  - `@CodeSpecKind`: it feeds code;
  - `@FollowUpKind`: a process delivers it, and routing does not descend
    further;
  - `@NoArtifact`: it feeds nothing;
  - `@Document`: it is the root.

  A class with none of these is **unrouted**, and extraction refuses the
  document (ROUTE-TOTAL, gate A3). Only the model routes a class: a heading
  `codeSpec=` names artefacts, and an unrouted class is fixed in the model.
- **Extract:** one area's entries, each with its section id, path, class,
  field, verbatim value and the routing that placed it.

The CodeSpecs projection document (a root with `@CodeSpecsProjection`: D13,
CGP) defines what generation reaches. It is not filled and not extracted, so
these tools refuse it rather than return 27 empty extracts.

| Tool | Purpose | Agent SDK | Anthropic API | Local LLM | VS Code LM |
| --- | --- | :---: | :---: | :---: | :---: |
| `tomAi_specCodeSpecsAreas` | The catalogue: areas, slices, authoring steps; one area (projects, citable areas, steps) or one slice in detail. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specCodeSpecsRouting` | Gate A3, readable: every class node's verdict, with the unrouted ones and their fix; filter by verdict or path. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specCodeSpecsExtract` | One area's extract as Markdown with each entry's provenance, or a per-area summary. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specCodeSpecsGate` | The Stage-A gate in one report (runtime `CodeSpecsGate`): A1 schema completeness, A2 valid values, A3 routing, A4 required marker sources, A5 carriers the model still offers. Per check: passed, findings with the document path to fix (A5 findings are model-level), and the fix; plus `gateOpen`. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specCodeSpecsVerdicts` | The Stage-B gate record (`gate.verdicts.yaml` beside the extracts): each area's verdict, resolution and note, the active areas still missing, and whether record and extracts agree. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specCodeSpecsSetVerdict` | Record one area's verdict (approval), validated by the runtime's record rules (`resolution: descoped` only on insufficient). The record's leading comments are kept, and an unchanged verdict rewrites it byte-identically. An insufficient verdict comes with what is owed next. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specCodeSpecsQueryExtracts` | Entries of a written run (by this tool or the Dart CLI), filtered by area, token, path or text, each with its provenance, its generation `units` (when the run records them) and verbatim value. An extract in an unknown format is listed as unreadable, never misread. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specCodeSpecsTrace` | Spec path, token, code location or declaration to the other end, by section-id token (the unit `@CodeSpec` / `@DocSpec` back-links cite), plus the heading `codeSpec=` forward links. With back-links it adds `agreement`, the uncited and dangling tokens (the shape of `tomspecs :codespecs-validate` checks 35 and 36). Without `tomspecs` on this platform, `codeDirs` gives no back-links: no `agreement`, `warnings` and `help` instead. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specCodeSpecsValidate` | The 47 `codespecs_derivation_contract.md` §6 checks over a generated trio (shared, client, server; client and server default to the shared folder's siblings) — or, with `ir`, over the trio's IR (a folder of `*.ir.yaml` documents, `regeneratedIr` for check 31) before any code exists — through the bundled `tomspecs :codespecs-validate --json`. `outcome` keeps `clean`, `violations` (each with check number and title, defining section, file, line, token or area, message), `usageError` and `binaryMissing` (no binary for this platform; with `expected`, `help` and `page`) apart; `notRun` names each check whose corroborating input was not given. tom_code_specs' vocabulary — the hook catalogue checks 40 and 41 (protocol-feature hooks, reserved protocol paths) need — ships with the extension and is passed by default; `csVocabulary` overrides it. Coverage gaps (contract §2.11): `recordGaps` writes every token check 35 finds uncited into `coverage_gaps.yaml` beside the extracts (`recordedGaps`); tokens a `leaveAsIs` gap names are not held and come back as `leftAsIsGaps`. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specCodeSpecsMap` | Phase 4 stage 5: write each generation unit's package from the IR with the bundled `tomspecs` — per unit of the document's register (`unit`: one, default all) and per mapper the unit names for its areas, `tomspecs :ir-map --mapper <m> --ir <spec-root>/irspecs --spec <file> --unit <id> --out <out>`; a document without units maps the trio with dart-tom. Answers each run (unit, mapper, areas, command, exit code, written, error); `dryRun` answers the runs only. No mapper needs a Dart SDK: dart-tom formats in-process (`dart_style` linked into tomspecs, the SDK formatter's layout). `binaryMissing` (with `help` / `page`), `irMissing`, `unknownUnit`. A writer: approval. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specCodeSpecsStepContext` | Everything authoring step `csgen<n>` (1–31) may read (§2.9): its title, slice, placement and areas; those areas' extracts, entry by entry (with each entry's generation `units`); the §3 contract entries for the markers they emit, with text; §2's section list (or its text); the output project; the generation `units` its entries go to (§2.9 `<UNITS>`; with `file`, each unit's kind and the mapper of each of the step's areas from the document's register; none: the trio, with a `unitsNote`); the IR documents it writes (§2.9 `<IR>`, `ir.documents`: `<spec-root>/irspecs/<CE-CODE>_<canonical id>.ir.yaml` per area (`CE-DB_data_access.ir.yaml`), each with `exists`, `legacyName` when found under the older `<CE-CODE>.ir.yaml`, a `finding` when the folder holds both names; the spec root is `file`'s folder or that of a standard extract folder, else `ir.dir` is null). | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specCodeSpecsStatus` | Where a document is in Phase 4, in one call: every stage in order — `gate` (Stage A), `extraction` (are the extracts current?), `verdicts` (Stage B), `coverageGaps` (the run's `coverage_gaps.yaml`, contract §2.11: `interrupted` while a gap is open, with the record, the counts per resolution and each open gap; `failing` when it cannot be read), `todoTree` (Stage C, in `questId`, default the active quest), `authoring` (the tree's todos done, and the next), `validation` (with `shared`, or `ir` for an IR folder; given neither, the run's own `<spec-root>/irspecs/` once it holds IR, else `notChecked` naming it) — each `done`, `notStarted`, `outdated`, `incomplete`, `failing`, `blocked`, `notChecked` or `interrupted`, with a summary, its tool and details; and `next` (an open coverage gap is `next` wherever the run stands: its review settles each gap, then Phase 4 restarts from Stage A). Built from each stage tool's own dry run. Without `tomspecs` on this platform the validation stage is `notChecked` and the answer carries `warnings`, `help` and `page`; `next` is the same as without `shared`. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specCodeSpecsGuide` | The workflow guides packaged with the extension — `prompt` (codespecs_prompt.md) and `mapping` (codespecs_mapping.md) — as an overview, an outline, or one numbered section with its subsections; and the stage runbooks (`runbook`, with `file` / `questId` / `step` / `shared` filled in). The MCP server serves the same as resources and prompts. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specCodeSpecsPlanTodos` | Stage C: propose (`dryRun`) or create the todo tree from the gate record (approval). `csopen<n>` (decision-needed) per insufficient area not descoped, carrying its gate note; `csproj<n>`, one per generation unit of the document's register (with `file`: the unit's kind and the mapper of each area it holds; `units` in the answer lists them), else `csproj1`, the trio scaffolding (decision-needed without `appName`; `units.read: false` without `file`); `csgen1`–`csgen31`, one per authoring step, each naming its areas and verdicts, extracts, the IR documents it writes (`<spec-root>/irspecs/<CE-CODE>_<canonical id>.ir.yaml`, also among its references), the units its entries go to and the step-context call — the last names stage 5, `tomspecs :ir-map --unit` per unit and validation with `ir`. Refused without a verdict for every active area, or, with `file`, when Stage A fails. Idempotent per item. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_specCodeSpecsWriteExtracts` | Write every area's `.extract.yaml` / `.extract.md` to `<document folder>/generated-doc/codespecs_extracts/` (approval). Unchanged files are left alone; `dryRun` reports the file statuses. | ✅ | ✅ | ⚪ | ✅ |

**Tracing.** The back-links come from the generated trio itself (`codeDirs`),
read by the bundled `tomspecs :codespecs-validate --backlinks`, or from a JSON index that
command wrote (format `codespecs-backlinks`/1), passed as `backlinks`. Tracing is
by token, as checks 35 and 36 are. Which declaration *should* carry a token is
the authoring step's judgement, and the tools do not decide it.

**Validation.** The binary is built by `npm run codespecs:build`
(`scripts/build-validate-codespecs.cjs`, which `install_extension.sh` /
`.ps1` run when they find a Dart SDK). It needs a Dart SDK at build time only.
A VSIX carries it for the platform it was built on; on another platform, or
from a build without Dart, it is missing unless one is configured
(`bridge.executables.tomspecs`, per platform; a configured file that
exists is used before the bundled one). Without it:

- `tomAi_specCodeSpecsValidate` answers `{ok: false, outcome: "binaryMissing",
  error, expected, help, page}`; the error names the platform, the
  configuration key, the build command and the page;
- `tomAi_specCodeSpecsTrace` with `codeDirs` traces from the extracts without
  back-links: no `agreement`, and `warnings: ["tomspecs missing on
  <platform>: no back-link agreement (checks 35, 36)"]` with `help` and `page`
  (an explicit `backlinks` index still works; tracing from `codeFile` or
  `declaration` answers `binaryMissing`, as it has nothing to start from);
- `tomAi_specCodeSpecsStatus` with `shared` or `ir` reports the validation stage
  `notChecked`, with `warnings`, `help` and `page`.

`help` is `Run command tomAi.showDartBinariesHelp`, `page` the page that
command opens. The user sees `"CodeSpecs validation skipped: tomspecs is not available on <platform>."`
once per tool and window session when Trace
or Status skipped it. The runbook `codespecs-validate` says what a process step
does then: record "validation not run" and carry on; gate G4 is not passed
until validation has run on a host that has the binary. The build writes `tomspecs.build.json` beside the binary — a hash of the
tom_specs_clitool source it was built from (and of the siblings its
`pubspec_overrides.yaml` resolves by path); `npm run codespecs:check` and the
test CV-8 compare it with the source as it is now and name the rebuild when it
moved on.

**The todo tree.** The tree follows `codespecs_prompt.md` §7 and
`codespecs_mapping.md` §1.1.3. All 31 `csgen` todos are created, even for a step
whose areas are all out of the pass: that step completes with an empty L3 rung,
which records that it had nothing to author. The order lives in the numbering
and the statuses. The queue walks `csopen*`, then `csproj*`, then `csgen*`,
lowest number first, and pauses on a decision-needed todo. `dependencies`
records the order for the reader; nothing is `blocked`. Each todo carries a
run tag (`codespecs-run:<extract folder>`) and an item tag (`codespecs-open:<area>`,
`codespecs-proj`, `codespecs-step:<n>`). A rerun recognises those tags on any
todo of the quest, archived ones included, and creates only what is missing. A
new `csopen` continues the quest's `csopen` numbering. L3 todos are never
created here.

**Step context.** A step is handed the §3 entries of its own slice that name one
of its areas' markers (`@CsTable`) or codes (`CE-DB`), plus §3.0 (the
collaborator, across every slice). An area whose marker follows its host into a
later slice (CE-AZ, CE-LG, CE-NT, CE-TX, CE-UP in some steps) gets its marker's
entries from any slice; `matchedBy` says which rule found each area's entries.

For the Meridian sample, the written extracts equal the conformance corpus
(`tom_som_conformance/generated-doc/codespecs_extracts`) byte for byte.

### 4.26 Processes (the process a quest follows)

A process is defined in `_ai/processes/<id>/`: `<id>.process.yaml` holds the
structure (schema: `src/config/process.schema.json`) and `<id>.md` its
description. An optional flow facet `<id>.flow.yaml` (schema:
`src/config/process-flow.schema.json`, the copy of `_ai/schemas/yaml/flow-facet.schema.json`)
names the statuses its state takes in a todo's `processes` entry, the
transitions and who may make them, and the core status each end status gives
the todo; a folder with a facet and no `.process.yaml` is a state-only process
(`kind: flow`), moved with `tomAi_setFlowStatus` and read with
`tomAi_getTodoProcesses`. A process is started on a todo with
`tomAi_startProcess` (the todo panel's *Start process…*); the process tools
take the todo. It has phases of steps; a step may group sub-steps (it is then no
action of its own), and a step or sub-step may name the role doing it. A
phase may end with a quality-gate step and, after a gate, have a post-gate
step, whose todos — listed in the YAML, plus the quest todos with its
`todoPrefix` — are done after the gate passed and before the next phase
starts. A phase without a gate ends after its last step; one phase with one
step and no gate is a single-prompt process. Phases, steps and sub-steps can
be repeatable, optionally with a `maxIterations`.

A process says what it is for in `categories` (at least one, no duplicates):
`todo-execution`, `queued-prompt-execution`, `chat-prompt-execution`,
`issue-acceptance`, the standard runs' `release-master`, `quest-master`,
`quest-keeper` and `planning`, `user-process` (a process the user works
through), `deployment` (a Tom Deploy process, input `todo`: queued as a
process item in a lane other than `default`, never a todo work type, shown
only in the DEPLOY AND PUBLISH view — `x-deployment` counts the same) and
`other`; `x-<name>` is free for experiments. A process without
the key counts as `[other]`; a category's default process is the process whose
id is the category's name. `group` (free text, optional) is the author's group
within a category.

`input: {kind, template}` says what a queued process works on: `prompt` (the
user's text, the default), `release-todo` (one release phase todo of a
release), `group` (a group todo), `todo` or `issue`; `template` names the
input template its first prompt receives it through. The kind is the
process's type. The todo it names is the todo the process runs on, whose
`processes` entry holds the process's position and variables. A category
takes a fitting input: `todo-execution` release-todo, group or todo; the
prompt categories and `planning`, `quest-keeper`, `quest-master`,
`release-master` prompt; `issue-acceptance` issue. Only a todo-execution
process of input release-todo, group or todo can be a run's todo work type.
`revisioning_mode` (`main`, `releasebranch-strict`, `releasebranch-free`, or
a list of them) is allowed only on a todo-execution process.

A **loop step** `loop: {over, process, maxIterations}` runs `process` on each
member and has no prompt of its own: `over: groups` only in a release-todo
process, naming a group process; `over: todos` only in a group process,
naming a todo process. The named process is a todo-execution process and,
when both declare modes, works in every revisioning mode the outer one
declares. Inside an execution process, a subprocess or branch that is itself
an execution process takes the same input kind.

`settings` holds the switches of the built-in mechanisms a process sets while
one of its items runs (at run level, restored when it ends): `review`
(`review`, `no_review`, `default`), `leases` (`on`, `off`),
`branches.autoMerge`, `whatChanged` (one switch per trigger and `enabled`) and `heartbeat` (an
entry's time `"HH:MM"` → enabled); an unknown switch or value is an error.
`guidelines: {release, group, todo, prompt}` gives per process type an aspect
map in the level format (a choice, a list, a `+` list, `remove`), its names
checked against the aspect store; an aspect only the extension sets is
refused.

A gate's `decidedBy` says who passes it: `user` (the user only — no agent and
no deputy) or `agent` (the default: an agent may, at once or after the user
had the first chance for `userFirst` minutes — 0, 1, 3, 5, 15, 30, 60 or 120 —
by its `deputy`, `judge` by default, `coordinator` or `questKeeper`). A
decision step in `user` mode takes the same keys in its `decision:` block.
A gate's `${gate-decision}` follows it: for a gate marked for the user its
result is shown with the decision's buttons; for an agent-decided gate the
agent writes the result and ends its turn, and once the gate's Proceed run has
ended the queue puts a **judge item** into that run before its process-move
marker: role `quality_assurance`, the per-prompt session `judge@<run>` based on
the quest's `default@quest-keeper` (waiting like every item based on it), the
Assist prompt *Judge the gate*. The judge decides with `tomAi_decideGate`; a
judge that fails or ends without deciding leaves the decision to the user (the
marker moves and the process waits at the decision). `userFirst` and `deputy`
other than the judge take effect with the deputies' runtime.
The validator reports a gate without `decidedBy` as info, and warns about an
execution process (one of the execution or standard-run categories) with a
user-action step, a gate or a decision marked for the user: queued, it stops
there for the user.

Every process runs on a todo: its position — process, phase, step, sub-step and
their iterations, the whole stack — is kept in that todo's `processes` entry
(`position`; `variables` the process's declared `runParameters`, `run` the lane
its queue items go to), the same in every window and on every machine. A window
shows one todo's process: the one picked in the PROCESS view's todo picker when
it is in the window's lane, else the lane's last moved one. It reaches the model as the chat
variables `process`, `phase`, `step`, `substep`, `phase-iteration`,
`step-iteration`, `substep-iteration`, `process-description`,
`phase-description`, `step-description`, `substep-description`,
`phase-prompt`, `step-prompt`, `substep-prompt`, `session` (the Agent SDK session the step runs in), and as the
`${process-context}` block every Anthropic profile's system prompt carries
(empty without a process). `tomAi_writeChatVariable` refuses those keys:
moving the quest goes through `tomAi_setProcessState`, which checks every name
against the definition. A move to a step or sub-step that names a role also sets
the `role` chat variable. The user sees and sets the same state in the @TOM
**PROCESS** view and edits the definitions in the process editor; the view's
Proceed button queues the prompt of the current position (built from the
Proceed template) and a process-move marker after it; when the queue reaches
the marker with that prompt and everything it queued done, the state moves on
(a `tomAi_setProcessState` call removes the marker) — after a gate, a phase's end or a
repeatable level to the decision after it, where the user decides (Repeat,
Go on, Gate passed / failed; a failed gate goes to the gate's `onFail` step, past it when its `when:` fails) —
while its other buttons only move the state. `tomAi_getProcessState` reports a
decision in its context block, and an agent leaves it to the user. A prompt queued by Proceed — and every
prompt queued while it runs — carries its position, so its role and *Current
process* section stay those of that position. A step or sub-step marked
`userAction: true` is the user's (reviewing, answering questions): it has no
prompt, Proceed asks the user to confirm it is done instead of queuing
anything, and the *Current process* section tells the agent not to do its work
and not to move past it.

A phase or step (not a gate) may be `optional: true` and carry a `when:`
condition. `when: {var, equals | notEquals | in | set}` is decided by the
extension from the chat variables (and a subprocess's `input.<name>`): every
forward move passes a phase or step whose test fails and records it in the
state (`skipped`: phase, step, reason, by `condition` / `user` / `agent`).
`when: {judge: text}` — and a variable test whose variable is not set — is
the agent's: the *Current process* section states the condition at the
position it applies to, and when it does not hold the agent does none of the
work and calls `tomAi_setProcessState {leaveOut: "<why>"}` (alone). Inside a
Proceed run the marker stays and the run ends by leaving the phase or step
out; without one it is left out at once. Where nothing has a condition to
judge, `leaveOut` is refused. The user leaves an optional or conditional phase
or step out with **Leave out** in the PROCESS view. `tomAi_listProcesses`
shows `optional` and `when` in each outline.

A quest has several **runs**, each a lane — a queue, its settings, its sessions
and its role — with no state of its own; the todos' processes name the lane
their items go to, several in one lane each with its own position. A lane is
there while a todo's process, a session (`<session>@<run>`) or a queue setting
names it; `default` is always there and never deleted, and runs no process. A
process is started on a todo with `tomAi_startProcess` (in the lane it names);
one set in the PROCESS view on a lane where no todo carries one gets a todo of
its own, `proc<n>_<date code>-<lane>`. A window works on one lane at a time
(kept per window and quest, the chat variable `run`): the process chat
variables, the `${process-context}` block and the PROCESS view follow the todo
process it shows; the process tools take the todo (`todoId`) and refuse a `run`
(`runIsLane`). A Proceed prompt and its process-move marker name the
todo and the process (`processRun.todoId`, `process`, `owner`), so the marker
moves that todo's entry whichever lane or todo the window shows when the queue
reaches it. A run other than `default` has its own
custom chat variables (`<workspace>.<host>.<run>.chatvariable.yaml`) and its
own sessions: a session the process names, and one an item of the run names,
is `<session>@<run>` there (`default`, `chat` and temporary sessions stay
shared), so two runs of one process never continue each other's conversation.

| Tool | Purpose | Agent SDK | Anthropic API | Local LLM | VS Code LM |
| --- | --- | :---: | :---: | :---: | :---: |
| `tomAi_listProcesses` | Every process with its `categories` (`[other]` when unset), `processType` (its `input` kind, `prompt` by default), `group`, `revisioning_mode` and outline (phases, steps with `kind` step / gate / post-gate, a gate's `decidedBy`, sub-steps, roles, repeat flags); invalid ones with their errors; the quest's current process. Each with its `kind`: `process` (prompts) or `flow` (a state-only process, a flow facet alone; listed unfiltered only); a flow facet adds `flow: {start, statuses}` (end statuses marked), a broken one `flowErrors`. `category` and `group` filter (invalid ones left out); with `category` also `defaultProcess`, the process whose id is the category. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_getProcess` | One process in full: `kind` (`process` or `flow`), `categories`, `processType`, `group`, `revisioning_mode`, definition (`null` for a state-only process), Markdown description, its flow facet (`facet` parsed, `flowYaml` the text of `<id>.flow.yaml`, `flowErrors`), file paths (default: the quest's process). | ✅ | ✅ | ✅ | ✅ |
| `tomAi_startProcess` | Start a process on a todo (`questId`, `todoId`, `process`, `run?`, `variables?`): its `processes` entry at the process's first position (a state-only process at its facet's `start`), in lane `run` — default the calling queue item's lane, else the window's; `default` runs no process, a `rel-…` lane only the release start's —, with the declared variables (`process-subject` preset with the lane's name when declared and not given). Nothing is queued. A pointer entry's record is written (answered as `record`). Refused with `code`: `unknownTodo`, `unknownProcess`, `processAlreadyStarted`, `laneRefused`, `undeclaredVariable`. The todo panel's and the todo editor's *Start process…* calls it. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_getProcessState` | Where a todo's process is: `todo`, `process`, `run` (its lane), its `state`, the role its step names and the `${process-context}` block; `level` reads another level of the process stack (0 the bottom, -1 the running level, the default) — a lower level's answer says it waits and carries its own context; a position with `documents:` (a review step) adds `documents` — each `{label, path, exists, opensIn}`, resolved from the chat variables (`unresolved` names a placeholder without a value; a file of a group carries the entry's label as `group`, an empty group one entry with `empty`). A process a process item drives answers its `queuedBy` and the `item` (status, hold). The todo: `questId` and `todoId` (and `process` when it carries several); default inside a queue item the item's todo (a process item's, or the one a Proceed's prompt runs for), outside one the quest's only todo with a process in progress, else `todoRequired` with the candidates; `run` is refused with `runIsLane`, naming the todos in that lane (§ 10). | ✅ | ✅ | ✅ | ✅ |
| `tomAi_getProcessStack` | Every level of a todo's process stack, bottom to top: kind (process, subprocess, branch), process, position, the step it was started from, its follow-up and start, inputs, outputs, handed-back outputs, open suggestions; a process a process item drives with `queuedBy` and the item. The todo: `questId` and `todoId` (and `process` when it carries several); default inside a queue item the item's todo (a process item's, or the one a Proceed's prompt runs for), outside one the quest's only todo with a process in progress, else `todoRequired` with the candidates; `run` is refused with `runIsLane`, naming the todos in that lane (§ 10). | ✅ | ✅ | ✅ | ✅ |
| `tomAi_listSubprocessCandidates` | The processes the running step of a todo's process lists (`subprocesses:`, `branches:` — closed lists): kind, name, summary, the step's description, where it starts, the inputs the step fills, whether suggested. The todo: `questId` and `todoId` (and `process` when it carries several); default inside a queue item the item's todo (a process item's, or the one a Proceed's prompt runs for), outside one the quest's only todo with a process in progress, else `todoRequired` with the candidates; `run` is refused with `runIsLane`, naming the todos in that lane (§ 10). | ✅ | ✅ | ✅ | ✅ |
| `tomAi_suggestSubprocess` | Suggest listed processes with a reason and optionally a recommended follow-up — as the last thing of a step; starts nothing. Kept with the step; when the step's queue items are done (at once when nothing runs) the process branching editor opens and the step's move waits for the user (Start, or Dismiss — then the move is made). An unlisted process, a missing reason, an ambiguous kind are refused. No approval prompt. The todo: `questId` and `todoId` (and `process` when it carries several); default inside a queue item the item's todo (a process item's, or the one a Proceed's prompt runs for), outside one the quest's only todo with a process in progress, else `todoRequired` with the candidates; `run` is refused with `runIsLane`, naming the todos in that lane (§ 10). | ✅ | ✅ | ✅ | ✅ |
| `tomAi_getSubprocessRuns` | What was started from a level of a todo's process (default the running one) — from its current step and iteration, or `all` steps: finished or aborted, when, the follow-up, where it was left, the outputs handed back. The todo: `questId` and `todoId` (and `process` when it carries several); default inside a queue item the item's todo (a process item's, or the one a Proceed's prompt runs for), outside one the quest's only todo with a process in progress, else `todoRequired` with the candidates; `run` is refused with `runIsLane`, naming the todos in that lane (§ 10). | ✅ | ✅ | ✅ | ✅ |
| `tomAi_listProcessRuns` | The quest's lanes, the last moved first: each with its queue counts (`staged`, `pending`, `sending`, `error`, `sent`), its sessions, its role, `subject` (the `process-subject` of the todo process it shows), the `todos` whose processes run in it (with position and `completed`), the one it `shows`, and which one is the window's (`current`, `currentRun`). A lane is there while a queue setting, a session (`<session>@<run>`) or a todo's process in progress names it. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_createProcessRun` | A new **lane** (`run` a name; selected unless `select: false`) — a queue with its settings, its sessions and its role; it has no process, product or release: `process`, `product`, `release` or `subject` is refused (`laneOnly`: start a process on a todo with `tomAi_startProcess`, a release and its lane with `tomAi_startRelease`). `quest` creates it in another quest: through that quest's open window (a window request it carries out and answers), else into its inbox — the quest's request folder, taken by its window when it starts (`delivered`: `local`, `window`, `inbox`; `created: false` for the inbox, whose window checks the name against its lanes then). `settings`: `workType` (`{todo, queuedPrompt, chatPrompt}`, a process id or `none` each), `defaultRole`, `guidelines`, `defaultProfile`, `autoSend`; `session` for its default session `default@<run>` (`basedOn` — default `default@default` —, `mode`, `profile`; without it the session is made based on `default@default`); `hidden`; `variables` (its custom chat variables). One checked write — refused, nothing written: a taken name (`runTaken`), a standard or malformed one (`invalidName`), `rel-…` (`releaseLane`: only the release start's own call), an unknown role, guideline choice or profile (`unknownRole`, `unknownGuidelines`, `unknownProfile`), a session's base or lifetime (`invalidSession`), the variables (`invalidVariables`), a work-type process of the wrong category, a todo process that is no release-todo, group or todo process, or one whose modes leave out the quest's (`invalidWorkType`, with the fitting ones). A `workType.todo` an agent passes is a proposal: taken when it is the one fitting process, the quest's effective todo work type or the choice recorded for the quest by a release-todo queuing dialog or a prompt's process ask; otherwise the user picks (the proposal first, no deadline; `declined`: nothing created). Answers `{ok, quest, run, created, delivered, selected, settings, session, variables?, workTypeChosenBy}` (`given`, `singleFit`, `questWorkType`, `recordedChoice`, `user`, or `null`). | ✅ | ✅ | ✅ | ✅ |
| `tomAi_deleteProcessRuns` | Delete lanes (with their chat-variable sets); a standard lane, an unknown one and a lane a todo's process in progress runs in (`laneInUse`, naming the todos: reset or finish the process first) and a lane with unfinished queue items (`laneHasItems`: send, move or remove them first) are refused, then nothing is deleted. A deleted lane's finished queue items and queue settings go with it (either would make it a lane again). The lanes' sessions (`<session>@<run>`) go with `deleteSessions: true`, else they are kept and named in `sessionsKept`. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_resetProcess` | Reset a todo's process, as the PROCESS view's buttons do: `mode: "run"` (Reset Run) — the todo carries the process no more (the todo stays), every level of its stack, its open process-move markers and every custom chat variable of its lane go; `mode: "process"` (Reset Process) — back to its process's first position, only the variables the process declares as `runParameters` cleared. Answers what was reset; written to the quest's Q&A journal. Asks for approval. A process a process item drives: the item is aborted (its turn stopped, the entry set back to where the item found it, removed when the item started it). The todo: `questId` and `todoId` (and `process` when it carries several); default inside a queue item the item's todo (a process item's, or the one a Proceed's prompt runs for), outside one the quest's only todo with a process in progress, else `todoRequired` with the candidates; `run` is refused with `runIsLane`, naming the todos in that lane (§ 10). | ✅ | ✅ | ✅ | ✅ |
| `tomAi_setProcessState` | Move a todo's process: `process` without `todoId` switches it (`""` clears it — the todo carries it no more; with `todoId`, `process` names the todo's process instead; start a process with `tomAi_startProcess`), `phase`, `step`, `substep`, the three iterations (a gate can always be run again; a step that already ran in this phase iteration is entered at its next iteration) and `completed` (the process finished; any other change opens it again); in a subprocess or branch, `outputs` sets its process's declared outputs (merged; an outputs-only call moves nothing and keeps a running step's marker), and a subprocess finishes only once its required outputs are set; checked against the definition, no approval prompt (visible live in the PROCESS view); `leaveOut` (alone) leaves out the running phase or step whose `when:` the agent judges false; `decide` (alone, with `reason`) chooses the target of the running decision step (its label or `to`) — inside the step's Proceed run it is recorded and taken when the run ends, otherwise the process jumps at once; an unknown target is refused with the targets. A process a process item drives is moved only from a prompt of that item or of its step's items (e.g. the judge): `decide` takes an option of its gate, decision or user step (label or kind, `confirm`), a phase / step change moves the running level (`queuedByAnother`). The todo: `questId` and `todoId` (and `process` when it carries several); default inside a queue item the item's todo (a process item's, or the one a Proceed's prompt runs for), outside one the quest's only todo with a process in progress, else `todoRequired` with the candidates; `run` is refused with `runIsLane`, naming the todos in that lane (§ 10). | ✅ | ✅ | ✅ | ✅ |
| `tomAi_validateProcess` | Check a draft definition (`yaml` text or a `file`) before writing it: YAML, `process.schema.json`, the process editor's rules (known `categories` with a fitting `input`, `revisioning_mode` only on a todo-execution process, `settings` and their values, `guidelines` per process type with known aspects and choices, a loop step's level, process and modes, a post-gate step only after a gate, a phase without a gate has a step, `decidedBy` / `userFirst` / `deputy` where they belong, `onFail` inside its phase, no prompt on a user-action step, unique ids, profiles that exist, a `followUps:` entry's process, phase and step that exist, decision and goto targets that exist, every phase reached and every path able to end — the phase graph of `next:`) and the roles (existing under `_ai/roles/` or listed in `draftRoles`). `flowYaml` (the flow facet's text) is checked beside the definition — `process-flow.schema.json`, then the facet's rules (`start` and every transition name declared statuses, every end status has a mapping, a transition out of an end status is marked `reopen: true`), findings with source `flow` (or `schema`) and a path starting `flow`; its id must be the definition's. `flowYaml` alone is a state-only process (`kind: flow`). Answers every finding with its source, `severity` (`error`; `warning` and `info` leave the draft valid) and path. `drafts` (a list of `{yaml \| file}`, instead of `yaml` / `file`) validates a family together, each draft a known process for the others — a release-todo process looping over a group process looping over a todo process before any is written; answers `{valid, drafts: [{valid, id, kind, exists, findings}]}`. Read-only. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_writeProcess` | Create a process: writes `_ai/processes/<id>/<id>.process.yaml`, `<id>.flow.yaml` (`flowYaml`, the flow facet, written as given) and `<id>.md` (`description`) only when the draft passes tomAi_validateProcess's checks; `flowYaml` alone writes a state-only process (the facet and its description, no editor opened); an existing id is refused unless `replace: true`, which changes the existing file only where the definition changed (key order, quoting, block scalars and comments of the rest stay; strings a YAML 1.1 reader would take for a bool or number are quoted); opens the result in the process editor (`open: false` not to). Answers `{ok, id, kind, replaced, files, openedInEditor}`. Approval. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_decideGate` | A deputy's decision for the user: the judge of a Proceed run's agent-decided gate (`decidedBy: agent`, the default), or the deputy a queued process asked — the judge, the coordinator (a release lane's release master, else the quest master) or the quest keeper — for its gate, its repeat or go on after a repeatable level, or a `user`-mode decision step. `choice` one of the choices the question lists, `reason`, `resultFile` (a gate's result document). Takes the choice as the user's click would; a queued process's move is recorded with the deputy who made it. Appends `## Decision (…)` to the result document, writes the reason to the Q and A journal and an info entry to USER NOTIFICATIONS. Refused, nothing moved: a decision marked for the user, a caller that is not the decision's deputy, no open decision, `alreadyDecided` (the user answered first, or the process moved on), a choice not offered, `wrongTool` (a subprocess choice). No approval: deputies run unattended. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_chooseSubprocess` | A deputy's choice among the subprocesses a queued process's step suggested (`tomAi_suggestSubprocess`): `process` (a suggested one, or `none`), `followUp?` (`go-on`, `run-again`, `ask`; default the suggestion's own), `reason`. The subprocess starts as a nested level of the process item, moved by the deputy; `none` lets the process go on past the step. The reason goes to the Q and A journal. Refused: `notTheDeputy`, `wrongTool` (another kind of decision: `tomAi_decideGate`), `alreadyDecided`, `unknownProcess`, `invalidFollowUp`, `noReason`. No approval. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_getReviewContext` | What a reviewer reads (`groupId` or `todoId`): the members with their descriptions and DONE WHEN; the ranges per repository — on a branch from its base to its head, on main from the commit recorded when the unit's work started to now, limited to the unit's paths — each commit marked `other` when its subject names no member; the earlier rounds with their findings, how the unit ran, the review setting with its line, the open review todo, `reviewedBy` (`review-todo`, or `process-step` when a process step stands in) and `nextRound`. Refused: `noUnit`, `unknownUnit`. Read-only. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_recordReview` | Record a round's verdict (`groupId` or `todoId`, `round`, `verdict` passed / failed / inconclusive, `checks` — the reviewer's checklist —, `findings` with `severity` blocking / advisory, `repository`, `text`, `change`): writes `_ai/quests/<quest>/reviews/<unit>/review-<round>.md` and the unit's review state, completes the round's review todo, logs to the branch registry. Round 1 fails on any finding, later rounds only on a blocking one; a passed round 2 or later files its advisory findings as one low-priority follow-up todo. A failed round in a group files one rework todo per repository, then the next review todo, before the merge todo; a process step standing in (no review todo) gets the rework only and records the next round when it repeats; a single todo gets rework and review items queued after it. After three failed rounds (or an inconclusive one) the group waits on a decision — Another round, Stop the group, Accept as it is — and an event item goes where the release routing sends it: the `release_master` of the group's release (its release run while its process runs), else the `quest-master` run of the quest that owns the release (with no release, of the group's quest). Refused: `roundRecorded` (a second verdict for a round), `invalidVerdict`, `unknownUnit`. No approval. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_resolveReviewLimit` | Apply the review-limit decision of a group: the user's answer on its decision (a / b / c, or the words), else a deputy's `choice` with a `reason` — only after the deputy delay (never with *wait for me*), Another round once, never Accept as it is. Another round: rework of the open findings and a new review todo; Stop the group: the group `failed`; Accept as it is: a follow-up todo with the open findings, the group goes on. Refused: `refused` (no open decision, a deputy rule), `noReason`, `unknownUnit`. No approval. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_placePartnerMember` | Owner side (release_cycles 02b_rcy7): let a **todo-based partner quest** run a group or todo of this quest's release todo in its own lane, without copying it — `releaseTodo`, `member`, `partnerQuest`, `note?`. Checks that `member` is in the release todo (directly or nested), that the partner exists and that its product does not run `tom_specs` with releases (refused `tomSpecsPartner`, naming its candidates group: such a product takes change items). Writes the pointer `{id: <member>, ref: <quest>/<member>}` into the partner's `todos.<partner>.todo.yaml` — one pointer for every release that needs it —, records the placement in `config/partner-placements.<quest>.yaml` (member, partner, release, release todo, placed at, state) and sends the request to the partner's quest master (an event item for its `quest-master` run, through its inbox when no window of it is open here) with the release, the release todo, the member, its phase and the needed-by dates. The member is then a hold member of the owner's walks. `remove: true` ends the placement and deletes the pointer once no release needs it. A placement whose pointer the partner removed is placed again. Refused: `notReleaseTodo`, `notInRelease`, `alreadyPlaced`, `idTaken`, `unknownQuest`, `sameQuest`, `noPlacement` (remove). No approval. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_acceptPartnerMember` | Partner side, for its quest master: answer a placed member — `pointer` (its id in this quest), `action` `queue` or `hold`, `run?` (default `default`), `position?`, `note?`. `queue` puts a TODO or GROUP item of the pointer into the run (the walk runs the record in this lane and writes status, notes and processes to the owner's file; a pointer to a group walks the owner's members of that group, each written in the owner's file); `hold` keeps it out and adds a USER NOTIFICATIONS entry for the user. Either is written as a dated note on the record, sets the placements' state (`queued`, `held`) and goes to the owner's release master as an event (release routing). Refused: `notAPointer`, `noPlacement`, `recordMissing`, `queueFailed`, `invalidAction`. No approval. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_createReleaseTodo` | Create **the** release todo of a release (`release`: `<product>@<major>.<minor>.<patch>`) in the quest whose record holds the product, one checked write (`releaseTodoPlan.ts`): `group_kind: release`, `release`, `product`, `title`, and `work_type?`, `review?`, `revisioning_mode?`, `guidelines?`, `correlationId?` (an issue's change item, as `origin_correlation_id`). It holds no release phase todos yet; the caller starts the release's process on it (the release start). Id `<product>_r<x>-<y>-<z>_<date code>-<description of the title>` (TD-106). Refused: `invalidRelease`, `unknownProduct`, `notOwner` (from another quest), `prmMissing` (the release folder's PRM must exist), `releaseTwice` (a release has exactly one release todo), `idRefused`, `planRefused`. No approval. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_updateReleaseTodo` | The re-planning tool: `release`, `changes` (checked together on the changed records with `releaseTodoPlan.ts` — only errors a change brings in refuse it — and written all or nothing), `reason?`. Changes: `addPhaseTodo {releasePhase, title?}` (a release phase todo for a phase of the release's process that has none yet, placed in the release todo's `phases` in the process's phase order; id `<product>_r<x>-<y>-<z>_p<phase>_<date code>-<description of the title>` (TD-106: phase3 → `p3-1` when the process has phase3-2, phase3-2 → `p3-2`, phase7 → `p7`; without `title`: *Phase 3.1 of tom_uam@1.2.0*)), `removePhaseTodo {phaseTodo}` (cancelled and taken out), `addMember {phaseTodo, member, phase?}` (a group or todo of the owning quest, a `<quest>/<id>` group of another quest, a partner member), `removeMember {phaseTodo, member}`, `reorder {phaseTodo, phase, members}`, `moveMember {member, to, phase?}`, `repeatTodo {todo}` (a finished own todo back to not-started). **Rights follow ownership:** only the owning quest calls it (`notOwner`); a record of another quest is changed only by that quest (`foreignGroup`, naming the release's PRM and the dependency update); once the release todo's process runs, only the release's lane `rel-<product>-<x>_<y>_<z>` and you (the RELEASE TODOS editor) (`releaseRunning`). **Large changes** — removing a release phase todo, moving a member with started work to another phase — are confirmed by you in a dialog, never by a deputy (`declined`). Every change is a dated line in the release todo's notes. Also refused: `noReleaseTodo`, `noChanges`, `planRefused` (with `findings`), `unknownChange` and the per-change codes (`phaseTodoTwice`, `unknownReleasePhase`, `unknownPhaseTodo`, `memberMissing`, `memberTwice`, `notMember`, `invalidPhase`, `reorderMismatch`, `notATodo`, `notFinished`). No approval. After a re-plan the release's lanes queued the manual way are rebuilt from their current phase on (the items not yet sent replaced, the run paused meanwhile), named in `manualLanesRebuilt`. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_getReleaseState` | A release's state (`release`, `quest?`, `detail?` — `summary` or `full` —, `since?`): the release todo's part (`buildReleaseTodoView`: its release phase todos with their members, ways, runs, process item, phase hold, hand changes, failures, overdue members, its own process position, the plan's findings) and `release`, the rest of the RELEASE EXPLORER's content (`buildReleaseView`); a release without a release todo yet answers `release` alone. `quest` narrows the members; `summary` gives member counts and the release's summary; `since` adds `nothingNew`. Read-only. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_listReleases` | The rows of RELEASES as data (`quest?`, `product?`, `state?` — inWork, planned, released, all): each release with its status, light, kind, line, position, reasons, risk, marks, release todo and owed replays. Read-only. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_startRelease` | Start a release (`product`, `kind`, `version?`, `line?`, `base?`, `changeSet?`): its folder, release todo, lane `rel-…`, `tom_specs` started on it, the release lease, the change set handed over — all or nothing, a failing step undoing the ones before. An agent's call outside the planning lane, and an agent's emergency or major, asks first. | ⚪ | ✅ | ⚪ | ✅ |
| `tomAi_listIncomingRequests` | INCOMING REQUESTS and its Sent tab (`quest?`, `product?`, `direction?` — incoming, sent —, `status?`): the candidates with their status, requester, needed-by dates, category. Read-only. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_checkDependencies` | The dependency double check of a release (`:spec-dep-check`, read-only): its `PRM`'s dependency changes and change items against the todo files; its last result kept in `results/dep-check.json`. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_getReleaseMap` | The WORKSPACE RELEASE MAP as data (`quest?`, `includePlanned?`): the releases in work of the workspace's quests, the edges between them (dependency changes, synchronization points, partner todos, owed take-ins and replays) with their states (agreed, open, at risk, refused) and sources, the cycles and the deadline conflicts. Read-only. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_sectionHistory` | One section's history through a release (`:spec-section-history`): the section at the release's base with every change marked, conflicts included, then round by round, from the round change reports. `release`, `section` (the heading's id chain). Cached in `releases/<version>/.section-history/` (git-ignored), regenerated only after a newer round report. Read-only. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_notify` | Write notification `names` (letters, digits, `_`, `.`, `-`, at most 120) to the machine's notification store `collab/notifications.jsonl` in global storage, as a Notify control item does: every window's Wait for notifications waiting for them goes on. `release` (`<product>@<version>`) scopes them to a release, removed when its release todo ends or its release lane is deleted; other names are kept 30 days. `data` (any JSON) is written with each. Answers `{ok, written}`; refused: `noStore`, `invalidNames`, `invalidRelease`. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_listNotifications` | The notifications in the store (`{name, at, by, release?, data?}`), oldest first: all, a release's (`release`), or those named (`names`). What the store no longer keeps is removed first (a release whose release todo is gone, completed or cancelled; other names after 30 days). Answers `{ok, count, notifications}`. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_queueReleaseTodo` | Queue a release phase todo (`releasePhaseTodo`, `group_kind: release_phase`, of this window's quest) in the lane that runs it: `run`, default its release's lane `rel-<product>-<major>_<minor>_<patch>`. In order, nothing queued before the last check: the release todo's checks (`releaseTodoPlan.ts`; `planRefused` with `findings`); the release lease — a release lane whose release does not hold `named://release/<product>@<line>` is refused (`noReleaseLease`, `heldBy`; `noLeases` without leases; an emergency release holds none; another release's lane `otherReleaseLane`), a lane that is no release lane claims nothing; the **queuing dialog**, opened for the user and waited for (no deadline, no deputy; an agent's call is announced and shows who asked): the effective revisioning mode, the work type (the fitting release-todo processes and *none (manual)*, preselected with the todo's own `work_type`, else the run's todo work type when it fits, else the only fitting process, else none), the review setting, and the members for partners (each group or todo of this quest in it: *run here* or *send to* a quest; `partners` `{member: quest}` are proposals preselected there); Cancel queues nothing (`cancelled`). `workType` is taken only with `token` — of `tomAi_pickProcess` (level `release-todo`) or of an earlier dialog — which skips the dialog (`tokenRequired`, `unknownToken`, `tokenOtherTodo`, `tokenOtherQuest`, `tokenOtherLevel`, `tokenMismatch`; `partners` beside a process-ask token `partnersNeedDialog`). Then each member sent to a partner is placed with the request to the partner's quest master (as `tomAi_placePartnerMember`), one process item of the todo (a process chosen: the process way) or its manual lane (none: group walks with their Notifies, Waits and phase holds in the owning quest's lane, doc/multi_transport_prompt_queue_revised.md § 4.28) is queued in the lane, the todo goes to `in-progress` and `config/release-todo-run.<id>.yaml` records the way, the choices, the placements and the item. A release phase todo with nothing to run (only empty groups of this quest, or every member done) gets no item and is completed at once (`nothingToRun: true`). Refused also: `notReleasePhaseTodo`, `noReleaseTodo`, `phaseDone`, `alreadyQueued`, `invalidChoice`, `queueFailed`. Answers `{ok, run, way, process?, item, chosenBy, placements, record, token?}`. Starting the release is `tomAi_startRelease`. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_pickProcess` | The process ask (DP-2401): which process runs a unit of `level` (`release-todo`, `group` or `todo`) in `quest` (default this window's) — the fitting processes of the level (their revisioning modes fit the quest's, or the mode of `todo` when given) and *none (manual)*. Answered at once when there is nothing else to choose (no fitting process; or one, and no other proposal); otherwise the user's picker, `proposal` preselected, no deadline, no deputy. Answers `{ok, process, askedUser, fitting, token}`: the token (one use, an hour) lets `tomAi_queueReleaseTodo` take the process without its dialog; with `todo` it serves only that todo. Refused: `invalidLevel`, `unfittingProposal`, `dismissed`. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_releaseTodoAction` | Stop or change a queued release todo of this window's quest (its release phase todos queued with `tomAi_queueReleaseTodo`); with your approval. `action`: `retry` (a failed `item` sent again), `cancel-group` (the failed `item`'s member counted as finished — cancelled with its open todos; in a manual lane its Notify written with `data: {outcome: cancelled}`, in the process way the loop goes on with the next group), `pause` / `resume` (the auto-send of its lanes; a running prompt finishes), `abort` (its unsent items removed, a running item stopped after its current prompt with its leases, its release phase todos back to `group`, their records removed — completed work, branches and the release lease stay; another quest's groups are never touched, that quest's quest master is told by a message; partner members placed for the release are offered for removal, the pointer deleted and the partner told), `withdraw` (the release withdrawn: aborted with every placement ended, the release todo and its release phase todos cancelled). The release todo by `releaseTodo`, `release` or a failed `item`. A later `tomAi_queueReleaseTodo` builds only what is not completed and may choose the way anew. Refused: `invalidAction`, `noItem`, `noReleaseTodo`, `notReleaseItem`, `notQueued`, `notMemberItem`, `cancelRefused`. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_getTodoProcesses` | A todo's processes (`quest` default the window's, `todo`; a pointer resolved to its record, named in `pointer`): each `processes` entry with its `kind` (`process`, `flow`, `unknown`), `owner`, `run`, its `position` (the levels in words, `queuedBy`) or its `status` with `label` and `end`, `variables`, `history` (newest last) and its flow facet — `start`, `statuses`, `transitions` (`from`, `to`, `by`, `reopen`), `endMapping`, `historyLimit` and `next`, the moves an agent may make from where it is (`facet: null` without one); also the todo's core `status`. An entry against the definitions as they are now carries `problem` and `problemText`: `flowStatusUnknown` (a status the facet no longer has, kept), `positionUnknown` (a step the definition no longer has), `flowDefinitionMissing` (the facet or the definition is gone: read-only). Read-only. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_setFlowStatus` | One transition of a state-only process on a todo (`quest`, `todo`, `flow`, `status`, `owner?`, `note?`), checked against the flow facet and the actor: a call through the tool is an agent's (`agent`), the panels call the same service as `user`, the extension's writers as `tool`; a move the actor may not make is refused with the moves allowed, nothing written. A flow the todo does not carry yet is started at the facet's `start` first (the entry `{process, owner?, status, history}`). The move is appended to the entry's `history` (`{status, at, by}`, capped at the facet's `historyLimit`, default 10); `note` goes to the todo's `notes` as `[<at>] <flow>: <from> → <to> (<by>): <note>`. The core status follows: `in-progress` while any of the todo's processes is not at an end, else the end mapping of the last one to end (a process with prompts ends at `completed: true`, mapped to `completed`); a reopen (a `reopen: true` transition out of an end status) sets it back to `in-progress`. The todo is read again right before the write, a pointer's record written (the pointer stays); the todo writer raises its `on_event` items with `when: flow` (their `flow`, `from`, `to` filters) and `when: status` when the core status changes — the answer names the raised ones in `events`. A status the changed facet no longer has (`flowStatusUnknown`) is moved on to any status the facet has, by whoever moves it (`fromUnknown: true`; another status: `unknownStatus`); an entry whose facet is gone is read-only (`flowDefinitionMissing`, nothing written); an issue item (`item_types: [issue]`) and the flow `issue` are refused (`issueItem`, nothing written: issuekit moves an issue, mirroring its GitHub report). Answers `{ok, quest, todo, pointer?, flow, by, started?, from, to, reopen?, fromUnknown?, end, coreStatus, coreStatusChanged, entry, events}`. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_getWorkType` | The **work type** of a run and the quest: which process runs a queued todo (`todo`), a queued prompt (`queuedPrompt`) and a chat prompt (`chatPrompt`) — a process id or `none` (`run` default the window's; another `quest` answers its quest level only, `otherQuestRun` for its runs). Per category the effective value with its `source` (`run`, `quest`, `built-in` — the built-in is `none`; `group` when a queued group's `work_type` decides), `invalid` (a missing process, another category, a todo process that is no release-todo, group or todo process, one whose `revisioning_mode` leaves out the quest's mode) and `locked` (a release run — set by its release start, kept for the release's life — or a run following a user-led process); `levels` (`run`, `quest`) as written; `mode` (the quest's revisioning mode, `main` unless its configuration sets another; a todo or group with its own mode is checked against that mode when it is queued); `fitting` (`releaseTodo`, `group`, `todo`, `queuedPrompt`, `chatPrompt`); `runCategory` (`planning`, `quest-keeper`, `quest-master` for the standard runs, `release-master` for a release run's message and event items). Read-only. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_setWorkType` | Set a work type: `level` (`run` — `run` default the window's — or `quest`; no workspace level), `category` (`todo`, `queuedPrompt`, `chatPrompt`), `value` (a process id or `none`). Refused, nothing written: `invalidLevel`, `invalidCategory`, `invalidValue`, `invalidWorkType` (it does not fit; answers `fitting`: a standard run's queued prompts take only its category and `none`), `workTypeLocked`. A `todo` value is the agent's **proposal**: written when it changes nothing the user chose (the level holds none, or the same), else the user picks from the fitting processes and `none`, the proposal first, no deadline (`askedUser: true`, `proposal`; `declined` when they keep theirs). A prompt value is written as given; each change is a USER NOTIFICATIONS entry naming the old and the new value and the agent's run. Answers `{ok, quest, level, run?, category, value, previous, changed, askedUser?, proposal?}`. | ✅ | ✅ | ⚪ | ✅ |
| `tomAi_getRevisioningMode` | The **revisioning mode**: where a unit's code is worked on — `main` (the main branch; no parallel release development in the code), `releasebranch-strict` or `releasebranch-free` (the release's branch `release/<version>`). Answers the quest's mode (`questMode`, default `main`; `written` as `revisioning_mode` of `extension_config.<quest>.yaml` holds it, `null` when unset) and `modes`. With `todo`: the mode that todo takes when queued alone, or as a group with `group: true`, in `run` (default none) — `mode`, its `source` (`release-todo`, `group`, `todo`, `quest`, `default`: the first level that sets a mode wins; a member's own value inside a queued unit is not applied), `from` (the todo that decided), `ignored` (values that are no mode, such as the old `featurebranch-*`, skipped), `release` (a release run `rel-<product>-<major>_<minor>_<patch>` queuing it, else the release todo up its chain), `branch` (`release/<version>` in a release-branch mode) and `missingRelease` (a release-branch mode outside every release: such a unit stops before it starts). Read-only. | ✅ | ✅ | ✅ | ✅ |
| `tomAi_setRevisioningMode` | Set the quest's revisioning mode (`mode`: `main`, `releasebranch-strict`, `releasebranch-free`), written to `revisioning_mode` of `extension_config.<quest>.yaml` only after the user confirms (no deadline; `declined` when they do not). The confirmation lists the run and quest work types whose todo process no longer fits the mode; they are cleared after a second confirmation (`cleared`). The same mode already written changes nothing and asks nothing. Refused: `invalidMode` (with `modes`), `noQuest`. Answers `{ok, quest, mode, previous, changed, cleared}`. Approval. | ✅ | ✅ | ⚪ | ✅ |

### 4.27 Tool help

Tool descriptions are short: purpose, arguments and the one trap, each at most 1,250 characters (test `TD-3`). The long form of a shortened description is in §10; this tool answers it on every transport.

| Tool | Purpose | Agent SDK | Anthropic API | Local LLM | VS Code LM |
| --- | --- | :---: | :---: | :---: | :---: |
| `tomAi_describeTool` | One tool in full: its description, every argument (type, required, description, enum) and its documentation here — its §10 section (`documentation`) and every other line naming it (`mentions`). Read-only; reads the `doc/llm_tools.md` bundled with the extension. | ✅ | ✅ | ✅ | ✅ |

## 5. Transport-specific recommendations

### 5.1 Anthropic Agent SDK (`transport: 'agentSdk'`)

- Default to **`profile.useBuiltInTools = true`** for full-development mode. The SDK supplies `Read`/`Write`/`Edit`/`MultiEdit`/`Glob`/`Grep`/`Bash`/`BashOutput`/`KillBash`/`WebFetch`/`WebSearch`/`NotebookEdit`/`TaskCreate`…`TaskList`/`Task`/`AskUserQuestion`/`ExitPlanMode`; our 🔁 tools are suppressed automatically.
- The built-ins go through the profile's **Tool Approval** like the `tomAi_*` tools: under *Always* the writers (`Bash`, `Write`, `Edit`, `MultiEdit`, `NotebookEdit`, `KillShell`) ask, with the command or the file in the approval bar, and *Allow All (session)* covers one tool for the session; the readers (`Read`, `Grep`, `Glob`, `WebFetch`, `WebSearch`, `BashOutput`, the task-list tools, `Task`, …) never ask; a built-in neither list knows asks. Under *Accept edits* the file edits (`Edit`, `Write`, `MultiEdit`, `NotebookEdit` and the `tomAi_*` editors) go through unasked and the send runs in the SDK's `acceptEdits`; `Bash` and the other writers still ask (tests PM-7..9, AE-1..3). A configured `permissionMode` of `acceptEdits` or `auto` would let edits through without asking, so with the built-ins on and *Always* it runs as `default` (`src/utils/agentSdkPermissionMode.ts`; tests PM-5/6, BA-1..4). Queued prompts never ask.
- Plan mode: `tomAi_enterPlanMode` puts the send in the SDK's own `plan` permission mode and gates the writers (§4.19); the SDK's `ExitPlanMode` is then a proposal the user accepts, like `tomAi_exitPlanMode`.
- `tomAi_spawnSubagent` is redundant when `Task` is available; keep off.
- Keep all the ✅-rows on — they're VS Code specific and have no SDK equivalent (editor context, problems, symbols, code actions, git writes, tasks/debug, issues/tests, quest/session todos, chat variables, memory, guidelines, user interaction).

### 5.0 Tools a request carries

The **core set** is always sent in full: `tomAi_readFile`, `tomAi_editFile`, `tomAi_multiEditFile`, `tomAi_createFile`, `tomAi_listDirectory`, `tomAi_findFiles`, `tomAi_findTextInFiles`, `tomAi_runCommand`, `tomAi_runCommandStream`, `tomAi_readCommandOutput`, `tomAi_gitRead`, `tomAi_gitWrite`, `tomAi_getQuestTodo`, `tomAi_updateQuestTodo`, `tomAi_createQuestTodo`, `tomAi_generateIdPrefix`, `tomAi_askUser`, `tomAi_readPastToolResult`, `tomAi_notifyUser`, `tomAi_answerUser`, `tomAi_describeTool`, `tomAi_loadSkill` (`DEFAULT_CORE_TOOLS`, `src/utils/toolSelection.ts`), plus the profile's **Core Tools (added)** (`coreTools`).

A prompt names more tools with a line in its text — in a user-message template, a process step's prompt or the typed prompt:

```text
<!-- tools: tomAi_specApplyEdits, TomSpecs (edit), tomAi_specCodeSpecs* -->
```

Entries are tool names, tool families (the groups of the profile editor's tool picker, any case) or a `prefix*`; only the profile's own tools are chosen, and entries that name none are listed in the payload dump. The line is removed from the text sent.

| Transport | What the request carries |
| --- | --- |
| Direct API | Every tool of the profile. The core set and the prompt's tools in full; the others with `defer_loading: true`, after the server-side BM25 tool search (`tool_search_tool_bm25_20251119`), which loads a deferred schema when the model looks for it. The cache breakpoint sits on the last tool sent in full. A profile with **Tool Search (direct)** off (`toolSearch: false`) sends everything in full. |
| Local LLM, VS Code LM | No tool search: with a directive, the core set plus the prompt's tools are the whole list; without one, the profile's list. |
| Agent SDK | Unchanged: it defers the tools itself. |

The raw trail's payload file marks each tool `deferred` or `named by the prompt`. Measured with every tool on (195): the model reads 26,334 characters of tool schemas instead of 227,719; the request body still carries the deferred schemas.

### 5.2 Anthropic API direct (`transport: 'direct'`)

- All ✅-rows are on by default; no preset exists. Outside the core set they are deferred and found by tool search (§5.0).
- Working hints for this transport go into the profile's system prompt with a file placeholder, after `${claudeMd}` (every CLAUDE.md as Claude Code loads it): `${file-CLAUDE-direct.md}` in this workspace (how to read, search, batch calls and recover cut results, and the steps of a prompt as session todos). The Agent SDK profiles name `${file-CLAUDE-agent-sdk.md}` the same way (the chat todo list with `TodoWrite`). Its direct todo profiles also set **Effort** `high` (`output_config.effort`); the raw trail's payload file shows both.
- `tomAi_runCommandStream`/`tomAi_readCommandOutput`/`tomAi_killCommand` are the only way to stream long-running commands on this transport — leave them on when test-running or building.

### 5.3 Local LLM (Ollama)

- Default to **read-only** tools only (`READ_ONLY_TOOLS`). Open-source models misbehave more frequently with tool-calling — every mutation tool is approval-gated anyway.
- LSP-heavy tools (`findSymbol`, `gotoDefinition`, `findReferences`, `getCodeActions`) work but consume a lot of tokens for small models — leave off by default.

### 5.4 VS Code LM (`transport: 'vscodeLm'`)

Structurally similar to Anthropic API direct — same "hand the model messages + tools, get a response" loop — but via `vscode.lm.*` so the model selection flows from a VS Code LM configuration rather than an Anthropic API key. Enable roughly the same tool set as Anthropic API direct.

- All user-interaction tools are on by default — a human is present, `askUser` / `askUserPicker` / `notifyUser` make sense.
- LSP + editor-context + files + git + tasks + memory + chat vars — all ✅ by default.
- Prompt orchestration tools (§4.20) are ⚪ — useful if the user wants to stage queue prompts from a VS Code LM profile, off otherwise.

## 6. Stubs pending host integration

None: `tomAi_spawnSubagent` is wired at activation (`registerSubagentSpawner(spawnAnthropicSubagent)`, `extension.ts`); on the Agent SDK the SDK's `Task` tool is the native equivalent.

## 7. Deferred / future

- **Code-action cache persistence** — `tomAi_getCodeActionsCached` returns `actionId`s backed by an in-process Map with a 5-minute TTL. Consider cross-session persistence if the user wants to apply actions after a window reload.
- **Structured approval previews** — current approval bar renders raw JSON. Upgrade to human-readable previews (unified diff for edits, command preview for runs, URL for fetches). Lower friction → user enables more tools.
- **Tool-result truncation envelope** — a standard `{ content, truncated, continuationToken }` shape would let every tool stream results without bespoke code.
- **Engine-wide timer schedule** — LLM-driven control of `TimerEngine._schedule` (weekday / first-weekday / last-weekday / day-of-month awake windows). No tool today.

## 8. Adding new tools

Tools are grouped by functional family, one file per family under `src/tools/`:

| File | Family |
| --- | --- |
| `editor-context-tools.ts` | Active editor, open editors, workspace info |
| `diagnostics-tools.ts` | Problems panel |
| `language-service-tools.ts` | Symbol search, navigation, refactor, rename, code actions |
| `guideline-tools.ts` | Guideline + guideline-index access |
| `vscode-command-tools.ts` | `openFile`, `listCommands`, typed-args meta-tool |
| `user-interaction-tools.ts` | `askUser`, `askUserPicker` |
| `workspace-edit-tools.ts` | Transactional multi-file edits (`applyEdit`) |
| `task-debug-tools.ts` | `runTask`, `runDebugConfig` |
| `process-tools.ts` | Streaming command spawn / read / kill |
| `git-tools.ts` | Git read (`git`), `gitShow`, allow-listed `gitExec` |
| `planning-tools.ts` | Plan-mode signals + sub-agent delegation |
| `notebook-tools.ts` | Jupyter `notebookEdit`, `notebookRun` |
| `id-prefix-tools.ts` | Date-based prefix for collision-free hand-authored ids |
| `output-channel-tools.ts` | `readOutputChannel`: this window's output channels, read from disk |
| `quest-process-tools.ts` | Processes: list and read definitions, read and move the quest's process state |
| `describe-tool.ts` | `describeTool`: a tool's full description, arguments and section of this document |
| `issue-tools.ts` | Issues subpanel (read + write) |
| `test-tools.ts` | Tests subpanel / testkit (read + write) |
| `codespecs-tools.ts`, `codespecs-gate-tools.ts`, `codespecs-trace-tools.ts` | CodeSpecs: area catalogue, routing, extract, write extracts; the Stage-A gate and the Stage-B gate record; query and trace |
| `docspecs-tools.ts` | Plain DocSpecs Markdown: validate, outline, get and replace a section |
| `spec-tools.ts`, `spec-search-tools.ts`, `spec-edit-tools.ts`, `spec-validate-tools.ts` | TomSpecs (SOM) documents: read and reflect, search with a cursor, edits and the batch, validate / render / convert (`spec-tool-common.ts` holds what they share) |
| `chat-enhancement-tools.ts` | Notify, quest/session todos, queue, timed, templates |
| `skill-tools.ts` | `tomAi_loadSkill`: a `.claude/skills` SKILL.md and its files (`services/skills.ts`) |
| `tool-executors.ts` | File I/O primitives, shell, web, memory, chat vars |

Every new tool needs:

1. A `SharedToolDefinition` in the appropriate `src/tools/<family>-tools.ts`.
2. Added to the family file's exported list (e.g. `NOTEBOOK_TOOLS`).
3. The family list spread into `ALL_SHARED_TOOLS` in `src/tools/tool-executors.ts`.
4. Entry in `AVAILABLE_LLM_TOOLS` (`src/utils/constants.ts`) — a tool absent here is invisible to every picker (status page, Anthropic profile editor, global-template editors, MCP server card), so allow-list profiles can never enable it even though it is registered and callable. If the tool is meant to stay behind `toolsEnabled: true`, put it in `DELIBERATELY_UNSELECTABLE_TOOLS` instead, with a reason.
5. A category in `CATEGORY_MAP` (`src/utils/toolCategories.ts`) — unmapped names would fall through to "Other", which the parity guard rejects.
6. At least one `withTiming('<toolName>:<case>', …)` call in the family's test file, conventionally `:typical`. `npm run audit:tools` fails the build without it and enforces a 5 s ceiling.
7. For Agent SDK duplicates: add to `DUPLICATES_OF_CLAUDE_CODE_BUILTINS` in `anthropic-handler.ts`.
8. A row in the right family table in this document.
9. For a write tool whose raw input would not let a person decide at the approval prompt, an `approvalSummary(input)` on its definition (`tomAi_specApplyEdits` summarises its batch as op counts and paths). Both Anthropic transports show it through `summarizeToolInput`; without it the prompt shows the input as JSON cut to 200 characters.
10. For a tool that can show the model more than text, an `executeRich(input)` beside `execute`: content blocks (text, image, document) plus a stand-in `text` for the trails and logs, or `undefined` to let `execute` answer. Only the direct transport calls it (`AnthropicHandler.runTool`); the tool-trail retention leaves a fresh media result whole and stubs it once it is past `toolTrailKeepRounds`. `tomAi_readFile` uses it for images and PDFs (`readFileMediaImpl`, the bytes decide the type).

Steps 4 and 5 are enforced by `src/tools/__tests__/tool-registry-parity.test.ts`.
It asserts that `ALL_SHARED_TOOLS` equals `AVAILABLE_LLM_TOOLS` plus
`DELIBERATELY_UNSELECTABLE_TOOLS` exactly, that nothing is selectable without
being registered, and that every selectable tool carries a `CATEGORY_MAP` entry.
Forgetting step 4 or 5 now fails the suite instead of silently producing a tool
that works under `toolsEnabled: true` and is invisible everywhere else.

### Deliberately unselectable tools

None: every registered tool is selectable, and
`DELIBERATELY_UNSELECTABLE_TOOLS` (`src/utils/constants.ts`) is empty. The
mechanism stays, so a tool can be held behind `toolsEnabled: true` on purpose —
with its reason beside the entry, and only a write tool: a `readOnly` tool in
the list fails the suite.

The queue and timer **control plane** has its own picker category,
**Queue & Timers (control)**: the twelve queue mutators and dispatch entry
points (`tomAi_addQueueItem`, `tomAi_updateQueueItem`,
`tomAi_removeQueueItem`, `tomAi_setQueueItemStatus`, the three follow-up and
three pre-prompt tools, `tomAi_sendQueuedPrompt`, `tomAi_resendQueueItem`)
plus `tomAi_addTimedRequest`, `tomAi_updateTimedRequest`,
`tomAi_removeTimedRequest` and `tomAi_setTimerEngineState`. A profile that
holds them can enqueue and dispatch its own prompts and switch the timer engine
— what a planning process step needs to queue its todo walks
(`_ai/processes/tom_specs/tom_specs.md` § Orchestration). The read side
(`tomAi_listQueue`, `tomAi_listTimedRequests`, the session tools) is
**Queue & Timers (read)**.

## 9. Scripting-API access and gating

The four transports in §1 are not the only way to reach the registry above. A
Dart **script** running over the CLI bridge can invoke the same tools through
`TomToolsApi` (in `tom_vscode_scripting_api`):

| Method | Wire op | Returns |
| --- | --- | --- |
| `invokeTool(name, [args])` | `tools.invokeVce` | the tool's string result |
| `getToolsJson()` | `tools.getJsonVce` | Anthropic-shaped `{name, description, input_schema}` for the active profile |
| `listAllowedToolNames()` | (same `getJsonVce`) | just the permitted tool **names** |

### The gate (active profile, enforced server-side)

Both listing and invocation are scoped to the **currently active Anthropic
profile**:

- The available tools are exactly the profile's tool set
  (`toolsEnabled` / `enabledTools`) — the same `resolveProfileTools` primitive
  the chat transports and the standalone MCP server use.

**The gate lives inside the extension, never in the Dart client.** `TomToolsApi`
is a thin pass-through that does no client-side filtering: a tool the active
profile hides is refused by the extension *before* the executor runs (returning
an error string), so a buggy or malicious client cannot widen its own access.
This is the same "security-in-extension-not-Dart" boundary the Agent SDK mirror
([agent_sdk_scripting_mirror.md](agent_sdk_scripting_mirror.md) §8) and the
standalone MCP server ([mcp_server.md](mcp_server.md)) state.

### `listAllowedToolNames()` is a convenience, not a security check

It returns the names from `getToolsJson()` purely so a script can pre-validate a
name before calling `invokeTool`. Because the extension **re-checks on every
invoke**, skipping the pre-check is always safe — `listAllowedToolNames()`
exists for ergonomics and diagnostics, not enforcement.

> The standalone MCP server resolves its effective set from its **own** picker
> (`enabledTools` when `toolsEnabled === false`), *not* the active chat profile —
> see `mcp_server.md`. `TomToolsApi` is the path that follows the active
> **Anthropic profile**.

## 10. Tool details (the long forms)

A tool's description says what the model needs to call it: its purpose, its arguments and its one trap; a test caps its length (`TD-3`). The rest is here, one section per tool, and `tomAi_describeTool` answers a tool's section with its full description and arguments. Each section gives the tool's complete behaviour; where an argument's description is shorter in the schema, its full text follows.

### `tomAi_addQueueFollowUp`

Append a follow-up to an existing queue item. **Follow-ups run AFTER the main prompt**, in insertion order — the manager sends follow-up #1, waits for its answer, sends #2, etc., until done. `repeatCount` is accepted here (it is applied to the new follow-up via an internal update call, since the manager's create form doesn't take it). Pass `queueItemId` to target the item. It runs with the item's profile; override per follow-up with `anthropicProfileId`. The answer carries `warning` when a stage of the item runs on an Anthropic profile whose configuration uses the direct API and whose key variable is not in this VS Code's environment: every send of that stage would fail. The item is kept; pick another profile (an Agent SDK one) or have the key set and VS Code restarted.

**Arguments:**

- `repeatCount`: Literal number, chat-variable name, or `<prefix>*`: walk the quest's todos whose id starts with `<prefix>`, lowest number first (the number is the first digit run after the prefix; a group named with a leading number is walked the same way, `001_cleanup*` → `001_cleanup1`, `001_cleanup2`). The prefix may hold digits (`p2s2ss3-*`) but must not end in one (refused with code invalidTodoPrefix). The text names the todo each dispatch picked with `${repeatTodoId}` (its id), `${repeatTodoTitle}` and `${repeatNumber}`, filled in when it is sent; the picked todo is set in-progress, and a todo the work creates with the next free number joins the walk. An item whose main prompt walks over nothing (no todo of the prefix, or none not-started, blocked or decision-needed) and that has no pre-prompt (which could create the todos) is held in `error` at once, its reason in `warning`; it is staged again when an edit or a pre-prompt gives it work, or when its status is set once the todos are there.

### `tomAi_addQueueItem`

Stage a new prompt-queue item with optional pre-prompts, main-prompt config, and follow-ups all in one call. **Default `deferSend: true`** — the item is created in the `staged` state, NOT sent immediately. Call `tomAi_sendQueuedPrompt` afterwards to start the lifecycle (manager auto-chains through pre-prompts → main → follow-ups, waiting on each answer). `repeatCount`/`templateRepeatCount` accept a literal number or a chat-variable name (resolved at send time, decremented per iteration). The item runs unattended with the Anthropic profile `anthropicProfileId` (default: the profile of its session, else the default profile of its run); `transport` accepts only `anthropic` and may be left out. The canonical add → addFollowUp → sendQueuedPrompt workflow is documented in detail on the Prompt Queue spec — this tool is step 1. `todoIdPattern` names the todos the item runs — a todo id, `<prefix>*`, or several, comma-separated; a `<prefix>*` `repeatCount` gives it when omitted — and the todo panel marks those todos as queued (with the item's number) until the item has finished; `tomAi_listQueue` shows it per item. The answer carries `warning` when a stage of the item runs on an Anthropic profile whose configuration uses the direct API and whose key variable is not in this VS Code's environment: every send of that stage would fail. The item is kept; pick another profile (an Agent SDK one) or have the key set and VS Code restarted.

**Where it goes and the warnings** (the queue-position rule and the warnings on manual queuing; `doc/multi_transport_prompt_queue_revised.md` § 4.10): an item queued while a running item's turn runs in the same lane goes directly after that item and the items its turn queued before, ahead of the lane's process-move marker; anything else goes to the end, and an explicit `position` wins. Queuing into the run `planning`, into a release run (`rel-…`) while its process item runs, or a process into a run that follows another process is refused with `code: "confirmNeeded"` (and `warning`: `planningRun`, `releaseRunBusy`, `otherProcessRun`) and queues nothing; `confirm: true` queues it. A run's own work passes without it: an item queued from `planning` into `planning`, from a release run into itself or by its `release_master`, and the extension's own items.

**Control items** (`control`): a queue entry that is never sent to a model. When its run's lane reaches it — every earlier item of its run sent; an earlier item in error holds it — it acts and ends `sent` with a one-line result, or `error` with the reason. `control: {kind, quest?, run?, hard?, text?, title?, channel?, urgency?}`; `kind`: `run-start` / `run-pause` (auto-send of `run` on / off), `run-interrupt` (the run's running turn held at its next hold point, without the 15-second limit, and the run paused; the item waits until every target holds, asking the user after 30 minutes; `hard: true` cancels the turn now), `run-resume` (auto-send on, a held turn released, an interrupted item resent) — `run` of this window, or of another open window of this machine with `quest`; `run: "*"` (pause and interrupt only, no `quest`): every run of every open window of this machine but the item's own; `silence` (interrupt all, and timed requests, todo `on_done` items and done notifications staged, incoming items kept in the inbox, a banner in every window; `hard`), `unsilence` ("Lift silence": puts back exactly what the silence switched off, in every window; held after a failed item, the user is told the workspace is still silenced), `notify` (`text` with `${quest}`, `${run}` and the item before it: `${itemTitle}`, `${itemOutcome}`, `${todoId}`, `${todoTitle}`, `${todoStatus}`; `title`; `channel` `auto` / `vscode` / `telegram` / `statusbar`; `urgency`). Waiting kinds (the lane waits, no model turn held; the run reads *waiting for event* in RUNS and `tomAi_getQuestWindowStatus`; a status changed by hand ends the wait): `wait-todo` (`todo`: `<quest>/<id>` or `<id>`, until completed or cancelled), `wait-run` (`run`, `quest`: until that run is idle; or `item`: until an item of this window is sent), `barrier` (`name`, `count`: every lane holding a barrier of that name in an open window has reached it; without `count` only the lanes holding one when it is reached), `wait-time` (`at`: `HH:MM` or a date-time, or `minutes`), `wait-user` (`text`, `title`, `channel`: a checkpoint in USER NOTIFICATIONS until the user presses Continue), `wait-notifications` (`names`, `release`, `timeoutMinutes`; Wait for notifications, `⏸ wait for <names> (<k> of <n>)`: holds only its own lane until every name is in the machine's notification store — a Notify of any window releases it, one that came before it is found, a name of another release does not count; no timeout by default, with `timeoutMinutes` an `error` that needs attention that long after its lane first reached it, kept over a reload). `notify-names` (`names`, `release`, `data`; Notify, `🔔 notify <names>`): writes its names to the store by `<quest>/<run>` and is `sent` at once. Acting kinds: `set-variable` (`name`, `value` — '' deletes —, `run`, `quest`), `set-aspect` (`aspect`, `choice`, `quest`; `quest: "*"` every open window), `night-mode` (`on`, `quest`, `"*"`), `proceed` (`run`, `quest`: a Proceed of that run's process; a user's own step is refused — *a user step: Proceed it in the PROCESS view*), `heartbeat` (the quest keeper's heartbeat now, also when nothing is new; an entry file's older `quest-refresh` reads as it), `send-to-quest` (`quest`, `send`: `tomAi_sendItemToQuest`'s arguments without `quest`, delivered when the lane gets here). A kind that acts in another window (a run kind, `silence` / `unsilence`, `set-variable`, `set-aspect`, `night-mode`, `proceed` there) ends `sent` only when that window has answered its request, its result ending *(its window confirmed)* (*(N windows confirmed)*); until then it stays `sending` with *waiting for the window of `<quest>` to confirm*, after 2 minutes *… to take the request* (it waits on; RUNS and `tomAi_getQuestWindowStatus` show the window's untaken requests), and that window's refusal is its error. Stopped or removed, it withdraws its request. The process-move marker Proceed queues is the kind `process-move` and cannot be queued by a tool. Refused (`invalidControl`): an unknown kind, a field that makes no sense for the kind, a run kind without `run`, a notify without `text`, and prompt fields beside `control` (`text`, `session`, `role`, a profile, pre-prompts, follow-ups, …). Answers `{id, status, control, label}`; `tomAi_listQueue` shows an item's `control`. A reconcile through the queue: `silence` → the reconcile prompt → `unsilence` → `notify`; at night: `wait-time` (`at: "03:00"`) first. Examples: `{kind: "wait-todo", todo: "tom_core/abc1_x"}`, `{kind: "barrier", name: "phase2", count: 2}`, `{kind: "night-mode", on: false, quest: "*"}`.

**Process items** (`process: {id, todo, input?}`, collab_execution 04_cex4): the item runs the process `id` on the todo `todo` (`<quest>/<id>` or an id of this quest) prompt after prompt, without Proceed: it starts the todo's `processes` entry at the first position (or continues an open one), marks it `queuedBy: <item id>`, sends each position's prompt (the first of each level through the process's input template), moves the entry after every answer, and at the end leaves the completed position without the mark. Between prompts it steps aside for its step's children (items its prompts queue into its lane without a `position`), the lane's messages and an item placed next; it holds — `run-busy`, the todo's hold, a decision (the judge first when an agent decides; else the extension asks the user itself, an ask of kind `process-ask` every window can answer, restored after a reload) — and goes on when the hold is over. Each move is recorded in the todo's entry with `by` (`agent`, `judge`, `user`); a `tomAi_setProcessState {todoId, decide}` from the owner's judge item counts as `judge`. No `text`, `todo`, `group`, `repeatCount`, pre-prompts or follow-ups beside it (`invalidProcess`); refused in the `default` lane, which runs no process, and for a process that does not fit the todo (`processRefused`). The PROCESS view shows such a process read-only with **Abort**; `tomAi_resetProcess {todoId}` does the same. A single todo queued with a group process runs on a group the item files around it before its first prompt (`auto_<date code>-<todo id>`, `generated: true`; the item's `process` then has `todo` the wrapper and `wraps` the todo); a release-todo process is refused for a plain group or todo — release todos are filed only by the release-todo tools. The queue design: `doc/multi_transport_prompt_queue_revised.md` § 4.23.

**Another quest already queueing it** (xqref1): when a live queue item of another quest's window on this machine covers the todo, group or walk the item queues here (a TODO or GROUP item, a `<prefix>*` walk, `todoIdPattern`; the group's members count), the answer carries `crossQuestWarning` naming that item — quest, run, item and state. The item is queued all the same: a second walk over the same todos is then deliberate, not silent. The todo panel asks **Queue anyway** / **Cancel** in the same case.

**TODO and GROUP items:** `todo: <id>` queues a TODO item — one todo of the window's quest run like a walk iteration (its record appended, claimed when sent, its completion checked with `walkContinuations`); `group: <id>` a GROUP item that walks a group todo's members of this quest in `comprised_of` order by the walk's rules. A `group` that is a reference entry to another quest's group walks the members its record names in that quest, in this run, under the ids `<quest>/<id>` (the prompt, the claim, status, notes and `processes` reach that quest's file); a member of a third quest, and one the record's quest placed in a partner quest, are hold members run there. A `<prefix>*` walk runs only todos of its own series that are not groups: one that finds nothing but groups (own groups or references to other quests' groups) is refused naming each with the GROUP item to queue instead (*… found only the group `<id>` (a group, run as a GROUP item): queue `group:<quest>/<id>` instead.*). `text` is then optional (default: the quest's group prompt, a TODO item's without "of this group walk"); `repeatCount` is refused with them; `position: 0` puts the item at the front. Refused: an unknown todo (`unknownTodo`), a `group` that is no group todo (`notAGroup`). `tomAi_sendItemToQuest` takes `todo` / `group` too, for the target quest's todos.

**Arguments:**

- `todoIdPattern`: The todos the item runs (a todo id, `<prefix>*`, or several comma-separated; default the `<prefix>*` of `repeatCount`). One todo, one waiting item: while an item with the same pattern is staged, pending or sending, the call is refused with *Todo … is already in the prompt queue (status, item id): not added again.*
- `allowDuplicateTodo`: `true` queues it anyway, as a deliberate repeat.
- `repeatCount`: Literal number, chat-variable name, or `<prefix>*`: walk the quest's todos whose id starts with `<prefix>`, lowest number first (the number is the first digit run after the prefix; a group named with a leading number is walked the same way, `001_cleanup*` → `001_cleanup1`, `001_cleanup2`). The prefix may hold digits (`p2s2ss3-*`) but must not end in one (refused with code invalidTodoPrefix). The text names the todo each dispatch picked with `${repeatTodoId}` (its id), `${repeatTodoTitle}` and `${repeatNumber}`, filled in when it is sent; the picked todo is set in-progress, and a todo the work creates with the next free number joins the walk. An item whose main prompt walks over nothing (no todo of the prefix, or none not-started, blocked or decision-needed) and that has no pre-prompt (which could create the todos) is held in `error` at once, its reason in `warning`; it is staged again when an edit or a pre-prompt gives it work, or when its status is set once the todos are there.
- `session`: The named session the item runs in: a `<name>.session.json` of this machine's folder of the quest's history (tomAi_listSessions). A name, or a spec `{name, basedOn?, mode?, profile?, contributesToTrailAndMemory?}`: a session that does not exist when the item is dispatched is created before its first send — from the spec (fresh, or based on `basedOn`, a missing base being created plainly; `mode` continue / per-prompt / per-iteration; `profile` the Anthropic profile pinned to it (unset: it follows the run and quest default); `contributesToTrailAndMemory` whether its turns go into the host trail and memory, else the base's setting, else true), or for a bare name as a fresh `continue` session. Unset: the queue default, else the queue's own `default`. On the Agent SDK transport it is the SDK conversation; on the direct API transport the session's own history (`chat` and `default` share the quest's). A prompt runs with the stage's or item's profile, else the session's, else the queue default. Refused when queued (code invalidSession): a malformed spec, an unknown profile, or a profile that keeps its conversation elsewhere than the session's existing one (an Agent SDK session continued with our own history, or the reverse).
- `doneNotificationPrompt`: A prompt queued right after the item, ahead of every other pending item, when the item is finished: all its pre-prompts, repetitions (or `<prefix>*` todos), follow-ups and template iterations done, or ended in an error that will not recover (no API key, a request the API refused, an exhausted retry schedule; not a quota or rate limit being waited out). It runs with the item's profile and session, takes over its "pause after this", and is queued once per run. `${itemOutcome}` in it reads `done` or `error: <message>`, `${senderQuest}` / `${senderRun}` the quest and run it comes from. What came out: `${itemAnswer}` the item's answer — the main prompt's, or for a walk or repetitions one `### <todo id | Repetition n>` block each — cut at 4,000 characters with a note naming the item and where to read the rest (the Prompt Queue editor, tomAi_listQueue with includeSent), `(no answer)` when there is none; `${itemTitle}` the first line of the item's prompt; `${itemTodos}` the todos a walk ran (else the todo the item names), each `<id> (<status now>)`. They are filled when the notification is queued and escaped, so an answer that quotes `${…}` reaches the model as written.
- `doneNotificationQuest`: The quest the done notification is posted to. Another quest: it goes into that quest's inbox (as tomAi_sendItemToQuest writes it) and is queued there with that queue's defaults (profile, session), its `from` naming this quest and run; the item's "pause after this" and a temporary session stay here. With no window of that quest running, it waits in the inbox until one starts, and the item records `doneNotificationPosted` (`{quest, run, file, waiting, at}`), which the queue editor shows in the item's header. Default and this quest: queued here. An unknown quest is refused; `''` resets (update).
- `doneNotificationRun`: The process run the done notification is queued in: its lane, its sessions `<session>@<run>` (the item's session's base name in that run). Default: the item's run in this quest (the notification then also inherits a running Proceed's position), `default` in another quest. A run the target quest does not have is refused; `''` resets (update).
- `run`: The process run of the quest the item belongs to (tomAi_listProcessRuns; an unknown one is refused). Default: the run of the Proceed prompt it is queued from, else the window's run. Its sessions are the run's (`<session>@<run>`); tomAi_listQueue shows each item's `run`.

### `tomAi_addQueuePrePrompt`

Append a pre-prompt to an existing staged/pending queue item. **Pre-prompts run BEFORE the main prompt**, in insertion order, each waiting for its own answer before the next fires. Use `tomAi_updateQueuePrePrompt` to add a `repeatCount` after creation. It runs with the item's profile; override per pre-prompt with `anthropicProfileId`. The answer carries `warning` when a stage of the item runs on an Anthropic profile whose configuration uses the direct API and whose key variable is not in this VS Code's environment: every send of that stage would fail. The item is kept; pick another profile (an Agent SDK one) or have the key set and VS Code restarted.

### `tomAi_needsAttention`

Put what the user must **do** into the Q&A editor's Needs attention tab: a command only he can run, something waiting on him, a todo to queue. The item stays until it is done or dismissed. Every window of this machine lists it, and USER NOTIFICATIONS gets one `attention` row for it. The items live in the machine-wide store `~/.tom/attention/`, which scripts write too; the format and the rules for scripts are in [needs_attention_store.md](needs_attention_store.md).

What goes where: `tomAi_notifyUser` tells the user something in passing (toast, Telegram, status bar) and leaves nothing to act on; `tomAi_askUser` asks a question in the turn; `tomAi_answerUser` answers the user's own question; `tomAi_needsAttention` is for what he must act on.

| Argument | Meaning |
| --- | --- |
| `op` | `post` (default), `list`, `get`, `close`. |
| `title` | post: what needs the user, one line (required). |
| `text` | post: the details, Markdown. |
| `mode` | post: `notify` (default) answers at once; `wait` blocks until the user clicks an action or dismisses the item, then closes it. No deadline unless `timeoutMinutes`. While it waits the item is a question of the Q&A editor's Questions tab (not in the Needs attention tab), and the run it names (the caller's quest and run) shows *waiting for user* in RUNS and `tomAi_getQuestWindowStatus`; the queue item shows it waits for the user, its indicator opens the Questions tab. |
| `actions` | post: the buttons, `{id, label, kind, ...}` — the Q&A editor's one action set (see *The Q&A editor's entry actions* below): `answer` (only tells you which was clicked), `run` (`command`, `cwd`, `shell`: run in a terminal of the window clicked), `copy` (`command` to the clipboard: for `sudo` or another host), `queueTodo` (`todo` as `<quest>/<id>`), `sendPrompt` (`prompt`, `quest`, `run`: the quest, and the run preselected when the user picks the run and session on the click; default the caller's), `sendToQuestMaster`, `suggestTodo`, `fileIntoGroup`. The id `dismiss` is reserved. The editor adds its own **Create todo…** (a todo prefilled from the item, edited, filed with Add todo's pickers; the item closed, or kept open, with the todo's id in its `todos`) and, to an item of a quest, **Send to quest master…**; they act without answering the item. |
| `timeoutMinutes` | post with `wait`: give up after this many minutes; the item is closed. |
| `id` | get / close: the item. |
| `includeClosed` | list: the closed items too. |

Answers: post `{ok, id, mode}` (refused `incompleteRecord` when the todo record of a `suggestTodo` / `fileIntoGroup` action would not be created in its quest); a wait `{ok, id, answered: {action, label, kind, at, by: {window, host}}}`, `{dismissed: true}`, `{closed: true}` (closed by someone else) or `{timedOut: true}`; list `{count, items}` (each with its source, actions and answer); get the item with its text, actions and answer; close `{closed: true}` (`alreadyClosed` the second time). Refused: `invalidOp`, `missingTitle`, `invalidItem` (the action's problem, e.g. a `run` without `command`), `invalidTimeout`, `missingId`, `unknownItem`.

The item's source is the caller's host, quest and run, with `script: tomAi_needsAttention`. The store belongs to one machine: the item is listed in the windows of the host the call runs on.

The tool is always on, whatever the role type, and in the core set that is never deferred: the shared rules (`reporting_to_the_user.md`) tell every prompt to put what the user must act on here. It is allowed in plan mode.

### The Q&A editor's entry actions (`actions`)

Every kind of entry of the Q&A editor carries one set of actions: an answer (`tomAi_answerUser`), an open question (`tomAi_askUser`), a decision of a todo (`decisions[].actions` of `tomAi_createQuestTodo` / `tomAi_updateQuestTodo`, shown under the decision in the Decisions tab), a suggested todo (`tomAi_suggestTodo`) and a Needs-attention item (`tomAi_needsAttention`, scripts writing the store). The agent attaches them with the `actions` argument, `[{id, label, kind, ...}]` (at most 8; ids letters, digits, `.`, `_`, `-`, unique in the entry, never `dismiss`). Each is a button on the entry; every queuing action asks its target through the shared pickers where the user clicks, the action's (else the entry's) quest and run preselected, and a dismissed picker queues and records nothing.

| `kind` | Fields | A click |
| --- | --- | --- |
| `suggestTodo` | `record` (the complete todo record, as `tomAi_createQuestTodo` takes it), `quest?`, `file?` | Add todo's pickers: its id, then where it goes; filed as the entry's agent filed it. |
| `fileIntoGroup` | `record`, `quest?`, `group?` | The same, into the group todo `group`, else the group todo the user picks. |
| `queueTodo` | `todo` (`<quest>/<id>`), `run?`, `position?` | The todo panel's flow: quest, run, session; a group todo as a GROUP item. The todo's quest preselected, the entry's run when the entry is of that quest; the place `position`, else the todo panels' queue-place switch. |
| `sendPrompt` | `prompt`, `quest?`, `run?`, `position?` | Send to default (Enter) or quest → run → session → place (end, top, next; `position` preselected). |
| `sendToQuestMaster` | `prompt`, `quest?`, `position?` | As `sendPrompt`, the quest's `quest-master` run the default. |
| `answer` | — | An answering choice: a Needs-attention item records it (its script acts on it); an open question is answered with the label; a decision gets the label written as its `decision` (the todo's status is left alone). An answer given (`tomAi_answerUser`) and a suggested todo have nothing to answer: there `answer` is refused. |
| `run` | `command`, `cwd?`, `shell?` | Runs the command in a terminal of the window clicked. |
| `copy` | `command` | Copies the command to the clipboard. |

`position` is `end` (default), `top` or `next`. A decision's `actions` that do not read refuse the create or update (`decisions[<i>].actions: …`); every reader and writer of the todo keeps them (the todo panel's form, the Decisions tab's field, Answer done). A `record` is checked when the tool is called, in the action's quest (default the entry's), as `tomAi_createQuestTodo` checks a create; one that would be refused refuses the call. The editor adds its own actions beside the agent's: **Send to quest master…** on every entry of a quest (a prompt quoting the entry), **Queue todo…** on a todo waiting for decisions, **File into group…** on a suggested todo (filing it marks the suggestion added), **Create todo…** on a Needs-attention item. A `sendToQuestMaster` action — the agent's and the editor's — first asks the user's instruction (optional), written above the prompt as *The user's instruction*. Every `suggestTodo` / `fileIntoGroup` button has an **… and queue** companion: the todo is filed as the action files it, then a queued walk that reaches it (its id group's `<prefix>*` walk, a GROUP item over a group todo listing it) takes it, else it is queued as a TODO item where the user picks. The action set itself is unchanged.

### `tomAi_answerUser`

Give the user an answer without waiting. A prompt often asks for work and also asks questions; an answer written into the reply ends up in the trail, where the items that run afterwards bury it. With `tomAi_answerUser` the agent hands the answer over as soon as it has it and goes on with its turn: the call returns at once. Call it once per question. To ask the user something, use `tomAi_askUser`.

| Argument | Meaning |
| --- | --- |
| `title` | The question in a few words; the list shows it. Required. |
| `answer` | The answer, Markdown. Required. |
| `question` | The user's question, quoted. |
| `suggestedPrompts` | `[{label, text}]`: prompts to continue with. The user queues one with **Send…** (or its button beside Send prompt), picking the run and session of the answer's quest (the answer's run preselected), or copies it with **Copy**; the tool queues nothing. `label` defaults to the text's first line. |
| `suggestedTodos` | `[{quest?, todo, file?}]`: todos the user may add with one click. `todo` is the **complete** record as `tomAi_createQuestTodo` takes it (id from `tomAi_generateIdPrefix`, description, title, status, decisions, references …); `quest` defaults to the window's quest, `file` to the quest's own todo file. |
| `actions` | More buttons on the answer: the entry actions above. A `record` that would not be created refuses the whole call, as an incomplete suggested todo does. The result counts them (`actions`). |
| `replaces` | The id of an earlier answer this one replaces — what a **Give me more details** prompt asks for. The new answer is stored; the old one leaves this machine's store (the journal and the Q&A trail keep both). The result says `replaces` and `replaced` (false when it was not stored here). |

**Decisions in an answer.** Write each decision into `answer` as a question block in the review syntax the ask tools and the MD Browser read: `> **❓ <ID> — <topic>:** <question>`, the options `> - (a) …` (the recommended one bold, `> - **(b)** …`), `> *Recommendation:* (b) — why`, and the answer taken, `> **Answer (<who>):** (b) — why and what was done` (the night mode aspect's `ND-…` blocks: `> **Answer (night mode, agent):**`), or `> **Answer:**` left empty for one still open. The Q&A page shows each block's options as buttons (the answer taken marked) with a text field; under every answer the user's words, **Send prompt** (the template `answer-tool-template`: the pick per block, the words and the answer, queued into the answer's run) and **Give me more details** (`answer-more-details`: explain each option in full and call `tomAi_answerUser` again with `replaces`).

Every suggested todo is checked as `tomAi_createQuestTodo` checks a create (id and description present, the id accepted by the todo schema and not in the quest, references as objects, `blocked_until`, `repeat`, `on_done`), and an id may not be suggested twice for one quest. One suggestion that is not complete refuses the whole call — `{ok: false, error, problems: [...]}`, each problem naming its entry — and nothing is stored. A suggested todo is **not created** by the call: what a prompt asks to be filed, the agent files with `tomAi_createQuestTodo` itself.

The answer `{ok: true, id, stored: true, suggestedPrompts, suggestedTodos, note}` (with `replaces`: also `replaces`, `replaced`) says only that it is stored. The answer is recorded with the window, quest, run, session and queue item of the call, and with the caller's `filed_by`, which a todo added from it gets.

**Where the user finds it.** The answer is written to the quest's Q&A journal (`qa.<host>.<quest>.md`: the title, the question, the answer, the suggested prompts and todos by name). The Q&A page (`@T: Q&A`, `tomAi.showAnswers`; also in Extension Tools and the Status Page's overview) lists it in its Questions tab with the other journal entries, newest first, and shows the selected one on the right: the question, the rendered answer, the suggested todos (**Show record**, **Add todo**; an added one shows its id and cannot be added twice) and the suggested prompts (**Copy**). The page opens beside the user's work when an answer arrives, without taking the focus; a stored answer is read once it is in view in the focused page, and **Mark as unread** keeps it unread until another entry is selected. Each answer is also a row of USER NOTIFICATIONS (and an *Answers you* event in NOTIFICATIONS); a click on the row opens it in the page.

**Storage.** One JSON file per answer in the extension's global storage, in a folder per real `_ai` path (`<globalStorage>/answers/<hash>/`): every window whose quests share that `_ai` folder sees the same answers, nothing is written into `_ai` or git, and answers stay on the machine they were given on. Answers are kept until deleted — one answer, **Delete read**, or **Delete all** (asks first). Past 500 stored answers the window offers, at most once an hour, to delete the 100 oldest, the 200 oldest, those older than 7 days or older than 30 days.

The tool is always on (whatever the role), in the core set, and allowed in plan mode: it changes nothing in the workspace.

### `tomAi_getWorkspaceInfo`

Workspace context as JSON: `workspaceName`, `workspaceFile`, `workspaceFolders` (index, name, path), `quest` (the active quest id, `''` when none), `git` (`{branch, commit, dirty, remote}`, null when the workspace is not a repository), `build` (the build this window runs and the one installed, `running` / `installed`, each `{commit, dirty, builtAt}`, with `reloadNeeded: true` when a newer build is installed — a live check of a new feature stops there and asks for a reload) and `dartBinaries` (this platform and, for `tom_bs` and `tomspecs`, `configured` / `bundled` / `missing`; the command tomAi.showDartBinariesHelp explains them). `includeGit: false` skips the git calls.

`include` adds parts, each only on request:

- `projects` — the project list as `tomAi_listProjects` answers it (the nested buildkit workspaces below the workspace folder merged in), with `projectsSource`; `projectsFallback` when buildkit did not list the workspace folder and the JavaScript port did; `projectsNested` when there are nested workspaces, each `{root, count, discoveredFrom, binary | fallback}` or `{root, error}`; `projects: null` with `projectsError` when nothing listed the workspace folder. Large in a big workspace: `tomAi_listProjects` narrows it.
- `layout` — the window's layout: root, workspace folder, standalone, `aiRoot`, config layers, guideline folders, overrides, `aiMissing`.
- `workspaceFolders` — `workspaceFolderScan`: the root's workspace folders, relative to it; cached per window, `refresh: true` scans again.
- `quests` — each quest's recorded workspace folder and the `_ai/workspaces/` lists naming it (`listedBy`).
- `repos` — the root's `repos.yaml`, a map of the tree for finding one's way around: `{file, root, count, repositories, skipped?}`. `root` is the root repository, `{path: ".", url, branch, description, cloned: true, absolutePath}`; each repository `{path, name, kind, url, branch?, pin?, description?, cloned, workspaceFolder?, workspace?, present?}` as `tomAi_listRepositories` answers it (the composed view) (unfiltered, without projects), `cloned` whether its folder exists on this machine. `repos: null` without repos.yaml or without a workspace; `{file, error}` when the file does not parse or has no `repos:` list.

An unknown part is refused (`{ok: false, error}` naming the known ones).

### `tomAi_waitFor`

A turn says it waits on something outside it and waits: `reason` (one line, shown on the queue item), `until` (an ISO date-time or `HH:MM` local) or `minutes`, at most 48 h, optional `details`. The call blocks; its queue run sends nothing else meanwhile. It answers `{ok, outcome, waited, message}`:

| `outcome` | What happened | What the agent does |
| --- | --- | --- |
| `elapsed` | The time came. | Goes on with the step it waited for. |
| `interrupted` | The user chose **Interrupt the wait and move on**. | Ends its turn with a note of what is still to do, and does not do the awaited step; the item steps back and is sent again later. |
| `message` | The user wrote to the waiting turn from its queue item (the wait panel's **Message** box, or Continue's **Message…**). | Reads `message` (his text), acts on it if it asks for something, then calls `tomAi_waitFor` again with the same reason and the `until` the answer names, to go on waiting. |
| `cancelled` | The prompt that waited ended (Stop, Resend, Skip). | Nothing: the turn is over. |

A `message` answer is `{ok: true, outcome: "message", message, waited, until, remaining, instruction}`: `until` is the wait's end as an ISO instant, `remaining` what is left of it (`none` when the message came just as the wait ran out — the agent then goes on with the awaited step), `instruction` says the same in words. The wait is not over; only the call returned, so the agent hears the user at once instead of when the time is up.

**A turn waiting for its own background work** is no tool call — the turn ended its answer while work it started still runs, and the queue waits. A message written from the item reaches it all the same: on the Agent SDK as another user message of the running query, on the direct API and Local LLM as the turn's next user message. It starts with a note that the background work still runs and the wait is not over; the agent answers and waits on.

### `tomAi_readyForReload`

The parking place of a **reload round**: the user pressed *Prepare all windows for reload* (the Prompt Queue's heading button, *@T: Prepare all windows for reload*). Every open window stops starting items, and each of its running prompts gets a message — into the running turn on the Agent SDK, with its next tool result on the direct API and a Local LLM — telling it to finish the tool call in hand and call this tool **instead of asking the user or starting anything long**.

- **`note`:** what the prompt was doing and what it will do next, in a line or two. The window's banner shows it beside the prompt, and the prompt gets it back after the reload.
- **It blocks, like `tomAi_askUser`:** the prompt is marked parked in the window's round; the window is **ready** once every running prompt of it is parked or waits (in an ask tool or `tomAi_waitFor`). The call is recorded on its queue item as an open ask, so the reload keeps the item running; the window that starts after the reload runs the call again, which answers at once.
- **Its answers:**

| `outcome` | When | What the agent does |
| --- | --- | --- |
| `reloaded` | After the reload (`message`: *The window was reloaded; continue where you left off*, with the note). | Goes on where it left off, in the same session and run. |
| `cancelled` | The user pressed *Cancel* or *Cancel here*. | Goes on where it left off: nothing was reloaded. |
| `notRequested` | No reload round is on in the window (answered at once, nothing blocks). | Goes on: the tool is only for a round, never a way to pause. |

A prompt that does not park within `reloadRound.stillWorkingMinutes` (default 10) is marked *still working* in the banner; the user waits or reloads anyway, and the prompt is then resumable from its item, as after any reload.

### `tomAi_askUser`

THE way to ask the user something and actually receive an answer. Whenever you need a decision, clarification, missing information, or approval from the user, call this tool — do NOT just write the question in your text reply, because that reply is not surfaced to the user as a prompt and nothing will answer it (the run will stall or you will be forced to guess). Syntax: call `tomAi_askUser` with `questions` (an array of 1–15 strings), an optional `title`, and an optional `timeoutMinutes`. Example: `{ "questions": ["Which database should I target?", "Is a destructive migration acceptable?"], "title": "Migration plan" }`. It pauses the prompt queue and **waits**: **BLOCKING** — the call does not return until the user answers (from the VS Code question panel OR from Telegram). This works the same for a prompt running in the prompt queue. By default it waits **indefinitely** — there is no deadline unless you set `timeoutMinutes`, so only set it when you genuinely have a sensible default to fall back on and would rather proceed than stall. The questions are numbered (1..n) for display; the user types a single free-form reply and that reply is returned to you **verbatim** as the tool result — structure your questions so a numbered, free-form answer makes sense. If a timeout does fire, the result is the configured fallback prompt instead (default: ask the model to follow its own recommendations). The fallback prompt and the longest wait are the quest's **Chat questions** settings, read in layers — the defaults, the quest's `config/extension_config.<quest>.yaml` (section `chatQuestions`, every host), this host's `chat-questions.<host>.<quest>.yaml` (a field there wins) — and edited per layer in the configuration editor or as a whole on the Status Page (this host's file). Only **one** ask may be in flight at a time (the queue is blocked on it). The question and its answer are logged to the quest's Q&A journal.

**One open ask per process run.** The slot is the calling turn's run (its queue item's, else the process position it runs as, else `default`): asks of different runs are open at the same time, each an entry of the Q&A editor's Questions tab (with its run; the asks of every window of the machine), and answered in any order; a second ask of the same run while its first is open is refused (`askUser error: … already pending — one open question per process run`). From Telegram, with several open, the reply names the run (`<run>: answer`).

**Choices.** `choices` adds buttons to the questions, each `{id, label, kind, target?, question?, selected?, edit?}`. A choice is placed where a `{{choice:<id>}}` marker stands in a question's text, else in a row under question `question` (1-based; default the last). Kinds: `answer` — the click **selects** it for its question (shown selected; a second click clears it, another answer choice of the question replaces it), and each question with answer choices gets a field for the user's own words. One answer per question, also when its buttons sit at different markers in its text. `selected: true` shows an answer choice selected when the panel opens (the recommended answer; at most one per question). `edit` is text put into the question's field when the choice is selected, so the user can edit it in place (a proposed answer). Selecting another choice, or clearing this one, takes the text out again unless the user changed it, and the field's text is sent as the question's words; nothing is sent until **Send answers**, which answers once with every question: `The answers, numbered like the questions:` then `1. chose "<label>" (id <id>[, answer: <target>])[ and wrote: <words>]`, `2. <words>` or `3. (no answer)`, and after a blank line what the user typed in the general box (`composeChoiceAnswers`; `readSingleAnswer` reads a one-question reply back); `move` — moves the quest's current process to `target`, written `step` (the current phase first, else the one phase that has it), `phase/step` or `phase/step/substep`: the extension makes the move on the click, as the PROCESS view does, and the answer says where the process is now (do not move it yourself); `branch` / `subprocess` — an entry of the current step's `branches:` / `subprocesses:` list: on the click the extension starts it as the PROCESS view does (the user picks what the step does when it ends; the list is checked again — an entry gone since the ask is refused —, the depth confirmation, the inputs the entry fills), and the answer says what started, with its inputs and follow-up, or why nothing started. Everything is checked when the ask is made: an unknown id in a marker, a position outside the current process (or no process set), a branch or subprocess the step does not list — the call answers `askUser error: …` and asks nothing. A `move` / `branch` / `subprocess` click answers at once: `The user clicked the choice "<label>" (id <id>, <kind>). …`. Without answer choices the panel answers with its text box. Telegram shows the choices' labels, the preselected one marked *(suggested)*. The Agent SDK's built-in `AskUserQuestion` takes the same `choices` beside its `questions`; with them (and interactive questions on) it goes to this question panel instead of the QuickPicks. Rules: `src/utils/askChoices.ts`.

**Prompts and Give me more details.** `prompts` `[{label, text}]` (at most 8; `label` defaults to the text's first line) adds buttons beside **Send answers** (**Submit answer** without answer choices): a click answers the ask exactly as that button does — the choices picked, the words typed — and queues `text` as a prompt after the turn, where the user picks on the click — **Send to default** (Enter: the asking queue item's quest, run and session), or another quest (its inbox), run and session (Escape answers nothing) —; the answer you get says so and names where (`(With this answer the user queued your prompt "<label>": it runs after this turn, in <where>.)`), so do not do its work in this turn. A prompt that cannot be queued is named in the answer and the ask is answered anyway. Every ask also has **Give me more details**: it answers with the template `ask-more-details` (the template store, `anthropic.userMessageTemplates`; placeholders `${askTitle}`, `${questions}`, `${userText}`) — the user's words and picks, and the request to explain each question in full (what it is about, every option, your recommendation) and call `tomAi_askUser` again with the explained questions. The buttons are the same in the Q&A editor, the queue item's ask panel and the stand-in of another window's ask. An answer of `tomAi_answerUser` has the non-blocking counterparts, **Send prompt** and **Give me more details**.

**Actions.** `actions` adds the entry actions above as buttons on the question in the Q&A editor, beside its card: a queuing one leaves the ask open; an `answer` one answers it with its label, as **Submit answer** with that text would. A list that does not read asks nothing (`askUser error: actions: …`).

**A window reload does not lose the ask.** While a queue item's turn waits in `tomAi_askUser`, `tomAi_askUserPicker` or `tomAi_askInMdBrowser`, the call (tool and input) is recorded on the item (`open-ask` in its entry file). A reload ends the turn, not the ask: the item stays `sending` (it is not reset to pending), the ask is shown again — the Q&A editor with the same questions and choices, the picker, the MD Browser with the same buttons — and the user's answer is sent into the item's session as the next prompt, continuing the conversation the interrupted turn ran in: it says the window was reloaded while you waited, quotes what you asked and gives the tool's answer, so you go on from where you were. A Resend, Skip or Stop meanwhile closes the restored ask; its answer is then not sent. An ask a live other window shows stays that window's. A send of the @CHAT panel works the same way: its ask comes back after the reload, and the answer goes out as a new chat send in the same session and run (the session resumes the conversation the turn ran in); its queue entry ends with a note saying so. Outside a queue item or chat send (a script) nothing is recorded.

**Answered from the queue item.** While a queue item's turn waits in an ask tool, the item shows an ask panel in the Prompt Queue editor: the questions with their choices and a text area (`tomAi_askUser`), the picker's items with *Other…* (`tomAi_askUserPicker`), the document's buttons and **Show document** (`tomAi_askInMdBrowser`). An answer given there is the answer the Q&A editor, the QuickPick or the MD Browser bar would give — the same text, the choices composed the same way — and the ask closes everywhere. The tools' answers do not differ by where the user answered.

### `tomAi_askUserPicker`

Show a VS Code QuickPick and let the user choose one or more items. An "Other…" entry is appended to your list automatically — do NOT add one yourself. Taking it opens a free-text box, so the user can always answer in their own words; the entry never filters away, and typing an answer that matches no item and pressing Enter submits it directly. Consequence: `selected.value` may be text that is not among the `items` you offered (for a free-text answer `label` and `value` are both the typed text). Never assume the answer is one of your options. **BLOCKING** — awaits the user, and by default waits **indefinitely**; this works the same for a prompt running in the prompt queue. Set the optional `timeoutMinutes` to give up after a while and continue on your own — only do that when you have a sensible default to fall back on. `ignoreFocusOut: true` is set (clicking outside does NOT cancel). Items may be plain strings (label = value) or objects `{label, description?, detail?, value?}` (when `value` is omitted it falls back to `label`). Response: `{ok, dismissed, timedOut, multiSelect, selected}`. Shape of `selected`: (1) `canPickMany: false` (default) and user picked → `selected: {label, value}`; (2) `canPickMany: true` and user pressed OK → `selected: [{label, value}, ...]` (array — possibly empty, which is distinct from dismissal); (3) cancelled (Escape) → `selected: null` with `dismissed: true`; (4) deadline elapsed → `selected: null` with `timedOut: true`. Treat (3) and (4) differently: dismissed means the user saw the question and declined, timed out means nobody was there. `matchOnDescription` controls whether the typed filter matches against the description column too (default true). The question and its answer are logged to the quest's Q&A journal.

### `tomAi_askInMdBrowser`

Ask the user through a document. Write the Markdown file first (a questionnaire, a set of choices, a confirmation, review results), then call `tomAi_askInMdBrowser` with `filePath` (a `.md` file inside the workspace), `buttons` (1–8 `{id, label}`, e.g. `[{"id": "continue", "label": "Continue"}, {"id": "cancel", "label": "Cancel"}]`), and optionally `title` (a line beside the buttons), `keepFile` (the initial state of the *Keep this file* checkbox, default `true`) and `timeoutMinutes`. The file opens in the MD Browser — a static panel already showing it is reused — with the buttons and the checkbox in a bar above the action bar; the first button is the primary one. **BLOCKING** like `tomAi_askUser`: the call returns when a button is clicked, so a prompt in the queue holds there; by default it waits **indefinitely** (`timeoutMinutes`, capped by the user's *maximum wait*, sets a deadline). Only **one** such ask is open at a time; a second call meanwhile is refused with an error. The answer is `{button, label, keepFile, fileDeleted, file, panelId}`: `button` is the id clicked; it is `null` with `timedOut: true`, `closed: true` (the user closed the panel) or `cancelled: true`. When the checkbox is unchecked as the flow goes on — a click, the timeout, the panel closed — the file is deleted and its panel closed (`fileDeleted: true`); otherwise the panel stays open with the answer in place of the bar. What the user wrote into the document meanwhile (answers in the MD Browser) is in the file: read it after the answer. **Finish review round:** `finishReviewRound: true` adds the button `finish` (*Finish review round*; `buttons` may then be left out). It is offered only while the quest's process is at a review — a user-action step — or while the step running now (whose closing item is asking) leads to one; otherwise the call is refused, and the document is to be opened with `tomAi_openInMdBrowser` instead. The click is the extension's: it closes that panel only (other panels stay), completes the running step if the review has not started yet, confirms the review as Proceed does, then queues the next step's prompt — or opens the decision dialog when the next position is a decision (nothing queued), or queues nothing when the next step is the user's again. The answer carries `review` (`{ok, confirmed, next: queued | decision | userAction | finished, where, decided?}`) and a one-line `summary`; the agent reports it and moves nothing itself. A process step's prompt uses it through `${finish-review-round}`, the *Finish review round* Assist prompt (Status Page). Logic: `src/services/finishReviewRound.ts`. **Back to the decision:** `reopenDecision: true` adds one button per option of the decision the process is at — ids `decide-1`, `decide-2`, …, labelled as in the Decide… dialog (*Go on to …*, *Repeat …*, *Gate passed …*) — then the button `decide` (*Back to the decision*), only while the process is at a decision; the agent's own buttons may not use these ids. An option's click takes that choice as the dialog would (the answer names it in `decisionTaken`; the agent moves nothing); the click on `decide` opens the Decide… dialog again (`decisionReopened: true`). Either way the panel stays open with the answer in place of the bar. The decision helpers (Grill me / Explain a decision in the Decide… dialog, `src/services/decisionHelpers.ts`) show their advice note this way. **Which run:** Finish review round, the decision's choices and the gate decision check and move the process run of the prompt that asks (its queue item's run, else its Proceed's), whichever run the window shows: a closing item of run `collab` gets the button while `collab`'s step leads to a review, and the click moves `collab`. **The gate decision:** `gateDecision: true` is for a gate's own prompt. The decision after a gate only opens once the gate's prompt and every item it queued are done (the process-move marker), so `reopenDecision` cannot be offered there; `gateDecision` is offered while the step running now is the phase's gate and its marker leads to the decision (or while the process is at the gate's decision already), and refused otherwise with the reason — the agent then opens the document with `tomAi_openInMdBrowser` and the user decides in the PROCESS view. It adds one button per choice of that decision, ids `decide-1`, `decide-2`, …, labelled as in the Decide… dialog (*Gate passed — go on to …*, *Gate failed — back to …*, *Gate passed — finish the process*); not together with `reopenDecision`. A click ends the gate's step — its marker goes and its move is made, so the process is at the decision — and takes the choice as the dialog would; nothing waits on the queue. The document stays open with *Decided: …* in place of the bar (an unchecked file goes as usual). The answer carries `decisionTaken`, `gate` (`{ok, decided, gate, where}` or `{ok: false, error}`) and a one-line `summary`; the agent reports it, ends its answer and moves nothing itself. A gate's prompt uses it through `${gate-decision}`, the *Gate decision* Assist prompt (Status Page). Logic: `src/services/gateDecision.ts`. The question and its answer are logged to the quest's Q&A journal. Implementation: `src/tools/ask-in-md-browser-tool.ts` (the slot and the answer), the panel side in `src/handlers/markdownBrowser-handler.ts` (`mdBrowserAskDeps`), the bar in `media/markdownBrowser/askBar.js`.

### The release model in the todo tools

tom_todo_model 7's keys (collab_execution 01a_cex5; utils/todoReleaseModel.ts, the todo manager reads and writes them as plain values).

**Taken by `tomAi_createQuestTodo` and `tomAi_updateQuestTodo`** (replaced as a whole; `null`, `""` or `[]` removes one, except `resources: []`, which claims nothing and is kept):

| Argument | Holds |
| --- | --- |
| `work_analysis` | How the todo is done (Markdown); the description says what, the notes how it went. |
| `product` | The product the todo belongs to: a product id of the quest (`^[a-z][a-z0-9_]*$`). |
| `work_type` | On a group: the process that runs it when queued, or `none`. |
| `review` | `review`, `no_review` or `default`. |
| `revisioning_mode` | `main`, `releasebranch-strict` or `releasebranch-free`. |
| `guidelines_text` | A Markdown guideline sent after the aspect guidelines. |
| `origin_correlation_id`, `internal_correlation_id` | The issue links of a todo raised from an issue. |
| `remind_target`, `remind_prompt` | A reminder also delivered as a prompt to that quest and run. |
| `resources` | What the todo claims beside its packages, in the resource notation (`git://`, `git-release://`, `named://`; utils/todoResource.ts). An older form (`<owner>/<repository>[#<glob>]`, `github/…`, `ai:…`, `infra:…`) is written in the notation, never narrower, with a `warning` naming the mapping; a short form, a glob or a path that is not plain is refused. |
| `phases` | On an ordinary group: a list of non-empty lists of member ids. |
| `on_event` | `[{when, flow?, from?, to?, action?, quest?, run?, instructions?}]`: `when` `status`, `flow` or `member_added`; `action` `unblock`, `notify`, `dependency_update`; an event needs an action or instructions. `dependency_update` goes to the release that owns the dependency change the todo's `source` names (below); `instructions` go to `quest` / `run`; naming neither, to where the release routing sends them — an event item for the `release_master` of the todo's release (its lane `rel-…` while its process runs), else the quest's `quest-master` run (`multi_transport_prompt_queue_revised.md` § 4.26). A todo that becomes `failed` is routed the same way. |
| `spec` | The link into the specifications (`provider`, `form`: change / candidate / negotiation / fork / product, `interface`, `neededBy`, `changeItems`, `generated`; other keys kept). |
| `body_type`, `body` | A body beyond the description and its MIME type (`body` needs `body_type`). |
| `on_done.finished_prompt` | Sent right after the todo once it is completed, as a stage of the walk item that ran it (`finished: <todo>`), in its run and session; for a group the group end, the GROUP item's last stage. |
| `status: failed` | The work did not succeed: open, needs attention; a walk holds at it as at `decision-needed`. |

**The packages a todo touches** (`scope.projects`) are full project names, as `tomAi_listProjects` answers them; the retired `scope.project` (folded into `scope.projects` by the `_ai` format migration, version 16) is refused. `tomAi_createQuestTodo`, and `tomAi_updateQuestTodo` when it is passed `scope`, check each name against the project listing of the workspace folder the quest is bound to (its recorded folder, else the window's; the listing every window shares). The todo is always written; the answer's `warning` names each name the listing does not have (*not in the project listing of `<root>`*: a misspelling, or a repository not cloned on this machine) and each name it has more than once, with the candidates' paths (*names 2 projects … the todo claims all of them*). Without a listing nothing is checked.

**Refused, naming the tools that write them** (nothing written): `group_kind: release` / `release_phase`, `release`, `release_phase`, and a release todo's `phases` and `comprised_of` — its release phase todos — (the release-todo tools, `tomAi_createReleaseTodo` / `tomAi_updateReleaseTodo`); `change_item` (the release planning tools and the release-todo tools); `group_kind: candidates` / `change_set` (the candidates write path of release planning); `processes` (`tomAi_startProcess`, `tomAi_setProcessState`, `tomAi_setFlowStatus`); `ref` on an update. Also refused: a `review` / `revisioning_mode` outside its values (the old `featurebranch-*` included), a malformed `product`, `work_type`, `phases`, `on_event`, `spec.form` or `spec.changeItems`, a `body` without `body_type`. **Returned** by get (and by list where the summary has them): `processes`, `release`, `release_phase`, `change_item`, `group_kind`, `issue`.

**Reference entries.** `tomAi_createQuestTodo` with `todo: {id, ref: "<quest>/<id>"}` and nothing else creates one: refused with another field, an id other than the record's, a record that does not exist, a record that is itself a reference entry, or a record in the same quest. `tomAi_getQuestTodo` and `tomAi_listQuestTodos` answer the record's fields through it, marked `ref`, `recordQuest` (the quest the record lives in) and `refFindings` (`refDeleted`, `refStale`, `refMissing`, `refToRef`, each `<code>: <message>`; utils/todoResolver.ts, the TypeScript twin of tom_todo_model's `TomTodoResolver`). `tomAi_updateQuestTodo` on a reference entry is refused, naming the record to write instead. A queue walk that reaches a reference entry walks its record: the prompt carries the record, the claim and every write reach the record's file (the todo manager's `findTodoById` / `updateTodo` see through it, and so for a todo of another quest named `<quest>/<id>`); a `<prefix>*` walk includes the reference entries whose ids match. A GROUP item or process loop over a reference to another quest's **group** walks the members its record names in that quest as walked members, in the lane that queued it; the walk's done check, the group settle and the record's `on_event` run on that quest's records. Its members show as `<quest>/<id>` in the queue editor and in `tomAi_listQueue`'s `members`, and the item's todo id pattern names the reference (the todo panel's queued mark). Renames (`tomAi_renameQuestTodo`, `tomAi_renameTodoPrefix`) rewrite the reference entries to the renamed record in every quest and `phases` like `comprised_of`; `tomAi_transferTodos` points them at the record's new quest.

**Events.** Every write of a todo raises its `on_event` entries at one point, the todo writer's update notification: `status` (the core status changed; `from` / `to` narrow it), `flow` (a `processes` entry's status changed; `flow` names the process), `member_added` (a group got a member). `unblock` sets the todo's `on_done.todos` free, `notify` sends the event to the quest and run in `filed_by`, `instructions` are sent to the event's `quest` / `run` (naming only a quest: that quest and the run of the write; naming neither: where the release routing sends them). A todo that becomes `failed` raises the failure event, routed the same way; the user gets a USER NOTIFICATION (*Failed (replan it)*).

**The dependency update event (`dependency_update`).** A todo the dependency update filed carries `source: tomspecs:<spec-root>/releases/<version>/<product>.prm.tomspecs.yaml#DEP-<n>`. Its `dependency_update` action queues one event item for the `release_master` of that release — the release run `rel-<product>-<major>_<minor>_<patch>` of the quest that owns the product while its process runs, else that quest's `quest-master` run; with no window of that quest open, the item goes into the quest's inbox. It goes to the owner's release only, even when the todo also sits in a group of another release. Events on several todos of one `PRM` that reach the run before its item is sent are one item listing every todo (a todo listed again with its latest change). The item runs `tomAi_syncDependencies` with `askProposals: true`. Raised in the quest whose todo file was written, at the write; nothing is scheduled.

**Walks.** A walk holds at a `failed` todo as at `decision-needed` (the item waits in `decision-needed`; it goes on once the todo is replanned to `not-started` or `cancelled`). A GROUP walk of a group inside a release todo (directly, or through a release phase todo) sets the chat variables `release` (`<product>@<version>`) and `releaseTodoId` (`<quest>/<id>`) while its members run, and puts them back after.

### `tomAi_createQuestTodo`

Create a new persistent quest todo in a YAML file. **There are NO auto-id rules** — the model picks `todo.id` (convention: lowercase, hyphen-separated, stable, e.g. `add-auth-flow`). An id the todo schema's id pattern (`_ai/schemas/yaml/todo.schema.json`) refuses is refused with `ok: false` naming the rule; every other path that creates or renames an id (the todo panel's rename, Rename group and move with renumbering, tomAi_renameQuestTodo, tomAi_renameTodoPrefix) checks the same pattern, read from the schema. Collisions are rejected with a pointer to `tomAi_updateQuestTodo`. **A reused id STEM is WARNED about, not rejected**: creating `scc5_aict-x` while `scc5_agnd-y` exists in the same quest succeeds and returns a `warning` field naming the others, because a `scc5*` iteration then dispatches both. Read it — it usually means a batch restarted its numbering and should be renumbered before work is dispatched by prefix. Ids with no `<stem><number>_<datecode>` shape are not checked. `file` defaults to the persistent `todos.<questId>.todo.yaml`; pass a different `*.todo.yaml` filename to target a per-topic file. **Status enum**: `not-started` (default) / `in-progress` / `blocked` / `decision-needed` / `completed` / `cancelled`. **Priority enum**: `low` / `medium` / `high` / `critical`. **Before creating a todo, work out what the user still has to decide**: list each open question in `decisions` (`summary` + `decision_needed`, leaving `decision` empty) and set `status: "decision-needed"` instead of `not-started`, so nobody starts the todo on a guess (a todo filed with an open decision and no status, `not-started` or `in-progress` is filed as `decision-needed` anyway). Optional fields (`scope`, `references`, `dependencies`, `blocked_by`, `notes`) are persisted verbatim. Each `references` entry is an OBJECT, the shape the schema defines: `{path}` for a workspace file, `{url}` for a link or `{description}` for a note, optionally with `type` and `lines`. A bare string is rejected with `ok: false` (send `{"path": "…"}` instead). YAML formatting in existing files is preserved across the create. **`ok: true` is verified, not assumed**: the file is re-read after the write, the id confirmed present AND every field you sent confirmed readable back, so a write lost to another writer of the same file — or a field this code path does not persist — comes back as `ok: false` naming what differs, instead of a success response for data that is on no disk anywhere. You do not need to grep the YAML afterwards to check it landed. **Dates are dates:** `completed_date` (and every other date field of the schema) is written as YYYY-MM-DD; a timestamp is accepted and written as the date it names, anything else is refused with nothing written. `created` / `updated` are stamped by the writer (local date). The Worktracker orchestration fields `execution_role`, `qa_role`, `orchestration_role`, `bundle_id`, `derived_from`, `feedback_source` (optional strings) are written, read back and kept by updates that do not name them. `due` (YYYY-MM-DD, `""` removes it) is the target date: past it an open todo is overdue, on it the user gets one reminder; another date removes `due_reminded` (the record of that reminder, written by the extension), so the new date is reminded too. `user_action: true` marks a todo that is the user's to do: a `<prefix>*` queue walk passes it and goes on with the next todo. `blocked_until` lists publish conditions (`<package> >= <x.y.z>`) that keep a blocked todo blocked until pub.dev has the release; an entry in another form is refused with nothing written. `estimate` (an ISO-8601 duration), `claim_hold` and `claim_free` (flags, written only as `true`) are checked as the todo panel's save checks them: a bad estimate or a flag that is no boolean is refused with nothing written; on update `""` / false removes them. `author` (who created the todo) is set on create only.

Status `group` makes the todo a **todo group**: `todo.comprised_of` lists its members (ids of this quest, `<quest>/<id>` of another). The group completes by itself once every member is completed or cancelled and returns to `group` when one is reopened; a `<prefix>*` walk passes it. `part_of` (a member's groups) is derived and refused as input, like `blocking`.

**Arguments:**

- `todo.on_done`: What happens when the todo is completed. `todos`: the targets (a bare id in this quest, `<quest>/<id>` in another). `action`: `unblock` and `notify` (absent: none). `instructions`, `quest` / `run` (where the instructions go; unset: this quest and the run the todo is completed in, in another quest its `default` run), `notify_prompt`, `report_to` (`path#section`). Refused with nothing written: an unknown key or action (the retired `queue` and `none` with what exists), `unblock` without `todos`, and an `unblock` target that exists in none of its quest's todo files (archived and deleted included). Nothing is written into the targets while the todo is open. When the todo is completed the extension carries it out: `unblock` sets each waiting target free (`group` for a group todo, else `not-started`, `decision-needed` with an open decision) whatever else it waits for, its `blocked_by` untouched; the done notification (`notify_prompt`; without one the configured template when the todo panel that queued it had its Done notification box on, or with `notify`) goes next into the run and session that queued the todo — the queue item's `queuedBy`, another quest through its inbox, none when nobody is recorded — or with `notify` to the quest and run in `filed_by`; `instructions` are sent next to `quest` / `run` with a header naming the todo and its answer. In a walk once its answer is written, a group when its last member completes, a repeated todo on every completion. Done and in-progress targets are passed over, deleted or missing ones noted on the todo.
- `filed_by` is written by the tool from the call's context and refused when passed: the window's quest (or, for an item another quest sent, the sender's quest and run), the run from the session's `@<run>` (else the call's run, else `default`), the session, the todo the queue walk has claimed, the queue item whose turn filed it (`item`; a chat send runs as its chat item), the time with its offset. A resend of an item lists the todos whose `filed_by.item` names it before it files anything, so it files nothing twice.
- `todo.decisions`: Decisions the user has to make before this todo can be started. Pair with `status: "decision-needed"` while any `decision` is still empty.
- `todo.decisions[].decision_needed`: The full question, its context and the options.
- `todo.decisions[].decision`: What the user decided. Leave out until they've answered.
- `todo.references[].type`: Reference type, e.g. file, url, doc.
- `todo.references[].path`: Workspace-relative file path.
- `todo.references[].url`: External URL.
- `todo.references[].description`: What the reference contains.
- `todo.references[].lines`: Line range or location hint, e.g. '45-60'.
- `todo.completed_date`: A date, YYYY-MM-DD. A timestamp is accepted and written as the date it names (2026-10-20T12:37:25+0200 → 2026-10-20); anything else is refused.
- `todo.execution_role`: The role that carries the todo out when execution is agent-driven (Worktracker).
- `todo.qa_role`: The role that checks the todo's result (Worktracker).
- `todo.orchestration_role`: The role that orchestrates the execution bundle the todo belongs to (Worktracker).
- `todo.bundle_id`: The execution bundle the todo is grouped into (Worktracker).
- `todo.derived_from`: The todo this one was derived from (Worktracker).
- `todo.feedback_source`: The feedback that raised this todo (Worktracker).
- `todo.user_action`: true: the todo is the user's to do (a review, an answer, a look at a screen). A `<prefix>*` queue walk passes it instead of sending it to an agent, and the todo panel marks it 👤. false removes the mark.
- `todo.blocked_until`: Publish conditions that block the todo, each `<package> >= <x.y.z>` (or `>`): met when pub.dev's latest release satisfies it. Keep the prose in `notes`. [] removes the field.
- `todo.estimate`: The effort estimate as an ISO-8601 duration (e.g. `PT2H30M`, `P1D`); used for slot sizing, required for a small todo tagged to a milestone. A value that is no duration is refused with nothing written.
- `todo.claim_hold`: true: the queue holds this todo's claims for its group (`hold: group`) across the following stages of the same walk item, until a `claim_free` todo is completed or the item ends. A flag that is no boolean is refused.
- `todo.claim_free`: true: when this todo is completed, the queue releases everything its group holds. A flag that is no boolean is refused.
- `todo.leases`: A group todo's leases: `whole-group` holds every member's resources (the group's needs, their fallbacks included) for the whole walk; unset (`per-member`, the default) each member claims its own while it runs, the group itself only what it names. Another value is refused.
- `todo.ordered`: true: a group todo whose order matters — its walk never runs a later member while an earlier one waits for a lease (the default skips ahead to a member whose resources are free, within the current phase, and comes back before the group ends). A flag that is no boolean is refused.
- `todo.author`: Who created the todo, recorded when it is written; distinct from `completed_by`. Set on create only: `tomAi_updateQuestTodo` refuses it.

### `tomAi_planChangeSet`

Plans a release's change set (`release`, `<product>@<version>`; § 4.23e), all or nothing: every item is checked before anything is written, and one refusal writes nothing (`code: refused`, the `items` naming each refusal).

- **`add: [{todo, category?}]`:** the candidate (an id of the product's quest, a pointer's id, or the record `<quest>/<id>`), its category the given one, else the candidate's (`B` by default). A take checks: the release's kind takes the category (`kindRefusesCategory`); a category C feature is not blocked (`featureBlocked`, naming its `blocked_by`); it is in no change set (`inChangeSet`, `inOtherRelease`) and no change item; its candidate flow is `accepted` (`notAccepted`); the release is not released or withdrawn (`releaseClosed`) nor the initial development (`initialDevelopment`). A stage or deferred group stands for its open features, each its own category C item; a single feature can still be taken out again.
  - **Your take:** in a release in work the `PRM` item `taken` (`:spec-change-set` add with the todo, category, title, source — request, issue, feature, team — and the links to the Blueprint's features, requirements and stages its `source` and its stage group name) and `change_item`, the todo moved into the change-set group; in a planned release the todo moved into the change-set group; for a product without a specification moved, with a counted `CHI-ITEM-<n>`.
  - **An agent's add:** in a release in work the `PRM` item `proposed` (with `change_item`, in the change set); otherwise `proposedFor: <release>` in the candidate flow's data, shown as a proposal card in RELEASE PLANNING.
- **`remove: [{todo, reason?}]`:** while the item is `proposed` or `taken` both sides are reversed (`removed`): the `PRM` item removed, `change_item` cleared, the todo back in the group it came from (its stage group, else the candidates group). From `specified` on it is a **drop** (`reason` required): the agent's call asks you; you decided it, the item is `dropped` in the `PRM`, the todo returns to the candidates group and the reason goes to its notes; undecided, `needsUser`. An agent's proposal for a planned release is withdrawn (`proposalWithdrawn`).
- **`move: [{todo, to, reason?}]`:** to a planned release (`to`) of the same product (a release in work takes it with `add`: `targetInWork`). While `proposed` or `taken` the `PRM` item is removed; from `specified` on it is the `PRM`'s `move` (with `reason`, your decision as for a drop); the todo goes into the later release's change-set group (created when missing), `change_item` cleared (a product without a specification: counted for the later release).
- **`confirm: [todo]`:** the proposals for the release (a `proposed` `PRM` item, or `proposedFor`): an agent's call asks you which to take (`tomAi_askUserPicker`, no timeout; the rest `declined`); taken, the `PRM` item is `take`n, or the todo moves into the change set. Anything else is `notProposed`.
- **The order of the writes:** the command as a dry run (refusals answer per item; the new items' ids), then the todo side through the todo writers, then the command's write with the dry run's revision (`--expected-revision`); a failing write restores every todo and group the plan touched. A release in work without a change-set group gets one when the plan writes.
- **`materialiseChangeSet(release)`** (the service; the release start calls it): every member of the change-set group without a change item becomes a `taken` item and gets `change_item`; every `proposedFor` proposal a `proposed` item, its todo moved into the change set.

### `tomAi_syncSpecTodos`

Keeps a product's candidates group level with its specification's open scope: `tomspecs :spec-candidates-sync --blueprint <the folder's Solution Blueprint> --quests-root <the _ai quests folder> --quest <quest> --product <product> --root <Tom root> [--prm <each released PRM>] [--prm <the PRM of the release in work>] --plan-out <file> --json`, run in the product folder, and its plan applied through the candidates write path (`tomAi_proposeChangeItem`'s).

- **`product`** (its id, or `<product>@<quest>`) and **`release`**, the folder whose Solution Blueprint is read (a version or `<product>@<version>`; default the newest folder in work or released, a planned one passed over). The Blueprint is the document of the folder's `documents/` whose root is the Solution Blueprint; the product's released `PRM`s say what was delivered, and the `PRM` of its release in work (status `inWork`) what that release has taken.
- **What becomes a candidate:** every deferred feature, and every feature of the stage plan whose stage and itself no released `PRM` delivered — unless the release in work has it in its scope: its delivery record lists the feature with any status other than *Not in this release*, and such a feature is no candidate (a candidate it had before is cancelled with the note *in the scope of `<product>@<version>`, in work*). A deferred item linked to its feature (`DFSCP.feature`) gives that feature one candidate; a deferred item naming no feature of the Blueprint is the finding `unknownFeature`. One group per stage and one for every deferred feature, inside the candidates group (`group_kind: candidates`, created on first use), found again by their `source` (`tomspecs:<blueprint>#<stage>` / the deferred list, `#DFSCP-DEFE-LST`); each group is written with the `source`, title and description the plan gives, so the next sync finds it as planned and plans nothing for it. A candidate is created in `candidates.<quest>.todo.yaml` with an id `<stem><n>_<date code>-<feature>` (the stem `<product>cand`, e.g. `uamcand`), `source: tomspecs:<blueprint>#<feature>`, `product`, the candidate flow `candidate@<product>` at `accepted` with category C, and `blocked_by` the generated todos of the dependency changes it waits for (then `blocked`).
- **As the specification changes:** a changed feature updates its candidate's title and description (and `source` for a Blueprint of the next folder); a feature whose stage changed moves to that stage's group; a feature removed, out of the stage plan or delivered gets its candidate cancelled with a note (`Cancelled by the candidates sync: …`), never deleted; `blocked_by` follows the dependency changes. A second sync on an unchanged specification does nothing.
- **A taken candidate is never touched:** a todo with a `change_item`, or a member of a group with one (a stage taken with its group), is left as it is whatever the plan says, and named in `left`.
- **Answer:** `{ok, product, release, blueprint, releasedPrms, inWorkPrms, groups: [{key, todo, created}], created, updated, moved, cancelled, left, errors, findings, note?}` — `findings` the command's (`unfiledDependency`, `unknownStage`, `duplicateCandidate`, `unknownFeature`); `errors` an operation that failed (the others go on; the next sync plans it again; `ok` false). `dryRun` answers the plan and writes nothing. Refused: `unknownProduct`, `noSpecification` (no product folder), `productMismatch`, `unknownRelease`, `noRelease` (none in work or released), `noBlueprint`, `planInvalid`, and the command's (`notBlueprint`, `prmInvalid`, …).
- **Who calls it:** RELEASE PLANNING's *Sync from specification*, and the tom_specs process: the release run's step 03 Planning before it checks the change set, and the post-gate R4 Tag, Merge and Hand Over once the `PRM` is `released` (their shared prompts `_ai/processes/_prompts/tom_specs_release_planning.md` and `tom_specs_release_handover.md`). Both report the answer and file an `unfiledDependency` with `tomAi_fileDependencyChanges`.

### `tomAi_createReleaseFolder`

A release folder created from its base release's folder: `tomspecs :spec-release-create --to <product folder>/releases/<version> [--from <product folder>/releases/<base>] --releases <product folder>/releases --product <product> --version <version> --kind <kind> [--line <line>] [--dry-run] --json`, run in the product folder (§ 4.23c). The command copies the base's documents with heading change ids stripped and the open state carried over, and writes the new `PRM`; the folder appears complete or not at all. The initial development (`kind: initial`) has no base; every other kind needs one, a released release.

**Refused before the run:** the convention's refusals (§ 4.23c); `releaseExists`; a base that does not exist (`unknownRelease` with `releases`); an unknown `kind`, a missing base for a kind other than `initial` (`usageError`). **The command refuses** a base not released, a version taken or not above the base, a release in work on the line (other than an emergency).

**Answer:** `{ok, outcome, release, folder, dryRun, result}` — `result` the command's JSON with workspace paths.

**Arguments:** `product` (default the quest's only product), `version` and `kind` (required), `line` (default `<major>.x`), `base`, `dryRun`.

### `tomAi_takeIn`

Takes another line's released release into a release in work (§ 4.23c): `tomspecs :spec-take-in --release <folder> --from <folder> --base <common base folder> [--impact <release>/impact/impact_set.yaml] --phase <n> --releases <product folder>/releases --report <release>/impact/take_in_<version>.md [--dry-run] --json`, run in the spec root.

- **The common base** is the newest release both base chains (the `PRM`s' `base`) reach; none is `noCommonBase`.
- **The phase** is the release todo's `tom_specs` position (`phase3-2` is Phase 3, before the start Phase 0). Past Phase 3 (Phase 4 on, the release and emergency phases) the take-in is refused with `pastPhase3`: the other line's items are replayed after this release instead (`tomAi_replay` with `owe`).
- **Refused before the run:** the convention's refusals (§ 4.23c), `productMismatch`, `releaseClosed` (the release is not in work), `notReleased` (`from` is not released). In a release's lane (`rel-…`) it writes; elsewhere it asks you first (`declined`, nothing run).
- **Answer:** `{ok, release, from, base, phase, report, result}` — `result` the command's JSON: the marks written, the conflicts `X-<n>` (decide them with `tomAi_specDecideConflicts`), the check findings, the overlap with the impact set; `alreadyTakenIn` when the version was taken in before.

### `tomAi_replay`

Replays another line's released release (`items`, `<product>@<version>`), in one of two ways:

- **`owe: true`:** `onto` is a release in work (else `notInWork`): `:spec-replay --owe --items <folder> --release <folder>` records in its `PRM` that it owes the replay; R4 of that release starts it. The release-tagged event (`doc/multi_transport_prompt_queue_revised.md` § 4.31) calls it for a release past Phase 3.
- **Otherwise** `onto` is a released release (else `notReleased`): `:spec-replay --items --onto --to <releases>/<next patch> --version <next patch> --releases [--select <items>]` creates the next free patch version on `onto`'s line (`x.y.z+1`, skipping folders that exist) with the replayed items `proposed`. Each replayed item gets a todo in the new release's change-set group (`candidates.<quest>.todo.yaml`, flow `accepted`, `change_item: <product>@<version>#CHI-ITEM-<n>`), and the `PRM` item names it (`todo`). The new release's planning finalises the items, and its run is the release start's (`tomAi_startRelease`).
- **Refused:** the convention's refusals, `productMismatch`, the command's own (`alreadyTakenIn`, `nothingToReplay`, …). In a release's lane it writes; elsewhere it asks you first (`declined`).
- **Answer:** `{ok, release, owed?, todos: [{item, changeItem, todo}], result}`.

### `tomAi_addDependencyChange`

Writes one dependency change into a release's `PRM` (`tom_specs_release_cycles.md`, the dependency changes: the section `DEPCH`, each entry a todo of item type `dependency-change`), then files it at once with `tomAi_fileDependencyChanges` for that entry.

- **The release** is `<product>@<version>` (§ 4.23c); a released or withdrawn release is refused (`releaseClosed`).
- **The entry:** the next `DEP-<n>` (one above the highest there), the todo fields beside `spec` — `title`, `description`, `status: not-started`, `priority`, `due`, `item_types: [dependency-change]` — and under `spec` the provider (`provider`: its id `PRV-PROV-<n>`, or its name in the `PRM`'s providers), `form` (default from the provider's kind: internalTomSpecs → `candidate`, internalOther → `change`, openSource → `fork`, externalInfluenceable → `negotiation`, externalProduct → `product`), `interface` (the document path of the interface in our specification), `neededBy` (`changeItems` of this release, `features` `FPE-…`, `stages` `STAGE-…`, `deferred` the Blueprint's deferred scope items that wait for the change `DFSCP-…` (dependency-change schema 1.5), `byContract` / `byImplementation` phases `phase1`…`phase8`; at least one) and `changeItems` (`<product>@<version>#CHI-ITEM-<n>`). Written with the TypeScript runtime's `setEmbedded`, checked against the dependency-change schema.
- **In a release in work** the write is release change marks (§ 4.23d): the section's heading change ids name `changeItems` (default: the run's chat variable `active-change-items`; neither: `noActiveChangeItem`), a changed text field is marked; a new entry is written plain inside the section. Outside one (planned, the initial development) it is written plain.
- **`neededBy.release`** (dependency-change schema 1.3): a later release of the same product that needs the entry, `<version>` or `<product>@<version>` (`tom_specs_release_cycles.md` §RCY-TIM-NXT), written into the entry's `neededBy`. The dependency check leaves such an entry out of this release's gate, the dependency update files it with no due date from this release's phases, and the later release's folder creation makes it its own. Another product's release, a release not after this one or a malformed one is refused (`usageError`).
- **Work that exists already** (`existing`: `["<quest>/<id>", …]`): the todos that already do the work — often in the provider's quest, filed before the release model and completed — are recorded for the entry instead of filing new todos. Each gets the entry's `source` (`tomspecs:<the PRM relative to the Tom root>#DEP-<n>`, as `:spec-dep-update` writes it), then `:spec-dep-update --applied` writes them into the entry's `spec.generated` and back-syncs its state: an entry whose todos are all completed is `available` (a `change` or `fork`; a `candidate` when the provider's release is released), and the double check finds the source back to the entry (no `depStateMismatch`). No plan is run and no todo is created or placed. A live or archived todo counts; refused before anything is written: a malformed or repeated reference (`usageError`), a todo that is missing, deleted or a pointer (`unknownTodo`), a todo that carries a `source` already (`sourceTaken`: one todo, one entry). A failed `--applied` run puts the sources back and takes the entry out of the `PRM` again (`entryRemoved`), so nothing is left that the next filing would file a second time.
- **Refused, nothing written:** `usageError` (a missing or malformed field; `todo.description` is required, as every `PRM` entry has one), `unknownProvider` (the providers listed), `unknownChangeItem` (a change item the change set does not have), `revisionConflict` (`expectedRevision`), `embeddedParse` (the section's block does not read), `readOnly`.
- **Answer:** `{ok, release, entry, provider, form, written, revision, prm, changeMarks?, filed, recorded?}` — `filed` the answer of `tomAi_fileDependencyChanges` for the entry (`ok` false when filing failed: the entry stays written and `tomAi_fileDependencyChanges` files it later); with `existing`, `filed` is null and `recorded` is `{ok, entry, source, todos, prmWrites, check}` (the check of the run after `--applied`), or on a failure `{ok: false, error, appliedError?, sourcesPutBack}`. `dryRun` writes and files nothing.

### `tomAi_fileDependencyChanges`

Files a release's dependency changes: `tomspecs :spec-dep-update --prm <PRM> --quests-root <the _ai quests folder> --owner-quest <the product's quest> --root <Tom root> [--blueprint <documents/*.sbp>] [--integration <documents/*.iis>] [--prm-set <the product's other open PRMs>] --plan-out <file> --json` (the run also writes the planning state into the `PRM`), then only the plan's `create` and `place` are applied, for `entries` (`DEP-<n>`; default every entry the plan files, the unfiled ones), and the created todos go back with `--applied`, which writes the entries' `spec.generated` and runs the update again. The plan and the record are scratch files beside the `PRM`, removed after the run.

- **Created** (DP: always in the owning product's quest): ids `<stem>_<n>_<date code>-<entry>-<role>` (the plan's stem per release, e.g. `uamdep110`; `<n>` the next number of that stem in the quest, archived and deleted ids counted; the date code of `tomAi_generateIdPrefix`), with `source`, `body` / `body_type`, `due`, `remind` / `reminders`, `user_action`, `on_event` and the processes each at its flow's start status (the owner's tracking flow first). A group (`status: group`) is written after its members, with `comprised_of` and its `phases`; a member of a group filed earlier is added to it. The external product's `request` is `optional`: you are asked first (`tomAi_askUserPicker`), declined it is skipped.
- **The group and the release todo:** once the release has a release todo (`group_kind: release`), a new group joins its first release phase todo (`tomAi_updateReleaseTodo`'s `addMember`, with its rights); until then it stands alone, and `notes` says so.
- **Placed:** a candidate as a reference todo in the provider product's candidates group (the candidates write path: candidate flow `proposed`, category A, the tracking flow `filed`); a change group as a partner member of the release todo (`tomAi_placePartnerMember`'s request to the partner's quest master), or without a release todo as the pointer in the partner's todo file with the request alone. Who runs the placed todos there is left to that quest's process or to you.
- **All or nothing per entry:** when a write of an entry fails, the todos created for it are deleted recoverably (to the `-deleted` sibling) and a group it changed is put back; the entry is in `failed` with the reason, and the other entries go on.
- **Answer:** `{ok, release, entries: [{entry, ok, created, skipped, placed, updated, messages, error?, rolledBack?}], created (the applied record), notes?, failed?, prmWrites, check}` — `ok` false when an entry failed. `dryRun` answers the plan (`plan`) and applies nothing. Refused: the convention's refusals (§ 4.23c), `releaseClosed`, `usageError` (an entry that is no `DEP-<n>`), `planInvalid` (a plan of another format), and the command's (`revisionConflict`, `embeddedParse`, …).

### `tomAi_syncDependencies`

The whole dependency update of a release: `:spec-dep-update` as for `tomAi_fileDependencyChanges` files what is unfiled, back-syncs every filed todo into its entry (status, flow status, `due`, a candidate's provider release), checks both sides, writes the planning state (`spec.state`, `spec.plannedAvailability`, `spec.providerRelease`, `spec.providerReleaseStatus`, `spec.generated`; never change marks), and its plan is applied whole: `create` and `place` as above, `update` (the owner's tracking flow status, the `source` of an entry that moved here from another `PRM` or of a member the update placed under its entry; never the provider's own edits) and `messages` (a withdrawn entry's word to the provider's quest master).

- **Tracking and shared groups:** a filed todo's tracking flow (`tracking@<owner quest>`) takes its entry's state mapped onto the flow's statuses (filed, accepted, in-work, delivered, refused, withdrawn: agreed is accepted, available is delivered); a status the flow lacks is never written, also from an older plan (it is named in the entry's `skipped`). A group is never an entry's todo: the group of a provider's entries takes the status derived from every entry its members serve.
- **A member the provider added** to a group is placed under its own entry without a question — by its `source`, else the todo whose work filed it (`filed_by.todo`), else the one entry its `blocked_by` / `dependencies` name a todo of — and gets that entry's `source`; a todo listed under the wrong entry moves. Only a member nothing attributes is a `memberAdded` proposal (with its `group`).

- **Answer:** `{ok, release, entries, created, notes?, failed?, prmWrites, check, findings, proposals, derived}` — `findings` the double check after the writes (`check.findings`), `proposals` what only a person decides (`interfaceChanged`, `negotiationOutcome`, `bodyRefresh`, `memberAdded`, `todoDeleted`, each with both versions and its options; never applied), `derived` the features that are takeable and the stages that are ready. `dryRun` answers the plan and applies nothing.
- **`askProposals: true`** puts each proposal to the user, one question each (proposals on todos of one kind and entry: one question listing every todo, answered for all at once or todo by todo), standing on its own (the root guideline `asking_questions.md`): the short version first (the entry with its title and provider, the interface section by heading and id chain, the decision asked, the recommendation with its reason), the provider's state (its todo's status and flow, its release, whether its work is completed) and each option with what it does and what it does not do. A proposal on text (`interfaceChanged`, `negotiationOutcome`, `bodyRefresh`) is asked with `tomAi_askInMdBrowser` in a document that also shows both versions rendered as Markdown, a table of their differences (review marks read accepted), why it changed (the revision entries naming the section, the questions answered in it and the commits since the extract's commit, or that none were found) and the raw extracts only in a collapsed appendix; a proposal on a todo (`memberAdded`, `todoDeleted`) with `tomAi_askUser`. The answer is applied: *adopt* writes the provider's interface into the release's integration specification at the interface section (release change marks for the entry's change items while the release is in work); *send* replaces the filed todo's body with our interface section; *addToEntry* records the added todo in the entry's `spec.generated`, *newEntry* writes the next `DEP-<n>` for it; *refile* takes the deleted todo off the entry so the update files it again; *markRefused* sets the entry's `spec.state` to `refused`; *keep* and *ignore* write nothing. Once anything was applied the update runs again (`rerun`: its counts).
- **When a question is asked, and when it is written instead.** While the release's process runs, attended (night mode off) the ask waits for the answer; in night mode it waits `releaseMaster.dependencyAskNightMinutes` (default 45; `llm_configuration.md`). A question becomes a **written question** when that wait runs out, when the ask is closed without an answer, in night mode with the wait at 0, when the release's process does not run, or when applying the answer fails: a question on text an open question block (`DEPQ-<n>-<kind>`) at the interface section of the integration specification, a question on a todo an entry in that todo's `decisions` with status `decision-needed` (a deleted todo's: the release todo's). A proposal answered (or written) before in this window is not asked again (`outcome: answered`, with the earlier answer). `questions` answers each proposal: `{kind, entry, todo, question, outcome (applied, kept, written, failed, answered), option?, asked, timeoutMinutes?, where?, why?, detail?, error?}`; the release master reports where each written question is.

### `tomAi_checkSyncPoints`

Checks a release's shared sections against each partner product its release document's synchronization points (`SYNPOI`) name (§ 4.23c), with `tomspecs :spec-sync-check --release <folder> --partner <the partner's release folder> --partner-product <id> --agreed <release>/sync/<partner>/ --result <release>/results/sync-check.<partner>.json --plan-out <scratch> [--filed <scratch>] --quest <our quest> --partner-quest <its quest> [--point <id>] --json`.

- **The partner's folder** is found by convention: the quest whose record lists the partner product with a folder, `<its folder>/releases/<version>` — the version the points name when its folder is here, else the partner's release in work, else its newest released release. A partner whose repository is not cloned here, or with no such folder, is answered `{partner, verdict: partnerUnavailable, reason}` and not run. `partner` and `point` narrow the check.
- **The verdicts** are the command's, per section: `equal`, `changedHere`, `changedThere`, `conflict`, `oneSided`, `notComparable`, with the differences and both sides' change items.
- **`fileCandidates`:** the command's candidate plan is filed through the candidates write path (`addRequestText`): an entry in the partner's candidates group with our quest as requester, one in ours with the partner's, each carrying `spec: {form: candidate, provider, interface: tomspecs:<product>#<section>, section, verdict}` and the interface extract as `body` (`application/vnd.tom.tomspecs.fragment+yaml`). The filed candidates go to every later check as `--filed`, so nothing is filed twice.
- **`agree`:** for each point whose sections are all `equal` (or `notComparable`), `:spec-sync-agree --point <id> --stage-folder <scratch>`; a point with a difference is answered `agreed: false`.
- **`decide`** (with `point`): per differing section a side-by-side document `sync-<partner>-<point>-<section>.md` in the release's current step folder (else `sync/<partner>/`), asked with `tomAi_askInMdBrowser` — **Ours**, **Theirs**, **Merged text** (the extract `<section>.merged.agreed.tomspecs.yaml` beside it, prefilled with the agreed version when there is one) or **Wait** (nothing is decided). Then `:spec-sync-agree --decision <yaml>` and both products' candidates for those sections get the decision and the versions to aim at (`aim`) in their notes and `spec`.
- **Rights:** `fileCandidates`, `agree` and `decide` write; inside a process step they write, elsewhere they ask you (`declined`). A released or withdrawn release refuses them (`releaseClosed`).
- **Answer:** `{ok, release, partners: [{partner, partnerRelease, outcome, result, filed?, agreed?, decision?} | {partner, verdict: partnerUnavailable, reason}]}`.

### `tomAi_consolidate`

Consolidates a major of a product (`product`: its id or `<product>@<quest>`): `:spec-consolidate --releases <each released release folder of the major, read by its PRM status> --major <n> --out <product folder>/consolidation/major-<n>.md` (the result beside it as `.yaml`). `major` defaults to the newest released release's. `open` shows the report in the MD Browser. Refused: `nothingReleased`, `unknownMajor`, `productWithoutFolder`, `repositoryNotCloned`. The report is the input of the next major's baseline.

### `tomAi_majorBaseline`

The history reset of a new major release in work (§ 4.23c):

- **The baseline:** `:spec-major-baseline --release <folder> --previous <the newest released release of the previous major> --repo <the product folder> [--consolidation <product folder>/consolidation/major-<n-1>.md] --stage-folder <scratch> [--dry-run]`. Refused: `releaseClosed`, `noPreviousMajor`, and the command's (`notMajor`, `unreachableRevision`, …). Outside a process step it asks (`declined`).
- **`clarifications`:** the worklist `clarifications.md` written into the release's current step folder (`--clarifications`, with the back-links and tests map of `impact/` when they exist) and opened in the MD Browser; `noStepFolder` without one.
- **`checkClarifications`:** the merge checked against that worklist (`--check-clarifications`); `noWorklist` before it is written.

### `tomAi_specTrace`

Traces a change item (`item`: `CHI-ITEM-<n>` or a taken-in `<version>:CHI-ITEM-<n>`) to the sections naming it and on to codeSpecs, tests, implementation and verification, or a section (`section`, a document path) back to its items: `:spec-trace --release <folder> --item | --section [--extracts <release>/generated-doc/codespecs_extracts/] [--backlinks <release>/impact/backlinks.json] [--tests-map <release>/quality/tests_map.yaml] [--evidence <release>/evidence/] [--phase <n>]`. Each input is passed when it exists; a column without its input is `notAvailable`. The phase is the release todo's `tom_specs` position. An item's trace is kept as its last result, `results/trace.<item>.json` (the RELEASE EXPLORER's trace strip reads it); the documents are only read.

### `tomAi_releaseNotes`

A release's notes (`:spec-release-notes --release <folder> [--base <the base release's folder>] --out <file>`; an initial development has no base): the change set, what was delivered and what not, the base-to-release diff. Written into the scratch folder `ztmp/<quest>_<yymmdd>_<release todo id>_release-notes/` (`<product>-<version>` in place of the id before the release has a release todo) and opened in the MD Browser. Answers `{ok, release, file, result}`.

### `tomAi_releaseView`

What the documents say for a release (`:spec-release-view --release <folder> [--later marked|omitted] --out <file>`): stripped of review annotations, the items of features it delivers only later marked after their headline (default) or left out. Written into the scratch folder `ztmp/<quest>_<yymmdd>_<release todo id>_release-view/` and opened in the MD Browser, never over a document of record.

### `tomAi_defectCheck`

A defect check of a release (`check`):

- **`derivation`:** `:spec-derivation-check --release <folder> --backlinks <release>/impact/backlinks.json [--tests-map] --result <release>/results/derivation-check.json` — every criterion and example has a mapped test, every category F item's clarification its regression test.
- **`suite`:** `:spec-suite-check … --suite <each project folder of the product> --result <release>/results/suite-check.json` — every test mapped to a clarification is in the suite and passes (testkit's baselines).
- **`regression`:** `:spec-regression --release <folder> [--baseline <the base release's folder>] --run <each project folder of the product> [--final] [--freeze <folder>] --result <release>/results/regression.json` — today's test runs (each project's newest `testlog/baseline_*.csv`) against the base release's frozen baseline (`quality/baseline/` of the PRM's base release folder; an initial development has none, and every test of the run must pass), with the planned inversions of the release's `quality/inverted.yaml`. `final: true` makes a test still marked expected to fail a finding (R1, gate GR, GS-REG-1). `freeze: true` writes the run as the release's own frozen baseline into its `quality/baseline/` when there is no finding — a write: inside a process step it writes, elsewhere it asks (`declined`). The tom_specs process runs it in R1, S2 and the gates GS, GE and GR.
- Refused: `backlinksMissing` (derivation, suite), `noProjects` (the product's record names no project found here), `baselineMissing` (regression: the base release was never frozen), `releaseClosed` (freeze), `repositoryNotCloned`.

### `tomAi_defectRedGreen`

The red-green evidence of a category F item (`item`, `CHI-ITEM-<n>`): `:spec-red-green --release <folder> --item --repo <the git repository of the product's first project> --package <the project's folder in it> --base-ref <the base release's tag, from its PRM> [--repeat <n>] [--backlinks] [--tests-map] --stage-folder <scratch> [--dry-run]`. The base runs in a worktree beside the clone, which itself is never checked out. Refused: `releaseClosed`, `noBase`, `baseWithoutTag`, `noProjects`, `usageError`. Outside a process step it asks (`declined`).

### `tomAi_migrateSpecRoot`

Moves a product's spec root from today's layout into `releases/1.0.0/` and makes the quest's tom_specs process todo the release todo of `<product>@1.0.0` (services/specRootMigration.ts):

- **Refused before anything changes:** `unknownProduct` / `productWithoutFolder` (naming `tomAi_createProduct`), `repositoryNotCloned`, `alreadyMigrated`, `noDocuments`; `stateFileRemains` (an old run state file in the quest's `config/`: the automatic `_ai` format migration moves it into a todo first), `noProcessTodo` (no todo carries the `tom_specs` process), `processTodoAmbiguous`, `positionUnknown` (its position is none the tom_specs process offers; `offers` lists them); `notAtStepBoundary` (an item of its lane is pending or sending), `dirtyTree` (the product repository, or the quest's own folder in `_ai`, has changes; the files the extension writes by itself — the quest's `history/`, its Q&A journals `qa.*.md` and `question_and_answers/`, `tool_timings.md`, `ai_hook_parity.md` — and everything outside the quest's folder do not count); `declined` (outside a process step it asks); `held` (the release lease `named://release/<product>@1.x` is another release's).
- **The dry run first:** the command with `--dry-run` gives the plan — the folders and files that move, the release document, the files whose references are rewritten — and its estimate (`estimate`: folders, files, documents, reference files, references), shown in the confirmation and the progress title before anything moves: a real spec root (Tom UAM: 1,146 files) takes long. The plan is what an undo walks, so a run stopped without an answer is undone all the same.
- **The command:** `:spec-root-migrate --spec-root <folder> --version 1.0.0 --product <id> --refs <the quest folder> --refs <the product folder's repository> --providers <file> --progress` — the quest folder holds the idea documents where they are drafted; the repository (the spec root's git top level) holds the release folder `releases/1.0.0/`, where the published copies of the quest's idea documents belong (an idea document is part of the release whose specification it starts, so a major release adds its new ideas to its own folder), so their references are rewritten too; the providers from the quest's open todos tagged `target:<quest>`: `internalTomSpecs` when that quest has a product with a folder, else `internalOther`.
- **The release todo:** `group_kind: release`, `release`, `product`, the title "Specification of `<product name>` 1.0.0" (e.g. *Specification of Tom UAM 1.0.0*) and a description naming the release, its lane and its folder; its id follows the release todo rule, `<product>_r<version>_<date code>-specification` (`tom_uam_r1-0-0_<date code>-specification`): a todo whose id is not of that form is renamed last, after the after-check, with the rename tool's logic (`renameQuestTodo`: a stub in the `-deleted` sibling, every reference rewritten, in other quests too), and the release lease is handed from the old id to the new one; a refused rename undoes everything (`renameFailed`). The answer names the old id as `renamedFrom`; its `tom_specs` entry keeps its position and gets `release-version` 1.0.0, `release-line` 1.x, `release-folder`, `release-kind` and `release-path` initial, `process-subject`, and the run `rel-<product>-1_0_0`.
- **The lane** is renamed (utils/processRuns.ts `planLaneRename`): queue settings and role, sessions `<name>@<run>`, the run of its queue items, its chat variables. A lane another todo uses, or that holds another todo's unfinished items, keeps its name; only the release todo's own items move. Finished items (sent) do not hold a lane: a lane holding only sent items is renamed.
- **The limit and the progress:** the command runs with a limit of two hours (`SPEC_ROOT_MIGRATE_TIMEOUT_MS`, services/spec-checks.ts), not the five minutes of a check. While it runs, a VS Code progress notification shows its stage — validating the documents before the move, reading the files for references, moving the files (how many of how many), writing the release document and the rewritten references, validating after the move, checking that no old reference is left, relinking — fed from its `PROGRESS` lines on stderr; its Cancel button stops it. The answer's `stages` lists each stage with its time in ms (`dryRun`, `tomspecs:<stage>`, `releaseTodo`, `afterCheck`, `commits`, `undo`).
- **After:** the release folder must hold its `PRM` and `documents/` and the todo read back as the release todo. Then one commit in the product repository (the whole release folder, so every file the command creates — `ideas/README.md` among them — goes in) and one in `_ai` (the todo files the rename changed included), each by path, and the MD Browser panels on moved files are closed and opened on the new paths. `dryRun` runs the dry run and answers the plan and its estimate, changing nothing.
- **Undone when it stops:** a timeout (`timedOut`), a cancel (`cancelled`), a crash or a failed check of the command (`migrationFailed`, or the command's refusal code), a release todo that cannot be written or does not read back (`afterCheckFailed`) and a failed commit (`commitFailed`; a product commit already made is taken back first) undo everything, in both repositories: the moved folders renamed back, their ignored files with them (`git mv` moves a folder whole); the staged renames and the rewritten files reset to HEAD by exact path (the clean-tree check guarantees HEAD is the state to return to, and nothing outside the plan's paths is touched); `releases/` removed; the todo file, the lane and the lease. `undone` says what: `{movedBack, restored: {<repository>: [paths]}, removed, todoFile?, lane?, lease, left}`; `left` names the plan's paths that still differ from HEAD (empty when the undo is complete).
- **Answer:** `{ok, release, folder, releaseTodo, lane, laneRenamed, movedItems?, sessionsKept?, providers, commits, reopenedPanels, estimate, stages, result}`; a stopped run `{ok: false, code, error, undone, estimate, stages}`.

### `tomAi_docspecsGetSection`

One section of a DocSpecs Markdown document by its id: title, level, heading line, its own body (the lines up to its first subsection) and its subsections. An unknown or repeated id is refused with the ids there are. The runtime reads the current DocSpecs form: `<!-- docspec: <id>/<version> -->` on the first line and `<!--[ID]-->` heading ids. A document in the legacy form (`# [id] Title`, `<!-- schema=… -->`) or with its declaration below the title is answered with a `migrationHint` naming `_bin/migrate_docspecs.py doc <file> --assign-ids --write`. For SOM specs (`*.tomspecs.yaml`, SOM Markdown) prefer the tomAi_spec* tools.

### `tomAi_docspecsOutline`

The section tree of a DocSpecs Markdown document, in document order: id, title, level, line range of the whole subtree, own text length, children. With a schema: the section types it requires and the required sections missing (as the validator reports them). Section ids are what tomAi_docspecsGetSection and tomAi_docspecsReplaceSection take. The runtime reads the current DocSpecs form: `<!-- docspec: <id>/<version> -->` on the first line and `<!--[ID]-->` heading ids. A document in the legacy form (`# [id] Title`, `<!-- schema=… -->`) or with its declaration below the title is answered with a `migrationHint` naming `_bin/migrate_docspecs.py doc <file> --assign-ids --write`. For SOM specs (`*.tomspecs.yaml`, SOM Markdown) prefer the tomAi_spec* tools.

### `tomAi_docspecsReplaceSection`

Replace the body of one section of a DocSpecs Markdown document: the lines between its heading and its first subsection. The heading and every other byte stay as they are; a `#` line inside a fenced block is never taken for a heading. Refused (nothing written): an unknown or repeated id, and a body that would change the structure (a heading outside a fence, an unclosed fence). Written like every edit: refused when the file is dirty in an editor or has changed since `expectedRevision`; through the editor when open. Answers `{written, revision, validation: {introduced, resolved, total}}` against the schema; `dryRun` adds the diff and writes nothing. The runtime reads the current DocSpecs form: `<!-- docspec: <id>/<version> -->` on the first line and `<!--[ID]-->` heading ids. A document in the legacy form (`# [id] Title`, `<!-- schema=… -->`) or with its declaration below the title is answered with a `migrationHint` naming `_bin/migrate_docspecs.py doc <file> --assign-ids --write`. For SOM specs (`*.tomspecs.yaml`, SOM Markdown) prefer the tomAi_spec* tools.

### `tomAi_docspecsValidate`

Check a DocSpecs Markdown document against its schema. The schema is the one its `<!-- docspec: <id>/<version> -->` header declares, looked up in `.tom/docspecs-schema/<id>/<id>.<version>.docspecs-schema.yaml` (or a suffixed folder `<id>.<suffix>/`) in the document's folder or the nearest one above it up to the workspace folder (a package-local schema wins), then in the configuration layers — the workspace folder's `.tom`, then the root's — else among the schemas generated from the SOM model. A document outside the workspace folder (the root's `_ai` reached through the root, a file by absolute path) is looked up only in the two layers, so it finds the same schema however it is opened. A declared schema found nowhere is a finding (`unknownSchema`), a declaration below the title too (`headerNotFirst`: no runtime reads it there), and a missing header (`noSchemaDeclared`); `docspec: none` means no schema. Answers `{passed, findings: [{rule, line, sectionId, message}], schema: {ref, source, file, ignoredByRuntime}}`; `ignoredByRuntime` lists schema keys the runtime does not support, whose constraints are therefore not checked. The runtime reads the current DocSpecs form: `<!-- docspec: <id>/<version> -->` on the first line and `<!--[ID]-->` heading ids. A document in the legacy form (`# [id] Title`, `<!-- schema=… -->`) or with its declaration below the title is answered with a `migrationHint` naming `_bin/migrate_docspecs.py doc <file> --assign-ids --write`. For SOM specs (`*.tomspecs.yaml`, SOM Markdown) prefer the tomAi_spec* tools.

### `tomAi_getReleaseState`

The state of one release (`release`, `<product>@<version>`), as the RELEASE EXPLORER shows it, in two parts:

- **`releaseTodo`** — the release todo's part (`getReleaseState` of `services/releaseTodoWriter.ts` over `buildReleaseTodoView`): its release phase todos, each with its members (state, quest, where it runs, review, overdue), the way it runs and its run, the process item, the current phase and its hold, hand changes; failures, overdue members, the release todo's own process position and the plan's findings. `null` while the release has no release todo yet.
- **`release`** — the rest of `buildReleaseView` for the release: its status, light and reasons, risk, marks, the `PRM`'s parts (release, change items, providers, dependency changes, synchronization points, take-ins, owed replays, replays, delivery record, defects) and the checks' last results.

**Arguments:** `quest` narrows the members to one quest's; `detail` `full` (default) or `summary` — member counts per state and the release's summary (status, light, reasons, risk, marks, kind, line, base, counts of the `PRM`'s parts, the results' checks and times); `since` (a date or date-time) adds `nothingNew`. Refused: `invalidRelease`, `noReleaseTodo` (neither a release todo nor a release of that name). Read-only.

### `tomAi_listReleases`

The rows of RELEASES as data, from the release view (`buildReleaseView` over the workspace's quests, every released release): per release `{release, quest, product, version, status, light, lightLabel, kind, line, position, reasons, atRisk, atRiskReasons, marks, releaseTodo, owedReplays}`, and `products`, the products listed.

**Arguments:** `quest` (only its products), `product` (an id or `<product>@<quest>`), `state` — `inWork`, `planned`, `released` or `all` (default). Without a Tom root or `_ai`: `noReleaseView`. Read-only.

### `tomAi_startRelease`

Starts a release, in this order and all or nothing — a failing step undoes the steps before it (the folder removed, the release todo and the lane deleted, the lease released; a planned folder put back as it was):

1. **The folder** — `tomspecs :spec-release-create` from the base release's folder (`--from`, `--to`, `--releases`, `--product`, `--version`, `--kind`, `--line`, `--json`). A planned release's folder holding only its `PRM` is completed: the planned `PRM` is kept over the new one.
2. **The release todo** — `group_kind: release`, `release`, `product`, the title `<product name> <version> (<kind>)`; its release phase todos are created by the process steps that need them (`tomAi_updateReleaseTodo`).
3. **The lane** `rel-<product>-<x>_<y>_<z>` — the release start's own flag (the prefix `rel-` is reserved for it); its work type locked for the release's life.
4. **The process** — `tom_specs` started on the release todo in that lane at its first position, with `release-version`, `release-folder`, `release-kind`, `release-line` and `process-subject` (`<product> <version> (<kind>)`); the `PRM`'s status set `inWork` and its actual start dated. Nothing is queued: Proceed or queuing the release todo drives it.
5. **The lease** `named://release/<product>@<line>` for the release's life (an emergency claims none).
6. **The change set** — the planned change-set group (`changeSet`, default the one planned for the version; one planned for another version is retargeted) handed over with `materialiseChangeSet`.
7. **The selection** — a start from a view selects the new release for the window.

**Defaults:** without `version` the next for the kind from the last released one — patch `+0.0.1`, minor `+0.1.0`, major `+1.0.0`, an emergency a patch on the production line, the initial development `1.0.0`; `line` `<major>.x` (an emergency the production line); `base` the newest released release of the line (else the newest released one below the version; none for the initial development). A planned release's own kind, line and base are taken when the arguments leave them out.

**Who:** the `planning` lane's process or you. An agent's call from elsewhere, and an agent's emergency or major, is an ask you confirm before anything is written (`declined`).

**Refused** before anything is written: an unknown product, `notOwner` (another quest's product: started in its window), `productWithoutFolder`, `repositoryNotCloned`, `nothingReleased` (no version to propose from), `releaseTodoExists`, `releaseExists` (a folder with documents, or a release not planned), `laneExists`, `noBase`, `unknownRelease` / `baseNotReleased` (the base), `held` (the line's lease, with the holder), `unknownChangeSet`, `changeSetStarted`; a refusal of a step is answered with its code and `undone: true`.

**Answer:** `{ok, release, quest, folder, releaseTodo, lane, line, kind, base, lease, changeSet: {group, items}, selected}`.

### `tomAi_listIncomingRequests`

INCOMING REQUESTS and its Sent tab as data (`services/incomingRequests.ts`):

- `direction: incoming` (default) — the proposed candidates of the quest's products (`product` narrows it), oldest first: `{product, member, record, title, status, requesterQuest, requesterRelease, neededBy, category, reason, recommendation, since, body}`. Every incoming request is `proposed`: a decided one leaves the list.
- `direction: sent` — the requests this quest made elsewhere: `{todo, record, title, provider, status, changeItem, withdraw}`, of `product` or every one.

**Arguments:** `quest` (default the window's), `product`, `direction`, `status` (one candidate status). Read-only.

### `tomAi_checkDependencies`

The dependency double check of a release, read-only: `tomspecs :spec-dep-check --prm <PRM> --quests-root <the _ai quests folder> [--blueprint <SBP>] [--integration <IIS>] [--prm-set <other open PRM>…] --json` — the `PRM`'s dependency changes and change items against the todo files (an unfiled entry, a todo gone or moved, an interface body drifted, a provider missing). The answer is `{ok, release, clean, findingCount, findings, outcome, result}`; the result is kept in the release folder's `results/dep-check.json`, which the DEPENDENCIES view and the RELEASE EXPLORER show. Refused: the release refusals (§ 4.23c), `binaryMissing`, `binaryOutdated`, `timedOut`.

### `tomAi_getReleaseMap`

The WORKSPACE RELEASE MAP (`@T: Release Map`) as data, from the release view (`buildReleaseView` → `buildReleaseMap`, `src/utils/releaseMap.ts`): no owner in the middle, every quest of the workspace.

- **Nodes:** every release in work (`includePlanned: true` adds the planned ones), each with its quest, product, version, light, position and planned release date; `quest` keeps only that quest's releases as owners. A release an edge names that is no owner is an `external` node; a provider quest with no release planned yet, and a partner quest, are `quest` nodes (`quest:<id>`).
- **Edges:** `dependency` — a dependency change of the owning release's `PRM`, to the provider's release (`providerRelease`), else to the provider's quest; `syncPoint` — a synchronization point, to the partner's release; `partner` — the release todo's members in another quest (reference todos placed in its lane), to that quest; `owed` — a take-in or replay the release owes, from the giving release of the other line. Each edge's `source` names the release, its quest and the entry (`DEP-1`, `SYNPOI-SYNC-1`, `OWED-1`; for a partner edge its first member todo) and the `PRM`'s rendition.
- **States:** `refused` (a dependency change cancelled, its negotiation refused or withdrawn), `agreed` (completed, agreed, available; a synchronization point agreed or decided; a partner's todos all done), `atRisk` (a deadline conflict, or the release's risk reasons name it), else `open`.
- **Deadline conflicts:** an open dependency (not completed or cancelled) whose provider release is planned (`plannedAvailability`, else the provider release's planned date) after the needed-by date (`due`, else the owning release's planned date): `{edge, release, provider, neededBy, available}`.
- **Cycles:** the node sets of the dependency order's cycles; their edges carry `cycle: true`, and the edge the layout breaks (the latest needed-by date) `broken: true`.
- **Layout:** each node's `column` and `row` (`src/utils/releaseMapLayout.ts`): what a node needs stands left of it.

**Answer:** `{ok, nodes, edges, cycles, deadlineConflicts, quests, products, columns}`; without a Tom root or `_ai`, `{ok: false, code: 'noReleaseView'}`.

**Arguments:** `quest` (only its releases own edges); `includePlanned` (default false).

### `tomAi_sectionHistory`

One section's history through a release, as the MD Browser's change-ids badge opens it: `tomspecs :spec-section-history --release <folder> --section <document path> --out <file> --reports <report>… --json`, every path given as an argument. It writes the section as it stood at the release's base with every change of the release marked (conflicts included), and below it the history round by round.

- **The release:** `<product>@<version>`, resolved by the convention (`<spec root>/releases/<version>/`; § 4.23c). An initial development writes no heading change ids: refused (`initialDevelopment`).
- **The section:** the id chain its heading carries — the MD Browser's full id, the heading ids joined by `.` (`SBP.REQS.FRE.FRE-REQU-3`). The extension renders the release's documents (`documents/*.tomspecs.yaml`) with their heading map and passes the document path of the heading with that chain; none carries it: `unknownSection`.
- **The round reports:** every `*.change-report.md` of kind round in the folder's step folders, each passed as `--reports`. None yet: `noRoundReport`, and nothing runs.
- **The file:** `releases/<version>/.section-history/<chain>.md`, git-ignored (the folder's `.gitignore` is written the first time) and never tracked; written again only when a round report is newer than it (`regenerated`). Every run removes the files there older than 7 days; nothing is scheduled. A section no round report holds: `noHistory`.

**Answer:** `{ok, release, section, path, file, absolutePath, regenerated, markdown}`.

**Arguments:** `release`, `section` (both required).

### `tomAi_getProcessState`

Every process runs on a todo, so the process tools (`tomAi_getProcessState`, `tomAi_setProcessState`, `tomAi_getProcessStack`, `tomAi_resetProcess`, `tomAi_suggestSubprocess`, `tomAi_listSubprocessCandidates`, `tomAi_getSubprocessRuns`) work on a todo's `processes` entry. Which one: `todoId` — an id of the quest (`questId`, default the window's) or `<quest>/<id>` — and `process` when the todo carries several; without `todoId`, inside a queue item, the item's todo (a process item's — `tomAi_addQueueItem {process}` —, or the one a Proceed's prompt runs for, also in its step's items, the judge and a child); outside one, the quest's only todo with a process in progress. Refused with `code`: `todoRequired` (none or several in progress; `todos` lists the candidates with process, position and lane), `runIsLane` (a `run` argument: a run is a lane; `todos` names the todos whose processes run in it), `unknownTodo`, `noProcess` (the todo carries no such process), `processRequired` (several, none named), `noPosition`. A process a process item drives answers `queuedBy` (the driving item) and `item` (its status and hold, e.g. `ask-user: the gate to decide`), and is moved only from that item's prompts; any other is read and moved through the process state store on that todo, as the PROCESS view moves it. The answer names `todo`, `process` and `run` (its lane).

A todo process against the definitions as they are now (definitions and facets are versioned by git history: a changed one migrates nothing): a step the definition no longer has (`positionUnknown`) is read as it is and moved only by `tomAi_setProcessState` (giving a position the definition has) or `tomAi_resetProcess`; Proceed, the PROCESS view's moves and a process item refuse to run it. A process whose definition is gone (`flowDefinitionMissing`) is read by the tools and the view and refused by every write (set, reset, decide, leave out, suggest, a subprocess). A todo archived or deleted with a process in progress keeps its entry, and the process is ended: its open queue items (Proceed prompts and their items, the process-move marker, a process item and its children) are removed and the Q and A journal records it.

### `tomAi_getQuestWindowStatus`

The VS Code windows running on THIS machine and what is active in each, the sessions of each quest, and the Anthropic profiles — what to look up before tomAi_sendItemToQuest. `windows`: per window its workspace, quest, `alive` (a heartbeat within 90 s) and the heartbeat's age, pid, CLI and MCP server (running, port), the subsystems with a prompt out, the role, the process position, the ANTHROPIC/LLM panel's profile and session, the queue (auto-send, paused, counts per status, default profile / session, the item being sent with its stage — `pre-prompt`, `main`, `follow-up`, or a walk's own `stage: group start` / `stage: finished: <todo>` / `stage: group end` / `stage: review: <todo>` —, profile and session), `build` (the extension build the window runs and the one installed, each `{commit, dirty, builtAt}`; `reloadNeeded: true` when a newer build is installed and the window still runs the older one), `dartBinaries` (the window's platform, `tom_bs` and `tomspecs` each `configured` / `bundled` / `missing`, and the `missing` list), `runs` (every process run of the window's quest — the same entries the @TOM INFO › RUNS view shows: `run`, `process`, `position`, `subject` (its `process-subject`), `current` for the run the window works on, `state` and `detail`, what it waits for, and `pending`, its pending items), `untakenRequests` (how many requests from other windows — a control item's, Continue, Resume — have waited more than 2 minutes for it; absent when none) and `isThisWindow`; windows without a live heartbeat are left out unless `includeGone`. `quests`: per quest with a live window, and the `quest` asked for even when none runs, its sessions (base, lifetime, profile, last model, whether it has a conversation, temporary `tmp-*` ones flagged, the implicit `default` and `chat`) with the profile an item without its own runs with in each (session, else queue default), and the queue's default session. `profiles`: the profiles a sent item may name (`isDefault`, `noApiKey`). Every profile is `{id, name, model, transport}`; an id the config no longer holds is `unknownProfile: true`. `quest` narrows the answer to that quest; an unknown quest is refused. Reads only.

`workspace`: the window's AI workspace — `name` (the window's root folder), `source` (`list`: `_ai/workspaces/<workspace>.yaml` lists its quests; `recorded`; `all`: no list), its `quests`, and `unknownQuests` listed but missing; with a list each entry of `quests` carries `inWorkspace`. The workspace's quests are the ones to send to first; every quest stays listed.

A run's `state`, the most specific of those that apply: `waiting for user` (an ask, approval, plan proposal, picker or MD Browser ask of the run is open, or an item is held on its todo's decisions; `detail` names it), `waiting for event` (its turn is in tomAi_waitFor: the reason and until when), `waiting on task` (its turn waits for its own background tasks or command streams, named), `running` (an item is sending, or pending items are about to be sent), `paused` (its auto-send is off; `detail` the pending count), `idle` (nothing pending).

### `tomAi_listQuests`

The quests (folders under `_ai/quests/`). By default (`scope: "workspace"`) the window's workspace quests: the `quests` list of `_ai/workspaces/<workspace>.yaml` (`<workspace>` the window's root folder name; edited in QUEST MANAGEMENT, @TOM MANAGEMENT), in the list's order; without a list every quest. `all: true` (or `scope: "all"`) lists every quest, alphabetically. Each entry is `{id, key, shortDescription, repositories, products}` — the text of `short_description.<quest>.md` after its title, and the repositories the quest works on as its own record `quest.yaml` names them under `repositories:` (paths of the root's `repos.yaml`, `.` the root; `[]` for a quest without code; left out when the quest has no `quest.yaml` or it records no list; what each repository holds: `tomAi_listRepositories`), its `key` (the quest's short key for its issue ids; left out when the record has none) and its `products` — each `{id, name, description, folder, projects}`: what has a specification and releases, addressed `<product>@<quest>`; `folder` the product folder relative to the root (left out for a product without a specification), `projects` buildkit project ids (`[]` when none); `[]` for a quest without products — and `inAbsentWorkspace` `[{repository, workspace}]` when repositories it records lie in a workspace of the root's `repos.yaml` (version 2, `kind: workspace`) that is not cloned on this machine (`workspace` the deepest such workspace; add it in @TOM MANAGEMENT › WORKSPACES; left out when there are none) — and with `includeOverview: true` also `overviewFile` (`overview.<id>.md` or null) and `todoFileCount`. The answer names `scope`, `workspace`, `workspaceFile`, `workspaceSource` (`list`, `recorded`, `all`), `listApplied`, `unknownQuests` (listed quests that do not exist), `workspaceFileError` (an unreadable file, read as no list), `allCount` and `count`.

### `tomAi_listProjects`

The workspace's projects as the build tools see them: `buildkit :projects --all --json` run in the workspace root — every Dart, Flutter, TypeScript, JavaScript, Python, Java, Go, Rust, Scala (`build.sbt`), C and C++ (make, CMake, Meson, Bazel or Ceedling beside C / C++ sources) project of the tree, also those the `navigation:` excludes of `buildkit_master.yaml` keep from the build commands. Not listed: folders under a skip marker (`buildkit_master.yaml` of a nested workspace, `tom_skip.yaml`, `buildkit_skip.yaml`), projects nested inside another project (samples, test fixtures) and `zom_` test projects. Each entry: `{id, name, path, absolutePath, language, type, natures, version?, description?}`. The answer is `{ok, discoveredFrom, binary, root, count, projects}`.

**The cache, shared by every window.** A listing is kept in one file per listing root in the extension's global storage and read by every window of the machine, so a second window answers without running buildkit. It is fresh for 5 minutes (a JavaScript fallback listing 30 s, so a buildkit that becomes available is soon used) and is listed again, for all windows, when a project file is created or deleted below the root (`pubspec.yaml`, `package.json`, `buildkit.yaml`, the other languages' project files, the C / C++ build files, the skip markers; a changed `buildkit.yaml`, `buildkit_master.yaml`, `tom_skip.yaml` or `buildkit_skip.yaml` counts too), when **@T: Refresh Project Listing** runs, and with `refresh: true`, which lists now and shares the result. One window lists at a time; the others wait for its result. Projects in a worktree folder (`<main clone>@<branch>`, beside the clone) are never listed: tom_build_base and the JavaScript port skip folders with `@`, and a buildkit built before that rule has them dropped, with a notice once per window to rebuild the tools.

**Nested buildkit workspaces.** buildkit does not descend into a folder with a `buildkit_master.yaml` of its own (a workspace folder below a Tom root, such as the agent container below `al_the_bear`). So every such folder below the workspace root (down to 8 levels; not in `.`-folders, `node_modules`, `build`, `out`, `dist`, `target`, `coverage`, `ztmp` or `_ai`; a nested workspace's own nested ones too) is listed as well and merged in: each project's `path` relative to the workspace root, a project listed twice once. The `unmanaged:` clones of the Tom root's `repos.yaml` are left out (a test copy of a workspace would list every project twice). The answer then carries `nested`: per nested workspace `{root, count, discoveredFrom, binary}` (`fallback` instead of `binary` when the JavaScript port listed it), or `{root, error}` when it could not be listed — the other workspaces' projects are still answered. In a window on a workspace folder without nested workspaces the answer lists the root's projects alone.

**Narrowing the answer.** The whole tree is a few hundred projects; these optional arguments keep only what is asked for, combined, in the listing's order, on buildkit's listing and the JavaScript port's alike:

| Argument | Keeps |
| --- | --- |
| `under` | The projects at or below a workspace-relative path, whole segments only (`tom_ai/core` does not match `tom_ai/corelib`); a leading `./` or a trailing `/` is ignored. |
| `language` | The projects of that language (`dart`, `typescript`, …), any case. |
| `type` | The projects of that primary nature (`dart_package`, `flutter`, …), any case. |
| `name` | The projects whose id, name or path contains the text, any case. |
| `compact` | `true`: each entry only `{id, path, type}` (no `name`, `absolutePath`, `language`, `natures`, `version`, `description`). |
| `refresh` | `true`: list now (buildkit runs) instead of the cached listing, and share the result with every window. Not a filter. |

With any of them but `refresh` the answer also carries `total`, the whole listing's count (`count` is then the number answered); without them it is as above. An empty string filters nothing.

**Where buildkit is looked for**, in turn, the first place that has the file winning:

1. `bridge.executables.buildkit` (a file);
2. `bridge.binaryPath` — passed, with a note in `searched`, when it names an `${env:…}` variable this VS Code does not have (`${env:TOM_BINARY_PATH}` in a VS Code started from the Dock or Finder, which does not read the shell profile);
3. the workspace's binaries layer `<workspace>/tom_binaries/tom/<platform>/`;
4. `$TOM_BINARY_PATH/<platform>/` (`~/.tom/bin` is never looked at: no binary is installed there);
5. PATH.

**Without buildkit, or when it cannot list** (it exits non-zero — a buildkit before tom_build_kit 1.19.0 has no `:projects` — or answers no document), the extension's JavaScript port of the same rules lists the projects (`services/projectListingJs.ts`: the walk, natures, identities and build order of tom_build_base's `listProjectsFor`; the same JSON, order included). Declared natures are read as tom_build_base reads them (`services/declaredNatures.ts`: the built-in `d4rt` and `reflection` and the `natures:` of the nearest `buildkit_master.yaml`, per nested tool and the workspace's own), except those a tool declares only in its own definition, which buildkit learns from the tool when it loads its wiring; a declaration that does not read is left out, where buildkit refuses the file. The answer then says `discoveredFrom: "the extension's JavaScript port …"` and carries `fallback`: `{kind: "notFound" | "failed", reason, searched, binary?, buildkitError?, hint}` — what happened, every place looked at, what buildkit answered, and how to fix it (set the variable for GUI apps, e.g. `launchctl setenv TOM_BINARY_PATH <path>` and restart VS Code; pull the binaries into the layer (also found through `TOM_BINARY_PATH`); point `bridge.executables.buildkit` at the file; update an old buildkit). The window shows a notification once per reason with **Show details**. `ok: false` comes only when the JavaScript listing fails as well.

### `tomAi_listRepositories`

The repositories of the Tom root's `repos.yaml` (schema `.tom/json-schema/repos/repos.schema.json`) — the root of the window's layout, where `.tom/tom_root.yaml` is; a standalone workspace is its own root. One entry per item of the `repos:` lists; `links:` and `unmanaged:` are no repositories and are not listed. Read-only, on the MCP read-only floor.

The list is the composed view (repos.yaml version 2): an entry of `kind: workspace` is a workspace folder with its own `repos.yaml` (`workspace:` instead of `root:`, paths relative to its folder), read when the workspace is cloned on this machine, its entries listed with root-relative paths. A workspace that is not cloned is listed alone (`present: false`), nothing below it. An entry listed in two files, a workspace's file that is no version 2 or has `root:`, and a workspace entry with `hosts:` are named in `skipped`; the rest is listed. The fleet skills (`.claude/skills/_lib/repos.py`) and buildkit compose the same view.

The answer is `{ok, root, file, count, repositories}`, and with a filter the `kind` / `under` it applied. Each repository:

| Field | What it is |
| --- | --- |
| `path` | Root-relative, with `/`, as repos.yaml writes it. |
| `name` | The last segment of `path`. |
| `url` | The origin remote. |
| `kind` | `code`, `fork`, `ai`, `binaries`, `upstream` or `workspace`. |
| `branch` | The branch it follows; an `upstream` has none. |
| `pin` | The SHA an `upstream` is pinned to. |
| `description` | The entry's `description:` — one line on what the repository holds and what it is for; absent when the entry has none. |
| `cloned` | Whether its folder exists on this machine (a repository for some hosts only, `hosts: []` on demand, is often not). |
| `workspaceFolder` | The deepest of the root's workspace folders (as `tomAi_getWorkspaceInfo`'s `workspaceFolderScan` finds them) that the repository is in or is; absent when it is in none. |
| `workspace` | The workspace whose `repos.yaml` lists the entry (its root-relative path); absent for an entry of the root's own file. |
| `present` | A `workspace` entry: whether it is cloned here (absent ones have nothing listed below them). |
| `projects` | With `includeProjects: true`: the ids of the buildkit projects inside it, sorted, each project given to the deepest repository holding its folder, so a nested repository's projects are not also its parent's. The Tom root is listed with `buildkit :projects --all --json`, and so is every nested buildkit workspace inside a repository (a folder with its own `buildkit_master.yaml`, where buildkit stops — the agent container; `unmanaged:` clones and folders in no repository left out); a project listed by two of them counts once. The answer names the roots listed in `projectRoots` (root-relative, `.` the root). A listing that fails is in `projectsErrors` `[{root, error}]` and the others still assign; a root the JavaScript port listed is in `projectsFallbacks` `[{root, kind, reason, searched, binary?, buildkitError?, hint}]`. |

**Inputs (all optional):**

- `kind` — only repositories of this kind.
- `under` — a root-relative path: that repository and the repositories below it, whole segments only (`tom_ai/core` does not match `tom_ai/corelib`); a leading `./` or a trailing `/` is ignored.
- `includeProjects` — add `projects` (default false).

**Refused:** no repos.yaml at the root (`{ok: false, error, file}`, `file` the path looked at), no workspace open, a file that does not parse or has no `repos:` list, an unknown `kind`. An entry without `path`, `url` or `kind` is left out and named in `skipped`.

**The workspace map in `tomAi_getWorkspaceInfo`:** `include: ["repos"]` adds `repos`, the same file unfiltered, for finding one's way around the tree: `{file, root, count, repositories, skipped?}`. `root` is the root repository itself, `{path: ".", url, branch, description, cloned: true, absolutePath}` from the file's `root:` record; `repositories` are the entries with the fields above (no `projects`). Without repos.yaml, or without a workspace, `repos` is `null`; a file that does not parse or has no `repos:` list answers `{file, error}`.

### `tomAi_moveToProduct`

Sets the `product` of todos of one quest, or removes it: `{questId, todoIds, product}`, `product` a product id of the quest (`tomAi_listProducts`) or `""` for the quest itself. A product's todos stay in the quest's todo files, so nothing changes file and ids and references stay valid; the write is the todo manager's (`updateTodo`, read back after writing).

An unknown product refuses the whole call (`unknownProduct`, naming the quest's products). Each todo is decided on its own, the others still moved:

| Code | Refused |
| --- | --- |
| `unknownTodo` | No such todo in the quest. |
| `pointerEntry` | A reference entry: its record's quest decides (call the tool there). |
| `productFixed` | A release todo, a release phase or a candidates group (`group_kind`), a todo with `release` or `release_phase`, or a todo inside one of those groups at any depth: they move with their product (`tomAi_moveProduct`). |
| `releaseInWork` | A change item (`change_item`) whose release is in work. |
| `changeItemPlanned` | A change item of a release only planned: take it out of the change set with the release planning tools first. |

Answers `{ok, product, moved, unchanged?, refused?}` (`ok` false when any todo was refused); `unchanged` lists todos that had the product already. The todo panels' *Move to product…* and *Move to quest (no product)* run it.

### `tomAi_listProducts`

A quest's **products** are the entries of `products:` in its record `_ai/quests/<quest>/quest.yaml` (`{id, name, description?, folder?, projects?}`, `utils/questProducts.ts`); a product is addressed `<product>@<quest>`, a bare `<product>` meaning this window's quest. Every write keeps the record's comments and order. PRODUCT MANAGEMENT (@TOM MANAGEMENT) is the view on the same operations.

**`tomAi_listProducts {questId?}`** answers `{ok, quests, count, products, revision?}`; `questId` defaults to this window's quest, `"*"` lists every quest (then no `revision`). Each product:

| Field | Holds |
| --- | --- |
| `ref`, `quest`, `id`, `name`, `description` | Who it is. |
| `folder`, `absoluteFolder` | The product folder, relative to the Tom root, and made absolute. |
| `repository` | `{path, cloned}`: the repository of the root's `repos.yaml` the folder lies in (the deepest), and whether it is cloned here. |
| `projects` | Buildkit project ids. |
| `folderState`, `folderStateLabel` | `notSet`, `missing`, `empty`, `oldLayout` (today's layout: `documents/` with `*.tomspecs.yaml`), `releaseLayout` (`releases/<version>/` folders), `other`. |
| `releases` | The `releases/<version>/` folder names, by version. |
| `candidates` | The members of its candidates group(s) (`group_kind: candidates`, `product` naming it). |
| `releaseTodos` | `{total, inWork}`: the release todos naming it (`group_kind: release`), and those still in work (open, and a process of it, or none yet, not completed). |
| `findings` | `[{code, severity, message}]`: `folderMissing` (error), `outsideQuestRepositories` (error; the quest's `repositories` hold no part of the folder), `repositoryNotCloned` (warning), `folderInUse` (error: another product of any quest has it), `oldLayout` (information: the spec root migration moves it into `releases/1.0.0/`), `codeInFolder` (warning: a listed project lies at or below the folder; allowed), `unknownProject` (warning: a `projects` entry the quest's project listing does not have). |
| `removable`, `notRemovable` | Whether PRODUCT MANAGEMENT's *Remove* is allowed (no releases, no release todos, no candidates), and why not. |

`revision` is the record's, for `expectedRevision`.

### `tomAi_createProduct`

**`tomAi_createProduct {questId?, id, name, description?, folder?, projects?, createFolder?}`** adds the entry (`id`: lower case, digits and `_`, starting with a letter). `createFolder: true` creates the folder with `releases/` and a `README.md` naming the product and the layout, and nothing else; the answer's `note` says to commit it in its repository. Refused, nothing written: a bad id (`invalidProduct`), an id the quest has (`duplicateProduct`), a folder outside the quest's repositories (`outsideQuestRepositories`), a folder another product has (`folderInUse`). Answers `{product, revision, findings, createdFolder?, note?}`.

### `tomAi_updateProduct`

**`tomAi_updateProduct {product, name?, description?, folder?, projects?, expectedRevision?}`** replaces what is given (`""` removes the description or the folder, `[]` the projects). Refused: a record changed since `expectedRevision` (`recordChanged`), a new folder outside the quest's repositories or in use, an unknown product. Answers `{product, revision, findings}`.

### `tomAi_moveProduct`

**`tomAi_moveProduct {product, toQuest}`** writes the entry into the target quest's record, moves the product's todos there with the todo transfer of `tomAi_transferTodos` (every todo whose `product` names it or whose `release` is one of its releases: its own todos, its candidates group, its release todos), so reference entries in other quests point at the new quest, and then removes the entry from the source. Refused: a release of the product in work (`releaseInWork`, naming the release todos), the target holding the id (`duplicateProduct`), the same quest (`sameQuest`). Answers `{product, from, movedTodos, skippedTodos?, findings}` (the findings in the new quest, e.g. a folder outside its repositories).

**Removing and restoring** are PRODUCT MANAGEMENT's actions, not tools: *Remove* (only when `removable`) writes the entry into the product's folder as `product-deleted.yaml` (`{quest, removed_at, product}`) and removes it from the record, the folder staying; *Restore product…* reads that file back into a quest (the one it came from, else the quest shown) and deletes it.

### `tomAi_listPromptPairs`

List past prompt+answer pairs for a quest, with metadata (requestId, ISO timestamp, sequence, subsystem, prompt/answer character counts, previews). Newest first.

Reads this machine's compact trail `_ai/quests/<quest>/history/trail.<host>.md`: one pair per prompt/answer turn, a session's turns listed as subsystem `anthropic:<session>` (the filter `anthropic` matches them all; `sessions: "all"` is every session of this machine). The other subsystems' `_ai/quests/<quest>/history/<quest>.<subsystem>.{prompts,answers}.md` are read too, paired by `requestId`.

**Inputs (all optional):**

- questId      — defaults to the current quest
- subsystem    — e.g. "anthropic", "`localllm-<configName>`", or a prefix like "localllm" or "localllm-*". Omit to scan every subsystem the quest has files for.
- limit        — page size (default 50, max 500)
- offset       — page offset (default 0; newest=0)
- previewChars — preview length per body (default 120; set 0 to disable)
- sessions     — the Anthropic sessions whose pairs to include: a name, a list, or "all"; default the session this call runs in (every session when it runs in none). Other subsystems are always included. An unknown session is refused (code unknownSession) with the sessions there are.

Use the returned `requestId` (or the merged-list `index`) with `tomAi_getPromptPair` to fetch full bodies.

### `tomAi_getPromptPair`

The full prompt and answer bodies of one or more pairs `tomAi_listPromptPairs` lists, never cut, up to 50 per call. Read-only.

**The selector**, exactly one shape: `requestId` (one pair), `requestIds` (several), or `index` (newest first, 0 the newest) with an optional `count` (default 1, at most 50).

**Also:** `questId` (default the current quest), `subsystem` (as for `tomAi_listPromptPairs`: a name, a prefix such as `localllm-*`, or a family), `sessions` (the Anthropic sessions to look in, as for `tomAi_listPromptPairs`: default the session the call runs in, `"all"` every session of this machine's trail).

### `tomAi_readChatVariable`

Read chat variables. **Built-in keys**: `quest` (active quest id), `role` (active role name), `activeProjects` (string[]), `todo` (selected todo id), `todoFile` (selected file name or `"all"`). **Process keys** (the active quest's process, kept per quest in the quest folder): `process`, `phase`, `step`, `substep`, `phase-iteration`, `step-iteration`, `substep-iteration` and the descriptions `process-description`, `phase-description`, `step-description`, `substep-description`, the prompts `phase-prompt`, `step-prompt`, `substep-prompt`, and `session` (the Agent SDK session the step runs in) — all `""` when no process is set; change them with `tomAi_setProcessState`. **Custom keys** are stored under the `custom.*` namespace; you can address them as `custom.myKey` or just `myKey` — both forms resolve to the same value. Omit `key` to return the full snapshot (`{quest, role, activeProjects, todo, todoFile, process: {...}, custom}`); pass `key` to get `{key, value, exists, isBuiltIn}` for one variable — `exists: false` distinguishes an unknown custom key from one with an empty value. **Persistence**: per workspace (one window per workspace), written to `_ai/chat_variables/<workspace>.<host>.chatvariable.yaml`; kept across a window reload, an extension install and a restart — a custom variable stays until it is written again or deleted. **Runs**: custom variables are a process run's parameters, so every run of the quest has its own set — the `default` run's in that file, another run's in `<workspace>.<host>.<run>.chatvariable.yaml` (deleted with the run). Reads and writes go to the active run: a queued Proceed's run while it is sent, else the window's run (the PROCESS view's run list); `run` names another (an unknown one is refused). The built-in keys are one per window.

### `tomAi_readOutputChannel`

Read this VS Code window's output channels (the Output panel), from the files VS Code writes them to — the extension's own (Tom Prompt Queue: sends, retries, errors; Tom AI Anthropic Chat: turns; Tom AI Compaction and Memory Extraction: `history scope:` lines; Tom Extension Debug Log; Tom Tool Log; …) and every other extension's. **Without `channel`**: the channels of the run with their size and last write, and the runs there are. **With `channel`** (its name, any case; else the one name containing it; or its file name such as `12-Tom Prompt Queue.log` when two channels share a name; a `:` in a name may be given or left out, as VS Code leaves it out of the file: `Tom AI: MCP Server` and `Tom AI MCP Server` find the same channel): its lines as `<line>: <text>`, the last `maxLines` (default 200, max 2000) of them; `grep` keeps lines containing the text (any case) or, with `regex: true`, matching the JavaScript regular expression (case-insensitive); `context` adds up to 20 lines around each match, `--` separating groups. `run` picks the extension-host run: 0 (default) is this one, 1 the run before the last window reload, and so on — what an earlier session logged. Channels do not share a timestamp format (ISO, `[HH:MM:SS]`, none), so filter by text, not by time. `truncated: true` when more lines matched than were returned (the earliest left out); `readFromEnd: true` when the file was over 32 MB and only its end was read (line numbers then count from there). Read-only.

### `tomAi_readPastToolResult`

Return the full result body for a past tool call by its replay key. **Key format**: `t<n>` (e.g. `t14`). **Bare numerics are normalised**: passing `key: "14"` resolves the same as `key: "t14"` — the response echoes both `rawKey` (input) and `key` (normalised). **Lookup order**: (1) in-memory ring buffer (fast, session-scoped, ~40 most recent); (2) disk store at `${ai}/trail/<subsystem>/<quest>/tool_results/<key>.json` (tried for `anthropic` then `localLlm` subsystems, survives ring eviction + window reload). Response reports `source: "memory" | "disk"` so the caller knows which layer answered. Stub blocks in the conversation like `[Past tool call tX — …]` remain resolvable here even after eviction. **`sessions`** (a name, a list, or `"all"`): read the key from those sessions' stored results instead (keys are per session); the answer names the `session` it came from, and `alsoIn` the other chosen sessions holding the same key. **Paging**: `offset` (default 0) and `length` (characters, default 30000, at most 200000) pick a page of the result; the answer says `resultSize` (the whole length), `offset`, `length`, `nextOffset` (where the next page starts; null at the end) and `complete` (the whole result in this answer). Read on with `offset: nextOffset` until it is null. This tool's answers are never cut by the inline tool-trail retention.

### `tomAi_releaseImpact`

A release's impact set (RC-T4). Without `write`: `impact/impact_set.yaml` read and answered as data with its `revision` (`exists: false` before it is written; nothing runs). With `write`: `tomspecs :spec-impact-set --walk impact/walk.json --verdicts impact/verdicts.yaml --documents documents --out impact/impact_set.yaml --evaluation impact/evaluation.md --prm <PRM> [--extracts generated-doc/codespecs_extracts] [--backlinks impact/backlinks.json] [--tests-map quality/tests_map.yaml] [--dry-run] --json`, every path in the release folder. The verdicts are the change analyst's, per subtree (TD-21); the evaluation is generated from them; the `PRM`'s impact set reference is set to the file. The walk is the release's own: when `impact/walk.json` is missing (or with `rewalk`) the tool writes it first with `tomspecs :spec-impact-walk --documents <release>/documents --json --out impact/walk.json`. The extracts, back-links and test map are passed when the release has them (from Phase 4 and 5).

**Refused before the run (write):** the convention's refusals (§ 4.23c); `releaseClosed`; `verdictsMissing`; `dirtyInEditor` (a document, the `PRM`, the verdicts or the impact set). The command's `missingVerdict` / `walkMismatch` findings write nothing.

**Answer:** reading `{ok, release, exists, file, revision?, impactSet?}`; writing `{ok, outcome, release, file, walkWritten, dryRun, result}`.

**Arguments:** `release` (required), `write`, `rewalk`, `dryRun`.

### `tomAi_releaseReport`

A release's change report: `tomspecs :spec-release-report --release <release folder> (--base <base release folder> [--base-ref <base tag>] | --from-empty) --out <release folder>/change_report --prm <PRM> [--extracts generated-doc/codespecs_extracts] [--ir irspecs] [--code <folder>…] [--tests <folder>…] [--overwrite] [--dry-run] --json`: its round reports in order, the base-to-release report, the completeness check and what changed in the generated artefacts (part two compares from the base's tag). The base is the release's base release (its `PRM`'s `base`), its tag from its `PRM`; the initial development is compared against nothing. The release's extracts and `irspecs/` are passed when they exist (`ir: false` leaves the IR out); `code` and `tests` are workspace paths.

**Refused before the run:** the convention's refusals (§ 4.23c); `releaseClosed`; `baseNotReleased` (with `base`, `status`); `dirtyInEditor` (the `PRM`). The command refuses an existing `change_report/` that is not empty without `overwrite` (`outNotEmpty`).

**Answer:** `{ok, outcome, release, folder, dryRun, result}`.

**Arguments:** `release` (required), `code`, `tests`, `ir`, `overwrite`, `dryRun`.

### `tomAi_resendQueueItem`

Re-sends the **last dispatched stage** (pre-prompt, main prompt or follow-up) of a queue item without touching its repetition counters, to recover from a rate limit, an exceeded quota, an overload or an interrupted response: the manager picks up where it left off without losing the loop state. It is not `tomAi_addQueueItem`: a resend reuses the SAME item id and runs the previous stage again, a new item starts fresh. The item must have a recorded `lastDispatched` (it was sent at least once); a resend of a never-sent item is an error.

- **Out of credit:** an item stopped for lack of credit (its answer carries `outOfBudget`) continues on another Anthropic profile with `profileId`: the stopped stage is sent as the out-of-budget prompt (what stopped where, the session's live trail, the original prompt), in the item's session (in its slot of that profile's kind), and its later stages run on that profile too. Without `profileId` the same profile is tried again.
- **A subscription limit** (weekly or 5-hour; the answer carries `subscriptionLimit`) stops the item the same way; it resumes by itself at the reset, and `profileId` continues it earlier on another profile.
- **Retry all waiting:** `allWaiting: true` (no `queueItemId`) puts every item parked for a limit back to pending in its order — only those of `run`, and of `profileId` when given — and answers them as `released`.

### `tomAi_searchPastToolResults`

Regex-search across the bodies of past tool results in the ring buffer for this session. **Regex syntax**: JavaScript regex with the `g` flag (always) and `i` flag when `caseSensitive: false` (default). Invalid regex returns `{ok: false, error}`. Each match becomes one snippet with up to `contextChars` (default 120, capped 1000) of surrounding text; whitespace inside the snippet is collapsed to single spaces for readability; `…` markers indicate truncation at either end. Zero-width matches are guarded against. Filters: `toolName` (exact match), `limit` (default 20, capped 200). Response: `{ok, pattern, caseSensitive, entriesScanned, hitCount, hits: [{key, toolName, round, matchIndex, snippet}]}`. Pass any `key` to `tomAi_readPastToolResult` for the full body. **`sessions`** (a name, a list, or `"all"`): instead of this session's ring buffer, every result the chosen sessions stored on disk (evicted ones included), each with its `session`; an unknown session is refused (code `unknownSession`) naming the sessions there are.

### `tomAi_sendItemToQuest`

Put a prompt into the queue of ANOTHER quest's VS Code window on this machine (for this window's own quest use tomAi_addQueueItem). The item is written as an inbox file into the shared queue folder; the target window takes it up at once (or when a window of that quest starts) and queues it with ITS OWN defaults (profile, session, template, auto-send) — `anthropicProfileId` (the Anthropic profile, and so the model), `session` or `newSession` override them. `session`: an existing session of the TARGET quest. `newSession`: `{basedOn?, name?, lifetime?, profile?, contributesToTrailAndMemory?}` — a new session of the target quest, based on an existing one, or fresh when only `name` is given (lifetime continue / per-prompt / per-iteration, default continue; profile default the base's, else the item's; `contributesToTrailAndMemory` default the base's); without `name` it is temporary and deleted once the item and its notification are done. `run`: the TARGET quest's process run the item is queued in (its lane; sessions `<session>@<run>`); default `default`; a run the target does not have is refused (`unknownRun`) — a lane counts from the moment `tomAi_createProcessRun` made it: one its open window created (that window writes its state file, naming the lane, before it answers the creation) and one still waiting in its inbox for its window to start are both taken — and checked again when the target converts the file (then an error item in `default`); a standard run (`default`, `planning`, `quest-keeper`, `quest-master`) is never refused, since the target's window creates its lane at start. Sent into the target's `planning` run (or a release run while its process item runs) it answers `confirmNeeded` and delivers nothing; `confirm: true` sends it. `doneNotificationPrompt`: queued when the item is done or ends in an error that will not recover — in the TARGET queue right after the item, or, with `doneNotificationQuest`, posted into that quest (this one, to hear back directly, without another call of this tool), in `doneNotificationRun` (default: the item's run in the target quest, `default` in another). `${senderQuest}` / `${senderRun}` in the text and the notification prompt are this quest and run, `${itemOutcome}` in the notification prompt `done` or `error: <message>`, `${itemAnswer}` what the item answered (cut at 4,000 characters), `${itemTitle}` its prompt's first line and `${itemTodos}` the todos it ran with their status. `position`: the item's place in the target run's queue — `end` (default), `top` (the top of the queue) or `next` (the next to send); anything else is refused (`invalidPosition`). `pauseAfter`: the target queue pauses after the item (after its notification, if any). The calling agent's quest, run and session go with the item as its `queuedBy`: a todo it completes there sends its done notification (on_done `notify`) back into that run and session. Refused: an unknown quest, this window's own quest, an unknown profile, a missing session or base, a taken session name. Answers `{delivered, targetRunning, targetWindows}`: `targetRunning` is whether a window of that quest has a live heartbeat.

**A control item there** (`control`, as `tomAi_addQueueItem` takes it; `text` is then left out): queued in the target quest's `run` as a control item, at the end (or `position`); prompt fields beside it are refused (`invalidControl`).

**A todo walk in a named run.** `repeatCount` (a number, a chat-variable name of the target, or `<prefix>*`) and `todoIdPattern` (an id, `<prefix>*`, or several comma-separated; a `<prefix>*` repeat count gives it when omitted) travel in the inbox item; the target window queues the item with them, so `repeatCount: "tsm_a*"` with `run: "chg7"` walks the target quest's `tsm_a*` todos, lowest number first, in the lane of its run `chg7`. The sender refuses a run the target quest does not have (`unknownRun`), a prefix ending in a digit (`invalidTodoPrefix`), a repeat count below 1 (`invalidRepeatCount`) and a malformed pattern (`invalidTodoPattern`), with nothing delivered; a run that is gone by the time the target takes the item makes it an error item in `default`. A run is never created by a sent item. The item is queued even when its todos are queued already (it is deliberate). A TODO or GROUP item (`todo` / `group`) needs no `text`: it takes the target quest's walk prompt (its group prompts; the TODO item's form for `todo`), as `tomAi_addQueueItem` does for its own quest.

### `tomAi_sendQueuedPrompt`

Hand a staged or pending queue item to the manager's run loop — the **canonical lifecycle entry point**. The manager will then: send pre-prompts → wait → send main → wait → send follow-up #1 → wait → … → mark sent. Pass `queueItemId`. The answer carries `warning` when a stage of the item runs on an Anthropic profile whose configuration uses the direct API and whose key variable is not in this VS Code's environment: every send of that stage would fail. The item is kept; pick another profile (an Agent SDK one) or have the key set and VS Code restarted.

### `tomAi_setProcessState`

Move a todo's process (the todo as § 10 `tomAi_getProcessState` says: `todoId`, the calling queue item's todo, or the quest's only one in progress). Give any of `process` (without `todoId`: an id from `tomAi_listProcesses` — another process starts at its first phase and step —, `""` clears it, the todo carrying it no more; with `todoId`, `process` names the todo's process; a process is started on a todo with `tomAi_startProcess`), `phase`, `step`, `substep` (applied in that order: a new phase starts at its first step, a step with sub-steps at its first sub-step; a step that already ran in this phase iteration starts at its next iteration), and `phaseIteration` / `stepIteration` / `substepIteration` (set as given; only on a repeatable level, at most its maxIterations; a gate can always be run again). `completed: true` marks the process finished; any other change opens it again. A step's id may be its phase's gate or post-gate step. Every name is checked against the definition; a refusal returns `{ok:false, error}` and changes nothing. On success: `{ok, todo, process, run, state, role, roleChanged}` — moving to a step that names a role also sets the `role` chat variable, so the role description in the system prompt follows the process. Record each move as the work moves on. A step started by the PROCESS view's Proceed moves on by itself when its queued items are done (a process-move marker in the queue); setting the state removes the todo's open marker (`processMoveMarkersRemoved`). `decide` (with `reason`, alone): at a decision step, the target (its label or `to`) — inside the step's Proceed run recorded and taken when the run ends, otherwise the process jumps at once. Another process given without a position starts past the phases and steps its `when:` conditions exclude. `leaveOut` (a text, the reason; given alone): the running phase or step whose `when:` the agent judges does not hold is left out — inside its Proceed run the marker stays and the run ends by leaving it out, without one at once; recorded in the state's `skipped` as the agent's; refused where nothing has a condition to judge.

**A todo's process a process item drives** (collab_execution 04_cex4): `todoId` (default inside a prompt of the process item or of its step's items) moves the todo's `processes` entry instead of a run — only from such a prompt (`queuedByAnother` for any other caller, `noProcessItem` when no item drives it). `decide` takes an option of the decision the item waits at — a gate's, a decision step's or a nested level's end, by its label or kind (`gate-passed`), `confirm` at a user step — and releases the item; a phase / step / sub-step change moves the running level. `process` names the todo's process with `todoId`; without it a process switch is refused (abort the item and queue another). `leaveOut` is for a run's process only. `tomAi_resetProcess {todoId}` aborts the item instead.

### `tomAi_specAddNode`

Add a child under `parentPath` through the runtime's SpecNodeCreator: for a list segment (e.g. `FRE-REQU-LST`) a new item, whose section id is generated from the list's @SectionIdPattern (dated `month`/`day`, default today) or taken from `itemId` (it must keep the pattern prefix and be unique); for a single child its path. Optionally populate it in the same call: `content` sets the new node's value (or its `content` leaf), `fields` sets forms `{ "<form segment relative to the new node, '' for the node itself>": { "<field>": value } }`, `headline` its headline (one line, e.g. `FR-07 — Archive closed orders`), so one call adds a filled, headlined item. Answers the new `path`, `kind`, `sectionId` and `headline`. A refused add returns the runtime's code (unknownChild, patternMismatch, duplicateSectionId, cardinalityExceeded, notAContainer) and the parent's `addable` children; nothing is written. Editor counterparts: doc_add_node, doc_add_list_item. Answers `{ok, written, revision, …, validation: {introduced, resolved, underPath, total}}` — validation found by the runtime's validateDocument, compared before and after the edit across the whole document (a stated count that no longer matches is `countMismatch`) — plus `staleReviewPaths` for YAML review entries left without a node, and `diff` on a dry run. A refused edit writes nothing and returns `{ok:false, code, error}`; the document must be editable (see readOnlyReason in tomAi_specOutline). A path that does not resolve returns `{ok:false, code:"unresolvedPath", nearest:{path, kind, children}}`: the nearest node that does, with its child paths. For more than one change use tomAi_specApplyEdits: one approval, one write, all or nothing.

**Arguments:**

- `parentPath`: A document path: the root section id, then field segments (a field's @SectionId, else its name) and list items `<LIST>-<n>`, e.g. `SBP/introductionAndScope/requirements/functionalRequirements/FRE-REQU-LST-1`. Take paths from tomAi_specOutline rather than composing them.

### `tomAi_specAnnotations`

The review annotations of a TomSpecs document (`*.tomspecs.yaml` or SOM `*.tomspecs.md`) or of a plain annotated Markdown file, read by the runtime's SpecReviewAnnotations: `comments` (id, qualifiedId `SBP C-12`, author, changedAt, text, `context` = the paragraph the comment follows, path, field, line), `questions` (id, topic, text, options with the bold one, recommended letter, answer, open, `changedAt` the header's change time, `answerChangedAt` the team answer's) the members' individual `answers` (members, answer, answerLetter) after a team review, `marks` (`M-<n>`, markKind, oldText, newText, comment, markup, context, changedAt when it has one, `authors` and `votes`) and `conflicts` (`X-<n>`: topic, base, alternatives with their members, decision, open), with `counts` (questions, openQuestions, answeredQuestions, unresolvedQuestions, comments, marks, conflicts, openConflicts), `marksRevision` (what tomAi_specDecideMarks checks mark ids against) and `findings` (annotation problems the runtime reports). `path` keeps those at or below it; `kinds` and `openOnly` narrow the lists; at most `limit` (default 200) of each, `truncated` when more. Lines are 0-based within the value. A plain Markdown file (one the store does not read as a SOM document, e.g. a team review round's `merged/<file>.md`) is read whole, as one value: no `path` (refused), no `marksRevision` (tomAi_specDecideMarks takes TomSpecs documents), `document.plainMarkdown: true`, and each entry's `line` is the file line (1-based). With `dir` instead of `file`: every SOM document under the folder (found as tomAi_specListDocuments finds them) with its `counts` and its number of `findings`, and the `totals` (documents, withAnnotations, the counts, findings) — no lists; which documents still have open questions, unapplied comments or marks, in one call. `maxResults` / `timeBudgetMs` bound it; `truncated` with `stoppedBy` when they did. Annotations (SOM §11.9) live in content values and form-field values: a comment block `> ⬆️ **C-12** (author, 2026-11-07T14:05+01:00): text` (id, author and change time optional), a question block `> **❓ BQ-81 — topic:** question`, options `> - (a) …` with the recommended one bold `> - **(b)** …`, and `> **Answer:**`; inline marks `{++added++}`, `{--removed--}`, `{~~old~>new~~}`, `{==text==}{>>comment<<}`, `{>>comment<<}`; a change comment `{~~old~>new~~}{>>[~~old~>new~~] why?<<}` quotes the change it is about, and records `| accepted` / `| rejected` in its quote when the change is decided; a comment written or edited records its change time (§11.9.10), in a block's header or in the attribution token after an inline comment (`{@2026-11-07T14:05+01:00}`, `{@alice 2026-11-07T14:05+01:00}`). Look first with tomAi_specOutline (paths, editability, revision) or tomAi_specReflect (what the model allows at a path).

**Arguments:**

- `path`: Only annotations at or below this path. A document path: the root section id, then field segments (a field's @SectionId, else its name) and list items `<LIST>-<n>`, e.g. `SBP/introductionAndScope/requirements/functionalRequirements/FRE-REQU-LST-1`. Take paths from tomAi_specOutline rather than composing them.

### `tomAi_specApplyEdits`

Apply several edits to one TomSpecs document as ONE change: one approval, one write, one undo step, all or nothing. The preferred way to make more than one change (add an item, then fill it). `edits` is an ordered list of up to 200 entries, each `{op, …}` with the same arguments as the single tool, minus `file`: setContent {path, text, marked?}, setFormField {path, field, value, marked?}, setHeadline {path, headline}, setCodeSpec {path, codeSpec}, setUnits {path, units}, addNode {parentPath, childSegment, itemId?, month?, day?, content?, fields?, headline?, as?}, setItemSectionId {itemPath, sectionId}, moveListItem {itemPath, toIndex, toList?}, removeListItem {itemPath}, clearSection {path}; and the review annotations: insertComment {path, field?, afterParagraph | afterTextStart | afterTextContains, text, author?, id?}, insertQuestion {question, afterComment? | path + afterParagraph | afterTextStart | afterTextContains}, setAnswer {questionId, answer}, editComment {commentId, text}, assignCommentIds {floor?}, resolveAnnotation {id}, decideMarks {decisions + marksRevision? | all + path?} (mark ids are those of the document as the entry finds it), commentChange {markId, text, author?, marksRevision?} (a change comment quoting the change), editMarkComment {markId, text, marksRevision?}, removeAllAnnotations {}. addNode can bind its new path with `as: "req"`; later entries write `$req` or `$req/FRED` in path, parentPath, itemPath or toList, so an item can be added and filled without knowing its generated id. A move re-points bound names; a later entry that names a path a move changed is refused (`stalePath`) with the new path. Names, ops and the cap are checked before anything runs (`invalidBatch`). Any failing entry aborts the whole batch and writes nothing: `{ok:false, failedOp: {index, op}, code, error, completed}`. On success: `{written, revision, applied, results: [{index, op, …}], bindings, validation: {introduced, resolved, underPath, total}}`, the validation compared before and after the whole batch. `dryRun` returns all of it plus the `diff`, writing nothing. Creating a document is tomAi_specCreateDocument. `validation` is the instance tier only; tomAi_specValidate gives the full picture, the DocSpecs schema tier included. Paths are document paths as in the single tools, e.g. `SBP/introductionAndScope/requirements/functionalRequirements/FRE-REQU-LST-1`. Look first with tomAi_specOutline (paths, editability, revision) or tomAi_specReflect (what the model allows at a path).

### `tomAi_specAssignCommentIds`

Give every comment block without an id the next free `C-<n>`, in document order, so each can be cited and resolved (SpecReviewAnnotations.assignCommentIds). Answers the ids as `assigned` ([] when every comment has one); nothing else changes. Look first with tomAi_specOutline (paths, editability, revision) or tomAi_specReflect (what the model allows at a path). Answers `{ok, written, revision, …, validation: {introduced, resolved, underPath, total}}` — validation found by the runtime's validateDocument, compared before and after the edit across the whole document (a stated count that no longer matches is `countMismatch`) — plus `staleReviewPaths` for YAML review entries left without a node, and `diff` on a dry run. A refused edit writes nothing and returns `{ok:false, code, error}`; the document must be editable (see readOnlyReason in tomAi_specOutline). A path that does not resolve returns `{ok:false, code:"unresolvedPath", nearest:{path, kind, children}}`: the nearest node that does, with its child paths. For more than one change use tomAi_specApplyEdits: one approval, one write, all or nothing.

### `tomAi_specBackfill`

The Phase 3 documents' values carried into the Blueprint as plain values: `tomspecs :spec-backfill <the copies> [--pairs] [--path] --stage-folder <scratch> --json`, then the staged write of § 4.23b. It writes no marks and so takes no author; it writes the Blueprint only. A set still holding inline marks or comment / question blocks is refused (`setHasMarks`): backfill carries the end state of an accepted review, so the marks are decided first (`tomAi_specDecideMarks`, `tomAi_specRemoveAllAnnotations`). A document of the set dirty in an editor refuses it too (it would carry values the editor is about to replace).

**Answer:** `{ok, written, dryRun, file, revision, rendition, changeCount, changes: [{pair, kind, path, field, old, new}], changesCount, left: [{code, pair, blueprint, detail, holder, resolution, info, reason}], leftCount, leftCountsByCode, validation: {introduced, resolved, total}, stageFolders, diff?, diffTruncated?, diffLinesLeftOut?}`. `kind` is `value`, `elementAdded`, `elementRemoved`, `derived` or `revision` (the Blueprint's revision history gains an entry). `left` are the findings backfill does not resolve (an `agent` finding: corrected with the edit tools). `validation` compares the TypeScript runtime's `validateDocument` before and after.

**Arguments:** `files` / `specRoot` (the set); `pairs`; `path` (only findings at or below this Blueprint path); `expectedRevision` (the Blueprint's); `expectedRevisions` (`{file: revision}` of the documents it reads); `stageFolder`; `dryRun`; `limit`.

### `tomAi_specClearSection`

Remove every value under a path (content, form fields, headlines, codeSpecs, list items). The node itself stays part of the model. Answers `{ok, written, revision, …, validation: {introduced, resolved, underPath, total}}` — validation found by the runtime's validateDocument, compared before and after the edit across the whole document (a stated count that no longer matches is `countMismatch`) — plus `staleReviewPaths` for YAML review entries left without a node, and `diff` on a dry run. A refused edit writes nothing and returns `{ok:false, code, error}`; the document must be editable (see readOnlyReason in tomAi_specOutline). A path that does not resolve returns `{ok:false, code:"unresolvedPath", nearest:{path, kind, children}}`: the nearest node that does, with its child paths. For more than one change use tomAi_specApplyEdits: one approval, one write, all or nothing.

**Arguments:**

- `path`: A document path: the root section id, then field segments (a field's @SectionId, else its name) and list items `<LIST>-<n>`, e.g. `SBP/introductionAndScope/requirements/functionalRequirements/FRE-REQU-LST-1`. Take paths from tomAi_specOutline rather than composing them.

### `tomAi_specCodeSpecsGuide`

The CodeSpecs (Phase 4) workflow guides and stage runbooks, packaged with the extension. Without arguments: the two guides — `prompt` (codespecs_prompt.md: Stage A, the extraction run, Stage B, Stage C) and `mapping` (codespecs_mapping.md: concepts, the Phase-4 contract and run procedure §1.1, the todo tree, the parts catalogue, slices and authoring order §4.4, DocSpecs ↔ CodeSpecs linking §9) — with their main sections, and the runbooks. `guide` alone: its full outline. `guide` + `section` (a number such as `6.2` or `1.1.2`): that section with its subsections (a very long one answers its own text and lists its children). `runbook` (codespecs-next-step, -stage-a, -extraction, -stage-b, -stage-c, -authoring-step, -validate): the stage's instructions with `file` / `questId` / `step` / `shared` filled in and its guide sections appended. The same guides are MCP resources (`codespecs-guide://prompt`, `codespecs-guide://mapping`) and the runbooks MCP prompts.

The runbooks follow Phase 4's IR authoring (codespecs_mapping.md §1.1.2): `codespecs-authoring-step` writes IR, one `<spec-root>/irspecs/<CE-CODE>_<canonical id>.ir.yaml` per area, reading the step's `units` and `ir` documents from tomAi_specCodeSpecsStepContext; `codespecs-validate` (stage 5, map and validate) maps each generation unit's package from the IR with tomAi_specCodeSpecsMap (the bundled `tomspecs :ir-map --mapper <the unit's mapper> --ir <spec-root>/irspecs --spec <document> --unit <unit id> --out <out>`; without units, `--mapper dart-tom` writes the trio), then validates the IR with tomAi_specCodeSpecsValidate `ir` (and `regeneratedIr` for check 31); a mapped trio can be checked with `shared` too, which is optional now; `codespecs-stage-c` plans one csproj per generation unit. `codespecs-stage-b` and `codespecs-authoring-step` record a fact no marker argument, marker or area can hold in the run's coverage-gap record (`generated-doc/codespecs_extracts/coverage_gaps.yaml`, contract §2.11) and file the run's gap review (one `csopen<n>`, decision-needed); `codespecs-validate` offers `recordGaps`, and `codespecs-next-step` says an open gap stops the run.

### `tomAi_specCodeSpecsTrace`

Trace between a specification and the code generated from it, by section-id TOKEN — the unit the generated code's back-links (`@CodeSpec(source: […])`, `@DocSpec([DocRef(token)])`) cite. Start from exactly one of: `specPath` (its entries' tokens, the declarations citing them, and with `file` the heading `codeSpec=` forward links of the node and its ancestors), `token`, `codeFile` + `line` (the declaration at or above that line) or `declaration` (a @CodeSpec id or a name) — each token with its extract entries (spec path, verbatim value). With back-links, `agreement` lists the tokens the two ends disagree on: extracted but cited by no declaration (uncited) and cited but held by no in-scope extract (dangling) — the shape of `tomspecs :codespecs-validate` checks 35 and 36. Which declaration should carry a token is not decided. The back-links come from `codeDirs` (the generated trio, read by the tomspecs binary bundled with the extension, `:codespecs-validate --backlinks`) or from `backlinks`, a JSON index `tomspecs :codespecs-validate --backlinks` wrote. Without tomspecs on this platform, `codeDirs` gives none: the trace from `specPath` or `token` goes on from the extracts, without `agreement`, and carries `warnings` (`tomspecs missing on <platform>: no back-link agreement (checks 35, 36)`) and `help`; from `codeFile` or `declaration` it answers `binaryMissing`.

### `tomAi_specCodeSpecsValidate`

Run the 47 codespecs_derivation_contract.md §6 checks over a generated CodeSpecs trio (shared, client, server packages) — or over the trio's IR (irspecs_ir.md), through `tomspecs :codespecs-validate`, the binary bundled with the extension (no Dart SDK needed) or configured (`bridge.executables.tomspecs`). `outcome` is `clean` or `violations` (both ok: the checks ran) or, with ok false, `usageError` (the input was refused: a missing folder, a partial regenerated trio) or `binaryMissing` (no binary for this platform: `expected` is where the bundled one would be, `help` and `page` say how to get or configure one). Each violation: check number and title, the section that defines it, file and line, section-id token or area, message. `notRun` names each check whose corroborating input was not given (extracts for 19 and 32–36, migrations for 13, coreSource for 9, regenerated for 31) — a check that did not run is not a pass. tom_code_specs' vocabulary, whose hook catalogue checks 40 and 41 (protocol-feature hooks, reserved protocol paths) need, ships with the extension and is passed unless `csVocabulary` names another; `inputs` then shows it as `(bundled) resources/codespecs/vocabulary.dart`.

**Arguments:**

- `ir`: the trio's IR — a folder of `*.ir.yaml` documents (`tomspecs :ir-from-codespecs` writes one from a trio; irspecs_ir.md §7) — validated in place of `shared`, `client` and `server`, before any code exists (`tomspecs :codespecs-validate --ir`). The report is the trio's, its `inputs` naming `ir`. Nothing is defaulted: `ir` together with `shared`, `client` or `server` is passed on as given and the binary refuses it (`usageError`, exit 2), as it does a regenerated trio with `ir`.
- `regeneratedIr`: with `ir`, a second generation run's IR folder, for the determinism check (31), which then compares the two runs' IR records file by file (`--regenerated-ir`); without `ir` a `usageError`.
- `shared`, `client`, `server`: the generated packages; `client` and `server` default to the shared folder's siblings. `shared` or `ir` is required.
- `recordGaps`: with `extractsDir`, the mechanical pass of the coverage-gap record (codespecs_derivation_contract.md §2.11, `tomspecs :codespecs-validate --record-gaps`): every token check 35 finds uncited is appended to `coverage_gaps.yaml` beside the extracts as `needs: unknown`, `foundBy: mechanical`, `resolution: open`, unless an `open` or `leaveAsIs` gap already names that token and area. The checks run as without it. The answer's `recordedGaps` lists what this run appended (`id`, `token`, `area`, `message`; `[]` when nothing new).

The record is read with the extracts on every run: a token a `leaveAsIs` gap names for its area is not held against the trio by check 35, and comes back in `leftAsIsGaps` (`token`, `area`, the `gaps` ids, `message`).

### `tomAi_specCommentChange`

Comment on a change mark by its `M-<n>` id (SpecReviewAnnotations.commentChange, SOM §11.9.3): a change comment is written right after the change, quoting it (`{~~ 30 ~> 15 ~~}{>> [~~ 30 ~> 15 ~~] why shorter? <<}`), so it stays understandable once the change is decided — deciding the change keeps the comment and records the outcome in its quote. Answers the new comment's id (`commentId`). Refused, nothing changed: an unknown id or a stale `marksRevision`, a mark that is not a change, a change that has its comment already, an empty text or one holding a mark delimiter or a blank line, an `author` that is not a member id. Edit it later with tomAi_specEditMarkComment; remove it with tomAi_specDecideMarks (either decision). Look first with tomAi_specOutline (paths, editability, revision) or tomAi_specReflect (what the model allows at a path). Answers `{ok, written, revision, …, validation: {introduced, resolved, underPath, total}}` — validation found by the runtime's validateDocument, compared before and after the edit across the whole document (a stated count that no longer matches is `countMismatch`) — plus `staleReviewPaths` for YAML review entries left without a node, and `diff` on a dry run. A refused edit writes nothing and returns `{ok:false, code, error}`; the document must be editable (see readOnlyReason in tomAi_specOutline). A path that does not resolve returns `{ok:false, code:"unresolvedPath", nearest:{path, kind, children}}`: the nearest node that does, with its child paths. For more than one change use tomAi_specApplyEdits: one approval, one write, all or nothing.

### `tomAi_specConvert`

Writes a TomSpecs document in the other format, `*.tomspecs.yaml` → `*.tomspecs.md` or `*.tomspecs.md` → `*.tomspecs.yaml`, with the source's model stamp (`upgradeModelVersion: true`: the current model's). `target` defaults to the same name beside the source; an existing target needs `overwrite`.

- **Refused:** a read-only source (Markdown whose import is not faithful or has parse rejections, or a model version that cannot be edited), a target in the source's format, a target dirty in an editor.
- **No review pass in Markdown:** a YAML source with review entries is refused (`reviewWouldBeDropped`) unless `dropReview: true`; the answer then says how many were left behind, and the source keeps them.
- **Import:** `import: true` takes a rendition that is not in the canonical form — its only problem being that rendering it again gives other text — as its document and writes its YAML of record (answers `imported`, `renditionDiffers`); render the rendition again from the new YAML afterwards. A rendition with rejected blocks or a lossy section is still refused.
- **The rendition guard:** YAML → Markdown over a rendition that holds review annotations the YAML lacks (an answer, a comment, a reply not imported yet) is refused (`renditionHoldsReview`, with the `losses`: kind, id, section) unless `force: true` (§ 4.23b, *A rendition holding review annotations is kept*).
- `dryRun` returns the diff against the target and writes nothing.

### `tomAi_specDecideMarks`

Accept or reject inline marks (SOM §11.9.3): accepting takes the change (an insertion's text, nothing for a deletion, a substitution's new text) and removes a highlight's or comment mark's comment; rejecting undoes it. `decisions` names marks by their `M-<n>` id from tomAi_specAnnotations, each "accept", "reject" or "leave", checked against `marksRevision` (default: the document as it is now) — a stale one is refused (`annotationRefused`) and nothing changes. Or `all`: "accept" / "reject" every mark under `path` (default the whole document). Answers `applied` (id, decision, markup, result) and `malformed` marks left as written. Look first with tomAi_specOutline (paths, editability, revision) or tomAi_specReflect (what the model allows at a path). Answers `{ok, written, revision, …, validation: {introduced, resolved, underPath, total}}` — validation found by the runtime's validateDocument, compared before and after the edit across the whole document (a stated count that no longer matches is `countMismatch`) — plus `staleReviewPaths` for YAML review entries left without a node, and `diff` on a dry run. A refused edit writes nothing and returns `{ok:false, code, error}`; the document must be editable (see readOnlyReason in tomAi_specOutline). A path that does not resolve returns `{ok:false, code:"unresolvedPath", nearest:{path, kind, children}}`: the nearest node that does, with its child paths. For more than one change use tomAi_specApplyEdits: one approval, one write, all or nothing.

**Arguments:**

- `path`: With `all`: only marks at or below this path. A document path: the root section id, then field segments (a field's @SectionId, else its name) and list items `<LIST>-<n>`, e.g. `SBP/introductionAndScope/requirements/functionalRequirements/FRE-REQU-LST-1`. Take paths from tomAi_specOutline rather than composing them.

### `tomAi_specDeriveFields`

The derived places of one document: `tomspecs :spec-derive-fields <the copy> [--unmarked] [--author] [--at] --stage-folder <scratch> --json`, then the staged write of § 4.23b. The derived places are the inverses of links, the links extracted from text, derived values, summaries and counts, filled in three steps. With `marked` (the default) they are written as review marks, signed `author` (default `agent_<role>`, the role you work in: an operation's marks are the agent's work) at `at` (default now); `marked: false` writes plain values, for a document that is new. A rendition holding review annotations the YAML lacks refuses the write (`renditionHoldsReview`, § 4.23b) unless `force: true`.

**Answer:** `{ok, written, dryRun, file, marked, author, revision, rendition, changeCount, changes: [{step, kind, path, field, old, new}], changesCount, unresolved: [{path, code}], unresolvedCount, validation, stageFolders, diff?}`. `dryRun: true` with `changeCount: 0` is the closing-item check of the tom_specs process: nothing left to derive.

**Arguments:** `file` (one document, no set); `marked`; `author`; `at`; `expectedRevision`; `stageFolder`; `dryRun`; `limit`.

### `tomAi_specDiff`

Two versions of a release's documents compared, read-only: `tomspecs :spec-diff (--from <documents> | --from-ref <ref>:releases/<version>/documents) (--to … | --to-ref …) [--repo <product folder>] [--path <path>] [--marks accept|reject|keep] --json`. Each side is `{release, round?, ref?}`: the release's documents in the working tree; at the end commit of one of its round reports (`round`: `round-<n>` or the number, found among the `*.change-report.md` of kind round below the release folder by their `Round` and `ToCommit`); or at a git ref (`ref`: a commit or a tag, read through `git ls-tree` and `git show`). A side at a git version is read relative to the product folder, in its repository, so two such sides must be releases of one product.

**Refused before the run:** the convention's refusals (§ 4.23c); `unknownRound` (with `rounds`); a side with both `round` and `ref`, an unknown `marks`, two git sides of different products (`usageError`).

**Answer:** `{ok, outcome, equal, result}` — `equal` from the exit code (0 equal, 1 different), `result` the command's changes.

**Arguments:** `from` and `to` (required), `path`, `marks` (default accept: every mark accepted, the clean state).

### `tomAi_specEditComment`

Replace the text of a comment block; its marker, id and author stay as written, its change time becomes the edit's (SpecReviewAnnotations.editComment). A qualified id (`SBP C-12`) is accepted; an unknown one is refused (`annotationRefused`). Look first with tomAi_specOutline (paths, editability, revision) or tomAi_specReflect (what the model allows at a path). Answers `{ok, written, revision, …, validation: {introduced, resolved, underPath, total}}` — validation found by the runtime's validateDocument, compared before and after the edit across the whole document (a stated count that no longer matches is `countMismatch`) — plus `staleReviewPaths` for YAML review entries left without a node, and `diff` on a dry run. A refused edit writes nothing and returns `{ok:false, code, error}`; the document must be editable (see readOnlyReason in tomAi_specOutline). A path that does not resolve returns `{ok:false, code:"unresolvedPath", nearest:{path, kind, children}}`: the nearest node that does, with its child paths. For more than one change use tomAi_specApplyEdits: one approval, one write, all or nothing.

### `tomAi_specEditMarkComment`

Replace the comment of an inline mark by its `M-<n>` id (SpecReviewAnnotations.editMarkComment): a `{>> comment <<}`, a change comment (its quote, outcome included, stays as written) or a commented highlight; an attribution token keeps its authors and takes the edit's change time. Refused, nothing changed: an unknown id or a stale `marksRevision`, a mark holding no comment, an empty text or one holding a mark delimiter or a blank line. Comment blocks (`C-<n>`) are edited with tomAi_specEditComment. Look first with tomAi_specOutline (paths, editability, revision) or tomAi_specReflect (what the model allows at a path). Answers `{ok, written, revision, …, validation: {introduced, resolved, underPath, total}}` — validation found by the runtime's validateDocument, compared before and after the edit across the whole document (a stated count that no longer matches is `countMismatch`) — plus `staleReviewPaths` for YAML review entries left without a node, and `diff` on a dry run. A refused edit writes nothing and returns `{ok:false, code, error}`; the document must be editable (see readOnlyReason in tomAi_specOutline). A path that does not resolve returns `{ok:false, code:"unresolvedPath", nearest:{path, kind, children}}`: the nearest node that does, with its child paths. For more than one change use tomAi_specApplyEdits: one approval, one write, all or nothing.

### `tomAi_specExtractAnswers`

The answers of a review round (SOM §11.9.7), as a step folder's `answers.md`: per document (labelled by its file name without the format suffix, e.g. `tom_uam.sbp`) the answered questions and the reviewer comments, each with its section-id chain, its line in the document's Markdown rendition, the question and its answer verbatim or the comment and its author; `includeCommentThreads` (default true) lists each inline comment thread (SOM §11.9.3) as one entry — its passage, then each comment with its author and time — without the change marks; `includeOpen` adds the open questions, `includeMarks` the inline marks. Read through the runtime's extractAnswers / renderAnswers — the text `tomspecs :spec-answers` writes. `files` lists several documents in the order answers.md shows them; fragments of one root are assembled into one document. `path` keeps the subtree at that path. The annotations stay in the documents (tomAi_specRemoveAllAnnotations removes them). Counts: answered, open, comments, marks, threads. Answers `{counts, documents: [{label, root, files, counts}], findings, markdown}` and writes nothing; tomAi_specWriteAnswers writes the file. `findings` lists annotations the runtime cannot read (malformed, misplaced, duplicate id) — the extraction misses them, so `complete: false`. Look first with tomAi_specOutline (paths, editability, revision) or tomAi_specReflect (what the model allows at a path).

**Arguments:**

- `path`: Only the subtree at this document path. A document path: the root section id, then field segments (a field's @SectionId, else its name) and list items `<LIST>-<n>`, e.g. `SBP/introductionAndScope/requirements/functionalRequirements/FRE-REQU-LST-1`. Take paths from tomAi_specOutline rather than composing them.

### `tomAi_specGetSection`

One node of a TomSpecs document with its values. A value leaf (content, scalar, enum, scalar list item) returns `value`; a form returns `fields`, each with its declared type, enum domain, required flag and typed value; a list returns its `items` (path, section id, headline); a section returns its own `values`, its `forms` (every field, value or null) and its structural `children` with list items. Always: kind, section id, headline, codeSpec, and `units` — the section's generation units (SOM §11.2), comma-joined as stored — when it carries any. A path that does not resolve returns `{ok:false, code:"unresolvedPath", nearest:{path, kind, children}}`: the nearest node that does, with its child paths. Look first with tomAi_specOutline (paths, editability, revision) or tomAi_specReflect (what the model allows at a path). Editor counterparts: doc_get_content, doc_get_form_field, doc_section_meta.

**Arguments:**

- `path`: A document path: the root section id, then field segments (a field's @SectionId, else its name) and list items `<LIST>-<n>`, e.g. `SBP/introductionAndScope/requirements/functionalRequirements/FRE-REQU-LST-1`. Take paths from tomAi_specOutline rather than composing them.

### `tomAi_specImpactWalk`

The starting table of a change's impact evaluation (the `tom_specs` process in change mode, Phase 0 › impact › 01-walk): every section of every document root of the model for a specification, filled or not, and the roots the project never created as well (walked over an empty document, `present: false`), so that nothing the SOM covers is missed. In-process on tom_som_typescript_runtime (`specImpactWalk`, `specImpactLevel`, `specImpactWalkMarkdown`); outside VS Code the same walk is `tomspecs :spec-impact-walk`.

Rows: one per class node (the root, each `complex` and `section` field, each list item) and one per list with its item count; an empty list of class elements gets one `template` row `<list>/*` with what a new item holds below it. Each row: `path`, `chain` (the section-id chain, outer first, joined by ` > `), `kind` (root, complex, section, list, item, template), `className`, `depth`, `filled`, `values`, `items`, `routing` (feedsCode, feedsProcess, feedsNothing, documentRoot, unrouted), `routingValues`, `routingDeclaredAt`. The level: `documents` (every root, present or not), `projectIdea`, `extracts`, `gateRecord`, `ir`, `gates`, `tests`, `code`, `phasesReached`, `phasesLeftOut` (Phases 7–8 are not visible on disk).

**Answer:** `{ok, documents: {<rootType>: <file>}, level, roots: [{type, sectionId, present, rows, filled}], rows: [...the page...], total, nextOffset, out?}`; `total` counts the rows the filters keep, `nextOffset` is null on the last page. Refused: neither `release` nor `specRoot` / `files`, or `release` with either, a missing file or folder (`usageError`), two documents of one root (`duplicateRoot`), an unknown root (`unknownRoot`, the model's roots named), an `out` dirty in an editor (`dirtyInEditor`), and a release that does not resolve (the release convention's refusals, § 4.23c).

**A release.** `release` (`<product>@<version>`, § 4.23c) walks the release's own copy of the documents, `releases/<version>/documents/`, its folder giving the level — what `tomspecs :spec-impact-walk --documents` does.

**Arguments:**

- `specRoot`: the spec root of the tom_specs process (e.g. `tom_uam/tom_specs`). Its documents are the `*.tomspecs.yaml` directly in its `documents/` (in the older layout, directly in `phase2_solution_blueprint/` and `phase3_detailed_specifications/`, never in the step folders below them); its files give the level. Required unless `files`.
- `files`: the documents to walk instead, one per root; each is read through the document store (an editor's buffer when open), its root from its `document:` key.
- `tests`, `code`: folders of the project's tests and code, each reported present or absent (Phases 5 and 6). Omitted: not given (`null` in the level).
- `roots`: only these roots' rows (types or section ids), in the answer and in `out`; the walk and the level still cover every root.
- `filled`: true keeps the rows holding values, false the empty ones. `routing`: only rows with that routing. `path`: only rows at or below that document path.
- `limit` (default 200, at most 2000) and `offset`: the page.
- `out`: a workspace file the whole Markdown table of the selected roots and § Level is written to (`filled`, `routing`, `path` and the page narrow the answer only), e.g. a round folder's `walk/impact_walk.md`; written through the store when it exists.

### `tomAi_specInsertComment`

Insert a reviewer comment block `> ⬆️ **C-<n>** (author, time): text` after a paragraph of a value (`afterParagraph`, or `afterTextStart` / `afterTextContains`), through SpecReviewAnnotations.insertComment. The id is `id` when given, else the next free one (the highest `C-<n>` in the document plus one); answers it as `id`. Paragraphs are the blank-line separated blocks of the value (an annotation block is one; a blank line inside fenced code does not end one), counted from 0 as tomAi_specGetSection shows the value; -1 is the start. Instead of the number, name the paragraph by its text: `afterTextStart` (the paragraph that begins with it, trimmed, case-sensitive) or `afterTextContains` (anywhere in it) — annotation blocks are not matched; no match is refused (`anchorNotFound`, with the paragraphs), more than one (`anchorAmbiguous`, with the candidates and their numbers). A missing paragraph is refused (`annotationRefused`). Annotations (SOM §11.9) live in content values and form-field values: a comment block `> ⬆️ **C-12** (author, 2026-11-07T14:05+01:00): text` (id, author and change time optional), a question block `> **❓ BQ-81 — topic:** question`, options `> - (a) …` with the recommended one bold `> - **(b)** …`, and `> **Answer:**`; inline marks `{++added++}`, `{--removed--}`, `{~~old~>new~~}`, `{==text==}{>>comment<<}`, `{>>comment<<}`; a change comment `{~~old~>new~~}{>>[~~old~>new~~] why?<<}` quotes the change it is about, and records `| accepted` / `| rejected` in its quote when the change is decided; a comment written or edited records its change time (§11.9.10), in a block's header or in the attribution token after an inline comment (`{@2026-11-07T14:05+01:00}`, `{@alice 2026-11-07T14:05+01:00}`). Look first with tomAi_specOutline (paths, editability, revision) or tomAi_specReflect (what the model allows at a path). Answers `{ok, written, revision, …, validation: {introduced, resolved, underPath, total}}` — validation found by the runtime's validateDocument, compared before and after the edit across the whole document (a stated count that no longer matches is `countMismatch`) — plus `staleReviewPaths` for YAML review entries left without a node, and `diff` on a dry run. A refused edit writes nothing and returns `{ok:false, code, error}`; the document must be editable (see readOnlyReason in tomAi_specOutline). A path that does not resolve returns `{ok:false, code:"unresolvedPath", nearest:{path, kind, children}}`: the nearest node that does, with its child paths. For more than one change use tomAi_specApplyEdits: one approval, one write, all or nothing.

**Signing and marking.** Without `author` the comment is signed `agent_<role>` — the role of the process position the prompt runs for, else the `role` chat variable (`agent` without one; `src/utils/reviewAuthors.ts`); review member ids are `[a-z0-9_]` only, hence the underscore. Give `author` only to write down what the user said in their name. What especially needs the reviewer is flagged with the review comment mark `{>> check here: <why> <<}` (SOM §11.9.3; `checkHereMark` in `src/utils/reviewAuthors.ts`), in the value or at the start of the comment's text; the MD Browser draws it as a badge followed by the why and its navigation steps through *Marked: check here* and *Agent comments* and filters by author. tomAi_specCommentChange signs the same way (`{@agent_<role> time}` after the comment), as do both ops in tomAi_specApplyEdits.

**Arguments:**

- `path`: The value: a content path (`…/content`), a form with `field`, or a narrative section's own text (the section's path). A document path: the root section id, then field segments (a field's @SectionId, else its name) and list items `<LIST>-<n>`, e.g. `SBP/introductionAndScope/requirements/functionalRequirements/FRE-REQU-LST-1`. Take paths from tomAi_specOutline rather than composing them.

### `tomAi_specInsertQuestion`

Insert a question block (SOM §11.9.2): directly after a comment (`afterComment`, its id — how to ask about a comment), or after a paragraph of the value at `path` (`afterParagraph`, `afterTextStart` or `afterTextContains`). The block is written by the runtime: the header `> **❓ <id> — <topic>:** <text>`, the options one per line with the recommended one bold, an optional `*Recommendation:*` and working assumption, and an empty `> **Answer:**`. Paragraphs are the blank-line separated blocks of the value (an annotation block is one; a blank line inside fenced code does not end one), counted from 0 as tomAi_specGetSection shows the value; -1 is the start. Instead of the number, name the paragraph by its text: `afterTextStart` (the paragraph that begins with it, trimmed, case-sensitive) or `afterTextContains` (anywhere in it) — annotation blocks are not matched; no match is refused (`anchorNotFound`, with the paragraphs), more than one (`anchorAmbiguous`, with the candidates and their numbers). Annotations (SOM §11.9) live in content values and form-field values: a comment block `> ⬆️ **C-12** (author, 2026-11-07T14:05+01:00): text` (id, author and change time optional), a question block `> **❓ BQ-81 — topic:** question`, options `> - (a) …` with the recommended one bold `> - **(b)** …`, and `> **Answer:**`; inline marks `{++added++}`, `{--removed--}`, `{~~old~>new~~}`, `{==text==}{>>comment<<}`, `{>>comment<<}`; a change comment `{~~old~>new~~}{>>[~~old~>new~~] why?<<}` quotes the change it is about, and records `| accepted` / `| rejected` in its quote when the change is decided; a comment written or edited records its change time (§11.9.10), in a block's header or in the attribution token after an inline comment (`{@2026-11-07T14:05+01:00}`, `{@alice 2026-11-07T14:05+01:00}`). Look first with tomAi_specOutline (paths, editability, revision) or tomAi_specReflect (what the model allows at a path). Answers `{ok, written, revision, …, validation: {introduced, resolved, underPath, total}}` — validation found by the runtime's validateDocument, compared before and after the edit across the whole document (a stated count that no longer matches is `countMismatch`) — plus `staleReviewPaths` for YAML review entries left without a node, and `diff` on a dry run. A refused edit writes nothing and returns `{ok:false, code, error}`; the document must be editable (see readOnlyReason in tomAi_specOutline). A path that does not resolve returns `{ok:false, code:"unresolvedPath", nearest:{path, kind, children}}`: the nearest node that does, with its child paths. For more than one change use tomAi_specApplyEdits: one approval, one write, all or nothing.

**Arguments:**

- `path`: The value: a content path (`…/content`), a form with `field`, or a narrative section's own text (the section's path). A document path: the root section id, then field segments (a field's @SectionId, else its name) and list items `<LIST>-<n>`, e.g. `SBP/introductionAndScope/requirements/functionalRequirements/FRE-REQU-LST-1`. Take paths from tomAi_specOutline rather than composing them.

### `tomAi_specMergeReviews`

Merge a team review round's returned copies (SOM §11.9.9) through the runtime's `mergeReviews` into `consolidated/<file>` per document in the team notation of §11.9.8, and write the reports to `consolidated/merge-report.json` (`{format, documents: [{file, document, report}]}`). A returned copy (`returned/<member>/<file>`) is merged when it differs from the base; one identical to it is left out unless `includeUnchanged`. What the merge writes: a change one or several members made becomes an inline mark naming them (`{~~ 100 ~> 200 ~~}{@alice}`); a member's decision on a base mark becomes a vote on it, and a base mark every copy decided the same way is applied (`unanimous`); a member's answer becomes an individual answer `**Answer (alice, bob):**` above the team's empty `**Answer:**`; new comments are numbered on; an item a copy added is added; where members changed one passage differently, a conflict block `> ⚖️ **X-<n> — <topic>:**` lists the base and each member's alternative with an empty `> **Decision:**` (tomAi_specDecideConflicts). A `returned/<member>/` folder of nobody on the round's team is a guest's: the merge writes a question proposing them for the next round's team, and needs their name and role (`guests`, kept in review.yaml; refused as `guestUnnamed` until given). A TomSpecs document gets a draft revision entry (the next minor version, the round's date and author, the team and the reviewers). Refused, nothing written: `guestUnnamed`, `structureMismatch` (a copy that does not fit the base, named with its problem), `nothingReturned`. Answers per document (`documents`) its merged file, `mergedCopies`, `notReturned`, the `summary` of the counts and the report (reviewers with `guest`, conflicts with path, field, paragraph and members, votes, unanimous, answers, comments, additions, guestQuestions, revision); for one document also `report` and `merged` at the top, the `summary` summed over the documents, `notMerged` (documents nobody returned) and what to do next; `dryRun` answers `mergedText` and writes nothing. The merge is recorded in review.yaml (the round's `merged`).

### `tomAi_specMoveListItem`

Move a list item to `toIndex` (0-based) within its list, or into `toList` (a list of the same element class; the item's id must fit the destination's pattern). The section id is the identity and the path the position: the list is renumbered and values travel with their item. Answers `renamed` (old → new item path for every item that moved — any path you hold below the list may have changed) and `pinnedIds`. In YAML files the `review:` entries follow their items. Answers `{ok, written, revision, …, validation: {introduced, resolved, underPath, total}}` — validation found by the runtime's validateDocument, compared before and after the edit across the whole document (a stated count that no longer matches is `countMismatch`) — plus `staleReviewPaths` for YAML review entries left without a node, and `diff` on a dry run. A refused edit writes nothing and returns `{ok:false, code, error}`; the document must be editable (see readOnlyReason in tomAi_specOutline). A path that does not resolve returns `{ok:false, code:"unresolvedPath", nearest:{path, kind, children}}`: the nearest node that does, with its child paths. For more than one change use tomAi_specApplyEdits: one approval, one write, all or nothing.

**Arguments:**

- `itemPath`: A document path: the root section id, then field segments (a field's @SectionId, else its name) and list items `<LIST>-<n>`, e.g. `SBP/introductionAndScope/requirements/functionalRequirements/FRE-REQU-LST-1`. Take paths from tomAi_specOutline rather than composing them.

### `tomAi_specNormalize`

The one-time pass to canonical value Markdown (SOM §11.3, *Markdown inside a value*): `tomspecs :spec-normalize <the copies> --worklist <scratch>/worklist.md --stage-folder <scratch> --json`, then the staged write of § 4.23b. Each value is written in its canonical form: the review flag `___check here___ <why>` as the comment mark `{>> check here: <why> <<}`, then tables, emphasis, references, lead-ins (a bold line heading a paragraph), placeholders, URLs and spacing; the provenance notes in the reading notation. The write carries **no change marks**, also in a release in work: a normalization changes the Markdown form of a value, not what it says. A document dirty in an editor refuses the write (`dirtyInEditor`), so does a dirty `worklist` file. A document whose rendition holds review annotations the YAML lacks is left as it is and named in `refusedDocuments`; the others are written (`force: true` overwrites it; § 4.23b).

**Answer:** `{ok, written, dryRun, documents: [{file, revision, rendition, counts: {provenance, checkHere, table, emphasis, reference, leadIn, placeholder, url, spacing}, changes: [{path, field, cases, before, after}], provenance, worklist: [{kind, path, field, line, text}]}], changeCount, counts, worklistCount, worklistMarkdown, worklistFile?, diff?}`. The worklist is what the normalizer leaves for an agent to rewrite: `boldLine` (a bold line heading no paragraph), `codeSpanSpaces` (a code span with spaces inside), `html` (an HTML-shaped tag it kept), `underscoreRun`. `worklistMarkdown` is its Markdown form, the documents named by their workspace paths; `worklistFile` the file it was written to.

**Arguments:** `files` (required, the documents); `dryRun` (answers the changes, the worklist and the diff; writes nothing, the worklist file neither); `worklist` (a `*.md` file the worklist is written to); `expectedRevisions`; `limit`.

### `tomAi_specOutline`

The instance tree of a TomSpecs document under `path` (default: the root), pre-order, `depth` levels deep (default 2, max 12). Per node: path, kind (root/complex/section/list/listItemComplex/listItemScalar/form/content/scalar/enumValue), section id, headline, codeSpec, `units` (when set), filled, and the item count for lists. Every declared child appears, filled or not, so the outline also shows where content can go; `filledOnly: true` leaves empty subtrees out. Paged: `limit` (default 200) and `offset`; `nextOffset` is set when more follow. Also returns the document's format, stamp, editability, readOnlyReason and revision. A path that does not resolve returns `{ok:false, code:"unresolvedPath", nearest:{path, kind, children}}`: the nearest node that does, with its child paths. Editor counterpart: doc_outline.

**Arguments:**

- `path`: Start node. Default: the document root. A document path: the root section id, then field segments (a field's @SectionId, else its name) and list items `<LIST>-<n>`, e.g. `SBP/introductionAndScope/requirements/functionalRequirements/FRE-REQU-LST-1`. Take paths from tomAi_specOutline rather than composing them.

### `tomAi_specPrefill`

A Phase 3 document started from the Blueprint: `tomspecs :spec-prefill <the copies> --root <type> --target <file> [--pairs] --stage-folder <scratch> --json`, then the staged write of § 4.23b. Every pair of `root` the document holds nothing of yet is filled once from the Blueprint, then its derived places; a pair whose anchor holds a value is skipped, so a second run writes nothing.

**The target:** `target`, or under `specRoot` by default `phase3_detailed_specifications/<project>.<abbreviation>.tomspecs.yaml`, the project taken from the Blueprint's file name (`tom_uam.sbp.tomspecs.yaml` → `tom_uam.rsp.tomspecs.yaml` for `RSP`); with `files` it is required. A target that exists must be a document of `root` (else `rootMismatch`) and joins the set; it is filled, never overwritten. A new target is written YAML only (with its rendition) and is refused when a file appears there between staging and writing (`exists`).

**Answer:** `{ok, created, written, dryRun, file, revision, rendition, filledPairs, skippedPairs, derivedChangeCount, findingCount, findings: [{path, code}], findingsCount, stageFolders, diff?}`. The findings are the agent's work list.

**Arguments:** `files` / `specRoot`; `root` (required: the section id, e.g. `RSP`, or the type); `target`; `pairs`; `expectedRevision` (when the target exists); `stageFolder`; `dryRun`; `limit`.

### `tomAi_specReflect`

What the TomSpecs model says, no document needed. By `path`: the node kind, its field (kind, type, section-id pattern, form fields with types and enum domains, headline, doc comment, annotations such as @MapsTo, @DetailedIn and @CodeSpecKind) and its class with every child field; for a list, the item class. By `className`: that class. With `file`, also `addable` / `notAddable`: the child segments the runtime's add rule (checkAddNode) accepts under `path` in that document now, and why the others are refused (e.g. a single child already present). `brief: true` drops doc comments and annotations. A path that does not resolve returns `{ok:false, code:"unresolvedPath", nearest:{path, kind, children}}`: the nearest node that does, with its child paths. Editor counterparts: doc_reflect, model_get_section, model_children.

**Arguments:**

- `path`: A model path. A document path: the root section id, then field segments (a field's @SectionId, else its name) and list items `<LIST>-<n>`, e.g. `SBP/introductionAndScope/requirements/functionalRequirements/FRE-REQU-LST-1`. Take paths from tomAi_specOutline rather than composing them. Exactly one of path / className.

### `tomAi_specRemoveAllAnnotations`

Remove every review annotation of the document and write it back (SpecReviewAnnotations.removeAllAnnotations): every inline mark accepted, every comment and question block removed, answered or not — the document as it reads once a review round is integrated (step 05, Result). The whole document; for part of it use tomAi_specDecideMarks with `all` and tomAi_specResolveAnnotation. Answers `removed` (comments, questions, openQuestions, marks, counted before), `applied` (each mark accepted) and `malformed` marks left as written. Collect the answers first (tomAi_specWriteAnswers): what is removed here is gone from the document. `dryRun` shows the diff. Look first with tomAi_specOutline (paths, editability, revision) or tomAi_specReflect (what the model allows at a path). Answers `{ok, written, revision, …, validation: {introduced, resolved, underPath, total}}` — validation found by the runtime's validateDocument, compared before and after the edit across the whole document (a stated count that no longer matches is `countMismatch`) — plus `staleReviewPaths` for YAML review entries left without a node, and `diff` on a dry run. A refused edit writes nothing and returns `{ok:false, code, error}`; the document must be editable (see readOnlyReason in tomAi_specOutline). A path that does not resolve returns `{ok:false, code:"unresolvedPath", nearest:{path, kind, children}}`: the nearest node that does, with its child paths. For more than one change use tomAi_specApplyEdits: one approval, one write, all or nothing.

### `tomAi_specRemoveListItem`

Remove a list item and every value under it. The other items keep their paths. Editor counterpart: doc_remove_list_item. Answers `{ok, written, revision, …, validation: {introduced, resolved, underPath, total}}` — validation found by the runtime's validateDocument, compared before and after the edit across the whole document (a stated count that no longer matches is `countMismatch`) — plus `staleReviewPaths` for YAML review entries left without a node, and `diff` on a dry run. A refused edit writes nothing and returns `{ok:false, code, error}`; the document must be editable (see readOnlyReason in tomAi_specOutline). A path that does not resolve returns `{ok:false, code:"unresolvedPath", nearest:{path, kind, children}}`: the nearest node that does, with its child paths. For more than one change use tomAi_specApplyEdits: one approval, one write, all or nothing.

**Arguments:**

- `itemPath`: A document path: the root section id, then field segments (a field's @SectionId, else its name) and list items `<LIST>-<n>`, e.g. `SBP/introductionAndScope/requirements/functionalRequirements/FRE-REQU-LST-1`. Take paths from tomAi_specOutline rather than composing them.

### `tomAi_specRenameId`

A section id renamed in every document of the set at once: `tomspecs :spec-rename-id <the copies> --from <id> --to <id> --json` — the item's own id and every link naming it. Refused when `to` exists already (`exists`, the documents naming it). Every changed document is staged into its step folder and then written, as in § 4.23b (the command has no stage folder of its own: the tool stages).

**Answer:** `{ok, written, dryRun, changeCount, changes: [{document, kind, path, field, old, new}], changesCount, files: [{file, revision, rendition}], stageFolders, diff?}`.

**Arguments:** `files` / `specRoot`; `from`, `to` (required); `expectedRevisions`; `stageFolder`; `dryRun`; `limit`.

### `tomAi_specRender`

A TomSpecs document as the DocSpecs Markdown a reader sees — how to read a YAML-stored spec as prose. With `path`, only that subtree, under its ancestors' headings. The header keeps the document's own model version. Writes nothing; tomAi_specConvert writes a file. Look first with tomAi_specOutline (paths, editability, revision) or tomAi_specReflect (what the model allows at a path).

**Stripped renditions.** The switches of `tomspecs :spec-render` (SOM §11.10, the runtime's `SpecDocumentStrip`) take the reading notation's secondary kinds out of the rendition:

- `drop` — removed with their content; `unmark` — their markers removed, their content kept; `appendix` — moved, with their content, into the appendix *Notes*. Each takes kind names — `provenance`, `trace`, `editorial`, `aside`, `comments` (the review annotations: drop only) or `all` (every kind no other list names) — as a list, items possibly comma-joined, or one comma-joined string.
- `appendixReferences` — each moved element leaves a link `[n]` to its entry (needs `appendix`); `headingDivs` — sections deeper than level 6 as styled-div headings (`<div class="heading7" …>`).
- `refs`, `records` and `rejected` are never dropped or unmarked: no name reaches them.
- `withoutAnnotations: true` is `drop: ["comments"]` — every inline mark accepted, every comment and question block removed — and combines with `drop`.
- The CLI's usage errors answer `{ok: false, code: "usageError", error}`: an unknown name, a name in two lists, `comments` to unmark or move, appendix references without an appendix, an empty name list.

With a switch the whole document is stripped and the answer adds `readableHeader` (the `<!-- readable: drop=…; unmark=…; appendix=…; appendix-references; headings=divs; of=<file>@<revision>; commit=<sha>[+dirty] -->` line the rendition carries), `stripped` (per kind: `dropped`, `unmarked`, `moved`), `kept` (values the emptying rule kept, with the finding that would have followed), `appendixEntries`, `valuesChanged`, `report` (the CLI's report lines) and `valid` (with `findings` when the stripped document is not). With `path` a subtree of the stripped document is rendered, without the readable header, the appendix or heading divs.

**Arguments:**

- `path`: Render only this subtree. A document path: the root section id, then field segments (a field's @SectionId, else its name) and list items `<LIST>-<n>`, e.g. `SBP/introductionAndScope/requirements/functionalRequirements/FRE-REQU-LST-1`. Take paths from tomAi_specOutline rather than composing them.
- `drop`, `unmark`, `appendix`: kind names, a list or comma-joined.
- `appendixReferences`, `headingDivs`, `withoutAnnotations`: booleans, default false.

### `tomAi_specResolveAnnotation`

Remove one comment or question by id once it has been applied to the document (SpecReviewAnnotations.resolve); a qualified comment id (`SBP C-12`) is accepted. A question of a combined block takes only its own lines. The surrounding text stays. Inline marks are decided with tomAi_specDecideMarks instead. Look first with tomAi_specOutline (paths, editability, revision) or tomAi_specReflect (what the model allows at a path). Answers `{ok, written, revision, …, validation: {introduced, resolved, underPath, total}}` — validation found by the runtime's validateDocument, compared before and after the edit across the whole document (a stated count that no longer matches is `countMismatch`) — plus `staleReviewPaths` for YAML review entries left without a node, and `diff` on a dry run. A refused edit writes nothing and returns `{ok:false, code, error}`; the document must be editable (see readOnlyReason in tomAi_specOutline). A path that does not resolve returns `{ok:false, code:"unresolvedPath", nearest:{path, kind, children}}`: the nearest node that does, with its child paths. For more than one change use tomAi_specApplyEdits: one approval, one write, all or nothing.

### `tomAi_specRoundEnd`

The end of a review round of a release: `tomspecs :spec-round-end --release <release folder> --from-commit <commit> --out <step folder> --prm <PRM> --expected-revision <document>=<revision>… [--report-only] [--dry-run] --json`. It writes the round change report `<round>.change-report.md` into the step folder — every section the round changed, as it stood at the round start (read through `git show`, never a checkout) and as it stands now — and then removes the release change marks from the release's documents.

The step folder is `stepFolder` (relative to the release folder), by default the release's current step folder: the last step folder (`currentStepFolder`) of the last phase folder (by name, the process order) that has one. Each document's revision, as the document store reads it, is passed as `--expected-revision`; `expectedRevisions` (`{file: revision}`, a workspace path or a file name) refuses a document that moved since you read it.

**Refused before the run:** the convention's refusals (§ 4.23c); `releaseClosed`; `initialDevelopment`; `noStepFolder`; a step folder outside the release (`usageError`); `dirtyInEditor` (a document or the `PRM`); `revisionConflict` (with `revision`).

**Answer:** `{ok, outcome, release, stepFolder, dryRun, result}`.

**Arguments:** `release` and `fromCommit` (required), `reportOnly`, `stepFolder`, `expectedRevisions`, `dryRun`.

### `tomAi_specSearch`

Search one TomSpecs document (`*.tomspecs.yaml` or SOM `*.tomspecs.md`) with the runtime's query engine. All given filters are AND-combined: `text` over content, form values and headlines (a node's stored headline, else its model doc comment), `kinds`, `className` (a list item's or section's model class), `sectionIdExact` / `sectionIdPrefix` (a node's section id; a list item's is its own — the stored id, else the list's pattern with its position, as its heading shows — so `FRE-REQU-ORDER-CAPTURE` finds that item, while the list's id `FRE-REQU-LST` finds only the list), `pathGlob` (`*` within one segment, `**` across), `mapsTo` / `detailedIn` (a root type such as `D03InformationModel`), and `state` (`empty` / `nonEmpty`; review state is not searchable). Returns `total`, the first page of matches `{path, kind, classId, headline, snippet, matchSpans}` and, when more remain, a `cursorId` for tomAi_specSearchIterate. A snippet longer than 320 characters is a window around the first match, with `snippetOffset` and `valueLength`; spans are relative to the snippet. With `regex: true`, `text` is a pattern: The pattern language is the runtime's portable subset, identical in every SOM runtime: `.` any character, `*` `+` `?` greedy quantifiers, `[...]` / `[^...]` classes with ranges, `^` / `$` anchoring the whole value, `\` + punctuation for that character. There is no alternation, grouping or `{n}`: `(`, `)`, `|`, `{`, `}` match themselves. `\d`, `\w`, `\s`, `\b` and any other `\` + letter or digit are rejected. A rejected pattern returns `code: "patternError"`. Look first with tomAi_specOutline (paths, editability, revision) or tomAi_specReflect (what the model allows at a path). Editor counterpart: doc_search.

### `tomAi_specSetAnswer`

Write the answer of a question after its `**Answer:**` (SpecReviewAnnotations.setAnswer): the option letter first when it picks one, `(b) because …`; several lines stay inside the quote. "" clears it and reopens the question. An unknown question id is refused (`annotationRefused`). Look first with tomAi_specOutline (paths, editability, revision) or tomAi_specReflect (what the model allows at a path). Answers `{ok, written, revision, …, validation: {introduced, resolved, underPath, total}}` — validation found by the runtime's validateDocument, compared before and after the edit across the whole document (a stated count that no longer matches is `countMismatch`) — plus `staleReviewPaths` for YAML review entries left without a node, and `diff` on a dry run. A refused edit writes nothing and returns `{ok:false, code, error}`; the document must be editable (see readOnlyReason in tomAi_specOutline). A path that does not resolve returns `{ok:false, code:"unresolvedPath", nearest:{path, kind, children}}`: the nearest node that does, with its child paths. For more than one change use tomAi_specApplyEdits: one approval, one write, all or nothing.

### `tomAi_specSetCodeSpec`

Set the heading-level `codeSpec=` routing marker of a section (the CodeSpecs mapping reads it, e.g. `CsOrder,CsOrder.captureFromEdi`); null or "" removes it. Answers `{ok, written, revision, …, validation: {introduced, resolved, underPath, total}}` — validation found by the runtime's validateDocument, compared before and after the edit across the whole document (a stated count that no longer matches is `countMismatch`) — plus `staleReviewPaths` for YAML review entries left without a node, and `diff` on a dry run. A refused edit writes nothing and returns `{ok:false, code, error}`; the document must be editable (see readOnlyReason in tomAi_specOutline). A path that does not resolve returns `{ok:false, code:"unresolvedPath", nearest:{path, kind, children}}`: the nearest node that does, with its child paths. For more than one change use tomAi_specApplyEdits: one approval, one write, all or nothing.

**Arguments:**

- `path`: A document path: the root section id, then field segments (a field's @SectionId, else its name) and list items `<LIST>-<n>`, e.g. `SBP/introductionAndScope/requirements/functionalRequirements/FRE-REQU-LST-1`. Take paths from tomAi_specOutline rather than composing them.

### `tomAi_specSetContent`

Set the value of a content or scalar leaf (a `…/content` path, or a scalar list item) through the runtime's SpecEditor. `text` null or empty clears it. A typed leaf takes a number or boolean, or a string it can read; a value its type cannot read (an int leaf given "lots" or 2.5, an enum leaf a name outside its domain) is refused as `code: "wrongValue"` with the leaf's `field` (name, type, enum domain), as tomAi_specSetFormField answers. For form fields use tomAi_specSetFormField. Editor counterpart: doc_set_content. With `marked: true` the new text is written as a change the reviewer can accept or reject (SOM §11.9.3, through SpecReviewAnnotations.setMarked): its differences against the value there now become inline marks (`{++added++}`, `{--removed--}`, `{~~old~>new~~}`), so accepting every mark gives the new text and rejecting every mark the old one. A value already holding marks is compared from its original, so a second edit of a passage updates its mark instead of nesting one. A typed value takes marks too: given as the text its type reads (an enum name, a number, a boolean), it reads as its old value until the change is accepted; a value its type cannot read is refused (`wrongValue`). Answers `marked: true`. A change that cannot be marked throughout (a difference inside fenced code, text holding mark delimiters) is refused (`markInexact`), never written unmarked; marks stay outside the reading notation, the changed lines marked whole when word-level marks would cross a citation, span or div (else `markAcrossNotation`). Without `author` the marks are signed `agent_<role>`. Read and decide the marks with tomAi_specAnnotations and tomAi_specDecideMarks. Answers `{ok, written, revision, …, validation: {introduced, resolved, underPath, total}}` — validation found by the runtime's validateDocument, compared before and after the edit across the whole document (a stated count that no longer matches is `countMismatch`) — plus `staleReviewPaths` for YAML review entries left without a node, and `diff` on a dry run. A refused edit writes nothing and returns `{ok:false, code, error}`; the document must be editable (see readOnlyReason in tomAi_specOutline). A path that does not resolve returns `{ok:false, code:"unresolvedPath", nearest:{path, kind, children}}`: the nearest node that does, with its child paths. For more than one change use tomAi_specApplyEdits: one approval, one write, all or nothing.

**Arguments:**

- `path`: A document path: the root section id, then field segments (a field's @SectionId, else its name) and list items `<LIST>-<n>`, e.g. `SBP/introductionAndScope/requirements/functionalRequirements/FRE-REQU-LST-1`. Take paths from tomAi_specOutline rather than composing them.

### `tomAi_specSetFormField`

Set one field of a form, typed by its declaration: an `int` field takes a whole number (2.5 is refused), a `double` a number, a `bool` true/false, an enum one of its names; a string is stored as written and must read back as the declared type. A wrong value returns `code: "wrongValue"` with the field's type and enum domain; an unknown field returns the form's fields. null or "" clears it. tomAi_specGetSection shows each form's fields. Editor counterpart: doc_set_form_field. With `marked: true` the new text is written as a change the reviewer can accept or reject (SOM §11.9.3, through SpecReviewAnnotations.setMarked): its differences against the value there now become inline marks (`{++added++}`, `{--removed--}`, `{~~old~>new~~}`), so accepting every mark gives the new text and rejecting every mark the old one. A value already holding marks is compared from its original, so a second edit of a passage updates its mark instead of nesting one. A typed value takes marks too: given as the text its type reads (an enum name, a number, a boolean), it reads as its old value until the change is accepted; a value its type cannot read is refused (`wrongValue`). Answers `marked: true`. A change that cannot be marked throughout (a difference inside fenced code, text holding mark delimiters) is refused (`markInexact`), never written unmarked; marks stay outside the reading notation, the changed lines marked whole when word-level marks would cross a citation, span or div (else `markAcrossNotation`). Without `author` the marks are signed `agent_<role>`. Read and decide the marks with tomAi_specAnnotations and tomAi_specDecideMarks. Answers `{ok, written, revision, …, validation: {introduced, resolved, underPath, total}}` — validation found by the runtime's validateDocument, compared before and after the edit across the whole document (a stated count that no longer matches is `countMismatch`) — plus `staleReviewPaths` for YAML review entries left without a node, and `diff` on a dry run. A refused edit writes nothing and returns `{ok:false, code, error}`; the document must be editable (see readOnlyReason in tomAi_specOutline). A path that does not resolve returns `{ok:false, code:"unresolvedPath", nearest:{path, kind, children}}`: the nearest node that does, with its child paths. For more than one change use tomAi_specApplyEdits: one approval, one write, all or nothing.

**Arguments:**

- `path`: The form's path. A document path: the root section id, then field segments (a field's @SectionId, else its name) and list items `<LIST>-<n>`, e.g. `SBP/introductionAndScope/requirements/functionalRequirements/FRE-REQU-LST-1`. Take paths from tomAi_specOutline rather than composing them.

### `tomAi_specSetHeadline`

Set the stored headline of a section, list item or the root; null or "" returns it to its default title. A headline is one line (a line break is refused as `invalidHeadline`: it would end the Markdown heading). A new item can get its headline in tomAi_specAddNode already. With `marked: true` the new headline is written as a change the reviewer can accept or reject (SOM §11.9.3): inline marks under the reserved field `@headline`, listed by tomAi_specAnnotations and decided by tomAi_specDecideMarks like any other; `author` and `at` as for tomAi_specSetContent; null or "" marks the whole headline deleted. Answers `{ok, written, revision, …, validation: {introduced, resolved, underPath, total}}` — validation found by the runtime's validateDocument, compared before and after the edit across the whole document (a stated count that no longer matches is `countMismatch`) — plus `staleReviewPaths` for YAML review entries left without a node, and `diff` on a dry run. A refused edit writes nothing and returns `{ok:false, code, error}`; the document must be editable (see readOnlyReason in tomAi_specOutline). A path that does not resolve returns `{ok:false, code:"unresolvedPath", nearest:{path, kind, children}}`: the nearest node that does, with its child paths. For more than one change use tomAi_specApplyEdits: one approval, one write, all or nothing.

**Arguments:**

- `path`: A document path: the root section id, then field segments (a field's @SectionId, else its name) and list items `<LIST>-<n>`, e.g. `SBP/introductionAndScope/requirements/functionalRequirements/FRE-REQU-LST-1`. Take paths from tomAi_specOutline rather than composing them.

### `tomAi_specSetItemSectionId`

Rename a list item's section id. The id must keep the list's @SectionIdPattern prefix and be unique in the list; a refusal names the pattern. Paths do not change (the path is the position). Answers `{ok, written, revision, …, validation: {introduced, resolved, underPath, total}}` — validation found by the runtime's validateDocument, compared before and after the edit across the whole document (a stated count that no longer matches is `countMismatch`) — plus `staleReviewPaths` for YAML review entries left without a node, and `diff` on a dry run. A refused edit writes nothing and returns `{ok:false, code, error}`; the document must be editable (see readOnlyReason in tomAi_specOutline). A path that does not resolve returns `{ok:false, code:"unresolvedPath", nearest:{path, kind, children}}`: the nearest node that does, with its child paths. For more than one change use tomAi_specApplyEdits: one approval, one write, all or nothing.

**Arguments:**

- `itemPath`: A document path: the root section id, then field segments (a field's @SectionId, else its name) and list items `<LIST>-<n>`, e.g. `SBP/introductionAndScope/requirements/functionalRequirements/FRE-REQU-LST-1`. Take paths from tomAi_specOutline rather than composing them.

### `tomAi_specSetUnits`

Set a section's generation units (SOM §11.2), the counterpart of tomAi_specSetCodeSpec, through the runtime's `setUnits`: the ids of the generation-unit entries (`GENUN-UNIT-LST` under `…/basicRequirements/architectureStyle`, each with its `unitId`) that the section's artefacts are generated into, stored beside `codeSpec` — the Markdown heading `<!--[ID] codeSpec="…" units="a,b"-->`, the YAML key `units:` after `codeSpec:`. `units` is a list of ids or a comma-joined string; ids are trimmed and may hold no space or quote (`invalidInput`); null, `""` or `[]` clears it, returning the section to the default: every unit whose mappings hold the area. Answers the stored ids as `units` (null when cleared). The CodeSpecs extracts carry the nearest stored `units` of each entry (else the default) — tomAi_specCodeSpecsQueryExtracts and tomAi_specCodeSpecsStepContext show them. Validation reports an id no unit declares (`unknownUnit`) and units on a section that routes nothing to CodeSpecs (`unitsUnrouted`) in the answer's `validation.introduced`. Also the `setUnits` op of tomAi_specApplyEdits. Answers `{ok, written, revision, …, validation: {introduced, resolved, underPath, total}}`; a refused edit writes nothing; `dryRun` and `expectedRevision` as for every edit.

**Arguments:**

- `path`: A document path: the root section id, then field segments (a field's @SectionId, else its name) and list items `<LIST>-<n>`, e.g. `SBP/introductionAndScope/requirements/functionalRequirements/FRE-REQU-LST-1`. Take paths from tomAi_specOutline rather than composing them.
- `units`: The generation-unit ids, e.g. `["meridian_codespec_server"]` or `"meridian_codespec_server,meridian_codespec_client"`; null, `""` or `[]` clears them.

### `tomAi_specLint`

A TomSpecs document's Markdown values against the shared Markdown lint rules, read-only: `tomspecs :spec-lint <documents> --config <.markdownlint-cli2.yaml> [--spec-root <dir>] [--strict] --json` (tom_specs_clitool, doc/process_checks.md § Linting a document's values). Each Markdown value (content, a section's body, a form's preamble, a `String` form field that is no code, URL, enum or reference field) is written in its canonical form to a file of its own, and markdownlint-cli2 lints them with the rules of the `.markdownlint-cli2.yaml` nearest above the first document, MD024 and MD041 left out (a rendition turns off MD024 only; a value starts with no heading). A finding is one the normalizer cannot fix, named by its place in the document. The command also lists the placeholders left in values: the shared markers (`TBD`, `TODO`, `FIXME`, `TBC`, `XXX` and the shared phrases) and the project's own of `<spec root>/checks/placeholders.yaml` (`words`, `phrases`, `wholeValues`), less the reviewed places its `exceptions` name; fenced code and code spans are not read.

**Answer:** `{ok, clean, findingCount, placeholderCount, strict?, passed?, config, specRoot?, documents: [{file, values, findingCount, findings: [{path, field, line, column, rule, description}], truncated?, placeholderCount, placeholders: [{path, field, line, marker}], placeholdersTruncated?, readFromEditor?}]}`.

- `path` is the document path the edit tools take (`field` the form field, else `null`); `line` and `column` are counted in the value.
- `clean` is about the Markdown findings only: a placeholder is a warning. With `strict`, `passed` says whether the run passed: no finding and no placeholder.
- `specRoot`: the spec root the placeholder markers were read from, when there is one.
- `readFromEditor: true`: the document was open with unsaved changes and its editor's text was linted (staged into a scratch folder of `ztmp/`, held to the same configuration).
- Refusals: `usageError` (no documents, both `files` and `release`, a file that is no `*.tomspecs.yaml`, a `specRoot` that is no folder), `noLintConfig` (no shared configuration above the documents), `markdownlintMissing` (markdownlint-cli2 runs through `npx --yes markdownlint-cli2` in the login shell's environment: npx is not on that PATH, or the command does not run), `binaryMissing`, `binaryOutdated` (the bundled tomspecs predates `:spec-lint`), `timedOut`, and the release refusals of § 4.23c.

**Arguments:**

- `files`: the documents (`*.tomspecs.yaml`); or `release`: `<product>@<version>`, its own `documents/`. Exactly one of them.
- `limit`: the most findings and the most placeholders listed per document (default 200); the counts are always complete, and `truncated` / `placeholdersTruncated` mark a cut list.
- `strict`: a placeholder left in a value fails the run (`--strict`; `passed: false`). Default false.
- `specRoot`: the spec root whose `checks/placeholders.yaml` adds markers and reviewed places (`--spec-root`). Default: the nearest folder holding `checks/` up to four levels above the first document, as the command looks it up. It is passed on even when no `specRoot` is given, so a document read from its editor (a staged copy) gets the same markers.

### `tomAi_specTextReferences`

The identifiers the texts of a TomSpecs document set name, resolved against the set's registries, read-only: `tomspecs :spec-text-references <documents> --spec-root <dir> --json` (tom_specs_clitool, doc/process_checks.md § References written in a text). It reads the code spans of every value's prose (fenced code and blockquotes left out), and the whole text for use-case extensions and REST shapes. What it reports are warnings, leads a person judges; the command always exits 0.

| Warning | When |
| --- | --- |
| `unknownSectionId` | A code span holds a section id of a registry the set reaches, and no document of the set holds that section. |
| `unknownAttribute` | A code span `Entity.attribute` names an entity of the set that has no such attribute. |
| `unknownEnumValue` | A code span `EnumName.value` names a domain enum that has no such value. |
| `unknownIdentifier` | A code span matches a pattern of a kind in `<specRoot>/checks/text_references.yaml` (operation, member, attribute, enumValue, messageKey, handler, role, entitlement, errorCode, setting, job, rule, requirement), and none of the matching kinds' registries declares it. |
| `unknownUseCase`, `unknownExtension` | A text names `UC-12 extension 2a`, and no use case is `UC-12`, or it has no extension headed `2a`. |
| `restShape` | A text of an operation whose API style is not `rest`, or of an external interface whose stated style is not `rest`, holds an HTTP method with a path, problem details or content negotiation. |

A section id a text names that resolves to nothing is also a finding of the validation: `danglingProseReference` (the instance tier, `tomAi_specValidate`) and, a bare id of another document's registry or a link into the set, `crossProseReferenceDangling` (`tomAi_specSyncReport`).

**Answer:** `{ok, clean, values, identifiers, counts, warningCount, warnings: [{code, document, path, field, id, message}], truncated?, specRoot, documents, readFromEditor?}`.

- `clean`: no warning. `values` the values read, `identifiers` the identifiers checked, `counts` the warnings per code (always complete).
- `document` is the document of record (workspace-relative); `path` the document path the edit tools take, `field` the form field (else `null`), `id` the identifier as written.
- `readFromEditor`: the documents that were open with unsaved changes; their editors' text was read (staged into a scratch folder of `ztmp/`, with the spec root of the document of record).
- Refusals: `usageError` (no documents, both `files` and `release`, a file that is no `*.tomspecs.yaml`, a `specRoot` that is no folder), `binaryMissing`, `binaryOutdated` (the bundled tomspecs predates `:spec-text-references`), `timedOut`, and the release refusals of § 4.23c.

**Arguments:**

- `files`: the documents of the set (`*.tomspecs.yaml`); or `release`: `<product>@<version>`, its own `documents/`. Exactly one of them.
- `specRoot`: the spec root whose `checks/text_references.yaml` holds the project's patterns (`kinds`, `exceptions`, `ignore`). Default: the nearest folder holding `checks/` up to four levels above the first document, else its folder's parent, as the command looks it up. It is always passed as `--spec-root`, so a document read from its editor gets the same patterns. Without the file only section ids, qualified names, use-case extensions and REST shapes are read.
- `limit`: the most warnings listed (default 200); `warningCount` and `counts` are always complete and `truncated` marks a cut list.

### `tomAi_specSyncReport`

The document-set validation of a project's specification documents, read-only: `tomspecs :spec-sync-report <the copies> [--pairs <ids>] --json` on staged copies of the set (§ 4.23b: which documents, how they run, the refusals). It compares, pair by pair, what the Blueprint says of a class with what the Phase 3 document detailing it says (values, elements added or removed, pending marks), and adds each document's own findings (`validateDocument`, then `validateLinks`). With a single document in `files` it is that document's link check: its `documentFindings`, every Phase 3 root `notStarted`. A section id a text names is resolved against every document of the set: a bare id of another document's registry, or a link `[ID](<file>#ID)`, that resolves in none is `crossProseReferenceDangling` (the identifiers a text names in code spans: `tomAi_specTextReferences`).

**Answer:** `{ok, clean, documents: [{name, file, root, revision, modelVersion, dirty}], notStarted, notStartedPairs, countsByCode, countsByResolution, findingCount, matchedCount, findings: [{code, pair, blueprint: {document, root, path, field, value, pendingMarks}, detail: {…}, holder, resolution, message?, info}], documentFindings: {<name>: [{path, code}]}, truncated, nextOffset, output?}`.

- `clean`: no finding other than `info`.
- `documents[].revision` is the revision the report was made on: a write tool given it as `expectedRevision` (`expectedRevisions`) writes onto exactly what was reported, or refuses. `dirty: true` marks a document open in an editor with unsaved changes: the report covers its editor text.
- `notStarted`: the Phase 3 roots without a document; `notStartedPairs`: pairs whose document exists but holds nothing under the pair's anchor.
- Each `path` is the document path the edit tools take, so an `agent` finding is corrected with `tomAi_specSetContent` and its siblings; `resolution` says who resolves it (`agent`, `backfill`, `deriveFields` — run `tomAi_specDeriveFields` on the document it names —, `info` reported only).
- `message` is the finding's prose when the command's JSON carries it (the canonical JSON the conformance corpus compares carries none).

**Arguments:**

- `files` / `specRoot`: the set, exactly one of them.
- `pairs`: only these pairs (section ids of the `@DetailedIn` classes); the pending scan and the derived scan (`derivedChangePending`, what a marked `deriveFields` dry run would write, resolution `deriveFields`; `unmarkable`) then do not run.
- `codes`, `resolutions`: list only findings of these codes / resolutions; `includeInfo` (default true) lists the `info` entries, flagged `info: true`. The counts always cover the whole set; `matchedCount` is the filtered count.
- `limit` (default 200) and `offset`: the page of listed findings; `truncated` and `nextOffset` say what follows.
- `output`: a workspace file to write the full report JSON to — every finding, unfiltered and unpaged, with `documents` (a gate's evidence); written through the store when it exists, refused (`dirtyInEditor`) before anything runs when it is dirty in an editor.

### `tomAi_specValidate`

Is a TomSpecs document valid? Runs the three tiers `tomspecs :spec-validate` runs and answers in its report shape (`spec-validation`/1): decode (Markdown parse rejections; with `files`, fragments of different roots and values written by more than one fragment, each overlap naming every writer), schema (the DocSpecs schema of the root, generated from the model, over the document's Markdown rendition), and instance (typed values, enum domains, references, stated counts, and the generation units of validation phase 8: `unknownUnit` — a section's `units` names an id no generation-unit entry declares; `unitsUnrouted` — `units` on a section whose class and everything beneath it routes nothing to CodeSpecs; `duplicateUnitId` — a second unit entry with an id already declared; `unitBuildsNothing` — a unit with neither `deploymentTarget` nor `component`; `unitAreaMalformed` — a unit mapping's `area` that is no `CE-` code; and `danglingProseReference` — a same-document reference `[ID]`, or a bare section id of a registry the document reaches, written in a text, that names no section of the document; the identifiers a text names in code spans: `tomAi_specTextReferences`). Answers `{passed, summary, root {type, schemaId, schemaVersion}, tiers, notRun, violations: [{tier, code, severity, file, line, location, path, message}]}`; `path` is the document path to fix, as the edit tools take it (for a schema finding, the section its line falls under). `files` validates fragments of one document as one, so references between them resolve. `path` keeps only findings at or below it. Known limit: on a few rare shapes the schema and instance tiers still disagree, and the schema tier has not been checked against every model shape; schema findings name the schema id and version so such a case can be traced. Look first with tomAi_specOutline (paths, editability, revision) or tomAi_specReflect (what the model allows at a path).

**Arguments:**

- `path`: Keep only findings at or below this path. A document path: the root section id, then field segments (a field's @SectionId, else its name) and list items `<LIST>-<n>`, e.g. `SBP/introductionAndScope/requirements/functionalRequirements/FRE-REQU-LST-1`. Take paths from tomAi_specOutline rather than composing them.

### `tomAi_specWriteAnswers`

The answers of a review round (SOM §11.9.7), as a step folder's `answers.md`: per document (labelled by its file name without the format suffix, e.g. `tom_uam.sbp`) the answered questions and the reviewer comments, each with its section-id chain, its line in the document's Markdown rendition, the question and its answer verbatim or the comment and its author; `includeCommentThreads` (default true) lists each inline comment thread (SOM §11.9.3) as one entry — its passage, then each comment with its author and time — without the change marks; `includeOpen` adds the open questions, `includeMarks` the inline marks. Read through the runtime's extractAnswers / renderAnswers — the text `tomspecs :spec-answers` writes. `files` lists several documents in the order answers.md shows them; fragments of one root are assembled into one document. `path` keeps the subtree at that path. The annotations stay in the documents (tomAi_specRemoveAllAnnotations removes them). Counts: answered, open, comments, marks, threads. Writes it to `output` (inside the workspace; folders are created). Answers `{written, file, status (new / changed / unchanged), counts, documents}`; an unchanged file is not touched. An existing file with other text is refused (`exists`) unless `overwrite: true`; `dryRun` returns the `diff` and the text and writes nothing. Annotations the runtime cannot read are refused (`annotationsMalformed`, with the findings): the file would miss them. Read the counts and the text first with tomAi_specExtractAnswers. Look first with tomAi_specOutline (paths, editability, revision) or tomAi_specReflect (what the model allows at a path).

**Arguments:**

- `path`: Only the subtree at this document path. A document path: the root section id, then field segments (a field's @SectionId, else its name) and list items `<LIST>-<n>`, e.g. `SBP/introductionAndScope/requirements/functionalRequirements/FRE-REQU-LST-1`. Take paths from tomAi_specOutline rather than composing them.

### `tomAi_updateQuestTodo`

Update fields of an existing quest todo. **Every field you pass REPLACES the stored value as a whole; nothing is merged or appended.** `notes` and `description` are overwritten, never appended to: to add a paragraph, read the todo with `tomAi_getQuestTodo` and send the old text plus the new. `tags`, `dependencies`, `blocked_by`, `blocked_until`, `references` and `decisions` replace the whole list. `blocking` (the todos this one blocks, the reverse of their `blocked_by`) is derived and kept in step by every write; passing it is refused, and so is `last_answer` (the queue run's answer, written by the queue). `scope` replaces the whole object, so keys you leave out are dropped; so does `on_done` (null removes it); nothing is written into its targets. Setting the status to `cancelled` runs nothing of `on_done`. `filed_by` cannot be set. An empty string or empty list removes the field. **Fields you do NOT pass are kept verbatim**, including `scope`, `references`, `created` timestamps, `_sourceFile` and unknown fields an earlier hand-edit added. YAML formatting is preserved. When a `notes` or `description` replacement keeps less than half of the previous text (clearing included), the update is still applied and the response carries a `warning` quoting what was replaced, so an accidental overwrite can be undone at once. Each `references` entry is an object (`{path}`, `{url}` or `{description}`, optionally with `type` and `lines`); a bare string is rejected with `ok: false`, nothing applied. Status enum: `not-started`/`in-progress`/`blocked`/`decision-needed`/`completed`/`cancelled`. Priority enum: `low`/`medium`/`high`/`critical`. Writing answers into `decisions[].decision` never changes the status: a `decision-needed` todo leaves it only when a `status` is passed (or the user sets one, or presses Answer done in the Q and A editor) — when the user answered through you, write the answers and pass the status in the same call. Adding an open decision to a `not-started` / `in-progress` todo without a `status` makes it `decision-needed`. Missing id surfaces structured `{ok: false, error: "..."}`. For id changes or moving across files, use `tomAi_moveQuestTodo` or delete+create. **Dates are dates:** `completed_date` (and every other date field of the schema) is written as YYYY-MM-DD; a timestamp is accepted and written as the date it names, anything else is refused with nothing written. `created` / `updated` are stamped by the writer (local date). **`status: completed` dates the completion:** without a `completed_date` in the same call, today's local date is written, unless the todo has one already (an explicit date wins; an existing one is never overwritten; a repeated todo going to `waiting-for-repeat` keeps none). The TODO panel's completion and the blocking cascade write it too, so a completed todo always carries its date. The Worktracker orchestration fields `execution_role`, `qa_role`, `orchestration_role`, `bundle_id`, `derived_from`, `feedback_source` (optional strings) are written, read back and kept by updates that do not name them. `due` (YYYY-MM-DD, `""` removes it) is the target date: past it an open todo is overdue, on it the user gets one reminder; another date removes `due_reminded` (the record of that reminder, written by the extension), so the new date is reminded too. `user_action: true` marks a todo that is the user's to do: a `<prefix>*` queue walk passes it and goes on with the next todo. `blocked_until` lists publish conditions (`<package> >= <x.y.z>`) that keep a blocked todo blocked until pub.dev has the release; an entry in another form is refused with nothing written. `estimate` (an ISO-8601 duration), `claim_hold` and `claim_free` (flags, written only as `true`) are checked as the todo panel's save checks them: a bad estimate or a flag that is no boolean is refused with nothing written; on update `""` / false removes them. `author` (who created the todo) is set on create only.

`updates.comprised_of` replaces a group's member list (status `group`); `part_of` is refused (derived).

**Arguments:**

- `updates.decisions`: Decisions the user has to make before this todo can be started. Pair with `status: "decision-needed"` while any `decision` is still empty.
- `updates.decisions[].decision_needed`: The full question, its context and the options.
- `updates.decisions[].decision`: What the user decided. Leave out until they've answered.
- `updates.completed_date`: A date, YYYY-MM-DD. A timestamp is accepted and written as the date it names (2026-10-20T12:37:25+0200 → 2026-10-20); anything else is refused.
- `updates.references[].type`: Reference type, e.g. file, url, doc.
- `updates.references[].path`: Workspace-relative file path.
- `updates.references[].url`: External URL.
- `updates.references[].description`: What the reference contains.
- `updates.references[].lines`: Line range or location hint, e.g. '45-60'.
- `updates.execution_role`: The role that carries the todo out when execution is agent-driven (Worktracker).
- `updates.qa_role`: The role that checks the todo's result (Worktracker).
- `updates.orchestration_role`: The role that orchestrates the execution bundle the todo belongs to (Worktracker).
- `updates.bundle_id`: The execution bundle the todo is grouped into (Worktracker).
- `updates.derived_from`: The todo this one was derived from (Worktracker).
- `updates.feedback_source`: The feedback that raised this todo (Worktracker).
- `updates.user_action`: true: the todo is the user's to do (a review, an answer, a look at a screen). A `<prefix>*` queue walk passes it instead of sending it to an agent, and the todo panel marks it 👤. false removes the mark.
- `updates.blocked_until`: Publish conditions that block the todo, each `<package> >= <x.y.z>` (or `>`): met when pub.dev's latest release satisfies it. Keep the prose in `notes`. [] removes the field.
- `updates.estimate`: The effort estimate as an ISO-8601 duration (e.g. `PT2H30M`, `P1D`); used for slot sizing, required for a small todo tagged to a milestone. A value that is no duration is refused with nothing written. `""` removes it.
- `updates.claim_hold`: true: the queue holds this todo's claims for its group (`hold: group`) across the following stages of the same walk item, until a `claim_free` todo is completed or the item ends. false removes it.
- `updates.leases`: `whole-group` or `per-member` (see `tomAi_createQuestTodo`); `""` removes it.
- `updates.ordered`: true or false (false removes it); see `tomAi_createQuestTodo`.
- `updates.claim_free`: true: when this todo is completed, the queue releases everything its group holds. false removes it.

### `tomAi_updateQueueFollowUp`

Update fields on an existing follow-up by its id: text, template, repeat count, profile. **Targeted by `followUpId`** (NOT by index — follow-ups have stable ids the manager generates). Get follow-up ids from the `followUps[].id` array in a queue item inspection.

**Arguments:**

- `repeatCount`: Literal number, chat-variable name, or `<prefix>*`: walk the quest's todos whose id starts with `<prefix>`, lowest number first (the number is the first digit run after the prefix; a group named with a leading number is walked the same way, `001_cleanup*` → `001_cleanup1`, `001_cleanup2`). The prefix may hold digits (`p2s2ss3-*`) but must not end in one (refused with code invalidTodoPrefix). The text names the todo each dispatch picked with `${repeatTodoId}` (its id), `${repeatTodoTitle}` and `${repeatNumber}`, filled in when it is sent; the picked todo is set in-progress, and a todo the work creates with the next free number joins the walk. An item whose main prompt walks over nothing (no todo of the prefix, or none not-started, blocked or decision-needed) and that has no pre-prompt (which could create the todos) is held in `error` at once, its reason in `warning`; it is staged again when an edit or a pre-prompt gives it work, or when its status is set once the todos are there.

### `tomAi_updateQueueItem`

Update an editable queue item: text, template, main-prompt repetition (count/prefix/suffix), templateRepeatCount, the Anthropic profile and configuration. **Only editable in `staged` / `pending` states** — items in `sending`/`sent`/`error` are frozen. `repeatCount`/`templateRepeatCount` accept literal numbers or chat-variable names. To change pre-prompts use `tomAi_updateQueuePrePrompt`; for follow-ups use `tomAi_updateQueueFollowUp`. `doneNotificationPrompt` ('' removes it) and `doneNotificationDisabled` can be changed until the item is finished, also while it is sending. `letNextGoFirst: true` on a pending or sending iteration item (a `<prefix>*` walk or a repeat count), or on a held item (todo-blocked, decision-needed), lets the next pending item of its lane go first — a pending or held one moves behind it now (a held one keeps its hold), a sending one after its running iteration, the walk resuming after it; `false` cancels it. Refused without a following item in its lane.

**Arguments:**

- `repeatCount`: Literal number, chat-variable name, or `<prefix>*`: walk the quest's todos whose id starts with `<prefix>`, lowest number first (the number is the first digit run after the prefix; a group named with a leading number is walked the same way, `001_cleanup*` → `001_cleanup1`, `001_cleanup2`). The prefix may hold digits (`p2s2ss3-*`) but must not end in one (refused with code invalidTodoPrefix). The text names the todo each dispatch picked with `${repeatTodoId}` (its id), `${repeatTodoTitle}` and `${repeatNumber}`, filled in when it is sent; the picked todo is set in-progress, and a todo the work creates with the next free number joins the walk. An item whose main prompt walks over nothing (no todo of the prefix, or none not-started, blocked or decision-needed) and that has no pre-prompt (which could create the todos) is held in `error` at once, its reason in `warning`; it is staged again when an edit or a pre-prompt gives it work, or when its status is set once the todos are there.
- `session`: The named session the item runs in: a `<name>.session.json` of this machine's folder of the quest's history (tomAi_listSessions). A name, or a spec `{name, basedOn?, mode?, profile?, contributesToTrailAndMemory?}`: a session that does not exist when the item is dispatched is created before its first send — from the spec (fresh, or based on `basedOn`, a missing base being created plainly; `mode` continue / per-prompt / per-iteration; `profile` the Anthropic profile pinned to it (unset: it follows the run and quest default); `contributesToTrailAndMemory` whether its turns go into the host trail and memory, else the base's setting, else true), or for a bare name as a fresh `continue` session. Unset: the queue default, else the queue's own `default`. On the Agent SDK transport it is the SDK conversation; on the direct API transport the session's own history (`chat` and `default` share the quest's). A prompt runs with the stage's or item's profile, else the session's, else the queue default. Refused when queued (code invalidSession): a malformed spec, an unknown profile, or a profile that keeps its conversation elsewhere than the session's existing one (an Agent SDK session continued with our own history, or the reverse).
- `doneNotificationPrompt`: A prompt queued right after the item, ahead of every other pending item, when the item is finished: all its pre-prompts, repetitions (or `<prefix>*` todos), follow-ups and template iterations done, or ended in an error that will not recover (no API key, a request the API refused, an exhausted retry schedule; not a quota or rate limit being waited out). It runs with the item's profile and session, takes over its "pause after this", and is queued once per run. `${itemOutcome}` in it reads `done` or `error: <message>`, `${senderQuest}` / `${senderRun}` the quest and run it comes from. What came out: `${itemAnswer}` the item's answer — the main prompt's, or for a walk or repetitions one `### <todo id | Repetition n>` block each — cut at 4,000 characters with a note naming the item and where to read the rest (the Prompt Queue editor, tomAi_listQueue with includeSent), `(no answer)` when there is none; `${itemTitle}` the first line of the item's prompt; `${itemTodos}` the todos a walk ran (else the todo the item names), each `<id> (<status now>)`. They are filled when the notification is queued and escaped, so an answer that quotes `${…}` reaches the model as written.
- `doneNotificationQuest`: The quest the done notification is posted to. Another quest: it goes into that quest's inbox (as tomAi_sendItemToQuest writes it) and is queued there with that queue's defaults (profile, session), its `from` naming this quest and run; the item's "pause after this" and a temporary session stay here. With no window of that quest running, it waits in the inbox until one starts, and the item records `doneNotificationPosted` (`{quest, run, file, waiting, at}`), which the queue editor shows in the item's header. Default and this quest: queued here. An unknown quest is refused; `''` resets (update).
- `doneNotificationRun`: The process run the done notification is queued in: its lane, its sessions `<session>@<run>` (the item's session's base name in that run). Default: the item's run in this quest (the notification then also inherits a running Proceed's position), `default` in another quest. A run the target quest does not have is refused; `''` resets (update).
- `groupSelection`: A GROUP item (staged, pending or sending): the member ids its walk sends, in the group's order — any member, a completed or blocked one too; the other members still to come are not sent, and members already sent keep their ✓. An id that is no member, or an item that is no GROUP item, is refused. `tomAi_listQueue` shows the item's `members` with their marker (→ being sent, ✓ sent, ☑ will be sent, ☐ will not).

**Changing a sent or held item:** the done notification (`doneNotificationPrompt` — `''` removes it —, `doneNotificationDisabled`, and where it goes, `doneNotificationQuest` and `doneNotificationRun`, `''` resetting them) can be changed until the item is finished, also while it is sending. `letNextGoFirst: true` on a pending or sending iteration item (a `<prefix>*` walk or a repeat count), or on a held item (todo-blocked, decision-needed), lets the next pending item of its lane go first: a pending or held one moves behind it now (a held one keeps its hold), a sending one after its running iteration, the walk resuming after it; `false` cancels it, and it is refused without a following item in its lane. `run` moves a staged or pending item to that run of the quest — the end of its queue, its session renamed to the run's `<session>@<run>`; refused for a sending item and an item of a Proceed run.

### `tomAi_updateQueuePrePrompt`

Patch fields on an existing pre-prompt by **zero-based index** within the item's pre-prompt array. Same field surface as the create form plus `repeatCount`. Reordering is NOT supported — remove and re-add.

**Arguments:**

- `repeatCount`: Literal number, chat-variable name, or `<prefix>*`: walk the quest's todos whose id starts with `<prefix>`, lowest number first (the number is the first digit run after the prefix; a group named with a leading number is walked the same way, `001_cleanup*` → `001_cleanup1`, `001_cleanup2`). The prefix may hold digits (`p2s2ss3-*`) but must not end in one (refused with code invalidTodoPrefix). The text names the todo each dispatch picked with `${repeatTodoId}` (its id), `${repeatTodoTitle}` and `${repeatNumber}`, filled in when it is sent; the picked todo is set in-progress, and a todo the work creates with the next free number joins the walk. An item whose main prompt walks over nothing (no todo of the prefix, or none not-started, blocked or decision-needed) and that has no pre-prompt (which could create the todos) is held in `error` at once, its reason in `warning`; it is staged again when an edit or a pre-prompt gives it work, or when its status is set once the todos are there.

### `tomAi_writeChatVariable`

Update one or more custom chat variables. Keys are stored under the `custom.*` namespace; passing `myKey` or `custom.myKey` is equivalent (the `custom.` prefix is stripped idempotently). **Built-in keys** (`quest`, `role`, `activeProjects`, `todo`, `todoFile`) are rejected with `reason: "built-in keys are user-only..."` — set those from the Chat Variables panel. The process keys (`process`, `phase`, `step`, `substep`, the iterations and descriptions) are rejected too — set them with `tomAi_setProcessState`. **Empty-string value DELETES the variable** when the key currently exists; writing an empty string to an unknown key is rejected as "would set/delete nothing" so the model knows nothing was persisted. **Coercion rules**: strings pass through; null/undefined → empty string (= delete); numbers/booleans → `String(value)`; objects → `String(value)` (usually `"[object Object]"` — JSON-stringify yourself first if you want the JSON form). Response is `{ok, accepted: {created, updated, deleted}, rejected: [{key, reason}, ...]}`. No approval required — every write is visible live in the Chat Variables Editor.

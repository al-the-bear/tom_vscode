# Tool Testing & Timing Report

How the per-tool test infrastructure under `src/tools/__tests__/` is wired,
what the timing report looks like, and how the CI gate decides whether the
audit passes.

Every tool is held to a four-part checklist, which the test file of its
family records in its header comment:

- **a) Description** — the tool's description says what it does, its inputs,
  its answer and its refusals, and matches the implementation.
- **b) Ambiguities** — the inputs a caller gets wrong (a directory where a
  file is expected, a relative path, an empty list, a stale revision) each
  have a decided behaviour and a test.
- **c) Tests** — the implementation is driven directly with fakes or a real
  on-disk fixture, one happy path per tool plus the b) cases.
- **d) Timing** — a typical call is wrapped in `withTiming('<tool>:typical', …)`
  and stays under the 5 s ceiling.

The tool inventory is not kept by hand: the audit (§ CI gate) reads the
registry, `ALL_SHARED_TOOLS`, and fails for a tool without a timing entry, and
`_ai/quests/vscode_extension/tool_timings.md` is the per-tool record it reads.

---

## TL;DR for adding a new tool

1. **Write the implementation** as a `XxxImpl(deps, input)` pure function plus
   a thin `executeXxx` wrapper that injects the deps. (See
   `guideline-tools.ts` and `prompt-history-tools.ts` for the canonical
   pattern.)
2. **Write the test** under `src/tools/__tests__/<family>.test.ts`. Drive
   `XxxImpl` directly — no `vscode` runtime needed. If your impl pulls
   transitively from a module that imports `vscode`, install the shared
   stub at the very top of the file:

   ```ts
   import { installVscodeStub } from './_vscode-stub.js';
   installVscodeStub({ /* moduleOverrides, methodOverrides */ });
   ```

3. **Wrap the typical-call assertion** in `withTiming`:

   ```ts
   import { withTiming } from './_timing.js';

   test('xxx typical call', async () => {
       const out = await withTiming('tomAi_xxx:typical', () =>
           xxxImpl(deps, { /* input */ }));
       assert.equal(out.kind, 'ok');
   });
   ```

4. **Run** `npm test`. The test phase generates the report; the audit phase
   verifies coverage and the 5-second ceiling.

---

## The shared helpers

All of them live under `src/tools/__tests__/` (with leading underscore so the
test runner glob `*.test.js` skips them).

### `_vscode-stub.ts`

`installVscodeStub(options)` intercepts `Module._resolveFilename` to make
`require('vscode')` resolve to a fake. Returns a handle:

```ts
const h = installVscodeStub({
    workspaceFolders: ['/tmp/example'],         // populates vscode.workspace.workspaceFolders
    moduleOverrides: {                           // remap arbitrary require() targets
        '../managers/chatVariablesStore': { ChatVariablesStore: { instance: { quest: 'demo' } } },
    },
    methodOverrides: {                           // override individual vscode.* methods
        showInformationMessage: () => Promise.resolve('custom'),
    },
});
try {
    // ... test body ...
    const calls = h.spies.byMethod('window.');   // inspect recorded vscode.* calls
    h.spies.clear();
    h.setWorkspaceFolders(['/another']);
} finally {
    h.restore();
}
```

**A sandbox is a root of its own.** Test sandboxes live under the container's
`ztmp/` (`<quest>_<yymmdd>_<todo>[_what]`), inside the real Tom root's tree.
Without a `.tom/tom_root.yaml` of their own, the layout's walk up from them
reaches the real root, and the configuration, `_ai` and the guidelines resolve
there. The stub therefore gives every workspace folder under a `ztmp/` directory
whose walk up would reach the real root a marker of its own
(`isolateSandboxWorkspace`); a sandbox that builds its own root above the
workspace folder writes that marker **before** installing the stub. A test
that runs vscode-free modules on explicit paths needs nothing.
`sandboxIsolation.test.ts` fails when a sandbox save would reach the real
configuration or a sandbox test run changes it.

Covered surface: `workspace` (workspaceFolders, textDocuments, getConfiguration, fs,
findFiles — a real search with Node's glob under the pattern's base, exclude applied —, asRelativePath,
openTextDocument — the open fake document, else the file read from disk —, applyEdit, onDidChangeConfiguration, createFileSystemWatcher), `window`
(showInformationMessage / WarningMessage / ErrorMessage, createOutputChannel,
showInputBox, showQuickPick, createQuickPick, showTextDocument, createStatusBarItem, activeTextEditor, visibleTextEditors,
tabGroups, createWebviewPanel — a panel whose `dispose()` fires `onDidDispose` —, registerWebviewViewProvider, withProgress),
`commands` (executeCommand, registerCommand, getCommands), `languages`
(getDiagnostics, registerCodeActionsProvider, registerDocumentSymbolProvider),
`lm` (selectChatModels, tools, invokeTool), `Uri.file/parse/joinPath`,
`EventEmitter`, `CancellationTokenSource`, `ProgressLocation`,
`LanguageModelTextPart` / `ToolCallPart` / `ToolResultPart`,
`RelativePattern`, `Disposable`, `LanguageModelChatMessage.User/Assistant`,
`Position`, `Range`, `WorkspaceEdit`, `StatusBarAlignment`, `ViewColumn`, `SymbolKind` (with its
reverse mapping), `TaskScope`, the notebook types (`NotebookCellKind`, `NotebookCellData`, `NotebookRange`,
`NotebookEdit`), `tasks` and `debug`.

**Notebooks are their `.ipynb` file.** `workspace.openNotebookDocument(uri)`
reads the file (its `cellCount`); a `WorkspaceEdit.set(uri, NotebookEdit[])`
is carried out by `workspace.applyEdit` on the file's `cells` array.

**Tasks and debug sessions end at once.** A test lists its tasks in
`tasks.__tasks` (and sets `tasks.__exitCode`); `executeTask` and
`debug.startDebugging` are recorded (`tasks.__runs`, `debug.__starts`) and
fire `onDidEndTaskProcess` / `onDidTerminateDebugSession` on the next tick.

**Command results can be added later.** `commandResults` given to a later
`installVscodeStub` call are merged into the first install's (VS-7) — the way a
test plays the language server: `vscode.executeWorkspaceSymbolProvider`,
`executeDefinitionProvider`, `executeReferenceProvider`,
`executeCodeActionProvider` and `executeDocumentRenameProvider` answer what it
puts there.

**A QuickPick nobody sees.** `createQuickPick()` returns a widget whose
`show()` lists it in `window.__quickPicks`; a test answers it as a person
would — `qp.__accept()` selects the first item (or the items passed) and
fires `onDidAccept`, `qp.hide()` dismisses it.

Install is idempotent — re-calling it merges new overrides into the existing
stub (lets a test file extend the family's default stub).

**Open documents and edits.** Code that writes through an open editor is
tested against fake documents instead of a local patch of the stub:
`fakeTextDocument(fsPath, text, { isDirty, saveResult })` builds one (offsets
and positions convert across lines, `getText(range)`, `save()` counts and
clears `isDirty`), and the `textDocuments` option or `h.setTextDocuments([...])`
opens it. `WorkspaceEdit` records `replace` / `insert` / `delete` as `ops`
and `createFile` / `deleteFile` / `renameFile` as `fileOps`;
`workspace.applyEdit` carries the file operations out on disk (refusing, as
VS Code does, a create over an existing file without `overwrite` /
`ignoreIfExists`), then applies the text operations to the open fake documents
(which become dirty) and to files nobody has open (written back to disk), records every call as a spy and every applied edit in
`h.appliedEdits()`, and refuses everything after `h.setApplyEditResult(false)`
(or the `applyEditResult` option). `som-document-io-vscode.test.ts` is the
worked example; `vscode-stub.test.ts` holds the stub to it.

**File watchers never fire on their own.** `createFileSystemWatcher` hands back
a recorded watcher; `stubFileWatchers()` returns them in creation order (the
registry spans the whole process, so the *newest* entry belongs to the object
currently under test) and each exposes `fireChange` / `fireCreate` /
`fireDelete`. Silence is therefore the default, which is what makes "the native
watcher never fired" — the real behaviour on symlinked or out-of-workspace
paths — the case a test gets for free rather than the one it has to contrive.

### `_timing.ts`

```ts
withTiming<T>(name: string, fn: () => Promise<T> | T, options?: {
    expectMaxMs?: number;     // override the 5 s default for this entry
    category?: string;        // 'network', 'kernel', 'fixture-heavy', …
    note?: string;            // free-form explanation surfaced in the report
}): Promise<T>;
```

Runs `fn`, measures wall-clock with `process.hrtime.bigint`, asserts
`ms < expectMaxMs ?? 5000`, records `{ name, ms, ceilingMs, category, note }`
to a process-level accumulator, and returns whatever `fn` returned.

A `process.on('exit')` hook flushes the accumulator to
`_ai/quests/vscode_extension/tool_timings.md`. Because `node --test` runs
each test file in a separate process, the flush **merges with the existing
on-disk report** before writing back — the in-process accumulator wins for
name collisions, on-disk entries from sibling test files are preserved.
That's how a single `node --test out/tools/__tests__/*.test.js` invocation
produces a single combined report. The read, merge and write
(`mergeIntoReport`) is held under a lock file beside the report, and the new
report replaces the old by a rename: files flushing at the same moment (four
run side by side) never write over each other's rows, and nobody reads half a
report. `_helpers.serial.test.ts` has four processes merge into one report at
once and finds every row.

To clear stale rows (e.g., after renaming a tool), delete the report file
before running the tests. `withTiming` also exports `resetTimings()` and
`getTimings()` for tests of the helper itself.

### `_fixtures.ts`

Four builders, all return `{ root, cleanup() }` (and `mkQuestFolder` also
returns `wsRoot`, `questFolder`, `questId`):

| Builder | ~ size | Use for |
| --- | --- | --- |
| `mkSmallWorkspace()` | 100 files | Correctness checks, default timing assertions |
| `mkMediumWorkspace()` | 1 000 files | Pagination + sort-stability tests |
| `mkLargeWorkspace()` | 10 000 files (mixed `.ts` / `.md`) | Walker stress — `findFiles`, `findTextInFiles`. Uses synchronous I/O because async fs is *slower* at this scale (libuv thread-pool overhead dominates). |
| `mkQuestFolder(questId, options)` | per-subsystem trail files | Prompt-history tests. `options.subsystems` defaults to `['anthropic']`; `options.exchangesPerSubsystem` defaults to 5. |

Always pair with `after(() => fixture.cleanup())`. `cleanup()` is
idempotent — second call is a no-op.

### `_queueWait.ts`

For the queue tests (`*.queue.test.ts`): wait for the queue, never sleep a
fixed time.

- `runLane(run = 'r1')` switches the run's auto-send on and settles.
- `settleQueue()` waits until nothing in the queue's items changed for 300 ms,
  or for 50 ms once nothing is sending and no run that sends has a pending
  item. `extra` adds state to watch (the scripted handler's turns).
- `waitForQueue(predicate, { what })` polls every 10 ms until the predicate
  holds, and fails naming `what` at the timeout. Use it where settling is not
  enough: an item waiting for a lease is `todo-blocked` between its timer's
  retries, which counts as idle, so wait for the retries themselves.
- `wait(ms)` is left for waits that check that something does not happen, at
  most 200 ms. A wait for a time-based cache in the code under test (the
  process definitions' 2 s) says so in a comment.

`queueWaitHelper.serial.test.ts` (QWH-1 … QWH-5) holds the helper to that.

The fixed waits left (a debounced reload, a debounced record, a page's search
debounce) wait longer than the timer they outlast, which the code under test
sets first: timers of one process fire in the order they are due, however late
both run, so the files running beside them do not make these waits too short.

---

## Git repositories and worktrees in a sandbox

Tools that work on git — the branch tools (`src/tools/__tests__/branches.test.ts`) and the lease store — are tested on real repositories, never on the workspace's:

- **The sandbox** is one `fs.mkdtempSync(path.join(os.tmpdir(), …))` folder holding a Tom root and, beside it (not inside it), a `remotes/` folder of **bare repositories** (`git init --bare -b main`) that the clones push to and fetch from. Remove it in `after()`.
- **Git runs isolated** from the machine's configuration: every call gets `GIT_CONFIG_GLOBAL=/dev/null`, `GIT_CONFIG_NOSYSTEM=1` and a fixed author and committer (`GIT_AUTHOR_NAME`, `GIT_AUTHOR_EMAIL`, `GIT_COMMITTER_NAME`, `GIT_COMMITTER_EMAIL`), in the test's own helpers and in the `git` port the service is given (`execFile` with that `env`, never a shell).
- **The layout** mirrors the workspace's: the root is itself a repository whose `.gitignore` names the clones; a parent repository ignores its nested clone (`inner/`); `repos.yaml` is replaced by the `repositories()` port, with an upstream repository and one not cloned for the refusals. A tag `1.0.0` on the first commit and a commit after it let a test tell "cut from the tag" from "cut from the branch".
- **Worktrees** are made by the code under test, beside the main clone (`<clone>@<branch>`); a test checks their HEAD, the remote's refs (`git ls-remote <bare>`), the parent's `git status --porcelain` and the files around them (`info/exclude`, the root's `.vscode/settings.json`). A worktree "deleted by hand" is `fs.rmSync` of its folder.
- **Someone else's push** is a second clone of the bare remote in the sandbox that commits and pushes.
- **The store** is a `FileBranchStore` in the sandbox, the listing invalidation and the queue's clean-up prompt are recording fakes, and `now()` is fixed.

**Leases against a local bare remote** (`src/services/__tests__/leaseStore.test.ts`) follow the same rules, plus:

- **Two machines** are two `LeaseStore`s with their own `stateDir` (their locks, lease-only clones and remembered refusals) over the same clones; claims run with `Promise.all` to make their writes race. A race lost at the remote (`cannot lock ref`) must come back as a compare-and-swap retry, so the test also checks that no remote is remembered as refusing.
- **A repository's identity is not its fetch URL:** the `url` of a `LeaseRepository` is the remote that names it (`git://example.org/me/app`), the clone's `origin` the local bare path; a repository not cloned here gets `fetchUrl` for its lease-only bare clone.
- **The fake clock** is a `now()` port the test moves forward (`minutes(31)`) for staleness and renewal; the `LeaseRenewer` runs with `renewAll()`, never its timer.
- **A refusing remote** is a bare remote with a `hooks/pre-receive` (mode 0755) that rejects `refs/tom-leases/*`; an **unreadable table** is a commit pushed by hand to `refs/tom-leases/table` with a message that is no format-1 table.
- **What the remote holds** is read in the bare repository itself (`git rev-parse refs/tom-leases/table`, `git log -1 --format=%B`, `git rev-list --parents -n 1`), and the main clone is checked for what must not change: its status, its branch, no `FETCH_HEAD`.

## Timing in a running window — the Tom Tool Log

`withTiming` measures tools in the test sandbox. In a running window every
agent tool call writes one line to the *Tom Tool Log* channel
(`src/utils/toolCallLog.ts`, wired in `runTool` of the Anthropic handler and
in `wrapToolWithTrail` for the Agent SDK and the standalone MCP server):
`<ISO time> [tool-call] <transport> <tool> <ms> ms <chars> chars ok|error: …`.
Read it with `tomAi_readOutputChannel {channel: 'Tom Tool Log', grep: '<tool>'}`
to see how long a tool really takes for a live session, instead of bisecting its
time budget. Tests: `toolCallLog.test.ts` (TL-1..4).

## Timing report format

Written to `_ai/quests/vscode_extension/tool_timings.md` (workspace root,
not under `src/`). One file per workspace; regenerated on every `node --test`
run that touches `withTiming`.

```markdown
# Tool Timing Report

Generated by `withTiming()` from `src/tools/__tests__/_timing.ts` on <ISO timestamp>.

Default ceiling: **5000 ms** (checked by `npm run audit:tools`).

## ⚠️ Entries exceeding the default 5 s ceiling
| Name | ms | Ceiling | Category | Note |
|---|---:|---:|---|---|
| tomAi_findFiles:large-fixture | 6234.1 | 8000 | fixture-heavy | 10k-file walk |

## All recorded timings
| Name | ms | Ceiling | Category | Note |
|---|---:|---:|---|---|
| tomAi_findFiles:large-fixture | 6234.1 | 8000 | fixture-heavy | 10k-file walk |
| tomAi_listPromptPairs:typical | 12.3 | 5000 |  |  |
| ...
```

**Naming convention**: `<toolName>:<case>`. The `<case>` suffix lets one
tool record several call shapes (`:typical`, `:large-fixture`, `:error-path`).
For coverage purposes only the part before `:` matters.

**Ordering**: rows sorted by `ms` descending so the slowest tools surface
at the top.

**Override semantics**: an entry with `expectMaxMs > 5000` raises the
**in-test assertion**, not the CI gate. The audit script treats any entry
over 5 000 ms as a failure regardless of `expectMaxMs`. If a tool genuinely
needs more (network-bound, kernel start), the right move is to time a fast
"typical" case separately and let the slow case be a non-timing assertion.
A tool that starts a bundled binary (`tomspecs`, `tom_bs`) is such a case: the
binary's start-up stretches many times over while the full suite loads the
machine. Time its typical call with the binary's answer recorded through the
tool's runner port (e.g. `runLint` of `tomAi_specLint`, SLINT-6), and run the
binary itself in a test without `withTiming`.

---

## CI gate — `scripts/audit-tool-coverage.cjs`

Invoked via `npm run audit:tools` or as the last stage of `npm test`.

```bash
npm test              # = scripts/run-test-stages.cjs: compile, typecheck:media, lint:media, every test:<area>, audit:tools — all of them
npm run test:tools    # node --test out/tools/__tests__/*.test.js  (writes the report)
npm run audit:tools   # node scripts/audit-tool-coverage.cjs       (reads the compiled registry + the report, gates)
```

One `test:<area>` script per source folder that has a `__tests__/` sibling —
`test:tools`, `test:services`, `test:utils`, `test:managers`, `test:handlers`.
The globs are one level deep (`out/<area>/__tests__/*.test.js`), so a test in a
new folder needs its own `test:<area>` script or it never runs. Adding the script
is enough: `scripts/run-test-stages.cjs` runs every `test:*` script of
`package.json` in the order it lists them, between `lint:media` and
`audit:tools`. The build steps `compile` and `typecheck:media` are its first
stages (there is no `pretest`); a failed `compile` skips the stages after it.
Each script loads `scripts/test-preload.cjs` into every test process
(`--require`). It closes every jsdom window once the file's tests and hooks are
done: a window a test left open keeps its page scripts' timers running, and the
file's process lived on until they ended (up to 20 s past its last test). Not
`--test-force-exit`: that ends the process while its last results may still be
on their way to the runner, and runs then reported fewer tests than they ran
(`run-test-stages.serial.test.ts` RS-10 keeps it out). A module that starts a timer
still clears it in its `dispose` and unrefs timers that serve nothing after
start; the preload does not stand in for that.

Each stage also passes `--test-timeout=600000`. With file arguments node:test
applies it to every test file as a whole: a file whose process does not end
(a handle left pending after its last test, a binary run that never answers)
fails with *test timed out after 600000ms*, named in the output, instead of
holding its stage without end (RS-12). The slowest file took 163 s under a
heavy load and 20–40 s otherwise (`out/test-timings.json`). A binary run ends at its own timeout too, also when the binary left a
child holding its output pipes (`runBinaryFile`, `runBinaryFileStreaming`,
`binaryRunTimeout.test.ts`).

Four stages run four files at a time (`--test-concurrency=4`): `test:utils`,
`test:services`, `test:tools` and `test:handlers`. Their files keep to their
own sandboxes (`fs.mkdtempSync`; the stub gives each one a Tom root of its own),
take free ports (port 0, or a free port probed at random), talk to the MCP
server over an in-memory transport, and the timing checks among them (the
Markdown Browser's linear-time checks) measure the process's CPU time, which
other processes do not stretch. Measured on mbp (10 cores, 2026-12-29/30), four
at a time took utils from 613 s to 188 s, services from 60 s to 24 s, tools
from 259 s to 80–110 s (plus 3 s for its serial stage) and handlers from 178 s
to 50–57 s (plus 24 s), at a load average of 25–70: a whole `npm test` in about
5 minutes instead of 10.6. Twenty runs in a row, the last ten at a load average
of up to 340, showed no failure that a run one at a time does not show.

A file that measures real elapsed time with an upper bound (a timeout that must
end something within a second, a page that must open in 500 ms, a working-time
timer measured in steps of 20 ms) is named `*.serial.test.ts`. `test:tools` and
`test:handlers` leave those files out (`"out/<dir>/__tests__/!(*.serial).test.js"`),
and `test:tools-serial` and `test:handlers-serial`, right after them, run them
one at a time (`run-test-stages.serial.test.ts` RS-11):

| Stage | File | Why |
| --- | --- | --- |
| `test:tools-serial` | `_helpers.serial.test.ts` | `withTiming`'s own tests: a trivial call under 100 ms, a 50 ms sleep under 200 ms |
| | `queueWaitHelper.serial.test.ts` | QWH-1, QWH-3, QWH-4: under 500 and 1000 ms |
| | `run-command.serial.test.ts` | a command's timeout ends it within 3 s |
| | `run-test-stages.serial.test.ts` | RS-10: a file ends long before its window's 20 s timer |
| | `web-tools.serial.test.ts` | a fetch's timeout ends it within 2 s |
| `test:handlers-serial` | `background-wait-direct.serial.test.ts` | a turn ends within 1.5 s |
| | `cancelEndsBlockedTools.serial.test.ts` | a cancelled turn ends within a second |
| | `chatSendTimeLimit.serial.test.ts` | CHSTL-2: working time in steps of 20 to 120 ms (failed at four) |
| | `mdBrowserConformance.serial.test.ts` | MC-2: the host quiet for 120 ms |
| | `qaPanel.dom.serial.test.ts` | QAPANEL-7: the page opens in under 500 ms |

`test:managers` runs one at a time. A test added to any other stage must not
write outside its own sandbox or open a fixed port, and must not bound real
elapsed time from above; a lower bound (at least 150 ms passed) is safe. A file
that cannot keep to that is named `*.serial.test.ts` (in `tools/` or
`handlers/`), or belongs in a stage that runs one at a time.

`test:timing-method` is no stage of `npm test`: the runner leaves it out
(`ON_DEMAND` in `scripts/run-test-stages.cjs`), and its file,
`utils/__tests__/mdBrowserTimingMethod.perf.ts`, is no `*.test.js` the stage
globs take. It holds the self-tests of the Markdown Browser's linear-time check
(`utils/__tests__/_mdBrowserTiming.ts`): MF-9-B (the ratio rule fails a render
made quadratic on purpose) and MF-9-C (the rule holds with a CPU burner on every
core), about 50 s with the compile. Run `npm run test:timing-method` after a
change to `measureRatio`, `linearCheck`, `renderTimed` or `LINEAR_RATIO`; the
renderer's own linear-time tests (MF-9, MF-12) stay in every `npm test`.

**Every stage runs.** The runner does not stop at a failing stage: the output
of each streams as it runs, and a summary at the end lists every stage with
`ok` / `FAILED`, its time and node:test's counts, then names the failed stages;
the exit code is 1 if any failed. (A `&&` chain used to stop at the first
failure, so a failing `test:tools` silently skipped everything after it.)
`run-test-stages.serial.test.ts` (RS-1 … RS-9) holds the runner to that.

**Reading the timings.** The runner adds a second reporter to every `node
--test` stage (`scripts/test-timing-reporter.cjs`, one JSON line per test into
`out/test-timings/<stage>.jsonl`) beside the TAP reporter streaming to the
console, and merges the lines into `out/test-timings.json`: `stages` (time and
exit code), `files` (each file's time — the sum of its top-level tests — its
test count and status) and `tests` (every test with its nesting). The summary
lists the 20 slowest files and, per stage, the time in its tests, the time
outside them and its slowest file. The time outside is process start-up and
module loading (node:test starts one process per file): a stage where it is
large is slow by its file count, not by its tests. In a stage whose files run
side by side (utils, services) the tests add up to more than the stage took, and
the summary says the time outside is not measurable. A file that crashed before
reporting a time has none and is left out of the slowest list. To find the
slowest tests of a file:

```bash
node -e "const t=require('./out/test-timings.json').tests; console.log(t.filter(r=>r.file.endsWith('x.test.js')).sort((a,b)=>b.durationMs-a.durationMs).slice(0,10))"
```

**One stage, one file, readable output.** Run a stage's command yourself with
the spec reporter, after `npm run compile`:

```bash
node --test --test-concurrency=1 --test-reporter=spec out/utils/__tests__/*.test.js
node --test --test-reporter=spec out/utils/__tests__/runActivity.test.js
```

**One build at a time on a checkout.** `npm test`, `npm run compile`, `npm run
codespecs:build` and the install scripts (`compile_and_install.*`,
`install_extension.*`, `reinstall_for_testing.*`) each hold `.build.lock` in the
extension folder (pid, command, start time; `scripts/build-lock.cjs`) for their
whole run, because each wipes or rewrites what the others read (`out/`,
`bin/<platform>/`). A second one stops at once: `✖ compile_and_install.sh (pid
4242) is running on this checkout since 14:05:30 — wait for it (lock:
.build.lock).` Their own nested steps pass (the holder's pid in
`TOM_BUILD_LOCK_HOLDER`), a lock whose pid no longer runs is taken over with a
line saying so, and only the holder removes it. `buildLock.test.ts` (BL-1 …
BL-7).

**What it checks** (each is an independent failure mode):

1. **Coverage** — every tool in the registry, `ALL_SHARED_TOOLS`, must have
   at least one timing entry whose name starts with `<toolName>:`. The
   registry is read from the compiled extension (`out/tools/tool-executors.js`)
   under the shared vscode test stub, as `tool-registry-parity.test.ts` reads
   it — so a tool built by a factory, kept in a subfolder or named in double
   quotes is counted like any other. (A grep of the source used to be the
   inventory and missed such tools while reporting full coverage.)
2. **Ceiling** — no entry's `ms` may exceed 5 000.
3. **Defined but not registered** — a `name: 'tomAi_…'` literal in
   `src/tools/*.ts` that is not in the registry is a tool nobody can call, and
   fails. A deliberate one is listed in `KNOWN_UNREGISTERED` in the script with
   its reason; an entry there that no longer applies (registered now, or gone)
   fails too.
4. **Documentation** — every registered tool has its documentation in
   `doc/llm_tools.md`: a row of its family's tool table whose first cell is
   its name (`` | `tomAi_xxx` | ``) or a section headed by it
   (`` ### `tomAi_xxx` ``); a name only mentioned in a sentence, or inside
   fenced code, does not count (`extractDocumentedTools`). A row or section
   for a name that is not registered fails too: the reference documents no
   tool that is gone.
5. **Orphan entries** (informational only — does **not** fail the build) —
   timing rows for names that are not registered. Surfaced so the next test
   author can delete the report and re-run cleanly.

**Exit codes**:

| Code | Meaning |
| --- | --- |
| 0 | Every registered tool covered and documented, no entry over ceiling, nothing defined but unregistered, nothing documented but unregistered. |
| 1 | Coverage, ceiling, registration or documentation failure. |
| 2 | Audit could not run (report missing, no compiled extension — run `npm run compile` — or an empty registry). |

The audit logic is `auditToolCoverage(...)`, exported by the script and
tested in `src/tools/__tests__/audit-tool-coverage.test.ts` (AU-1 – AU-7),
including a factory-defined tool and the documentation check against the real
`llm_tools.md`. `npm test` compiles and runs the tests
before it, so `out/` is current.

---

## Every tool over MCP — `mcp-all-tools.test.ts`

The family tests drive each `xxxImpl` with fakes. `mcp-all-tools.test.ts`
drives every tool the other way round: through the standalone MCP server
(`buildToolMcpServer` over the authenticated tool set, i.e. all of
`ALL_SHARED_TOOLS`), called by a real MCP `Client` over an in-memory transport,
with the live executors and the extension's stores started on a fake context
(chat variables, process state, session todos, trail, timer, queue)
— the code a chat panel or an external client runs.

Its test mode is a **sandbox**: the workspace is a fresh copy of a small
fixture (a git repository with no remote, quest `demo` with todos, process
`flow`, a DocSpecs note, a copy of the Meridian spec, guidelines), `HOME`
points into the sandbox, `http`/`https`/`fetch` refuse every request, and every
path written through `fs` is recorded. Writes are real; MA-3 holds them to the
sandbox, the extension repository's `git status` and HEAD to what they were,
and checks what the write tools wrote. The ask tools are answered as a person
would answer them (the ask through `AskUserRegistry`, the picker through the
stub's QuickPick).

What a window provides around the tools is stood in at VS Code's boundary, so
the tools' own code runs (`startWorkbench`, MA-8): an issue tracker kept in a
file of the sandbox (`registerIssueProvider` — the issue and test tools), the
tool trail of the run fed by the server's trail sink (`setActiveToolTrail` —
the past-tool access tools), a sub-agent spawner (`registerSubagentSpawner`), a task and a launch
configuration that end at once, the fixture notebook, and a language server's
answers for `src/greeting.ts` (a symbol, a definition, references, a code
action with an edit, a rename). No tool answers only "not available"; a new
tool that does should get its stand-in here.

A tool needs no entry to be covered: MA-1 and MA-2 walk `ALL_SHARED_TOOLS`,
and a tool with no entry in `inputs()` is called with an input built from its
schema's required fields. An entry is worth adding when the tool should do real
work on the fixture — `inputs()` may take a function of the earlier answers, so
an update or remove can use the id a create returned (remove/delete tools run
last). Run it alone with
`node --test out/tools/__tests__/mcp-all-tools.test.js`; with
`MCP_ALL_TOOLS_REPORT=1` it prints one line per tool (ok / error, time, the
start of the answer). It runs in about two seconds.

## Adding a new tool — full checklist

1. **Source** — `src/tools/<family>-tools.ts`:
   - Define `XxxInput` interface, `executeXxx` wrapper, `XXX_TOOL` const.
   - Extract `xxxImpl(deps, input)` if the executor touches `vscode`,
     `wsRoot`, or any other hard-to-fake dependency. Define a
     `XxxDeps` interface for the impl when the dep set is non-trivial.
2. **Registration** — add `XXX_TOOL` to `ALL_SHARED_TOOLS` in
   `tool-executors.ts`.
3. **Test** — `src/tools/__tests__/<family>-tools.test.ts`:
   - Install the stub if needed.
   - Build a fixture (`mkSmallWorkspace` etc.).
   - Drive `xxxImpl` directly.
   - Wrap the typical-call assertion in `withTiming('tomAi_xxx:typical', …)`.
   - Add a case for each ambiguity of checklist b) (mistaken inputs, edge
     cases), and note a)–d) in the test file's header comment.
4. **Selectable** — add the name to `AVAILABLE_LLM_TOOLS`
   (`src/utils/constants.ts`) and to its picker category
   (`src/utils/toolCategories.ts`); `tool-registry-parity.test.ts` fails
   for a registered tool that is not selectable.
5. **Document** — a row in its family's table of `doc/llm_tools.md` (or a
   `### \`tomAi_xxx\`` section for the long form); the audit fails without one.
6. **Verify** — `npm test` (it ends with `audit:tools`). It passes when:
   - `test:tools` — your new test is green and the timing report regenerated,
     and `mcp-all-tools.test.ts` calls the new tool over MCP without a hang
     (give it an `inputs()` entry if it should do real work on the fixture);
   - `audit:tools` — the covered count went up by one, no entry is over
     the ceiling (`Tool timing coverage : N/N`) and the tool is documented.

---

## Why this lives in the local guidelines

The infrastructure is TypeScript-specific to the VS Code extension. The
workspace-level `_agent_guidelines/dart/test_tracking.md` is the Dart
sibling (testkit baselines), but coupling the Node/TS audit to that doc
would mix two unrelated test ecosystems. Local guideline wins.

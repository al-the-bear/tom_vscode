# @TOM and @TOM WS Sidebars — Notes, Todos, Runs

Two Activity Bar view containers hold these views: **@TOM** (`tomAi-sidebar`) for the active quest and **@TOM WS** (`tomAi-ws-sidebar`) for the workspace. The other side bars (@TOM VSC, @TOM INFO, @TOM MANAGEMENT, @TOM TODO, @TOM PRODUCT, @TOM RELEASE) are described in [panels_and_views.md](panels_and_views.md) § 3.

## Contributed views

**@TOM** — the quest:

| View | View ID | Contents |
| --- | --- | --- |
| PROCESS | `tomAi.process` | The active quest's process and position (process, phase, step, sub-step, iterations, role); a webview over `ProcessStateStore` — see `doc/user_guide.md` § Processes. |
| QUEST TODOS | `tomAi.questTodos` | Todos from the active quest's YAML todo files. |
| SESSIONS | `tomAi.sessions` | The quest's named sessions of this machine: every `<name>.session.json` of its `history/<host>/` plus the implicit `default` (queue) and `chat` (ANTHROPIC/LLM panel), with base, lifetime, profile / model, conversation, last use and the trail and memory setting (a per-row toggle, `contributesToTrailAndMemory`). Title-bar **+** (`tomAi.sessions.add`) runs the session picker's new-session path; per row **Reset** (forget the conversation, keep the definition) and **Delete** (confirmed; refused while another session is based on it). Reset clears the history and the SDK session id and keeps the definition and trails; Delete removes the `.session.json` and the session's storage (`history/<host>/sessions/<name>/`; the quest memory `_ai/quests/<quest>/memory/` stays). Title-bar **Remove unused sessions** (`tomAi.sessions.removeUnused`): a multi-picker of the named sessions no unfinished queue item, the queue default, a process definition (a run's `<name>@<run>` while its run exists) or another session uses (plan: `unusedSessions.ts`, pure), those without a conversation ticked; the ticked ones are deleted with their storage after one confirmation. It refuses while the queue, the process definitions or the quest's runs are not loaded. `sessionsView-handler.ts`, rows in `sessionsViewRows.ts`, assets `media/sessionsView/`; refreshed by the store's `onSessionsChanged` and an `fs.watch` on `history/<host>/` and `history/`. |
| SESSION TODOS | `tomAi.sessionTodos` | Window-scoped session todos (not persisted across reload). |
| RUNS | `tomAi.runsOverview` | At its top **Reload needed** with **Reload window** while this window runs an older build than the one installed (`reloadLine`, `services/buildStatusService.ts`). Every process run of every window on this machine, from the window-state files (`_ai/local/<window>.window-state.json`, `runs`, written with the heartbeat and 1 s after a change of the queue, the process position, a chat variable or an open user interaction: `windowActivity-handler.ts`). Grouped by window (`runsOverviewWindows`: this window first, alive, then by quest; gone after 90 s without a heartbeat, dropped after 10 minutes; other hosts left out); per run its name, subject, process › position and state badge (`runActivity`: waiting for user > waiting for event > waiting on task > running > paused > idle, with `detail`). A click on this window's run selects it (`ProcessStateStore.selectRun`), on another's opens its details in place. Refreshes on a state-file change and once per heartbeat interval while shown. `runsOverview-handler.ts`, pure rules `src/utils/runActivity.ts`, assets `media/runsOverview/`. Tests: `runActivity.test.ts` (RUAC-1..6). |

**@TOM WS** — the workspace:

| View | View ID | Contents |
| --- | --- | --- |
| VS CODE NOTES | `tomAi.vscodeNotes` | VS Code-scoped notes (user-wide). |
| WORKSPACE NOTES | `tomAi.workspaceNotes` | The workspace's one notes file, `_ai/workspaces/<workspace>.notes.md`. |
| WORKSPACE TODOS | `tomAi.workspaceTodos` | Workspace-root todos. |
| QUEST NOTES — <quest> | `tomAi.questNotesPanel` | The active quest's notes files (`_ai/quests/<quest>/notes/*.md`) with a picker, choice and **New notes file** (`QuestNotesSession`), the file picked through its `NotepadFileStorage`: an **Edit** tab (text area, saved on a 500 ms pause and on blur; a change on disk is taken in unless the text area holds unsaved text, then a bar asks Load the file / Keep my text) and a **View** tab (the MD Browser's own `blocks.js` / `teamReview.js` / `main.js`, read-only: writing controls hidden, write messages ignored); the tab is kept in the webview state. Buttons open the file in the MD Browser and in an editor. `questNotesPanel-handler.ts`, assets `media/questNotesPanel/`; links through `followMdLink` (`markdownBrowser-handler.ts`). Tests: `questNotesPanel.test.ts` (QNP-1..10), `questNotesPanel.dom.test.ts` (MQP-1..6). |

## Purpose

Keep workspace context navigable without leaving Explorer / Activity Bar. Notes and todos are markdown / YAML files — the tree views are thin navigation shells with file-watcher refresh; the actual editor is VS Code's built-in markdown / YAML, or the custom [quest todo editor](../src/handlers/questTodoPanel-handler.ts) for `*.todo.yaml` files.

## Notes views — toolbar

Each notes view edits one Markdown file at a time; none of them sends to a model (that is the @CHAT panel's job). Preview Markdown stays per view; the three open buttons — Open in Editor, Open in MD Browser (`openMarkdownBrowser`), Open in MD Viewer (`openInExternalApplication`, the configured external application) — go through one helper, [`handleNotesFileMessage`](../src/handlers/notepad/notesFileActions.ts), which creates the file first when it is missing and warns when the view has no file. Tests: `src/handlers/__tests__/sidebarNotesOpenButtons.test.ts` (SNB-1..6, the providers under the vscode stub) and `src/utils/__tests__/notesPanelsButtons.dom.test.ts` (NPB-1..5, the toolbars).

## Notes views — where the notes are

Notes are the user's: the views write them on the user's behalf, no agent tool writes a notes file. The paths and their rules are pure functions in [`src/utils/notesFiles.ts`](../src/utils/notesFiles.ts) (tests: `notesFiles.test.ts`, NF-1..6).

| View | File(s) |
| --- | --- |
| QUEST NOTES (`tomAi.questNotesPanel`) | The `.md` files of the quest's notes folder, `_ai/quests/<quest>/notes/`. `quest-notes.md` is the default file: `tomAi.notes.questNotesPattern` names it, and its folder is the notes folder. |
| WORKSPACE NOTES (`tomAi.workspaceNotes`) | `_ai/workspaces/<workspace>.notes.md`, `<workspace>` being the name the workspace's quest list uses (`aiWorkspaceName`: the window's root folder name). No file choice. |
| VS CODE NOTES (`tomAi.vscodeNotes`) | `~/.tom/notes/global_notes.md`. |

**Quest notes: the picker and New notes file.** The QUEST NOTES view holds a [`QuestNotesSession`](../src/handlers/notepad/questNotesSession.ts): it lists the notes files (the default first, then the others by name without case), keeps the file shown per window and quest (workspaceState `tomAi.notes.questNotesFile`, a map quest → file name; a choice whose file is gone shows the default), owns the `NotepadFileStorage` on that file, and answers the pages' `selectNotesFile` and `newNotesFile`. The choice is one per window and quest: a switch or a new file fires `onDidChangeQuestNotesChoice`, and every view on it reloads. **New notes file** asks for a name in an input box (`newNotesFileName`: refused when empty, with a path separator or `..`, or taken, compared without case; `.md` appended), creates the file in the notes folder with a `# <name>` heading and shows it. The view's other buttons act on the file shown. A page writes text still waiting for its save pause before it asks for a switch.

**The default notes file of a quest** is created with its header (`questNotesHeader`) the moment a view first shows it; a new quest's scaffold writes it too (`questScaffold.ts`). `resolveDefaultQuestNotes` names it with its folder; the other readers of the quest notes use the same default: the Quest Notes sub-tab of the quest documents (`questLogs-handler.ts`) and the placeholder `${quest-quest-notes}` (`variableResolver.ts`); @WS › Guidelines lists a quest's notes files as `notes/<file>` (`questFolderNotesEntries`).

**Workspace notes.** `windowWorkspaceNotesFile` (`sidebarNotes-handler.ts`) resolves the file; without a workspace folder or an `_ai` folder the view shows its message only. A missing file is created the moment the view shows it (`ensureWorkspaceNotesFile`): with the content of the file the window had picked for WORKSPACE NOTES (workspaceState `tomAi.notes.workspaceNoteFile`, read for this import only and dropped after it) or of `<workspace folder>/notes.md` — the first that exists and is not empty, left as it is —, else with a `# Workspace notes` heading.

## Notes views — picking up edits made elsewhere

The notes views (VS CODE NOTES, WORKSPACE NOTES and QUEST NOTES) share one store, [`NotepadFileStorage`](../src/handlers/notepad/notepadFileStorage.ts), and each hands it an `onExternalChange` callback that re-renders the view. Two things about it are load-bearing:

- **A `NOTEPAD_POLL_INTERVAL_MS` poll is the guarantee, not the `createFileSystemWatcher`.** None of the files is reliably watchable: quest and workspace notes sit under `_ai/`, a relative symlink whose real path is outside the workspace folder, and the global notes are in `~/.tom/notes/`, outside any workspace folder. Same reason the MD Browser polls its live-trail (`markdownBrowser-handler.ts`). The watcher stays as a low-latency extra; if it never fires, the view still updates.
- **The view's own autosave is recognised by content, not by timing.** `save()` updates the in-memory content before writing, so a change signal whose disk content matches it is our own echo. Do not reintroduce an "ignore the next event" flag: it is set on every save and cleared only when an event arrives, so on these paths it stayed armed and swallowed the *next real* external edit.

Both are covered by `src/handlers/__tests__/notepadFileStorage.test.ts`, where the stub watcher never fires unless a test asks it to.

## The window-state files

Each open window writes `_ai/local/<window>.window-state.json` (`services/windowState.ts`): its heartbeat, quest, the state of its subsystems and its activity (runs, process position, queue summary). RUNS, the window links and `tomAi_getQuestWindowStatus` read them; a window removes its own when it closes, and stale ones are cleaned up at start.

## Interaction with bottom panels

- `@CHAT` does **not** host todo views — it focuses on chat. Todos live in this sidebar.
- `@WS` embeds the Quest TODO panel and has a refresh watcher for updates.

## Maintenance

When changing view IDs, titles, or contributions:

1. Update `package.json` `contributes.views.tomAi` and any menu contributions.
2. Update focus / open commands in `src/extension.ts` and the relevant handlers.
3. Update [../doc/quick_reference.md](../doc/quick_reference.md) and [../doc/user_guide.md](../doc/user_guide.md).

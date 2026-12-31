# Todo Files & Quest TODO Panel (TRA series)

Maintainer reference for the todo-file mechanics introduced by the TRA
restructuring (TRA01–TRA05, 2026-07). Covers the archive/delete sibling-file
rule, the panel's archive/delete/status/move top-bar buttons, the stable
per-host session todo file, and the LLM/MCP move tools.

Key source files:

| Concern | File |
| --- | --- |
| Sibling naming rule | `src/utils/todoArchiveNames.ts` |
| Move operations (archive/delete/restore) | `tom_aiom_ts_api` (`todoArchive`, `todoWrite`), run with the extension's reactions in `src/utils/todoFileWrites.ts` |
| The todo as a record (`TodoRecord` of `tom_aiom_ts`) | `src/managers/questTodoManager.ts` (`QuestTodoRecord`, the readers and writers) |
| Session todo file naming | `src/utils/sessionTodoNames.ts` |
| Panel handler | `src/handlers/questTodoPanel-handler.ts` |
| Panel webview (buttons) | `media/questTodoPanel/fragment.html` + `main.js` |
| LLM tool impls | `src/tools/quest-todo-tools.ts` |
| Live tool wiring | `src/tools/chat-enhancement-tools.ts` |

## The todo record

Code reads and writes a todo as the generated `TodoRecord` of `tom_aiom_ts`: camelCase fields (`blockedBy`,
`comprisedOf`, `workType`), nested records for the structured keys (`TodoScope`, `TodoDecision`, ...). The todo
manager (`src/managers/questTodoManager.ts`) answers `QuestTodoRecord`, the record with `sourceFile` (the file
holding it), `recordQuest` (a reference entry's record quest) and `extra` (the keys the definition does not know, and
a value it refuses, kept as written so no todo disappears). A record is read-only all the way down and shared by
every reader of one version of its file: a change is refused where it is made.

- **Reading:** `readTodoFile`, `findTodoByIdInFile`, `readAllTodos`, `findTodoById` (a reference entry answers its
  record), `findTodoByIdRaw` (as written), `readAllQuestsTodos`, `readWorkspaceTodos`, `resolveTodoPointer`.
- **Writing by record fields:** `createTodo` / `createTodoInFile` / `fileTodo` take record fields; `updateTodo` /
  `updateTodoInFile` take field changes (`TodoRecordChanges`, `null` removes a field), each mapped to its file key
  through the record's `toJson` (`todoUpdatesOf`, `todoFileKeyOf`); `moveTodo`.
- **Writing the file form:** `createTodoFromJson` / `createTodoFromJsonInFile` / `fileTodoFromJson` /
  `updateTodoFromJson` / `updateTodoFromJsonInFile` take input that is itself a todo as its file holds it
  (`TodoJson`, `TodoJsonUpdates`: the schema's YAML keys, checked by the builder and the updater) — a tool's
  arguments, the todo page's form, a script's todo through the scripting bridge, a service's file-form record, a
  pointer entry `{id, ref}`. They answer records too.
- **The file form of a record**, where one is needed: `todoJsonOf` (its `toJson` with `extra`); `todoFileFormOf`
  adds the run-time `_sourceFile` and `recordQuest` for a payload (the todo page, the scripting bridge's wire);
  `todoProcessEntriesOf` (the process entries as the process helpers read them); `todoForQueueItemOf` (a TODO /
  GROUP item's spec).
- **A tool's answer** is the file form: the quest todo tools answer `todoJsonOf` of the record (snake_case keys, as
  the file holds them) with `sourceFile` and `recordQuest`.
- **The hooks** (`setTodoCompletionHook`, `onTodoCompleted`, `setTodoEventHook`) deliver records; a hook that hands
  the todo to a file-form function (`utils/todoOnDoneRun.ts`, `utils/todoEvents.ts`) passes `todoJsonOf`.

`src/utils/` reads and writes no todo file: its functions take a todo in its file form, typed by their own
interfaces, and their callers pass `todoJsonOf` of a record.

## 1. Archive / delete sibling files (TRA01)

Every `*.todo.yaml` file has two derived **terminal siblings**, named by
suffixing the **first dot-separated segment** of the basename:

```text
todos.vscode_extension.todo.yaml
  → todos-archived.vscode_extension.todo.yaml   (archive target)
  → todos-deleted.vscode_extension.todo.yaml    (delete target)
```

Rules (all enforced in `tom_aiom_ts_api`'s moves, run through `src/utils/todoFileWrites.ts`, and `todoArchiveNames.ts`):

- **Archive** moves only `status: completed` todos and stamps each with
  `archived: <date>`.
- **Delete** (to file) moves only **non-completed** todos and stamps each with
  `deleted: <date>`. Completed todos can only be archived, never deleted.
- Bulk variants: `archiveAllCompleted` (every completed todo in the file) and
  `deleteAllCancelled` (every `status: cancelled` todo).
- A file whose first segment already ends in `-archived` / `-deleted` is
  **terminal**: it can never be the *source* of a move (the whole operation is
  refused with an error), and the derivation helpers throw for it.
- The target sibling is created on demand in the same folder, inheriting the
  source's `# yaml-language-server:` schema comment. Todos are written to the
  target **before** being removed from the source (no loss window).
- **The target write is keyed by id, so moving twice is moving once.** An id
  already in the target is replaced where it sits — never added a second time —
  and surplus copies of that id are dropped in the same pass. This is what makes
  the write order safe: an interrupted move leaves the todo in both files, and
  the recovery is simply to run the move again. Without it, that recovery is
  what corrupts the archive (`todos-archived.tom_core.todo.yaml` once held six
  ids five times over, 30 970 lines).
- The file-level `updated:` key is stamped **in the header**, before `todos:`.
  `doc.set` alone appends an absent key, which on a todo file means thousands of
  lines below the header — so an absent key is inserted, not set.
- All operations return `TodoMoveResult { moved, replaced, skipped[{id,
  reason}], targetFile, error? }` so UI and tools can report precisely what
  happened. A non-empty `replaced` means the target already held those ids.
- Source YAML formatting/comments are preserved (the API edits the file's text:
  a splice, only the moved todos' lines change); the moves are unit-tested in
  `tom_aiom_ts_api` and, as the extension runs them, in
  `src/utils/__tests__/todoArchive.test.ts` (`npm run test:utils`).

This **replaces the pre-TRA backup mechanism** (TRA03): there are no
`*.backup.todo.yaml` files and no restore-from-backup action anymore. Deleting
via the panel/tools moves todos to the `-deleted` sibling (recoverable by
moving the YAML block back manually); only `tomAi_deleteQuestTodo` (singular)
and the per-row hard-delete erase a todo outright.

## 2. Panel top-bar buttons (TRA02)

The Quest TODO panel (`tomAi.todoEditor` custom editor + the @WS embed) has
four move buttons in the top bar (`fragment.html`, ids `qt-btn-*`):

| Button | Icon | Action | Enabled when |
| --- | --- | --- | --- |
| Archive completed todo | archive | selected todo → `-archived` sibling | selection with `status: completed` |
| Archive all completed | archive + check-all | bulk `archiveAllCompleted` on current file | concrete non-terminal file scope |
| Delete todo (to file) | trash | selected todo → `-deleted` sibling | selection with any non-completed status |
| Delete all cancelled | trash + circle-slash | bulk `deleteAllCancelled` on current file | concrete non-terminal file scope |

In-place status + move buttons (no move to a terminal file):

| Button | Icon | Action | Enabled when |
| --- | --- | --- | --- |
| Mark selected todo completed | check | set `status: completed` + stamp `completed_date` (today, local date) | selection or stack |
| Mark selected todo cancelled | circle-slash | set `status: cancelled` | selection or stack |
| Mark selected todo not-started | issue-reopened | set `status: not-started`, clear `completed_*` | selection or stack |
| Move selected to other todo file | file-symlink-file | quick pick of the quest's other `*.todo.yaml` files, including the `-archived`/`-deleted` siblings (+ *New file…*) → move todo(s) | selection or stack, concrete quest mode only |

Visibility rules (`qtUpdateArchiveButtons()` in `media/questTodoPanel/main.js`):

- **Terminal files show no buttons** — the webview mirrors
  `isArchivedOrDeletedTodoFile` client-side (`qtIsTerminalTodoFileName`).
- In aggregate views ("All files", all-quests) the single-todo buttons follow
  the *selected todo's own* source file; bulk buttons need a concrete file.
- The move button is hidden in workspace-file and aggregate (`__all_*`) modes.
- Session mode hides the move buttons; the archive/delete buttons were enabled
  for the stable session file (TRB1, done).
- Per-row trash icons are suppressed for rows whose source file is terminal.

The handler answers `qtArchiveTodo` / `qtDeleteTodoToFile` /
`qtArchiveAllCompleted` / `qtDeleteAllCancelled` messages with an
`qtArchiveResult` refresh, and `qtCompleteTodo` / `qtCancelTodo` /
`qtReopenSelectedTodo` (+ their `…StackedTodos` variants) with a
`qtStatusResult` refresh. `qtMoveTodosToPickedFile` runs the quick pick and
refreshes via `qtArchiveResult`. The candidate list for the move picker is the
pure helper `computeMoveTargetFiles` (`src/utils/questTodoMoveTargets.ts`,
offers every `*.todo.yaml` file — including the `-archived`/`-deleted` siblings
— minus the single common source file; 6 unit tests).
The per-row ⬆️ button (`qt-move-ws-btn`) posts `qtMoveTodosToDestination`
with the clicked todo, or the whole stack when more than one todo is stacked.
The handler resolves each todo's file by panel mode (`_resolveMoveSource`:
session file, workspace file, `__all_workspace__` relative path, or
`questTodoSourcePath` over the quest — every quest in `__all_quests__`), shows
the destination QuickPick from the pure helper `todoMoveOptions` /
`todoMovePickerTitle` (`src/utils/todoDestinationPicker.ts`: *Quest todos* when
all todos share one quest and not all are in its own file, *Workspace todos*
unless all are there, *Move to quest…* always, which opens a quest QuickPick),
and moves each through `questTodoManager.moveTodoToDestination`. That function
writes the target first (`createTodo` / `createTodoInFile`, both verified) and
removes the source second (verified), carries every field including
`decisions` and unknown keys, notes `[moved from quest: <id>]` when the todo
leaves its quest, and refuses an unknown id, a target that is the source and a
target that already holds the id — writing nothing.
A group separator's ⬆️ (`qt-group-move-btn`, `data-qt-group-move` = the
prefix; its click stops before the group toggle) posts the same message with
every open todo of the group (`qtGroupOpenTodos`).
When `todoMoveNeedsIdChoice` says a todo enters a quest it is not in, the
handler asks ONE id decision for all moved todos: `todoPrefixChoices` over the
target's ids (`readAllTodos(quest, ALL_TODO_FILES)`, so archived and deleted
ids count as taken) offers the groups of its live todos (`kind: 'group'`, the
second argument, `readAllTodos(quest)`: a group only archived or deleted todos
hold is not offered), alphabetically with the next numbers, then *Enter a prefix…* (`custom`: an input box validated by
`validateTodoPrefix`, its info line the `todoPrefixPreview` of the new ids),
then *Keep the ids* (`keep`). `todoRenames` maps each moved id to `<prefix><n><tail>`
(consecutive after the group's highest, taken numbers skipped, the tail after
the id's first digit run kept, an id without digits becoming its tail), and
`moveTodoToDestination(..., renames)` writes the new id, notes the old one and
maps `blocked_by` / `dependencies` through the same map (DP-7 – DP-11, MD-5).
Detail requests thread the todo's `sourceFile` (`qtGetTodo` → `_sendTodoDetail`
→ `_resolveDeleteSourcePath`) so todos in secondary files resolve correctly.

**The detail form while the todo changes on disk.** The form saves itself (`qtAutoSave`, 600 ms after the last
input; `qtFlushAutoSave` sends it at once when another todo is shown). A field with input counts as unsaved
(`qtDirtyFields`, by edit generation) until the `qtSaved` of the save that carried it; every `qtSaveTodo` is
answered by one `qtSaved`, in order (`qtSavesInFlight`). The same todo rendered again (`qtRenderDetail`, whatever
asked for it) keeps what the user works on: the unsaved fields' values, the focused field with its caret and
scroll, the pane's scroll, the open decisions, and, while anything is unsaved, the edited tags, scope, references
and decisions (`qtCaptureFormState` / `qtRestoreFormState`); the other fields take the record's new values. A list
that lacks the shown todo leaves a form with focus or unsaved input in place (`qtDetailFormBusy`). A save never
sends an empty title or description the user did not edit (`qtDropUneditedEmpties`). Tests: QTDR-1..5.

## 2a. List pane — prefix groups

The list pane groups todos by the **prefix of their id**: the leading run of
characters before the id's first digit (`qr3-20260723…` → `qr`,
`vex1_agäo-…` → `vex`). Ids that start with a digit, and ids with no digit at
all, fall into a single catch-all group labelled **Unprefixed**. Prefixes are
taken verbatim — case-sensitive, separators kept — so `qr` and `qr-` are
different groups; the rule is the literal leading non-digit run, not a
normalised key.

Each group is headed by a thin separator row (`.qt-group-header`) carrying a
chevron twisty, the prefix and the group size in brackets. Clicking the row
toggles the group. Named groups render in **first-appearance order**, so the
active filter/sort still drives the layout; `Unprefixed` is always appended
last.

Where the pieces live:

| Piece | Location |
| --- | --- |
| Grouping rule (pure) | `media/questTodoPanel/grouping.js` — `qtTodoPrefix`, `qtGroupTodosByPrefix` |
| Rendering + toggle state | `media/questTodoPanel/main.js` — `qtRenderGroupHeader`, `qtRenderTodoRow`, `qtIsGroupExpanded`, `qtToggleGroup`, `qtCollapseAllGroups`, `qtExpandGroupForTodo` |
| Separator styling | `media/questTodoPanel/style.css` — `.qt-group-header` (the `::after` hairline is what makes it read as a separator rather than a row) |
| Collapse-all / expand-all buttons | `fragment.html` `#qt-btn-collapse-all`, `#qt-btn-expand-all`; `qtCollapseAllGroups`, `qtExpandAllGroups` |
| Script composition | `getQuestTodoScript()` prepends `grouping.js` before `main.js` |

`grouping.js` is a **separate file on purpose**: it has no DOM and no `vscode`
handle, so `src/utils/__tests__/questTodoPrefixGroups.test.ts` loads it into a
bare `vm` sandbox and tests the shipped file directly — there is no TS mirror
that could drift (contrast `qtIsTerminalTodoFileName`, which *is* a mirror).
`questTodoGroupRender.dom.test.ts` loads `fragment.html` + both scripts into
jsdom and covers the rendering, the toggles and the collapse-all button.

Collapse state rules:

- `qtExpandedGroups` is **in-memory only** and deliberately not part of
  `qtPersistState`. The panel must come up fully collapsed after a window
  reload or a VS Code restart, and since the webview script is re-evaluated on
  both, an empty set on every fresh load *is* that state.
- Expansion survives a data refresh (`qtTodos` push) within the session — only
  a script reload or the **Collapse all** button closes the groups. **Expand
  all** and the 👤 toggle open every group of the loaded todos.
- `qtLastRenderOrder` holds only the **visible** rows, so a shift-click stack
  range can never reach into a collapsed group.
- The reveal path (`qtPendingSelect`) calls `qtExpandGroupForTodo` first, so an
  explicit "show me this todo" request never lands on a hidden row.

## 2b. Decisions — the `decision-needed` status and the `decisions[]` block

A todo whose approach depends on a choice **the user** has not made yet cannot
be started: starting it means guessing. Two schema features carry that.

- **`status: decision-needed`** — the todo is waiting on the user. It renders
  with a **question-mark** icon and a yellow `decision-needed` chip in the list
  pane (`qtDecisionChip`; its tooltip lists the open decisions, from the row's
  `open_decisions`), the same chip beside the status in the edit form, and a
  yellow ❓ with the count on its group header (`qtGroupDecisionMark`).
- **`decisions[]`** — a list of what has to be settled. Each entry has three
  fields: `summary` (one line, the collapsed label), `decision_needed` (the full
  question with its context and options), and `decision` (the answer, absent
  until the user gives one). The edit form renders them as an accordion — open
  shows all three fields, closed shows only the summary. Parsing/normalising is
  `tom_aiom_ts_api`'s pure `todoDecisions`; the tools
  (`tomAi_createQuestTodo` / `tomAi_updateQuestTodo` / `tomAi_getQuestTodo` /
  `tomAi_listQuestTodos`) round-trip both. On update, passing `decisions`
  **replaces** the whole list; omitting it leaves the list untouched.

Note the two spellings, which coexist across the todo schema: the *status* value
is hyphenated (`decision-needed`), the *object property* is snake_case
(`decision_needed`).

**`references[]`** has one accepted shape. Each entry is an object, as the
schema's `$defs/reference` defines it: `{path}` for a workspace file, `{url}`
for a link or `{description}` for a note, optionally with `type` and `lines`.
`tomAi_createQuestTodo` and `tomAi_updateQuestTodo` reject anything else,
including a bare string, with an `ok: false` that names the object form to
send (`validateTodoReferences` in `src/tools/quest-todo-tools.ts`); a rejected
update applies none of its fields. The reader is more lenient on purpose: a
string already in a file (hand-written, or from an older build) is read as
`{path}`, so the todo keeps its references.

**`tomAi_updateQuestTodo` replaces; it never merges or appends.** Every field
passed overwrites the stored value: `notes` and `description` as whole texts,
the lists (`tags`, `dependencies`, `blocked_by`, `blocked_until`, `references`, `decisions`)
entirely, `scope` as a whole object. An empty value removes the field, and
fields not passed are kept. Because a status-only update once overwrote a
todo's operating instructions in `notes`, a `notes` or `description`
replacement that keeps less than half of the previous text returns `ok: true`
with a `warning` quoting the replaced text (`replacementWarning`). It warns,
it does not refuse: a deliberate rewrite is legitimate. Older versions remain
in the todo file's git history.

Two behaviours hang off the status:

- **The Q&A page renders the decisions.** Its Decisions tab
  (`handlers/qaPanel-handler.ts`, `utils/qaView.ts`) lists the `decisions[]` of
  the quest's todos, the archived ones included: the open ones first, answered
  in place — Save writes the decision through `questTodoManager.updateTodo`
  and, with the todo's last open decision, sets a `decision-needed` todo
  `not-started` (`answerTodoDecision` of `tom_aiom_ts_api`). No decisions
  file is written: an archived todo keeps its decisions.
- **Queue iteration holds at it.** A `prefix*` walk never runs a
  `decision-needed` todo; when it is the todo the walk would take next it pauses
  the queue and marks the item `decision-needed` (the todos before it run first)
  — see `planMainStageDispatch` / `decisionHoldingWalk` in
  `doc/multi_transport_prompt_queue_revised.md` § 5.

## 2c. The user's own todos — `user_action: true`

A todo that only the user can do (reviewing, answering questions, looking at a
screen) carries `user_action: true` (schema field, boolean; `false` removes the
key). `questTodoManager` reads, writes, verifies and updates it, and both write
tools take it. The panel shows 👤 in the list row and a *Your to do* checkbox in
the new-todo and the detail form (`qtUserActionRow`; `qtCollectFormData` sends
`false` when unchecked, so the mark can be removed). A `prefix*` queue walk passes such a todo: it stays
`not-started` and the next todo of the series is sent (`pickNextTodoForIteration`
/ `collectUserActionTodos` in `queueStep3Utils.ts`). A process step's
`userAction: true` is the same idea for processes.

In the panel a user-action row has the class `user-action` (purple title,
`style.css` — a colour no status border uses). Every list row is built by
`todoListItem` (`src/utils/todoListItem.ts`), which carries `user_action` and
`completed_date`; a field the list needs is added there, never in one of the
handler's list builders (`todoListItem.test.ts` TL-1–5). The filter state carries `userAction` (`[]` all, `['yes']`,
`['no']`; `qtEmptyFilterState`), shown as the picker's **User action** section;
an older saved state restores as `[]`. The 👤 toolbar button
(`#qt-btn-only-mine`, `qtToggleOnlyUserActions`) switches between `['yes']`
(opening every group) and `[]`. Tests: `questTodoUserAction.dom.test.ts` QU-1–7.

The detail form's Description, Notes and (completed todos) Answer carry the two
markdown preview buttons (`qtMdButtons`, one delegated click handler
`qtHandleMdButtonClick`): overlay posts `qtRenderMarkdown` and the host answers
`qtMarkdownHtml` with `renderQuestLogMarkdown`'s safe HTML, shown by the shared
overlay `media/shared/mdOverlay.js` / `.css` (composed into the panel's script
and CSS; the Prompt Queue editor loads the same files); editor posts
`qtOpenMarkdownPreview` (`showMarkdownHtmlPreview`). Description and Notes are
sent as they are in the form. Tests: `markdownPreviewButtons.dom.test.ts`
MP-1–6, `questTodoLastAnswer.dom.test.ts` QA-1–4.

The **Agent answer** row (every saved todo) posts `qtShowAgentAnswer` with the
stored `last_answer` as fallback; the host takes the newest trail answer that
reports the todo (`todoAgentAnswer.latestTodoAnswer` over the quest's trail
sets, `utils/todoLogTrailSets.ts`) and answers `qtMarkdownHtml` or opens the preview
editor. The **Send** / **Queue** buttons of every saved todo (`qtTodoButtonsRow`,
the Run row) post `qtTodoButton` (`chat` / `queue`), the **Guide me** buttons
beside the user-action checkbox (`qtUserActionRow(checked, true)`) post
`qtGuideUserAction`. Both run `_runTodoButton`: the todo's prompt fragment with
the template `todoButtonTemplates.resolveTodoButtonTemplate` gives
(`anthropic.todoButtonTemplates`: `userAction` for Guide me and a user-action
todo, `other` for the rest; defaults `guide-user-action` / `execute-todo`),
sent by `runAnthropicSend` or enqueued staged with
`transport: 'anthropic'`; a template missing from the store warns. A double
click is ignored: the button pauses for 2 s (`qtPauseButton`) and the host
drops the same todo sent the same way within 3 s (`_todoButtonGuard`,
`duplicateSubmitGuard.ts`). Tests:
`questTodoAgentAnswerAndGuide.dom.test.ts` AG-1–5, `todoButtons.test.ts` TB-1–6.

The filter state also carries `blocking` (`[]` all, `['yes']` blocks an open todo by
`qtOpenBlockedTodos`, `['no']`) and the date bounds `createdFrom`/`To`, `updatedFrom`/`To`,
`completedFrom`/`To` (inclusive ISO date strings; a todo without `completed_date` fails any
Completed bound). Every field of `qtEmptyFilterState` must be read by the filter loop, counted by
`qtHasActiveFilters`, offered by `qtRenderFilterPicker` and restored with a default in the saved
state. Tests: `questTodoFilterRanges.dom.test.ts` QF-1–4.

Waiting for the user is expressed with this field and `blocked_by`, nothing
else: a 👤 todo for the user's part, the dependent work `blocked` with
`blocked_by` naming it. The walk passes the 👤 todo, leaves the blocked one
blocked, and `releaseUnblockedTodos` releases it once the 👤 todo is completed
(UA-7 in `todoIterationUserAction.test.ts`).

### `blocking` — the reverse of `blocked_by`

`blocking` lists the LIVE todos whose `blocked_by` names the todo: a bare id in
the same quest, `<quest>/<id>` from another; a todo of a non-quest todo file
(`workspace.todo.yaml`) is named only inside that file. It is derived and never
set: every todo file write in the extension goes through `tom_aiom_ts_api`'s
`commitTodoText` (the todo manager, and `writeTodoFileText` of
`src/utils/todoFileWrites.ts` for the writers that edit a YAML document), which
writes the text and then recomputes `blocking` for the todos the write can have
changed — those named by the file's `blocked_by` before or after the write, and
the file's own todos. The rules are the API's `todoBlocking`. Terminal siblings
(`-archived` / `-deleted`) are not live and are never rewritten; archiving a
blocked todo drops it from its blocker's list. The corpus scan keeps a stat
cache (measured 2026-10-29: 60 live files, 175 ms cold, a few ms warm).
Untouched todos elsewhere are not rewritten: the format migration fills the
existing corpus.

### Todo groups follow their members

A group todo (`status: group`) lists its members in `comprised_of` (ids, `<quest>/<id>`). `src/utils/todoGroups.ts` holds the rules: `partOfRefs` derives a member's `part_of` (never stored; `todoPartOf` in the manager, answered by `tomAi_getQuestTodo`, refused as input by `validateNoBlocking`), and `groupDecisions` completes a `group` once every member is completed or cancelled (live or archived — `questStatusIndex`; an unknown member is not done) and sets a `completed` group back to `group` when a member is reopened. `applyBlockingCascade` runs it first, in rounds (a group's change is a crossing, so groups of groups follow, up to 8 levels), writes `completed_date` / removes it, and hands the groups' crossings to the blocking rule, so a todo blocked by a group is released with it. A completed group's `on_done` runs through `setGroupCompletedHook`. Renames follow `comprised_of` (`TODO_REFERENCE_FIELDS`); a `<prefix>*` walk never picks a group (only `not-started` todos are walkable). Tests: `todoGroups.test.ts` (TOGR-1..4), `todoGroupsManager.test.ts` (TGM-1..6).

### Todo groups in the panel

The quest list (`_sendTodoList`) runs through `_withTodoGroups`. It reads the corpus once (`groupListInfo` in `todoBlockingCascade.ts`, todo files cached by nanosecond mtime and size) and adds to each row its `part_of` and to each group row its `group_members` (`ref`, quest, id, title, status, `found`; live first, else archived). The detail payload (`_sendTodoDetail`) gets both too.

- **List** (`media/questTodoPanel/`): `qtTodoGroupsOf` in `grouping.js` (pure, vm-tested) builds the sections (by title, members in `comprised_of` order, progress over every member). `main.js` renders a `.qt-todogroup-header` per group, expand key `#todogroup:<id>` in `qtExpandedGroups`: the arrow toggles, the rest of the header opens the group. Members follow: a row (also in its prefix group, unless `qtHideGroupMembers` — the `#qt-btn-group-members` toggle, saved as `hideGroupMembers` in the panel state — takes the member rows out of what the prefix groups are built from), a `.qt-group-member-line` (another quest's, archived, or not found), or nothing (a member the filter hides). Rows carry `.qt-partof-chip`s; `qtGoToTodoRef` navigates.
- **Detail view:** `QT_BADGE_CATS` drives the badge lists: Members (`comprised-of`, ◀ ▶ reorder, the form sends `comprised_of`, `[]` clears it) and Part of (read-only).
- **Queue buttons:** the group's (header, detail view) post `qtQueueTodoGroup`; 🔁 on a group todo's header and tile (`qtTodoGroupWalkButton`) posts `qtQueueGroupTodoPrompt` → `queueGroupTodoWalk`, which checks the blockers, picks the group prompt with `pickWalkPrompt` (shared with the prefix walk's `queueGroupWalk`) and queues the GROUP item; "Queue as todo item" (⏩ on a tile, the detail view's button) posts `qtQueueAsTodoItem`. Both go to `queueTodoAsItem` in the handler: `todoQueueItemSpec` (a GROUP item for a group todo, else a TODO item), the target from `todoGroupQueueRequest` (`todoPanelQueueTarget`: the panel's run and session). A TODO item's text is `TODO_ITEM_TEXT` in the Todo buttons template for the todo (Anthropic); a GROUP item's is the quest's group prompt. `QT_GROUP_QUEUE_AVAILABLE` switches the group buttons. Before any group is queued, `confirmGroupBlockers` warns about the members' blockers that do not run first (`outsideBlockers` over the members in walk order, `blockersNotAhead`: outside the group and not queued ahead, or a member at or after the waiting one, `laterInGroup`). Tests: TGP-6, TGP-8, TGP-9, GB-1..4, BS-2..3.
- **Do next** (`src/utils/todoDoNext.ts`, pure): `_withTodoGroups` also runs `withDoNext` over the rows — `do_next_prefix` on a row that may move in the walk over its prefix group (`todoIdPrefix`, ordered by `collectPrefixTodos`), `do_next_members` on a group row (the `comprised_of` refs that may). Offered on an open member that is not in progress and not next already (next: the open todo right after the first in-progress one, else the first open one); none on archived or deleted rows. `qtDoNextButton` in `main.js` (`.qt-do-next-btn`, `codicon-debug-step-out`) renders it on prefix-group rows and on a group section's member rows and member lines, and posts `qtDoNext` (`kind: 'prefix'` with `todoId`, `kind: 'group'` with `groupId` and `ref`). The host's `_doNext`: a prefix member gets `prefixDoNextPlan`'s id (`<prefix>N<letter><rest>` after the in-progress `N`, a letter after its own; `<prefix>(M-1)<letter><rest>` before the first open `M`, the digit width kept; the first free letter, preferring one with no open todo left between — `stillBefore` names those), confirmed in a modal, then `renameQuestTodo`; a group member's new order is `groupDoNextOrder`, written to `comprised_of`. Walks read the files at every pick, so a running walk follows; a GROUP item's `group-selection` is untouched. Tests: `todoDoNext.test.ts` (TDN-1..6), `todoDoNextPanel.test.ts` (TDNP-1..4).
- **Tests:** `questTodoTodoGroups.dom.test.ts` (TGP-1..10), `todoGroupList.test.ts` (TGL-1..4).

### Queuing with a process

Queuing a todo, a group or a `<prefix>*` walk into a lane of the window's quest asks which process runs it (release_cycles 02b_rcy4). `queueTodoEntriesWithFlow` calls `pickEntryProcesses` after the queue target is picked. Not for another quest or the `default` lane.

- **The picker** (`handlers/queueProcessPicker.ts`): a QuickPick built from `processPickerModel` (`utils/queueProcessChoice.ts`).
  - Its entries: *none*, the work type (preselected), *continue* for a process in progress on the todo in that lane (preselected over the work type), then the processes whose input fits, one separator per category (`processPickerRows`).
  - The model's live inputs: `liveProcessPickerModel` in `tools/workTypeStartLive.ts` — the run and quest work types, the todo's `processes`, and its group chain (`workTypeGroupChain`, the todo's own `work_type` first).
  - The save button answers with `remember`; `rememberWorkType` writes `work_type` on the todo or group through `updateTodo`.
- **On the entry:** the choice and its pin become `processChoice` and `workType` on the queue item. `processChoiceRefusalFor` refuses a pick that does not fit, a release lane's other process, or a process in progress in another lane.
- **Tests:** `queueProcessChoice.test.ts` (QPCHOICE-1..5), `queueProcessChoice.queue.test.ts` (QPCQUEUE-1..8: each kind with each choice, continue, the stored choice, the tools, the picker with the QuickPick stubbed), `todoPanelRunSession.test.ts` (TPRS-5: the step in the flow, not asked for the `default` lane; `__setProcessPickForTests` answers it).

### Generated group wrappers

A process item (the queue's `process`, collab_execution 04_cex4) queued for a single todo with a process that works on a group (input `group`) files, before its first prompt, a group around the todo and runs the process on it (`src/utils/pseudoWrappers.ts` the plan, `services/queuedProcessService.ts` the filing; the item's `process.todo` then names the wrapper, `process.wraps` the todo).

- **The wrapper:** id `auto_<date code>-<todo id>` (`-2`, `-3`, … when taken; the date code from `src/utils/idPrefix.ts`), in the todo's quest and its own todo file, `status: group`, `comprised_of: [<todo>]`, `generated: true`, and the todo's own `review` when it is `review` or `no_review` (else none: the process, run, quest and workspace levels decide, and the built-in default leaves a generated wrapper unreviewed; reviewed, the loop's `ensureReviewTodo` adds the built-in review todo as the wrapper's last member). A todo already in a group is wrapped for that run only: its real group is not touched. `generated` is written only by the process item (`releaseModelWriteRefusal` refuses it to the general todo tools).
- **Never a release todo:** a group or a todo queued with a release-todo process is refused (a release todo and its release phase todos are filed only by the release-todo tools). A group queued directly runs by its own work type, without a wrapper.
- **`todogroup-pseudo` / `todogroup-todo-count`:** `true` / `1` on a wrapper, `false` / its member count on a group queued directly — in the process entry's `variables` (the `when:` conditions) and as placeholders (`utils/todoFieldPlaceholders.ts`).
- **Its end:** completed when the process ends with its member completed, cancelled when it ends otherwise; archived with its member (`archiveTodos` takes the completed wrappers whose one member it archives, `completedWrappersOf` of `tom_aiom_ts_api`). An item removed (or aborted) before its first prompt moves the wrapper to the `-deleted` sibling, its member taken out; removed later, the member stays and the wrapper is cancelled. A todo completed before the item starts ends the item without prompts and without a wrapper.
- **In the panel:** a wrapper row has an *auto* badge (`.qt-auto-badge`); the toolbar's wand toggle `#qt-btn-hide-generated` (*hide generated*, `qtHideGenerated`, on by default, saved as `hideGenerated` in the panel state) hides them. `todoListItem` carries `generated`.
- **Tests:** `queuedProcess.queue.test.ts` (QPW-1..5), `processItem.test.ts` (PRIT-9), `questTodoGenerated.dom.test.ts` (QTG-1..2).

### The release model in the panel

tom_todo_model 7's keys in the todo panel's three instances and the todo editor (one script, `media/questTodoPanel/main.js`; the host `questTodoPanel-handler.ts`).

- **Rows** (`todoListItem` carries `product`, `group_kind`, `release`, `phases`, `ref` and `process_lines`): `_withTodoGroups` runs `withResolvedPointers` first, so a reference entry's row is its record's (`_resolvedPointerRecord`: `record_quest`, `ref_state` deleted / archived / stale / missing) — `qtPointerChip`; `groupListInfo` resolves a member that is a pointer to its record's title and status. `failed` has ❗, `.qt-failed-chip` and counts in `qtGroupDecisionMark`. A release todo (`group_kind: release`) is one `.qt-release-row` (`qtRenderReleaseTodoRow`: light, title, release, first process line, the progress of its release phase todos `n/m phases` from its `group_members`; on the second line its id and its effective revisioning mode with its source, `release_mode` from the host's `_releaseModeOf` → `liveUnitMode`), never a todo group, and it stands at the top of the quest's list whatever the grouping (`qtListHtml`; in a list of several quests at the top of the combined list, or of its quest's section). A click posts `qtOpenReleaseTodos`, which runs `tomAi.showReleaseTodos` (`SHOW_RELEASE_TODOS_COMMAND`, the RELEASE TODOS editor, which is the board: release phase todos, their groups and members, other quests' groups and partner members) when it is registered, else says it is not in this build. Its two links post `qtOpenRelease`: **Open in RELEASE EXPLORER** (`tomAi.showReleaseExplorer` with `{release, quest}`) and **Open in RELEASE PLANNING** (`tomAi.showReleasePlanning` on `<product>@<quest>`). Release phase todos are not rows. The shared hide/unhide (*Group todo members*, `qtHideGroupMembers`) also hides what lies inside a release (`qtReleaseInsideKeys`: its phase todos' groups and their todos); unhidden they are listed in their groups. Candidates and change-set groups, their members and the candidates file `candidates.<quest>.todo.yaml` are hidden by the default filter (`candidate_hidden`; they belong to RELEASE PLANNING).
- **The todo set** (`inTodoSet` in `utils/todoPanelScope.ts`): the quests the panel's scope picks, for every scope kind (one, open, workspace, all, the ticked ones); the files and the product choice do not count. A save (`qtSaveTodo`) naming a quest outside the set is refused with `qtSaved` `success: false` and writes nothing — never the panel's own quest's todo of that id.
- **Queuing a group of a running release phase todo by hand** (a release phase todo `in-progress`, found up the todo's `part_of` chain, across quests): the manual-queuing warning `releasePhaseRunning` (`utils/manualQueueWarning.ts` `runningReleasePhaseOf`, the hook `runningReleasePhase` installed at activation), **Queue anyway** / **Cancel**; the release's own lane and its release master are exempt. A group with `phases` shows `.qt-phase-header` sub-headers among its members (`qtPhaseOfMember`).
- **Detail form:** Work analysis between Description and Notes; the Release section (`qtReleaseSection`): Product and Work type from `qtReleaseChoices` (the host answers `qtGetReleaseChoices` with the quest's products, `readQuestProducts`, and the processes of `_ai/processes/` plus `none`), Review, Revisioning mode, Guidelines text, Resources (`qtResourceError` refuses a short form or a glob before saving), Phases on a group, and read-only Group kind / Release / Release phase / Change item; Processes (`qtProcessesSection`, read-only: position or status, run, history newest first); Body (`qtBodySection` from the host's `_bodyView`, `todoBodyView`: Markdown, text, a TomSpecs fragment's readable rendition through `setTodoBodyRenderer` — YAML until a fragment renderer is installed); After done's Finished prompt; the todo's `on_event` entries as read-only lines (`qtEventLine`: `status in-progress → completed: unblock, notify → <quest>/<run>`; the release tools write them). `qtReadReleaseForm` writes a field the todo had and the form emptied as cleared and leaves one it never had unwritten. The host's `_saveTodo` checks the fields (`releaseModelShapeError`, resources with `normaliseTodoResources`, written in the notation).
- **A reference entry's detail** (`_sendTodoDetail` sets `_pointer`, `_recordQuest`, `_refState`, `_refFindings`): `qtRenderPointerDetail` shows the record read-only with only *Remove reference entry* (`qtDeleteTodo` on the entry).
- **Tests:** `questTodoReleaseModel.dom.test.ts` (TRF-1..9), `questTodoReleaseRows.dom.test.ts` (TRR-1..5: the release rows in one and several quests, the links, the shared hide/unhide, *hide generated*, candidates), `todoPanelScope.test.ts` (TOPASC-10, `inTodoSet`), the handler's `todoPanelScope.test.ts` (TODOPANE-9: a write outside the set, the links), `queuePositionRule.test.ts` (MW-4, the warning).

### A todo's events: `dependency_update`

A todo's `on_event` entries are raised at the todo writer's update notification (`utils/todoEvents.ts`, run by `services/todoEventRunner.ts`). The action `dependency_update` is handed to `services/dependencyEvents.ts`: the todo's `source` (`tomspecs:<spec-root>/releases/<version>/<product>.prm.tomspecs.yaml#DEP-<n>`, written by the dependency update) names the owner's `PRM`, and one event item goes to the `release_master` of that release through the release routing (`utils/releaseEventRouting.ts`: the release run `rel-<product>-<major>_<minor>_<patch>` while its process runs, else the owner quest's `quest-master` run; the quest's inbox when no window of it is open). Events of one `PRM` that reach the run before the item is sent are one item (`mergeDependencyUpdate`, called by the queue's event join). The item runs `tomAi_syncDependencies` with `askProposals`; `services/dependencyProposals.ts` puts each proposal to the user and applies the answer, or writes it as a question (`doc/llm_tools.md`, `tomAi_syncDependencies`). A source that names no `PRM` entry raises an event to the quest master saying so. Tests: `dependencyEvents.test.ts` (DEV-1..6), `dependencyProposals.test.ts` (DPQ-1..7), `release-dependency-tools.test.ts` (RDT-7, RDT-8).

### The packages a todo touches: the project picker

`scope.projects` (the packages a todo touches) holds full project names; it is a scope's only project key (`scope.project` is retired, folded into it by the `_ai` format migration, version 16). The scope popup of the three panel instances and the todo editor (`qtShowScopePopup`, `media/questTodoPanel/main.js`) picks them from the project listing of the workspace folder the todo's quest is bound to:

- **The choices:** the popup posts `qtGetProjectChoices` with the todo's quest; the host answers `qtProjectChoices` from `listQuestProjects` (`tools/repository-tools.ts`: `services/questProjects.ts` on the recorded workspace folder, else the window's, listed as `tomAi_listProjects` lists it, from the shared cache) shaped by `projectPickerChoices` (`utils/todoScopeProjects.ts`): `{name, path, language, duplicate}`, by name then path.
- **`scope.projects`:** **Pick...** opens a checkbox list (name, language, path; the path of a duplicate name marked) with a filter on name, path and language; the chips show what is picked, and a name the listing does not have, or has more than once, is flagged ⚠ with why.
- **Saving:** OK writes the list into the form's scope; a scope the popup emptied is saved as `null` and removed.
- **The tools:** `tomAi_createQuestTodo` / `tomAi_updateQuestTodo` warn about the same names (`scopeProjectsWarning`; `llm_tools.md`), never refuse them; they refuse the retired `scope.project` (`retiredScopeProjectError`).
- **Tests:** `questTodoScopeProjects.dom.test.ts` (TSPD-1..4), `tools/__tests__/todoScopeProjects.test.ts` (TSP-1..4).

### Blocked todos follow their blockers

`src/utils/todoBlockingCascade.ts` hooks into `writeTodoFileText`
(`setAfterTodoWriteHook`, registered when `questTodoManager` loads it). After a
write of a live quest todo file it compares each todo's status before and
after; only a crossing between done (completed / cancelled) and not done counts
(`crossingsOfWrite`), so the dependents' own blocked ↔ not-started writes start
no further round. For each crossing it reads every quest's todos (live and
archived, `questStatusIndex`) and decides with the pure `cascadeDecisions`:
done → a `blocked` dependent whose conditions are all met becomes
`not-started` / `decision-needed`; reopened → `not-started` /
`decision-needed` dependents become `blocked`. "Met" agrees with the
`buildkit :check` rule `todos.blocks` (unknown id and bare quest name not met; archived
statuses count; `blocked_until` against pub.dev, cached 10 minutes — an
uncached version is fetched and the decision rerun, `blockingCascadeSettled()`
for tests). The changes go through `writeTodoFileText` with a notes line each.
The queue's sweep (`releaseUnblockedTodos`) applies the same `blocked_by` rule
(archived via `port.archivedStatus`) and finds nothing left after an
extension write; it catches edits made outside the extension. Tests:
`managers/__tests__/todoBlockingCascade.test.ts` (BC-1–BC-6).

`applyTodoUpdates` never writes `blocking`; `tomAi_createQuestTodo` /
`tomAi_updateQuestTodo` refuse it (`validateNoBlocking`); a bridge update that
sends the whole todo map back carries it harmlessly. The panel shows ⛓️ in a
row whose `blocking` names an open todo (`qtBlockingMark`; a cross-quest entry
counts as open) and a read-only **Blocking** row of badges in the detail form.
`todoWriteSitesGuard.test.ts` counts `writeTodoFileText` as a raw write.
`_ai/schemas/todo_blocking.py` (pass 9 of `validate_todo_corpus.py`) reports a
mismatched pair; a todo with no `blocking` key yet is counted as unmigrated.
Tests: `todoBlocking.test.ts` TB-1–8, `questTodoBlocking.test.ts` QBM-1–5,
`questTodoBlocking.dom.test.ts` QB-1–3.

## 3. Session todos — one file per session

A session todo belongs to **one session** of the quest: a step an agent notes
for itself while carrying out a quest todo, in the flow of that session. Work
that outlives the session, or belongs to the quest, is a quest todo. Each
session keeps its todos in its own storage root:

```text
_ai/quests/<quest>/history/<host>/sessions/<session>/session-todos.todo.yaml
```

- `services/sessionTodoFiles.ts` names the file and counts its todos
  (`sessionTodoCounts`); `managers/sessionTodoStore.ts` reads and writes it.
  Every store method takes the session; without one it is the session the
  current tool call runs in (the active tool trail's), else the session the
  SESSION TODOS view shows (`shownSession`, set by its session switch), else
  `default`. The panel passes `shownSession` explicitly, so a click never lands
  in the session of an agent that happens to be running.
- The file is **machine-local** like the session's whole storage: the `_ai`
  `.gitignore` excludes a host's `quests/*/history/*/sessions/`. It goes when the
  session is deleted (`removeSessionStorage` removes the storage root); the
  SESSIONS view's confirmation names the open todos that go with it.
- The SESSION TODOS view's **session switch** is `planSessionSwitch`
  (`utils/sessionSwitch.ts`, the @LOGS one) over the sessions that have
  todos, most recently written first; each chip shows the open count. The
  SESSIONS view shows `☑ <open>` per session.
- The former per-machine file `session-todo.<host>.<quest>.todo.yaml` (and the
  older per-window `{YYYYMMDD}_{HHMM}_win-*.todo.yaml`) is taken over once
  when the store starts: its open todos go to `default`, and it is removed
  with its `-archived` / `-deleted` siblings.

### A product's todos: the quest/product picker and Move to product

A product's todos (release_cycles; `product` a product id of the quest's `quest.yaml`) stay in the quest's todo files; a todo without `product` is a todo of the quest itself.

- **The picker** (`utils/todoPanelScope.ts`): the scope's `product` (a one-quest scope: unset every todo, `""` the quest's own, a product id that product's) or `productByQuest` (several quests, per quest), kept per panel instance with the rest of the scope. `scopeProductChoice` reads it, `todoInProductChoice` decides a row, `withProductChoice` sets it. A product choice makes the scope not plain (`isPlainScope`), so the list goes through `_sendScopedTodoList`, which filters by it. The host sends the quests' products in `qtScope` (`productChoices`); the page shows a select for one quest (`qt-product-select`: *The quest*, *Quest only*, each product) or the **Products** button for several (`qtPickScopeProduct`: the host asks the quest, then the choice). A todo with `product` shows it as a badge (`qtProductBadge`) while its quest's choice is unset. The queue has no todo picker of its own: todos are queued from the panel, which applies the choice.
- **PRODUCT TODOS** (`followsProductSelection`, two view ids; `panels_and_views.md` § 3): the scope is derived from the window's selected product, posted again on every selection change; without a selection the list is empty and the page shows *No product selected* (`qtSelectProduct` runs `tomAi.selectProduct`).
- **Move to** (`utils/todoDestinationPicker.ts`): `pickProduct` (*Move to product…*, when the todos' one quest has products) and `clearProduct` (*Move to quest (no product)*, when a moved todo has a `product`). The host's `_moveTodosToProduct` asks the product, asks once whether a group todo's members come along, and writes through `moveToProductImpl` (`tomAi_moveToProduct`), reporting its refusals. Nothing changes file, so ids and references stay valid.
- **Tests:** `utils/__tests__/todoProductScope.test.ts` (TPS-1..3), `utils/__tests__/questTodoProductPicker.dom.test.ts` (TPP-1..4), `tools/__tests__/moveToProduct.test.ts` (MTP-1..3).

### Candidates: the candidates file, the candidates group, its stage, deferred and change-set groups

Everything a release of a product might take waits as a **candidate** in the product's **candidates group** (release_cycles 08a_rcy1, part *part-planning*). One write path owns them, `services/releaseCandidates.ts` (live ports `tools/releaseCandidatesLive.ts`): the planning tools, RELEASE PLANNING, INCOMING REQUESTS and the todo panel write through it, and the general todo tools refuse `group_kind: candidates` and `change_set` (`releaseModelWriteRefusal`).

- **The candidates file:** `candidates.<quest>.todo.yaml` in the quest folder, a live todo file like the others (readers, walks, the corpus validator see it; its siblings `candidates-archived.<quest>.todo.yaml` and `candidates-deleted.<quest>.todo.yaml` follow § 1).
- **The candidates group** (`ensureCandidatesGroup`): one per product (`<product>@<quest>` or a product id), `group_kind: candidates` and `product`, id `cand_<date code>-<product>`, title "Candidates of `<product>`", created on first use. Readers find it by `group_kind` and `product`, never by id.
- **Its members** (`comprised_of`, nested groups allowed; a todo is a member of one candidates group at most, directly or through a nested group):

| Member | Operation | Where the record lives | Candidate flow |
| --- | --- | --- | --- |
| an own todo of the quest | `addOwnTodo` | where it is (only the membership is written) | `accepted`, category B |
| another quest's existing todo | `addRequestPointer` | the requester's quest; the candidates file holds a pointer `{id, ref}` | `proposed`, category A |
| a request as text | `addRequestText` | the provider's candidates file; the requester gets a pointer in its `todos.<quest>.todo.yaml` | `proposed`, category A (from the own quest: `accepted`, B) |
| a stage group / the deferred group | `ensureStageGroup` / `ensureDeferredGroup` | the candidates file, `source: tomspecs:<blueprint>#<stage id>` / `#deferred`, found by `source` | — (their features carry it, written by the specification sync) |
| a release's change set | `createPlannedRelease`, `ensureChangeSetGroup` | the candidates file, `group_kind: change_set`, `release`, `product`, `source: release-plan:<kind>/<line>` (the kind of a release without a `PRM`), id `chs_<date code>-<product>-<x>-<y>-<z>` | — |

- **The candidate flow** `candidate@<product>` (`_ai/processes/candidate/candidate.flow.yaml`: `proposed`, `accepted`, `refused`, `withdrawn`) is a `processes` entry on the record (process `candidate`, owner the product). Its `variables` hold the candidate's data: `category`, `reason`, `rootCause` (category F only), `neededByRelease`, `neededByContract`, `neededByImplementation`, `requesterQuest`, `requesterRelease`, and `fromGroup` while it sits in a change set. A request's record carries the requester's tracking flow `tracking@<requester quest>` (`_ai/processes/tracking/tracking.flow.yaml`). `setCandidateFlow` checks the move against the facet and the actor (a refusal is the user's), writes the history and the note, moves the tracking flow along (`accepted`, `refused`, `withdrawn`; back to `filed` on a reopen) and sets the core status by the candidate flow alone: `proposed` and `accepted` `not-started`, `refused` and `withdrawn` `cancelled` (an own todo already at work keeps its status unless the flow cancels it).
- **Change sets:** `createPlannedRelease` writes the planned release's `PRM` into `<product folder>/releases/<version>/` (`tomspecs :spec-release-create` into a scratch folder beside it, of which only the `PRM` is kept; a product without a specification has the change-set group alone) and its change-set group; a failure after the `PRM` removes it again. `moveToChangeSet` takes an accepted candidate from the candidates group or its stage group, `moveBackToCandidates` returns it there (to the group it came from), `moveBetweenChangeSets` moves it to another planned release, `abandonPlannedRelease` moves every member to another release or back, deletes the change-set group recoverably and removes the planned `PRM`. A change-set group stays in the candidates group until its release is released.
- **Refused, nothing written:** an unknown or ambiguous product, a todo that is a candidate already (`alreadyCandidate`) or of another product (`otherProduct`), a change item (`changeItem`), a release, phase, candidates or change-set group (`notACandidate`), a pointer to a pointer (`pointerToPointer`), a `rootCause` without category F, a candidate not `accepted` taken into a change set (`notAccepted`), a release without a change-set group (`noChangeSet`).
- **Planning on top:** the release planning service `services/releasePlanning.ts` (the tools `tomAi_proposeChangeItem`, `tomAi_decideCandidate`, `tomAi_planReleaseCandidates`, `tomAi_planChangeSet`; `doc/llm_tools.md` § 4.23e) writes the `PRM` side and `change_item`, and records an agent's proposal for a planned release as `proposedFor` in the candidate flow's data.
- **Reading:** `listCandidates` answers the rows (member, record, holder and its kind, flow, data); a member whose todo is gone is `refMissing`, a record deleted or archived `refDeleted` / `refArchived`.
- **Edge cases:** every write goes through the todo writers, which re-read the file first (two windows writing in turn lose nothing); an own todo deleted leaves a dangling member the corpus validator reports; a product moved to another quest takes its candidates group with `tomAi_moveProduct`.
- **The corpus validator** (`_ai/schemas/todo_release.py`): one candidates group per product (`candidatesDuplicate`), a todo in one candidates group (`candidateInTwoGroups`), one change-set group per release (`changeSetDuplicate`), a change-set group inside exactly its product's candidates group (`changeSetMembership`).
- **Tests:** `services/__tests__/releaseCandidates.test.ts` (RCA-1..10; RCA-10 runs the schema and the validator's release pass on the written files).

### Release planning in the panel: the release menu and the default filter

The todo panel and release planning (release_cycles 08a_rcy5): the logic in `services/todoReleaseMenu.ts`, the questions and writes in `questTodoPanel-handler.ts` (`_releaseMenu`), the page in `media/questTodoPanel/main.js`.

- **Row marks** (`_withCandidateMarks`, on both list paths): `candidate_hidden` on the candidates file's todos (`isCandidatesFile`) and on the candidates and change-set groups with every member in their quest (`candidateHiddenIds`); `release_menu` on every live row of a quest with products (`readQuestProducts`). Both are `TodoListItem` fields set by the panel, not by `todoListItem`.
- **The release menu** (`.qt-release-menu-btn` posts `qtReleaseMenu {questId, todoId, sourceFile}`; the host's quick pick offers what `releaseMenuFor` answers): *Add to candidates* (`addTodoToCandidates`: its product's group; without `product` the chosen product — the scope's first — written through `moveToProductImpl`, removed again when the add is refused; category B by default), *Propose to product…* (`proposeTodoToProduct`: another quest's `<product>@<quest>`, reason, category A by default, the needed-by release of the todo's own product and its dates; a pointer there, the provider's candidate flow on the record here), *Show in release planning* (`tomAi.showReleasePlanning {product, candidate}`; the page takes another quest's product by its `<product>@<quest>`).
- **The default filter** (page): rows with `candidate_hidden` are hidden unless `qtShowCandidates`; the toggle `#qt-btn-show-candidates` shows while the list has such rows (or it is on), with the count it hides (`.qt-candidates-count`); kept in the panel state as `showCandidates`. A product scope already narrows the rows to that product's, so the count is the scope's.
- **The reveal** (`revealTodo`, `tomAi.todo.reveal`): `scopeToReveal` (utils/todoPanelScope.ts) switches a scope that does not hold the todo to its quest and to its product (the quest's own todos for one without `product`); a hidden todo posts `qtShowCandidates {on: true}` before the selection.
- **Tests:** `services/__tests__/todoReleaseMenu.test.ts` (TRM-1..5), `utils/__tests__/questTodoCandidates.dom.test.ts` (QTC-1..3).

## 4. LLM / MCP move tools (TRA05)

`src/tools/quest-todo-tools.ts` exposes the TRA01 operations as shared tools
(registered for the chat LLM and the MCP server via `CHAT_ENHANCEMENT_TOOLS` →
`ALL_SHARED_TOOLS`):

- `tomAi_archiveQuestTodos` — `{ questId, file?, todoIds? | allCompleted? }`
- `tomAi_deleteQuestTodos` — `{ questId, file?, todoIds? | allCancelled? }`
- `tomAi_transferTodos` (`src/tools/todo-transfer-tools.ts`, live deps in
  `chat-enhancement-tools.ts`) — `{ todoIds, sourceQuestId [+ sourceFile] |
  fromWorkspace, targetQuestId | toWorkspace }`: the panel's ⬆️ move as a tool,
  through `moveTodoToDestination`; per-id refusals come back in `skipped`.
  `tomAi_moveQuestTodo` stays the move between two files of one quest.
- `tomAi_moveToProduct` (`quest-todo-tools.ts`, live deps `liveMoveToProductDeps` in
  `chat-enhancement-tools.ts`) — `{ questId, todoIds, product }`: sets `product`
  (`""` removes it), refusing per todo a reference entry, a release todo's tree,
  a candidates group and a change item (`moveToProductRefusal`).
- `tomAi_renameQuestTodo` (same module, live deps in `chat-enhancement-tools.ts`)
  — `{ questId, todoId, newId, group?, dryRun? }`: one todo through
  `renameQuestTodo` (below), the ID edit's refusals (`todoIdInputError`, which
  `renameQuestTodo` applies itself), `group` placing it at the end of that id
  group; `dryRun` counts the references without writing.
- `tomAi_renameTodoPrefix` (same module, live deps in `chat-enhancement-tools.ts`)
  — `{ questId, from, to, dryRun? }`: `renameTodoPrefix` renames every live todo
  of group `from` through `renameQuestTodo`, which rewrites `blocked_by` /
  `dependencies` (plain and `<quest>/<id>` in the quest, `<quest>/<id>` in other
  quests) and writes a cancelled stub under the old id into the `-deleted`
  sibling of the todo's file — `_ai/schemas/todo_schema_guard.py` (invariant 5,
  `check_id_erasure`) refuses a commit in which an id vanishes from the corpus.
  Archived and deleted todos of the group keep their ids; `documents` lists the
  quest's Markdown / YAML files still naming `<from><n>`. The panel's ✏️ on a
  group separator (`qtRenameGroup` → `qtGroupRenamed`) runs it, its input box
  previewing the dry run.

Contract:

- `file` is a **bare** filename inside the quest folder; defaults to
  `todos.<questId>.todo.yaml`. Paths with slashes are rejected.
- `todoIds` and the bulk flag are **mutually exclusive**; exactly one must be
  given.
- Returns `{ok, targetFile, movedCount, moved[], skipped[]}`; TRA01 refusals
  (terminal source, missing file) surface as `{ok: false, error}`.
- `tomAi_deleteQuestTodo` (singular) remains the **hard-remove**; its
  description steers models to the recoverable plural tools.

When touching these tools, keep all registration surfaces in lockstep:
`quest-todo-tools.ts`, `chat-enhancement-tools.ts`, `tool-executors.ts`
(`ALL_SHARED_TOOLS`), `utils/constants.ts` (`AVAILABLE_LLM_TOOLS`),
`utils/toolCategories.ts`,
and a `withTiming` test case so `npm run audit:tools` passes (see
`tool_testing.md`).

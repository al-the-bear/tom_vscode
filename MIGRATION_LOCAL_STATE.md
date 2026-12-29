# The extension's local state — branch vscode_api_migration

The state the extension keeps outside the files of `_ai` the object model covers: VS Code's `globalState` and `workspaceState`, and the machine-local files. Each key or file says what it holds and whether it should move into a file the model covers (with the concept) or stay where it is (decision DP-part-extension-migration-1 of the idea agentkit_and_om, quest ai_runtime). Paths are relative to `tom_vscode_extension/`.

The direct reads and writes of the files the model **does** cover are listed, file by file, in `tom_vscode_extension/src/utils/__tests__/directAiAccess.allowlist`, checked by `directAiAccess.test.ts`; the local-state stores below stand there as permanent exceptions.

## Result

- **Nothing moves now.** Every key is the state of one window or one machine: a view's filter, a panel's selection, what was shown already, a one-shot hand-over between two commands. None of it is quest state another machine or agent needs.
- **Two candidates for the model, to be decided with its concepts:**
  - the usage ledger (`tomAi.usageLedger`): token and cost totals per window, which could become per-session usage in the sessions concept;
  - the timed requests (`<host>_<quest>.timed.yaml`): a quest's schedule, kept per host; the model has no concept for it.
- **The machine-local files the model covers** (`chat_variables/`, `queue/`, the session files under `history/<host>/sessions/`) stay machine-local; only their reads and writes move to the API (concepts chat variables, queue, sessions).

## VS Code globalState (per machine, every workspace)

| Key | Written in | Holds | Decision |
| --- | --- | --- | --- |
| `tomAi.configEditor.targetLayer` | `src/handlers/configEditor-handler.ts` | the configuration layer the Configuration editor writes to | stays: an editor preference |
| `tomAi.dartBinariesHelp.shown` | `src/handlers/dartBinariesHelp-handler.ts` | the help pages for missing Dart binaries already shown | stays: shown once per machine |
| `tomAi.mdBrowser.defaultSettings` | `src/handlers/markdownBrowser-handler.ts` | the MD Browser's default panel settings | stays: a viewer preference |
| `tomAi.prerequisites.results` | `src/handlers/prerequisitesView-handler.ts` | the last check results of the PREREQUISITES view | stays: this machine's check results |
| `tomAi.prerequisites.expanded` | `src/handlers/prerequisitesView-handler.ts` | which entries of the view are expanded | stays: view state |
| `tomAi.prerequisites.filter` | `src/handlers/prerequisitesView-handler.ts` | the view's filter (missing only, required only) | stays: view state |
| `tomAi.questOverview.shown` | `src/handlers/questOverviewOnOpen-handler.ts` | the quests whose overview was opened on their first window | stays: shown once per machine |
| `tomAi.toolUse.filter` | `src/handlers/toolUseView-handler.ts` | the TOOL USE view's filter | stays: view state |

## VS Code workspaceState (per window's workspace)

| Key | Written in | Holds | Decision |
| --- | --- | --- | --- |
| `tomAi.anthropic.activeProfileId` | `src/handlers/chatPanel-handler.ts` (read by `sendToChatRouter.ts`, `windowActivity-handler.ts`, `tools/scripting-tools-bridge.ts`) | the chat panel's selected Anthropic profile, mirrored for the scripting bridge | stays: the panel's choice; a run's default profile is in its queue settings (queue concept) |
| `tomAi.anthropicChatSession` | `src/handlers/sessionPicker.ts` | the chat panel's session per quest | stays: the panel's choice; the sessions themselves are the sessions concept |
| `tomAi.chatPanel.run.<quest>.<section>` | `src/handlers/chatPanel-handler.ts` (`utils/chatPanelRuns.ts`) | the run a chat subpanel works in, per quest | stays: the panel's choice |
| `tomAi.chatPanel.role.<quest>` | `src/handlers/chatPanel-handler.ts` (`utils/chatPanelRole.ts`) | the chat subpanel's role per quest | stays: the panel's choice; a run's role is its chat variable `role` (chat variables concept) |
| `tomAi.chatPanel.runDefaultReset.<quest>` | `src/handlers/chatPanel-handler.ts` | a marker that the one-time reset of the panel's run and role was done | stays (a one-time marker, removable once every window has run it) |
| `tomAi.mdBrowser.openPanels` | `src/handlers/markdownBrowser-handler.ts` | the open MD Browser panels, restored after a reload | stays: window layout |
| `tomAi.notepad.content` | `src/handlers/notepad-handler.ts` | the workspace notepad's text | stays: a scratch pad of the window; the quest's notes are the user's files in `notes/` |
| `tomAi.vscodeNotes.content` | `src/handlers/notepad-handler.ts` | the VS Code notes pad's text | stays: as above |
| `tomAi.notes.questNotesFile` | `src/handlers/notepad/questNotesSession.ts` | the notes file chosen per quest | stays: the panel's choice |
| `tomAi.notes.workspaceNoteFile` | `src/handlers/sidebarNotes-handler.ts` | an older choice of the workspace notes file, read once and cleared | stays until removed (read only to clear it) |
| `tomAi.notifications.filters` | `src/handlers/notifications-handler.ts` | the NOTIFICATIONS view's filters | stays: view state |
| `tomAi.questTodo.panelState` and `tomAi.questTodo.panelState.<instance>` | `src/handlers/questTodoPanel-handler.ts` | a todo panel's selection, filters and expansion | stays: view state |
| `tomAi.questTodo.pendingSelect` | `src/handlers/releaseTodos-handler.ts`, `trailEditor-handler.ts`; read by `questTodoEditor-handler.ts`, `questTodoPanel-handler.ts` | a todo to select when the panel opens (one-shot) | stays: a hand-over between two commands |
| `tomAi.todoPanel.queueNext` | `src/handlers/questTodoPanel-handler.ts` | where the panel queues a todo (end or next) | stays: the panel's choice |
| `tomAi.todoPanel.fresh` | `src/handlers/questTodoPanel-handler.ts` | whether the panel queues into a fresh session | stays: the panel's choice |
| `tomAi.todoPanel.doneNotification.<quest>` | `src/handlers/questTodoPanel-handler.ts` (`utils/todoPanelRunSession.ts`) | the panel's Done notification toggle per quest | stays: the panel's choice |
| `tomAi.todoPanel.scope.<instance>` | `src/handlers/questTodoPanel-handler.ts` (`utils/todoPanelScope.ts`) | a panel instance's scope (quest, file) | stays: view state |
| `tomAi.queueEditor.collapsedItemIds` | `src/handlers/queueEditor-handler.ts` | the queue items collapsed in the Prompt Queue editor | stays: view state |
| `tomAi.timedEditor.collapsedEntryIds` | `src/handlers/timedRequestsEditor-handler.ts` | the timed entries collapsed in their editor | stays: view state |
| `tomAi.rawTrailViewer.lastFolder` | `src/handlers/trailViewer-handler.ts` | the raw trail viewer's last folder | stays: view state |
| `tomAi.trailEditor.pendingFocus` | `src/handlers/trailEditor-handler.ts` | a trail entry to focus when the editor opens (one-shot) | stays: a hand-over between two commands |
| `tomAi.nightMode` | `src/services/nightMode.ts` | this window's night mode (on / off) | stays: the window's switch (the night-mode control item switches it in a quest's window) |
| `tomAi.usageLedger` | `src/services/usageLedgerService.ts` | this window's token and cost totals for the Status Page | **candidate**: per-session usage in the sessions concept, once the model has a usage record; stays until then |
| `tomAi.processFocus.pin.<quest>` | `src/services/processFocus.ts` (via `managers/processStateStore.ts`) | the process the PROCESS view is pinned to | stays: view state |
| `tomAi.processFocus.lastShown.<quest>` | `src/services/processFocus.ts` | the process shown last per lane | stays: view state |
| `tomAi.windowSelection` | `src/services/windowSelection.ts` | the window's selected product and release | stays: window state (its header says so: written to no file) |
| `<draftKey>`, selection keys | `src/handlers/notepad/notepadDraftStore.ts` | a notepad draft and its selections | stays; the class is constructed only by its tests |

A remote session of the todo panel keeps the same keys in its own view state (`TodoViewStateStore`, `questTodoPanel-handler.ts` `_viewState()`), not in VS Code's.

## Machine-local files

| File | Written in | Holds | Decision |
| --- | --- | --- | --- |
| `_ai/local/<window>.window-state.json` | `src/services/windowState.ts` | each window's heartbeat, quest, subsystems and activity (RUNS, the window links, `tomAi_getQuestWindowStatus`) | stays: machine-local, the model does not cover it |
| `_ai/local/<host>_<quest>.timed.yaml` | `src/utils/timedStore.ts`, `src/managers/timerEngine.ts` via `src/utils/panelYamlStore.ts` | a quest's timed requests on this host | **candidate**: a timed-requests concept is not in the model; stays until it has one |
| `_ai/local/<workspace>.<panel>.prompt-panel.yaml`, `_ai/local/<workspace>.chatvars.yaml` | no writer in `src/` | older panel and chat-variable files | stays: leftovers of earlier versions, read by no code; the format migration's concern |
| `_ai/local/format-version.<host>.yaml`, `_ai/local/format-migration.lock.json` | `src/utils/aiFormatMigrationRun.ts` | this machine's `_ai` format stamp and the migration lock | stays: part of the format migration (DP-part-extension-migration-2) |
| `_ai/chat_variables/<workspace>.<host>[.<run>].chatvariable.yaml` | `src/managers/chatVariablesStore.ts` | each run's chat variables on this machine | **moves to the API** (chat variables concept); the file stays machine-local |
| `_ai/queue/*.entry.queue.yaml`, the queue settings | `src/storage/queueFileStorage.ts`, `src/utils/runQueueSettings.ts`, `src/utils/questInbox.ts` | the queue's entries, each run's settings, the inbox | **moves to the API** (queue concept); the files stay machine-local |
| `_ai/quests/<quest>/history/<host>/sessions/…` | `src/services/agentSdkSessionStore.ts`, `directSessionHistory.ts`, `sessionStorage.ts`, `questHistory.ts` | session files, raw turns, compaction rounds, session todos | **moves to the API** (sessions and todos concepts); the files stay machine-local (`_ai/.gitignore`) |
| `~/.tom/attention/` | `src/services/attentionStore.ts` | the Needs attention items | **moves to the API** (Needs attention concept, with `TOM_ATTENTION_DIR`) |
| `<globalStorage>/notifications/events.jsonl` | `src/services/notificationLog.ts` | the machine's notification log | stays: VS Code storage, not `_ai` |
| `<globalStorage>/collab/notifications.jsonl` | `src/services/notificationStore.ts` | the notification store (Notify / Wait for notifications) | stays: VS Code storage, not `_ai` |
| `<globalStorage>/tool-use/calls.jsonl` | `src/services/toolUseStore.ts` | the machine's tool-use records | stays: VS Code storage, not `_ai` |
| `refs/tom-leases/table` (each repository's remote) | `src/services/leaseStore.ts` | the lease tables | stays: git refs, not `_ai` (the model does not cover leases) |

## How the inventory was taken

- **Keys:** every `globalState` / `workspaceState` `get` and `update` in `src/` (tests left out), with the key constants and key functions resolved, and the stores that receive VS Code's state as a parameter (`processFocus.ts`, `windowSelection.ts`, `sessionPicker.ts`, the todo panel's view state).
- **Files:** the `_ai/.gitignore` entries, the contents of `_ai/local/` on mbp, and every module naming `_ai/local/`, the extension's global storage or `~/.tom/`.

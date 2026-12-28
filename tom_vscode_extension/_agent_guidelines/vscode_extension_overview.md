# VS Code Extension Overview

Canonical high-level map of `tom_vscode_extension` as it is today. Start here when you need to know *where* something lives before opening source files.

## 1. Runtime summary

Activated on VS Code startup. Contributes:

- Command suite under `tomAi.*`.
- Bottom-panel webviews: `@CHAT` (`tomAi.chatPanel`) and `@WS` (`tomAi.wsPanel`).
- `@TOM` sidebar (the quest: process, quest notes, quest and session todos) and `@TOM WS` sidebar (the workspace: VS Code and workspace notes, workspace todos, todo log, window status).
- Custom editors: `questTodo.editor`, trail viewer, Markdown Browser, and several specialised editors (trail, templates, context, queue, timed requests, raw/summary trails, etc.).
- AI toolchain: the Anthropic chat subsystem (direct SDK, Agent SDK, VS Code LM, Local LLM configurations), plus a shared MCP/tool registry.
- Bridge/CLI/process-monitor integrations (optional; fail-soft).

## 2. Source layout

```text
src/
  extension.ts                  activation, command registration
  handlers/                     UI entry points + webview providers
    chatPanel-handler.ts          @CHAT webview: ANTHROPIC/LLM subpanel
    logsPanel-handler.ts          @LOGS webview: the Logs section
    anthropic-handler.ts          direct-SDK Anthropic loop, profiles, live trail
    agent-sdk-transport.ts        @anthropic-ai/claude-agent-sdk bridge
    localLlm-handler.ts           LocalLlmManager: Local LLM client (Ollama / OpenAI-compatible)
    markdownBrowser-handler.ts    MD Browser custom editor
    statusPage-handler.ts         @Tom configuration / health page
    questTodoPanel-handler.ts     quest todo custom editor + panel
    questLogs-handler.ts          @LOGS Logs + @WS Documentation quest-document viewers
    trailViewer-handler.ts        *.prompts.md / *.answers.md viewer
    [globalTemplateEditor, issuesPanel, memoryPanel,
     queueEditor, timedRequests-editor, sidebarNotes, etc.]
  managers/                     session state (queue, todos, timer, variables)
  services/                     persistence
    trailService.ts               raw trail file writer
    live-trail.ts                 live-trail markdown (rolling 5 blocks)
    tool-trail.ts                 in-memory ring buffer + replay keys
    memory-service.ts             quest memory (_ai/quests/<quest>/memory/) + Agent SDK session id
    questMemoryFiles.ts           the memory folder's file kinds, candidates, injected block
    history-compaction.ts         trim_and_summary, full, summary modes
  tools/                        tools exposed to the model
    tool-executors.ts             dispatcher + write/exec tools
    chat-enhancement-tools.ts     file/search/guideline/memory tools
    past-tool-access-tools.ts     tomAi_list/search/readPastToolResult
    [diagnostics, editor-context, git, issue, language-service, …]
  utils/                        config, schema, path + variable resolution
  config/                       JSON Schema for configuration
```

Layer rule: handlers talk to services/managers; services own persistence; tools are pure dispatch + services. Nothing below `handlers/` should import VS Code webview APIs directly.

## 3. Bottom panels

### `@CHAT` (`tomAi.chatPanel`)

One webview, accordion layout, the chat subpanel. See [anthropic_chat.md](anthropic_chat.md) for routing details.

| Subpanel | Transport | Config key | Backing handler |
| --- | --- | --- | --- |
| Anthropic | Direct Anthropic SDK, Agent SDK, VS Code LM or a Local LLM configuration (per profile) | `anthropic` (+ `localLlm.configurations`) | `anthropic-handler.ts` (+ `agent-sdk-transport.ts`, `localLlm-handler.ts`) |

Features: document picker, queue buttons, config buttons, shortcut chords (see [keybindings_and_commands.md](keybindings_and_commands.md)). Accordion/pin/rotate behavior lives in [bottom_panel_accordion.md](bottom_panel_accordion.md) and [tab_navigation.md](tab_navigation.md).

### `@LOGS` (`tomAi.logsPanel`)

One webview, accordion layout, the **Logs** section (described under `@WS` below, with the Documentation viewer it shares its engine with). Its host (`logsPanel-handler.ts`, `media/logsPanel/`) passes the viewer's HTML and config (`__INIT__.questLogs`) and routes the `qlog*` messages to `handleQuestLogsMessage`.

### `@WS` (`tomAi.wsPanel`)

Workspace operations surface. Sections: Guidelines, Documentation, Settings, Issues, Tests, Quest TODO. Links into `_agent_guidelines/` and the documentation folders; embeds the quest todo panel with a refresh watcher.

The @LOGS **Logs** section and the quest-document sub-tabs of **Documentation** are read-only viewers over the active quest's files, sharing one engine (`questLogs-handler.ts` + `media/questLogs/`, one viewer per section; each panel hosts its own — `getQuestLogsClientConfig(viewerIds)`). **Logs** has three sub-tabs over one Anthropic session on this machine — Trail (its turns of this host's trail `history/trail.<host>.md` as prompt/answer pairs, newest first, with per-pair actions; `utils/sessionTrailTurns.ts`), Live Trail and Live Source (its `live-trail.md`, rendered and as source) — with a session switch above them (one button per session, most recently used first; a dropdown of every session when there are more than four; `utils/sessionSwitch.ts`); the chosen session is one for all Logs sub-tabs, kept in the webview state (`qlog_logs.session`; `qlogSavedSession` reads the per-tab `sessions` map older state kept). **Documentation** has the Documents pane and seven quest-document sub-tabs: Quest Progress, Quest Overview, Quest Notes, Quest keeper, DocUpdate, Deferred, Q&A. Two of those are **journals** the assistant appends to as work happens: `deferred.<quest>.md` (steps put off) and this host's Q&A journal `qa.<host>.<quest>.md` (every question asked of the user — `askUser`, `askUserPicker`, `askInMdBrowser`, an intercepted Agent SDK `AskUserQuestion` — when it is asked, its answer as a block naming it, the answers of `tomAi_answerUser` and the process decisions; `utils/qaJournal.ts`). The tab catalogue is the pure table `QUEST_LOG_TABS` in `utils/questLogFiles.ts`; each entry declares its `section` (`logs` or `docs`), its `view` (`rendered` markdown, highlighted `source`, or `turns` — the Trail tab's pairs, built by the host from this host's trail), its `newestAt` end, and its `area` via `questLogLocation(tab, quest, session)` (`quest` for the quest folder, `questHistory` for its `history/`: this host's trail, the session's storage). A file larger than 256 KB is read as a window from that end — the **tail** for the appended-to files (both live-trail tabs and the two journals) and the **head** for the quest documents that are prepended to or rewritten wholesale — and the view opens scrolled to it, staying pinned there while the reader has not scrolled away. Adding a sub-tab means adding one row to `QUEST_LOG_TABS` and one `case` to `questLogLocation`; the tab strip, the client-side id list and the read/anchor behaviour all derive from the table.

The **Trail** sub-tab is the session's view of this host's trail (`sessionView` of `services/hostTrail.ts`); other hosts' trails are not read. The host renders the newest 200 pairs as HTML (`renderSessionTrailHtml`); a pair's buttons post `qlogTurnAction` (`copyPrompt`, `copyAnswer`, `markdown` — answered with `qlogMarkdown`, shown with the shared `media/shared/mdOverlay.js` — and `open`, the turn at its block in its trail file) and its todo links `qlogGotoTodo` (`gotoWorkspaceTodo`).

## 4. `@TOM` and `@TOM WS` sidebar views

`@TOM` (the quest):

- PROCESS
- QUEST TODOS
- SESSIONS (the quest's named sessions; add, reset, delete, remove the unused ones)
- SESSION TODOS
- RUNS (every run of every window; *Reload needed* at its top when this window runs an older build)

`@TOM WS` (the workspace):

- VS CODE NOTES
- WORKSPACE NOTES
- WORKSPACE TODOS
- QUEST NOTES

The other side bars (@TOM VSC, @TOM INFO, @TOM MANAGEMENT, @TOM TODO, @TOM PRODUCT, @TOM RELEASE) and the window's selected product and release: [panels_and_views.md](panels_and_views.md) § 3.

See [explorer_notes.md](explorer_notes.md).

## 5. AI + tool ecosystem

### Profile system (Anthropic)

Curated profiles cover 3 models × 3 modes: Sonnet 4.6 / Opus 4.7 / Opus 4.6 × {Direct, Agent SDK trim-and-summary, Agent SDK SDK-managed}. Each profile carries model id, `transport` (`direct | agentSdk | vscodeLm`), `historyMode` (`sdk-managed | full | summary | trim_and_summary | llm_extract`), and optional `userPromptWrapper` with `${wrappedPrompt}` placeholder for caching-friendly memory injection.

### Placeholders in prompts

Expanded by `variableResolver.ts` before a turn is sent:

- `${userMessage}` — the raw user text.
- `${wrappedPrompt}` — the user message after the profile's user-message template runs (used by `userPromptWrapper`).
- `${memory}`, `${memory-quest}` — the quest memory injection (direct transport only; Agent SDK pulls memory via tools).
- `${compactedSummary}` + `${rawTurns}` — exposed when `trim_and_summary` is active so a template can decide how to include history.
- Standard chat variables: `${tomAi.quest}`, `${tomAi.role}`, `${tomAi.activeProjects}`, `${tomAi.todo}`, `${tomAi.workspaceName}`.

See [file_and_prompt_placeholders.md](../doc/file_and_prompt_placeholders.md).

### Tool surface

Shared tools (exposed to the model): file I/O, search, guideline access, memory, diagnostics, git, issue, editor-context, notify-user, run-command/run-vscode-command, and the **past-tool-access trio** (`tomAi_listPastToolCalls`, `tomAi_searchPastToolResults`, `tomAi_readPastToolResult`) backed by the in-memory tool trail.

Write tools (`tomAi_createFile`, `tomAi_editFile`, `tomAi_multiEditFile`, `tomAi_runCommand`, `tomAi_runVscodeCommand`, `tomAi_notifyUser`) go through an approval gate. Read-only tools skip it. Per-call approval, session-wide elevation, `toolApprovalMode: 'acceptEdits'` (file edits go through, commands and other writers ask) and `toolApprovalMode: 'never'` on a profile are all supported.

On the Agent SDK path, tools surface through an MCP server (`mcp__tom-ai__<tool>` name prefix). Built-in preset tools (Read/Write/Bash/Grep/…) can be enabled per profile via `useBuiltInTools: true`; the stream is mirrored into the raw trail + tool trail for full visibility.

### Trails on disk

- **Raw trail** — per session, `_ai/quests/<quest>/history/<host>/sessions/<session>/trail/` (gitignored; categories `compaction/`, `memory/`, tool results in `tool_results/`): `<ts>_prompt_<rid>.userprompt.md`, `<ts>_payload_<rid>.payload.md`, `<ts>_answer_<rid>.answer.json`, plus `<ts>_toolrequest_*.json` / `<ts>_toolanswer_*.json` for each tool call. Written by `TrailService`.
- **Live trail** — per session, `_ai/quests/<quest>/history/<host>/sessions/<session>/live-trail.md` (`default` is the queue's, `chat` the ANTHROPIC/LLM panel's). Written by `LiveTrailWriter` as events arrive (thinking / tool_use / tool_result / assistant text). Rolling window keeps the most recent 5 prompt blocks. Open via the chat-panel "Open Live Trail" button — the MD Browser launches in live mode and follow-tails the file.
- **In-memory tool trail** — `src/services/tool-trail.ts`. Ring buffer of 40 entries with replay keys `t1`, `t2`, …; summarised into the next user prompt and queryable via the past-tool-access tools.

### History + compaction

`trim_and_summary` (default for direct transport) sends the quest's compacted history (`_ai/quests/<quest>/history/compacted_history.md`, built by `services/questHistory.ts` from every host's trail and the todo archive; one for every session) and the session's rolling tail (`history/<host>/sessions/<session>/rawTurns.json`; layout in `services/sessionStorage.ts`). The quest memory is `_ai/quests/<quest>/memory/`, shared by every session: curated files and one `candidates.<host>.md` per host (`services/questMemoryFiles.ts`). SDK-managed mode delegates continuity to the Agent SDK and writes the session id to `_ai/quests/<quest>/history/default.session.json` (gitignored; idempotent — skipped when unchanged). The history is built every `runEveryNRounds` rounds, and with **Rebuild history and memory**; memory extraction runs in the same build over the new turns and writes this host's candidates file, never a curated file.

## 6. Bridge and automation

Bridge commands cover restart / profile switching / debug logging. CLI server and process-monitor integrations activate only when available; their absence doesn't block the extension. See [extension_bridge.md](extension_bridge.md) and [bridge_scripting_guide.md](bridge_scripting_guide.md).

## 7. Custom editors

| View type | Files | Purpose |
| --- | --- | --- |
| `tomAi.todoEditor` | `*.todo.yaml` | Quest todo list editor with status tracking. |
| `tomAi.markdownBrowser` | `*.md` | Rendered markdown preview with navigation history, mermaid, debounced file-watcher reload, live-mode follow-tail. |
| `tomAi.trailViewer` | `*.prompts.md`, `*.answers.md` | Summary trail viewer. |

## 8. Maintenance rules

- **Keep command IDs stable.** Renaming breaks keybindings, queue entries, and external scripts.
- **Update `sendToChatConfig.ts` + `config/tom_vscode_extension.schema.json` together** when the configuration shape changes.
- **Run `npx tsc --noEmit`** after edits; commit only when clean.
- **Fail-soft on optional modules** (bridge, CLI, telegram). Missing dependencies must degrade, not crash, activation.
- **Sync this doc + [architecture.md](architecture.md) + [implementation.md](implementation.md)** when panels, subpanels, or major flows change.

## 9. Related docs

- [architecture.md](architecture.md) — layering + dependency rules.
- [implementation.md](implementation.md) — per-subsystem implementation notes.
- [anthropic_chat.md](anthropic_chat.md) — ANTHROPIC/LLM subpanel + profile routing.
- [local_llm.md](local_llm.md) — Local LLM client and the `localLlm` transport.
- [tom_ai_bottom_panel.md](tom_ai_bottom_panel.md) — @CHAT webview mechanics.
- [tom_status_page.md](tom_status_page.md) — @Tom configuration panel.
- [extension_bridge.md](extension_bridge.md) — bridge subsystem.
- [keybindings_and_commands.md](keybindings_and_commands.md) — shortcut + command reference.
- [../doc/file_and_prompt_placeholders.md](../doc/file_and_prompt_placeholders.md) — placeholder reference for template authors.
- [../doc/placeholder_engine.md](../doc/placeholder_engine.md) — placeholder engine map for maintainers (which syntax resolves where).
- [../doc/anthropic_handler.md](../doc/anthropic_handler.md) — Anthropic handler deep-dive.
- [../doc/chat_log_custom_editor.md](../doc/chat_log_custom_editor.md) — Markdown Browser + live trail.

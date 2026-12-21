# Tom Status Page

Runtime status + configuration dashboard. Source: [statusPage-handler.ts](../src/handlers/statusPage-handler.ts).

## Command

- `tomAi.statusPage` — bound to `Ctrl+Shift+8`. An optional string argument names a section to reveal once the page has rendered (`showStatusPageHandler(section)` → the `revealSection` message → `spRevealSection` in `listeners.js`: the section is expanded, scrolled to and briefly outlined). A section the page had before the configuration moved to the Configuration editor (`MOVED_STATUS_SECTIONS` in `src/utils/configEditorState.ts`: `telegram`, `assistPrompts`, `historyCompaction`, …) opens the editor at the section that holds it instead (`tomAi.configurationEditor <section>`).

## Purpose

Runtime status and operational checks of the extension. The configuration is not edited here: the Tom AI Configuration editor (`tomAi.configurationEditor`) edits every key per layer, the settings the quest keeps in its own files and those kept elsewhere; the page links it.

## Content areas

- **Configuration editor** (the header button, `.sp-header-actions`) — opens the editor.
- **Editors and pages** (`data-section="toolsOverview"`) — every editor, page and viewer of the extension in four groups (Prompts & templates, Queue & automation, Quest & process, Trails, logs & setup), each with its one-line purpose and a button. The list is `src/utils/extensionToolsCatalog.ts`; an entry opens its command, a section of the Configuration editor (`editorSection`: Assist prompts, Telegram) or a section of this page (`statusSection`).
- **Configuration** — what the editor is for, its button, and one link per former configuration section (`MOVED_STATUS_SECTIONS`: Timer Schedule, Telegram, Chat questions, Executables, Commandlines, Favorites, LLM Configurations, History Compaction, Anthropic/LLM Transport Retry, Assist prompts, Todo buttons, Team review, Process nesting, Anthropic/LLM — Configurations), each opening the editor at its section (`openConfigurationEditor` with `section`).
- **Configuration Errors** — strict configuration errors, stale schema copies, a missing `chat.useAgentsMdFile`.
- **Extension build** — the build this window runs and the one installed (`buildSectionHtml`, from `src/services/buildStatusService.ts`); when a newer one is installed, a warning and a **Reload window** button (action `reloadWindow`).
- **Dart binaries** — which Dart-built binaries this platform has.
- **Usage and cost** — today's and the since-reset totals of this window's sends, per model (`usageSectionHtml`, `src/utils/usageSection.ts`, from the ledger in `src/services/usageLedgerService.ts`). Costs come from `anthropic.modelPrices` (edited in the Configuration editor).
- **Issue flow** (`data-section="issueFlow"`, `issueFlowSectionHtml` in `src/utils/issueFlowSection.ts`, its data `src/services/issueFlowStatus.ts`) — every quest's incoming repositories (its products' repositories, plus `issue_intake.add` and minus `issue_intake.exclude` of its `quest.yaml`; `src/utils/issueIntake.ts`), the repositories two quests claim (refused for both), the unowned ones (open reports, no quest takes them in; found on **Find unowned repositories**, which reads GitHub) and the global test repository (`issuekit:` in `buildkit_master.yaml`; **Edit test repository…** opens it there). It names no coordination quest and holds no process setting. The data is kept between renders: the first render reads it in the background (listing the projects through buildkit) and refreshes the page when done; **Read again** reads it anew.
- **Queue & Timer** — the window's run's queue switches (Auto-Send, Auto-Start, Auto-Pause, Auto-Continue), the timer and the prompt after reload (queued at the front of the window's run and sent as Continue sends it: `PromptQueueManager.queueReloadPrompt`).
- **AI Trail** — on / off, the raw and compact trail limits, the stored tool results' retention.
- **CLI Server** — start / stop, its autostart.
- **MCP server** — the two cards below.
- **Bridge** — connection state, restart, the profile.

## MCP Server cards

The standalone MCP server (see [../doc/mcp_server.md](../doc/mcp_server.md)) is configured and controlled by **two sibling cards** rendered by [mcpServerCard.ts](../src/utils/mcpServerCard.ts) under one shared `data-mcp-card` wrapper; message handling is in [statusPage-handler.ts](../src/handlers/statusPage-handler.ts). The shared wrapper lets the `saveMcpServer` gather reach every `data-mcp-field` / `data-mcp-tool` control regardless of which card it lives in.

- **MCP Server** (control card, always open) — the live runtime status badge (running + bound port, or stopped), the **Start / Stop / Restart** buttons, and the `enabled` / `autoStart` checkboxes. Always open so the lifecycle controls are directly reachable without expanding an accordion.
- **MCP Server Configuration** (accordion, default collapsed, `data-collapse="mcpConfig"`) — the remaining `mcpServer.*` fields (`host`, `basePort`, `apiKeyEnv`, `allowWriteWithoutAuth`, `toolsEnabled`, and the tool picker for `enabledTools`) plus the **Save** button. The accordion **closes on save**: the `saveMcpServer` post step in `listeners.js` collapses `sp-mcpConfig-content` client-side, and the post-save panel refresh (main.js) preserves the collapsed state.
- **Save** — the `saveMcpServer` action gathers both cards' controls and persists the `mcpServer` block (including `enabled` / `autoStart` from the control card); saving reconciles the running server (disabled ⇒ stop, running ⇒ restart onto the new settings).
- **Start / Stop / Restart** — these buttons route through the generic `[data-status-action]` dispatcher to the `startMcpServer` / `stopMcpServer` / `restartMcpServer` handler cases, which call the `tomAi.mcpServer.start` / `.stop` / `.restart` commands (no per-action `listeners.js` branch — the no-payload actions ride the existing dispatcher). The controller's `onChange → refreshStatusPage` push updates the status line.

## The configuration lives in the Configuration editor

The page holds no configuration section: the Configuration editor carries what they edited — key rows (with choice lists where the page had a list: `src/utils/configEditorExtras.ts` `choices`), the overlays of the shared sub-editors (`media/shared/configSubEditors.js`, `TomSubEditors.<name>(root, value, options)` → `{ getValue() }`), the settings the quest keeps in its own files per layer, and the page's buttons that change no key (`configEditorExtras.ts` `actions`: the compaction dry run, Test API key, Telegram's Start / Stop / Test, a use's template opened, added or deleted), which run this page's own host actions (`handleStatusAction`; only `CONFIG_EDITOR_STATUS_ACTIONS`). `src/handlers/__tests__/statusPageToEditor.test.ts` keeps the checklist: every configuration function the page had and its counterpart in the editor. A new configuration setting goes into the editor, not onto this page.

## The configuration editor's Open editor buttons

The configuration editor (`tomAi.configurationEditor`, `handlers/configEditor-handler.ts`) does not edit the keys a specialised editor owns: `src/utils/configKeyOwners.ts` (`CONFIG_KEY_OWNERS`) maps each owned key path to its editor. A page owner (`command`, `args`) is opened with the editor's target layer (`{ layer }`); the host runs only commands of the registry. An overlay owner (`overlay`, `path`) opens the shared sub-editor over the page on the target layer's value; its Save posts `saveOverlay {owner, value}` and the host — only for an overlay of the registry — shapes the value as the Status Page's save does (LLM configurations through `utils/llmConfigurationsNormalize.ts`), checks it against the schema and writes it into the target layer. The structures without an editor have `overlay: 'structured'`: the schema-driven list / map editor. The settings kept elsewhere (`EXTERNAL_SETTINGS`: Timer Schedule, Telegram, Chat questions) are edited in the same overlays and saved through `handlers/configEditorExternal.ts` into their stores. The Anthropic configurations are an overlay too (`anthropicConfigurations`: the fields of the former Status Page wizard). Every overlay owner's state carries `source` (the layer its value comes from, a higher layer that overrides it); `removeOverlay {owner}` removes the owner's path from the target layer. The page editors take the layer too: the Prompt Template Editor (`{category, layer}`) and the Process Template Editor (`'proceed', {layer}`) start on it, read and write through `utils/layeredConfigEdit.ts`. Every other write from the editor passes `structureGuard` (the owner, the key's place in the schema, structures not set as free JSON, `checkConfigWrite` against the schema with ajv).

## Agent collaboration has no switch here

Agent groups, supervisors and exchanges (`tools/agent-collab-tools.ts`, `tools/agentCollabLive.ts`) need no switch on the page: a group exists once a run claims its supervision (`tomAi_claimSupervisorRole`, confirmed by the user) or a release creates its groups. There is no supervisor across quests: a question across quests goes quest master to quest master, then to the user. The supervisors' reminder interval is `collab.reminderMinutes` in the Configuration editor (*Agent collaboration*); each run's place among the agents is on its run card in @TOM › RUNS, and group, role and exchange events are *Agents* entries of @TOM INFO › NOTIFICATIONS.

## The release and collaboration settings are in the Configuration editor

The page shows no switch of these mechanisms; their workspace defaults are sections of the Configuration editor: *Resource leases* (`leases.enabled`), *Review* (`review.setting`), *Agent collaboration* (`collab`), *Deputy (asks of queued processes)* (`deputy`), *Release master* (`releaseMaster`), *Quest keeper heartbeat* and *Quest keeper notifications* (the what-changed triggers). The quest's revisioning mode and work type are the quest's own files (@TOM QUEST › DEFAULT RESOURCES, the work-type line); the run levels are the Prompt Queue editor's. The keys and their levels: `configuration_files.md` § 2.

## Embedded in `@WS`

The `@WS` panel's **Settings** section embeds a summary view of the status page so the user doesn't have to context-switch.

## Maintenance

When adding a major subsystem:

1. Expose a summarised status block in `statusPage-handler.ts`.
2. Include an actionable troubleshooting link or command (restart / reload / open log).
3. Keep output concise and human-readable — the page is dense; don't grow it without pruning old sections.
4. When deprecating settings, update the handler to hide the removed block and update [../doc/user_guide.md](../doc/user_guide.md) + [../doc/quick_reference.md](../doc/quick_reference.md).

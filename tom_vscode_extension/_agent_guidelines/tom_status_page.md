# Tom Status Page

Runtime status dashboard. Source: [statusPage-handler.ts](../src/handlers/statusPage-handler.ts). The configuration is edited in the **Tom AI Configuration** editor ([configEditor-handler.ts](../src/handlers/configEditor-handler.ts), `tomAi.configurationEditor`); the Status Page holds status sections and links to it.

## Command

- `tomAi.statusPage` — bound to `Ctrl+Shift+8`. An optional string argument names a section to reveal once the page has rendered (`showStatusPageHandler(section)` → the `revealSection` message → `spRevealSection` in `listeners.js`: the section is expanded, scrolled to and briefly outlined). A section the page had before the configuration moved to the editor (`STATUS_SECTION_TO_EDITOR` in `src/utils/configEditorState.ts`: `telegram`, `assistPrompts`, `historyCompaction`, `teamReview`, …) opens the Configuration editor at its section instead.

## Purpose

Single-page view for runtime visibility into extension state and operational checks: what runs, what is installed, what is wrong. Configuration is not edited here.

## Content areas

- **Header** — the **Configuration editor** button (`openConfigurationEditor`).
- **Editors and pages** (`data-section="toolsOverview"`, first section under the header) — every editor, page and viewer of the extension in four groups (Prompts & templates, Queue & automation, Quest & process, Trails, logs & setup), each with its one-line purpose and a button. The list is `src/utils/extensionToolsCatalog.ts` (`EXTENSION_TOOLS`, rendered by `extensionToolsOverviewHtml`), shared with the chat panel's Extension Tools overlay. **Open** posts `openExtensionTool` with the entry's id and the host runs the entry's command with its `commandArgs` (the webview never names a command; Assist prompts and Telegram open the Configuration editor at their section); an entry that is a section of this page (MCP server, Usage) has **Go to** (`data-sp-jump`) instead. A new editor or page command goes into the catalogue, or into `CATALOG_EXCLUDED_COMMANDS` with the reason: `extensionToolsCatalog.test.ts` fails otherwise.
- **Configuration** (`data-section="configuration"`, `configurationLinksSectionHtml`) — one link per configuration section the page had (Timer Schedule, Quest Refresh, Telegram, Chat questions, Executables, Commandlines, Favorites, LLM Configurations, History Compaction, Transport Retry, Assist prompts, Todo buttons, Team review, Process nesting, Anthropic/LLM — Configurations): `openConfigurationEditor` with `data-config-section` opens the editor at that section.
- **Extension build** — the build this window runs and the one installed (`buildSectionHtml`, from `src/services/buildStatusService.ts`); when a newer one is installed, a warning and a **Reload window** button (action `reloadWindow`).
- **Dart binaries**, **Configuration Errors** — what is missing or invalid, with the fixes the page offers.
- **Usage and cost** — today's and the since-reset totals of this window's sends, per model: sends, tokens, cache reads and writes, cost (`usageSectionHtml`, `src/utils/usageSection.ts`, from the ledger in `src/services/usageLedgerService.ts`). Costs come from `anthropic.modelPrices` (direct, counted round by round, so a failed send shows what it used) or the Agent SDK's own report — per prompt: in a resumed session the difference to the session's previous result (`utils/agentSdkUsage.ts`), and a resumed session's first prompt without that baseline counts its tokens but not the session's cost; an unpriced model or a Local LLM shows "no price". **Reset** (action `resetUsage`) starts the since-reset totals again.
- **Queue & Timer** — the window's run's queue switches (Auto-Send, Auto-Start, Auto-Pause, Auto-Continue), the timer and the prompt after reload (queued at the front of the window's run and sent as Continue sends it: `PromptQueueManager.queueReloadPrompt`).
- **AI Trail**, **CLI Server**, **Bridge** — their state and switches.
- **MCP server** — the cards below.

## The configuration's actions, run for the editor

The Configuration editor carries the buttons and forms the page's configuration sections had (`src/utils/configEditorExtras.ts`) and runs them through this page's host actions (`handleStatusAction`), only those in `CONFIG_EDITOR_STATUS_ACTIONS`: the Anthropic configuration wizard (`addAnthropicConfiguration`, `editAnthropicConfiguration`, `deleteAnthropicConfiguration`), `testAnthropicApiKey`, `deleteLlmConfiguration`, `runCompactionDryRun`, the templates' edit / add / delete (compaction, memory extraction, transport retry, assist prompts, todo buttons), Telegram's `startTelegram` / `stopTelegram` / `testTelegram` / `updateTelegram` (its `autostart` saved with the rest), `updateChatQuestions`, `setQuestRefreshActive`, `saveSchedule`. A key's value is written by the editor into the layer the user picks (`TomAiConfiguration.writeLayer`), checked against the schema (`schemaRefusal`: enum, pattern — e.g. `review.memberId` — minimum, whole number).

## MCP Server cards

The standalone MCP server (see [../doc/mcp_server.md](../doc/mcp_server.md)) is configured and controlled by **two sibling cards** rendered by [mcpServerCard.ts](../src/utils/mcpServerCard.ts) under one shared `data-mcp-card` wrapper; message handling is in [statusPage-handler.ts](../src/handlers/statusPage-handler.ts). The shared wrapper lets the `saveMcpServer` gather reach every `data-mcp-field` / `data-mcp-tool` control regardless of which card it lives in.

- **MCP Server** (control card, always open) — the live runtime status badge (running + bound port, or stopped), the **Start / Stop / Restart** buttons, and the `enabled` / `autoStart` checkboxes. Always open so the lifecycle controls are directly reachable without expanding an accordion.
- **MCP Server Configuration** (accordion, default collapsed, `data-collapse="mcpConfig"`) — the remaining `mcpServer.*` fields (`host`, `basePort`, `apiKeyEnv`, `allowWriteWithoutAuth`, `toolsEnabled`, and the tool picker for `enabledTools`) plus the **Save** button. The accordion **closes on save**: the `saveMcpServer` post step in `listeners.js` collapses `sp-mcpConfig-content` client-side, and the post-save panel refresh (main.js) preserves the collapsed state.
- **Save** — the `saveMcpServer` action gathers both cards' controls and persists the `mcpServer` block (including `enabled` / `autoStart` from the control card); saving reconciles the running server (disabled ⇒ stop, running ⇒ restart onto the new settings).
- **Start / Stop / Restart** — these buttons route through the generic `[data-status-action]` dispatcher to the `startMcpServer` / `stopMcpServer` / `restartMcpServer` handler cases, which call the `tomAi.mcpServer.start` / `.stop` / `.restart` commands (no per-action `listeners.js` branch — the no-payload actions ride the existing dispatcher). The controller's `onChange → refreshStatusPage` push updates the status line.

## Embedded in `@WS`

The `@WS` panel's **Settings** section embeds the status page (`getEmbeddedStatusHtml`, `getStatusPanelListenersScript`), its Configuration links included.

## Maintenance

When adding a major subsystem:

1. Expose a summarised status block in `statusPage-handler.ts`; its settings are configuration keys (the editor lists them) or, when kept elsewhere, a form in `configEditorExtras.ts` saved through a host action.
2. Include an actionable troubleshooting link or command (restart / reload / open log).
3. Keep output concise and human-readable — the page is dense; don't grow it without pruning old sections.
4. When deprecating settings, update the handler and the editor's sections, and [../doc/user_guide.md](../doc/user_guide.md) + [../doc/quick_reference.md](../doc/quick_reference.md).

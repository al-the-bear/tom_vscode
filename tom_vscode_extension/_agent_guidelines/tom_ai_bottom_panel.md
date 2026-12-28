# TOM AI Bottom Panels (`@CHAT`, `@LOGS`)

## View identity

- container: `tomAi-chat-panel`
- view: `tomAi.chatPanel`
- display name: `@CHAT`
- handler: `src/handlers/chatPanel-handler.ts`

The session logs are a bottom panel of their own:

- container: `tomAi-logs-panel`
- view: `tomAi.logsPanel`
- display name: `@LOGS`
- handler: `src/handlers/logsPanel-handler.ts`

## Current subpanels

`@CHAT`, an accordion with the chat subpanel (see [anthropic_chat.md](anthropic_chat.md)):

1. **ANTHROPIC/LLM** (section id `anthropic`) — direct Anthropic SDK, Agent SDK, VS Code LM or a Local LLM configuration, per selected profile.

`@LOGS`, an accordion with one section:

1. **Logs** (section id `logs`) — one Anthropic session's files, with the session switch and the session's actions behind it. The viewer is the quest-logs engine (`questLogs-handler.ts`, `media/questLogs/`): the host passes `getQuestLogsHtmlFragment()` and `getQuestLogsClientConfig(['logs'])` as `__INIT__.questLogs`, `media/logsPanel/main.js` sets the viewer's config globals from it (`vscode`, `isExpanded`, `qlogViewers`) and renders the accordion, and `index.html` loads `media/questLogs/main.js` and `style.css` after it; `qlog*` messages go to `handleQuestLogsMessage`. A saved webview state keeps only the panel's own section ids, so a state of an older layout (the Logs section once in `@CHAT`) opens `@CHAT`'s Anthropic subpanel.

## Responsibilities

- central prompt entry point,
- template/profile management,
- the session's files, history, memory and live trail (`@LOGS`),
- chat/tool context utilities (document picker, chat-variable expansion),
- the queue buttons of the ANTHROPIC/LLM subpanel.

## Notes

- Guidelines and Documentation sections live in `@WS` ([wsPanel](tom_status_page.md) — `tomAi.wsPanel`).
- Session todos live in the `@TOM` sidebar, workspace todos in `@TOM WS`, not in `@CHAT` or `@LOGS`.
- Layout primitives: accordion (one-section-focus with pin), tab rotation (collapsed sections as vertical tabs). See [bottom_panel_accordion.md](bottom_panel_accordion.md) and [tab_navigation.md](tab_navigation.md).

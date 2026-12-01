# Telegram Integration

The extension can drive a Telegram bot as a **remote control + notification
channel** for a workspace window: run prompts from your phone, watch the live
conversation stream and manage the prompt queue. Everything is **per quest** —
each workspace/quest resolves its own bot token, and the window that polls a bot
is the one that acts on its commands.

> **One receiver per bot token.** Telegram allows exactly one `getUpdates`
> consumer per bot token. If a second consumer starts on the same token — another
> window, or a second poller in the same window — Telegram returns HTTP 409 to
> the superseded caller and the two pollers thrash. **Give each quest its own
> bot.** Sending is unaffected; only receiving (polling) is exclusive. See
> §6.

## 1. Setup

1. **Create a bot** with [@BotFather](https://t.me/BotFather) and copy its token.
2. **Export the token as an environment variable** (never store the raw token in
   config — see §3). For example `export TOM_TELEGRAM_BOT_TOKEN=123456:ABC...`,
   then point config at it with `botTokenEnv: TOM_TELEGRAM_BOT_TOKEN`.
3. **Find your numeric Telegram user ID** (e.g. via [@userinfobot](https://t.me/userinfobot))
   and add it to `allowedUserIds`. Only whitelisted users are answered; every
   other sender is rejected before any command runs.
4. **Set `defaultChatId`** to the chat that should receive notifications (your own
   user ID works for a direct chat).
5. **Enable + start** from the **Configuration editor → Telegram** section (§5), or the
   `tomAi.telegram.toggle` command (§4).

Use **Test Connection** (the Configuration editor's Telegram button or `tomAi.telegram.testConnection`)
to verify the token + chat ID before enabling polling.

## 2. Commands

Send these as chat messages to the bot. Unknown text is treated as free-form
`info` (shown as a notification in the VS Code window). Commands are only honoured for users
in `allowedUserIds`.

### Polling control

| Command | Aliases | Effect |
| --- | --- | --- |
| `/stop`, `stop` | | Stop the poller for this window. |
| `/status`, `status` | | Report workspace / polling status. |
| `/info <text>` | `/add <text>` | Show the text as a notification in the VS Code window. |

### Live conversation (ANTHROPIC/LLM panel)

Registered only while a live-conversation forwarder is active for the window.

| Command | Effect |
| --- | --- |
| `send_prompt <text>` | Run `<text>` as a prompt in **this quest's** Anthropic chat panel. |
| `chat_start` / `chat_stop` | Master switch: turn live forwarding on / off. |
| `chat_listen` / `chat_silent` | While forwarding: stream every update, or only the final answer + footer. |
| `chat_status` | Show currently-running prompt(s) with their session and elapsed time, and the listening / forwarding mode. |
| `cancel_chat` | Cancel every running direct chat prompt (one may run per session); the answer says how many and in which sessions. |
| `cancel_queue` | Cancel the running queue prompt. |

### Prompt queue

| Command | Effect |
| --- | --- |
| `queue_prompt [count] [next] <text>` | Append `<text>` to the prompt queue; optional repeat `count` and `next` to jump the line. |
| `queue_list` | List pending / sending entries. |
| `queue_delete <index>` | Remove the entry at the 1-based index. |
| `queue_pause [run]` | Toggle a run of the queue between paused and running (default: the window's run). |
| `halt [run]` / `pause [run]` | Pause a run (its auto-send off; its running prompt finishes; default: the window's run). Already paused: says so. |
| `continue [run]` / `resume [run]` | Resume a run (its auto-send on; default: the window's run). Already running: says so. |

### Todo reminders

| Command | Effect |
| --- | --- |
| `snooze <quest> <todo> <target> <step>` | Snooze a todo reminder: what the reminder message rang comes back at the step's moment — `5m`, `1h`, `tomorrow` (at `todoPanel.dueReminderTime`), `HH:MM` or `YYYY-MM-DD HH:MM`. Copy the line the reminder message ends with; it names the quest, the todo and what rang. A notification is snoozed once. |

### Workspace / tooling

| Command | Aliases | Effect |
| --- | --- | --- |
| `help [command]` | | List commands, or detail one. |
| `ls [path]` / `cd <path>` / `cwd` | | Navigate / show the working directory. |
| `project [name]` | | List projects, or switch to one. |
| `dart analyze [project]` | | Run `dart analyze` and report. |
| `problems` | | Summarise the VS Code Problems pane. |
| `todos` | | Show `TODO` / `FIXME` items from Problems. |
| `bk [args...]` | `buildkit` | Run BuildKit. |
| `tk [args...]` | `testkit` | Run Testkit. |
| `bridge <restart\|stop\|mode>` | | Control the Dart scripting bridge. |
| `cli-integration <start\|stop> [port]` | | Control the CLI integration server. |

On a platform without the `tom_bs` bridge binary (README § Installing the
VSIX on another machine), `bridge restart`, `bridge mode` and
`cli-integration start` reply `❌ <feature> needs DartScript, …` (the
platform and the missing `tom_bs` named) and start nothing.

Commands are parsed in `telegram-cmd-parser.ts`, dispatched by the
`TelegramCommandRegistry` in `telegram-cmd-handlers.ts`, and rendered by
`telegram-cmd-response.ts`. Multi-line messages are parsed per line.

## 3. Per-quest configuration

Telegram settings live in the consolidated per-quest extension config, split
across two files by whether the value is the same on every host. Both are owned
by `src/managers/extensionConfigStore.ts` and read/written through
`src/handlers/telegram-config.ts` — **not** the central
`.tom/tom_vscode_extension.json`.

### Machine-INDEPENDENT — `_ai/quests/{quest}/config/extension_config.{quest}.yaml`

Shared across all hosts (the `_ai` clone is synced fleet-wide), under a
top-level `telegram` section:

```yaml
# config/extension_config.{quest}.yaml  (machine-independent)
telegram:
  allowedUserIds: [123456789]     # whitelisted Telegram user IDs (required)
  defaultChatId: 123456789        # chat that receives notifications
  pollIntervalMs: 2000            # getUpdates interval (default 2000)
```

### Machine-SPECIFIC — `_ai/quests/{quest}/config/extension_config.{hostSlug}.{quest}.yaml`

Per host, because each machine runs its own bot token and enable/autostart state
(the fields in `MACHINE_TELEGRAM_FIELDS`):

```yaml
# config/extension_config.{hostSlug}.{quest}.yaml  (machine-specific)
telegram:
  enabled: false                  # whether Telegram is active on this host
  autostart: false                # auto-start polling on activation
  botTokenEnv: TOM_TELEGRAM_BOT_TOKEN  # env var name holding the bot token
```

### Bot token — never persisted

The raw `botToken` is **never written to disk**. It is resolved at load time from
`process.env[botTokenEnv]` (`telegram-config.ts`); if the env var is unset the
channel stays disabled. This keeps secrets out of the git-tracked `_ai` clone.

### Who sends with these settings

**Answering a question from Telegram.** A free-text reply answers the open
`tomAi_askUser` question. Questions of several process runs can be open at
once (one per run); then the notification names the run and the reply names
it too — `collab: yes, go on` — and a reply without a run is answered with
the list of runs that wait (`utils/askReplyRouting.ts`).

Every Telegram consumer reads the settings through `telegram-config.ts`: the
poller, the Configuration editor, `Configure Telegram`, `tomAi_askUser` and
`tomAi_notifyUser`. The two tools send to `defaultChatId` with the token from
`botTokenEnv` (`telegramNotifyTarget`) when Telegram is `enabled` on this host,
the token resolves and a default chat is set — whether polling runs or not.
Otherwise `tomAi_notifyUser`'s `auto` channel shows a VS Code notification and
its `telegram` channel answers an error naming what is missing.

### Migration fallbacks

When the per-quest sections are absent, config is sourced (once) from, in order:
the merged per-quest sections (authoritative when present) → the shared
`tom_vscode_extension.json` `aiConversation.telegram` block (read only as this
seed) → the legacy
`telegram.{hostSlug}.{quest}.yaml` file (auto-migrated on first save). The legacy
single-purpose `telegram.{questId}.json` is superseded.

## 4. VS Code commands

| Command ID | Title | Effect |
| --- | --- | --- |
| `tomAi.telegram.toggle` | Telegram: Start/Stop | Start or stop polling for the window. |
| `tomAi.telegram.testConnection` | Telegram: Test Connection | Send a test message to verify the token + chat ID. |
| `tomAi.telegram.configure` | Telegram: Configure | Interactive wizard for token env, user IDs, chat ID, and enabled state. |

## 5. Configuration editor section

The **Configuration editor → Telegram** section (`tomAi.configurationEditor`
with the section `telegram`; the Status Page's Configuration link and the
Extension Tools entry open it there) surfaces the same settings as a form:
`enabled`, *Start with the window* (`autostart`), `botTokenEnv`, `defaultChatId`,
`allowedUserIds` (comma-separated) and `pollIntervalMs`. It pre-populates from
the effective merged config and **Save** writes it back (`updateTelegramSettings`,
the autostart switch included). Its other buttons: **Start** or **Stop**
(polling for the window, whichever applies) and **Test** (runs
`Telegram: Test Connection`). Machine-specific fields
(`enabled`, `autostart`, `botTokenEnv`) are written to the host file; everything
else to the quest file.

## 6. Live-conversation forwarding

`TelegramLiveConversationForwarder` (`telegramTrailForwarder.ts`) bridges the
window's live trails to Telegram. It subscribes to every live-trail event for the
window's quest (filtered via `questMatches`, so only this quest's events are
forwarded) and streams the prompt restatement, tool calls, assistant text, and a
terminal footer, tracking each running prompt (direct vs queue) with elapsed
time.

It follows **every session** of the quest. Each event names the Anthropic
session whose trail it belongs to (`default` the queue's, `chat` the ANTHROPIC
panel's, any other a named session's; none for the Local LLM). Each stream — a
session and a prompt source — keeps its own coalescer and final answer, so two
prompts running at once never mix their text. While only one session has been
forwarded, messages carry no prefix; from the second session on, every message
starts with its session: `[default] …`, `[chat] …`, `[Local LLM] …`.

Two independent switches control it:

- **Master switch** — `chat_start` / `chat_stop` (`setForwarding`). When
  forwarding is off, nothing is sent, not even the final answer.
- **Verbosity** — `chat_listen` / `chat_silent` (`setListening`). *Listening*
  (default) forwards every coalesced update; *silent* suppresses the intermediate
  tool-call / streamed-text updates and sends only the final answer + footer when
  the turn ends.

`chat_status` reports the current running prompt(s), each with the session it
runs in, plus both switch states.

### The channel (`TelegramNotifier`)

`TelegramNotifier` (`telegram-notifier.ts`) is the window's poller and send
channel: it polls `getUpdates`, parses each message into a command (`stop`,
`status`, `info`, or a registry command) and sends outbound text with
`sendMessage` / `sendMessageWithDetails`.

## 7. One receiver per bot token — how it's enforced

The 409 constraint is enforced in-process by `PollClaimRegistry`
(`src/utils/telegramPollClaim.ts`). `TelegramChannel` holds one shared static
instance; `startListening` calls `tryClaim(token)` and only starts a poll loop
when it wins the claim — a second channel resolving the same token gets `false`
and defers (send-only), releasing on `stopListening`. Across separate
windows/hosts the registry cannot help — the token is genuinely shared — so give
each quest its own bot.

## 8. Formatting

Outbound messages are sent as Telegram **MarkdownV2** with an automatic plain-text
fallback: `TelegramChannel.sendMessage` tries MarkdownV2 first and, on a format
error, retries the message stripped to plain text. `telegram-markdown.ts`
provides `escapeMarkdownV2` (escapes the MarkdownV2 reserved set), `toTelegramMarkdownV2`
(converts standard Markdown), and `stripMarkdown` (the plaintext fallback).

## Source map

| Concern | File |
| --- | --- |
| Low-level Bot API transport + poll claim | `src/handlers/chat/telegram-channel.ts` |
| Poll-claim arbiter (409 avoidance) | `src/utils/telegramPollClaim.ts` |
| Command parsing / dispatch / rendering | `src/handlers/telegram-cmd-parser.ts`, `telegram-cmd-handlers.ts`, `telegram-cmd-response.ts` |
| Standalone poller + command registry | `src/handlers/telegram-commands.ts` |
| `send_prompt` / queue command helpers | `src/utils/telegramSendPrompt.ts`, `src/utils/telegramQueueCommands.ts` |
| Notifications | `src/handlers/telegram-notifier.ts` |
| Live-conversation forwarder | `src/handlers/telegramTrailForwarder.ts` |
| Per-quest config read/write | `src/handlers/telegram-config.ts`, `src/managers/extensionConfigStore.ts` |
| MarkdownV2 formatting | `src/handlers/telegram-markdown.ts` |

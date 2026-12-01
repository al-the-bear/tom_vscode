# Anthropic Handler — Quick Start

The Anthropic handler drives the ANTHROPIC/LLM subpanel of the bottom panel: Claude models on the direct API or the Agent SDK, VS Code LM models, and Local LLM configurations (Ollama or OpenAI-compatible), each chosen through a profile. Full design is in `_ai/quests/vscode_extension/anthropic_sdk_integration.md`.

## 1. Set the API key

The key is read from an environment variable at runtime — never written to the config file.

```bash
export ANTHROPIC_API_KEY="sk-ant-..."
```

The variable name is configurable via `anthropic.apiKeyEnvVar` in `tom_vscode_extension.json` (default `ANTHROPIC_API_KEY`). The direct client reads the name — from the config file as it is now, the read the key check makes — and its value on every call, and is made again when either changed (`src/utils/anthropicClientCache.ts`), so a hand edit of the setting, or a key that is set or removed, takes effect at the next send without a reload; with no key the send fails at once, as the queue's missing-key warning said, and the queue does not send such a stage at all (`stageKeyRefusal` in `dispatchStage`). The 🔑 dot in the ANTHROPIC/LLM panel toolbar is green when the variable is populated, red otherwise.

The variable is read from the extension host's environment, which VS Code takes from the environment it was **launched** with. "Developer: Reload Window" restarts the extension host from the same main process and does not refresh it: after setting the variable (on macOS e.g. `launchctl setenv`, or in the shell VS Code is started from), quit VS Code and start it again. Until then:

- the profile pickers (the ANTHROPIC/LLM panel's and the queue's) label every profile on a `direct` configuration `(no API key)`;
- the queue tools answer a `warning` when an item is queued on such a profile, and the queue editor shows a **No API key** chip on it;
- a send that fails for it ("Anthropic client not available") is not retried: the queue item goes to `error` at once, saying what to do, and the user is told once (`multi_transport_prompt_queue_revised.md` §4.17a).

Profiles on the `agentSdk` transport need no key (they use the Claude Code login).

## 2. Create a configuration

A configuration bundles a model id, token limits, history mode, tool set, and approval mode. Open the Configuration editor's section **Anthropic/LLM — Configurations**, or edit `tom_vscode_extension.json` directly:

```json
"anthropic": {
  "configurations": [
    {
      "id": "default",
      "name": "Sonnet — balanced",
      "model": "claude-sonnet-4-6",
      "maxTokens": 8192,
      "temperature": 0.5,
      "memoryToolsEnabled": false,
      "historyMode": "last",
      "maxRounds": 20,
      "promptCachingEnabled": false,
      "isDefault": true
    }
  ]
}
```

The model dropdown in the panel is populated live from `anthropic.models.list()` — there is no hardcoded fallback list. If the API is unreachable, the dropdown is empty and Send is disabled.

## 2b. Choosing a transport

Every configuration runs over one of two backends, picked per-configuration via the `transport` field (`anthropic_sdk_integration.md` §18):

The direct transport sends every Messages API request **streamed**
(`client.messages.stream(...).finalMessage()`, `src/services/anthropicMessageCall.ts`)
and waits for the final message, so a configuration may ask for the current
models' full 64k-128k `maxTokens`: the SDK refuses a non-streaming request whose
`max_tokens` could run longer than ten minutes ("Streaming is required for
operations that may take longer than 10 minutes"). Cancelling a send aborts the
stream in flight.

| Field | `transport: "direct"` (default) | `transport: "agentSdk"` |
| --- | --- | --- |
| Auth source | `ANTHROPIC_API_KEY` env var | Inherited from the host Claude Code install |
| Billing | Anthropic API account | Claude Code subscription / Bedrock / Vertex |
| Prompt caching | `promptCachingEnabled`: system prompt, tools and newest turn; usage (cache reads/writes) in the live trail | SDK-managed (field ignored) |
| Thinking and effort | The profile's `thinking` (`adaptive` / `off`) and `effort` (`low` … `max`), sent as the model takes them: `thinking: {type: 'adaptive'}` (or `{type: 'disabled'}`) and `output_config.effort`; `{type: 'enabled', budget_tokens: legacyThinkingBudgetTokens}` (default 8192) only on models without adaptive thinking (Haiku 4.5 and older). Off is not possible on Opus 5.5 / Fable, nor on Opus 5 at xhigh / max. A setting the model does not take is left out and named in the payload dump | The SDK's `thinking` and `effort` options, decided the same way (`{type: 'enabled', budgetTokens}` on a budget model; `src/handlers/__tests__/agent-sdk-thinking.test.ts`) |
| Context compaction | Our `history-compaction.ts` | SDK-managed (`historyMode`, `maxHistoryTokens` ignored) |
| Tool-use loop | Hand-rolled in `anthropic-handler.ts` | SDK-managed |
| Memory tools | Same (`tomAi_readMemory`, `tomAi_listMemory`, `tomAi_saveMemory`, `tomAi_updateMemory`, `tomAi_forgetMemory`) | Same — still exposed over MCP |
| Memory → system prompt injection | Yes (§5.2) | No — agent pulls via tools on demand |

To switch, edit the JSON config:

```json
{
  "transport": "agentSdk",
  "agentSdk": {
    "permissionMode": "default",
    "settingSources": [],
    "maxTurns": 40
  }
}
```

When the model starts a command in the background (`run_in_background`) and ends its turn while it runs, for example "WAITING for the suites", the prompt stays open until the command finishes, and the model then continues with its result. A background task counts as running while the CLI lists it, whether it prints anything or not. The wait is bounded by the profile's `backgroundWaitLimitMinutes` (a queue item's own limit wins; default 360, 6 hours; `0` = no wait); at the limit the turn ends, the live trail says so in a `⏳ notice`, and the answer ends with a hint naming what was still running. A queue run also refuses Bash commands that detach from their call (`cmd &`, `nohup`, …) and offers no `tomAi_runCommandStream` or `Monitor` (llm_configuration.md § 6, *Background work of a queue turn*).

**The profile's system prompt and setting sources on the `agentSdk` path:** `systemPromptMode` — `replace` (the default) sends the profile's prompt instead of Claude Code's own, `append` keeps Claude Code's default prompt and appends the profile's (the SDK's `claude_code` preset); `settingSources` on the profile win over the configuration's `agentSdk.settingSources` (`src/utils/agentSdkSystemPrompt.ts`). A send that loads the project's settings (SDK-managed continuity) adds the workspace instructions (`src/utils/agentInstructions.ts`): with a `CLAUDE.md` in the workspace folder the `project` setting source, so Claude Code loads it and the files it imports (the shared `workspace_agents.md`, `AGENTS.md`); without one but with an `AGENTS.md`, that file's text in the system prompt under *Workspace instructions (from AGENTS.md)*; with neither, nothing. `.github/copilot-instructions.md` is not read. The working folder stays the workspace folder.

Ignored fields on the `agentSdk` path: `apiKeyEnvVar`, `promptCachingEnabled`, `historyMode`, `maxHistoryTokens`. The approval gate still runs — write tools prompt identically on both paths via the SDK's `canUseTool` hook. **The profile's Tool Approval decides, not the configuration's `permissionMode`** (`src/utils/agentSdkPermissionMode.ts`): `never` runs in `bypassPermissions`; `acceptEdits` runs in the SDK's `acceptEdits` (a configured `plan` stays `plan`); `always` never bypasses — a configuration set to `bypassPermissions` runs in `default` for such a profile (the transport logs it in the Tom Tool Log, the profile editor's Tool Approval help names the configuration), because the SDK does not call `canUseTool` under `bypassPermissions`. `acceptEdits` and `plan` are kept — except with Claude Code's built-ins on (`useBuiltInTools`), where `acceptEdits` and `auto` run as `default` too, since both let the built-ins write without calling `canUseTool`. The built-ins go through the same gate (CC-2): their writers (`Bash`, `Write`, `Edit`, `MultiEdit`, `NotebookEdit`, `KillShell`) ask, the approval bar showing the command or the file; their readers (`Read`, `Grep`, `Glob`, `WebFetch`, `WebSearch`, …) do not; a built-in neither list knows asks. Under **Accept edits** the file edits — `tomAi_editFile`, `tomAi_multiEditFile`, `tomAi_createFile`, `tomAi_moveFile`, `tomAi_applyEdit`, `tomAi_notebookEdit`, `tomAi_rename` and the built-ins `Edit`, `Write`, `MultiEdit`, `NotebookEdit` — go through without asking, while commands (`Bash`, `tomAi_runCommand`), git, deleting and every other writer still ask; the rule (`toolNeedsApproval`, `FILE_EDIT_TOOLS`) is the same for every transport (CC-9). Queued prompts never ask: the queue sends with approval off.

The panel shows a 🤖 dot next to the 🔑 dot whenever any configuration has `transport: "agentSdk"`:

- **Green** — the Anthropic provider's Agent SDK and its Claude CLI for this platform are installed (Provider SDKs page; `agentSdkAvailable()` and `locateAgentSdkCli()` at panel load).
- **Red** — not installed: install the Anthropic provider on the Provider SDKs page (`@T: Provider SDKs`). The SDK signs in with the Claude Code login (`claude login` or `claude setup-token`).
- **Hidden** — no configuration uses the Agent SDK transport.

A quick summary of every configuration (name, model, transport, permission mode, cache, history) is available on the **Configuration editor → Anthropic/LLM — Configurations** section.

> **Not the same as the Dart-side Agent SDK mirror.** Both backends above are the *in-extension* ANTHROPIC/LLM panel path: profile-gated, trailed, and approval-gated. The `tom_vscode_scripting_api` package also ships a **low-level 1:1 Dart mirror** of `@anthropic-ai/claude-agent-sdk` (`AgentSdkClient.query({prompt, options})`) reachable over the CLI bridge. That mirror is a *separate* surface — **no profiles, allow-lists, trail, or approval gate**; the script owns the SDK `Options` and the bridge relays raw `SDKMessage`s verbatim. It is **not** the `transport: "agentSdk"` configuration documented here. See [agent_sdk_scripting_mirror.md](agent_sdk_scripting_mirror.md) and `_agent_guidelines/bridge_scripting_guide.md`.

## 3. Create a profile

A profile is a system prompt bound to a configuration. Open the Prompt Template Editor (`@T: Open Prompt Template Editor`) and switch to the **Anthropic — Profiles** category. Each profile has:

- `systemPrompt` — the system prompt string (or `null` to inherit from the configuration)
- `configurationId` — default configuration id this profile uses
- `isDefault` — whether to preselect on panel load
- `coreTools` (**Core Tools (added)**) — tools sent in full besides the core set
- `toolSearch` (**Tool Search (direct)**, default on) — on the direct transport, defer the tools outside the core set and let the model find them with the server-side tool search

The profile dropdown in the ANTHROPIC/LLM panel is populated from this list.

Which tools a request carries — the core set, the `<!-- tools: … -->` line a prompt names more with, and what each transport does with them — is in [llm_tools.md §5.0](llm_tools.md#50-tools-a-request-carries). `sendMessage` decides it once (`withToolPlan`, `src/utils/toolSelection.ts`) before the transports split.

## 4. Enable memory tools

The quest memory (`_ai/quests/<quest>/memory/`: the curated files such as `facts.md`, and one candidates file per host, `candidates.<host>.md` with the host slug, which the automatic memory extraction writes; the chat panel's **Promote memory** button, shown with `tomAi.memory.promoteMemoryButton`, queues a prompt that promotes the chosen candidates) is exposed via five tools (`tomAi_readMemory`, `tomAi_listMemory`, `tomAi_saveMemory`, `tomAi_updateMemory`, `tomAi_forgetMemory`). To let the model write to memory, enable them either per-configuration:

```json
"memoryToolsEnabled": true
```

…or globally via the cross-config defaults:

```json
"anthropic": {
  "memory": {
    "memoryToolsEnabled": true,
    "memoryExtractionTemplateId": "default-memory",
    "autoExtractMode": "trim_and_summary",
    "maxInjectedTokens": 3000
  }
}
```

Memory writes are subject to the approval gate (§8.1) unless the active profile's `toolApprovalMode` is set to `never` (`acceptEdits` still asks: a memory write is not a file edit) (or the user elevates the call at the approval bar via "Allow All (session)").

## 5. Template categories

The Anthropic flow uses the following template categories, all editable via the **Global Template Editor**:

| Category | Purpose | Where it runs |
| --- | --- | --- |
| `anthropicProfiles` | System-prompt profiles | Sent as `system` on every request (both transports) |
| `anthropicUserMessage` | User-input wrapping (e.g. add file context, role banner) | Wraps each user turn before sending (both transports) |
| `compaction` | History-summary template | The build of the quest's history (`src/services/questHistory.ts`): every `runEveryNRounds` rounds and with **Rebuild history and memory**, over the new turns of every host's trail and the newly archived todos; the result, `_ai/quests/<quest>/history/compacted_history.md`, is what every session's prompt gets (SDK-managed sessions keep their own conversation) |
| `memoryExtraction` | Extract durable facts from the new turns | In the same build, one call per session of the new turns; the facts become this host's candidates |
| `transportRetry` | The continuation prompt after an interrupted send (`maxAttempts`, default 3) | `agentSdk` when a turn is interrupted; `direct` after a dropped connection |
| `interactiveQuestions` | Fallback text returned to the agent for an `AskUserQuestion` call | `agentSdk` transport when interactive questions are off / dismissed (see §6) |

The compaction and memory extraction templates support `${userMessage}` (raw user input) plus all the universal placeholders documented in `file_and_prompt_placeholders.md`.

## 6. Interactive questions (Agent SDK only)

The Claude Agent SDK ships a built-in `AskUserQuestion` tool. On the `agentSdk` transport with `useBuiltInTools: true`, the agent can call it to ask the user multiple-choice questions. In a headless extension host there is no TTY, so the SDK would auto-allow the call, run it with no way to collect an answer, and surface the unanswered questions as the turn's final text — stalling the run.

The extension intercepts `AskUserQuestion` in the `canUseTool` callback (`agent-sdk-transport.ts`, pure logic in `services/agent-sdk-questions.ts`):

- When the active profile sets **`allowInteractiveQuestions: true`**, each question is shown as a native VS Code QuickPick (multi-select honoured). A free-text **"Other…"** entry falls through to an input box; it stays visible under any filter (`alwaysShow`), and typing an answer that matches no option and pressing Enter submits it directly. The collected answers are returned to the agent as the tool result via `{ behavior: 'deny', message }`, so the agent continues the turn with the user's choices.
- When interactive questions are **off**, or the user **dismisses** the picker/input box, a fallback message (the `interactiveQuestionsTemplateId` template, or a built-in default) is returned instead. Its body may reference `${questions}` — a bulleted digest of the headers and options — instructing the agent to proceed autonomously.

> **Limitation:** `canUseTool` is not fired when `permissionMode === 'bypassPermissions'`, which `toolApprovalMode: 'never'` forces. With a never-approve profile the interception is skipped and the SDK's default headless behaviour applies. Use `toolApprovalMode: 'always'` for interactive questions to take effect — it runs outside `bypassPermissions` whatever the configuration sets.

Configure per-profile (`anthropicProfile`):

```json
{
  "allowInteractiveQuestions": true,
  "interactiveQuestionsTemplateId": "my-autonomous-fallback"
}
```

> **Deeper reference:** the full input shape, the exported pure-logic surface (`isAskUserQuestionTool`, `parseAskUserQuestionInput`, `collectInteractiveAnswers`, `summarizeQuestions`, …), the `UserPrompter` seam, and the Global Template Editor `interactiveQuestions` category are specified in [anthropic_sdk_integration.md §18.11](anthropic_sdk_integration.md#1811-interactive-questions-askuserquestion).

## 7. Backend-busy retry (all transports)

Transient backend pressure — HTTP **408**, **429**, **529**, every **5xx** except 501 and 505 (so a gateway's 502 / 504 too) and `overloaded_error` — and a request that got no answer at all (the Anthropic SDK's `APIConnectionError` "Connection error." / `APIConnectionTimeoutError` "Request timed out.", ECONNRESET / ETIMEDOUT; `isRetryableConnectionError`) are ridden out automatically, not surfaced as a failure. The retryable set is one shared classifier, `isRetryableBusyError` (`src/utils/retryableError.ts`), used by every send path so they agree on what "busy" means. It matches both error shapes: the raw Anthropic SDK's numeric `.status`, and the Claude Agent SDK's `API Error: <code> { … } · check status.claude.com` message string. **500 ("Internal server error") is included** — it is a server-side transient, not a client bug. A refused connection (ECONNREFUSED — e.g. a Local LLM server that is not running) and a cancellation are not retried.

**One retry layer on `direct`.** The direct client is built with `maxRetries: 0` (`createDirectAnthropicClient`, `src/services/directAnthropicClient.ts`): the SDK's own two retries would otherwise run first, with their own short backoff, so a 429 cost three requests before the reset headers were read and the attempts the queue and the live trail count were off by the hidden ones. The budget loop is the only one, and the classifier covers what the SDK retried (408, the connection errors). The client's one-shot calls — compaction, memory extraction, the model list — have no profile budget and go through the same loop with one minute. The classifier is shared, so on `agentSdk` an `API Error: Connection error.` counts as busy too and is retried within the time budget. The Local LLM leaf never used the Anthropic client (its fetch calls had no SDK retries); it keeps its loop, and gains the connection resets. Tests: `directSingleRetryLayer.test.ts` (RL-1..5, a real SDK client).

How long it retries depends on the transport, but all of them honour the profile's **`retryMaxTotalWaitMinutes`** (default 10; set 240 for a 4-hour window that survives a long overload):

| Transport | Mechanism | Bound | Backoff |
| --- | --- | --- | --- |
| `direct`, `localLlm`, `vscodeLm` | `withRetryBudget` (`src/utils/retryWithBudget.ts`, loop in `retryBudgetLoop.ts`) | time budget = `retryMaxTotalWaitMinutes` | exponential, capped 5 min/step; on `direct` and `localLlm`, a rate limit waits as long as the server says (below); on `vscodeLm` the request and its stream are retried as one (a response that fails mid-stream is asked again whole), and the busy check is `isRetryableVsCodeLmError` — the shared one plus VS Code LM's shapes (`Request Failed: 429`, `Server error: 503`), never a `LanguageModelError` coded `Blocked` / `NoPermissions` / `NotFound` |
| `agentSdk` | `runAgentSdkQuery` loop + `planAgentSdkRetry` (`src/services/agent-sdk-retry.ts`) | **busy** errors: same time budget; **non-busy** "resume interrupted work" errors: `anthropic.transportRetry.maxAttempts` (default 3) | a reported **rate-limit reset** when there is one (see below), otherwise exponential (`computeBackoffMs`), capped 5 min/step, bounded by remaining budget |

On the `agentSdk` path a busy error keeps retrying past the small `maxAttempts` cap until the time budget is spent — a sustained 529 needs many spaced-out retries, not three instant ones. Each backoff sleep is cancellable (Stop button / cancellation token) and pushes a status line (`Anthropic API busy (Agent SDK) — retrying in …`) to the panel via `_onStatusUpdate`, plus a `[retry]` line to the Tom Tool Log. The `transportRetry` *template* (§5) still governs the continuation prompt sent when a retry **resumes** the failed session.

### A dropped connection on the direct transport

A connection that drops — the stream cut mid-answer (the SDK's `terminated`), `fetch failed`, or a reset or timeout the retry budget did not ride out (`isDroppedConnectionError`, `src/utils/retryableError.ts`) — does not fail the turn on `direct`, nor start the prompt again: the round is sent again over the history the turn already has (the prompt and every finished tool round), with the continuation prompt of `anthropic.transportRetry` (the same template the Agent SDK resumes with; `${errorText}`, `${originalPrompt}`) added to the last user message, up to `transportRetry.maxAttempts` attempts in all (`sendWithContinuation`, `src/utils/directContinuation.ts`). The cut response's partial text is not kept. A second continuation of the same round replaces the first's prompt. The panel's status line and the live trail's `[retry]` line say *Connection dropped — continuing the turn (attempt N of M)*. A cancellation is never continued; a busy backend is the retry budget's (above). Tests: `directContinuation.test.ts` (DC-1..6, a real SDK client over a stream cut mid-answer).

### Server tool uses on the direct transport

The API runs some tools itself — tool search (**Tool Search (direct)**), web search and fetch, code execution — as a `server_tool_use` block followed by its result block (`tool_search_tool_result`, `web_search_tool_result`, …). A response may hold a `server_tool_use` without its result; the direct loop handles each case (`src/utils/serverToolUses.ts`):

- **Next to a client `tool_use`** (`stop_reason: tool_use`): the API runs the server tool when the round goes on and puts its result at the start of the next response — but only when the user message after it holds the tool results alone. A text block there makes the API refuse the request (`messages.N: … tool use with id … was found without a corresponding …_tool_result block`), so such a round leaves out the parallel-calls reminder.
- **A paused turn** (`stop_reason: pause_turn`, long server tool work): the request is sent again with the response's content as the last message and no user message; the next response goes on in that assistant message. Each such request is a round of `maxRounds`.
- **Before a user text** (a Stop hook's or a background command's continuation): every server tool use without a result gets an error result right after it (`error_code: unavailable`); thinking blocks are left as they are — the API accepts the repair next to a signed thinking block.
- **A refused round**: when the API refuses a round for a server tool use without its result, the conversation is repaired the same way (a result anywhere later in the conversation counts) and the round is sent once more; a second refusal fails the turn as before. The panel's status line and the live trail's `[retry]` line say so.

The live trail shows each server tool call as a tool call (`<name> (server)`, its input with the query) and its outcome: the tools found, the pages, or the error; a call whose result is still to come is marked *pending*. Tests: `serverToolUses.test.ts` (ST-1..9, a real SDK client for the paused turn and the refused round).

### Rate limits on the direct transport

A 429 on a `direct` profile is not retried on the exponential schedule: the API says when the window resets, and retrying earlier only burns a request. `providerRetryDelayMs` (`src/utils/rateLimitHeaders.ts`) reads, in order, `retry-after-ms`, `retry-after` (seconds or an HTTP date) and, on a 429 without either, the `anthropic-ratelimit-{requests,tokens,input-tokens,output-tokens}-reset` instants — the latest reset among the buckets whose `-remaining` is 0, else the earliest future one. A 529 or 5xx honours `retry-after` when it carries one.

**`localLlm` too.** vLLM and OpenAI-compatible gateways send `retry-after` (or `retry-after-ms`) on a 429 / 503; Ollama may behind a proxy. The leaf rejects an HTTP error with the server's message, its `status` / `statusCode` and the response headers (`httpStatusError`, `src/utils/httpStatusError.ts`), and its loop reads them with the same `providerRetryDelayMs` — so such a 429 waits as long as the server asks, and the status classifies the error whatever the body says (a 503 "Model is loading" is retried). Without the header the backoff is the usual exponential one. Tests: `local-llm-retry-after.test.ts` (LA-1..5, a local HTTP server).

- **Within the budget** the send waits that long plus one second and tries again. The wait counts against `retryMaxTotalWaitMinutes` like a backoff does.
- **Beyond the budget** it does not wait: it stamps the reset instant on the error and rethrows it. The prompt queue then parks the item as `waiting` ("WAITING FOR API RATE LIMIT RESET 14:32") and sends it again once the instant has passed (checked every minute), the way it waits out a "resets <time>" clause from the Agent SDK. Auto-send stays on, so an unattended `<prefix>*` walk does not stop.
- **While a send waits** inside its loop, the queue item shows it: "SENDING — RATE LIMITED, RETRY 2 AT 14:32:05" (or "API BUSY" for a backoff), from `QueuedPrompt.sendWait`, set and cleared through `AnthropicSendOptions.onRetryWait` — on `direct`, `localLlm` and `vscodeLm` alike.

### Retries are visible in the live-trail

Every retry is also written into the quest's `live-trail.md` as a `### 🔁 retry` entry — the status line plus the triggering error in a fenced block — so you can see *that there was an error and it's being ridden out* without opening the Tom Tool Log, alongside the thinking / tool-call / assistant entries. This is emitted by `LiveTrailWriter.appendRetry` (a `{ kind: 'retry', message, cause }` event) and applies to **all transports**:

- `direct` / `localLlm` — the enriched `withRetryBudget` `onRetryStatus(status, cause)` callback fires the panel status line *and* `liveTrail.appendRetry`.
- `agentSdk` — `runAgentSdkQuery` calls `liveTrail.appendRetry` for **every** retry: busy errors (with the backoff status) and the non-busy "resume interrupted work" retries (with a `Retrying after error …` note).

The retry entry does **not** close the prompt block — the turn continues — unlike the terminal `### ✅ DONE` / `### ⚠️ ERROR` / interruption banners. The Telegram trail forwarder mirrors it as a `🔁 retry — …` line so a remote follower sees the failure too.

### Subscription rate limits schedule the retry exactly (`agentSdk`)

Under claude.ai **subscription** auth the Agent SDK pushes a `rate_limit_event` on the query stream whenever the window state changes, carrying `status` (`allowed` / `allowed_warning` / `rejected`), the window kind (`five_hour`, `seven_day`, `seven_day_opus`, `seven_day_sonnet`, `overage`), `utilization`, and `resetsAt`. `runAgentSdkAttempt` keeps the latest one; the retry loop reads it when the attempt fails.

When the last reported status was **`rejected`** we know the exact instant a retry can be accepted, so the loop schedules against it instead of guessing:

- **Wait = `resetsAt` + 2 minutes** (`RATE_LIMIT_RESET_SKEW_MS` in `agent-sdk-retry.ts`), the skew absorbing clock drift between the extension host and the API. Retrying before the reset can only earn another rejection, so this wait **outranks exponential backoff** — even when no time budget is configured.
- **A reset beyond the remaining budget gives up immediately.** `planAgentSdkRetry` returns `give-up` when `elapsed + rateLimitWait > maxTotalWaitMs`: every attempt inside the budget is certain to be rejected, so sleeping through it only delays a failure the user could already act on.
- A rejected window counts as "busy" regardless of the error text, so the reset-aware path engages even when the thrown message isn't recognisable to `isRetryableBusyError`.
- The status line and the `### 🔁 retry` trail entry name the window, its utilization and its reset time — e.g. `Anthropic five_hour limit rejected (98% used, resets 2026-08-02T17:00:00.000Z, in 42m10s) — retrying in 44m10s`.

Under **API-key** auth this message never arrives; the loop falls back to exponential backoff unchanged. The decision logic (`rateLimitResetAtMs`, `computeRateLimitWaitMs`, `describeRateLimit`, `formatRetryDuration`) lives in the pure, `vscode`-free `src/services/agent-sdk-retry.ts` and is unit-tested there. `resetsAt` is accepted in either seconds or milliseconds — the SDK types don't state a unit, so values below `1e12` are treated as seconds.

### A failure names its cause (`agentSdk`)

When the Claude Code child process exits non-zero, the SDK throws `Claude Code process exited with code 1` and nothing more. The cause has usually been said in the stream already, and `runAgentSdkAttempt` keeps it (`FailureCauseCollector`, `src/services/agent-sdk-failure.ts`):

- an **assistant message with `error`** (`authentication_failed`, `billing_error`, `rate_limit`, `overloaded`, `invalid_request`, …) and its text, e.g. `Failed to authenticate: OAuth session expired and could not be refreshed`;
- a **`result` with `is_error`**: its `errors` for the error subtypes, or its `result` text for subtype `success`;
- an **`auth_status` message with `error`**;
- the CLI's **stderr**, through the query's `stderr` option. The last 4 KB is kept, and it is used only when nothing structured arrived.

The exit error is then rethrown as an `AgentSdkFailureError` whose message **leads with the cause** and keeps the exit text after it, e.g. `Agent SDK failed: authentication_failed — Failed to authenticate: OAuth session expired and could not be refreshed (Claude Code process exited with code 1) Sign in again: …`. Its stack starts with the same line, so the `### 🔁 retry` notes, the `### ⚠️ ERROR` block, the Tom Tool Log and the queue item's error all show the cause. Stderr and the cause text are scrubbed of token-shaped strings (API keys, GitHub tokens, JWTs, bearer headers, long hex/base64 runs) before they go anywhere. A failure the stream said nothing about is rethrown unchanged.

The cause also steers the retry:

| Cause | Retry |
| --- | --- |
| `rate_limit`, `overloaded`, `server_error` | busy path, as above |
| `authentication_failed` | **one** retry after 30 s (`AUTH_RETRY_DELAY_MS`), because the CLI's token refresh can recover on its own; then give up |
| `billing_error`, `invalid_request`, `model_not_found`, `oauth_org_not_allowed`, `account_on_hold`, `verification_required`, `cloud_credential_error` | give up at once: retrying cannot succeed until the user acts |
| anything else | unchanged: the "resume interrupted work" retries |

Giving up on one of those non-retryable causes also calls the transport's `onFailureNotice`. The handler wires it to the same channels as `tomAi_notifyUser`: Telegram when configured, else a VS Code error message. That matters for a queued prompt, which otherwise simply stops. The notice names the cause and what to do, e.g. *Sign in again: run /login in Claude Code, or re-authenticate the extension's Claude profile, then resend.*

### Token / cost accounting in the live-trail (`agentSdk`)

The Agent SDK reports the turn's accounting exactly once, in its final `result` message. The transport maps it onto `LiveTrailUsage` (`toLiveTrailUsage`) and writes a `### 📊 usage` block **just before** the closing `### ✅ DONE`, so the numbers sit next to the work that incurred them:

```markdown
### 📊 usage

- tokens: in 1,234 · out 567 · cache read 8,901 · cache write 42
- cost: $0.0421 · api 12.3s

| model | in | out | cache read | cache write | cost | ctx | when |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| claude-opus-4-7 | 1,234 | 567 | 8,901 | 42 | $0.0421 | 1,000,000 | 20260804_092114 |
```

Both cost figures are **US dollars**, not cents — `costUSD` / `total_cost_usd` come from the SDK in dollars and are printed to four decimal places.

The `when` column stamps the moment the accounting was recorded, in the same `YYYYMMDD_HHMMSS` format as the enclosing `## 🚀 PROMPT …` header so the two can be read together. They are deliberately not the same instant: the header marks when the turn *started*, and a turn that runs for minutes finishes far from where it began. `formatLiveTrailUsage` takes that time as an argument rather than reading the clock, which is what keeps it pure.

The aggregate `usage` arrives in the wire format's snake_case while `modelUsage` uses camelCase; the transport normalises both onto the trail's single vocabulary.

**Per prompt in a resumed session.** The result's `usage` and `num_turns` are the prompt's own, but `total_cost_usd`, `duration_api_ms` and `modelUsage` grow over a resumed session. Measured on four consecutive prompts of one session: $467.54 → $472.41 → $475.81 → $479.56, and the opus row's output 2,287,444 → 2,304,394, the difference being exactly that prompt's 16,950. Shown as they came, every prompt reported the session's cost, and the usage ledger added it up again.

The transport therefore reports the difference to the session's previous result (`perPromptUsage`, `src/utils/agentSdkUsage.ts`). It keeps a snapshot of each session's last cumulative figures (`src/services/agentSdkUsageSnapshots.ts`), in memory and in `agent-sdk-usage.json` in the extension's global storage, machine-local like the CLI's own session totals. A model the prompt did not use drops out of the table.

Without a snapshot:
- a new session's first result is its own;
- a resumed session's first prompt after a restart keeps its per-query tokens and shows the rest on a `- session so far (the resumed session's totals; this prompt's share is not known): …` line (`sessionSoFar`), which the ledger does not count as cost.

A send that ends without a result message (a cancel) reports the model turns it saw as its rounds, not the configured maximum.

### The same block on `direct` and Local LLM

The **direct** transport sums `response.usage` over the rounds of a send (cache reads and writes included) and writes the same block: the totals, one line for the configuration's model and its cost from the price table `anthropic.modelPrices` (USD per million tokens; a model matches its exact entry, else the longest entry its id starts with; cache prices default to 0.1x read and 1.25x write of the input price). A model without an entry shows its tokens and no cost: prices are configured, never guessed (`src/utils/usageCost.ts`). A **Local LLM** send (an Anthropic profile on a Local LLM configuration) sums each round's prompt and completion tokens and writes tokens only. VS Code LM reports no usage, so its sends have no block.

Every `usage` event, from any transport, is also added to this window's usage ledger (`src/services/usageLedgerService.ts`, kept in the workspace state, per day and model, 62 days), which the Status Page shows as today's and the since-reset totals. The direct transport is the exception that comes earlier: it puts each round's usage into the ledger as the round's response arrives (`DirectSendUsage` in `src/utils/usageCost.ts`, `recordRoundUsage`; the first round counts the send), so a send that ends in an error — out of credit, a 400, a cancel — is counted for what its rounds used; its usage block, summed over the rounds, is written once, also before the error is, and carries `recordedInLedger`, so the ledger's observer does not count it again. A direct send's block also carries `toolTurns` (its assistant turns, those that called tools, those with more than one call), rendered as a `- parallel calls:` line — the measure of the parallel-calls reminder (`anthropic.parallelToolCallsReminder`, see llm_configuration.md). Rendering is `formatLiveTrailUsage` — a pure function in `live-trail.ts`, unit-tested — and a usage object with nothing to report renders nothing rather than an empty heading.

### Where a send's usage is shown

Every transport that counts tokens also returns the send's totals as `AnthropicSendResult.usage` (`LiveTrailTokenCounts`: input, output, cache read, cache write): the direct transport summed over its rounds, the Agent SDK from its `result` message, a Local LLM configuration from its rounds' stats. Two places show it while the send is watched, both as the line `usageSummaryLine` (`src/utils/usageCost.ts`) writes — `in 1,234 · out 56 · cache read 789,012 · cache write 3,456`, a missing field as 0 so a cache miss reads as `cache read 0`:

- the **@CHAT ANTHROPIC/LLM** status line after each answer, after the model, history mode, tool calls and session turns (a panel send and a routed Send to Chat / script send alike);
- each **queue item** in the queue editor, as `[Σ … (N stages)]`: the usage of every stage of the item's current run (pre-prompts, main prompt, repetitions, follow-ups) summed in `QueuedPrompt.sendUsage` (`addStageUsage`), updated after each stage and reset when the item starts again (`resetItemRunState`). On a `<prefix>*` walk this shows a cache miss while the walk runs. `LiveTrailWriter.appendUsage` also emits a `{ kind: 'usage', usage }` event; the Telegram coalescer deliberately drops it (a remote follower wants the answer, not the invoice).

## 8. Claude Code hooks (all transports)

The hooks in Claude Code's settings files — `~/.claude/settings.json` (user), the workspace's `.claude/settings.json` (project) and `.claude/settings.local.json` (local), `{"hooks": {"<Event>": [{"matcher": "…", "hooks": [{"type": "command", "command": "…", "timeout": 60}]}]}}` — run on every transport, with Claude Code's semantics (`src/services/claudeHooks.ts`, CC-12). The files are read on every use, so an edit applies at once.

| Event | Where it runs (direct, Local LLM, VS Code LM) | What a hook can do |
| --- | --- | --- |
| `SessionStart` | the first send of a session in the window (`source: startup`; after clearing the session `clear`) | its context (`additionalContext`, or plain stdout) goes after the prompt |
| `UserPromptSubmit` | each send, before anything goes out | block it (exit 2, or `decision: block`; the send answers *Prompt blocked by a UserPromptSubmit hook: …* and sends nothing); context after the prompt |
| `PreToolUse` | each tool call (`runTool`), after plan mode, before approval | deny (exit 2 with the reason on stderr, `permissionDecision: deny`, the legacy `decision: block`) — the call answers *Blocked by a PreToolUse hook: …*; allow — no approval asked; ask — approval asked even for a reader (not under Tool Approval *Never*: an unattended queue cannot answer); `updatedInput` replaces the input |
| `PostToolUse` | after each tool call | a block's reason (exit 2, `decision: block`) and `additionalContext` go back with the result |
| `Stop` | when the model ends its turn (not on isolated sends) | block with a reason: the model goes on with it, `stop_hook_active` true on the next Stop |

Every hook gets Claude Code's input JSON on stdin (`session_id` = `<quest>:<session>`, `transcript_path` = the session's live trail, `cwd`, `hook_event_name` and the event's fields) and `CLAUDE_PROJECT_DIR`; it runs in a shell in the workspace root and is killed after its `timeout` (default 60 s). Matchers are regular expressions over the whole tool name (none, `''` and `*` match all). All matching hooks run in parallel; deny wins over ask over allow. Another exit code, a crash or a timeout is a non-blocking error shown in the status line and the live trail; `systemMessage` is shown the same way; `continue: false` ends the send after the current round (stop reason `hook_stop`).

On the **Agent SDK** the SDK runs the hooks of the setting sources it loads (the profile's or configuration's `settingSources`, `project` added when the workspace has a CLAUDE.md); the hooks of the other files go to its `hooks` option as callbacks that run the same commands — every hook runs once. Tests: `claudeHooks.test.ts` (HK-1..5), `claude-hooks-transports.test.ts` (HT-1..4).

## 9. Claude Code features per transport

Which Claude Code feature reaches which transport, and who serves it: Claude Code itself on the Agent SDK, the extension on the transports with its own loop.

| Feature | Agent SDK | Direct, Local LLM | VS Code LM | Source |
| --- | --- | --- | --- | --- |
| CLAUDE.md (user, folder chain, `@` imports) | the SDK loads it (its `project` setting source) | in the system prompt as `${claudeMd}` | as direct | `src/services/claudeMd.ts` |
| Skills (`.claude/skills/`) | the SDK's Skill tool | names and descriptions in the system prompt; `tomAi_loadSkill` returns a skill | as direct | `src/services/skills.ts`, [llm_tools.md §4.11b](llm_tools.md#411b-skills) |
| Subagent definitions (`.claude/agents/`) | the SDK's `agents` option (its Task tool); also `tomAi_spawnSubagent {agent}` through our MCP server | `tomAi_spawnSubagent {agent}` | as direct | `src/services/agentDefinitions.ts` |
| Slash commands (`.claude/commands/`) | the `/` completion of @CHAT and the queue editor expands the template before the send, whatever the transport | as Agent SDK | as Agent SDK | `src/services/slashCommands.ts` |
| Hooks (settings files) | the SDK runs those of its setting sources; the rest as `hooks` callbacks | run by the handler (§8) | as direct | `src/services/claudeHooks.ts` |
| External MCP servers (`.mcp.json`, `~/.claude.json`) | the SDK reads them itself | joined to the tool loop by the extension's MCP client | VS Code's own MCP tools | `src/services/externalMcp.ts`, [llm_tools.md §4.11c](llm_tools.md#411c-tools-of-external-mcp-servers) |
| Plan mode | `plan` permission mode, `canUseTool` and our MCP tools gated | the handler's `runTool` gate | as direct | `src/tools/planning-tools.ts` |

## Related sections of the spec

- §4 Trail system (raw + summary trails for `anthropic` subsystem)
- §6 History compaction (summary / trim_and_summary / llm_extract modes)
- §8.1 Write-tool approval gate
- §10 Configuration editor — History Compaction (with the Anthropic memory keys)
- §11 Bottom panel — ANTHROPIC accordion
- §14 Configuration schema
- §18 Claude Agent SDK transport (alternative backend)

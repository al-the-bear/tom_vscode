# LLM Configuration

Reference guide for the **Local LLM**, **Anthropic**, and **History Compaction**
settings exposed by the Tom VS Code extension (`tom_vscode_extension.json` and
the Status Page sections that mirror it).

The focus of this document is **what each setting actually does in the code
paths**, including:

- The tool-trail retention policy that bounds in-turn prompt growth.
- The incremental compaction loop that keeps inter-turn history bounded.
- Which placeholders the compaction template can use to assemble the summary
  prompt — and which placeholders the model sees when it asks for older tool
  results back.

All file references below point under [tom_vscode_extension/src/](../src/).

Edits to `tom_vscode_extension.json` (and to the user-global overlay, by
default `~/.tom/vscode/tom_vscode_extension.user.yaml`) take effect at the next read,
whether they are made on the Status Page, by hand or by an agent: the
configuration compares the files' stat on every read and parses them again only
when they changed. No *Reload Chat Config* or window reload is needed.
The configuration is read in layers, lowest first: the compiled defaults, the
user-global file, the root's `.tom/tom_vscode_extension.json` (the root of the
Tom workspace, the nearest folder with `.tom/tom_root.yaml`), the workspace
folder's `.tom/tom_vscode_extension.json` (when it is another file; a symlink to
the root's is read once), then the **quest layer**: the section `config:` of the
window's quest's `_ai/quests/<quest>/config/extension_config.<quest>.yaml` (every
host), then the same section of this host's
`extension_config.<host>.<quest>.yaml`. They are merged deep: objects key by key,
arrays and scalars replace. So the user-global file fills in single keys the
shared files leave out, also inside a section they define
(`utils/configLayers.ts`), and a quest sets any key for itself, on every host or
on one. VS Code settings a reader checks itself (e.g. `tomAi.configPath`) stay
above every layer.

**The quest layer** (`utils/questConfigLayer.ts`): any key of
`tom_vscode_extension.json`, under `config:`, beside the subsystem sections of
those files (`telegram`, `cliServer`, `mcpServer`, `questKeeperHeartbeatSetup`,
`aspectGuidelines`, `workspaceFolder`, …), which are no configuration keys and
keep their own pages:

```yaml
# _ai/quests/my_quest/config/extension_config.my_quest.yaml
telegram: { defaultChatId: 7 }   # a subsystem section, not configuration
config:
  compaction:
    disabled: false              # compaction on for this quest only
  todo:
    defaultColumns: [id, title]  # an array replaces the workspace's
```

The compaction and memory-extraction models (`compaction.compactionModel`,
`memoryExtractionModel`, and the older `llmProvider` / `llmConfigId`) are the
workspace's alone: in the quest layer they are left out. A change to a quest
file takes effect at the next read, as for the other files. The quest layer is
written through `managers/extensionConfigStore.ts` (`setQuestConfigKey`,
`updateQuestConfigOverlay`): under the file's lock, re-read there, written
atomically, every other section kept; a quest file that does not parse is left
out of the merge and refuses writes. The saves below never write a quest file.
**The layers, key by key** (`utils/configLayerModel.ts`, what the layer-aware
editor and the tools use): `TomAiConfiguration.layers()` answers the layers
lowest first — defaults, user-global, root, workspace, quest, quest-host and the
VS Code settings `tomAi.<key path>` set explicitly (read-only) — and
`describeLayers()` every key path (the schema's leaves, an array or a map being
one value, and every other key a layer sets) with its value in each layer, the
layer that wins and whether a lower layer's value is overridden. A standalone
layout, and a window whose workspace folder is the root, have one file layer
(`root`). A quest layer's other sections (`telegram`, `cliServer`, …) come as
its read-only `sections`. `writeLayer(layer, edit)` changes one key in one
writable layer — user-global, root, workspace, quest or quest-host: **take over**
copies the effective value into it (an array or object as a whole, then edited
there), **set** writes a value, **remove** deletes it so the inherited value shows
again. It writes that layer's file only, safely (its lock, re-read there,
atomic; a quest layer through the quest store), and creates the workspace
folder's `.tom/tom_vscode_extension.json` on its first write; a key a quest
cannot set (the compaction models) is refused in the quest layers.
`updateSection(key, value, layer)` saves a section into a picked layer as a
merge patch against the merged view; without a layer it writes the root's file.

A save through the extension — a section, or the whole configuration of a
Status Page form — writes only what changed into the root's file, as a merge
patch applied to the file as it is on disk: nothing of the defaults, the
user-global file or the workspace layer is copied into it, and a key another
layer defines cannot be removed from there. While the root's file does not
parse, saves are refused with a message, so a half-finished hand edit is not
overwritten. Every window saves the one root file safely: through its real
path (a workspace folder's link onto it stays a link), under the lock
`tom_vscode_extension.json.lock`, re-read there so another window's save is
kept, and written atomically; a failed save is shown with the file and the
reason. `tomAi.configPath` names the one file for a layout without a root
`.tom`.

**Where the user-global overlay is:** the key `userConfigPath` of the root's
or the workspace folder's file (the workspace folder's wins), default
`${home}/.tom/vscode/tom_vscode_extension.user.yaml`. The placeholders are
those of `tomAi.configPath`: `${home}`, `~`, `${tomRoot}`, `${workspaceFolder}`.
It is read from those two files before the overlay is loaded, so setting it in
the overlay itself has no effect.

**The schemas in the top `.tom`:** the extension ships the schemas of the
files it writes and writes them, at start and when the layout changes, into
the top `.tom` (the root's, or a standalone workspace folder's own):
`json-schema/panels/`, `json-schema/roles/`, `json-schema/processes/process.schema.json`,
`json-schema/extension/tom_vscode_extension.schema.json`,
`json-schema/aspect-guidelines/aspect-guideline.schema.json` (an aspect's
`aspect.yaml`, § Aspect guidelines) with `aspect-guideline-section.schema.json`
(its `section.yaml` before `_ai` format version 10), and
`json-schema/ai/quest.schema.json` (a quest's own record `quest.yaml` and a
repo-based quest's descriptor `_ai/quest_repos/<id>.quest.yaml`, which the
QUEST MANAGEMENT view writes) with `qa-trail.schema.json` (a quest's Q&A trail
files). Each folder
carries a `.generated-by` file (extension id, version, build): a stamped folder
is kept current, never by an older build than the one that stamped it, and a
schema its stamp names that the extension no longer ships is removed; an
unstamped folder whose files are the shipped ones is adopted; one that differs
is left alone and reported under the Status Page's Configuration Errors. A
stamped copy in a workspace folder's `.tom` below a root (a standalone folder
moved into one) is reported there too, with **Remove stale schema copies…**,
which asks before it deletes. The `# yaml-language-server: $schema=` lines and
`$schema` keys the extension writes point at the top `.tom`, computed from the
file's real folder, so a file reached through the workspace folder's `_ai` link
points the same way.

---

## 1. Two distinct accumulators — history and tool trail

A long agent session has two sources of context growth that need separate
treatment:

1. **History.** Each turn appends one user/assistant pair to
   `rawTurns`. Across many
   turns this can drift into hundreds of KB.
2. **Tool trail.** Each *tool round* inside a single turn appends one
   `assistant{tool_calls}` message and one `tool_result` (or `tool`) message
   per tool call. A few `tomAi_findTextInFiles` / `tomAi_readFile` calls can
   add 60–100 kB *per round*. Multi-round agents accumulate this within a
   single user prompt — `historyMode` does nothing about it.

Both accumulators are now governed by configuration. Below is the layout.

```text
┌──────────────────────────────────────────────────────────────────┐
│ Outgoing request                                                 │
│                                                                  │
│   system  : profile.systemPrompt + instructions                  │
│                                                                  │
│   history :  ┌──────────────────────────────────────┐            │
│              │ compactedSummary (running, optional) │            │
│              │ rawTurns[-rawTurnsKept * 2]          │            │
│              └──────────────────────────────────────┘            │
│                                                                  │
│   user    : current prompt                                       │
│                                                                  │
│   tool    : [round N-1] assistant{tool_calls}                    │
│             [round N-1] tool_result content                      │
│              ↑ inside `toolTrailKeepRounds` → truncated to       │
│                `toolTrailMaxResultChars` with a key reference    │
│             [older]    tool_result content = stub by key         │
│              ↑ outside the window → one-line pointer, full       │
│                body kept on disk under                           │
│                _ai/trail/<sub>/<quest>/tool_results/<key>.json   │
│                                                                  │
└──────────────────────────────────────────────────────────────────┘
```

---

## 2. Tool-trail retention policy (the fix for the 128k overflow)

Settings (`compaction.*` with per-configuration overrides on every
`localLlm.configurations[i]` and `anthropic.configurations[i]`):

| Setting | Default | Effect |
| --- | --- | --- |
| `toolTrailMaxResultChars` | `30000` | A tool_result block is cut to this many chars once, when it arrives (a cut result is never cut again); a `[Truncated inline view: N/total chars. Full result available via tomAi_readPastToolResult({"key":"tX"})...]` marker is prefixed so the model knows where to look. A `tomAi_readPastToolResult` answer is never cut: it pages the result itself. |
| `toolTrailKeepRounds` | `2` | The tool rounds kept whole: without prompt caching, the newest N rounds at any time; with caching, the newest N rounds after a collapse. Older rounds have their `tool_result` content replaced with a one-line stub naming the replay key. The `tool_use` / `tool_result` pairing is preserved so the Anthropic API stays happy. **Once an assistant turn of the loop carries a thinking block, no earlier round is rewritten:** that holds whether or not the profile asks for thinking (`thinking`), because a model may think unasked — Opus 5.5 does. The `thinking` / `redacted_thinking` blocks are signed over the conversation as it was, and the API refuses a request whose earlier messages changed ("Invalid `signature` in `thinking` block"). Each round's results are then cut to `toolTrailMaxResultChars` once, as they are added, and nothing is stubbed client-side (`src/services/toolTrailRetention.ts`); on the direct transport the API clears old results instead (see *Server-side clearing* below). The history kept between prompts is text only and unaffected. |
| `toolTrailCollapseRounds` | `30` | **Direct API with prompt caching.** The conversation is cached up to the newest turn (a read costs 0.1× the input price, a write 1.25×), and stubbing an old round rewrites a message inside that prefix — the next request reads the cache only up to it and writes everything after it again. So earlier rounds stay exactly as sent until more than this many rounds are kept whole; then every round but the newest `toolTrailKeepRounds` becomes a stub at once. The prefix changes once per batch (keep 2, collapse 30: at rounds 31, 60, 89, …) instead of every round. Without caching, every round past `toolTrailKeepRounds` is stubbed. |
| `toolTrailCollapseChars` | `300000` | With caching, collapse also once the results of the rounds kept whole exceed this many characters, so a few huge results do not wait for `toolTrailCollapseRounds`. |

### Server-side clearing (direct transport, thinking models)

A conversation whose model thinks — Opus 5.5, Fable 5.2, any model that has
returned a thinking block — may not have its earlier rounds rewritten, so the
client-side collapse above stops. On the direct transport the request then asks
the API to clear old tool results itself: context editing, the edit
`clear_tool_uses_20250919` under the beta `context-management-2025-06-27`
(`src/utils/serverToolClearing.ts`, sent through `client.beta.messages`). What
is sent stays append-only; the server clears before the model reads, which
does not count as a history edit, so the signed thinking blocks stay valid. The
same four settings drive it:

| Request field | From |
| --- | --- |
| `trigger` (`input_tokens`) | the send's first prompt (system, tools, first message; from the first response's usage) plus `toolTrailCollapseChars` ÷ 4 — clearing starts once the tool results pass `toolTrailCollapseChars` |
| `keep` (`tool_uses`) | the tool uses of the newest `toolTrailKeepRounds` rounds, counted on each request |
| `clear_at_least` (`input_tokens`) | (`toolTrailCollapseChars` − `toolTrailKeepRounds` × `toolTrailMaxResultChars`) ÷ 4: the batch the collapse would clear, so the cached prefix changes once per batch |
| `exclude_tools` | `tomAi_readPastToolResult` (the recovery path) |

`toolTrailCollapseRounds` has no counterpart: the API triggers on size. The
first request of a send carries no clearing (no results yet). A conversation
without thinking blocks keeps the client-side collapse and sends none. When the
API cleared something, the live trail shows a notice with the tool uses and
tokens cleared; the usage block's cache reads show its effect. Characters
become tokens at 4 per token.

### Where the bodies live

Every tool result that runs through either handler is **persisted to disk**:
an Anthropic session's in its own storage, the Local LLM's in its trail folder.
Layout:

```text
_ai/quests/<quest>/history/<host>/sessions/<session>/trail/tool_results/t14.json
_ai/trail/localllm/<quest>/tool_results/t14.json
```

An Anthropic session's keys continue past the results it has stored, so a key
never names two results.

The file is a JSON object matching `ToolTrailEntry`
([services/tool-trail.ts:22](../src/services/tool-trail.ts#L22)):
`{ key, timestamp, round, toolName, inputSummary, result, durationMs, error? }`.

### How the model recovers a stubbed result

`tomAi_readPastToolResult` reads from the in-memory ring buffer first and falls
back to disk (`src/tools/past-tool-access-tools.ts`); the ring holds at most
100,000 characters of a result, the disk copy the whole result, which a read of
a clipped entry takes. Pass the `key` shown in the stub:

```text
[Past tool call t14 — tomAi_readFile(path=src/foo.ts) — 61823 chars.
 Use tomAi_readPastToolResult({"key":"t14"}) to retrieve the full result.]
```

The model calls `tomAi_readPastToolResult({"key":"t14"})` and gets the body
back in pages: `offset` (default 0) and `length` (default 30,000 characters, at
most 200,000) pick the page, and the answer says `resultSize` (the whole
length), `nextOffset` (null on the last page) and `complete`. The inline cut
leaves this tool's answers whole, so a result of any size is read in full in a
few calls. This is what makes aggressive truncation safe — the body is never
actually destroyed.

### Implementation

- [`applyToolTrailRetentionPolicy`](../src/handlers/anthropic-handler.ts) runs after each round's results are added, in the three tool loops of the handler: the direct API's (over its `messages`), and the VS Code LM and Local LLM loops', which keep each round's results in the same shape ([`vsCodeLmToolRounds.ts`](../src/utils/vsCodeLmToolRounds.ts)) and write the trimmed text back into what they send — VS Code LM's tool-result parts, Local LLM's `tool` messages. Neither has a prompt cache or signed thinking blocks, so every round past `toolTrailKeepRounds` is stubbed (tests VL-4 in `vscode-lm-robustness.test.ts`, LT-1 in `localLlmToolTrimming.test.ts`).

All use [`ToolTrail.truncateInline`](../src/services/tool-trail.ts) and
[`ToolTrail.renderStub`](../src/services/tool-trail.ts) so the markers/stubs
are byte-identical.

> **Note on the Agent SDK transport.** When an Anthropic configuration uses
> `transport: 'agentSdk'`, the SDK owns the tool loop and we do not see the
> intermediate `messages[]`. The retention policy only applies to the direct
> SDK transport. Use the Agent SDK's own context-management knobs there.

---

## 3. History compaction — `trim_and_summary` mode (the running summary)

The Local LLM and Anthropic direct paths now share the same model: a running
**`compactedSummary`** (one string) plus a small **`rawTurns`** array of the
most recent verbatim user/assistant pairs. Every turn:

1. The new user prompt and the model's reply are appended to `rawTurns`.
2. If `rawTurns.length > rawTurnsKept * 2`, the overflow (oldest) is folded
   into `compactedSummary` via the configured compaction template — *every
   turn the threshold is crossed*, not just once when the budget snaps.
3. On the next call, the prompt is assembled as `[compactedSummary-as-synth-pair] + rawTurns + currentUser`.

### Settings (with per-configuration overrides)

| Setting | Default | What it does |
| --- | --- | --- |
| `rawTurnsKept` | `4` | Number of user/assistant turn *pairs* kept verbatim. Total raw messages = `rawTurnsKept * 2`. |
| `maxHistoryTokens` | `8000` | Token target for the compactor's output (`${maxHistoryTokens}` placeholder). Also used as the safety token cap in batch summary mode, and as the cap on the raw history every request carries: the newest whole rounds that fit (four characters a token) go out, older ones are left out (`src/services/historyPayloadBound.ts`). |
| `historyMaxChars` | `24000` | Hard cap on the `${existingSummary}` / `${compactedSummary}` injected into the compactor's *own* prompt. Tail-bounded (newest portion kept). |
| `memoryMaxChars` | `8000` | Hard cap on `${existingMemory}` injected into the memory-extraction prompt. Head-bounded: the curated target file comes first, then this host's candidates for it, newest first, so the oldest candidates fall off. |
| `compactionTemplateId` | active id from `compaction.templates[]` | Which template renders the prompt sent to the compactor LLM. |
| `compactionMaxRounds` | `1` | Tool-call rounds allowed during one compaction pass (Local LLM only — Anthropic compaction is single-shot). |
| `fullTrailMaxTurns` | `200` | Safety cap on `historyMode: full`. |

**The history a request carries is bounded.** Between two compactions a request
carries the rounds the compactor has not folded yet plus the rolling tail. With
compaction switched off (`compaction.disabled`, or a configuration's
`compactionOverride: "off"`) nothing folds the accumulator, so the request then
carries the rolling tail only (`rawTurnsKept` rounds); and in every case only
the newest rounds that fit `maxHistoryTokens`. A stored round holds the user's
prompt, not the wrapped message: a `userPromptWrapper` that injects
`${rawTurns}` (needed by the Agent SDK T&S profiles, whose transport takes no
message history) would otherwise copy every earlier round into the next one.
Direct profiles do not need `${rawTurns}` or `${compactedSummary}` in their
wrapper: the direct transport sends both as messages.

Per-configuration overrides live directly on the configuration entry:

```jsonc
{
  "id": "macpro2023-gemma4-26b-omlx",
  "model": "Gemma4:26B",
  "historyMode": "trim_and_summary",
  "rawTurnsKept": 6,
  "maxHistoryTokens": 12000,
  "historyMaxChars": 40000,
  "toolTrailMaxResultChars": 800,
  "toolTrailKeepRounds": 2
}
```

If a configuration omits a field, the compaction-level value (or the schema
default) applies. Resolution helpers:

- [`resolveEffectiveCaps`](../src/handlers/anthropic-handler.ts)

---

## 4. Placeholders — what to put in your compaction template

The compactor template is plain markdown with `${...}` placeholders resolved by
[`expandTemplate`](../src/services/history-compaction.ts) (which delegates to
the project's `resolveVariables`). The placeholders that the
**`runIncrementalCompaction`** path supplies — i.e. the variables you can use
in `compaction.templates[*].template` for `trim_and_summary` mode — are:

| Placeholder | Type | Meaning |
| --- | --- | --- |
| `${existingSummary}` | string | The previous turn's `compactedSummary`, tail-bounded to `historyMaxChars`. Empty (or a sentinel like `(empty — this is the first turn of the session)`) on the very first compaction. |
| `${lastTurn}` | string | The user/assistant overflow being folded in this pass, formatted as `[user] …\n\n[assistant] …`. For batch (`summary`) mode this carries the whole history. |
| `${lastTurnCharCount}` | string (int) | Character count of `${lastTurn}` — handy in the template instructions ("integrate the following N chars of new history…"). |
| `${maxHistoryTokens}` | string (int) | Numeric token budget; aim the output around this size. |
| `${maxHistorySize}` | string (int) | Convenience char target = `maxHistoryTokens * 4`. |
| `${historyMaxChars}` | string (int) | Hard char ceiling on what was injected into this prompt — also a sensible *output* cap to aim for. |

The memory-extraction template (`memoryExtractionTemplates[*].template`) sees a
different vocabulary, used by **`runIncrementalMemoryExtraction`**:

| Placeholder | Type | Meaning |
| --- | --- | --- |
| `${lastTurn}` | string | The exchange that just happened. |
| `${compactedSummary}` | string | The just-updated running summary, tail-bounded to `historyMaxChars`. |
| `${existingMemory}` | string | What is known already: the content of the template's target file (a curated file of `_ai/quests/<quest>/memory/`), then this host's candidates meant for that file, newest first; head-bounded to `memoryMaxChars`. |
| `${memoryFilePath}` | string | Absolute path of the template's target file (`facts.md` etc). |
| `${memoryScope}` | string | Always `'quest'`. |
| `${historyMaxChars}` | string (int) | Same value passed to the compactor. |
| `${memoryMaxChars}` | string (int) | Hard cap on existing memory injection. |

### Example: the seeded `default-compaction` template

```text
You maintain a single running summary of a developer chat session. Every
turn, you receive:
- the current summary (the state of the session as of the *previous* turn)
- the latest user/assistant exchange

Your job is to produce an **updated** summary that integrates the new
exchange.

Target size: approximately ${maxHistorySize} characters (~${maxHistoryTokens}
tokens). The summary should be **detailed**: preserve decisions, file paths,
function names, commits, gating items, errors, and user preferences.
Summaries shorter than half the budget are too terse.

**Write the new summary in full** — do not produce a diff or describe what
changed; just emit the integrated summary as it should appear next turn. No
preamble, no closing remark. Keep bulleted lists where the underlying
content was already bulleted.

---

Current summary (empty on the first turn):

${existingSummary}

---

Latest exchange to integrate (${lastTurnCharCount} chars):

${lastTurn}
```

That template runs on **every turn** whose overflow exceeds `rawTurnsKept * 2`
messages. It is also used in batch mode for `historyMode: summary` (in which
case `${existingSummary}` is a sentinel and `${lastTurn}` carries the entire
history).

### How history reaches the *model* (not the compactor)

The compactor produces `compactedSummary`. That string is then injected into
the next *user-facing* prompt as a synthetic user/assistant pair:

```ts
// rolling history sent to the model
[
  ...rawTurns,            // up to rawTurnsKept * 2 messages, verbatim
  { role: 'user',
    content: '## Additional context (compacted from earlier turns)\n\n${compactedSummary}' },
  { role: 'assistant',
    content: 'Understood — continuing with this context in mind.' },
  { role: 'user', content: currentUserPrompt },
]
```

There is **no `${history}` placeholder** in profile system prompts on the
direct-LLM path. The summary is positioned as conversation context, not as a
template variable, so prompt caching can include the rolling prefix when
enabled.

For profiles that use the Anthropic `userPromptWrapper` (Agent SDK or
direct-SDK alike), the placeholders `${compactedSummary}`, `${rawTurns}`, and
`${rawTurnCount}` ARE available — see the existing seed templates in
`.tom/tom_vscode_extension.json` for examples.

---

## 5. Local LLM configuration (`localLlm` section)

The section holds one key: `configurations` (§5.1), the Local LLM
endpoints the Anthropic profiles and compaction run on. No other key of the
section is read — the endpoint, model, sampling and trail settings, `models`,
`profiles`, `expansionProfile`; `npm run migrate:ai-formats` deletes them
(format version 7). The key `tools` goes in format version 8, which also takes
the tool names `tomAi_askCopilot` and `tomAi_askBigBrother`, which name no
tool, out of every tool list. A configuration's own keys of the same names
are its settings and stay.

### 5.1 `configurations[]` — full configuration entries

| Field | Used by | Meaning |
| --- | --- | --- |
| `id`, `name` | UI / refs | Identifier + label. |
| `ollamaUrl` | Request builder | Endpoint base URL (also used for OpenAI-compatible servers — the field name is historical). A server root gets the API style's endpoint; a URL with a path is the API root and keeps it (§5.4). |
| `apiStyle` | Request builder | Backend protocol; defaults to `'ollama'`. `'ollama'` → `POST /api/chat`. `'openai'` → `POST /v1/chat/completions` — for **OpenAI-compatible** servers (vLLM, LM Studio, llama.cpp, etc.). See §5.4. |
| `apiKeyEnv` | Request builder | **Name** of an env var holding the bearer token for OpenAI-compatible auth — never the key itself. See §5.4. |
| `model`, `temperature`, `keepAlive` | Request builder | Forwarded to the backend. `keepAlive` is Ollama-only — ignored when `apiStyle: 'openai'`. |
| `stripThinkingTags` | Post-processor | Strip `<think>…</think>` from the cleaned text. |
| `toolsEnabled` | Request builder | When `false`, omit the `tools` array entirely (vLLM without tool-call parser). |
| `enabledTools` | Request builder | Tool subset when `toolsEnabled === false`. On an Anthropic profile the always-on tools join a non-empty subset (§6.1). |
| `maxRounds` | Tool loop | Tool rounds cap. Set ≥ 2 to allow any tool use. |
| `maxTokens` | Anthropic profile only | Mapped onto the synthesised AnthropicConfiguration. |
| `historyMode` | Inter-turn history | `none` / `last` / `full` / `summary` / `trim_and_summary` / `llm_extract` — see §3. |
| **`rawTurnsKept`** | Inter-turn history | Per-config override for `compaction.rawTurnsKept`. |
| **`maxHistoryTokens`** | Compactor budget | Per-config override for `compaction.maxHistoryTokens`. |
| **`historyMaxChars`** | Compactor input cap | Per-config override for `compaction.historyMaxChars`. |
| **`memoryMaxChars`** | Memory-extraction input cap | Per-config override for `compaction.memoryMaxChars`. |
| **`toolTrailMaxResultChars`** | Tool-trail | Per-config override for `compaction.toolTrailMaxResultChars`. |
| **`toolTrailKeepRounds`** | Tool-trail | Per-config override for `compaction.toolTrailKeepRounds`. |
| **`toolTrailCollapseRounds`** | Tool-trail | Per-config override for `compaction.toolTrailCollapseRounds`. |
| **`toolTrailCollapseChars`** | Tool-trail | Per-config override for `compaction.toolTrailCollapseChars`. |
| `trailMaximumTokens`, `trailSummarizationTemperature`, `removePromptTemplateFromTrail` | Trail viewer | Visual / summarisation hints for the trail UI; not used in model requests. |
| `answerFolder`, `logFolder` | Trail layout | Folder overrides for per-config trail output. |
| `isDefault` | Picker | One configuration may be flagged default. |

### 5.2 Anthropic profiles on a Local LLM configuration

A Local LLM configuration is used through an **Anthropic profile** whose
`configurationId` names it (`transport: 'localLlm'`): the Anthropic handler
runs its tool loop, approval gate, templates and trails, and each model call
goes to the configuration's endpoint through
[`LocalLlmManager.callLocalLlmOnce`](../src/handlers/localLlm-handler.ts).
The profile's `systemPrompt` does NOT receive history placeholders. History
arrives as conversation messages, not template variables (see §4).

### 5.3 Compaction on a Local LLM configuration

`compactionModel: "localLlm:<configuration id>"` runs history compaction on a
Local LLM configuration, also through `callLocalLlmOnce`, with the
configuration's `apiStyle` and `apiKeyEnv` (see §5.4).

### 5.4 Backends (`apiStyle`) and Bearer auth (`apiKeyEnv`)

The Local LLM transport speaks two protocols, selected per configuration by
`apiStyle` (default `'ollama'`):

| `apiStyle` | On a server root | Below a URL with a path | Backends |
| --- | --- | --- | --- |
| `'ollama'` (default) | `POST /api/chat` | `<path>/api/chat` | Ollama |
| `'openai'` | `POST /v1/chat/completions` | `<path>/chat/completions` | **Any OpenAI-compatible server** — vLLM, LM Studio, llama.cpp (`llama-server`), and hosted APIs with an OpenAI-compatible endpoint |

`ollamaUrl` is the base URL for **both** styles (the field name is historical).
It takes one of two forms (`src/utils/localLlmEndpoint.ts`):

- **A server root** — no path, a trailing `/` alone (e.g.
  `http://localhost:11434`, `http://macpro2023.vpn:8001`): the handler sends to
  the style's endpoint above, `/api/chat` or `/v1/chat/completions`.
- **An API root** — a URL with a path: the path is kept and the endpoint is
  appended to it, with or without a trailing `/`. `https://qianfan.baidubce.com/v2`
  → `…/v2/chat/completions`; Google's `…/v1beta/openai` → `…/v1beta/openai/chat/completions`;
  Zhipu's `…/api/paas/v4` → `…/api/paas/v4/chat/completions`; an Ollama behind a
  proxy at `https://gw/ollama` → `…/ollama/api/chat`. `http://host:8000/v1`
  still reaches `/v1/chat/completions`. A query on the URL (an `api-version`) is
  kept.

An `https://` URL goes over TLS. The request log (Tom AI Local Log) and the
last-request dump name the full endpoint.

`keepAlive` is an Ollama parameter and is **ignored** for `apiStyle: 'openai'`.
Tool-call support varies by backend — set `toolsEnabled: false` for a server
that lacks a tool-call parser (e.g. a bare vLLM deployment), which omits the
`tools` array entirely.

**Tool-call arguments.** Some models (ERNIE on Baidu Qianfan, smaller local
models) send a tool call's arguments as JSON in a Markdown code fence, with
text around it, or encoded twice. Both API styles read them through one
tolerant parser (`src/utils/toolCallArguments.ts`): an object is taken as it
is, plain JSON is parsed, a fence (with or without `json`) is removed first, a
double-encoded string is decoded once more, and the object is taken out of
surrounding text. Only arguments none of these reads reach the tool as
`{ _raw: <text> }`, and the Tom AI Local Log names the tool; a repaired read is
logged too (`arguments read as fenced JSON`).

**Bearer auth — `apiKeyEnv`.** OpenAI-compatible servers behind a gateway often
require a token. Set `apiKeyEnv` to the **name** of an environment variable
holding the token (never the secret itself, mirroring the Anthropic
`apiKeyEnvVar` and MCP `apiKeyEnv` discipline). The pure helper
[`apiKeyAuthHeader`](../src/utils/apiKeyAuthHeader.ts) resolves it:

- set + the named var holds a non-empty value ⇒ the request gets
  `Authorization: Bearer <value>`;
- unset ⇒ the call is unauthenticated (the original behaviour);
- **configured but the named var is empty/undefined ⇒ treated as unset and the
  miss is logged**, so a typo'd env name fails loud-ish instead of silently
  sending `Bearer undefined`.

`apiKeyEnv` lives on each `localLlm.configurations[i]` and is threaded through
to the synthesised Anthropic profile path (`resolveAnthropicTargets`) so a Local LLM configuration that backs
an Anthropic profile authenticates the same way. The history compactor honours
`apiStyle` too — see `services/history-compaction.ts` — so a vLLM/llama.cpp
configuration used as the compaction backend hits the OpenAI path as well.

The Status Page LLM Configurations section surfaces both fields: an **API style** dropdown
(Ollama / OpenAI) and an **API Key Env** input.

---

### 5.5 Where the Local LLM keeps its files

An Anthropic profile on a Local LLM configuration keeps its files like every
Anthropic profile: in its session (history, summary trail, live trail, tool
results, memory). The last assembled request is dumped to the `localllm` raw
trail bucket, since the wire endpoint is the local model.

## 6. Anthropic configuration (`anthropic` section)

**`anthropic.chatSendTimeoutMinutes`** (default 240; 0: no limit): how long a chat send — the ANTHROPIC/LLM panel's Send, *Send to Anthropic/LLM*, a todo's Send and Guide me, Telegram — may work without a result before it is stopped. Only working time counts: the clock stands while the send waits for the user (a question, an approval, a plan, an MD Browser ask).

**`anthropic.defaultProfileId`** (unset: the profile marked `isDefault`): the default profile, the *quest default* when it is set in the quest's configuration layer (`config:` of `extension_config.<quest>.yaml`), the workspace's when set in the workspace layer. A prompt runs with its stage's or item's profile, else its session's pinned profile, else its run's own default, else this one, else the profile marked `isDefault`; an id naming no profile is ignored. **@T: Switch profile for the quest** (and *… for all quests of the workspace*) writes it into the quest layer and resets the quest's runs to it. The Prompt Queue's model row shows and sets it (the quest default button), and its **Align the profile defaults…** button resets this quest's runs to it or gives it to the quests of every open window or every quest of the workspace, with or without resetting their runs.

**`anthropic.loginShellEnvironment`** (default true): the processes the extension starts for agents — the Agent SDK's Claude CLI, the shells of `tomAi_runCommand` and `tomAi_runCommandStream` — start with the login shell's PATH and the variables it adds laid over the window's environment, as VS Code's terminals have them (a VS Code started from the Dock has launchd's short PATH). Read once per window; when it fails, the window's environment and a warning in Tom Tool Log. false: the window's environment (user guide, *The agents' environment*).

| Field | Effect |
| --- | --- |
| `historyMode` on a configuration | Same enum as Local LLM. `'sdk-managed'` is unique to the Agent SDK transport and lets the SDK own continuity. |
| `maxHistoryTokens` | Per-config compactor token budget (overrides `compaction.maxHistoryTokens`). |
| **`historyMaxChars`** | Per-config char ceiling on the compactor input (overrides `compaction.historyMaxChars`). |
| **`memoryMaxChars`** | Per-config memory-extraction char ceiling (overrides `compaction.memoryMaxChars`). |
| **`rawTurnsKept`** | Per-config raw-turn-pair cap (overrides `compaction.rawTurnsKept`). |
| **`toolTrailMaxResultChars`** | Per-config tool-result inline cap (overrides `compaction.toolTrailMaxResultChars`). |
| **`toolTrailKeepRounds`** | Per-config tool-trail keep-rounds (overrides `compaction.toolTrailKeepRounds`). |
| **`toolTrailCollapseRounds`** / **`toolTrailCollapseChars`** | Per-config collapse thresholds (override the `compaction` ones). |

An Anthropic configuration inherits every one of these unless it sets its own. The Status Page lists the configurations with ⚙ and the values each sets itself; its edit wizard asks for the retention values on a direct configuration — *Use the defaults*, *Keep this configuration's values* or *Customise…* (an empty field inherits) — and keeps the other overrides as they were.
| `compactionOverride` | `'default' \| 'on' \| 'off'` — per-config override for the global compaction kill switch. |
| `promptCachingEnabled` | Adds `cache_control` breakpoints on the system prompt, the tool definitions and the newest turn, so each tool-loop round reads the earlier prefix from the cache. Doesn't shrink the prompt; reduces cost. Cache reads and writes show in the live trail's usage block. |
| `transport` | `'direct'` / `'agentSdk'` / `'vscodeLm'`. Tool-trail enforcement applies to `'direct'` and `'vscodeLm'` (the extension runs both tool loops; VS Code LM has no prompt cache, so its old rounds are stubbed past `toolTrailKeepRounds` every round). |
| `memoryToolsEnabled` | Expose memory read/write tools to the model. |
| `maxRounds`, `maxTokens` | Standard agent loop knobs. |

### Background work of a queue turn (`backgroundWaitLimitMinutes`)

A queue turn is not over while background work it started still runs: an agent that starts a long command and answers "I'm waiting to get notified" would otherwise lose its result to the next item. So a queue turn waits for its own background work (`src/utils/backgroundWait.ts`):

- **Agent SDK**: the CLI's background tasks (`run_in_background` Bash, background agents). A task counts as running while the CLI lists it (`background_tasks_changed`), silent or not. When they end, the CLI runs the follow-up turn with their result.
- **Direct API and Local LLM**: the `tomAi_runCommandStream` handles the turn started. A handle counts as running while its process group exists — also after its shell exited, while something it started runs on. When they end, the turn goes on with a message naming each command and its exit code (read the output with `tomAi_readCommandOutput`). Chat sends on these transports do not wait.

The wait is bounded by a hard limit: the queue item's `backgroundWaitLimitMinutes` (`tomAi_addQueueItem` / `tomAi_updateQueueItem`), else the profile's (profile editor: *Background Wait Limit*), else **360 minutes (6 hours)**; `0` means do not wait. When the limit is reached the turn ends and its answer ends with a hint naming what was still running; the queue goes on with the next item. While a turn waits, the queue item carries the state — since when, the limit, and each task or command — as `background-wait` in its queue file, so the editor can show it after a reload; it is cleared when the wait ends (and when a window reload ends the turn). The queue editor and the @CHAT ANTHROPIC/LLM subpanel show the waiting item with **Wait without limit**, **Keep waiting up to `<limit>`** (the limit again from now) and **Stop waiting** (the turn ends now with the hint, the queue goes on); Continue offers them too.

An **Agent SDK queue run** starts nothing it could not wait for: a `PreToolUse` hook refuses Bash commands that detach from their call — a lone `&`, `nohup`, `setsid`, `disown`, `daemonize`, `screen -d…`, `tmux new … -d` — answering *start it with run_in_background instead — the queue waits for it* (`src/utils/detachingCommand.ts`; lists and redirections such as `a && b`, `cmd 2>&1`, `[ -f x ] && y` pass). A hook rather than `canUseTool`, because the SDK does not ask `canUseTool` in `bypassPermissions`. `tomAi_runCommandStream` is not offered and Claude Code's `Monitor` is disallowed in a queue run (`src/utils/agentSdkQueueRun.ts`); chat sends keep all three.

**`anthropic.modelPrices`** (on the section, not a configuration) is the price table of the direct-API models, in USD per million tokens, for the cost in the live trail's usage block and the Status Page's usage totals:

```json
"modelPrices": [
  { "model": "claude-opus-5", "inputPerMTok": 15, "outputPerMTok": 75 },
  { "model": "claude-haiku-5-5", "inputPerMTok": 1, "outputPerMTok": 5, "cacheReadPerMTok": 0.1, "cacheWritePerMTok": 1.25 }
]
```

The numbers are an example of the shape, not current prices: take them from Anthropic's pricing page. A model matches its exact entry, else the longest entry its id starts with (`claude-opus-5` prices every `claude-opus-5-*`). `cacheReadPerMTok` defaults to 0.1x and `cacheWritePerMTok` to 1.25x the input price. A model without an entry shows its tokens and no cost. The Agent SDK reports its own cost; Local LLM sends show tokens only.

**`anthropic.parallelToolCallsReminder`** (on the section) is the reminder the direct transport appends after each round's tool results — a text block after the `tool_result` blocks of the same user message — asking the model to make tool calls that do not depend on each other in the same turn. Unset, the built-in text is used (`DEFAULT_PARALLEL_CALLS_REMINDER`, `src/utils/parallelToolCalls.ts`); `""` turns it off. Every round's message keeps its own copy as sent, so the prompt cache and signed thinking blocks stay valid. A direct send's usage block says how many of its assistant turns made more than one tool call (`- parallel calls: 2 of 9 turns made more than one tool call (22 %); 8 called tools`).

---

### 6.1 Tools by role (role types)

What tools a send offers is decided in this order (`AnthropicHandler.sendMessageOwned`, before the external MCP tools and the tool plan; `src/services/roleTools.ts`, `src/utils/roleTypes.ts`):

1. **The caller's list.** The chat panel and Send to Chat use the profile's selection (`resolveProfileTools`: `toolsEnabled !== false` → every tool; else `enabledTools` with the always-on tools; an empty list → none). The prompt queue passes every tool. A sub-agent passes its own list.
2. **The role's type replaces it** when it selects tools. The role is the one the send runs as (`services/queueRoleContext.livePromptRole()`, `utils/promptRole.ts`). The first that names one decides: the todo a queue stage runs (its `role`), the queue item's `role`, the running Proceed's step role (`ProcessStateStore.runRole()`, for the Proceed prompt and what it queued), the run's queue default role (`queue-settings.yaml` `default-role`), else the chat variable `role`. `${role}` and `${role-description}` follow the same role. Its folder's `role-config.yaml` names the type (`roleType`), and `_ai/role-types/<type>/role-type.yaml` gives:

   ```yaml
   # yaml-language-server: $schema=../../../.tom/json-schema/roles/role-type.schema.json
   name: Document author
   description: Writes and revises documents for review.
   tools:
     mode: selected        # or profileDefault
     enabled:
       - tomAi_readFile
       - tomAi_editFile
   ```

   With `mode: selected` the send gets exactly those tools from the tool registry plus the always-on ones (`ALWAYS_ON_TOOLS`), whatever the caller passed. With `profileDefault`, a role without `role-config.yaml`, a type that does not exist or does not validate, no role, or the role `default`, the caller's list stays. An isolated send (a sub-agent) keeps its own list.
3. **External MCP servers' tools** are added (direct and Local LLM), then **the tool plan** narrows or defers per transport (§ toolSelection).

The same list then reaches every transport: the direct request's `tools`, the Agent SDK's in-process MCP server, VS Code LM's `tools` option and the Local LLM request. On the Agent SDK, Claude Code's built-in tools follow the profile's *Use Built-In Agent SDK Tools*, not the role type.

**Always-on tools:** `tomAi_askUser`, `tomAi_askUserPicker`, `tomAi_askInMdBrowser`, `tomAi_notifyUser`, `tomAi_answerUser`, `tomAi_needsAttention`, `tomAi_getProcessState`, `tomAi_setProcessState`, `tomAi_listQuestTodos`, `tomAi_getQuestTodo`, `tomAi_createQuestTodo`, `tomAi_updateQuestTodo`, `tomAi_generateIdPrefix`, `tomAi_waitFor`. A role type cannot switch them off. A profile with a selection of its own gets them too, and the Prompt Template Editor shows them greyed and on.

The two files are validated against `src/config/role-type.schema.json` and `role-config.schema.json`, which are copied into the workspace's `.tom/json-schema/roles/`. The Role Editor — one page, a Roles tab and a Role Types tab, `tomAi.editor.roles` and `tomAi.editor.roleTypes` opening it on theirs (`src/handlers/rolesEditor-handler.ts`, `src/services/roleStore.ts`) — writes only valid files. A `role-config.yaml` holds `roleType` and the role's `guidelines`; a `role-type.yaml` its name, description, tools and `guidelines`. Both editors' tabs set the guideline choices with the guideline picker (§6.2), saved with the item; a new role or type has none.

### 6.2 Aspect guidelines

A prompt gets the guideline aspects chosen for it, aspect by aspect (one
choice per aspect): aspect-oriented prompting, where a prompt is given only the guidelines it
needs. Every prompt the extension sends gets them: on every Anthropic
transport (direct, Agent SDK, VS Code LM, Local LLM). A
sub-agent's isolated send gets none.

**The store** is `_ai/aspect_guidelines/`, shared by every quest and machine.
It holds one folder per aspect; the folder name is the aspect's id:

```text
_ai/aspect_guidelines/
  answer_mode/
    aspect.yaml
    answer tool.md
    trail only.md
```

`aspect.yaml` (schema `.tom/json-schema/aspect-guidelines/aspect-guideline.schema.json`):

```yaml
name: Answer mode        # required
label: Answer            # short label for the selection's hover help; default: the name
placement: system        # system (default) or user
default: trail only      # the choice used when no level chooses; absent: nothing
choices:                 # the order; choice files not listed follow by name
  - trail only
  - name: answer tool    # a choice with its condition (gsel20)
    when: prompt.transport != "localLlm"
remove_when: prompt.kind == "timed"   # while it holds the aspect sends nothing
order: 5                 # its place among the aspects, lowest first; absent: after those with one, by id
```

Each `<choice>.md` is one choice: its file name without `.md` is the choice's
short name, and its content is the text sent. The text may use the usual prompt
placeholders (`${guidelines-<name>}`, `${file-<path>}`, `${role}`, …); they
are resolved recursively before the text is sent, and a line that is only
`@<path>` imports that file (relative to the choice's own file; *Imports* in
`file_and_prompt_placeholders.md`). `remove` is no choice name:
on a level it is Remove.

**Guideline files** (`src/utils/aspectChoiceFiles.ts`): a choice's text is
either its **own text** above or a **guideline file**
`_agent_guidelines/aspects/<aspect>/<choice>.md`, which Claude Code can import
outside the extension. The window's guideline layers are the Tom root's
`_agent_guidelines/aspects/`, then each workspace folder's on the way down to
the window's workspace folder (a nested workspace folder sees the root's, the
outer folder's and its own). For the same aspect and choice the nearest layer
wins, and an own text wins over every file; the files a text wins over are
named (`shadows`). The aspect's `aspect.yaml` stays in `_ai/aspect_guidelines/`;
its `choices` may name choices that only a guideline file has. An aspect folder
of a layer that `_ai/aspect_guidelines/` does not define is a problem.
`tomAi_getAspectGuidelines` names each selected choice's file (`file`,
`guidelineFile: true` for a guideline file), and the picker's hover help and
popup name it too. The workspace template packs the root's
`_agent_guidelines/aspects/` with `_ai/aspect_guidelines/`.

Before `_ai` format version 10 the file was `section.yaml` with `options:`
(schema `aspect-guideline-section.schema.json`). The format migration
(Upgrade the workspace, `npm run migrate:ai-formats`) renames it to
`aspect.yaml`, its key to `choices:` and its schema line
(`src/utils/aspectFileMigration.ts`); a folder holding both files is reported
and left as it is. The reader takes only `aspect.yaml`: a folder with
`section.yaml` alone is listed as a problem until it is migrated.

**The Aspect Guidelines editor** (`tomAi.editor.aspectSections`, *Edit
aspects…* in every picker, Extension Tools; `src/handlers/aspectSectionEditor-handler.ts`,
`src/services/aspectSectionsEdit.ts`) edits the store: aspects are added,
renamed (the folder) and deleted; an aspect's name, label, placement, default
and choices (short name, Own text or Guideline file, text, order) are edited
as a draft and saved as a whole, `aspect.yaml` with its schema line and one
`<choice>.md` per Own text choice, a choice file no longer listed deleted. A
Guideline file choice's text is written into the file it edits (the layer it
names, `fileBase`) or, after *Create the workspace's own copy*, into the window
workspace folder's; switching a choice to Guideline file drops its own text,
switching it to Own text keeps the file (the page offers to copy its text), and
a Guideline file choice removed or renamed takes its file with it. A rename of
the aspect moves its folders in the layers too. A save the rules refuse writes
nothing. An aspect renamed, or a choice renamed in the draft (Save sends the
renames), keeps the choices in effect: every stored choice naming the old id
is rewritten to the new one (`src/services/aspectChoiceRename.ts`) — every
quest's quest default and every host's window and @CHAT choices, the runs'
queue settings, queue items, templates and inbox items, every quest's todos,
roles and role types — and the other open windows on this machine carry over
what they hold in memory; the editor says what was rewritten.

**The levels**, each over the ones before it: the aspect's default
(`aspectDefault` in tomAi_getAspectGuidelines) < workspace < quest default <
window < run < role type < role < process type < package types < queue item <
release < group < todo. Process type and package types are filled
automatically, release and group from the todo's chain (§ The levels along the
chain below). On each level an aspect is one of
these:

- *Don't add*: no entry. A higher level's choice is inherited.
- `remove`: nothing is sent for the aspect, whatever the levels above chose
  and whatever the default is.
- Choices that **replace** the levels below's: a choice (`night: on`) or a list
  (`js_ts: [vscode_extension, react]`).
- Choices **added** to the levels below's: a choice or a list with `+` on every
  entry (`js_ts: +react`, `dart: [+flutter]`). A list mixing both is no valid
  entry. Added after a `remove`, they start afresh.

The resolution (`resolveAspects`) walks from the default up; the effective set
is sent in the aspect's choice order, under one `### <aspect>: <a>, <b>`
heading. Every store keeps this form (quest default, window, workspace files,
runs, queue items, todos — tom_todo_model 6.0.0 —, roles, role types), the
rename carry-over renames list entries and keeps their `+`, and the tools'
`guidelines` argument takes it.

**Conditions** (`services/aspectGuidelinesStore.ts` `conditionEvaluator`,
`services/aspectPromptFacts.ts`): a choice's `when:` is evaluated while the
prompt is prepared, with the template expression language (`${{ … }}`,
`src/utils/templateExpression.ts` `evaluateCondition`); the chosen choice is
sent only while it holds, and nothing steps in for it. `remove_when:` holding
sends nothing for the aspect. They read the prompt facts — `prompt.transport`
(direct / agentSdk / localLlm / vscodeLm), `prompt.kind` (chat /
queue / todo / proceed / timed, from the queue stage's context), `prompt.todo`,
`prompt.role`, `prompt.roleType`, `prompt.run`, `prompt.process`,
`prompt.quest`, `prompt.workspace`, `prompt.night` (the effective choices of
the `night_mode` or `night` aspect), `prompt.stage` (todo / group-member /
group-start / group-end), `prompt.processType` (the type of the process
running the prompt: release / group / todo / prompt, else empty),
`prompt.packages` (the package types of the todo's packages, comma-joined) —
then the chat variables and every
placeholder `${name}` resolves. An expression that cannot be evaluated is
logged and counts as not holding: the choice is not sent, an invalid
`remove_when` removes nothing.

**The levels along the chain** (`src/utils/aspectChainLevels.ts`,
`src/services/aspectChoiceLevels.ts`). Four levels are not set in a picker of
their own:

- **Process type**: the `guidelines` entry of the top-level process (the
  bottom of the todo's process stack) for the type of the process running the
  prompt (`release`, `group`, `todo`, `prompt`). A nested process's own entry
  applies only for the aspects the processes below it do not name. Without a
  process the level is empty.
- **Package types**: the types of the packages in the todo's `scope.projects`,
  read through the project listing (a package's language and its natures,
  standard and custom; `git` and `buildkit` say nothing about its kind). A todo
  on several packages gets the union of their types' choices, each choice
  once. A package the listing does not know adds nothing and is noted once
  per todo on the queue item (`todo t1: package x not found`), as are package
  types that meet on an aspect without one of them choosing every choice sent.
  A group's or a release's own prompt has no package level. The choices per
  type come from the package-type store (§ Package-type guidelines below).
- **Release** and **group**: the `guidelines` maps of the release todo in the
  todo's chain (the nearest group with `group_kind: release` up the chain,
  found through the derived membership and pointers, in any quest) and of the
  group whose walk or loop sends the todo — a GROUP item, a group's start or
  end item, a group process's loop. A release todo sets the levels below it
  with the keys `group:<aspect>` and `todo:<aspect>`, a group with
  `todo:<aspect>`; such an entry applies at that level before the level's own
  entry (`docs: +long` on the group adds to the release's `group:docs: brief`).
  A todo's prompt gets release, group and todo; a group-level prompt (its
  start, its end, a group process's own step) release and group; a
  release-level prompt the release's only.

The todo panel's picker and the tools write `+choice` by default at the
release, group and todo levels, so the sum of the levels is the normal case
and a plain choice is a deliberate override. When an automatic or chain level
adds a choice beside another level's choice of the same aspect, both texts are
sent and a warning names them (`aspect commit: per-group (group) meets none
(processType); both texts are sent`): in the send's log, in
`tomAi_getAspectGuidelines` (`warnings`) and in the setting tools' answers
(`guidelineWarnings`).

**The standard options** (`_ai/aspect_guidelines/commit/`, `group_start/`,
`group_end/`): aspects every level may choose whose choices the extension's own
steps rely on, all `placement: system`:

| Aspect | Choices (default first) | Sent |
| --- | --- | --- |
| `commit` | `per-todo`: commit by path and push at the end of every todo or plain prompt (on a branch, the branch); `per-group`: a single todo commits at its end, a group's members do not, the group's closing step commits once; `none`: never, the process commits in a step of its own | every prompt |
| `group_start` | `note-start`: note the starting commit of each repository of the group in the group todo's notes; `none` | only at a group's start (`remove_when: prompt.stage != "group-start"`) |
| `group_end` | `closing-check`: the touched packages' full tests, the documentation check, then the commit the `commit` aspect asks for; `none` | only at a group's end (`remove_when: prompt.stage != "group-end"`) |

A process chooses them per process type in its `guidelines`, a group in its own
`guidelines` (`commit: per-group`), so a process or a group decides when work is
committed. The workspace template packs the three.

**The extension-set aspects** `branches`, `agent_role` and `leases`
(`extension_set: true` in their `aspect.yaml`; `EXTENSION_SET_ASPECTS` in
`src/utils/aspectGuidelines.ts`): the queue sets their choice from the state of
the run at the item level of every item it sends — `branches: on` when the item
runs on a branch, `agent_role` from the run's role in its agent groups,
`leases: on` when leases are on for the item. No level may choose them: the
tools' `guidelines` arguments, the pickers (they offer them nowhere) and the
process validator refuse them. Their choices are fixed; their texts and
descriptions are edited in the Aspect Guidelines editor (System aspects tab),
which keeps their names, choices and marker.

**Descriptions**: each choice in `aspect.yaml` may carry a short
`description` (`choices: [{name, description}]`), shown in the pickers' hover
help and in `tomAi_getAspectGuidelines` `settable`. A package type's
description is the first line of its text.

**Package-type guidelines** (`src/utils/packageTypes.ts`,
`src/services/packageTypesStore.ts`). The folder
`_ai/aspect_guidelines/package_types/` is no aspect; it holds one
`<type>.md` per package type — the type's own guideline text, sent once under
`## Package guidelines` (a `### <label>` heading each) after the system
aspects when a todo names a package of that type — and `package_types.yaml`
(schema `.tom/json-schema/aspect-guidelines/package-types.schema.json`):

```yaml
flutter:
  language: dart            # the Package guidelines tab groups by it
  label: Flutter            # the heading of its text; default the type
  aspects:                  # the package-types level, in the level format
    dart: [packages, flutter]
```

A type is a package's language (`dart`, `typescript`, …), a standard nature
buildkit detects (`dart_package`, `dart_console`, `flutter`,
`vscode_extension`, …; `d4rt` where `buildkit.yaml` configures D4rt bridge
generation, a `d4rtgen:` section, and `reflection` where it configures
reflection generation, a `tom_reflection_generator:` or `tom_reflector:`
section or a `build.yaml` with the `tom_reflection` builder) or a custom nature: a name a package declares under
`natures:` in its `buildkit.yaml` (a list or one name, e.g. `tom-framework`,
`tom-flutter`), which the listing answers in `natures` and `customNatures`. A
type with neither file nor entry sends nothing.

**Package-bound aspects**: `package_bound: true` in an `aspect.yaml` marks a
language aspect. For a prompt whose todo names packages such an aspect is
sent only when the package-types level chooses it; its default and the
choices of the levels below that level (quest default, window, run, role,
process type) are ignored, and the levels above (item, release, group, todo)
still refine it. A prompt without packages — a chat prompt, a todo that names
none, a group's own prompt — gets it as any other aspect. In this workspace
`dart`, `js_ts`, `d4rt` and `reflection` are package-bound and
`package_types.yaml` carries their choices to the types they belong to
(`dart`, `flutter`, `vscode_extension`, `d4rt`, `reflection`): a package that
generates D4rt bridges gets the D4rt rules beside its Dart rules, one with
reflection generation the reflection rules. A package type is any nature the
listing names, so a nature a chained tool declares in `buildkit_master.yaml`
(tom_build_base's declared natures) can carry guidelines as well.

**`guidelines_text`** of the release todo, the group and the todo is sent after
the aspect guidelines, joined in that order by an empty line, for the levels
the prompt's scope gets; a group's start prompt carries its group's text in
its own prompt already.

An entry with no choice the aspect has is skipped (a partly unknown one keeps
the known choices), and the level
above it decides. **The workspace level** (`src/services/workspaceAspects.ts`) is read from
`workspace_aspects.md` and `workspace_aspects.yaml` in the Tom root, then in
each workspace folder down to the window's (the same folders as the guideline
layers), a nearer folder's entry replacing a farther one's per aspect. In
`workspace_aspects.md` each line that holds only `@<path>` (relative to the
file, outside fenced code) names one choice file —
`_agent_guidelines/aspects/<aspect>/<choice>.md` or
`_ai/aspect_guidelines/<aspect>/<choice>.md` —; the other lines are free text.
`workspace_aspects.yaml` holds `remove: [<aspect> …]` (schema
`.tom/json-schema/aspect-guidelines/workspace-aspects.schema.json`); in one
folder a remove wins over a choice of the same aspect, and of two choices of
one aspect the later line wins. A path that names no file, or a file that is no
choice file, chooses nothing and is reported: in the Aspect Guidelines editor,
under the Status Page's Configuration Errors and in tomAi_getAspectGuidelines
(`workspace: {files, sources, problems}`). *Set as workspace default*
(`aspectWorkspaceDefault {action: 'set'}`, `tomAi.setWorkspaceDefaultGuidelines`)
writes the window's choices into the window workspace folder's two files — an
own text as `@_ai/aspect_guidelines/…`, a guideline file relative to the folder,
a `remove` into the yaml — keeping their free text and other keys; *Clear*
(`tomAi.clearWorkspaceDefaultGuidelines`) empties them.

A send resolves the levels it has (`liveAspectChoices`: the workspace, the
quest default, the window, its run, its role, its queue item and todo) and any
choices a caller passes in `aspectGuidelineChoices`.

**The guideline picker** (`media/shared/aspectPicker.js`) sets the window, all
windows, a run, a queue item and a todo from the Prompt Queue editor and the
todo editor, and the @CHAT ANTHROPIC/LLM subpanel's sticky choices — the item level of its
sends — from the @CHAT panel (level `chat` with `panel`; user guide
§ Aspect guidelines). The pages get the aspects and
the shared levels from `services/aspectPickerState.ts` and post
`aspectChoose {level, section, value}` (`''` Don't add, `remove`, a choice),
`aspectQuestDefault {action}` and `aspectEditSections`
(`handlers/aspectPickerMessages.ts`); a value the aspect does not have is
refused. After every level write — a picker message, another window's
`setAspectChoice` window request, the quest-default commands — every view
showing the picker is redrawn (`handlers/aspectViewsRefresh.ts`): the Prompt
Queue editor gets its state again, every todo view that asked for the picker's
data (`qtGetAspects`) a fresh `qtAspects`, the @CHAT panel a fresh
`chatAspects`. A todo's own choice is in the todo file, whose watcher reloads
the todo views.

**The @CHAT panel's role** (ANTHROPIC/LLM; `utils/chatPanelRole.ts`),
picked in the target flow of each send (`utils/chatTargetFlow.ts`), is the
item role of the panel's sends: the send runs inside
`runWithQueueRole({itemRole})`, so its tools, guideline levels and `${role}`
follow it ahead of the step role and the chat variable, which stays as it is.
What the panel queues with its own target, or because its session is busy,
carries the role and the subpanel's choices as the item's own.

**Where the text goes.** The chosen choices are rendered under one
`## Aspect guidelines` heading, with a `### <aspect>: <choice>` heading per
aspect:

- **System aspects:** one segment of the system prompt.
- **User aspects:** before the prompt text, separated from it by `---`.

The raw prompt trail (`.userprompt.md`) shows the text as it was sent.

A changed system prompt does not start a new conversation; the Agent SDK
resumes it with the new system prompt. The first turn after a change reads the
conversation once without the prompt cache. An aspect placed in the user
prompt avoids even that.

## 7. History Compaction (`compaction` section) — defaults & system-wide flags

These act as fallbacks for any per-configuration override. They also control
behaviour that is genuinely system-wide (e.g. the global kill switch).

| Field | Default | Where used |
| --- | --- | --- |
| `disabled` | `false` | Global kill switch for the automatic builds of the quest history (every `runEveryNRounds` rounds, and the first build when a quest has a trail and no history yet) with their memory extraction, so a disabled compactor makes no LLM/Ollama calls; the **Rebuild history and memory** button still builds. Per-config `compactionOverride` wins. |
| `compactionModel` | — | The model compaction runs on: `anthropic:<configuration id>` — any Anthropic configuration, on the direct API, the Agent SDK or VS Code LM, called through its own transport — or `localLlm:<configuration id>`. Unset: no compaction. Chosen in the Configuration editor's History Compaction section ("Compaction model") or above the prompt queue (`compactionPickerState` / `setCompactionModel` serve both). |
| `memoryExtractionModel` | — | The model memory extraction runs on, written the same way ("Memory extraction model", on the Status Page and above the prompt queue). Unset: no memory extraction. |
| `llmProvider`, `llmConfigId` | — | The older form: one model for both. Read only while the two keys above are unset; the Status Page writes the two keys and drops these on save. |
| `compactionTemplateId` | — | Active compaction template (`compaction.templates[]`). |
| `memoryExtractionTemplateId` | — | Active memory-extraction template. |
| `compactionMaxRounds` | `1` | Local-LLM compactor tool loop. |
| `maxHistoryTokens` | `8000` | Fallback compactor token budget. |
| `historyMaxChars` | `24000` | Fallback char ceiling on `${existingSummary}` / `${compactedSummary}`. |
| `memoryMaxChars` | `8000` | Fallback char ceiling on `${existingMemory}`. |
| **`rawTurnsKept`** | `4` | Fallback raw-turn-pair count for `trim_and_summary`. |
| **`toolTrailMaxResultChars`** | `30000` | Fallback per-result inline truncation (both tool loops; Local LLM configurations with a small context set their own). |
| **`toolTrailKeepRounds`** | `2` | Fallback in-message keep window for tool_result blocks. |
| `fullTrailMaxTurns` | `200` | Safety cap on `historyMode: full`. |
| `runEveryNRounds` | `15` | A session's accumulator of rounds triggers a build of the quest history when it reaches this many; also the number of inputs (trail turns, archived todos) folded per compaction call of a build. |
| `runMemoryExtractionOnCompaction` | `true` | The automatic builds of the quest history extract memory candidates from the new turns (Rebuild history and memory always does). |
| `rebuildFromLastNPrompts` | `200` | At most this many of the newest inputs are folded by one build of the quest history; older ones are passed over (the watermark moves past them). |
| `archiveHistoryEveryTurn` | `false` | Debug toggle: every compaction pass of the quest history also writes a timestamped `history.json` / `history.md` pair beside the quest's. |
| `templates[]` | — | Compaction prompt templates (id, name, body, targetMode). |
| `memoryExtractionTemplates[]` | — | Memory-extraction prompt templates. A template's `targetFile` is the curated file of the quest memory (`_ai/quests/<quest>/memory/`) its facts are meant for; the extraction writes them as candidates to this host's `candidates.<host>.md` in that folder (`<host>` the host slug), each line naming the session of the turns it read and the target file, and never writes the curated file. |

**The quest history.** Compaction builds one history per quest, the one every
session's prompt gets: `_ai/quests/<quest>/history/compacted_history.md` with
its snapshot `history.json` / `history.md` and its coverage
`history.watermark.json`, untracked, each machine building its own. Its inputs
are the consolidated trail — every host's `history/trail.<host>.md`, each turn
once, sorted by time — and the todo archive `todos-archived.<quest>.todo.yaml`
(id, title, status and completion date, description, notes, decisions with who
decided, references, last answer of each completed or cancelled todo), in time
order; the watermark keeps, per host, the time of the newest turn covered and
the last archived todo covered, so a build takes only what is new. Each chunk
of `runEveryNRounds` inputs is one compaction call with the template above
(`${lastTurn}` the chunk, `${existingBlocks}` the history so far); after each
the blocks, the snapshot and the watermark are written. Memory extraction in the
same run reads the chunk's turns, one call per session, so a candidate names
the session its turn came from. A failing compaction call ends the build; the
next one goes on from the watermark. Until the quest has a history, a send
reads its session's old history, `history/sessions/{session}/compacted_history.md`
(and `history.json`); the first build on a machine deletes those old
per-session histories (`compacted_history.md`, `history.json`, `history.md`)
and the folders then empty, once (`src/services/questHistory.ts`).

---

### Per-quest compaction (the quest layer's `config.compaction`)

The `compaction` section above applies to every quest that reads this config
file. A quest can change part of it in its quest layer — `config.compaction` of
`_ai/quests/<quest>/config/extension_config.<quest>.yaml`, or of this host's
`extension_config.<host>.<quest>.yaml` — so compaction runs for that quest only,
or with other sizes or templates. The models are the workspace's alone: a quest
cannot choose them.

```yaml
config:
  compaction:
    disabled: false             # on for this quest, whatever the workspace says
    runEveryNRounds: 10
```

Any other key of the section may be set there; a value of the wrong type is
read as the compiled default, as everywhere in the section. The older place, a
top-level `compaction` section of the quest file, is still read (below
`config.compaction`) and is moved into `config.compaction` at the next
activation (`migrateQuestExtensionConfig`). Every reader of the configuration
sees the merged section. A Status Page save writes the root's file, so a key the
quest layer sets keeps the quest's value until it is changed in the quest file.

The settings from here to *The work type* switch the release and collaboration mechanisms; how they work together, by hand and with a process, is [releases_and_collaboration.md](releases_and_collaboration.md).

### The quest keeper's informed session (not configured here)

The informed session `default@quest-keeper` is compacted by its own rule, not by the `compaction` section: after each what-changed prompt and each heartbeat the quest keeper writes the quest's state as a summary, the session's conversation starts again, and a re-seed prompt carries the read-in summary and the last three summaries into it. Its read-in reads the quest's default resources (`defaultResources` in `config/extension_config.<quest>.yaml`, in the resource notation; @TOM QUEST › DEFAULT RESOURCES, `tomAi_getDefaultResources` / `tomAi_setDefaultResources`): the `README.md` and `doc/*.md` of each folder they name that is cloned on this machine. The session's prompts run with the quest's queue default profile. The mechanism: `llm_tools.md` § 4.20, *The informed session*.

### The quest keeper's heartbeat (`questKeeperHeartbeat`)

Each quest has a system timer group `quest-keeper` with two timed requests of kind `heartbeat`, at 12:30 and 21:00 by default (their times are edited per quest in the timed-requests editor; the group's own switch stops them; the global timer switch does not). A slot queues the heartbeat prompt in the hidden `quest-keeper` lane, in the informed session `default@quest-keeper`, only when the quest's trail or todo files changed since the last heartbeat; otherwise the entry records *nothing new* and nothing is read in.

| Key | Default | What it is |
| --- | --- | --- |
| `questKeeperHeartbeat.prompt` | the built-in template | The heartbeat's prompt template: `${quest}`, `${heartbeatSessions}` (the session live trails written since the last heartbeat; appended when absent). The extension appends the status check: open decisions, blocked todos, todos cancelled since the last heartbeat, stuck queue items; then the nature check's section. |
| `questKeeperHeartbeat.natureCheckDays` | `7` | Every how many days a heartbeat runs the nature check (below); `0` turns it off. |

- **Setup:** `@T: Create New Quest` writes the group; an existing quest's window writes it once at start. The marker `questKeeperHeartbeatSetup` in the quest's machine configuration (`config/extension_config.<host>.<quest>.yaml`) records that it was written, so a group you deleted is not written again.
- **After a heartbeat:** every session's live trail is trimmed back to its base; while the group is on, a session's live trail keeps the prompts since the last heartbeat (up to 40 blocks beyond its base).
- **The nature check:** when its last run on this host is `natureCheckDays` or more days old, a heartbeat first runs `buildkit :check --rule natures.declared --json` in the workspace folder over the quest's repositories (its `quest.yaml` `repositories:`; those outside the workspace folder, the root `.` among them, are named and not checked): the custom natures the catalogue `natures.catalogue.yaml` expects of each project. The run — when, the findings, how many to repair and to decide, or why it could not run — is kept in the heartbeat's state (`history/<host>/quest-keeper.heartbeat.json`, `natureCheck`), and the prompt gets a section: each repairable finding (a nature the catalogue expects and `buildkit.yaml` does not declare) with its `--fix` command, which the heartbeat runs from the Tom root and commits with its work; each other finding (a nature the catalogue does not know) for a decision todo in the quest. A run with findings queues the heartbeat even when nothing else is new. Between two runs the section names the last one and when the next is due. Heartbeat now runs it only when it is due.
- **Heartbeat now:** the ANTHROPIC/LLM panel's ♥ button and the queue control item `heartbeat` run one at once, also when nothing is new.
- **Removed settings:** `questRefresh` (its `promptInterval` and `refreshPrompt`) and the quest machine section `questRefresh` are not read; the `_ai` format migration (version 13) carries the refresh prompt into `questKeeperHeartbeat.prompt` when that is not set and removes them.

### Blocked todos (`todoBlocking`)

A todo blocked by a `blocked_until` condition (`<package> >= <x.y.z>`, or `>`) is looked at again by the version check (`services/versionBlockCheck.ts`): at window start, on this interval and shortly after a todo file changed. One window per quest checks (the lowest window id among the quest's open windows), over its quest's live todos and the quests its queue walks; pub.dev is asked once per package per round, and an answer is kept ten minutes. A met condition leaves `blocked_until`; a blocked todo met throughout becomes `not-started`, or `decision-needed` with open decisions, with a notes line (`unblocked: tom_build_kit 1.122.0 ≥ 1.121.0`). A version that is not known (pub.dev not reachable, a package not on pub.dev) changes nothing.

| Key | Default | What it is |
| --- | --- | --- |
| `todoBlocking.versionCheckMinutes` | 15 | How often the version check runs, in minutes. 0 switches the automatic check off; *@T: Check version blocks now* and the Check now buttons (todo panel, Prompt Queue, phone) run it all the same. A changed interval applies from the next wait. |

### The reload round (`reloadRound`)

*Prepare all windows for reload* (the Prompt Queue's heading button, *@T: Prepare all windows for reload*) pauses every open window's runs and tells their running prompts to park by calling `tomAi_readyForReload`; after the reload they go on where they left off ([the user guide](user_guide.md#reloading-without-losing-work)).

| Key | Default | What it is |
| --- | --- | --- |
| `reloadRound.stillWorkingMinutes` | 10 | A running prompt that has not parked this many minutes after it was told to is marked *still working* in the banner: wait, or reload anyway (the prompt is then resumable from its item, as after any reload). |

### The quest keeper's what-changed prompts (`questKeeperNotifications`)

What reaches the quest keeper in its hidden `quest-keeper` lane as a **what-changed prompt**: an item of the informed session `default@quest-keeper` at the front of the lane, asking for a one-line acknowledgement. Events that come while one waits are added to it (combined); the items based on the informed session wait for it, and a compaction follows it.

| Key | Default | Sends |
| --- | --- | --- |
| `enabled` | on | every what-changed prompt; off: none |
| `finishedTodo` | on | a todo completed: its id and title, its group, release and phase; *completed by hand* when no queue item completed it. No commits: a prompt lists at most 100 entries, the newest, and counts the older ones |
| `finishedGroup` | off | a group todo completed: the group and its members with their status (at most 20, the rest counted); a member todo in the same prompt is listed once, with the group |
| `releasePhaseFinished` | on | the release todo's process completed a phase: the release, the phase, the release todo |
| `releaseTagged` | on | the release step tagged the version: the release, the tag, the repository |
| `merge` | off | a merge into a followed branch: the repository, the branch, the merged commits |

- **Levels:** the workspace's `tom_vscode_extension.json` and the quest's `config/extension_config.<quest>.yaml` (section `config:`), the quest's value winning per key; above them, while a process item runs in a run, its process's `settings.whatChanged` for events in that run (the run level, restored when the item ends). The Prompt Queue panel's 🔔 toggle switches the quest's `enabled`.
- **"Finished"** means `completed`: a cancelled todo sends nothing.
- **A process step's own walk** (a queue item marked `processItem`): its todos send nothing one by one; the walk's end sends one prompt listing them.
- **Which quests:** a todo, a group and a release phase reach the quest they belong to (another quest's through its inbox); a merge and a tag also every quest whose `defaultResources` lie in the repository.
- **Not here:** flow-status changes and dependency events go to the release's `release_master`, not to the quest keeper.

### A process's settings while its item runs (the run level)

A process definition's `settings` (`_ai/processes/README.md`) switch the built-in mechanisms while one of its process items runs: they apply at the **run level** of that item's run — above the workspace's and the quest's values — from the item's start until it ends, is aborted or removed, and again after a reload while it is still open (the item keeps them, `process-settings` in its queue entry). Another run keeps its own values; two items of one run: the one applied last wins for a switch both set. The item's header shows them (*settings: review no_review, leases off*), and every apply and restore is a **Process settings** entry of @TOM INFO › NOTIFICATIONS.

| Switch | Its mechanism |
| --- | --- |
| `whatChanged` | the what-changed prompts above: the per-trigger switches for the events of that run |
| `branches.autoMerge` | the automatic merge todo or item below (`branches-auto-merge`); a process item's own setting counts from its first dispatch |
| `leases` | the lease switch below (`on` / `off`), above the run's, quest's and workspace's; a process item's own setting counts from its first dispatch |
| `review`, `heartbeat` | accepted; they take effect once their mechanism is built (the review setting, the keeper's heartbeats) |

### The revisioning mode (`revisioning_mode`)

Where a unit's code is worked on: `main` (on the main branch; there is no parallel release development in the code), `releasebranch-strict` or `releasebranch-free` (on the release's branch `release/<version>`; strict and free differ in how leases are claimed). There are no unit branches inside a release.

- **The quest's mode** is the top-level key `revisioning_mode` of `config/extension_config.<quest>.yaml` (the same on every host); unset, `main`. A value that is no mode (the old `featurebranch-*`) counts as unset.
- **A unit's mode** — the first level that sets a mode wins: the release todo (the queued one, or the one up the queued unit's chain), the queued group, the queued todo (a todo's own `revisioning_mode` when it is queued alone), the quest's, `main`. A member's own value inside a queued unit is not applied.
- **The release** of a unit: a release run (`rel-<product>-<major>_<minor>_<patch>`) queuing it, else the release todo up its chain. In a `releasebranch-*` mode the unit works on that release's branch; a unit outside every release stops before it starts, with an error naming the missing release.
- **A process** declaring `revisioning_mode` runs only units of those modes: a queued unit whose mode it leaves out stops before its first prompt, with an error naming both modes; the work-type pickers offer only the processes that fit the quest's mode.
- **Every prompt** gets the chat variables `revisioning-mode` and `revisioning-mode-source` (usable in `when:`).
- **Read and set** with `tomAi_getRevisioningMode` and `tomAi_setRevisioningMode` (`llm_tools.md`), or **Change…** on the mode line of @TOM QUEST › DEFAULT RESOURCES; the mode is written only after you confirm, and the work types it leaves unfitting are listed and cleared once you confirm again.

```yaml
# _ai/quests/my_quest/config/extension_config.my_quest.yaml
revisioning_mode: releasebranch-strict
```

### Resource leases (`leases`)

Whether the queue claims a todo's resources before its work is sent, so two runs, also on two machines, do not work on the same ones (the lease tables: each repository's `refs/tom-leases/table`; the prompt queue's design, § 4.25).

- **The switch, innermost first:**
  1. a running process's `settings: {leases: on | off}` while one of its items runs (its own item decides with it from its first dispatch);
  2. the run's `leases` queue setting (`runs-by-quest.<quest>.<run>.leases` in `queue-settings.yaml`: `on`, `off`, or `inherit` / `""` / absent to pass);
  3. the quest's `leases.enabled` (its configuration layer, the `config:` section of `config/extension_config.<quest>.yaml`);
  4. the workspace default `leases.enabled` (this file's key);
  5. off.
- **What the switch changes** depends on the item's effective revisioning mode:

| Mode | Switch on | Switch off |
| --- | --- | --- |
| `main` | claimed before the work is sent | only checked: the item waits while another run holds one |
| `releasebranch-strict` | claimed | claimed |
| `releasebranch-free` | nothing for the work (the merge claims its own) | nothing |

- **What a todo needs:** a todo of a release (the release todo, its release phase todos and their members) blocks only its product's projects: the repositories holding them (`git://` resources, so a project in two products makes their releases' todos wait for each other), plus its own packages and `resources`; a product without `projects` takes the quest's `defaultResources` instead, and the queue says so once per release. Any other todo: the folders of the packages in its `scope.projects` and its `resources`; a todo naming neither takes its group's, else the quest's `defaultResources`. `resources: []` on a todo without packages claims nothing. A package the project listing does not know is shown on the item and not claimed.
- **The release lease** `named://release/<product>@<line>` (`<line>` is `<major>.x`) keeps one release of a product line in work at a time, in the table of the root's repository. The release start claims it after creating the release todo and undoes the start when it is held; `tomAi_claimReleaseLease` claims or gives it back for the calling item's release todo. Its holder is the release's lane `rel-<product>-<major>_<minor>_<patch>` and its release todo; it is renewed with the window's leases (a stale one still refuses until you free it) and released when the release's `tom_specs` process completes, the release is withdrawn, its process is reset or the release todo is deleted (looked at on every todo file change, with each renewal and at activation). An emergency release claims none. It does not depend on the switch.
- An item without a todo (a queued prompt, a chat prompt) claims and checks nothing.
- **The `leases` aspect:** an item that claims gets the system aspect `leases` (choice `on`, `_ai/aspect_guidelines/leases/`) at item level: the extension claims; a turn that needs more claims it with `tomAi_claimLeases` (at most 15 minutes of waiting) and never edits a resource it holds no lease on. With the switch off (only checking) the aspect is not sent.
- **The resource log** of the machine, `<globalStorage>/leases/resource-log.jsonl` (the last 5000 entries), records claims, releases, waits, Proceed anyway with the leases it overrode, missed renewals, stale, freed and lost leases, git errors, refusing remotes and a process switching its run's leases. It is not configurable.

```jsonc
// .tom/tom_vscode_extension.json (the workspace default)
{ "leases": { "enabled": true } }
```

### Agent collaboration (`collab`)

Runs on this machine talk in agent groups through a supervisor; every message is an exchange, delivered into a waiting turn, pushed into a running Agent SDK turn when it is urgent, else as a message item at the front of the addressee's lane, or into its quest's inbox when no window of the quest is open (the prompt queue's design, § 4.26).

- **`deputyPatienceMinutes`** (default `30`): how long a deputy (the coordinator, the quest keeper) has to answer a question handed to it — a queued process's decision or an agent's ask — before the question goes back to you: its message item is withdrawn when it has not started, and the decision or ask waits for you.
- **`reminderMinutes`** (default `2`; `0`: no reminders): the interval after which a supervisor is reminded again of the exchanges to it still unanswered, counted from the end of the turn that handled the last reminder. One reminder item at a time; it is replaced while it waits.
- Only the workspace level (this file's key); the machine's exchange store is `<globalStorage>/collab/`.

```jsonc
// .tom/tom_vscode_extension.json
{ "collab": { "reminderMinutes": 5 } }
```

### The release master (`releaseMaster`)

The release master of each release run hears its release's events between the process steps (the prompt queue's design, § 4.32) and puts the proposals of the dependency update to you. Nothing is queued for it while its release is quiet: a quiet release waits on you, and what waits on you is in the Q&A editor's Needs attention.

- **`dependencyAskNightMinutes`** (default `45`; `0`: written at once): in night mode, how long a question about a proposal of the dependency update (`tomAi_syncDependencies` with `askProposals`: a changed interface, an added or a deleted todo) waits for an answer before it is written as a question — into the integration specification at the interface section, or into the todo's `decisions`. Attended (night mode off) the question waits for the answer.
- Set here for the workspace and in a quest's `extension_config.<quest>.yaml` for that quest (the quest winning).

```jsonc
// .tom/tom_vscode_extension.json
{ "releaseMaster": { "dependencyAskNightMinutes": 30 } }
```

### The deputy setting (`deputy`)

Who answers an agent's ask (`tomAi_askUser`, `tomAi_askUserPicker`, `tomAi_askInMdBrowser`) raised while a process runs in the queue — by a process item or an item its steps queued — when you do not (the prompt queue's design and the user guide's *Deputies*). Every other ask (the chat panel, a plain queued prompt, a walk without a process, a step started with Proceed) waits for you; tool approvals, plan proposals and process decisions are never covered.

- **The value** `{who, afterMinutes}`: `who` is `user` (wait for me — the default: an ask you forget stays open), `judge` (quality_assurance, as a judge item in the quest keeper's lane), `coordinator` (the release's release master in a release lane, else the quest master) or `questKeeper`; `afterMinutes` (0, 1, 3, 5, 15, 30, 60, 120; 0 at once) is how long you have first.
- **The levels, innermost winning:** the run (`runs.<run>.deputy` in the queue settings), the quest (`deputy` in `config/extension_config.<quest>.yaml`), the workspace (this file's `deputy`). A process forces every ask of its items to wait for you with `settings: {deputy: user}`.
- **Where it is set:** the **Deputy** button of the work-type line (the Prompt Queue editor's run tabs, RUNS, the PROCESS view: the run or the quest level), and the Configuration editor's *Deputy* section (the workspace level). It is your setting: agents read it, never set it.
- **While an ask waits** its panel says *answered by the judge in 15 min unless you answer*; once handed over, *handed to the judge (quest-keeper) — you may still answer*. The deputy answers with `tomAi_answerForUser`; a question's answer reaches the asking turn marked *answered for the user by the judge*. A deputy that does not answer within `collab.deputyPatienceMinutes` gives the ask back to you.
- An ask an agent opened with its own `timeoutMinutes` keeps it: whichever comes first applies, the agent's fallback or the deputy.

```jsonc
// .tom/tom_vscode_extension.json
{ "deputy": { "who": "judge", "afterMinutes": 15 }, "collab": { "deputyPatienceMinutes": 30 } }
```

### The review setting (`review.setting`)

Whether finished work is reviewed (the prompt queue's design, § 4.27): a group whose review is on gets a **review todo** as its last member when its work starts; a single todo whose review is on gets a **review stage** inside its item, after the todo.

- **The values** at each level: `review`, `no_review`, or `default` (the next level decides).
- **The levels, the most specific winning:** the todo's or the group's `review` field, the release todo's in the chain, a running process (its `settings: {review: …}`, at its run's level while its item runs), the run (`runs-by-quest.<quest>.<run>.review` in the queue folder's `queue-settings.yaml`; Make default does not copy it), the quest (`review.setting` in the `config:` section of `config/extension_config.<quest>.yaml`), the workspace (this file's `review.setting`).
- **The built-in default** when no level decides: the groups of a release todo are reviewed, other work not; a wrapper the extension generated around a queued todo not (DP-1102) — a wrapper takes over its todo's own `review` / `no_review` and otherwise follows the process, run, quest and workspace levels, so only the built-in default leaves it unreviewed. A process that reviews in its own steps sets `no_review`; a group or release todo that demands a review explicitly still gets the review todo.
- **Where it shows:** a GROUP or TODO item in the Prompt Queue editor carries the line *review: on, from the release todo*; the queue log names each review todo added or why none was.

```jsonc
// .tom/tom_vscode_extension.json
{ "review": { "setting": "review" } }
```

### The automatic merge (`branches-auto-merge`)

Whether a unit on a branch that ends with it gets its merge step: the **merge todo** appended to a group as its last member, the **merge item** queued after a single todo (the prompt queue's design, § 4.24). A release branch never gets one: the release run merges it at the release step.

- **Where:** the run's queue settings, `runs-by-quest.<quest>.<run>.branches-auto-merge` in the queue folder's `queue-settings.yaml`; `""` or absent means on. There is no quest or workspace level, and Make default does not copy it.
- **A process** switches it for its run while one of its items runs: `settings: {branches: {autoMerge: false}}` in its definition (the process merges in its own way, calling `tomAi_mergeBranch` in its steps); the run's own value is back when the item ends.
- **Branch creation has no switch:** a process that wants no branches declares `revisioning_mode: main`.

```yaml
# queue-settings.yaml in the queue folder (one run's entry)
runs-by-quest:
  my_quest:
    r1:
      branches-auto-merge: false
```

### The work type (`workType`)

Which process runs a run's work: a queued todo (`todo`), a queued prompt (`queuedPrompt`) and a chat prompt (`chatPrompt`), each a process id or `none` (the item runs as a plain prompt).

- **Two levels, no workspace level:** the run's queue settings (`queue-settings.yaml`, `runs.<run>.work-type`; removed with the run, not copied by *Make default*, a top-level `work-type` read as nothing) and the quest's section `workType` of `config/extension_config.<quest>.yaml` (the same on every host). The run's value wins over the quest's; without either, `none`.
- **A queued group** decides the todo work type first: its own `work_type`, else the nearest group up its chain that sets one.
- **What fits:** the todo work type is a `todo-execution` process of input `release-todo`, `group` or `todo`; a queued prompt a `queued-prompt-execution` process — the standard runs take their own category (`planning`, `quest-keeper`, `quest-master`) and a release run's message and event items `release-master`; a chat prompt a `chat-prompt-execution` process. A process whose `revisioning_mode` leaves out the quest's mode does not fit; a value that does not fit is answered as `invalid` and not run.
- **Locked:** a release run (its release start sets its work type for the release's life) and a run following a user-led process (`user-process`).
- **The standard runs** are created with explicit values: their queued prompts their category's default process (the process named like the category), else `none`; their todos and chat prompts `none`.
- **Read and set** with `tomAi_getWorkType` and `tomAi_setWorkType` (`llm_tools.md`); a change of the quest's revisioning mode lists the values it leaves unfitting and clears them once you confirm.

```yaml
# _ai/quests/my_quest/config/extension_config.my_quest.yaml
workType:
  todo: group_flow
  queuedPrompt: none
```

### The remote control (`remoteControl`)

The remote control's settings (the user guide's chapter *The remote control*). They are read from the **user-global file only** (`~/.tom/vscode/tom_vscode_extension.user.yaml`, or where `userConfigPath` puts it), so every window of the machine agrees on the master. The Configuration editor writes them only there; a `remoteControl` key in another layer is ignored and named under the Status Page's Configuration Errors. Every window watches the file: a change reconciles the server (the master starts or stops, a changed port or range restarts the listeners). The Status Page's remote control card edits them with its settings form; **Start** and **Stop** write `enabled`.

| Key | Type | Default | What it does |
| --- | --- | --- | --- |
| `enabled` | boolean | `false` | On or off; written by Start and Stop (also Stop from a remote page). Off: no listener, no lock taken. |
| `startOnStartup` | boolean | `true` | With `enabled` on: the master starts the server by itself when its window starts or reloads; off, it waits for Start. |
| `masterQuest` | string (a quest id) | none | The quest whose window serves. Without one nothing serves. |
| `port` | integer, 1024–65534 | `19400` | The port of every address; port + 1 is the plain route that serves only the certificate authority (`/ca.crt`, `/ca.mobileconfig`). Changing it means adding the page to the home screen and turning notifications on again. |
| `localNetwork` | boolean | `true` | Listeners on the local network addresses; the VPN addresses are served either way. |
| `lanRanges` | list of CIDR ranges | `192.168.0.0/16`, `172.16.0.0/12`, `10.0.0.0/8` | Which interface addresses count as the local network (the VPN ranges taken out). |
| `vpnRanges` | list of CIDR ranges | `10.8.0.0/16` | Which interface addresses count as the fleet VPN. |
| `push.enabled` | boolean | `true` | Push notifications at all. |
| `push.events` | map from push kind to boolean | see below | Which kinds send a push; a kind left out takes its default, an unknown kind is ignored and named. |
| `push.contact` | string, an e-mail address | none | The contact the push services require; without it no push is sent. |

The push kinds: on by default (what waits for you) `question` (a question, picker, tool approval or plan), `mdBrowser` (an MD Browser ask), `processDecision`, `decisionTodo`, `attention` (a Needs attention item), `failed` (a failed queue item or todo), `checkpoint` (a checkpoint or a suggested process); off by default `queueHeld` (the queue held otherwise), `answer`, `message` (a message, a suggested todo, a todo for your action), `runFinished`.

A value the schema refuses (a port of 80, a range that does not parse, a contact without `@`) falls back to its default, else that listener or the push stays off; the card names the key and the problem.

```yaml
remoteControl:
  enabled: true
  masterQuest: al_the_bear
  port: 19400
  lanRanges: [192.168.0.0/16]
  vpnRanges: [10.8.0.0/16]
  push:
    contact: someone@example.org
    events: { runFinished: true }
```

## 8. Example walk-through — a Local LLM on macpro2023 with the new defaults

An Anthropic profile on this Local LLM configuration drives the conversation.
Config (relevant excerpt):

```json
{
  "localLlm": {
    "configurations": [
      {
        "id": "macpro2023-gemma4-26b-omlx",
        "name": "Gemma4:26B on macpro2023 (oMLX)",
        "apiStyle": "openai",
        "ollamaUrl": "http://macpro2023.vpn:8001",
        "model": "Gemma4:26B",
        "temperature": 1,
        "stripThinkingTags": true,
        "maxRounds": 400,
        "historyMode": "trim_and_summary",
        "rawTurnsKept": 4,
        "maxHistoryTokens": 16000,
        "historyMaxChars": 60000,
        "memoryMaxChars": 100000,
        "toolTrailMaxResultChars": 1000,
        "toolTrailKeepRounds": 2,
        "toolsEnabled": true,
        "isDefault": true
      }
    ]
  },
  "compaction": {
    "compactionModel": "anthropic:haiku-5-5-agent",
    "memoryExtractionModel": "anthropic:haiku-5-5-agent",
    "compactionTemplateId": "default-compaction",
    "memoryExtractionTemplateId": "default-memory-extraction",
    "compactionMaxRounds": 40,
    "maxHistoryTokens": 10000,
    "historyMaxChars": 60000,
    "memoryMaxChars": 100000,
    "rawTurnsKept": 4,
    "toolTrailMaxResultChars": 1000,
    "toolTrailKeepRounds": 2,
    "fullTrailMaxTurns": 200,
    "runMemoryExtractionOnCompaction": true
  }
}
```

`compaction.maxHistoryTokens` (10 000) is the history budget of every configuration
that states none — the Anthropic configurations keep it so; this Local LLM
configuration states its own 16 000. Compaction and memory extraction run on
the Haiku 5.5 Agent SDK configuration, whatever the conversation runs on.

### What happens turn by turn

**Turn 1.** User asks `P1`. Prompt sent =
`system + (empty history) + P1`. Model invokes `tomAi_findTextInFiles`
(60 kB result, key `t1`), then `tomAi_readFile` (40 kB, `t2`), then answers.

- After the first tool round, the in-message `tool_result` for `t1` is
  truncated to 1000 chars with a `[Truncated inline view: 1000/61823 chars.
  Full result available via tomAi_readPastToolResult({"key":"t1"})…]` marker.
- After the second tool round, `t1` is now *outside* the
  `toolTrailKeepRounds = 2` window for round 1 but still inside for round 2.
  Round 2's result `t2` is truncated to 1000 chars; round 1's `t1` becomes a
  one-line stub `[Past tool call t1 — tomAi_findTextInFiles(...) — 61823
  chars. Use tomAi_readPastToolResult({"key":"t1"})…]`.
- Both full bodies were written to the session's
  `history/<host>/sessions/<session>/trail/tool_results/t1.json` and `t2.json` on
  tool execution.

**Post-turn 1.** `rawTurns = [P1, A1]` (one pair). No compaction yet because
`1 ≤ rawTurnsKept * 2 = 8`. `compactedSummary` remains empty.

**Turn 5.** `rawTurns` now holds 10 messages. Overflow = the 2 oldest
(`P1`, `A1`). The handler calls `runIncrementalCompaction` with
`existingSummary = (empty)`, `lastTurn = [P1, A1]`. The compactor LLM rewrites
the `compactedSummary` to integrate that exchange.

**Turn 6.** Outgoing history =
`[compactedSummary-as-synth-pair, P2, A2, P3, A3, P4, A4, P5, A5]`. The summary
is bounded by `historyMaxChars`. Raw turns are bounded by `rawTurnsKept * 2`.
Within the current turn the tool trail policy is applied to every tool round
as in turn 1.

### Diagnostic

Every round's payload is in the session's raw trail
(`history/<host>/sessions/<session>/trail/*_payload_*.payload.md`), with the tool-trail
keys (`t12`, …) in its stub lines; the same keys name the files in
`trail/tool_results/` and are what `tomAi_readPastToolResult({"key":"t12"})`
takes. The Tom AI Local Log channel logs each request to the endpoint, with its
timing and any busy-backend retry.

---

## 9. Quick troubleshooting

When a Local LLM call still hits the context limit:

1. **Check the payload** in the session's raw trail for a long compacted
   summary or a large tool result. The summary grows up to `historyMaxChars`;
   if yours is set very high (e.g. 60k) you can tighten it.
2. **Lower `toolTrailKeepRounds`** to `1` (or `0` — older rounds become stubs
   immediately). The first inline round is still truncated to
   `toolTrailMaxResultChars` so even one round can't blow the window.
3. **Lower `toolTrailMaxResultChars`** to e.g. 500.
4. **Lower `rawTurnsKept`** so older turns roll into the summary faster.
5. **Inspect the disk store** at the session's
   `history/<host>/sessions/<session>/trail/tool_results/` to
   confirm full bodies are being persisted. If they are missing,
   `tomAi_readPastToolResult` falls back to "no key" and the model loses
   recovery — but the in-message stub still contains enough context
   (tool name + input summary + size) to retry the original call.

---

## 10. Glossary

- **Configuration** — a named backend entry under
  `localLlm.configurations[]` or `anthropic.configurations[]`. May override
  any compaction-level cap.
- **Profile** — a system-prompt overlay that binds to a configuration.
- **History** — the inter-turn user/assistant message list. On `trim_and_summary`
  this is split into a running `compactedSummary` (string) plus a small
  `rawTurns` array of recent verbatim pairs.
- **Tool trail** — the in-turn `tool_use` / `tool_result` pairs. Bounded by
  `toolTrailKeepRounds` (inline window) and `toolTrailMaxResultChars`
  (per-result cap). Stubbed entries are recoverable by key via
  `tomAi_readPastToolResult`, which now reads from disk too.
- **Compaction** — running an LLM to rewrite older raw turns into the
  `compactedSummary`. Driven by the template selected by
  `compactionTemplateId`. Runs every turn that overflows the raw-turn budget.

---

## 11. Telegram — per-quest configuration location

The Telegram remote-control / notification channel is configured **per quest**,
not in the central `.tom/tom_vscode_extension.json`. Its settings are owned by
`extensionConfigStore.ts` (read/written via `telegram-config.ts`) and split
across two consolidated per-quest files by whether the value is host-invariant:

| File | Scope | Telegram keys |
| --- | --- | --- |
| `_ai/quests/{quest}/config/extension_config.{quest}.yaml` | machine-INDEPENDENT | `allowedUserIds`, `defaultChatId`, `pollIntervalMs` |
| `_ai/quests/{quest}/config/extension_config.{hostSlug}.{quest}.yaml` | machine-SPECIFIC | `enabled`, `autostart`, `botTokenEnv` |

The raw bot token is **never persisted** — it is resolved at load time from
`process.env[botTokenEnv]`. Telegram allows only **one `getUpdates` consumer per
bot token**, so each quest needs its own bot. Full command reference, the
live-conversation forwarder, the Status Page section, and the one-receiver
constraint are documented in **[`telegram_integration.md`](telegram_integration.md)**.

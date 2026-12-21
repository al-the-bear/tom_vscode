# Prompt Queue and Timed Requests

Two interrelated features for automating and scheduling AI prompts:

| Feature | Handler / Manager | UI entry |
| --- | --- | --- |
| Prompt Queue | [promptQueueManager.ts](../src/managers/promptQueueManager.ts) + [queueEditor-handler.ts](../src/handlers/queueEditor-handler.ts) | `@CHAT` ANTHROPIC/LLM panel → "Add to Queue" / "Open Queue Editor" |
| Timed Requests | [timerEngine.ts](../src/managers/timerEngine.ts) + dedicated panel in `@WS` | Timed Requests tab in `@WS` |

---

## 1. Prompt Queue

### Prompt Queue overview

The queue is a **strictly sequential, ordered list** of `QueuedPrompt` items. One item is `'sending'` at a time; the next `'pending'` item only starts once the current one reaches `'sent'` or `'error'`. Every item is sent through the Anthropic handler, with the profile it resolves to.

### Storage

Each item is a separate YAML file in the queue folder — `_ai/queue/` by default, or the folder the `tomAi.queueFolder` setting names: `<hostname>_<workspace>_<yymmdd_hhmmss>_<quest>.<type>.entry.queue.yaml` (the host and workspace prefix keeps windows and machines from colliding). Queue settings live in `queue-settings.yaml` in the same folder. Managed by `queueFileStorage.ts` via VS Code `FileSystemWatcher`; changes propagate across windows in real time.

**Important:** `_reloadFromDisk()` is debounced (300 ms) and skips entirely while any item has `status === 'sending'`. This prevents the watcher from replacing in-memory item references during an async Anthropic dispatch (which would stall the queue permanently).

### Item lifecycle

```text
staged → pending → sending → sent
                            → error
```

- `staged` — item exists but is not yet in the active run (held by the user).
- `pending` — queued and waiting for the item ahead to finish.
- `sending` — currently dispatching (awaiting the Anthropic handler). Shown as **`SENDING <KIND> (PAUSED)`** in the editor (status and kind in one label, e.g. `SENDING TODO (PAUSED)`) when the item is mid-flight but auto-send was turned off (see pause/resume below).
- `sent` — all stages complete; `answerText` holds the answer.
- `error` — dispatch failed; `error` field holds the message; **auto-send is flipped off** so the failure doesn't cascade into the following pending items.

### Pause / resume and error handling

**Who switched it.** Every switch of a run's auto-send names its source (`setRunAutoSend(run, on, source)`, `setRunQueueSettings(run, patch, source)`): the Tom Prompt Queue log writes `Run <run>: autoSend=false (<source>)` — the Prompt Queue editor's button, Telegram, a control item (its id and lane, and who queued it), the release controls, the Status Page, the `_ai` format check, lane creation, the queue itself. Switching it off while an item of the run is sending also writes a USER NOTIFICATIONS entry *Run `<run>` paused: `<source>`*, saying the running item finishes and the next one waits; a switch made and undone within one call (`transient`, the release manual lane while it queues its lane) only logs.

The queue preserves the in-flight cursor (`repeatIndex` per stage,
`followUpIndex`) across pauses, errors, and window reloads, so it always
resumes from the interrupted repetition rather than restarting the item or
skipping a rep.

- **Pause finishes the current rep, then holds.** Turning auto-send off lets the
  in-flight repetition complete (`DispatchOutcome = 'done' | 'paused'`);
  the item stays `'sending'` with its counters intact and the editor shows
  `SENDING <KIND> (PAUSED)`. The first dispatch of an item is always allowed even with
  auto-send off, so an explicit "Send" is never blocked.
- **Resume** continues from the persisted cursor — re-enabling auto-send
  re-enters the paused item before starting the next one.
- **Error → auto-send off.** A failed dispatch stamps `error` (plus an optional
  classified `warning`), leaves the item at the front, and disables auto-send
  unconditionally (rate-limit / quota / overload failures almost always recur).
  The per-item **"Resend"** button is replaced by **"Set to Pending"** while
  errored.
- **Resend** replays the errored rep's frozen text without touching counters;
  **"Set to Pending"** resets to `'pending'` and rolls the interrupted-stage
  counter back by one so the retry re-runs that exact rep; **"Retry All Errors"**
  re-enables auto-send before draining.

Full mechanics (pure helpers `itemHasInFlightProgress` / `applyErrorTransition` /
`applyResetToPending` in `queueErrorTransitions.ts`, the `_markItemError` /
`_resumePausedSendingItem` / `resendLastPrompt` manager hooks, and the
`move(id, 'front')` "Send next" affordance) are documented in
[multi_transport_prompt_queue_revised.md §4.18](../doc/multi_transport_prompt_queue_revised.md).

### Transport

Every item, pre-prompt and follow-up stage is sent through the Anthropic handler (`transport: 'anthropic'`); which API runs — direct, Agent SDK, VS Code LM or a Local LLM — follows from the configuration of the profile the stage resolves to.

1. `_buildExpandedText()` applies the named template (from the one store, `anthropic.userMessageTemplates`).
2. `dispatchStage()` resolves `(profile, configuration)` via `resolveAnthropicTargets`, coerces `toolApprovalMode = 'never'`, calls `AnthropicHandler.instance.sendMessage()` and awaits the answer text.
3. The answer is stored as `answerText` on the item (or on the stage), and the dispatch loop goes on with the next stage; a dispatch always completes inline.

**Pre-prompt context propagation.** The Anthropic handler appends each turn to `rawTurns` / `compactedSummary` within the handler's session state. A pre-prompt's answer is therefore automatically visible to the main prompt without any queue-level stitching — the user writes them as natural consecutive prompts.

### Stage resolution — three tiers

For every stage (pre-prompt / main / follow-up), the profile resolves as:

```text
stage profile  →  item profile  →  session's profile  →  the run's default profile
```

and the configuration as the stage's, else the item's, else the run's default configuration, else the profile's own. `resolveStageTransport()` inside `promptQueueManager.ts` applies this chain before `dispatchStage()` sends.

### Queue YAML fields

Per-item (and per-stage) fields:

```yaml
transport: anthropic
template: my-template-name
repeat-count: 3
anthropic-profile-id: software-engineer
anthropic-config-id: claude-sonnet-46   # Anthropic OR Local LLM config id
answer-text: "…captured response…"      # written by dispatcher on success
```

A run's defaults in `queue-settings.yaml`:

```yaml
default-anthropic-profile-id: software-engineer
default-anthropic-config-id: claude-sonnet-46
```

All fields are optional.

### Queue editor (`queueEditor-handler.ts`)

The queue editor webview (opened via "Open Queue Editor") provides:

**Header row — the run's defaults.** A context bar showing the defaults the run's items take: Model (the Anthropic profile), Session and Template. Each value is a link that opens a VS Code picker; a change updates `queue-settings.yaml`.

**Per-item rows.** Each item shows:

- Status badge, prompt preview, repeat count, template name.
- Its profile: a chip with the profile's name when it has one of its own, else an icon button naming the profile it runs with; a click opens the profile picker.
- A **gear icon** (staged items) → VS Code QuickPick: profile (or "Inherit (queue default)") → configuration → session. Selecting "Inherit" clears the item's profile and configuration so it falls through to the run's default.
- Answer text preview (truncated + expand button) when `answerText` is present, with the two markdown preview buttons (`.qe-md-btn`: the overlay of `media/shared/mdOverlay.js` after the host's `renderMarkdown`, or `openMarkdownPreview` in the editor area).

**Per-stage overrides.** Pre-prompt and follow-up rows each have their own gear icon → the same profile → configuration QuickPick with "Inherit from item" as the inherit option.

**Auto-approve warning.** The Add form carries a notice beside its Profile select:

> ⚠️ Queue runs auto-approve every tool call — the profile's approval setting is ignored.

**Template dropdown.** Lists the one template store (the user-message templates).

**Recent Prompts.** The history icon of the first context bar posts `openRecentPrompts`; the host opens the Recent Prompts panel (`recentPromptsPanel-handler.ts`, `tomAi.editor.recentPrompts`, page `media/recentPromptsPanel/`). It shows the last 100 prompts of the quest's queue from the items the manager holds (the sent history included): `utils/recentPrompts.ts` counts pre-prompts and follow-ups by their `repeatIndex`, the main stage per iteration (`walkedTodos` / `repetitionAnswers` keys for a walk, `iterationSeq` / `repeatIndex` for a repetition) with a walk iteration's continuations (`repetitionAnswers[].continuations`, answers from `earlier`), and a chat send as one prompt. Only `lastDispatched` holds an expanded text; the other prompts show the text as queued. Rows newest first by the last dispatch; the row crossing the limit keeps its newest prompts. The page redraws on `onDidChange` (debounced) and keeps its expansions in the webview state; Markdown goes through the host's `renderMarkdown` → `markdownHtml` into `media/shared/mdOverlay.js`.

**Add form.** A **Profile** select: a profile for the new item, or `(default profile)` — the default profile of its run.

### Queue tools

Queue MCP tools for AI agents:

| Tool | Purpose |
| --- | --- |
| `tomAi_addQueueItem` | Stage a main prompt |
| `tomAi_updateQueueItem` | Patch fields of an existing item |
| `tomAi_removeQueueItem` | Delete an item |
| `tomAi_addQueuePrePrompt` | Add a pre-prompt stage |
| `tomAi_updateQueuePrePrompt` | Patch a pre-prompt |
| `tomAi_removeQueuePrePrompt` | Delete a pre-prompt |
| `tomAi_addQueueFollowUp` | Add a follow-up stage |
| `tomAi_updateQueueFollowUp` | Patch a follow-up |
| `tomAi_removeQueueFollowUp` | Delete a follow-up |
| `tomAi_listQueue` | List all items with full fields |
| `tomAi_setQueueItemStatus` | Force-set item status |
| `tomAi_sendQueuedPrompt` | Force-send a specific item |
| `tomAi_addQueueFollowUp` | Add follow-up to existing item |

Add/update tools accept `anthropicProfileId` and `anthropicConfigId` (`transport` accepts only `anthropic` and may be left out). `tomAi_listQueue` returns them.

---

## 2. Timed Requests

### Timed Requests overview

The **Timed Requests** panel (in `@WS`) manages `TimedRequest` entries that fire prompts on a schedule. The `TimerEngine` (singleton, `src/managers/timerEngine.ts`) checks entries every 30 s and dispatches due items.

### `TimedRequest` schema

The types are in [timedStore.ts](../src/utils/timedStore.ts), the group rules in [timerGroups.ts](../src/utils/timerGroups.ts).

```ts
interface TimedRequest {
    id: string;
    kind?: 'prompt' | 'repeated-todos' | 'heartbeat' | 'phase-hold-recheck' | 'quiet-check'; // prompt (default) queues its prompt; the others run the extension's handler
    run: string;                 // the lane of the quest the prompt is queued in (default `default`)
    session?: string;            // the named session it runs in; unset: the run's queue default
    process?: string;            // the process the prompt belongs to (recorded, shown)
    group?: string;              // the timer group it belongs to
    owner?: TimerOwner;          // who made it: {kind: user | extension | quest-keeper | release | todo, id?}
    enabled: boolean;
    template: string;            // a template of the one store, or `(None)`
    originalText: string;        // the prompt text to send
    scheduleMode: 'interval' | 'scheduled';
    intervalMinutes?: number;    // used when mode === 'interval'
    intervalWeekdays?: number[]; // interval mode: the days it fires on (empty: every day)
    scheduledTimes?: ScheduledTime[];  // used when mode === 'scheduled'
    sendMaximum?: number;        // auto-pause after N sends (interval mode)
    sentCount?: number;          // incremented on each fire
    lastSentAt?: string;         // ISO timestamp of last fire
    lastSlotAt?: string;         // the last slot handled, fired or skipped
    lastSkippedAt?: string;      // the last slot that queued nothing ...
    lastSkipReason?: 'run paused' | 'missed' | 'in flight' | 'nothing new'; // ... and why
    status: 'active' | 'paused' | 'completed';
}

interface TimerGroup {
    name: string;                // e.g. `quest-keeper`, `release/<product>@<version>`
    system: boolean;             // fires regardless of the global switch and the global time slots
    enabled: boolean;            // the group's own switch
    owner?: TimerOwner;
}
```

### Targets and timer groups

- **The target.** An entry fires into its quest's run `run`, in `session` when given. Each window's timer holds only its own quest's entries (the store file is per host and quest) and fires them into its own lanes.
- **Timer groups.** The groups the extension makes — the quest keeper's heartbeat, a release run's timers (owner kind `release`, group `release/<product>@<version>`, created by the release start and removed at the release's end or withdrawal; below) — are **system groups**: their entries fire with the global switch `timerActivated` off and outside the global time slots, and their own switch stops them. Another group's entries need the global switch, the global slots and their group's switch. Switching a group off removes its entries' waiting items; removing a group removes its entries with their waiting items.
- **Slots that do not fire.** A slot due while the target run is paused (its auto-send off) is skipped and nothing is queued for later. A slot missed while the window was closed or asleep — the latest interval slot passed more than two minutes ago (`MISSED_SLOT_GRACE_MS`) — is skipped; a scheduled time fires only in its own minute, so a passed one is never caught up. A slot due while the entry's previous item still waits is dropped. Each is recorded on the entry (`lastSkippedAt`, `lastSkipReason`, `lastSlotAt`) and the next slot comes on the entry's schedule.
- **The gate**, in order: the entry's switch; its group's switch; a system group fires; otherwise the global switch and the global time slots.

### The quest keeper's heartbeat

The heartbeat is a timed request kind of its own (`kind: heartbeat`, [questKeeperHeartbeat.ts](../src/services/questKeeperHeartbeat.ts), live in [questKeeperHeartbeatLive.ts](../src/services/questKeeperHeartbeatLive.ts)):

- **The entries:** the system timer group `quest-keeper` (owner `quest-keeper`) with two `scheduled` entries, 12:30 and 21:00 by default, target run `quest-keeper`, session `default@quest-keeper`. The engine passes the gates (the group's switch; a system group fires with the global switch off and outside the global slots), the paused-run and missed-slot skips, then calls the kind's handler (`TimerEngine.setKindHandler`): `queued` counts as sent; `nothing new` and `in flight` are recorded as the slot's skip reason.
- **Nothing new:** the handler compares the quest's host trail and `*.todo.yaml` files (size and modification time) with what they were after the last heartbeat; unchanged, it queues nothing and does not read the informed session in. The base is taken when the window starts on a host without one, and again when a heartbeat is done, so its own turn is no news.
- **The prompt:** `questKeeperHeartbeat.prompt` (else the built-in template) with `${quest}` and `${heartbeatSessions}`, then the status check the extension computes: open decisions, blocked todos, todos cancelled since the last heartbeat, stuck queue items (in error, interrupted, or sending for more than six hours). It is queued as a keeper item (`keeperKind: heartbeat`) behind what the lane holds; a compaction of the informed session follows it.
- **After it:** every session's live trail is trimmed back to its base (the trail keeps up to 40 extra blocks while the group is on).
- **Setup:** written once per quest — by `@T: Create New Quest` into the new quest's store file, else by the window at start — with the marker `questKeeperHeartbeatSetup` in the quest's machine configuration; a group you deleted stays deleted.
- **Heartbeat now:** the control item `heartbeat` and the ANTHROPIC/LLM panel's ♥ button, without the nothing-new skip.

### The what-changed prompts

Not a timed request but the quest keeper's other input, beside the heartbeat ([whatChanged.ts](../src/services/whatChanged.ts), live in [whatChangedLive.ts](../src/handlers/whatChangedLive.ts)): an event queues a **what-changed prompt**, an item of the informed session (`keeperKind: what-changed`) at the front of the hidden `quest-keeper` lane, asking for a one-line acknowledgement.

- **Combined:** while one waits (pending, not yet sending) a new event is added to it instead of queuing another; the items based on the informed session wait for it, and a compaction follows it.
- **The triggers** (`questKeeperNotifications`): `finishedTodo` (on), `finishedGroup` (off), `releasePhaseFinished` (on), `releaseTagged` (on), `merge` (off), `enabled` for all; a running process's `settings.whatChanged` overrides them for the events of its run. A todo of a process step's own walk (`processItem`) sends nothing alone: the walk's end sends one prompt listing them.
- **Which quests:** a todo, a group and a release phase reach their own quest (another quest's through its inbox); a merge and a tag also every quest whose default resources name the repository.
- **Not here:** flow-status changes and dependency events go to the release's `release_master` (the event routing), never to the quest keeper.

### The release's timer group and the release master's watch

Each release running in a window has the system timer group `release/<product>@<version>` (owner `{kind: release, id: <product>@<version>}`, [releaseWatch.ts](../src/services/releaseWatch.ts), live in [releaseWatchLive.ts](../src/tools/releaseWatchLive.ts)):

- **The entries:** `quiet-check` every minute into the release's lane `rel-<product>-<x>_<y>_<z>`, and, while a release phase todo of the release runs in the process way, `phase-hold-recheck` every 5 minutes (it looks at the phase holds again and queues nothing). `ensureReleaseTimerGroup` writes them (the release start calls it); `reconcileReleaseTimerGroups` writes the group of every release of the window whose release todo still runs and removes the group of a release that completed, was withdrawn, reset or deleted, at activation and on every todo-file change.
- **A `quiet-check` slot:** the release's snapshot (its release todo's state, the `PRM`'s dependency changes, the release lane's stale leases, the windows of the quests holding open members, the prompts running in its lanes, the release master's open exchanges) is compared with the last one ([releaseWatch.ts](../src/utils/releaseWatch.ts), pure). What it raises goes to the release master as event items, each once: a release phase finished, a dependency deadline at risk (`byContract` before Phase 4, `byImplementation` before Phase 7, from the phase before; a date within seven days), a stale lease, a window gone.
- **The quiet check:** after `releaseMaster.quietCheckMinutes` (default 10, `0` off; a running process's setting of the same name wins over the configuration, quest over workspace) without an item for the release master in its lane, a **check item** (`agentMessage.kind: check`, run as `release_master`): one `tomAi_getReleaseState {release, since}` call, then act or end. Not queued behind an item in error, while a check still waits (`in flight`), or when nothing is new and nothing overdue (`nothing new`, one line in the notification log). Overdue: a prompt running over an hour, a hold or Wait unchanged two hours, an exchange unanswered 30 minutes.
- **Compaction:** the tenth check asks for a `## Summary`; the check after it clears the session `default@<lane>` and starts it again from that summary.

### Schedule modes

**Interval mode.** Fires every `intervalMinutes` minutes after its last slot (`lastSlotAt`, else `lastSentAt`); an entry that never fired fires at once. Auto-pauses when `sentCount >= sendMaximum` (if set). Useful for periodic check-ins or status polls.

**Scheduled mode.** Fires at specific `ScheduledTime` slots. Each slot has a `time` (`HH:MM`), an optional `date` (`YYYY-MM-DD`) and optional `weekdays` (0 = Sunday … 6 = Saturday; absent or empty means every day). A slot without a date fires daily at its time on the days its weekdays allow; a slot with a date is a one-shot that fires on that date only. When every slot of an entry is dated and all of them have passed, the entry completes.

### Dispatch

A due timed request is enqueued into the prompt queue as a `pending` item of type `timed`, in its run and session, and runs there with that run's default profile (an entry carries no profile of its own). It is an automatic item: staged while the workspace is silenced. Its `template` is the entry's template (the one store, `config.anthropic.userMessageTemplates`; `(None)` without one), applied to `originalText` like any item's. The item names its entry in `timedEntryId` (entry file meta: `type: timed`, `timed-entry-id`; `src/utils/timedQueueItems.ts`): the engine skips an entry that still has a staged, pending or sending item, and pausing an entry removes its staged and pending items. An entry file of an earlier build, which marked the item by the template `timed:<entry id>`, reads as a timed item of that entry with no template.

### Persistence

Stored in the panel storage folder (`_ai/local/` by default, or the folder the `tomAi.panelStoragePath` setting names) as `<hostname>_<quest>.timed.yaml`, alongside a `timerActivated` flag, the timer `groups` and optional `schedule` slots (global schedule overrides), with `$schema` pointing at `.tom/json-schema/panels/timed.schema.json` relative to that folder. Managed by `panelYamlStore.ts`.

### Timed request tools

| Tool | Purpose |
| --- | --- |
| `tomAi_listTimedRequests` | List the timed requests and the timer groups; `group`: one group |
| `tomAi_addTimedRequest` | Create a new entry, with its target, group and owner |
| `tomAi_updateTimedRequest` | Patch an existing entry |
| `tomAi_removeTimedRequest` | Delete an entry, or a whole timer group with `group` |
| `tomAi_setTimerEngineState` | Enable or disable the timer engine globally, or a timer group's own switch with `group` |

Every one takes `quest`: another quest's timed requests, through that quest's window when one is open on this machine (the window request `timedRequest`, carried out by its timer), else in its store file ([timedQuestRouting.ts](../src/tools/timedQuestRouting.ts)). The answer adds `quest` and `via`.

**The editor.** The Timed Requests editor lists the timer groups above the entries, each with its own switch, the system mark and its owner; each entry shows its target (run, session, process), its group with the system mark, its owner and its last skipped slot, and has the target and group fields.

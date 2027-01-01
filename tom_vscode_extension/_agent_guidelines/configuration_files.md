# Configuration files

The files the extension reads its configuration from, where each lives, and which code owns it.

## 1. The files

| File | Purpose |
| --- | --- |
| `src/config/tom_vscode_extension.schema.json` | JSON Schema for the on-disk extension config. |
| `src/utils/sendToChatConfig.ts` | TypeScript shape of `SendToChatConfig`. Must stay in sync with the JSON schema. |
| `.tom/tom_vscode_extension.json` (the root's) | The active config consumed at runtime, read and written at the root of the Tom workspace: the window's layout (`utils/workspaceLayout.ts`) takes the first folder as the workspace folder and the nearest folder above it with `.tom/tom_root.yaml` as the root; `tomAi.layout.*` settings override it. |
| User-global overlay | Fallback-compatible overlay — a user-scope copy of the same shape that supplies defaults when the workspace omits a key. |
| The read order | Compiled defaults < user-global < the root's file < the workspace folder's file < the quest's `config:` < this host's quest `config:`, merged deep (objects key by key, arrays and scalars replace; `utils/tomAiConfiguration.ts`). The compaction models stay the workspace's (left out of the quest layer). |
| The layer model | `utils/configLayerModel.ts` with `TomAiConfiguration.layers()` / `describeLayers()` / `writeLayer()`: every key's value per layer, the winner, overridden or not; take over / set / remove into one chosen layer's file (the workspace file created on first write); `updateSection(key, value, layer)` saves into a picked layer, the root's file by default. |
| `_ai/quests/{questId}/config/extension_config.{questId}.yaml` (per-quest, machine-INDEPENDENT) | Consolidated per-quest settings that are the same on every host: telegram settings (`allowedUserIds`, `defaultChatId`, `pollIntervalMs`) MCP server settings (`mcpServer`: `enabled`, `host`, `basePort`, `apiKeyEnv`, `allowWriteWithoutAuth`, `toolsEnabled`, `enabledTools`) and the quest default of the aspect guidelines (`aspectGuidelines`: aspect → choice, a list, or `remove`). Section document — each subsystem owns one top-level key. The section `config:` is the **quest layer**: any key of `tom_vscode_extension.json` for this quest, merged after the workspace layer (`utils/questConfigLayer.ts`; e.g. `config.compaction`). |
| `_ai/quests/{questId}/config/extension_config.{hostSlug}.{questId}.yaml` (per-quest, machine-SPECIFIC) | Consolidated per-host settings: the quest keeper's heartbeat setup marker (`questKeeperHeartbeatSetup`), telegram machine bits (`enabled`, `autostart`, `botTokenEnv`), and CLI/MCP server autostart (`cliServer.autostart`, `mcpServer.autostart`). Host-scoped because the `_ai` clone is symlinked/synced across the fleet. Its section `config:` is the **quest-host layer**, merged after the quest file's. |

Both `config/extension_config.*.yaml` files are owned by `src/managers/extensionConfigStore.ts` (section-scoped reads/writes preserve unknown sections; every write under the file's lock, re-read there, written atomically). The quest layer is written with `setQuestConfigKey` / `updateQuestConfigOverlay`. A single-purpose `telegram.{questId}.json` of an older build, and an older top-level `compaction` section, are migrated into them on first access (`migrateQuestExtensionConfig`; the compaction section into `config.compaction`). Telegram is read/written by every consumer via `src/handlers/telegram-config.ts`; the resolved `botToken` is never persisted (derived from `botTokenEnv` at load). One constraint: **one `getUpdates` consumer per bot token** — a second poller on the same token gets HTTP 409, so each quest needs its own bot.

### The remote control: user-global only

The section `remoteControl` (the remote control's settings, `utils/remoteControlSettings.ts`) is read from the **user-global layer alone**, through the layer model (`TomAiConfiguration.layers()`), never from the merged value: the master quest must be the same for every window, and a quest layer naming another master would start a second server.

- **Writes:** the layer model refuses a `remoteControl` key in any other layer, with the reason (`utils/configLayerModel.ts` `layerWriteRefusal`); the Configuration editor's section *Remote control* has only its user-global column writable; the Status Page card's Save, Start and Stop write the user-global file.
- **Hand edits elsewhere** are ignored and listed under the Status Page's Configuration Errors (`remoteKeysOutsideUserGlobal`).
- **Every window watches** the user-global file (`handlers/remoteServer-handler.ts`, debounced 300 ms) and reconciles the server on a change.
- The keys and their defaults: `doc/llm_configuration.md`, *The remote control*.

## 2. The release and collaboration keys

Where each key of the release and collaboration mechanisms is written, at which levels, and the module that resolves it (the user-facing reference: `doc/llm_configuration.md`; how they work together: `doc/releases_and_collaboration.md`). "Queue settings" is `runs-by-quest.<quest>.<run>.<key>` in the queue folder's `queue-settings.yaml` (`utils/runQueueSettings.ts`); "quest `config:`" is the quest layer of `extension_config.<quest>.yaml`; "quest top level" a key of its own beside the sections (`managers/extensionConfigStore.ts`).

| Key | Run (queue settings) | Quest | Workspace (`tom_vscode_extension.json`) | Resolved by |
| --- | --- | --- | --- | --- |
| `revisioning_mode` | — | top level | — | `utils/revisioningMode.ts`, `services/revisioningModeService.ts` (the unit's mode: release todo, group, todo, quest, `main`) |
| work type | `work-type` `{todo, queuedPrompt, chatPrompt}` | section `workType` | — | `utils/workType.ts` (locked for release lanes) |
| `defaultResources` | — | top level | — | `utils/defaultResources.ts` |
| `deputy` `{who, afterMinutes}` | `deputy` | section `deputy` | `deputy` | `utils/deputySetting.ts`, `utils/processDeputy.ts` |
| `review.setting` | `review` | `config:` | yes | `utils/reviewSetting.ts` (todo, group, release todo and a running process above the run) |
| `leases.enabled` | `leases` (`on`, `off`, `inherit`) | `config:` | yes | `utils/leasePolicy.ts` |
| `branches-auto-merge` | yes (default on) | — | — | `utils/runQueueSettings.ts` |
| `hidden` | yes (the standard runs besides `default` hidden when unset) | — | — | `utils/runQueueSettings.ts` |
| `collab.deputyPatienceMinutes`, `collab.reminderMinutes` | — | — | yes | `utils/processDeputy.ts`, the agent message delivery |
| `releaseMaster.quietCheckMinutes` | — | `config:` | yes | `services/releaseWatch.ts` |
| `questKeeperHeartbeat.prompt` | — | `config:` | yes | `services/questKeeperHeartbeat.ts` (the setup marker `questKeeperHeartbeatSetup` in the host file) |
| `questKeeperNotifications` | — | `config:` | yes | `services/whatChanged.ts` |
| the profile: `default-anthropic-profile-id` / `anthropic.defaultProfileId` | `default-anthropic-profile-id` (the run's own; `''` = follows the quest default) | `config:` `anthropic.defaultProfileId` (the quest default) | `anthropic.defaultProfileId`, else `profiles[].isDefault` | `utils/sessionSpecs.ts` `resolveProfileChoice` (stage > item > pinned session > run > quest default > workspace default), `services/profileSwitch.ts` (*Switch profile for the quest*) |
| `todoBlocking.versionCheckMinutes` | — | `config:` | yes (default 15) | `services/versionBlockCheck.ts` |

- **A running process** sets several of them at the run level while its item runs (`settings` of its definition: `review`, `leases`, `branches.autoMerge`, `whatChanged`, `releaseMaster.quietCheckMinutes`, `deputy: user`; `utils/processSettings.ts`, `services/processSettingsRuntime.ts`); a switch without a registered applier is inert.
- **Outside the extension configuration:** a quest's `products` and `issue_intake` are in its `quest.yaml` (`utils/questProducts.ts`, `utils/issueIntake.ts`); the VS Code setting `tomAi.releases.statusBar` switches the releases-need-you status bar item.

## 3. Changing the shape

When changing the configuration shape, update **both** the schema and `sendToChatConfig.ts` in lockstep so the editor UI and the runtime types stay aligned.

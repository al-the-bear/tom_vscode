# Standalone MCP Server

The extension can publish its shared tool registry as a real [Model Context Protocol](https://modelcontextprotocol.io) server over HTTP, so **external** MCP clients (Claude Desktop, other agents/editors, CLI tools) can call the same tools the in-editor LLM panels use. Full design record: `_ai/quests/vscode_extension/mcp_server_implementation_plan.md`. The other direction — the extension as an MCP **client** of the servers Claude Code is configured with — is [llm_tools.md §4.11c](llm_tools.md#411c-tools-of-external-mcp-servers).

## 1. Two surfaces, one registry

The extension exposes its tools through two independent MCP surfaces. They share the tool registry but nothing else — different lifecycle, auth, and tool selection:

| Surface | Where it runs | Who reaches it | Built by |
| --- | --- | --- | --- |
| **In-SDK MCP** (Anthropic Agent SDK) | In-process, for the ANTHROPIC/LLM panel's `agentSdk` transport | The local Claude agent only | `agent-sdk-transport.ts:buildMcpServer` (`createSdkMcpServer`) |
| **Standalone MCP server** (this doc) | A Streamable-HTTP listener bound to a TCP port | Any external MCP client on the host / VPN | `mcpServer-handler.ts:buildToolMcpServer` (`@modelcontextprotocol/sdk`) |

The standalone server is also **separate from the scripting-API / CLI bridge**: it has its own tool picker (not a chat profile), its own inbound API key, and its own start/stop lifecycle.

> **Security is enforced in the extension, never in any Dart/CLI client.** The effective tool set for every request is resolved server-side from the configured allow-list narrowed by the inbound auth decision. A client cannot widen its own access.

## 2. Enable it

The server is **off by default**. Turn it on from the **Status Page → MCP Server**
card, or edit the per-quest config directly. The settings live in the
**machine-INDEPENDENT** `_ai/quests/{quest}/config/extension_config.{quest}.yaml` under a
top-level `mcpServer` section (owned by `extensionConfigStore.ts`) — *not* in the
central `.tom/tom_vscode_extension.json`. The one exception is `autostart`, which
is **machine-SPECIFIC** and lives in the per-host
`config/extension_config.{hostSlug}.{quest}.yaml` `mcpServer.autostart` key.

```yaml
# config/extension_config.{quest}.yaml  (machine-independent)
mcpServer:
  enabled: true
  host: 0.0.0.0
  basePort: 19920
  apiKeyEnv: TOM_MCP_KEY
  allowWriteWithoutAuth: false
  toolsMode: all
  toolsEnabled: true
  enabledTools: []

# config/extension_config.{hostSlug}.{quest}.yaml  (machine-specific)
mcpServer:
  autostart: true
```

The fields are read in layers: the defaults, the quest file's `mcpServer` section, then this host's — a
field other than `autostart` set in the host file wins over the quest file's, so one machine can bind
another address or port. The configuration editor (`tomAi.configurationEditor`) shows every field per layer in
its section *MCP server (the quest's files)* and writes a field into the layer picked (Quest or Quest, this
host); `autostart` is refused in the quest layer.

Legacy `mcpServer` blocks in `.tom/tom_vscode_extension.json` are migrated into
these files once, on first access (`migrateQuestExtensionConfig`).

All fields are optional; `getMcpServerSettings` applies the defaults below.

| Field | Type | Default | Meaning |
| --- | --- | --- | --- |
| `enabled` | boolean | `false` | Master on/off switch. |
| `autostart` | boolean | `false` | Start on extension activation (only when `enabled`). Machine-specific (per-host file). |
| `host` | string | `0.0.0.0` | Bind address. `0.0.0.0` listens on every interface, but a client without the key is served only from this machine and the networks of `keylessNetworks` (§4.1); use `127.0.0.1` to keep it host-local. |
| `basePort` | number | `19920` | First port to try. The server probes **upward** to the first free port (clear of the CLI bridge's `19900`). |
| `apiKeyEnv` | string | `""` | **Name** of the env var holding the expected inbound bearer token — never the secret itself. Empty ⇒ no auth configured. |
| `allowWriteWithoutAuth` | boolean | `false` | When `true`, unauthenticated clients also get the write tools. **Read the security note in §5 first.** |
| `keylessNetworks` | string[] | the configuration's `mcpServer.keylessNetworks`, else `[]` | The networks (CIDR ranges such as a VPN's `10.0.0.0/16`, or single addresses, IPv4 or IPv6) a client **without** the key is served from besides this machine (§4.1). Usually set once for every quest in the layered configuration (`.tom/tom_vscode_extension.json`, key `mcpServer.keylessNetworks`; Tom AI Configuration editor, *MCP server (every quest)*); a quest's own list here replaces it (an empty one too). The card does not edit it and keeps it when it saves. |
| `toolsMode` | `all` \| `readonly` \| `custom` | derived | Which tools are offered: every tool; the read-only tools of the registry **as it is at each start**; or `enabledTools`. Absent (a config saved before the key existed): derived from `toolsEnabled` / `enabledTools`, see §2.1. |
| `toolsEnabled` | boolean | `true` | Without `toolsMode`: `true` ⇒ expose all registry tools; `false` ⇒ expose only `enabledTools`. With it: written to match (`all` ⇒ `true`) for older extension builds. |
| `enabledTools` | string[] | `[]` | The independent allow-list (its own picker, not a chat profile). Honoured in `custom` mode. With `readonly` it holds the read-only set as it was when saved — read only by older builds. |

The actually-bound port is **runtime state** — when `basePort` is busy the server binds `basePort + 1`, `+2`, …, so it is surfaced in the UI and the log, never written back into the config.

### 2.1 Tool-picker UI (status page card)

The status-page **"All Tools" dropdown** offers the three modes and saves the
one picked as `toolsMode`:

| Dropdown option | Persisted as | Served |
| --- | --- | --- |
| **Enabled (all tools)** | `toolsMode: all`, `toolsEnabled: true` | every registry tool |
| **Read-only tools (follows the read-only set)** | `toolsMode: readonly`, `toolsEnabled: false`, `enabledTools` = the read-only set at save time | every `readOnly` tool of the registry **at each start** |
| **Custom (use subset)** | `toolsMode: custom`, `toolsEnabled: false`, `enabledTools` = the hand-picked subset | `enabledTools` |

The read-only mode is stored as a mode because a stored *list* goes stale:
every read-only tool a later release adds (all the spec readers, for one) was
never served to a server whose "Read-only" choice had been saved as the list it
was at the time — and the card then showed the mode as "Custom". The list
beside `toolsMode: readonly` is written only so an older extension build (one
that does not read `toolsMode`, e.g. on another machine of the fleet sharing the
quest file) serves what it served before.

`deriveToolsMode()` is the one rule for the mode in force, used by the card and
by the server's tool resolution (`mcpConfiguredTools`): a stored `toolsMode`
wins; without one, `toolsEnabled: true` ⇒ `all`, a list equal to today's
read-only set ⇒ `readonly`, anything else ⇒ `custom`. A config without the key
is not rewritten. When it is `custom` and its list holds **only** read-only
tools but misses some of today's, the card says so — usually a "Read-only"
choice saved by an earlier release — and picking "Read-only tools" makes it
follow the set.

Below the dropdown the card states what the saved settings serve: *Serves N
tools to a client with the API key, M without it* (`mcpEffectiveToolCounts`),
or, with no `apiKeyEnv`, the one count every client gets. The per-tool
checkboxes are **grouped by category** (`categorizeTools`, shared with the
profile editor) with per-group `all`/`none` buttons and global `Select All` /
`Select None` / `Read-Only` bulk buttons. The client gather posts the mode as
`toolsMode` and the list: `readonly` → the `data-readonly` tools (robust even if
the preset never ran); `custom` → the checked boxes.

## 3. Architecture

`src/handlers/mcpServer-handler.ts` is deliberately `vscode`-free (so it is unit-testable under the `out/utils/__tests__/*.test.js` glob); only `extension.ts` composes the real `vscode` objects. It is built from four cooperating pieces:

1. **Effective-set resolution** — `resolveEffectiveMcpTools(settings, bearer, env)` takes the configured selection from `mcpConfiguredTools` (the mode of §2.1; `custom` through the **same** primitive the chat profiles use, `resolveProfileTools`), then narrows it by the auth + read-only floor (§4). `resolveMcpRequestTools` wraps it to additionally emit one audit line per decision.
2. **Port probing** — `bindFirstFreePort(basePort, maxAttempts, attempt, log)` walks upward from `basePort` (up to `MCP_PORT_PROBE_ATTEMPTS` = 100) until a bind succeeds, retrying only on `EADDRINUSE` and aborting on any other error (e.g. `EACCES`). The socket binder is injected, so the search logic is tested without real sockets.
3. **Stateless per-request server** — `startMcpHttpServer` binds one HTTP listener; `handleMcpRequest` extracts the bearer, resolves *that request's* effective tool set, builds a **fresh** `McpServer` + `StreamableHTTPServerTransport` (`sessionIdGenerator: undefined`), serves the request, then closes both. Auth therefore gates every call, not just the first.
4. **Lifecycle controller** — `McpServerController` owns the single running server for the window. Start is idempotent (a start while already running, or while a bind is in flight, reuses the existing server — never a second listener); `stop`/`restart`/`dispose` guarantee the port is released; every transition fires `onChange` so the Status-Page card can show the live bound port.

`extension.ts` composes the production controller: the real `defaultMcpServerStarter` (with the `TrailService`-backed sink and the `mcpLog` channel), `autoStart` on activation, the palette commands, the config-file watcher (§6), and disposal on `deactivate`.

## 4. Auth + read-only floor

Authentication is a single comparison: a request is **authenticated** only when the operator configured an expected token (`apiKeyEnv` names a non-empty env var) **and** the client presents a matching bearer:

```text
Authorization: Bearer <value of the env var named by apiKeyEnv>
```

A missing/empty/wrong bearer — or no configured token at all — is unauthenticated. The effective tool set is then:

| Authenticated? | `allowWriteWithoutAuth` | Effective tools |
| --- | --- | --- |
| ✅ yes | — | The full configured allow-list (read **and** write). |
| ❌ no | `false` (default) | **Read-only floor** — only tools flagged `readOnly`. |
| ❌ no | `true` | The full configured allow-list (read **and** write). |

The read-only floor is the safe default: an unconfigured or unauthenticated server still answers read queries but cannot mutate the workspace or run commands. The bearer token value is **never** logged — only the decision (authenticated / read-only floor) and the tool count.

### 4.1 Where a client without the key may connect from

Before any of the above, each request is checked for where it comes from (`admitMcpRequest`, `src/utils/mcpPeerAccess.ts`). A request **with** the key is served from any address. A request **without** it is served only when its peer address is loopback (`127.0.0.0/8`, `::1`, always) or inside one of the networks of `keylessNetworks` — the configuration's `mcpServer.keylessNetworks`, which names none by default, or the quest's own list (§2) — IPv4-mapped IPv6 addresses included. A workspace whose machines reach each other over a VPN names its range there (in the root's configuration, so every quest and every machine of the root has it). Any other address is answered **401** with a JSON-RPC error that names the address, the networks served without the key, and how to get in (the key from `apiKeyEnv` as a bearer token, or the network added to `mcpServer.keylessNetworks`). This is checked before a tool set is built, so a client without the key on a home or public Wi-Fi reaches **nothing**: not the read-only floor, not the CodeSpecs resources. The check runs per request, so it holds when the VPN comes up after the server started; a changed `keylessNetworks` takes effect when the server restarts (saving the card, or `@T: Restart Tom MCP Server`). The refusal is logged with the peer address, never a token; `allowWriteWithoutAuth` does not widen it.

### The TomSpecs, DocSpecs and CodeSpecs tools

Of the 55 spec tools, the floor serves the 25 that only read:

- **TomSpecs:** `tomAi_specListDocuments`, `tomAi_specOutline`, `tomAi_specGetSection`, `tomAi_specReflect`, `tomAi_specSearch`, `tomAi_specSearchIterate`, `tomAi_specValidate`, `tomAi_specRender`, `tomAi_specAnnotations`, `tomAi_specExtractAnswers`, `tomAi_specReviewRoundStatus`.
- **DocSpecs Markdown:** `tomAi_docspecsValidate`, `tomAi_docspecsOutline`, `tomAi_docspecsGetSection`.
- **CodeSpecs:** `tomAi_specCodeSpecsAreas`, `tomAi_specCodeSpecsRouting`, `tomAi_specCodeSpecsExtract`, `tomAi_specCodeSpecsGate`, `tomAi_specCodeSpecsVerdicts`, `tomAi_specCodeSpecsQueryExtracts`, `tomAi_specCodeSpecsTrace`, `tomAi_specCodeSpecsValidate`, `tomAi_specCodeSpecsStepContext`, `tomAi_specCodeSpecsStatus`, `tomAi_specCodeSpecsGuide`.

The 30 that write are served only to an authenticated client (or with `allowWriteWithoutAuth`): the nine TomSpecs single-edit tools, the ten review-annotation writers (`tomAi_specInsertComment`, `tomAi_specInsertQuestion`, `tomAi_specSetAnswer`, `tomAi_specEditComment`, `tomAi_specAssignCommentIds`, `tomAi_specResolveAnnotation`, `tomAi_specDecideMarks`, `tomAi_specCommentChange`, `tomAi_specEditMarkComment`, `tomAi_specRemoveAllAnnotations`), `tomAi_specWriteAnswers`, the three team-review writers (`tomAi_specReviewRoundCreate`, `tomAi_specMergeReviews`, `tomAi_specDecideConflicts`), `tomAi_specApplyEdits`, `tomAi_specCreateDocument`, `tomAi_specConvert`, `tomAi_docspecsReplaceSection`, `tomAi_specCodeSpecsWriteExtracts`, `tomAi_specCodeSpecsSetVerdict` and `tomAi_specCodeSpecsPlanTodos`. A test holds both halves (`spec-tools-surface.test.ts`), and another drives the workflow through a real MCP client with and without the key (`spec-tools-mcp.test.ts`). The workflow itself is in [tomspecs_agent_workflow.md](tomspecs_agent_workflow.md).

The Markdown question tools for documents in the review syntax that are not TomSpecs specs ([llm_tools.md §4.24a](llm_tools.md#424a-questions-in-plain-markdown)) split the same way: `tomAi_mdQuestions` reads and is on the floor; `tomAi_mdSetAnswer`, `tomAi_mdProposeAnswer` and `tomAi_mdInsertQuestion` write.

### The release and collaboration tools

The tools of products, releases, processes on todos and collaboration ([releases_and_collaboration.md](releases_and_collaboration.md)) split by the same flag. On the floor, the 18 that only read:

- **Products and releases:** `tomAi_listProducts`, `tomAi_getDefaultResources`, `tomAi_listReleases`, `tomAi_getReleaseState`, `tomAi_getReleaseMap`, `tomAi_listIncomingRequests`, `tomAi_planReleaseCandidates`, `tomAi_checkDependencies` (it writes only its own result file), `tomAi_sectionHistory`.
- **Processes and settings:** `tomAi_getTodoProcesses`, `tomAi_getWorkType`, `tomAi_getRevisioningMode`.
- **Collaboration:** `tomAi_listBranches`, `tomAi_listLeases`, `tomAi_getCollaborators`, `tomAi_getInbox`, `tomAi_getReviewContext`, `tomAi_listNotifications`.

Served only with write access: the product writers (`tomAi_createProduct`, `tomAi_updateProduct`, `tomAi_moveProduct`, `tomAi_moveToProduct`, `tomAi_setDefaultResources`); the release start and release todo tools (`tomAi_startRelease`, `tomAi_createReleaseTodo`, `tomAi_updateReleaseTodo`, `tomAi_queueReleaseTodo`, `tomAi_releaseTodoAction`, `tomAi_pickProcess`, `tomAi_placePartnerMember`, `tomAi_acceptPartnerMember`); planning (`tomAi_proposeChangeItem`, `tomAi_decideCandidate`, `tomAi_planChangeSet`, `tomAi_syncSpecTodos`); issues (`tomAi_acceptIssue`, `tomAi_issueClosingSteps`, `tomAi_issueConfirmation`); processes and settings (`tomAi_startProcess`, `tomAi_setFlowStatus`, `tomAi_setWorkType`, `tomAi_setRevisioningMode`, `tomAi_decideGate`, `tomAi_chooseSubprocess`); branches and leases (`tomAi_createBranch`, `tomAi_mergeBranch`, `tomAi_removeBranch`, `tomAi_claimLeases`, `tomAi_releaseLeases`, `tomAi_claimReleaseLease`); messages (`tomAi_sendToAgent`, `tomAi_answerAgent`, `tomAi_closeExchange`, `tomAi_answerForUser`, `tomAi_claimSupervisorRole`, `tomAi_releaseSupervisorRole`, `tomAi_notify`); reviews (`tomAi_recordReview`, `tomAi_resolveReviewLimit`). Several of them answer only inside a queue item or a window (the lease tools need the item the turn runs in, the agent tools a caller run): an MCP client outside the extension's turns gets their refusals.

### Resources and prompts: the CodeSpecs guides

Beside its tools the server serves the CodeSpecs workflow guides, packaged in
the extension (`resources/codespecs/`), to every client — they are
documentation, so the read-only floor gets them too (`src/handlers/mcpCodeSpecsGuides.ts`):

- **Resources** `codespecs-guide://prompt` (codespecs_prompt.md: Stage A, the
  extraction run, Stage B, Stage C) and `codespecs-guide://mapping`
  (codespecs_mapping.md: concepts, the Phase-4 contract, the todo tree, the parts
  catalogue), as `text/markdown`; the template `codespecs-guide://{guide}/{section}`
  reads one numbered section with its subsections (`codespecs-guide://prompt/6.2`).
- **Prompts**, one per stage runbook: `codespecs-next-step`, `codespecs-stage-a`,
  `codespecs-extraction`, `codespecs-stage-b`, `codespecs-stage-c`,
  `codespecs-authoring-step` and `codespecs-validate`. Each takes `file` (and
  `questId`, `step` or `shared` where it needs them) and returns the stage's
  instructions with its guide sections appended.

The tool `tomAi_specCodeSpecsGuide` answers the same, for transports without MCP
resources (the Agent SDK's in-process server carries tools only).

## 5. Security warning — `0.0.0.0` + `allowWriteWithoutAuth`

The default `host` is `0.0.0.0`, which listens on **every interface** the host has. Without the key only this machine and the networks of `keylessNetworks` are served (§4.1); a client on any other network needs the key. Keyless access from a VPN named there is what lets other machines of the workspace drive the server without the key, but it means:

> **`host: "0.0.0.0"` together with `allowWriteWithoutAuth: true` exposes unattended write + command-execution tools to every host of the `keylessNetworks` with no credential.** Anyone who can route to the port can edit files and run shell commands in this workspace.

There is a second reason the key matters here: **MCP calls bypass the `canUseTool` approval gate** that the Agent SDK transport applies to its in-SDK tools (`anthropic_handler.md` §2b). An MCP `tools/call` that lands in the effective set executes immediately — there is no interactive per-call confirmation. So the auth decision (and the read-only floor) is the *only* thing standing between a caller and an unattended mutation; nothing downstream will prompt for approval.

The API key is the real boundary. When you expose write tools:

- **Set `apiKeyEnv`** to a non-empty env var and keep `allowWriteWithoutAuth: false`. Authenticated clients then get write access; everyone else stays on the read-only floor.
- Treat `allowWriteWithoutAuth: true` as a localhost-only (`host: "127.0.0.1"`) or fully-trusted-network convenience, never as a VPN-wide default.

## 6. Operator guide

1. **Set the key** (only if you want write access for authenticated clients). Pick an env-var name, put it in `apiKeyEnv`, and export the secret in the environment VS Code is launched from:

   ```bash
   export TOM_MCP_KEY="$(openssl rand -hex 32)"
   ```

   The config stores the **name** (`TOM_MCP_KEY`), never the value.

2. **Enable + start.** Set `enabled: true` (and optionally `autoStart: true`) on the card or in JSON. Start/stop the server with either:
   - the **Status Page → MCP Server** card's **Start / Stop / Restart** buttons, or
   - the command palette: **`@T: Start Tom MCP Server`** (`tomAi.mcpServer.start`), **`@T: Stop Tom MCP Server`** (`tomAi.mcpServer.stop`), **`@T: Restart Tom MCP Server`** (`tomAi.mcpServer.restart`).

   On start, a toast reports the bound URL (`http://<host>:<port>`).

3. **Reach it.** Point the external MCP client at `http://<host>:<port>` over Streamable HTTP. With `host: 0.0.0.0`, use the host's address on a network both machines share (its VPN address); without the key that network must be one of `keylessNetworks`. With `127.0.0.1`, only local clients can connect. Add the `Authorization: Bearer …` header when authenticating.

4. **Edit settings live.** Saving the card reconciles the running server, and so does editing the `mcpServer` section in the per-quest `config/extension_config.{quest}.yaml` from another window or by hand — a file-system watcher on the quest config file reloads the config and calls `reconcileMcpServerConfig` (disabled ⇒ stop; running ⇒ restart onto the new host/port/tools/auth).

5. **Work in other quests' windows.** `tomAi_sendItemToQuest` is in the shared registry, so a client connected to any window's server can put a prompt into the queue of every quest's window on that machine (an inbox file the target window takes up; `targetRunning` in the answer says whether a window of that quest has a live heartbeat). It is a write tool: an unauthenticated client on the read-only floor does not get it. `tomAi_getQuestWindowStatus`, which finds the target — the windows running on the machine with their servers (`CLI :19901 · MCP :19921`), role, process position, panel and queue, each quest's sessions and the profiles — is read-only, so the floor serves it too.

## 7. Observability

- **Output channel** — lifecycle and per-request decisions stream to the **`Tom AI: MCP Server`** channel in the Output dropdown (`src/utils/mcpServerLog.ts`, ISO-timestamped). It logs each busy port probe and the finally-bound port, `started on <url>` / `stopped`, the auth decision per request (authenticated → full set vs read-only floor, **with the token redacted**), and per-request errors.
- **Trail** — every external tool call writes a request/answer pair to the per-window trail under **`${ai}/trail/mcp/${quest}`** (the `mcp` trail subsystem), and tags the resulting change-log entries with `source: 'mcp'`, so external mutations are attributable alongside the `anthropic` surface.

## 8. Testing every tool over MCP

`src/tools/__tests__/mcp-all-tools.test.ts` is an MCP test client for the
whole tool surface. It starts the server in-process with the VS Code stub — the
same `buildToolMcpServer` over the authenticated tool set — connects a real MCP
client over an in-memory transport, lists the tools, resources and prompts, and
calls **every** registered tool once, reporting per tool. It is part of
`npm test` (the `test:tools` stage) and takes about two seconds.

The test mode is a **sandbox**: the server's workspace is a throwaway copy of a
small fixture workspace (its own git repository, a quest, a process, a spec),
`HOME` points into it, and outgoing HTTP is refused. Write tools really write —
into the sandbox. The suite then checks that every write landed there, that the
extension's repository is unchanged, and that nothing left the machine.

```bash
cd tom_ai/vscode/tom_vscode_extension
npm run compile
node --test out/tools/__tests__/mcp-all-tools.test.js                          # the suite alone
MCP_ALL_TOOLS_REPORT=1 node --test out/tools/__tests__/mcp-all-tools.test.js   # plus one line per tool
```

It does not reach the server of a running window; that stays a live check
(`../_agent_guidelines/tool_testing.md` has the details of the suite).

## 9. Related references

- `_ai/quests/vscode_extension/mcp_server_implementation_plan.md` — the full design record (todos 1–23) and the remaining-work list.
- `anthropic_handler.md` — the in-SDK MCP server used by the Agent SDK transport (§2b there).
- `llm_tools.md` — the shared tool registry the MCP server exposes.
- `../_agent_guidelines/tom_status_page.md` — the Status-Page MCP card (controls + Start/Stop wiring).

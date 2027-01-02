# Releases and collaboration

How the Tom AI extension carries a product through its releases and lets several runs, quests, agents and machines work together. Every mechanism here can be used **by hand** (you queue todos, groups and walks, press the buttons, answer the asks) and **with a process** (a process definition runs the work in the queue and uses the same mechanism through its settings and steps). Each chapter therefore has three parts:

- **What it is**: the mechanism itself, its fields, views and settings.
- **By hand**: what you click or queue when no process runs the work (the work type `none`).
- **With a process**: what a process does with it, which setting it sets, which step uses it, what the process item shows.

The tools are described once, in [llm_tools.md](llm_tools.md); the settings once, in [llm_configuration.md](llm_configuration.md); the queue's mechanics in [multi_transport_prompt_queue_revised.md](multi_transport_prompt_queue_revised.md); the views in the [user guide](user_guide.md). This guide says how they fit together and links to them. The release model itself (release kinds, lines, change marks, the release paths of `tom_specs`) is [TomSpecs Release Cycles](https://github.com/al-the-bear/tom_ai_build/blob/main/tom_specs_model/doc/tom_specs_release_cycles.md).

## Contents

- [The mechanisms at a glance](#the-mechanisms-at-a-glance)
- [1. Products](#1-products)
- [2. Runs as lanes](#2-runs-as-lanes)
- [3. The standard runs, the informed session and the quest keeper](#3-the-standard-runs-the-informed-session-and-the-quest-keeper)
- [4. A release's lane and the release master](#4-a-releases-lane-and-the-release-master)
- [5. Processes on todos](#5-processes-on-todos)
- [6. Process categories, gates and the judge](#6-process-categories-gates-and-the-judge)
- [7. Queued processes and the process item](#7-queued-processes-and-the-process-item)
- [8. Process inputs and the loop](#8-process-inputs-and-the-loop)
- [9. The work type](#9-the-work-type)
- [10. Release todos and release phase todos](#10-release-todos-and-release-phase-todos)
- [11. Reference todos and partner lanes](#11-reference-todos-and-partner-lanes)
- [12. Candidates and release planning](#12-candidates-and-release-planning)
- [13. The issue flow into candidates](#13-the-issue-flow-into-candidates)
- [14. The todo fields and the resource notation](#14-the-todo-fields-and-the-resource-notation)
- [15. The revisioning mode, release branches and worktrees](#15-the-revisioning-mode-release-branches-and-worktrees)
- [16. Resource leases](#16-resource-leases)
- [17. Agent groups, exchanges and messages](#17-agent-groups-exchanges-and-messages)
- [18. Reviews](#18-reviews)
- [19. Processes that run alone: deputies and the automatic ask](#19-processes-that-run-alone-deputies-and-the-automatic-ask)
- [20. Prompt quality assurance and the chat panel](#20-prompt-quality-assurance-and-the-chat-panel)
- [21. Guidelines along the chain, package types and the commit aspect](#21-guidelines-along-the-chain-package-types-and-the-commit-aspect)
- [22. Designing processes](#22-designing-processes)
- [23. The side bars and the release views](#23-the-side-bars-and-the-release-views)

## The mechanisms at a glance

| Mechanism | By hand | Inside a process | The setting that switches it |
| --- | --- | --- | --- |
| Products | PRODUCT MANAGEMENT; *Select Product* / *Select Release* | `tom_specs` works on the product's release folders | `products` in the quest's `quest.yaml` |
| Runs as lanes | create a lane, queue into it | a todo's process names the lane its items go to | the run's queue settings |
| Standard runs and the quest keeper | ♥ *Heartbeat now*, *Inform now*, the 🔔 toggle | the processes `quest-keeper` and `quest-master` handle their lanes' prompts | `questKeeperHeartbeat`, `questKeeperNotifications`; a process's `settings.whatChanged` |
| A release's lane | *Start release…* | `tom_specs` on the release todo; `release-master` for its messages | none: made by the release start |
| Processes on todos | *Start process…*, Proceed in the PROCESS view | a process item moves the position | the todo's `processes` entry |
| Categories, gates, the judge | you decide at the gate | the judge decides an agent-decided gate | `decidedBy`, `userFirst`, `deputy` in the definition |
| Process items | none (Proceed instead) | the whole process in one queue item | the work type, or *+ Process* |
| Inputs and the loop | GROUP items and walks | `loop: {over: groups \| todos}` | `input` in the definition |
| The work type | *none*: plain prompts and walks | a process runs each queued todo, prompt or chat prompt | `workType` (run and quest) |
| Release todos | the manual way: group walks, Notifies, phase holds | the process way: one process item with phase holds | the queuing dialog's work type |
| Reference todos and partners | *send to* a partner in the queuing dialog | the same placement, made by the queuing | the queuing dialog |
| Candidates and planning | RELEASE PLANNING, INCOMING REQUESTS | the `planning` step of `tom_specs`; `prompt_qa` proposes | the candidate flow |
| The issue flow | INCOMING ISSUES' buttons | `issue_evaluation` | `issue_intake` in `quest.yaml` |
| Revisioning mode and branches | `tomAi_mergeBranch` at the release step | the release-branch chain processes | `revisioning_mode` (quest, release todo, group, todo) |
| Resource leases | Proceed anyway; RESOURCE LEASES | claimed per member by the loop | `leases` (workspace, quest, run, process) |
| Messages | answer in the asked run | message items in the between-prompts slot | `collab` |
| Reviews | the review todo in a group walk | the loop walks the review todo | `review` (todo, release todo, process, run, quest, workspace) |
| Deputies and the automatic ask | you answer | the deputy answers when you do not | `deputy` (run, quest, workspace) |
| Prompt quality assurance | a plain prompt | `prompt_qa` handles the prompt | the work type `chatPrompt` / `queuedPrompt` |
| Guidelines along the chain | aspect choices on the todos | a process's `guidelines` per process type | `guidelines` (release todo, group, todo, process) |
| Designing processes | the process editor | the design processes | none |

## 1. Products

### What it is

A **product** is what has a specification and releases (Tom UAM is the product `tom_uam`). It is an entry of the quest's record `quest.yaml`, `products`, each with its `id`, `name`, `description`, `folder` (its specification folder with `releases/<version>/`) and `projects` (buildkit project ids). It is addressed `<product>@<quest>`. A quest may hold several products or none; there is **no default product**: a todo without `product` belongs to the quest itself.

```yaml
# _ai/quests/tom_uam/quest.yaml (the products part)
products:
  - id: tom_uam
    name: Tom UAM
    description: User and access management.
    folder: tom_uam/tom_specs
    projects: [tom_uam_core, tom_uam_server, tom_uam_client]
```

Each window has a **selected product and release** (kept in the window's state, never in a file): the quest's only product by default, else none. The status bar item `tomAi.releaseSelection` shows it (a package icon, `tom_uam · 1.2.0`; a click opens RELEASES); the views of @TOM PRODUCT and @TOM RELEASE follow it.

### By hand

- **PRODUCT MANAGEMENT** in @TOM MANAGEMENT (`@T: Product Management`) lists the quest's products: **New product…**, *Edit*, *Projects…*, *Todos*, *Open folder*, *Release planning*, *Start release…*, *Move to quest…*, *Remove*, *Restore product…* ([user guide, PRODUCT MANAGEMENT](user_guide.md#product-management)).
- **Product todos:** the PRODUCT TODOS views (@TOM TODO and @TOM PRODUCT) list the todos whose `product` is the selected one; a todo is moved to a product with `tomAi_moveToProduct` or the todo panel.
- **Selection:** `@T: Select Product` (`tomAi.selectProduct`) and `@T: Select Release` (`tomAi.selectRelease`), also in the menu of the process status bar item `tomAi.processFocus`; a click on a product in PRODUCT MANAGEMENT selects it too.

### With a process

`tom_specs` runs on a product's release todo (chapter 10): its step *00 Start* creates the release folder under the product's folder (`releases/<version>/`), and every later step works in that folder; the release start (`tomAi_startRelease`) takes the product, and the release lane and lease are named after it. A todo filed by a process for a product carries its `product`, so it appears in the product's views. The product tools are [`tomAi_listProducts`](llm_tools.md#tomai_listproducts), [`tomAi_createProduct`](llm_tools.md#tomai_createproduct), [`tomAi_updateProduct`](llm_tools.md#tomai_updateproduct), [`tomAi_moveProduct`](llm_tools.md#tomai_moveproduct) and [`tomAi_moveToProduct`](llm_tools.md#tomai_movetoproduct).

## 2. Runs as lanes

### What it is

A quest has several **runs**. A run is a **lane** of the prompt queue: a queue with its settings (auto-send, work type, review, leases, deputy, default role), its sessions (`<session>@<run>`), its custom chat variables and its default role. A run has **no process state of its own**: processes live on todos (chapter 5), and each todo's process names the lane its queue items go to, so one lane can carry several todos' processes, each with its own position. Lanes send in parallel. A lane is there while a queue setting, a session or a todo's process names it; `default` is always there and runs no process.

A run may be **hidden**: the standard runs other than `default` are hidden by default (a release lane never is). Hidden runs stay out of the Prompt Queue editor's tabs and the RUNS tiles until you show them.

### By hand

- Create a lane in the Prompt Queue editor or with [`tomAi_createProcessRun`](llm_tools.md#426-processes-the-process-a-quest-follows) (a name, settings, its default session); delete one with `tomAi_deleteProcessRuns`.
- The Prompt Queue editor's eye button shows the hidden runs; RUNS has *Show N hidden runs* per window.
- **RUNS** (@TOM) shows every run of every window: running, waiting for the user, for an event, on a task, paused, idle, and what it waits for.

### With a process

A process started on a todo names its lane (`tomAi_startProcess {run}`); Proceed and process items queue there. The process chat variables, the `${process-context}` block and the PROCESS view follow the todo process the window's lane shows. A `rel-…` lane is only the release start's (chapter 4). The run tools: [§ 4.26 Processes](llm_tools.md#426-processes-the-process-a-quest-follows).

## 3. The standard runs, the informed session and the quest keeper

### What it is

Every quest has four **standard runs**:

| Run | Role | Default session | What it is for |
| --- | --- | --- | --- |
| `default` | — | — | Prompts and chat; it runs no process and cannot be deleted. |
| `quest-keeper` | `quest_keeper` | `continue` | The **informed session** `default@quest-keeper`: the what-changed prompts and the heartbeat. |
| `planning` | `todo_planner` | `per-prompt`, based on `default@quest-keeper` | Turning ideas, issues and requests into todos and change sets. |
| `quest-master` | `quest_master` | `continue`, a normal session | Coordinating the quest: partner members, requests from other quests, the `default` agent group. It never waits for the quest keeper's read-in or compaction; it reads the quest's overview, progress and the keeper's notes itself when an item needs them. A session an older build based on `default@quest-keeper` loses that base at the next start; a base you set yourself stays. |

- **The informed session** reads the quest in once when it is first needed (*Inform now* in SESSIONS does it at once): the compact trail, the open todos, the todos archived in the last 30 days, the overview, the notes, the progress and the default resources' documentation. Items based on it wait for the read-in, and for its compaction while one runs. A read-in or a compaction whose item was sent without its finish recorded (by another window, or before a reload) is carried on — a compaction's summary is kept, the conversation forgotten — both kinds: the Agent SDK session and the session's own history files, moved aside into its `cleared/` folder — and its re-seed queued; a re-seed the queue refuses leaves a Needs attention entry naming the session and the reason, a sent re-seed ends it —, and one whose item is gone from the queue is dropped: the next need queues a new read-in, the next what-changed prompt or heartbeat a new compaction. Nothing waits for an item that will not come. After each what-changed prompt and heartbeat it writes the quest's state as a summary and starts again from the read-in summary and the last three summaries ([llm_configuration.md, the informed session](llm_configuration.md#the-quest-keepers-informed-session-not-configured-here)).
- **The heartbeat**: a system timer group `quest-keeper` with two timed requests, 12:30 and 21:00, in the informed session. It updates the overview, the progress and the keeper's notes and adds a status check (open decisions, blocked todos, cancelled todos, stuck items). Once a week (`questKeeperHeartbeat.natureCheckDays`) it also runs the nature check `buildkit :check --rule natures.declared` over the quest's repositories: it declares the custom natures a project lacks in its `buildkit.yaml` and commits them, and files a decision todo for a nature the catalogue does not know. It is skipped when nothing changed (a nature check with findings counts as a change) and while the run is paused; the global timer switch does not stop it ([`questKeeperHeartbeat`](llm_configuration.md#the-quest-keepers-heartbeat-questkeeperheartbeat)).
- **What-changed prompts**: an item at the front of the `quest-keeper` lane for each event, combined while one waits: a completed todo (on), a completed group (off), a finished release phase (on), a tagged release (on), a merge into a followed branch (off) ([`questKeeperNotifications`](llm_configuration.md#the-quest-keepers-what-changed-prompts-questkeepernotifications)). Flow-status changes and dependency events go to the release master instead (chapter 4).
- **Bounded by construction**: a what-changed entry names what finished by id and title, never its commits; one prompt lists at most 100 entries, the newest, and counts the older ones (*Earlier, not listed: 61 todos completed*), also while it waits and collects. Before an item of the informed session is sent, its prompt is estimated: over the quest keeper's budget (100,000 tokens, a tenth of a 1M context, leaving the rest to the conversation, the system prompt and the tools) it is not sent. A request the model still refuses as too long is not retried. Either way the item stops in error and **Needs attention** shows the parts with their sizes and offers **Start the quest keeper fresh** (the item removed, the informed session's conversation forgotten, a new read-in queued), **Resend** and **Leave it**. Compacting the conversation itself stays the transports': the Agent SDK compacts on its own, the direct API sends the history the extension's compaction bounds.
- **Tools**: the quest keeper runs as the role `quest_keeper`, of the role type `questkeeper` (`_ai/role-types/questkeeper/`): the read tools, the quest's own files, the todo and memory tools, git, the reports and the deputy decisions, no queue, process or specification writing.

### By hand

The ANTHROPIC/LLM panel's ♥ button and the control item `heartbeat` run a heartbeat at once; the Prompt Queue editor's 🔔 toggles the quest's what-changed prompts; the heartbeat's times are edited in the timed-requests editor; you queue into `planning` or `quest-master` like into any lane.

### With a process

A standard run's queued prompts run through its category's default process, the process named like the category, else as plain prompts: the `quest-keeper` and `quest-master` lanes have their processes (`_ai/processes/quest-keeper/`, `_ai/processes/quest-master/`), which walk each of their items in five points (read, classify, read the state, answer or act or escalate, record); `planning` has none, so its prompts run as they are unless you set its work type. A process switches the what-changed triggers for its run while its item runs (`settings.whatChanged`; [a process's settings](llm_configuration.md#a-processs-settings-while-its-item-runs-the-run-level)).

## 4. A release's lane and the release master

### What it is

Every release in work has its own lane, `rel-<product>-<major>_<minor>_<patch>` (`rel-tom_uam-1_2_0`), in the quest that holds the product. Only the release start creates it, together with the release folder, the release todo and the **release lease** `named://release/<product>@<line>` (one release of a line in work at a time; an emergency takes none). Its work type is locked to the release. Its message and event items run as `release_master`, through the process `release-master`: read, classify, read the state with `tomAi_getReleaseState`, answer, act or escalate, record in the release todo's notes.

The release master hears the release's **events**: an item of the release in error, a Wait's timeout, a review failed three times, an inconsistent phase hold, a hand change, a flow-status change of a todo of the release, a change of a todo the dependency update filed, a release of the product tagged on another line, and the **release watch**'s findings (a phase finished, dependency deadlines at risk, a stale lease, a window gone). A **deadline at risk** — a dependency change not delivered whose needed-by phase is the next one or reached, or whose needed-by date is within 7 days, passed, or before the provider's expected date — is reported **once per dependency change and release phase**: all entries newly at risk in one look are one event with one table (dependency change, interface, needed by, provider state), and a later event has only the rows that changed. It comes again only when the risk changes: the release moved to a later phase, the needed-by phase or date changed, the provider's date moved past it, or the entry went back from delivered to not delivered; a tracking-state change (to-file → filed) raises nothing. What was reported is kept in `_ai/local/release-watch.<release>.json`, so a reload does not repeat it. At the phase's **gate** the open list is in the release's at-risk reasons (`tomAi_getReleaseState`, the RELEASE EXPLORER), where the decision is made: wait, move the change items that need it, or ask the provider. **How an event reaches the release process:** into the lane's turn that waits in `tomAi_waitFor` or runs and takes messages; an urgent kind — a failed member or release phase todo, a stale lease, a gone window, a partner or dependency-group request waiting for a decision, a partner member held — as its own item at the front of the lane, behind a sending item and never before it; otherwise, while the release's process is in progress (at a review or decision of yours, or between steps), into the lane's **digest**, which the next prompt of the process — or a release-master event item — carries once as the block *Release events since the last step* (in time order, repeats merged, at most 50 entries, kept in `_ai/local/` across a reload). With no process in the lane an event is an item at the end of the lane, the events of one release within 30 seconds combined into one. An event for another quest goes to its inbox and is placed by the same rules when that window takes it in. The quest master can place a message or an event itself with `tomAi_placeMessage`: into the turn, into the next prompt, before it (the front of the lane), at the end, or by these rules. Nothing is queued for the release master while the release is quiet: a quiet release waits on you, and what waits on you is in the Q&A editor's **Needs attention** ([the queue's design § 4.32](multi_transport_prompt_queue_revised.md#432-the-release-masters-events)).

### By hand

*Start release…* in RELEASES, the PRODUCT view, PRODUCT MANAGEMENT or RELEASE PLANNING (`@T: Start Release…`, `tomAi.startRelease`) asks the kind, the version (proposed from the last released one) and the base, then starts it. You read and steer the release in its lane like any other.

### With a process

In the release's lane, `tom_specs` runs on the release todo: Phase 0 (start, planning, intent, impact, the path), then the path's phases, then the release phase R; each of the lane's message and event items between its steps is handled by `release-master` as above. [`tomAi_startRelease`](llm_tools.md#tomai_startrelease) does the start's steps all or nothing; an agent's call outside the `planning` lane, and an agent's emergency or major, asks you first. `tom_specs` then runs on the release todo in that lane (chapter 10). [`tomAi_claimReleaseLease`](llm_tools.md#48b-resource-leases) gives the lease back or claims it again; [`tomAi_listReleases`](llm_tools.md#tomai_listreleases) and [`tomAi_getReleaseState`](llm_tools.md#tomai_getreleasestate) read the releases.

## 5. Processes on todos

### What it is

A **process** is a definition in `_ai/processes/<id>/` (`<id>.process.yaml`, `<id>.md`): phases of steps and sub-steps, each with a prompt, a role and a session, gates at the end of phases, post-gate steps, decisions, repeatable levels, `when:` conditions, subprocesses and branches. **Every process runs on a todo**: its position (the whole process stack, its variables, its lane) is the todo's `processes` entry, the same in every window and on every machine.

```yaml
# a todo carrying a process (the position shortened)
- id: tom_uam_r1-2-0_alkk-tom-uam-minor
  title: Tom UAM 1.2.0 (minor)
  status: group
  processes:
    - process: tom_specs
      run: rel-tom_uam-1_2_0
      variables:
        release-version: 1.2.0
        release-kind: minor
      position:
        levels:
          - process: tom_specs
            phase: phase0
            phaseIteration: 1
            step: planning
            stepIteration: 1
```

A **state-only process** is a flow facet `<id>.flow.yaml` alone: statuses, the moves between them and who may make them, and the core status each end status gives the todo. The candidate flow (`candidate`: proposed, accepted, refused, withdrawn) and the requester's tracking flow (`tracking`) are such processes. A todo's core status follows its processes: `in-progress` while one is not at an end, else the end mapping of the last to end. The core status **`failed`** says the work did not succeed: the todo is open and needs attention, a walk holds at it, and its failure event goes to the release master (else the quest master).

### By hand

- **Start process…** on a todo in the todo panel: the process (the two-level process picker), the lane, the declared variables. Nothing is queued.
- **The PROCESS view** (@TOM) shows one todo's process: **Proceed** queues the current step's prompt and a process-move marker; when the queue reaches the marker with everything before it done, the position moves on. *Decide…*, *Skip*, *Back*, *Leave out*, *Reset Run*, *Reset Process* and the user's own steps are yours. The status bar item `tomAi.processFocus` shows the focused process and its light.
- *Start Subprocess or Branch…* (`tomAi.process.startNested`) starts one of the step's listed processes.

### With a process

A process item (chapter 7) moves the position itself. Agents read and move positions with [`tomAi_getProcessState`](llm_tools.md#tomai_getprocessstate), `tomAi_getProcessStack`, [`tomAi_setProcessState`](llm_tools.md#tomai_setprocessstate), `tomAi_startProcess` and `tomAi_resetProcess` ([§ 4.26](llm_tools.md#426-processes-the-process-a-quest-follows)); a state-only process with `tomAi_setFlowStatus` and `tomAi_getTodoProcesses`.

## 6. Process categories, gates and the judge

### What it is

A process says what it is for in `categories`: `todo-execution`, `queued-prompt-execution`, `chat-prompt-execution`, `issue-acceptance`, the standard runs' `planning`, `quest-keeper`, `quest-master`, `release-master`, `user-process` (a process you work through yourself), `deployment` (a Tom Deploy process: a product's setup, or the setup or run of a deployment target) and `other`. A category's default process is the one named like it.

A `deployment` process works on a todo (`input: {kind: todo}`; `x-deployment` counts the same, the name Tom Deploy's generated processes carried before the category existed). The queue runs it as a process item in any lane but `default` — Tom Deploy starts each setup and run that way in its hidden lane `deploy-<product>`. It is never a todo work type: the work-type pickers do not offer it. The PROCESS panel (its todo picker and run list), the Prompt Queue (its items and lane tabs), the queue's run pickers and the RUNS list leave out the `deploy-…` lanes and the deployment processes in any lane; Tom Deploy's DEPLOY AND PUBLISH view shows them. The tools still see every lane: a `deploy-…` lane is a run like any other for `tomAi_addQueueItem`, `tomAi_writeChatVariable` and the lane checks.

A **gate** ends a phase. Its `decidedBy` says who passes it: `user` (you only, never a deputy) or `agent` (the default). An agent-decided gate gives you the first chance for `userFirst` minutes (0, 1, 3, 5, 15, 30, 60 or 120), then its `deputy` decides, the **judge** by default: an item in the run with role `quality_assurance`, in the per-prompt session `judge@<run>` based on the informed session, that decides from the documents and records why — at a gate a Proceed run reached with [`tomAi_decideGate`](llm_tools.md#426-processes-the-process-a-quest-follows), at a process item's gate with `tomAi_setProcessState {decide}`. A judge that does not decide leaves the decision to you.

### By hand

You decide every gate in the PROCESS view (*Gate passed* / *Gate failed*, *Repeat*, *Go on*); a failed gate goes to its `onFail` step. The process editor shows each gate's `decidedBy`.

### With a process

A queued process stops at each gate: an agent-decided gate queues the judge as the step's child; a gate marked for you opens the automatic ask (chapter 19). Every decision is recorded with who made it, in the gate report, the Q&A journal and USER NOTIFICATIONS.

## 7. Queued processes and the process item

### What it is

A **process item** runs a whole process on a todo as one queue item, prompt after prompt, without Proceed. Its state is the todo's `processes` entry, marked `queuedBy` with the item. Between two prompts it steps aside for, in order, the step's open children, the lane's message items and an item placed *next*. It **holds** without holding a model turn: `run-busy` (another process item of the lane runs), the todo blocked or decision-needed, a lease wait, a phase hold, a child in error, a loop's cap, an open decision. The `default` lane runs no process item ([the queue's design § 4.23](multi_transport_prompt_queue_revised.md#423-process-items)).

### By hand

Without a process item, a process started on a todo moves only when you press **Proceed** in the PROCESS view: each Proceed queues one step's prompt, and you decide at each gate and decision yourself. The work itself you queue as TODO and GROUP items and `<prefix>*` walks, which run their todos as plain prompts.

### With a process

A process item comes from the work type (chapter 9), from the Prompt Queue editor's **+ Process**, from `tomAi_addQueueItem {process}`, or from a release phase todo queued the process way (chapter 10). **Abort** in the PROCESS view stops it and sets the todo's position back to where the item found it. The queue shows it nested: release todo → release phase todo → group → todo → steps → prompts, each prompt's text and answer behind its button; RUNS shows its position and hold.

## 8. Process inputs and the loop

### What it is

`input: {kind, template}` says what a queued process works on: `prompt` (the default), `release-todo` (one release phase todo), `group`, `todo` or `issue`. A **loop step** `loop: {over, process}` runs another process on each member: `over: groups` in a release-todo process, `over: todos` in a group process. Together they form a **chain**:

```yaml
# _ai/processes/release_todo_main/release_todo_main.process.yaml (shortened)
id: release_todo_main
categories: [todo-execution]
input: {kind: release-todo}
revisioning_mode: main
phases:
  - id: run
    steps:
      - {id: check, prompt: "…", role: release_engineer}
      - {id: groups, loop: {over: groups, process: group_main}}
      - {id: close, prompt: "…", role: release_engineer}

# _ai/processes/group_main/group_main.process.yaml (shortened)
id: group_main
input: {kind: group}
settings: {review: default}
phases:
  - id: run
    steps:
      - {id: start, prompt: "…", when: {var: todogroup-pseudo, notEquals: "true"}}
      - {id: todos, loop: {over: todos, process: todo_main}}
      - {id: end, prompt: "…", when: {var: todogroup-pseudo, notEquals: "true"}}

# _ai/processes/todo_main/todo_main.process.yaml (shortened)
id: todo_main
input: {kind: todo}
phases:
  - id: work
    steps:
      - {id: work, prompt: "…", role: software_engineer}
```

The chains are `release_todo_main` → `group_main` → `todo_main` (mode `main`) and `release_todo_releasebranch` → `group_releasebranch` → `todo_releasebranch` (the release-branch modes). A single todo queued with a group process gets a generated group around it (`auto_<date code>-<todo id>`, `todogroup-pseudo: true`), which ends with the item.

### By hand

The manual equivalents: a GROUP item walks a group's members in `comprised_of` order (with its review and merge todos), a `<prefix>*` walk walks an id group, a release phase todo queued as *none (manual)* gets group walks with Notifies, Waits and phase holds (chapter 10).

**Phase planning relies on groups that finish only when they are done.** A walk over a group, a process item over a group and a `<prefix>*` walk of group members never finish, send their group end or release anything waiting for them (a barrier, a wait-run, a notification name, the next items of the lane) while a member is neither completed nor cancelled: they hold at their end and go on once the members are done. A group todo completes only when every member is done, so a later phase held by `blocked_by` on the earlier phase's groups never starts early. Finishing a walk anyway is the user's (*Accept with open members*, written into the group's notes; the group stays open); completing a group by hand with members open is allowed, with a warning naming them.

### With a process

The loop re-reads the todo files after every prompt, claims each member's leases, adds the review todo when the group's review is on, and nests the member's own process in the item's display. A process's `input` and loop are checked by [`tomAi_validateProcess`](llm_tools.md#426-processes-the-process-a-quest-follows).

## 9. The work type

### What it is

The **work type** says which process runs a run's work: a queued todo (`todo`), a queued prompt (`queuedPrompt`) and a chat prompt (`chatPrompt`), each a process id or `none`. It is set per run and per quest (no workspace level); the run's value wins, else the quest's, else `none`. A queued group decides the todo work type first by its own `work_type` (or the nearest group up its chain). A release lane's work type is **locked** to its release, and so is a run following a user-led process ([`workType`](llm_configuration.md#the-work-type-worktype)).

```yaml
# _ai/quests/my_quest/config/extension_config.my_quest.yaml (the quest level)
workType:
  todo: group_main
  queuedPrompt: none
  chatPrompt: none
```

```yaml
# _ai/queue/queue-settings.yaml (one run's entry, the run level)
runs-by-quest:
  my_quest:
    questions_and_todos:
      work-type:
        chatPrompt: prompt_qa
```

### By hand

The **work-type line** (the Prompt Queue editor's run tabs, RUNS, the PROCESS view's run header) is a two-level picker: the run or the quest, then the value. The **process picker** when queuing a todo, a group or a walk offers *none*, the work type, *continue* and the fitting processes; its per-entry button remembers the choice as the todo's `work_type` ([user guide, the process picker](user_guide.md#the-process-picker-when-queuing-a-todo-a-group-or-a-walk)).

### With a process

A TODO or GROUP item whose work type names a process becomes a process item at its start; a walk starts the process on each todo it reaches. Agents read it with [`tomAi_getWorkType`](llm_tools.md#426-processes-the-process-a-quest-follows) and propose with `tomAi_setWorkType` (a todo value you chose is yours: the agent's proposal asks you); `tomAi_pickProcess` asks which process runs a unit.

## 10. Release todos and release phase todos

### What it is

A release has exactly **one release todo** (`group_kind: release`, `<product>_r<x>-<y>-<z>_<date code>-<description>`) in the quest that holds the product; `tom_specs` runs on it. Its members are **release phase todos** (`group_kind: release_phase`, `<product>_r<x>-<y>-<z>_p<phase>_<date code>-<description>`, the phase's number with hyphens: `p3-1` for phase3 of a process that also has phase3-2, `p3-2`, `p7`), one per release phase that needs work, ordered by the release todo's `phases`. A release phase todo holds the groups and todos of that phase, its own phases ordering them. Members live where they live: groups of this quest, groups of another quest by reference (chapter 11), members placed with a partner quest.

```yaml
# todos.tom_uam.todo.yaml
- id: tom_uam_r1-2-0_alkk-tom-uam-minor
  title: Tom UAM 1.2.0 (minor)
  status: group
  group_kind: release
  release: tom_uam@1.2.0
  product: tom_uam
  comprised_of: [tom_uam_r1-2-0_p3-1_alkk-detailed-specifications, tom_uam_r1-2-0_p6-1_alkk-implementation]
  phases:
    - [tom_uam_r1-2-0_p3-1_alkk-detailed-specifications]
    - [tom_uam_r1-2-0_p6-1_alkk-implementation]
- id: tom_uam_r1-2-0_p3-1_alkk-detailed-specifications
  title: "Phase 3.1 — Detailed Specifications of Tom UAM 1.2.0"
  status: group
  group_kind: release_phase
  release_phase: phase3
  comprised_of: [uam12_alkk-roles-model, tom_core/core12_alkk-token-api]
  phases:
    - [tom_core/core12_alkk-token-api]
    - [uam12_alkk-roles-model]
```

The **phase hold** stands before each phase: the work of a phase waits until every member of the earlier phases (and of the earlier release phase todos), in every quest, is completed or cancelled. It has no switch; *Proceed anyway* passes it once, recorded as a hand change in the notes ([the queue's design § 4.29](multi_transport_prompt_queue_revised.md#429-the-process-way-of-a-release-phase-todo-and-its-phase-hold)).

### By hand

- **RELEASE TODOS** (`@T: Release Todos`) edits the release's todos as a tree: add a release phase todo, add, move, reorder and remove members, set the work type ([user guide, RELEASE TODOS](user_guide.md#release-todos)).
- **Queue** on a release phase todo (RELEASE EXPLORER, RELEASE TODOS) opens the **queuing dialog**: the revisioning mode, the work type, the review setting and which members go to partners. With *none (manual)* the lane gets, per phase, a GROUP item per own group and a `Notify` after each, a *Wait for notifications* and a phase-hold item between phases, and `Notify done-…` at the end ([§ 4.28](multi_transport_prompt_queue_revised.md#428-the-manual-way-of-a-release-phase-todo)).
- *Retry*, *Cancel group*, *Pause*, *Resume*, *Abort release todo* on its items ([§ 4.30](multi_transport_prompt_queue_revised.md#430-failures-stops-and-changes-of-a-release-todo)).

### With a process

With a release-todo process chosen in the dialog, the release phase todo gets **one process item** that loops over its groups phase by phase, with the phase hold at each phase. The tools: [`tomAi_createReleaseTodo`, `tomAi_updateReleaseTodo`, `tomAi_queueReleaseTodo`, `tomAi_releaseTodoAction`](llm_tools.md#426-processes-the-process-a-quest-follows) and [`tomAi_getReleaseState`](llm_tools.md#tomai_getreleasestate).

## 11. Reference todos and partner lanes

### What it is

A **reference todo** (a pointer) stands in one quest for a todo whose record lives in another: `{id, ref: <quest>/<id>}` and nothing else. It is listed, walked and blocked like a todo of its own; every write reaches the record. A release todo names a group of another quest by such a reference.

A reference to **another quest's group** — a dependency group a release's dependency update filed in the provider's quest, or a group placed with a partner — is walked as that group: a GROUP item over it (queued in the quest that holds the reference, or by `tomAi_acceptPartnerMember`) runs the members the record names in the record's quest, in the queuing lane, one after the other, and writes their claim, status, notes and process position into that quest's file; the group there completes when its members do. A member of a third quest, or one the record's quest placed with another partner, is a hold member: run where it lives. A `prefix*` walk never opens a group: queue the reference as a GROUP item.

**A dependency group is shared.** The dependency update files one group per provider for a release's `change` entries; the first entry filed lists it in its `generated`, but the group belongs to every entry whose todos are its members, never to that first entry alone. Its tracking flow (`tracking@<owner quest>`: filed, accepted, in work, delivered, refused, withdrawn) comes from all of them: withdrawn when every entry is, refused when every one left is, delivered when every one left has ended, in work while one is in work or delivered, else accepted or filed. Every filed todo's tracking flow follows its entry's state mapped onto those statuses (agreed is accepted, available is delivered); a status the flow lacks is never written.

**How a member the provider adds is placed.** A todo the provider adds to the group is placed under its own entry, without a question, by the first of: its `source` (`…#DEP-<n>` of this release's `PRM`); the todo whose work filed it (`filed_by.todo`) when that is an entry's todo; the one entry its `blocked_by` or `dependencies` name a todo of. The update adds it to that entry's `generated` and gives it the entry's `source`, and a todo listed under the wrong entry moves to its own. Only a member nothing attributes is a `memberAdded` proposal; several of them of one entry are one question listing them, answered for all at once or member by member, and a proposal answered once is not asked again in the window ([`tomAi_syncDependencies`](llm_tools.md#tomai_syncdependencies)).

**The proposal questions explain themselves.** Each question the update puts to you can be decided without opening anything else. It opens with the short version: the dependency change (its id, title and provider), the interface section by its heading and id chain, what you are asked to decide, and the recommended answer with its reason. A question on the interface text (the provider changed it, a negotiation ended differently, or our section changed since it was filed) shows both versions as the rendition writes them, a table of the fields and passages that differ (a difference in review marks only is none), why it changed — the revision entries naming the section, the questions answered in it and the commits since the version was filed, or that the history says nothing — and the provider's state: its todo's status and tracking flow, its release, and whether its work is already completed, in which case the new text is not built unless someone reopens the todo. Every answer says what it does and what it does not do (*Send ours to the provider* refreshes the provider's copy and does not reopen its todo); the raw extracts are only in a collapsed appendix.

**The extension runs the update by itself.** A todo the dependency update filed changes — its status, a flow status, a member added — and its `on_event` raises a *dependency update* of the release that owns the entry. The window of that release's quest (the event reaches it through the quest's inbox when it is raised elsewhere) runs the update itself, the same code as `tomAi_syncDependencies` without `askProposals`: it files what is unfiled, takes the todos' state into the `PRM`, checks and applies the plan. The updates of one release within 30 seconds are one run; while a process step of the release is sending in its lane (it may write the `PRM`), the run waits for it to end. Each run is one row in USER NOTIFICATIONS (*Dependency update*) naming what changed and what was applied. The release master hears of it only when something needs judgement — proposals, check findings, failed entries, or a refused write (a revision conflict, a file dirty in an editor) — with the update's result in the event, so it acts on the facts instead of running the update again; the proposals it puts to you with `tomAi_syncDependencies {askProposals: true}`. When the update cannot run there (no tomspecs binary, the release closed, a write the extension cannot attribute, or a step that kept writing the `PRM` for an hour), the release master gets the update to run, with the reason.

A **partner lane**: a member of a release todo can be **placed** with a todo-based partner quest (one whose product does not run `tom_specs` with releases). The partner gets a pointer in its todo file and a request to its quest master, who queues it in one of its lanes or holds it for you. The walk there runs the record and writes status, notes and process position back to the owner's file; the owner's walk waits for it as a hold member.

```yaml
# in the partner's todos.webwork.todo.yaml: the pointer
- id: uam12_alkk-login-screen
  ref: tom_uam/uam12_alkk-login-screen
```

### By hand

In the queuing dialog choose *send to* a quest for a member; the partner's quest master (or you in its window) answers the request in the queue. The todo panel shows a pointer's record read-only with its quest.

### With a process

The queuing places the members (`tomAi_placePartnerMember`); the partner's quest master answers with `tomAi_acceptPartnerMember` (`queue` or `hold`); every answer goes to the owner's release master as an event ([§ 4.26](llm_tools.md#426-processes-the-process-a-quest-follows); [the release model in the todo tools](llm_tools.md#the-release-model-in-the-todo-tools)).

## 12. Candidates and release planning

### What it is

Everything a release of a product might take waits as a **candidate** in the product's **candidates group** (`candidates.<quest>.todo.yaml`, `group_kind: candidates`), fed from four sources: the quest's own todos, **requests** from other quests, the features of the specification not yet delivered, and accepted issues. A candidate's state is the candidate flow (proposed, accepted, refused, withdrawn). A planned release's change set is a **change-set group** (`group_kind: change_set`); in a release in work each taken candidate is a change item of its `PRM` (`CHI-ITEM-<n>`), named in the todo's `change_item`. The release kind decides which categories it takes (emergency D, F; patch A, D, F; minor A, B, C, D, F; major all; initial development none) ([§ 4.23e](llm_tools.md#423e-release-planning-candidates-and-change-sets)).

Refusing a request is always yours; an agent may accept one or recommend refusing it. An agent's add to a change set is only proposed; you confirm it.

### By hand

- **INCOMING REQUESTS** (@TOM PRODUCT): *Incoming* (Accept, Refuse, Open in release planning) and *Sent* (Withdraw) ([user guide, INCOMING REQUESTS](user_guide.md#incoming-requests)).
- **RELEASE PLANNING** (`@T: Release Planning`): a board per product, the candidates column and one column per planned or in-work release; drag a card onto a release to take it, back to take it out; *New planned release*, *Confirm*, *Start release*, *Sync from specification* ([user guide, RELEASE PLANNING](user_guide.md#release-planning)).

### With a process

The `planning` step of `tom_specs` (Phase 0) finalises the change set with the same service; `prompt_qa` (chapter 20) proposes candidates. The tools: `tomAi_proposeChangeItem`, `tomAi_decideCandidate`, `tomAi_planReleaseCandidates`, [`tomAi_planChangeSet`](llm_tools.md#tomai_planchangeset), [`tomAi_syncSpecTodos`](llm_tools.md#tomai_syncspectodos) and [`tomAi_listIncomingRequests`](llm_tools.md#tomai_listincomingrequests).

## 13. The issue flow into candidates

### What it is

Issues are kept in the quests: a GitHub report belongs to the quest that takes its repository in — by default the repositories of its products' projects, changed with `issue_intake: {add, exclude}` in `quest.yaml`; a repository belongs to at most one quest. Accepting a report creates the issue item in the owning product's issue file and files a **candidate** of category F (a defect, with its root cause F1 to F5), D (a fix) or B (added behaviour), or links it to a candidate with the same cause. Once a release has delivered the change item, the **closing steps** verify the fix (`issuekit :verify`), ask you to confirm, and resolve and close the issue; a report from outside gets a comment, the label `awaiting-confirmation` and a confirmation todo due in 14 days.

### By hand

- **INCOMING ISSUES** (@TOM PRODUCT): *Accept*, *Reject*, *Forward to quest…*, *Analyse and decide*, *Start emergency release*.
- **ACCEPTED ISSUES**: the status menu, *Analyse*, *New issue*, *Open in release planning*, *Confirmed* / *Not fixed*.
- **ISSUE VERIFICATION** (@TOM RELEASE): *Verify* per delivered issue.

### With a process

*Analyse and decide* starts `issue_evaluation` (category `issue-acceptance`, input `issue`): it writes `issues/<owner>_<repo>_<n>/analysis.md`, which ends with the decision question. The tools: `tomAi_acceptIssue`, `tomAi_issueClosingSteps` (run in the release's lane for its delivered items) and `tomAi_issueConfirmation` (the reporter's answer).

## 14. The todo fields and the resource notation

### What it is

Beside the ordinary fields, a todo carries what the collaboration mechanisms read ([the release model in the todo tools](llm_tools.md#the-release-model-in-the-todo-tools)):

| Field | What it holds |
| --- | --- |
| `scope.projects` | The packages it touches: full project names, as `tomAi_listProjects` answers them; checked against the project listing |
| `resources` | What it claims beside its packages, in the resource notation |
| `product` | The product it belongs to |
| `work_type` | On a group: the process that runs it when queued, or `none` |
| `review` | `review`, `no_review`, `default` |
| `revisioning_mode` | `main`, `releasebranch-strict`, `releasebranch-free` |
| `phases` | On a group: lists of member ids, run phase after phase |
| `guidelines`, `guidelines_text` | Aspect choices and a Markdown guideline (chapter 21) |
| `on_event` | What happens on a status or flow change or an added member: `unblock`, `notify`, `dependency_update`, instructions |
| `on_done.finished_prompt` | A prompt sent right after the todo once it is completed |
| `processes` | The processes running on it (chapter 5); written by the process tools only |
| `group_kind`, `release`, `release_phase`, `change_item` | The release model; written by the release tools only |
| `status: failed` | The work did not succeed: open, needs attention |

The **resource notation**: `git://<server>/<owner>/<repository>[@<branch>][#<path>]` (a repository, branch or folder), `git-release://<server>/<owner>/<repository>/releases/<tag>[/<asset>]` (a release asset) and `named://<name>` (a named resource, such as the release lease `named://release/<product>@<line>`).

```yaml
- id: uam12_alkk-roles-model
  title: The roles model
  status: not-started
  product: tom_uam
  scope:
    projects: [tom_uam_core]
  resources:
    - git://github.com/al-the-bear/tom_uam#tom_uam_specs/
  review: review
```

### By hand

The todo panel's edit form and the todo editor show and set every field; a `scope.projects` entry the listing does not have is reported when you save.

### With a process

Processes and walks read the fields when an item starts: the leases from `scope.projects` and `resources`, the mode, the review, the guidelines. Agents write them with `tomAi_createQuestTodo` and `tomAi_updateQuestTodo`; the release fields are refused there and written by the release tools.

## 15. The revisioning mode, release branches and worktrees

### What it is

The **revisioning mode** says where a unit's code is worked on: `main` (on the main branch; no parallel release development in the code), `releasebranch-strict` or `releasebranch-free` (on the release's branch `release/<version>`; they differ in how leases are claimed). The quest sets it (`revisioning_mode` in `config/extension_config.<quest>.yaml`, default `main`); a release todo, a queued group or a queued todo overrides it, the first level that sets one winning ([the revisioning mode](llm_configuration.md#the-revisioning-mode-revisioning_mode)). A release branch is cut from the base release's tag in each repository of the release, in its own **worktree** beside the main clone (`tom_ai/vscode@release-1.2.0`), and merged into its line branch once, at the release step ([§ 4.8a](llm_tools.md#48a-release-branches-and-worktrees)): the branch each repository follows (`main`) for the product's newest line, `line/<line>` (e.g. `line/1.x`) for a maintained older line, made from that line's last release tag when a release of it first needs it.

### By hand

*Change…* on the mode line of @TOM QUEST › DEFAULT RESOURCES, or the queuing dialog for a release phase todo. **BRANCHES** and **BRANCH LOG** (@TOM COLLAB) show every branch, its worktree, how far it is ahead or behind, its review and its history. The queue makes or reuses the branches before a unit's first prompt, also for a plain GROUP item or walk. A merged branch and its worktree are removed with `tomAi_removeBranch` (never forced; kept while there is uncommitted or unmerged work).

### With a process

The release-branch chain processes declare `revisioning_mode: [releasebranch-strict, releasebranch-free]`; a process runs only units of the modes it declares. The release step of `tom_specs` merges the release branch into its line with `tomAi_mergeBranch` (step by step: conflicts, the tests on the merged state, publishing, the push; never forced). Every prompt gets the chat variables `revisioning-mode` and `revisioning-mode-source` (usable in a step's `when:`); a prompt that runs on branches also gets `branchWorktrees`, the worktree of each repository.

## 16. Resource leases

### What it is

Before a queue item's work is sent, the queue **claims** the resources its todo needs in the repositories' lease tables (`refs/tom-leases/table`), so no other run, on this machine or another, works on them meanwhile. A claim is all or nothing; while another holder holds one the item waits, and tries again (30 seconds growing to 2 minutes). The window renews its leases every 15 minutes; a lease without renewal for 30 minutes is **stale**, still holds, and only you free it. What the switch does depends on the mode: in `main` claimed (switch on) or only checked (off); in `releasebranch-strict` always claimed; in `releasebranch-free` nothing for the work ([resource leases](llm_configuration.md#resource-leases-leases); [§ 4.25](multi_transport_prompt_queue_revised.md#425-leases-claims-before-the-work-is-sent)).

### By hand

**Proceed anyway** on a waiting item (yours only, confirmed) claims what is free and marks the rest *not protected*. **RESOURCE LEASES** (@TOM COLLAB) shows the tables and the resource log; a stale lease is freed there.

### With a process

The process loop claims each member's leases when it reaches it and gives them back at a phase hold; a process switches the leases for its run with `settings: {leases: on | off}`. An agent that needs more claims it with [`tomAi_claimLeases`](llm_tools.md#48b-resource-leases), at most 15 minutes of waiting, and never edits what it holds no lease on.

## 17. Agent groups, exchanges and messages

### What it is

Runs on one machine talk in **agent groups** through each group's **supervisor**. A run's home group is its chat variable `agent-group`; else the group of the release it works for — a release lane, or a run whose queue item works on a todo of the release, is in the release group `<product>@<version>` (supervised by the release lane as `release_master`); a partner quest's run working a pointer of the release is in the partner group `<product>@<version>/<quest>` (supervised by that quest's quest master, its parent the release group) — else `default` (supervised by the quest master). A collaborator sends only to its supervisor, a supervisor to its collaborators; there is no supervisor across quests.

**A release's groups come and go with it.** The release start writes the release group, each partner placement its partner group; you confirm once, with the start (yours from a view, or the one question an agent's start asks), never per group. When the release ends or is withdrawn its groups are removed and their open exchanges end with "release ended" or "release withdrawn"; a partner group goes with the partner's last placement in the release. Every message is an **exchange** (`tell`, `ask`, `wait`), delivered by the first that fits: into the addressee's waiting turn; with `urgent`, into its running Agent SDK turn; as a **message item** at the front of its lane; into the quest's inbox when no window of it is open ([§ 4.8c](llm_tools.md#48c-agent-collaboration); [§ 4.26 of the queue's design](multi_transport_prompt_queue_revised.md#426-messages-as-queue-items)).

### By hand

You take part through the runs: a prompt you queue into a supervisor's lane (`quest-master`, a release lane) has it ask, tell or answer its collaborators; a message item stands at the front of its lane in the Prompt Queue editor like any item. A run claiming a supervisor role of any other group (a team the quest sets up) asks you to confirm it. **AGENT COLLABORATION** (@TOM COLLAB) shows the groups, their supervisors and collaborators, and the open exchanges; @TOM INFO › NOTIFICATIONS lists group and exchange events. A supervisor is reminded of unanswered exchanges every `collab.reminderMinutes`.

### With a process

A process item runs the lane's message items in its between-prompts slot; a walk at its iteration boundary. A message item runs as its run's coordinator (`release_master`, `quest_master`) through the lane's queued-prompt work type. The tools: `tomAi_sendToAgent`, `tomAi_answerAgent`, `tomAi_closeExchange`, `tomAi_getInbox`, `tomAi_answerForUser`, `tomAi_getCollaborators`, `tomAi_claimSupervisorRole`, `tomAi_releaseSupervisorRole` ([§ 4.8c](llm_tools.md#48c-agent-collaboration)).

## 18. Reviews

### What it is

A group whose review is on gets a **review todo** as its last member when its work starts (before a merge todo), run as `code_reviewer` in the fresh session `reviewer@<run>`. The reviewer reads the change with `tomAi_getReviewContext` and records a verdict against a checklist (completeness, correctness, analysis, tests, documentation, scope, commits) with blocking or advisory findings. Round 1 fails on any finding, later rounds only on a blocking one; a failed round files a rework todo per repository and the next review todo. After three failed rounds you choose: *Another round*, *Stop the group* or *Accept as it is*. A single todo whose review is on gets a review stage in its own item ([the review setting](llm_configuration.md#the-review-setting-reviewsetting); [§ 4.27](multi_transport_prompt_queue_revised.md#427-reviews-the-review-setting-and-the-review-todo)).

The setting `review`, `no_review` or `default` is resolved when the work starts, the most specific level winning: the todo or group, the release todo in the chain, a running process, the run, the quest, the workspace; built in, a release todo's groups are reviewed and other work not.

### By hand

A GROUP item or walk walks the review todo like any member; the item shows *review: on, from …*. You answer the decision after the third failed round.

### With a process

The loop adds and walks the review todo the same way; a process that reviews in its own steps sets `settings: {review: no_review}`. The tools: `tomAi_getReviewContext`, `tomAi_recordReview`, `tomAi_resolveReviewLimit` ([§ 4.26](llm_tools.md#426-processes-the-process-a-quest-follows)).

## 19. Processes that run alone: deputies and the automatic ask

### What it is

A process running in the queue meets decisions while you may be away. The **deputy setting** `{who, afterMinutes}` says who answers an agent's ask (`tomAi_askUser`, the picker, an MD Browser ask) raised by a queued process when you do not: `user` (wait for you, the default), `judge`, `coordinator` (the release master in a release lane, else the quest master) or `questKeeper`, after 0, 1, 3, 5, 15, 30, 60 or 120 minutes. It is set per run, quest and workspace, the innermost winning; a process forces asks to you with `settings: {deputy: user}`. A coordinator or quest keeper that does not answer within `collab.deputyPatienceMinutes` (default 30) gives the question back to you ([the deputy setting](llm_configuration.md#the-deputy-setting-deputy)).

The **automatic ask**: when a process item reaches something only you can do — a decision marked for the user, a decision without a rule or at its loop cap, a user-action step — the extension itself opens an ask with the decision's options, with no agent turn. It is yours only (no hand-over), stays open over a reload, and the item holds until you answer.

### By hand

You answer the asks in the Q&A editor or the panel that shows them; *answered by the judge in 15 min unless you answer* says when the deputy takes over. The **Deputy** button on the work-type line sets the run or quest level; the Configuration editor's *Deputy* section the workspace level. Agents never set it.

### With a process

The deputy answers with `tomAi_answerForUser` (an ask), [`tomAi_decideGate`](llm_tools.md#426-processes-the-process-a-quest-follows) (a gate, repeat or go on, a decision step) or `tomAi_chooseSubprocess` (a suggested subprocess). Never handed over: a decision marked for the user, tool approvals, plan proposals, the release queuing dialog, accepting work at the review limit.

## 20. Prompt quality assurance and the chat panel

### What it is

`prompt_qa` (`_ai/processes/prompt_qa/`, categories `queued-prompt-execution` and `chat-prompt-execution`, input `prompt`, role `todo_planner`) handles a prompt instead of sending it straight to the model: it answers its questions with `tomAi_answerUser`, checks each piece of work against the existing todos and candidates, files it into an existing group, offers a single todo as a suggested todo, proposes a candidate or creates a new group with a work type, adds tests, documentation and consistency checks to each DONE WHEN, and turns the prompt's instructions into `guidelines_text` and aspect choices. It never changes a run's work type.

### By hand

With the work type `none` a chat prompt or a queued prompt goes to the model as it is: you file the todos it leads to yourself (the todo panel, `tomAi_createQuestTodo`), choose their groups and aspects, or queue the prompt into the `planning` lane, whose role is the todo planner.

### With a process

Set `prompt_qa` as the run's or quest's `chatPrompt` (or `queuedPrompt`) work type on the work-type line. The ANTHROPIC/LLM panel then sends a prompt as a process item in its run, and shows the **Now** toggle (only while the chat-prompt work type is a process): pressed, the process runs at once in a fresh one-prompt session based on the panel's session; not pressed, the item is queued *next*.

## 21. Guidelines along the chain, package types and the commit aspect

### What it is

The aspect guidelines a prompt gets are chosen at levels, each overriding the one before: aspect default → workspace → quest default → window → run → role type → role → **process type** → **package types** → queue item → **release** → **group** → **todo** ([aspect guidelines](llm_configuration.md#62-aspect-guidelines)).

- **Along the chain:** a release todo's `guidelines` may set the levels below it (`group:<aspect>`, `todo:<aspect>`), a group's the todo level; a todo's prompt gets the release's, the group's and its own, and their `guidelines_text` after the aspect guidelines.
- **Process type:** a process's `guidelines` keyed by `release`, `group`, `todo`, `prompt`.
- **Package types:** `_ai/aspect_guidelines/package_types/`: `package_types.yaml` names each type with its language, label and aspect choices, and a type may have a `<type>.md` with its own text, sent under *Package guidelines*. A package's types are its language, its buildkit natures and its **custom natures** (`natures:` in its `buildkit.yaml`); the choices of all the packages of a todo's `scope.projects` are combined, and two types choosing differently for one aspect are both sent with a warning.
- **The `commit` aspect:** `per-todo` (commit and push at the end of every todo or plain prompt, the default), `per-group` (the members do not commit; the group's closing step commits once), `none` (the process commits in a step of its own).

### By hand

Choose aspects on the todo panel's edit form (todo, group, release todo), on a queue item, on the run, in the chat panel; the Aspect Guidelines editor's *Package guidelines* tab edits the package types; `tomAi_getAspectGuidelines` shows what a prompt gets and from which level.

### With a process

The chain processes set `commit: per-todo` at their process type; `prompt_qa` may set `commit: per-group` on the groups it files. The queue item shows each aspect's choice and the level it comes from.

## 22. Designing processes

### What it is

Processes are designed with processes. The design processes (category `user-process`, group *Design processes*) are `chain_process_design` (a release-todo → group → todo chain), `short_process_design`, `issue_process_design`, `message_process_design` (a standard run's message handling) and `prompt_process_design`; `process_design` designs any other process. They share their prompts in `_ai/processes/_prompts/design_*.md`. Every definition is checked before it is written: the schema, the categories and inputs, loops and modes, gates and deputies, roles, every path able to end.

### By hand

The **process editor** (`@T: Open Process Editor`, `tomAi.editor.process`) edits a definition: phases, steps, gates with `decidedBy`, categories, group, inputs, settings, guidelines; its validation shows every finding.

### With a process

Start a design process on a todo (*Start process…*) and Proceed through it: you answer its questions, it drafts the definition and writes it with [`tomAi_validateProcess`](llm_tools.md#426-processes-the-process-a-quest-follows) and `tomAi_writeProcess` (a family of chain processes validated together).

## 23. The side bars and the release views

### What it is

| Side bar | Views |
| --- | --- |
| @TOM MANAGEMENT | QUEST MANAGEMENT, PRODUCT MANAGEMENT, WORKSPACES |
| @TOM PRODUCT | PRODUCT, PRODUCT TODOS, CANDIDATES, INCOMING REQUESTS, INCOMING ISSUES, ACCEPTED ISSUES |
| @TOM RELEASE | RELEASES, RELEASE, CHANGE SET, DEPENDENCIES, RELEASE TODOS, ISSUE VERIFICATION |
| @TOM COLLAB | AGENT COLLABORATION, RESOURCE LEASES, BRANCHES, BRANCH LOG |
| @TOM DEPLOY | DEPLOY AND PUBLISH |

The editor pages:

| Page | What it shows |
| --- | --- |
| **DEPLOY AND PUBLISH** (@TOM DEPLOY, `@T: Deploy and Publish`) | The window quest's products as Tom Deploy's `deploykit :status --json` reports them: per product its project and common setup with their states and reasons, its targets grouped packaging / deployment / publishing (state, stale, reasons, what each depends on, the last run), its **Environments** — per environment every deployed unit with its version, its release (or *development*), when and by whom, its health and any secret drift; health is *unknown* until **Check health** reads the status again with `deploykit :status --probe` — and its **Releases** — each release revision with its tag, when it was made, where it was deployed and published, *Open manifest* where deploykit names the manifest, and the product's *Create release* and *Release pipeline*; filters by product, environment and target kind, kept per quest. Each product, setup and target carries exactly the actions deploykit lists as buttons: Open configuration and Show log open their file; every other action starts its process item on the run todo in its hidden lane (`deploy-<product>`, created hidden the first time a process of the product starts) — the environment and release picked where there are several, and for a run (`confirmPlan`) the plan of `deploykit :plan --json` shown first, started only when you confirm it. *Set up a product…* (in the view's header) asks for a product id the answer does not list yet, has `deploykit :setup --prepare` file its group and setup todo, and starts its project setup like any action. An open or failed process item shows beside its target or setup. The view reads the status again when a file under `_ai/quests/<quest>/deploy/` changes, when a process item of a run todo ends, and on Refresh. While no `deploykit` with `:status` is found (looked for like the other tools of the binaries layer), it shows Tom Deploy's example answer, marked as a fixture, with the reason. It presents what deploykit answers and decides nothing. |
| **RELEASES** (@TOM RELEASE) | Every product's releases, released, in work and planned, with their light, kind, line, position and risk; *Start release…*, *Check dependencies*, the folder and the pages below. |
| **RELEASE EXPLORER** (`@T: Release Explorer`) | One page per release: its change items with their trace, dependencies and synchronization points with their checks, the release todos with *Queue*, *Pause*, *Resume*, *Abort*, defects with their red-green evidence, owed take-ins and replays, the change reports, the release's line. |
| **RELEASE TODOS** (`@T: Release Todos`) | The release's todos as an editable tree (chapter 10). |
| **WORKSPACE RELEASE MAP** (`@T: Release Map`) | Every release of the workspace's products as a graph: dependency changes, synchronization points, owed replays and partner members between them, cycles and deadline conflicts. |
| **RELEASE LINES** (`@T: Release Lines`) | One product's lines over time: the releases on each line, the take-ins and replays between them, the stage plan, the last consolidation of a major. |
| **RELEASE PLANNING**, **INCOMING REQUESTS** | Chapter 12. |

**Release events** go to @TOM INFO › USER NOTIFICATIONS: a dependency gate waiting for your decision, a provider's or a request's flow changed, a take-in or replay owed, a request received, a release run at its end. **Status bar items:** `tomAi.processFocus` (the focused todo process and its light), `tomAi.releaseSelection` (the window's product and release) and `tomAi.releasesNeedYou` (🚀 and the number of releases that need you; switched by `tomAi.releases.statusBar`). In the MD Browser each heading of a release's document carries the **section-history badge**: the change items that changed the section, opening its history through the release's rounds.

### By hand

Open the pages from RELEASES, the command palette or each other; their buttons are your own actions (a writing release tool writes without its ask, as in the release's own step).

### With a process

The release's own process reads the same state the views show: each item of the release master starts with `tomAi_getReleaseState`, and the RELEASE EXPLORER's buttons run the same tools as the release's steps (the dependency check, the red-green evidence, the take-in, the release notes). Agents read the views' data with [`tomAi_listReleases`](llm_tools.md#tomai_listreleases), [`tomAi_getReleaseState`](llm_tools.md#tomai_getreleasestate), [`tomAi_getReleaseMap`](llm_tools.md#tomai_getreleasemap), [`tomAi_checkDependencies`](llm_tools.md#tomai_checkdependencies), [`tomAi_sectionHistory`](llm_tools.md#tomai_sectionhistory), [`tomAi_listIncomingRequests`](llm_tools.md#tomai_listincomingrequests).

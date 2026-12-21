# Working with AI agents as a team: what the Tom AI extension does

*How a VS Code extension divides work between agents, runs processes and todo walks, chooses the guidelines for each prompt, lets agents coordinate with each other, and carries a specified product through its releases.*

Most AI coding tools are built around one conversation: you type a prompt, the agent works, you read the answer, you type the next one. That works for a bug fix. It does not work for a product that takes months, spans a dozen repositories, needs a specification before code, ships in releases that depend on other products, and is worked on by several agents, on several machines, while you sleep.

The Tom AI extension for VS Code is our answer to that. It does not replace the agent; it runs Claude through the Agent SDK, the direct Anthropic API, a local LLM or the VS Code language model API. What it adds is everything *around* the agent: where the knowledge lives, how work is cut into pieces, in which order the pieces run, which rules each piece is given, who works where, how agents talk to each other, who decides when a question comes up, how a product moves from one release to the next, and how you, the human, stay in control without sitting in front of the screen.

![The extension in layers: the user interaction on top, releases and products, collaboration, running work, processes and context, the tools and the transports below, the _ai repository beside them](https://raw.githubusercontent.com/al-the-bear/tom_vscode/main/articles/tomspecs_tooling/images/now_overview.svg)

The release model this article refers to, the rules by which a specified product lives through its releases, is described in [TomSpecs Release Cycles](https://github.com/al-the-bear/tom_ai_build/blob/main/tom_specs_model/doc/tom_specs_release_cycles.md). This article describes how the extension carries it out.

## 1. The quest: a center of competence

Everything starts with the **quest**. A quest is a larger piece of work that runs for weeks or months: a product, a framework, a tool. Behind the word is a folder, `_ai/quests/<quest>/`, in one git repository (`_ai`) that every workspace on every machine shares.

What makes a quest more than a project folder is that it brings together **the knowledge for a group of related projects**. The quest `tom_specs`, for example, covers about thirty packages in nine languages: the object model, the generators, the runtimes, the CLI, the editor apps. No single repository could hold what an agent needs to know to work on any one of them. The quest can.

![A quest as a center of competence: its overview, progress, todos, notes, memory, trails and Q&A journal, the repositories it works on, and who reads from it and writes back to it](https://raw.githubusercontent.com/al-the-bear/tom_vscode/main/articles/tomspecs_tooling/images/now_quest_competence.svg)

A quest holds:

| File | What it is for |
| --- | --- |
| `overview.<quest>.md` | What the quest is, its projects, its documents, its principles. Deliberately stable, so it can be cached as the start of every system prompt. |
| `progress.<quest>.md` | What was done, what is open, what comes next. |
| `todos.<quest>.todo.yaml` | The quest's todos (more below), with their archived and deleted siblings. |
| `notes/` | The user's own notes. Agents read them and never write them. |
| `memory/` | Facts the agents learned: curated files the agent writes deliberately, and candidates extracted automatically from each session, which a later pass promotes or drops. |
| `history/` | The trails: every prompt and answer, per machine and session, compact and live. |
| `question_and_answers/` | The Q&A journal: every question an agent asked the user and the answer. |
| `quest.yaml` | The quest's record: its type, its key, the repositories it works on and its **products**. |
| `open_topics`, `deferred` | Topics not yet discussed, and work the user put off on purpose. |

Each workspace window opens one quest. The extension reads the quest's overview into the system prompt, adds the memory, the guidelines and the role, and the agent starts every prompt *already knowing the domain*. When it finishes, it writes back: a progress entry, completed todos, new memory facts, new todos for what it found. Over months the quest becomes the place where the competence for its projects accumulates. A new session, a new machine or a new human gets the same picture.

A quest that delivers software names its **products** in `quest.yaml`: each product has an id, a folder (with its `releases/` folders), and the buildkit projects it is made of; it is addressed as `<product>@<quest>`. PRODUCT MANAGEMENT and the @TOM PRODUCT sidebar show and edit them.

The **quest keeper** keeps the quest current. It runs in the quest's informed session, which reads the quest in once when it is first needed and is compacted after each what-changed prompt and heartbeat. After a todo is completed, a release phase finishes or a release is tagged, it gets a *what-changed* prompt and updates the overview, the progress and its own notes; a **heartbeat** at 12:30 and 21:00 does the same with a status check, and is skipped when nothing changed.

## 2. Todos: the unit of work

Work is cut into **quest todos**. A todo is a YAML record, and it is meant to be implementable without asking anyone:

```yaml
- id: vscimpb208_alde-qa-editor-window-link-quest-filter
  title: "Q&A editor: 'other window' opens that window; quest filter compact"
  status: not-started
  priority: medium
  description: |
    What is wrong, what to do, and DONE WHEN: the condition under which it is finished.
  scope: { projects: [tom_vscode_extension] }
  references: [{ path: src/handlers/qaEditor-handler.ts }]
  decisions:
    - summary: Where the quest filter goes
      decision_needed: "(a) a chip row (b) a dropdown (c) a popup list"
```

A few rules make todos work for agents:

- **Ids come from a tool.** `tomAi_generateIdPrefix` returns a four-letter date code (`alde` reads 2026, December, the 4th, 04:00); with the number and a short description it keeps ids apart across machines and sessions. The number before it orders the group: a walk runs `vscimpb*` lowest first.
- **Decisions come before work.** A todo that needs the user's choice lists the choice in `decisions:` and gets the status `decision-needed`. A walk stops at it and asks; it never guesses.
- **Blocked todos say why.** `blocked_by` names other todos (also in other quests), `blocked_until` names package versions. A todo that completes removes itself from every todo it was blocking; a todo whose last blocker is gone goes back to `not-started` by itself.
- **Groups.** A todo with the status `group` lists its members in `comprised_of`; a group is walked like a list. A group can have a kind: `release`, `release_phase`, `candidates`, `change_set` (sections 9 and 10).
- **Reference todos.** An entry `{id, ref: <quest>/<id>}` stands in one quest for a todo whose record lives in another. It is listed, walked and blocked like a todo of its own; what is done to it is written to the record.
- **Processes on todos.** A todo carries the processes that run on it in its `processes` entry (section 5).
- **Dates and reminders.** `due` (one reminder and an overdue state), `remind` (a schedule) and one-shot `reminders`.
- **The user's own todos** are marked `user_action: true`; a walk passes them.
- **Suggested todos.** A todo an agent noticed for another quest, without being asked, is only suggested (`tomAi_suggestTodo`); the user adds or dismisses it in the Q&A editor.

The numbers tell the scale. The `vscode_extension` quest has 975 archived completed todos and 207 live ones. Its own improvement backlog, the `vscimpb*` group, has 228 archived and 3 live; the release and collaboration work this article describes (the `rcy*` and `cex*` groups) has 140 archived and 23 live.

Next to quest todos there are **session todos**: steps an agent notes for itself while it works on one quest todo. They disappear with the session.

## 3. The queue: prompts that run without you

The **prompt queue** is where work is scheduled. Each queue item is a prompt with optional pre-prompts before it and follow-ups after it, run in order, each waiting for the previous answer. What makes the queue powerful are its item kinds:

| Kind | What it does |
| --- | --- |
| `prompt` / `chat` | A prompt, possibly repeated a number of times. |
| `todo` | One todo of the quest: its record is appended, it is claimed (`in-progress`) when sent, and its completion is checked afterwards. |
| `prefix` | A **walk**: `repeatCount: "vscimpb*"` runs every open todo of the group, lowest number first, one per iteration. |
| `group` | The members of a group todo, in `comprised_of` order. |
| `iteration` | A repeated prompt or walk that is still running. |
| process item | A whole process on a todo, prompt after prompt (section 5). |
| message item | A message from another agent, placed at the front of the lane (section 7). |

![A todo walk: the queue item picks the next open todo, waits at a blocked or decision-needed one, passes the user's own, sends it, checks completion, sends a continuation if it is not done, and goes on](https://raw.githubusercontent.com/al-the-bear/tom_vscode/main/articles/tomspecs_tooling/images/now_todo_walk.svg)

A walk is more careful than a loop. Before each iteration it re-reads the todo file: a todo another session completed meanwhile is skipped, and a `decision-needed` one stops the walk and asks the user.

A **blocked** todo is not stepped over: the walk waits at it. When the blocking todo completes, in this quest or in another, on this machine or another, it removes itself from the blocked todo, the blocked todo returns to `not-started`, and the walk continues by itself. One quest files a todo blocked by a todo in another quest, queues its walk, and the two lanes line up without anyone watching: no polling, no messages, no schedule.

After the turn it checks whether the todo really is completed. If not, it sends up to two **continuations** into the same session ("the todo is not completed yet; finish it or say why not"). Only then does it stop and mark the item as needing attention.

Around the items sit **control items**, which never reach a model: pause, resume or interrupt a run, wait for a todo of another quest to complete, wait until a time, wait for the user to press Continue, a barrier several lanes meet at, **Notify** and **Wait for notifications** (a name written to the machine's notification store and waited for, across windows), a message through VS Code or Telegram, set a chat variable, switch an aspect, turn night mode on. And every item can carry a **done notification**: a prompt queued when the item finishes, in this quest or in another, with the item's outcome and answer filled in.

Items run in **sessions**. A session has a lifetime: `continue` (every prompt continues one conversation), `per-prompt` (every prompt starts again from a base conversation, so a session can hold preparatory context once and run fifty todos against it) or `per-iteration` (one conversation per todo of a walk, its follow-ups included). A session can be based on another, carry its own Anthropic profile and model, and choose whether its turns go into the trail and memory.

Background work is waited for: an agent that starts a long build in the background does not end its turn until it is done, and the queue item shows what it waits on.

## 4. Runs: lanes, standing and per release

A quest has several **runs**. A run is a lane of the queue: its own queue settings, its own sessions (`<session>@<run>`), its own chat variables and its default role. All lanes send in parallel.

![Windows, runs and lanes: the four standard runs and a release lane in one quest's window, a partner member taken into another quest's lane, events and done notifications going back](https://raw.githubusercontent.com/al-the-bear/tom_vscode/main/articles/tomspecs_tooling/images/now_runs_windows.svg)

Every quest has four **standard runs**:

| Run | Role | What it is for |
| --- | --- | --- |
| `default` | — | Prompts and chat; it runs no process and cannot be deleted. |
| `quest-keeper` | `quest_keeper` | The informed session (section 1): the what-changed prompts and the heartbeat. |
| `planning` | `todo_planner` | Turning ideas, issues and requests into todos and change sets; every prompt starts again from the informed session. |
| `quest-master` | `quest_master` | Coordinating the quest's work and answering other quests: partner members, requests, the default agent group (section 7). |

A **release lane** `rel-<product>-<x>_<y>_<z>` exists for every release in work; only the release start creates it (section 9). More lanes can be created for any piece of work. The RUNS view shows every run of every window on the machine: running, waiting for the user, for an event, on a task, paused or idle, and what it waits for.

Each lane has a **work type**: which process runs a todo queued in it, a queued prompt, a chat prompt (`tomAi_getWorkType`, `tomAi_setWorkType`). It is set per run or for the quest, `none` by default; a release lane's work type is locked to its release.

Across quests, `tomAi_sendItemToQuest` puts an item into another quest's run, for instance a walk of the todos one quest filed for another, with a done notification that comes back when it is finished. The Window Status tool shows every window on the machine, its quest, its runs and whether it is alive.

## 5. Processes: the order of the work

A **process** is a definition of how a kind of work proceeds: phases, steps and sub-steps, each with a prompt, a role, a session, and at the end of a phase a **gate**. Processes live in `_ai/processes/<id>/` as a YAML definition plus a Markdown description, and are edited in a process editor.

![A process: a definition of phases, steps, gates and post-gate steps; the todo holding the position; Proceed queuing the step's prompt and a move marker in the lane; a process item running the whole process; a state-only process moved by status](https://raw.githubusercontent.com/al-the-bear/tom_vscode/main/articles/tomspecs_tooling/images/now_process.svg)

The `tom_specs` process takes a product from a project idea through a solution blueprint, the detailed specifications, CodeSpecs, test derivation and implementation to acceptance, and then through every release after it (section 9). Other processes cover idea-to-todos, a team document review, issue evaluation, a process design.

How a process runs:

- **Every process runs on a todo.** Its position (process, phase, step, iteration, the lane) is the todo's `processes` entry; it is started with *Start process…* or `tomAi_startProcess`. The system prompt carries it: the phase, the step, what the step asks for, the post-gate todos.
- **Proceed** in the PROCESS view queues the current step's prompt in the todo's lane, with a process-move marker. When the queue reaches the marker with everything before it done, the position moves on.
- **Repeatable steps** (a review round repeated until no question is left), `when:` conditions an agent may judge to leave a step out, and **decision steps** where the user (or the agent, when allowed) chooses the next target.
- **Subprocesses and branches.** A step lists the processes it may start. A subprocess runs on top of the process stack and hands outputs back; a branch hands nothing back.
- **Gates** run against checklists and write a gate report, with who decided. A failed gate goes back to the step its `onFail` names. **Post-gate todos** are filed by the gate and done before the next phase.
- **Roles.** Each step names a role (`spec_author`, `codespecs_designer`, `code_reviewer`, ...), which brings its own instructions and tool set.
- **State-only processes.** A flow facet `<id>.flow.yaml` alone describes statuses and the moves between them, with no prompts: the candidate flow and the issue flow are such processes. `tomAi_setFlowStatus` moves one, checked against the facet.

A **process item** runs a whole process on a todo as one queue item, without anyone pressing Proceed.

![A process item: queued in the todo's lane; it sends each step's prompt, runs the between-prompts slot, advances; holds stop it without holding a model turn; at a gate the user or a deputy decides](https://raw.githubusercontent.com/al-the-bear/tom_vscode/main/articles/tomspecs_tooling/images/now_process_item.svg)

Between two prompts it works off what has queued up meanwhile: the step's open child todos, message items, an item placed *next*. It **holds** without holding a model turn when it must wait: a todo blocked or decision-needed, a lease another run holds, a phase hold, a child's Wait, an item that needs attention. Its position stays in the todo's `processes` entry, marked `queuedBy` with the item, so the PROCESS view shows it as it moves.

Processes are what lets an agent work for hours on something larger than a todo list without losing the order: the process says where it is, the gate says whether it may go on, and the user is asked exactly at the points the process defines.

## 6. Guidelines and aspects: the right rules for each prompt

An agent needs rules: coding guidelines, test conventions, documentation rules, commit etiquette. Put all of them in every prompt and the context fills with rules that do not apply. Put none in and the agent does what agents do by default.

The extension assembles the rules per prompt.

![How a prompt is assembled: the system prompt from the profile's template, the role, the process position, the quest overview and memory and the system aspects; the user turn from its template, the user aspects and the prompt; the aspect levels below](https://raw.githubusercontent.com/al-the-bear/tom_vscode/main/articles/tomspecs_tooling/images/now_prompt_assembly.svg)

**Guidelines** are Markdown files in `_agent_guidelines/` folders, at three levels: the root (every workspace), the workspace folder, and each project. A file of the same path at a lower level wins. Rules are written as headings that name their detail file, `## [quest_todos.md § 3] Every id comes from tomAi_generateIdPrefix`, so the short rule stands in the prompt and the agent reads the detail with `tomAi_readGlobalGuideline` when it needs it.

**Aspects** choose which guideline files reach a prompt. An aspect is a dimension (`dart`, `documentation`, `question style`, `night mode`, `fleet`, ...) with choices, each choice a file: `dart/packages.md` or `dart/flutter.md`, `question_style/full.md` or `concise.md`. The choice is made at thirteen levels, the last one winning:

> aspect default → workspace → quest default → window → run → role type → role → process type → package types → queue item → release → group → todo

So the `tom_specs` quest chooses `dart/packages` by default, the package types of a Flutter app's projects choose `dart/flutter`, the role `code_reviewer` adds its review rules, and night mode switches every question to a todo decision instead of a blocking ask. A release todo sets the levels below it (`group:<aspect>`, `todo:<aspect>`), a group the todo level. A choice can also be conditional (`when:` / `remove_when:`), or several choices can be combined.

**Prompt templates** wrap the user's text (`${userMessage}`, chat variables, files), and **chat variables** carry the run's parameters (the quest, the role, the todo, the process position, custom values a process declares).

## 7. Collaboration: who works where, and how agents talk

Several runs, several windows and several machines work on the same repositories at the same time. The extension coordinates them in four ways.

### Resource leases

A queue item claims the resources its todo touches before it is sent: the folders of the projects in `scope.projects`, and the resources the todo names, written `git://<server>/<owner>/<repo>[@<branch>][#<path>]`, `git-release://…/releases/<tag>` or `named://<name>`. Two resources overlap when one path is a prefix of the other by whole segments. The claim is all or nothing; while another run holds one of them the item waits, and *Proceed anyway* (yours) claims what is free and marks the rest unprotected.

![Resource leases: waiting, held, renewed every 15 minutes, released when the work ends, stale after 30 minutes without renewal and freed only by the user; what is claimed and the revisioning modes](https://raw.githubusercontent.com/al-the-bear/tom_vscode/main/articles/tomspecs_tooling/images/now_leases.svg)

The lease table of a repository is a git ref, `refs/tom-leases/table`, so every machine sees it. The window renews its leases every 15 minutes; a lease without renewal for 30 minutes is **stale**, still holds, and only the user frees it. RESOURCE LEASES shows the tables and the resource log. An agent that needs more than its todo named claims it with `tomAi_claimLeases`.

### Release branches

The **revisioning mode** says where a release's code is worked on: `main` (the main branch), or `releasebranch-strict` / `releasebranch-free` (the branch `release/<version>`). A release branch is cut from the base release's tag, with one worktree per repository beside the main clone (`<main clone>@release-<version>`); `tomAi_mergeBranch` brings it back into its line step by step (conflicts, the tests on the merged state, publishing, the push) and never forces. BRANCHES and BRANCH LOG show every branch and what happened to it.

### Messages and agent groups

Runs belong to **agent groups**: a release's lane to the release's group `<product>@<version>`, supervised by the run's `release_master`; the other runs to the quest's `default` group, supervised by the quest master. A collaborator sends only to its supervisor, a supervisor to its collaborators; there is no supervisor across quests, so questions across quests go quest master to quest master.

![Messages between agents: tell, ask or wait; delivered into the waiting turn, into a running turn when urgent, as a message item at the front of the lane, or into the quest's inbox; agent groups and supervisors](https://raw.githubusercontent.com/al-the-bear/tom_vscode/main/articles/tomspecs_tooling/images/now_messages.svg)

`tomAi_sendToAgent` sends a *tell*, an *ask* or a *wait*. The message reaches the addressee's waiting turn, or (urgent, on the Agent SDK) its running turn, or a **message item** at the front of its lane, or the quest's inbox while its window is closed. `tomAi_answerAgent` answers; `tomAi_getInbox` lists the open exchanges. A supervisor may answer a collaborator's ask for the user (`tomAi_answerForUser`), never a tool approval or a plan. AGENT COLLABORATION shows the groups, their members and their exchanges.

### Deputies and reviews

A process running unattended reaches decisions: a gate decided by an agent, repeat or go on, a decision step, the choice of a subprocess. Each goes to the user first, for a delay the user sets (0 to 120 minutes), then to a **deputy**: the **judge** (role `quality_assurance`), the **coordinator** (the release's `release_master`, else the quest master) or the **quest keeper**. A deputy decides with `tomAi_decideGate` or `tomAi_chooseSubprocess` and records why; one silent for 30 minutes hands the decision back. Never handed over: a decision marked for the user, the queuing dialog of a release, accepting work at the review limit.

![Reviews and deputies: the review todo before the merge, its verdict, rework per repository, the user's choice after three failed rounds; decisions going to the user first, then to a deputy](https://raw.githubusercontent.com/al-the-bear/tom_vscode/main/articles/tomspecs_tooling/images/now_reviews_deputies.svg)

A group whose review setting is on gets a **review todo** before its merge, run as `code_reviewer`. `tomAi_getReviewContext` gives the reviewer the change per repository and the earlier rounds; `tomAi_recordReview` records the verdict against a checklist (completeness, correctness, analysis, tests, documentation, scope, commits) with blocking or advisory findings. Round 1 fails on any finding, later rounds only on a blocking one; a failed round files a rework todo per repository and the next review todo. After three failed rounds the user chooses: another round, stop the group, or accept as it is.

## 8. You, the user: asked at the right moment, informed everywhere else

An unattended agent has two failure modes: it guesses where it should have asked, or it blocks on a question while you are away. The extension gives the agent tools for both sides.

**Asking.** `tomAi_askUser` puts numbered questions with choice buttons to the user. `tomAi_askUserPicker` offers a pick list. `tomAi_askInMdBrowser` shows a whole document with buttons, for decisions that need a page of background. All of them block and wait as long as necessary: hours, a weekend. The workspace's asking guideline tells the agent how to write a question: the background, why it is asked, each option with pros and cons, a recommendation. Every question and its answer go into the quest's Q&A journal.

**Answering without blocking.** `tomAi_answerUser` answers a question the user asked in passing, with suggested follow-up prompts or todos he may add with one click. **Needs attention** (`tomAi_needsAttention`) collects what the user must act on, with the action as a button.

**USER NOTIFICATIONS** lists what happened that the user should know: who decided what, what a deputy did, what a release needs. Release events have their own types: a dependency gate waiting for your decision, a provider's or a request's flow changed, a take-in or replay owed, a request received, a release run at its end. The status bar's 🚀 item counts the release entries that need you.

**The MD Browser** renders documents with the review notation: questions with answer fields, inline change marks to accept or reject, comments. Specification reviews, release plans and these articles are read and answered there. In a release's documents each heading carries a **section-history badge**: the change items that changed the section, across the release's rounds (`tomAi_sectionHistory`).

**Telegram.** A quest can be connected to a Telegram bot: notifications, questions and answers reach the phone, and the user can answer, queue a prompt or pause a run from there.

**Plan mode.** An agent can be put into plan mode: it reads and plans, every write tool refuses, and it proposes the plan for the user to accept.

## 9. Releases: a product through its life

A specified product does not end at its first delivery. Each later version is a **release**: one change set, run once through the `tom_specs` process, in a release folder of its own (`<product folder>/releases/<version>/`) with its release document `PRM`. The model behind it, with its four kinds (emergency, patch, minor, major), its lines, its change marks and its rules for releases in parallel, is [TomSpecs Release Cycles](https://github.com/al-the-bear/tom_ai_build/blob/main/tom_specs_model/doc/tom_specs_release_cycles.md).

### The release paths of `tom_specs`

`tom_specs` is one process for every run of a product's life ([RCY-PTH](https://github.com/al-the-bear/tom_ai_build/blob/main/tom_specs_model/doc/tom_specs_release_cycles.md#rcy-pth-the-release-paths-of-tom_specs)). Every run starts in **Phase 0** (release start, planning, intent rounds, the impact walk, the path proposal, gate G0) and follows one of four paths: the **initial development** (Phases 1 to 8), the **full path** (the phases the change set touches), the **short path** (Phase S, for small change sets, with an escalation to the full path) or the **emergency path** (Phase E). Every path ends in the **release phase R**: regression, final documents and the release report, the delivery record, gate GR, then the tag, the merge and the hand-over.

### Starting a release

`tomAi_startRelease` (and *Start release…* in RELEASES, the PRODUCT view, RELEASE PLANNING and the issue views) starts a release all or nothing: it creates the release folder from the base release's (`tomspecs :spec-release-create`), the **release todo** (`group_kind: release`), the release lane `rel-<product>-<x>_<y>_<z>`, starts `tom_specs` on the release todo in that lane, claims the **release lease** `named://release/<product>@<line>` (one release of a line in work at a time; an emergency takes none) and hands the planned change set to the release. Without a version it proposes the next one from the last released; without a base, the newest released release of the line. An agent's start is asked of you first.

### Release todos and partners

The work of a release is in **release phase todos** under the release todo, one per release phase that needs work, each holding groups and todos of the quest and members placed with partner quests.

![A release: its lane, its release todo with release phase todos, a member placed with a partner quest as a reference todo, and the four steps of queuing a release phase todo](https://raw.githubusercontent.com/al-the-bear/tom_vscode/main/articles/tomspecs_tooling/images/now_release_todo.svg)

`tomAi_queueReleaseTodo` queues a release phase todo after checking the release todo's plan and the release lease, and opens the **queuing dialog** for you: the revisioning mode, the work type, the review setting, and which members go to partners. With a process the phase runs as one process item with phase holds; without one as group walks, each ending with a Notify. A member placed with a partner (`tomAi_placePartnerMember`) becomes a reference todo in the partner's todo file; the partner's quest master queues it in one of its lanes or holds it (`tomAi_acceptPartnerMember`), and status, notes and process position are written to the owner's record. `tomAi_updateReleaseTodo` re-plans; `tomAi_releaseTodoAction` pauses, resumes, retries, aborts or withdraws.

While its process runs, a release's events go to its `release_master`; a **release watch** checks quietly every 10 minutes for a phase finished, a deadline at risk (within 7 days), a stale lease or a window gone.

### Candidates and planning

What a release changes is chosen from the product's **candidates**.

![From candidates to a change set: own todos, requests from other quests, features of the specification and accepted issues become candidates; RELEASE PLANNING takes them into a planned release's change set or a release in work's PRM](https://raw.githubusercontent.com/al-the-bear/tom_vscode/main/articles/tomspecs_tooling/images/now_candidates_planning.svg)

Every product has a candidates group, fed from four sources ([RCY-CAN](https://github.com/al-the-bear/tom_ai_build/blob/main/tom_specs_model/doc/tom_specs_release_cycles.md#rcy-can-candidates-and-change-sets)): the quest's own todos, **requests** from other quests (`tomAi_proposeChangeItem`), the features of the specification not yet delivered (`tomAi_syncSpecTodos`) and accepted issues. A request arrives *proposed* and waits in **INCOMING REQUESTS** (its Incoming tab; the Sent tab lists the quest's own requests elsewhere); accepting is open to agents, refusing is always yours.

**RELEASE PLANNING** is a board per product: the candidates column and a column per planned or in-work release. Dragging a card onto a release takes it (`tomAi_planChangeSet`): into a planned release's change-set group, or into a release in work's `PRM` as a change item `CHI-ITEM-<n>`, with the todo's `change_item`. The release kind decides which categories it takes; an agent's add is only proposed, and you confirm it.

Dependencies on other products are part of the specification: each is a dependency change in the `PRM` (`tomAi_addDependencyChange`), filed as a todo or a request in the provider's quest (`tomAi_fileDependencyChanges`), kept level by `tomAi_syncDependencies` and double-checked by `tomAi_checkDependencies`.

### The release views

| View | What it shows |
| --- | --- |
| **RELEASES** (@TOM RELEASE) | Every product's releases, released, in work and planned, with *Start release…*, *Check dependencies*, the release folder and the pages below. Beside it RELEASE, CHANGE SET, DEPENDENCIES, RELEASE TODOS and ISSUE VERIFICATION. |
| **RELEASE EXPLORER** | One page per release: its change items with their trace, dependencies and synchronization points with their checks, the release todos with Queue, Pause, Resume and Abort, defects with their red-green evidence, owed take-ins and replays, the change reports, and the release's line. |
| **WORKSPACE RELEASE MAP** | Every release of every product of the workspace as a graph: the dependency changes, synchronization points, owed replays and partner members between them. |
| **RELEASE LINES** | One product's lines over time: its releases on each line, the take-ins and replays between them, the stage plan, and the last consolidation of a major (`tomAi_consolidate`). |
| **RELEASE PLANNING** | The candidates and the change sets (above). |
| **INCOMING REQUESTS** | Requests to the product, and the quest's own requests elsewhere (above). |

### Issues

An issue reported in a repository belongs to the quest that takes that repository in: by default the repositories of its products' projects, changed with `issue_intake`; a repository belongs to at most one quest.

![Issues owned by a quest: a report, INCOMING ISSUES, a candidate of category F, D or B, a release taking it, the defect through the specification, the closing steps and the reporter's confirmation](https://raw.githubusercontent.com/al-the-bear/tom_vscode/main/articles/tomspecs_tooling/images/now_issue_flow.svg)

**INCOMING ISSUES** shows the reports; accepting one (`tomAi_acceptIssue`) creates the issue item and files a candidate of category F (a defect, with its root cause F1 to F5), D or B in the owning product's candidates, or links it to one with the same cause. A defect is fixed through the specification: the requirement clarified, the regression test red on the base and green on the release (`tomAi_defectRedGreen`). When the release has delivered it, `tomAi_issueClosingSteps` verifies, asks you to confirm, and resolves and closes the issue; a report from outside waits 14 days for the reporter's confirmation (`tomAi_issueConfirmation`).

## 10. Management: seeing what runs

A set of views shows the state of the work:

- **The todo panel** across quests: one quest, the open windows' quests or all; live, archived and deleted; grouped by quest; filtered by status, tag, date.
- **The queue editor**: every item with its kind and status, its stages, its answer, its session, a process item's steps nested under it; resend from the stage that failed, continue on another profile when one ran out of credit.
- **RUNS** and **PROCESS**: each run's state and what it waits for; each todo's process position; the review documents a step asks the user to read; reset a run or its process.
- **QUEST MANAGEMENT** and **PRODUCT MANAGEMENT**: the quests of the workspace, their repositories and their products.
- **@TOM PRODUCT**, **@TOM RELEASE**, **@TOM COLLAB**: the products, the releases and the collaboration views of sections 7 and 9.
- **Q&A editor**: every open and answered question of every window, Needs attention, suggested todos.
- **Window Status**: every window on the machine, alive or not, its quest, runs, queue and build.
- **Logs** and **TOOL USE**: the live trail of every session, the tool log, token usage, the timing of every tool call.

## 11. The tool surface

All of this is reachable by the agent itself, through about 310 `tomAi_*` tools exposed over MCP: quest todos and session todos, the queue and its items, runs, sessions and processes, memory and trails, guidelines and aspects, the asking tools, the MD Browser, git reads and writes, the language server (symbols, references, rename, code actions), notebooks, issues and test reports, leases, branches, messages, reviews and deputies, products, candidates and releases, and a large family of TomSpecs tools that read, edit, validate, lint (`tomAi_specLint`) and render structured specification documents.

That is what makes the arrangement self-sustaining: an agent working a todo files the todos it discovers, queues the follow-up walk, sends a request to another quest, asks its supervisor or the user when it must, and records what it learned, all with the same tools the user has in the panels.

## Further reading

- [TomSpecs Release Cycles](https://github.com/al-the-bear/tom_ai_build/blob/main/tom_specs_model/doc/tom_specs_release_cycles.md): how a specified product lives through its releases, from candidates and change sets through change marks, defects, releases in parallel and dependencies to the release paths of `tom_specs`.

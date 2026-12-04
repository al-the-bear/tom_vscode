# Working with AI agents as a team: what the Tom AI extension does today

*How a VS Code extension divides work between agents, runs processes and todo walks, chooses the guidelines for each prompt, and turns a quest into a center of competence for a group of related projects.*

Most AI coding tools are built around one conversation: you type a prompt, the agent works, you read the answer, you type the next one. That works for a bug fix. It does not work for a product that takes months, spans a dozen repositories, needs a specification before code, and is worked on by several agents, on several machines, while you sleep.

The Tom AI extension for VS Code is our answer to that. It does not replace the agent; it runs Claude through the Agent SDK, the direct Anthropic API, a local LLM or the VS Code language model API. What it adds is everything *around* the agent: where the knowledge lives, how work is cut into pieces, in which order the pieces run, which rules each piece is given, who decides when a question comes up, and how you, the human, stay in control without sitting in front of the screen.

This article describes what exists today. A companion article, [What comes next: collaboration and execution](tomspecs_tooling_cex.md), describes what is being built on top of it.

![The extension in layers: the agent transports at the bottom, the quest, queue, processes and guidelines above them, the user interaction surfaces on top, all of it kept in one _ai repository](images/now_overview.svg)

## 1. The quest: a center of competence

Everything starts with the **quest**. A quest is a larger piece of work that runs for weeks or months: a product, a framework, a tool. Behind the word is a folder, `_ai/quests/<quest>/`, in one git repository (`_ai`) that every workspace on every machine shares.

What makes a quest more than a project folder is that it brings together **the knowledge for a group of related projects**. The quest `tom_specs`, for example, covers about thirty packages in nine languages: the object model, the generators, the runtimes, the CLI, the editor apps. No single repository could hold what an agent needs to know to work on any one of them. The quest can.

![A quest as a center of competence: its overview, progress, todos, notes, memory, trails and Q&A journal, the repositories it works on, and who reads from it and writes back to it](images/now_quest_competence.svg)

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
| `quest.yaml` | The quest's record: its type and the repositories it works on. |
| `open_topics`, `deferred` | Topics not yet discussed, and work the user put off on purpose. |

Each workspace window opens one quest. The extension reads the quest's overview into the system prompt, adds the memory, the guidelines and the role, and the agent starts every prompt *already knowing the domain*. When it finishes, it writes back: a progress entry, completed todos, new memory facts, new todos for what it found. Over months the quest becomes the place where the competence for its projects accumulates. A new session, a new machine or a new human gets the same picture.

A **quest refresh** keeps it current: after a configurable number of prompts the extension queues a prompt that reads the recent trails and brings the overview, progress and short description up to date.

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
- **Groups.** A todo with the status `group` lists its members in `comprised_of`; a group is walked like a list.
- **Dates and reminders.** `due` (one reminder and an overdue state), `remind` (a schedule) and one-shot `reminders`.
- **The user's own todos** are marked `user_action: true`; a walk passes them.

The numbers tell the scale. The `vscode_extension` quest alone has archived 760 completed todos since June 2026, most of them in November; 257 are live as this is written. The `vscimpb*` group, the extension's own improvement backlog, has 217 completed, 8 not started and one in progress today.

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

![A todo walk: the queue item picks the next open todo, waits at a blocked or decision-needed one, passes the user's own, sends it, checks completion, sends a continuation if it is not done, and goes on](images/now_todo_walk.svg)

A walk is more careful than a loop. Before each iteration it re-reads the todo file: a todo another session completed meanwhile is skipped, and a `decision-needed` one stops the walk and asks the user.

A **blocked** todo is not stepped over: the walk waits at it. When the blocking todo completes, in this quest or in another, on this machine or another, it removes itself from the blocked todo, the blocked todo returns to `not-started`, and the walk continues by itself. That is a very simple and very powerful coordination mechanism. One quest files a todo blocked by a todo in another quest, queues its walk, and the two lanes line up without anyone watching: no polling, no messages, no schedule.

After the turn it checks whether the todo really is completed. If not, it sends up to two **continuations** into the same session ("the todo is not completed yet; finish it or say why not"). Only then does it stop and mark the item as needing attention.

Around the items sit **control items**, which never reach a model: pause or resume a run, wait for a todo of another quest to complete, wait until a time, wait for the user to press Continue, a barrier several lanes meet at, a notification through VS Code or Telegram, set a chat variable, switch an aspect, turn night mode on. And every item can carry a **done notification**: a prompt queued when the item finishes, in this quest or in another, with the item's outcome and answer filled in.

Items run in **sessions**. A session has a lifetime: `continue` (every prompt continues one conversation), `per-prompt` (every prompt starts again from a base conversation, so a session can hold preparatory context once and run fifty todos against it) or `per-iteration` (one conversation per todo of a walk, its follow-ups included). A session can be based on another, carry its own Anthropic profile and model, and choose whether its turns go into the trail and memory.

Background work is waited for: an agent that starts a long build in the background does not end its turn until it is done, and the queue item shows what it waits on.

## 4. Runs: several lanes in one quest

A quest can have several **process runs**. A run is a lane of its own: its own queue settings, its own sessions (`<session>@<run>`), its own process position, its own chat variables. The `default` run always exists; others are created per piece of work, such as a change, a review, or a process instance.

![Windows, runs and lanes: one window per quest, several runs per quest each with its own lane, items sent between quests with a done notification back, all windows of a machine sharing one _ai clone](images/now_runs_windows.svg)

Runs send in parallel. One run can walk the implementation todos while another runs a specification review and a third waits for the user. The RUNS panel shows each run's state: running, waiting for the user, waiting for an event, waiting on a task, paused or idle, and what it waits for.

Across quests, `tomAi_sendItemToQuest` puts an item into another quest's window, for instance a walk of the todos one quest filed for another, with a done notification that comes back when it is finished. The Window Status tool shows every window on the machine, its quest, its runs and whether it is alive (a heartbeat every few seconds).

## 5. Processes: the order of the work

A **process** is a definition of how a kind of work proceeds: phases, steps and sub-steps, each with a prompt, a role, a session, and at the end of every phase a **gate**. Processes live in `_ai/processes/<id>/` as a YAML definition plus a Markdown description, and are edited in a process editor.

![A process: phases of steps, each step with a prompt, role and session, a gate at the end of each phase, Proceed moving the run to the next step, subprocesses and branches started from a step](images/now_process.svg)

The `tom_specs` process, for example, takes a product from a project idea through a solution blueprint, the detailed specifications, CodeSpecs, test derivation and implementation to business acceptance, with gates G2 to G8, a change mode for existing applications, and a short path for small changes. Other processes cover idea-to-todos, a team document review, a process design.

How a process runs:

- **The run's position** is kept in a state file per run. The system prompt carries it: the phase, the step, what the step asks for, the post-gate todos.
- **Proceed** queues the current step's prompt in the run's lane, with a process-move marker. When the step's items are done, the run moves on.
- **Repeatable steps** (a review round repeated until no question is left), `when:` conditions an agent may judge to leave a step out, and **decision steps** where the user (or the agent, when allowed) chooses the next target.
- **Subprocesses and branches.** A step lists the processes it may start. A subprocess runs on top of the process stack and hands outputs back; a branch hands nothing back.
- **Gates** run against checklists (one per gate, versioned) and write a gate report. A failed gate goes back to the step its `onFail` names.
- **Post-gate todos** are filed by the gate and done before the next phase.
- **Roles.** Each step names a role (`spec_author`, `codespecs_designer`, `code_reviewer`, ...), which brings its own instructions and tool set.

Processes are what lets an agent work for hours on something larger than a todo list without losing the order: the process says where it is, the gate says whether it may go on, and the user is asked exactly at the points the process defines.

## 6. Guidelines and aspects: the right rules for each prompt

An agent needs rules: coding guidelines, test conventions, documentation rules, commit etiquette. Put all of them in every prompt and the context fills with rules that do not apply. Put none in and the agent does what agents do by default.

The extension assembles the rules per prompt.

![How a prompt is assembled: the system prompt from the transport, the role, the quest overview, the memory, the guideline indexes and the aspect choices; the user's prompt with its template, the todo record and the process context](images/now_prompt_assembly.svg)

**Guidelines** are Markdown files in `_agent_guidelines/` folders, at three levels: the root (every workspace), the workspace folder, and each project. A file of the same path at a lower level wins. Rules are written as headings that name their detail file, `## [quest_todos.md § 3] Every id comes from tomAi_generateIdPrefix`, so the short rule stands in the prompt and the agent reads the detail with `tomAi_readGlobalGuideline` when it needs it.

**Aspects** choose which guideline files reach a prompt. An aspect is a dimension (`dart`, `documentation`, `question style`, `night mode`, `fleet`, ...) with choices, each choice a file: `dart/packages.md` or `dart/flutter.md`, `question_style/full.md` or `concise.md`. The choice is made at nine levels, the last one winning:

> aspect default → workspace → quest default → window → run → role type → role → queue item → todo

So the `tom_specs` quest chooses `dart/packages` by default, a Flutter app's todo overrides it with `dart/flutter`, the role `code_reviewer` adds its review rules, and night mode switches every question to a todo decision instead of a blocking ask. A choice can also be conditional (`when:` / `remove_when:`), or several choices can be combined.

**Prompt templates** wrap the user's text (`${userMessage}`, chat variables, files), and **chat variables** carry the run's parameters (the quest, the role, the todo, the process position, custom values a process declares).

## 7. You, the user: asked at the right moment, informed everywhere else

An unattended agent has two failure modes: it guesses where it should have asked, or it blocks on a question while you are away. The extension gives the agent tools for both sides.

**Asking.** `tomAi_askUser` puts numbered questions with choice buttons to the user. `tomAi_askUserPicker` offers a pick list. `tomAi_askInMdBrowser` shows a whole document with buttons, for decisions that need a page of background. All of them block and wait as long as necessary: hours, a weekend. The workspace's asking guideline tells the agent how to write a question: the background, why it is asked, each option with pros and cons, a recommendation. Every question and its answer go into the quest's Q&A journal.

**Answering without blocking.** `tomAi_answerUser` answers a question the user asked in passing, with suggested follow-up prompts or todos he may add with one click.

**The MD Browser** renders documents with the review notation: questions with answer fields, inline change marks to accept or reject, comments. Specification reviews, release plans and these articles are read and answered there.

**Telegram.** A quest can be connected to a Telegram bot: notifications, questions and answers reach the phone, and the user can answer, queue a prompt or pause a run from there.

**Plan mode.** An agent can be put into plan mode: it reads and plans, every write tool refuses, and it proposes the plan for the user to accept.

**Notifications** go to VS Code, the status bar or Telegram, by urgency.

## 8. Management: seeing what runs

A set of views shows the state of the work:

- **The todo panel** across quests: one quest, the open windows' quests or all; live, archived and deleted; grouped by quest; filtered by status, tag, date.
- **The queue editor**: every item with its kind and status, its stages, its answer, its session; resend from the stage that failed, continue on another profile when one ran out of credit.
- **RUNS** and **PROCESS**: each run's position, state and what it waits for; the review documents a step asks the user to read; reset a run or its process.
- **QUEST MANAGEMENT**: the quests of the workspace, their short descriptions, their repositories; open a quest's window.
- **Q&A editor**: every open and answered question of every window.
- **Window Status**: every window on the machine, alive or not, its quest, runs, queue and build.
- **Logs**: the live trail of every session, the tool log, token usage, the timing of every tool call.

## 9. The tool surface

All of this is reachable by the agent itself, through about 230 `tomAi_*` tools exposed over MCP: quest todos and session todos, the queue and its items, runs, sessions and processes, memory and trails, guidelines and aspects, the asking tools, the MD Browser, git reads and writes, the language server (symbols, references, rename, code actions), notebooks, issues and test reports, and a large family of TomSpecs tools that read, edit, validate and render structured specification documents.

That is what makes the arrangement self-sustaining: an agent working a todo files the todos it discovers, queues the follow-up walk, sends a request to another quest, asks the user when it must, and records what it learned, all with the same tools the user has in the panels.

## 10. What the current backlog added

The extension improves itself through its own queue. The `vscimpb*` group shows what that looks like day to day. Completed recently:

- blocked todos follow their blockers across quests on every status change;
- todos with target dates and reminder schedules;
- every queue item shows its kind and status (PENDING TODO, SENT CHAT, PENDING GROUP, ...);
- interrupting a running prompt softly (at the next tool result) or hard;
- a process run's subject shown as a chat variable;
- the PROCESS view links the review documents and a spec root's status matrix;
- an iteration item can let the next item go first;
- the Q&A journal stores every ask and answer;
- a workspace template packs every level's guidelines and sets up a two-level workspace;
- links for todo ids and file names in the MD Browser and the live trail;
- the Q&A editor opening the window a question came from, with a compact quest filter;
- a run's status chip that opens its window and selects the run;
- QUEST MANAGEMENT opening a quest's window by its name;
- the workspace template carrying the root's skills.

These are small things, and that is the point. The large structures (quests, todos, the queue, runs, processes, aspects) are in place. The daily work is making them faster to read and to steer.

## 11. What it does not do yet

Today every run works in the quest's working trees directly, on the main branch. Two runs on one machine or two machines on one repository coordinate by convention: one writer per repository, committing by path, never discarding what they did not write. Agents in different runs do not talk to each other; they communicate through todos and queued items. A release of a product that depends on changes in three other quests is lined up by blocked todos, but it is planned by hand.

That is what the next stage, collaboration and execution, is about. It is described in the companion article: [What comes next: collaboration and execution](tomspecs_tooling_cex.md).

## Further reading

- [Release cycles and dependencies](https://github.com/al-the-bear/tom_ai_build/blob/main/ideas/release_cycles/release_cycles_and_dependencies.md): how a TomSpecs product moves through releases, and how dependency changes between products are planned.
- [Release cycle support in TomSpecs](https://github.com/al-the-bear/tom_ai_build/blob/main/ideas/release_cycles/release_cycle_support_tomspecs.md): what the TomSpecs process and its tools need for it.

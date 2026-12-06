# Tom AI: a cockpit for Claude in VS Code

*Quests, todos and a prompt queue that keep Claude working on long projects while you do something else, one VS Code window per topic, with todos that wait for each other across windows. An introduction to the Tom AI extension, and a look at what comes next.*

![The Tom AI extension in VS Code: the @CHAT panel at the bottom, the PROCESS view on the left, the Prompt Queue editor in the middle](images/shot_01_overview.png)

*Screenshot 1: a Tom AI window at work.*

Most AI coding assistants are built around one conversation. You type a prompt, the agent works, you read the answer, you type the next one. That is fine for a bug fix. It does not work for a product that takes months and spans a dozen repositories. It needs a specification before code, and it should keep moving while you are in a meeting, asleep, or working on something else.

**Tom AI** is a VS Code extension built for that kind of work. It does not replace the agent: it runs Claude, through the Claude Agent SDK and your Claude subscription. It adds everything *around* the agent:
- where the knowledge of a project lives;
- how the work is cut into pieces, and in which order the pieces run;
- which rules each piece is given;
- who decides when a question comes up;
- how you stay in control without sitting in front of the screen.

This article walks through the extension as it is in version 0.2.1: the ideas, the panels and editors, and the way several windows work on several topics at once. It ends with an outlook on the next version, which teaches the extension to coordinate releases across projects.

## Getting started in ten minutes

You need a Claude subscription and **Claude Code**: install the Claude Code extension and log in from its side panel. Tom AI uses the same login. Nothing else is required. Dart is only needed if you want syntax checking for Dart scripts, which come up at the end of this article.

Install **Tom AI** from the Visual Studio Marketplace: in the Extensions view search for *@Tom*, publisher *peter-nicolai-alexis-kyaw*, or open [its Marketplace page](https://marketplace.visualstudio.com/items?itemName=peter-nicolai-alexis-kyaw.tom-ai-extension). On its first start it opens the **Provider SDKs** page. Install the *Anthropic* provider there: it downloads the Claude Agent SDK, which runs your prompts with your Claude Code login.

![The Provider SDKs page with the Anthropic provider installed](images/shot_02_provider_sdks.png)

*Screenshot 2: the Provider SDKs page.*

Then open an empty folder and run **@T: Setup New Workspace Folder** from the command palette. For a first workspace choose *a new root with a first workspace folder*. The setup writes:
- the configuration;
- the agent guidelines (`CLAUDE.md`, `AGENTS.md`, an `_agent_guidelines/` folder);
- the roles and processes;
- an `_ai` folder that will hold your quests.

At the end it offers the introduction quest `tomai_introduction`, which walks you through the panels with small exercises. The next section explains what the setup has built.

![@T: Setup New Workspace Folder: choosing the kind of setup](images/shot_03_setup.png)

*Screenshot 3: setting up a workspace.*

## What the setup builds: the workspace structure

A Tom workspace keeps three kinds of things apart:
- **your code**, in its own repositories;
- **the rules** the agents follow: instruction files and guidelines;
- **the agent state**: the quests with their todos, notes, memory and the trails of every conversation.

Each is versioned and shared in its own way, so the setup gives each its own place. With the first choice, *a new root with a first workspace folder*, you get this tree:

```text
my-root/                        the root, marked by .tom/tom_root.yaml
├── .tom/                       tom_root.yaml, the configuration, document schemas
├── CLAUDE.md, AGENTS.md        rules for everything below this folder
├── _agent_guidelines/          the shared guidelines
├── _ai/                        the agent state, a git repository of its own
│   ├── quests/
│   │   └── tomai_introduction/
│   │       ├── tomai_introduction.code-workspace
│   │       ├── overview.tomai_introduction.md
│   │       ├── todos.tomai_introduction.todo.yaml
│   │       └── notes/  memory/  history/  config/
│   └── roles/  role-types/  processes/  aspect_guidelines/
└── workspace/                  a workspace folder (the name you chose)
    ├── CLAUDE.md, AGENTS.md
    ├── _agent_guidelines/
    ├── .tom/
    ├── _ai  →  ../_ai          a link to the root's _ai, not a copy
    └── …                       your repositories go here
```

Here is an overview diagram of the same structure:

![What the workspace setup creates: the root with its configuration, guidelines and the _ai agent state; a workspace folder with its own rules, a link to _ai and your repositories; how a quest window finds its folder; guidelines in three levels; settings in layers](images/intro_workspace_structure.png)

**The root** is the top of the tree. It holds what every workspace below it shares:
- the configuration, in `.tom/tom_vscode_extension.json`;
- the instruction files and the shared guidelines;
- the one `_ai` folder.

The marker file `.tom/tom_root.yaml` is how the extension finds the root from wherever a window is opened. After the setup, open the configuration once and adapt what is specific to your machine. The setup offers that with **Open the configuration**.

**A workspace folder** is a group of related repositories: a product with its packages, one client's projects, your tools. It has its own `AGENTS.md` and guidelines for the rules of that group only, such as a language's coding rules or the layout of its projects. A root can hold several workspace folders. Add one with the setup's choice *a workspace folder in an existing root*. Clone or create your repositories inside the workspace folder; Tom AI never moves your code.

**`_ai` is the agent state.** It is a git repository of its own, kept apart from your code. You can push it to a private remote and pull it on another machine: every machine then sees the same quests and todos. Each workspace folder reaches it through a link, so all workspace folders of a root share one agent state.

**A quest opens through its `.code-workspace` file.** Every quest has one in its folder, and all of them say the same thing: open the folder three levels up (`../../..`). Opened through a workspace folder's `_ai` link, that is the workspace folder itself. So the window shows your code, with the quest's files and panels beside it, and the quest belongs to the workspace folder it was opened through. You don't open these files by hand: *@T: Create New Quest* and QUEST MANAGEMENT open them for you, one window per quest.

**The instruction files** follow how Claude Code reads them. Claude Code loads every `CLAUDE.md` from the working directory upwards. A workspace folder's `CLAUDE.md` imports the root's shared rules and the folder's own `AGENTS.md`, so a session gets both, each once. `AGENTS.md` is also the file other agents, such as Copilot, read.

**Guidelines come in three levels.** The root's apply everywhere, the workspace folder's to its group of repositories, and a project's own `_agent_guidelines/` to one package. They are read root first; a file with the same path at a lower level wins.

**Settings come in layers:** defaults, your user settings, the root, the workspace folder, the quest, and the quest on this machine. The Configuration Editor shows which layer a value comes from.

**The other setups** fit other starting points:
- *a standalone workspace folder* puts the root and the workspace into one folder: the simplest choice for a single project;
- *a new root alone* prepares a root to add workspace folders to later;
- *a clone of a workspace* rebuilds an existing workspace on another machine from its `repos.yaml`: the agent state, the repositories, and the links between them.

When a new version of the extension brings updated guidelines, **@T: Update Workspace Guidelines** shows what changed, file by file. It updates them and keeps your own edits.

## The idea in one picture

Before the panels, the concepts. There are six of them, and the rest of the extension is built from them.

![How the pieces fit together: the quest, the prompt queue, processes, the context, the agent and you](images/intro_how_it_fits.png)

- **The quest** is a larger piece of work: a product, a framework, a tool. Behind it is a folder, `_ai/quests/<quest>/`, with an overview, todos, notes, memory, the trails of every conversation, and a journal of every question asked and answered.
- **Todos** are the unit of work. Each is a YAML record written so that an agent can carry it out without asking anyone, and it says when it is done.
- **The prompt queue** schedules the work: single prompts, a todo, a group of todos, or a *walk* through every open todo of a group, one after the other.
- **Runs** are lanes of the queue. A quest can have several, each with its own sessions and settings, all sending side by side.
- **Processes** define how a kind of work proceeds: phases, steps and quality gates, each step with its own prompt and role.
- **You** are asked at the right moments, and informed everywhere else.

The agent starts every prompt already knowing the domain. The quest's overview, its memory, the role and the guidelines that apply are assembled into its system prompt. When the agent finishes, it writes back:
- todos it completed, and new ones for what it found;
- facts worth remembering;
- an entry in the quest's progress.

Over weeks, the quest becomes the place where the knowledge of its projects accumulates. A new session, a new machine or a new colleague starts from the same picture.

## Where everything is

Tom AI adds five side bars to the activity bar, two panels at the bottom and a set of editors. The map:

![Where Tom AI lives in the VS Code window: five side bars, the editors, and the @CHAT and @WS panels](images/intro_panel_map.png)

Two small things make moving around faster:
- **Ctrl+Shift+2 / 3 / 4** show or hide the left, the middle bottom and the right panel. You switch between a wide editor and a full cockpit with one key.
- **Ctrl+Shift+X** opens a menu of your favourite VS Code commands, and **Ctrl+Shift+E** a menu of your favourite command lines (*@T: Add Commandline* adds one). The keys are the same on macOS.

![The favourites menu on Ctrl+Shift+X](images/shot_04_favorites_menu.png)

*Screenshot 4: the favourites menu.*

## Talking to Claude: the @CHAT panel

The **@CHAT** panel at the bottom is the conversation with Claude. Above the text field you pick:
- the **profile**: the model and its settings;
- the **session**: a named conversation that continues;
- the **run** the prompt belongs to;
- the **role** it runs as.

**Fresh** sends a prompt in a one-time session based on the current one. Use it for a side question that should not end up in the main conversation.

![The @CHAT panel: the model, the template, the session and the role above the prompt field](images/shot_05_chat_panel.png)

*Screenshot 5: the @CHAT panel.*

A detail that matters more than it looks: every chat send goes through the queue too. Your hand-typed prompt and the agent's scheduled work share one history and one view of what is running. The **Logs** section below the chat shows the session's turns as prompt and answer pairs, and its live trail: every tool call as it happens.

## Todos: work an agent can pick up alone

A todo looks like this:

```yaml
- id: vscimpb208_alde-qa-editor-window-link
  title: "Q&A editor: 'other window' opens that window"
  status: not-started
  priority: medium
  description: |
    What is wrong, what to do, and
    DONE WHEN: the condition under which it is finished.
  scope: { projects: [tom_vscode_extension] }
  references: [{ path: src/handlers/qaPanel-handler.ts }]
```

A few rules make todos work for agents:
- **Ids come from a tool.** A four-letter date code (`alde` reads 2026, December, the 4th, 04:00 hours) keeps ids apart across machines and sessions. The number before it orders a group: a walk over `vscimpb*` runs lowest number first.
- **Decisions come before work.** A todo that needs your choice lists the question, with its options, in a `decisions:` block, and gets the status `decision-needed`. A walk stops there and asks; it never guesses.
- **Blocked todos say what they wait for.** `blocked_by` names other todos, also in other quests.
- **Groups.** A group todo lists its members and is worked in their order.
- **Dates.** A todo can have a due date, a reminder schedule and one-shot reminders.
- **Your own todos.** A todo only you can do is marked as yours; walks pass it.

![The life of a todo: decision-needed and blocked lead to not-started, a walk claims it, its completion is checked](images/intro_todo_lifecycle.png)

The **todo panel** (@TOM TODO, and *Quest TODO* in the @WS panel) lists, filters, sorts and edits todos:
- for one quest, the quests of the open windows, or all of them;
- live, archived and deleted;
- grouped by quest.

From a todo you send it to Claude right away, queue it, or queue its whole group. A switch chooses where it goes in the queue (at the end, at the top, or next), and **Fresh** runs it in a new session.

![The todo panel on the groups of all quests, with one todo's detail form open: title, description, status, priority, role, profile and the run buttons](images/shot_06_todo_panel.png)

*Screenshot 6: the todo panel, one todo open.*

## The prompt queue: work that runs without you

The **Prompt Queue editor** is where the work is scheduled and watched. It has a tab per run. Each item shows:
- its kind: a prompt, a chat, a todo, a group, or a walk;
- its status;
- its stages: optional pre-prompts, the main prompt, follow-ups, each waiting for the previous answer;
- the answers.

![The Prompt Queue editor: a walk over a todo group, the todos it has completed and the ones still to come](images/shot_07_prompt_queue.png)

*Screenshot 7: the Prompt Queue editor with a walk over a todo group.*

A **walk** is more careful than a loop:
- Before each iteration it reads the todo file again. A todo another session finished meanwhile is skipped.
- A todo with an open decision stops the walk and asks you.
- A **blocked** todo is not stepped over: the walk waits at it, and goes on by itself once the todo it waits for is done.
- After each turn it checks that the todo is really completed. If not, it sends up to two continuations into the same session ("the todo is not completed yet; finish it or say why not"). Only then does it stop and mark the item for your attention.

Around the work items sit **control items**, which never reach a model:
- pause or resume another run;
- wait until a todo, in this quest or another, is done;
- wait until a time, or until you press Continue;
- notify you through VS Code or Telegram.

Every item can also carry a **done notification**: a prompt queued when it finishes, in this quest or another, with the item's outcome filled in.

Items run in **sessions**, and a session has a lifetime:
- *continue*: one long conversation;
- *per-prompt*: every prompt starts again from a prepared base conversation. You can load the context once and run fifty todos against it.
- *per-iteration*: one conversation per todo of a walk.

## Processes: the order of the work

Some work has a shape. A specification goes through a blueprint, a review, a deepening and another review. An idea becomes a set of todos only after its open questions are settled. A **process** writes that shape down as data: phases, steps and sub-steps, each with a prompt, a role and a session, and at the end of every phase a **gate** with a checklist.

![The PROCESS view: the quest's runs, and for the selected run its process, phase, step and role, with Proceed in the action bar](images/shot_08_process_view.png)

*Screenshot 8: the PROCESS view, a run at a quality gate.*

The **PROCESS** view in the @TOM side bar shows where a run stands:
- **Proceed** queues the current step's prompt in the run's lane; the run moves on when the step's work is done.
- **Review steps** are yours. The documents to read open in the **MD Browser**, a Markdown viewer that renders questions with answer fields, comments and inline change marks. Every open question there has **Grill me** (the agent questions you until the answer is clear) and **Explain in detail**.
- **Gates** check their checklist and write a report. You confirm with one click, or send the work back to the step the gate names.
- **Subprocesses and branches** start from a step and run on top of it.

![The MD Browser showing a review document: a question with its options, the answer field, Grill me and Explain in detail](images/shot_09_md_browser_review.png)

*Screenshot 9: answering review questions in the MD Browser.*

Processes are edited in the **Process editor**. The workspace template brings several:
- *Idea → Todos*: from an idea to reviewed, filed todos;
- *TomSpecs*: from a project idea through specifications to tested code;
- a team document review;
- a process for designing processes.

![The Process editor: phases, steps, gates and their roles](images/shot_10_process_editor.png)

*Screenshot 10: the Process editor.*

## The right rules for each prompt

An agent needs rules: coding guidelines, test conventions, documentation rules, commit etiquette. Put all of them into every prompt and the context fills with rules that do not apply. Put none in and the agent does what agents do by default.

Tom AI assembles the rules per prompt:
- **Guidelines** are Markdown files at three levels: the root of the workspace, each workspace folder, and each project. A file at a lower level wins.
- Rules are written as short headings that name their detail file. The prompt carries only the short rule, and the agent reads the detail when it needs it.
- **Aspects** choose which guideline files reach a prompt: a language, a documentation style, how questions are written, *night mode*. The choice is made at nine levels, from the workspace default down to a single todo. A Flutter app's todo can switch the Dart rules to their Flutter variant. A reviewer role can add its review rules.

**Roles** bring their own instructions and tool sets: a specification author, a code reviewer, a todo planner, an idea reviewer.

## You, asked at the right moment

An unattended agent fails in one of two ways: it guesses where it should have asked, or it blocks on a question while you are away. Tom AI gives the agent the tools to avoid both, and gives you one place to deal with them.

- **Asking.** The agent can put numbered questions with choice buttons, offer a pick list, or show a whole document with buttons when a decision needs a page of background. A question waits as long as necessary: an hour, a weekend. A workspace guideline tells the agent how to ask: the background, why it is asked, each option with its pros and cons, and a recommendation.
- **Answering in passing.** When you ask a question inside a prompt that also asks for work, the agent answers it without stopping the work, with suggested follow-up prompts or todos you add with one click.
- **The Q&A editor** (*@T: Questions and Answers*) collects all of it, across every window: open questions to answer, answers to read, suggested todos to add, and the decisions todos are waiting for.
- **USER NOTIFICATIONS** in the @TOM INFO side bar lists what is directed at you, with a badge for the open questions.
- **Telegram.** A quest can be connected to a Telegram bot. Questions, answers and notifications reach your phone, and you can answer from there.

![The Q&A editor: the questions asked in the quest, one of them open with its choice buttons and the answer given](images/shot_11_qa_editor.png)

*Screenshot 11: the Q&A editor.*

## Several topics at once: one window per quest

Real work rarely stays on one topic, and here Tom AI differs most from a single chat. **Each quest opens in its own VS Code window.** You keep three, four or six windows open, one per topic, and each runs its own queue:
- the product you are specifying;
- the framework it depends on;
- the extension itself;
- a side project.

![Several topics at once: three windows on one machine, each with its own runs, all sharing one _ai folder; the cross-window views see all of them](images/intro_multi_window.png)

What ties the windows together is the `_ai` folder: one git repository, one clone per machine, shared by every window. It holds:
- every quest's todos, trails, memory and Q&A journal;
- a small state file per window: its quest, its runs, and what each run is waiting for;
- a heartbeat per window.

So the views that matter work across windows:
- **RUNS** (@TOM INFO) shows every run of every window, its state (running, waiting for you, waiting for an event, paused, idle) and what it waits for. A click selects a run here, or brings its window to the front.
- **USER NOTIFICATIONS** and the **Q&A editor** show the questions of every window. You answer a question from the window you happen to be in.
- **WINDOW STATUS** (@TOM WS) lists the windows with their quests, queues and builds.
- **QUEST MANAGEMENT** lists the quests of the workspace and opens a quest's window by its name.

![The RUNS view: the runs of thirteen quest windows, most paused, one running, one waiting for an event; QUEST MANAGEMENT below](images/shot_12_runs_view.png)

*Screenshot 12: the RUNS view across thirteen windows, and QUEST MANAGEMENT.*

A window can also hand work to another. One quest files todos in another quest, then puts a walk of those todos into the other window's queue, with a done notification that comes back when the walk is finished.

### Todos that wait for each other, across windows

The simplest coordination needs no messages at all. Suppose the product (quest `tom_uam`) needs a new API in its framework (quest `tom_core`). Its todo `uam3` is filed with `blocked_by: tom_core/core3`. When the product's walk reaches `uam3`, it waits there; it does not skip ahead. In the framework's window, another walk works through `core1`, `core2`, `core3`.

![A todo that waits for another quest's todo: the tom_uam walk waits at uam3 until tom_core's core3 completes, then goes on by itself](images/intro_cross_quest_blocking.png)

When `core3` completes:
1. it removes itself from `uam3`'s `blocked_by`;
2. `uam3` goes back to *not-started* by itself;
3. the waiting walk in the other window goes on.

There is no polling, no message and no schedule: the todo files in the shared `_ai` carry the coordination. Two windows, two queues, two lanes of work, lined up by one field in one YAML record.

The same holds across machines. `_ai` is a git repository: once the clones on two machines are synchronized, a todo completed on the laptop frees a todo waiting on the workstation.

## The status page and the configuration

The **Extension Status Page** (*@T: Extension Status Page*, **Ctrl+Shift+8**) shows everything at a glance, with the action to fix whatever is missing:
- the providers and profiles;
- the servers, including the MCP server that exposes the tools;
- the queue and the timers;
- the Dart binaries.

![The Extension Status Page: every editor and page of the extension, with what it is for and a button to open it](images/shot_13_status_page.png)

*Screenshot 13: the Extension Status Page, its catalogue of editors and pages.*

The **Configuration Editor** (*@T: Configuration Editor*) edits every setting with help for each. The configuration is layered: defaults, your user settings, the workspace root, the workspace folder, the quest, and the quest on this machine. The editor shows which layer a value comes from and writes into the layer you pick. One quest can use a different model, another template, its own Telegram chat, without touching the others.

![The Configuration Editor: settings with their value in each layer (defaults, user, root, workspace, quest, quest on this host) and the layer written into](images/shot_14_configuration_editor.png)

*Screenshot 14: the Configuration Editor.*

## The agent has the same controls you do

Everything above is also reachable by the agent, through about 230 tools exposed over MCP:
- quest and session todos;
- the queue and its items;
- runs, sessions and processes;
- memory and trails, guidelines and aspects;
- the asking tools and the MD Browser;
- git, the language server (symbols, references, rename, code actions), notebooks, issues and test reports;
- a large family of tools that read, edit, validate and render structured specification documents.

That is what keeps the arrangement going on its own. An agent working a todo:
- files the todos it discovers;
- queues the follow-up walk;
- sends work to another quest;
- asks you when it must;
- records what it learned.

It uses the same tools you have in the panels. The extension also develops itself this way: its own improvement backlog is a todo group, worked by walks in its own queue.

## A word on Dart scripting

Tom AI includes **DartScript**: Dart programs that drive VS Code, run inside the extension by its D4rt interpreter, with no Dart installation needed to run them. It is a side feature next to the AI work, but handy for automating your own routines. Open a script and run *@T: Execute File*:

```dart
import 'package:tom_vscode_scripting_api/script_globals.dart';

Future<void> main() async {
  final choice = await window.showInformationMessage(
    'Hello from Dart!',
    items: ['Open settings', 'Later'],
  );
  if (choice == 'Open settings') {
    await commands.executeCommand('workbench.action.openSettings');
  }
}
```

The globals `vscode`, `window`, `workspace`, `commands` and `extensions` give access to the editor, the workspace and every VS Code command.

## What comes next: releases that coordinate themselves

Today, the windows coordinate through todos: a blocked todo waits, a completed one frees it, a walk sent to another quest reports back. That is enough to let agents work for hours, unattended, across several quests. It is not yet enough for a product that depends on changes in three other products, each with its own quest, its own releases and its own agents, on several machines. Today a person plans that by hand.

The next version takes that on. It is being planned with the extension's own *Idea → Todos* process, in two pieces of work.

**The collaboration and execution plan** was designed first, as 19 groups of 99 todos (the `cex` todos). It adds:
- **standing runs** in every quest: a *quest keeper* that keeps an informed session and replaces today's prompt-counter quest refresh with a heartbeat at fixed times, a *quest master* that coordinates and escalates, and a *planning* run that receives requests from other quests;
- **messages** between agents, instead of hoping the other side reads a todo;
- **deputies** that decide when you are away, and **review rounds** between agents;
- **branches and resource leases**, so that two runs on two machines never write the same files;
- an **issue flow**: issues arriving from outside belong to the quest whose repository they reached.

**The release cycle model** came next, and changed the foundations of that plan. There is no central coordinator: every quest coordinates its own releases.

![Coming next: a release run in tom_uam following the TomSpecs process, its release todos, and the dependency groups they hold in the provider quests tom_core and tom_specs](images/intro_outlook_releases.png)

- A release runs in a **release run** of its quest. It follows the TomSpecs process, steered by you in the PROCESS view.
- Its work is queued as **release todos**: groups of the todo groups of every quest involved. A change the release needs from another product is written down once, in the release's planning document. It is generated as a **dependency group** in the provider's quest, which owns, plans and runs it in its own lanes.
- Release todos are queued at different moments:
  - early, while the specification is written, for the dependencies;
  - at the start of the code-generation phase, for what the generated contracts need;
  - later, for the quest's own work.
- When a dependency is late, the gate asks you whether to wait, move the feature to the next release, or reduce it.

The mechanism underneath is the one shown above: a walk that waits at a blocked todo and goes on when its blocker completes. The release model adds the planning around it.

The work is under way. The release cycle idea has gone through its question rounds, its blueprint and its deepening. Its todos are proposed: about 80 of them in 11 phases, across the specification tools, the TomSpecs process and the extension. They are now in review. The 99 collaboration todos are being adapted in place to the release model rather than filed again. Both will be the subject of their own article once the first release runs on them.

## Try it

Tom AI is on the Visual Studio Marketplace for macOS (Apple silicon), Linux and Windows (x64). Every version, for every platform, is also on the [download page](https://al-the-bear.github.io/tom_binaries/). Install it, set up a workspace, open the introduction quest, and give Claude its first todo. Then open a second window, file a todo there that waits for the first, and watch the two lanes line up.

*Tom AI is part of the Tom Framework by Peter Nicolai Alexis Kyaw, licensed BSD-3-Clause.*

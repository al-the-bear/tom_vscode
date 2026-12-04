# What comes next: agents that collaborate, releases that coordinate themselves

*The collaboration and execution plan for the Tom AI extension: release todos across quests, runs with standing roles, queued processes, branches and resource leases, messages between agents, deputies, reviews, and an issue flow owned by the quest. And how a model of release cycles reshaped the plan.*

The companion article, [Working with AI agents as a team: what the Tom AI extension does today](tomspecs_tooling_now.md), describes the extension as it is: quests as centers of competence, todos, the prompt queue with its walks, runs as parallel lanes, processes with gates, and guidelines chosen per prompt. That is enough to let agents work for hours unattended on one quest.

It is not enough for what comes after: a product that depends on changes in three other products, each with its own quest, its own release, its own agents, on four machines. Today that coordination happens by hand. Agents in different runs never talk to each other, two runs that touch one repository are kept apart by convention, and a release that needs a change in a framework waits until someone remembers to ask for it.

The **collaboration and execution** plan closes that gap. It was designed as 21 parts and filed as 19 groups of 99 todos. Then a second design, the [release cycle model](https://github.com/al-the-bear/tom_ai_build/blob/main/ideas/release_cycles/release_cycles_and_dependencies.md), changed some of its foundations. This article describes the plan **as the release model changes it**, and names each change where it applies.

![The parts of the plan in build order, from the todo model release to the issue flow, with the changes made by the release model](images/cex_overview.svg)

## 1. The idea in one paragraph

Every quest coordinates its own releases. A release runs in a **release run** that follows the `tom_specs` process, steered by the user in the PROCESS panel. The work the release needs is queued as **release todos**: each groups the todo groups of every quest involved, the quest's own and the **dependency groups** in other quests, among them todos that trigger a `tom_specs` release there. Standing runs (a quest keeper, a quest master and a planning partner) watch, coordinate and answer. Agents exchange **messages** instead of hoping the other side reads a todo, hand decisions to **deputies** when the user is away, review each other's work in **review rounds**, and claim **resource leases** before they touch a repository, so that two runs on two machines never write the same files. Issues arriving from outside belong to the quest whose repository they reached, and become change items of its next release.

## 2. What the release model changed

The plan was designed first; the release model came later and changed six of its assumptions.

| In the filed plan | After the release model |
| --- | --- |
| A **coordination quest** runs features that span several quests. | **No coordination quest.** Every quest coordinates its own releases; a cross-quest change is a dependency group in the provider's quest. |
| **Feature todos**: a group of groups in phases, carrying the process. | **Release todos**: they group the todo groups of every quest involved in a release; the process stays in the release run, under the user's control. A feature is a change item inside a release. |
| **Master-control and feature runs** in the coordination quest. | **Release runs** in the owning quest, one per release in work, following `tom_specs` on its path. |
| The **flow setting** chooses the process for a todo. | Renamed **work type**; and a todo's `flows` field records which flows (release, emergency, ...) it belongs to. |
| A quest is a flat set of repositories. | **Projects within a quest**: a quest groups its repositories into projects; runs are grouped by project in the views. |
| Issues are triaged by whoever reads them. | **Issues are owned by the quest** whose repository they arrived in, and become change items of its releases. |

The 99 todos filed under the `cex_alas` date code still describe the original plan. They are being reworked group by group to this model before any of them is walked.

## 3. Release todos: the work of a release, across quests

Release todos are the part of the plan that is least settled. What is clear is what they are not: they do not carry the release process. The process stays where it is today, in the release run, shown and moved in the PROCESS panel, and the user remains in charge of it: Proceed, the gates and the decisions. Release todos carry the **work**.

![A release run following tom_specs in the PROCESS panel, and three release todos queued at different moments: early dependencies, final dependencies at the start of Phase 4, and work of the quest alone](images/cex_release_todo.svg)

A release todo belongs to the quest that releases. It groups the todo groups of **all** the quests that take part in implementing the release, its own quest included. When release 1.1 of `tom_uam` needs a new capability from `tom_core`, the change is written down once, in the release's project and release management (PRM) document, and generated as a **dependency group** in `tom_core`. The provider owns it: it plans it, runs it in its own lanes, through its own process, and may add todos to it. The owner tracks it and never edits it. Where the change is large enough to need its own specification work, the group contains a todo that triggers a **`tom_specs` release in the other quest**.

A release does not have one release todo but several, queued at different moments:

- **Early**, during Phases 2 and 3, to get dependencies in other quests done. The earlier the dependencies are queued, the earlier the release comes, and the more of the features intended for it it actually carries.
- **At the start of Phase 4**, with the final dependencies: what the CodeSpecs and the IR need by contract.
- **Later**, release todos that concern the quest alone: implement the tests, fill out the stubs CodeSpecs generated, get the system running.

How exactly the release todos of a release are queued is still being worked out. The coordination itself needs nothing new: a release todo's groups in other quests are ordinary todos, and the blocking mechanism of today's queue (a walk waits at a blocked todo and continues when its blocker completes) lines the quests up.

The timing is the part that makes this work in practice. A dependency is needed **by contract** before Phase 4 (CodeSpecs cannot be generated against an interface that is not agreed) and **by implementation** before Phase 7 (acceptance cannot run against a stub). So dependency changes are filed as soon as they are known, usually in Phase 2 or 3, and the next release is prepared while the current one is in Phase 4. At the Phase 3 gate, for every feature whose dependency is not yet agreed, **the user is always asked**: the dependency will be ready in time, the feature moves to a later release, the feature is reduced, or the release waits. The user may know that a provider is about to deliver, so the gate never decides this alone.

## 4. Runs with standing roles

Today a run is a lane you create when you need one. The plan gives every quest a fixed set of standing runs, plus one run per release in work.

![The runs of a quest: quest keeper, quest master and planning at the top, release runs for a minor and an emergency release, the default run, and where notifications and events go](images/cex_runs.svg)

- **quest-keeper.** Its session is an *informed session*: it reads the quest in once (overview, progress, the open todos, the recent trails). Reviewers, the judge and the planning session are based on it, so they start informed without reading everything again. It receives the *what-changed* prompts (combined, and skipped when nothing is new), and its **heartbeat** at 12:30 and 21:00 replaces today's counter-based quest refresh.
- **quest-master.** Coordinates the work of the quest's releases, handles event items that its release runs could not, and escalates to the user.
- **planning.** The planning partner of the release runs: it receives requests from other quests, collects the providers' answers, and prepares the next release's change set.
- **release runs.** One per release in work, following `tom_specs` on the release's path: the full path, the short path for small changes, or the emergency path. Emergency and major releases are started by hand.
- **default.** No process; ad-hoc prompts and chat.

**Event items** carry what happened to where it matters: a group that failed, a third failed review, a finished phase, a change made by hand in a tree a run works on, a stale lease. Each goes to the run concerned first, then up to the quest master.

## 5. Queued processes

Today a process moves step by step: Proceed queues the step's prompt, and when it is done the run moves on. The plan makes a process **one queue item** that runs many prompts.

![A queued process as a state machine: queued, run busy, started, send the prompt, between prompts, advance, hold, gate, done](images/cex_process_item.svg)

The item is queued in the run's lane. When it is reached, its **category** is checked (a release process, a review, a design process) and it either waits, because the run already has a process, or starts. Then, for every step:

1. it sends the step's prompt, with the step's role and session;
2. it waits for the answer;
3. it runs the **between-prompts slot**: the step's children (todos the step filed and wants done before it goes on), messages queued at the front of the lane, items marked to run "next";
4. it re-reads the state, the todos and the definition, and advances.

On the way, **holds** stop it without holding a model turn: a todo that became blocked or `decision-needed`, a lease it waits for, an open question to the user, a child's *Wait*. At a **gate**, either the user or a judge decides: gates can be optional, and each records who decided (`decidedBy`). The judge is the role `quality_assurance`, working in a session based on the quest keeper's.

In the queue the process shows nested: its steps, the todos and groups they run, the prompts. An error can be resent from the stage that failed; **Abort** releases the run's leases and clears its state.

Processes also get **input** (a process declares what it needs when started, such as a release id or a document) and **loops** (repeat a set of steps for each item of a list). Pseudo-wrappers (`auto_<code>-<id>`) let a plain todo walk run through a process without anyone writing one.

The **work type** (until now called the flow setting) decides which process a piece of work runs through: a todo, a queued prompt, a chat prompt. A todo's `work_analysis` field records why.

## 6. Revisioning and resource leases

Two runs writing the same repository is the single most destructive thing that can happen in an agent workspace. Today it is prevented by convention. The plan prevents it mechanically.

![Resource leases: claiming, held, released, stale and lost states; where the lease table lives; which revisioning mode claims when](images/cex_leases.svg)

A **lease table** lives in git itself: one ref per remote, `refs/tom-leases/table`, a commit whose message is the JSON table, written compare-and-swap. A run claims its todo's resources (the folders of the projects in `scope.projects`, plus named resources such as `git://tom_core`, `git-release://tom_core@1.4`, `named://pub.dev-publish`) **all or nothing**, retrying with jitter. It renews the lease every 15 minutes and releases it after the todo. A lease that has not been renewed for 30 minutes is **stale**, and only the user frees it, because the run that held it might come back. A run that finds its lease gone **pauses** and tells the user. Two resources conflict when one path is a prefix of the other.

When leases are claimed depends on the **revisioning mode**, chosen per release:

- **main** (the default): everyone works on the main branch. Leases are claimed, or, if the user has switched leases off, checked and waited for.
- **featurebranch-strict**: every release works on its own branch, in its own worktree, and leases are always claimed.
- **featurebranch-free**: branches, and only the merge takes a lease, for the fixed sequence of steps that brings a branch back.

The plan also adds views for leases, branches and repositories, so that a stale lease or a forgotten branch is visible before it costs a day.

## 7. Agents that talk to each other

Today agents in different runs communicate only through todos. A todo is good for work; it is a poor channel for "is the interface you are about to publish still taking a `String`?". The plan adds **messages**.

![How a message is delivered: five rules tried in order, from a waiting addressee to the quest's inbox, and how the message item is handled](images/cex_messages.svg)

An agent sends with `sendToAgent`: **tell** (no answer needed), **ask** (an answer expected) or **wait** (block until the answer comes). Delivery takes the first of five rules that matches:

1. the addressee is waiting: its wait returns the message;
2. the message is urgent and the addressee runs on the Agent SDK: it is pushed into the running turn;
3. the addressee is in a turn: a message item is queued at the front of its lane, after the turn;
4. the addressee is idle: the message item goes to the front of its lane at once;
5. the addressee's window is closed: the item waits in the quest's inbox.

The message item is handled by the lane's message process (or as a plain prompt), and `answerAgent` closes the exchange. Exchanges are logged; a reminder lists the unanswered ones every two minutes.

Agents are organised in **agent groups**: the runs of one release, the reviewers of one group. Some decisions need a group to agree, and an exchange can be addressed to a group.

## 8. Deputies and reviews

Two things make unattended work trustworthy: someone checks the work, and someone decides when a decision is due and the user is not there.

![Left: the review and rework loop with three rounds. Right: decisions going to the user first, then to a deputy, and what is never handed over](images/cex_reviews_deputies.svg)

**Reviews.** When a group's members are done and reviews are switched on, a review todo runs as the role `code_reviewer`, in a fresh session based on the informed one. `tomAi_recordReview` records a verdict: passed, failed or inconclusive. Passed: the group's finished prompt runs (a merge, a notification). Failed: one rework todo per repository with findings, then the next round. After three failed rounds, the user chooses: another round, accept the work as it is, or stop the group.

**Deputies.** A decision a process step needs (a gate, repeat a step or go on) goes to **the user first**, optionally with a countdown. If the user hands it over, or does not answer, it goes to a **deputy**: the judge, the quest master or the quest keeper, depending on the decision. The decision is recorded with its reason, in the result, the Q&A journal and the notifications. A deputy may hand the question back; after 30 minutes without an answer it returns to the user.

Some things are **never** handed to a deputy: tool approvals, plans, *Proceed anyway* past a failed gate, the choice of a release's process, large re-plans. Those wait for a human.

**Prompt QA** is the process for a plain prompt. Instead of acting on a chat or queued prompt directly, it analyses it and files its work as groups of todos (in the filed plan as a feature registered in the coordination quest, after the rework as a change item of the quest's release in work), which the todo process then walks with leases, reviews and all.

**Guideline levels** grow too: beyond today's nine, choices by process type, by package type (a Flutter app, a Dart package, a TypeScript extension), by release and by group, and a `commit` aspect that decides how a run commits.

## 9. Issues owned by a quest

The last part closes the loop to the outside world.

![The issue flow: incoming, evaluate, accepted issue, change item, release runs, closing todo, reporter confirms, and who owns the issue](images/cex_issue_flow.svg)

An issue arrives in a repository. Each quest configures which repositories it accepts issues from (by default its projects' repositories), so every issue has exactly one owner. The quest **evaluates** it: accept, reject, or analyse and then decide. An accepted issue goes into the quest's own tracker and moves through new, analysed, assigned, testing, verifying, resolved and closed.

Triage makes it a **change item** of the quest's next release, or of an emergency release. Other quests that are involved get dependency changes from the owner's release, through their own processes, not copies of the issue.

A defect is a change item of category F, and it is closed **through the specification**, not only through the code. A defect means a requirement was not specified precisely enough to be tested, so the requirement is clarified, the regression test derived from it is shown red and then green, and only then is the code fix accepted.

When the release is done, the **closing todo** verifies the fix (`issuekit :verify`), the user confirms, and the issue is resolved and closed. The reporter gets a comment and a confirmation todo: confirmed closes it, *not fixed* reopens it, and no answer within 14 days closes it.

## 10. Build order

The parts are built in the order of the overview diagram, each a group of todos ending in a working state:

1. **the todo model release**: every new field (`flows`, release and project fields, `work_analysis`, `review`, `revisioning_mode`, correlation ids, `resources` with `git://`, `git-release://`, `named://`, ...) in one release, consumers first, so that later parts never wait for the model;
2. standing runs, the informed session and the heartbeat;
3. the process engine: categories, optional gates, the judge, input and loop;
4. queued processes;
5. the work type;
6. revisioning modes, branches and leases;
7. messages, deputies, guideline levels, reviews;
8. release todos;
9. coordinating roles and prompt QA;
10. the views: the collaboration side bar, the release explorer, leases, branches, repositories;
11. the issue flow.

Every step is done with the tools of the previous one. The extension's own releases will be the first whose work is queued as release todos, the first to file dependency groups (in `tom_specs`, whose tools it bundles), and the first to run through release runs.

## Further reading

- [Working with AI agents as a team: what the Tom AI extension does today](tomspecs_tooling_now.md)
- [Release cycles and dependencies](https://github.com/al-the-bear/tom_ai_build/blob/main/ideas/release_cycles/release_cycles_and_dependencies.md): release kinds, change sets and their categories, the PRM document, dependency changes and their timing.
- [Release cycle support in TomSpecs](https://github.com/al-the-bear/tom_ai_build/blob/main/ideas/release_cycles/release_cycle_support_tomspecs.md): what the TomSpecs process and tools need to support it.

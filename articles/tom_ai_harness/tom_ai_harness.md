# The Tom AI Harness: keeping humans in control in times of AI

*AI agents can write most of the code by now. They cannot carry the responsibility for it. The Tom AI Harness is built around that gap: agents prepare, propose, execute and ask; people decide, review and approve; and every decision leaves a record. An overview of the concepts behind it, from todos and processes to specifications, releases and a component framework.*

![The Tom AI Harness at a glance: seven layers, with humans responsible across all of them](images/harness_layers.svg)

The more an agent can do, the more pressing one question becomes: who answers for the result? Law, contracts and common sense all give the same answer: people. A bug in production, a licence violation, a leaked key: "the agent did it" is no defence.

So the Tom AI Harness has one central job. It lets humans **take** that responsibility at AI speed:

- Agents prepare, propose, execute and ask.
- Humans decide, review and approve.
- Everything is recorded, so every decision can be traced and defended.

Everything else in the harness (products, processes, todos, specifications, releases, queues, guidelines, the component framework) serves that job. It makes the work structured enough that a person can actually oversee it.

There is a bonus. LLMs learned from how people work: in teams, with todos, reviews, processes and releases. So the structure that makes the work reviewable also comes naturally to the agents, and they work more efficiently inside it.

This article is an overview. Each part would fill an article of its own; here the point is to show how they fit together.

## What goes wrong when agents build software

Working with agents on real products, we kept running into the same problems:

- **Intent is the bottleneck.** Instructions and specifications are incomplete or contradictory. An agent can only guess (and deviate) or ask. So asking must be cheap, and answering must be efficient.
- **Agents behave like team members.** A structured process with prepared prompts and a role per step beats general guidelines. Results are good, rarely perfect: quality assurance and iterations must be planned, as in any team.
- **"A task" is not a unit.** Real work is a set of todos across projects and repositories, with dependencies that nobody keeps track of by hand.
- **Context is finite.** Guidelines that are all loaded at once overwhelm the agent, become ambiguous and contradict each other.
- **Many agents means many questions.** Questions, suggested todos, proposed extensions and commands to run arrive from many sessions at once. Handled by hand, they become a job of their own.
- **Structure drifts.** Without a known map of products, shared components and subcomponents, agents put code where they happen to be working.
- **Releases matter more than ever.** Faster production makes planning, sequencing and consistency across releases harder, not easier.
- **Specifications written from scratch miss half of what matters**, and they decay over several releases unless the method handles change.
- **Parallel agents collide.** Two writers on one repository, one specification or one machine undo each other's work.
- **Attention and cost are the scarce resources.** Human attention for decisions and model budget for runs must be spent where they matter.

## Humans stay responsible: what that requires

Saying that people are responsible is easy. Making it possible while a dozen agents work in parallel takes mechanisms. These are the ones the harness is built on:

- **Decisions are the human's.** Agents propose. Open questions block the work instead of being guessed: a todo with an open decision holds the queue until someone answers. Quality gates are decided by the user unless delegated, and some decisions are never delegated: tool approvals, accepting a plan, refusing a requested change.
- **Every decision leaves a record:** who, when and why. The Q&A journal, a todo's decisions and who filed it, the author and time of every review mark and answer in a specification, the result document of every gate, and the deputy's decisions marked as the deputy's.
- **Review must be feasible.** Work arrives in reviewable units: one commit per todo, change marks to accept or reject, a change report per review round, and a review editor for specifications.
- **Agents propose, humans adopt.** Suggested todos, proposed change items, proposed answers and review marks stay inert until a person takes them.
- **Control stays manual where it counts.** Plan mode, builds and reconciles started by a person, nothing scheduled behind the user's back, no automatic submissions to third parties.
- **Nothing disappears silently.** Deleted and archived todos stay recoverable, retired code is archived first, and trails keep every turn of every session.
- **Compliance is built in.** Licences of reused components are checked, secrets never enter prompts or repositories, and an audit trail leads from requirement to code to release.

![Agents work, humans stay responsible: nothing an agent proposes takes effect until a human adopts it](images/harness_humans_stay_responsible.svg)

The rest of the harness provides the structure these mechanisms need.

## Structuring the field of work

An agent that doesn't know where it is puts code where it happens to be working. So the harness gives the work a map:

- **The workspace map:** a root, workspace folders and repositories (each level with its own manifest), and the projects as the build tools see them.
- **Quests** are long-running areas of work, each with an overview, todos, notes, memory and history. The agent always knows which quest it works for.
- **Products** are what gets released. Each is owned by a quest and built from projects.
- Agents may say that work belongs elsewhere: they suggest a todo for another quest, send an item to another quest's queue, or propose a change item to another product.

![Structuring the field of work: the workspace map, quests and the products they own](images/harness_field_of_work.svg)

## Todos: the backbone

Everything an agent does starts from a todo, and the todo is written so that both the agent and the reviewer know when it is done:

- **A todo is a contract:** a description ending in DONE WHEN, its open decisions, the projects and resources it touches, a priority, a role and a model profile.
- **Dependencies** come in several forms: plain dependencies, `blocked_by` across quests, `blocked_until` a package version is released, and a derived view of what each todo blocks.
- **Group todos are the real "tasks":** members across repositories, in phases, walked in dependency order.
- **Lifecycle extras:** reactions when a todo is done or an event occurs, repeating todos, reminders and due dates, and todos that only the user can do.
- **One todo model** is shared by the agents, the VS Code extension and the applications built on it.

![A task is a group of todos: a group todo walks its members in dependency order, across repositories](images/harness_task_group.svg)

## Processes and roles

Agents work best the way good teams work: with a known process, clear roles and planned reviews.

- **A process is a reusable way of working:** phases, steps and sub-steps, quality gates (decided by the user or an agent), decisions, steps after a gate, subprocesses and branches, and flows that only track a todo's state.
- **Every step has its prepared prompt and its role.** A role defines the tools and the posture: an analyst asks, a reviewer criticises, an engineer implements.
- **Work types** pick the process for a todo, a group, a queued prompt or a chat prompt.
- **Reviews and rework rounds are part of the process**, with a limit: after a set number of rounds, the decision goes back to a person.
- **Processes design processes** too, and the prompts themselves get a quality assurance.

![A process: each step has its prompt and its role; gates and limits hand decisions to people](images/harness_process.svg)

## The execution engine

The engine turns todos and processes into agent runs, and it respects every hold a person or a dependency puts on the work:

- **The prompt queue** holds prompts, todos, group walks, process items and control items, with pre-prompts, follow-ups and templates.
- **It observes the todo model:** an item waits while its dependencies are open, a decision is pending, the todo is blocked or its release phase hasn't started.
- **Runs work in parallel.** Sessions keep conversations alive with defined lifetimes. Control items synchronise the runs: barriers, waits, pauses, notifications and sends to another quest.
- **Timed requests and done notifications** close the loop.
- **Parallel work is safe:** leases on repositories and resources, release branches in their own worktrees, path-scoped commits, one writer per unit.
- **Providers and cost are managed:** model profiles per todo and per run, several transports including local models, and a budget stop that continues on another profile.

![The execution engine: parallel runs, sessions, holds, barriers and leases](images/harness_execution_engine.svg)

## Many agents, one inbox

When agents are encouraged to ask, the questions must be easy to answer, or the human becomes the bottleneck:

- **Prompt preprocessing** splits what the user says into questions, todos, release items and decisions, and assigns each part to the right quest and project before an agent works on it.
- **Asking tools** let agents put questions, pickers and whole documents to the user, answered in place. Questions are written as complete, self-explaining choices, so they can be answered without digging through the session.
- **The Q&A editor is the one inbox:** questions, answers, open decisions, items that need attention, suggested todos and notifications, with actions to send a prompt or add a todo right from there.
- **A deputy** can answer for the user within delegated limits, and every answer it gives is marked as the deputy's.

![Many agents, one inbox: questions from every session reach the human in one place](images/harness_questions_inbox.svg)

## Context engineering

An agent follows rules best when it gets the ones that apply, and only those:

- **Guidelines come in layers** (root, workspace, project). Each rule has a short form in the prompt and a detail file that is read on demand.
- **Aspect guidelines** are chosen per level: workspace, quest, run, role, process, package type, release, group and todo. The agent gets what fits this todo, not everything.
- **Memory** keeps curated facts per quest and extracted candidates, the history of todos, questions and answers, and the trails of every session.
- **Documents with schemas** (DocSpecs) make documentation structured and validatable, so agents can read it section by section.

![Context engineering with aspect guidelines: later levels win, and only what fits reaches the prompt](images/harness_aspect_guidelines.svg)

The companion article [Tom AI: token optimization with AOG (Aspect-oriented Guidelines) and a guidelines tool](https://alexiskyaw.medium.com/tom-ai-token-optimization-with-aog-aspect-oriented-guidelines-and-a-guidelines-tool-01f03cf66589) covers this part in depth.

## TomSpecs: specification-driven development

Intent is the bottleneck, so the harness invests in specifications that are complete from the start and stay correct over time:

- **A phased method** leads from the project idea to the solution blueprint, detailed specifications, CodeSpecs and the implementation, each phase ending in a gate.
- **A specification framework** (the TomSpecs object model) lists what must be specified, so nothing important is forgotten at the start. Coverage and consistency checks show the gaps.
- **Review happens in place:** comments, questions and change marks; team review rounds with merges and conflict decisions; and a dedicated review editor.
- **Specifications span many releases:** release documents, change items and change marks, impact walks, take-in and replay between release lines, and consolidation keep the specification correct over the product's life.
- **CodeSpecs** lead from the specification to an intermediate representation to generated code, with traceability from each requirement to the code.

## Release management

Faster production makes releases more important, not less. Release management is its own pillar of the harness:

- **Products, candidates and incoming requests** become change sets and release todos with release phases.
- **Release kinds** (initial, patch, minor, major, emergency), release lines, release lanes and leases, branches and merges, and a change report for every release.
- **Dependencies between products:** requests from one product to another, and partner quests that run parts of a release.

![TomSpecs: a phased method with gates, and specifications kept consistent across release lines](images/harness_specs_and_releases.svg)

## Quality assurance

Agents produce good results, rarely perfect ones, so quality is planned rather than hoped for:

- **Tests first**, tracked test baselines, and analyzers and a clean problems list as completion criteria.
- **Gates, review rounds and rework** in the processes.
- **Issues are part of the quests** and are evaluated into release candidates.
- **Dependency hygiene:** code is tested against the latest permitted versions, and locks are committed with the work.

## Operations and environment

The harness runs on real machines, with real credentials, and those need the same care:

- **Several machines:** repositories are kept level by fleet skills, reconciles are started by a person, and workspaces exist only where they are checked out.
- **Secrets for agents:** the Tom Secrets Manager shares API keys, tokens and SSH keys between processes, machines and agents without them ever entering prompts or repositories.
- **Setup and upkeep:** prerequisites per project, workspace setup from a template, and format migrations of the AI state.
- **Observability:** run states, tool use statistics, health checks and notifications.
- **For the applications built with it:** user and access management, secrets, subscriptions and quotas, and deployment to the cloud and to servers come from the component framework.

## Building on the Tom framework

The less there is to specify and generate, the less there is to review. So the harness builds on a component framework where the enterprise basics are already solved:

- **Tom Core, Tom Core Extended, Tom Modules, Tom Forge Modules and Tom Webwork Modules** cover security, multi-tenancy, i18n, authorization, storage, messaging and UI.
- **Applications on top:** Tom UAM for user and access management, Tom SQM for subscriptions and quotas, the Tom Secrets Manager, and Tom Deploy for deployment. The Secrets Manager is released; the others are in the works.
- **Framework rules** for structure, texts, authorization and dependencies are rules the agents follow, so generated applications are enterprise-grade from the start.
- **Less to specify and less to generate:** the task shrinks to what is specific to the product.

![Building on the Tom framework: the enterprise basics are solved once, so agents only build what is specific to the product](images/harness_component_framework.svg)

## How it comes together

Here is the path from an idea to a release, with every point where a person takes over:

- **Idea:** the user describes it; the agents ask until the intent is clear.
- **Specification:** agents draft it, people review it and decide the gates.
- **Release plan:** agents propose a change set; people approve it.
- **Todos and groups:** agents break the plan down and execute it in queued runs, with processes and roles.
- **Reviews:** people review and accept the work, or send it back for rework.
- **Release:** people release it; the merge and the tag follow.
- **Change report:** the record of the release, signed off by a person.

![From idea to release: agents carry the work, people take the decisions that make them responsible for it](images/harness_walkthrough.svg)

Every step leaves a record: decisions, marks, commits and reports. A release can be traced back to its requirements and to the people who approved them.

## What comes next

- **The Tom AI Runtime** brings the same concepts outside VS Code, with clients in nine languages. The extension becomes one host among several.
- **Teams:** coordination between people and their agents (presence, leases, messages, supervisors, deputies) through GitHub for an easy start, or through a coordination service.
- **The framework's applications:** Tom UAM, Tom SQM and Tom Deploy, alongside the released Tom Secrets Manager.

## Closing

AI makes producing software fast. It doesn't make anyone less responsible for what ships. The answer isn't to slow the agents down, but to give the work enough structure that people can stay in control at the agents' speed: decisions that wait for a person, work in reviewable units, and a record of who decided what, and why.

That structure turns out to help the agents as much as the people. They know where they are, what is expected, when they are done and whom to ask.

*The Tom AI extension is free on the Visual Studio Marketplace (search for @Tom). The companion articles are [Tom AI: a cockpit for Claude in VS Code](https://alexiskyaw.medium.com/tom-ai-a-cockpit-for-claude-in-vs-code-15581c2161a2) and [Tom AI: token optimization with AOG (Aspect-oriented Guidelines) and a guidelines tool](https://alexiskyaw.medium.com/tom-ai-token-optimization-with-aog-aspect-oriented-guidelines-and-a-guidelines-tool-01f03cf66589).*

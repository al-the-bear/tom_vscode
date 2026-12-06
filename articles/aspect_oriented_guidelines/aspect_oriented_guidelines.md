# Aspect-oriented guidelines: every prompt gets exactly the rules it needs

*Why one big CLAUDE.md stops working once you have several workspaces, how splitting the rules into aspects lets one library of guidelines serve them all, and how each prompt is given only the rules that apply to it.*

Anyone who works with coding agents for a while ends up writing rules for them. Run the tests before you say you're done. Never add a path override. Commit only your own files. Ask before you change the data model. The rules go into a `CLAUDE.md` or an `AGENTS.md`, the agent reads them at the start of every session, and for a while all is well.

Then the second workspace arrives, and the third. Each needs most of the same rules, plus a few of its own. So the file gets copied, and the copies start to drift. A fix to the Dart rules in one workspace never reaches the other two. A rule that only matters for Flutter apps sits in the file of a workspace that has none. A TypeScript task reads every Dart rule, because they are all in the one file. And the files keep growing, because adding a rule is easy and removing one feels risky.

This article describes a different way to organise agent guidelines. We call it **aspect-oriented guidelines**. We use it daily in the Tom AI extension for VS Code, and parts of it are still being built. The idea doesn't depend on the extension, though: it's a way of structuring rules that any agent setup could adopt.

## The idea: rules as aspects, chosen per prompt

The name comes from aspect-oriented programming. There, a *cross-cutting concern* is something like logging or security: it touches many modules, but belongs to none of them. Instead of copying it into each module, it's written once as an *aspect* and *woven in* wherever it applies.

Agent guidelines have the same shape. "How to handle Dart packages" cuts across many workspaces and many tasks, but it isn't the property of any one workspace. Neither is "how detailed should explanations be" or "what to do when the user is asleep". So we write each such concern once, as an **aspect**:

- An **aspect** is a dimension of the rules: the Dart rules, the documentation rules, the question style, night mode, the commit style.
- Each aspect has **choices**, and each choice is one Markdown file. The Dart aspect has `packages` and `flutter`; the question style has `full` and `concise`; night mode has `on`.
- Every place that runs prompts **chooses** per aspect: the workspace, the quest, the role, the run, the single todo. The prompt is assembled from the choices that win.

![From copied rule files to one library of aspects: three workspaces with drifting copies of the same rules, against one library of aspects from which each prompt takes its selection](images/aog_problem.png)

The library is a folder, one subfolder per aspect:

```text
_ai/aspect_guidelines/
├── dart/
│   └── aspect.yaml           name, placement, default choice
├── documentation/
├── extra_explanations/       the question style: full | concise
├── night_mode/
│   ├── aspect.yaml
│   └── on.md                 the choice's text
└── …
```

A choice's text either sits in the aspect's folder or is a guideline file in a guidelines folder: `_agent_guidelines/aspects/dart/packages.md`. A guideline file can import other guideline files, so a choice like `flutter` can build on `packages` instead of repeating it.

## Two places in a prompt

A prompt to a model has two parts: the **system prompt**, which sets up the session, and the **user prompt**, which carries the task. Where a rule goes matters, and it isn't only a question of style.

![What goes where in a prompt: the system prompt with the root rules, the workspace's aspects and the quest's guidelines; the user prompt with technology, custom natures, preferences, todo-specific guidelines and the task](images/aog_prompt_anatomy.png)

**The system prompt** is the same for every turn of a session, and the model provider caches it: on every turn the model re-reads it cheaply. Change it, and the next turn reads the whole conversation once without the cache. So the system prompt should hold what stays put for a session:

- **1 · The root's general rules.** These are the cross-workspace rules every session needs: how to commit, how to ask, where ids come from, what a quest is. They are always the same, so they need no aspects; they stay a plain shared file every workspace imports.
- **2 · The workspace folder's rules, split into aspects.** A workspace of Dart packages chooses the Dart rules; a TypeScript workspace removes them. Each workspace names its choices in one small file instead of carrying its own copy of the rules.
- **3 · The quest's guidelines, chosen for its goals.** A quest is a larger piece of work, such as a product, a framework or a specification. A specification quest gets the specification process and the review syntax. An extension quest gets the extension's build and test rules.

**The user prompt** changes with every prompt, so varying it costs nothing extra. It usually holds:

- **4 · Technology guidelines**, from the technical natures of the packages the task touches: Dart, Flutter, TypeScript.
- **5 · Custom natures**: kinds of package that matter in *your* codebase, such as framework packages versus application packages, each with its own guidelines.
- **6 · Your preferences**: how much the agent explains, how often it asks, and night mode, where it doesn't ask at all.
- **7 · Guidelines for a todo group or a single todo**: the conventions of one migration, the rules of one release.

Each aspect states its placement in its `aspect.yaml`, `placement: system` or `placement: user`, and the assembly puts its text there.

## Who chooses: nine levels

A choice can be made in many places, and the narrower place should win: a todo knows more about itself than its workspace does. So the levels are ordered, and per aspect the highest level that chose something wins.

![Nine levels choose; per aspect the highest choice wins: aspect default, workspace, quest default, window, run, role type, role, queue item, todo; with the three states don't add, remove and a choice, and two worked examples](images/aog_levels.png)

From lowest to highest:
- **the aspect's default**, in its `aspect.yaml`;
- **the workspace**: a small file `workspace_aspects.md` at the root, and optionally in each workspace folder, lists one choice file per line;
- **the quest's default**, shared by everyone who works on the quest;
- **the window**: one quest, on one machine;
- **the run**: a lane of the work queue, for example a review running beside the implementation;
- **the role type and the role**: a code reviewer can get the review rules, a coder the build rules;
- **the queue item**: this one prompt;
- **the todo**: its `guidelines:` field.

On every level, each aspect has one of three states:
- **Don't add**: no choice here, so the levels below decide;
- **Remove**: nothing is sent for this aspect, whatever the levels below chose;
- **A choice**: this choice's text, or several choices of the aspect together.

A choice can also carry a **condition** (`when:` or `remove_when:`). It is evaluated against the prompt and its context: the transport, the role type, whether a process is running, the prompt's stage. Night mode is simply a choice with `when: night-mode == "on"`, and that is the whole mechanism.

## Natures: the technology rules follow the packages

The technology rules are the part where copying hurts most. A workspace holds Dart packages, a Flutter app and a TypeScript tool side by side. Which rules does a task need? It depends on what the task touches, and the todo already says that: its `scope` names the packages it works on.

![Natures choose the technology guidelines: a todo names two packages; each package's language, detected nature and custom nature map to guideline texts; the prompt gets the union](images/aog_natures.png)

Each package has **natures**:
- **its language**;
- **the standard natures** the build tools detect: a Dart package, a Flutter app, a VS Code extension;
- **custom natures** you give it in the workspace's build configuration: *framework*, *application*, *server*, *generated*.

Each nature maps to a **package-type guideline** and to choices of the language aspects. A todo on a framework package gets the Dart packages rules plus the framework rules: a stable public API, semantic versions, consumers moving after you publish. A todo on a Flutter application gets the Flutter rules plus the application rules: texts through the resource files, UI authorization, the application's lock file. The prompt gets the union, each text once.

A language aspect can be marked **package-bound**. Then it's sent only when a package of the todo asks for it. A TypeScript todo in a workspace full of Dart gets no Dart rules at all.

Custom natures are what make this fit a real codebase. Every team has its own kinds of package, with rules that matter only there. "Framework packages must not import application code" is not a Dart rule; it's *your* rule, attached to *your* nature.

This part is planned, not built: the package-type store, custom natures and package-bound aspects are filed as todos in the extension's backlog.

## Preferences are aspects too: night mode

Not every rule is about technology. Some are about how you want to work with the agent, and those change more often than any coding rule.

![A preference as an aspect: by day the agent asks and waits; with night mode on it decides the reversible option and records each decision; in the morning the decision log is in the Q&A editor](images/aog_night_mode.png)

By day the asking rules apply. When a decision belongs to the user, the agent asks, with the options and its recommendation, and waits. New work with an open question is filed as a todo that waits for a decision. That's right when you're there to answer. At three in the morning it's wrong: one question stops a whole queue of work for hours.

Night mode is a choice file in the user prompt, switched on for every window at once. It tells the agent:
- don't ask, and don't file work that waits for a decision;
- take the reversible, small-scope option a careful colleague would take;
- record each decision as a question block with the answer filled in, plus a prompt that undoes it;
- stop only for what cannot be undone.

In the morning the decision log is waiting in the Q&A editor. Every decision shows its options as buttons, and one click queues the prompt that changes it.

The point is that night mode isn't a feature in the code. It's one Markdown file with a condition. Changing how the agent behaves at night means editing that file. The same mechanism carries the question style (full explanations or concise ones), how often to ask, and how reviews are written.

## One library, many workspaces, getting better with use

The deeper goal is one set of guidelines that serves every workspace and gets better over time.

![One library for many workspaces: the library feeds an extension workspace, a framework workspace, a client's application workspace and a specification quest; fixes flow back once and reach everyone](images/aog_library.png)

When a prompt goes wrong because a rule was missing or unclear, the fix goes into the library, once. Every workspace that uses that aspect gets the better rule with its next prompt. There's no hunting for the five copies of the Dart rules, and no wondering which one is current. A workspace template carries the library to new workspaces, and an update command brings existing ones up to date while keeping their local edits.

A client's workspace can still have its own rules: they go into its workspace folder's `AGENTS.md` and guidelines, or into aspects of its own. The shared part stays shared.

## The token budget

The other gain is size. Guidelines grow, and a context window doesn't.

![How much of the guidelines a prompt actually carries: about 685,000 tokens of guideline documents in one workspace, against about 13,000 in one prompt's selection](images/aog_tokens.png)

We measured our own workspace in December 2026, at about four characters per token. Its guideline documents total about **685,000 tokens**: 69,000 at the root, 141,000 in the workspace folder, and 475,000 in the projects' own guideline folders. No context window holds that, and no task needs it.

A prompt in our extension quest receives about **13,000** of them:
- the shared rules, about 3,700;
- the aspect choices this quest selects, about 6,600;
- the quest's overview, about 2,900.

The rest is read on demand. A rule in the prompt is one short heading that names its detail file:

```markdown
## [quest_todos.md § 3] Every id comes from tomAi_generateIdPrefix
```

The agent opens `quest_todos.md` only when the short rule leaves something open. The short rule costs a line; the detail costs nothing until it's needed.

## Writing guidelines this way

A few habits make the approach work:
- **One rule, one place.** A rule that appears in two files loaded together is read twice and drifts apart. Put it in the aspect, the workspace file or the shared file, not in several.
- **Short rules in the prompt, detail in files.** Rule headings name their detail file and section; the agent reads it when needed.
- **Choices build on each other.** `flutter` imports `packages` and adds what Flutter needs, instead of repeating it.
- **Remove is a real choice.** A TypeScript quest removing the Dart aspect at its default is clearer than a TypeScript quest that hopes the Dart rules don't confuse anyone.
- **Preferences are not hard-coded.** If a behaviour is a matter of taste or situation, it's a choice file, not code.

## What exists today, and what's coming

**Built and in daily use:**
- the aspect library: aspects with placement, default and order, choices as own text or guideline files, conditional choices and removal;
- the nine levels, including the workspace files at the root and in each workspace folder;
- choices for roles and role types;
- night mode and the question style as aspects;
- the guideline pickers in the queue, the todo panel and the chat panel;
- agents setting choices on the work they queue, through a `guidelines` argument on the queue and todo tools, and reading the effective selection with `tomAi_getAspectGuidelines`.

**Planned, in the backlog:**
- package-type guidelines and custom natures, with package-bound language aspects;
- aspects bound to a stage of the work, such as commit rules and the opening and closing steps of a todo group;
- the language-level guideline documents moved into aspects;
- aspects that push a guideline in for the roles that always need it, such as the specification process for specification authors and test-driven development for implementers.

## In the extension today

Here is how the parts that exist look in the Tom AI extension for VS Code.

**The Aspect Guidelines editor** (*@T: Open Aspect Guidelines Editor*, or *Edit sections…* at the bottom of every picker) edits the library. The list on the left holds the aspects. On the right are an aspect's name and short label, its placement (system or user prompt), its default choice, its order, and its *remove when* condition with shortcuts for common cases (only in todo prompts, only while a process runs, only for some role types). Below them are the choices: each is its own text or a guideline file, with its own condition.

![The Aspect Guidelines editor: the list of aspects, and for the d4rt aspect its name, label, placement, default choice, remove-when condition and its choice, a guideline file with its text and condition](images/aog_shot_1_aspect_editor.png)

*The Aspect Guidelines editor.*

**The guideline button** sits wherever work is set up: on a run in the Prompt Queue editor, on each queue item, in a todo's form, and under the chat input. A dot shows when that level chose something itself, and the hover help lists the effective selection. A click opens a two-level picker. Hover an aspect to see its choices, with *Don't add* and *Remove*. Each aspect shows its effective choice and the level it comes from (*from run*, *from quest*, *default*). Two more buttons sit beside it: one copies the window's choices to the quest default, and one sends a change to every open window at once, which is how night mode is switched on for the whole machine.

**Every queue item shows what it sent.** The *Guidelines* line lists the choice each aspect ended up with, and which aspects were removed. When an answer looks off, this is the first place to check.

![A queue item with its Guidelines line: Index: root: all, Index: workspace: all, Index: Dart: removed, Dart: packages, Docs: rules, Explanations: full, Fleet: rules, Guidelines: rules, JS/TS: vscode_extension, Skills: removed](images/aog_shot_3_queue_item.png)

*The effective selection of one prompt, as the Prompt Queue editor shows it.*

**Roles carry choices.** In the Role Editor each role has a role type (here `dart_developer` and `ts_developer` are *coder* roles), and both carry guideline choices. A prompt run as a role gets the type's choices, then the role's on top.

![The Role Editor: the list of roles with their role types, and a role's role type, guideline choices and role description](images/aog_shot_2_role_editor.png)

*The Role Editor, with each role's guideline choices.*

**Todos carry choices.** A todo's form has a *Role* and a *Guidelines* field. A todo that needs the Flutter rules, or full explanations, or no documentation rules at all, says so itself. The todo shown here is the one that will add package-type guidelines and custom natures.

![A todo's detail form in the todo panel: title, description, status, priority, role, profile, and the Guidelines field showing none of its own](images/aog_shot_4_todo.png)

*A todo's form with its Role and Guidelines fields.*

**The workspace level is a file.** The root's `workspace_aspects.md` lists the choices every workspace below it uses, one `@path` line per choice file, and a workspace folder can override it per aspect. Agents set choices too: when an agent queues work or files a todo, it can name the `role` and the `guidelines` that work needs.

## Closing

Agent guidelines are code for agents, and they deserve what we give code: one source of truth, small parts that compose, and a clear rule for which part applies where. Splitting them into aspects and choosing per prompt gets you three things:
- a library you improve once and use everywhere;
- prompts that carry the rules for the task, not for every task;
- preferences like night mode that you change by editing a file, not by writing code.

The natures are the next step. When the rules follow the packages a task touches, the setup of a workspace mostly comes down to saying what its packages are.

*The Tom AI extension is on the Visual Studio Marketplace (search for @Tom). The introduction to the extension is the companion article "Tom AI: a cockpit for Claude in VS Code".*

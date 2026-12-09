# Tom AI: token optimization with AOG (Aspect-oriented Guidelines) and a guidelines tool

*Our workspace holds about 685,000 tokens of guidelines for its agents. A prompt carries about 13,000 of them, and the agent still follows all the rules. This article explains the two pillars that make that work in the Tom AI extension for VS Code: aspect-oriented guidelines, which choose the rules a prompt needs, and a guidelines tool, which brings in the detail only when the agent asks for it.*

Anyone who works with coding agents for a while ends up writing rules for them. Run the tests before you say you're done. Never add a path override. Commit only your own files. Ask before you change the data model.

The rules go into a `CLAUDE.md` or an `AGENTS.md`. The agent reads them at the start of every session, and for a while all is well.

Then the second workspace arrives, and the third. Each needs most of the same rules, plus a few of its own. So the file gets copied, and the copies start to drift:

- A fix to the Dart rules in one workspace never reaches the other two.
- A rule that only matters for Flutter apps sits in the file of a workspace that has none.
- A TypeScript task reads every Dart rule, because they are all in the one file.

And the files keep growing, because adding a rule is easy and removing one feels risky.

That growth has a price you pay on every prompt, in tokens. A long rule file fills the context window before the work even starts, and the important rules get lost among the ones that don't apply.

## Two pillars of context optimization

We got the guidelines under control with two mechanisms that work together. We use both every day in the Tom AI extension, and parts of the first are still being built.

**Pillar 1: aspect-oriented guidelines (AOG)** decide *which* rules a prompt carries. The rules are split into aspects, and each prompt gets only the choices that apply to it: the Dart rules for a Dart task, none for a TypeScript task.

**Pillar 2: the guidelines tool** decides *how much* of a rule a prompt carries. A rule sits in the prompt as one short heading that names its detail file. The agent reads the detail, or just the one section it needs, only when the short rule leaves something open.

Neither idea depends on the extension. Both are ways of structuring rules that any agent setup could adopt.

## Pillar 1: rules as aspects, chosen per prompt

The name comes from aspect-oriented programming. There, a *cross-cutting concern* is something like logging or security: it touches many modules, but belongs to none of them. Instead of copying it into each module, you write it once as an *aspect* and *weave it in* wherever it applies.

Agent guidelines have the same shape. "How to handle Dart packages" cuts across many workspaces and many tasks, but no workspace owns it. The same goes for "how detailed should explanations be" or "what to do when the user is asleep". So we write each such concern once, as an **aspect**:

- An **aspect** is a dimension of the rules: the Dart rules, the documentation rules, the question style, night mode, the commit style.
- Each aspect has **choices**, and each choice is one Markdown file. The Dart aspect has `packages` and `flutter`, the question style has `full` and `concise`, and night mode has `on`.
- Every place that runs prompts **chooses** per aspect: the workspace, the quest, the role, the run, the single todo. The prompt is built from the choices that win.

![From copied rule files to one library of aspects: three workspaces with drifting copies of the same rules, against one library of aspects from which each prompt takes its selection](images/aog_problem.svg)

The library is a folder with one subfolder per aspect:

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

A choice's text either sits in the aspect's folder or is a guideline file in a guidelines folder, such as `_agent_guidelines/aspects/dart/packages.md`. A guideline file can import other guideline files, so a choice like `flutter` can build on `packages` instead of repeating it.

### System prompt or user prompt: where a rule goes matters

A prompt to a model has two parts. The **system prompt** sets up the session, and the **user prompt** carries the task. Where a rule goes is not just a matter of style; it is a matter of tokens.

![What goes where in a prompt: the system prompt with the root rules, the workspace's aspects and the quest's guidelines; the user prompt with technology, custom natures, preferences, todo-specific guidelines and the task](images/aog_prompt_anatomy.svg)

**The system prompt** is the same for every turn of a session, and the model provider caches it, so the model re-reads it cheaply on every turn. Change it, and the next turn reads the whole conversation once without the cache. So the system prompt holds what stays put for a session:

- **1 · The root's general rules**: how to commit, how to ask, where ids come from, what a quest is. They are always the same, so they need no aspects and stay a plain shared file.
- **2 · The workspace folder's rules, split into aspects.** A Dart workspace chooses the Dart rules; a TypeScript workspace removes them.
- **3 · The quest's guidelines, chosen for its goals.** A specification quest gets the specification process, and an extension quest gets the extension's build and test rules.

**The user prompt** changes with every prompt, so varying it costs nothing extra. It holds:

- **4 · Technology guidelines**, from the packages the task touches: Dart, Flutter, TypeScript.
- **5 · Custom natures**: kinds of package that matter in *your* codebase, such as framework packages and application packages.
- **6 · Your preferences**: how much the agent explains, how often it asks, and night mode.
- **7 · Guidelines for a todo group or a single todo**, such as the conventions of one migration.

Each aspect states its placement in its `aspect.yaml` (`placement: system` or `placement: user`), and the assembly puts its text there.

### Who chooses: nine levels, the narrowest wins

A choice can be made in many places, and the narrower place should win: a todo knows more about itself than its workspace does. So the levels are ordered, and for each aspect the highest level that chose something wins.

![Nine levels choose; per aspect the highest choice wins: aspect default, workspace, quest default, window, run, role type, role, queue item, todo; with the three states don't add, remove and a choice, and two worked examples](images/aog_levels.svg)

From lowest to highest, the levels are:

1. the aspect's **default**;
2. the **workspace**: a small file `workspace_aspects.md` that lists one choice file per line;
3. the **quest's default**;
4. the **window**: one quest, on one machine;
5. the **run**: a lane of the work queue, for example a review beside the implementation;
6. the **role type**;
7. the **role**: a code reviewer gets the review rules, a coder the build rules;
8. the **queue item**: this one prompt;
9. the **todo**, through its `guidelines:` field.

On every level, each aspect is in one of three states:

- **Don't add**: this level has no choice, so the levels below decide.
- **Remove**: nothing is sent for this aspect, whatever the levels below chose.
- **A choice**: this choice's text, or several choices of the aspect together.

A choice can also carry a **condition** (`when:` or `remove_when:`). It is evaluated against the prompt and its context: the transport, the role type, whether a process runs, the prompt's stage.

### Preferences are aspects too: night mode

Not every rule is about technology. Some are about how you want to work with the agent, and those change more often than any coding rule.

![A preference as an aspect: by day the agent asks and waits; with night mode on it decides the reversible option and records each decision; in the morning the decision log is in the Q&A editor](images/aog_night_mode.svg)

By day, when a decision belongs to you, the agent asks, with the options and its recommendation, and waits. That's right when you're there to answer. At three in the morning it's wrong: one question stops a whole queue of work for hours.

Night mode is a choice file in the user prompt, switched on for every window at once. It tells the agent:

- don't ask, and don't file work that waits for a decision;
- take the reversible, small-scope option a careful colleague would take;
- record each decision as a question with the answer filled in, plus a prompt that undoes it;
- stop only for what can't be undone.

In the morning the decision log is waiting in the Q&A editor. Every decision shows its options as buttons, and one click queues the prompt that changes it.

**Night mode isn't a feature in the code.** It's one Markdown file with the condition `when: night-mode == "on"`. Changing how the agent behaves at night means editing that file. The same mechanism carries the question style, how often to ask, and how reviews are written.

### Coming next: the technology rules follow the packages

The technology rules are where copying hurts most. A workspace holds Dart packages, a Flutter app and a TypeScript tool side by side. Which rules does a task need? That depends on what the task touches, and the todo already says so: its `scope` names the packages it works on.

![Natures choose the technology guidelines: a todo names two packages; each package's language, detected nature and custom nature map to guideline texts; the prompt gets the union](images/aog_natures.svg)

Each package has **natures**:

- its **language**;
- the **standard natures** the build tools detect: a Dart package, a Flutter app, a VS Code extension;
- **custom natures** you give it in the workspace's build configuration: *framework*, *application*, *server*, *generated*.

Each nature maps to a guideline for that kind of package and to choices of the language aspects. A todo on a framework package gets the Dart package rules plus the framework rules: a stable public API, semantic versions, consumers that move after you publish. A todo on a Flutter application gets the Flutter rules plus the application rules. The prompt gets the union, each text once.

A language aspect can be marked **package-bound**: it is sent only when a package of the todo asks for it. A TypeScript todo in a workspace full of Dart gets no Dart rules at all.

Custom natures are what make this fit a real codebase. "Framework packages must not import application code" is not a Dart rule; it's *your* rule, attached to *your* nature. This part is planned, not built: the store of package types, custom natures and package-bound aspects are todos in the extension's backlog.

## Pillar 2: the guidelines tool

Aspects decide which rules reach a prompt. But even the right rules can be long. Our guideline about todos alone is about 8,000 tokens, and most prompts need one paragraph of it, if any.

So the second pillar changes what a rule in the prompt looks like. **A rule in the prompt is one short heading that names its detail file and section:**

```markdown
## [quest_todos.md § 3] Every id comes from tomAi_generateIdPrefix
```

The heading is the rule. Most of the time it is all the agent needs: ids come from a tool, not from thin air. When the short rule leaves something open (which format? what if the id is already taken?), the agent reads the detail with one call to the guidelines tool:

```text
tomAi_readGlobalGuideline("quest_todos.md § 3")
```

…and gets back section 3 of that file, about 600 tokens, instead of the whole file's 8,000.

![The guidelines tool: the prompt carries the guideline index and one short heading per rule; when needed the agent reads the named section with tomAi_readGlobalGuideline; the tool looks in the workspace folder's guidelines, the root's and the root's documents; it returns only the section, about 600 of the file's 8,000 tokens](images/aog_guideline_tool.svg)

### What the tool does

It sounds like a file read with extra steps. The steps are the point:

- **It finds files by name, not by path.** The heading writes `quest_todos.md`, not a path. The tool looks the name up in the workspace folder's guidelines, then in the root's, then among the root's own documents, and the first match wins. A guideline can move to another folder without breaking a single rule that points to it.
- **It returns one section.** `§ 3` picks the section by its number, `§ Decisions before todos` by its title. If the section isn't there, the tool returns the whole file with a list of its headings, so the agent can still find its way.
- **It knows the layers.** A workspace folder can override a root guideline by putting a file at the same path in its own guidelines folder. The tool resolves that the same way for every agent, every time. Projects keep their own guidelines inside the project folder, and the project variants of the tool read those.
- **It forgives the agent's mistakes.** Agents pick up paths from earlier tool results and pass them back in all kinds of shapes. A project path given to the global tool is handed to the project tool. A path that no longer exists is found by its file name, and VS Code shows a warning naming the stale path, so it can be corrected where it came from.
- **It carries the map.** When the extension starts, each level's guideline index (one line per document, saying what it's for) is embedded into the read tool's description. The agent sees what exists without spending a call to find out.

There are six tools in all: read, list and search, each for the global guidelines and for a project's. Read finds what a heading names; list and search find what no heading names yet. They work across the extension's transports: the Claude Agent SDK, the Anthropic API and the VS Code language model API.

### Why the two pillars need each other

On their own, each pillar only does half the job:

- **Aspects without the tool** would still have to put every chosen rule into the prompt in full. The Dart aspect alone would be thousands of tokens.
- **The tool without aspects** would need one big list of every rule heading in every prompt, including the Dart rules for a TypeScript task.

Together, the prompt carries only the headings of the rules that apply, and the detail of each rule is one call away.

The pillars even meet in the middle: **the guideline indexes are aspects themselves.** *Index: root*, *Index: workspace*, *Index: Dart* and *Index: checks* are aspects like any other. A quest without Dart removes the Dart index, and its agents don't even see the map of the Dart guidelines.

## The numbers

We measured our own workspace in December 2026, at about four characters per token.

![How much of the guidelines a prompt actually carries: about 685,000 tokens of guideline documents in one workspace, against about 13,000 in one prompt's selection](images/aog_tokens.svg)

The guideline documents total about **685,000 tokens**: 69,000 at the root, 141,000 in the workspace folder, and 475,000 in the projects' own guideline folders. No context window holds that, and no task needs it.

A prompt in our extension quest receives about **13,000**:

- the shared rules, about 3,700;
- the aspect choices this quest selects, including the guideline indexes, about 6,600;
- the quest's overview, about 2,900.

**That's under 2 % of the whole, in the cached system prompt.** Everything else is a section read away, and a section read costs hundreds of tokens, not thousands.

## One library, many workspaces, better with use

Saving tokens is one gain. The deeper goal is one set of guidelines that serves every workspace and gets better over time.

![One library for many workspaces: the library feeds an extension workspace, a framework workspace, a client's application workspace and a specification quest; fixes flow back once and reach everyone](images/aog_library.svg)

When a prompt goes wrong because a rule was missing or unclear, the fix goes into the library, once. Every workspace that uses that aspect gets the better rule with its next prompt. There's no hunting for five copies of the Dart rules, and no wondering which one is current. A workspace template carries the library to new workspaces, and an update command brings existing ones up to date while keeping their local edits.

A client's workspace can still have its own rules: in its workspace folder's `AGENTS.md` and guidelines, or in aspects of its own. The shared part stays shared.

## Five habits for writing guidelines this way

1. **One rule, one place.** A rule that appears in two files loaded together is read twice and drifts apart.
2. **Short rules in the prompt, detail in files.** A rule heading names its detail file and section, and the agent reads it when needed.
3. **Choices build on each other.** `flutter` imports `packages` and adds what Flutter needs, instead of repeating it.
4. **Remove is a real choice.** A TypeScript quest that removes the Dart aspect is clearer than one that hopes the Dart rules won't confuse anyone.
5. **Preferences are not hard-coded.** If a behaviour is a matter of taste or situation, it's a choice file, not code.

## What it looks like in the extension

**The Aspect Guidelines editor** (*@T: Open Aspect Guidelines Editor*, or *Edit sections…* at the bottom of every picker) edits the library. The aspects are listed on the left. On the right are an aspect's name and short label, its placement, its default choice, its order, and its *remove when* condition, with shortcuts for common cases. Below them are the choices, each with its own text or guideline file and its own condition.

![The Aspect Guidelines editor: the list of aspects, and for the d4rt aspect its name, label, placement, default choice, remove-when condition and its choice, a guideline file with its text and condition](images/aog_shot_1_aspect_editor.png)

*The Aspect Guidelines editor.*

**The guideline button** sits wherever work is set up: on a run in the Prompt Queue editor, on each queue item, in a todo's form, and under the chat input. A dot shows when that level chose something itself. A click opens a two-level picker: hover an aspect to see its choices, along with *Don't add* and *Remove*, and the level its current choice comes from (*from run*, *from quest*, *default*). One more button sends a change to every open window at once; that's how night mode is switched on for the whole machine.

**Every queue item shows what it sent.** When an answer looks off, the *Guidelines* line is the first place to check. Note *Index: Dart: removed*: this prompt didn't even get the map of the Dart guidelines.

![A queue item with its Guidelines line: Index: root: all, Index: workspace: all, Index: Dart: removed, Index: checks: removed, Dart: packages, Docs: rules, Explanations: full, Fleet: rules, Guidelines: rules, JS/TS: vscode_extension, Skills: removed](images/aog_shot_3_queue_item.png)

*The guideline choices one prompt was sent with, as the Prompt Queue editor shows them.*

**Roles carry choices.** In the Role Editor, each role has a role type (here `dart_developer` and `ts_developer` are *coder* roles), and both carry guideline choices. A prompt run as a role gets the type's choices, then the role's on top.

![The Role Editor: the list of roles with their role types, and a role's role type, guideline choices and role description](images/aog_shot_2_role_editor.png)

*The Role Editor, with each role's guideline choices.*

**Todos carry choices.** A todo's form has a *Role* and a *Guidelines* field. A todo that needs the Flutter rules, full explanations or no documentation rules at all says so itself. Agents set these too: when an agent queues work or files a todo, it can name the `role` and the `guidelines` the work needs.

![A todo's detail form in the todo panel: id, title, description, status, priority, role, profile, and the Guidelines field showing none of its own](images/aog_shot_4_todo.png)

*A todo's form with its Role and Guidelines fields.*

### Built, and coming

**Built and in daily use:**

- the aspect library, with placement, defaults, conditional choices and removal;
- the nine levels, choices for roles and role types, and the guideline pickers;
- night mode and the question style as aspects;
- the six guideline tools, with rule headings, sections and the embedded indexes;
- agents setting choices on the work they queue, and reading the effective selection with `tomAi_getAspectGuidelines`.

**Planned:**

- guidelines by package type and custom natures, with package-bound language aspects;
- aspects bound to a stage of the work, such as commit rules and the opening and closing steps of a todo group;
- aspects that always add a guideline for the roles that need it, such as the specification process for specification authors.

## Closing

Agent guidelines are code for agents, and they deserve what we give code: one source of truth, small parts that compose, and a clear rule for which part applies where.

Aspect-oriented guidelines give the prompt the right rules. The guidelines tool keeps those rules short and puts the detail one call away. Together they turn 685,000 tokens of guidelines into a prompt of about 13,000, and the agent still knows where to find every rule.

The natures are the next step. When the rules follow the packages a task touches, setting up a workspace mostly comes down to saying what its packages are.

*The Tom AI extension is free on the Visual Studio Marketplace (search for @Tom). The introduction to the extension is the companion article "Tom AI: a cockpit for Claude in VS Code".*

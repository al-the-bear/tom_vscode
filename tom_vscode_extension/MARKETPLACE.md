# Tom AI for Visual Studio Code

Tom AI turns VS Code into a workspace for working with Claude on long-running projects. You plan work as
**quests** and **todos**, let Claude work through them in **runs** and **processes** from a **prompt queue**,
and stay in the loop through **user notifications** and a **Q&A editor** — while Claude keeps going on the
rest.

## Prerequisites

- A **Claude subscription**.
- **Claude Code** installed and logged in: install the Claude Code extension for VS Code and sign in from
  its side panel. Tom AI uses the same login.
- **Dart** is optional: only needed to syntax-check D4rt (Dart) scripts while you edit them. Running
  scripts needs no Dart installation.

## Getting started

1. **Install the provider SDK.** On its first start Tom AI opens the **Provider SDKs** page (later:
   *@T: Provider SDKs* in the command palette). Install the **Anthropic** provider: it downloads the
   Claude Agent SDK, which runs your prompts with your Claude Code login.
2. **Set up a workspace.** Open an empty folder and run *@T: Setup New Workspace Folder* (also offered
   on the Tom AI panels of a folder that is not set up). For a first workspace choose **a new root with a
   first workspace folder**. It writes the configuration, the agent guidelines (`CLAUDE.md`,
   `AGENTS.md`, `_agent_guidelines/`), the roles and processes, and a starting quest.
3. **Open the introduction quest.** The setup offers it at the end: the quest `tomai_introduction` walks
   you through the panels with small exercises.
4. **Create your own quest** with *@T: Create New Quest*. A quest is a folder of its own with an
   overview, notes and todos, and opens in a window of its own. Its first todo defines the quest with
   you.

## Little things

| Keys | What |
| --- | --- |
| `Ctrl+Shift+X` | **Favorites**: a menu of your favourite VS Code commands |
| `Ctrl+Shift+E` | **Execute**: a menu of your favourite command lines (*@T: Add Commandline* adds one) |
| `Ctrl+Shift+2` / `3` / `4` | Show or hide the left / the middle bottom / the right panel |

The keys are the same on macOS (`Ctrl`, not `Cmd`).

## What Tom AI offers

### Quests and todos

Every quest keeps its todos in YAML files beside its documents. The **todo panels** (*@TOM TODO*,
*QUEST TODOS*, *@WS › Quest TODO*) list, filter, sort and edit them — for one quest or across several.
Todos carry priorities, tags, due dates and reminders, dependencies and blockers, and **decisions**: a todo
with an open question waits as *decision-needed* until you answer. **Group todos** bundle todos to be worked
in order. From a todo you send it to Claude now, or queue it.

### The chat panel

The **@CHAT** panel at the bottom sends prompts to Claude. Pick the profile (model), the session (a
conversation that continues), the run it belongs to and a role; **Fresh** runs a prompt in a one-time
session based on the current one. Every send shows up in the queue, with its answer.

### The prompt queue, runs and processes

The **Prompt Queue** holds what Claude works on next: single prompts, a todo, a whole todo group or a
walk over every todo of an id prefix, each todo claimed when it starts and checked when it ends. Work
is organised in **runs**: each run has its own lane, its own sessions and its own settings, and runs
send side by side. **Control items** in the queue pause, resume or wait for other runs, notify you or
wait for your go.

A **process** describes how a kind of work is done — phases, steps, gates and reviews — such as taking
an idea to a set of todos. The **PROCESS** view shows where a run stands; **Proceed** runs the next step
with the role it names.

### User notifications and the Q&A editor

While Claude works it can ask you something and wait, or give you an answer without waiting. Both land
in **USER NOTIFICATIONS** (the *@TOM INFO* side bar), across all your quest windows, and in the
**Q&A editor** (*@T: Questions and Answers*): open questions to answer, answers to read, suggested todos
to add with a click, and the decisions todos are waiting for. The **RUNS** view beside it shows every
run of every window and what it is waiting for.

### Status page and configuration

The **Extension Status Page** (*@T: Extension Status Page*, `Ctrl+Shift+8`) shows the state of
everything at a glance — providers, profiles, servers, the queue, the binaries — with the actions to fix
what is missing. The **Configuration Editor** (*@T: Configuration Editor*) edits the configuration
(profiles, transports, templates, panels) with help for every setting.

## Dart scripting

Tom AI includes **DartScript**: Dart programs that drive VS Code, run inside the extension by its D4rt
interpreter — no Dart installation needed to run them. Open a script and run *@T: Execute File*.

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

The globals `vscode`, `window`, `workspace`, `commands` and `extensions` give access to the editor,
the workspace and every VS Code command.

## Downloads and versions

Every version, for every platform, is also on the
[download page](https://al-the-bear.github.io/tom_binaries/).

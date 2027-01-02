# The Needs-attention store

What needs the user — a CI run waiting on a stale lock, a command only the user can run, a todo to queue — goes to the Q&A editor. Its items live in a machine-wide folder that any program can write, so a script finds it with no VS Code running. Every Tom AI window of the machine lists the items, and the user acts on them there:

- a `notify` item — noticed while working, for the user to act on when he gets to it; nobody waits for it — is listed in the **Needs attention** tab;
- a `wait` item — a script or agent waits for the answer — is a **question**: it is listed open in the **Questions** tab, and the run it names waits for the user (see *Waiting items*).

This document is the contract between the writers (the tom_build_base command line, other scripts, `tomAi_needsAttention`) and the readers (the Tom AI windows). The extension reads and writes the store through `tom_aiom_ts_api`'s attention module (`src/services/needsAttention.ts`).

## The folder

`~/.tom/attention/` — on Windows `%USERPROFILE%\.tom\attention\` — or the folder `TOM_ATTENTION_DIR` names, when it is set. The extension reads `TOM_ATTENTION_DIR` once, when it is activated. It is not the extension's global storage: a script does not need to know where VS Code keeps its data.

| Path | Written by | What it holds |
| --- | --- | --- |
| `items/<id>.json` | the script or agent that posts the item | An open item. |
| `answers/<id>.json` | the window, when the user clicks | The action the user took. |
| `closed/<id>.json` | the script (or the window, on Dismiss) | A closed item. |
| `notified/<id>` | the window that told USER NOTIFICATIONS | An empty marker, one per item. |
| `seen.json` | the windows | The read marker: `{"seen": "<ISO time>"}`. Items created after it are counted new. |

Every file is written **atomically**: write a temporary file in the same folder whose name starts with a dot (`.<id>.json.<pid>.tmp`), then rename it over the target. A reader never sees a half-written file, and readers skip names that start with a dot.

## An item

`items/<id>.json`:

```json
{
  "version": 1,
  "id": "att-261215-101500-k3f9",
  "created": "2026-12-15T10:15:00.000Z",
  "updated": "2026-12-15T10:20:00.000Z",
  "source": { "host": "bigbeast", "quest": "tom_secrets_manager", "run": "ci", "script": "tom_ci", "cwd": "/work/tom_secrets_manager", "pid": 4711 },
  "title": "The CI run waits on a stale Flutter lock",
  "text": "The lock `bin/cache/lockfile` is held by no process.\n\nClear it, or let the run go on waiting.",
  "mode": "wait",
  "actions": [
    { "id": "clear", "label": "Clear the lock", "kind": "run", "command": "rm -f bin/cache/lockfile", "cwd": "/opt/flutter" },
    { "id": "keep", "label": "Keep waiting", "kind": "answer" }
  ]
}
```

| Key | Required | Meaning |
| --- | --- | --- |
| `version` | yes | The format version: `1`. |
| `id` | yes | The file name without `.json`: letters, digits, `.`, `_`, `-`, not starting with a dot, at most 128 characters. Unique on the machine; `att-<yymmdd>-<hhmmss>-<4 random>` is the form the extension makes. |
| `created` | yes | When it was posted, an ISO time. The tab lists the newest first. |
| `updated` | no | When it last changed. |
| `source` | yes | Where it comes from: `host` (required; the short host name), and as known `quest`, `run`, `script` (the program's name; `tomAi_needsAttention` for an agent), `cwd`, `pid`. |
| `title` | yes | One line: what needs the user. |
| `text` | no | The details, Markdown. |
| `mode` | no | `notify` (the default): for later review, in the Needs attention tab. `wait`: a program waits for the answer — a question of the Questions tab, its run waiting for the user. |
| `actions` | no | The buttons, in order (see below). Dismiss is always there and is not listed. |
| `closed` | no | `true`: the item is closed. A reader treats it as closed wherever it lies. |
| `todos` | no | The ids of the todos the user created from the item with the Q&A editor's **Create todo…**, written by the window: the item was taken up (an open item shows them, a closed one keeps them). A program does not write it. |
| `archived` | no | `{at, remindAt?}`, ISO times, written by the window: the user moved the open `notify` item to the Q&A editor's **NA Archive**; at `remindAt` it comes back to the Needs attention tab (without it, it stays until restored). A program does not write it. |
| `reminded` | no | When the item came back from the NA Archive, an ISO time, written by the window: from then it is new again on the tab. A program does not write it. |

A reader ignores keys it does not know, so a newer writer may add some. A file that does not read as an item is skipped. It is not deleted while it is younger than 30 days.

## Actions

An action is `{id, label, kind, ...}`, the Q&A editor's one action set every kind of entry carries. Its `id` follows the same rule as an item id and is unique within the item. `dismiss` is reserved. `label` is the button's text. `position` (`end`, `top`, `next`) is the place in a run's queue preselected; for `queueTodo` without it the todo panels' queue-place switch decides.

| `kind` | Fields | What the window does on a click |
| --- | --- | --- |
| `answer` | — | Nothing but the record: the item's own script acts on the answer. |
| `run` | `command` (required), `cwd`, `shell` | Runs `command` in a new VS Code terminal of this machine, in `cwd`, with `shell` as the terminal's shell when given. |
| `copy` | `command` (required) | Copies `command` to the clipboard. Use it for a command that needs `sudo` or another host: the user runs it where it belongs. |
| `queueTodo` | `todo` (required, `<quest>/<todo id>`), `position` | Queues the todo as a TODO item (a group todo as a GROUP item) where the user picks, as the todo panel's queue buttons ask: quest, run, session (the todo's quest preselected, the item's run in it when the item comes from that quest); this window's queue for its own quest, else the other quest's window inbox. Cancelled, nothing is queued or recorded and the item stays open. |
| `sendPrompt` | `prompt` (required), `quest`, `run`, `position` | Asks where `prompt` goes — Send to default (`quest` and `run`) or the quest, run, session and place in the queue (`position` preselected: `end`, `top`, `next`) — and queues it there. The defaults are the item's `source.quest` and `source.run`, else the window's quest and `default`. Cancelled, nothing is queued or recorded. |
| `sendToQuestMaster` | `prompt` (required), `quest`, `position` | As `sendPrompt`, the quest's `quest-master` run the default. |
| `suggestTodo` | `record` (required: the complete todo record with its `id`), `quest`, `file` | Adds the todo with the Q&A editor's Add todo: its id, then where it goes. The quest defaults to the item's `source.quest`. Cancelled, nothing is written or recorded. |
| `fileIntoGroup` | `record` (required), `quest`, `group` | The same, into the group todo `group`, else the group todo the user picks. |

Every action that succeeds writes the answer, so a waiting program learns which action was taken. An action that fails — a queue that refuses — records nothing, and the item stays open. A `notify` item is then closed by the window. A `wait` item stays open, shown as answered, until the program that waits for it closes it.

## Waiting items

An open item with `mode: wait` and no answer yet is a question someone waits on:

- **The Questions tab** of the Q&A editor lists it open, as it lists the asks of the agents: under the quest `source.quest` names, or in every filter when it names none or a quest the workspace does not have. Its card shows where it comes from, its text, its actions as buttons and **Dismiss**; a click is answered as in the Needs attention tab (see *Actions* and *Answers*). It is not listed in the Needs attention tab.
- **Its run waits for the user.** When `source.quest` and `source.run` name a run of a Tom AI window of this machine, that window shows the run's state as *waiting for user*, with the item's title as what it waits for (the RUNS view, `tomAi_getQuestWindowStatus`). An item that names no quest and run, or a run no window has, holds no run.
- Both end when the answer exists (`answers/<id>.json`) or the item is closed. The window follows the folders, so a script's answer or close shows at once.

## Answers

`answers/<id>.json`, written by the window on a click:

```json
{ "id": "att-261215-101500-k3f9", "action": "clear", "at": "2026-12-15T10:21:04.000Z", "by": { "window": "8f2a91c0_4b7de211", "host": "bigbeast" } }
```

`action` is the action's id, or `dismiss` when the user dismissed the item. A waiting program polls for the file (once a second is enough). When it is there, the program acts on it and then closes its item.

## Closing

An item is closed in either of two ways:

- `closed: true` written into the item (atomically);
- the item moved to `closed/<id>.json` (the extension writes `closed: true` there and removes the file from `items/`).

A program closes its item when it no longer needs the user: the lock was released, the run finished, the answer was read. **Dismiss** in the tab writes the answer `dismiss` and closes the item. A closed item leaves the tab.

## Clean-up

Items, closed items, answers and `notified/` markers older than **30 days** are deleted by whichever window reads the folder next. The age is the item's `reminded` or `created`, the answer's `at`, else the file's modification time. An open item in the NA Archive (`archived`) is never deleted: it waits for its reminder or for the user.

## What goes where

- **Needs attention** (this store, `tomAi_needsAttention`): what the user must **do**, kept until it is done or dismissed — a command only he can run, a lock to clear, a todo to queue, a program waiting for his choice.
- **USER NOTIFICATIONS** is the feed of everything directed at the user. A new item appears there once, as an `attention` event: the first window that sees it claims it by creating `notified/<id>` exclusively, so the log holds it once whatever the number of windows. The row of a `notify` item opens the Needs attention tab, the row of a `wait` item the Questions tab.
- **`tomAi_notifyUser`** tells the user something in passing — a toast, Telegram or the status bar — and nothing stays to act on.
- **`tomAi_askUser`** asks a question inside a turn, and the turn waits for the reply. **`tomAi_answerUser`** answers the user's own questions; the answer goes to the Q&A editor's Answers tab.

## Across hosts

The folder belongs to one machine. A script writes the store of the host it runs on, and the user sees the item in the Tom AI windows of that host. A script started over SSH on another host therefore posts on that host, and its `answer` action is answered there. Nothing is relayed between machines.

A program on one host that needs the user of another writes on the user's host itself — for example through SSH, writing the item file atomically as above — and polls that host's `answers/` folder. For a command that must run on another host, offer a `copy` action rather than a `run` action: a `run` action runs in a terminal of the window that was clicked.

# @Tom Extension Quick Reference

## Bottom Panels

- `@CHAT` → `tomAi.chatPanel`
- `@WS` → `tomAi.wsPanel`

## Keybindings

### Panel & Layout

| Key | Command | Description |
| --- | --- | --- |
| `Ctrl+Shift+0` | `tomAi.focusChatPanel` | Focus `@CHAT` panel |
| `Ctrl+Shift+9` | `tomAi.wsPanel.focus` | Focus `@WS` panel |
| `Ctrl+Shift+8` | `tomAi.statusPage` | Open status page |
| `Ctrl+Shift+7` | `tomAi.editor.timedRequests` | Open timed requests editor |
| `Ctrl+Shift+6` | `tomAi.editor.promptQueue` | Open prompt queue editor |
| `Ctrl+Shift+5` | `tomAi.editor.rawTrailViewer` | Open raw trail viewer |
| `Ctrl+Shift+Y` | `tomAi.layout.windowStateFlow` | Window state flow |
| `Ctrl+Shift+N` | `tomAi.showSidebarNotes` | Show sidebar notes |
| `Ctrl+Shift+\` | `tomAi.layout.maximizeToggle` | Maximize toggle |
| `Ctrl+Shift+2` | `tomAi.layout.maximizeExplorer` | Maximize explorer |
| `Ctrl+Shift+3` | `tomAi.layout.maximizeEditor` | Maximize editor |
| `Ctrl+Shift+4` | `tomAi.layout.maximizeChat` | Maximize chat |

### Chord Menus

| Key | Command | Description |
| --- | --- | --- |
| `Ctrl+Shift+L` | `tomAi.chordMenu.llm` | Send to Anthropic/LLM menu (`l` selection, `s` default template, `t` pick template) |
| `Ctrl+Shift+E` | `tomAi.chordMenu.execute` | Execute menu |
| `Ctrl+Shift+X` | `tomAi.chordMenu.favorites` | Favorites menu |

## Sidebar Views

**@TOM** (the quest; `tomAi.tomSidebar.focus`):

- PROCESS (one todo's process, the focus: the header — the todo, its quest, product, process and lane, its light (needs you, error, running, waiting, idle) and the pin; the todo picker — the todo processes in progress grouped by lane, each with its light and position text; a pick pins the view to it, the pin button releases it and the view follows the lane again: the process whose item is sending, else next, else the one shown last; the lane part — the focus process's items in its lane with their stage and how many items are ahead, *running* or *waiting in lane …, n items ahead*; then phase, step, sub-step, iterations; under the picker the todo processes with a problem — *Position unknown* (only Set or Reset moves it), *Status unknown* (`tomAi_setFlowStatus` moves it on), *Process gone* (read-only); the Runs list of lanes — select, + a lane (the name, no `rel-…`; then the lane's settings: the work type for todos, queued and chat prompts, role, guideline choices, default profile, auto-send, hidden and its default session's base, lifetime and profile — *Create the lane*, Escape creates nothing), trash (not a lane a process in progress runs in), Reset Process, Reset Run on the shown todo's process; the action bar — Proceed / Decide…, Skip, Leave out, Back, Back to the start of the current phase, Back to the start of the previous phase; Jumps lists where decision steps sent the process; the dashboard button opens Process status)
- QUEST TODOS
- SESSIONS (the quest's named sessions: + new, Remove unused sessions, per row 📌 pin (pin a profile or unpin it; unpinned the session follows its run's and the quest's default), Reset and Delete; each row names the profile its next prompt runs with and where it comes from (*run*, *quest default*, *workspace default*, *pinned in session*) and its two conversations, *SDK ● 2 days ago · history 3 months ago* (● the one the last turn used))
- Prompt Queue model row: the compaction model, the memory-extraction model, the **quest default profile** (person icon: picks `anthropic.defaultProfileId` for the quest's layer; *none* = the workspace default) and **Align the profile defaults…** (sync: reset all runs of this quest / set this quest default in all open windows / in all quests of the workspace → reset all runs or leave them → confirm; a message and a USER NOTIFICATIONS entry name the quests, the runs reset and the windows that did not answer)
- One profile for the quest: `@T: Switch profile for the quest` (`tomAi.switchQuestProfile`) and `@T: Switch profile for all quests of the workspace` (`tomAi.switchWorkspaceProfile`) set the quest default `anthropic.defaultProfileId` and reset the runs to it; a prompt runs with its stage's or item's profile, else its session's pinned one, else its run's own, else the quest default, else the workspace default. A session keeps one conversation per kind (Agent SDK, our own history); after a switch of kind, or in one unused for 7 days, the first prompt is told to read itself in
- SESSION TODOS
- RUNS (`tomAi.runsOverview`) — below

**@TOM WS** (the workspace; `tomAi.tomWsSidebar.focus`):

- VS CODE NOTES (`~/.tom/notes/global_notes.md`; Preview Markdown and the open buttons, plus Copy and Clear)
- WORKSPACE NOTES (one file, `_ai/workspaces/<workspace>.notes.md`; Preview Markdown and the open buttons)
- WORKSPACE TODOS
- QUEST NOTES — `<quest>` (`tomAi.questNotesPanel`) — below
- WORKSPACE REPOS (`tomAi.workspaceRepos`, a native tree): the root, its workspace folders, every `repos.yaml` repository nested by path, `_ai` with the window's quest, worktrees under their main clone, projects by their ids; per repository the branch (warned when not the followed one), revision, ↑ / ↓ with the last fetch's time and ● uncommitted files; *not cloned here* and git errors shown on their rows. Fetches every repository (upstream ones excepted) the first time it shows; then a `.git` change re-reads that repository alone; **Refresh**, **Fetch all** (title bar) and **Fetch** (a repository's inline button). It never pulls, pushes or merges.

**@TOM VSC** (this window; `tomAi.tomVscSidebar.focus`):

- RESOURCES (the machine's memory and processor load with this window's share, a warning over 90 % memory or 85 % load; the window's extension helper processes: Pause / Resume / Kill; Lean / Full profiles; heavy workspace settings)
- PREREQUISITES (every project's `prerequisites.yaml`: the secrets it needs and the software it expects, checked on Check now / Refresh — presence only; Create for a project without one; the pencil opens the **prerequisites editor** — sections, secrets with their ways to provide them, tools as cards, add / remove / move, written at once with undo, comments kept, never a field for a value — at that entry, the file button the text at that entry)
- TOOL USE (calls, total / mean / median / max duration and errors per agent tool on this machine, every window and transport; filters: period, quest, transport; a header sorts, a row opens the tool's slowest calls; Refresh, Reset asks first; the last 30 days, at most 100,000 calls; agents: `tomAi_getToolUseStats`)

**QUEST NOTES and RUNS** (in @TOM WS and @TOM):

- QUEST NOTES — `<quest>` (`tomAi.questNotesPanel`, @TOM WS): the notes file dropdown and New notes file, Edit tab (text area, saved as you type; asks when the file changed while you have unsaved text), View tab (rendered as in the MD Browser: folding, +/− per level, search, links; read-only), Open in MD Browser, Open in Editor
- RUNS (`tomAi.runsOverview`, @TOM): **Reload needed** at the top while this window runs an older build than the one installed (both builds named, **Reload window**); every run of every window on this machine, one folding tile per window (expanded while a run waits for you; collapsed, its runs' state badges in the headline, alphabetical) — run, subject, process › position, state badge (waiting for user / interrupted / waiting for event / waiting on task / running / paused / idle) with what it waits for; click this window's run to select it, another window's for its details; another window's tile icon brings that window to the front (dimmed and disabled when it is gone) Header row: **Collapse all** / **Expand all** (every tile, kept across refreshes) and **Go to quest** (a picker of the quests, those with an open window first; on the phone it opens the window's tabs).
- Prompt Queue top heading: **Prepare all windows for reload** (restart icon, beside Hidden runs and Release lanes; `@T: Prepare all windows for reload`; the phone's queue page too) — every open window stops starting items and its running prompts park in `tomAi_readyForReload`; every Tom panel shows *Preparing for reload* (the runs and sessions: parked ✓ with the note, waiting in an ask, working, *still working* after `reloadRound.stillWorkingMinutes`) then *Ready for reload* with **Reload Window**; the starting window lists the windows (preparing n of m, ready, no answer) and *All windows ready for reload*; **Cancel** (everywhere) / **Cancel here**; after the reload everything goes on where it left off
- Prompt Queue headline: 🔔 what-changed prompts to the quest keeper (the quest's `questKeeperNotifications.enabled`; on by default; a completed todo, a release phase, a tag go into the `quest-keeper` lane)
- Prompt Queue headline: 🌙 night mode (the window-wide chat variable `night-mode`; this window or every window) — the `night_mode` aspect: no asking, decisions recorded as `ND-…` question blocks for the morning
- Prompt Queue editor, a GROUP item's or group process item's member list (desk and phone): **Sort by priority** and **Remove completed** on its bar; **⋯** on each open member opens ⤒ Move to top, ⤒⛓️ after the blocking members, ❓ Answer decisions (decision-needed), ✔ Done (your own), ⛔ Unblock check (blocked), Remove from group, Cancel member (with a reason), ⏸ Pause here — closed by the next click; **⏸** behind an id: the run pauses when the walk reaches it (click: undo), a click on **👤** sets it; a `<prefix>*` walk and release groups: icons only
- Prompt Queue editor, a pending or held item (*TODO-BLOCKED*, *DECISION-NEEDED*): chevrons move it one place within its run's pending and held items (none up on the first, none down on the last; a held item moved down lets the next pending item go first); **Move to the top** (arrow up) or, under a running loop, **Send between iterations** (arrow up to a point, the next icon — also *Let the next item go first*)
- @CHAT ANTHROPIC/LLM: ⚡ **Add control item** after Queue next in each queue group — the default run's (+ ⚡) and the panel target's (person ⚡) — the same picks as the Prompt Queue's + Control item, into that group's run
- Process focus elsewhere: every Prompt Queue item of a todo process shows `[⚙ <todo>: <position> · <light>]` with **Open process**; the todo panel shows a process badge (position and light) on every todo with a process (in a list of several quests, the window quest's) — a click opens the PROCESS view pinned to it, as the todo editor's Processes button does; the status bar item `$(play) <todo id>: <position>` (coloured by the light, then the selected product and release) opens a menu: focus the PROCESS view, select product, select release.
- Todo panel and todo editor: play-circle button **Start process…** in a todo's Run row — the process (two-level picker), the lane, the variables it declares; the todo carries the process at its first position, nothing queued (Proceed runs it). Archiving or deleting a todo with a process in progress ends the process: its queue items go, the Q&A journal says so.
- Todo panel: wand toggle **hide generated** (on by default) — the groups a process item files around a single todo it runs with a group process (`auto_<date code>-<todo>`, an *auto* badge), completed and archived with their todo
- Todo panel: button **Add into a running or queued group…** (beside Mass Add, also on the phone) — a new todo into a group the queue walks (in queue order, running and queued marked) or another group todo of the quest: the group, the title, the description, the id (the group's next free number prefilled) and, for a group whose walk runs a member now, the place (right after it, or at the end)
- Every Add into a group todo (Add todo in the Q&A editor and the todo panel, File into group, Create todo, Mass Add, Move into group todo; desk and phone): when the group's walk runs a member now, **Right after `<member> — <title>` (next)** (preselected) or **At the end**; a walk queued but not running or running elsewhere: At the end only, the picker says why; not walked: no question
- Prompt Queue editor: run-all icon **+ Process** in a run's toolbar — a process item: a process, the todo it runs on and a lane (not `default`); a lane following another process asks first (Queue anyway / Cancel). The item draws its process under its header: release todo → release phase todo → group → todo → steps → prompts, the current path open, finished levels folded, future ones greyed, hold members of other quests with their quest and status, a Markdown button per prompt (prompt and answer), its children, the judge, the decisions and the hold where they happened; folded, its current path only
- Prompt Queue editor: ⚡ **+ Control item** in a run's toolbar — a queue entry never sent to a model that acts when its lane reaches it: start / pause / interrupt / resume a run (this window, another open window's, or all runs but its own; interrupt holds the turn at its next hold point, hard cancels it), **silence** (interrupt all, timers, on_done and incoming items held, a banner *Silenced by … since …* with **Lift silence** in the Prompt Queue and RUNS; directly `@T: Silence the Workspace` — confirm, hold or cancel running turns, a run left working or none — and `@T: Lift the Workspace Silence`, the palette offering the one that fits), **unsilence** (Lift silence: puts back what it switched off), **notify** (VS Code, status bar or Telegram, with `${itemTitle}` / `${itemOutcome}` of the item before it), the waits — **wait for a todo**, **a run or an item**, a **barrier** between lanes, **a time** (`03:00`, `30m`), a **checkpoint** you pass with **Continue** (on the item or in USER NOTIFICATIONS) — and **set a chat variable**, **a guideline choice**, **night mode**, **proceed a run**, **refresh the quest**, **send to another quest**; drawn `[CONTROL · …]` in an orange frame; a waiting item's run reads *waiting for event* in RUNS
- Prompt Queue editor, the **work type**: the work-type line under each run tab's defaults row — **Todo**, **Queued prompt** and **Chat prompt**, each with its value and source; a click picks the level (run or quest), then the value (a fitting process, `none`, *inherit*); 🔒 a locked run (release lane, user-led process), ⚠ a value that does not fit; the same line under this window's runs in RUNS and under the PROCESS view's Runs list. An item that has not started shows `[⚒ work type: X (source)]`; a click on a staged or pending item's chip pins a process, `none`, or no pin. A TODO / GROUP item with a todo process runs as a process item; a queued prompt with a queued-prompt process runs on a prompt todo in its session's todo list (erased when done); the chat panel's Send with a chat-prompt process runs it now (the **Now** toggle: a fresh one-prompt session) or, when reached, queued next in the panel's run, the item itself the process item; such an item shows `[⚙ process X (mode) · …]` with the candidates, groups and release todo its turn filed as links. **Delete sent chat items** (trash + comment) in a run's toolbar removes the run's finished chat sends, no confirm
- Prompt Queue editor: 📌 **Make default** in the first context bar (with chat variables, templates); 💬 `chatOnlyBtn` in the toolbar: only the items queued from the @CHAT panel and its chat sends
- Recent Prompts (`@T: Recent Prompts`, `tomAi.editor.recentPrompts`; the history icon in the Prompt Queue editor's first context bar): the last 100 prompts the queue sent in this quest, one row per item newest first (kind, todos or first line, run / session / profile / role / template, time, prompt count, answer start); expands into iterations and single prompts, each with **Full text** and **Markdown** (the prompt as queued); **As sent (n)** per row: each stage's user message and system prompt exactly as sent; read-only, follows the queue
- @CHAT input row: 📂 quest folder in the Explorer, Prompt Queue, Status Page, then the others; 🤖 **Available models** overlay (the Anthropic API's list, or why empty); the Template field picks from a fresh list
- Prompt Queue editor, a waiting item: the `tomAi_waitFor` and background-work panels have **Message** (a text area in the item; Send goes to the item's own turn, the agent reads it and waits on; the messages and their answers are listed under the panel); an item whose turn asks shows an ask panel — a question's choices and text area, a picker's items, an MD Browser ask's buttons — answered right there, **Open question** for the full panel; Continue offers **Message…** and **Type an answer…**
- Questions and Answers (`@T: Questions and Answers`, `tomAi.showQuestionsAndAnswers`; alias `tomAi.showAnswers`): the Q&A editor over the current quest, the workspace's quests, all quests or quests you tick, with a search; lists on the left with time, quest, run and todo. **Questions** tab: the asks open now in any window first — questions, approvals, plans, pickers, MD Browser asks, each with its card (the retired *Waiting for you* panel's: choices, notes, Send answers, Give me more details, prompts; Approve / Deny; Accept / Keep planning; Choose; Show it), another window's too, then the answered ones (journals, Q&A trail; Send prompt / Give me more details to revise) and the process decisions. **Answers** tab: `tomAi_answerUser`'s answers, unread first (decisions as buttons, Send prompt, Give me more details — queued into the answer's quest, in the run and session you pick, the answer's run preselected —, **Add todo**, suggested prompts **Send…** (asks the run and session too) and **Copy**). Both lists: **Delete read** (answered questions and process decisions are read) / **Delete all** (asks first) take the listed entries off the page on this machine, never an open ask; the journals keep them. **Decisions** tab: the todos waiting in `decision-needed`, one foldable section each (id, title, description summary, description, work analysis); each decision's field writes into the todo as you type (never the status); **Reset todo / Answer done** sets `not-started` (`group` for a group todo), **Skip** leaves the todo as it is (back when a queue stops at it) — both take it off the list at once —, **Delete todo** (asks first) moves it to the `-deleted` file. **Suggested todos** tab: the todos agents suggested for a quest (`tomAi_suggestTodo`, kept in `todos-suggested.<quest>.todo.yaml`, no todos until added) and the answers' suggested todos not added yet — title, quest, origin (a link), id, why, the description folded; **Add todo** (the id box with a fresh-date-code button, then as it is / into an id group / a group todo / a new group todo / a new prefix; also the Answers tab's Add todo), **Dismiss** (a reason; to the `-deleted` sibling), **Archive** (to the TODO Archive), **Open origin**; its count is the open suggestions. **Needs attention** tab: what you must act on, from every script and agent of this machine (`~/.tom/attention/`, `tomAi_needsAttention`; [needs_attention_store.md](needs_attention_store.md)) — title, source, since when, text; its action buttons (answer, run in a terminal, copy, queue a todo, send a prompt — asking the run and session —, send to the quest master, add a todo, file it into a group) **Archive** (to the NA Archive) and **Dismiss**; a waiting script is told the button clicked. Entries about another window have `from <quest> ↗` / `concerns <quest> ↗` links (one click brings that window to the front, or opens the quest's workspace when none is open); **NA Archive** / **TODO Archive** tabs: what you archived, no reminder first, then the next reminder first, each entry with every option of its own tab; Archive asks when it comes back (1 h … 12 h, tomorrow 06:00 or 12:00, 2–7 days, 2–4 weeks, or none); **Restore**, **Change reminder**, **Dismiss** below them; an action that ends the entry takes it out of the archive; at the reminder it is back on its tab (new again) with a USER NOTIFICATIONS row. **Every entry's actions** (every tab): the agent's (the tools' `actions`; a todo's decisions carry their own, under each decision, an *answer* one writing the decision) and the editor's own — **Send to quest master…** (every entry of a quest; first your instruction in a text area — Send / Ctrl+Enter, Cancel / Escape; empty sends the entry alone), **Queue todo…** (a todo waiting for decisions), **File into group…** (a suggested todo); a prompt asks quest → run → session → place (end, top, next), Enter sends to the default. Each tab counts its new entries; opens when an answer arrives, from its row and from the Q&A link in USER NOTIFICATIONS

**@TOM INFO** (what is directed at you, and the events; `tomAi.tomInfoSidebar.focus`):

- USER NOTIFICATIONS (`tomAi.userNotifications`): everything directed at you, from every window on this machine, the open ones on top under a header that does not scroll — asks (questions, pickers, MD Browser asks, plans, tool approvals) shown open with how long until answered, then answered with the answer; tomAi_notifyUser messages; suggested subprocesses; process decisions waiting; todos for you (decision-needed, your action); the queue holding (decision-needed, error, needs attention, a run paused); one row each, newest first; click for the details (an open ask of this window opens too, unless the row answers it); an open question or picker of any window is answered in its details (choices, text, Send, Give me more details, its prompts); a todo's decisions too, all of them as in the Q&A editor's Decisions tab (option letters, a field each holding its answer so far), with that tab's buttons: **Reset todo / Answer done** writes the fields and takes the todo out of decision-needed, **Save** writes them only, **Skip** leaves the todo as it is and dismisses the row, **Delete todo** (asks first); Answer on another window's MD Browser ask brings that window and its MD Browser panel to the front; the icon of another window's row brings that window to the front (the text opens the details; dimmed when the window is gone); Dismiss / Dismiss answered hide rows here only; badge: the open asks; a row not seen before is marked **new** until a notifications page showing it has been in front (this view visible, or the remote page on the phone; the marker `user-seen.json` is the machine's); the **release events**, each naming its release with *Release explorer* (its RELEASE EXPLORER): *Dependency gate* (a dependency change not agreed waits for your decision, open until an ask of the release run is answered), *Provider changed* (a provider changed a todo filed for a dependency: its status, a flow status, a member added), *Flow changed* (a flow status changed on a todo a release follows), *Take-in owed* (another line's release was tagged: take it in, or a replay is owed), *Request* (a request waits in INCOMING REQUESTS, naming the requesting release), *Release done* (a release run reached its end); an ask or a decision of a release run (`rel-*`) names its release and links it too
- NOTIFICATIONS (`tomAi.notifications`): queue and todo events of every window on this machine — item queued / deleted, todo created / edited / status changed, the user-directed kinds above (asks, answers, messages, suggestions, decisions, todos for you, queue holds) and *You wrote* (a message you wrote to a waiting turn from its queue item), each with a toggle; one line each (time, icon, text), merged per kind, source and quest within 60 s; the icon of another window's line brings that window to the front; hover or click the text for who (agent: transport, profile, session, queue item, todo; you; the extension), the fields old → new and the members; toggles per kind, a window filter, Clear (this window only); filters kept per window; one shared log (global storage, last 1000 events)

**@TOM TODO** (the todo panel on its own; `tomAi.tomTodoSidebar.focus`, `@T: Focus @TOM TODO`):

- TODO (`tomAi.tomTodo`): the todo panel across quests, a panel instance of its own (scope, toggles, sort and filters kept apart); starts on the open windows' quests with the quest prefix on, on all quests without an active quest
- QUEST TODOS (`tomAi.questTodosTodo`): the window quest's todos, as @TOM's QUEST TODOS, with its own filter, sort, scope and scroll
- PRODUCT TODOS (`tomAi.productTodos`): the todos of the window's selected product, following the selection; *No product selected* with *Select product…* otherwise (`tomAi.showProductTodos {product}`: select and show)

**The issue views** (INCOMING ISSUES and ACCEPTED ISSUES in @TOM PRODUCT, ISSUE VERIFICATION in @TOM RELEASE):

- INCOMING ISSUES (`tomAi.incomingIssues`, in @TOM PRODUCT): the open GitHub reports of the window quest's incoming repositories not yet accepted or rejected, with the panel's status and `awaiting-confirmation`; a repository that cannot be read is greyed; ↻ reads again. Per report:
  - **Accept** (asks the candidate's category F / D / B and, for F, the root cause F1–F5): `issuekit :accept` creates the issue item in the owning product's issue file and marks the report (`tom-issue:<id>`, its body line, *Accepted as …*); the candidate is filed in that product's candidates group and recorded on the item (`issuekit :link`); a repository holding several products asks which owns it; a candidate already filed for the same issue or report is linked, no second one
  - **Reject** (asks the reason): commented, the report closed
  - **Forward to quest…** (asks the quest): `issuekit :forward` labels the report `tom-quest:<quest>` and comments it; it leaves this list and shows in that quest's INCOMING ISSUES (*forwarded here*, found by a GitHub search over the known repositories' owners also when that quest does not take the repository in), where Accept takes it in
  - **Analyse and decide**: the quest's issue-evaluation process (category `issue-acceptance`, input `issue`) queued into its `planning` run on an evaluation todo (`isseval_…`); several processes: asked each time; none: disabled; the run parameter `issue-input` = `report`
  - **Start emergency release**: accepts the report, then starts an emergency release of the owning product with the candidate in its change set (yours alone; disabled until a release start is registered)
- ACCEPTED ISSUES (`tomAi.acceptedIssues`, in @TOM PRODUCT): the quest's issue items (`issues*.<quest>.todo.yaml`) with product, status (new → analyzed → assigned → testing → verifying → resolved → closed), severity, candidate or change items and the report; **Archived** adds the archive; a click on the id opens the item. Per issue:
  - **Analyse**: the same issue-evaluation process on the issue item itself (no evaluation todo), `issue-input` = `item`; several processes: asked each time; none: disabled; not on an archived or ended issue
  - **Status…**: the issue flow's moves you may make, each its issuekit command (`:analyze`, `:testing`, `:verify`, `:resolve` asking the fix, `:close`, `:reopen`, `:block`, `:duplicate` asking the issue, `:wontfix`, `:status`); reopening an issue a change item took files a regression candidate referencing it
  - **Start emergency release**, **Open in release planning** (the candidate in RELEASE PLANNING)
  - **Confirmed** / **Not fixed** (asks the reporter's words) on an issue whose reporter is asked to confirm the fix: Confirmed closes the issue and its report; Not fixed reopens it and files a new candidate referencing the change item (root cause F2)
  - **+ New issue** (toolbar; asks title, text, category): `issuekit :new`, its candidate filed the same way
- ISSUE VERIFICATION (`tomAi.issueVerification`, in @TOM RELEASE): each issue's tests (`<issue id>[-<module part>]`) with their states as issuekit reports them; **Verify** runs `issuekit :verify` and shows its result line; when issuekit cannot link the tests (a language it does not scan) it says so and you confirm from your own check
- INCOMING ISSUES and ACCEPTED ISSUES show the window's selected product's issues (an item's `product`; a report whose repository holds a project of the product), the note naming how many others the quest has; **Whole quest** shows every issue of the quest, those without a product included; a quest without products, or no product selected, shows the whole quest and says so
- The three issue views: a filter per facet (several values each), the search, a narrow layout in a narrow side bar; a button's answer shows as the last note line
- **The closing steps** (`tomAi_issueClosingSteps`, in the release run): per change item from an issue that the delivery record says is delivered — `issuekit :verify`, your confirmation of the fix, an internal issue resolved and closed; a report from outside resolved, the fix commented, `awaiting-confirmation` and the reporter's confirmation todo (`isscnf_…`, due in 14 days); when the due date rings without an answer the report is closed as fixed (reopenable)

**Status Page › Issue flow**: every quest's incoming repositories, the ones two quests claim (refused), **Find unowned repositories** (open reports, no quest takes them in), the global test repository with **Edit test repository…** (`buildkit_master.yaml`).

**@TOM MANAGEMENT** (`tomAi.tomManagementSidebar.focus`):

- QUEST MANAGEMENT (`tomAi.questManagement`) — below
- PRODUCT MANAGEMENT (`tomAi.productManagement`) — below

**@TOM QUEST**: DEFAULT RESOURCES (`tomAi.defaultResources`, `tomAi.showDefaultResources`, @T: Default Resources) — the window quest's default resources in the resource notation, each with its folder here (or *not cloned here*) and the projects below it; Add package… (the project picker), Add resource…, Open folder, Remove.

**@TOM PRODUCT** — the window's selected product (`@T: Select Product`); a quest without products shows *no products* in each view:

- PRODUCT (`tomAi.product`): the product picker (the quest's products; picking selects it for the window); name, description, `<product>@<quest>`, folder (a click reveals it in the Explorer; *not on this machine* when its repository is not cloned), projects; the releases in work (light, position), planned and the last released — a click selects the release and focuses @TOM RELEASE; **Start release…** (`tomAi.startRelease`: the kind, version and base asked, then `tomAi_startRelease`) and **Release lines** (`tomAi.showReleaseLines`), **Release planning**, **Manage…** (PRODUCT MANAGEMENT, the product selected)
- PRODUCT TODOS (`tomAi.productTodosProduct`): the same view as in @TOM TODO, its own filter and scroll
- CANDIDATES (`tomAi.productCandidates`): the product's candidates group by candidate status (*proposed*, *accepted*, …) and category, each stage group and the deferred group folded; a row with title, category, source (*own*, *request*, *issue*, *feature*), *blocked*, *planned into* the release whose change set holds it, **Show in release planning**, **Show in todo panel**; **Add to candidates** (an own todo of the quest that is neither a candidate nor a change item), **Open release planning**; *No candidates yet* without a candidates group
- INCOMING REQUESTS (`tomAi.incomingRequests`) — below
- INCOMING ISSUES, ACCEPTED ISSUES — above

**@TOM RELEASE**: RELEASES (`tomAi.releases`) — every quest of the workspace with a product or a release todo: quest → product → *in work* (each release `1.1.0 · minor · short path · Phase 3 › review`, its light as the icon: needs you, error, running, waiting, idle; badges *owes n replays*, *at risk*), *planned*, *released* (three, *show all* for the rest). Marked: *window closed*, *not on this machine* with the repository, *not migrated* (with **Migrate**: `tomAi_migrateSpecRoot`, asks first), *product unknown*, "no products". A click selects the release (and its product) or the product for the window; the selection is revealed there, also when made elsewhere. Right-click a release: *Open PRM*, *Open release process*, *Open release folder*, *Check dependencies* (`tomAi_checkDependencies`); a product: *Start release…* (`tomAi.startRelease`: asks the kind, the version — proposed from the last released one — and the base, then `tomAi_startRelease`), *Release planning*, *Release lines*. Title bar: *Refresh*.

Below RELEASES, the selected release (no selection: the releases in work of the selected product to pick one; *no products*; *not on this machine* or an unreadable PRM: the mark and the reason):

- RELEASE (`tomAi.release`): product, version, kind, line, base, the light; the path as a step bar with the position; gates passed and pending; *Open explorer*, *Open PRM*, *Open folder*, *Open release todos*, *Open release process*
- CHANGE SET (`tomAi.releaseChangeSet`): id, title, category, status and the trace strip S C T I V (specified, CodeSpecs, test, implemented, verified; the last `:spec-trace` with its time); a click opens the RELEASE EXPLORER at the item
- DEPENDENCIES (`tomAi.releaseDependencies`): per provider `<product>@<quest>` and kind, its dependency changes (status / state, needed by contract and implementation, provider release, *at risk*) and the last double check's findings with *Check dependencies* (`tomAi_checkDependencies`); a click on a provider opens the explorer at it
- RELEASE TODOS (`tomAi.releaseTodosView`): the release phase todos with their groups, status and light, todos counted; a node or *Edit…* opens the RELEASE TODOS page at it
- ISSUE VERIFICATION (`tomAi.issueVerification`): the issue view, moved here from @TOM TODO

**RELEASE EXPLORER** (`tomAi.showReleaseExplorer`, @T: Release Explorer; a release `<product>@<version>`, else a picker): a page per release, opened by a click on a release in RELEASES (or its *Open release explorer*) and by a column's version in RELEASE PLANNING; read-only but for its buttons, refreshed when its files change. Sections: **header** (product, version, kind, line, base, the light, at-risk reasons, the one-line state *Phase 2 of 3 running · 5 of 9 groups done*, each release phase todo's way, the review setting with its source, the next heartbeat, the path as a step bar — passed, current, pending, gates marked and linked to their reports; *Open run*, *Open PRM*, *Open folder*, *Release notes* and *Release view* (`tomAi_releaseNotes` / `tomAi_releaseView`, opened in the MD Browser), *Refresh*), **needs attention** (what waits for you: a failed item with *Retry*, *Cancel group*, *Abort release todo*; an item waiting for leases with *Proceed anyway*; a review failed three times; a merge stopped at conflicts; a stale lease with *RESOURCE LEASES*; an inconsistent phase hold; a hand change with *Open release todos*; an open ask with *Answer*), **change set** (id, title, category, source, status, the trace strip specified · CodeSpecs · test · implemented · verified from the last trace, the level marks `ci*`; a click on a row traces the item with `tomAi_specTrace`), **dependencies** per provider (form, status, state, needed by contract and by implementation, the provider's release and availability, *at risk* in red, the last double-check findings; *Sync* = `tomAi_syncDependencies`, *Check* = `tomAi_checkDependencies` (the double check)), **synchronization points** (partner, state, each shared section's verdict; *Check* = `tomAi_checkSyncPoints`), **release todos** (quests × phases, a member of another quest marked, a phase hold with *Proceed anyway*; each member a card with its progress, revisioning mode, review state and repositories, opening to its todos with their resources and claim; each quest's row says where it stands — *item 3 of 7* or the process item's position, *in its own window* for another quest — and each column what ends the phase: its Notify `done-<phase todo>` sent or not, its hold waiting or released; the release todo's actions — before it is queued **Edit** and **Queue** on each release phase todo (`tomAi_queueReleaseTodo`, whose checks refuse an inconsistent plan), once it runs the board read-only with **Replan** (the RELEASE TODOS editor), **Pause**, **Resume**, **Abort release todo** (confirmed; `tomAi_releaseTodoAction`); **Open release run** (the release's lane in the Prompt Queue editor); a row per partner quest with the members placed there and their status, *placed* while the partner's quest master has not taken them), **dependencies between the groups** (a Mermaid graph, one box per phase, an arrow across quests dashed and labelled, one into the same or a later phase red, and the edges as a list), **resources** (each resource the release's groups name, by whom and where it comes from — todo, group, release, quest defaults —, its lease now, overlaps inside one phase marked), **defects** (root cause, clarifications, red and green evidence, escape note; *Run red-green* = `tomAi_defectRedGreen`), **take-ins and replays owed** (*Take in* up to the end of Phase 3, *Replay*), **change reports** (opened in the MD Browser), the **line** (a strip of the release's line with its neighbours and the take-ins and replays it gives or receives; *Release lines* opens the product's RELEASE LINES page), **activity** (the release's history newest first — branch log, lease events, reviews, Notifies, todo and queue events, agent exchanges — filtered by kind, quest and group). A release whose PRM cannot be read shows the header with the error light and the findings only; one not on this machine names the missing repository and shows what the todo files hold. A button is your own action: the tool writes without asking; for another quest's release it offers that quest's window first. Opened also from a release todo's row in the todo panels, a release branch in BRANCHES (*Release explorer*), a release group in AGENT COLLABORATION and a USER NOTIFICATIONS row about a release (*Release explorer*).

**WORKSPACE RELEASE MAP** (`tomAi.showReleaseMap`, @T: Release Map; also the RELEASES view's title bar): one page per window, read-only, the cross-quest picture of the workspace's releases in work with no owner in the middle. **Nodes**: every release in work, by quest and product (**Planned releases** adds the planned ones); a release an edge names that is not in work dashed, a provider quest with no release planned yet and a partner quest as quest nodes. **Edges**: a dependency change, from the owning release to the provider's release (or its quest); a synchronization point; the todos a release todo placed in another quest's lane; an owed take-in or replay from the other line. **Colour** by state: agreed (green), open (blue), at risk (orange), refused (red); a cycle's nodes outlined and its edges thick, the edge broken to lay it out dotted, and above the map each cycle and each **deadline conflict** (a provider release planned after the needed-by date). **Layout**: left to right in dependency order (what a release needs stands left of it). **Clicks**: a release opens its RELEASE EXPLORER; an edge (in the drawing or the table below it) its entry — the dependency change, synchronization point or owed replay in the PRM's rendition, a partner edge's reference todo in the todo panel. **Filters**: the quest (only its releases' edges) and the product (the others dimmed). Refreshed when the release files change; the same data as `tomAi_getReleaseMap`.

**RELEASE LINES** (`tomAi.showReleaseLines`, @T: Release Lines; a product `<product>@<quest>`, else a picker; also the product's context menu in RELEASES and *Release lines* in PRODUCT): a page per product, read-only. **Lanes**: the production line first, then the next major's line, then every other line a PRM names. **Releases**: a released one a filled dot at its release date, one in work a bar from its start to today (coloured by its light), a planned one a hollow dot at its planned date. **Arrows**: every take-in and replay the PRMs record, and every replay owed, from the giving release to the receiving one. **Stage plan**: the Blueprint's stages (from the newest release folder's Blueprint) under the release that delivered them (filled) or plans them (dashed); the stages planned in no release and the deferred features at the end. Which stages are delivered comes from the last `:spec-consolidate` result the product keeps, else from the delivery records; the page names the result's time. *Consolidate* runs `tomAi_consolidate` for the product and draws the page again. A click on a release opens its RELEASE EXPLORER.

**RELEASE TODOS** (`tomAi.showReleaseTodos`, @T: Release Todos; a release, or `{questId, todoId}` of a release todo; else a picker): a page per release, opened from RELEASES (*Open release todos*), the RELEASE EXPLORER's release todos section, and a release todo's row in the todo panel; it selects the release. On top the release, kind, line, light and position (*Open release process*); the tree release todo → release phase todos (by `phases`, with their release phase) → groups → todos, each with status, work type (inherited in italics), process badge, another quest marked read-only, *deleted* / *archived*, a phase hold; fold, *hide completed and cancelled*. Edits through the tools: *Add a release phase todo* (missing phases), **+** member (existing, another quest's group by reference, new todo or group), drag to move or reorder, **−** remove, *Remove selected* (confirm), **✕** remove a release phase todo (confirm), **⚙** work type, **✎** todo editor, **☰** todo panel. A refused edit shows its reason on the node.

**@TOM COLLAB**: AGENT COLLABORATION (`tomAi.agentCollaboration`) — the agent groups in a nested picker (each quest's `default` group; a release group `<product>@<version>` with its partner child groups `<product>@<version>/<quest>`), and for the group picked: its supervisor (the release's `release_master`, or the quest master) with **Revoke** and **Set parent…**, the collaborators' cards (state, position, *asking* / *waiting*), the open exchanges with **Answer** (*urgent* and *queued* marked), under a release group its release phase todos' Notifies and phase holds and the `release_master`'s timing with links to RELEASES and the RELEASE EXPLORER, and the group's log.

**RESOURCE LEASES** (`tomAi.resourceLeases`, @TOM COLLAB): *Releases* (each release lease `named://release/<product>@<line>` with its release run), then repository → lease with *stale*, *own* and *held by a failed item* marks, a process item's todo, group and release todo, the mode with its level; **Clean up** (stale), **Free** (live, with a warning), **Release** (own), **Reset…** (an unreadable table); the items waiting for leases with **Proceed anyway**; the resource log, filtered by repository and quest. Read on opening, on Refresh and every 5 minutes.

**BRANCHES** (`tomAi.branches`, @TOM COLLAB): release branches first (release → repository → `release/<version>`), then other branches; worktree, state, ahead / behind, dirty, last commit, review, lease, *behind* after a merge, why a merge was refused; **Open**, **Reveal**, **Diff**, **Remove…** (merged). **BRANCH LOG** (`tomAi.branchLog`): newest first, filters by release, repository and kind; *review off* with its level on a merge without review.

**The selected product and release** on the status bar (`tomAi.releaseSelection`, right of the focus-process item): `$(package) tom_uam · 1.1.0` (the product alone without a release), the tooltip with `<product>@<quest>`, kind, position and light; a click opens RELEASES; *no product selected* when the window's quest has products, hidden when it has none.

**The releases that need you** on the status bar (`tomAi.releasesNeedYou`, every window): `$(rocket) 2` when two releases of the workspace's quests have the light *needs you*, hidden at zero; the tooltip lists them with the first reason of each; a click opens RELEASES; it follows the release files. The setting `tomAi.releases.statusBar` (default on) switches it off.

**The quest/product picker** (the todo panels' scope controls, when the quest shown has products): *The quest* (every todo; a product's todos carry its id as a badge), *Quest only* (no `product`), or one product; with several quests a **Products** button (quest, then choice). The move button adds **Move to product…** and **Move to quest (no product)** (`tomAi_moveToProduct`).

**The window's product and release:** `@T: Select Product` (`tomAi.selectProduct`: `<product>@<quest>`, or a pick of every quest's products and *No product*) and `@T: Select Release` (`tomAi.selectRelease`: `<product>@<version>`, or a pick of the product's releases and *No release*; it selects the product too). Kept per window across reloads; the default is the window quest's product when it has exactly one.

## Quest TODO Panel — top bar

- Quest scope button (one quest / the open windows' quests / all quests with checkboxes; kept per view), file toggles (live, archived, deleted — archived and deleted read-only with ↩️ Restore), order with several quests (groups of all quests / by quest then groups / by quest then list), quest prefix toggle (on by default with several quests)
- Right end: **Done notification** toggle (bell, pressed = on, kept per quest; off by default, disabled while no Todo — Done Notification template is set; on: a todo the panel queued that has no notify prompt of its own reports back with that template, next in the run and session it was queued into), **template button** (the selection, at most 20 characters; click = picker of the templates on offer, *Run default* first and preselected), the **queue-place switch** (end → top → next → end; its icon the place: numbered list = the end of the queue, arrow up = the top, behind the item running, arrow up to a point = next; pressed for top and next; for every queue button of the panel) and the **Fresh** toggle (sparkle; on: queued and sent todos run in a one-prompt session based on the session picked) — the same pair leads a todo's Run row —, Save to Queue in the default run (`default@default`, no questions), Save to Queue (asks quest, run, session), Send

## Quest TODO Panel — where a todo goes

- Every queue button asks: quest (an open window's; default the window's, or the todo's own) → run (with its state: busy / paused / idle) → a free session, the queue default or a new session; the place (end, top or next) is the queue-place switch's
- Queued into a paused run (every queue button, the queue editor's Add, a prompt button of the Q&A editor, Needs attention or an ask; on the phone in its picker): *Run `<run>` is paused. Start it?* — Start the run / Send just this one / Leave it paused; silenced: Lift silence (who and since when named); held by a process: the hold named, no start offered
- After the first use: **Last: `<quest>` / `<run>` / `<session>` / <next|end>** first (one Enter); the later picks preselect the last choices; kept per panel; Escape cancels
- Another quest: through its window's inbox, with run, session and position; TODO items and walks only into their own quest
- Send / Guide me's send: pick a free session of this window's runs (its own **Last: …**)

## Quest TODO Panel — prefix groups

- Group key = todo id up to its number (`qr3-2026…` → `qr`); a leading number belongs to the key (`001_cleanup2` → `001_cleanup`, todo 2); no number after the key, or digits only → the **Unprefixed** group, always rendered last
- Prefixes are verbatim: case-sensitive, separators kept (`qr` and `qr-` are different groups)
- Separator line per group: chevron + prefix + count in brackets; click to expand/collapse
- Groups sorted alphabetically by prefix (Unprefixed last), whatever the sort; the filter still decides which todos show
- Sort picker: todos in a group by the chosen fields (`id` = number order, `qr2` before `qr10`), none chosen = by id; ties by id
- Sort picker **Group by prefix** checkbox (default on, saved with the panel state): off = one plain list in the chosen order
- Sort picker **Sort groups by stem** checkbox (default off, only while grouped, saved with the panel state): the prefix groups by the stem after the prefix's first underscore (`01b_flutterm` → `flutterm`), groups without a stem after them, `Unprefixed` last
- Detail form **Profile** (the profile the todo is done with: walks, TODO / GROUP items, Send, Guide me and Queue use it before the item's and the run's; a missing one is refused naming the todo) and **Chat variables** (name = value, set in its run while it runs, put back after unless unticked; `todo` = `<quest>/<id>` meanwhile); the row's chip names the profile (red: not in this window); the bar's robot button sets it for the stack
- Detail form, the release model (tom_todo_model 7; the same in @WS › Quest TODO, @TOM › QUEST TODOS, @TOM TODO › TODO and the todo editor): **Work analysis** (how it is done, between Description and Notes); **Release** section — **Product** (a product of the quest's `quest.yaml`; empty: the quest's own), **Work type** (a process or `none`), **Review** (`review` / `no_review` / `default`), **Revisioning mode** (empty / `main` / `releasebranch-strict` / `releasebranch-free`), **Guidelines text**, **Resources** (one per line, the resource notation; a short form or a glob is refused), **Phases** on a group (a line per phase, members comma-separated), and read-only Group kind, Release, Release phase, Change item; **Processes** (each with its position `phase › step` or its status, its run and its history; read-only); **Body** by its type (a TomSpecs fragment through its readable rendition); After done **Finished prompt**
- Rows: **failed** ❗ with its red chip (counted with decision-needed in a group's ❓); a **reference entry** shows its record's title and status with a link chip naming the record's quest (deleted / archived / stale / missing marked), its detail is the record read-only with only **Remove reference entry**; a **release todo** is one row at the top of its quest's list, whatever the scope (light, title, release, process position, *n/m phases*; second line: its id and the effective revisioning mode with its source) opening the RELEASE TODOS editor (`tomAi.showReleaseTodos`), with the links **Open in RELEASE EXPLORER** and **Open in RELEASE PLANNING** — its release phase todos are not listed, and *Group todo members hidden* hides the groups and todos inside it too; candidates and change sets are hidden (RELEASE PLANNING has them; the *Candidates and change sets* toggle shows them); queuing by hand a group of a running release phase todo asks **Queue anyway** / **Cancel**; a save outside the panel's todo set (its scope's quests) is refused; a group with phases shows **Phase n** sub-headers among its members
- **Do next** (step icon) on an open todo in a prefix group: it is renamed (`<prefix>N<letter>…`, confirmed) so the group's walk takes it right after the todo in progress (first when none is)
- **A group todo's members** (its section in the list, its detail's Members, the phone's detail; the same in the Prompt Queue's member list of a GROUP item or group process item): **Sort by priority** (blocking first, then priority, never before a member it waits for; confirmed with the new order), **Remove completed** (confirmed), and on each open member ⤒ **Move to top** (right after the member running now, else the last in progress, else the last completed) and ⤒⛓️ **after the blocking members**; release, release phase and candidates groups have none
- List opens fully collapsed on every script load (window reload / VS Code restart); expansion is never persisted
- Collapse all / Expand all: toolbar buttons `qt-btn-collapse-all` / `qt-btn-expand-all`
- 👁 `qt-btn-group-members`: **Group todo members** hidden / shown — hidden, a member of a group todo, and the group todo itself, shows only in its group's section, not again in its prefix group or among the other todos (kept with the panel's state)
- 👤 `qt-btn-only-mine`: only the user's own todos (`user_action: true`), every group open; again: all todos. Filter section **User action** (yes / no). User-action titles are purple (the left border is the status: blue in progress, yellow blocked)
- 📦 beside the status icon: a blocked todo waiting for a published version (`blocked_until`); hover for each condition with the version on pub.dev now and the time of the check. The detail's Blocked Until shows the same (*— now 1.122.0 ✓ (checked 12:40)*) with **Check now**; the Prompt Queue's held item and the phone have it too, and so does the command `@T: Check version blocks now` (`tomAi.checkVersionBlocks`). The conditions are checked every 15 minutes (`todoBlocking.versionCheckMinutes`): a met one leaves the list, a todo met throughout is released
- ⛓️ beside the status icon: the todo blocks open todos (its `blocking`, the reverse of their `blocked_by`, kept in step by every save; hover for the list). The detail form shows it as a read-only **Blocking** row. Filter section **Blocking** (yes / no)
- Filter **Date Ranges**: Created, Updated, Completed (`completed_date`; a todo without one is hidden while a Completed bound is set)
- Shift-click stack ranges only span **visible** rows — a collapsed group is never traversed

## Quest TODO Panel — archive/delete buttons

- Archive completed todo / Archive all completed → move to the `-archived` sibling file (completed todos only)
- Delete todo (to file) / Delete all cancelled → move to the `-deleted` sibling file (non-completed todos only; recoverable)
- Sibling naming: first dot-segment suffixed, e.g. `todos.q.todo.yaml` → `todos-archived.q.todo.yaml`; sibling files are terminal (no buttons)
- Session todos: per session, `history/<host>/sessions/<session>/session-todos.todo.yaml` (unversioned, deleted with the session); the view's session switch shows each session's open count
- Repeated todos (🔁): done → `waiting-for-repeat` (⏳) until `next_repeat`, `due` moved to that day and the reminders with it; ⏭️ Repeat now; the Timed Requests list's Repeated todos entry releases due ones
- Reminders (🔔): `due` once, `remind` schedule, one-shot `reminders`; the reminder message's **Snooze…** (Telegram: the `/snooze` line) → 5 min, 1 h, tomorrow at the reminder time, or a chosen time; a message is snoozed once

## Quest TODO Panel — todo stack

- Circle under each row's status icon: click = stack todo (index shown in circle), shift-click = stack range from last pick, click again = un-stack + renumber
- Clear todo stack: toolbar button `qt-btn-clear-stack` (clear-all icon)
- Save to Queue with stack: one queue prompt per stacked todo, in stack order, selected template applied per todo
- Send with stack: ONE combined prompt — yaml fragments concatenated into a single todo list + numbered `#TODO_<n>=` responseValue lines, embedded in the selected template (raw fragments when template = None)

## Core AI Commands

- `tomAi.sendToLlm`, `tomAi.sendToLlm.standard`, `tomAi.sendToLlm.template` (to the @CHAT ANTHROPIC/LLM panel's current profile and session)
- `tomAi.openInMdBrowser`, `tomAi.openInMdBrowserLive` (follow-tail mode for the live trail)

## Bridge and Runtime Commands

- `tomAi.bridge.restart`
- `tomAi.bridge.switchProfile`
- `tomAi.cliServer.start`
- `tomAi.cliServer.stop`
- `tomAi.mcpServer.start`
- `tomAi.mcpServer.stop`
- `tomAi.mcpServer.restart`
- `tomAi.remoteServer.start`, `tomAi.remoteServer.stop` (both write `remoteControl.enabled`), `tomAi.remoteServer.restart` — the remote control's server, run in the master quest's window
- `tomAi.remoteControl.showSettings` — the Status Page at the remote control's card (state, URLs with QR codes, devices, the certificate authority, the settings)
- Push to the phone: in the remote app installed on the phone's home screen, **Turn on notifications** in the header bar (on an iPhone only inside the installed app); the master window then pushes what waits for you (questions, MD Browser asks, decisions, decision-needed todos, Needs attention, failures, checkpoints — the kinds are switches in the card's settings, a contact address is required), not while a remote page is in front on that device; a tap opens the entry; the card lists each device's subscriptions with **Switch on/off** and **Send test push** (a device name's second subscription starts off), and **Renew push key** (every device turns notifications on again); revoking a device deletes its subscriptions
- MD Browser on the phone: a Markdown file of the workspace (or `_ai`) opens by link on a remote page (`/w/all/markdownBrowser?file=<path>&anchor=<id>`), one column on a narrow screen (Back, the title and a menu); questions are answered, proposed answers accepted, comments written, blocks edited and review marks decided there with the same line checks as at the desk; Open in Editor, the external viewer, the preview editor, Browse and the readable export / import stay at the desk; other files are refused
- MD Browser asks and reviews on the phone: a window's **Asks** tab lists its open MD Browser asks and its runs waiting at a review; an ask opens with its buttons in a compact bar on top (pressed in the asking window, the outcome shown), a review without an ask with **Finish review round**; a decision that follows a click from the phone opens no dialog at the desk — its choices replace the bar on the phone (the PROCESS view shows it open until then); Grill me and Explain in detail run in the master window
- Queue on the phone: a window's **Queue** tab is its Prompt Queue run in that window (through its relay): the run bar in each run's context row (**Pause** / **Resume**, **Proceed** with the PROCESS view's checks — your own step confirmed with the desk's text —, **Resend** of a failed item; the same bar at the desk), Retry now, Set back to pending, Continue a checkpoint, Interrupt (hard after a confirmation), Skip a blocked todo / Run it anyway, Proceed anyway, Message the running item; adding, editing and removing items stay at the desk. A window without a working relay shows its run list from its state file, with Pause, Resume, Proceed and Resend
- Todos on the phone: a window's **Todos** tab (`/w/all/questTodoPanel?quest=<quest>&todo=<id>`) is the Quest Todos View with the detail read only: **Complete**, **Cancel** and **Not started**, always all three with the todo's own status greyed out (refused with "`<id>` is `<status>` now — nothing changed" when the todo changed meanwhile; a todo a run works on asks first, naming the run, whose turn goes on), the decision answer fields with **Answer done** and **Skip**, and **Queue** with every pick on the phone, the place (End, Top, Next; the last choice preselected) as its last step (a quest without an open window shows "open a window of `<quest>` to queue"); a Markdown reference opens on the phone's MD Browser page, a todo of another quest on its own Todos page; the toggles, the scope and the sort are the phone's own, never the desk's; one column on a narrow screen; **Add into a running or queued group…** creates a todo into a group the queue walks (or a group todo) with every question on the phone; any other creating, editing, moving, archiving, deleting, Send to chat and Guide me stay at the desk
- Devices and Stop on the phone: the header bar's menu (⋮) of every remote page has **Devices** (`/w/all/remoteDevices`: the paired devices with last seen and last address, the device you use marked **this device**, **Revoke** after a confirmation — its open pages close at once) and **Stop the remote control** (after a confirmation it writes `remoteControl.enabled: false` and stops the server for every device; it stays off through reloads until **Start** at the desk); nothing on the phone starts it or pairs a device
- `tomAi.startProcessMonitor`

## Utility Commands

- `tomAi.statusPage` — the Status Page: status sections and operations; a former configuration section as argument opens the Configuration editor at it
- `tomAi.configurationEditor [section]` — Tom AI Configuration: every configuration key per layer (defaults, user-global, root, workspace, quest, quest-host, VS Code settings) in the Status Page's sections, labelled with its title and key path, the winner and an overridden mark; a **?** on every section and key explains it in place (what it configures, how it relates to other keys); take over / set / remove into the layer picked; editor-owned keys open their editor at that layer, the Status Page's sub-editors and the Anthropic configurations editor as overlays (Save into the layer, Remove from the layer); text fields open as text areas (prompts by default); keys outside the schema under *Unknown keys*; per section the Status Page's former buttons (the compaction dry run, Test API key, Telegram Start / Stop / Test, a use's template Edit / Add / Delete) and choice lists (models, templates)
- `tomAi.createQuest` — Create New Quest: `_ai/quests/<id>/` with the quest's
  files and the todo that defines the quest with you (also the **Create new
  quest** button of the *No quest is open* banner the panels show while no
  quest is open)
- `tomAi.setupWorkspaceFolder` — Setup New Workspace Folder: unpack the
  workspace template the VSIX carries into a folder (also a button on the
  placeholder panels of a folder without `.tom/` and at the top of the Status
  Page)
- `tomAi.updateWorkspaceGuidelines` — Update Workspace Guidelines: the
  workspace's guidelines (root and workspace folder) and the root's skills
  from the template, after an analysis; keep your changes, overwrite all, or
  reset
- `tomAi.migrateAiFormats` — @T: Migrate _ai Formats: the page Upgrade the
  workspace (the `_ai` format migration: a dry run, the warning, Migrate now);
  opens by itself, and is the button **Upgrade the workspace…** of every
  panel, while the workspace's `_ai` files are older than the build (Tom AI
  does not start until then)
- `tomAi.showDartBinariesHelp` — the Missing Dart Binaries page (DartScript / CodeSpecs validation on this platform; also the status-bar item *Dart binaries missing* and the Status Page's **Dart binaries** section)
- `tomAi.showPendingQuestion` — @T: Show Pending Question: the Q&A editor's Questions tab on the newest open ask (questions, approvals, plans, pickers, MD Browser asks, of every window); also the status-bar item *Waiting for you*
- `tomAi.showUserInteraction` — what a queue item waits for (`{itemId}`, `{run}`, `{focusId}`): the Q&A editor on the ask, or its MD Browser; run by the item's waiting badge and **Open question** button
- `tomAi.showAgentSdkCliHelp` — the Missing Agent SDK page (the Anthropic provider's SDK or its Claude CLI not installed)
- `tomAi.providerSdks` — the Provider SDKs page: install, update or remove the model providers' SDKs (not in the VSIX; also the Status Page's **Provider SDKs** button; opens at start while none is installed)
- `tomAi.refreshProjectListing` — @T: Refresh Project Listing: the project listing (`tomAi_listProjects`, the project pickers and scopes) is listed again on its next use, in every window of the machine; it is otherwise shared for 5 minutes and listed again when a project file appears or goes
- `tomAi.showQuickReference`
- `tomAi.openConfig`
- `tomAi.openSettings`

## Workspace and Quest Setup

- **Setup New Workspace Folder** (`tomAi.setupWorkspaceFolder`): the
  workspace template into a folder, as a new root with a first workspace
  folder, a new root alone, a workspace folder in an existing root (then the
  offer to update the root's guidelines and skills), a standalone folder, or a clone of a
  workspace from its `repos.yaml` (the root repository or a list with the
  template, then the repo quests and the repositories to clone, the links);
  the Agent State from the template, a cloned repository or a linked clone;
  an existing file is asked about one by one (Overwrite, Skip, Overwrite All,
  Skip All, Cancel); then the configuration to adapt and what to open. An
  interrupted setup is offered at the next start: continue or start over.
- **Update Workspace Guidelines** (`tomAi.updateWorkspaceGuidelines`): the
  guidelines and the root's skills; the
  analysis (new, newer, changed by you, not in the template), then keep your
  changes (default), overwrite all, or overwrite all and delete unknown
  guidelines; the record `.tom/workspace_template_files.json`.
- **Create New Quest** (`tomAi.createQuest`): `_ai/quests/<id>/` with the
  quest's files and the `questsetup1` todo that defines the quest with you.
- **No quest is open** banner: in @CHAT, @WS and the @TOM quest views while
  the window's quest is `default`, with both buttons.
- **Upgrade the workspace** (`tomAi.migrateAiFormats`): while the `_ai` files
  are in an older format than the build (or a newer one), Tom AI does not
  start; the panels show the versions, the page migrates and asks for a
  reload.
- **Reload required**: after another window migrated the `_ai` files, every
  panel of this window shows only that it needs a reload (Reload window, Show
  running prompts); new chat sends are refused, running ones finish.
- **`_ai` merge drivers**: the extension carries the drivers for the `_ai`
  files (live trails, session histories, compacted histories, YAML, quest
  Markdown by section) — al_the_bear's bundle from
  `tom_binaries/merge_drivers/`; the migration merges with them, and git can
  use them once registered for the `_ai` repository (offered on an upgrade).
- **QUEST MANAGEMENT** (@TOM MANAGEMENT; `tomAi.showQuestManagement`, @T: Quest
  Management): every quest (a folder quest is its folder; a single-quest or
  multi-quest repo quest has its descriptor `_ai/quest_repos/<id>.quest.yaml`;
  a checkout without one is flagged and gets one from its chip) with each
  quest's state chip (here: reveal the folder; not here: clone it), its
  description in a Markdown overlay, round marks numbered in the order marked
  (shift: a range; All: top to bottom, again: none) and a header that stays
  put; New quest
  (any type; a new private GitHub repository through `gh`), Add quest (an
  existing single-quest repository or `quest/*` branches); Status / Pull /
  Push of the marked repo-based quests (user-started, never forced), Set up
  this machine, Remove… (from this workspace or this machine), Migrate… (folder
  quests into repositories with their history, git filter-repo or filter-branch); Check and fix
  also of untracked repo quests, missing or wrong checkouts and quest folders not in
  format version 11; Pick /
  Unpick / All quests for `_ai/workspaces/<workspace>.yaml` (the workspace's
  quests, which the quest choosers and `tomAi_listQuests` offer first); Check
  and fix of quest folders, registry, picks and the generated ignore block.
- **PRODUCT MANAGEMENT** (@TOM MANAGEMENT; `tomAi.showProductManagement`, @T: Product
  Management): a quest's products (quest picker; default the window's quest) with
  folder, repository (cloned or not), folder state, projects, releases, candidates
  and findings; New product… (folder proposed beside the first project, created with
  `releases/` and README.md), Edit, Projects…, Open folder, Move to quest…, Remove
  (only without releases and candidates; the entry kept in the folder as
  `product-deleted.yaml`), Restore product…; Todos, Release planning and Start
  release… once their commands exist. Every action selects the product for the window.
- **INCOMING REQUESTS** (@TOM PRODUCT, after CANDIDATES; `tomAi.incomingRequests`):
  the selected product (a pick of the quest's products without one; *no products*).
  Incoming tab (count badge): proposed requests oldest first — requesting quest and
  release, needed-by dates, category, an agent's recommendation, the body — with
  Accept, Refuse (reason to the notes), Open in release planning (accepts, opens the
  board with it selected), Show. Sent tab: this quest's requests elsewhere with
  provider, status and change item; Whole quest; Withdraw (the flow while not taken,
  else a message to the provider's release master).
- **RELEASE PLANNING** (`tomAi.showReleasePlanning`, @T: Release Planning; PRODUCT
  MANAGEMENT's Release planning): a kanban board per product (picker with several).
  Candidates column (stage groups, deferred, issues, requests, own; filters by
  category, source, blocked, due, age) and one column per planned or in-work
  release (version, kind, line, status, folder, categories taken; cards with CI id,
  category, PRM status, level mark or ciNoTodo / ciTodoNotInSet / ciStateMismatch /
  ciTwoTodos, dashed proposal cards). Drag to take, back to take out (from specified
  on: a drop you confirm with its reason), between releases to move; a refused move
  shows its reason on the card. New planned release, Abandon planned release,
  Confirm, Start release (a planned release: `tomAi_startRelease` with its planned kind and base) and Sync from specification (tomAi_syncSpecTodos),
  Show in todo panel, Refresh. Rereads on todo-file and PRM changes.
- **The release-wide tools** (agents; releases as `<product>@<version>`, products as
  `<product>` or `<product>@<quest>`, never a path; [llm_tools.md](llm_tools.md) § 4.23c):

| Tool | What it does |
| --- | --- |
| `tomAi_checkSyncPoints` | The shared sections against each partner; files the candidates, agrees passing points, decides a difference with you (Ours / Theirs / Merged text / Wait) |
| `tomAi_startRelease` | A release started: folder, release todo, lane, `tom_specs`, lease, change set — all or nothing; an agent's call outside the planning lane (or an agent's emergency or major) asks you |
| `tomAi_checkDependencies` | The dependency double check (`:spec-dep-check`), its result in `results/dep-check.json` |
| `tomAi_listReleases` / `tomAi_getReleaseState` / `tomAi_listIncomingRequests` | RELEASES, a release's state (its explorer as data), INCOMING REQUESTS and Sent, as data |
| `tomAi_consolidate` | A major's delivery consolidated into `consolidation/major-<n>.md` |
| `tomAi_majorBaseline` | A new major's history reset; the clarification worklist and its check |
| `tomAi_specTrace` | A change item to sections, codeSpecs, tests, code, verification; a section back to its items |
| `tomAi_releaseNotes` / `tomAi_releaseView` | A release's notes or view in a `ztmp/` folder, opened in the MD Browser |
| `tomAi_defectCheck` / `tomAi_defectRedGreen` | The derivation and suite checks; a category F item's red-green evidence |
| `tomAi_migrateSpecRoot` | A spec root moved into `releases/1.0.0/`, its process todo made the release todo, its lane renamed |
| `tomAi_sectionHistory` | One section's history through a release (its base with every change marked, then round by round), cached in `releases/<version>/.section-history/` |

  Each check keeps its last result in the release folder's `results/`; a writing call
  outside a process step asks you first.

  **The change-ids badge** in the MD Browser: a heading of a document in a release folder (`releases/<version>/documents/`)
  whose id comment lists change ids (`changes="CI-3,CI-7"`) shows them as a badge (`CI-3 CI-7`) beside its id;
  a click opens the section's history (`tomAi_sectionHistory`) in a new MD Browser panel, or says why there is none
  (no round report yet). Outside a release folder the ids stay a quiet label; an initial development writes none.

- **The quest overview** opens in the MD Browser the first time a quest's
  window opens on a machine (globalState `tomAi.questOverview.shown`).

## Custom Editors (file-bound)

| Editor | View Type | File Patterns | Priority |
| --- | --- | --- | --- |
| Quest TODO Editor | `tomAi.todoEditor` | `*.todo.yaml` | option |
| Trail Viewer | `tomAi.trailViewer` | `*.prompts.md`, `*.answers.md` | default |

## Standalone Webview Panels (command-opened)

| Panel | View Type | Opened Via |
| --- | --- | --- |
| Status Page | `tomStatusPage` | `tomAi.statusPage` |
| Tom AI Configuration | `tomAi.configurationEditor` | `tomAi.configurationEditor [section]` (opens at that section); the Status Page's header button and its Configuration links, `tomAi.statusPage <former configuration section>`, the ⚙ button under the chat panel's input |
| Markdown Browser | `tomAi.markdownBrowser` | `tomAi.openInMdBrowser` (static) or `tomAi.openInMdBrowserLive` (follow-tail); for a TomSpecs document its toolbar has **Export** (`.readable.md`, then PDF / HTML; Stakeholder preset) and **Import** (merge a changed `.readable.md` back after a preview) |
| Prompt Trail Viewer | `tomAi.trailViewer` | `tomAi.editor.rawTrailViewer` |
| Prompt Queue | `tomAi.queueEditor` | `tomAi.editor.promptQueue` |
| Recent Prompts | `tomAi.recentPrompts` | `tomAi.editor.recentPrompts`, or the history icon of the Prompt Queue editor |
| Timed Requests | `tomAi.timedRequestsEditor` | `tomAi.editor.timedRequests` |
| Prompt Template Editor | `tomAi.globalTemplateEditor` | `tomAi.editor.promptTemplates` (`{category, itemId, layer}`: the layer it starts on; Write into picks it, Remove from the layer brings the inherited list back) |
| Reusable Prompt Editor | `tomAi.reusablePromptEditor` | `tomAi.editor.reusablePrompts` |
| Chat Variables | `tomAi.chatVariablesEditor` | `tomAi.editor.chatVariables` |
| Role Editor (Roles and Role Types tabs) | `tomAi.rolesEditor` | `tomAi.editor.roles` / `tomAi.editor.roleTypes` (on that tab) |
| Aspect Guidelines Editor | `tomAi.aspectSectionEditor` | `tomAi.editor.aspectSections`, or *Edit aspects…* in a guideline picker |
| Process Editor | `tomAi.processEditor` | `tomAi.editor.process` |
| Process Template Editor | `tomAi.processTemplateEditor` | `tomAi.editor.processTemplates` (`'proceed', {layer}`), or the snippet button of the PROCESS view's action bar; Write into picks the layer |
| Group Prompt Editor | `tomAi.groupPromptEditor` | `tomAi.editor.groupPrompts`, or the last entry of a todo group's Queue Group Prompt picker (🔁) |
| Process Action Page | `tomAi.processAction` | The Proceed (▶) button of the PROCESS view's action bar (at a user action Proceed asks for a confirmation instead) |
| Process Status | `tomAi.processStatusEditor` | The dashboard button beside the process in the PROCESS view, or `@T: Process Status` (`tomAi.processStatus`): the run, its files and, for a TomSpecs run, the spec root's status matrix (`tomspecs :spec-status`), regenerated as the run moves and by Refresh |
| Quest TODO Pop-out | `tomAi.questTodoEditor` | Pop-out from sidebar |

## Bottom Panel Sub-sections

### @CHAT (`tomAi.chatPanel`)

| Section | Icon | Description |
| --- | --- | --- |
| ANTHROPIC/LLM | `codicon-sparkle` | Anthropic SDK / Agent SDK / VS Code LM / Local LLM configuration with profile picker; Send, Send reusable prompt and the panel-target queue buttons ask where first (the last choice or a run, the role, the session in that run); the action row: Save to Queue, Queue on top (the front of the run's queue, behind the item running) and Queue next (sent next — between a running loop's iterations) into the default run with the queue's profile, session `default@default` and default template; then the **Session** and **Run** fields (switching the run selects *Run default*, the run's default session, created when missing), the **Role** (the role of the panel's sends; *Run default*) and the guideline button (the sends' guideline choices; a dot and the hover help) — every choice of the action bar (Model, Template, Session, Run, Role and the reusable prompt's Prompt file — the `*.prompt.md` files of the active quest's `_ai/quests/<quest>/prompt/`) is a field, its label above and its value a link below, at most 110px wide, a click opening VS Code's picker; the profile, template and session pickers start with *Run default* (the run's, looked up at Send; nothing of the panel's own on an item it queues), the template's next entry *No template*; then Send (the picked session), Save to Queue, Queue on top and Queue next with the panel's session, run, profile and template; the queue places have one icon set everywhere — end the numbered list, top the arrow up, next the arrow up to a point (`debug-step-out`); Keep per prompt slot (keep or clear the text after Send / queue), Fresh (Send in a one-prompt session based on the panel's session, deleted once answered), **Now** (only while the run's chat-prompt work type is a process; pressed: Send runs the process at once in a fresh one-prompt session; not pressed: queued next, run when reached; the prompt's origin travels as `prompt-origin-*`) and the queue mode (Save to Queue adds pending, the default, or staged); Keep, Fresh, Now and the queue mode are icon toggle buttons. Trail, history, memory and Clear are in the @LOGS panel behind the session switch. The status bar under the input: **Rebuild history and memory** (builds the quest history and extracts memory candidates in one run; Shift+click or right-click: **Rebuild from scratch**, asked first) and, with the setting `tomAi.memory.promoteMemoryButton`, **Promote memory** (queues the Promote memory prompt in the panel's run and session, staged or pending as the queue mode says) |

The tools button (`codicon-tools`) of the ANTHROPIC/LLM subpanel opens **Extension Tools**: an open button for every editor and page, in the Status Page's four groups, up to four columns wide.

Editors with a list on the left have **Up / Down** (↑ ↓) for the selected entry: configuration entries (profiles, templates) move in the configuration, so the pickers follow; file-based lists (reusable prompts, group prompts, roles, role types, processes) keep their order in the configuration's `editorListOrder`. The todo panel's search field has an **×** that clears it.

### @LOGS (`tomAi.logsPanel`)

| Section | Icon | Description |
| --- | --- | --- |
| Logs | `codicon-output` | One session on this machine: its turns and its live trail, with a session switch — see [Logs sub-tabs](#logs-sub-tabs) |

#### Logs sub-tabs

Read-only viewers over one Anthropic session on this machine: its turns of this
machine's trail `_ai/quests/{quest}/history/trail.{host}.md` and its live trail
in its storage `_ai/quests/{quest}/history/{host}/sessions/{session}/`. A
**session switch** sits above
the sub-tabs: one button per session, the most recently used first; with more
than four sessions a dropdown holding every session comes first and the buttons
are the four most recently used. The list follows sessions created and deleted
while the section is open. The session is one for every sub-tab (switched on
any, it switches on all; default: `default`, the queue's), and it and the
selected sub-tab survive a window reload. The
content refreshes every 7 s while it is shown. A file larger than 256 KB is read from — and the
view opens at — the end its newest content is at (the *Opens at* column below).
Two toolbar buttons act on the selected sub-tab: **Refresh** re-reads from disk,
**Open in editor** opens the file in a normal text editor.

| Sub-tab | File | View | Opens at |
| --- | --- | --- | --- |
| Trail | `history/trail.{host}.md`, the session's turns | Pairs: prompt, then answer | Top (newest first) |
| Live Trail | `live-trail.md` (the session's storage) | Rendered markdown | Bottom (appended to) |
| Live Source | `live-trail.md` (the session's storage) | Source, syntax-highlighted | Bottom (appended to) |

A session without the file yet shows a line saying so. The **Trail** tab shows
the newest 200 turns, each with its time, profile and model and the buttons
*Copy the prompt*, *Copy the answer*, *Markdown* (prompt and answer rendered in
an overlay) and *Open* (the turn at its block in the trail file); the todos its
answer names are links to them.

### @WS (`tomAi.wsPanel`)

| Section | Icon | Description |
| --- | --- | --- |
| Guidelines | `book` | Guidelines browser with project/quest dropdowns |
| Documentation | `note` | Sub-tabs: **Documents** (the document editor) and the quest's own documents — see [Documentation sub-tabs](#documentation-sub-tabs) |
| Settings | `settings-gear` | Embedded status page and configuration |
| Issues | `issues` | Issue tracking |
| Tests | `beaker` | Test results |
| Quest TODO | `tasklist` | Quest todo list |

#### Documentation sub-tabs

**Documents** is the document editor (Workspace / Projects / quest groups; a
quest's group lists its `notes/` files too). The other sub-tabs are read-only
viewers over the quest's own documents in `_ai/quests/{quest}/`, one set for
every session, with the same refresh and 256 KB window as the Logs:

| Sub-tab | File | Opens at |
| --- | --- | --- |
| Quest Progress | `progress.{quest}.md` | Top |
| Quest Overview | `overview.{quest}.md` | Top |
| Short Description | `short_description.{quest}.md` | Top |
| Quest Notes | `notes/quest-notes.md` | Top |
| Open Topics | `open_topics.{quest}.md` | Top |
| References | `references.{quest}.md` | Top |
| Quest keeper | `quest_keeper.{quest}.md` | Top |
| DocUpdate | `quest_documentation_update.{quest}.md` | Top |
| Deferred | `deferred.{quest}.md` | Bottom (appended to) |
| Q&A | `qa.{host}.{quest}.md` (this machine's Q&A journal) | Bottom (appended to) |

Not every quest has every file; a missing one is reported in the viewer.

Every tab opens rendered; links open their targets (Markdown files in the MD
Browser). The toolbar, the same on every tab:

| Button | Does |
| --- | --- |
| Refresh from disk | Reads the file again |
| Open in MD Browser | Shows the file in the MD Browser |
| Open in external viewer | Opens it in the configured external Markdown viewer |
| Show source | Toggle: the plain text (Documents: the text to edit), kept per tab |
| Open in editor | Opens it in a text editor |

## Releases and collaboration: by hand and with a process

The buttons and commands per mode; the mechanisms themselves: [releases_and_collaboration.md](releases_and_collaboration.md).

| Mechanism | By hand | With a process |
| --- | --- | --- |
| Products and the selection | PRODUCT MANAGEMENT (*New product…*, *Edit*, *Projects…*); `@T: Select Product`, `@T: Select Release` | `tom_specs` on the product's release todo; `tomAi_listProducts` |
| A process on a todo | *Start process…* in the todo panel; **Proceed**, *Decide…*, *Skip*, *Back*, *Leave out* in the PROCESS view | **+ Process** in a run's toolbar, or the work type: a process item; **Abort** in the PROCESS view |
| The work type | the work-type line (run or quest, then the value); the process picker when queuing | a process runs each queued todo, prompt or chat prompt of the lane; the chat panel's **Now** toggle |
| Starting a release | *Start release…* (RELEASES, PRODUCT, PRODUCT MANAGEMENT, RELEASE PLANNING), `@T: Start Release…`; *Start emergency release* (issue views) | `tomAi_startRelease` (an agent's call asks you outside `planning`) |
| A release phase todo | **Queue** with *none (manual)*: group walks, Notifies, Waits, phase holds | **Queue** with a release-todo process: one process item with phase holds |
| A held phase or lease | **Proceed anyway** on the item | the loop waits; the release master hears it |
| A failed release item | **Retry**, **Cancel group**, **Abort release todo** | `tomAi_releaseTodoAction` |
| Partners | *send to* a quest in the queuing dialog | `tomAi_placePartnerMember`, the partner's `tomAi_acceptPartnerMember` |
| Candidates and requests | INCOMING REQUESTS (*Accept*, *Refuse*); RELEASE PLANNING (drag, *Confirm*, *New planned release*) | the `planning` step; `tomAi_planChangeSet` proposes, you confirm |
| Issues | INCOMING ISSUES (*Accept*, *Reject*, *Forward to quest…*); ACCEPTED ISSUES (*Confirmed*, *Not fixed*); ISSUE VERIFICATION (*Verify*) | *Analyse and decide*: `issue_evaluation` in `planning`; `tomAi_issueClosingSteps` in the release's lane |
| Branches | BRANCHES, BRANCH LOG; `tomAi_mergeBranch` at the release step | the release-branch chain processes |
| Leases | RESOURCE LEASES (free a stale lease) | claimed per member by the loop; `tomAi_claimLeases` |
| Messages | AGENT COLLABORATION; queue a prompt into a supervisor's lane | message items in the between-prompts slot |
| Reviews | the review todo in a group walk; *Another round*, *Stop the group*, *Accept as it is* | the loop walks the review todo |
| Deputies | answer the ask; the **Deputy** button on the work-type line | the judge, the coordinator or the quest keeper answers after your time |
| The quest keeper | ♥ *Heartbeat now*; 🔔 what-changed prompts; *Inform now* in SESSIONS | the `quest-keeper` process in its hidden lane |

## Prompt Queue

**Runs and lanes:** every run is its own lane. Every quest has the standard runs `default`, `planning`, `quest-keeper` and `quest-master` (the last three hidden, created by the quest's window); a release's lane is `rel-<product>-<x>_<y>_<z>`, made only by the release start. The editor's second header ends with two buttons: **Hidden runs** (eye: the tabs of hidden runs) and **Release lanes** (rocket: the release lanes' tabs, grouped by product). A hidden run that needs you keeps its tab. The PROCESS view's Runs header has the same two buttons: hidden runs and release lanes are left out of its run list and todo picker until they are pressed (the window's run, the shown todo and a todo that needs you stay). In @TOM › RUNS the eye on a run hides or shows it, hidden runs are behind *Show n hidden runs*, release lanes are grouped by product and never hidden.

Open: `Ctrl+Shift+6` or `@T: Open Prompt Queue`

### Queue Automation Settings

| Setting | Default | Toggle |
| --- | --- | --- |
| Auto-send | On | `toggleAutoSend` |
| Auto-start | Off | `toggleAutoStart` |
| Auto-pause | On | `toggleAutoPause` |
| Auto-continue | Off | `toggleAutoContinue` |

### Queue Toolbar Actions

| Action | Icon | Effect |
| --- | --- | --- |
| Restart Queue | `codicon-debug-restart` | Reset stuck `sending` items to pending |
| Stop | `codicon-debug-stop` | Cancel the running prompt, revert it to Staged |
| Interrupt for continuation | `codicon-debug-disconnect` | Soft first: hold the next tool result (the turn goes on when auto-send is re-enabled); a hard interrupt after 15 s without one. A second click (`codicon-watch`) waits for the hold point without a limit; a third click or one once held (`codicon-debug-stop`), or the item panel's **Hard interrupt now**: the hard interrupt; **Cancel interruption** lets the turn go on — the repetition is resent with a note |

### Queuing a release phase todo

The **Queue** action on a release phase todo in the RELEASE TODOS editor (command `@T: Queue Release Phase Todo`, `tomAi.queueReleaseTodo`; agents: `tomAi_queueReleaseTodo`) queues it in its release's lane `rel-<product>-<x>_<y>_<z>`. It checks the release todo first and refuses a release lane whose release does not hold its release lease; then the **queuing dialog** opens:

| Row | What it shows or sets |
| --- | --- |
| Release, Lane | The release, its release todo and the lane it is queued in |
| Revisioning mode | The effective mode of the release phase todo, where it comes from, its branch |
| Review | The review setting and the level it comes from |
| Work type | The fitting release-todo processes and *none (manual)*, preselected with the todo's own work type, else the run's when it fits, else the only fitting process; a process: one process item (the process way), none: the manual way — group walks with a Notify each, and between the phases a Wait and a phase hold for the members in other quests and partner members |
| Members for partners | Each group or todo of this quest in it: *run here*, or *send to* a todo-based partner quest (placed there as a pointer, its quest master asked to run it); members placed already are shown |

A release phase todo queued with a process runs as one process item in the lane: before each phase after the first (and before its first, while an earlier release phase todo is open) it waits at the **phase hold** until the earlier members are done in every quest — `⏸ phase 2 of <release phase todo>: waiting for …` on the item and in RUNS. Its **Proceed anyway** button passes the hold (confirmed; written as a hand change into the release phase todo's notes).

**When a release item fails** (a group walk or the process item ends in error) nothing behind it is sent, the release's release master is told, and the item and a notification offer **Retry** (send it again), **Cancel group** (the member counted as finished: cancelled; the lane or the process goes on) and **Abort release todo** (confirmed: the unsent items removed, a running prompt finishes first, the release phase todos back to `group`; completed work, branches and the release lease stay; other quests' groups are never touched — their quest masters are told; partner members are offered for removal). Pause, Resume, Abort and Withdraw are also `tomAi_releaseTodoAction` and `@T: Release Item Action`. A release phase todo whose members are all done in every quest is completed (checked whenever a todo file changes), and the release todo with the last one; lanes and items changed by hand are reported to the release master.

**Queue** places the members sent to partners, queues the item, sets the todo in progress and writes `config/release-todo-run.<id>.yaml` in the quest folder; **Cancel** (or Escape, or closing the panel) queues nothing. When an agent asks, the dialog opens for you with the agent's name and its proposals preselected, and the agent waits; with a token of the process ask (`tomAi_pickProcess`, your picker when there is a choice) it queues without the dialog.

### Queue Entry Statuses

| Status | Color | Description |
| --- | --- | --- |
| Staged | Red | Editable, waiting to be queued |
| Pending | Green | In queue, waiting to send |
| Sending | Animated | Sent, waiting for answer |
| Sent | Gray | Completed |
| Error | Red | Failed |
| Waiting | Violet | Parked on a rate limit, retries automatically |
| Retry | Violet | Parked on a backoff, retries automatically |
| Decision-needed | Amber | Its `prefix*` todo series contains an undecided todo; auto-send is off. Restarting the queue returns it to Pending and re-checks |
| Interrupted | Cyan | Held for continuation after a deliberate interrupt; auto-send is off. Re-enabling auto-send re-sends the interrupted repetition first. Exits: resume, or Move back to Staged |

### Queue Entry Types

| Type | Badge | Source |
| --- | --- | --- |
| Normal | `codicon-comment` | Manual queue add |
| Timed | `codicon-watch` | Fired by timer engine |

### Queue Storage

- File per entry in the queue folder: `<hostname>_<workspace>_<YYMMDD_HHMMSS>[-<token>]_<quest>.<type>.entry.queue.yaml`; the hostname and workspace prefix keep the windows of the machine apart
- Settings: `queue-settings.yaml` (a mapping; any other YAML reads as no settings)
- Entries and settings are written atomically (a temporary file renamed over the old one): every window's watcher reads the folder and never sees a file empty or half written

## Timed Requests

Open: `Ctrl+Shift+7` or `@T: Open Timed Requests`

### Timed Request Fields

| Field | Description |
| --- | --- |
| Template | Prompt template |
| Mode | `interval` (every N min) or `scheduled` (specific times) |
| Interval | Minutes between fires |
| Repeat count | Times to repeat each fire (min 1) |
| Repeat prefix/suffix | Text affixes with placeholders `${repeatNumber}`, `${repeatIndex}`, `${repeatCount}` |
| Send maximum | Max total fires before auto-pause (interval mode) |
| Target | The run (default `default`) and session of its quest it fires into |
| Group | Its timer group: own switch and owner; a **system** group (quest keeper, release timers) fires with the global switch off |

Slots due while the run is paused, missed while the window was closed, or due while the previous item waits are skipped (the entry shows the last one and why).

## Output Channels

| Channel | Purpose |
| --- | --- |
| Tom Prompt Queue | Queue state, sends, watchdog |
| Tom Timed Requests | Ticks, fire decisions, schedule evaluation |
| Tom Extension Debug Log | General debug across all categories |
| Tom Tests | Test output |
| Tom Dartbridge Log | Bridge communication |
| Tom Tool Log | Tool invocations |
| Tom AI Anthropic Chat | Anthropic turns |
| Tom AI Anthropic Chat Responses | Anthropic response content |
| Tom AI Compaction and Memory Extraction | Compaction and memory-extraction passes |
| Tom AI: MCP Server | MCP server requests |
| Tom AI Local Log | Local LLM debug (endpoint, timing, retries) |

## Trails on Disk

| Surface | Path | Written by | Notes |
| --- | --- | --- | --- |
| Session storage (Anthropic) | `_ai/quests/<quest>/history/<host>/sessions/<session>/` — one per session of this machine (machine-local; its definition `history/<host>/<session>.session.json`, tracked), `chat` (the ANTHROPIC/LLM panel) and `default` (the queue) included | Anthropic handler, `TrailService`, `LiveTrailWriter` | The compacted history is the quest's (below); a session's old `compacted_history.md` / `history.json` / `history.md` in `history/sessions/<session>/` is read while the quest has none, never written, and deleted by the quest history's first build. Its prompt/answer turns go to the host trail `history/trail.<host>.md`. `trail/` holds the raw per-call files (`*_prompt_*.userprompt.md`, `*_payload_*.payload.md`, `*_answer_*.answer.json`, `*_tool_request_*.json`, `*_tool_answer_*.json`), `compaction/` and `memory/`, `tool_results/t<n>.json` (keys continue past what is stored and past what was pruned). **Retention:** the host trail keeps `trail.compact.maxEntries` prompt / answer turns (default 2000; only turns the quest history covers are dropped; on the Status Page (Trail) as *Compact trail — turns per file*); the raw per-call files of `trail/`, `compaction/` and `memory/` keep at most `trail.raw.maxRawFiles` each (default 1000, the oldest deleted on every write; the flat `trail.maxRawFiles` of older configs is read when it is unset); the stored tool results are pruned after each send to `trail.toolResultsMaxAgeDays` (default 30 days) and `trail.toolResultsMaxPerSession` (default 1000, the newest kept), 0 switching a limit off — both on the Status Page (Trail). `tool_results/.retention.json` records every key up to which results were pruned, so `tomAi_readPastToolResult` answers such a key *pruned by retention*. `rawTurns.json` and `compaction_rounds.json` are the live conversation state, bounded by compaction |
| Raw trail (other subsystems) | `_ai/trail/<subsystem>/<quest>/` | `TrailService`, `lastRequestDump` | LM API, MCP; the quest-level `last_request.json` of `_ai/trail/anthropic/<quest>/` and, for Anthropic profiles on Local LLM configurations, of `_ai/trail/localllm/<quest>/` |
| Live trail | `history/<host>/sessions/<session>/live-trail.md` (machine-local) | `LiveTrailWriter` | Rolling window: last 5 prompt blocks. Stream thinking / tool_use / tool_result / assistant text |
| Host trail | `_ai/quests/<quest>/history/trail.<host>.md` | `TrailService` (the Anthropic handler's sends) | One block per prompt/answer turn of this machine's sessions whose `contributesToTrailAndMemory` is on; tracked; `trail.compact.maxEntries` (2000) turns, the oldest dropped only once the quest's history covers them; read by `tomAi_listPromptPairs`, the TODO LOG and a session's summary trail action |
| Quest memory | `_ai/quests/<quest>/memory/` (no session level, no shared memory): curated files (`facts.md`, `facts-<suffix>.md`, …) and one `candidates.<host>.md` per host | curated: memory tools, `Remember:` / `Forget:`, Memory panel, Promote memory; candidates: memory extraction on that host (`<host>` the host slug) | `${memory}` injects the curated files, then this host's candidates |
| Sessions | `_ai/quests/<quest>/history/<host>/<name>.session.json` (`chat` panel, `default@default` queue, named sessions; a file an older build wrote directly in `history/` is used there) | Anthropic handler, session pickers, the SESSIONS view, `tomAi_createSession` | Tracked, written only by its host; holds the conversation id, base, lifetime, profile and `contributesToTrailAndMemory` (absent: on) |
| Moving to per-session storage | `history/<host>/sessions/.storage-version` (ignored) | memory service, on a quest's first use | The per-quest layout's files (the rolling tail and accumulator, the Anthropic pair, `live-trail.md`, the raw Anthropic trail) become this host's `default@default` session's, once per quest and machine; a file whose target exists stays (named in the *Tom AI Compaction and Memory Extraction* output channel) |
| Quest history | `_ai/quests/<quest>/history/compacted_history.md`, `history.json` / `history.md` (snapshot), `history.watermark.json` (machine-local) | the Anthropic handler's build (`src/services/questHistory.ts`): every `compaction.runEveryNRounds` rounds, a quest's first prompt with a trail and no history, **Rebuild history and memory** | Built from every host's trail (each turn once, by time) and the todo archive (id, title, status and completion date, description, notes, decisions with who decided, references, last answer), interleaved by date; the watermark holds per host the last turn covered and the last archived todo covered; at most `compaction.rebuildFromLastNPrompts` (200) new inputs per build. Every session's prompt gets it. Memory extraction in the same run, per session of the new turns. The first build on a machine deletes the old session histories in `history/sessions/*/` (`compacted_history.md`, `history.json`, `history.md`) once. A notice offers the rebuild when another host's trail holds turns newer than the watermark. One build per machine at a time (`history/.build.<host>.lock`, stale after 10 minutes); Rebuild from scratch deletes the built files and the watermark and folds everything again |
| History of a session | its storage root | Anthropic handler | The rolling tail and accumulator: a based `continue` session is seeded from its base once; a `per-prompt` session reads its base and writes nothing; a `per-iteration` session's folder holds the current iteration (`iteration.json`). A temporary session's storage is deleted with it |
| Tool trail | in-memory (`tool-trail.ts`), one per session | `AnthropicHandler` | Ring buffer 40 entries; replay keys `t<n>` continue past the session's stored results; queryable via `tomAi_*PastToolCall*` tools (the running session's first) |

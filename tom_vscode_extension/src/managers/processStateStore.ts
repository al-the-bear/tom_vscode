/**
 * ProcessStateStore — the processes of the active quest's todos and where each is.
 *
 * Definitions come from `_ai/processes/<id>/` (src/utils/processRepository.ts). Every position is kept in a todo
 * (release_cycles 02b_rcy1b, managers/todoProcessPositions.ts): the `processes` entry of the todo, keyed by
 * `(quest, todoId, process, owner)` — `position` its stack, `variables` the process's declared `runParameters`,
 * `run` the lane its queue items go to — read and written through the todo writers, the todo re-read before every
 * move. The state is the same in every window and on every machine (`_ai` is shared), and switching the quest
 * switches it. The store follows the `quest` chat variable, watches the process folders and the quest's todo files
 * (another window, an MCP client or a hand edit may change them), and supplies the process chat variables
 * (`process`, `phase`, `step`, `substep`, their iterations and descriptions) to ChatVariablesStore as read-only
 * values, and the process's declared variables from its entry.
 *
 * Moving to another step or sub-step also sets the `role` chat variable to the
 * role that step names, so the role description in the system prompt follows
 * the process.
 *
 * Lanes (src/utils/processRuns.ts): a run is a lane — a queue, its settings, its sessions and its role — with no
 * state of its own. The window works on one lane at a time (kept per window and quest, `default` until another is
 * selected, offered as the `run` chat variable) and shows one todo process: the one picked last in the PROCESS view
 * (the window's focus, kept per window and quest) when it is in that lane, else the lane's last moved one. Every read
 * and move goes to that todo's entry. {@link withRun} works on a lane's todo process for one call (a tool naming a
 * run), {@link withTodoProcess} on a named todo process (a queued Proceed's marker). A process started on a lane where
 * no todo carries one gets a todo of its own (`proc<n>_<date code>-<lane>`).
 */

import * as vscode from 'vscode';

import { ChatVariablesStore, type ChangeSource } from './chatVariablesStore';
import { WsPaths } from '../utils/workspacePaths';
import { ProcessRepository, type ProcessEntry, type ProcessTemplate, type RepositoryResult } from '../utils/processRepository';
import { currentProcessRun } from '../services/processRunContext';
import { DEFAULT_RUN, DEFAULT_RUN_NO_PROCESS, STANDARD_RUNS, defaultRunRefusesProcess, isDeployRun, isStandardRun, normalizeRun, parseReleaseRunName, runNameError } from '../utils/processRuns';
import { sessionsOfRuns } from '../utils/runSessions';
import * as path from 'path';
import {
    createProcessTodo, listTodoProcessEntries, listTodoProcesses, readTodoProcess, sameTodoProcess, writeTodoProcess, writeTodoProcessVariables,
    type TodoProcessKey, type TodoProcessRecord,
} from './todoProcessPositions';
import { localMomentSeconds } from '../utils/todoDue';
import type { TodoProcessScope } from '../utils/processMoveMarker';
import { entryProblem, stackProblem, type EntryProblem } from '../utils/processEntryProblems';
import { appendProcessDecision } from '../services/qaJournal';
import { ProcessFocus, sameFocus, type FocusMemento } from '../services/processFocus';
import type { LightQueueItem } from '../utils/processLight';
import { processResetJournalEntry, processResetPlan, processResetRefused, type ProcessResetMode, type ProcessResetPlan } from '../utils/processReset';
import { positionText } from '../utils/processActionPrompt';
import {
    abortedLevelJournalEntry,
    checkNestedStart,
    endNestedLevel,
    checkSuggestions,
    ioVariables,
    levelOutputs,
    mergeSuggestions,
    parentProcessLines,
    positionProcessLists,
    type SuggestionInput,
    pushNestedLevel,
    setLevelOutputs,
    topLevel,
} from '../utils/processStack';
import {
    EMPTY_PROCESS_STATE,
    applyProcessChange,
    availableMoves,
    completeFollowUpSwitch,
    conditionLookup,
    followUpJournalEntry,
    backPhaseJournalEntry,
    decisionStepAt,
    decisionTargetIndex,
    decisionTargetLabel,
    jumpJournalEntry,
    type ProcessJumpRecord,
    originVariables,
    judgedLevelAt,
    passExcluded,
    type ConditionOptions,
    changeIteration,
    currentRole,
    effectiveSession,
    normalizeState,
    samePosition,
    type ProcessSession,
    trackStepIterations,
    roleAfterMove,
    processContextBlock,
    PROCESS_SUBJECT_VARIABLE,
    presetProcessSubject,
    processSubjectRefusal,
    processVariableValues,
    type ProcessChange,
    type ProcessChangeResult,
    type ProcessDefinition,
    type ProcessLevel,
    type ProcessMove,
    type ProcessMoveKind,
    type NestedFollowUp,
    type NestedKind,
    type ProcessState,
    type ProcessVariableKey,
    userActionAt,
    isDeploymentProcess,
} from '../utils/processDefinition';

export class ProcessStateStore {
    private static _instance: ProcessStateStore | undefined;
    private static _resolveReady: (store: ProcessStateStore) => void = () => undefined;

    /**
     * Resolves once the store exists. Views are registered before activation
     * reaches the stores, so a view that is visible at startup waits on this.
     */
    static readonly ready: Promise<ProcessStateStore> = new Promise((resolve) => { ProcessStateStore._resolveReady = resolve; });

    static init(context: vscode.ExtensionContext): ProcessStateStore {
        if (!ProcessStateStore._instance) {
            ProcessStateStore._instance = new ProcessStateStore(context);
            ProcessStateStore._resolveReady(ProcessStateStore._instance);
        }
        return ProcessStateStore._instance;
    }

    /** The store, or undefined before activation (tests, early callers). */
    static get instance(): ProcessStateStore | undefined {
        return ProcessStateStore._instance;
    }

    private readonly _onDidChange = new vscode.EventEmitter<void>();
    /** Fires when a definition, the quest or its state changed. */
    readonly onDidChange: vscode.Event<void> = this._onDidChange.event;

    private entries: ProcessEntry[] = [];
    private quest = '';
    /** The lane this window works on (DEFAULT_RUN unless another was selected for the quest). */
    private run = DEFAULT_RUN;
    /** The todo process shown and moved: the lane's (the focus when it is in the lane); undefined when the lane has none. */
    private slot: TodoProcessKey | undefined;
    /** The shown todo process as read last (its declared variables answer the chat variables). */
    private slotRecord: TodoProcessRecord | undefined;
    /** Lanes created in this window that no todo process, session or queue setting names yet. */
    private readonly createdLanes = new Set<string>();
    /** The subject a todo created for a starting process is titled with (createRun's). */
    private startSubject: string | undefined;
    /**
     * Where else lanes come from (extension.ts): the queue's run settings and the sessions (`<session>@<run>`) —
     * machine-local, so not read here.
     */
    static laneSources: Array<(quest: string) => readonly string[]> = [];
    /**
     * The queue's side of a lane (extension.ts): its unfinished items, and removing what keeps a deleted lane alive —
     * its finished items and its queue settings, both of which make it a lane again (the queue gives every item's run
     * settings at start). Unset (tests without a queue): deleting checks and removes nothing of the queue.
     */
    static laneQueue?: { openItems(run: string): number; removeRun(run: string): void };
    /**
     * The window's queue items, in queue order (extension.ts sets it once the queue is up): the followed focus is the
     * process whose item is sending or next in the lane (services/processFocus.ts).
     */
    static queueItems: () => readonly LightQueueItem[] = () => [];
    /** The window's focus: the pin and the process shown last per lane (services/processFocus.ts). */
    private readonly focus: ProcessFocus;
    private readonly context: vscode.ExtensionContext;
    private rawState: ProcessState = { ...EMPTY_PROCESS_STATE };
    /** The quest's process stack, bottom first; its top is `rawState`. */
    private rawLevels: ProcessState[] = [{ ...EMPTY_PROCESS_STATE }];

    private constructor(context: vscode.ExtensionContext) {
        this.context = context;
        this.focus = new ProcessFocus(context.workspaceState ?? memoryMemento());
        context.subscriptions.push(this._onDidChange);
        this.reload();
        const chat = ChatVariablesStore.instance;
        context.subscriptions.push(chat.registerDerivedVariables({ values: () => this.variables() }));
        // The declared variables of the active todo process live in its entry, not in the lane's set.
        context.subscriptions.push(chat.setProcessVariablesPort({ of: (run) => this.processVariablesOf(run) }));
        context.subscriptions.push(chat.onDidChange((e) => {
            if (e.key === 'quest') { this.reload(); }
        }));
        const ws = WsPaths.wsRoot;
        if (ws) {
            const ai = WsPaths.aiFolder;
            // The positions are in the quest's todo files.
            for (const glob of [`${ai}/processes/**`, `${ai}/quests/*/*.todo.yaml`]) {
                const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(ws, glob));
                const onFile = (): void => this.reload();
                watcher.onDidCreate(onFile);
                watcher.onDidChange(onFile);
                watcher.onDidDelete(onFile);
                context.subscriptions.push(watcher);
            }
        }
    }

    private repo(): ProcessRepository | undefined {
        const processes = WsPaths.ai('processes');
        const quests = WsPaths.ai('quests');
        return processes && quests ? new ProcessRepository(processes, quests) : undefined;
    }

    /** Re-read definitions and the shown todo process, then tell listeners. */
    reload(): void {
        const repo = this.repo();
        this.entries = repo ? repo.list() : [];
        try { this.quest = ChatVariablesStore.instance.quest; } catch { this.quest = ''; }
        // The window's lane of this quest; a lane gone meanwhile (another window) falls back to `default`.
        const chosen = normalizeRun(this.context.workspaceState?.get<string>(runStateKey(this.quest)));
        // A pinned todo process (open) brings its lane with it.
        const pin = this.quest ? this.focus.pinned(this.quest) : undefined;
        const pinned = pin ? listTodoProcesses(this.quest).find((r) => sameFocus(r, pin) && r.levels[0]?.completed !== true) : undefined;
        this.run = pinned ? pinned.run : this.quest && this.hasLane(chosen) ? chosen : DEFAULT_RUN;
        // The lane's own custom chat variables are the ones read and written now.
        try { ChatVariablesStore.instance.setWindowRun(this.run); } catch { /* not initialised */ }
        this.slot = this.resolveSlot(this.run);
        this.loadSlot();
        this.fire();
    }

    /** Read the shown todo process's stack again (before every move): its entry as the todo has it now. */
    private loadSlot(): void {
        this.slotRecord = this.slot ? readTodoProcess(this.slot) : undefined;
        if (!this.slotRecord) { this.slot = undefined; }
        this.rawLevels = this.slotRecord ? this.slotRecord.levels : [{ ...EMPTY_PROCESS_STATE }];
        this.rawState = topLevel(this.rawLevels);
    }

    /**
     * The todo process lane `run` shows (services/processFocus.ts): the pin in the window's lane, else the process
     * whose item is sending or next in the lane, else the one shown last there, else the lane's last moved one (an
     * open one first).
     */
    private resolveSlot(run: string): TodoProcessKey | undefined {
        if (!this.quest) { return undefined; }
        const lane = normalizeRun(run);
        // A Tom Deploy process never becomes the focus (dpvsx1): the window's lane follows what the PROCESS view shows.
        const list = this.shownTodoProcesses();
        const resolved = this.focus.resolve({
            quest: this.quest, lane, items: ProcessStateStore.queueItems(),
            processes: list.map((r) => ({ todoId: r.todoId, process: r.process, ...(r.owner ? { owner: r.owner } : {}), run: r.run, completed: r.levels[0]?.completed === true })),
            honourPin: lane === this.run,
        });
        return resolved.key ? { quest: this.quest, ...resolved.key } : undefined;
    }

    /** Whether the window's focus is pinned (the PROCESS view's pin). */
    get focusPinned(): boolean {
        return !!this.quest && !!this.slot && sameFocus(this.focus.pinned(this.quest), this.slot);
    }

    /** Release the pin: the focus follows the window's lane again. */
    unpinTodoProcess(): void {
        if (!this.quest) { return; }
        this.focus.unpin(this.quest);
        this.refocus(true);
    }

    /**
     * Decide the focus again (the queue changed: another process's item may be sending or next): when it is another
     * todo process, show that one. `force` tells the listeners in any case.
     */
    refocus(force = false): void {
        const next = this.resolveSlot(this.run);
        if (!force && sameFocus(next, this.slot)) { return; }
        this.slot = next;
        this.loadSlot();
        this.fire();
    }

    /** The todo process shown now (the window's, or the one a call works on); undefined when its lane has none. */
    get currentTodoProcess(): TodoProcessKey | undefined {
        return this.slot ? { ...this.slot } : undefined;
    }

    /**
     * Process `def`'s first position as a new stack (tomAi_startProcess): its first phase and step, past what its
     * conditions leave out.
     */
    firstPosition(def: ProcessDefinition): ProcessState[] {
        const r = applyProcessChange({ ...EMPTY_PROCESS_STATE }, this.definitions(), { process: def.id });
        if (!r.ok) { return [{ ...EMPTY_PROCESS_STATE, process: def.id }]; }
        const { nestedEnded: _ended, ...start } = r.state;
        return [passExcluded(def, { ...EMPTY_PROCESS_STATE }, start, this.conditionOptions(start))];
    }

    /** The shown todo process as the process-move markers are scoped by it (utils/processMoveMarker.ts). */
    get markerScope(): TodoProcessScope | undefined {
        const t = this.slot;
        return t ? { todoId: t.todoId, process: t.process, ...(t.owner ? { owner: t.owner } : {}) } : undefined;
    }

    /**
     * Whether the PROCESS view shows todo process `r`: not a Tom Deploy process (category `deployment` or
     * `x-deployment`) and not in a Tom Deploy lane (`deploy-…`) — the DEPLOY AND PUBLISH view shows those (dpvsx1).
     */
    private shown(r: Pick<TodoProcessRecord, 'process' | 'run'>): boolean {
        return !isDeployRun(r.run) && !isDeploymentProcess(this.entry(r.process)?.definition);
    }

    /** The todo processes the PROCESS view shows ({@link shown}), the last moved first. */
    private shownTodoProcesses(): TodoProcessRecord[] {
        return listTodoProcesses(this.quest).filter((r) => this.shown(r));
    }

    /** Every todo of the quest with a process with prompts (the PROCESS view's todo picker), the last moved first. */
    todoProcesses(): Array<TodoProcessRecord & { position: string; current: boolean }> {
        return this.shownTodoProcesses().map((r) => ({ ...r, position: this.positionOf(topLevel(r.levels)), current: sameTodoProcess(r, this.slot) }));
    }

    /**
     * Show todo process `key` in this window from now on (the PROCESS view's todo picker): it becomes the window's
     * focus, and its lane the window's lane.
     */
    selectTodoProcess(key: TodoProcessKey): ProcessChangeResult {
        if (!this.quest) { return { ok: false, error: 'no quest is active; processes run on its todos' }; }
        const record = readTodoProcess({ ...key, quest: this.quest });
        if (!record) { return { ok: false, error: `the todo ${key.todoId} carries no process ${key.process}${key.owner ? ` of ${key.owner}` : ''}` }; }
        // A pick pins the focus to it (services/processFocus.ts) until it is unpinned.
        this.focus.pin(this.quest, keyOf(record));
        void this.context.workspaceState?.update(runStateKey(this.quest), record.run);
        this.createdLanes.add(record.run);
        this.reload();
        return { ok: true, state: this.state };
    }

    /** The declared variables of the todo process active for lane `run`: a sent item's, else the lane's shown one. */
    private processVariablesOf(run: string): { names: readonly string[]; values: Readonly<Record<string, string>>; write(name: string, value: string | undefined): void } | undefined {
        if (!this.quest) { return undefined; }
        const lane = normalizeRun(run);
        const sending = currentProcessRun();
        let key: TodoProcessKey | undefined;
        if (sending && sending.quest === this.quest && sending.todoId && sending.process && normalizeRun(sending.run) === lane) {
            key = { quest: this.quest, todoId: sending.todoId, process: sending.process, ...(sending.owner ? { owner: sending.owner } : {}) };
        } else {
            key = lane === this.run ? this.slot : this.resolveSlot(lane);
        }
        if (!key) { return undefined; }
        const names = this.entry(key.process)?.definition?.runParameters ?? [];
        if (!names.length) { return undefined; }
        const record = sameTodoProcess(key, this.slot) && this.slotRecord ? this.slotRecord : readTodoProcess(key);
        if (!record) { return undefined; }
        const target = key;
        return {
            names,
            values: record.variables,
            write: (name, value) => {
                writeTodoProcessVariables(target, { [name]: value });
                if (sameTodoProcess(target, this.slot) && this.slotRecord) {
                    const variables = { ...this.slotRecord.variables };
                    if (value === undefined || value === '') { delete variables[name]; } else { variables[name] = value; }
                    this.slotRecord = { ...this.slotRecord, variables };
                }
            },
        };
    }

    /** The lanes of the quest: the standard ones, those its todo processes name, those created here and those the queue and the sessions name. */
    lanes(): string[] {
        if (!this.quest) { return [DEFAULT_RUN]; }
        // A todo's process names its lane while it is in progress (a completed one keeps no lane alive).
        const inProgress = listTodoProcesses(this.quest).filter((r) => r.levels[0]?.completed !== true).map((r) => r.run);
        const out = new Set<string>([...STANDARD_RUNS, ...inProgress, ...this.createdLanes]);
        for (const source of ProcessStateStore.laneSources) {
            try { for (const r of source(this.quest)) { out.add(normalizeRun(r)); } } catch { /* a source that fails names none */ }
        }
        return [...out];
    }

    /** Whether lane `run` is there. */
    private hasLane(run: string): boolean {
        return isStandardRun(run) || this.lanes().includes(normalizeRun(run));
    }

    private fire(): void {
        this._onDidChange.fire();
        try { ChatVariablesStore.instance.notifyDerivedChange('process'); } catch { /* not initialised */ }
    }

    /** Every process folder, valid or not. */
    list(): ProcessEntry[] {
        return this.entries;
    }

    definitions(): Map<string, ProcessDefinition> {
        const out = new Map<string, ProcessDefinition>();
        for (const e of this.entries) { if (e.definition) { out.set(e.id, e.definition); } }
        return out;
    }

    entry(id: string): ProcessEntry | undefined {
        return this.entries.find((e) => e.id === id);
    }

    /** The active quest; `''` when none. */
    get activeQuest(): string {
        return this.quest;
    }

    // ----- runs (vscimpb29) ---------------------------------------------------

    /** The run this window works on. */
    get currentRun(): string {
        return this.run;
    }

    /**
     * The quest's lanes, the last moved first, each with the todo process it shows (its process and position; the
     * window's focus when it is in the lane, else the last moved one) and how many todo processes run in it. Every lane,
     * Tom Deploy's `deploy-…` lanes included: the tools and the lane checks read these; the views read
     * {@link shownRuns}.
     */
    runs(): ProcessLaneEntry[] {
        if (!this.quest) { return []; }
        return this.laneEntries(this.lanes(), listTodoProcesses(this.quest));
    }

    /**
     * The lanes the PROCESS view's run list and the Runs list show: {@link runs} without Tom Deploy's lanes
     * (`deploy-…`) and without its processes (category `deployment` / `x-deployment`) — the DEPLOY AND PUBLISH view
     * shows those (dpvsx1).
     */
    shownRuns(): ProcessLaneEntry[] {
        if (!this.quest) { return []; }
        return this.laneEntries(this.lanes().filter((run) => !isDeployRun(run)), this.shownTodoProcesses());
    }

    private laneEntries(lanes: readonly string[], all: readonly TodoProcessRecord[]): ProcessLaneEntry[] {
        return lanes.map((run): ProcessLaneEntry => {
            const inLane = all.filter((r) => r.run === run);
            const key = run === this.run ? this.slot : this.resolveSlot(run);
            // A Tom Deploy lane has no focus (resolveSlot leaves its processes out): its last moved process stands for it.
            const shown = (key ? inLane.find((r) => sameTodoProcess(r, key)) : undefined) ?? (isDeployRun(run) ? inLane[0] : undefined);
            const top = shown ? topLevel(shown.levels) : undefined;
            const subject = this.subjectOf(run);
            const changed = inLane.map((r) => r.changed ?? '').sort().pop() || null;
            return {
                run, changed, process: top?.process ?? '', position: top?.process ? this.positionOf(top) : '', levels: shown?.levels.length ?? 1,
                current: run === this.run, todos: inLane.length, ...(shown ? { todoId: shown.todoId } : {}), ...(subject ? { subject } : {}),
            };
        }).sort((a, b) => (b.changed ?? '').localeCompare(a.changed ?? '')
            || Number(b.run === DEFAULT_RUN) - Number(a.run === DEFAULT_RUN) || a.run.localeCompare(b.run));
    }

    /**
     * The todo processes of the quest that wait at a decision for the user (the top level's `decision`), each with
     * its lane, process, position and todo (USER NOTIFICATIONS, vscimpb170).
     */
    decisionWaitingRuns(): Array<{ run: string; process: string; position: string; todoId: string }> {
        if (!this.quest) { return []; }
        const out: Array<{ run: string; process: string; position: string; todoId: string }> = [];
        for (const r of listTodoProcesses(this.quest)) {
            const top = topLevel(r.levels);
            if (top.process && top.decision && !top.completed) { out.push({ run: r.run, process: top.process, position: this.positionOf(top), todoId: r.todoId }); }
        }
        return out;
    }

    /**
     * The todo processes of quest `quest` (default the window's) that wait at a review — a user-action step, not at a
     * decision —, each with its lane, process, position, todo and level (the remote Asks tab: Finish review round from
     * the phone, the idea remote_control, part-mdbrowser).
     */
    reviewWaitingRuns(quest: string | undefined = this.quest): Array<{ run: string; process: string; position: string; todoId: string; level: ProcessState }> {
        if (!quest) { return []; }
        const out: Array<{ run: string; process: string; position: string; todoId: string; level: ProcessState }> = [];
        for (const r of listTodoProcesses(quest)) {
            const top = topLevel(r.levels);
            const def = top.process ? this.entry(top.process)?.definition : undefined;
            if (def && !top.completed && !top.decision && userActionAt(def, top)) {
                out.push({ run: r.run, process: top.process, position: this.positionOf(top), todoId: r.todoId, level: top });
            }
        }
        return out;
    }

    /** What run `run` (default: the window's) works on: its `process-subject` chat variable, undefined when unset (vscimpb118). */
    subjectOf(run: string = this.run): string | undefined {
        try { return ChatVariablesStore.instance.customOf(run, PROCESS_SUBJECT_VARIABLE)?.trim() || undefined; } catch { return undefined; }
    }

    /** Work on lane `run` in this window from now on (it must exist; `default` always does). */
    selectRun(run: string): ProcessChangeResult {
        if (!this.quest) { return { ok: false, error: 'no quest is active; runs belong to a quest' }; }
        const name = normalizeRun(run);
        if (!this.hasLane(name)) { return { ok: false, error: `the quest ${this.quest} has no run "${name}"`, ...this.knownRuns() }; }
        // A lane picked is followed: a pin on another lane's process is released.
        const pin = this.focus.pinned(this.quest);
        if (pin && !listTodoProcesses(this.quest).some((r) => sameFocus(r, pin) && r.run === name)) { this.focus.unpin(this.quest); }
        void this.context.workspaceState?.update(runStateKey(this.quest), name);
        this.reload();
        return { ok: true, state: this.state };
    }

    /**
     * A new lane of the quest; with `process`, that process started at its first position on a todo of its own in
     * the lane (`proc<n>_<date code>-<lane>`, titled by `subject`). Selected in this window unless `select` is false.
     */
    createRun(run: string, process: string | undefined, source: ChangeSource, select = true, subject?: string, opts: { releaseStart?: boolean } = {}): ProcessChangeResult {
        if (!this.quest) { return { ok: false, error: 'no quest is active; runs belong to a quest' }; }
        // A release lane (`rel-…`) only by the release start's own call (opts.releaseStart).
        const error = runNameError(run, opts);
        if (error) { return { ok: false, error }; }
        if (this.lanes().includes(run)) { return { ok: false, error: `the quest ${this.quest} has a run "${run}" already` }; }
        // A subject is a run parameter: only for a process that declares it (vscimpb156).
        const subjectRefused = processSubjectRefusal(process ? this.entry(process)?.definition : undefined, process, subject);
        if (subjectRefused) { return { ok: false, error: subjectRefused }; }
        this.createdLanes.add(run);
        let state: ProcessState = { ...EMPTY_PROCESS_STATE };
        if (process) {
            // Setting the process presets `process-subject` with the run's name (apply); a subject given replaces it.
            this.startSubject = subject?.trim() || undefined;
            let set: ProcessChangeResult | { ok: false; error: string };
            try { set = this.withRun(run, () => this.apply({ process }, source)); } finally { this.startSubject = undefined; }
            if (!set.ok) { this.createdLanes.delete(run); return set; }
            if (subject !== undefined && subject.trim()) { this.writeSubject(run, subject.trim(), source); }
            state = (set as { state: ProcessState }).state;
        }
        // A new lane has its default session at once: default@<run>, based on default@default (vscimpb151).
        try { ProcessStateStore.runCreatedHook?.(this.quest, run); } catch { /* the lane stands; the session is made when first needed */ }
        if (select) { return this.selectRun(run); }
        // Not selected, it is a change all the same: RUNS and the window state name the new lane (lanevis1).
        this.fire();
        return { ok: true, state };
    }

    /** Called after a run is created (extension.ts: creates the run's default session). */
    static runCreatedHook: ((quest: string, run: string) => void) | undefined;

    /**
     * What a reset of `mode` would clear in `run` (default the window's;
     * vscimpb91, utils/processReset.ts). `markers`: the run's open
     * process-move markers, counted by the caller (the queue holds them).
     */
    resetPlan(mode: ProcessResetMode, run: string | undefined, markers: number, todo?: TodoProcessKey): ProcessResetPlan | { ok: false; error: string } {
        if (!this.quest) { return { ok: false, error: 'no quest is active; runs belong to a quest' }; }
        const name = normalizeRun(run ?? this.run);
        const r = this.onTarget(name, todo, () => {
            // A process that is gone is read-only; a position the definition no longer has may be reset (02b_rcy1d).
            const problem = this.problemRefusal(true);
            if (problem) { return problem; }
            const state = this.state;
            const def = this.currentDefinition();
            const refused = processResetRefused(mode, state.process, def ? def.runParameters ?? [] : undefined, name);
            if (refused) { return { ok: false as const, error: refused }; }
            let custom: Readonly<Record<string, string>> = {};
            try { custom = ChatVariablesStore.instance.withRun(name, () => ChatVariablesStore.instance.custom); } catch { /* not initialised */ }
            return {
                plan: processResetPlan({
                    mode, run: name, process: state.process,
                    position: def && state.process ? positionText(def, state) : '',
                    custom, runParameters: def?.runParameters, nestedLevels: Math.max(0, this.rawLevels.length - 1), markers,
                }),
            };
        });
        return 'plan' in r && r.plan ? r.plan : r as { ok: false; error: string };
    }

    /**
     * Reset `run` as `plan` says (vscimpb91): every level of its stack goes;
     * it follows `plan.processAfter` from its first position, or no process;
     * the plan's chat variables are cleared; the reset is journalled. The
     * open markers are the caller's to drop.
     */
    resetRun(plan: ProcessResetPlan, source: ChangeSource, todo?: TodoProcessKey): ProcessChangeResult {
        if (!this.quest) { return { ok: false, error: 'no quest is active; runs belong to a quest' }; }
        const result = this.onTarget(plan.run, todo, () => {
            this.loadSlot();
            const refusedReset = this.problemRefusal(true);
            if (refusedReset) { return refusedReset; }
            // Reset Process starts the process again on the same todo: the entry stays, at the first position.
            if (plan.processAfter) {
                try {
                    ChatVariablesStore.instance.withRun(plan.run, () => {
                        for (const v of plan.variables) { ChatVariablesStore.instance.set(v.name, '', source); }
                    });
                } catch { /* not initialised */ }
                this.rawLevels = [{ ...EMPTY_PROCESS_STATE }];
                this.rawState = this.rawLevels[0];
                return this.applyLoaded({ process: plan.processAfter }, source);
            }
            // Reset Run: the todo carries the process no more (its entry goes); the todo stays.
            const cleared = this.writeLevels(this.state, [{ ...EMPTY_PROCESS_STATE }], source);
            if (!cleared.ok) { return cleared; }
            // The plan's chat variables go first: setting the process again presets `process-subject` with the
            // run's name (vscimpb156), so a Reset Process starts like a new run; a Reset Run sets no process.
            try {
                ChatVariablesStore.instance.withRun(plan.run, () => {
                    for (const v of plan.variables) { ChatVariablesStore.instance.set(v.name, '', source); }
                });
            } catch { /* not initialised */ }
            if (!plan.processAfter) { return cleared; }
            return this.apply({ process: plan.processAfter }, source);
        });
        if (!result.ok) { return result; }
        this.journalReset(plan);
        this.reload();
        return { ok: true, state: plan.run === this.run ? this.state : (result as { state: ProcessState }).state };
    }

    /** A reset goes to the quest's Q&A journal (best effort). */
    private journalReset(plan: ProcessResetPlan): void {
        try {
            const quests = WsPaths.ai('quests');
            if (!quests) { return; }
            appendProcessDecision(processResetJournalEntry(plan), { quest: this.quest, questFolder: path.join(quests, this.quest), run: plan.run });
        } catch { /* the journal is a record, not a participant */ }
    }

    /** The sessions runs of the quest use (`<session>@<run>`, src/utils/runSessions.ts), by name. */
    runSessions(runs: readonly string[]): string[] {
        if (!this.quest) { return []; }
        try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const memory = (require('../services/memory-service.js') as typeof import('../services/memory-service')).TwoTierMemoryService.instance;
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const sessions = (require('../services/agentSdkSessionStore.js') as typeof import('../services/agentSdkSessionStore'));
            return sessionsOfRuns(sessions.listSessions(memory.agentSdkSessionsFolder(this.quest)).map((r) => r.name), runs);
        } catch {
            return [];
        }
    }

    /** Delete the sessions of runs completely (file, conversation, storage); answers their names. */
    deleteRunSessions(runs: readonly string[]): string[] {
        const names = this.runSessions(runs);
        if (!names.length) { return []; }
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const memory = (require('../services/memory-service.js') as typeof import('../services/memory-service')).TwoTierMemoryService.instance;
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { discardSessionCompletely } = require('../services/temporarySessions.js') as typeof import('../services/temporarySessions');
        const folder = memory.agentSdkSessionsFolder(this.quest);
        for (const name of names) { discardSessionCompletely(folder, this.quest, name); }
        return names;
    }

    /**
     * Delete lanes of the quest (a standard one is refused, and so is a lane a todo's process in progress runs in —
     * `laneInUse`: reset or finish that process first); a deleted current lane leaves this window on `default`.
     */
    deleteRuns(runs: readonly string[]): { ok: true; deleted: string[] } | { ok: false; error: string; code?: string; todos?: string[] } {
        if (!this.quest) { return { ok: false, error: 'no quest is active; runs belong to a quest' }; }
        const names = runs.map(normalizeRun);
        const standard = names.filter(isStandardRun);
        if (standard.length) { return { ok: false, error: `${standard.map((n) => `"${n}"`).join(', ')} ${standard.length === 1 ? 'is a standard run' : 'are standard runs'} and cannot be deleted; nothing was deleted` }; }
        const missing = names.filter((n) => !this.hasLane(n));
        if (missing.length) { return { ok: false, error: `the quest ${this.quest} has no run ${missing.map((m) => `"${m}"`).join(', ')}; nothing was deleted` }; }
        const inUse = listTodoProcesses(this.quest).filter((r) => names.includes(r.run) && r.levels[0]?.completed !== true);
        if (inUse.length) {
            return {
                ok: false, code: 'laneInUse', todos: inUse.map((r) => r.todoId),
                error: `${[...new Set(inUse.map((r) => `"${r.run}"`))].join(', ')} ${inUse.length === 1 ? 'is' : 'are'} the lane of ${inUse.map((r) => `${r.todoId} (${r.process})`).join(', ')}, in progress: reset or finish that process first; nothing was deleted`,
            };
        }
        // A lane with unfinished queue items stays: they would bring it back, and they may still be wanted.
        const open = names.map((n) => [n, ProcessStateStore.laneQueue?.openItems(n) ?? 0] as const).filter(([, count]) => count > 0);
        if (open.length) {
            return {
                ok: false, code: 'laneHasItems',
                error: `${open.map(([n, count]) => `"${n}" has ${count} unfinished queue item${count === 1 ? '' : 's'}`).join(', ')}: send, move or remove them first; nothing was deleted`,
            };
        }
        for (const n of names) {
            this.createdLanes.delete(n);
            // Its finished queue items and its queue settings go with it: either would make it a lane again.
            try { ProcessStateStore.laneQueue?.removeRun(n); } catch { /* no queue */ }
            // Its chat-variable set goes with it.
            try { ChatVariablesStore.instance.deleteRunSet(n); } catch { /* not initialised */ }
            // A release lane's notification names go with it (08_cex8).
            const release = parseReleaseRunName(n);
            if (release) {
                try {
                    // eslint-disable-next-line @typescript-eslint/no-require-imports
                    (require('../services/notificationStore') as typeof import('../services/notificationStore')).notificationStore()?.removeRelease(`${release.product}@${release.version}`);
                } catch { /* the store is not set up: the next clean-up removes them */ }
            }
        }
        if (names.includes(this.run)) { void this.context.workspaceState?.update(runStateKey(this.quest), DEFAULT_RUN); }
        this.reload();
        return { ok: true, deleted: names };
    }

    /**
     * Do `fn` on `run` instead of the window's run (a tool naming a run, a
     * queued Proceed of another run): its reads and moves go to that run's
     * file; the window's run is back afterwards. Synchronous, so nothing else
     * sees the swap. An unknown run is refused before `fn` runs.
     */
    withRun<T extends ProcessChangeResult | object>(run: string | undefined, fn: () => T): T | { ok: false; error: string } {
        const name = normalizeRun(run);
        if (name === this.run) { return fn(); }
        if (!this.quest) { return { ok: false, error: 'no quest is active; runs belong to a quest' }; }
        if (!this.hasLane(name)) { return { ok: false, error: `the quest ${this.quest} has no run "${name}"`, ...this.knownRuns() }; }
        return this.onSlot(name, this.resolveSlot(name), fn);
    }

    /**
     * Do `fn` on todo process `key` (a marker moving its todo's entry, a Proceed of a todo shown nowhere): its reads
     * and moves go to that entry, in its lane; the window's own is back afterwards. Refused when the todo carries no
     * such process.
     */
    withTodoProcess<T extends ProcessChangeResult | object>(key: TodoProcessKey, fn: () => T): T | { ok: false; error: string } {
        if (!this.quest) { return { ok: false, error: 'no quest is active; processes run on its todos' }; }
        const record = readTodoProcess({ ...key, quest: key.quest || this.quest });
        if (!record) { return { ok: false, error: `the todo ${key.todoId} carries no process ${key.process}${key.owner ? ` of ${key.owner}` : ''}` }; }
        if (sameTodoProcess(record, this.slot)) { this.loadSlot(); return fn(); }
        return this.onSlot(record.run, keyOf(record), fn);
    }

    /** `fn` with the store on lane `run` showing `slot`; synchronous, so nothing else sees the swap. */
    private onSlot<T>(run: string, slot: TodoProcessKey | undefined, fn: () => T): T {
        const own = { run: this.run, slot: this.slot };
        this.run = normalizeRun(run);
        this.slot = slot;
        this.loadSlot();
        try {
            // The lane's chat variables too (its conditions read them).
            let chat: ChatVariablesStore | undefined;
            try { chat = ChatVariablesStore.instance; } catch { chat = undefined; }
            return chat ? chat.withRun(this.run, fn) : fn();
        } finally {
            this.run = own.run;
            this.slot = own.slot;
            this.reload();
        }
    }

    /** `fn` on todo process `todo` when one is named, else on lane `run`'s shown one. */
    private onTarget<T extends ProcessChangeResult | object>(run: string, todo: TodoProcessKey | undefined, fn: () => T): T | { ok: false; error: string } {
        return todo ? this.withTodoProcess(todo, fn) : this.withRun(run, fn);
    }

    private knownRuns(): { runs: string[] } {
        return { runs: this.lanes() };
    }

    /** The current definition, when the quest has a process and it is valid. */
    currentDefinition(): ProcessDefinition | null {
        return this.entry(this.rawState.process)?.definition ?? null;
    }

    /** The quest's state — the top level of its stack — repaired against its definition when that was edited since. */
    get state(): ProcessState {
        const def = this.currentDefinition();
        // A position the changed definition no longer has is shown as it is (`positionUnknown`), not repaired.
        return def && !this.entryProblem ? normalizeState(this.rawState, def) : this.rawState;
    }

    /**
     * What is wrong with the shown todo process against the definitions as they are now (02b_rcy1d; definitions are
     * versioned by git history, nothing migrates an entry): `positionUnknown` — moved only by `apply`
     * (tomAi_setProcessState, the view's selects) or a reset; `flowDefinitionMissing` — read-only, every write refused.
     */
    get entryProblem(): EntryProblem | undefined {
        if (!this.slot) { return undefined; }
        return stackProblem(this.rawState.process, this.rawState, this.entry(this.rawState.process)?.definition ?? undefined);
    }

    /**
     * Every todo process of the quest with a problem (the PROCESS view's list): `positionUnknown`,
     * `flowStatusUnknown`, `flowDefinitionMissing` (utils/processEntryProblems.ts).
     */
    todoProcessProblems(): Array<{ todoId: string; process: string; owner?: string; code: string; message: string }> {
        const out: Array<{ todoId: string; process: string; owner?: string; code: string; message: string }> = [];
        for (const { todoId, entry } of listTodoProcessEntries(this.quest)) {
            const e = this.entry(entry.process);
            const problem = entryProblem(entry, e?.facet, e?.definition);
            if (problem) { out.push({ todoId, process: entry.process, ...(entry.owner ? { owner: entry.owner } : {}), code: problem.code, message: problem.message }); }
        }
        return out;
    }

    /** The refusal of a write to the shown todo process for its problem; `positionUnknown` passes when `setOrReset`. */
    private problemRefusal(setOrReset: boolean): { ok: false; error: string } | undefined {
        const p = this.entryProblem;
        if (!p || (p.code === 'positionUnknown' && setOrReset)) { return undefined; }
        return { ok: false, error: `${p.code}: ${p.message}` };
    }

    /** The quest's process stack, bottom first (the quest's own process), each level repaired against its definition. */
    get levels(): ProcessState[] {
        return this.rawLevels.map((l) => {
            const def = this.entry(l.process)?.definition;
            return def ? normalizeState(l, def) : l;
        });
    }

    /** The index of the running (top) level: 0 for the quest's own process. */
    get levelIndex(): number {
        return this.rawLevels.length - 1;
    }

    /**
     * Start a subprocess or a branch from the running step (processStack.ts):
     * only a process the position lists, as that kind; the new level starts at
     * the process's first position and the step below waits. The depth
     * confirmation is the caller's (startNeedsConfirmation).
     */
    startNested(kind: NestedKind, processId: string, followUp: NestedFollowUp, source: ChangeSource, inputs: Record<string, string> = {}): ProcessChangeResult {
        if (!this.quest) { return { ok: false, error: 'no quest is active; the process state belongs to a quest' }; }
        this.loadSlot();
        const refusedNest = this.problemRefusal(false);
        if (refusedNest) { return refusedNest; }
        const levels = this.levels;
        // Nothing nests on `default`: it runs no process (a quest that still holds one there from before is migrated).
        if (this.run === DEFAULT_RUN) { return { ok: false, error: DEFAULT_RUN_NO_PROCESS }; }
        const check = checkNestedStart(levels, this.definitions(), kind, processId);
        if (!check.ok) { return check; }
        const before = topLevel(levels);
        const pushed = pushNestedLevel(levels, check.def, kind, followUp, new Date(), inputs);
        // The new level starts at its first position — past what its conditions leave out.
        const start = pushed[pushed.length - 1];
        pushed[pushed.length - 1] = passExcluded(check.def, { ...EMPTY_PROCESS_STATE }, start, this.conditionOptions(start));
        return this.writeLevels(before, pushed, source);
    }

    /**
     * Abort the running subprocess or branch (confirmed by the user): the
     * level goes, its position is written to the quest's Q&A journal,
     * and the step below goes on with the follow-up chosen at the start.
     */
    abortNested(source: ChangeSource): ProcessChangeResult {
        return this.endTop('aborted', source);
    }

    private endTop(outcome: 'finished' | 'aborted', source: ChangeSource, levels: ProcessState[] = this.levels): ProcessChangeResult {
        if (!this.quest) { return { ok: false, error: 'no quest is active; the process state belongs to a quest' }; }
        this.loadSlot();
        const refusedEnd = this.problemRefusal(false);
        if (refusedEnd) { return refusedEnd; }
        const ended = endNestedLevel(levels, this.definitions(), outcome);
        if ('error' in ended) { return { ok: false, error: ended.error }; }
        if (outcome === 'aborted') { this.journalAbort(ended.ended, ended.parentBefore); }
        return this.writeLevels(ended.ended, ended.levels, source);
    }

    /** CC-42: the aborted level's position goes to the quest's Q&A journal (best effort). */
    private journalAbort(ended: ProcessState, parent: ProcessState): void {
        try {
            const quests = WsPaths.ai('quests');
            if (!quests) { return; }
            const where = (l: ProcessState): string => {
                const def = this.entry(l.process)?.definition;
                return def ? positionText(def, l) : `${l.phase} › ${l.step}`;
            };
            const entry = abortedLevelJournalEntry(ended, where(ended), parent, where(parent));
            appendProcessDecision(entry, { quest: this.quest, questFolder: path.join(quests, this.quest), run: this.run });
        } catch { /* the journal is a record, not a participant */ }
    }

    /**
     * Write `levels` as the shown todo process's position (its todo re-read first): no todo carries the process yet
     * (one started on a lane by hand) — a todo of its own is created for it in the lane. Answers an error text.
     */
    private writeSlot(levels: ProcessState[], source: ChangeSource): string | undefined {
        const at = localMomentSeconds(new Date());
        const by = source === 'user' ? 'user' : source === 'agent' || source === 'anthropic' || source === 'localLlm' || source === 'mcp' ? 'agent' : 'tool';
        try {
            if (!this.slot) {
                const process = levels[0]?.process ?? '';
                if (!process) { return undefined; }
                // The variables the process declares start with what the lane held for them (set before it started).
                const variables: Record<string, string> = {};
                try {
                    for (const name of this.entry(process)?.definition?.runParameters ?? []) {
                        const v = ChatVariablesStore.instance.laneCustomOf(this.run, name);
                        if (v !== undefined) { variables[name] = v; }
                    }
                } catch { /* not initialised: none */ }
                this.slot = createProcessTodo(this.quest, { process, lane: this.run, levels, subject: this.startSubject, variables, now: new Date(), at, by });
            } else {
                this.slot = writeTodoProcess(this.slot, levels, { at, by });
            }
        } catch (e) {
            return (e as Error).message;
        }
        this.slotRecord = this.slot ? readTodoProcess(this.slot) : undefined;
        return undefined;
    }

    /** Write a stack whose top changed level (pushed or removed); the role follows the new top. */
    private writeLevels(before: ProcessState, levels: ProcessState[], source: ChangeSource): ProcessChangeResult {
        const error = this.writeSlot(levels, source);
        if (error) { return { ok: false, error }; }
        this.rawLevels = levels;
        this.rawState = topLevel(levels);
        // The new top's position names the role (a level started at its first step, or the step below going on).
        const role = currentRole(this.currentDefinition(), this.rawState);
        if (role && before !== this.rawState) {
            try {
                const chat = ChatVariablesStore.instance;
                if (chat.role !== role) { chat.set('role', role, source); }
            } catch { /* not initialised */ }
        }
        this.fire();
        return { ok: true, state: this.state };
    }

    /**
     * What a prompt sees: the position the current send runs for (a queued
     * Proceed prompt, processRunContext), else the quest's state. A Proceed
     * moves the quest on at once, so its prompt must not see the next step.
     */
    private viewed(): { def: ProcessDefinition | null; state: ProcessState; description: string } {
        const run = currentProcessRun();
        if (run && run.quest === this.quest) {
            const e = this.entry(run.state.process);
            const def = e?.definition ?? null;
            return { def, state: def ? normalizeState(run.state, def) : run.state, description: e?.description ?? '' };
        }
        return { def: this.currentDefinition(), state: this.state, description: this.processDescription() };
    }

    /**
     * The process chat variables, for the position a prompt runs for, with the
     * running level's inputs (`input.<name>`) and the outputs its subprocesses
     * handed back (`sub.<process>.<name>`).
     */
    variables(): Record<ProcessVariableKey, string> & Record<string, string> {
        const v = this.viewed();
        // `run`: the run the prompt runs for (a queued Proceed's), else the window's.
        const run = this.viewedRun();
        return { ...processVariableValues(v.def, v.state, v.description, run), ...ioVariables(v.state), ...originVariables(v.state), run };
    }

    /** The run a prompt runs for: a queued Proceed's (while it is sent), else the window's. */
    viewedRun(): string {
        const run = currentProcessRun();
        return run && run.quest === this.quest ? normalizeRun(run.run) : this.run;
    }

    /**
     * The `${process-context}` block for the system prompt; `''` without a
     * process. With a stack, the *Parent processes* list comes first; at a
     * position that lists processes, how the agent may suggest one.
     */
    contextBlock(): string {
        const v = this.viewed();
        const run = currentProcessRun();
        const block = processContextBlock(v.def, v.state, v.description, !!run?.proceedId && run.quest === this.quest, this.conditionOptions(v.state), this.viewedRun(), this.subjectOf(this.viewedRun()));
        if (!block) { return block; }
        const parents = parentProcessLines(this.levels, (l) => this.positionOf(l));
        return [...(parents.length ? [...parents, ''] : []), block, ...this.suggestionLines(v.def, v.state)].join('\n');
    }

    /** The context block of the level at `index` (0 the bottom): its own position, no run context. */
    levelContextBlock(index: number): string {
        const level = this.levels[index];
        if (!level) { return ''; }
        const e = this.entry(level.process);
        return processContextBlock(e?.definition ?? null, level, e?.description ?? '', false, {}, this.run);
    }

    private positionOf(level: ProcessState): string {
        const def = this.entry(level.process)?.definition;
        return def ? positionText(def, level) : [level.phase, level.step].filter(Boolean).join(' › ');
    }

    /** At a position that lists processes: what may be started, and how the agent suggests (never starts) one. */
    private suggestionLines(def: ProcessDefinition | null, state: ProcessState): string[] {
        const lists = positionProcessLists(def, state);
        if (!lists.subprocesses.length && !lists.branches.length) { return []; }
        const names = [...lists.subprocesses.map((e) => `\`${e.process}\` (subprocess)`), ...lists.branches.map((e) => `\`${e.process}\` (branch)`)];
        const lines = ['', `This step lists processes that may be started from it: ${names.join(', ')}. If the step's work shows one is needed, suggest it — with your reason, and optionally the follow-up you recommend — as the LAST thing of the step with \`tomAi_suggestSubprocess\` (the candidates: \`tomAi_listSubprocessCandidates\`). Never in the middle of the step, and never start or abort one yourself: the user decides when the step's queue items are done.`];
        if (state.suggestions?.length) {
            lines.push(`Suggested so far: ${state.suggestions.map((x) => `\`${x.process}\` (${x.kind}) — ${x.reason}`).join('; ')}.`);
        }
        return lines;
    }

    /**
     * The session of the step that started the running level, when that level
     * names none (CC-44): the nearest level below with a session, else none.
     */
    inheritedSession(): ProcessSession | null {
        const levels = this.levels;
        for (let i = levels.length - 2; i >= 0; i--) {
            const def = this.entry(levels[i].process)?.definition ?? null;
            const spec = effectiveSession(def, levels[i], this.run);
            if (spec) { return spec; }
        }
        return null;
    }

    /**
     * Store the agent's suggestions on the running position (merged; a
     * process suggested again replaces its earlier suggestion). Nothing starts.
     */
    suggest(input: readonly SuggestionInput[], source: ChangeSource): ProcessChangeResult {
        if (!this.quest) { return { ok: false, error: 'no quest is active; the process state belongs to a quest' }; }
        this.loadSlot();
        const refusedSuggest = this.problemRefusal(false);
        if (refusedSuggest) { return refusedSuggest; }
        const before = this.state;
        const checked = checkSuggestions(this.currentDefinition(), before, input);
        if (!checked.ok) { return checked; }
        return this.commit(before, { ...before, suggestions: mergeSuggestions(before.suggestions, checked.suggestions) }, source);
    }

    /** The step's queue run finished with suggestions: its move waits for the user's choice. */
    holdForSuggestions(move: { kind: ProcessMoveKind; level?: ProcessLevel; label: string }, source: ChangeSource): ProcessChangeResult {
        if (!this.quest) { return { ok: false, error: 'no quest or workspace' }; }
        this.loadSlot();
        const before = this.state;
        return this.commit(before, { ...before, suggestionsDue: { kind: move.kind, ...(move.level ? { level: move.level } : {}), label: move.label } }, source);
    }

    /**
     * The user dismissed the suggestions: they go, and a move that waited for
     * them (the step's run had finished) is made now.
     */
    dismissSuggestions(source: ChangeSource): ProcessChangeResult {
        if (!this.quest) { return { ok: false, error: 'no quest or workspace' }; }
        this.loadSlot();
        const before = this.state;
        if (!before.suggestions?.length && !before.suggestionsDue) { return { ok: true, state: before }; }
        const due = before.suggestionsDue;
        const { suggestions: _s, suggestionsDue: _d, ...cleared } = before;
        const result = this.commit(before, cleared, source);
        if (!result.ok || !due) { return result; }
        return this.move(due.kind, due.level, source);
    }

    /** While a queued Proceed prompt is sent: the role its position names (`''` when none); otherwise undefined. */
    runRole(): string | undefined {
        const run = currentProcessRun();
        if (!run || run.quest !== this.quest) { return undefined; }
        const v = this.viewed();
        return currentRole(v.def, v.state);
    }

    /**
     * Where lane `run` of the active quest is, read from the todo process it shows — no swap, no reload, no change
     * event (the queue editor reads every lane's while it builds its state): the process, the position as text, the
     * role its step names, its process chat variables and its todo. A lane without a todo process reads as the empty
     * state. With `todo`, that todo process's instead of the lane's.
     */
    runOverview(run: string, todo?: TodoProcessKey): { run: string; process: string; position: string; role: string; variables: Record<string, string>; todoId: string } {
        const name = normalizeRun(run);
        // A named todo process (a queue item's): that one, else the one the lane shows.
        const key = todo ?? (name === this.run ? this.slot : this.resolveSlot(name));
        const record = key ? (sameTodoProcess(key, this.slot) && this.slotRecord ? this.slotRecord : readTodoProcess(key)) : undefined;
        const levels = record ? record.levels : [{ ...EMPTY_PROCESS_STATE }];
        const raw = topLevel(levels);
        const e = this.entry(raw.process);
        const def = e?.definition ?? null;
        const state = def ? normalizeState(raw, def) : raw;
        return {
            run: name,
            process: state.process,
            position: state.process ? (def ? positionText(def, state) : [state.phase, state.step].filter(Boolean).join(' › ')) : '',
            role: currentRole(def, state),
            variables: { ...processVariableValues(def, state, e?.description ?? '', name), ...ioVariables(state), ...originVariables(state), run: name },
            todoId: record?.todoId ?? '',
        };
    }

    /** The current process's Markdown description; `''` when none. */
    processDescription(): string {
        return this.entry(this.rawState.process)?.description ?? '';
    }

    /**
     * What `when:` conditions are decided with: the chat variables (custom
     * ones by name), and `input.<name>` from the level's inputs.
     */
    conditionOptions(state: ProcessState = this.state): ConditionOptions {
        let values: Record<string, string> = {};
        try { values = ChatVariablesStore.instance.toTemplateValues(); } catch { /* not initialised: no variable is set */ }
        // The other processes: a decision offers the follow-ups whose target exists (vscimpb47).
        return { lookup: conditionLookup(values, state), processOf: (id) => this.entry(id)?.definition ?? undefined };
    }

    /** The moves the PROCESS view's action bar offers at the current position. */
    moves(): ProcessMove[] {
        // No move from a position the definition no longer has, nor on a process that is gone.
        if (this.entryProblem) { return []; }
        return availableMoves(this.currentDefinition(), this.state, this.conditionOptions());
    }

    /**
     * The agent judged the condition of the running phase or step not to hold
     * (tomAi_setProcessState `leaveOut`): recorded on the position; when the
     * step's Proceed run ends, the process leaves the phase or step out
     * instead of moving on through it. Without a running Proceed it is left
     * out at once. Refused where nothing has a condition to judge.
     */
    leaveOut(reason: string, running: boolean, source: ChangeSource): ProcessChangeResult {
        if (!this.quest) { return { ok: false, error: 'no quest is active; the process state belongs to a quest' }; }
        this.loadSlot();
        const refusedLeave = this.problemRefusal(false);
        if (refusedLeave) { return refusedLeave; }
        const judged = judgedLevelAt(this.currentDefinition(), this.state, this.conditionOptions().lookup);
        if (!judged) { return { ok: false, error: 'nothing at the current position has a condition for the agent to judge (a `when:` with `judge:`, or a variable that is not set)' }; }
        const why = reason.trim() || 'its condition does not hold';
        const marked = this.commit(this.state, { ...this.state, leaveOut: { level: judged.level, reason: why } }, source);
        if (!marked.ok || running) { return marked; }
        return this.move('leave-out', judged.level, source);
    }

    /** The move of `kind` (and `level`; for a follow-up its `key`, else the first) offered now, if any. */
    findMove(kind: ProcessMoveKind, level?: ProcessLevel, key?: string): ProcessMove | undefined {
        return this.moves().find((m) => m.kind === kind && (m.level ?? undefined) === (level ?? undefined)
            && (key === undefined || (m.followUp?.key ?? m.key) === key));
    }

    /**
     * Make a move of the action bar. It is looked up again at the current
     * position, so a view showing an outdated state cannot move the quest
     * somewhere the process does not lead from here.
     */
    move(kind: ProcessMoveKind, level: ProcessLevel | undefined, source: ChangeSource, followUp?: { key?: string; resolve?: (text: string) => string }): ProcessChangeResult {
        if (!this.quest) { return { ok: false, error: 'no quest is active; the process state belongs to a quest' }; }
        this.loadSlot();
        const refusedMove = this.problemRefusal(false);
        if (refusedMove) { return refusedMove; }
        // The agent judged the step's condition not to hold: its Proceed run ends by leaving it out.
        if (kind === 'proceed' && this.state.leaveOut) { kind = 'leave-out'; level = this.state.leaveOut.level; }
        const move = this.findMove(kind, level, followUp?.key);
        if (!move) { return { ok: false, error: `"${kind}${level ? ` ${level}` : ''}" is not possible at the current position` }; }
        if (move.kind === 'back-phase' || move.kind === 'phase-start') {
            const from = this.state;
            const moved = this.commit(from, move.target, source);
            if (moved.ok) { this.journalMove(backPhaseJournalEntry, move.label, from, moved.state); }
            return moved;
        }
        if (move.kind !== 'follow-up') { return this.commit(this.state, move.target, source); }
        // A switch to a follow-up process: its call context resolved now, the carried variables' values recorded.
        // Not on `default`, which runs no process: there the follow-up is started in a run of its own.
        if (defaultRunRefusesProcess(this.run, move.target.process) && move.target.process !== this.state.process) {
            return { ok: false, error: DEFAULT_RUN_NO_PROCESS };
        }
        const before = this.state;
        const lookup = this.conditionOptions().lookup ?? (() => undefined);
        const target = completeFollowUpSwitch(move, followUp?.resolve ?? ((text) => text), lookup);
        const result = this.commit(before, target, source);
        if (result.ok) { this.journalFollowUp(before, result.state); }
        return result;
    }

    /**
     * The agent's choice at a decision step in `judge` mode (tomAi_setProcessState
     * `decide`, vscimpb95): `choice` names a target by its label or its `to`.
     * Inside the step's Proceed run it is recorded and taken when the run ends;
     * otherwise the process jumps at once. Refused where the running step is no
     * decision step or names no such target.
     */
    decide(choice: string, reason: string, running: boolean, source: ChangeSource): ProcessChangeResult {
        if (!this.quest) { return { ok: false, error: 'no quest is active; the process state belongs to a quest' }; }
        this.loadSlot();
        const refusedDecide = this.problemRefusal(false);
        if (refusedDecide) { return refusedDecide; }
        const def = this.currentDefinition();
        const at = decisionStepAt(def, this.state);
        if (!def || !at) { return { ok: false, error: 'the running step is no decision step: `decide` chooses the target of a decision step' }; }
        const index = decisionTargetIndex(def, at.phase.id, at.spec, choice);
        if (index < 0) {
            return { ok: false, error: `the decision step ${at.step.id} has no target "${choice}"; its targets: ${at.spec.targets.map((t) => `"${decisionTargetLabel(def, at.phase.id, t)}" (${t.to})`).join(', ')}` };
        }
        const why = reason.trim();
        if (this.state.decision) { return this.move('jump', undefined, source, { key: `target:${index}` }); }
        const marked = this.commit(this.state, { ...this.state, decide: { target: index, reason: why } }, source);
        if (!marked.ok || running) { return marked; }
        return this.move('proceed', undefined, source);
    }

    /** Jumps decision steps made go to the quest's Q&A journal (best effort). */
    private journalJumps(process: string, jumps: ProcessJumpRecord[]): void {
        try {
            const quests = WsPaths.ai('quests');
            if (!quests) { return; }
            for (const r of jumps) {
                appendProcessDecision(jumpJournalEntry(r, process, this.run), { quest: this.quest, questFolder: path.join(quests, this.quest), run: this.run });
            }
        } catch { /* the journal is a record, not a participant */ }
    }

    /** A move back to the start of the previous phase goes to the quest's Q&A journal (best effort). */
    private journalMove(entryOf: typeof backPhaseJournalEntry, label: string, from: ProcessState, to: ProcessState): void {
        try {
            const quests = WsPaths.ai('quests');
            if (!quests) { return; }
            const def = this.entry(to.process)?.definition;
            const where = (l: ProcessState): string => (def ? positionText(def, l) : `${l.phase} › ${l.step}`);
            appendProcessDecision(entryOf(label, from, where(from), to, where(to), this.run), { quest: this.quest, questFolder: path.join(quests, this.quest), run: this.run });
        } catch { /* the journal is a record, not a participant */ }
    }

    /** A switch to a follow-up process goes to the quest's Q&A journal (best effort). */
    private journalFollowUp(from: ProcessState, to: ProcessState): void {
        try {
            const quests = WsPaths.ai('quests');
            if (!quests) { return; }
            const where = (l: ProcessState): string => {
                const def = this.entry(l.process)?.definition;
                return def ? positionText(def, l) : `${l.phase} › ${l.step}`;
            };
            const entry = followUpJournalEntry(from, where(from), to, where(to), this.run);
            appendProcessDecision(entry, { quest: this.quest, questFolder: path.join(quests, this.quest), run: this.run });
        } catch { /* the journal is a record, not a participant */ }
    }

    /** The role the current step names; `''` when none. */
    currentRole(): string {
        return currentRole(this.currentDefinition(), this.state);
    }

    /**
     * Change the quest's state (the PROCESS panel, `tomAi_setProcessState`).
     * Written to the quest's state file; a move to another step or sub-step
     * sets the `role` chat variable to the role it names.
     */
    apply(change: ProcessChange, source: ChangeSource): ProcessChangeResult {
        if (!this.quest) { return { ok: false, error: 'no quest is active; the process state belongs to a quest' }; }
        this.loadSlot();
        const refusedSet = this.problemRefusal(true);
        if (refusedSet) { return refusedSet; }
        return this.applyLoaded(change, source);
    }

    /** {@link apply} on the stack as it is loaded now (Reset Process starts from an empty one on the same todo). */
    private applyLoaded(change: ProcessChange, source: ChangeSource): ProcessChangeResult {
        let before = this.state;
        // The `default` run runs no process: starting or switching to one there is refused (a follow-up process
        // too); a process runs in a run of its own (createRun). Clearing it (`process: ''`) stays possible.
        if (change.process !== undefined && change.process !== before.process && defaultRunRefusesProcess(this.run, change.process)) {
            return { ok: false, error: DEFAULT_RUN_NO_PROCESS };
        }
        if (change.outputs !== undefined) {
            const set = setLevelOutputs(this.currentDefinition(), before, change.outputs);
            if (!set.ok) { return set; }
            before = set.state;
            const { outputs: _outputs, ...rest } = change;
            // Only outputs: they are written and nothing moves.
            if (Object.keys(rest).length === 0) { return this.commit(this.state, before, source); }
            change = rest;
        }
        const result = applyProcessChange(before, this.definitions(), change);
        if (!result.ok) { return result; }
        // A process started from its beginning (no position named) starts past what its conditions leave out.
        const started = change.process !== undefined && change.process !== '' && change.process !== before.process;
        if (started && change.phase === undefined && change.step === undefined && change.substep === undefined) {
            const def = this.entry(change.process!)?.definition;
            if (def) { result.state = passExcluded(def, { ...EMPTY_PROCESS_STATE }, result.state, this.conditionOptions(result.state)); }
        }
        const { nestedEnded: _ended, ...next } = result.state;
        // Another process for the quest leaves every level of the stack: it is the quest's process now.
        let written: ProcessChangeResult;
        if (change.process !== undefined && change.process !== before.process && this.rawLevels.length > 1) {
            delete next.nested;
            written = this.writeLevels(before, [next], source);
        } else {
            if (before.nested && next.process === before.process) { next.nested = before.nested; }
            written = this.commit(before, next, source);
        }
        // A process set on the run that declares `process-subject`: the run's name, unless it has a subject (vscimpb156).
        if (written.ok && started) {
            const preset = presetProcessSubject(this.entry(change.process!)?.definition, this.run, this.subjectOf(this.run));
            if (preset !== undefined) { this.writeSubject(this.run, preset, source); }
        }
        return written;
    }

    /** Write run `run`'s `process-subject` chat variable (vscimpb156). */
    private writeSubject(run: string, subject: string, source: ChangeSource): void {
        try {
            ChatVariablesStore.instance.withRun(run, () => ChatVariablesStore.instance.set(PROCESS_SUBJECT_VARIABLE, subject, source));
        } catch { /* not initialised: no chat variables to write */ }
    }

    /**
     * Step an iteration forward or back (the PROCESS panel's −/+). Forward
     * starts the next iteration, so what is inside it restarts.
     */
    stepIteration(level: ProcessLevel, delta: number, source: ChangeSource): ProcessChangeResult {
        const def = this.currentDefinition();
        if (!this.quest || !def) { return { ok: false, error: 'no process is set for the active quest' }; }
        this.loadSlot();
        const refusedIteration = this.problemRefusal(false);
        if (refusedIteration) { return refusedIteration; }
        const before = this.state;
        try {
            return this.commit(before, changeIteration(before, def, level, delta), source);
        } catch (e) {
            return { ok: false, error: (e as Error).message };
        }
    }

    private commit(before: ProcessState, next: ProcessState, source: ChangeSource): ProcessChangeResult {
        // A move to another position leaves the step's suggestions behind (they belong to the step).
        if (!samePosition(before, next) && (next.suggestions || next.suggestionsDue || next.leaveOut || next.decide)) {
            const { suggestions: _s, suggestionsDue: _d, leaveOut: _l, decide: _c, ...rest } = next;
            next = rest;
        }
        // Every change passes here, so the step it leaves is recorded once, in one place.
        const result: ProcessChangeResult = { ok: true, state: trackStepIterations(before, next) };
        // A subprocess or branch that finished its process ends: the step below goes on with its follow-up.
        if (result.state.nested && result.state.completed && this.rawLevels.length > 1) {
            // A subprocess hands its outputs back: every required one must be set (or have a default).
            const missing = result.state.nested.kind === 'subprocess' ? levelOutputs(this.entry(result.state.process)?.definition ?? null, result.state).missing : [];
            if (missing.length) {
                return { ok: false, error: `the subprocess ${result.state.process} cannot finish: its required output(s) ${missing.map((n) => `"${n}"`).join(', ')} are not set — set them with tomAi_setProcessState {outputs: {…}} first` };
            }
            return this.endTop('finished', source, [...this.levels.slice(0, -1), result.state]);
        }
        const error = this.writeSlot([...this.rawLevels.slice(0, -1), result.state], source);
        if (error) { return { ok: false, error }; }
        // The jumps a decision step made with this change go to the Q&A journal.
        const newJumps = (result.state.jumps ?? []).filter((r) => !(before.jumps ?? []).includes(r));
        if (newJumps.length) { this.journalJumps(result.state.process, newJumps); }
        this.rawState = result.state;
        this.rawLevels = [...this.rawLevels.slice(0, -1), result.state];
        const role = roleAfterMove(before, result.state, this.currentDefinition());
        if (role) {
            try {
                const chat = ChatVariablesStore.instance;
                if (chat.role !== role) { chat.set('role', role, source); }
            } catch { /* not initialised */ }
        }
        this.fire();
        return result;
    }

    // ----- definitions (the process editor) ---------------------------------

    private edit(action: (repo: ProcessRepository) => RepositoryResult): RepositoryResult {
        const repo = this.repo();
        if (!repo) { return { ok: false, error: 'no workspace folder is open' }; }
        const result = action(repo);
        this.reload();
        return result;
    }

    create(id: string, name?: string, template?: ProcessTemplate): RepositoryResult { return this.edit((r) => r.create(id, name, template)); }

    copy(fromId: string, toId: string): RepositoryResult { return this.edit((r) => r.copy(fromId, toId)); }

    save(def: ProcessDefinition, description: string): RepositoryResult { return this.edit((r) => r.save(def, description)); }
    /** Write process `id`'s flow facet (and its description when given). */
    saveFlow(id: string, flowText: string, description?: string): RepositoryResult { return this.edit((r) => r.saveFlow(id, flowText, description)); }
}

/** A memento in memory (a context without workspace state: tests). */
function memoryMemento(): FocusMemento {
    const values = new Map<string, unknown>();
    return { get: <T>(key: string) => values.get(key) as T | undefined, update: (key, value) => { values.set(key, value); } };
}

/** A record's key. */
function keyOf(r: TodoProcessKey): TodoProcessKey {
    return { quest: r.quest, todoId: r.todoId, process: r.process, ...(r.owner ? { owner: r.owner } : {}) };
}

/** One lane of a quest as {@link ProcessStateStore.runs} lists it, with the todo process it shows. */
export interface ProcessLaneEntry {
    run: string;
    /** When a todo process of the lane last moved (ISO); null when none did. */
    changed: string | null;
    process: string;
    position: string;
    levels: number;
    current: boolean;
    /** How many todo processes run in the lane. */
    todos: number;
    /** The todo whose process the lane shows. */
    todoId?: string;
    subject?: string;
}

/** The window's current run of `quest` (workspace state: per window, kept across a reload). */
function runStateKey(quest: string): string {
    return `tomAi.processRun.${quest}`;
}

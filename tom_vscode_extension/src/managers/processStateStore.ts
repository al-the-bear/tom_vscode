/**
 * ProcessStateStore — the process the active quest follows and where it is.
 *
 * Definitions come from `_ai/processes/<id>/` and the state from
 * `_ai/quests/<quest>/config/process-state.<quest>.yaml` (src/utils/processRepository.ts):
 * the state belongs to the quest, so it is the same in every window and on
 * every machine, and switching the quest switches it. The store follows the
 * `quest` chat variable, watches both kinds of files (another window, an MCP
 * client or a hand edit may change them), and supplies the process chat
 * variables (`process`, `phase`, `step`, `substep`, their iterations and
 * descriptions) to ChatVariablesStore as read-only values.
 *
 * Moving to another step or sub-step also sets the `role` chat variable to the
 * role that step names, so the role description in the system prompt follows
 * the process.
 *
 * Runs (vscimpb29, src/utils/processRuns.ts): a quest may hold several process
 * positions, each a run with a state file of its own. The window works on one
 * run at a time — its current run, kept per window and quest (`default` until
 * another is selected) and offered as the `run` chat variable; every read and
 * move goes to that run's file. {@link withRun} works on another run for one
 * call (a tool naming a run, a queued Proceed of another run).
 */

import * as vscode from 'vscode';

import { ChatVariablesStore, type ChangeSource } from './chatVariablesStore';
import { WsPaths } from '../utils/workspacePaths';
import { ProcessRepository, type ProcessEntry, type ProcessTemplate, type RepositoryResult } from '../utils/processRepository';
import { currentProcessRun } from '../services/processRunContext';
import { movedToRunOf } from '../utils/defaultRunMigration';
import { DEFAULT_RUN, DEFAULT_RUN_NO_PROCESS, defaultRunRefusesProcess, isStandardRun, normalizeRun, runNameError } from '../utils/processRuns';
import { sessionsOfRuns } from '../utils/runSessions';
import type { ProcessRunEntry } from '../utils/processRepository';
import * as fs from 'fs';
import * as path from 'path';
import { appendProcessDecision } from '../services/qaJournal';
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
    /** The run this window works on (DEFAULT_RUN unless another was selected for the quest). */
    private run = DEFAULT_RUN;
    private readonly context: vscode.ExtensionContext;
    private rawState: ProcessState = { ...EMPTY_PROCESS_STATE };
    /** The quest's process stack, bottom first; its top is `rawState`. */
    private rawLevels: ProcessState[] = [{ ...EMPTY_PROCESS_STATE }];

    private constructor(context: vscode.ExtensionContext) {
        this.context = context;
        context.subscriptions.push(this._onDidChange);
        this.reload();
        const chat = ChatVariablesStore.instance;
        context.subscriptions.push(chat.registerDerivedVariables({ values: () => this.variables() }));
        context.subscriptions.push(chat.onDidChange((e) => {
            if (e.key === 'quest') { this.reload(); }
        }));
        const ws = WsPaths.wsRoot;
        if (ws) {
            const ai = WsPaths.aiFolder;
            for (const glob of [`${ai}/processes/**`, `${ai}/quests/*/config/process-state.*.yaml`]) {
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

    /** Re-read definitions and the active quest's state, then tell listeners. */
    reload(): void {
        const repo = this.repo();
        this.entries = repo ? repo.list() : [];
        try { this.quest = ChatVariablesStore.instance.quest; } catch { this.quest = ''; }
        // The window's run of this quest; a run deleted meanwhile (another window) falls back to `default`.
        const chosen = normalizeRun(this.context.workspaceState?.get<string>(runStateKey(this.quest)));
        this.run = repo && this.quest && repo.hasRun(this.quest, chosen) ? chosen : DEFAULT_RUN;
        // The migration moved `default`'s process into a run (vscimpb122): a window on `default` follows it, once.
        if (repo && this.quest && this.run === DEFAULT_RUN) {
            const moved = this.movedToRun(repo);
            if (moved) {
                this.run = moved;
                void this.context.workspaceState?.update(runStateKey(this.quest), moved);
                void this.context.workspaceState?.update(movedSeenKey(this.quest), moved);
            }
        }
        // The run's own custom chat variables (its run parameters) are the ones read and written now.
        try { ChatVariablesStore.instance.setWindowRun(this.run); } catch { /* not initialised */ }
        this.rawLevels = repo ? repo.readStateStack(this.quest, this.run).levels : [{ ...EMPTY_PROCESS_STATE }];
        this.rawState = topLevel(this.rawLevels);
        this.fire();
    }

    /** The run `default`'s process was moved to, when this window has not followed it yet and it still exists. */
    private movedToRun(repo: ProcessRepository): string | undefined {
        let text = '';
        try { text = fs.readFileSync(repo.stateFile(this.quest, DEFAULT_RUN), 'utf8'); } catch { return undefined; }
        const moved = movedToRunOf(text);
        if (!moved || !repo.hasRun(this.quest, moved)) { return undefined; }
        return this.context.workspaceState?.get<string>(movedSeenKey(this.quest)) === moved ? undefined : moved;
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

    /** The quest's runs, the last changed first, each with its process and position. */
    runs(): Array<ProcessRunEntry & { process: string; position: string; levels: number; current: boolean; subject?: string }> {
        const repo = this.repo();
        if (!repo || !this.quest) { return []; }
        return repo.listRuns(this.quest).map((r) => {
            const levels = repo.readStateStack(this.quest, r.run).levels;
            const top = topLevel(levels);
            const subject = this.subjectOf(r.run);
            return { ...r, process: top.process, position: top.process ? this.positionOf(top) : '', levels: levels.length, current: r.run === this.run, ...(subject ? { subject } : {}) };
        });
    }

    /**
     * The runs of the quest whose process waits at a decision for the user
     * (the top level's `decision`), each with its process and position
     * (USER NOTIFICATIONS, vscimpb170).
     */
    decisionWaitingRuns(): Array<{ run: string; process: string; position: string }> {
        const repo = this.repo();
        if (!repo || !this.quest) { return []; }
        const out: Array<{ run: string; process: string; position: string }> = [];
        for (const r of repo.listRuns(this.quest)) {
            const top = topLevel(repo.readStateStack(this.quest, r.run).levels);
            if (top.process && top.decision && !top.completed) { out.push({ run: r.run, process: top.process, position: this.positionOf(top) }); }
        }
        return out;
    }

    /** What run `run` (default: the window's) works on: its `process-subject` chat variable, undefined when unset (vscimpb118). */
    subjectOf(run: string = this.run): string | undefined {
        try { return ChatVariablesStore.instance.customOf(run, PROCESS_SUBJECT_VARIABLE)?.trim() || undefined; } catch { return undefined; }
    }

    /** Work on `run` in this window from now on (it must exist; `default` always does). */
    selectRun(run: string): ProcessChangeResult {
        const repo = this.repo();
        if (!repo || !this.quest) { return { ok: false, error: 'no quest is active; runs belong to a quest' }; }
        const name = normalizeRun(run);
        if (!repo.hasRun(this.quest, name)) { return { ok: false, error: `the quest ${this.quest} has no run "${name}"`, ...this.knownRuns(repo) }; }
        void this.context.workspaceState?.update(runStateKey(this.quest), name);
        this.reload();
        return { ok: true, state: this.state };
    }

    /**
     * A new run of the quest: its state file, at the first position of
     * `process` when given (any process, also another than the other runs'),
     * else with no process yet. Selected in this window unless `select` is false.
     */
    createRun(run: string, process: string | undefined, source: ChangeSource, select = true, subject?: string, opts: { releaseStart?: boolean } = {}): ProcessChangeResult {
        const repo = this.repo();
        if (!repo || !this.quest) { return { ok: false, error: 'no quest is active; runs belong to a quest' }; }
        // A release lane (`rel-…`) only by the release start's own call (opts.releaseStart).
        const error = runNameError(run, opts);
        if (error) { return { ok: false, error }; }
        if (repo.hasRun(this.quest, run)) { return { ok: false, error: `the quest ${this.quest} has a run "${run}" already` }; }
        // A subject is a run parameter: only for a process that declares it (vscimpb156).
        const subjectRefused = processSubjectRefusal(process ? this.entry(process)?.definition : undefined, process, subject);
        if (subjectRefused) { return { ok: false, error: subjectRefused }; }
        repo.writeStateStack(this.quest, [{ ...EMPTY_PROCESS_STATE }], run);
        if (process) {
            // Setting the process presets `process-subject` with the run's name (apply); a subject given replaces it.
            const set = this.withRun(run, () => this.apply({ process }, source));
            if (!set.ok) { repo.deleteRun(this.quest, run); return set; }
            if (subject !== undefined && subject.trim()) { this.writeSubject(run, subject.trim(), source); }
        }
        // A new run has its default session at once: default@<run>, based on default@default (vscimpb151).
        try { ProcessStateStore.runCreatedHook?.(this.quest, run); } catch { /* the run stands; the session is made when first needed */ }
        return select ? this.selectRun(run) : { ok: true, state: repo.readState(this.quest, run) };
    }

    /** Called after a run is created (extension.ts: creates the run's default session). */
    static runCreatedHook: ((quest: string, run: string) => void) | undefined;

    /**
     * What a reset of `mode` would clear in `run` (default the window's;
     * vscimpb91, utils/processReset.ts). `markers`: the run's open
     * process-move markers, counted by the caller (the queue holds them).
     */
    resetPlan(mode: ProcessResetMode, run: string | undefined, markers: number): ProcessResetPlan | { ok: false; error: string } {
        if (!this.quest) { return { ok: false, error: 'no quest is active; runs belong to a quest' }; }
        const name = normalizeRun(run ?? this.run);
        const r = this.withRun(name, () => {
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
    resetRun(plan: ProcessResetPlan, source: ChangeSource): ProcessChangeResult {
        const repo = this.repo();
        if (!repo || !this.quest) { return { ok: false, error: 'no quest is active; runs belong to a quest' }; }
        const result = this.withRun(plan.run, () => {
            const cleared = this.writeLevels(repo, this.state, [{ ...EMPTY_PROCESS_STATE }], source);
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

    /** Delete runs of the quest (`default` is refused); a deleted current run leaves this window on `default`. */
    deleteRuns(runs: readonly string[]): { ok: true; deleted: string[] } | { ok: false; error: string } {
        const repo = this.repo();
        if (!repo || !this.quest) { return { ok: false, error: 'no quest is active; runs belong to a quest' }; }
        const names = runs.map(normalizeRun);
        const standard = names.filter(isStandardRun);
        if (standard.length) { return { ok: false, error: `${standard.map((n) => `"${n}"`).join(', ')} ${standard.length === 1 ? 'is a standard run' : 'are standard runs'} and cannot be deleted; nothing was deleted` }; }
        const missing = names.filter((n) => !repo.hasRun(this.quest, n));
        if (missing.length) { return { ok: false, error: `the quest ${this.quest} has no run ${missing.map((m) => `"${m}"`).join(', ')}; nothing was deleted` }; }
        for (const n of names) {
            repo.deleteRun(this.quest, n);
            // Its chat-variable set goes with it.
            try { ChatVariablesStore.instance.deleteRunSet(n); } catch { /* not initialised */ }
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
        const repo = this.repo();
        if (!repo || !this.quest) { return { ok: false, error: 'no quest is active; runs belong to a quest' }; }
        if (!repo.hasRun(this.quest, name)) { return { ok: false, error: `the quest ${this.quest} has no run "${name}"`, ...this.knownRuns(repo) }; }
        const own = this.run;
        this.run = name;
        this.rawLevels = repo.readStateStack(this.quest, name).levels;
        this.rawState = topLevel(this.rawLevels);
        try {
            // The run's chat variables too (its conditions read them).
            let chat: ChatVariablesStore | undefined;
            try { chat = ChatVariablesStore.instance; } catch { chat = undefined; }
            return chat ? chat.withRun(name, fn) : fn();
        } finally {
            this.run = own;
            this.reload();
        }
    }

    private knownRuns(repo: ProcessRepository): { runs: string[] } {
        return { runs: repo.listRuns(this.quest).map((r) => r.run) };
    }

    /** The current definition, when the quest has a process and it is valid. */
    currentDefinition(): ProcessDefinition | null {
        return this.entry(this.rawState.process)?.definition ?? null;
    }

    /** The quest's state — the top level of its stack — repaired against its definition when that was edited since. */
    get state(): ProcessState {
        const def = this.currentDefinition();
        return def ? normalizeState(this.rawState, def) : this.rawState;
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
        const repo = this.repo();
        if (!repo) { return { ok: false, error: 'no workspace folder is open' }; }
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
        return this.writeLevels(repo, before, pushed, source);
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
        const repo = this.repo();
        if (!repo) { return { ok: false, error: 'no workspace folder is open' }; }
        const ended = endNestedLevel(levels, this.definitions(), outcome);
        if ('error' in ended) { return { ok: false, error: ended.error }; }
        if (outcome === 'aborted') { this.journalAbort(ended.ended, ended.parentBefore); }
        return this.writeLevels(repo, ended.ended, ended.levels, source);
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

    /** Write a stack whose top changed level (pushed or removed); the role follows the new top. */
    private writeLevels(repo: ProcessRepository, before: ProcessState, levels: ProcessState[], source: ChangeSource): ProcessChangeResult {
        repo.writeStateStack(this.quest, levels, this.run);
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
        const repo = this.repo();
        if (!repo) { return { ok: false, error: 'no workspace folder is open' }; }
        const before = this.state;
        const checked = checkSuggestions(this.currentDefinition(), before, input);
        if (!checked.ok) { return checked; }
        return this.commit(repo, before, { ...before, suggestions: mergeSuggestions(before.suggestions, checked.suggestions) }, source);
    }

    /** The step's queue run finished with suggestions: its move waits for the user's choice. */
    holdForSuggestions(move: { kind: ProcessMoveKind; level?: ProcessLevel; label: string }, source: ChangeSource): ProcessChangeResult {
        const repo = this.repo();
        if (!this.quest || !repo) { return { ok: false, error: 'no quest or workspace' }; }
        const before = this.state;
        return this.commit(repo, before, { ...before, suggestionsDue: { kind: move.kind, ...(move.level ? { level: move.level } : {}), label: move.label } }, source);
    }

    /**
     * The user dismissed the suggestions: they go, and a move that waited for
     * them (the step's run had finished) is made now.
     */
    dismissSuggestions(source: ChangeSource): ProcessChangeResult {
        const repo = this.repo();
        if (!this.quest || !repo) { return { ok: false, error: 'no quest or workspace' }; }
        const before = this.state;
        if (!before.suggestions?.length && !before.suggestionsDue) { return { ok: true, state: before }; }
        const due = before.suggestionsDue;
        const { suggestions: _s, suggestionsDue: _d, ...cleared } = before;
        const result = this.commit(repo, before, cleared, source);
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
     * Where `run` of the active quest is, read from its state file — no swap,
     * no reload, no change event (the queue editor reads every run's while it
     * builds its state): the process, the position as text, the role its step
     * names, its process chat variables and its state file. A run the quest
     * does not have reads as the empty state.
     */
    runOverview(run: string): { run: string; process: string; position: string; role: string; variables: Record<string, string>; stateFile: string } {
        const name = normalizeRun(run);
        const repo = this.repo();
        const levels = repo && this.quest ? repo.readStateStack(this.quest, name).levels : [{ ...EMPTY_PROCESS_STATE }];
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
            stateFile: repo && this.quest ? repo.stateFile(this.quest, name) : '',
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
        const repo = this.repo();
        if (!repo) { return { ok: false, error: 'no workspace folder is open' }; }
        const judged = judgedLevelAt(this.currentDefinition(), this.state, this.conditionOptions().lookup);
        if (!judged) { return { ok: false, error: 'nothing at the current position has a condition for the agent to judge (a `when:` with `judge:`, or a variable that is not set)' }; }
        const why = reason.trim() || 'its condition does not hold';
        const marked = this.commit(repo, this.state, { ...this.state, leaveOut: { level: judged.level, reason: why } }, source);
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
        const repo = this.repo();
        if (!repo) { return { ok: false, error: 'no workspace folder is open' }; }
        // The agent judged the step's condition not to hold: its Proceed run ends by leaving it out.
        if (kind === 'proceed' && this.state.leaveOut) { kind = 'leave-out'; level = this.state.leaveOut.level; }
        const move = this.findMove(kind, level, followUp?.key);
        if (!move) { return { ok: false, error: `"${kind}${level ? ` ${level}` : ''}" is not possible at the current position` }; }
        if (move.kind === 'back-phase' || move.kind === 'phase-start') {
            const from = this.state;
            const moved = this.commit(repo, from, move.target, source);
            if (moved.ok) { this.journalMove(backPhaseJournalEntry, move.label, from, moved.state); }
            return moved;
        }
        if (move.kind !== 'follow-up') { return this.commit(repo, this.state, move.target, source); }
        // A switch to a follow-up process: its call context resolved now, the carried variables' values recorded.
        // Not on `default`, which runs no process: there the follow-up is started in a run of its own.
        if (defaultRunRefusesProcess(this.run, move.target.process) && move.target.process !== this.state.process) {
            return { ok: false, error: DEFAULT_RUN_NO_PROCESS };
        }
        const before = this.state;
        const lookup = this.conditionOptions().lookup ?? (() => undefined);
        const target = completeFollowUpSwitch(move, followUp?.resolve ?? ((text) => text), lookup);
        const result = this.commit(repo, before, target, source);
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
        const repo = this.repo();
        if (!repo) { return { ok: false, error: 'no workspace folder is open' }; }
        const def = this.currentDefinition();
        const at = decisionStepAt(def, this.state);
        if (!def || !at) { return { ok: false, error: 'the running step is no decision step: `decide` chooses the target of a decision step' }; }
        const index = decisionTargetIndex(def, at.phase.id, at.spec, choice);
        if (index < 0) {
            return { ok: false, error: `the decision step ${at.step.id} has no target "${choice}"; its targets: ${at.spec.targets.map((t) => `"${decisionTargetLabel(def, at.phase.id, t)}" (${t.to})`).join(', ')}` };
        }
        const why = reason.trim();
        if (this.state.decision) { return this.move('jump', undefined, source, { key: `target:${index}` }); }
        const marked = this.commit(repo, this.state, { ...this.state, decide: { target: index, reason: why } }, source);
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
        const repo = this.repo();
        if (!repo) { return { ok: false, error: 'no workspace folder is open' }; }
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
            if (Object.keys(rest).length === 0) { return this.commit(repo, this.state, before, source); }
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
            written = this.writeLevels(repo, before, [next], source);
        } else {
            if (before.nested && next.process === before.process) { next.nested = before.nested; }
            written = this.commit(repo, before, next, source);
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
        const repo = this.repo();
        if (!repo) { return { ok: false, error: 'no workspace folder is open' }; }
        const before = this.state;
        try {
            return this.commit(repo, before, changeIteration(before, def, level, delta), source);
        } catch (e) {
            return { ok: false, error: (e as Error).message };
        }
    }

    private commit(repo: ProcessRepository, before: ProcessState, next: ProcessState, source: ChangeSource): ProcessChangeResult {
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
        repo.writeState(this.quest, result.state, this.run);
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

/** The run this window followed after `default`'s process moved there (once per quest and window). */
function movedSeenKey(quest: string): string { return `tomAi.processRun.movedSeen.${quest}`; }

/** The window's current run of `quest` (workspace state: per window, kept across a reload). */
function runStateKey(quest: string): string {
    return `tomAi.processRun.${quest}`;
}

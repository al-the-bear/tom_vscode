/**
 * Process actions — what happens when the user uses the PROCESS view's action
 * bar. Proceed: the Proceed template (processActionPrompt.ts) is resolved for
 * the CURRENT position and the prompt is added to the prompt queue carrying
 * that position and a fresh Proceed run id, followed by a process-move marker
 * (src/utils/processMoveMarker.ts). Everything the step's prompts queue goes
 * in before the marker; when the queue reaches it with all of them sent, the
 * state moves on — or, at a decision point, stays marked as run. Until then
 * the step is running. Every other move only moves the state (and removes an
 * open marker), and so does Proceed at a user action (confirmed by the user in
 * the PROCESS view).
 *
 * The preview on the action page and the queued text come from the same
 * {@link buildProcessActionPrompt}, so what the page shows is what is queued.
 */

import * as vscode from 'vscode';

import type { TodoProcessKey } from '../managers/todoProcessPositions';
import { ProcessStateStore } from '../managers/processStateStore';
import type { ProcessRun } from './processRunContext';
import { DEFAULT_RUN, normalizeRun } from '../utils/processRuns';
import { PromptQueueManager } from '../managers/promptQueueManager';
import { loadSendToChatConfig } from '../utils/sendToChatConfig';
import { resolveVariables } from '../utils/variableResolver';
import { ensureSession } from './agentSdkSessionStore';
import { lookupProfile, type ProfileSection } from '../utils/sessionSpecs';
import { normalizeSessionMode } from '../utils/agentSdkSessions';
import { TwoTierMemoryService } from './memory-service';
import * as fs from 'fs';
import { buildAssistPrompt } from '../utils/assistPrompts';
import { liveAssistDeps } from './assistLiveDeps';
import {
    DECISION_HELPER_LABELS, decisionDialogButtons, decisionText, interpretDecisionPick, runDecisionHelper,
    type DecisionHelperDeps, type DecisionHelperUse,
} from './decisionHelpers';
import { WsPaths } from '../utils/workspacePaths';
import { listSource, type LayerAccess } from '../utils/layeredConfigEdit';
import { valueAt, type WritableConfigLayer } from '../utils/configLayerModel';
import { finishReviewRound, finishReviewUnavailable, type FinishReviewDeps, type FinishReviewOptions, type FinishReviewOutcome } from './finishReviewRound';
import type { WindowRequestHandlers } from './windowRequests';
import { finishReviewRoundRequest, takeProcessDecisionRequest, type RemoteProcessDeps, type RemoteProcessOutcome } from './remoteProcessRequests';
import { gateDecisionOptions, gateDecisionUnavailable, takeGateDecision, type GateDecisionDeps, type GateDecisionOutcome } from './gateDecision';
import { gateDecisionUse } from './gateJudge';
import {
    actionSession,
    decisionDialog,
    DEFAULT_PROCESS_ACTION_TEMPLATES,
    PROCESS_TEMPLATE_KINDS,
    processActionTemplate,
    processActionValues,
    type ProcessActionTemplates,
} from '../utils/processActionPrompt';
import { decisionAt, decisionStepAt, samePosition, userActionAt, type ProcessDefinition, type ProcessLevel, type ProcessMove, type ProcessMoveKind, type ProcessState } from '../utils/processDefinition';
import { positionText, reviewFileName } from '../utils/processActionPrompt';
import { markerText, newProceedId, openMarkerIds, type ProcessMoveSpec } from '../utils/processMoveMarker';
import { processResetConfirmation, processResetLines, type ProcessResetMode, type ProcessResetPlan } from '../utils/processReset';
import type { ChangeSource } from '../managers/chatVariablesStore';
import type { QueuedPrompt } from '../managers/promptQueueManager';

const templatesChanged = new vscode.EventEmitter<void>();
/** Fires after the templates were saved, so an open action page refreshes its preview. */
export const onDidChangeProcessActionTemplates: vscode.Event<void> = templatesChanged.event;

/** The configured template (left out: the default). */
export function configuredProcessActionTemplates(): ProcessActionTemplates {
    const raw = (loadSendToChatConfig()?.processActionTemplates ?? {}) as Record<string, unknown>;
    return typeof raw.proceed === 'string' ? { proceed: raw.proceed } : {};
}

/** The key path of a process action's template (a string per kind: it replaces across layers). */
export function processTemplatePath(kind: string): string[] { return ['processActionTemplates', kind]; }

/**
 * The templates as the editor shows them on `target`: the target layer's own
 * text where it sets one, else the effective one; per kind where it comes
 * from and what hides it.
 */
export function processTemplatesOnLayer(access: LayerAccess, target: WritableConfigLayer): { templates: ProcessActionTemplates; sources: Record<string, ReturnType<typeof listSource>> } {
    const layers = access.layers();
    const templates: ProcessActionTemplates = {};
    const sources: Record<string, ReturnType<typeof listSource>> = {};
    for (const kind of PROCESS_TEMPLATE_KINDS) {
        // The target's own text, else the text of the highest layer that sets one.
        const src = listSource(layers, target, processTemplatePath(kind));
        const from = src.source ? layers.find((l) => l.kind === src.source) : undefined;
        const v = from ? valueAt(from.content, processTemplatePath(kind)) : { set: false };
        if (v.set && typeof v.value === 'string') { templates[kind] = v.value; }
        sources[kind] = src;
    }
    return { templates, sources };
}

/**
 * Store the templates in `target`: a text equal to its default is dropped from
 * the layer when no other layer sets that kind (it follows later default
 * changes), else written, so the layer's choice wins over the layers below.
 */
export function saveProcessActionTemplatesTo(access: LayerAccess, target: WritableConfigLayer, templates: ProcessActionTemplates): void {
    const layers = access.layers();
    for (const kind of PROCESS_TEMPLATE_KINDS) {
        const text = templates[kind];
        if (typeof text !== 'string') { continue; }
        const path = processTemplatePath(kind);
        const others = layers.some((l) => l.kind !== target && l.kind !== 'defaults' && valueAt(l.content, path).set);
        const inTarget = layers.find((l) => l.kind === target);
        if (text === DEFAULT_PROCESS_ACTION_TEMPLATES[kind] && !others) {
            if (inTarget && valueAt(inTarget.content, path).set) { access.write(target, { op: 'remove', path }); }
        } else {
            access.write(target, { op: 'set', path, value: text });
        }
    }
    templatesChanged.fire();
}

/** The prompt Proceed queues with these custom instructions; `''` for another move or a template that resolves to nothing. */
export function buildProcessActionPrompt(
    store: ProcessStateStore,
    move: ProcessMove,
    customInstructions: string,
    templateOverride?: string,
    sessionOverride?: string,
): string {
    const def = store.currentDefinition();
    if (!def || move.kind !== 'proceed') { return ''; }
    const template = templateOverride ?? processActionTemplate('proceed', configuredProcessActionTemplates());
    if (!template.trim()) { return ''; }
    const values = processActionValues(def, store.state, move, customInstructions, store.processDescription());
    // `${session}`: the session the prompt is queued in (picked on the page or named by the process).
    values.session = actionSession(def, store.state, sessionOverride, store.inheritedSession?.(), store.currentRun).name;
    // `${finish-review-round}`: the Assist prompt a closing item shows the results with
    // (tomAi_askInMdBrowser + Finish review round). The review is the position this move leads to.
    const review = userActionAt(def, move.target) ? move.target : store.state;
    values['finish-review-round'] = buildAssistPrompt(loadSendToChatConfig()?.assistPrompts, 'finishReviewRound', {
        process: def.id,
        run: store.currentRun,
        step: positionText(def, review),
        resultsFile: 'the document this step produced',
        reviewFile: reviewFileName(review),
    });
    // `${gate-decision}`: the Assist prompt a gate's prompt ends with — for a gate the user decides its result shown
    // with the buttons of the decision after the gate (tomAi_askInMdBrowser + gateDecision); for an agent-decided
    // gate the result written and the turn ended, the judge deciding after it (03_cex6, services/gateJudge.ts).
    values['gate-decision'] = buildAssistPrompt(loadSendToChatConfig()?.assistPrompts, gateDecisionUse(def, store.state), {
        process: def.id,
        run: store.currentRun,
        step: positionText(def, store.state),
        resultsFile: 'the gate\'s result document',
    });
    return resolveVariables(template, { values }).trim();
}

/**
 * Make sure the session the process names exists: created from the
 * definition's spec when missing (its base first, plainly, when that is
 * missing too). A session picked on the page exists already.
 */
function ensureProcessSession(questId: string, spec: { name: string; basedOn?: string; mode?: string; profile?: string }): string | undefined {
    const folder = TwoTierMemoryService.instance.agentSdkSessionsFolder(questId || undefined);
    const section = loadSendToChatConfig()?.anthropic as ProfileSection | undefined;
    const made = ensureSession(
        folder,
        { name: spec.name, basedOn: spec.basedOn, mode: normalizeSessionMode(spec.mode), profile: spec.profile },
        (id) => lookupProfile(section, id),
    );
    return made.ok ? undefined : made.error;
}

export type ProcessActionResult =
    | { ok: true; queued: boolean; label: string }
    | { ok: false; error: string };

/** The refusal of a Proceed of a user's own step that nobody confirmed (a control item, another window's request). */
export const USER_STEP_REFUSAL = 'a user step: Proceed it in the PROCESS view';

/** Why a Proceed at `state` is refused: a user's own step nobody confirmed; undefined otherwise. */
export function userStepRefusal(def: ProcessDefinition, state: ProcessState, confirmed: boolean): string | undefined {
    return userActionAt(def, state) && !confirmed ? USER_STEP_REFUSAL : undefined;
}

/**
 * Confirm a move. Proceed: build the prompt of the current position, queue it
 * (carrying that position and a fresh Proceed run id, so it runs as that step)
 * and after it the process-move marker that moves the state once the step's
 * queued items are done. A step that queues no prompt (a user action) moves at
 * once. Any other move removes an open marker of the quest and moves the
 * state. Nothing changes when the move is no longer possible, and Proceed is
 * refused while the step still runs. A user's own step (a review, a user action) is moved only with
 * `opts.confirmed` — the caller asked the user ("confirm it is done": the PROCESS view, the run bar, a phone);
 * without it the move is refused ({@link USER_STEP_REFUSAL}), so no request or control item confirms one silently.
 */
export async function confirmProcessAction(
    kind: ProcessMoveKind,
    level: ProcessLevel | undefined,
    customInstructions: string,
    sessionOverride?: string,
    /** A `follow-up` option: which one (ProcessMove.followUp.key). */
    followUpKey?: string,
    /** The run to move (vscimpb89): default the window's. */
    run?: string,
    /** `confirmed`: the user confirmed a user's own step. */
    opts: { confirmed?: boolean } = {},
): Promise<ProcessActionResult> {
    const store = await ProcessStateStore.ready;
    const queue = PromptQueueManager.instance;
    // Everything up to the queue writes reads and moves the run's state: synchronous, inside the run.
    const plan = inRun(store, run, () => planProcessAction(store, kind, level, customInstructions, sessionOverride, followUpKey, opts.confirmed === true))
        ?? { ok: false as const, error: `the quest has no run "${run}"` };
    if (!('enqueue' in plan)) { return plan; }
    const { text, session, processRun, spec, label } = plan.enqueue;
    try {
        // Both deferred, then one kick: the prompt's send must not hold this
        // call (and the marker must be in the queue before anything it queues).
        // Both are the step's own work (process items): their todos reach the quest keeper as one what-changed prompt.
        await queue.enqueue({ originalText: text, ...(session ? { session } : {}), processRun, processItem: true, deferSend: true });
        await queue.enqueue({ originalText: markerText(spec), processRun, processMove: spec, processItem: true, deferSend: true });
    } catch (e) {
        return { ok: false, error: `the prompt could not be queued, the state did not move: ${(e as Error).message}` };
    }
    // sendNext starts only the runs whose auto-send is on (queue settings per run).
    void queue.sendNext();
    return { ok: true, queued: true, label };
}

/**
 * `fn` with the store on run `run` (synchronous only: the store's run is
 * restored when it returns); the window's run when `run` is not given or is
 * the window's. Undefined when the quest has no such run.
 */
export function inRun<T>(store: ProcessStateStore, run: string | undefined, fn: () => T): T | undefined {
    if (run === undefined || normalizeRun(run) === store.currentRun) { return fn(); }
    const r = store.withRun(run, () => ({ value: fn() }));
    return 'value' in r ? r.value : undefined;
}

type ProcessActionPlan = ProcessActionResult | {
    enqueue: { text: string; session?: string; processRun: ProcessRun; spec: ProcessMoveSpec; label: string };
};

/** The synchronous part of a move, on the store's run: make it, or say what to queue for a Proceed. */
function planProcessAction(
    store: ProcessStateStore,
    kind: ProcessMoveKind,
    level: ProcessLevel | undefined,
    customInstructions: string,
    sessionOverride: string | undefined,
    followUpKey: string | undefined,
    confirmed: boolean,
): ProcessActionPlan {
    // A position the changed definition no longer has, or a process that is gone (02b_rcy1d): nothing runs it.
    const problem = store.entryProblem;
    if (problem) { return { ok: false, error: `${problem.code}: ${problem.message}` }; }
    const move = store.findMove(kind, level, followUpKey);
    const def = store.currentDefinition();
    if (!move || !def) { return { ok: false, error: 'this move is no longer possible at the current position' }; }
    const queue = PromptQueueManager.instance;
    if (move.kind !== 'proceed') {
        // A follow-up's call context is resolved by the placeholder engine as the decision sees it.
        const moved = store.move(kind, level, 'user', move.kind === 'follow-up' ? { key: move.followUp?.key, resolve: (text) => resolveVariables(text) } : move.key ? { key: move.key } : undefined);
        if (moved.ok) { queue.dropProcessMoveMarkers(store.activeQuest, `${move.label} by hand`, store.currentRun, store.markerScope); }
        return moved.ok ? { ok: true, queued: false, label: move.label } : moved;
    }
    // Only the running level's step counts: a step below a subprocess may still have items queued,
    // and this level's first prompt goes in behind them (one level feeds the queue at a time).
    const running = queue.stepRunProgress(store.activeQuest, store.levelIndex, store.currentRun, store.markerScope);
    if (running) {
        return { ok: false, error: running.held
            ? 'an item of the running step failed: repeat the step or move on (Proceed in the PROCESS view)'
            : `the step is still running — ${running.left} item(s) left in the queue; the process moves to ${running.move.to} when they are done` };
    }
    const here = store.state;
    if (decisionAt(def, here, store.conditionOptions())) {
        return { ok: false, error: 'this is a decision: pick how the process goes on (repeat, go on, gate passed or failed) in the PROCESS view' };
    }
    const userStep = userStepRefusal(def, here, confirmed);
    if (userStep) { return { ok: false, error: userStep }; }
    const session = actionSession(def, here, sessionOverride, store.inheritedSession(), store.currentRun);
    // A user action is done by the user: confirming it queues nothing.
    // A decision step runs a prompt only when the agent judges it; auto and user steps decide at once.
    const deciding = decisionStepAt(def, here);
    const text = userActionAt(def, here) || (deciding && deciding.mode !== 'judge') ? '' : buildProcessActionPrompt(store, move, customInstructions, undefined, sessionOverride);
    if (!text) {
        const moved = store.move(kind, level, 'user');
        return moved.ok ? { ok: true, queued: false, label: move.label } : moved;
    }
    if (session.spec) {
        const error = ensureProcessSession(store.activeQuest, session.spec);
        if (error) { return { ok: false, error: `the session "${session.name}" could not be created: ${error}` }; }
    }
    // The prompt and its marker name the todo and the process: the marker moves that todo's entry.
    const todo = store.currentTodoProcess;
    const processRun: ProcessRun = {
        quest: store.activeQuest,
        ...(todo ? { todoId: todo.todoId, process: todo.process, ...(todo.owner ? { owner: todo.owner } : {}) } : {}),
        state: here, proceedId: newProceedId(), level: store.levelIndex, ...(store.currentRun !== DEFAULT_RUN ? { run: store.currentRun } : {}),
    };
    const spec: ProcessMoveSpec = { kind: move.kind, ...(move.level ? { level: move.level } : {}), label: move.label, to: positionText(def, move.target) };
    return { enqueue: { text, ...(session.name ? { session: session.name } : {}), processRun, spec, label: move.label } };
}

/**
 * What a process-move marker does when the queue reaches it with its step's
 * items done: make its move from the position it was queued at. When the
 * state has been moved elsewhere since, the marker has nothing left to do.
 */
export async function applyProcessMoveMarker(marker: QueuedPrompt): Promise<{ ok: true } | { ok: false; error: string }> {
    const store = await ProcessStateStore.ready;
    const run = marker.processRun;
    const spec = marker.processMove;
    if (!run || !spec) { return { ok: false, error: 'the marker names no move' }; }
    if (store.activeQuest !== run.quest) { return { ok: false, error: `the quest ${run.quest} is not this window's quest` }; }
    // The todo's process it was queued for, whichever lane or todo the window shows now (a marker queued before
    // processes ran on todos names none: the lane's).
    if (run.todoId && run.process) {
        return store.withTodoProcess({ quest: run.quest, todoId: run.todoId, process: run.process, ...(run.owner ? { owner: run.owner } : {}) }, () => applyMarkerToRun(store, run, spec));
    }
    return store.withRun(run.run, () => applyMarkerToRun(store, run, spec));
}


function applyMarkerToRun(store: ProcessStateStore, run: ProcessRun, spec: ProcessMoveSpec): { ok: true } | { ok: false; error: string } {
    const now = store.state;
    // Only the level it was queued for, while it is the running one: a step below a subprocess waits for it.
    if ((run.level ?? 0) !== store.levelIndex) { return { ok: true }; }
    if (now.decision || now.nestedEnded || !samePosition(now, run.state)) { return { ok: true }; }
    // The agent suggested processes at the end of the step (C-28): the move waits for the user's choice,
    // and the process branching editor opens now that the step's queue items are done.
    if (now.suggestions?.length) {
        const held = store.holdForSuggestions({ kind: spec.kind, ...(spec.level ? { level: spec.level } : {}), label: spec.label }, 'user');
        if (held.ok) { suggestionsDue(); }
        return held.ok ? { ok: true } : held;
    }
    const moved = store.move(spec.kind, spec.level, 'user');
    return moved.ok ? { ok: true } : moved;
}

let suggestionsDueHandler: () => void = () => undefined;

/** What happens when a step's suggestions are due: the extension opens the process branching editor. */
export function onSuggestionsDue(handler: () => void): void {
    suggestionsDueHandler = handler;
}

/** The running step's suggestions are due now (its run finished, or none was running when they came). */
export function suggestionsDue(): void {
    try { suggestionsDueHandler(); } catch { /* the page is a convenience: the view lists them too */ }
}

/** Let the queue's process-move markers move the process (called once at activation). */
export function installProcessMoveMarkers(): void {
    PromptQueueManager.instance.setProcessMoveHandler(applyProcessMoveMarker);
}

export type ProcessResetOutcome =
    | { ok: true; mode: ProcessResetMode; run: string; lines: string[]; markersRemoved: number; plan: ProcessResetPlan }
    | { ok: false; error: string; cancelled?: boolean };

/**
 * Reset a run (vscimpb91): the PROCESS view's Reset Run (`run`) and Reset
 * Process (`process`), and tomAi_resetProcess. `run`: the run to reset
 * (default the window's). With `confirm` the user is asked first, the dialog
 * naming what is reset; Cancel changes nothing. The run's open process-move
 * markers go with it (its prompts stay in the queue).
 */
export async function resetProcessRun(mode: ProcessResetMode, run?: string, opts: { confirm?: boolean; source?: ChangeSource; todo?: TodoProcessKey } = {}): Promise<ProcessResetOutcome> {
    const store = await ProcessStateStore.ready;
    let queue: PromptQueueManager | undefined;
    try { queue = PromptQueueManager.instance; } catch { queue = undefined; }
    const runName = normalizeRun(run ?? store.currentRun);
    // A named todo's process (tomAi_resetProcess), else the one the lane shows (the PROCESS view's buttons).
    const scope = opts.todo
        ? { todoId: opts.todo.todoId, process: opts.todo.process, ...(opts.todo.owner ? { owner: opts.todo.owner } : {}) }
        : inRun(store, runName, () => store.markerScope);
    const markers = queue ? openMarkerIds(queue.items, store.activeQuest, runName, scope).length : 0;
    const plan = store.resetPlan(mode, runName, markers, opts.todo);
    if ('ok' in plan) { return plan; }
    if (opts.confirm) {
        const dialog = processResetConfirmation(plan);
        const picked = await vscode.window.showWarningMessage(dialog.message, { modal: true, detail: dialog.detail }, dialog.confirm);
        if (picked !== dialog.confirm) { return { ok: false, error: 'cancelled', cancelled: true }; }
    }
    const result = store.resetRun(plan, opts.source ?? 'user', opts.todo);
    if (!result.ok) { return result; }
    const markersRemoved = queue ? queue.dropProcessMoveMarkers(store.activeQuest, `${mode === 'run' ? 'Reset Run' : 'Reset Process'}`, runName, scope) : 0;
    return { ok: true, mode, run: runName, lines: processResetLines(plan), markersRemoved, plan };
}

/** A held step: repeat it — the marker goes, and the action page queues the step again. */
export async function dropHeldStep(run?: string): Promise<void> {
    const store = await ProcessStateStore.ready;
    const where = inRun(store, run, () => ({ quest: store.activeQuest, run: store.currentRun, todo: store.markerScope }));
    if (!where) { return; }
    PromptQueueManager.instance.dropProcessMoveMarkers(where.quest, 'step repeated', where.run, where.todo);
}

/** A held step: move on — the marker goes and its move is made now (in `run`, default the window's). */
export async function moveOnFromHeldStep(run?: string): Promise<ProcessActionResult> {
    const store = await ProcessStateStore.ready;
    const queue = PromptQueueManager.instance;
    const where = inRun(store, run, () => ({ quest: store.activeQuest, level: store.levelIndex, run: store.currentRun, todo: store.markerScope }));
    if (!where) { return { ok: false, error: `the quest has no run "${run}"` }; }
    const running = queue.stepRunProgress(where.quest, where.level, where.run, where.todo);
    if (!running) { return { ok: false, error: 'no step of this quest is running' }; }
    const marker = queue.items.find((i) => i.id === running.markerId);
    queue.dropProcessMoveMarkers(where.quest, 'moved on past a failed step', where.run, where.todo);
    const result = marker ? await applyProcessMoveMarker(marker) : { ok: false as const, error: 'the marker is gone' };
    return result.ok ? { ok: true, queued: false, label: running.move.label } : result;
}

/** The decision `run` (default the window's) is at, if any. */
function decisionOf(store: ProcessStateStore, run?: string): ReturnType<typeof decisionDialog> | undefined {
    return inRun(store, run, () => {
        const def = store.currentDefinition();
        return def ? decisionDialog(def, store.state, store.conditionOptions()) : null;
    }) ?? undefined;
}

/**
 * The decision dialog of the PROCESS view: the options of the decision the
 * quest is at, one picked and made. Answers the label picked (undefined when
 * dismissed, or when the quest is at no decision) and what the move did.
 * `run`: the run whose decision it is (default the window's).
 */
export async function decideInDialog(context?: vscode.ExtensionContext, run?: string): Promise<{ picked?: string; result?: ProcessActionResult; helper?: DecisionHelperUse }> {
    const store = await ProcessStateStore.ready;
    const decide = decisionOf(store, run);
    if (!decide) { return {}; }
    // With the extension's context the dialog also offers the helpers (Grill me, Explain a decision).
    const labels = decide.options.map((o) => o.label);
    const buttons = context ? decisionDialogButtons(labels) : labels;
    const detail = context ? `${decide.detail} Grill me and Explain a decision give advice in a note; the decision stays yours and opens again.` : decide.detail;
    // It names the run when it is not `default`, so with several runs at a decision the user sees whose it is (vscimpb81).
    const runName = run ? normalizeRun(run) : store.currentRun;
    const message = runName && runName !== 'default' ? `Run ${runName}: ${decide.message}` : decide.message;
    const picked = await vscode.window.showInformationMessage(message, { modal: true, detail }, ...buttons);
    const pick = interpretDecisionPick(picked, decide.options);
    if (pick.kind === 'helper' && context) {
        void runDecisionHelper(liveDecisionHelperDeps(context), pick.use).then((outcome) => {
            if (!outcome.ok) { void vscode.window.showWarningMessage(`${DECISION_HELPER_LABELS[pick.use]}: ${outcome.error}`); }
        });
        return { helper: pick.use };
    }
    if (pick.kind !== 'option') { return {}; }
    return { picked: pick.option.label, result: await confirmProcessAction(pick.option.kind, pick.option.level, '', undefined, pick.option.followUp?.key ?? pick.option.key, run) };
}

/** Reopen the decision (the note's button, the end of a helper's turn); a failed move is reported. */
export async function reopenDecision(context: vscode.ExtensionContext, run?: string): Promise<void> {
    const { result } = await decideInDialog(context, run);
    if (result && !result.ok) { void vscode.window.showWarningMessage(`Process: ${result.error}`); }
}

/** The decision helpers' live collaborators: the shared assist deps, the process store, the dialog. */
export function liveDecisionHelperDeps(context: vscode.ExtensionContext): DecisionHelperDeps {
    const store = (): ProcessStateStore | undefined => ProcessStateStore.instance;
    const dialog = () => {
        const s = store();
        const def = s?.currentDefinition();
        return s && def ? { s, def, decide: decisionDialog(def, s.state, s.conditionOptions()) } : undefined;
    };
    return {
        ...liveAssistDeps(context),
        context: () => {
            const d = dialog();
            if (!d?.decide) { return undefined; }
            return { quest: d.s.activeQuest, process: d.def.id, position: positionText(d.def, d.s.state), decision: decisionText(d.decide.message, d.decide.options) };
        },
        questFolder: (quest) => WsPaths.ai('quests', quest) ?? '',
        ensureDir: (abs) => { fs.mkdirSync(abs, { recursive: true }); },
        reopenDecision: () => reopenDecision(context),
        isAtDecision: () => !!dialog()?.decide,
    };
}

/**
 * Finish review round's live collaborators: the process store, the queue, the decision dialog — all on `run`,
 * the run of the prompt that asked (vscimpb89; default the window's), whichever run the window shows.
 */
export function liveFinishReviewDeps(store: ProcessStateStore, context?: vscode.ExtensionContext, run?: string): FinishReviewDeps {
    const queue = (): PromptQueueManager | undefined => { try { return PromptQueueManager.instance; } catch { return undefined; } };
    return {
        definition: () => inRun(store, run, () => store.currentDefinition()) ?? null,
        state: () => inRun(store, run, () => store.state) ?? { ...store.state, process: '' },
        runningStepTarget: () => inRun(store, run, () => {
            const progress = queue()?.stepRunProgress(store.activeQuest, store.levelIndex, store.currentRun);
            const marker = progress ? queue()?.items.find((i) => i.id === progress.markerId) : undefined;
            const spec = marker?.processMove;
            return spec ? store.findMove(spec.kind, spec.level)?.target : undefined;
        }),
        completeRunningStep: async () => moveOnFromHeldStep(run),
        // Finish review round is the user's confirmation of the review.
        proceed: () => confirmProcessAction('proceed', undefined, '', undefined, undefined, run, { confirmed: true }),
        decide: async () => {
            const { picked, result } = await decideInDialog(context, run);
            if (result && !result.ok) { void vscode.window.showWarningMessage(`Process: ${result.error}`); }
            return picked;
        },
        decisionOptions: () => decisionOptionLabels(run),
        where: (state) => { const def = inRun(store, run, () => store.currentDefinition()); return def ? positionText(def, state) : ''; },
    };
}

/** The gate decision's live collaborators (vscimpb85), on `run` like Finish review round's. */
export function liveGateDecisionDeps(store: ProcessStateStore, run?: string): GateDecisionDeps {
    const review = liveFinishReviewDeps(store, undefined, run);
    return {
        definition: review.definition,
        state: review.state,
        conditions: () => inRun(store, run, () => store.conditionOptions()) ?? {},
        runningStepTarget: review.runningStepTarget,
        completeRunningStep: review.completeRunningStep,
        take: async (label) => {
            const taken = await takeDecisionOption(label, run);
            return taken.ok ? { ok: true } : taken;
        },
        where: review.where,
    };
}

/** Why the gate decision cannot be offered now in `run` (undefined: it can). */
export function gateDecisionUnavailableNow(run?: string): string | undefined {
    const store = ProcessStateStore.instance;
    return store ? gateDecisionUnavailable(liveGateDecisionDeps(store, run)) : 'the process store is not initialised';
}

/** The choices of the decision after the running gate (or of the gate's decision) in `run`, as Decide… shows them. */
export function gateDecisionOptionLabels(run?: string): string[] {
    const store = ProcessStateStore.instance;
    return store ? gateDecisionOptions(liveGateDecisionDeps(store, run)) : [];
}

/** A gate decision's click in `run`: end the gate's step, take the choice. */
export async function runGateDecision(label: string, run?: string): Promise<GateDecisionOutcome> {
    return takeGateDecision(liveGateDecisionDeps(await ProcessStateStore.ready, run), label);
}

/** Why Finish review round cannot be offered now in `run` (undefined: it can). */
export function finishReviewUnavailableNow(run?: string): string | undefined {
    const store = ProcessStateStore.instance;
    return store ? finishReviewUnavailable(liveFinishReviewDeps(store, undefined, run)) : 'the process store is not initialised';
}

/**
 * The Finish review round click, in `run` (the asking prompt's; default the window's). `{remote: true}`: a click
 * from a paired phone — a decision after the review is left open for the phone, no dialog opens.
 */
export async function runFinishReviewRound(context?: vscode.ExtensionContext, run?: string, opts: FinishReviewOptions = {}): Promise<FinishReviewOutcome> {
    return finishReviewRound(liveFinishReviewDeps(await ProcessStateStore.ready, context, run), opts);
}

/** The options of the decision `run` (default the window's) is at, as the Decide… dialog shows them ([] when at none). */
export function decisionOptionLabels(run?: string): string[] {
    const store = ProcessStateStore.instance;
    const decide = store ? decisionOf(store, run) : undefined;
    return decide ? decide.options.map((o) => o.label) : [];
}

/**
 * Take the decision's option `label` in `run` (default the window's) — what
 * picking it in the Decide… dialog does (an advice note's button). A decision
 * that has moved on, or no longer offers the option, is reported and nothing
 * is moved.
 */
export async function takeDecisionOption(label: string, run?: string, opts: { notify?: boolean } = {}): Promise<ProcessActionResult> {
    const store = await ProcessStateStore.ready;
    const decide = decisionOf(store, run);
    const option = decide?.options.find((o) => o.label === label);
    const result: ProcessActionResult = option
        ? await confirmProcessAction(option.kind, option.level, '', undefined, option.followUp?.key ?? option.key, run)
        : { ok: false, error: decide ? `the decision no longer offers "${label}"` : 'the process is not at a decision any more' };
    if (!result.ok && opts.notify !== false) { void vscode.window.showWarningMessage(`Process: ${result.error}`); }
    return result;
}

/** Why the decision of `run` (default the window's) cannot be reopened from a note now (undefined: it can). */
export function reopenDecisionUnavailableNow(run?: string): string | undefined {
    const store = ProcessStateStore.instance;
    if (!store) { return 'the quest has no process set'; }
    const def = inRun(store, run, () => store.currentDefinition());
    if (!def) { return run && inRun(store, run, () => true) === undefined ? `the quest has no run "${run}"` : 'the quest has no process set'; }
    return decisionOf(store, run) ? undefined : 'the process is not at a decision';
}

/** The position of `run` (default the window's) for people; '' without a process. */
function positionNow(store: ProcessStateStore, run?: string): string {
    return inRun(store, run, () => {
        const def = store.currentDefinition();
        return def ? positionText(def, store.state) : '';
    }) ?? '';
}

/** The live deps of a phone's process requests (services/remoteProcessRequests.ts): this window's store and moves. */
function liveRemoteProcessDeps(store: ProcessStateStore, context: vscode.ExtensionContext | undefined): RemoteProcessDeps {
    return {
        decisionUnavailable: (run) => reopenDecisionUnavailableNow(run),
        decisionOptions: (run) => decisionOptionLabels(run),
        takeDecision: async (label, run) => {
            const taken = await takeDecisionOption(label, run, { notify: false });
            return taken.ok ? { ok: true } : taken;
        },
        where: (run) => positionNow(store, run),
        reviewUnavailable: (run) => finishReviewUnavailableNow(run),
        finishReview: (run) => runFinishReviewRound(context, run, { remote: true }),
    };
}

/** `takeProcessDecision {run, label}` from a paired phone, carried out in this window. */
export async function takeProcessDecisionHere(run: string, label: string): Promise<RemoteProcessOutcome> {
    return takeProcessDecisionRequest(liveRemoteProcessDeps(await ProcessStateStore.ready, undefined), run, label);
}

/** `finishReviewRound {run}` from a paired phone, carried out in this window: a decision after it is left open. */
export async function finishReviewRoundHere(context: vscode.ExtensionContext | undefined, run: string): Promise<RemoteProcessOutcome> {
    return finishReviewRoundRequest(liveRemoteProcessDeps(await ProcessStateStore.ready, context), run);
}

/** The process buttons' window requests carried out in this window (registered with the window's request handlers). */
export function processActionRequestHandlers(context: vscode.ExtensionContext | undefined): Pick<WindowRequestHandlers, 'takeProcessDecision' | 'finishReviewRound'> {
    return {
        takeProcessDecision: (run, label) => takeProcessDecisionHere(run, label),
        finishReviewRound: (run) => finishReviewRoundHere(context, run),
    };
}

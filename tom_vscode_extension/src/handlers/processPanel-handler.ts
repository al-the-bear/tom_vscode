/**
 * PROCESS — the @TOM sidebar view showing where the active quest is in its
 * process: process, phase, step and sub-step (dropdowns), their iterations
 * (− / +), the role the step names, the post-gate todos, and each one's
 * description behind a `?` button. The action bar at the top offers the moves
 * the process allows from here. Proceed (the only one that runs anything)
 * opens the action page (processAction-handler.ts), which queues the prompt of
 * the current position and a process-move marker after it; the state moves
 * on — or, at a decision point, stays marked as run — when the queue reaches
 * the marker with the step's items done. Until then the view shows the step
 * running ("⏳ running — N items left", Proceed disabled); a failed item holds
 * the marker ("failed — see the queue"), and Proceed then offers to repeat the
 * step or move on. Setting the state by hand removes the marker. At a decision position (after a gate, a phase's end or a
 * repeatable level) Proceed opens the decision's options in a dialog — go on,
 * repeat, gate passed / failed — and the one picked moves the state. At a user action (a step the user does) Proceed instead asks
 * the user to confirm it is done, and only moves the state; Finish …, Repeat …, Gate passed / failed, Finish process,
 * Skip and Back only move the state, at once. Usually the agent moves the state
 * (`tomAi_setProcessState`); the view lets the user see it at a glance and set
 * it by hand. Everything goes through ProcessStateStore, which keeps the
 * quest's state file.
 *
 * A position that declares `documents:` (a review step's, vscimpb64) shows a
 * link per document: a `.md` file opens in the MD Browser, a process
 * definition in the process editor, any other file in its default editor.
 * The status button beside the process opens the Process status editor
 * (processStatus-handler.ts): the run, its files, and for a TomSpecs run the
 * spec root's status matrix, regenerated as the run moves.
 *
 * View: `tomAi.process` (between VS CODE NOTES and QUEST NOTES).
 * Assets: `media/processPanel/`.
 */

import { layoutWorkspaceFolder } from '../utils/workspaceLayout';
import { positionProcessLists, NESTED_FOLLOW_UP_LABELS } from '../utils/processStack';
import { ABORT_NESTED_COMMAND } from '../services/nestedProcessCommands';
import { openProcessBranchingEditor } from './processBranching-handler';
import { wireQuestHintMessages } from './questHint-handler';
import { queuedProcessRows, type QueuedProcessRow } from '../utils/processItem';
import * as vscode from 'vscode';
import { handleWorkTypeMessage, workTypeLineFor } from './workTypeLineHost';
import { registerGatedWebviewViewProvider } from './webviewViewGate';

import { ProcessStateStore } from '../managers/processStateStore';
import { ChatVariablesStore } from '../managers/chatVariablesStore';
import { loadWebviewHtml } from '../utils/webviewLoader';
import { conditionText, declaresProcessSubject, evaluateCondition, findPhase, findStep, phaseGraph, phaseSteps, type ConditionLookup, type ProcessChange, type ProcessConditional, type ProcessDefinition, type ProcessLevel, type ProcessMoveKind, type ProcessState } from '../utils/processDefinition';
import { decisionDialog, positionText, userActionConfirmation } from '../utils/processActionPrompt';
import { openProcessAction } from './processAction-handler';
import { confirmProcessAction, dropHeldStep, moveOnFromHeldStep, decideInDialog, resetProcessRun } from '../services/processActionService';
import { DEFAULT_RUN_NO_PROCESS, defaultRunRefusesProcess, isRunHidden } from '../utils/processRuns';
import { PromptQueueManager } from '../managers/promptQueueManager';
import { openProcessTemplateEditor } from './processTemplateEditor-handler';
import { openMarkdownBrowser } from './markdownBrowser-handler';
import { openProcessEditor } from './processEditor-handler';
import { PROCESS_STATUS_COMMAND } from './processStatus-handler';
import * as fs from 'fs';
import { documentLinks, documentLookup, positionDocuments, type DocumentLink } from '../utils/processDocuments';
import { openInMdBrowserImpl } from '../tools/md-browser-tools';
import { mdBrowserController } from './markdownBrowser-handler';
import { handleRunMessage, type RunActionResult, type RunStorePort, type RunUiPort } from '../services/processRunActions';
import { laneSettingsDialog } from './laneDialog';
import { todoProcessLight, type TodoProcessLight } from '../services/todoProcessLights';
import { laneItemsOfTodoProcess, type LightQueueItem } from '../utils/processLight';
import { findTodoById } from '../managers/questTodoManager';
import { readQuestProducts } from '../utils/questProducts';
import { WsPaths } from '../utils/workspacePaths';

export const PROCESS_VIEW_ID = 'tomAi.process';

/** The prompt queue, once it is initialised. */
/** Which of `runs` are hidden: each run's queue settings' `hidden`, else hidden by default (the standard runs). */
function hiddenRunsOf(runs: readonly string[], queue: PromptQueueManager | undefined): string[] {
    return [...new Set(runs)].filter((run) => isRunHidden(run, queue?.runQueueSettings(run).hidden));
}

function queueManager(): PromptQueueManager | undefined {
    try { return PromptQueueManager.instance; } catch { return undefined; }
}

class ProcessViewProvider implements vscode.WebviewViewProvider {
    private view?: vscode.WebviewView;
    private subscription?: vscode.Disposable;
    private queueSubscription?: vscode.Disposable;
    private chatSubscription?: vscode.Disposable;

    constructor(private readonly context: vscode.ExtensionContext) {}

    resolveWebviewView(webviewView: vscode.WebviewView): void {
        this.view = webviewView;
        const extensionUri = this.context.extensionUri;
        webviewView.webview.options = {
            enableScripts: true,
            localResourceRoots: [
                vscode.Uri.joinPath(extensionUri, 'media'),
                vscode.Uri.joinPath(extensionUri, 'node_modules', '@vscode', 'codicons', 'dist'),
                vscode.Uri.joinPath(extensionUri, 'node_modules', 'marked', 'lib'),
            ],
        };
        const asUri = (...parts: string[]): string => webviewView.webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, ...parts)).toString();
        webviewView.webview.html = loadWebviewHtml(webviewView.webview, 'processPanel', {
            init: {
                codiconsUri: asUri('node_modules', '@vscode', 'codicons', 'dist', 'codicon.css'),
                markedUri: asUri('node_modules', 'marked', 'lib', 'marked.umd.js'),
            },
        });
        webviewView.webview.onDidReceiveMessage((msg) => void this.handle(msg), undefined, this.context.subscriptions);
        // The "no quest is open" banner (media/shared/questHint.js).
        this.context.subscriptions.push(wireQuestHintMessages(webviewView.webview));
        webviewView.onDidChangeVisibility(() => { if (webviewView.visible) { this.send(); } });
        webviewView.onDidDispose(() => { this.subscription?.dispose(); this.queueSubscription?.dispose(); this.chatSubscription?.dispose(); this.view = undefined; });
        // `when:` conditions read chat variables: the moves change with them.
        try { this.chatSubscription = ChatVariablesStore.instance.onDidChange(() => this.send()); } catch { /* not initialised */ }
        // A running step's progress follows the queue.
        this.queueSubscription = queueManager()?.onDidChange(() => this.send());
        void ProcessStateStore.ready.then((store) => {
            this.subscription?.dispose();
            this.subscription = store.onDidChange(() => this.send());
            this.send();
        });
    }

    /** The todo processes process items drive, with their position from the todo's entry. */
    private queuedProcesses(queue: PromptQueueManager | undefined): QueuedProcessRow[] {
        if (!queue) { return []; }
        const service = queue.processService;
        const quest = ProcessStateStore.instance?.activeQuest ?? '';
        return queuedProcessRows(queue.items, (item) => {
            try {
                const stack = service.levels(item as never, quest);
                if (!stack) { return ''; }
                const top = stack.levels[stack.levels.length - 1];
                const def = ProcessStateStore.instance?.entry(top.process)?.definition;
                return def ? positionText(def, top) : [top.phase, top.step].filter(Boolean).join(' › ');
            } catch { return ''; }
        });
    }

    private send(): void {
        const store = ProcessStateStore.instance;
        if (!this.view || !store) { return; }
        let chatRole = '';
        try { chatRole = ChatVariablesStore.instance.role; } catch { /* not initialised */ }
        const state = store.state;
        const entry = store.entry(state.process);
        const queue = queueManager();
        // The queue may start after the view: subscribe once it is there.
        if (queue && !this.queueSubscription) { this.queueSubscription = queue.onDidChange(() => this.send()); }
        const run = queue?.stepRunProgress(store.activeQuest, store.levelIndex, store.currentRun, store.markerScope);
        const levels = store.levels;
        const lists = positionProcessLists(entry?.definition ?? null, state);
        const lights = store.todoProcesses().map((t) => ({ ...todoProcessLight(t), current: t.current, queuedBy: t.queuedBy ?? '' }));
        const focusLight = lights.find((l) => l.current);
        void this.view.webview.postMessage({
            type: 'state',
            quest: store.activeQuest,
            // The todo processes process items drive (04_cex4): read-only here, with a link to the item and Abort.
            queuedProcesses: this.queuedProcesses(queue),
            // The run this window works on, and how many the quest has (vscimpb29): the view names it when there are several.
            run: store.currentRun,
            // The run's work-type line (05_cex3): Todo, Queued prompt, Chat prompt with their pickers.
            workTypeLine: workTypeLineFor(store.currentRun) ?? null,
            // The todo picker (02b_rcy1b): every todo of the quest with a process, the one shown marked. The view shows
            // and moves that todo's process; Decide…, Skip, Back, Leave out and Reset act on its entry.
            todo: store.currentTodoProcess ?? null,
            // What is wrong with todo processes against the definitions as they are now (02b_rcy1d): the shown one's,
            // and every todo's of the quest (a status the facet no longer has, a step the definition no longer has, a
            // process that is gone — read-only).
            problem: store.entryProblem ?? null,
            problems: store.todoProcessProblems(),
            // The picker (02b_rcy3): every todo process in progress (and the shown one), grouped by lane by the view,
            // each with its light and its position text.
            todos: lights.filter((l) => !l.completed || l.current).map((l) => ({
                todoId: l.ref.todoId, process: l.ref.process, owner: l.ref.owner ?? '', title: l.title, run: l.ref.run, position: l.position,
                completed: l.completed, current: l.current, queuedBy: l.queuedBy, light: l.light, text: l.text, detail: l.detail,
                product: productOf(store.activeQuest, l.ref.todoId),
            })),
            // The quest's products: the picker narrows the todos to one (01b_rcy4's quest/product picker, the view's quest).
            products: questProductsOf(store.activeQuest),
            // The focus (02b_rcy3): the todo the view shows in detail — followed or pinned — with its light.
            focus: focusLight ? {
                todoId: focusLight.ref.todoId, title: focusLight.title, quest: store.activeQuest, product: productOf(store.activeQuest, focusLight.ref.todoId),
                process: focusLight.ref.process, owner: focusLight.ref.owner ?? '', run: focusLight.ref.run, pinned: store.focusPinned,
                light: focusLight.light, text: focusLight.text, detail: focusLight.detail, position: focusLight.position,
            } : null,
            // The lane part: the focus process's items in its lane; none queued, none shown (its next step waits for Proceed).
            lane: focusLight ? lanePart(focusLight, (queue?.items ?? []) as unknown as readonly LightQueueItem[]) : null,
            // The run list at the top: the last changed first, the current one marked (vscimpb42).
            runs: store.runs().map((r) => ({ run: r.run, process: r.process, position: r.position, changed: r.changed, current: r.current, subject: r.subject ?? '' })),
            // The hidden runs (02_cex1, as the Prompt Queue reads them): the view leaves them out of the run list and the
            // todo picker until its Hidden runs button is pressed; release lanes are left out by the view itself.
            hiddenRuns: hiddenRunsOf([...store.runs().map((r) => r.run), ...lights.map((l) => l.ref.run)], queue),
            // What this run works on (vscimpb118): its `process-subject` chat variable; whether the process declares it.
            subject: store.subjectOf() ?? '',
            subjectDeclared: declaresProcessSubject(entry?.definition),
            // Every level of the quest's process stack, bottom first (the running one is the last).
            levels: levels.map((l, i) => {
                const def = store.entry(l.process)?.definition ?? null;
                return {
                    index: i,
                    process: l.process,
                    name: def?.name || l.process,
                    kind: l.nested?.kind ?? 'process',
                    position: def ? positionText(def, l) : [l.phase, l.step].filter(Boolean).join(' › '),
                    followUp: l.nested ? NESTED_FOLLOW_UP_LABELS[l.nested.followUp] : '',
                    startedAt: l.nested?.startedAt ?? '',
                    inputs: l.inputs ?? {},
                    outputs: l.outputs ?? {},
                    subOutputs: l.subOutputs ?? {},
                    running: i === levels.length - 1,
                };
            }),
            // The documents the position puts in front of the user (vscimpb64): one link each.
            documents: this.documents(),
            // What the running step lists to start (the Your turn box's button).
            startable: lists.subprocesses.length + lists.branches.length,
            // A state-only process (a flow facet alone) runs no prompts: it is no process a run follows.
            processes: store.list().filter((e) => e.kind !== 'flow').map((e) => ({ id: e.id, name: e.definition?.name || e.id, valid: !!e.definition })),
            state,
            definition: entry?.definition ?? null,
            processInvalid: !!entry && !entry.definition,
            description: entry?.description ?? '',
            stepRole: store.currentRole(),
            conditions: entry?.definition ? conditionNotes(entry.definition, state, store.conditionOptions().lookup) : null,
            leftOut: (state.skipped ?? []).slice(-8).reverse().map((r) => ({
                where: entry?.definition ? leftOutWhere(entry.definition, r.phase, r.step) : [r.phase, r.step].filter(Boolean).join(' › '),
                phaseIteration: r.phaseIteration, reason: r.reason, by: r.by, at: r.at,
            })),
            // The phase graph and the path taken (vscimpb96): shown when the process is not a straight line.
            flow: entry?.definition ? processFlow(entry.definition) : null,
            path: (state.phasePath ?? []).map((e) => ({ name: (entry?.definition ? findPhase(entry.definition, e.phase)?.name : undefined) || e.phase, phase: e.phase, phaseIteration: e.phaseIteration })),
            // The jumps decision steps made (vscimpb95), newest first.
            jumps: (state.jumps ?? []).slice(-8).reverse().map((r) => {
                const end = (e: { phase: string; phaseIteration: number; step: string; stepIteration: number }): string =>
                    `${entry?.definition ? leftOutWhere(entry.definition, e.phase, e.step) : `${e.phase} › ${e.step}`} (#${e.phaseIteration}/#${e.stepIteration})`;
                return { from: end(r.from), to: end(r.to), label: r.label, reason: r.reason, by: r.by, at: r.at };
            }),
            // Where it came from by follow-up processes (vscimpb47), oldest first.
            origins: (state.origins ?? []).map((o) => {
                const from = store.entry(o.process)?.definition;
                return {
                    process: from?.name || o.process,
                    where: from ? leftOutWhere(from, o.phase, o.level === 'step' ? o.step : undefined) : [o.phase, o.level === 'step' ? o.step : ''].filter(Boolean).join(' › '),
                    level: o.level, at: o.at, carried: o.carried ?? {}, context: o.context ?? {},
                };
            }),
            chatRole,
            stepRun: run ? { left: run.left, held: run.held, to: run.move.to, label: run.move.label } : null,
            moves: entry?.definition
                ? store.moves().map((m) => ({
                    kind: m.kind, level: m.level ?? null, label: m.label,
                    // A follow-up leads into another process: its position there.
                    to: m.kind === 'follow-up'
                        ? `${m.target.process} › ${positionText(store.entry(m.target.process)?.definition ?? entry.definition!, m.target)}`
                        : positionText(entry.definition!, m.target),
                    ...(m.branchOption ? { branchOption: true } : {}),
                }))
                : [],
        });
    }

    /** The documents of the position this view shows, resolved from its run's chat variables and the level's inputs and outputs. */
    private documents(): DocumentLink[] {
        const store = ProcessStateStore.instance;
        const root = layoutWorkspaceFolder();
        if (!store || !root) { return []; }
        const state = store.state;
        const def = store.entry(state.process)?.definition ?? null;
        let values: Record<string, string> = {};
        try { values = ChatVariablesStore.instance.toTemplateValues(); } catch { /* not initialised: nothing resolves */ }
        return documentLinks(positionDocuments(def, state), documentLookup(values, state), root, (abs) => fs.existsSync(abs));
    }

    /** Open the position's document `index`: the MD Browser (reusing a panel on it), the process editor, else the default editor. */
    private async openDocument(index: number): Promise<void> {
        const link = this.documents()[index];
        if (!link) { return; }
        if (link.unresolved.length) {
            void vscode.window.showWarningMessage(`Process: ${link.label} has no path yet — ${link.unresolved.join(', ')} ${link.unresolved.length === 1 ? 'is' : 'are'} not set.`);
            return;
        }
        if (!link.exists) { void vscode.window.showWarningMessage(`Process: ${link.label} does not exist yet: ${link.path}`); return; }
        if (link.opener === 'processEditor' && link.processId) { openProcessEditor(this.context, link.processId); return; }
        if (link.opener === 'mdBrowser') {
            const answer = JSON.parse(await openInMdBrowserImpl(mdBrowserController, { filePath: link.absPath })) as { ok?: boolean; error?: string };
            if (!answer.ok) { void vscode.window.showWarningMessage(`Process: ${answer.error ?? 'the MD Browser could not open ' + link.path}`); }
            return;
        }
        await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(link.absPath));
    }

    /** A state set by hand ends a running step: its process-move marker goes. */
    private byHand<T extends { ok: boolean }>(quest: string, run: string, result: T): T {
        // Only the markers of the todo process the view shows: another todo's in the same lane runs on.
        if (result.ok) { queueManager()?.dropProcessMoveMarkers(quest, 'state set in the PROCESS view', run, ProcessStateStore.instance?.markerScope); }
        return result;
    }

    private report(result: { ok: boolean; error?: string }): void {
        if (!result.ok && result.error) { void vscode.window.showWarningMessage(`Process: ${result.error}`); }
        this.send();
    }

    private async handle(msg: { type: string; change?: ProcessChange; level?: ProcessLevel; delta?: number; id?: string; kind?: ProcessMoveKind; run?: string; index?: number; mode?: string; itemId?: string; todoId?: string; process?: string; owner?: string }): Promise<void> {
        const store = await ProcessStateStore.ready;
        // The run's work-type line (05_cex3): the level, then the value.
        if (await handleWorkTypeMessage(msg as { type: string; run?: unknown; category?: unknown }, () => this.send())) { return; }
        // The pin button: the focus follows the window's lane again.
        if (msg.type === 'unpin') { store.unpinTodoProcess(); this.send(); return; }
        // The todo picker, or the pin button on a followed focus: show and move that todo's process, pinned (its lane
        // the window's).
        if (msg.type === 'selectTodo' && msg.todoId && msg.process) {
            this.report(store.selectTodoProcess({ quest: store.activeQuest, todoId: msg.todoId, process: msg.process, ...(msg.owner ? { owner: msg.owner } : {}) }));
            return;
        }
        // The run list: select, create (+), delete (trash).
        const runs = await handleRunMessage(msg, liveRunStore(store), LIVE_RUN_UI);
        if (runs.handled) {
            if (runs.result && !runs.result.ok) { void vscode.window.showWarningMessage(`Process runs: ${runs.result.error}`); }
            this.send();
            return;
        }
        switch (msg.type) {
            case 'ready':
                this.send();
                break;
            case 'change':
                if (!msg.change) { break; }
                // The `default` run runs no process: a process is started in a run of its own (+ in the Runs list).
                if (typeof msg.change.process === 'string' && defaultRunRefusesProcess(store.currentRun, msg.change.process)) {
                    this.report({ ok: false, error: DEFAULT_RUN_NO_PROCESS });
                    this.send();
                    break;
                }
                // Another process for the quest leaves every level of the stack: ask first.
                if (msg.change.process !== undefined && store.levels.length > 1 && msg.change.process !== store.levels[0].process) {
                    const leave = 'Switch and leave them';
                    const answer = await vscode.window.showWarningMessage(
                        `Switch the quest's process to ${msg.change.process || '— none —'}?`,
                        { modal: true, detail: `${store.levels.length - 1} subprocess / branch level(s) are running above ${store.levels[0].process}. Switching the quest's process leaves every level; nothing is handed back.` },
                        leave,
                    );
                    if (answer !== leave) { this.send(); break; }
                }
                this.report(this.byHand(store.activeQuest, store.currentRun, store.apply(msg.change, 'user')));
                break;
            case 'openProcessItem':
                await vscode.commands.executeCommand('tomAi.editor.promptQueue', typeof msg.run === 'string' ? { run: msg.run } : undefined);
                break;
            case 'abortProcessItem': {
                const queue = queueManager();
                const row = queue ? this.queuedProcesses(queue).find((r) => r.itemId === msg.itemId) : undefined;
                if (!queue || !row) { break; }
                const abort = 'Abort';
                const answer = await vscode.window.showWarningMessage(
                    `Abort the process ${row.process} on ${row.todo}?`,
                    { modal: true, detail: `The queue item ${row.itemId} is stopped, and the todo's ${row.process} entry goes back to where the item started it (removed when the item started the process).` },
                    abort,
                );
                if (answer !== abort) { break; }
                const result = queue.abortProcessItem(row.itemId);
                if (!result.ok) { void vscode.window.showWarningMessage(`Abort: ${result.reason}`); }
                this.send();
                break;
            }
            case 'abortNested':
                await vscode.commands.executeCommand(ABORT_NESTED_COMMAND);
                this.send();
                break;
            case 'openBranching':
                await openProcessBranchingEditor(this.context);
                break;
            case 'dismissSuggestions':
                this.report(store.dismissSuggestions('user'));
                break;
            case 'iteration':
                if (msg.level && msg.delta) { this.report(this.byHand(store.activeQuest, store.currentRun, store.stepIteration(msg.level, msg.delta, 'user'))); }
                break;
            case 'action':
                if (msg.kind === 'proceed') {
                    // A step still running from the last Proceed: nothing to do yet,
                    // unless an item of it failed — then repeat it or move on.
                    const run = queueManager()?.stepRunProgress(store.activeQuest, store.levelIndex, store.currentRun, store.markerScope);
                    if (run && !run.held) {
                        void vscode.window.showInformationMessage(`The step is still running — ${run.left} item(s) left in the queue; the process moves to ${run.move.to} when they are done.`);
                        break;
                    }
                    if (run) {
                        const repeat = 'Repeat the step';
                        const moveOn = `Move on (${run.move.label})`;
                        const picked = await vscode.window.showWarningMessage(
                            'An item of this step failed — see the queue.',
                            { modal: true, detail: `Repeat the step queues its prompt again; Move on goes to ${run.move.to} as if the step had finished.` },
                            repeat, moveOn,
                        );
                        if (picked === moveOn) { this.report(await moveOnFromHeldStep()); break; }
                        if (picked !== repeat) { break; }
                        await dropHeldStep();
                    }
                    const def = store.currentDefinition();
                    // A decision runs nothing: the user picks how the process goes on.
                    if (def && decisionDialog(def, store.state, store.conditionOptions())) {
                        const { result } = await decideInDialog(this.context);
                        if (result) { this.report(result.ok ? { ok: true } : result); }
                        break;
                    }
                    // A user action runs no prompt: the user confirms it is done.
                    const ask = def ? userActionConfirmation(def, store.state) : null;
                    if (ask) {
                        const answer = await vscode.window.showWarningMessage(ask.message, { modal: true, detail: ask.detail }, ask.confirm);
                        if (answer === ask.confirm) {
                            const result = await confirmProcessAction(msg.kind, msg.level ?? undefined, '');
                            this.report(result.ok ? { ok: true } : result);
                        }
                        break;
                    }
                    openProcessAction(this.context, msg.kind, msg.level ?? undefined);
                } else if (msg.kind) {
                    const result = await confirmProcessAction(msg.kind, msg.level ?? undefined, '');
                    this.report(result.ok ? { ok: true } : result);
                }
                break;
            case 'resetRun': {
                // Reset Run / Reset Process of the window's run (vscimpb91): asks first, naming what is reset.
                const outcome = await resetProcessRun(msg.mode === 'process' ? 'process' : 'run', store.currentRun, { confirm: true });
                if (outcome.ok) { vscode.window.setStatusBarMessage(`$(discard) Run ${outcome.run} reset`, 4000); }
                this.report(outcome.ok || ('cancelled' in outcome && outcome.cancelled) ? { ok: true } : outcome);
                break;
            }
            case 'openTemplates':
                openProcessTemplateEditor(this.context);
                break;
            case 'openStatus':
                // The Process status editor (processStatus-handler.ts): the run, its files and the spec root's status matrix.
                await vscode.commands.executeCommand(PROCESS_STATUS_COMMAND);
                break;
            case 'openEditor':
                openProcessEditor(this.context, msg.id || store.state.process || undefined);
                break;
            case 'openDocument':
                await this.openDocument(Number(msg.index));
                break;
            case 'openDescriptionFile': {
                const entry = store.entry(msg.id || store.state.process);
                if (entry) { openMarkdownBrowser(this.context, entry.mdPath); }
                break;
            }
        }
    }
}

/** The products of `quest` (its record's `products:`), for the picker's product filter. */
function questProductsOf(quest: string): Array<{ id: string; name: string }> {
    const root = WsPaths.ai('quests');
    if (!quest || !root) { return []; }
    try { return readQuestProducts(root, quest).map((p) => ({ id: p.id, name: p.name })); } catch { return []; }
}

/** The focus todo's product (`product` of the todo), '' when it names none. */
function productOf(quest: string, todoId: string): string {
    try {
        const todo = findTodoById(quest, todoId) as unknown as { product?: unknown } | undefined;
        return typeof todo?.product === 'string' ? todo.product : '';
    } catch { return ''; }
}

function firstLine(text: string | undefined, max = 80): string {
    const line = (text ?? '').split('\n').find((l) => l.trim())?.trim() ?? '';
    return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/**
 * The PROCESS view's lane part for the focus process (02b_rcy3): its items in its lane — staged, pending, sending and
 * sent — each with its stage and how many of other todos' items are ahead of it; the item sending (title, since when);
 * how many are ahead of its first queued one. Null when no item of it is queued.
 */
export function lanePart(light: TodoProcessLight, items: readonly LightQueueItem[]): { run: string; items: Array<{ id: string; title: string; status: string; stage: string; ahead: number }>; running: { title: string; since: string } | null; ahead: number } | null {
    const rows = laneItemsOfTodoProcess(items, light.ref);
    if (!rows.some((r) => r.item.status !== 'sent')) { return null; }
    return {
        run: light.ref.run,
        items: rows.map((r) => ({ id: r.item.id, title: firstLine(r.item.originalText) || r.item.id, status: r.item.status, stage: r.stage, ahead: r.ahead })),
        running: light.sending ? { title: firstLine(light.sending.originalText) || light.sending.id, since: light.sending.sentAt ?? '' } : null,
        ahead: light.sending ? 0 : light.ahead,
    };
}

/** The run actions' store: the process store, a new run created and selected in this window. */
export function liveRunStore(store: ProcessStateStore): RunStorePort {
    const result = (r: { ok: boolean; error?: string }): RunActionResult => (r.ok ? { ok: true } : { ok: false, error: r.error ?? 'failed' });
    return {
        runs: () => store.runs(),
        selectRun: (run) => result(store.selectRun(run)),
        // The dialog's settings: one checked creation, as tomAi_createProcessRun's (services/laneCreation.ts), by the user.
        createRun: async (run, settings) => {
            const { liveLaneCreationPorts } = await import('../tools/laneCreationLive.js');
            const { createLane } = await import('../services/laneCreation.js');
            const r = await createLane(liveLaneCreationPorts('user'), { run, ...(settings ?? {}) }, { by: 'user' });
            return r.ok ? { ok: true } : { ok: false, error: String(r.error ?? 'the lane was not created') };
        },
        deleteRuns: (runs) => result(store.deleteRuns(runs)),
        runSessions: (runs) => store.runSessions(runs),
        deleteRunSessions: (runs) => store.deleteRunSessions(runs),
    };
}

/** The run actions' pickers. */
const LIVE_RUN_UI: RunUiPort = {
    inputRunName: (validate) => Promise.resolve(vscode.window.showInputBox({
        title: 'New lane',
        prompt: 'The lane\'s name — a queue with its own settings and sessions (e.g. a change id). It becomes this window\'s run; start a process on a todo in it with Start process….',
        placeHolder: 'e.g. chg-42',
        validateInput: validate,
    })),
    // The new lane's settings (05_cex2): the menu of handlers/laneDialog.ts.
    laneSettings: (run) => laneSettingsDialog(run),
    pickRuns: async (items) => {
        const picked = await vscode.window.showQuickPick(items.map((i) => ({ label: i.label, description: i.description, run: i.run })), {
            title: 'Delete process runs', placeHolder: 'The runs to delete (default is never deleted)', canPickMany: true,
        });
        return picked?.map((p) => p.run);
    },
    confirm: async (message, detail, button) => (await vscode.window.showWarningMessage(message, { modal: true, detail }, button)) === button,
};

/** A phase's or step's conditional fields as the view shows them: optional, the condition, how it stands now. */
interface ConditionNote { optional: boolean; when: string; verdict: string }

function noteOf(node: ProcessConditional | undefined, lookup: ConditionLookup): ConditionNote | null {
    if (!node || (!node.optional && !node.when)) { return null; }
    const verdict = node.when ? evaluateCondition(node.when, lookup) : '';
    return {
        optional: node.optional === true,
        // Plain text: the view escapes it; the backticks of conditionText are dropped.
        when: node.when ? conditionText(node.when).replace(/`/g, '') : '',
        verdict: verdict === 'holds' ? 'holds now' : verdict === 'fails' ? 'does not hold now' : verdict === 'judge' ? 'the agent judges it at Proceed' : '',
    };
}

/** The notes of the current phase and of each of its steps (by id). */
export function conditionNotes(def: ProcessDefinition, state: ProcessState, lookup: ConditionLookup = () => undefined): { phase: ConditionNote | null; steps: Record<string, ConditionNote> } {
    const phase = findPhase(def, state.phase);
    const steps: Record<string, ConditionNote> = {};
    for (const e of phase ? phaseSteps(phase) : []) {
        const note = e.kind === 'gate' ? null : noteOf(e.step, lookup);
        if (note) { steps[e.step.id] = note; }
    }
    return { phase: noteOf(phase, lookup), steps };
}

/** The phases and what may follow each, for the PROCESS view; `nonLinear` when any phase names its successors or jumps to another phase. */
function processFlow(def: ProcessDefinition): { nonLinear: boolean; phases: Array<{ id: string; name: string; next: string[]; ends: boolean }> } {
    const graph = phaseGraph(def.phases);
    const name = (id: string): string => findPhase(def, id)?.name || id;
    let nonLinear = false;
    const phases = def.phases.map((p, i) => {
        const next = graph.edges.get(p.id) ?? [];
        const ends = graph.ends.includes(p.id);
        const linear = (next.length === 1 && next[0] === def.phases[i + 1]?.id && !ends) || (next.length === 0 && ends && i === def.phases.length - 1);
        if (!linear) { nonLinear = true; }
        return { id: p.id, name: p.name || p.id, next: next.map(name), ends };
    });
    return { nonLinear, phases };
}

function leftOutWhere(def: ProcessDefinition, phaseId: string, stepId?: string): string {
    const phase = findPhase(def, phaseId);
    const step = stepId ? findStep(phase, stepId) : undefined;
    return [phase?.name || phaseId, stepId ? step?.name || stepId : ''].filter(Boolean).join(' › ');
}

/** Register the PROCESS view. The process editor is registered by processEditor-handler. */
export function registerProcessView(context: vscode.ExtensionContext): void {
    context.subscriptions.push(
        registerGatedWebviewViewProvider(PROCESS_VIEW_ID, new ProcessViewProvider(context), {
            webviewOptions: { retainContextWhenHidden: true },
        }),
    );
}

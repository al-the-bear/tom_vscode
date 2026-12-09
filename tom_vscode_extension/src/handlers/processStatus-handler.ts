/**
 * The Process status editor (`tomAi.processStatus`, vscimpb202): an editor tab on the window's process run, opened
 * from the PROCESS view's status button. It shows:
 *
 * - the quest (its short description, its folder) and the run (name, subject, how many runs the quest has);
 * - the process and where it is: the position, the levels of the stack, the step running (items left, held),
 *   the role; where its files are — the process definition and description, the run's state file, the quest
 *   folder — and the position's documents (the PROCESS view's links);
 * - for a TomSpecs run (or any run naming its `spec-root`): the spec root and its status matrix
 *   (`tomspecs :spec-status`, `<spec-root>/quality/status.md`) rendered, with its summary lines and when it was
 *   written; links in it open their targets.
 *
 * The page follows the store, the queue and the chat variables. The matrix is regenerated while the page is open
 * when a step or phase ends and when a step starts (utils/processStatusModel.ts `matrixRefreshDue`), and by
 * Refresh; a spec root without a matrix is run once when the page opens. One run at a time; a change during a run
 * queues one more. The spec root: the run's chat variable `spec-root`, else the one spec root in the quest's
 * repositories (services/specStatus.ts `findSpecRoot`); Set spec root… picks a folder and writes the variable.
 *
 * Assets: media/processStatus/.
 */

import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

import { ProcessStateStore } from '../managers/processStateStore';
import { ChatVariablesStore } from '../managers/chatVariablesStore';
import { PromptQueueManager } from '../managers/promptQueueManager';
import { getExtensionPath } from './handler_shared';
import { loadWebviewHtml } from '../utils/webviewLoader';
import { getLayout, layoutWorkspaceFolder } from '../utils/workspaceLayout';
import { WsPaths } from '../utils/workspacePaths';
import { positionText } from '../utils/processActionPrompt';
import { documentLinks, documentLookup, positionDocuments, type DocumentLink } from '../utils/processDocuments';
import { questTodoSourcePath } from '../managers/questTodoManager';
import { readQuestRepositories } from '../utils/aiWorkspace';
import { renderQuestLogMarkdown } from '../utils/questLogMarkdown';
import { hasSpecSection, matrixRefreshDue, type ProcessStatusPosition } from '../utils/processStatusModel';
import { findSpecRoot, parseSpecStatusMarkdown, readSpecStatusOutput, runSpecStatus, SPEC_ROOT_VARIABLE, SPEC_STATUS_FILE, type SpecRootFinding } from '../services/specStatus';
import { DartBinaryMissing } from '../services/dartBinariesStatus';
import { openInMdBrowser, openQuestDocLink } from './questLogs-handler';
import { openProcessEditor } from './processEditor-handler';

export const PROCESS_STATUS_VIEW_TYPE = 'tomAi.processStatusEditor';
export const PROCESS_STATUS_COMMAND = 'tomAi.processStatus';

/** The last run of `:spec-status` for a spec root, as the page shows it. */
interface MatrixRun {
    ok: boolean;
    at: string;
    seconds: number;
    error?: string;
    summary: string[];
}

const fsProbe = {
    isDirectory: (abs: string): boolean => { try { return fs.statSync(abs).isDirectory(); } catch { return false; } },
    list: (abs: string): string[] => { try { return fs.readdirSync(abs); } catch { return []; } },
};

function queueManager(): PromptQueueManager | undefined {
    try { return PromptQueueManager.instance; } catch { return undefined; }
}

function chatValues(): Record<string, string> {
    try { return ChatVariablesStore.instance.toTemplateValues(); } catch { return {}; }
}

class ProcessStatusPage {
    private panel?: vscode.WebviewPanel;
    private subscriptions: vscode.Disposable[] = [];
    private timer?: ReturnType<typeof setTimeout>;
    private position?: ProcessStatusPosition;
    private running?: { specRoot: string; startedAt: number };
    private pending = false;
    private lastRuns = new Map<string, MatrixRun>();
    /** Spec roots run once because they had no matrix when the page showed them. */
    private firstRuns = new Set<string>();

    constructor(private readonly context: vscode.ExtensionContext) {}

    open(): void {
        if (this.panel) { this.panel.reveal(); this.schedule(0); return; }
        const extPath = getExtensionPath() ?? this.context.extensionPath;
        const panel = vscode.window.createWebviewPanel(PROCESS_STATUS_VIEW_TYPE, 'Process status',
            { viewColumn: vscode.ViewColumn.Active, preserveFocus: false },
            {
                enableScripts: true, retainContextWhenHidden: true,
                localResourceRoots: [vscode.Uri.file(path.join(extPath, 'media')), vscode.Uri.file(path.join(extPath, 'node_modules', '@vscode', 'codicons', 'dist'))],
            });
        this.panel = panel;
        const codicons = panel.webview.asWebviewUri(vscode.Uri.file(path.join(extPath, 'node_modules', '@vscode', 'codicons', 'dist', 'codicon.css'))).toString();
        panel.webview.html = loadWebviewHtml(panel.webview, 'processStatus', { init: { codiconsUri: codicons } });
        panel.webview.onDidReceiveMessage((msg) => void this.handle(msg));
        panel.onDidDispose(() => {
            for (const s of this.subscriptions) { s.dispose(); }
            this.subscriptions = [];
            this.panel = undefined;
            this.position = undefined;
            if (this.timer) { clearTimeout(this.timer); this.timer = undefined; }
        });
        void ProcessStateStore.ready.then((store) => {
            if (this.panel !== panel) { return; }
            this.subscriptions.push(store.onDidChange(() => this.schedule()));
            const queue = queueManager();
            if (queue) { this.subscriptions.push(queue.onDidChange(() => this.schedule())); }
            try { this.subscriptions.push(ChatVariablesStore.instance.onDidChange(() => this.schedule())); } catch { /* not initialised */ }
            this.schedule(0);
        });
    }

    /** Build and post the page soon: the store and the queue change in bursts. */
    private schedule(delay = 300): void {
        if (!this.panel) { return; }
        if (this.timer) { clearTimeout(this.timer); }
        this.timer = setTimeout(() => { this.timer = undefined; this.update(); }, delay);
    }

    /** The run's spec root, when its process works on one. */
    private specRoot(process: string): SpecRootFinding | undefined {
        const variable = chatValues()[SPEC_ROOT_VARIABLE];
        if (!hasSpecSection(process, variable)) { return undefined; }
        const layout = getLayout();
        const store = ProcessStateStore.instance;
        const questsRoot = WsPaths.ai('quests');
        const repositories = store && questsRoot ? readQuestRepositories(questsRoot, store.activeQuest) : undefined;
        return findSpecRoot({ variable, repositories, root: layout?.root ?? layoutWorkspaceFolder() ?? '' }, fsProbe);
    }

    private update(): void {
        const store = ProcessStateStore.instance;
        if (!this.panel || !store) { return; }
        const state = store.state;
        const progress = queueManager()?.stepRunProgress(store.activeQuest, store.levelIndex, store.currentRun, store.markerScope);
        const position: ProcessStatusPosition = {
            quest: store.activeQuest, run: store.currentRun, process: state.process,
            phase: state.phase, phaseIteration: state.phaseIteration, step: state.step, stepIteration: state.stepIteration,
            substep: state.substep, substepIteration: state.substepIteration, completed: state.completed === true, running: !!progress && !progress.held,
        };
        const due = matrixRefreshDue(this.position, position);
        this.position = position;
        const spec = this.specRoot(state.process);
        if (spec?.kind === 'found') {
            const missing = !fs.existsSync(path.join(spec.specRoot, SPEC_STATUS_FILE));
            if (due || (missing && !this.firstRuns.has(spec.specRoot))) {
                this.firstRuns.add(spec.specRoot);
                void this.refreshMatrix(spec.specRoot);
            }
        }
        void this.panel.webview.postMessage({ type: 'model', model: this.model(store, spec, progress) });
    }

    private rel(abs: string): string {
        const root = getLayout()?.root ?? layoutWorkspaceFolder() ?? '';
        const r = root ? path.relative(root, abs) : abs;
        return r && !r.startsWith('..') ? r.split(path.sep).join('/') : abs;
    }

    private model(store: ProcessStateStore, spec: SpecRootFinding | undefined, progress: ReturnType<PromptQueueManager['stepRunProgress']> | undefined): Record<string, unknown> {
        const state = store.state;
        const entry = store.entry(state.process);
        const def = entry?.definition ?? null;
        const quest = store.activeQuest;
        const questsRoot = WsPaths.ai('quests');
        const questFolder = questsRoot ? path.join(questsRoot, quest) : '';
        let shortDescription = '';
        try { shortDescription = fs.readFileSync(path.join(questFolder, `short_description.${quest}.md`), 'utf8'); } catch { /* none */ }
        const file = (abs: string | undefined): Record<string, unknown> | null => (abs ? { path: abs, display: this.rel(abs), exists: fs.existsSync(abs) } : null);
        const root = layoutWorkspaceFolder() ?? '';
        const documents: DocumentLink[] = root ? documentLinks(positionDocuments(def, state), documentLookup(chatValues(), state), root, (abs) => fs.existsSync(abs)) : [];
        return {
            quest: { id: quest, folder: file(questFolder), shortDescriptionHtml: shortDescription ? renderQuestLogMarkdown(shortDescription) : '' },
            run: { name: store.currentRun, subject: store.subjectOf() ?? '', count: store.runs().length },
            process: state.process
                ? { id: state.process, name: def?.name || state.process, definition: file(entry?.yamlPath), description: file(entry?.mdPath), valid: !!def }
                : null,
            position: def ? positionText(def, state) : [state.phase, state.step].filter(Boolean).join(' › '),
            completed: state.completed === true,
            role: store.currentRole(),
            levels: store.levels.length > 1 ? store.levels.map((l) => ({ process: l.process, position: [l.phase, l.step, l.substep].filter(Boolean).join(' › ') })) : [],
            stepRun: progress ? { left: progress.left, held: progress.held, to: progress.move.to } : null,
            // The position lives in the todo's `processes` entry: the todo's file.
            stateFile: store.currentTodoProcess ? file(questTodoSourcePath(store.currentTodoProcess.quest, store.currentTodoProcess.todoId)) : null,
            documents: documents.map((d) => ({ label: d.label, display: d.path, path: d.absPath, exists: d.exists, unresolved: d.unresolved, opener: d.opener, processId: d.processId ?? '' })),
            spec: spec ? this.specModel(spec) : null,
        };
    }

    private specModel(spec: SpecRootFinding): Record<string, unknown> {
        if (spec.kind === 'none') { return { found: false, reason: spec.reason, candidates: spec.candidates.map((c) => this.rel(c)) }; }
        const statusFile = path.join(spec.specRoot, SPEC_STATUS_FILE);
        let text = '';
        let updatedAt = '';
        try { text = fs.readFileSync(statusFile, 'utf8'); updatedAt = fs.statSync(statusFile).mtime.toISOString(); } catch { /* not written yet */ }
        const report = text ? parseSpecStatusMarkdown(text) : undefined;
        const last = this.lastRuns.get(spec.specRoot);
        return {
            found: true, from: spec.from, specRoot: { path: spec.specRoot, display: this.rel(spec.specRoot) },
            statusFile: { path: statusFile, display: this.rel(statusFile), exists: !!text },
            updatedAt, summary: report?.summary ?? [],
            // The matrix without its title and summary: the page shows those itself.
            html: text ? renderQuestLogMarkdown(text.replace(/^# .*\n/, '').replace(/\n## Summary[\s\S]*$/, '\n')) : '',
            refreshing: this.running?.specRoot === spec.specRoot ? { since: new Date(this.running.startedAt).toISOString() } : null,
            lastRun: last ?? null,
        };
    }

    /** Run `:spec-status` on `specRoot` (one run at a time; a request during a run queues one more). */
    async refreshMatrix(specRoot: string): Promise<void> {
        if (this.running) { this.pending = true; return; }
        this.running = { specRoot, startedAt: Date.now() };
        this.schedule(0);
        const started = Date.now();
        let result: MatrixRun;
        try {
            const run = await runSpecStatus(specRoot, { extensionRoot: getExtensionPath() ?? this.context.extensionPath });
            const out = readSpecStatusOutput(run.stdout);
            result = run.exitCode === 0
                ? { ok: true, at: new Date().toISOString(), seconds: Math.round((Date.now() - started) / 1000), summary: out.summary }
                : { ok: false, at: new Date().toISOString(), seconds: Math.round((Date.now() - started) / 1000), summary: [], error: (run.stderr || run.stdout).trim().split('\n').slice(0, 3).join(' ') || `exit ${run.exitCode}` };
        } catch (err) {
            const error = err instanceof DartBinaryMissing ? `tomspecs is not available on this platform (${err.message})` : err instanceof Error ? err.message : String(err);
            result = { ok: false, at: new Date().toISOString(), seconds: Math.round((Date.now() - started) / 1000), summary: [], error };
        }
        this.lastRuns.set(specRoot, result);
        this.running = undefined;
        if (this.pending) { this.pending = false; void this.refreshMatrix(specRoot); }
        this.schedule(0);
    }

    private async openFile(abs: string): Promise<void> {
        if (!abs || !fs.existsSync(abs)) { void vscode.window.showWarningMessage(`Process status: ${abs || 'the file'} does not exist yet.`); return; }
        if (fs.statSync(abs).isDirectory()) { await vscode.commands.executeCommand('revealInExplorer', vscode.Uri.file(abs)); return; }
        if (/\.md$/i.test(abs)) { await openInMdBrowser(abs); return; }
        const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(abs));
        await vscode.window.showTextDocument(doc, { preview: false });
    }

    private async handle(msg: { type?: string; path?: string; href?: string; opener?: string; processId?: string }): Promise<void> {
        const store = ProcessStateStore.instance;
        switch (msg?.type) {
            case 'ready':
                this.schedule(0);
                return;
            case 'refresh': {
                const spec = store ? this.specRoot(store.state.process) : undefined;
                if (spec?.kind === 'found') { await this.refreshMatrix(spec.specRoot); } else { this.schedule(0); }
                return;
            }
            case 'openFile':
                if (msg.opener === 'processEditor' && msg.processId) { openProcessEditor(this.context, msg.processId); return; }
                await this.openFile(String(msg.path || ''));
                return;
            case 'openLink': {
                // A link of the rendered matrix: relative to quality/status.md.
                const spec = store ? this.specRoot(store.state.process) : undefined;
                const base = spec?.kind === 'found' ? path.join(spec.specRoot, SPEC_STATUS_FILE) : undefined;
                await openQuestDocLink(String(msg.href || ''), base);
                return;
            }
            case 'setSpecRoot': {
                const picked = await vscode.window.showOpenDialog({
                    canSelectFolders: true, canSelectFiles: false, canSelectMany: false,
                    title: 'The spec root this run works on (the folder holding documents/ and the phase folders)',
                    defaultUri: vscode.Uri.file(getLayout()?.root ?? layoutWorkspaceFolder() ?? '/'),
                });
                const abs = picked?.[0]?.fsPath;
                if (!abs) { return; }
                const root = getLayout()?.root ?? '';
                const value = root && !path.relative(root, abs).startsWith('..') ? path.relative(root, abs).split(path.sep).join('/') : abs;
                try { ChatVariablesStore.instance.set(SPEC_ROOT_VARIABLE, value, 'user'); } catch (err) {
                    void vscode.window.showWarningMessage(`Process status: the chat variable ${SPEC_ROOT_VARIABLE} could not be set (${err instanceof Error ? err.message : String(err)}).`);
                }
                this.schedule(0);
                return;
            }
        }
    }
}

let page: ProcessStatusPage | undefined;

/** Open (or bring forward) the Process status editor. */
export function openProcessStatus(context: vscode.ExtensionContext): void {
    page = page ?? new ProcessStatusPage(context);
    page.open();
}

/** Register the command that opens the Process status editor. */
export function registerProcessStatus(context: vscode.ExtensionContext): void {
    context.subscriptions.push(vscode.commands.registerCommand(PROCESS_STATUS_COMMAND, () => openProcessStatus(context)));
}

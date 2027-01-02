/**
 * @TOM DEPLOY › DEPLOY AND PUBLISH (`tomAi.deployPublish`, tom_deploy dpvsx2): the window quest's products as Tom
 * Deploy reports them — `deploykit :status --json --quest <quest>` (tom_deploy `tom_deploy/doc/model.md` § 11),
 * read by services/deployStatusSource.ts; model.md's example answer as a fixture, marked as one, while no deploykit
 * with `:status` is found.
 *
 * - **Setup** per product: the project setup and the common setup, each with its state and reasons.
 * - **Targets** per product, grouped packaging / deployment / publishing: state, stale, reasons, what they depend on,
 *   the last run.
 * - **Environments**: what is deployed where.
 * - **Filters** by product, environment and target kind (utils/deployStatus.ts filterDeployStatus), kept per quest in
 *   the workspace state.
 * - **Actions** (tom_deploy dpvsx3): exactly the buttons the answer lists, on a product, its setups and its targets;
 *   pressed, services/deployActions.ts looks the action up in the answer the view holds, picks the environment and
 *   release, shows `deploykit :plan --json` for confirmation where the action asks for it, and queues the process item
 *   on the run todo in its hidden lane (`tomAi_addQueueItem`'s path with its checks); Open configuration and Show log
 *   open their file.
 * - **Progress:** the open or failed process items of the answer's run todos, beside the target or setup they belong
 *   to; the last run as deploykit reports it.
 * - **Refresh:** a watcher on `_ai/quests/<quest>/deploy/` (debounced), a process item of a run todo that ends, the
 *   view becoming visible, the Refresh button.
 *
 * The view presents the answer and decides nothing (tom_deploy PL-2): deploykit owns states, reasons and actions.
 *
 * Assets: `media/deployPublish/`.
 */

import * as vscode from 'vscode';

import { reportException } from './handler_shared.js';
import { registerGatedWebviewViewProvider } from './webviewViewGate';
import { loadWebviewHtml } from '../utils/webviewLoader';
import { WsPaths } from '../utils/workspacePaths';
import type { DeployActionRef, DeployActionScope, DeployFilters } from '../utils/deployStatus';
import { prepareProductAction, runDeployAction, type DeployActionPorts, type DeployActionResult, type DeployPrepareDeps } from '../services/deployActions';
import { resolveTool } from '../services/buildTools';
import { currentDartBinariesConfig, runBinaryFile } from '../services/dartBinariesStatus';
import {
    DEPLOY_STATUS_TIMEOUT_MS, deployProgressRows, deployPublishState, readDeployPlan, readDeployPrepare, readDeployStatus, statusTodos,
    type DeployPlanRequest, type DeployPublishState, type DeployQueueItem, type DeployStatusRead,
} from '../services/deployStatusSource';

export const DEPLOY_PUBLISH_VIEW_ID = 'tomAi.deployPublish';
export const DEPLOY_PUBLISH_COMMAND = 'tomAi.showDeployPublish';

/** The key the filters are kept under in the workspace state, per quest. */
export const deployFiltersKey = (quest: string): string => `tomAi.deployPublish.filters.${quest}`;

/** What the view needs of the window: its quest, the status read, where the filters are kept. */
export interface DeployPublishDeps {
    currentQuest(): string | undefined;
    /** `deploykit :status`; `probe`: with the live checks (*Check health*). */
    readStatus(quest: string, opts?: { probe?: boolean }): Promise<DeployStatusRead>;
    /** The folder whose changes refresh the view: `_ai/quests/<quest>/deploy`. */
    deployFolder(quest: string): string | undefined;
    /** The plan of an action (`deploykit :plan --json`). */
    readPlan: DeployActionPorts['plan'];
    /** The dialogs, the file opening and the queue the actions use. */
    actions: Omit<DeployActionPorts, 'plan'>;
    /** *Set up a product*: the product asked, `deploykit :setup --prepare`. */
    prepare: DeployPrepareDeps;
    /** The queue's items (the progress) and its changes. */
    queueItems(): readonly DeployQueueItem[];
    onQueueChange(listener: () => void): vscode.Disposable;
}

/** deploykit as this window finds it, and where it runs. */
function liveDeploykit(): { tool: ReturnType<typeof resolveTool>; cwd: string } {
    const config = currentDartBinariesConfig();
    const root = config.workspaceRoot ?? WsPaths.wsRoot ?? '';
    return { tool: resolveTool('deploykit', root, config), cwd: WsPaths.wsRoot ?? root };
}

/** The product ids deploykit takes: lower case, digits and `_`, starting with a letter. */
const PRODUCT_ID = /^[a-z][a-z0-9_]*$/;

/** The live window: the quest of the workspace, deploykit found like the other tools of the binaries layer. */
export const liveDeployPublishDeps: DeployPublishDeps = {
    currentQuest: () => WsPaths.getWorkspaceQuestId() || undefined,
    readStatus: (quest, opts) => {
        const config = currentDartBinariesConfig();
        const root = config.workspaceRoot ?? WsPaths.wsRoot ?? '';
        const tool = resolveTool('deploykit', root, config);
        return readDeployStatus({
            quest, tool, cwd: WsPaths.wsRoot ?? root, probe: opts?.probe,
            runner: (binary, args, cwd) => runBinaryFile(binary, args, 'deploykit :status', { cwd, timeoutMs: DEPLOY_STATUS_TIMEOUT_MS }),
        });
    },
    deployFolder: (quest) => WsPaths.ai('quests', quest, 'deploy'),
    readPlan: (request: DeployPlanRequest) => {
        const config = currentDartBinariesConfig();
        const root = config.workspaceRoot ?? WsPaths.wsRoot ?? '';
        return readDeployPlan({
            request, tool: resolveTool('deploykit', root, config), cwd: WsPaths.wsRoot ?? root,
            runner: (binary, args, cwd) => runBinaryFile(binary, args, 'deploykit :plan', { cwd, timeoutMs: DEPLOY_STATUS_TIMEOUT_MS }),
        });
    },
    actions: {
        pick: async (title, items) => vscode.window.showQuickPick([...items], { title, ignoreFocusOut: true }),
        confirm: async (title, detail) => (await vscode.window.showWarningMessage(title, { modal: true, detail }, 'Start')) === 'Start',
        openFile: async (file) => {
            const abs = WsPaths.resolveWorkspaceRelative(file) ?? file;
            await vscode.window.showTextDocument(vscode.Uri.file(abs), { preview: false });
        },
        // The hidden lane `deploy-<product>` (model.md § 11.5): created as tomAi_createProcessRun does, hidden, not
        // selected, with auto-send on so a started action runs.
        ensureLane: async (run) => {
            /* eslint-disable @typescript-eslint/no-require-imports -- loaded on use */
            const store = (require('../managers/processStateStore.js') as typeof import('../managers/processStateStore')).ProcessStateStore.instance;
            if (store?.lanes().includes(run)) { return { ok: true }; }
            const { liveLaneCreationPorts } = require('../tools/laneCreationLive.js') as typeof import('../tools/laneCreationLive');
            const { createLane } = require('../services/laneCreation.js') as typeof import('../services/laneCreation');
            /* eslint-enable @typescript-eslint/no-require-imports */
            const r = await createLane(liveLaneCreationPorts('user'), { run, hidden: true, select: false, settings: { autoSend: true } }, { by: 'user' }) as { ok?: boolean; error?: string };
            return r.ok ? { ok: true } : { ok: false, error: r.error ?? 'refused' };
        },
        // As tomAi_addQueueItem queues it, with its checks (processItemRefusal: the lane, the process, the todo).
        queue: async (item) => {
            /* eslint-disable @typescript-eslint/no-require-imports -- loaded on use: the tools load the queue */
            const { addQueueItemImpl } = require('../tools/prompt-queue-tools.js') as typeof import('../tools/prompt-queue-tools');
            const { livePromptQueueAccess } = require('../tools/chat-enhancement-tools.js') as typeof import('../tools/chat-enhancement-tools');
            /* eslint-enable @typescript-eslint/no-require-imports */
            const answer = JSON.parse(await addQueueItemImpl(livePromptQueueAccess, {
                process: { id: item.process, todo: item.todo, variables: item.variables }, run: item.run, deferSend: false,
            } as never)) as { ok?: boolean; id?: string; error?: string };
            return { ok: answer.ok === true, ...(answer.id ? { id: answer.id } : {}), ...(answer.error ? { error: answer.error } : {}) };
        },
    },
    prepare: {
        askProduct: async () => vscode.window.showInputBox({
            title: 'Set up a product', prompt: 'The product id (as the quest names it; lower case, digits, "_")', ignoreFocusOut: true,
            validateInput: (v) => (PRODUCT_ID.test(v.trim()) ? null : 'A product id: lower case letters, digits and "_", starting with a letter.'),
        }),
        prepare: (quest, product) => {
            const { tool, cwd } = liveDeploykit();
            return readDeployPrepare({ quest, product, tool, cwd, runner: (binary, args, dir) => runBinaryFile(binary, args, 'deploykit :setup --prepare', { cwd: dir, timeoutMs: DEPLOY_STATUS_TIMEOUT_MS }) });
        },
    },
    queueItems: () => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const queue = (require('../managers/promptQueueManager.js') as typeof import('../managers/promptQueueManager')).PromptQueueManager;
        try { return queue.instance.items as unknown as readonly DeployQueueItem[]; } catch { return []; }
    },
    onQueueChange: (listener) => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const queue = (require('../managers/promptQueueManager.js') as typeof import('../managers/promptQueueManager')).PromptQueueManager;
        try { return queue.instance.onDidChange(listener); } catch { return { dispose: () => undefined }; }
    },
};

const ACTION_SCOPES: readonly DeployActionScope[] = ['product', 'project', 'common', 'target'];

/** The action a page message names, or undefined when the message does not name one. */
export function actionRefFromMessage(msg: { product?: unknown; scope?: unknown; target?: unknown; action?: unknown }): DeployActionRef | undefined {
    const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
    const product = text(msg.product);
    const action = text(msg.action);
    const scope = ACTION_SCOPES.find((s) => s === msg.scope);
    const target = text(msg.target);
    if (!product || !action || !scope || (scope === 'target' && !target)) { return undefined; }
    return { product, scope, action, ...(scope === 'target' ? { target } : {}) };
}

/** The filters a page message asks for (only texts; an empty one clears it). */
export function filtersFromMessage(msg: { product?: unknown; environment?: unknown; kind?: unknown }): DeployFilters {
    const out: DeployFilters = {};
    for (const key of ['product', 'environment', 'kind'] as const) {
        const v = msg[key];
        if (typeof v === 'string' && v.trim()) { out[key] = v.trim(); }
    }
    return out;
}

export class DeployPublishViewProvider implements vscode.WebviewViewProvider {
    private view?: vscode.WebviewView;
    private watchers: vscode.Disposable[] = [];
    private debounce?: ReturnType<typeof setTimeout>;
    private last?: { quest: string; read: DeployStatusRead };
    private reading?: Promise<void>;
    /** The last action's outcome, shown until the next one. */
    private notice: DeployActionResult = {};
    /** The open process items of the answer's run todos at the last look: one that ends reads the status again. */
    private active = new Set<string>();

    constructor(
        private readonly extensionUri: vscode.Uri,
        private readonly memento: vscode.Memento,
        private readonly deps: DeployPublishDeps = liveDeployPublishDeps,
    ) {}

    resolveWebviewView(view: vscode.WebviewView): void {
        this.view = view;
        view.webview.options = {
            enableScripts: true,
            localResourceRoots: [
                vscode.Uri.joinPath(this.extensionUri, 'media'),
                vscode.Uri.joinPath(this.extensionUri, 'node_modules', '@vscode', 'codicons', 'dist'),
            ],
        };
        view.webview.html = loadWebviewHtml(view.webview, 'deployPublish', {
            init: { codiconsUri: view.webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'node_modules', '@vscode', 'codicons', 'dist', 'codicon.css')).toString() },
        });
        view.webview.onDidReceiveMessage((m) => void this.onMessage(m));
        view.onDidChangeVisibility(() => { if (view.visible) { void this.refresh(); } });
        view.onDidDispose(() => { for (const w of this.watchers.splice(0)) { w.dispose(); } this.view = undefined; });
        this.watch();
        this.watchers.push(this.deps.onQueueChange(() => this.onQueueChange()));
    }

    /** The progress rows of the status the view holds. */
    private progress(): ReturnType<typeof deployProgressRows> {
        const status = this.last && this.last.quest === this.quest() ? this.last.read.status : undefined;
        return status ? deployProgressRows(this.deps.queueItems(), statusTodos(status)) : [];
    }

    /**
     * The queue changed: the progress is posted again; a process item of a run todo that was open and is not any more
     * (sent, failed, finished, removed) reads the status again (model.md § 11.1).
     */
    onQueueChange(): void {
        const rows = this.progress();
        const open = new Set(rows.filter((r) => r.status !== 'error').map((r) => r.itemId));
        const ended = [...this.active].some((id) => !open.has(id));
        this.active = open;
        if (ended) { void this.refresh(); } else { this.post(); }
    }

    private quest(): string | undefined {
        const q = this.deps.currentQuest();
        return q && q !== 'default' ? q : undefined;
    }

    private filters(quest: string | undefined): DeployFilters {
        return quest ? this.memento.get<DeployFilters>(deployFiltersKey(quest), {}) : {};
    }

    /** The page's state from the last read (without reading again). */
    state(): DeployPublishState {
        const quest = this.quest();
        const read = this.last && this.last.quest === quest ? this.last.read : undefined;
        const rows = this.progress();
        this.active = new Set(rows.filter((r) => r.status !== 'error').map((r) => r.itemId));
        return {
            ...deployPublishState(quest, read, this.filters(quest), rows),
            ...(this.notice.message ? { message: this.notice.message } : {}), ...(this.notice.error ? { actionError: this.notice.error } : {}),
        };
    }

    private post(): void {
        if (!this.view) { return; }
        void this.view.webview.postMessage({ type: 'state', state: this.state() });
    }

    /**
     * Read the status again (one read at a time; a refresh while one runs waits for it) and post it; `probe`: with the
     * live checks, the Environments section's *Check health*.
     */
    async refresh(opts: { probe?: boolean } = {}): Promise<void> {
        if (this.reading) { await this.reading; }
        const quest = this.quest();
        if (!quest) { this.last = undefined; this.post(); return; }
        if (this.view) { void this.view.webview.postMessage({ type: 'loading' }); }
        this.reading = (async () => {
            try {
                this.last = { quest, read: await this.deps.readStatus(quest, opts.probe ? { probe: true } : undefined) };
            } catch (e) {
                reportException('deployPublish.refresh', e);
                this.last = { quest, read: { source: 'deploykit', problems: [], error: `The status could not be read: ${(e as Error).message}` } };
            }
        })();
        try { await this.reading; } finally { this.reading = undefined; }
        this.post();
    }

    private soon(): void {
        if (this.debounce) { clearTimeout(this.debounce); }
        this.debounce = setTimeout(() => { this.debounce = undefined; void this.refresh(); }, 500);
    }

    /** A file under the quest's `deploy/` folder changed: the state files, products.yaml, the quest-held configuration. */
    private watch(): void {
        const quest = this.quest();
        const folder = quest ? this.deps.deployFolder(quest) : undefined;
        if (!folder) { return; }
        try {
            const w = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(folder), '**/*'));
            w.onDidCreate(() => this.soon());
            w.onDidChange(() => this.soon());
            w.onDidDelete(() => this.soon());
            this.watchers.push(w);
        } catch (e) {
            reportException('deployPublish.watch', e);
        }
    }

    /** An action button: looked up in the answer the view holds, then run (services/deployActions.ts). */
    async act(ref: DeployActionRef): Promise<DeployActionResult> {
        const quest = this.quest();
        if (!quest) { return { error: 'This window has no quest.' }; }
        const status = this.last && this.last.quest === quest ? this.last.read.status : undefined;
        const result = await runDeployAction({ quest, status, ref }, { ...this.deps.actions, plan: (r) => this.deps.readPlan(r) });
        if (result.message || result.error) { this.notice = result; }
        this.post();
        return result;
    }

    /** *Open manifest* of a release: only a manifest the answer the view holds names for that release is opened. */
    async openManifest(product: string, version: string): Promise<DeployActionResult> {
        const quest = this.quest();
        const status = quest && this.last && this.last.quest === quest ? this.last.read.status : undefined;
        const manifest = status?.products.find((p) => p.product === product)?.releases.find((r) => r.version === version)?.manifest;
        if (!manifest) {
            this.notice = { error: `deploykit names no manifest for ${product} ${version}: read the status again.` };
            this.post();
            return this.notice;
        }
        await this.deps.actions.openFile(manifest);
        return {};
    }

    /** *Set up a product*: prepared by deploykit, its project setup started; the status read again. */
    async prepareProduct(): Promise<DeployActionResult> {
        const quest = this.quest();
        if (!quest) { return { error: 'This window has no quest.' }; }
        const status = this.last && this.last.quest === quest ? this.last.read.status : undefined;
        const result = await prepareProductAction({ quest, status }, this.deps.prepare, { ...this.deps.actions, plan: (r) => this.deps.readPlan(r) });
        if (result.message || result.error) { this.notice = result; }
        if (result.message) { await this.refresh(); } else { this.post(); }
        return result;
    }

    private async onMessage(msg: { type?: string; product?: unknown; environment?: unknown; kind?: unknown; scope?: unknown; target?: unknown; action?: unknown; version?: unknown }): Promise<void> {
        try {
            switch (msg.type) {
                case 'ready':
                    if (this.last && this.last.quest === this.quest()) { this.post(); } else { await this.refresh(); }
                    return;
                case 'refresh':
                    await this.refresh();
                    return;
                case 'probe':
                    await this.refresh({ probe: true });
                    return;
                case 'openManifest':
                    if (typeof msg.product !== 'string' || typeof msg.version !== 'string') { this.notice = { error: 'The page named no release.' }; this.post(); return; }
                    await this.openManifest(msg.product, msg.version);
                    return;
                case 'action': {
                    const ref = actionRefFromMessage(msg);
                    if (!ref) { this.notice = { error: 'The page named no action.' }; this.post(); return; }
                    await this.act(ref);
                    return;
                }
                case 'prepare':
                    await this.prepareProduct();
                    return;
                case 'filter': {
                    const quest = this.quest();
                    if (!quest) { return; }
                    await this.memento.update(deployFiltersKey(quest), filtersFromMessage(msg));
                    this.post();
                    return;
                }
                default: return;
            }
        } catch (e) {
            reportException('deployPublish.onMessage', e, { type: msg?.type });
        }
    }
}

/** Register DEPLOY AND PUBLISH in @TOM DEPLOY and the command that opens it. */
export function registerDeployPublishView(context: vscode.ExtensionContext, deps: DeployPublishDeps = liveDeployPublishDeps): DeployPublishViewProvider {
    const provider = new DeployPublishViewProvider(context.extensionUri, context.workspaceState, deps);
    context.subscriptions.push(
        registerGatedWebviewViewProvider(DEPLOY_PUBLISH_VIEW_ID, provider, { webviewOptions: { retainContextWhenHidden: true } }),
        vscode.commands.registerCommand(DEPLOY_PUBLISH_COMMAND, async () => {
            await vscode.commands.executeCommand(`${DEPLOY_PUBLISH_VIEW_ID}.focus`);
            await provider.refresh();
        }),
    );
    return provider;
}

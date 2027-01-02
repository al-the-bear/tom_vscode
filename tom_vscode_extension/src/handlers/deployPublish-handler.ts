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
 * - **Refresh:** a watcher on `_ai/quests/<quest>/deploy/` (debounced), the view becoming visible, the Refresh button.
 *
 * The view presents the answer and decides nothing (tom_deploy PL-2): deploykit owns states, reasons and actions. The
 * actions (starting a setup or run as a process item) are tom_deploy dpvsx3's.
 *
 * Assets: `media/deployPublish/`.
 */

import * as vscode from 'vscode';

import { reportException } from './handler_shared.js';
import { registerGatedWebviewViewProvider } from './webviewViewGate';
import { loadWebviewHtml } from '../utils/webviewLoader';
import { WsPaths } from '../utils/workspacePaths';
import type { DeployFilters } from '../utils/deployStatus';
import { resolveTool } from '../services/buildTools';
import { currentDartBinariesConfig, runBinaryFile } from '../services/dartBinariesStatus';
import {
    DEPLOY_STATUS_TIMEOUT_MS, deployPublishState, readDeployStatus,
    type DeployPublishState, type DeployStatusRead,
} from '../services/deployStatusSource';

export const DEPLOY_PUBLISH_VIEW_ID = 'tomAi.deployPublish';
export const DEPLOY_PUBLISH_COMMAND = 'tomAi.showDeployPublish';

/** The key the filters are kept under in the workspace state, per quest. */
export const deployFiltersKey = (quest: string): string => `tomAi.deployPublish.filters.${quest}`;

/** What the view needs of the window: its quest, the status read, where the filters are kept. */
export interface DeployPublishDeps {
    currentQuest(): string | undefined;
    readStatus(quest: string): Promise<DeployStatusRead>;
    /** The folder whose changes refresh the view: `_ai/quests/<quest>/deploy`. */
    deployFolder(quest: string): string | undefined;
}

/** The live window: the quest of the workspace, deploykit found like the other tools of the binaries layer. */
export const liveDeployPublishDeps: DeployPublishDeps = {
    currentQuest: () => WsPaths.getWorkspaceQuestId() || undefined,
    readStatus: (quest) => {
        const config = currentDartBinariesConfig();
        const root = config.workspaceRoot ?? WsPaths.wsRoot ?? '';
        const tool = resolveTool('deploykit', root, config);
        return readDeployStatus({
            quest, tool, cwd: WsPaths.wsRoot ?? root,
            runner: (binary, args, cwd) => runBinaryFile(binary, args, 'deploykit :status', { cwd, timeoutMs: DEPLOY_STATUS_TIMEOUT_MS }),
        });
    },
    deployFolder: (quest) => WsPaths.ai('quests', quest, 'deploy'),
};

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
        return deployPublishState(quest, read, this.filters(quest));
    }

    private post(): void {
        if (!this.view) { return; }
        void this.view.webview.postMessage({ type: 'state', state: this.state() });
    }

    /** Read the status again (one read at a time; a refresh while one runs waits for it) and post it. */
    async refresh(): Promise<void> {
        if (this.reading) { await this.reading; }
        const quest = this.quest();
        if (!quest) { this.last = undefined; this.post(); return; }
        if (this.view) { void this.view.webview.postMessage({ type: 'loading' }); }
        this.reading = (async () => {
            try {
                this.last = { quest, read: await this.deps.readStatus(quest) };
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

    private async onMessage(msg: { type?: string; product?: unknown; environment?: unknown; kind?: unknown }): Promise<void> {
        try {
            switch (msg.type) {
                case 'ready':
                    if (this.last && this.last.quest === this.quest()) { this.post(); } else { await this.refresh(); }
                    return;
                case 'refresh':
                    await this.refresh();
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

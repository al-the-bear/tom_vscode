/* eslint-disable @typescript-eslint/no-require-imports -- the live ports load the window's modules on use */
/**
 * @TOM PRODUCT › INCOMING REQUESTS (`tomAi.incomingRequests`, release_cycles 08a_rcy4): the requests of the window's
 * selected product (services/windowSelection.ts) and the requests this quest made elsewhere
 * (services/incomingRequests.ts).
 *
 * - **No product selected:** the quest's products to pick one (the pick selects it for the window); a quest without
 *   products shows *no products*.
 * - **Incoming:** the product's proposed candidates, oldest first, a count badge on the view; **Accept**, **Refuse**
 *   (its reason asked, written to the notes), **Open in release planning** (accepts, then RELEASE PLANNING on the
 *   product with the candidate selected). The body (an interface extract through its readable rendition).
 * - **Sent:** this quest's requests with the provider, the candidate status and, once taken, the change item; *Whole
 *   quest* lists every request, not only the selected product's; **Withdraw** (the flow while not taken, else a message
 *   to the provider's release master).
 *
 * Every action is your own. The view refreshes on todo-file changes in any quest and on a change of the selection.
 * Assets: `media/incomingRequests/`.
 */

import * as vscode from 'vscode';

import { reportException } from './handler_shared.js';
import { registerGatedWebviewViewProvider } from './webviewViewGate';
import { loadWebviewHtml } from '../utils/webviewLoader';
import { WsPaths } from '../utils/workspacePaths';
import { readQuestProducts } from '../utils/questProducts';
import { windowSelection } from '../services/windowSelection';
import { TODO_REVEAL_COMMAND } from '../services/todoReveal';
import { acceptRequest, incomingRequestsState, refuseRequest, withdrawRequest, type IncomingRequestsState } from '../services/incomingRequests';
import type { PlanningPorts } from '../services/releasePlanning';

export const INCOMING_REQUESTS_VIEW_ID = 'tomAi.incomingRequests';
const RELEASE_PLANNING_COMMAND = 'tomAi.showReleasePlanning';

class IncomingRequestsViewProvider implements vscode.WebviewViewProvider {
    private view?: vscode.WebviewView;
    private subscriptions: vscode.Disposable[] = [];
    private timer?: ReturnType<typeof setTimeout>;
    private tab: 'incoming' | 'sent' = 'incoming';
    private wholeQuest = false;

    constructor(private readonly extensionUri: vscode.Uri) {}

    resolveWebviewView(view: vscode.WebviewView): void {
        this.view = view;
        view.webview.options = {
            enableScripts: true,
            localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'media'), vscode.Uri.joinPath(this.extensionUri, 'node_modules', '@vscode', 'codicons', 'dist')],
        };
        view.webview.html = loadWebviewHtml(view.webview, 'incomingRequests', {
            init: { codiconsUri: view.webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'node_modules', '@vscode', 'codicons', 'dist', 'codicon.css')).toString() },
        });
        view.webview.onDidReceiveMessage((m) => void this.onMessage(m));
        view.onDidChangeVisibility(() => { if (view.visible) { this.soon(0); } });
        view.onDidDispose(() => { for (const s of this.subscriptions.splice(0)) { s.dispose(); } this.view = undefined; });
        const questsRoot = WsPaths.ai('quests');
        if (questsRoot) {
            const w = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(questsRoot), '**/*.todo.yaml'));
            this.subscriptions.push(w, w.onDidChange(() => this.soon()), w.onDidCreate(() => this.soon()), w.onDidDelete(() => this.soon()));
        }
        const selection = windowSelection();
        if (selection) { this.subscriptions.push(selection.onDidChangeSelection(() => this.soon(0))); }
    }

    private soon(delay = 400): void {
        if (this.timer) { clearTimeout(this.timer); }
        this.timer = setTimeout(() => { this.timer = undefined; void this.post(); }, delay);
    }

    private quest(): string {
        const q = WsPaths.getWorkspaceQuestId();
        return q && q !== 'default' ? q : '';
    }

    private ports(): PlanningPorts {
        return (require('../tools/release-planning-tools') as typeof import('../tools/release-planning-tools')).livePlanningPorts();
    }

    /** The state of the view (services/incomingRequests.ts `incomingRequestsState`). */
    private state(): IncomingRequestsState {
        const quest = this.quest();
        const products = readQuestProducts(WsPaths.ai('quests') ?? '', quest).map((p) => ({ ref: `${p.id}@${quest}`, name: p.name }));
        const selected = windowSelection()?.getSelection().product;
        const { todoBodyView } = require('./questTodoPanel-handler') as typeof import('./questTodoPanel-handler');
        return incomingRequestsState(this.ports(), {
            quest, products, ...(selected ? { selected: { ref: selected.ref, product: selected.product, name: selected.name } } : {}),
            tab: this.tab, wholeQuest: this.wholeQuest, bodyView: todoBodyView,
        });
    }

    async post(message?: string, error?: string): Promise<void> {
        if (!this.view) { return; }
        try {
            const state = { ...this.state(), ...(message ? { message } : {}), ...(error ? { error } : {}) };
            const count = state.incoming.length;
            this.view.badge = count ? { value: count, tooltip: `${count} incoming request(s) of ${state.product?.ref}` } : undefined;
            void this.view.webview.postMessage({ type: 'state', state });
        } catch (e) {
            reportException('incomingRequests.post', e);
        }
    }

    private async onMessage(msg: { type?: string; product?: string; member?: string; record?: string; todo?: string; tab?: string; on?: boolean }): Promise<void> {
        try {
            const quest = this.quest();
            const product = windowSelection()?.getSelection().product;
            switch (msg.type) {
                case 'ready':
                case 'refresh':
                    await this.post();
                    return;
                case 'pickProduct': {
                    const r = msg.product ? await windowSelection()?.selectProduct(msg.product) : undefined;
                    await this.post(undefined, r && !r.ok ? r.error : undefined);
                    return;
                }
                case 'changeProduct':
                    await vscode.commands.executeCommand('tomAi.selectProduct');
                    return;
                case 'tab':
                    this.tab = msg.tab === 'sent' ? 'sent' : 'incoming';
                    await this.post();
                    return;
                case 'wholeQuest':
                    this.wholeQuest = msg.on === true;
                    await this.post();
                    return;
                case 'reveal':
                    if (msg.todo) { await vscode.commands.executeCommand(TODO_REVEAL_COMMAND, msg.todo); }
                    return;
            }
            if (!product || !msg.member && !msg.record) { return; }
            switch (msg.type) {
                case 'accept': {
                    const r = acceptRequest(this.ports(), { product: product.ref, member: msg.member!, quest });
                    await this.post(r.ok ? `Accepted ${r.record}.` : undefined, r.ok ? undefined : r.error);
                    return;
                }
                case 'refuse': {
                    const reason = (await vscode.window.showInputBox({ title: `Refuse ${msg.member}`, prompt: 'Why (written to its notes; the requester sees the refusal)', ignoreFocusOut: true }))?.trim();
                    if (!reason) { return; }
                    const r = refuseRequest(this.ports(), { product: product.ref, member: msg.member!, quest, reason });
                    await this.post(r.ok ? `Refused ${r.record}.` : undefined, r.ok ? undefined : r.error);
                    return;
                }
                case 'openPlanning': {
                    const r = acceptRequest(this.ports(), { product: product.ref, member: msg.member!, quest });
                    if (!r.ok) { await this.post(undefined, r.error); return; }
                    await vscode.commands.executeCommand(RELEASE_PLANNING_COMMAND, { product: product.ref, candidate: msg.member });
                    await this.post(`Accepted ${r.record}; it waits in RELEASE PLANNING.`);
                    return;
                }
                case 'withdraw': {
                    const ok = await vscode.window.showWarningMessage(`Withdraw the request ${msg.record}?`, { modal: true }, 'Withdraw');
                    if (ok !== 'Withdraw') { return; }
                    const r = await withdrawRequest(this.ports(), { record: msg.record!, quest }, liveSendToReleaseMaster);
                    await this.post(
                        r.ok ? (r.how === 'flow' ? `Withdrew ${r.record}.` : `${r.record} is taken (${r.changeItem}): the provider's release master ${r.delivered ? 'was told' : 'gets the message when its window is open'}.`) : undefined,
                        r.ok ? undefined : r.error,
                    );
                    return;
                }
            }
        } catch (e) {
            reportException('incomingRequests.onMessage', e, { type: msg?.type });
        }
    }
}

/**
 * A message to the release master of `release` (its lane `rel-<product>-<x>_<y>_<z>`) in `providerQuest`: true when
 * it is placed in that lane (a turn, an item, the lane's digest), false when it waits in the quest's inbox (or there
 * is no messaging in this window).
 */
async function liveSendToReleaseMaster(providerQuest: string, release: string, text: string, data: Record<string, unknown>): Promise<boolean> {
    const { releaseRunName } = require('../utils/processRuns') as typeof import('../utils/processRuns');
    const messages = (require('../tools/agentMessagesLive') as typeof import('../tools/agentMessagesLive')).liveAgentMessages();
    if (!messages) { return false; }
    const [product, version] = release.split('@');
    const delivered = (await messages.delivery.sendEvent({ quest: providerQuest, run: releaseRunName(product, version) }, text, { data, release })).delivered;
    // Placed in this window (a turn, an item, the lane's digest, a burst item): told; the inbox or dropped: not yet.
    return delivered !== 'inbox' && delivered !== 'dropped';
}

/** Register INCOMING REQUESTS in @TOM PRODUCT. */
export function registerIncomingRequestsView(context: vscode.ExtensionContext): vscode.Disposable {
    const provider = new IncomingRequestsViewProvider(context.extensionUri);
    return registerGatedWebviewViewProvider(INCOMING_REQUESTS_VIEW_ID, provider, { webviewOptions: { retainContextWhenHidden: true } });
}

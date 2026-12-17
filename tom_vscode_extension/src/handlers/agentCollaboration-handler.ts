/* eslint-disable @typescript-eslint/no-require-imports -- the stores and tools load on use */
/**
 * AGENT COLLABORATION (`tomAi.agentCollaboration`, collab_execution 10_cex1): the first view of @TOM COLLAB
 * (`tomAi-collab-sidebar`). The model is utils/agentCollabView.ts; the inputs are the agent groups and exchanges
 * store (tools/agentMessagesLive.ts), the run cards (tools/agentCollabLive.ts), the notification log's `agentCollab`
 * events, the release todo's state (tomAi_getReleaseState's view, services/releaseTodoWriter.ts), the release's
 * notification store entries (its Notifies) and its timer group (the release master's quiet check).
 *
 * Actions, each a command or a store write of the collaboration tools' own: **Answer** an open exchange (as its
 * addressee, the text yours), **Revoke** a supervisor (`loseSupervisor`: its open exchanges end), **Set parent…**
 * (`setGroupParent`), the release in RELEASES (selected, the view focused) and in the RELEASE EXPLORER.
 *
 * It redraws on a change of the collaboration store's files, the release view's watcher and when it becomes visible;
 * no timer. {@link AgentCollaborationView} is the logic with its ports (tested in
 * `__tests__/agentCollaboration-handler.test.ts`).
 */

import * as path from 'path';
import * as vscode from 'vscode';

import { buildAgentCollabView, type AgentCollabInput, type AgentCollabViewModel } from '../utils/agentCollabView';
import { setGroupParent, type AgentGroup } from '../utils/agentGroups';

export const AGENT_COLLABORATION_VIEW_ID = 'tomAi.agentCollaboration';

export interface CollabMessage {
    type?: string;
    quest?: string;
    name?: string;
    id?: string;
    release?: string;
}

export interface AgentCollaborationDeps {
    /** The model's input now (without `selected`); undefined while the collaboration is not running here. */
    input(): Omit<AgentCollabInput, 'selected'> | undefined;
    post(message: unknown): void;
    /** The answer's text, asked of you; undefined when you cancel. */
    askText(prompt: string): Promise<string | undefined>;
    /** A parent for `group` among `candidates` (`''` = no parent); undefined when you cancel. */
    pickParent(group: AgentGroup, candidates: string[]): Promise<string | undefined>;
    confirm(text: string): Promise<boolean>;
    answerExchange(id: string, text: string): { ok: boolean; error?: string };
    revoke(group: AgentGroup): void;
    setParent(quest: string, name: string, parent: string | undefined): { ok: boolean; error?: string };
    showRelease(release: string, quest: string): Promise<void>;
    openExplorer(release: string, quest: string): Promise<void>;
    showError(text: string): void;
}

/** The view's logic: the selection, the redraw, the actions. */
export class AgentCollaborationView {
    private selected?: { quest: string; name: string };
    private last?: AgentCollabViewModel;
    private lastInput?: Omit<AgentCollabInput, 'selected'>;

    constructor(private readonly deps: AgentCollaborationDeps) {}

    /** Read and post the view. */
    refresh(): AgentCollabViewModel | undefined {
        this.lastInput = this.deps.input();
        if (!this.lastInput) { this.deps.post({ type: 'state', view: { picker: [] } }); return undefined; }
        this.last = buildAgentCollabView({ ...this.lastInput, ...(this.selected ? { selected: this.selected } : {}) });
        this.deps.post({ type: 'state', view: this.last });
        return this.last;
    }

    private group(quest?: string, name?: string): AgentGroup | undefined {
        return this.lastInput?.groups.groups.find((g) => g.quest === quest && g.name === name);
    }

    async handle(msg: CollabMessage): Promise<void> {
        switch (msg?.type) {
            case 'ready':
            case 'refresh':
                this.refresh();
                return;
            case 'select':
                if (msg.quest && msg.name) { this.selected = { quest: msg.quest, name: msg.name }; }
                this.refresh();
                return;
            case 'answer': {
                const x = this.lastInput?.exchanges.find((e) => e.id === msg.id);
                if (!x) { return; }
                const text = await this.deps.askText(`Answer ${x.from.quest}/${x.from.run}'s ${x.kind} for ${x.to.quest}/${x.to.run}: ${x.text.split('\n')[0]}`);
                if (!text) { return; }
                const r = this.deps.answerExchange(x.id, text);
                if (!r.ok) { this.deps.showError(`Answer ${x.id}: ${r.error ?? 'refused'}`); }
                this.refresh();
                return;
            }
            case 'revoke': {
                const g = this.group(msg.quest, msg.name);
                if (!g?.supervisor) { return; }
                if (!(await this.deps.confirm(`Revoke ${g.supervisor.quest}/${g.supervisor.run} as the supervisor of ${g.name}? Its open exchanges end.`))) { return; }
                this.deps.revoke(g);
                this.refresh();
                return;
            }
            case 'setParent': {
                const g = this.group(msg.quest, msg.name) ?? (msg.quest && msg.name ? { quest: msg.quest, name: msg.name } : undefined);
                if (!g) { return; }
                const candidates = [...new Set((this.lastInput?.groups.groups ?? []).filter((x) => !(x.quest === g.quest && x.name === g.name)).map((x) => x.name))];
                const parent = await this.deps.pickParent(g, candidates);
                if (parent === undefined) { return; }
                const r = this.deps.setParent(g.quest, g.name, parent || undefined);
                if (!r.ok) { this.deps.showError(`Set parent of ${g.name}: ${r.error ?? 'refused'}`); }
                this.refresh();
                return;
            }
            case 'showRelease':
                if (msg.release && msg.quest) { await this.deps.showRelease(msg.release, msg.quest); }
                return;
            case 'openExplorer':
                if (msg.release && msg.quest) { await this.deps.openExplorer(msg.release, msg.quest); }
                return;
        }
    }
}

// ---------------------------------------------------------------------------
// Live
// ---------------------------------------------------------------------------

/** The model's live input. */
export function liveCollabInput(): Omit<AgentCollabInput, 'selected'> | undefined {
    const { liveAgentMessages } = require('../tools/agentMessagesLive') as typeof import('../tools/agentMessagesLive');
    const { liveAgentCollabDeps } = require('../tools/agentCollabLive') as typeof import('../tools/agentCollabLive');
    const { WsPaths } = require('../utils/workspacePaths') as typeof import('../utils/workspacePaths'); // eslint-disable-line @typescript-eslint/naming-convention
    const live = liveAgentMessages();
    const deps = liveAgentCollabDeps();
    if (!live || !deps) { return undefined; }
    const members = deps.members();
    const log = require('../services/notificationLog') as typeof import('../services/notificationLog');
    const file = log.notificationLogFile();
    const events = file ? log.readNotificationEvents(file).filter((e) => e.type === 'agentCollab') : [];
    const releaseState = (release: string) => {
        try {
            const { liveReleaseTodoWriterPorts } = require('../tools/release-todo-tools') as typeof import('../tools/release-todo-tools');
            const { getReleaseState } = require('../services/releaseTodoWriter') as typeof import('../services/releaseTodoWriter');
            const r = getReleaseState(liveReleaseTodoWriterPorts(), { release });
            return r.ok ? r.releaseTodo : undefined;
        } catch { return undefined; }
    };
    const notified = (release: string): string[] => {
        try { return ((require('../services/notificationStore') as typeof import('../services/notificationStore')).notificationStore()?.list({ release }) ?? []).map((e) => e.name); } catch { return []; }
    };
    const timing = (release: string) => {
        try {
            const { TimerEngine } = require('../managers/timerEngine') as typeof import('../managers/timerEngine'); // eslint-disable-line @typescript-eslint/naming-convention
            const at = release.indexOf('@');
            const { releaseTimerGroupName } = require('../utils/timerGroups') as typeof import('../utils/timerGroups');
            const group = releaseTimerGroupName(release.slice(0, at), release.slice(at + 1));
            const qc = TimerEngine.instance?.entries.find((e) => e.group === group && e.kind === 'quiet-check');
            const store = (require('../services/notificationStore') as typeof import('../services/notificationStore')).notificationStore()?.list({ release }) ?? [];
            const lastEvent = store.map((e) => e.at).sort().pop();
            return {
                ...(qc ? { quietCheck: { ...(qc.lastSentAt ? { lastAt: qc.lastSentAt } : {}), ...(qc.intervalMinutes ? { everyMinutes: qc.intervalMinutes } : {}) } } : {}),
                ...(lastEvent ? { lastEvent } : {}),
            };
        } catch { return {}; }
    };
    const quests = [...new Set([WsPaths.getWorkspaceQuestId() ?? '', ...members.map((m) => m.quest)].filter(Boolean))];
    return { groups: deps.groups(), members, cardOf: (r) => deps.card(r), exchanges: live.store.exchanges(), events, releaseState, notified, timing, quests };
}

class AgentCollaborationProvider implements vscode.WebviewViewProvider {
    private view?: vscode.WebviewView;
    readonly logic: AgentCollaborationView;

    constructor(private readonly extensionUri: vscode.Uri) {
        this.logic = new AgentCollaborationView({
            input: liveCollabInput,
            post: (m) => { void this.view?.webview.postMessage(m); },
            askText: async (prompt) => (await vscode.window.showInputBox({ title: 'Answer', prompt, ignoreFocusOut: true }))?.trim() || undefined,
            pickParent: async (group, candidates) => {
                const pick = await vscode.window.showQuickPick([{ label: '(no parent)', value: '' }, ...candidates.map((c) => ({ label: c, value: c }))], { title: `The parent group of ${group.name}` });
                return pick?.value;
            },
            confirm: async (text) => (await vscode.window.showWarningMessage(text, { modal: true }, 'Yes')) === 'Yes',
            answerExchange: (id, text) => {
                const { liveAgentMessages } = require('../tools/agentMessagesLive') as typeof import('../tools/agentMessagesLive');
                const store = liveAgentMessages()?.store;
                const x = store?.exchange(id);
                if (!store || !x) { return { ok: false, error: 'the exchange is gone' }; }
                const r = store.answer(id, x.to, `(answered by the user) ${text}`);
                return r.ok ? { ok: true } : { ok: false, error: r.error };
            },
            revoke: (group) => {
                const { liveAgentCollabDeps } = require('../tools/agentCollabLive') as typeof import('../tools/agentCollabLive');
                const { loseSupervisor } = require('../tools/agent-collab-tools') as typeof import('../tools/agent-collab-tools');
                const deps = liveAgentCollabDeps();
                if (deps) { loseSupervisor(deps, group, 'revoked by the user (AGENT COLLABORATION)'); }
            },
            setParent: (quest, name, parent) => {
                const { liveAgentMessages } = require('../tools/agentMessagesLive') as typeof import('../tools/agentMessagesLive');
                const store = liveAgentMessages()?.store;
                if (!store) { return { ok: false, error: 'the collaboration is not running here' }; }
                const r = store.updateGroups((file) => setGroupParent(file, quest, name, parent));
                return r.ok ? { ok: true } : { ok: false, error: (r as { error?: string }).error };
            },
            showRelease: async (release, quest) => {
                await vscode.commands.executeCommand('tomAi.selectRelease', release, quest);
                await vscode.commands.executeCommand('tomAi.releases.focus');
            },
            openExplorer: async (release, quest) => { await vscode.commands.executeCommand('tomAi.showReleaseExplorer', { release, quest }); },
            showError: (text) => { void vscode.window.showWarningMessage(text); },
        });
    }

    resolveWebviewView(view: vscode.WebviewView): void {
        this.view = view;
        view.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'media')] };
        const { loadWebviewHtml } = require('../utils/webviewLoader') as typeof import('../utils/webviewLoader');
        view.webview.html = loadWebviewHtml(view.webview, 'agentCollaboration', { init: {} });
        view.webview.onDidReceiveMessage((msg: CollabMessage) => { void this.logic.handle(msg); });
        view.onDidChangeVisibility(() => { if (view.visible) { this.logic.refresh(); } });
        view.onDidDispose(() => { this.view = undefined; });
    }

    redraw(): void { if (this.view?.visible) { this.logic.refresh(); } }
}

/** Register AGENT COLLABORATION (activation). */
export function registerAgentCollaboration(context: vscode.ExtensionContext): void {
    const { registerGatedWebviewViewProvider } = require('./webviewViewGate') as typeof import('./webviewViewGate');
    const provider = new AgentCollaborationProvider(context.extensionUri);
    context.subscriptions.push(registerGatedWebviewViewProvider(AGENT_COLLABORATION_VIEW_ID, provider, { webviewOptions: { retainContextWhenHidden: true } }));
    // The collaboration store's files (groups, exchanges) and the release view's inputs.
    const dir = path.join(context.globalStorageUri.fsPath, 'collab');
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(dir), '*'));
    const redraw = (): void => provider.redraw();
    context.subscriptions.push(watcher, watcher.onDidChange(redraw), watcher.onDidCreate(redraw), watcher.onDidDelete(redraw));
    const { releaseViewWatcher } = require('../services/releaseViewWatcher') as typeof import('../services/releaseViewWatcher');
    const rv = releaseViewWatcher();
    if (rv) { context.subscriptions.push(rv.onDidChange(redraw)); }
}

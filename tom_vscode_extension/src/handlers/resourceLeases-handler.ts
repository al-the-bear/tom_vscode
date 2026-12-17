/* eslint-disable @typescript-eslint/no-require-imports -- the lease store, the queue and the tools load on use */
/**
 * RESOURCE LEASES (`tomAi.resourceLeases`): the second view of @TOM COLLAB, below AGENT COLLABORATION. The model is
 * utils/resourceLeasesView.ts; the inputs are the lease tables (services/leaseStore.ts through tools/leasesLive.ts),
 * this window's queue items (holders, mode, failed items, the items waiting for leases) and the machine's resource
 * log (services/resourceLog.ts).
 *
 * **Loading:** the tables are fetched on opening, on **Refresh** and every {@link LEASE_POLL_MS} while the view is
 * visible — only those of repositories with recent leases, this window's and the release leases' table
 * (`leaseRepositoriesToRead`). A change of the queue redraws from the tables read, without fetching.
 *
 * **Actions** (the user's): **Clean up** a stale lease and **Free** one that is not stale (confirmed, naming the
 * holder; Free warns that its run may still be working), **Release** this window's own lease, **Reset…** an
 * unreadable table (confirmed), **Proceed anyway** for an item waiting for leases. Each writes the resource log.
 *
 * {@link ResourceLeasesView} is the logic with its ports (tested in `__tests__/resourceLeases-handler.test.ts`).
 */

import * as vscode from 'vscode';

import type { Lease } from '../utils/leaseTable';
import { buildResourceLeasesView, type LeaseTableRead, type ResourceLeasesInput, type ResourceLeasesModel } from '../utils/resourceLeasesView';

export const RESOURCE_LEASES_VIEW_ID = 'tomAi.resourceLeases';
/** The tables are fetched again this often while the view is visible. */
export const LEASE_POLL_MS = 5 * 60 * 1000;

export interface LeasesMessage {
    type?: string;
    repository?: string;
    id?: string;
    quest?: string;
}

type Outcome = { ok: true } | { ok: false; error: string };

export interface ResourceLeasesDeps {
    /** The tables to read (`leaseRepositoriesToRead`). */
    keys(): string[];
    read(key: string): Promise<LeaseTableRead>;
    /** The rest of the model's input: paths, clock, this window, its items, the waiting items, the log, refusing remotes. */
    context(): Omit<ResourceLeasesInput, 'tables' | 'logFilter'>;
    post(msg: { type: 'state'; view: ResourceLeasesModel; loading?: boolean }): void;
    confirm(text: string, action: string): Promise<boolean>;
    free(key: string, id: string): Promise<Outcome>;
    /** Release this window's own lease (its holder from the table). */
    release(key: string, lease: Lease): Promise<Outcome>;
    reset(key: string): Promise<Outcome>;
    /** The queue's Proceed anyway; false when the item no longer waits. */
    proceedAnyway(id: string): boolean;
    showError(text: string): void;
}

/** The view's logic: the tables read, the log filter, the actions. */
export class ResourceLeasesView {
    private tables: LeaseTableRead[] = [];
    private filter: { repository?: string; quest?: string } = {};
    private loaded = false;
    private loading?: Promise<void>;

    constructor(private readonly deps: ResourceLeasesDeps) {}

    /** The tables last read (BRANCHES reads a branch's lease from them). */
    lastTables(): readonly LeaseTableRead[] { return this.tables; }

    /** Draw from the tables read. */
    redraw(loading = false): void {
        const view = buildResourceLeasesView({ ...this.deps.context(), tables: this.tables, logFilter: this.filter });
        this.deps.post({ type: 'state', view, ...(loading ? { loading } : {}) });
    }

    /** Fetch the tables, then draw; one load at a time. */
    load(): Promise<void> {
        this.loading ??= (async () => {
            this.redraw(true);
            try {
                this.tables = await Promise.all(this.deps.keys().map((k) => this.deps.read(k)));
                this.loaded = true;
            } finally {
                this.loading = undefined;
            }
            this.redraw();
        })();
        return this.loading;
    }

    private leaseOf(key: string, id: string): Lease | undefined {
        const t = this.tables.find((x) => x.ok && x.repository === key);
        return t?.ok ? t.table.leases.find((l) => l.id === id) : undefined;
    }

    private async act(run: () => Promise<Outcome>): Promise<void> {
        const r = await run();
        if (!r.ok) { this.deps.showError(r.error); }
        await this.load();
    }

    async handle(msg: LeasesMessage): Promise<void> {
        switch (msg.type) {
            case 'ready':
                if (this.loaded) { this.redraw(); } else { await this.load(); }
                return;
            case 'refresh': await this.load(); return;
            case 'filter':
                this.filter = { ...(msg.repository ? { repository: msg.repository } : {}), ...(msg.quest ? { quest: msg.quest } : {}) };
                this.redraw();
                return;
            case 'cleanUp':
            case 'free': {
                const lease = msg.repository && msg.id ? this.leaseOf(msg.repository, msg.id) : undefined;
                if (!lease) { this.deps.showError('The lease is gone: refresh.'); return; }
                const who = `${lease.holder.quest}/${lease.holder.run}${lease.holder.todo ? `/${lease.holder.todo}` : ''} on ${lease.holder.machine} (renewed ${lease.renewedAt})`;
                const text = msg.type === 'cleanUp'
                    ? `Free the stale lease of ${who}? Its resources: ${lease.resources.join(', ')}.`
                    : `Free the lease of ${who}? It is not stale: its run may still be working on ${lease.resources.join(', ')}.`;
                if (!await this.deps.confirm(text, msg.type === 'cleanUp' ? 'Clean up' : 'Free')) { return; }
                await this.act(() => this.deps.free(msg.repository!, msg.id!));
                return;
            }
            case 'release': {
                const lease = msg.repository && msg.id ? this.leaseOf(msg.repository, msg.id) : undefined;
                if (!lease) { this.deps.showError('The lease is gone: refresh.'); return; }
                await this.act(() => this.deps.release(msg.repository!, lease));
                return;
            }
            case 'reset': {
                if (!msg.repository) { return; }
                const text = `Reset the unreadable lease table of ${this.deps.context().pathOf(msg.repository) ?? msg.repository}? It is replaced by an empty table: every lease it held, on every machine, is gone.`;
                if (!await this.deps.confirm(text, 'Reset')) { return; }
                await this.act(() => this.deps.reset(msg.repository!));
                return;
            }
            case 'proceedAnyway':
                if (msg.id && !this.deps.proceedAnyway(msg.id)) { this.deps.showError(`${msg.id} no longer waits for leases.`); }
                this.redraw();
                return;
        }
    }
}

// ---------------------------------------------------------------------------
// Live
// ---------------------------------------------------------------------------

function queue(): typeof import('../managers/promptQueueManager').PromptQueueManager.prototype | undefined {
    try { return (require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager')).PromptQueueManager.instance; } catch { return undefined; }
}

/** The live context: repos.yaml paths, this window's items with their mode, the waiting items, the resource log. */
function liveContext(): Omit<ResourceLeasesInput, 'tables' | 'logFilter'> {
    const live = require('../tools/leasesLive') as typeof import('../tools/leasesLive');
    const { leaseKeyOfRemote } = require('../services/leaseStore') as typeof import('../services/leaseStore');
    const { resourceLog } = require('../services/resourceLog') as typeof import('../services/resourceLog');
    const { hostSlugOf } = require('../utils/hostSlug') as typeof import('../utils/hostSlug');
    const paths = new Map(live.liveLeaseRepositories().flatMap((r) => { const k = leaseKeyOfRemote(r.url); return k ? [[k, r.path] as const] : []; }));
    const q = queue();
    const base = live.liveQueueLeasePorts().holderBase();
    return {
        pathOf: (key) => paths.get(key),
        now: new Date(),
        self: { machine: hostSlugOf(), window: base.window },
        item: (id) => {
            const it = q?.getById(id);
            if (!it || !q) { return undefined; }
            const ref = q.leaseToolItem(id);
            const work = it.leaseWork as (typeof it.leaseWork & { action?: 'claim' | 'check' | 'none'; group?: string }) | undefined;
            let mode: { mode: string; source: string; from?: string } | undefined;
            let releaseTodo: string | undefined;
            try {
                const { liveUnitMode } = require('../services/revisioningModeLookup') as typeof import('../services/revisioningModeLookup');
                const unitId = work?.group ?? work?.currentTodo ?? ref?.todo;
                if (ref && unitId) {
                    const m = liveUnitMode(ref.quest, { kind: work?.group ? 'group' : 'todo', id: unitId }, ref.run);
                    mode = { mode: m.mode, source: m.source, ...(m.from ? { from: m.from } : {}) };
                }
                const { liveReleaseLeaseToolDeps } = require('../tools/lease-tools') as typeof import('../tools/lease-tools');
                if (it.process) { releaseTodo = liveReleaseLeaseToolDeps.releaseTodoOf(id)?.todoId; }
            } catch { /* the mode stays unknown */ }
            return { title: (it.originalText ?? '').split('\n')[0].slice(0, 80), status: it.status, ...(releaseTodo ? { releaseTodo } : {}), ...(mode ? { mode } : {}), ...(work?.action ? { action: work.action } : {}) };
        },
        waiting: (q?.items ?? []).filter((i) => i.leaseWork?.wait).map((i) => {
            const ref = q!.leaseToolItem(i.id);
            return { id: i.id, title: (i.originalText ?? '').split('\n')[0].slice(0, 80), quest: ref?.quest ?? '', run: ref?.run ?? '', since: i.leaseWork!.wait!.since, attempt: i.leaseWork!.wait!.attempt, text: i.leaseWork!.wait!.text };
        }),
        log: resourceLog()?.entries() ?? [],
        refusing: live.liveLeaseStore()?.refusing() ?? [],
    };
}

/** The live keys to read: recent log entries, this window's holdings, the named resources' table. */
function liveKeys(): string[] {
    const live = require('../tools/leasesLive') as typeof import('../tools/leasesLive');
    const { resourceLog } = require('../services/resourceLog') as typeof import('../services/resourceLog');
    const { leaseRepositoriesToRead } = require('../utils/resourceLeasesView') as typeof import('../utils/resourceLeasesView');
    const holdings = live.liveLeaseHoldings()?.read();
    const held = (holdings?.holders ?? []).flatMap((h) => h.repositories);
    return leaseRepositoriesToRead(resourceLog()?.entries() ?? [], held, live.liveReleaseLeasePorts()?.namedRepository(), new Date());
}

const NO_STORE: Outcome = { ok: false, error: 'No lease store (no Tom root).' };
const outcome = (r: { ok: boolean; error?: string }): Outcome => (r.ok ? { ok: true } : { ok: false, error: r.error ?? 'failed' });

class ResourceLeasesProvider implements vscode.WebviewViewProvider {
    private view?: vscode.WebviewView;
    private timer?: ReturnType<typeof setInterval>;
    readonly logic: ResourceLeasesView;

    constructor(private readonly extensionUri: vscode.Uri) {
        const live = (): typeof import('../tools/leasesLive') => require('../tools/leasesLive') as typeof import('../tools/leasesLive');
        this.logic = new ResourceLeasesView({
            keys: liveKeys,
            read: async (key) => live().liveLeaseStore()?.read(key) ?? { ok: false, repository: key, code: 'notCoordinated', error: 'no lease store (no Tom root)' },
            context: liveContext,
            post: (msg) => { void this.view?.webview.postMessage(msg); },
            confirm: async (text, action) => (await vscode.window.showWarningMessage(text, { modal: true }, action)) === action,
            free: async (key, id) => { const s = live().liveLeaseStore(); return s ? outcome(await s.free(key, id)) : NO_STORE; },
            release: async (key, lease) => {
                const s = live().liveLeaseStore();
                if (!s) { return NO_STORE; }
                const r = await s.release(lease.holder, [key], lease.resources);
                live().liveLeaseHoldings()?.dropRepository(lease.holder, key);
                return r.failures.length ? { ok: false, error: r.failures.map((f) => f.error).join('; ') } : { ok: true };
            },
            reset: async (key) => { const s = live().liveLeaseStore(); return s ? outcome(await s.reset(key)) : NO_STORE; },
            proceedAnyway: (id) => queue()?.proceedAnywayLeases(id) ?? false,
            showError: (text) => { void vscode.window.showWarningMessage(text); },
        });
    }

    resolveWebviewView(view: vscode.WebviewView): void {
        this.view = view;
        view.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'media')] };
        const { loadWebviewHtml } = require('../utils/webviewLoader') as typeof import('../utils/webviewLoader');
        view.webview.html = loadWebviewHtml(view.webview, 'resourceLeases', { init: {} });
        view.webview.onDidReceiveMessage((msg: LeasesMessage) => { void this.logic.handle(msg); });
        const poll = (): void => {
            if (this.timer) { clearInterval(this.timer); this.timer = undefined; }
            if (view.visible) { this.timer = setInterval(() => { void this.logic.load(); }, LEASE_POLL_MS); }
        };
        view.onDidChangeVisibility(() => { poll(); if (view.visible) { void this.logic.load(); } });
        view.onDidDispose(() => { if (this.timer) { clearInterval(this.timer); } this.view = undefined; });
        poll();
    }

    redraw(): void { if (this.view?.visible) { this.logic.redraw(); } }
}

let provider: ResourceLeasesProvider | undefined;

/** The lease tables RESOURCE LEASES read last (BRANCHES shows a branch's lease from them); none before it opened. */
export function lastReadLeaseTables(): readonly LeaseTableRead[] {
    return provider?.logic.lastTables() ?? [];
}

/** Register RESOURCE LEASES (activation). */
export function registerResourceLeases(context: vscode.ExtensionContext): void {
    const { registerGatedWebviewViewProvider } = require('./webviewViewGate') as typeof import('./webviewViewGate');
    provider = new ResourceLeasesProvider(context.extensionUri);
    context.subscriptions.push(registerGatedWebviewViewProvider(RESOURCE_LEASES_VIEW_ID, provider, { webviewOptions: { retainContextWhenHidden: true } }));
    const q = queue();
    if (q) { context.subscriptions.push(q.onDidChange(() => provider?.redraw())); }
}

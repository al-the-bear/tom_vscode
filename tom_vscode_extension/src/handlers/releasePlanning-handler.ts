/* eslint-disable @typescript-eslint/no-require-imports -- the live ports and the tools load on use */
/**
 * RELEASE PLANNING (release_cycles 08a_rcy3): an editor-area page per quest window, `tomAi.showReleasePlanning`
 * (`@T: Release Planning`) — a kanban board per product (utils/releasePlanningBoard.ts): the candidates column and
 * one column per release of the product that is planned or in work. A product picker shows only when the quest holds
 * several products.
 *
 * It reads the todo files (pointers resolved) and the `PRM`s (the TypeScript runtime, in-process) through the
 * planning service's live ports (tools/release-planning-tools.ts) and writes only through services/releasePlanning.ts
 * and the candidates write path (services/releaseCandidates.ts), as your own actions (caller `user`):
 *
 * - **a move** (drag and drop): a candidate onto a release takes it; a card back to the candidates takes it out (from
 *   `specified` on a drop you confirm, with its reason); between two releases moves it — into a release in work as
 *   taken out of the one and taken into the other (an emergency taking an item planned for a minor);
 * - **New planned release** (version, kind, line), **Abandon planned release** (its members to another column or back
 *   to the candidates), **Confirm** on a column with proposal cards, **Start release** (a planned patch or minor) and
 *   **Sync from specification** once their tools exist (`tomAi.startRelease`, `tomAi_syncSpecTodos`), **Show in todo
 *   panel** on every card (services/todoReveal.ts); a column's version opens its RELEASE EXPLORER page.
 *
 * The page rereads on todo-file and `PRM` changes; a refused write (a check, or a file another window changed since
 * it was read) rereads and shows the reason on its card.
 *
 * Assets: media/releasePlanning/.
 */

import * as path from 'path';
import * as vscode from 'vscode';

import { getExtensionPath } from './handler_shared';
import { loadWebviewHtml } from '../utils/webviewLoader';
import { WsPaths } from '../utils/workspacePaths';
import { getLayout } from '../utils/workspaceLayout';
import { buildPlanningBoard, type BoardCandidate, type BoardInput, type BoardRelease, type PlanningBoard } from '../utils/releasePlanningBoard';
import { TODO_REVEAL_COMMAND } from '../services/todoReveal';
import type { PlanningCaller, PlanningPorts } from '../services/releasePlanning';

export const RELEASE_PLANNING_VIEW_TYPE = 'tomAi.releasePlanningEditor';
export const RELEASE_PLANNING_COMMAND = 'tomAi.showReleasePlanning';
const START_RELEASE_COMMAND = 'tomAi.startRelease';
const SYNC_SPEC_TODOS_TOOL = 'tomAi_syncSpecTodos';

/** A message from the page. */
interface PageMessage {
    type?: string;
    product?: string;
    key?: string;
    todo?: string;
    from?: string;
    to?: string;
    asks?: boolean;
    release?: string;
}

const planning = () => require('../services/releasePlanning') as typeof import('../services/releasePlanning');
const candidates = () => require('../services/releaseCandidates') as typeof import('../services/releaseCandidates');

/** The board's input from the live stores (see the module comment). */
export function liveBoardInput(ports: PlanningPorts, quest: string, product: string, products: string[], tools: BoardInput['tools']): BoardInput {
    const listed = planning().planReleaseCandidates(ports, { product: `${product}@${quest}` });
    const rows: BoardCandidate[] = listed.ok ? (listed.candidates as BoardCandidate[]) : [];
    const releases: BoardRelease[] = [];
    const { productFolders } = require('../tools/releaseCandidatesLive') as typeof import('../tools/releaseCandidatesLive');
    const { productReleases } = require('../utils/productFolder') as typeof import('../utils/productFolder');
    const folders = productFolders(quest, product);
    const resolver = ports.candidates.resolver();
    const live = resolver.liveEntries(quest);
    const started = (release: string): boolean => live.some((t) => t.entry.group_kind === 'release' && t.entry.release === release);
    const root = getLayout()?.root ?? '';
    if (folders) {
        for (const version of productReleases(folders.specRoot)) {
            const prm = ports.readPrm(quest, product, version);
            if (!prm) { continue; }
            const release = `${product}@${version}`;
            const abs = path.join(folders.releasesDir, version);
            releases.push({
                release, version, kind: prm.kind, ...(prm.line ? { line: prm.line } : {}), status: prm.status,
                path: root ? path.relative(root, abs).split(path.sep).join('/') : abs, items: prm.items, started: started(release),
            });
        }
    }
    // A planned release without a PRM (a product without a specification): its change-set group's plan.
    for (const g of live.filter((t) => t.entry.group_kind === 'change_set' && t.entry.product === product)) {
        const release = String(g.entry.release ?? '');
        if (releases.some((r) => r.release === release)) { continue; }
        const plan = candidates().changeSetPlan(g.entry);
        if (!plan) { continue; }
        releases.push({ release, version: release.split('@')[1] ?? '', kind: plan.kind, line: plan.line, status: 'planned', started: started(release) });
    }
    const changeItemTodos = ports.candidates.quests().flatMap((q) => resolver.liveEntries(q)
        .filter((t) => typeof t.entry.change_item === 'string' && String(t.entry.change_item).startsWith(`${product}@`))
        .map((t) => ({ record: `${t.quest}/${String(t.entry.id)}`, ...(t.entry.title ? { title: String(t.entry.title) } : {}), changeItem: String(t.entry.change_item) })));
    return { quest, product, products, candidates: rows, releases, changeItemTodos, today: new Date().toISOString().slice(0, 10), ...(tools ? { tools } : {}) };
}

/** The reasons of a refused plan, in one line. */
function reasonOf(result: { ok: boolean; error?: string; items?: Array<{ refused?: string; error?: string }> }): string {
    const items = (result.items ?? []).filter((i) => i.refused).map((i) => i.error ?? i.refused);
    return items.length ? items.join('; ') : result.error ?? 'refused';
}

class ReleasePlanningPage {
    private panel?: vscode.WebviewPanel;
    private subscriptions: vscode.Disposable[] = [];
    private timer?: ReturnType<typeof setTimeout>;
    private product?: string;
    /** The quest whose product the page shows: a `<product>@<quest>` it was opened on, else the window's. */
    private productQuest?: string;
    private board?: PlanningBoard;
    /** The card to select on the next board (INCOMING REQUESTS' Open in release planning). */
    private selected?: string;

    constructor(private readonly context: vscode.ExtensionContext) {}

    open(product?: string, candidate?: string): void {
        if (product) {
            const at = product.indexOf('@');
            this.product = at > 0 ? product.slice(0, at) : product;
            this.productQuest = at > 0 ? product.slice(at + 1) : undefined;
        }
        if (candidate) { this.selected = candidate; }
        if (this.panel) { this.panel.reveal(); this.schedule(0); return; }
        const extPath = getExtensionPath() ?? this.context.extensionPath;
        const panel = vscode.window.createWebviewPanel(RELEASE_PLANNING_VIEW_TYPE, 'Release Planning',
            { viewColumn: vscode.ViewColumn.Active, preserveFocus: false },
            {
                enableScripts: true, retainContextWhenHidden: true,
                localResourceRoots: [vscode.Uri.file(path.join(extPath, 'media')), vscode.Uri.file(path.join(extPath, 'node_modules', '@vscode', 'codicons', 'dist'))],
            });
        this.panel = panel;
        const codicons = panel.webview.asWebviewUri(vscode.Uri.file(path.join(extPath, 'node_modules', '@vscode', 'codicons', 'dist', 'codicon.css'))).toString();
        panel.webview.html = loadWebviewHtml(panel.webview, 'releasePlanning', { init: { codiconsUri: codicons } });
        panel.webview.onDidReceiveMessage((msg: PageMessage) => void this.handle(msg));
        panel.onDidDispose(() => {
            for (const s of this.subscriptions) { s.dispose(); }
            this.subscriptions = [];
            this.panel = undefined;
            if (this.timer) { clearTimeout(this.timer); this.timer = undefined; }
        });
        // Reread on todo-file and PRM changes.
        const questsRoot = WsPaths.ai('quests');
        if (questsRoot) {
            const todos = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(questsRoot), '**/*.todo.yaml'));
            this.subscriptions.push(todos, todos.onDidChange(() => this.schedule()), todos.onDidCreate(() => this.schedule()), todos.onDidDelete(() => this.schedule()));
        }
        const prms = vscode.workspace.createFileSystemWatcher('**/releases/*/*.prm.tomspecs.yaml');
        this.subscriptions.push(prms, prms.onDidChange(() => this.schedule()), prms.onDidCreate(() => this.schedule()), prms.onDidDelete(() => this.schedule()));
        this.schedule(0);
    }

    private schedule(delay = 300): void {
        if (!this.panel) { return; }
        if (this.timer) { clearTimeout(this.timer); }
        this.timer = setTimeout(() => { this.timer = undefined; void this.update(); }, delay);
    }

    private quest(): string { return this.productQuest || WsPaths.getWorkspaceQuestId() || 'default'; }

    private ports(): PlanningPorts {
        return (require('../tools/release-planning-tools') as typeof import('../tools/release-planning-tools')).livePlanningPorts();
    }

    private caller(): PlanningCaller { return { actor: 'user', quest: this.quest() }; }

    private async update(refused?: { key: string; reason: string }): Promise<void> {
        if (!this.panel) { return; }
        const quest = this.quest();
        const { readQuestProducts } = require('../utils/questProducts') as typeof import('../utils/questProducts');
        const products = readQuestProducts(WsPaths.ai('quests') ?? '', quest).map((p) => p.id);
        if (!this.product || !products.includes(this.product)) { this.product = products[0]; }
        if (!this.product) {
            void this.panel.webview.postMessage({ type: 'empty', quest, text: `Quest ${quest} has no product: add one in PRODUCT MANAGEMENT first.` });
            return;
        }
        const commands = await vscode.commands.getCommands(true);
        let syncSpecTodos = false;
        try { syncSpecTodos = (require('../tools/tool-executors') as typeof import('../tools/tool-executors')).ALL_SHARED_TOOLS.some((t) => t.name === SYNC_SPEC_TODOS_TOOL); } catch { /* not loaded */ }
        try {
            this.board = buildPlanningBoard(liveBoardInput(this.ports(), quest, this.product, products, { startRelease: commands.includes(START_RELEASE_COMMAND), syncSpecTodos }));
        } catch (e) {
            void this.panel.webview.postMessage({ type: 'empty', quest, text: `The board could not be read: ${(e as Error).message}` });
            return;
        }
        const selected = this.selected;
        this.selected = undefined;
        void this.panel.webview.postMessage({ type: 'board', board: this.board, ...(refused ? { refused } : {}), ...(selected ? { selected } : {}) });
    }

    private columnRelease(id: string | undefined): string | undefined {
        return id?.startsWith('release:') ? id.slice('release:'.length) : undefined;
    }

    /** A move of the page (see the module comment); refused, the board is read again and the reason shown on the card. */
    private async move(msg: PageMessage): Promise<void> {
        const todo = String(msg.todo ?? '');
        const key = String(msg.key ?? todo);
        const ports = this.ports();
        const caller = this.caller();
        const { planChangeSet } = planning();
        const fromRelease = this.columnRelease(msg.from);
        const toRelease = this.columnRelease(msg.to);
        let reason: string | undefined;
        if (msg.asks) {
            const what = toRelease ? `Move ${todo} from ${fromRelease} to ${toRelease}?` : `Drop ${todo} from ${fromRelease}?`;
            const yes = await vscode.window.showWarningMessage(what, { modal: true, detail: 'Specification is already written for this item: dropping or moving it must be undone or carried in the documents.' }, 'Yes');
            if (yes !== 'Yes') { return; }
            reason = (await vscode.window.showInputBox({ title: what, prompt: 'Why (recorded with the item)', ignoreFocusOut: true }))?.trim();
            if (!reason) { return; }
        }
        let result: { ok: boolean; error?: string; items?: Array<{ refused?: string; error?: string }> };
        if (!fromRelease && toRelease) {
            result = await planChangeSet(ports, { release: toRelease, add: [{ todo }] }, caller);
        } else if (fromRelease && !toRelease) {
            result = await planChangeSet(ports, { release: fromRelease, remove: [{ todo, ...(reason ? { reason } : {}) }] }, caller);
        } else if (fromRelease && toRelease) {
            const target = this.board?.columns.find((c) => c.release === toRelease);
            if (target && !target.planned) {
                // Into a release in work: out of the one, into the other; the first undone when the second is refused.
                result = await planChangeSet(ports, { release: fromRelease, remove: [{ todo, ...(reason ? { reason } : {}) }] }, caller);
                if (result.ok) {
                    const taken = await planChangeSet(ports, { release: toRelease, add: [{ todo }] }, caller);
                    if (!taken.ok) { await planChangeSet(ports, { release: fromRelease, add: [{ todo }] }, caller); }
                    result = taken;
                }
            } else {
                result = await planChangeSet(ports, { release: fromRelease, move: [{ todo, to: toRelease, ...(reason ? { reason } : {}) }] }, caller);
            }
        } else {
            return;
        }
        await this.update(result.ok ? undefined : { key, reason: reasonOf(result) });
    }

    private async newRelease(): Promise<void> {
        const version = (await vscode.window.showInputBox({ title: 'New planned release', prompt: `The version of ${this.product} (x.y.z)`, ignoreFocusOut: true, validateInput: (v) => (/^\d+\.\d+\.\d+$/.test(v.trim()) ? undefined : 'x.y.z') }))?.trim();
        if (!version) { return; }
        const kind = (await vscode.window.showQuickPick(['minor', 'patch', 'major'], { title: `New planned release ${this.product}@${version}: its kind` }));
        if (!kind) { return; }
        const line = (await vscode.window.showInputBox({ title: `New planned release ${this.product}@${version}`, prompt: 'Its line', value: `${version.split('.')[0]}.x`, ignoreFocusOut: true }))?.trim();
        if (line === undefined) { return; }
        const result = await candidates().createPlannedRelease(this.ports().candidates, { product: `${this.product}@${this.quest()}`, version, kind, ...(line ? { line } : {}) });
        if (!result.ok) { void vscode.window.showWarningMessage(`Release Planning: ${result.error}`); }
        await this.update();
    }

    private async abandon(release: string): Promise<void> {
        const col = this.board?.columns.find((c) => c.release === release);
        if (!col) { return; }
        const targets = (this.board?.columns ?? []).filter((c) => c.planned && c.release !== release).map((c) => ({ label: `Into ${c.release}`, release: c.release as string | undefined }));
        const pick = await vscode.window.showQuickPick([{ label: 'Back to the candidates', release: undefined as string | undefined }, ...targets], { title: `Abandon the planned release ${release}: where do its ${col.cards.length} card(s) go?` });
        if (!pick) { return; }
        const result = candidates().abandonPlannedRelease(this.ports().candidates, { release, ...(pick.release ? { to: pick.release } : {}), releaseStarted: col.started });
        if (!result.ok) { void vscode.window.showWarningMessage(`Release Planning: ${result.error}`); }
        await this.update();
    }

    private async confirm(release: string): Promise<void> {
        const col = this.board?.columns.find((c) => c.release === release);
        const proposals = (col?.cards ?? []).filter((k) => k.proposal);
        if (!proposals.length) { return; }
        const picked = await vscode.window.showQuickPick(proposals.map((k) => ({ label: k.title, description: k.ci ?? k.todo, picked: true, todo: k.todo })), { title: `Take these proposals into ${release}?`, canPickMany: true });
        if (!picked?.length) { return; }
        const result = await planning().planChangeSet(this.ports(), { release, confirm: picked.map((p) => p.todo) }, this.caller());
        await this.update(result.ok ? undefined : { key: picked[0].todo, reason: reasonOf(result) });
    }

    private async handle(msg: PageMessage): Promise<void> {
        switch (msg?.type) {
            case 'ready':
            case 'refresh':
                await this.update();
                return;
            case 'selectProduct':
                // A product of the quest shown (the picker lists that quest's products).
                this.product = msg.product;
                await this.update();
                return;
            case 'move':
                await this.move(msg);
                return;
            case 'newRelease':
                await this.newRelease();
                return;
            case 'abandon':
                if (msg.release) { await this.abandon(msg.release); }
                return;
            case 'confirm':
                if (msg.release) { await this.confirm(msg.release); }
                return;
            case 'startRelease':
                if (msg.release) { await vscode.commands.executeCommand(START_RELEASE_COMMAND, { release: msg.release }); }
                return;
            case 'syncSpec': {
                const tool = (require('../tools/tool-executors') as typeof import('../tools/tool-executors')).ALL_SHARED_TOOLS.find((t) => t.name === SYNC_SPEC_TODOS_TOOL);
                if (tool) {
                    const answer = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Syncing ${this.product} from its specification…` },
                        () => tool.execute({ product: `${this.product}@${this.quest()}` }));
                    const line = syncSpecSummary(String(answer));
                    void (line.ok ? vscode.window.showInformationMessage(line.text) : vscode.window.showWarningMessage(line.text));
                }
                await this.update();
                return;
            }
            case 'reveal':
                if (msg.todo) { await vscode.commands.executeCommand(TODO_REVEAL_COMMAND, msg.todo); }
                return;
            case 'explorer':
                // A column's version links to its RELEASE EXPLORER page (10_rcy4).
                if (msg.release) { await vscode.commands.executeCommand('tomAi.showReleaseExplorer', { release: msg.release, quest: this.quest() }); }
                return;
        }
    }
}

/** The line the *Sync from specification* button shows: what tomAi_syncSpecTodos did, or why it did nothing. */
export function syncSpecSummary(answer: string): { ok: boolean; text: string } {
    let r: Record<string, unknown>;
    try { r = JSON.parse(answer) as Record<string, unknown>; } catch { return { ok: false, text: `Sync from specification: ${answer}` }; }
    if (r.ok === false && !Array.isArray(r.errors)) { return { ok: false, text: `Sync from specification failed: ${String(r.error ?? r.code ?? 'unknown')}` }; }
    const n = (k: string): number => (Array.isArray(r[k]) ? (r[k] as unknown[]).length : 0);
    const groups = Array.isArray(r.groups) ? (r.groups as Array<{ created?: boolean }>).filter((g) => g.created).length : 0;
    const parts = [
        groups ? `${groups} group(s) made` : '', n('created') ? `${n('created')} created` : '', n('updated') ? `${n('updated')} updated` : '',
        n('moved') ? `${n('moved')} moved` : '', n('cancelled') ? `${n('cancelled')} cancelled` : '', n('left') ? `${n('left')} taken left alone` : '',
        n('errors') ? `${n('errors')} failed` : '', n('findings') ? `${n('findings')} finding(s)` : '',
    ].filter(Boolean);
    return { ok: r.ok !== false, text: `Sync from specification (${String(r.release ?? '')}): ${parts.length ? parts.join(', ') : 'nothing to do — the candidates are level with the specification'}.` };
}

let page: ReleasePlanningPage | undefined;

/**
 * Open (or bring forward) RELEASE PLANNING, on `product` when given (`<product>@<quest>` — another quest's product too —
 * or a product id of the window's quest), with `candidate` (`<quest>/<id>`) selected.
 */
export function openReleasePlanning(context: vscode.ExtensionContext, product?: string, candidate?: string): void {
    page = page ?? new ReleasePlanningPage(context);
    page.open(product, candidate);
}

/**
 * Register `tomAi.showReleasePlanning`: an argument `{product, candidate?}` or a product (`<product>@<quest>` or its id)
 * selects the product, `candidate` the card shown selected.
 */
export function registerReleasePlanning(context: vscode.ExtensionContext): void {
    context.subscriptions.push(vscode.commands.registerCommand(RELEASE_PLANNING_COMMAND, (arg?: unknown) => {
        const o = arg && typeof arg === 'object' ? arg as { product?: unknown; candidate?: unknown } : undefined;
        const product = typeof arg === 'string' ? arg : typeof o?.product === 'string' ? o.product : undefined;
        openReleasePlanning(context, product, typeof o?.candidate === 'string' ? o.candidate : undefined);
    }));
}


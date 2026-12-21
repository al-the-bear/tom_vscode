/* eslint-disable @typescript-eslint/no-require-imports -- the live inputs, tools and the queue load on use */
/**
 * RELEASE EXPLORER (release_cycles 10_rcy4): an editor-area page per release, `tomAi.showReleaseExplorer`
 * (`@T: Release Explorer`; argument `<product>@<version>`, or `{release, quest?}`; a release picker without one). One
 * panel per release, kept while hidden, refreshed on the release-view watcher's event (services/releaseViewWatcher.ts).
 *
 * It reads `buildReleaseView` (utils/releaseView.ts) narrowed to the release, laid out by utils/releaseExplorerModel.ts,
 * and is read-only except for its buttons, each a tool call or a command run as **your own action**
 * (`runWithToolContext({source: 'user'})`: a writing release tool writes without its ask, as in the release run's own
 * step):
 *
 *   - header: *Open run* (tomAi.openProcess on the release todo), *Open PRM*, *Open folder*, *Refresh*;
 *   - a change item's row: tomAi_specTrace {release, item}, its answer shown under the row;
 *   - header: *Release notes* and *Release view* (tomAi_releaseNotes / tomAi_releaseView, opened in the MD Browser);
 *   - dependencies: *Sync* (tomAi_syncDependencies), *Check* (tomAi_checkDependencies, the double check); synchronization
 *     points: *Check* (tomAi_checkSyncPoints {point});
 *   - release todos: *Open release todos* (the RELEASE TODOS editor), *Proceed anyway* on an item held at a phase
 *     hold (the queue's proceedAnywayPhaseHold); the release todo's actions (collab_execution 10_cex4): *Queue* on a
 *     release phase todo not yet queued (tomAi_queueReleaseTodo, whose checks refuse an inconsistent plan), *Pause*,
 *     *Resume* and *Abort release todo* (tomAi_releaseTodoAction; Abort confirmed), *Open release run* (the release's
 *     lane in the Prompt Queue editor); *Edit* before it is queued and *Replan* after (the RELEASE TODOS editor, whose
 *     edits go through tomAi_updateReleaseTodo and the todo tools) — the board itself is read-only;
 *   - defects: *Run red-green* (tomAi_defectRedGreen {item}); owed: *Take in* (tomAi_takeIn) and *Replay*
 *     (tomAi_replay); change reports opened in the MD Browser;
 *   - line: the line strip (this release's line and its neighbours, the take-ins and replays it gives or receives)
 *     with *Release lines*, the product's RELEASE LINES page (`tomAi.showReleaseLines`, 10_rcy9).
 *
 * A release of another quest: the tools resolve releases in the window's quest, so a button needing them offers to
 * open that quest's window first (handlers/releasesTree-handler.ts `offerQuestWindow`).
 *
 * {@link ReleaseExplorerPages} is the logic with its ports (tested in `__tests__/releaseExplorer-handler.test.ts`);
 * the assets are media/releaseExplorer/.
 */

import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

import { buildExplorerPage, type ExplorerInput, type ExplorerPage } from '../utils/releaseExplorerModel';
import { buildReleaseView, type ReleaseModel, type ReleaseViewAnswer } from '../utils/releaseView';

export const RELEASE_EXPLORER_COMMAND = 'tomAi.showReleaseExplorer';
export const RELEASE_EXPLORER_VIEW_TYPE = 'tomAi.releaseExplorer';

/** A message from the page. */
export interface ExplorerMessage {
    type?: string;
    item?: string;
    point?: string;
    id?: string;
    from?: string;
    file?: string;
}

/** A panel as the pages use it (a vscode.WebviewPanel's parts). */
export interface ExplorerPanel {
    reveal(): void;
    dispose(): void;
    webview: { postMessage(m: unknown): Thenable<boolean> | Promise<boolean>; onDidReceiveMessage(fn: (m: ExplorerMessage) => void): unknown };
    onDidDispose(fn: () => void): unknown;
}

export interface ExplorerDeps {
    /** The page input of `ref` in `quest`, or why there is none (async: the sections of 10_cex6 read the lease needs). */
    input(ref: string, quest: string): ExplorerInput | { error: string } | Promise<ExplorerInput | { error: string }>;
    windowQuest(): string;
    createPanel(title: string, preserveFocus: boolean): ExplorerPanel;
    /** Run a tool as the user's own action; answers its JSON text. */
    runTool(name: string, input: Record<string, unknown>): Promise<string>;
    /** Offer the window of another quest; answers whether it is in front or opening. */
    offerWindow(quest: string, why: string): Promise<boolean>;
    openRun(release: ReleaseModel): Promise<void>;
    openPrm(release: ReleaseModel): Promise<void>;
    openFolder(folder: string): Promise<void>;
    openReport(file: string): Promise<void>;
    /** The RELEASE TODOS editor of the release (10_rcy5). */
    openTodos(ref: string, quest: string): Promise<void>;
    /** The product's RELEASE LINES page (10_rcy9), `<product>@<quest>`. */
    openLines?(product: string): Promise<void>;
    proceedAnyway(id: string): boolean;
    /** The release's lane in the Prompt Queue editor (10_cex4). */
    openReleaseRun?(lane: string): Promise<void>;
    /** Ask before a destructive action (Abort release todo); without it such an action does not run. */
    confirm?(text: string, action: string): Promise<boolean>;
    /** Needs attention (10_cex6): the queue's Proceed anyway for an item waiting for leases; false when it no longer waits. */
    proceedAnywayLeases?(id: string): boolean;
    /** Needs attention: an open ask, where it is answered (the Q&A editor). */
    openAsk?(id: string): Promise<void>;
    /** Needs attention: RESOURCE LEASES. */
    openLeases?(): Promise<void>;
}

/** The tool a writing button calls, with its arguments from the release and the message. */
export function toolCallOf(ref: string, msg: ExplorerMessage): { tool: string; input: Record<string, unknown>; action: string } | undefined {
    switch (msg.type) {
        case 'trace': return msg.item ? { tool: 'tomAi_specTrace', input: { release: ref, item: msg.item }, action: `Trace ${msg.item}` } : undefined;
        case 'sync': return { tool: 'tomAi_syncDependencies', input: { release: ref }, action: 'Sync dependencies' };
        case 'checkDeps': return { tool: 'tomAi_checkDependencies', input: { release: ref }, action: 'Check dependencies' };
        case 'releaseNotes': return { tool: 'tomAi_releaseNotes', input: { release: ref }, action: 'Release notes' };
        case 'releaseView': return { tool: 'tomAi_releaseView', input: { release: ref }, action: 'Release view' };
        case 'checkSync': return { tool: 'tomAi_checkSyncPoints', input: { release: ref, ...(msg.point ? { point: msg.point } : {}) }, action: `Check ${msg.point ?? 'the synchronization points'}` };
        case 'redGreen': return msg.item ? { tool: 'tomAi_defectRedGreen', input: { release: ref, item: msg.item }, action: `Red-green ${msg.item}` } : undefined;
        case 'takeIn': return msg.from ? { tool: 'tomAi_takeIn', input: { release: ref, from: msg.from }, action: `Take in ${msg.from}` } : undefined;
        case 'replay': return msg.from ? { tool: 'tomAi_replay', input: { items: msg.from, onto: ref, owe: true }, action: `Replay ${msg.from}` } : undefined;
        case 'queuePhase': return msg.id ? { tool: 'tomAi_queueReleaseTodo', input: { releasePhaseTodo: msg.id }, action: `Queue ${msg.id}` } : undefined;
        case 'pause': return { tool: 'tomAi_releaseTodoAction', input: { action: 'pause', release: ref }, action: 'Pause' };
        case 'resume': return { tool: 'tomAi_releaseTodoAction', input: { action: 'resume', release: ref }, action: 'Resume' };
        case 'abort': return { tool: 'tomAi_releaseTodoAction', input: { action: 'abort', release: ref }, action: 'Abort release todo' };
        case 'retryItem': return msg.id ? { tool: 'tomAi_releaseTodoAction', input: { action: 'retry', item: msg.id }, action: `Retry ${msg.id}` } : undefined;
        case 'cancelGroup': return msg.id ? { tool: 'tomAi_releaseTodoAction', input: { action: 'cancel-group', item: msg.id }, action: `Cancel group of ${msg.id}` } : undefined;
        default: return undefined;
    }
}

/** A tool's answer in one line for the page. */
export function answerLine(text: string): { ok: boolean; text: string } {
    try {
        const r = JSON.parse(text) as { ok?: boolean; error?: string; code?: string; outcome?: string };
        if (r.ok === false) { return { ok: false, text: r.error ?? r.code ?? 'failed' }; }
        return { ok: true, text: r.outcome ? `done (${r.outcome})` : 'done' };
    } catch { return { ok: false, text } ; }
}

interface OpenPage { ref: string; quest: string; panel: ExplorerPanel; page?: ExplorerPage; input?: ExplorerInput; /** What to scroll to next, once: `item:<id>` or `provider:<id>` (10_rcy6). */ focus?: string }

/** The open pages, one per release. */
export class ReleaseExplorerPages {
    private readonly pages = new Map<string, OpenPage>();

    constructor(private readonly deps: ExplorerDeps) {}

    /** How many pages are open (tests). */
    get count(): number { return this.pages.size; }

    /** Open the page of `ref` in `quest` (another one's brought forward), scrolled to `focus` (`item:<id>`, `provider:<id>`) when given. */
    open(ref: string, quest: string, preserveFocus = false, focus?: string): void {
        const key = `${quest}/${ref}`;
        const known = this.pages.get(key);
        if (known) { known.focus = focus; known.panel.reveal(); void this.update(known); return; }
        const panel = this.deps.createPanel(`Release ${ref}`, preserveFocus);
        const p: OpenPage = { ref, quest, panel, ...(focus ? { focus } : {}) };
        this.pages.set(key, p);
        panel.webview.onDidReceiveMessage((msg) => { void this.handle(p, msg); });
        panel.onDidDispose(() => { this.pages.delete(key); });
    }

    /** Read every open page again (the release-view watcher's event). */
    refreshAll(): void {
        for (const p of this.pages.values()) { void this.update(p); }
    }

    private async update(p: OpenPage): Promise<void> {
        const input = await this.deps.input(p.ref, p.quest);
        if ('error' in input) {
            p.page = undefined;
            void p.panel.webview.postMessage({ type: 'empty', text: input.error });
            return;
        }
        p.input = input;
        p.page = buildExplorerPage(input);
        const focus = p.focus;
        p.focus = undefined;
        void p.panel.webview.postMessage({ type: 'page', page: p.page, ...(focus ? { focus } : {}) });
    }

    /** A message of a page (see the module comment). */
    async handle(p: OpenPage, msg: ExplorerMessage): Promise<void> {
        const release = p.input?.release;
        switch (msg?.type) {
            case 'ready':
            case 'refresh':
                await this.update(p);
                return;
            case 'openRun':
                if (release) { await this.deps.openRun(release); }
                return;
            case 'openPrm':
                if (release) { await this.deps.openPrm(release); }
                return;
            case 'openFolder':
                if (release?.folder) { await this.deps.openFolder(release.folder); }
                return;
            case 'openReport':
                if (msg.file) { await this.deps.openReport(msg.file); }
                return;
            case 'openTodos':
            case 'editTodos':
            case 'replan':
                // Edit (before it is queued) and Replan (after): the RELEASE TODOS editor, whose edits are the tools'.
                await this.deps.openTodos(p.ref, p.quest);
                return;
            case 'openReleaseRun': {
                const lane = p.page?.board.releaseTodo?.lane;
                if (lane) { await this.deps.openReleaseRun?.(lane); }
                return;
            }
            case 'proceedAnyway':
                if (msg.id && !this.deps.proceedAnyway(msg.id)) {
                    void p.panel.webview.postMessage({ type: 'answer', action: 'Proceed anyway', ok: false, text: 'the item no longer waits at a phase hold' });
                }
                await this.update(p);
                return;
            case 'proceedLeases':
                if (msg.id && !this.deps.proceedAnywayLeases?.(msg.id)) {
                    void p.panel.webview.postMessage({ type: 'answer', action: 'Proceed anyway', ok: false, text: 'the item no longer waits for leases' });
                }
                await this.update(p);
                return;
            case 'openAsk':
                if (msg.id) { await this.deps.openAsk?.(msg.id); }
                return;
            case 'openLeases':
                await this.deps.openLeases?.();
                return;
            case 'openLines':
                if (p.page?.strip) { await this.deps.openLines?.(p.page.strip.product); }
                return;
        }
        const call = toolCallOf(p.ref, msg);
        if (!call) { return; }
        if (msg.type === 'abort') {
            const rt = p.page?.board.releaseTodo?.id ?? 'its release todo';
            const text = `Abort the release todo ${rt} of ${p.ref}? Its unsent items are removed and a running item stops after its current prompt; completed work, branches and the release lease stay.`;
            if (!this.deps.confirm || !await this.deps.confirm(text, 'Abort')) { return; }
        }
        if (p.quest !== this.deps.windowQuest()) {
            await this.deps.offerWindow(p.quest, `${call.action} of ${p.ref}`);
            return;
        }
        const text = await this.deps.runTool(call.tool, call.input);
        if (msg.type === 'trace') {
            void p.panel.webview.postMessage({ type: 'trace', item: msg.item, text: traceText(text) });
        } else {
            void p.panel.webview.postMessage({ type: 'answer', action: call.action, ...answerLine(text) });
        }
        await this.update(p);
    }
}

/** The trace answer as the page shows it under the row. */
function traceText(text: string): string {
    try {
        const r = JSON.parse(text) as { ok?: boolean; error?: string; result?: unknown };
        return r.ok === false ? `Not traced: ${r.error ?? 'failed'}` : JSON.stringify(r.result ?? r, null, 2);
    } catch { return text; }
}

// ---------------------------------------------------------------------------
// The live input
// ---------------------------------------------------------------------------

/** Every `*.md` below `folder` (three levels) whose name names a gate step: `<phase>/<step>` → file. */
export function gateReports(folder: string | undefined, steps: string[]): Record<string, string> {
    const out: Record<string, string> = {};
    if (!folder) { return out; }
    const files: string[] = [];
    const walk = (dir: string, depth: number): void => {
        let entries: fs.Dirent[] = [];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entries) {
            if (e.isDirectory() && depth < 3 && !e.name.startsWith('.') && e.name !== 'documents') { walk(path.join(dir, e.name), depth + 1); }
            if (e.isFile() && e.name.endsWith('.md')) { files.push(path.join(dir, e.name)); }
        }
    };
    walk(folder, 0);
    for (const key of steps) {
        const step = key.split('/')[1];
        const f = files.find((x) => path.basename(x).toLowerCase().includes(step.toLowerCase()));
        if (f) { out[key] = f; }
    }
    return out;
}

/** The page input of `ref` (`<product>@<version>`) in `quest`, from the live files. */
export async function liveExplorerInput(ref: string, quest: string): Promise<ExplorerInput | { error: string }> {
    const { liveReleaseViewSources } = require('../tools/releaseViewLive') as typeof import('../tools/releaseViewLive');
    const { WsPaths } = require('../utils/workspacePaths') as typeof import('../utils/workspacePaths'); // eslint-disable-line @typescript-eslint/naming-convention
    const sources = liveReleaseViewSources();
    if (!sources) { return { error: 'This window has no Tom root or no _ai: there are no releases to show.' }; }
    const answer: ReleaseViewAnswer = buildReleaseView(sources, { product: `${ref.split('@')[0]}@${quest}`, release: ref, releasedLimit: 'all' });
    const product = answer.products[0];
    const release = product ? [...product.inWork, ...product.planned, ...product.released].find((r) => r.ref === ref) : undefined;
    if (!product || !release) { return { error: `There is no release ${ref} in quest ${quest}.` }; }
    const phases = sources.processPhases?.('tom_specs');
    const gates = (phases ?? []).flatMap((ph) => ph.steps.filter((st) => /gate/i.test(st)).map((st) => `${ph.id}/${st}`));
    const { roundReportsOf } = require('../tools/spec-release-tools') as typeof import('../tools/spec-release-tools');
    const rounds = release.folder ? roundReportsOf(release.folder).map((x) => ({ round: x.round, file: x.file })) : [];
    const reportDir = release.folder ? path.join(release.folder, 'change_report') : undefined;
    let releaseReports: string[] = [];
    try { releaseReports = reportDir ? fs.readdirSync(reportDir).filter((n) => n.endsWith('.md')).sort().map((n) => path.join(reportDir, n)) : []; } catch { releaseReports = []; }
    // The items of the window's queue held at a phase hold, of this release's todos.
    const todos = new Set([release.releaseTodo?.id, ...release.phaseTodos.map((t) => t.id)].filter(Boolean) as string[]);
    let holds: Array<{ id: string; text: string }> = [];
    if (quest === WsPaths.getWorkspaceQuestId()) {
        try {
            const { PromptQueueManager } = require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager'); // eslint-disable-line @typescript-eslint/naming-convention
            holds = PromptQueueManager.instance.items
                .filter((i) => i.status === 'todo-blocked' && i.processHold?.kind === 'phase-hold' && (todos.has(String(i.processRun?.todoId ?? '')) || todos.has(String((i.process as { todo?: string } | undefined)?.todo ?? ''))))
                .map((i) => ({ id: i.id, text: i.processHold?.text ?? 'a phase hold' }));
        } catch { holds = []; }
    }
    return {
        release, product, ...(phases ? { phases } : {}), gateReports: gateReports(release.folder, gates),
        roundReports: rounds, releaseReports, holds, windowQuest: WsPaths.getWorkspaceQuestId() ?? '',
        placements: livePlacements(release.quest),
        extras: await (require('./releaseLive') as typeof import('./releaseLive')).liveExplorerExtras(release),
        ...linesOf(product.ref),
    };
}

/** The product's release lines for the line strip (10_rcy9); none when they cannot be read. */
function linesOf(product: string): { lines?: import('../utils/releaseLines').ReleaseLines } {
    try {
        const lines = (require('./releaseLines-handler') as typeof import('./releaseLines-handler')).liveReleaseLines(product);
        return 'error' in lines ? {} : { lines };
    } catch { return {}; }
}

/** The owning quest's partner placements (config/partner-placements.<quest>.yaml); none when unreadable. */
function livePlacements(quest: string): NonNullable<ExplorerInput['placements']> {
    try {
        const { readPartnerPlacements } = require('../services/partnerPlacementsLive') as typeof import('../services/partnerPlacementsLive');
        return readPartnerPlacements(quest);
    } catch { return []; }
}

let pages: ReleaseExplorerPages | undefined;

/** Register `tomAi.showReleaseExplorer` and the refresh on the release-view watcher (activation). */
export function registerReleaseExplorer(context: vscode.ExtensionContext): void {
    const { getExtensionPath } = require('./handler_shared') as typeof import('./handler_shared');
    const { loadWebviewHtml } = require('../utils/webviewLoader') as typeof import('../utils/webviewLoader');
    const { WsPaths } = require('../utils/workspacePaths') as typeof import('../utils/workspacePaths'); // eslint-disable-line @typescript-eslint/naming-convention
    const tree = require('./releasesTree-handler') as typeof import('./releasesTree-handler');
    pages = new ReleaseExplorerPages({
        input: liveExplorerInput,
        windowQuest: () => WsPaths.getWorkspaceQuestId() ?? '',
        createPanel: (title, preserveFocus) => {
            const extPath = getExtensionPath() ?? context.extensionPath;
            const panel = vscode.window.createWebviewPanel(RELEASE_EXPLORER_VIEW_TYPE, title, { viewColumn: vscode.ViewColumn.Active, preserveFocus }, {
                enableScripts: true, retainContextWhenHidden: true,
                localResourceRoots: [vscode.Uri.file(path.join(extPath, 'media')), vscode.Uri.file(path.join(extPath, 'node_modules', '@vscode', 'codicons', 'dist')), vscode.Uri.file(path.join(extPath, 'node_modules', 'mermaid', 'dist'))],
            });
            const codicons = panel.webview.asWebviewUri(vscode.Uri.file(path.join(extPath, 'node_modules', '@vscode', 'codicons', 'dist', 'codicon.css'))).toString();
            // Mermaid draws the dependency graph (10_cex6), loaded from the extension like the MD Browser's.
            const mermaid = panel.webview.asWebviewUri(vscode.Uri.file(path.join(extPath, 'node_modules', 'mermaid', 'dist', 'mermaid.min.js'))).toString();
            panel.webview.html = loadWebviewHtml(panel.webview, 'releaseExplorer', { init: { codiconsUri: codicons, mermaidUri: mermaid } });
            return panel as unknown as ExplorerPanel;
        },
        runTool: async (name, input) => {
            const { ALL_SHARED_TOOLS } = require('../tools/tool-executors') as typeof import('../tools/tool-executors');
            const { runWithToolContext } = require('../services/tool-execution-context') as typeof import('../services/tool-execution-context');
            const tool = ALL_SHARED_TOOLS.find((t) => t.name === name);
            if (!tool) { return JSON.stringify({ ok: false, error: `${name} is not in this build` }); }
            return vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `${name}…` },
                () => runWithToolContext({ source: 'user' }, async () => String(await tool.execute(input))));
        },
        offerWindow: (quest, why) => tree.offerQuestWindow(quest, why),
        openRun: (release) => tree.openReleaseProcessOf(release),
        openPrm: (release) => tree.openPrmOf(release),
        openFolder: async (folder) => { await vscode.commands.executeCommand('revealInExplorer', vscode.Uri.file(folder)); },
        openReport: async (file) => {
            const { OPEN_IN_MD_BROWSER_TOOL } = require('../tools/md-browser-tools') as typeof import('../tools/md-browser-tools');
            await OPEN_IN_MD_BROWSER_TOOL.execute({ filePath: file });
        },
        openTodos: async (ref, quest) => { await vscode.commands.executeCommand('tomAi.showReleaseTodos', { release: ref, quest }); },
        openLines: async (product) => { await vscode.commands.executeCommand('tomAi.showReleaseLines', { product }); },
        openReleaseRun: async (lane) => { await vscode.commands.executeCommand('tomAi.editor.promptQueue', { run: lane }); },
        confirm: async (text, action) => (await vscode.window.showWarningMessage(text, { modal: true }, action)) === action,
        proceedAnywayLeases: (id) => {
            try {
                const { PromptQueueManager } = require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager'); // eslint-disable-line @typescript-eslint/naming-convention
                return PromptQueueManager.instance.proceedAnywayLeases(id);
            } catch { return false; }
        },
        openAsk: async (id) => { await vscode.commands.executeCommand('tomAi.showQuestionsAndAnswers', { askId: id }); },
        openLeases: async () => { await vscode.commands.executeCommand('tomAi.resourceLeases.focus'); },
        proceedAnyway: (id) => {
            try {
                const { PromptQueueManager } = require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager'); // eslint-disable-line @typescript-eslint/naming-convention
                return PromptQueueManager.instance.proceedAnywayPhaseHold(id);
            } catch { return false; }
        },
    });
    const { releaseViewWatcher } = require('../services/releaseViewWatcher') as typeof import('../services/releaseViewWatcher');
    const watcher = releaseViewWatcher();
    if (watcher) { context.subscriptions.push(watcher.onDidChange(() => pages?.refreshAll())); }
    context.subscriptions.push(vscode.commands.registerCommand(RELEASE_EXPLORER_COMMAND, async (arg?: unknown) => {
        const o = arg && typeof arg === 'object' ? arg as { release?: unknown; quest?: unknown; preserveFocus?: unknown; focus?: unknown } : undefined;
        let ref = typeof arg === 'string' ? arg : typeof o?.release === 'string' ? o.release : undefined;
        let quest = typeof o?.quest === 'string' ? o.quest : undefined;
        if (!ref) {
            const picked = await pickRelease();
            if (!picked) { return; }
            ref = picked.ref;
            quest = picked.quest;
        }
        if (!quest) {
            const { windowSelection } = require('../services/windowSelection') as typeof import('../services/windowSelection');
            const sel = windowSelection()?.getSelection();
            quest = sel?.product?.product === ref.split('@')[0] ? sel.product.quest : WsPaths.getWorkspaceQuestId() ?? '';
        }
        pages!.open(ref, quest, o?.preserveFocus === true, typeof o?.focus === 'string' ? o.focus : undefined);
    }));
}

/** The release picker: every release of the workspace's products. */
async function pickRelease(): Promise<{ ref: string; quest: string } | undefined> {
    const { liveReleaseViewSources } = require('../tools/releaseViewLive') as typeof import('../tools/releaseViewLive');
    const sources = liveReleaseViewSources();
    if (!sources) { return undefined; }
    const answer = buildReleaseView(sources, { releasedLimit: 'all' });
    const items = answer.products.flatMap((p) => [...p.inWork, ...p.planned, ...p.released].map((r) => ({ label: r.ref, description: `${p.quest} · ${r.status}`, ref: r.ref, quest: p.quest })));
    if (!items.length) { void vscode.window.showInformationMessage('No releases in this workspace.'); return undefined; }
    return vscode.window.showQuickPick(items, { title: 'Release Explorer: which release?' });
}

/**
 * The RELEASE LINES page (release_cycles 10_rcy9): `tomAi.showReleaseLines` (`@T: Release Lines`; the product's context
 * menu in RELEASES, the product sidebar's *Release lines*), one read-only page per product on `media/releaseLines/`.
 * Its data is utils/releaseLines.ts `buildReleaseLines` over the release view, the Blueprint's stage plan of the newest
 * release folder and the product's last consolidation; it is read again on the release-view watcher's event.
 *
 * The command takes the product as `<product>@<quest>` (a bare id: in the window's quest), `{product}`, or a RELEASES
 * tree row (`{productRef}`). The page posts:
 *   - `ready` / `refresh`;
 *   - `openRelease` {ref} — the release's RELEASE EXPLORER (`tomAi.showReleaseExplorer`);
 *   - `consolidate` — `tomAi_consolidate {product}` as the user's own action, its answer posted back (`answer`), then
 *     the page drawn again with the new result.
 */

import * as path from 'path';
import * as vscode from 'vscode';

import { buildReleaseLines, readConsolidation, readStagePlan, type ReleaseLines } from '../utils/releaseLines';

export const RELEASE_LINES_COMMAND = 'tomAi.showReleaseLines';
export const RELEASE_LINES_VIEW_TYPE = 'tomAi.releaseLines';

export interface LinesPanel {
    reveal(): void;
    webview: { postMessage(m: unknown): Thenable<boolean> | Promise<boolean>; onDidReceiveMessage(fn: (m: LinesMessage) => void): unknown };
    onDidDispose(fn: () => void): unknown;
}

export interface LinesMessage { type?: string; ref?: string }

export interface ReleaseLinesDeps {
    /** The lines of `product` (`<product>@<quest>`), or why there are none. */
    lines(product: string): ReleaseLines | { error: string };
    createPanel(title: string): LinesPanel;
    openExplorer(release: string, quest: string): Promise<void>;
    /** Run a tool as the user's own action; answers its JSON text. */
    runTool(name: string, input: Record<string, unknown>): Promise<string>;
}

/**
 * The product a command argument names, `<product>@<quest>`: a string, `{product}` or a RELEASES row's `productRef`;
 * a bare product id is taken in `windowQuest`. Undefined when it names none.
 */
export function productOfArg(arg: unknown, windowQuest: string): string | undefined {
    const o = arg && typeof arg === 'object' ? arg as { product?: unknown; productRef?: unknown } : undefined;
    const raw = typeof arg === 'string' ? arg : typeof o?.productRef === 'string' ? o.productRef : typeof o?.product === 'string' ? o.product : '';
    const text = raw.trim();
    if (!text) { return undefined; }
    if (text.includes('@')) { return text; }
    return windowQuest ? `${text}@${windowQuest}` : undefined;
}

/** The one-line text of a tool's JSON answer. */
function answerLine(text: string): { ok: boolean; text: string } {
    try {
        const j = JSON.parse(text) as Record<string, unknown>;
        const ok = j.ok !== false;
        const msg = ok ? (typeof j.report === 'string' ? `report ${j.report}` : 'done') : String(j.error ?? j.code ?? 'failed');
        return { ok, text: msg };
    } catch { return { ok: false, text: text.slice(0, 200) }; }
}

interface OpenPage { product: string; panel: LinesPanel; lines?: ReleaseLines }

/** The pages of this window, one per product. */
export class ReleaseLinesPages {
    private readonly pages = new Map<string, OpenPage>();

    constructor(private readonly deps: ReleaseLinesDeps) {}

    /** Open (or reveal) the page of `product`. */
    open(product: string): void {
        const known = this.pages.get(product);
        if (known) { known.panel.reveal(); this.update(known); return; }
        const panel = this.deps.createPanel(`Release Lines: ${product.split('@')[0]}`);
        const p: OpenPage = { product, panel };
        this.pages.set(product, p);
        panel.webview.onDidReceiveMessage((m) => { void this.handle(p, m); });
        panel.onDidDispose(() => { this.pages.delete(product); });
    }

    /** Draw every page again (the watcher's event). */
    updateAll(): void { for (const p of this.pages.values()) { this.update(p); } }

    private update(p: OpenPage): void {
        const lines = this.deps.lines(p.product);
        if ('error' in lines) {
            p.lines = undefined;
            void p.panel.webview.postMessage({ type: 'empty', text: lines.error });
            return;
        }
        p.lines = lines;
        void p.panel.webview.postMessage({ type: 'lines', lines });
    }

    async handle(p: OpenPage, msg: LinesMessage): Promise<void> {
        switch (msg?.type) {
            case 'ready':
            case 'refresh':
                this.update(p);
                return;
            case 'openRelease': {
                const known = p.lines?.lanes.some((l) => l.points.some((pt) => pt.ref === msg.ref));
                if (known && msg.ref) { await this.deps.openExplorer(msg.ref, p.lines!.quest); }
                return;
            }
            case 'consolidate': {
                const answer = answerLine(await this.deps.runTool('tomAi_consolidate', { product: p.product }));
                void p.panel.webview.postMessage({ type: 'answer', action: 'Consolidate', ...answer });
                this.update(p);
                return;
            }
        }
    }
}

/** The lines of `product` from the live files. */
export function liveReleaseLines(product: string): ReleaseLines | { error: string } {
    const { liveReleaseViewSources } = require('../tools/releaseViewLive') as typeof import('../tools/releaseViewLive');
    const { buildReleaseView } = require('../utils/releaseView') as typeof import('../utils/releaseView');
    const sources = liveReleaseViewSources();
    if (!sources) { return { error: 'This window has no Tom root or no _ai: there are no release lines to show.' }; }
    const view = buildReleaseView(sources, { product, releasedLimit: 'all' });
    const p = view.products.find((x) => x.ref === product);
    if (!p) { return { error: `There is no product ${product}.` }; }
    const stagePlan = readStagePlan(sources.spec, p);
    const consolidation = p.folder ? readConsolidation(path.join(sources.root, p.folder)) : undefined;
    return buildReleaseLines(view, product, { ...(stagePlan ? { stagePlan } : {}), ...(consolidation ? { consolidation } : {}) })!;
}

let pages: ReleaseLinesPages | undefined;

/** Register `tomAi.showReleaseLines` and the refresh on the release-view watcher (activation). */
export function registerReleaseLines(context: vscode.ExtensionContext): void {
    const { getExtensionPath } = require('./handler_shared') as typeof import('./handler_shared');
    const { loadWebviewHtml } = require('../utils/webviewLoader') as typeof import('../utils/webviewLoader');
    const { WsPaths } = require('../utils/workspacePaths') as typeof import('../utils/workspacePaths'); // eslint-disable-line @typescript-eslint/naming-convention
    pages = new ReleaseLinesPages({
        lines: liveReleaseLines,
        createPanel: (title) => {
            const extPath = getExtensionPath() ?? context.extensionPath;
            const panel = vscode.window.createWebviewPanel(RELEASE_LINES_VIEW_TYPE, title, vscode.ViewColumn.Active, {
                enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [vscode.Uri.file(path.join(extPath, 'media'))],
            });
            panel.webview.html = loadWebviewHtml(panel.webview, 'releaseLines', {});
            return panel as unknown as LinesPanel;
        },
        openExplorer: async (release, quest) => { await vscode.commands.executeCommand('tomAi.showReleaseExplorer', { release, quest }); },
        runTool: async (name, input) => {
            const { ALL_SHARED_TOOLS } = require('../tools/tool-executors') as typeof import('../tools/tool-executors');
            const { runWithToolContext } = require('../services/tool-execution-context') as typeof import('../services/tool-execution-context');
            const tool = ALL_SHARED_TOOLS.find((t) => t.name === name);
            if (!tool) { return JSON.stringify({ ok: false, error: `${name} is not in this build` }); }
            return vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `${name}…` },
                () => runWithToolContext({ source: 'user' }, async () => String(await tool.execute(input))));
        },
    });
    const { releaseViewWatcher } = require('../services/releaseViewWatcher') as typeof import('../services/releaseViewWatcher');
    const watcher = releaseViewWatcher();
    if (watcher) { context.subscriptions.push(watcher.onDidChange(() => pages?.updateAll())); }
    context.subscriptions.push(vscode.commands.registerCommand(RELEASE_LINES_COMMAND, async (arg?: unknown) => {
        let product = productOfArg(arg, WsPaths.getWorkspaceQuestId() ?? '');
        if (!product) {
            const { liveReleaseViewSources } = require('../tools/releaseViewLive') as typeof import('../tools/releaseViewLive');
            const { buildReleaseView } = require('../utils/releaseView') as typeof import('../utils/releaseView');
            const sources = liveReleaseViewSources();
            const items = sources ? buildReleaseView(sources, { releasedLimit: 0 }).products.map((p) => ({ label: p.name || p.product, description: p.ref, ref: p.ref })) : [];
            if (!items.length) { void vscode.window.showInformationMessage('No products in this workspace.'); return; }
            product = (await vscode.window.showQuickPick(items, { title: 'Release Lines: which product?' }))?.ref;
            if (!product) { return; }
        }
        pages!.open(product);
    }));
}

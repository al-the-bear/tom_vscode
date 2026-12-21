/**
 * The @TOM RELEASE side bar's views below RELEASES (release_cycles 10_rcy6): RELEASE (`tomAi.release`), CHANGE SET
 * (`tomAi.releaseChangeSet`), DEPENDENCIES (`tomAi.releaseDependencies`) and RELEASE TODOS (`tomAi.releaseTodosView`),
 * one webview each on `media/releaseSidebar/` (`mode` in the init data), all showing the window's selected release
 * (services/windowSelection.ts) read from the release view (utils/releaseView.ts) narrowed to it. Their state is built
 * by utils/releaseSidebarModel.ts.
 *
 * One {@link ReleaseSidebarSource} feeds the four: it reads once per change — the selection's change event, the
 * release-view watcher's event (services/releaseViewWatcher.ts) — and every view redraws from that one reading. It
 * subscribes when the first view resolves (both services start after the side bar views are registered).
 *
 * The views are read-only; their buttons and clicks call commands:
 *   - a release picked when none is selected: the window selection's `selectRelease`;
 *   - RELEASE: *Open explorer* (`tomAi.showReleaseExplorer`), *Open PRM*, *Open folder*, *Open release todos*
 *     (`tomAi.showReleaseTodos`), *Open release process* (`tomAi.openProcess` on the release todo);
 *   - CHANGE SET: a row opens the RELEASE EXPLORER at the item (`focus: item:<id>`);
 *   - DEPENDENCIES: a provider opens the RELEASE EXPLORER at the provider (`focus: provider:<id>`);
 *   - RELEASE TODOS: a node, and *Edit…*, open the RELEASE TODOS page at that node (`node`).
 */

import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

import { reportException } from './handler_shared.js';
import { registerGatedWebviewViewProvider } from './webviewViewGate';
import { buildSidebarState, RELEASE_SIDEBAR_VIEW_IDS, type ReleaseSidebarMode, type SidebarInput, type SidebarSelection } from '../utils/releaseSidebarModel';
import type { ReleaseTodosTree } from '../utils/releaseTodosTree';
import type { ReleaseModel, ReleaseViewAnswer, ReleaseViewOptions } from '../utils/releaseView';

/** The release's dependency double check (handlers/releaseStart-handler.ts, 10_rcy12). */
export const CHECK_DEPENDENCIES_COMMAND = 'tomAi.releases.checkDependencies';
export { RELEASE_SIDEBAR_VIEW_IDS };

export interface ReleaseSidebarDeps {
    selection(): SidebarSelection;
    onSelectionChange(fn: () => void): { dispose(): void };
    onReleaseViewChange(fn: () => void): { dispose(): void };
    /** The release view; undefined without a Tom root or `_ai`. */
    answer(opts: ReleaseViewOptions): ReleaseViewAnswer | undefined;
    /** The tom_specs process's phases and steps. */
    phases(): Array<{ id: string; steps: string[] }> | undefined;
    /** A gate's report per `<phase>/<step>`, from the release folder. */
    gateReports(folder: string | undefined, gates: string[]): Record<string, string>;
    /** The release's todo tree, or why there is none. */
    todos(ref: string, quest: string): ReleaseTodosTree | { error: string };
    windowQuest(): string;
    execute(command: string, ...args: unknown[]): Promise<unknown>;
    selectRelease(ref: string, quest: string): Promise<void>;
    openPrm(release: ReleaseModel): Promise<void>;
    openFolder(folder: string): Promise<void>;
    openProcess(release: ReleaseModel): Promise<void>;
}

/** The one reading the four views share, read again on each change. */
export class ReleaseSidebarSource {
    private input?: SidebarInput;
    private releaseModel?: ReleaseModel;
    private readonly listeners = new Set<() => void>();
    private subscriptions: Array<{ dispose(): void }> = [];

    constructor(private readonly deps: ReleaseSidebarDeps) {}

    /** Subscribe to the selection and the watcher (once; the first view's resolve). */
    start(): void {
        if (this.subscriptions.length) { return; }
        const changed = (): void => { this.input = undefined; this.releaseModel = undefined; for (const l of [...this.listeners]) { l(); } };
        this.subscriptions = [this.deps.onSelectionChange(changed), this.deps.onReleaseViewChange(changed)];
    }

    onDidChange(fn: () => void): { dispose(): void } {
        this.listeners.add(fn);
        return { dispose: () => { this.listeners.delete(fn); } };
    }

    dispose(): void {
        for (const s of this.subscriptions.splice(0)) { s.dispose(); }
        this.listeners.clear();
    }

    /** The selected release's model in the last reading (for the buttons). */
    get release(): ReleaseModel | undefined { this.read(); return this.releaseModel; }

    get selection(): SidebarSelection { return this.read().selection; }

    /** The state of view `mode`. */
    state(mode: ReleaseSidebarMode): ReturnType<typeof buildSidebarState> {
        return buildSidebarState(mode, this.read());
    }

    private read(): SidebarInput {
        if (this.input) { return this.input; }
        const selection = this.deps.selection();
        const sel = selection.release;
        const answer = sel
            ? this.deps.answer({ product: `${sel.product}@${sel.quest}`, release: sel.ref, releasedLimit: 'all' })
            : this.deps.answer(selection.product ? { product: selection.product.ref, releasedLimit: 0 } : { releasedLimit: 0 });
        const found = sel && answer
            ? answer.products.flatMap((p) => [...p.inWork, ...p.planned, ...p.released]).find((r) => r.ref === sel.ref && r.quest === sel.quest)
            : undefined;
        const phases = this.deps.phases();
        const gates = (phases ?? []).flatMap((ph) => ph.steps.filter((st) => /gate/i.test(st)).map((st) => `${ph.id}/${st}`));
        this.releaseModel = found;
        this.input = {
            ...(answer ? { answer } : {}), selection, windowQuest: this.deps.windowQuest(),
            ...(phases ? { phases } : {}),
            ...(found ? { gateReports: this.deps.gateReports(found.folder, gates), todos: this.deps.todos(found.ref, found.quest) } : {}),
        };
        return this.input;
    }
}

/** The part of a webview view the provider uses. */
export interface SidebarWebview {
    postMessage(m: unknown): Thenable<boolean> | Promise<boolean>;
}

/** A message of a view's page. */
export interface SidebarMessage { type?: string; ref?: string; quest?: string; id?: string; node?: string }

/** One view: posts its state, runs its page's buttons. */
export class ReleaseSidebarView {
    private webview?: SidebarWebview;

    constructor(readonly mode: ReleaseSidebarMode, private readonly source: ReleaseSidebarSource, private readonly deps: ReleaseSidebarDeps) {}

    /** The page is there: draw it now and on every change. */
    attach(webview: SidebarWebview): { dispose(): void } {
        this.webview = webview;
        this.source.start();
        return this.source.onDidChange(() => this.post());
    }

    post(): void {
        if (!this.webview) { return; }
        try {
            void this.webview.postMessage({ type: 'state', state: this.source.state(this.mode) });
        } catch (e) {
            reportException(`releaseSidebar.${this.mode}`, e);
            void this.webview.postMessage({ type: 'state', state: { mode: this.mode, empty: { kind: 'missing', text: `The release view could not be read: ${(e as Error).message}`, picks: [] } } });
        }
    }

    /** A page message (see the module comment). */
    async handle(msg: SidebarMessage): Promise<void> {
        const r = this.source.release;
        const target = r ? { release: r.ref, quest: r.quest } : undefined;
        switch (msg?.type) {
            case 'ready':
            case 'refresh':
                this.post();
                return;
            case 'pick':
                if (msg.ref && msg.quest) { await this.deps.selectRelease(msg.ref, msg.quest); }
                return;
            case 'openExplorer':
                if (target) { await this.deps.execute('tomAi.showReleaseExplorer', target); }
                return;
            case 'openItem':
                if (target && msg.id) { await this.deps.execute('tomAi.showReleaseExplorer', { ...target, focus: `item:${msg.id}` }); }
                return;
            case 'openProvider':
                if (target && msg.id) { await this.deps.execute('tomAi.showReleaseExplorer', { ...target, focus: `provider:${msg.id}` }); }
                return;
            case 'openPrm':
                if (r) { await this.deps.openPrm(r); }
                return;
            case 'openFolder':
                if (r?.folder) { await this.deps.openFolder(r.folder); }
                return;
            case 'openTodos':
                if (target) { await this.deps.execute('tomAi.showReleaseTodos', { ...target, ...(msg.node ? { node: msg.node } : {}) }); }
                return;
            case 'openProcess':
                if (r) { await this.deps.openProcess(r); }
                return;
            case 'checkDependencies':
                // The dependency double check of the selected release (10_rcy12): its result lands in results/dep-check.json.
                if (r) { await this.deps.execute(CHECK_DEPENDENCIES_COMMAND, r.ref); }
                return;
        }
    }
}

class ReleaseSidebarViewProvider implements vscode.WebviewViewProvider {
    constructor(private readonly extensionUri: vscode.Uri, private readonly view: ReleaseSidebarView) {}

    resolveWebviewView(webviewView: vscode.WebviewView): void {
        const { loadWebviewHtml } = require('../utils/webviewLoader') as typeof import('../utils/webviewLoader');
        webviewView.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'media')] };
        webviewView.webview.html = loadWebviewHtml(webviewView.webview, 'releaseSidebar', { init: { mode: this.view.mode } });
        const sub = this.view.attach(webviewView.webview);
        webviewView.webview.onDidReceiveMessage((m: SidebarMessage) => {
            this.view.handle(m).catch((e) => reportException(`releaseSidebar.${this.view.mode}.${m?.type}`, e));
        });
        webviewView.onDidChangeVisibility(() => { if (webviewView.visible) { this.view.post(); } });
        webviewView.onDidDispose(() => sub.dispose());
    }
}

/** The live ports: the window selection, the release view watcher, the release view and the release tools. */
export function liveReleaseSidebarDeps(): ReleaseSidebarDeps {
    const none = { dispose: (): void => undefined };
    return {
        selection: () => {
            const { windowSelection } = require('../services/windowSelection') as typeof import('../services/windowSelection');
            return windowSelection()?.getSelection() ?? {};
        },
        onSelectionChange: (fn) => {
            const { windowSelection } = require('../services/windowSelection') as typeof import('../services/windowSelection');
            return windowSelection()?.onDidChangeSelection(() => fn()) ?? none;
        },
        onReleaseViewChange: (fn) => {
            const { releaseViewWatcher } = require('../services/releaseViewWatcher') as typeof import('../services/releaseViewWatcher');
            return releaseViewWatcher()?.onDidChange(fn) ?? none;
        },
        answer: (opts) => {
            const { liveReleaseViewSources } = require('../tools/releaseViewLive') as typeof import('../tools/releaseViewLive');
            const { buildReleaseView } = require('../utils/releaseView') as typeof import('../utils/releaseView');
            const sources = liveReleaseViewSources();
            return sources ? buildReleaseView(sources, opts) : undefined;
        },
        phases: () => {
            const { liveReleaseViewSources } = require('../tools/releaseViewLive') as typeof import('../tools/releaseViewLive');
            return liveReleaseViewSources()?.processPhases?.('tom_specs');
        },
        gateReports: (folder, gates) => (require('./releaseExplorer-handler') as typeof import('./releaseExplorer-handler')).gateReports(folder, gates),
        todos: (ref, quest) => {
            const input = (require('./releaseTodos-handler') as typeof import('./releaseTodos-handler')).liveTodosInput(ref, quest);
            return 'error' in input ? { error: input.error } : input.tree;
        },
        windowQuest: () => {
            const { WsPaths } = require('../utils/workspacePaths') as typeof import('../utils/workspacePaths'); // eslint-disable-line @typescript-eslint/naming-convention
            return WsPaths.getWorkspaceQuestId() ?? '';
        },
        execute: async (command, ...args) => vscode.commands.executeCommand(command, ...args),
        selectRelease: async (ref, quest) => {
            const { windowSelection } = require('../services/windowSelection') as typeof import('../services/windowSelection');
            const r = await windowSelection()?.selectRelease(ref, quest);
            if (r && !r.ok) { void vscode.window.showWarningMessage(r.error); }
        },
        openPrm: (release) => (require('./releasesTree-handler') as typeof import('./releasesTree-handler')).openPrmOf(release),
        openFolder: async (folder) => {
            if (fs.existsSync(folder)) { await vscode.commands.executeCommand('revealInExplorer', vscode.Uri.file(path.resolve(folder))); }
        },
        openProcess: (release) => (require('./releasesTree-handler') as typeof import('./releasesTree-handler')).openReleaseProcessOf(release),
    };
}

/** Register the four views (in @TOM RELEASE, below RELEASES), sharing one source. */
export function registerReleaseSidebarViews(context: vscode.ExtensionContext, deps: ReleaseSidebarDeps = liveReleaseSidebarDeps()): vscode.Disposable[] {
    const source = new ReleaseSidebarSource(deps);
    const modes = Object.keys(RELEASE_SIDEBAR_VIEW_IDS) as ReleaseSidebarMode[];
    return [
        { dispose: () => source.dispose() },
        ...modes.map((mode) => registerGatedWebviewViewProvider(RELEASE_SIDEBAR_VIEW_IDS[mode],
            new ReleaseSidebarViewProvider(context.extensionUri, new ReleaseSidebarView(mode, source, deps)), { webviewOptions: { retainContextWhenHidden: true } })),
    ];
}

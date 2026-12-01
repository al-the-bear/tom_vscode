/**
 * @TOM VSC › TOOL USE (`tomAi.toolUse`, peqa2): how the agent tools were used
 * on this machine — per tool the calls, total / mean / median / maximum
 * duration and errors, sortable, with the slowest calls of a tool on a click —
 * from the machine's tool-use store (services/toolUseStore.ts), aggregated by
 * utils/toolUseStats.ts (the same as tomAi_getToolUseStats answers). Filters:
 * the period (last hour / day / week / all), the quest and the transport,
 * kept per machine. **Reset** clears the store after a confirm. The view
 * follows the store while it is visible.
 */

import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

import { registerGatedWebviewViewProvider } from './webviewViewGate';
import { reportException } from './handler_shared.js';
import { loadWebviewHtml } from '../utils/webviewLoader';
import { clearToolUseStore, readToolUseRecords, toolUseStoreFile } from '../services/toolUseStore';
import { aggregateToolUse, normaliseToolUseFilter, type ToolUseFilter, type ToolUseRecord } from '../utils/toolUseStats';

export const TOOL_USE_VIEW_ID = 'tomAi.toolUse';
/** The filter, kept per machine (globalState). */
export const TOOL_USE_FILTER_KEY = 'tomAi.toolUse.filter';
/** The slowest calls listed per tool in the view. */
const VIEW_SLOWEST = 10;

/** Where the view reads from and how it asks (tests replace them). */
export interface ToolUseViewDeps {
    file(): string | undefined;
    read(file: string): ToolUseRecord[];
    clear(file: string): void;
    confirm(message: string, detail: string, button: string): Promise<boolean>;
    now(): number;
}

const LIVE_DEPS: ToolUseViewDeps = {
    file: () => toolUseStoreFile(),
    read: (file) => readToolUseRecords(file),
    clear: (file) => clearToolUseStore(file),
    confirm: async (message, detail, button) => (await vscode.window.showWarningMessage(message, { modal: true, detail }, button)) === button,
    now: () => Date.now(),
};

/** The view's state for `filter`: the aggregation with every tool's slowest calls. */
export function toolUseState(records: readonly ToolUseRecord[], filter: ToolUseFilter, now: number): Record<string, unknown> {
    return { type: 'state', ...aggregateToolUse(records, filter, now, { slowest: VIEW_SLOWEST }) };
}

export class ToolUseViewProvider implements vscode.WebviewViewProvider {
    private view?: vscode.WebviewView;
    private watcher?: fs.FSWatcher;
    private debounce?: ReturnType<typeof setTimeout>;
    private stale = false;

    constructor(private readonly context: vscode.ExtensionContext, private readonly deps: ToolUseViewDeps = LIVE_DEPS) {}

    resolveWebviewView(view: vscode.WebviewView): void {
        this.view = view;
        const ext = this.context.extensionUri;
        view.webview.options = {
            enableScripts: true,
            localResourceRoots: [vscode.Uri.joinPath(ext, 'media'), vscode.Uri.joinPath(ext, 'node_modules', '@vscode', 'codicons', 'dist')],
        };
        const codiconsUri = view.webview.asWebviewUri(vscode.Uri.joinPath(ext, 'node_modules', '@vscode', 'codicons', 'dist', 'codicon.css'));
        view.webview.html = loadWebviewHtml(view.webview, 'toolUse', { init: { codiconsUri: codiconsUri.toString() } });
        view.webview.onDidReceiveMessage((msg) => { void this.handle(msg); });
        view.onDidChangeVisibility(() => { if (view.visible && this.stale) { this.post(); } });
        view.onDidDispose(() => {
            this.view = undefined;
            this.watcher?.close();
            this.watcher = undefined;
            if (this.debounce) { clearTimeout(this.debounce); }
        });
        this.watch();
    }

    private filter(): ToolUseFilter {
        return normaliseToolUseFilter(this.context.globalState.get(TOOL_USE_FILTER_KEY));
    }

    /** Post the statistics (only while the view is visible; else on the next show). */
    post(): void {
        if (!this.view) { return; }
        if (!this.view.visible) { this.stale = true; return; }
        this.stale = false;
        try {
            const file = this.deps.file();
            const records = file ? this.deps.read(file) : [];
            void this.view.webview.postMessage({ ...toolUseState(records, this.filter(), this.deps.now()), available: !!file });
        } catch (error) {
            reportException('toolUse.post', error);
        }
    }

    /** Follow the store's file (its folder: the file is replaced when trimmed). */
    private watch(): void {
        const file = this.deps.file();
        if (!file) { return; }
        try {
            fs.mkdirSync(path.dirname(file), { recursive: true });
            this.watcher = fs.watch(path.dirname(file), (_event, changed) => {
                if (changed && String(changed) !== path.basename(file)) { return; }
                if (this.debounce) { clearTimeout(this.debounce); }
                // At most one refresh a second while tools run.
                this.debounce = setTimeout(() => { this.debounce = undefined; this.post(); }, 1000);
            });
            this.watcher.on('error', () => { this.watcher?.close(); this.watcher = undefined; });
            this.watcher.unref();
        } catch (error) {
            reportException('toolUse.watch', error);
        }
    }

    /** A message from the webview (public for tests). */
    async handle(msg: { type?: string; filter?: unknown }): Promise<void> {
        try {
            switch (msg.type) {
                case 'ready':
                case 'refresh':
                    this.post();
                    return;
                case 'filter':
                    await this.context.globalState.update(TOOL_USE_FILTER_KEY, normaliseToolUseFilter(msg.filter));
                    this.post();
                    return;
                case 'reset': {
                    const file = this.deps.file();
                    if (!file) { return; }
                    const count = this.deps.read(file).length;
                    const ok = await this.deps.confirm(
                        `Clear the tool-use statistics (${count} recorded call${count === 1 ? '' : 's'})?`,
                        'Every window of this machine records into the same store; the calls recorded so far are deleted. The Tom Tool Log output channel keeps its lines.',
                        'Clear',
                    );
                    if (!ok) { return; }
                    this.deps.clear(file);
                    this.post();
                    return;
                }
            }
        } catch (error) {
            reportException('toolUse.handle', error, { type: msg?.type });
        }
    }
}

/** Register @TOM VSC's TOOL USE view. */
export function registerToolUseView(context: vscode.ExtensionContext, deps: ToolUseViewDeps = LIVE_DEPS): ToolUseViewProvider {
    const provider = new ToolUseViewProvider(context, deps);
    context.subscriptions.push(registerGatedWebviewViewProvider(TOOL_USE_VIEW_ID, provider));
    return provider;
}

/**
 * The `PomContext` the extension passes to `tom_aiom_ts_api` (idea agentkit_and_om, part Extension Migration): the
 * Tom root, the `_ai` folder, this machine's host name and the Needs-attention folder. The API reads no environment
 * variable, VS Code setting or global, so the extension builds the context: once at activation
 * ({@link initPomContext}, again whenever the window's layout changes), and on first use where no activation ran
 * (the tests, which build their workspace through the VS Code stub).
 */

import * as os from 'os';
import * as path from 'path';

import { createPomContext, type PomContext } from 'tom_aiom_ts_api';

import { WsPaths } from './workspacePaths';
import { onDidChangeLayout } from './workspaceLayout';

/** The Needs-attention folder: `TOM_ATTENTION_DIR` when set, else `~/.tom/attention`. */
export function attentionFolderFromEnv(env: NodeJS.ProcessEnv = process.env): string {
    const configured = env.TOM_ATTENTION_DIR?.trim();
    return configured ? path.resolve(configured) : path.join(os.homedir(), '.tom', 'attention');
}

/** The context of the window's current layout, or undefined while it has no `_ai` folder. */
export function buildPomContext(): PomContext | undefined {
    const aiFolder = WsPaths.aiRoot;
    if (!aiFolder) { return undefined; }
    return createPomContext({
        tomRoot: WsPaths.tomRoot ?? path.dirname(aiFolder),
        aiFolder,
        host: WsPaths.hostSlug(),
        attentionFolder: attentionFolderFromEnv(),
    });
}

let current: { aiRoot: string; context: PomContext } | undefined;

/**
 * Builds the context from the window's layout and keeps it current: called once at activation; the returned
 * disposable stops following the layout.
 */
export function initPomContext(): { dispose(): void } {
    refresh();
    return onDidChangeLayout(() => refresh());
}

function refresh(): void {
    const context = buildPomContext();
    current = context && WsPaths.aiRoot ? { aiRoot: WsPaths.aiRoot, context } : undefined;
}

/**
 * The context for an API call. Without activation (tests), or after the `_ai` folder moved without a layout event,
 * it is built from the layout as it is now.
 */
export function pomContext(): PomContext {
    const aiRoot = WsPaths.aiRoot;
    if (!current || current.aiRoot !== aiRoot) { refresh(); }
    if (!current) { throw new Error('No Tom AI workspace: the window has no _ai folder.'); }
    return current.context;
}

/** Forgets the context (tests that switch workspaces). */
export function resetPomContext(): void {
    current = undefined;
}

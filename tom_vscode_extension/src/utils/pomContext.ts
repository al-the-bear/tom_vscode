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

import { hostSlugOf } from './hostSlug';

// Loaded on first use: workspacePaths.ts loads VS Code, and the todo writers that build their context here
// (todoFileWrites.ts, the cascade, the format migration) are imported by tests that run without it.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const wsPaths = (): typeof import('./workspacePaths').WsPaths => (require('./workspacePaths') as typeof import('./workspacePaths')).WsPaths;

/** The Needs-attention folder: `TOM_ATTENTION_DIR` when set, else `~/.tom/attention`. */
export function attentionFolderFromEnv(env: NodeJS.ProcessEnv = process.env): string {
    const configured = env.TOM_ATTENTION_DIR?.trim();
    return configured ? path.resolve(configured) : path.join(os.homedir(), '.tom', 'attention');
}

/**
 * The context for the `_ai` folder [aiFolder] (a format migration's, a cascade's quests root's parent): this host,
 * the attention folder from the environment, the Tom root the folder above it.
 */
export function pomContextForAi(aiFolder: string): PomContext {
    return createPomContext({
        tomRoot: path.dirname(aiFolder),
        aiFolder,
        host: hostSlugOf(),
        attentionFolder: attentionFolderFromEnv(),
    });
}

/** The context of the window's current layout, or undefined while it has no `_ai` folder. */
export function buildPomContext(): PomContext | undefined {
    const paths = wsPaths();
    const aiFolder = paths.aiRoot;
    if (!aiFolder) { return undefined; }
    return createPomContext({
        tomRoot: paths.tomRoot ?? path.dirname(aiFolder),
        aiFolder,
        host: paths.hostSlug(),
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
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { onDidChangeLayout } = require('./workspaceLayout') as typeof import('./workspaceLayout');
    return onDidChangeLayout(() => refresh());
}

function refresh(): void {
    const context = buildPomContext();
    const aiRoot = wsPaths().aiRoot;
    current = context && aiRoot ? { aiRoot, context } : undefined;
}

/**
 * The context for an API call. Without activation (tests), or after the `_ai` folder moved without a layout event,
 * it is built from the layout as it is now.
 */
export function pomContext(): PomContext {
    const aiRoot = wsPaths().aiRoot;
    if (!current || current.aiRoot !== aiRoot) { refresh(); }
    if (!current) { throw new Error('No Tom AI workspace: the window has no _ai folder.'); }
    return current.context;
}

/**
 * The context for a write of the todo file [filePath]: the window's, else (no window layout: a run without VS Code,
 * or a window without `_ai`) the `_ai` folder the file lies in, else the file's own folder — as the extension's
 * todo writers judged a file by its own `_ai/quests` when no quests folder was configured.
 */
export function pomContextForFile(filePath: string): PomContext {
    let windowContext: PomContext | undefined;
    try {
        windowContext = pomContext();
    } catch {
        windowContext = undefined; // no VS Code host or no `_ai` in the window: the file's own `_ai` decides
    }
    if (windowContext) { return windowContext; }
    const norm = filePath.replace(/\\/g, '/');
    const at = norm.lastIndexOf('/_ai/');
    return pomContextForAi(at >= 0 ? filePath.slice(0, at + '/_ai'.length) : path.dirname(filePath));
}

/** Forgets the context (tests that switch workspaces). */
export function resetPomContext(): void {
    current = undefined;
}

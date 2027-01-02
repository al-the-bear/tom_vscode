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

/** The attention folder read at activation ({@link initPomContext}); a test's folder ({@link setAttentionFolder}) wins. */
let attentionAtActivation: string | undefined;
let attentionOverride: string | undefined;

/** Reads `TOM_ATTENTION_DIR` (else `~/.tom/attention`) as the activation's attention folder; {@link initPomContext} calls it. */
export function readAttentionFolderAtActivation(env: NodeJS.ProcessEnv = process.env): string {
    attentionAtActivation = attentionFolderFromEnv(env);
    current = undefined;
    return attentionAtActivation;
}

/**
 * The Needs-attention folder every context carries: a test's, else the one read at activation, else (no activation ran:
 * the tests, a run without VS Code) `TOM_ATTENTION_DIR` read now.
 */
export function attentionFolder(): string {
    return attentionOverride ?? attentionAtActivation ?? attentionFolderFromEnv();
}

/** Use [dir] as the Needs-attention folder (tests); undefined goes back to the activation's. */
export function setAttentionFolder(dir: string | undefined): void {
    attentionOverride = dir;
    current = undefined;
}

/**
 * The context for the Needs-attention store: the window's when it has an `_ai` folder, else one that carries only the
 * attention folder (the store belongs to the machine, not to a workspace; its module never reads the `_ai` folder).
 */
export function attentionContext(): PomContext {
    try {
        return pomContext();
    } catch {
        const home = os.homedir();
        return createPomContext({ tomRoot: home, aiFolder: path.join(home, '.tom', 'no-ai-folder'), host: hostSlugOf(), attentionFolder: attentionFolder() });
    }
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
        attentionFolder: attentionFolder(),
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
        attentionFolder: attentionFolder(),
    });
}

let current: { aiRoot: string; context: PomContext } | undefined;

/**
 * Builds the context from the window's layout and keeps it current: called once at activation; the returned
 * disposable stops following the layout.
 */
export function initPomContext(): { dispose(): void } {
    readAttentionFolderAtActivation();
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
    if (!current || current.aiRoot !== aiRoot || current.context.attentionFolder !== attentionFolder()) { refresh(); }
    if (!current) { throw new Error('No Tom AI workspace: the window has no _ai folder.'); }
    return current.context;
}

/**
 * The context for a write of the todo file [filePath]: the `_ai` folder the file lies in (a quest's file belongs to
 * its own `_ai`; the window's `_ai`, reached through a link, resolves to the same folder), else the window's, else
 * (no window layout: a run without VS Code) the file's own folder. A writer that knows its quests folder passes its
 * own context instead ({@link pomContextForAi}).
 */
export function pomContextForFile(filePath: string): PomContext {
    const norm = filePath.replace(/\\/g, '/');
    const at = norm.lastIndexOf('/_ai/');
    if (at >= 0) { return pomContextForAi(filePath.slice(0, at + '/_ai'.length)); }
    try {
        return pomContext();
    } catch {
        return pomContextForAi(path.dirname(filePath)); // no VS Code host or no `_ai` in the window
    }
}

/**
 * The context and quest id of the quest folder [questFolder], writing as [host] (default this machine's): the folder
 * must be `<_ai>/quests/<quest>` — the API addresses a quest's files by its `_ai` folder and its id, never by a folder
 * elsewhere — and, when [quest] is given, named by it.
 */
export function pomContextForQuestFolder(questFolder: string, host: string = hostSlugOf(), quest?: string): { context: PomContext; quest: string } {
    const id = path.basename(questFolder);
    const quests = path.dirname(questFolder);
    if (path.basename(quests) !== 'quests' || (quest !== undefined && quest !== id)) {
        throw new Error(`Not a quest folder of an _ai folder (<_ai>/quests/${quest ?? '<quest>'}): ${questFolder}`);
    }
    const aiFolder = path.dirname(quests);
    return {
        context: createPomContext({ tomRoot: path.dirname(aiFolder), aiFolder, host, attentionFolder: attentionFolder() }),
        quest: id,
    };
}

/** Forgets the context and the attention folder read at activation (tests that switch workspaces). */
export function resetPomContext(): void {
    current = undefined;
    attentionAtActivation = undefined;
}

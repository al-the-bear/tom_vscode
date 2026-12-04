/**
 * File names in answers as links, live (pefix9; the rules in utils/answerFileLinks.ts): the search context of this
 * window — the active quest's folder, the workspace folder, the root, then a search by name over a cached index of
 * the workspace folder's files — and opening a link: `*.md` in the MD Browser (as tomAi_openInMdBrowser opens it: a
 * panel already on the file is brought forward), anything else in the editor.
 *
 * Used where answers are shown: the Q and A editor (answers), the @CHAT Logs section (a Trail pair's files, its
 * Markdown overlay) and the queue editor's answer overlay; their pages post `openFileLink` with the link's href.
 */

import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { fileLinkTarget, linkFileNames, linkLiveTrailAnswers, resolveFileName, resolvedFileNames, type FileLinkContext } from '../utils/answerFileLinks';
import { getLayout } from '../utils/workspaceLayout';
import { WsPaths } from '../utils/workspacePaths';
import { hostPort } from './hostPorts';

/** Folders the name index does not enter. */
const SKIPPED = new Set(['node_modules', '.git', 'out', 'dist', 'build', 'ztmp', '.dart_tool', '.idea', '.vscode-test', 'coverage', 'target', '.gradle', 'Pods']);
/** How long the name index is kept before it is built again. */
const INDEX_TTL_MS = 120_000;
/** The most files the index holds, and how long building it may take. */
const INDEX_MAX_FILES = 60_000;
const INDEX_BUDGET_MS = 1_500;

let index: { root: string; at: number; byName: Map<string, string[]> } | undefined;

/** The workspace folder's files by lower-case base name (cached; capped in size and time). */
function nameIndex(root: string): Map<string, string[]> {
    const now = Date.now();
    if (index && index.root === root && now - index.at < INDEX_TTL_MS) { return index.byName; }
    const byName = new Map<string, string[]>();
    const started = now;
    let count = 0;
    const stack = [root];
    while (stack.length && count < INDEX_MAX_FILES && Date.now() - started < INDEX_BUDGET_MS) {
        const dir = stack.pop()!;
        let entries: fs.Dirent[];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
        for (const e of entries) {
            if (e.name.startsWith('.') && e.name !== '.tom') { continue; }
            const abs = path.join(dir, e.name);
            if (e.isDirectory()) {
                if (!SKIPPED.has(e.name)) { stack.push(abs); }
            } else if (e.isFile()) {
                const key = e.name.toLowerCase();
                const list = byName.get(key);
                if (list) { list.push(abs); } else { byName.set(key, [abs]); }
                count++;
            }
        }
    }
    index = { root, at: now, byName };
    return byName;
}

/** The first indexed file whose path ends in `rel` (a bare name, or a relative path matched on its whole segments). */
function searchByName(root: string, rel: string): string | undefined {
    const wanted = rel.replace(/\\/g, '/').toLowerCase();
    const hits = nameIndex(root).get(path.posix.basename(wanted)) ?? [];
    return hits
        .filter((abs) => wanted.indexOf('/') < 0 || abs.split(path.sep).join('/').toLowerCase().endsWith(`/${wanted}`))
        .sort((a, b) => a.length - b.length || a.localeCompare(b))[0];
}

/** This window's search context: the active quest's folder, the workspace folder, the root, the name search. */
export function liveFileLinkContext(): FileLinkContext {
    const layout = getLayout();
    const quest = WsPaths.getWorkspaceQuestId();
    const questFolder = quest && quest !== 'default' ? WsPaths.ai('quests', quest) : undefined;
    const workspaceFolder = layout?.workspaceFolder;
    return {
        questFolder,
        workspaceFolder,
        root: layout?.root,
        isFile: (abs) => { try { return fs.statSync(abs).isFile(); } catch { return false; } },
        searchByName: workspaceFolder ? (rel) => searchByName(workspaceFolder, rel) : undefined,
    };
}

/** A resolver for one answer: each name looked up once (cached per answer). */
function answerResolver(ctx: FileLinkContext = liveFileLinkContext()): (name: string) => string | undefined {
    const cache = new Map<string, string | undefined>();
    return (name) => {
        if (!cache.has(name)) { cache.set(name, resolveFileName(name, ctx)); }
        return cache.get(name);
    };
}

/** Answer Markdown with its resolved file names as links (the Q and A editor, the answer overlays). */
export function linkAnswerFiles(markdown: string, ctx?: FileLinkContext): string {
    if (!markdown) { return markdown; }
    try { return linkFileNames(markdown, answerResolver(ctx)); } catch { return markdown; }
}

/**
 * A live trail with the file names of its answer sections linked (the @CHAT Logs Live Trail tab, vscimpb207): one
 * resolver for the whole render, so a name the trail repeats is looked up once.
 */
export function linkLiveTrailFiles(trail: string, ctx?: FileLinkContext): string {
    if (!trail) { return trail; }
    try {
        const resolve = answerResolver(ctx);
        return linkLiveTrailAnswers(trail, (markdown) => linkFileNames(markdown, resolve));
    } catch { return trail; }
}

/**
 * The files each answer text names, by name (the queue editor's inline answer preview, vscimpb207): `{name: path}`
 * over all `texts`, cached per text — the queue's state is sent often, its answers change rarely.
 */
export function answerFileMap(texts: readonly string[], ctx?: FileLinkContext): Record<string, string> {
    const out: Record<string, string> = {};
    for (const text of texts) {
        if (!text) { continue; }
        let files = answerFileCache.get(text);
        if (!files) {
            files = answerFiles(text, ctx);
            if (answerFileCache.size >= ANSWER_FILE_CACHE_MAX) { answerFileCache.delete(answerFileCache.keys().next().value as string); }
            answerFileCache.set(text, files);
        }
        for (const f of files) { out[f.name] = f.path; }
    }
    return out;
}
const answerFileCache = new Map<string, Array<{ name: string; path: string }>>();
const ANSWER_FILE_CACHE_MAX = 200;

/** The files an answer names, resolved (a @CHAT Logs Trail pair's Files row). */
export function answerFiles(markdown: string, ctx?: FileLinkContext): Array<{ name: string; path: string }> {
    if (!markdown) { return []; }
    try { return resolvedFileNames(markdown, answerResolver(ctx)); } catch { return []; }
}

/** How a file link opens: `*.md` in the MD Browser, anything else in the editor (tests replace them). */
export interface FileLinkOpeners {
    openMarkdown(abs: string): Promise<unknown>;
    openInEditor(abs: string): Promise<unknown>;
}

const liveOpeners: FileLinkOpeners = {
    // The MD Browser is the handlers': a host port (services/hostPorts.ts).
    openMarkdown: (abs) => hostPort('openInMdBrowser')(abs),
    openInEditor: async (abs) => {
        const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(abs));
        return vscode.window.showTextDocument(doc, { preview: false });
    },
};

/**
 * A page's `openFileLink` message (its href): the file opened — `*.md` in the MD Browser, else in the editor.
 * Answers whether `msg` was one.
 */
export function handleFileLinkMessage(msg: unknown, openers: FileLinkOpeners = liveOpeners): boolean {
    const m = msg as { type?: unknown; href?: unknown } | undefined;
    if (!m || m.type !== 'openFileLink') { return false; }
    const abs = typeof m.href === 'string' ? fileLinkTarget(m.href) : undefined;
    if (!abs) { return true; }
    const open = /\.md$/i.test(abs) ? openers.openMarkdown(abs) : openers.openInEditor(abs);
    void Promise.resolve(open).catch((err: unknown) => {
        void vscode.window.showWarningMessage(`The file could not be opened: ${abs} (${err instanceof Error ? err.message : String(err)})`);
    });
    return true;
}

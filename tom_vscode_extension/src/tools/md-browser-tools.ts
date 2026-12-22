/**
 * MD Browser tools — `tomAi_listMdBrowserPanels`, `tomAi_openInMdBrowser`,
 * `tomAi_closeMdBrowser`, and the MD Browser half of `tomAi_getOpenEditors`
 * (`markMdBrowserTabs`).
 *
 * An MD Browser tab is a webview, so VS Code's tab API says nothing about the
 * file it shows. The panels register themselves in the window's registry
 * (utils/mdBrowserRegistry.ts); these read it. vscode-free: the registry and
 * the workspace root are passed in.
 */

import * as path from 'path';
import { isInside, samePath } from '../utils/pathCompare';
import { SharedToolDefinition } from './shared-tool-registry';
import { isInsideWorkspace, resolveAgainstWsRoot } from './file-primitives';
import type { TabSnapshot } from './editor-context-tools';
import type { MdBrowserRegistry } from '../utils/mdBrowserRegistry';
import { MD_BROWSER_REVEAL_KINDS, type MdBrowserRevealItem, type MdBrowserRevealKind } from '../utils/mdBrowserProtocol';

/** The MD Browser panels' webview view type (a tab reports it with a `mainThreadWebview-` prefix). */
export const MD_BROWSER_VIEW_TYPE = 'tomAi.markdownBrowser';

export interface MdBrowserToolDeps {
    registry: MdBrowserRegistry;
    workspaceRoot: string | undefined;
}

export async function listMdBrowserPanelsImpl(deps: MdBrowserToolDeps, _input: Record<string, unknown>): Promise<string> {
    const panels = deps.registry.list(deps.workspaceRoot);
    return JSON.stringify({ count: panels.length, panels }, null, 2);
}

/**
 * `tabs` with every MD Browser tab marked: `kind: "mdBrowser"`, and when the
 * registry knows the panel, its `file`, `absolutePath` and `panelId`.
 * `viewTypes[i]` is the webview view type of `tabs[i]` (undefined for a tab
 * that is not a webview).
 */
export function markMdBrowserTabs(
    tabs: TabSnapshot[],
    viewTypes: ReadonlyArray<string | undefined>,
    registry: MdBrowserRegistry,
    workspaceRoot: string | undefined,
): TabSnapshot[] {
    const isMdBrowser = tabs.map((_, i) => !!viewTypes[i] && viewTypes[i]!.endsWith(MD_BROWSER_VIEW_TYPE));
    const matched = registry.matchTabs(tabs.map((t, i) => (isMdBrowser[i] ? { group: t.group, label: t.label } : { group: undefined, label: '\u0000' })));
    const listed = new Map(registry.list(workspaceRoot).map((p) => [p.panelId, p]));
    return tabs.map((t, i) => {
        if (!isMdBrowser[i]) { return t; }
        const panel = matched[i] ? listed.get(matched[i]!.panelId) : undefined;
        return panel
            ? { ...t, kind: 'mdBrowser', file: panel.file, absolutePath: panel.absolutePath, panelId: panel.panelId }
            : { ...t, kind: 'mdBrowser' };
    });
}

export const LIST_MD_BROWSER_PANELS_DESCRIPTION =
    'List the open MD Browser panels of this window (static and live, including the tabs restored after a ' +
    'window reload): `{count, panels[]}`, each `{panelId, file, absolutePath, liveMode, title, viewColumn, ' +
    'active, visible, unsavedEdits, dormant, heading, lastChange}`. `file` is workspace-relative (absolute for a file outside the ' +
    'workspace). `dormant: true` marks a tab VS Code restored after a reload and has not shown since: it is ' +
    'revived (as a new panel id) when it is shown; its file is the one remembered for it, null when none ' +
    'was. `tomAi_closeMdBrowser` closes dormant tabs like any other; `tomAi_openInMdBrowser` on such a file ' +
    'replaces the dormant tab with a running panel. `unsavedEdits` is true while the panel has in-place editors open (answer fields or edit-mode ' +
    'text not yet saved), false when none, null before the panel reported. `heading` (the heading in view, ' +
    '`{line, id, fullId, text, level}`) and `lastChange` (`{at, cause}`) are null when none. A panel\'s title names its file ' +
    '(`MD: <name>`, `MD (live): <name>`; the parent folder is added while another panel shows a different ' +
    'file of the same name). `tomAi_getOpenEditors` reports the same panels as tabs of `kind: "mdBrowser"`.';

export const LIST_MD_BROWSER_PANELS_TOOL: SharedToolDefinition<Record<string, unknown>> = {
    name: 'tomAi_listMdBrowserPanels',
    displayName: 'List MD Browser Panels',
    description: LIST_MD_BROWSER_PANELS_DESCRIPTION,
    tags: ['editor', 'context', 'md-browser', 'tom-ai-chat'],
    readOnly: true,
    inputSchema: { type: 'object', properties: {} },
    execute: async () => '{"error":"execute() must be installed by tool-executors.ts"}',
};

// ===========================================================================
// openInMdBrowser / closeMdBrowser
// ===========================================================================

/** What the tools need of the MD Browser: its registry, and opening, revealing and closing panels. */
export interface MdBrowserController extends MdBrowserToolDeps {
    exists(absPath: string): boolean;
    /** Open a new panel on `absPath` (a live request may land on the file's live panel); answers its id. */
    open(absPath: string, opts: { live: boolean; viewColumn?: number; preserveFocus?: boolean; reveal?: MdBrowserRevealItem }): string | undefined;
    /** Bring a panel to the front (or into `viewColumn`) and render its file again; `reveal`: then scroll to that item. */
    reveal(panelId: string, opts: { viewColumn?: number; preserveFocus?: boolean; reveal?: MdBrowserRevealItem }): boolean;
    /** Close these panels. */
    close(panelIds: string[]): void;
}

/** `filePath` resolved inside the workspace, or the error to answer. */
function resolveInWorkspace(filePath: string, workspaceRoot: string | undefined): { abs: string } | { error: string } {
    const root = workspaceRoot ?? '';
    const abs = path.isAbsolute(filePath) ? path.resolve(filePath) : resolveAgainstWsRoot(filePath, root);
    if (!root || !isInsideWorkspace(abs, root)) { return { error: `Path is outside the workspace: ${filePath}` }; }
    return { abs };
}

function relativeFile(abs: string, workspaceRoot: string | undefined): string {
    if (!workspaceRoot) { return abs; }
    const rel = path.relative(workspaceRoot, abs);
    return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel.split(path.sep).join('/') : abs;
}

export interface OpenInMdBrowserInput {
    filePath: string;
    live?: boolean;
    reuse?: boolean;
    viewColumn?: number;
    preserveFocus?: boolean;
    /** The item to scroll to and highlight: `line` 1-based (as tomAi_mdQuestions and tomAi_specAnnotations answer it), or `id`. */
    reveal?: { line?: number; id?: string; kind?: string; markup?: string; occurrence?: number };
}

/** The tool's `reveal` as the page takes it (`revealItem`: 0-based line), or the error to answer. */
export function toRevealItem(reveal: OpenInMdBrowserInput['reveal']): { item?: MdBrowserRevealItem } | { error: string } {
    if (reveal === undefined || reveal === null) { return {}; }
    if (typeof reveal !== 'object') { return { error: '`reveal` is an object: {line} or {id}, with `kind`, `markup`, `occurrence`.' }; }
    const item: MdBrowserRevealItem = {};
    if (reveal.line !== undefined) {
        if (!Number.isInteger(reveal.line) || reveal.line < 1) { return { error: '`reveal.line` is a 1-based line number.' }; }
        item.line = reveal.line - 1;
    }
    if (reveal.id !== undefined) {
        if (typeof reveal.id !== 'string' || !reveal.id.trim()) { return { error: '`reveal.id` is an item id (a section id, `BQ-81`, `C-12`, `X-1`).' }; }
        item.id = reveal.id.trim();
    }
    if (item.line === undefined && item.id === undefined) { return { error: '`reveal` names a `line` or an `id`.' }; }
    if (reveal.kind !== undefined) {
        if (!(MD_BROWSER_REVEAL_KINDS as readonly string[]).includes(reveal.kind)) { return { error: `\`reveal.kind\` is one of ${MD_BROWSER_REVEAL_KINDS.join(', ')}.` }; }
        item.kind = reveal.kind as MdBrowserRevealKind;
    }
    if (reveal.markup !== undefined) { item.markup = String(reveal.markup); }
    if (reveal.occurrence !== undefined) { item.occurrence = Math.max(0, Math.trunc(Number(reveal.occurrence)) || 0); }
    return { item };
}

export async function openInMdBrowserImpl(deps: MdBrowserController, input: OpenInMdBrowserInput): Promise<string> {
    if (!input.filePath) { return JSON.stringify({ error: '`filePath` is required.' }); }
    if (!input.filePath.toLowerCase().endsWith('.md')) {
        return JSON.stringify({ error: `The MD Browser shows .md files only: ${input.filePath}` });
    }
    const resolved = resolveInWorkspace(input.filePath, deps.workspaceRoot);
    if ('error' in resolved) { return JSON.stringify({ error: resolved.error }); }
    const abs = resolved.abs;
    if (!deps.exists(abs)) { return JSON.stringify({ error: `File not found: ${abs}` }); }
    const live = input.live === true;
    const file = relativeFile(abs, deps.workspaceRoot);
    const revealed = toRevealItem(input.reveal);
    if ('error' in revealed) { return JSON.stringify({ error: revealed.error }); }
    const show = { viewColumn: input.viewColumn, preserveFocus: input.preserveFocus, ...(revealed.item ? { reveal: revealed.item } : {}) };

    if (input.reuse !== false) {
        const onFile = deps.registry.entries().filter((e) => e.filePath !== '' && samePath(e.filePath, abs));
        const running = onFile.filter((e) => !e.dormant);
        const match = running.find((e) => e.liveMode === live) ?? (live ? undefined : running[0]);
        if (match && deps.reveal(match.panelId, show)) {
            return JSON.stringify({ ok: true, panelId: match.panelId, reused: true, file });
        }
        // A tab restored after a reload and not shown since has no webview to
        // reuse: it is closed, and the file opens in a live panel below.
        const dormant = onFile.filter((e) => e.dormant).map((e) => e.panelId);
        if (!match && dormant.length) { deps.close(dormant); }
    }
    const before = new Set(deps.registry.entries().map((e) => e.panelId));
    const panelId = deps.open(abs, { live, ...show });
    if (!panelId) { return JSON.stringify({ error: `Could not open the MD Browser on ${abs}.` }); }
    return JSON.stringify({ ok: true, panelId, reused: before.has(panelId), file });
}

export const OPEN_IN_MD_BROWSER_DESCRIPTION =
    'Open a Markdown file in the MD Browser. `filePath`: a `.md` file, workspace-relative or absolute (inside ' +
    'the workspace). `reuse` (default true): a panel already showing that file is brought to the front and ' +
    'rendered again instead of opening a second one (a `live` request reuses only a live panel); `reuse: false` ' +
    'opens a new panel. `live` (default false): follow-tail mode, one live panel per file. `viewColumn` and ' +
    '`preserveFocus` place it. `reveal` scrolls to an item and highlights it: `{line}` (1-based, as ' +
    'tomAi_mdQuestions and tomAi_specAnnotations answer it) or `{id}` (a heading\'s section id or anchor, a ' +
    'question `BQ-81`, a comment `C-12`, a conflict block `X-1`; `kind: "proposedAnswer"` with a question id: ' +
    'its proposed answer), `markup` and `occurrence` an inline mark at that line. Answer: `{ok, panelId, reused, file}`. Close panels with `tomAi_closeMdBrowser`; ' +
    'list them with `tomAi_listMdBrowserPanels`. Requires approval.';

export const OPEN_IN_MD_BROWSER_TOOL: SharedToolDefinition<OpenInMdBrowserInput> = {
    name: 'tomAi_openInMdBrowser',
    displayName: 'Open in MD Browser',
    description: OPEN_IN_MD_BROWSER_DESCRIPTION,
    tags: ['editor', 'navigation', 'md-browser', 'tom-ai-chat'],
    readOnly: false,
    requiresApproval: true,
    inputSchema: {
        type: 'object',
        required: ['filePath'],
        properties: {
            filePath: { type: 'string', description: 'A .md file, workspace-relative or absolute.' },
            live: { type: 'boolean', description: 'Follow-tail (live) mode. Default false.' },
            reuse: { type: 'boolean', description: 'Reveal a panel already showing the file instead of opening a second. Default true.' },
            viewColumn: { type: 'number', description: 'Editor column (1, 2, 3). Default: the active one.' },
            preserveFocus: { type: 'boolean', description: 'Keep the focus where it is. Default false.' },
            reveal: {
                type: 'object',
                description: 'An item to scroll to and highlight: `line` (1-based) or `id`.',
                properties: {
                    line: { type: 'number', description: '1-based line of the item (a heading, question, comment, inline mark, proposed answer, conflict block).' },
                    id: { type: 'string', description: 'A heading\'s section id or anchor, or a question / comment / conflict id (`BQ-81`, `C-12`, `X-1`).' },
                    kind: { type: 'string', enum: [...MD_BROWSER_REVEAL_KINDS], description: 'What the item is; `proposedAnswer` with a question id reveals its proposed answer.' },
                    markup: { type: 'string', description: 'With `line`: the inline mark\'s markup, e.g. `{++ fast ++}`.' },
                    occurrence: { type: 'number', description: 'With `markup`: which of identical marks in the block, from 0.' },
                },
            },
        },
    },
    execute: async () => '{"error":"execute() must be installed by tool-executors.ts"}',
};

export interface CloseMdBrowserInput {
    panelId?: string;
    filePath?: string;
    under?: string;
    exceptFilePath?: string;
    force?: boolean;
}

export async function closeMdBrowserImpl(deps: MdBrowserController, input: CloseMdBrowserInput): Promise<string> {
    const selectors = [input.panelId, input.filePath, input.under].filter((v) => typeof v === 'string' && v !== '');
    if (selectors.length !== 1) {
        return JSON.stringify({ error: 'Give exactly one of `panelId`, `filePath` or `under` (with `under`, `exceptFilePath` keeps one file open).' });
    }
    if (input.exceptFilePath && !input.under) {
        return JSON.stringify({ error: '`exceptFilePath` goes with `under`: "close the panels under this folder except this file".' });
    }
    const entries = deps.registry.entries();
    let chosen = entries;
    if (input.panelId) {
        chosen = entries.filter((e) => e.panelId === input.panelId);
        if (!chosen.length) { return JSON.stringify({ error: `No MD Browser panel ${input.panelId}; tomAi_listMdBrowserPanels lists them.` }); }
    } else if (input.filePath) {
        const r = resolveInWorkspace(input.filePath, deps.workspaceRoot);
        if ('error' in r) { return JSON.stringify({ error: r.error }); }
        chosen = entries.filter((e) => e.filePath !== '' && samePath(e.filePath, r.abs));
    } else {
        const r = resolveInWorkspace(input.under!, deps.workspaceRoot);
        if ('error' in r) { return JSON.stringify({ error: r.error }); }
        let except: string | undefined;
        if (input.exceptFilePath) {
            const x = resolveInWorkspace(input.exceptFilePath, deps.workspaceRoot);
            if ('error' in x) { return JSON.stringify({ error: x.error }); }
            except = x.abs;
        }
        chosen = entries.filter((e) => {
            if (e.filePath === '') { return false; }
            return isInside(e.filePath, r.abs) && !samePath(e.filePath, r.abs) && !(except && samePath(e.filePath, except));
        });
    }
    const closed: Array<{ panelId: string; file: string | null }> = [];
    const kept: Array<{ panelId: string; file: string | null; reason: string }> = [];
    for (const e of chosen) {
        const file = e.filePath === '' ? null : relativeFile(path.resolve(e.filePath), deps.workspaceRoot);
        if (e.unsavedEdits === true && input.force !== true) {
            kept.push({ panelId: e.panelId, file, reason: 'unsaved in-place edits' });
        } else {
            closed.push({ panelId: e.panelId, file });
        }
    }
    if (closed.length) { deps.close(closed.map((c) => c.panelId)); }
    return JSON.stringify({ ok: true, closed, kept });
}

export const CLOSE_MD_BROWSER_DESCRIPTION =
    'Close MD Browser panels, by exactly one selector: `panelId`; `filePath` (every panel on that file); or ' +
    '`under` (every panel whose file lies under that folder), optionally with `exceptFilePath` (that file stays ' +
    'open) — "close the old versions, keep the current one". A panel with unsaved in-place edits (an answer ' +
    'or edit-mode text not yet saved) is kept and reported unless `force: true`, so a closing call never ' +
    'discards text the user is typing. Answer: `{ok, closed: [{panelId, file}], kept: [{panelId, file, ' +
    'reason}]}`. Paths workspace-relative or absolute, inside the workspace. Requires approval.';

export const CLOSE_MD_BROWSER_TOOL: SharedToolDefinition<CloseMdBrowserInput> = {
    name: 'tomAi_closeMdBrowser',
    displayName: 'Close MD Browser',
    description: CLOSE_MD_BROWSER_DESCRIPTION,
    tags: ['editor', 'navigation', 'md-browser', 'tom-ai-chat'],
    readOnly: false,
    requiresApproval: true,
    inputSchema: {
        type: 'object',
        properties: {
            panelId: { type: 'string', description: 'A panel id from tomAi_listMdBrowserPanels.' },
            filePath: { type: 'string', description: 'Close every panel on this file.' },
            under: { type: 'string', description: 'Close every panel whose file lies under this folder.' },
            exceptFilePath: { type: 'string', description: 'With `under`: this file stays open.' },
            force: { type: 'boolean', description: 'Also close panels with unsaved in-place edits. Default false.' },
        },
    },
    execute: async () => '{"error":"execute() must be installed by tool-executors.ts"}',
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const MD_BROWSER_TOOLS: SharedToolDefinition<any>[] = [
    LIST_MD_BROWSER_PANELS_TOOL,
    OPEN_IN_MD_BROWSER_TOOL,
    CLOSE_MD_BROWSER_TOOL,
];

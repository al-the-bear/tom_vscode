/**
 * The MD Browser on the remote (the idea remote_control, part-mdbrowser): what its remote page may do, where it starts
 * and which files it may open. The handler (handlers/markdownBrowser-handler.ts) registers the page with these and runs
 * an `MdBrowserSession` on the remote page host.
 *
 * - **Capabilities** ({@link MD_BROWSER_REMOTE_CAPABILITIES}): what the remote page declares in its first-paint data —
 *   never `desk` (opening in VS Code, the file dialog) and never `readableExchange` (the readable PDF export and import
 *   write files and run Typst: at the desk only, Decisions DP-part-mdbrowser-1).
 * - **The allow-list** ({@link mdBrowserRemoteMessageClass}): each page → host message is `allowed` (handled by the
 *   master's session with the desk's code), `mapped` (opens the matching remote page: a todo link), `refused` ("only
 *   at the desk") or `inPage` (state the session keeps for its page, never acted on elsewhere: the open in-place
 *   editors, the ask bar's *Keep this file*). A message of a capability the page does not declare is refused.
 * - **The URL parameters** ({@link mdBrowserRemoteStart}): `?file=<workspace-relative path>&anchor=<id>`.
 * - **The file guard** ({@link mdBrowserFileGuard}): a remote session opens only `.md` files whose real path lies inside
 *   the workspace root or the `_ai` folder (symlinks resolved): a link or a parameter never reads another file of the
 *   machine.
 *
 * Pure: no `vscode`; the file system only through the injected `realpath`.
 */

import * as path from 'path';

import { MD_BROWSER_PAGE_MESSAGES, type MdBrowserCapability } from './mdBrowserProtocol';
import { machineUrl } from './remoteNav';

/**
 * What the remote page declares: every edit, the ask bar (an ask's buttons, the process decisions —
 * handlers/mdBrowserRemoteAsk.ts) and Grill me / Explain in detail (`assists`: their turns run in the master window).
 */
export const MD_BROWSER_REMOTE_CAPABILITIES: readonly MdBrowserCapability[] = ['editing', 'reviewMarks', 'teamReview', 'assists', 'askBar', 'navigation'];

/** The capabilities a remote page never declares: what works only at the desk. */
export const MD_BROWSER_DESK_CAPABILITIES: readonly MdBrowserCapability[] = ['desk', 'readableExchange'];

/** The messages that open something in VS Code and have a remote page that shows it. */
export const MD_BROWSER_REMOTE_MAPPED: readonly string[] = ['revealTodo'];

/** The messages whose state the session keeps for its page (nothing outside the session acts on them). */
export const MD_BROWSER_REMOTE_IN_PAGE: readonly string[] = ['editState', 'askKeepFile'];

/** How a page → host message is treated on the remote. */
export type MdBrowserRemoteMessageClass = 'allowed' | 'mapped' | 'refused' | 'inPage';

/**
 * How message `type` is treated on a remote page declaring `capabilities`: `refused` for a desk-only message, one of a
 * capability not declared and one the protocol does not know.
 */
export function mdBrowserRemoteMessageClass(type: string, capabilities: readonly string[] = MD_BROWSER_REMOTE_CAPABILITIES): MdBrowserRemoteMessageClass {
    if (!Object.prototype.hasOwnProperty.call(MD_BROWSER_PAGE_MESSAGES, type)) { return 'refused'; }
    const cap = MD_BROWSER_PAGE_MESSAGES[type];
    if (cap !== 'core' && (MD_BROWSER_DESK_CAPABILITIES.includes(cap) || !capabilities.includes(cap))) { return 'refused'; }
    if (MD_BROWSER_REMOTE_MAPPED.includes(type)) { return 'mapped'; }
    if (MD_BROWSER_REMOTE_IN_PAGE.includes(type)) { return 'inPage'; }
    return 'allowed';
}

/** Every protocol message of a class on a remote page declaring `capabilities`. */
export function mdBrowserRemoteMessagesOf(cls: MdBrowserRemoteMessageClass, capabilities: readonly string[] = MD_BROWSER_REMOTE_CAPABILITIES): string[] {
    return Object.keys(MD_BROWSER_PAGE_MESSAGES).filter((t) => mdBrowserRemoteMessageClass(t, capabilities) === cls);
}

/** The messages that reach the master's session: the allowed ones and the in-page state. */
export function mdBrowserRemoteSessionMessages(capabilities: readonly string[] = MD_BROWSER_REMOTE_CAPABILITIES): string[] {
    return [...mdBrowserRemoteMessagesOf('allowed', capabilities), ...mdBrowserRemoteMessagesOf('inPage', capabilities)];
}

/**
 * The remote page a mapped message opens (`revealTodo` → the todo in the remote Quest Todos View); undefined for any
 * other message or one without a todo id ("only at the desk").
 */
export function mdBrowserRemoteNavigateUrl(message: Record<string, unknown>): string | undefined {
    if (message.type !== 'revealTodo') { return undefined; }
    const id = typeof message.id === 'string' ? message.id.trim() : '';
    const quest = typeof message.quest === 'string' ? message.quest.trim() : '';
    return id ? machineUrl('questTodoPanel', { quest: quest || undefined, todo: id }) : undefined;
}

/** A remote page's URL for a Markdown file (workspace-relative) at an anchor. */
export function mdBrowserRemoteFileUrl(file: string, anchor?: string): string {
    return machineUrl('markdownBrowser', { file, anchor });
}

/**
 * Where a remote page starts: an MD Browser ask (`ask`, its request id), a run waiting at a review (`review`, its run),
 * a file at an anchor, or nothing (a window's page: its Asks tab; the machine's: the page says which file to open).
 */
export interface MdBrowserRemoteStart {
    ask?: string;
    review?: string;
    file?: string;
    anchor?: string;
}

/** The start of a remote page from its URL parameters (`?ask=<id>`, `?review=<run>`, `?file=<path>&anchor=<id>`). */
export function mdBrowserRemoteStart(params: Readonly<Record<string, string>>): MdBrowserRemoteStart {
    const v = (k: string): string => (params[k] ?? '').trim();
    return {
        ...(v('ask') ? { ask: v('ask') } : {}),
        ...(v('review') ? { review: v('review') } : {}),
        ...(v('file') ? { file: v('file') } : {}),
        ...(v('anchor') ? { anchor: v('anchor') } : {}),
    };
}

/**
 * A link of a document on a remote page that is itself a remote page (`/w/<window>/<panel>…`, as the Asks index
 * writes them): its URL, for the browser to open; null for every other link (the session follows it).
 */
export function mdBrowserRemoteLinkUrl(message: Record<string, unknown>): string | null {
    const href = typeof message.href === 'string' ? message.href.trim() : '';
    return /^\/w\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+(\?[^\s#]*)?$/.test(href) ? href : null;
}

// ---- Asks, reviews and decisions on the phone -------------------------------------------------------------------

/** An MD Browser ask as a window publishes it (`interactions/<windowId>.json`, kind `mdBrowser`). */
export interface MdAskView {
    id: string;
    kind: string;
    run: string;
    title: string;
    createdAt: number;
    data: Record<string, unknown>;
    quest?: string;
}

/** A button of a bar. */
export interface MdBarButton {
    id: string;
    label: string;
}

/** The bar a remote page shows (the `askBar` message the page reads). */
export interface MdRemoteBar {
    requestId: string;
    title?: string;
    buttons: MdBarButton[];
    keepFile: boolean;
    timeoutAt?: number;
}

/** The request-id prefix of a review's bar (Finish review round on a run waiting without an ask). */
export const MD_REVIEW_BAR_PREFIX = 'review:';
/** The request-id prefix of a decision's bar (the decision after a phone's click, its choices). */
export const MD_DECISION_BAR_PREFIX = 'decision:';
/** The button of a review's bar. */
export const MD_FINISH_REVIEW_BUTTON: MdBarButton = { id: 'finish', label: 'Finish review round' };

/** The ask's file (workspace-relative) and its bar, from its published view; undefined for no MD Browser ask. */
export function mdAskOfView(view: MdAskView): { file: string; bar: MdRemoteBar } | undefined {
    if (view.kind !== 'mdBrowser') { return undefined; }
    const d = view.data;
    const file = typeof d.file === 'string' ? d.file : '';
    const requestId = typeof d.requestId === 'string' && d.requestId ? d.requestId : view.id;
    const buttons = Array.isArray(d.buttons)
        ? (d.buttons as unknown[]).map((b) => ({ id: String((b as MdBarButton)?.id ?? ''), label: String((b as MdBarButton)?.label ?? '') })).filter((b) => b.id && b.label)
        : [];
    const title = typeof d.title === 'string' && d.title ? d.title : undefined;
    const timeoutAt = typeof d.timeoutAt === 'number' && d.timeoutAt > 0 ? d.timeoutAt : undefined;
    return { file, bar: { requestId, ...(title ? { title } : {}), buttons, keepFile: d.keepFile !== false, ...(timeoutAt ? { timeoutAt } : {}) } };
}

/** The bar of a run waiting at a review without an ask: Finish review round. */
export function mdReviewBar(run: string, position: string): MdRemoteBar {
    return { requestId: `${MD_REVIEW_BAR_PREFIX}${run}`, title: `Review: ${position || run}`, buttons: [{ ...MD_FINISH_REVIEW_BUTTON }], keepFile: true };
}

/** The bar of a decision left open for the phone: one button per choice (`decide-<n>`). */
export function mdDecisionBar(run: string, where: string, options: readonly string[]): MdRemoteBar {
    return {
        requestId: `${MD_DECISION_BAR_PREFIX}${run}`,
        title: `Decision${where ? `: ${where}` : ''}`,
        buttons: options.map((label, i) => ({ id: `decide-${i + 1}`, label })),
        keepFile: true,
    };
}

/** The run a review or decision bar stands for, by its request id; undefined for an ask's. */
export function mdBarRun(requestId: string): { kind: 'review' | 'decision'; run: string } | undefined {
    if (requestId.startsWith(MD_REVIEW_BAR_PREFIX)) { return { kind: 'review', run: requestId.slice(MD_REVIEW_BAR_PREFIX.length) }; }
    if (requestId.startsWith(MD_DECISION_BAR_PREFIX)) { return { kind: 'decision', run: requestId.slice(MD_DECISION_BAR_PREFIX.length) }; }
    return undefined;
}

/** A decision left open, as a window's reply or a click's outcome carries it. */
export interface MdOpenDecision {
    run: string;
    where: string;
    options: string[];
}

/** The decision a reply's `data` carries (`{decision: {run, where, options}}`); undefined when none. */
export function mdOpenDecisionOf(data: unknown): MdOpenDecision | undefined {
    const d = (data as { decision?: unknown } | undefined)?.decision as Partial<MdOpenDecision> | undefined;
    if (!d || typeof d.run !== 'string' || !Array.isArray(d.options)) { return undefined; }
    return { run: d.run, where: typeof d.where === 'string' ? d.where : '', options: d.options.map(String) };
}

/** "answer within 1 h 20 min" for a deadline, '' without one; "the deadline has passed" once it has. */
export function mdDeadlineText(timeoutAt: number | undefined, now: number): string {
    if (!timeoutAt) { return ''; }
    const left = Math.round((timeoutAt - now) / 60_000);
    if (left <= 0) { return 'the deadline has passed'; }
    const h = Math.floor(left / 60);
    const m = left % 60;
    return `answer within ${h ? `${h} h${m ? ' ' : ''}` : ''}${m || !h ? `${m} min` : ''}`;
}

/** A run waiting at a review, for the Asks index. */
export interface MdReviewEntry {
    run: string;
    process: string;
    position: string;
    todoId: string;
}

/** Markdown-safe text for a table cell or a link's words. */
function cell(text: string): string {
    return text.replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ').replace(/([[\]])/g, '\\$1');
}

/** A time for people (`2026-12-26 14:05`). */
function when(ms: number): string {
    const d = new Date(ms);
    const p = (n: number): string => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/**
 * The window's Asks tab as a read-only document (generated, no file): its open MD Browser asks (title, quest, run,
 * the file, when asked, the deadline) and its runs waiting at a review without an open ask, each a link to its
 * page; "No open asks in this window" when it has neither.
 */
export function mdBrowserAsksIndex(windowId: string, windowName: string, asks: readonly MdAskView[], reviews: readonly MdReviewEntry[], now: number): string {
    const lines = [`# Asks — ${windowName || windowId}`, ''];
    const open = asks.filter((a) => a.kind === 'mdBrowser');
    const askRuns = new Set(open.map((a) => a.run));
    const waiting = reviews.filter((r) => !askRuns.has(r.run));
    if (!open.length && !waiting.length) {
        lines.push('No open asks in this window.', '');
        return lines.join('\n');
    }
    if (open.length) {
        lines.push('## Open asks', '', '| Ask | Quest | Run | File | Asked | Deadline |', '| --- | --- | --- | --- | --- | --- |');
        for (const a of [...open].sort((x, y) => x.createdAt - y.createdAt)) {
            const ask = mdAskOfView(a)!;
            const url = `/w/${encodeURIComponent(windowId)}/markdownBrowser?ask=${encodeURIComponent(ask.bar.requestId)}`;
            const quest = typeof a.data.quest === 'string' ? a.data.quest : (a.quest ?? '');
            lines.push(`| [${cell(a.title || ask.file)}](${url}) | ${cell(quest)} | ${cell(a.run)} | ${cell(ask.file)} | ${when(a.createdAt)} | ${cell(mdDeadlineText(ask.bar.timeoutAt, now) || '—')} |`);
        }
        lines.push('');
    }
    if (waiting.length) {
        lines.push('## Waiting at a review', '', '| Run | Position | Todo |', '| --- | --- | --- |');
        for (const r of waiting) {
            const url = `/w/${encodeURIComponent(windowId)}/markdownBrowser?review=${encodeURIComponent(r.run)}`;
            lines.push(`| [${cell(r.run)}](${url}) | ${cell(r.position)} | ${cell(r.todoId)} |`);
        }
        lines.push('');
    }
    return lines.join('\n');
}

/** A document of a review position, for its page. */
export interface MdReviewDocument {
    label: string;
    /** Workspace-relative, '' when it does not resolve here. */
    path: string;
    exists: boolean;
}

/** The page of a run waiting at a review: where it is, its documents (links to their remote pages), the bar's use. */
export function mdReviewPage(run: string, position: string, documents: readonly MdReviewDocument[]): string {
    const lines = [`# Review — ${run}`, '', `The run **${cell(run)}** waits at the review **${cell(position)}**.`, ''];
    if (documents.length) {
        lines.push('## Documents', '');
        for (const d of documents) {
            if (d.path && d.exists && /\.md$/i.test(d.path)) { lines.push(`- [${cell(d.label)}](${mdBrowserRemoteFileUrl(d.path)})`); }
            else { lines.push(`- ${cell(d.label)}${d.path ? ` (${cell(d.path)})` : ''} — ${d.path && d.exists ? 'opens at the desk' : 'not found here'}`); }
        }
        lines.push('');
    }
    lines.push('Finish review round confirms the review in the run\'s window and moves the process on; a decision after it comes to this page.', '');
    return lines.join('\n');
}

/** The folders a remote page may read from. */
export interface MdBrowserFileGuardRoots {
    /** The workspace root; a relative path is resolved against it. */
    workspaceRoot?: string;
    /** The `_ai` folder (a symlink onto the root's clone). */
    aiRoot?: string;
}

/** What the guard answers: the real path to open, or why not. */
export type MdBrowserFileGuardResult = { ok: true; path: string } | { ok: false; error: string };

/** Whether `child` is `root` or lies below it. */
function within(child: string, root: string): boolean {
    const rel = path.relative(root, child);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * The file guard: `file` (absolute, or relative to the workspace root) may be opened on a remote page when it is a
 * `.md` file whose real path lies inside the workspace root or the `_ai` folder. `realpath` throws for a missing file.
 */
export function mdBrowserFileGuard(file: string, roots: MdBrowserFileGuardRoots, realpath: (p: string) => string): MdBrowserFileGuardResult {
    const base = roots.workspaceRoot;
    const abs = path.isAbsolute(file) ? path.resolve(file) : base ? path.resolve(base, file) : '';
    if (!abs) { return { ok: false, error: `${file} is not in the workspace (only at the desk).` }; }
    let real: string;
    try { real = realpath(abs); } catch { return { ok: false, error: `File not found: ${file}` }; }
    if (!/\.md$/i.test(real)) { return { ok: false, error: `${path.basename(abs)} is no Markdown file: it opens only at the desk.` }; }
    const realRoots: string[] = [];
    for (const r of [roots.workspaceRoot, roots.aiRoot]) {
        if (!r) { continue; }
        try { realRoots.push(realpath(r)); } catch { /* not there */ }
    }
    if (!realRoots.some((r) => within(real, r))) { return { ok: false, error: `${file} is not in the workspace (only at the desk).` }; }
    return { ok: true, path: real };
}

/** The largest image a remote page gets inline (a data URL); a larger one is shown as a placeholder naming its path. */
export const MD_BROWSER_REMOTE_IMAGE_MAX_BYTES = 2 * 1024 * 1024;

/** The image types a remote page shows inline, by file extension. */
const IMAGE_MIME: ReadonlyMap<string, string> = new Map([
    ['.png', 'image/png'], ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'], ['.gif', 'image/gif'],
    ['.webp', 'image/webp'], ['.svg', 'image/svg+xml'], ['.bmp', 'image/bmp'], ['.ico', 'image/x-icon'],
]);

/** The MIME type of an image file by its extension; undefined for one a page does not show inline. */
export function mdBrowserImageMime(file: string): string | undefined {
    const ext = path.extname(file).toLowerCase();
    return IMAGE_MIME.get(ext);
}

/** An image's bytes as the data URL a remote page shows; undefined when it is too large or of no image type. */
export function mdBrowserImageDataUrl(file: string, bytes: Uint8Array): string | undefined {
    const mime = mdBrowserImageMime(file);
    if (!mime || bytes.length > MD_BROWSER_REMOTE_IMAGE_MAX_BYTES) { return undefined; }
    return `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`;
}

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
 * What the remote page declares. The ask bar and Grill me / Explain in detail (`askBar`, `assists`) join them with
 * the remote ask (handlers/mdBrowserRemoteAsk.ts).
 */
export const MD_BROWSER_REMOTE_CAPABILITIES: readonly MdBrowserCapability[] = ['editing', 'reviewMarks', 'teamReview', 'navigation'];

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

/** Where a remote page starts: a file at an anchor, or nothing (the page says which file to open). */
export interface MdBrowserRemoteStart {
    file?: string;
    anchor?: string;
}

/** The start of a remote page from its URL parameters (`?file=<path>&anchor=<id>`). */
export function mdBrowserRemoteStart(params: Readonly<Record<string, string>>): MdBrowserRemoteStart {
    const file = (params.file ?? '').trim();
    const anchor = (params.anchor ?? '').trim();
    return { ...(file ? { file } : {}), ...(anchor ? { anchor } : {}) };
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

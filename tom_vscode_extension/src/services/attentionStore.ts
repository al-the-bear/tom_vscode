/**
 * The Needs-attention store (needattn1; the format: doc/needs_attention_store.md): what needs the user — a CI run
 * waiting on a stale lock, a command only the user can run, a todo to queue — kept in one machine-wide folder, so a
 * script finds it with no VS Code running and every window of this machine lists it in the Q&A editor's Needs
 * attention tab.
 *
 * `~/.tom/attention/` (Windows `%USERPROFILE%\.tom\attention\`):
 * - `items/<id>.json` — an open item, written atomically (a temporary file renamed over it);
 * - `answers/<id>.json` — the user's click: `{id, action, at, by: {window, host}}`; a waiting script polls for it;
 * - `closed/<id>.json` — a closed item (by its script, or the user's Dismiss); an item in `items/` with `closed: true`
 *   counts as closed too;
 * - `notified/<id>` — the window that told USER NOTIFICATIONS about the item (one per item, created exclusively);
 * - `seen.json` — the windows' read marker (`{seen: <ISO time>}`): the items created after it are new.
 *
 * Items, answers and markers older than 30 days are deleted by whichever reader comes next. A file that does not read
 * as an item is skipped, never deleted while it is young. vscode-free.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { writeFileAtomic } from '../utils/atomicWrite';

/** The format version of an item file. */
export const ATTENTION_VERSION = 1;
/** Items, answers and markers older than this are deleted by the next reader. */
export const ATTENTION_MAX_AGE_DAYS = 30;

export type AttentionMode = 'notify' | 'wait';
export type AttentionActionKind = 'answer' | 'run' | 'copy' | 'queueTodo' | 'sendPrompt';
export const ATTENTION_ACTION_KINDS: readonly AttentionActionKind[] = ['answer', 'run', 'copy', 'queueTodo', 'sendPrompt'];
export const ATTENTION_MODES: readonly AttentionMode[] = ['notify', 'wait'];

/** A button of an item. */
export interface AttentionAction {
    id: string;
    label: string;
    kind: AttentionActionKind;
    /** `run` / `copy`: the command line. */
    command?: string;
    /** `run`: the folder it runs in. */
    cwd?: string;
    /** `run`: the shell the terminal starts (default the user's). */
    shell?: string;
    /** `queueTodo`: `<quest>/<todo id>`. */
    todo?: string;
    /** `sendPrompt`: the prompt. */
    prompt?: string;
    /** `sendPrompt`: the quest and run it is queued in (default the item's source, else the window's quest and `default`). */
    quest?: string;
    run?: string;
}

/** Where an item comes from. */
export interface AttentionSource {
    host: string;
    quest?: string;
    run?: string;
    script?: string;
    cwd?: string;
    pid?: number;
}

export interface AttentionItem {
    version: number;
    id: string;
    created: string;
    updated?: string;
    source: AttentionSource;
    title: string;
    /** Markdown. */
    text: string;
    mode: AttentionMode;
    actions: AttentionAction[];
    closed?: boolean;
}

/** The user's click on an item. */
export interface AttentionAnswer {
    id: string;
    /** The action's id; `dismiss` for Dismiss. */
    action: string;
    at: string;
    by: { window: string; host: string };
}

/** An item as a reader lists it: where it lies, and its answer. */
export interface AttentionEntry {
    item: AttentionItem;
    closed: boolean;
    answer?: AttentionAnswer;
}

let rootOverride: string | undefined;

/** The store's folder: `~/.tom/attention`. */
export function attentionRoot(): string {
    return rootOverride ?? path.join(os.homedir(), '.tom', 'attention');
}

/** Use `dir` as the store (tests); undefined restores `~/.tom/attention`. */
export function setAttentionRoot(dir: string | undefined): void {
    rootOverride = dir;
}

export const attentionItemsDir = (): string => path.join(attentionRoot(), 'items');
export const attentionAnswersDir = (): string => path.join(attentionRoot(), 'answers');
export const attentionClosedDir = (): string => path.join(attentionRoot(), 'closed');
const notifiedDir = (): string => path.join(attentionRoot(), 'notified');
const seenFile = (): string => path.join(attentionRoot(), 'seen.json');

/** An id is a file name: letters, digits, `.`, `_`, `-`, not starting with a dot. */
const ID = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,127}$/;

/** A new item id: `att-<yymmdd>-<hhmmss>-<4 random>`, unique enough for one machine. */
export function newAttentionId(now = new Date()): string {
    const p = (n: number): string => String(n).padStart(2, '0');
    const stamp = `${p(now.getFullYear() % 100)}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
    return `att-${stamp}-${Math.random().toString(36).slice(2, 6).padEnd(4, '0')}`;
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v : undefined);

/** Why `raw` is not a valid action, or the action. */
export function parseAttentionAction(raw: unknown): { action: AttentionAction } | { error: string } {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { return { error: 'an action is an object {id, label, kind, ...}' }; }
    const r = raw as Record<string, unknown>;
    const id = str(r.id);
    const label = str(r.label);
    const kind = r.kind as AttentionActionKind;
    if (!id || !ID.test(id) || id === 'dismiss') { return { error: `action id ${JSON.stringify(r.id)}: letters, digits, '.', '_', '-' (not 'dismiss')` }; }
    if (!label) { return { error: `action ${id}: \`label\` is required` }; }
    if (!ATTENTION_ACTION_KINDS.includes(kind)) { return { error: `action ${id}: \`kind\` is one of ${ATTENTION_ACTION_KINDS.join(', ')}` }; }
    if ((kind === 'run' || kind === 'copy') && !str(r.command)) { return { error: `action ${id}: a ${kind} action needs \`command\`` }; }
    if (kind === 'queueTodo' && !/^[^/\s]+\/[^/\s]+$/.test(String(r.todo ?? ''))) { return { error: `action ${id}: a queueTodo action needs \`todo\` as <quest>/<todo id>` }; }
    if (kind === 'sendPrompt' && !str(r.prompt)) { return { error: `action ${id}: a sendPrompt action needs \`prompt\`` }; }
    const action: AttentionAction = { id, label, kind };
    for (const key of ['command', 'cwd', 'shell', 'todo', 'prompt', 'quest', 'run'] as const) {
        const v = str(r[key]);
        if (v !== undefined) { action[key] = v; }
    }
    return { action };
}

/** Why `raw` is not a valid item, or the item. Unknown keys are kept out (a newer writer's are ignored). */
export function parseAttentionItem(raw: unknown): { item: AttentionItem } | { error: string } {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { return { error: 'an item is a JSON object' }; }
    const r = raw as Record<string, unknown>;
    if (typeof r.version !== 'number' || r.version < 1) { return { error: '`version` is required (1)' }; }
    const id = str(r.id);
    if (!id || !ID.test(id)) { return { error: '`id`: letters, digits, \'.\', \'_\', \'-\'' }; }
    const created = str(r.created);
    if (!created || Number.isNaN(Date.parse(created))) { return { error: '`created` is an ISO time' }; }
    const title = str(r.title);
    if (!title) { return { error: '`title` is required' }; }
    const mode = (r.mode ?? 'notify') as AttentionMode;
    if (!ATTENTION_MODES.includes(mode)) { return { error: '`mode` is notify or wait' }; }
    const s = (r.source && typeof r.source === 'object' ? r.source : {}) as Record<string, unknown>;
    const source: AttentionSource = { host: str(s.host) ?? 'unknown' };
    for (const key of ['quest', 'run', 'script', 'cwd'] as const) { const v = str(s[key]); if (v !== undefined) { source[key] = v; } }
    if (typeof s.pid === 'number') { source.pid = s.pid; }
    const actions: AttentionAction[] = [];
    for (const a of Array.isArray(r.actions) ? r.actions : []) {
        const parsed = parseAttentionAction(a);
        if ('error' in parsed) { return { error: parsed.error }; }
        if (actions.some((x) => x.id === parsed.action.id)) { return { error: `action id ${parsed.action.id} is there twice` }; }
        actions.push(parsed.action);
    }
    const item: AttentionItem = {
        version: r.version, id, created, source, title, text: typeof r.text === 'string' ? r.text : '', mode, actions,
        ...(str(r.updated) ? { updated: r.updated as string } : {}),
        ...(r.closed === true ? { closed: true } : {}),
    };
    return { item };
}

function readJson(file: string): unknown {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return undefined; }
}

function writeJson(file: string, value: unknown): void {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    writeFileAtomic(file, `${JSON.stringify(value, null, 2)}\n`);
}

/** What a poster gives: the item without its version, id and times (made here). */
export interface AttentionPost {
    title: string;
    text?: string;
    mode?: AttentionMode;
    actions?: unknown[];
    source: AttentionSource;
    id?: string;
}

/** Write a new item; answers it, or why it was refused (nothing written). */
export function postAttentionItem(post: AttentionPost, now = new Date()): { ok: true; item: AttentionItem } | { ok: false; error: string } {
    const id = post.id ?? newAttentionId(now);
    const parsed = parseAttentionItem({
        version: ATTENTION_VERSION, id, created: now.toISOString(), source: post.source, title: post.title, text: post.text ?? '',
        mode: post.mode ?? 'notify', actions: post.actions ?? [],
    });
    if ('error' in parsed) { return { ok: false, error: parsed.error }; }
    if (fs.existsSync(path.join(attentionItemsDir(), `${id}.json`)) || fs.existsSync(path.join(attentionClosedDir(), `${id}.json`))) {
        return { ok: false, error: `there is an item ${id} already` };
    }
    writeJson(path.join(attentionItemsDir(), `${id}.json`), parsed.item);
    return { ok: true, item: parsed.item };
}

/** The answer of item `id`, when the user clicked. */
export function readAttentionAnswer(id: string): AttentionAnswer | undefined {
    if (!ID.test(id)) { return undefined; }
    const r = readJson(path.join(attentionAnswersDir(), `${id}.json`)) as Record<string, unknown> | undefined;
    if (!r || typeof r.action !== 'string' || typeof r.at !== 'string') { return undefined; }
    const by = (r.by && typeof r.by === 'object' ? r.by : {}) as Record<string, unknown>;
    return { id, action: r.action, at: r.at, by: { window: String(by.window ?? ''), host: String(by.host ?? '') } };
}

/** Record the user's click on item `id` (the action's id, or `dismiss`). */
export function writeAttentionAnswer(id: string, action: string, by: { window: string; host: string }, now = new Date()): AttentionAnswer {
    if (!ID.test(id)) { throw new Error(`not an attention item id: ${id}`); }
    const answer: AttentionAnswer = { id, action, at: now.toISOString(), by };
    writeJson(path.join(attentionAnswersDir(), `${id}.json`), answer);
    return answer;
}

/** Close item `id`: written `closed: true` and moved to `closed/`. False when it is not open. */
export function closeAttentionItem(id: string, now = new Date()): boolean {
    if (!ID.test(id)) { return false; }
    const file = path.join(attentionItemsDir(), `${id}.json`);
    const parsed = parseAttentionItem(readJson(file));
    if ('error' in parsed) { return false; }
    writeJson(path.join(attentionClosedDir(), `${id}.json`), { ...parsed.item, closed: true, updated: now.toISOString() });
    try { fs.unlinkSync(file); } catch { /* another reader moved it */ }
    return true;
}

/** Item `id`, open or closed, with its answer. */
export function readAttentionEntry(id: string): AttentionEntry | undefined {
    if (!ID.test(id)) { return undefined; }
    for (const [dir, inClosed] of [[attentionItemsDir(), false], [attentionClosedDir(), true]] as const) {
        const parsed = parseAttentionItem(readJson(path.join(dir, `${id}.json`)));
        if ('item' in parsed) {
            const answer = readAttentionAnswer(id);
            return { item: parsed.item, closed: inClosed || parsed.item.closed === true, ...(answer ? { answer } : {}) };
        }
    }
    return undefined;
}

function filesOf(dir: string): string[] {
    try { return fs.readdirSync(dir).filter((n) => !n.startsWith('.')); } catch { return []; }
}

/** Delete what is older than {@link ATTENTION_MAX_AGE_DAYS} in every folder of the store (by the file's time). */
export function pruneAttentionStore(now = Date.now()): number {
    const limit = now - ATTENTION_MAX_AGE_DAYS * 86_400_000;
    let removed = 0;
    for (const dir of [attentionItemsDir(), attentionClosedDir(), attentionAnswersDir(), notifiedDir()]) {
        for (const name of filesOf(dir)) {
            const file = path.join(dir, name);
            try {
                const created = name.endsWith('.json') ? (readJson(file) as { created?: string; at?: string } | undefined) : undefined;
                const t = Date.parse(created?.created ?? created?.at ?? '') || fs.statSync(file).mtimeMs;
                if (t < limit) { fs.unlinkSync(file); removed++; }
            } catch { /* gone meanwhile */ }
        }
    }
    return removed;
}

/**
 * The items of the store, newest first: the open ones, and with `includeClosed` the closed ones too, each with its
 * answer. Prunes what is older than 30 days first.
 */
export function listAttentionItems(opts: { includeClosed?: boolean; now?: number } = {}): AttentionEntry[] {
    pruneAttentionStore(opts.now);
    const entries: AttentionEntry[] = [];
    const seen = new Set<string>();
    const add = (dir: string, inClosed: boolean): void => {
        for (const name of filesOf(dir)) {
            if (!name.endsWith('.json')) { continue; }
            const parsed = parseAttentionItem(readJson(path.join(dir, name)));
            if ('error' in parsed || seen.has(parsed.item.id)) { continue; }
            const closed = inClosed || parsed.item.closed === true;
            if (closed && !opts.includeClosed) { continue; }
            seen.add(parsed.item.id);
            const answer = readAttentionAnswer(parsed.item.id);
            entries.push({ item: parsed.item, closed, ...(answer ? { answer } : {}) });
        }
    };
    add(attentionItemsDir(), false);
    if (opts.includeClosed) { add(attentionClosedDir(), true); }
    return entries.sort((a, b) => b.item.created.localeCompare(a.item.created));
}

/**
 * The items someone waits on (needattn4): open, `mode: wait`, not answered yet — the Q&A editor's Questions tab lists
 * them, and the run they name waits for the user. Newest first.
 */
export function listWaitingAttentionItems(opts: { now?: number } = {}): AttentionItem[] {
    return listAttentionItems(opts).filter((e) => e.item.mode === 'wait' && !e.answer).map((e) => e.item);
}

/** The read marker: the items created after it are new. */
export function readAttentionSeen(): string | undefined {
    const r = readJson(seenFile()) as { seen?: string } | undefined;
    return typeof r?.seen === 'string' ? r.seen : undefined;
}

/** Move the read marker up to `created` (the newest item shown); never back. */
export function markAttentionSeen(created: string): void {
    const before = readAttentionSeen();
    if (before && before >= created) { return; }
    try { writeJson(seenFile(), { seen: created }); } catch { /* the marker is a convenience */ }
}

/** Whether an open item is new: created after the read marker. */
export function isNewAttention(item: AttentionItem, seen = readAttentionSeen()): boolean {
    return !seen || item.created > seen;
}

/**
 * Claim telling the user about item `id` (USER NOTIFICATIONS): true for exactly one caller on this machine (the
 * marker is created exclusively); false for every other window, and when the store cannot be written.
 */
export function claimAttentionNotice(id: string): boolean {
    if (!ID.test(id)) { return false; }
    try {
        fs.mkdirSync(notifiedDir(), { recursive: true });
        fs.closeSync(fs.openSync(path.join(notifiedDir(), id), 'wx'));
        return true;
    } catch {
        return false;
    }
}

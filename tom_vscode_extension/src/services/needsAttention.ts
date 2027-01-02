/**
 * The Needs-attention store (needattn1; the format: doc/needs_attention_store.md), read and written through
 * `tom_aiom_ts_api`'s attention module: what needs the user — a CI run waiting on a stale lock, a command only the user
 * can run, a todo to queue — kept in one machine-wide folder, so a script finds it with no VS Code running and every
 * window of this machine lists it in the Q&A editor's Needs attention tab.
 *
 * The folder is the context's attention folder (utils/pomContext.ts `attentionFolder`): `TOM_ATTENTION_DIR` as read at
 * activation, else `~/.tom/attention/`. This module binds that context and answers the items in their file form (the
 * JSON the store holds), which the Q&A editor, the tools and the notices work with; the store's rules — atomic
 * writes, closing, the 30-day pruning, the read marker, the one notice per item, the NA Archive (relevt2: an open
 * `notify` item with `archived: {at, remindAt?}` is off the tab and never pruned; at `remindAt` it comes back with
 * `reminded: <time>`, new again) — are the API's. vscode-free.
 */

import * as api from 'tom_aiom_ts_api';
import { AttentionItem as ApiAttentionItem } from 'tom_aiom_ts';

import { attentionContext, attentionFolder, setAttentionFolder } from '../utils/pomContext';
import { ENTRY_ACTION_KINDS, parseEntryAction, type EntryAction, type EntryActionKind } from '../utils/entryActions';
import type { ArchiveMark } from '../utils/qaArchive';

/** The format version of an item file. */
export const ATTENTION_VERSION = api.ATTENTION_VERSION;
/** Items, answers and markers older than this are deleted by the next reader. */
export const ATTENTION_MAX_AGE_DAYS = api.ATTENTION_MAX_AGE_DAYS;

export type AttentionMode = 'notify' | 'wait';
/** The actions an item's buttons run: the Q&A editor's one action set (utils/entryActions.ts, qaactions1). */
export type AttentionActionKind = EntryActionKind;
export const ATTENTION_ACTION_KINDS: readonly AttentionActionKind[] = ENTRY_ACTION_KINDS;
export const ATTENTION_MODES: readonly AttentionMode[] = ['notify', 'wait'];

/** A button of an item. */
export type AttentionAction = EntryAction;

/** Where an item comes from. */
export interface AttentionSource {
    host: string;
    quest?: string;
    run?: string;
    script?: string;
    cwd?: string;
    pid?: number;
}

/** An item in its file form. */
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
    /** The todos the user created from the item (the Q&A editor's Create todo): the item was taken up. */
    todos?: string[];
    /** In the Q&A editor's NA Archive (relevt2): since when, and when it comes back. */
    archived?: ArchiveMark;
    /** When it came back from the NA Archive (its reminder): new again from then. */
    reminded?: string;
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

/** What a poster gives: the item without its version, id and times (made by the store). */
export interface AttentionPost {
    title: string;
    text?: string;
    mode?: AttentionMode;
    actions?: unknown[];
    source: AttentionSource;
    id?: string;
}

/** The store's folder: the attention folder of the context. */
export function attentionRoot(): string {
    return attentionFolder();
}

/** Use `dir` as the store (tests); undefined goes back to the folder read at activation. */
export function setAttentionRoot(dir: string | undefined): void {
    setAttentionFolder(dir);
}

const paths = (): ReturnType<typeof api.attentionPaths> => api.attentionPaths(attentionContext());
/** The folders a window watches for changes of the store. */
export const attentionItemsDir = (): string => paths().items;
export const attentionAnswersDir = (): string => paths().answers;
export const attentionClosedDir = (): string => paths().closed;

/** A new item id: `att-<yymmdd>-<hhmmss>-<4 random>`. */
export const newAttentionId = (now = new Date()): string => api.newAttentionId(now);

/** Why `raw` is not a valid action, or the action. */
export function parseAttentionAction(raw: unknown): { action: AttentionAction } | { error: string } {
    return parseEntryAction(raw);
}

/** An API item in its file form: the model's keys only (a newer writer's are left out), the actions as entry actions. */
function fileForm(item: ApiAttentionItem): AttentionItem {
    const all = item.toJson() as Record<string, unknown>;
    const json = Object.fromEntries(Object.entries(all).filter(([k]) => ApiAttentionItem.jsonKeys.includes(k))) as Record<string, unknown> & AttentionItem;
    const actions: AttentionAction[] = [];
    for (const raw of Array.isArray(json.actions) ? json.actions : []) {
        const parsed = parseEntryAction(raw);
        if ('action' in parsed) { actions.push(parsed.action); }
    }
    return { ...json, text: typeof json.text === 'string' ? json.text : '', mode: json.mode ?? 'notify', actions };
}

const answerForm = (answer: { toJson(): unknown } | undefined): AttentionAnswer | undefined => {
    if (!answer) { return undefined; }
    const a = answer.toJson() as AttentionAnswer;
    return { id: a.id, action: a.action, at: a.at, by: { window: String(a.by?.window ?? ''), host: String(a.by?.host ?? '') } };
};

const entryForm = (e: api.AttentionEntry): AttentionEntry => {
    const answer = answerForm(e.answer);
    return { item: fileForm(e.item), closed: e.closed, ...(answer ? { answer } : {}) };
};

/** Write a new item; answers it, or why it was refused (nothing written). */
export function postAttentionItem(post: AttentionPost, now = new Date()): { ok: true; item: AttentionItem } | { ok: false; error: string } {
    for (const raw of post.actions ?? []) {
        const parsed = parseEntryAction(raw);
        if ('error' in parsed) { return { ok: false, error: parsed.error }; }
    }
    const written = api.postAttentionItem(attentionContext(), { ...post, source: { ...post.source } }, now);
    return written.ok && written.value ? { ok: true, item: fileForm(written.value) } : { ok: false, error: written.error ?? 'not written' };
}

/** The answer of item `id`, when the user clicked. */
export function readAttentionAnswer(id: string): AttentionAnswer | undefined {
    return answerForm(api.readAttentionAnswer(attentionContext(), id));
}

/** Record the user's click on item `id` (the action's id, or `dismiss`). */
export function writeAttentionAnswer(id: string, action: string, by: { window: string; host: string }, now = new Date()): AttentionAnswer {
    const written = api.writeAttentionAnswer(attentionContext(), id, action, by, now);
    if (!written.ok || !written.value) { throw new Error(`not an attention item id: ${id} (${written.error ?? 'refused'})`); }
    return answerForm(written.value)!;
}

/** Close item `id`: written `closed: true` and moved to `closed/`. False when it is not open. */
export function closeAttentionItem(id: string, now = new Date()): boolean {
    return api.closeAttentionItem(attentionContext(), id, now).ok;
}

/** Note on the open item `id` that the todo `todoId` was created from it (`todos`). False when it is not open. */
export function noteAttentionTodo(id: string, todoId: string, now = new Date()): boolean {
    return api.noteAttentionTodo(attentionContext(), id, todoId, now).ok;
}

/**
 * Move the open `notify` item `id` to the NA Archive with `mark` (relevt2); a mark it has is replaced (a new reminder).
 * False when it is not open, or someone waits on it (a `wait` item is a question, never archived).
 */
export function archiveAttentionItem(id: string, mark: ArchiveMark, now = new Date()): boolean {
    return api.archiveAttentionItem(attentionContext(), id, mark, now).ok;
}

/** Take the open item `id` out of the NA Archive (Restore): back on the Needs attention tab. False when not archived. */
export function restoreAttentionItem(id: string, now = new Date()): boolean {
    return api.restoreAttentionItem(attentionContext(), id, now).ok;
}

/** The archived items whose reminder has come at `now`, each back on the tab with `reminded: now`; their ids. */
export function releaseDueAttentionReminders(now = new Date()): string[] {
    return api.releaseDueAttentionReminders(attentionContext(), now);
}

/** Item `id`, open or closed, with its answer. */
export function readAttentionEntry(id: string): AttentionEntry | undefined {
    const e = api.readAttentionEntry(attentionContext(), id);
    return e ? entryForm(e) : undefined;
}

/** Delete what is older than {@link ATTENTION_MAX_AGE_DAYS}; an open item in the NA Archive stays. */
export function pruneAttentionStore(now = Date.now()): number {
    return api.pruneAttentionStore(attentionContext(), now);
}

/** The items, newest first: the open ones, with `includeClosed` the closed ones too, each with its answer. */
export function listAttentionItems(opts: { includeClosed?: boolean; now?: number } = {}): AttentionEntry[] {
    return api.listAttentionItems(attentionContext(), opts).map(entryForm);
}

/** The items someone waits on (needattn4): open, `mode: wait`, not answered yet. Newest first. */
export function listWaitingAttentionItems(opts: { now?: number } = {}): AttentionItem[] {
    return api.listWaitingAttentionItems(attentionContext(), opts).map(fileForm);
}

/** The read marker: the items created after it are new. */
export function readAttentionSeen(): string | undefined {
    return api.readAttentionSeen(attentionContext());
}

/** Move the read marker up to `created` (the newest item shown); never back. */
export function markAttentionSeen(created: string): void {
    try { api.markAttentionSeen(attentionContext(), created); } catch { /* the marker is a convenience */ }
}

/** When an item came to the tab: its reminder's time when it came back from the NA Archive, else its creation. */
export function attentionShownSince(item: Pick<AttentionItem, 'created' | 'reminded'>): string {
    // The API's rule reads only `created` and `reminded`: the file form carries both.
    return api.attentionShownSince(item as unknown as ApiAttentionItem);
}

/** Whether an open item is new: on the tab since after the read marker (created, or back from the NA Archive). */
export function isNewAttention(item: Pick<AttentionItem, 'created' | 'reminded'>, seen = readAttentionSeen()): boolean {
    return api.isNewAttention(item as unknown as ApiAttentionItem, seen);
}

/** Claim telling the user about item `id` (USER NOTIFICATIONS): true for exactly one caller on this machine. */
export function claimAttentionNotice(id: string): boolean {
    return api.claimAttentionNotice(attentionContext(), id);
}

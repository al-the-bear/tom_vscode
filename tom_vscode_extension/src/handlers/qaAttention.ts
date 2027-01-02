/* eslint-disable @typescript-eslint/no-require-imports -- the live target loads the window's modules on use */
/**
 * The Q&A editor's **Needs attention** tab (needattn1): the open `notify` items of the machine-wide store
 * (services/attentionStore.ts) from every source — scripts and tomAi_needsAttention — newest first, each with its
 * title, source (host, quest, script, since when), text (Markdown) and action buttons, plus Dismiss. The tab counts its
 * new items from the store's own read marker (the items are this machine's, not a quest's). A `mode: wait` item —
 * someone waits on it — is a question of the Questions tab instead ({@link attentionWaitAsks}, needattn4), answered
 * with the same actions and Dismiss.
 *
 * A click runs the action with the Q&A editor's entry actions (handlers/entryActionRunner.ts, qaactions1: every kind of
 * utils/entryActions.ts — Add todo, File into group, Queue todo, Send prompt, Send to quest master, an answer, Run,
 * Copy; the item's source quest and run are the defaults the pickers preselect) and records it in `answers/<id>.json`
 * (a waiting script or call reads it); an `answer` is only recorded: the item's own script acts on it. A dismissed
 * picker queues and records nothing; the item stays open.
 * A `notify` item is closed by its click; a `wait` item stays (answered) until the script or call waiting for it closes
 * it, or the user dismisses it. **Dismiss** records `dismiss` and closes the item.
 *
 * The editor's own actions on an item act on it without answering it: **Send to quest master** (the user's instruction
 * asked first) and **Create todo** (rmcfollow8, {@link createTodoFromAttention}): a todo prefilled from the item — its
 * title, its text with where it came from — edited (title, description), then *Close the item* (the default) or keep it
 * open, then filed with Add todo's pickers; the todo's id is noted on the item (`todos`), which is closed or stays open
 * with the note shown. An Add todo of an item (its own `suggestTodo` / `fileIntoGroup`, Create todo) can also queue the
 * todo (Add and queue, `andQueue`).
 *
 * **The NA Archive** (relevt2): an open `notify` item moved there with a reminder (utils/qaArchive.ts) leaves this tab
 * for the Q&A editor's NA Archive tab ({@link attentionArchiveRows}), ordered by reminder; at the reminder it comes back
 * here, new again.
 */

import {
    attentionShownSince, closeAttentionItem, isNewAttention, noteAttentionTodo, listAttentionItems, listWaitingAttentionItems, markAttentionSeen, readAttentionEntry, readAttentionSeen,
    writeAttentionAnswer, type AttentionEntry, type AttentionItem,
} from '../services/attentionStore';
import { compareArchived, type ArchiveMark } from '../utils/qaArchive';
import { attentionConcernsQuest, type EntryWindowSpec } from '../utils/qaWindowLinks';
import { attentionTodoRecord, builtInEntryActions, CREATE_TODO_ACTION_ID, entryActionView, type EntryAction } from '../utils/entryActions';
import { titleSlug } from '../utils/runningGroupTargets';
import { renderQuestLogMarkdown } from '../utils/questLogMarkdown';
import type { QaLiveAsk } from '../utils/qaView';
import type { PageHost } from '../utils/pageHost';
import { addedOutcome, entryActionPorts, performEntryAction, setEntryActionPorts, type EntryActionPorts } from './entryActionRunner';

/** What the actions do in the window: the Q&A editor's entry-action ports (handlers/entryActionRunner.ts). */
export type AttentionActionTarget = EntryActionPorts;

/** A row of the tab. */
export interface AttentionRow {
    id: string;
    title: string;
    textHtml: string;
    mode: 'notify' | 'wait';
    created: string;
    source: Record<string, unknown>;
    actions: Array<{ id: string; label: string; kind: string; detail?: string; copy?: string }>;
    answered?: { action: string; label: string; at: string };
    /** The todos created from it (Create todo): it was taken up. */
    todos?: string[];
    isNew: boolean;
    /** Since when it is on the tab: created, or back from the NA Archive. */
    shownSince: string;
    /** It came back from the NA Archive then (its reminder). */
    reminded?: string;
    /** In the NA Archive: since when, and its reminder. */
    archived?: ArchiveMark;
    /** The quests its window links name (qawinlink1): where it comes from, the one its actions point at. */
    windowSpec: EntryWindowSpec;
}

/** The editor's own actions on item `i` (qaactions1): Create todo, Send to quest master of its source quest. */
function builtInAttentionActions(i: AttentionItem): EntryAction[] {
    return builtInEntryActions({ entry: 'attention', ...(i.source.quest ? { quest: i.source.quest } : {}), title: i.title, text: i.text });
}

function rowOf(e: AttentionEntry, seen: string | undefined): AttentionRow {
    const i = e.item;
    const answered = e.answer && e.answer.action !== 'dismiss'
        ? { action: e.answer.action, label: i.actions.find((a) => a.id === e.answer!.action)?.label ?? e.answer.action, at: e.answer.at }
        : undefined;
    return {
        id: i.id, title: i.title, textHtml: i.text ? renderQuestLogMarkdown(i.text) : '', mode: i.mode, created: i.created,
        source: { ...i.source },
        actions: [...i.actions, ...builtInAttentionActions(i)].map(entryActionView),
        ...(answered ? { answered } : {}),
        ...(i.todos?.length ? { todos: [...i.todos] } : {}),
        isNew: isNewAttention(i, seen),
        shownSince: attentionShownSince(i),
        ...(i.reminded ? { reminded: i.reminded } : {}),
        ...(i.archived ? { archived: { ...i.archived } } : {}),
        windowSpec: {
            ...(i.source.quest ? { fromQuest: i.source.quest } : {}),
            ...((q) => (q ? { concernsQuest: q } : {}))(attentionConcernsQuest(i.actions, i.source.quest)),
        },
    };
}

/** Whether entry `e` matches `q` (lower case): title, text, host, quest, run, script. */
function matches(e: AttentionEntry, q: string): boolean {
    return !q || [e.item.title, e.item.text, e.item.source.host, e.item.source.quest, e.item.source.run, e.item.source.script]
        .some((v) => typeof v === 'string' && v.toLowerCase().includes(q));
}

/**
 * The tab's rows: the open `notify` items not in the NA Archive, the last shown first (created, or back from the
 * archive); `query` narrows them (title, text, host, quest, run, script). A `mode: wait` item is not here: someone
 * waits on it, so it is a question of the Questions tab ({@link attentionWaitAsks}).
 */
export function attentionRows(query = ''): AttentionRow[] {
    const seen = readAttentionSeen();
    const q = query.trim().toLowerCase();
    return listAttentionItems()
        .filter((e) => e.item.mode !== 'wait' && !e.item.archived && matches(e, q))
        .map((e) => rowOf(e, seen))
        .sort((a, b) => b.shownSince.localeCompare(a.shownSince));
}

/** The NA Archive tab's rows (relevt2): the archived open items, no reminder first, then the next reminder first. */
export function attentionArchiveRows(query = ''): AttentionRow[] {
    const seen = readAttentionSeen();
    const q = query.trim().toLowerCase();
    return listAttentionItems()
        .filter((e) => e.item.mode !== 'wait' && !!e.item.archived && matches(e, q))
        .sort((a, b) => compareArchived(a.item.archived!, b.item.archived!))
        .map((e) => rowOf(e, seen));
}

/** The tab's counter: the open `notify` items not archived that came to the tab after the read marker. */
export function attentionNewCount(): number {
    const seen = readAttentionSeen();
    return listAttentionItems().filter((e) => e.item.mode !== 'wait' && !e.item.archived && isNewAttention(e.item, seen)).length;
}

/**
 * The waiting items as open asks of the Questions tab (needattn4): every open, unanswered `mode: wait` item of the
 * machine's store, answered here (`windowId` this window's) with its actions or Dismiss. An item naming one of
 * `knownQuests` (default: the workspace's quests) is listed under it; one naming none, or a quest this workspace does
 * not have, in every filter — nobody would see it otherwise. Its card shows the source, the text and the actions.
 */
export function attentionWaitAsks(windowId: string, knownQuests: readonly string[] = workspaceQuests()): QaLiveAsk[] {
    return listWaitingAttentionItems().map((i) => ({
        windowId, id: i.id, kind: 'attention' as const, title: i.title,
        quest: i.source.quest && knownQuests.includes(i.source.quest) ? i.source.quest : '', run: i.source.run ?? '',
        createdAt: Date.parse(i.created) || 0,
        data: {
            title: i.title, created: i.created, textHtml: i.text ? renderQuestLogMarkdown(i.text) : '', source: { ...i.source },
            actions: [...i.actions, ...builtInAttentionActions(i)].map(entryActionView),
        },
    }));
}

/** The tab was shown with `rows`: the read marker moves up to the newest. */
export function markAttentionRowsShown(rows: readonly AttentionRow[]): void {
    const newest = rows.reduce<string | undefined>((m, r) => (!m || r.shownSince > m ? r.shownSince : m), undefined);
    if (newest) { markAttentionSeen(newest); }
}

/** The quests of the workspace (`_ai/quests/`), loaded on use. */
function workspaceQuests(): string[] {
    try {
        const todos = require('../managers/questTodoManager') as typeof import('../managers/questTodoManager');
        return todos.listQuestIds();
    } catch { return []; }
}

/** Replace what the actions do (tests); undefined restores the live ports. */
export function setAttentionActionTarget(t: AttentionActionTarget | undefined): void {
    setEntryActionPorts(t);
}

/**
 * Run action `actionId` of item `id` and record it; answers what happened, for a message. `host`: the page it was
 * clicked on — a remote page: its pickers, a run confirmed there and its output posted as `attentionRun` (Stop:
 * handlers/remoteActionRun.ts); the desk's Q&A editor: its text area for the quest master's instruction (qmtextarea1).
 */
export async function performAttentionAction(id: string, actionId: string, windowId: () => string, host?: PageHost, opts: { andQueue?: boolean } = {}): Promise<{ ok: boolean; message: string; cancelled?: true }> {
    const entry = readAttentionEntry(id);
    if (!entry || entry.closed) { return { ok: false, message: 'This item is no longer open.' }; }
    const t = entryActionPorts(windowId, host);
    const ctx = { quest: entry.item.source.quest, run: entry.item.source.run };
    if (actionId === CREATE_TODO_ACTION_ID) { return createTodoFromAttention(entry.item, t, opts); }
    // The editor's own actions (Send to quest master) act on the item without answering it.
    const own = builtInAttentionActions(entry.item).find((a) => a.id === actionId);
    if (own) {
        const done = await performEntryAction(own, ctx, t, undefined, opts);
        return done.ok ? { ok: true, message: done.message } : { ok: false, message: done.message, ...(done.cancelled ? { cancelled: true as const } : {}) };
    }
    const action = entry.item.actions.find((a) => a.id === actionId);
    if (!action) { return { ok: false, message: `This item has no action ${actionId}.` }; }
    // A run started from a remote page: confirmed there, its output posted under the item (part-qa).
    const about = { id, title: entry.item.title, source: { host: entry.item.source.host, quest: entry.item.source.quest, script: entry.item.source.script } };
    const done = await performEntryAction(action, ctx, t, about, opts);
    if (!done.ok) { return { ok: false, message: done.message, ...(done.cancelled ? { cancelled: true as const } : {}) }; }
    const message = done.message;
    writeAttentionAnswer(id, action.id, t.who());
    // A notify item is done with its click; a waiting script or call closes its own item once it read the answer.
    if (entry.item.mode === 'notify') { closeAttentionItem(id); }
    return { ok: true, message };
}

/**
 * Create todo of item `item` (rmcfollow8): its title and description (the item's text with where it came from,
 * {@link attentionTodoRecord}) asked prefilled, then whether the item is closed (Close the item, preselected, or Keep it
 * open), then Add todo's pickers (its id — `attn_<date code>-<the title>` prefilled — and where it goes); with
 * `andQueue` the todo is queued too. The todo's id is noted on the item, then the item is closed unless kept open.
 * Cancelled at any step: nothing written, the item as it was.
 */
export async function createTodoFromAttention(item: AttentionItem, ports: EntryActionPorts, opts: { andQueue?: boolean } = {}): Promise<{ ok: boolean; message: string; cancelled?: true }> {
    const quest = item.source.quest && item.source.quest !== 'default' ? item.source.quest : ports.windowQuest();
    if (!quest) { return { ok: false, message: 'No quest to create the todo in: the item names none and this window has none.' }; }
    if (!ports.addTodo || !ports.picker) { return { ok: false, message: 'Todos are not created from here.' }; }
    const picker = ports.picker();
    const prefill = attentionTodoRecord({ id: item.id, title: item.title, text: item.text, created: item.created, source: item.source }, suggestedAttentionTodoId(item.title));
    const heading = `Create todo in ${quest} from "${item.title}"`;
    const title = await picker.input({ title: `${heading}: its title`, value: String(prefill.title), validate: (v) => (v.trim() ? undefined : 'Enter a title.'), ignoreFocusOut: true });
    if (title === undefined) { return { ok: false, cancelled: true, message: 'Not created.' }; }
    const description = await picker.input({ title: `${heading}: its description`, prompt: 'What to do, and when it is done (DONE WHEN …). Prefilled from the item and where it came from.', value: String(prefill.description), multiline: true, ignoreFocusOut: true });
    if (description === undefined) { return { ok: false, cancelled: true, message: 'Not created.' }; }
    const close = await picker.pick<boolean>({
        title: `${heading}: the item`,
        items: [
            { label: '$(check) Close the item', description: 'it is taken up by the todo', value: true, active: true },
            { label: '$(eye) Keep it open', description: 'the tab shows the todo created from it', value: false },
        ],
    });
    if (!close) { return { ok: false, cancelled: true, message: 'Not created.' }; }
    const record = { ...prefill, title: title.trim(), description: description.trim() || title.trim() };
    const added = await ports.addTodo({ quest, todo: record });
    const done = await addedOutcome(added, { quest, ...(item.source.run && quest === item.source.quest ? { run: item.source.run } : {}) }, ports, opts.andQueue === true);
    if (!done.ok || !done.todoId) { return { ok: false, message: done.message, ...(done.ok || !done.cancelled ? {} : { cancelled: true as const }) }; }
    noteAttentionTodo(item.id, done.todoId);
    if (close.value) { closeAttentionItem(item.id); }
    return { ok: true, message: `${done.message}${close.value ? ' The item is closed.' : ' The item stays open.'}` };
}

/** The id Create todo suggests: `attn_<date code>-<the title's slug>` (asked again in Add todo's id step). */
function suggestedAttentionTodoId(title: string): string {
    let code = '';
    try {
        const { buildIdPrefix } = require('../tools/id-prefix-tools.js') as typeof import('../tools/id-prefix-tools');
        code = buildIdPrefix(new Date());
    } catch { code = ''; }
    return `attn_${code ? `${code}-` : ''}${titleSlug(title)}`;
}

/** Dismiss item `id`: `dismiss` is recorded (a waiting script reads it) and the item is closed. */
export function dismissAttentionItem(id: string, windowId: () => string): { ok: boolean; message?: string } {
    const entry = readAttentionEntry(id);
    if (!entry || entry.closed) { return { ok: false, message: 'This item is no longer open.' }; }
    writeAttentionAnswer(id, 'dismiss', entryActionPorts(windowId).who());
    closeAttentionItem(id);
    return { ok: true };
}

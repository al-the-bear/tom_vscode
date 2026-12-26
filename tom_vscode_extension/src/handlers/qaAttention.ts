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
 */

import {
    closeAttentionItem, isNewAttention, listAttentionItems, listWaitingAttentionItems, markAttentionSeen, readAttentionEntry, readAttentionSeen, writeAttentionAnswer,
    type AttentionEntry, type AttentionItem,
} from '../services/attentionStore';
import { builtInEntryActions, entryActionView, type EntryAction } from '../utils/entryActions';
import { renderQuestLogMarkdown } from '../utils/questLogMarkdown';
import type { QaLiveAsk } from '../utils/qaView';
import type { PageHost } from '../utils/pageHost';
import { entryActionPorts, performEntryAction, setEntryActionPorts, type EntryActionPorts } from './entryActionRunner';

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
    isNew: boolean;
}

/** The editor's own actions on item `i` (qaactions1): Send to quest master of its source quest. */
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
        isNew: isNewAttention(i, seen),
    };
}

/**
 * The tab's rows: the open `notify` items, newest first; `query` narrows them (title, text, host, quest, run, script). A
 * `mode: wait` item is not here: someone waits on it, so it is a question of the Questions tab ({@link attentionWaitAsks}).
 */
export function attentionRows(query = ''): AttentionRow[] {
    const seen = readAttentionSeen();
    const q = query.trim().toLowerCase();
    return listAttentionItems()
        .filter((e) => e.item.mode !== 'wait')
        .filter((e) => !q || [e.item.title, e.item.text, e.item.source.host, e.item.source.quest, e.item.source.run, e.item.source.script]
            .some((v) => typeof v === 'string' && v.toLowerCase().includes(q)))
        .map((e) => rowOf(e, seen));
}

/** The tab's counter: the open `notify` items created after the read marker. */
export function attentionNewCount(): number {
    const seen = readAttentionSeen();
    return listAttentionItems().filter((e) => e.item.mode !== 'wait' && isNewAttention(e.item, seen)).length;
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
    const newest = rows.reduce<string | undefined>((m, r) => (!m || r.created > m ? r.created : m), undefined);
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
 * Run action `actionId` of item `id` and record it; answers what happened, for a message. `host`: the remote page it was
 * clicked on — its pickers, a run confirmed there and its output posted as `attentionRun` (Stop: handlers/remoteActionRun.ts).
 */
export async function performAttentionAction(id: string, actionId: string, windowId: () => string, host?: PageHost): Promise<{ ok: boolean; message: string; cancelled?: true }> {
    const entry = readAttentionEntry(id);
    if (!entry || entry.closed) { return { ok: false, message: 'This item is no longer open.' }; }
    const t = entryActionPorts(windowId, host);
    const ctx = { quest: entry.item.source.quest, run: entry.item.source.run };
    // The editor's own actions (Send to quest master) act on the item without answering it.
    const own = builtInAttentionActions(entry.item).find((a) => a.id === actionId);
    if (own) {
        const done = await performEntryAction(own, ctx, t);
        return done.ok ? { ok: true, message: done.message } : { ok: false, message: done.message, ...(done.cancelled ? { cancelled: true as const } : {}) };
    }
    const action = entry.item.actions.find((a) => a.id === actionId);
    if (!action) { return { ok: false, message: `This item has no action ${actionId}.` }; }
    // A run started from a remote page: confirmed there, its output posted under the item (part-qa).
    const about = { id, title: entry.item.title, source: { host: entry.item.source.host, quest: entry.item.source.quest, script: entry.item.source.script } };
    const done = await performEntryAction(action, ctx, t, about);
    if (!done.ok) { return { ok: false, message: done.message, ...(done.cancelled ? { cancelled: true as const } : {}) }; }
    const message = done.message;
    writeAttentionAnswer(id, action.id, t.who());
    // A notify item is done with its click; a waiting script or call closes its own item once it read the answer.
    if (entry.item.mode === 'notify') { closeAttentionItem(id); }
    return { ok: true, message };
}

/** Dismiss item `id`: `dismiss` is recorded (a waiting script reads it) and the item is closed. */
export function dismissAttentionItem(id: string, windowId: () => string): { ok: boolean; message?: string } {
    const entry = readAttentionEntry(id);
    if (!entry || entry.closed) { return { ok: false, message: 'This item is no longer open.' }; }
    writeAttentionAnswer(id, 'dismiss', entryActionPorts(windowId).who());
    closeAttentionItem(id);
    return { ok: true };
}

/* eslint-disable @typescript-eslint/no-require-imports -- the live target loads the window's modules on use */
/**
 * The Q&A editor's **Needs attention** tab (needattn1): the open `notify` items of the machine-wide store
 * (services/attentionStore.ts) from every source — scripts and tomAi_needsAttention — newest first, each with its
 * title, source (host, quest, script, since when), text (Markdown) and action buttons, plus Dismiss. The tab counts its
 * new items from the store's own read marker (the items are this machine's, not a quest's). A `mode: wait` item —
 * someone waits on it — is a question of the Questions tab instead ({@link attentionWaitAsks}, needattn4), answered
 * with the same actions and Dismiss.
 *
 * A click runs the action here and records it in `answers/<id>.json` (a waiting script or call reads it):
 * - `answer` — only recorded: the item's own script acts on it;
 * - `run` — its command runs in a new terminal of this window (`cwd`, `shell`);
 * - `copy` — its command goes to the clipboard;
 * - `queueTodo` — the todo `<quest>/<id>` is queued as a TODO item: this window's queue for its quest, the other
 *   quest's window inbox otherwise;
 * - `sendPrompt` — the prompt is queued where the user picks (needattn2): the run and session of the action's quest
 *   (default the item's source, else this window's quest), the action's run — else the source's, else `default` —
 *   preselected; cancelled, nothing is queued or recorded.
 * A `notify` item is closed by its click; a `wait` item stays (answered) until the script or call waiting for it closes
 * it, or the user dismisses it. **Dismiss** records `dismiss` and closes the item.
 */

import * as os from 'os';

import {
    closeAttentionItem, isNewAttention, listAttentionItems, listWaitingAttentionItems, markAttentionSeen, readAttentionEntry, readAttentionSeen, writeAttentionAnswer,
    type AttentionAction, type AttentionEntry,
} from '../services/attentionStore';
import { renderQuestLogMarkdown } from '../utils/questLogMarkdown';
import type { PromptTarget, RunSessionChoice } from './queueTargetPicker';
import type { QaLiveAsk } from '../utils/qaView';

/** What the actions do in the window: the terminal, the clipboard, the queues; who clicked. */
export interface AttentionActionTarget {
    runInTerminal(action: AttentionAction): void;
    copy(text: string): Promise<void>;
    /**
     * Ask where a prompt goes (sendwhere1): Send to default — `quest` and `run` — or the quest, run and session picked;
     * the choice's `quest` unset: the default. Undefined when the user cancels.
     */
    where(quest: string, run: string, title: string): Promise<PromptTarget | undefined>;
    queuePrompt(quest: string, choice: RunSessionChoice, text: string): Promise<{ ok: true; where: string } | { ok: false; error: string }>;
    queueTodo(quest: string, id: string): Promise<{ ok: true; where: string } | { ok: false; error: string }>;
    who(): { window: string; host: string };
    /** The window's quest (`sendPrompt` without one of its own and from no quest). */
    windowQuest(): string | undefined;
}

/** A row of the tab. */
export interface AttentionRow {
    id: string;
    title: string;
    textHtml: string;
    mode: 'notify' | 'wait';
    created: string;
    source: Record<string, unknown>;
    actions: Array<{ id: string; label: string; kind: string; detail?: string }>;
    answered?: { action: string; label: string; at: string };
    isNew: boolean;
}

/** What an action does, for its button's tooltip. */
function actionDetail(a: AttentionAction): string | undefined {
    switch (a.kind) {
        case 'run': return `Runs in a terminal of this window${a.cwd ? ` in ${a.cwd}` : ''}: ${a.command}`;
        case 'copy': return `Copies to the clipboard: ${a.command}`;
        case 'queueTodo': return `Queues the todo ${a.todo}`;
        case 'sendPrompt': return `Queues the prompt${a.quest ? ` into ${a.quest}${a.run ? ` / ${a.run}` : ''}` : ''}: ${a.prompt}`;
        default: return undefined;
    }
}

function rowOf(e: AttentionEntry, seen: string | undefined): AttentionRow {
    const i = e.item;
    const answered = e.answer && e.answer.action !== 'dismiss'
        ? { action: e.answer.action, label: i.actions.find((a) => a.id === e.answer!.action)?.label ?? e.answer.action, at: e.answer.at }
        : undefined;
    return {
        id: i.id, title: i.title, textHtml: i.text ? renderQuestLogMarkdown(i.text) : '', mode: i.mode, created: i.created,
        source: { ...i.source },
        actions: i.actions.map((a) => ({ id: a.id, label: a.label, kind: a.kind, ...(actionDetail(a) ? { detail: actionDetail(a) } : {}) })),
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
            actions: i.actions.map((a) => ({ id: a.id, label: a.label, kind: a.kind, ...(actionDetail(a) ? { detail: actionDetail(a) } : {}) })),
        },
    }));
}

/** The tab was shown with `rows`: the read marker moves up to the newest. */
export function markAttentionRowsShown(rows: readonly AttentionRow[]): void {
    const newest = rows.reduce<string | undefined>((m, r) => (!m || r.created > m ? r.created : m), undefined);
    if (newest) { markAttentionSeen(newest); }
}

/** The live target: VS Code's terminal and clipboard, this window's queue or the other quest's inbox. */
export function liveAttentionActionTarget(windowId: () => string): AttentionActionTarget {
    const vscode = require('vscode') as typeof import('vscode');
    return {
        runInTerminal: (action) => {
            const terminal = vscode.window.createTerminal({
                name: `Needs attention: ${action.label}`,
                ...(action.cwd ? { cwd: action.cwd } : {}),
                ...(action.shell ? { shellPath: action.shell } : {}),
            });
            terminal.show();
            terminal.sendText(action.command ?? '');
        },
        copy: async (text) => { await vscode.env.clipboard.writeText(text); },
        where: (quest, run, title) => {
            const { pickPromptTarget } = require('./queueTargetPicker') as typeof import('./queueTargetPicker');
            return pickPromptTarget({ quest, run }, title);
        },
        queuePrompt: (quest, choice, text) => {
            const { queuePromptInQuest } = require('./queueTargetPicker') as typeof import('./queueTargetPicker');
            return queuePromptInQuest(quest, choice, text);
        },
        queueTodo: async (quest, id) => {
            if (quest === workspaceQuest()) {
                const { addQueueItemImpl } = require('../tools/prompt-queue-tools') as typeof import('../tools/prompt-queue-tools');
                const { livePromptQueueAccess } = require('../tools/chat-enhancement-tools') as typeof import('../tools/chat-enhancement-tools');
                const r = JSON.parse(await addQueueItemImpl(livePromptQueueAccess, { todo: id, deferSend: false } as never)) as { ok?: boolean; id?: string; error?: string };
                return r.ok === false || r.error ? { ok: false, error: r.error ?? 'not queued' } : { ok: true, where: `queue item ${String(r.id ?? '')} of this window` };
            }
            const { sendItemToQuestImpl } = require('../tools/send-to-quest-tools') as typeof import('../tools/send-to-quest-tools');
            const { liveQuestSendAccess } = require('../tools/chat-enhancement-tools') as typeof import('../tools/chat-enhancement-tools');
            const r = JSON.parse(await sendItemToQuestImpl(liveQuestSendAccess, { quest, todo: id } as never)) as { ok?: boolean; error?: string; targetRunning?: boolean };
            return r.ok ? { ok: true, where: `the inbox of quest ${quest}${r.targetRunning ? '' : ' (its window is not open: it waits there)'}` } : { ok: false, error: r.error ?? `quest ${quest} did not take it` };
        },
        who: () => ({ window: windowId(), host: os.hostname() }),
        windowQuest: () => {
            const q = workspaceQuest();
            return q && q !== 'default' ? q : undefined;
        },
    };
}

/** The window's quest (workspace file name), loaded on use. */
function workspaceQuest(): string {
    const paths = require('../utils/workspacePaths') as typeof import('../utils/workspacePaths');
    return paths.WsPaths.getWorkspaceQuestId();
}

/** The quests of the workspace (`_ai/quests/`), loaded on use. */
function workspaceQuests(): string[] {
    try {
        const todos = require('../managers/questTodoManager') as typeof import('../managers/questTodoManager');
        return todos.listQuestIds();
    } catch { return []; }
}

let target: AttentionActionTarget | undefined;

/** Replace what the actions do (tests); undefined restores the live target. */
export function setAttentionActionTarget(t: AttentionActionTarget | undefined): void {
    target = t;
}

function currentTarget(windowId: () => string): AttentionActionTarget {
    return target ?? liveAttentionActionTarget(windowId);
}

/** Run action `actionId` of item `id` and record it; answers what happened, for a message. */
export async function performAttentionAction(id: string, actionId: string, windowId: () => string): Promise<{ ok: boolean; message: string; cancelled?: true }> {
    const entry = readAttentionEntry(id);
    if (!entry || entry.closed) { return { ok: false, message: 'This item is no longer open.' }; }
    const action = entry.item.actions.find((a) => a.id === actionId);
    if (!action) { return { ok: false, message: `This item has no action ${actionId}.` }; }
    const t = currentTarget(windowId);
    let message: string;
    switch (action.kind) {
        case 'run':
            t.runInTerminal(action);
            message = `Running in a terminal: ${action.command}`;
            break;
        case 'copy':
            await t.copy(action.command ?? '');
            message = `Copied: ${action.command}`;
            break;
        case 'queueTodo': {
            const [quest, todo] = (action.todo ?? '').split('/');
            const r = await t.queueTodo(quest, todo);
            if (!r.ok) { return { ok: false, message: `The todo ${action.todo} was not queued: ${r.error}` }; }
            message = `Todo ${action.todo} queued: ${r.where}.`;
            break;
        }
        case 'sendPrompt': {
            const quest = action.quest ?? entry.item.source.quest ?? t.windowQuest() ?? '';
            const run = action.run ?? entry.item.source.run ?? 'default';
            const choice = await t.where(quest, run, `Send prompt: ${action.label}`);
            if (!choice) { return { ok: false, cancelled: true, message: 'Not sent: no target picked.' }; }
            const r = await t.queuePrompt(choice.quest ?? quest, choice, action.prompt ?? '');
            if (!r.ok) { return { ok: false, message: `The prompt was not queued: ${r.error}` }; }
            message = `Prompt queued: ${r.where}.`;
            break;
        }
        default:
            message = `Answered: ${action.label}.`;
    }
    writeAttentionAnswer(id, action.id, t.who());
    // A notify item is done with its click; a waiting script or call closes its own item once it read the answer.
    if (entry.item.mode === 'notify') { closeAttentionItem(id); }
    return { ok: true, message };
}

/** Dismiss item `id`: `dismiss` is recorded (a waiting script reads it) and the item is closed. */
export function dismissAttentionItem(id: string, windowId: () => string): { ok: boolean; message?: string } {
    const entry = readAttentionEntry(id);
    if (!entry || entry.closed) { return { ok: false, message: 'This item is no longer open.' }; }
    writeAttentionAnswer(id, 'dismiss', currentTarget(windowId).who());
    closeAttentionItem(id);
    return { ok: true };
}

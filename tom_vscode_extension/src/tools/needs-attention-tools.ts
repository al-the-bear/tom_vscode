/* eslint-disable @typescript-eslint/no-require-imports -- the live ports load the window's modules on use */
/**
 * `tomAi_needsAttention` (needattn1): put what needs the user into the Q&A editor's Needs attention tab — the
 * machine-wide store `~/.tom/attention/` (services/attentionStore.ts; the format: doc/needs_attention_store.md) that
 * scripts write too. `op: post` (the default) writes an item; with `mode: wait` the call blocks until the user clicks
 * one of its actions or dismisses it (no deadline unless `timeoutMinutes`), then closes it. `op: list` lists the items,
 * `get` reads one with its answer, `close` closes one.
 *
 * What goes where: tomAi_notifyUser tells the user something (a toast, Telegram, the status bar) and is gone;
 * tomAi_askUser asks a question in a turn; tomAi_answerUser answers his question. Needs attention is for what the user
 * must DO and what stays until it is done or dismissed: a command only he can run, a lock to clear, a todo to queue.
 */

import type { SharedToolDefinition } from './shared-tool-registry';
import { ENTRY_ACTIONS_SCHEMA, entryActionRecordProblems, parseEntryActions } from '../utils/entryActions';
import type { AttentionAnswer, AttentionEntry, AttentionItem, AttentionPost, AttentionSource } from '../services/attentionStore';

export type NeedsAttentionOp = 'post' | 'list' | 'get' | 'close';

export interface NeedsAttentionInput {
    op?: NeedsAttentionOp;
    title?: string;
    text?: string;
    mode?: 'notify' | 'wait';
    actions?: unknown[];
    id?: string;
    timeoutMinutes?: number;
    includeClosed?: boolean;
}

/** What the tool needs: the store, where the caller is, the notice, the wait. */
export interface NeedsAttentionPorts {
    source(): AttentionSource;
    post(post: AttentionPost): { ok: true; item: AttentionItem } | { ok: false; error: string };
    list(includeClosed: boolean): AttentionEntry[];
    get(id: string): AttentionEntry | undefined;
    close(id: string): boolean;
    answer(id: string): AttentionAnswer | undefined;
    /** A new item: USER NOTIFICATIONS gets its row, the Q&A editor follows. */
    told(item: AttentionItem): void;
    /** Why a todo record of an action (suggestTodo, fileIntoGroup) would be refused in `quest`, or undefined. Unset: not checked. */
    recordProblem?(quest: string, record: Record<string, unknown>, file?: string): string | undefined;
    /** Run the wait as the turn's wait for the user (the queue item shows it). */
    waiting<T>(fn: () => Promise<T>): Promise<T>;
    sleep(ms: number): Promise<void>;
    now(): number;
}

const OPS: readonly NeedsAttentionOp[] = ['post', 'list', 'get', 'close'];
/** How often a waiting call looks for the answer. */
export const ATTENTION_POLL_MS = 1000;

/** An item as the tool answers it. */
function view(e: AttentionEntry): Record<string, unknown> {
    const i = e.item;
    return {
        id: i.id, title: i.title, mode: i.mode, created: i.created, source: i.source, closed: e.closed,
        actions: i.actions.map((a) => ({ id: a.id, label: a.label, kind: a.kind })),
        ...(e.answer ? { answer: answerView(i, e.answer) } : {}),
    };
}

function answerView(item: AttentionItem, a: AttentionAnswer): Record<string, unknown> {
    const action = item.actions.find((x) => x.id === a.action);
    return { action: a.action, label: action?.label ?? (a.action === 'dismiss' ? 'Dismiss' : a.action), ...(action ? { kind: action.kind } : {}), at: a.at, by: a.by };
}

/** Wait for the answer of `item` (or its close, or the deadline); the item is closed when the wait ends. */
async function waitForAnswer(ports: NeedsAttentionPorts, item: AttentionItem, timeoutMinutes?: number): Promise<Record<string, unknown>> {
    const deadline = timeoutMinutes && timeoutMinutes > 0 ? ports.now() + timeoutMinutes * 60_000 : undefined;
    return ports.waiting(async () => {
        for (;;) {
            const answer = ports.answer(item.id);
            if (answer) {
                ports.close(item.id);
                if (answer.action === 'dismiss') { return { ok: true, id: item.id, dismissed: true, at: answer.at, by: answer.by }; }
                return { ok: true, id: item.id, answered: answerView(item, answer) };
            }
            const now = ports.get(item.id);
            if (!now || now.closed) { return { ok: true, id: item.id, closed: true, note: 'The item was closed without an answer.' }; }
            if (deadline !== undefined && ports.now() >= deadline) {
                ports.close(item.id);
                return { ok: true, id: item.id, timedOut: true, note: `No answer within ${timeoutMinutes} minute(s); the item is closed.` };
            }
            await ports.sleep(ATTENTION_POLL_MS);
        }
    });
}

export async function needsAttentionImpl(ports: NeedsAttentionPorts, input: NeedsAttentionInput = {}): Promise<Record<string, unknown>> {
    const op = input?.op ?? 'post';
    if (!OPS.includes(op)) { return { ok: false, code: 'invalidOp', error: `\`op\` is one of ${OPS.join(', ')}.` }; }
    if (op === 'list') {
        const entries = ports.list(input.includeClosed === true);
        return { ok: true, count: entries.length, items: entries.map(view) };
    }
    if (op === 'get' || op === 'close') {
        if (!input.id) { return { ok: false, code: 'missingId', error: '`id` is required.' }; }
        const entry = ports.get(input.id);
        if (!entry) { return { ok: false, code: 'unknownItem', error: `There is no item ${input.id}.` }; }
        if (op === 'get') { return { ok: true, item: { ...view(entry), text: entry.item.text, actions: entry.item.actions } }; }
        if (entry.closed) { return { ok: true, id: input.id, closed: true, alreadyClosed: true }; }
        return ports.close(input.id) ? { ok: true, id: input.id, closed: true } : { ok: false, code: 'refused', error: `Item ${input.id} could not be closed.` };
    }
    if (!input.title?.trim()) { return { ok: false, code: 'missingTitle', error: '`title` is required: what needs the user, in one line.' }; }
    if (input.timeoutMinutes !== undefined && !(typeof input.timeoutMinutes === 'number' && input.timeoutMinutes > 0)) {
        return { ok: false, code: 'invalidTimeout', error: '`timeoutMinutes` is a positive number of minutes.' };
    }
    const parsed = parseEntryActions(input.actions ?? []);
    if ('error' in parsed) { return { ok: false, code: 'invalidItem', error: parsed.error }; }
    const source = ports.source();
    const recordProblems = ports.recordProblem ? entryActionRecordProblems(parsed.actions, source.quest ?? '', (q, r, f) => ports.recordProblem!(q, r, f)) : [];
    if (recordProblems.length) { return { ok: false, code: 'incompleteRecord', error: recordProblems.join('; '), problems: recordProblems }; }
    const posted = ports.post({ title: input.title, text: input.text ?? '', mode: input.mode ?? 'notify', actions: input.actions ?? [], source });
    if (!posted.ok) { return { ok: false, code: 'invalidItem', error: posted.error }; }
    try { ports.told(posted.item); } catch { /* the item stands; the notice is extra */ }
    if (posted.item.mode !== 'wait') {
        return { ok: true, id: posted.item.id, mode: 'notify', note: 'Listed in the Q&A editor\'s Needs attention tab until it is closed (op: close) or the user dismisses it.' };
    }
    return waitForAnswer(ports, posted.item, input.timeoutMinutes);
}

/** The live ports: the machine's store, the caller's quest and run, the window's notifications. */
export function liveNeedsAttentionPorts(): NeedsAttentionPorts {
    const store = require('../services/attentionStore') as typeof import('../services/attentionStore');
    return {
        source: () => {
            const os = require('os') as typeof import('os');
            const paths = require('../utils/workspacePaths') as typeof import('../utils/workspacePaths');
            const { currentInteractionRun } = require('../services/userWaits') as typeof import('../services/userWaits');
            const quest = paths.WsPaths.getWorkspaceQuestId();
            return {
                host: os.hostname(), ...(quest && quest !== 'default' ? { quest } : {}), run: currentInteractionRun(),
                script: 'tomAi_needsAttention', pid: process.pid,
            };
        },
        post: (post) => store.postAttentionItem(post),
        list: (includeClosed) => store.listAttentionItems({ includeClosed }),
        get: (id) => store.readAttentionEntry(id),
        close: (id) => store.closeAttentionItem(id),
        answer: (id) => store.readAttentionAnswer(id),
        recordProblem: (quest, record, file) => {
            const { liveAddProblem } = require('./suggested-todo-tools') as typeof import('./suggested-todo-tools');
            return liveAddProblem(quest, record, file);
        },
        told: (item) => {
            if (!store.claimAttentionNotice(item.id)) { return; }
            const { emitNotifications } = require('../services/notificationLog') as typeof import('../services/notificationLog');
            const { attentionNotificationDraft } = require('../services/attentionNotices') as typeof import('../services/attentionNotices');
            emitNotifications([attentionNotificationDraft(item)]);
        },
        waiting: (fn) => {
            const { whileWaitingForUser } = require('../services/userWaits') as typeof import('../services/userWaits');
            return whileWaitingForUser('attention', fn);
        },
        sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        now: () => Date.now(),
    };
}

export const NEEDS_ATTENTION_TOOL: SharedToolDefinition<NeedsAttentionInput> = {
    name: 'tomAi_needsAttention',
    displayName: 'Needs Attention',
    description:
        'Put what the user must act on into the Q&A editor\'s **Needs attention** tab (every window of this machine lists it; scripts write '
        + 'there too: `~/.tom/attention/`). For a command only the user can run, something waiting on him, a todo to queue — not '
        + 'tomAi_notifyUser (a passing message), not tomAi_answerUser (an answer to his question). `op` `post` (default): `title`, `text` '
        + '(Markdown), `mode` `notify` (answers at once) or `wait` (BLOCKS until the user clicks an action or dismisses it; no deadline unless '
        + '`timeoutMinutes`; the item is closed then), `actions` `[{id, label, kind, ...}]`, the Q&A editor\'s one action set — `answer`, '
        + '`run` (`command`, `cwd`, `shell`), `copy` (`command`), `queueTodo` (`todo` `<quest>/<id>`), `sendPrompt` (`prompt`, `quest`, `run`), '
        + '`sendToQuestMaster` (`prompt`, `quest`), `suggestTodo` / `fileIntoGroup` (`record`, `group`); `position` end/top/next. `list` (`includeClosed`), `get` '
        + '(`id`), `close` (`id`). USER NOTIFICATIONS gets an `attention` row. A wait answers `{answered: {action, label, kind, at, by}}`, '
        + '`{dismissed}`, `{closed}` or `{timedOut}`. Details: tomAi_describeTool.',
    tags: ['user-interaction', 'tom-ai-chat'],
    readOnly: false,
    inputSchema: {
        type: 'object',
        properties: {
            op: { type: 'string', enum: [...OPS], description: 'Default `post`.' },
            title: { type: 'string', description: 'post: what needs the user, one line.' },
            text: { type: 'string', description: 'post: the details, Markdown.' },
            mode: { type: 'string', enum: ['notify', 'wait'], description: 'post: `wait` blocks until the user answers. Default `notify`.' },
            actions: { ...ENTRY_ACTIONS_SCHEMA, description: `post: the buttons. ${ENTRY_ACTIONS_SCHEMA.description}` },
            timeoutMinutes: { type: 'number', description: 'post with wait: give up after this many minutes (the item is closed). Omit to wait indefinitely.' },
            id: { type: 'string', description: 'get / close: the item.' },
            includeClosed: { type: 'boolean', description: 'list: the closed items too. Default false.' },
        },
    },
    execute: async (input) => JSON.stringify(await needsAttentionImpl(liveNeedsAttentionPorts(), input ?? {})),
};

export const NEEDS_ATTENTION_TOOLS = [NEEDS_ATTENTION_TOOL];

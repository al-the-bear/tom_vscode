/**
 * The Needs attention entry of a walk held at its end with open members (groupopen1; utils/groupOpenMembers.ts): it
 * lists each open member with the reason the walk passed it and offers **Accept with open members** — the entry
 * names them, so its click is the confirmation — and **Leave it held**. Only the user answers it: it is no gate,
 * and no deputy decides it.
 *
 * The answer is read while the entry is open (every 10 seconds, at most 30 days, in this window's process only).
 * The entry is closed when the hold ends by itself (the members done), or when it was answered.
 */

import * as os from 'os';

import { closeAttentionItem, postAttentionItem, readAttentionEntry } from './needsAttention';
import { openMemberText, type OpenMember } from '../utils/groupOpenMembers';
import { logQueue } from '../utils/queueLogger';

const POLL_MS = 10_000;
const MAX_WAIT_MS = 30 * 86_400_000;

/** The answers the entry offers. */
export const GROUP_OPEN_ACTIONS = { accept: 'group-open-accept', leave: 'group-open-leave' } as const;

/** What the entry shows and offers (pure). */
export function groupOpenAttention(input: { itemId: string; run: string; group: string; open: readonly OpenMember[] }): { title: string; text: string; actions: Array<{ id: string; label: string; kind: 'answer' }> } {
    return {
        title: `The walk ${input.itemId} holds at its end: ${input.group} has ${input.open.length} open member${input.open.length === 1 ? '' : 's'}`,
        text: [
            `The walk over ${input.group} (run ${input.run}) has nothing left it can send, but these members are neither completed nor cancelled:`,
            '',
            ...input.open.map((m) => `- ${openMemberText(m)}`),
            '',
            'It holds instead of finishing: no group end, nothing waiting for it is released. It goes on by itself once they are done, or once one of them can be sent again.',
            '',
            `**Accept with open members** finishes the walk anyway; the open members are written into the group's notes and the group stays open, so what waits for the group (its blocked_by, a later phase) still waits.`,
        ].join('\n'),
        actions: [
            { id: GROUP_OPEN_ACTIONS.accept, label: 'Accept with open members', kind: 'answer' },
            { id: GROUP_OPEN_ACTIONS.leave, label: 'Leave it held', kind: 'answer' },
        ],
    };
}

/** What an answer acts on (the queue manager passes itself). */
export interface GroupOpenQueue {
    acceptGroupOpen(id: string): { ok: boolean; reason?: string };
}

/** Post the entry for held item `itemId` and act on its answer. Answers the entry's id (undefined: not written). */
export function reportGroupOpen(input: { itemId: string; quest: string; run: string; group: string; open: readonly OpenMember[] }, queue: GroupOpenQueue): string | undefined {
    const entry = groupOpenAttention(input);
    const posted = postAttentionItem({
        title: entry.title, text: entry.text, mode: 'wait', actions: entry.actions,
        source: { host: os.hostname(), quest: input.quest, run: input.run, script: 'prompt queue (groupopen1)', pid: process.pid },
    });
    if (!posted.ok) {
        logQueue(`Item ${input.itemId}: the Needs attention entry for its open members could not be written: ${posted.error}`);
        return undefined;
    }
    const id = posted.item.id;
    const started = Date.now();
    const timer = setInterval(() => {
        const e = readAttentionEntry(id);
        if (!e || (e.closed && !e.answer) || Date.now() - started > MAX_WAIT_MS) { clearInterval(timer); return; }
        if (!e.answer) { return; }
        clearInterval(timer);
        if (e.answer.action === GROUP_OPEN_ACTIONS.accept) {
            const r = queue.acceptGroupOpen(input.itemId);
            logQueue(`Item ${input.itemId}: ${r.ok ? 'accepted with open members on the user\'s answer' : `the acceptance could not be applied: ${r.reason ?? 'no longer held'}`}`);
        }
        closeAttentionItem(id);
    }, POLL_MS);
    (timer as { unref?: () => void }).unref?.();
    return id;
}

/** Close the entry `id` (the hold ended by itself). */
export function closeGroupOpenAttention(id: string | undefined): void {
    if (id) { try { closeAttentionItem(id); } catch { /* gone already */ } }
}

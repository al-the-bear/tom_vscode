/**
 * `tomAi_readyForReload` (reloadready1) — the parking place of a reload round: while the window is being prepared
 * for a reload, a running prompt calls it instead of an ask, with a note of what it was doing and will do next.
 *
 * - **In a round** the call blocks, like `tomAi_askUser`: the prompt is marked parked in the window's round (the
 *   window is ready once every running prompt is parked or waiting), and the call is recorded as an open ask on its
 *   item, so the reload keeps the item and the call is run again after it (services/openAskRecord.ts).
 * - **After the reload** the call run again answers at once with the continuation (`reloaded`, the note): the item
 *   goes on in its session where it left off.
 * - **A cancel** answers the wait with `cancelled`: go on, nothing was reloaded.
 * - **Outside a round** it answers at once `notRequested` and does not block: it never pauses a prompt by accident.
 *
 * The round: services/reloadRound.ts; the queue's side: PromptQueueManager `parkForReload`.
 */

import { SharedToolDefinition } from './shared-tool-registry';
import { currentQueueItemId } from '../services/userWaits';
import { recordingAsk } from '../services/openAskRecord';
import { RELOAD_CANCELLED_TEXT, reloadContinueText } from '../services/reloadRound';

export interface ReadyForReloadInput {
    note?: string;
}

/** Where the calling prompt stands. */
export type ReadyForReloadSituation =
    | { kind: 'none' }
    | { kind: 'round' }
    | { kind: 'reloaded'; note?: string };

export interface ReadyForReloadPorts {
    queueItemId(): string | undefined;
    /** Whether a round is on for item `itemId`'s window, or the window was reloaded while it was parked. */
    situation(itemId: string | undefined): ReadyForReloadSituation;
    /** Mark item `itemId` parked with `note` and wait: answers how the wait ended. */
    park(itemId: string, note: string): Promise<'reloaded' | 'cancelled'>;
    /** Run `fn` recorded as the item's open call (it survives the reload). */
    recorded<T>(input: ReadyForReloadInput, fn: () => Promise<T>): Promise<T>;
}

const NOT_REQUESTED = 'No reload round is on in this window: there is nothing to park for. Go on with your work '
    + '(tomAi_readyForReload is only for the reload round, when a message asks you to call it).';

/** The tool's answer as the input and the ports say (see the module comment). */
export async function readyForReloadImpl(input: ReadyForReloadInput, ports: ReadyForReloadPorts): Promise<string> {
    const note = typeof input?.note === 'string' ? input.note.trim() : '';
    const itemId = ports.queueItemId();
    const at = ports.situation(itemId);
    if (at.kind === 'reloaded') {
        return JSON.stringify({ ok: true, outcome: 'reloaded', message: reloadContinueText(at.note ?? note) });
    }
    if (at.kind === 'none' || !itemId) {
        return JSON.stringify({ ok: true, notRequested: true, message: NOT_REQUESTED });
    }
    const end = await ports.recorded(input, () => ports.park(itemId, note));
    return end === 'cancelled'
        ? JSON.stringify({ ok: true, outcome: 'cancelled', message: RELOAD_CANCELLED_TEXT })
        : JSON.stringify({ ok: true, outcome: 'reloaded', message: reloadContinueText(note) });
}

/** The live ports: the queue (loaded lazily) and the open-ask record. */
export function liveReadyForReloadPorts(): ReadyForReloadPorts {
    const queue = (): import('../managers/promptQueueManager').PromptQueueManager | undefined => {
        try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded lazily: the queue pulls in the window
            const manager = (require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager')).PromptQueueManager;
            return manager.instance;
        } catch { return undefined; }
    };
    return {
        queueItemId: () => currentQueueItemId(),
        situation: (itemId) => queue()?.reloadRoundSituation(itemId) ?? { kind: 'none' },
        park: (itemId, note) => queue()?.parkForReload(itemId, note) ?? Promise.resolve('cancelled'),
        recorded: (input, fn) => recordingAsk('tomAi_readyForReload', input, fn),
    };
}

export const READY_FOR_RELOAD_DESCRIPTION =
    'The parking place of a reload round: when a message tells you the window is being prepared for a reload, finish '
    + 'the tool call in hand and call this INSTEAD of asking the user or starting anything long. `note`: what you were '
    + 'doing and what you will do next, in a line or two (shown to the user, and given back to you after the reload). '
    + 'BLOCKING like tomAi_askUser: the window is ready once every running prompt has called it; the call waits until '
    + 'the window has been reloaded and then answers `{outcome: "reloaded", message}` — continue where you left off. '
    + '`outcome: "cancelled"`: the user cancelled, go on. Outside a reload round it answers at once '
    + '`{notRequested: true}` and does not wait: never call it to pause on your own.';

export const READY_FOR_RELOAD_TOOL: SharedToolDefinition<ReadyForReloadInput> = {
    name: 'tomAi_readyForReload',
    displayName: 'Ready For Reload',
    description: READY_FOR_RELOAD_DESCRIPTION,
    tags: ['prompt-queue', 'wait', 'tom-ai-chat'],
    readOnly: true,
    inputSchema: {
        type: 'object',
        properties: {
            note: { type: 'string', description: 'What you were doing and what you will do next, in a line or two.' },
        },
    },
    execute: async (input) => readyForReloadImpl(input ?? {}, liveReadyForReloadPorts()),
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const READY_FOR_RELOAD_TOOLS: SharedToolDefinition<any>[] = [READY_FOR_RELOAD_TOOL];

/* eslint-disable @typescript-eslint/no-require-imports -- the queue manager is loaded on use */
/**
 * Queuing into a paused run asks whether to start it (pausedrun1). Every place a person queues a prompt or a todo — the
 * chat panel's Save to Queue, Queue on top, Queue next and its person-icon buttons, a Send through a chat-prompt
 * process, the busy-session choice Run next / Run after, every send-prompt button (handlers/queueTargetPicker.ts
 * `queuePromptInQuest`: the Q&A editor, Needs attention, an ask's prompt buttons), the todo panels' queue buttons
 * (`queueTodoWithFlow`), the queue editor's Add — calls {@link offerStartPausedRun} once the item is queued:
 *
 * - **A paused run** (its auto-send off, no silence, no hold): *Run `<run>` is paused. Start it?* — **Start the run**
 *   (the first answer: auto-send on, the queue goes on, the new item in its place), **Send just this one** (the item is
 *   sent now, as the queue editor's Send now; the run stays paused), **Leave it paused** (the item waits).
 * - **A silenced workspace**: no start; the question says it is silenced, by whom and since when, and offers **Lift
 *   silence** (the runs it paused come back on) or leaving it.
 * - **A run held by a process** (an item of the run held at a process point — a release phase hold, a lease wait, ... —
 *   or a process item sending in the lane): the hold is named and nothing that would bypass it is offered.
 * - **A run not paused**: nothing is asked.
 *
 * Asked without blocking the queuing: a VS Code notification with buttons (not modal), or the page host's picker when
 * the queuing came from a page (the phone: its picker). The per-run "always start" choice is not offered: the run's
 * queue settings have no place for it yet (the todo's notes say so).
 *
 * The verdict is pure ({@link pausedRunVerdict}); the queue and the asking go through {@link PausedRunPorts}, so the
 * tests stand in. Tested in `__tests__/pausedRunOffer.test.ts`.
 */

import type { PickerPort } from '../utils/pageHost';

/** What the offer needs of the queue. */
export interface PausedRunQueue {
    runQueueSettings(run: string): { autoSend: boolean };
    readonly silence: { by?: 'command'; quest: string; run: string; itemId: string; since: string } | undefined;
    readonly items: ReadonlyArray<{ id: string; status: string; run?: string; processRun?: { run?: string }; originalText?: string; process?: { id: string; todo: string }; processHold?: { kind: string; text: string } }>;
    setRunAutoSend(run: string, on: boolean, source: string): void;
    sendNow(id: string): Promise<void>;
    liftSilence(opts: { by?: string }): { runs: number; staged: number };
}

/** What the run is, as far as the offer goes. */
export type PausedRunVerdict =
    | { kind: 'none' }
    | { kind: 'paused'; run: string }
    | { kind: 'silenced'; run: string; by: string; since: string }
    | { kind: 'held'; run: string; holds: string[] };

/** The run an item belongs to (its process run first), as the queue's lanes read it. */
function runOf(item: { run?: string; processRun?: { run?: string } }): string {
    return item.processRun?.run || item.run || 'default';
}

/** Who silenced the workspace, in words. */
export function silencedBy(s: NonNullable<PausedRunQueue['silence']>): string {
    return s.by === 'command'
        ? 'with the command @T: Silence the Workspace'
        : `by the silence control item ${s.itemId}${s.run ? ` of run ${s.run}` : ''}${s.quest ? ` (quest ${s.quest})` : ''}`;
}

/** The holds of `run` other than item `itemId`: items held at a process point, a process item sending in the lane. */
export function runHolds(queue: Pick<PausedRunQueue, 'items'>, run: string, itemId: string): string[] {
    const out: string[] = [];
    for (const i of queue.items) {
        if (i.id === itemId || runOf(i) !== run) { continue; }
        const what = (i.originalText ?? '').replace(/\s+/g, ' ').trim().slice(0, 50) || i.id;
        if (i.processHold) { out.push(`${i.process ? `the process ${i.process.id} on ${i.process.todo}` : `the item "${what}"`} holds at a ${i.processHold.kind}: ${i.processHold.text}`); continue; }
        if (i.process && i.status === 'sending') { out.push(`the process ${i.process.id} on ${i.process.todo} runs in the lane`); }
    }
    return out;
}

/** What the run is for item `itemId` just queued into `run` (see the module comment). */
export function pausedRunVerdict(queue: Pick<PausedRunQueue, 'runQueueSettings' | 'silence' | 'items'>, run: string, itemId: string): PausedRunVerdict {
    if (queue.silence) { return { kind: 'silenced', run, by: silencedBy(queue.silence), since: queue.silence.since }; }
    if (queue.runQueueSettings(run).autoSend) { return { kind: 'none' }; }
    const holds = runHolds(queue, run, itemId);
    return holds.length ? { kind: 'held', run, holds } : { kind: 'paused', run };
}

/** The answers of the question, by id; the first is preselected. */
export const PAUSED_RUN_ANSWERS = {
    start: 'Start the run',
    sendOne: 'Send just this one',
    leave: 'Leave it paused',
    lift: 'Lift silence',
    leaveSilenced: 'Leave it silenced',
} as const;
export type PausedRunAnswer = keyof typeof PAUSED_RUN_ANSWERS;

/** The question of a verdict: its text and its answers in order (none for a held run: it is only told). */
export function pausedRunQuestion(v: Exclude<PausedRunVerdict, { kind: 'none' }>): { text: string; answers: PausedRunAnswer[] } {
    switch (v.kind) {
        case 'paused':
            return { text: `Run ${v.run} is paused. Start it? The prompt you queued waits until the run goes on.`, answers: ['start', 'sendOne', 'leave'] };
        case 'silenced':
            return { text: `The workspace is silenced (${v.by}, since ${v.since}): run ${v.run} and every other run stay paused, so the prompt you queued waits. Lift the silence?`, answers: ['lift', 'leaveSilenced'] };
        case 'held':
            return { text: `Run ${v.run} is paused and held by a process: ${v.holds.join('; ')}. The prompt you queued waits behind it; the hold ends where the process goes on.`, answers: [] };
    }
}

/** How the offer asks, and what it does with the answer. */
export interface PausedRunPorts {
    queue: PausedRunQueue;
    /** Ask `text` with the answers (labels); the chosen label, or undefined when dismissed. */
    ask(text: string, labels: string[]): Promise<string | undefined>;
    /** Tell `text` (a held run). */
    tell(text: string): void;
}

/** What the offer did. */
export type PausedRunOutcome = 'none' | 'started' | 'sentOne' | 'left' | 'lifted' | 'held';

/** Ask about item `itemId` just queued into `run` and carry out the answer (see the module comment). */
export async function resolvePausedRun(ports: PausedRunPorts, run: string, itemId: string): Promise<PausedRunOutcome> {
    const v = pausedRunVerdict(ports.queue, run, itemId);
    if (v.kind === 'none') { return 'none'; }
    const q = pausedRunQuestion(v);
    if (!q.answers.length) { ports.tell(q.text); return 'held'; }
    const label = await ports.ask(q.text, q.answers.map((a) => PAUSED_RUN_ANSWERS[a]));
    const answer = q.answers.find((a) => PAUSED_RUN_ANSWERS[a] === label);
    switch (answer) {
        case 'start':
            ports.queue.setRunAutoSend(run, true, 'queued into a paused run: Start the run');
            return 'started';
        case 'sendOne':
            await ports.queue.sendNow(itemId);
            return 'sentOne';
        case 'lift':
            ports.queue.liftSilence({ by: 'queued into a silenced run: Lift silence' });
            return 'lifted';
        default:
            return 'left';
    }
}

/** The ports of a place: the queue, and a page host's picker (the phone) or VS Code's notification. */
export function pausedRunPortsFor(port?: PickerPort): PausedRunPorts {
    const queue = (require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager')).PromptQueueManager.instance as unknown as PausedRunQueue;
    if (port) {
        return {
            queue,
            ask: async (text, labels) => (await port.pick<string>({ title: text, items: labels.map((label, i) => ({ label, value: label, ...(i === 0 ? { active: true } : {}) })) }))?.value,
            tell: (text) => { void port.pick<string>({ title: text, items: [{ label: 'OK', value: 'OK', active: true }] }); },
        };
    }
    const vscode = require('vscode') as typeof import('vscode');
    return {
        queue,
        ask: async (text, labels) => vscode.window.showInformationMessage(text, ...labels),
        tell: (text) => { void vscode.window.showInformationMessage(text); },
    };
}

/** How the places call the offer; a test stands in to see which place asked about which run and item. */
export type PausedRunOffer = (run: string, itemId: string, port?: PickerPort) => Promise<PausedRunOutcome>;

const liveOffer: PausedRunOffer = (run, itemId, port) => resolvePausedRun(pausedRunPortsFor(port), run, itemId);
let offer: PausedRunOffer = liveOffer;

/**
 * Offer to start `run` for item `itemId` just queued there (see the module comment). Never throws: a failing offer is
 * logged and the item stays queued.
 */
export function offerStartPausedRun(run: string, itemId: string, port?: PickerPort): Promise<PausedRunOutcome> {
    return offer(run, itemId, port).catch((e: Error) => {
        try { (require('../utils/queueLogger') as typeof import('../utils/queueLogger')).logQueue(`Paused-run offer for ${itemId} in run ${run} failed: ${e.message}`); } catch { /* no log */ }
        return 'none' as const;
    });
}

/** Test seam: how the offer is made; undefined restores the live one. */
export function setPausedRunOfferForTests(fn: PausedRunOffer | undefined): void {
    offer = fn ?? liveOffer;
}

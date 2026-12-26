/**
 * Proceed, one flow (the idea remote_control, part-queue, Decisions DP-part-queue-2 and -3): the checks the PROCESS
 * view runs before it queues a step's prompt, behind a page host, so the PROCESS view, the queue editor's run bar at
 * the desk and on a phone ask and tell the same things.
 *
 * - **The step still running:** refused, "The step is still running — N item(s) left in the queue; the process moves
 *   to … when they are done."
 * - **An item of the step failed:** Repeat the step / Move on (…) / Cancel — at the desk the modal warning the PROCESS
 *   view always showed, on a phone a pick.
 * - **A decision position:** at the desk the Decide… dialog (with Grill me and Explain a decision); on a phone the
 *   decision's options as a pick, the one tapped taken as Decide… takes it.
 * - **The user's own step** (a review, a user action): its confirmation ("User action: …", the detail ending "By
 *   confirming, I hereby confirm that I have done it") through the host — the phone confirms it as the desk does; only
 *   then is the step moved (`confirmProcessAction` with `confirmed`).
 * - **Otherwise:** the PROCESS view opens the action page (custom instructions before the prompt is queued); the run
 *   bar queues the step's prompt and its marker at once ("<label> queued").
 *
 * The process store and the queue come in as {@link ProceedFlowDeps}; {@link liveProceedFlowDeps} wires them.
 */

import * as vscode from 'vscode';

import type { PageHost } from '../utils/pageHost';
import type { UserActionConfirmation } from '../utils/processActionPrompt';

/** A move's result, as the process service answers it. */
export type ProceedMoveResult = { ok: true; queued: boolean; label: string } | { ok: false; error: string };

/** What the flow reads and moves, on run `run`. */
export interface ProceedFlowDeps {
    /** The running step of the run, when one is (its items left, whether one failed, where it moves). */
    stepRun(run: string): { left: number; held: boolean; move: { label: string; to: string } } | undefined;
    /** Repeat a failed step: its marker goes, Proceed queues its prompt again. */
    dropHeldStep(run: string): Promise<void>;
    /** Move on past a failed step: its marker's move is made now. */
    moveOnFromHeldStep(run: string): Promise<ProceedMoveResult>;
    /** The options of the decision the run is at; undefined when at none. */
    decisionOptions(run: string): string[] | undefined;
    /** Take a decision's option (a phone's pick). */
    takeDecision(label: string, run: string): Promise<ProceedMoveResult>;
    /** The Decide… dialog at the desk; undefined when dismissed. */
    decideAtDesk(run: string): Promise<ProceedMoveResult | undefined>;
    /** The confirmation of the user's own step the run is at; null at any other position. */
    userStep(run: string): UserActionConfirmation | null;
    /** Proceed now: the step's prompt and its marker queued (a user step moved, with `confirmed`). */
    proceed(run: string, confirmed: boolean): Promise<ProceedMoveResult>;
    /** The PROCESS view's action page (custom instructions) for a plain step. */
    openActionPage?(run: string): void;
    /** The desk's modal warning with buttons (the failed step's question); a phone gets a pick instead. */
    deskChoice?(message: string, detail: string, buttons: string[]): Promise<string | undefined>;
}

/** How a plain step is proceeded: the action page (the PROCESS view) or queued at once (the run bar). */
export type ProceedPlainStep = 'actionPage' | 'queue';

/** What the flow did: moved or queued (`text` for people), nothing (cancelled, or the step still runs), or refused. */
export type ProceedFlowOutcome = { ok: true; text?: string } | { ok: false; error: string } | { cancelled: true; text?: string };

/** The failed step's question, at the desk as the modal it always was, on a phone as a pick. */
async function failedStepChoice(host: PageHost, deps: ProceedFlowDeps, repeat: string, moveOn: string, to: string): Promise<string | undefined> {
    const detail = `Repeat the step queues its prompt again; Move on goes to ${to} as if the step had finished.`;
    if (host.origin.kind === 'vscode' && deps.deskChoice) {
        return deps.deskChoice('An item of this step failed — see the queue.', detail, [repeat, moveOn]);
    }
    const row = await host.pick<string>({
        title: 'An item of this step failed — see the queue.',
        placeholder: detail,
        items: [{ label: repeat, value: repeat }, { label: moveOn, value: moveOn }, { label: 'Cancel', value: 'cancel' }],
    });
    return row?.value === 'cancel' ? undefined : row?.value;
}

/** Proceed run `run`, asking and telling through `host` (see the module comment). */
export async function proceedWithHost(run: string, host: PageHost, deps: ProceedFlowDeps, plain: ProceedPlainStep): Promise<ProceedFlowOutcome> {
    const step = deps.stepRun(run);
    if (step && !step.held) {
        const text = `The step is still running — ${step.left} item(s) left in the queue; the process moves to ${step.move.to} when they are done.`;
        host.notify('info', text);
        return { cancelled: true, text };
    }
    if (step) {
        const repeat = 'Repeat the step';
        const moveOn = `Move on (${step.move.label})`;
        const picked = await failedStepChoice(host, deps, repeat, moveOn, step.move.to);
        if (picked === moveOn) {
            const moved = await deps.moveOnFromHeldStep(run);
            return moved.ok ? { ok: true, text: moved.label } : moved;
        }
        if (picked !== repeat) { return { cancelled: true }; }
        await deps.dropHeldStep(run);
    }
    // A decision runs nothing: the user picks how the process goes on.
    const options = deps.decisionOptions(run);
    if (options) {
        if (host.origin.kind === 'vscode') {
            const decided = await deps.decideAtDesk(run);
            if (!decided) { return { cancelled: true }; }
            return decided.ok ? { ok: true, text: decided.label } : decided;
        }
        const row = await host.pick<string>({ title: 'This is a decision: how does the process go on?', items: options.map((o) => ({ label: o, value: o })) });
        if (!row?.value) { return { cancelled: true }; }
        const taken = await deps.takeDecision(row.value, run);
        return taken.ok ? { ok: true, text: `Decided: ${row.value}` } : taken;
    }
    // A user action runs no prompt: the user confirms it is done.
    const ask = deps.userStep(run);
    if (ask) {
        const yes = await host.confirm({ title: ask.message, text: ask.detail, confirmLabel: ask.confirm });
        if (!yes) { return { cancelled: true }; }
        const moved = await deps.proceed(run, true);
        return moved.ok ? { ok: true, text: moved.label } : moved;
    }
    if (plain === 'actionPage' && deps.openActionPage) {
        deps.openActionPage(run);
        return { ok: true };
    }
    const queued = await deps.proceed(run, false);
    if (!queued.ok) { return queued; }
    const text = queued.queued ? `${queued.label} queued` : queued.label;
    host.notify('status', text);
    return { ok: true, text };
}

/** The live collaborators: the process store and service on run `run`, the desk's dialogs. */
export function liveProceedFlowDeps(context: vscode.ExtensionContext | undefined): ProceedFlowDeps {
    // Loaded on first use: the process service pulls in the queue and the stores.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const service = (): typeof import('../services/processActionService') => require('../services/processActionService') as typeof import('../services/processActionService');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const stores = (): typeof import('../managers/processStateStore') => require('../managers/processStateStore') as typeof import('../managers/processStateStore');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const queues = (): typeof import('../managers/promptQueueManager') => require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const prompts = (): typeof import('../utils/processActionPrompt') => require('../utils/processActionPrompt') as typeof import('../utils/processActionPrompt');
    const store = () => stores().ProcessStateStore.instance;
    return {
        stepRun: (run) => {
            const s = store();
            if (!s) { return undefined; }
            const r = service().inRun(s, run, () => queues().PromptQueueManager.instance.stepRunProgress(s.activeQuest, s.levelIndex, s.currentRun, s.markerScope));
            return r ? { left: r.left, held: r.held, move: { label: r.move.label, to: r.move.to } } : undefined;
        },
        dropHeldStep: (run) => service().dropHeldStep(run),
        moveOnFromHeldStep: (run) => service().moveOnFromHeldStep(run),
        decisionOptions: (run) => {
            const labels = service().decisionOptionLabels(run);
            return labels.length ? labels : undefined;
        },
        takeDecision: (label, run) => service().takeDecisionOption(label, run, { notify: false }),
        decideAtDesk: async (run) => {
            const { result } = await service().decideInDialog(context, run);
            return result;
        },
        userStep: (run) => {
            const s = store();
            if (!s) { return null; }
            return service().inRun(s, run, () => {
                const def = s.currentDefinition();
                return def ? prompts().userActionConfirmation(def, s.state) : null;
            }) ?? null;
        },
        proceed: (run, confirmed) => service().confirmProcessAction('proceed', undefined, '', undefined, undefined, run, { confirmed }),
        deskChoice: async (message, detail, buttons) => vscode.window.showWarningMessage(message, { modal: true, detail }, ...buttons),
    };
}

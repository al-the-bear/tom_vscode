/**
 * The warnings on manual queuing, live (collab_execution 02_cex2; the rule: utils/manualQueueWarning.ts).
 *
 * - **The hooks** later parts fill ({@link setQueueWarningHooks}): whether a release run's process item runs, which
 *   process a run follows. Unset, those warnings never fire.
 * - **The confirmer** a panel shows (**Queue anyway** / **Cancel**): the activation registers VS Code's modal
 *   ({@link setManualQueueConfirmer}); {@link confirmManualQueue} answers true when there is no warning or the user
 *   chose Queue anyway.
 *
 * vscode-free.
 */

import { manualQueueWarning, type QueueWarning, type QueueWarningHooks, type QueueWarningInput } from '../utils/manualQueueWarning';

let hooks: QueueWarningHooks = {};

/** Fill in hooks (a later part: release runs, processes); a key given replaces the one before. */
export function setQueueWarningHooks(next: QueueWarningHooks): void {
    hooks = { ...hooks, ...next };
}

/** Forget every hook (tests). */
export function resetQueueWarningHooks(): void {
    hooks = {};
}

/** The warning queuing `input` gets now, with the hooks registered. */
export function liveQueueWarning(input: QueueWarningInput): QueueWarning | undefined {
    return manualQueueWarning(input, hooks);
}

/** Asks the user: true = Queue anyway. */
export type ManualQueueConfirmer = (warning: QueueWarning, input: QueueWarningInput) => Promise<boolean>;

let confirmer: ManualQueueConfirmer | undefined;

/** Register how a panel asks (the activation: VS Code's modal); undefined unregisters. */
export function setManualQueueConfirmer(fn: ManualQueueConfirmer | undefined): void {
    confirmer = fn;
}

/** Whether to queue `input`: no warning, or the user chose Queue anyway. Without a confirmer a warning cancels. */
export async function confirmManualQueue(input: QueueWarningInput): Promise<boolean> {
    const warning = liveQueueWarning(input);
    if (!warning) { return true; }
    return confirmer ? confirmer(warning, input) : false;
}

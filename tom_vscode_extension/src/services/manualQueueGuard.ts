/**
 * The warnings on manual queuing, live (collab_execution 02_cex2; the rule: utils/manualQueueWarning.ts).
 *
 * - **The hooks** later parts fill ({@link setQueueWarningHooks}): whether a release run's process item runs, which
 *   process a run follows. Unset, those warnings never fire.
 * - **The confirmer** a panel shows (**Queue anyway** / **Cancel**): the activation registers VS Code's modal
 *   ({@link setManualQueueConfirmer}); {@link confirmManualQueue} answers true when there is no warning or the user
 *   chose Queue anyway. A flow serving a page host passes its own (`confirmer`, {@link manualQueueConfirmerOf}: the
 *   page host's confirmation with the same texts).
 *
 * vscode-free.
 */

import type { PageConfirmRequest } from '../utils/pageHost';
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

/** The confirming button and the explanation the warning is asked with. */
export const MANUAL_QUEUE_CONFIRM_LABEL = 'Queue anyway';
export const MANUAL_QUEUE_CONFIRM_DETAIL = 'Queue anyway queues it as asked; Cancel queues nothing.';

/** A confirmer asking through `confirm` (VS Code's modal, a page host's confirmation): the warning, Queue anyway / Cancel. */
export function manualQueueConfirmerOf(confirm: (request: PageConfirmRequest) => Promise<boolean>): ManualQueueConfirmer {
    return (warning) => confirm({ title: warning.message, text: MANUAL_QUEUE_CONFIRM_DETAIL, confirmLabel: MANUAL_QUEUE_CONFIRM_LABEL });
}

/**
 * Whether to queue despite `warning`, a warning of another rule (the cross-quest check, xqref1): asked like
 * {@link confirmManualQueue} — through `confirm` when given, else the registered confirmer; without either it cancels.
 */
export async function confirmQueueWarning(warning: QueueWarning, input: QueueWarningInput, confirm?: ManualQueueConfirmer): Promise<boolean> {
    const ask = confirm ?? confirmer;
    return ask ? ask(warning, input) : false;
}

/**
 * Whether to queue `input`: no warning, or the user chose Queue anyway — asked through `confirm` when given (a page
 * host's), else the registered confirmer. Without either a warning cancels.
 */
export async function confirmManualQueue(input: QueueWarningInput, confirm?: ManualQueueConfirmer): Promise<boolean> {
    const warning = liveQueueWarning(input);
    if (!warning) { return true; }
    const ask = confirm ?? confirmer;
    return ask ? ask(warning, input) : false;
}

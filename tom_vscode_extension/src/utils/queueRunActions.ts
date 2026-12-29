/**
 * Which of the run controls a run offers (the idea remote_control, part-queue): Pause, Resume, Proceed and Resend,
 * read from the run's activity entry as every window publishes it (utils/runActivity.ts). The queue editor's run bar,
 * the remote run list without the relay and the Start Page's run chips show the same buttons.
 *
 * - **Pause**: a run whose sending is on — not switched off (`paused`), not paused or interrupted (a running item
 *   finishes).
 * - **Resume**: a run whose sending is switched off, whatever its state shows (one waiting for the user or finishing
 *   its item is paused all the same), or one held by an interrupt (the held turn released, the interrupted item sent again).
 * - **Proceed**: a run that follows a process — never the default run (it runs none) and never a release lane (its
 *   process is driven by its process item; Proceed is refused there as at the desk).
 * - **Resend**: a run with a failed item (`failed`), named in the button's title.
 *
 * Pure: no `vscode`, no `fs`.
 */

import { DEFAULT_RUN, normalizeRun, parseReleaseRunName } from './processRuns';
import type { RunActivityEntry } from './runActivity';

/** A run control. */
export type QueueRunAction = 'pause' | 'resume' | 'proceed' | 'resend';

/** A button of the run bar or the run list. */
export interface QueueRunActionButton {
    action: QueueRunAction;
    label: string;
    /** A line on the button (what it acts on). */
    title: string;
    /** A failed item to resend. */
    itemId?: string;
}

/** What a run's entry needs to say for its buttons. */
export type QueueRunActionInput = Pick<RunActivityEntry, 'run' | 'state'> & Partial<Pick<RunActivityEntry, 'process' | 'position' | 'failed' | 'busy' | 'paused'>>;

/** The run controls `entry` offers, in the bar's order: Pause or Resume, Proceed, Resend. */
export function queueRunActions(entry: QueueRunActionInput): QueueRunActionButton[] {
    const out: QueueRunActionButton[] = [];
    const run = normalizeRun(entry.run);
    if (entry.paused || entry.state === 'paused' || entry.state === 'interrupted') {
        out.push({ action: 'resume', label: 'Resume', title: entry.state === 'interrupted' ? `Resume run ${run}: the held turn goes on` : `Resume run ${run}: its sending on again` });
    } else {
        out.push({ action: 'pause', label: 'Pause', title: entry.busy ? `Pause run ${run}: the item sending now finishes first` : `Pause run ${run}: its sending off` });
    }
    if (entry.process && run !== DEFAULT_RUN && !parseReleaseRunName(run)) {
        out.push({ action: 'proceed', label: 'Proceed', title: `Proceed run ${run}${entry.position ? ` at ${entry.position}` : ''}` });
    }
    if (entry.failed) {
        out.push({ action: 'resend', label: 'Resend', title: `Resend the failed item: ${entry.failed.title}${entry.failed.reason ? ` (${entry.failed.reason})` : ''}`, itemId: entry.failed.item });
    }
    return out;
}

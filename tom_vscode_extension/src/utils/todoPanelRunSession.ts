/**
 * What the todo panel keeps between its sends and queue adds (vscimpb139): the
 * last queue target and the last direct-send target of each panel instance —
 * the "Last: …" entry of the queue-target flow (utils/todoQueueTarget.ts) —,
 * the Done notification toggle of each quest (off unless turned on), and the
 * Next and Fresh toggles of the window's todo panels. The panel picks no run and
 * no session of its own: every queue button asks quest → run → free session
 * (next or end is the Next toggle), a direct send a free session.
 *
 * Pure (no vscode, no fs).
 */

import type { TodoQueuePosition, TodoQueueTarget, TodoSendTarget } from './todoQueueTarget';

/** The workspaceState key of the panel's Done notification toggle in a quest (unset: off). */
export function todoPanelDoneNotificationKey(quest: string): string {
    return `tomAi.todoPanel.doneNotification.${quest || '(none)'}`;
}

/**
 * The toggle as it acts (vscimpb146): on only when turned on and a done-notification template is set — without
 * a template the box is disabled, and an older build's stored `false` and unset both read as off.
 */
export function todoPanelDoneNotificationOn(stored: unknown, templateSet = true): boolean {
    return stored === true && templateSet;
}

/**
 * The workspaceState key of the panel's queue-place switch (vscimpb181): `end` (unset), `top` or `next` — where every
 * queue button of the todo panels queues. One state for every todo panel of the window. The old Next toggle stored
 * `true`, read as `next`.
 */
export const TODO_PANEL_QUEUE_NEXT_KEY = 'tomAi.todoPanel.queueNext';

/**
 * The workspaceState key of the panel's Fresh toggle: on, a todo the panel queues or sends runs in a new one-prompt
 * session based on the session picked (as the ANTHROPIC/LLM panel's Fresh). One state for every todo panel.
 */
export const TODO_PANEL_FRESH_KEY = 'tomAi.todoPanel.fresh';

/** Where the queue buttons queue: the stored place of the switch (`true`, the old Next toggle, is `next`); else the end. */
export function todoPanelQueuePosition(stored: unknown): TodoQueuePosition {
    if (stored === true || stored === 'next') { return 'next'; }
    return stored === 'top' ? 'top' : 'end';
}

/** The place after `p` on a click of the switch: end → top → next → end. */
export function nextQueuePlace(p: TodoQueuePosition): TodoQueuePosition {
    return p === 'end' ? 'top' : p === 'top' ? 'next' : 'end';
}

/** What the switch stores for `p`: nothing for the end (the default), else the place's name. */
export function storedQueuePlace(p: TodoQueuePosition): TodoQueuePosition | undefined {
    return p === 'end' ? undefined : p;
}

/** The workspaceState key of a panel instance's last queue target. */
export function todoPanelLastQueueTargetKey(instance: string): string {
    return `tomAi.todoPanel.lastQueueTarget.${instance || 'panel'}`;
}

/** The workspaceState key of a panel instance's last direct-send target. */
export function todoPanelLastSendTargetKey(instance: string): string {
    return `tomAi.todoPanel.lastSendTarget.${instance || 'panel'}`;
}

/** A stored last queue target, checked: undefined for anything that is not one. */
export function storedQueueTarget(raw: unknown): TodoQueueTarget | undefined {
    if (!raw || typeof raw !== 'object') { return undefined; }
    const r = raw as Record<string, unknown>;
    if (typeof r.quest !== 'string' || !r.quest || typeof r.run !== 'string' || !r.run) { return undefined; }
    const position: TodoQueuePosition = r.position === 'next' || r.position === 'top' ? r.position : 'end';
    return {
        quest: r.quest,
        run: r.run,
        ...(typeof r.session === 'string' && r.session ? { session: r.session } : {}),
        ...(r.newSession === true ? { newSession: true } : {}),
        position,
    };
}

/** A stored last direct-send target, checked. */
export function storedSendTarget(raw: unknown): TodoSendTarget | undefined {
    if (!raw || typeof raw !== 'object') { return undefined; }
    const r = raw as Record<string, unknown>;
    return typeof r.run === 'string' && r.run && typeof r.session === 'string' && r.session ? { run: r.run, session: r.session } : undefined;
}

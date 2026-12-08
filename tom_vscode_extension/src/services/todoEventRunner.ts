/**
 * Carries out a todo's raised events (utils/todoEvents.ts) and routes the failure event: the writes and sends go
 * through ports the activation installs (handlers/todoOnDoneLive.ts), so this module runs without VS Code in tests.
 */

import { failedTransition, planTodoEvents, raisedEvents, type EventPlan, type EventTodo } from '../utils/todoEvents';

export interface TodoEventPorts {
    /** The run a write happens in (the walk's item, else the window's). */
    currentRun(): string;
    /** Set `quest`/`id` free, as `on_done`'s unblock does (only a waiting todo changes). */
    unblock(quest: string, id: string): void;
    /** Queue `text` next in `quest` / `run` (this window's queue, or the quest's inbox). */
    send(quest: string, run: string, text: string): void | Promise<void>;
    /**
     * Route the failure event of `quest`/`todo`: to the release's `release_master` once the release routing exists
     * (release_cycles 02b_rcy6), to the quest's user until then.
     */
    routeFailed(quest: string, todo: EventTodo): void;
    log(line: string): void;
}

let ports: TodoEventPorts | undefined;

export function setTodoEventPorts(p: TodoEventPorts | undefined): void { ports = p; }

/** Raise the events a write from `before` to `after` raises, and route a failure; answers the plan (for tests). */
export function raiseTodoEvents(quest: string, before: EventTodo, after: EventTodo): EventPlan | undefined {
    if (!ports) { return undefined; }
    const p = ports;
    if (failedTransition(before, after)) {
        try { p.routeFailed(quest, after); } catch (e) { p.log(`[events] routing the failure of ${quest}/${after.id} failed: ${(e as Error).message}`); }
    }
    const raised = raisedEvents(before, after);
    if (!raised.length) { return undefined; }
    const plan = planTodoEvents(quest, p.currentRun(), after, raised);
    for (const [q, id] of plan.unblock) {
        try { p.unblock(q, id); } catch (e) { p.log(`[events] unblock ${q}/${id} failed: ${(e as Error).message}`); }
    }
    for (const s of plan.sends) {
        void Promise.resolve(p.send(s.quest, s.run, s.text)).catch((e) => p.log(`[events] send to ${s.quest}/${s.run} failed: ${(e as Error).message}`));
    }
    for (const n of plan.notes) { p.log(`[events] ${n}`); }
    p.log(`[events] ${quest}/${after.id}: ${raised.length} event(s) raised`);
    return plan;
}

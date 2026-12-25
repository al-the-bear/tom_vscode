/**
 * Carries out a todo's raised events (utils/todoEvents.ts) and routes them: an event that names its own quest and run
 * is queued there; one that names no target, and the failure event, go where the release routing sends them
 * (utils/releaseEventRouting.ts) — an event item for the `release_master` of the todo's release, else the quest
 * master; `dependency_update` goes to the release that owns the dependency change (services/dependencyEvents.ts). The
 * writes and sends go through ports the activation installs (handlers/todoOnDoneLive.ts), so this module
 * runs without VS Code in tests.
 */

import { describeTrigger, failedEventText, failedTransition, planTodoEvents, raisedEvents, releaseFollowEvents, type EventPlan, type EventTodo } from '../utils/todoEvents';
import { routedEventText, type RouteTarget } from '../utils/releaseEventRouting';
import { emitNotifications, type NotificationDraft } from './notificationLog';
import { followEventDrafts } from './releaseNotifications';
import { queueDependencyUpdate } from './dependencyEvents';

export interface TodoEventPorts {
    /** The run a write happens in (the walk's item, else the window's). */
    currentRun(): string;
    /** Set `quest`/`id` free, as `on_done`'s unblock does (only a waiting todo changes). */
    unblock(quest: string, id: string): void;
    /** Queue `text` next in `quest` / `run` (this window's queue, or the quest's inbox). */
    send(quest: string, run: string, text: string): void | Promise<void>;
    /** Where an event about `quest`/`id` goes (utils/releaseEventRouting.ts `routeEvent`). */
    route(quest: string, id: string): RouteTarget[];
    /**
     * An event item for `target` (at the front of its lane; through the quest's inbox when no window of its quest is
     * open); events of one release waiting for one run are joined into one item.
     */
    sendEvent(target: RouteTarget, text: string, data: Record<string, unknown>): void | Promise<void>;
    log(line: string): void;
    /** The release events for USER NOTIFICATIONS (10_rcy10); default: the notification log. */
    notify?(drafts: NotificationDraft[]): void;
}

let ports: TodoEventPorts | undefined;

export function setTodoEventPorts(p: TodoEventPorts | undefined): void { ports = p; }

/** Route the event `text` about `quest`/`todo` and send it to each target; answers the targets. */
function sendRouted(p: TodoEventPorts, quest: string, todo: EventTodo, text: string, what: string): RouteTarget[] {
    const targets = p.route(quest, todo.id);
    for (const t of targets) {
        const data = { todo: `${quest}/${todo.id}`, event: what, category: t.category, ...(t.release ? { release: t.release } : {}) };
        void Promise.resolve(p.sendEvent(t, routedEventText(t, text), data))
            .catch((e) => p.log(`[events] the event of ${quest}/${todo.id} to ${t.quest}/${t.run} failed: ${(e as Error).message}`));
    }
    p.log(`[events] ${quest}/${todo.id} ${what}: to ${targets.map((t) => `${t.quest}/${t.run}`).join(', ')}`);
    return targets;
}

/** Raise the events a write from `before` to `after` raises, and route a failure; answers the plan (for tests). */
export function raiseTodoEvents(quest: string, before: EventTodo, after: EventTodo): EventPlan | undefined {
    if (!ports) { return undefined; }
    const p = ports;
    if (failedTransition(before, after)) {
        try { sendRouted(p, quest, after, failedEventText(quest, after, before.status), 'failed'); } catch (e) {
            p.log(`[events] routing the failure of ${quest}/${after.id} failed: ${(e as Error).message}`);
        }
    }
    // The release's own events (09_cex2): only to a release's coordinator, never to the quest master of a todo of no release.
    const follow = releaseFollowEvents(quest, before, after);
    if (follow.length) {
        // USER NOTIFICATIONS: a provider's change of a dependency todo, a flow status a release follows (10_rcy10).
        try {
            const drafts = followEventDrafts(quest, { id: after.id, ...(after.title ? { title: after.title } : {}) },
                follow.map((e) => ({ kind: e.kind, trigger: describeTrigger(e.trigger) })), p.route(quest, after.id));
            if (drafts.length) { (p.notify ?? emitNotifications)(drafts); }
        } catch (err) { p.log(`[events] the release notifications of ${quest}/${after.id} failed: ${(err as Error).message}`); }
    }
    for (const e of follow) {
        try {
            for (const t of p.route(quest, after.id).filter((x) => x.release)) {
                const data = { todo: `${quest}/${after.id}`, event: e.kind, category: t.category, release: t.release };
                void Promise.resolve(p.sendEvent(t, routedEventText(t, e.text), data))
                    .catch((err) => p.log(`[events] the ${e.kind} event of ${quest}/${after.id} to ${t.quest}/${t.run} failed: ${(err as Error).message}`));
            }
        } catch (err) { p.log(`[events] routing the ${e.kind} event of ${quest}/${after.id} failed: ${(err as Error).message}`); }
    }
    const raised = raisedEvents(before, after);
    if (!raised.length) { return undefined; }
    const plan = planTodoEvents(quest, p.currentRun(), after, raised);
    for (const [q, id] of plan.unblock) {
        try { p.unblock(q, id); } catch (e) { p.log(`[events] unblock ${q}/${id} failed: ${(e as Error).message}`); }
    }
    for (const s of plan.sends) {
        if (s.run === undefined) {
            try { sendRouted(p, s.quest, after, s.text, 'event'); } catch (e) { p.log(`[events] routing an event of ${quest}/${after.id} failed: ${(e as Error).message}`); }
            continue;
        }
        const run = s.run;
        void Promise.resolve(p.send(s.quest, run, s.text)).catch((e) => p.log(`[events] send to ${s.quest}/${run} failed: ${(e as Error).message}`));
    }
    for (const r of plan.dependencyUpdates) {
        void queueDependencyUpdate(p, quest, after, r.trigger)
            .catch((e) => p.log(`[events] the dependency update of ${quest}/${after.id} failed: ${(e as Error).message}`));
    }
    for (const n of plan.notes) { p.log(`[events] ${n}`); }
    p.log(`[events] ${quest}/${after.id}: ${raised.length} event(s) raised`);
    return plan;
}

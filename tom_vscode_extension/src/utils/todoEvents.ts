/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * A todo's events (`on_event`, tom_todo_model 7, collab_execution 01a_cex5): which of them a write raises, and what
 * carrying one out writes and sends. Raised at one point, the todo writer's update notification
 * (questTodoManager `notifyTodoUpdated`), so every writer — the tools, the panel, a walk — raises them.
 *
 * - `status`: the core status changed (narrowed by `from` / `to`).
 * - `flow`: the status of a `processes` entry changed (narrowed by `flow`, the process id, and `from` / `to`).
 * - `member_added`: a group's `comprised_of` gained a member (once per member).
 *
 * An event's actions: `unblock` sets the todo's `on_done.todos` free (as `on_done` does); `notify` sends the event
 * to the quest and run in `filed_by`; `dependency_update` asks for the dependency update of the `PRM` the todo's
 * `source` names (its runner comes with the dependency sync; until then it is sent as a prompt);
 * `instructions` are sent to `quest` / `run`. An event that names neither goes where the release routing sends it
 * (utils/releaseEventRouting.ts, release_cycles 02b_rcy6): the `release_master` of the todo's release, else the quest
 * master; one that names only its quest, to that quest and the run of the write.
 *
 * Separately, a todo that **becomes `failed`** raises the failure event ({@link failedTransition}), routed the same
 * way ({@link failedEventText}); the user is notified by the todo writer itself. And a todo of a release raises the
 * release's own events without an `on_event` ({@link releaseFollowEvents}): a flow-status change, or any change of a
 * todo the dependency update filed.
 *
 * Pure; the runner is services/todoEventRunner.ts. Tested in `__tests__/todoEvents.test.ts`.
 */

import type { TodoEvent, TodoProcessEntry } from './todoReleaseModel';

/** What a todo is, as far as its events are concerned. */
export interface EventTodo {
    id: string;
    title?: string;
    status?: string;
    comprised_of?: string[];
    processes?: TodoProcessEntry[];
    on_event?: TodoEvent[];
    on_done?: { todos?: string[] };
    filed_by?: { quest?: string; run?: string };
    source?: string;
}

/** What raised an event. */
export type EventTrigger =
    | { kind: 'status'; from?: string; to?: string }
    | { kind: 'flow'; flow: string; from?: string; to?: string }
    | { kind: 'member_added'; member: string };

export interface RaisedEvent {
    event: TodoEvent;
    trigger: EventTrigger;
}

/** The changes a write made: status, flow statuses, added members. */
export function writeTriggers(before: EventTodo, after: EventTodo): EventTrigger[] {
    const out: EventTrigger[] = [];
    if ((before.status ?? '') !== (after.status ?? '')) { out.push({ kind: 'status', from: before.status, to: after.status }); }
    const flowStatus = (t: EventTodo): Map<string, string | undefined> =>
        new Map((t.processes ?? []).map((p) => [`${p.process}@${p.owner ?? ''}`, p.status]));
    const was = flowStatus(before);
    for (const p of after.processes ?? []) {
        const key = `${p.process}@${p.owner ?? ''}`;
        if (p.status !== undefined && was.get(key) !== p.status) { out.push({ kind: 'flow', flow: p.process, from: was.get(key), to: p.status }); }
    }
    const members = new Set(before.comprised_of ?? []);
    for (const m of after.comprised_of ?? []) {
        if (!members.has(m)) { out.push({ kind: 'member_added', member: m }); }
    }
    return out;
}

/** The `on_event` entries of `after` a write from `before` raises, each with what raised it. */
export function raisedEvents(before: EventTodo, after: EventTodo): RaisedEvent[] {
    const triggers = writeTriggers(before, after);
    const out: RaisedEvent[] = [];
    for (const event of after.on_event ?? []) {
        for (const trigger of triggers) {
            if (event.when !== trigger.kind) { continue; }
            if (trigger.kind !== 'member_added') {
                if (event.from !== undefined && event.from !== trigger.from) { continue; }
                if (event.to !== undefined && event.to !== trigger.to) { continue; }
            }
            if (trigger.kind === 'flow' && event.flow !== undefined && event.flow !== trigger.flow) { continue; }
            out.push({ event, trigger });
        }
    }
    return out;
}

/** The release events a write raises without an `on_event` of the todo's own (09_cex2). */
export type ReleaseFollowKind = 'flow-status' | 'dependency-changed';

export interface ReleaseFollowEvent {
    kind: ReleaseFollowKind;
    trigger: EventTrigger;
    text: string;
}

/** `tomspecs:…/releases/<x.y.z>/<product>.prm.tomspecs.yaml#DEP-<n>`: a todo the dependency update filed (utils/releaseEventRouting.ts). */
const DEPENDENCY_SOURCE = /^tomspecs:.*\/releases\/\d+\.\d+\.\d+\/[a-z][a-z0-9_]*\.prm\.tomspecs\.yaml#DEP-\d+$/;

/**
 * The events a write raises for the release a todo belongs to, beside its own `on_event`s (09_cex2): a todo the
 * dependency update filed (its `source` a `PRM`'s `DEP-<n>`) raises `dependency-changed` for every change — its
 * status, a flow status, a member added (the provider changing its dependency group); any other todo raises
 * `flow-status` when a flow status changed. A trigger its own `on_event` already covers raises nothing here, and the
 * failure is the failure event's. The runner sends them only where the routing finds a release.
 */
export function releaseFollowEvents(quest: string, before: EventTodo, after: EventTodo): ReleaseFollowEvent[] {
    const covered = new Set(raisedEvents(before, after).map((r) => JSON.stringify(r.trigger)));
    const dependency = typeof after.source === 'string' && DEPENDENCY_SOURCE.test(after.source);
    const out: ReleaseFollowEvent[] = [];
    for (const trigger of writeTriggers(before, after)) {
        if (covered.has(JSON.stringify(trigger))) { continue; }
        if (trigger.kind === 'status' && trigger.to === 'failed') { continue; }
        const what = describeTrigger(trigger);
        if (dependency) {
            out.push({ kind: 'dependency-changed', trigger, text: eventPrompt(quest, after, { event: { when: trigger.kind }, trigger },
                `A todo filed for a dependency change of the release changed (${what}). Read the release's dependency changes, and have the step it concerns take it in, or raise the late-slip question at the next gate.`) });
        } else if (trigger.kind === 'flow') {
            out.push({ kind: 'flow-status', trigger, text: eventPrompt(quest, after, { event: { when: 'flow' }, trigger },
                `A todo the release follows changed its flow status (${what}). Record it against the change items it serves, and say so when it blocks a step or a gate.`) });
        }
    }
    return out;
}

/** Whether the write made the todo `failed` (the failure event). */
export function failedTransition(before: EventTodo, after: EventTodo): boolean {
    return after.status === 'failed' && before.status !== 'failed';
}

/** A trigger in words: `status not-started → failed`, `flow negotiation sent → refused`, `member_added x`. */
export function describeTrigger(t: EventTrigger): string {
    if (t.kind === 'member_added') { return `member added: ${t.member}`; }
    const change = `${t.from ?? '(none)'} → ${t.to ?? '(none)'}`;
    return t.kind === 'flow' ? `flow ${t.flow}: ${change}` : `status ${change}`;
}

/** A prompt sent for an event: who raised it, what changed, and the event's instructions or action. */
export function eventPrompt(quest: string, todo: EventTodo, raised: RaisedEvent, body: string): string {
    const title = todo.title?.trim() ? ` — ${todo.title.trim()}` : '';
    return [
        `An event of the todo \`${quest}/${todo.id}\`${title} was raised (${describeTrigger(raised.trigger)}).`,
        '',
        body.trim(),
        '',
    ].join('\n');
}

/** A prompt queued at a quest and run, next in its queue; without `run` the release routing picks the target. */
export interface EventSend {
    quest: string;
    run?: string;
    text: string;
}

/** Where an event without a target of its own goes: `undefined` — the release routing decides. */
function eventTarget(event: { quest?: string; run?: string }, quest: string, run: string): { quest: string; run?: string } {
    if (!event.quest && !event.run) { return { quest }; }
    return { quest: event.quest || quest, run: event.run || run };
}

/** The failure event's text: the todo failed. */
export function failedEventText(quest: string, todo: EventTodo, from?: string): string {
    return eventPrompt(quest, todo, { event: { when: 'status' }, trigger: { kind: 'status', from, to: 'failed' } },
        'The todo failed. Look at why, and decide how its release (or the quest) goes on: replan it, file what it needs, or stop what waits for it.');
}

/** What carrying out the raised events writes and sends. */
export interface EventPlan {
    /** The `on_done.todos` to set free (`unblock`), as `[quest, id]`. */
    unblock: Array<[string, string]>;
    sends: EventSend[];
    /** Why something was not sent, for the log. */
    notes: string[];
}

/** The plan for `raised`, raised on `todo` of `quest` by a write in run `run`. */
export function planTodoEvents(quest: string, run: string, todo: EventTodo, raised: RaisedEvent[]): EventPlan {
    const plan: EventPlan = { unblock: [], sends: [], notes: [] };
    for (const r of raised) {
        const actions = r.event.action === undefined ? [] : Array.isArray(r.event.action) ? r.event.action : [r.event.action];
        if (actions.includes('unblock')) {
            for (const t of todo.on_done?.todos ?? []) {
                const slash = t.indexOf('/');
                plan.unblock.push(slash < 0 ? [quest, t] : [t.slice(0, slash), t.slice(slash + 1)]);
            }
        }
        if (actions.includes('notify')) {
            if (todo.filed_by?.quest && todo.filed_by.quest !== 'default') {
                plan.sends.push({ quest: todo.filed_by.quest, run: todo.filed_by.run || 'default', text: eventPrompt(quest, todo, r, 'You filed this todo; it notifies you of the change.') });
            } else {
                plan.notes.push(`notify on ${quest}/${todo.id}: the todo records no filed-by quest`);
            }
        }
        if (actions.includes('dependency_update')) {
            plan.sends.push({
                ...eventTarget(r.event, quest, run),
                text: eventPrompt(quest, todo, r, `Run the dependency update for the PRM this todo's \`source\` names${todo.source ? ` (\`${todo.source}\`)` : ' (the todo names no `source`: report that)'}.`),
            });
        }
        if (r.event.instructions?.trim()) {
            plan.sends.push({ ...eventTarget(r.event, quest, run), text: eventPrompt(quest, todo, r, r.event.instructions) });
        }
    }
    return plan;
}

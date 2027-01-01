/**
 * The `on_event` action `dependency_update` (utils/todoEvents.ts): a todo the dependency update filed changed, so the
 * release that owns the dependency change runs the update again.
 *
 * - **Where it goes.** The todo's `source` (`tomspecs:<spec-root>/releases/<version>/<product>.prm.tomspecs.yaml#DEP-<n>`)
 *   names the owner's `PRM`, its release and the entry. The event goes where the release routing sends events of that
 *   release (utils/releaseEventRouting.ts): an event item for the `release_master` in the release run
 *   `rel-<product>-<major>_<minor>_<patch>` of the quest that owns the product, else that quest's quest master; the
 *   delivery puts it into the quest's inbox when no window of the quest is open (services/agentMessageDelivery.ts).
 *   One item per event, for the owner's release only, even when the todo also sits in another release's group.
 * - **Who runs it.** The window that owns the release runs the update itself (relevt3, services/dependencyAutoSync.ts):
 *   it takes the event where it is placed, and the release master hears of it only for proposals, findings, failed
 *   entries, a refused write, or when the update cannot run there — then with the update's result, or this text
 *   ({@link dependencyUpdateBody}: run `tomAi_syncDependencies` with `askProposals`, services/dependencyProposals.ts)
 *   and the reason.
 * - **Coalescing.** Events on several todos of one `PRM` that reach the run before its item is sent are one item: the
 *   queue joins the events of a release into its waiting event item, and {@link mergeDependencyUpdate} keeps one
 *   dependency update in it, listing every todo that changed.
 *
 * Raised in the quest whose todo file was written, at the write; nothing is scheduled. vscode-free: the routing and
 * the delivery come through {@link DependencyEventPorts}. Tested in `__tests__/dependencyEvents.test.ts`.
 */

import { describeTrigger, type EventTodo, type EventTrigger } from '../utils/todoEvents';
import { routedEventText, type RouteTarget } from '../utils/releaseEventRouting';
import type { AgentMessageMeta } from '../utils/agentMessages';

/** The event name in an event item's data. */
export const DEPENDENCY_UPDATE_EVENT = 'dependency_update';

const SOURCE = /^tomspecs:(.*\/releases\/(\d+\.\d+\.\d+)\/([a-z][a-z0-9_]*)\.prm\.tomspecs\.yaml)#(DEP-[1-9]\d*)$/;

/** What a generated todo's `source` names. */
export interface DependencySource {
    /** `<product>@<version>`: the release whose `PRM` holds the entry. */
    release: string;
    /** The `PRM` as the source writes it (relative to the Tom root). */
    prm: string;
    /** `DEP-<n>`. */
    entry: string;
}

/** The `PRM`, release and entry a generated todo's `source` names; undefined for any other value. */
export function parseDependencySource(source: unknown): DependencySource | undefined {
    const m = typeof source === 'string' ? SOURCE.exec(source.trim()) : null;
    return m ? { release: `${m[3]}@${m[2]}`, prm: m[1], entry: m[4] } : undefined;
}

/** A todo whose change the update is to take in. */
export interface DependencyEventTodo {
    /** `<quest>/<id>`. */
    todo: string;
    title?: string;
    entry: string;
    /** What changed, in words (`status not-started → in-progress`). */
    change: string;
}

/** The data of a dependency update event item. */
export interface DependencyUpdateData {
    event: typeof DEPENDENCY_UPDATE_EVENT;
    /** The todo that raised it first (`<quest>/<id>`), as every routed event names it. */
    todo: string;
    category: RouteTarget['category'];
    release: string;
    prm: string;
    /** Where the item goes: the routed head is written from these. */
    quest: string;
    run: string;
    role: RouteTarget['role'];
    todos: DependencyEventTodo[];
}

/** The event's text: the update to run and the todos whose change it takes in. */
export function dependencyUpdateBody(release: string, prm: string, todos: readonly DependencyEventTodo[]): string {
    const lines = todos.map((t) => `- \`${t.todo}\`${t.title ? ` — ${t.title}` : ''} (${t.entry}): ${t.change}`);
    return [
        `**Dependency update of ${release}** (\`${prm}\`): ${todos.length === 1 ? 'a todo' : `${todos.length} todos`} filed for its dependency changes changed.`,
        '',
        ...lines,
        '',
        `Run \`tomAi_syncDependencies {release: "${release}", askProposals: true}\`. It files what is unfiled, takes the todos' state into the PRM and checks; `
        + 'each proposal (a changed interface, an agreed interface that differs from ours, our refreshed interface for the provider, a member the provider '
        + 'added, a deleted todo) is put to the user and applied, or written as a question when nobody can answer now. '
        + 'Report the findings, what was applied, and where each written question is.',
    ].join('\n');
}

/** The routed text of a dependency update item: the head of its target, then {@link dependencyUpdateBody}. */
export function dependencyUpdateText(data: Pick<DependencyUpdateData, 'quest' | 'run' | 'role' | 'category' | 'release' | 'prm' | 'todos'>): string {
    return routedEventText({ quest: data.quest, run: data.run, role: data.role, category: data.category, release: data.release },
        dependencyUpdateBody(data.release, data.prm, data.todos));
}

/** Whether event data is a dependency update's. */
export const isDependencyUpdateData = (d: unknown): d is DependencyUpdateData =>
    !!d && typeof d === 'object' && (d as { event?: unknown }).event === DEPENDENCY_UPDATE_EVENT
    && typeof (d as { prm?: unknown }).prm === 'string' && Array.isArray((d as { todos?: unknown }).todos);

/** The texts of a joined event item, one per event (combineEvents in utils/agentMessages.ts). */
const EVENT_SEPARATOR = '\n\n---\n\n';

/**
 * A dependency update event joining a waiting event item that already holds the update of the same `PRM`: one
 * update, its todo list merged (a todo listed again takes its latest change); the other events of the item stay as
 * they are. Undefined when the item holds no update of that `PRM` (the queue then joins the event as any other).
 */
export function mergeDependencyUpdate(
    waiting: { meta: AgentMessageMeta; body: string },
    next: { meta: AgentMessageMeta; body: string },
): { meta: AgentMessageMeta; body: string } | undefined {
    // An event the automatic update already ran (services/dependencyAutoSync.ts, `synced`) carries its own result: never merged.
    if (!isDependencyUpdateData(next.meta.data) || (next.meta.data as { synced?: unknown }).synced) { return undefined; }
    const incoming = next.meta.data;
    const joined = (waiting.meta.events ?? 1) > 1 && Array.isArray(waiting.meta.data);
    const list: unknown[] = joined ? waiting.meta.data as unknown[] : [waiting.meta.data];
    const at = list.findIndex((d) => isDependencyUpdateData(d) && !(d as { synced?: unknown }).synced && d.prm === incoming.prm);
    if (at < 0) { return undefined; }
    const held = list[at] as DependencyUpdateData;
    const todos = [...held.todos.filter((t) => !incoming.todos.some((n) => n.todo === t.todo)), ...incoming.todos];
    const merged: DependencyUpdateData = { ...held, todos };
    const parts = waiting.body.split(EVENT_SEPARATOR);
    const text = dependencyUpdateText(merged);
    // The texts follow the data one to one (every event the extension sends carries data); otherwise the update's
    // text is the one that names its PRM.
    const index = parts.length === list.length ? at : parts.findIndex((p) => p.includes(`(\`${held.prm}\`)`));
    if (index < 0) { return undefined; }
    parts[index] = text;
    const data = joined ? list.map((d, i) => (i === at ? merged : d)) : merged;
    return { meta: { ...waiting.meta, data }, body: parts.join(EVENT_SEPARATOR) };
}

export interface DependencyEventPorts {
    /** Where an event about `quest`/`id` goes (utils/releaseEventRouting.ts `routeEvent`). */
    route(quest: string, id: string): RouteTarget[];
    /** An event item for `target` (joined to its release's waiting event item; the quest's inbox when its window is closed). */
    sendEvent(target: RouteTarget, text: string, data: Record<string, unknown>): void | Promise<void>;
    log(line: string): void;
}

export interface DependencyEventOutcome {
    /** The target, `<quest>/<run>`; undefined when nothing was sent. */
    sentTo?: string;
    release?: string;
    /** Why nothing was sent. */
    note?: string;
}

/**
 * Queue the dependency update for the `PRM` the todo's `source` names (see the module comment). A todo without such a
 * source raises nothing but a log line, and an event to the quest master saying so.
 */
export async function queueDependencyUpdate(ports: DependencyEventPorts, quest: string, todo: EventTodo, trigger: EventTrigger): Promise<DependencyEventOutcome> {
    const source = parseDependencySource(todo.source);
    const ref = `${quest}/${todo.id}`;
    const change = describeTrigger(trigger);
    if (!source) {
        const note = `${ref} raised dependency_update, but its source ${todo.source ? `\`${todo.source}\`` : '(none)'} names no PRM entry`;
        ports.log(`[events] ${note}`);
        const target = ports.route(quest, todo.id).find((t) => !t.release) ?? ports.route(quest, todo.id)[0];
        if (target) {
            await ports.sendEvent(target, routedEventText(target, `The todo \`${ref}\` raised a dependency update (${change}), but its \`source\` names no dependency change of a PRM (\`tomspecs:<prm>#DEP-<n>\`): look at the todo and correct its \`source\` or its \`on_event\`.`),
                { todo: ref, event: DEPENDENCY_UPDATE_EVENT, category: target.category });
        }
        return { note };
    }
    const targets = ports.route(quest, todo.id);
    const target = targets.find((t) => t.release === source.release);
    if (!target) {
        const note = `${ref}: the routing found no target for ${source.release} (${targets.map((t) => t.release ?? 'no release').join(', ') || 'none'})`;
        ports.log(`[events] ${note}`);
        return { release: source.release, note };
    }
    const data: DependencyUpdateData = {
        event: DEPENDENCY_UPDATE_EVENT, todo: ref, category: target.category, release: source.release, prm: source.prm,
        quest: target.quest, run: target.run, role: target.role,
        todos: [{ todo: ref, ...(todo.title?.trim() ? { title: todo.title.trim() } : {}), entry: source.entry, change }],
    };
    await ports.sendEvent(target, dependencyUpdateText(data), { ...data });
    ports.log(`[events] ${ref} dependency_update: to ${target.quest}/${target.run} (${source.release} ${source.entry})`);
    return { sentTo: `${target.quest}/${target.run}`, release: source.release };
}

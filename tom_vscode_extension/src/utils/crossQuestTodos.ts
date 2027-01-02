/* eslint-disable @typescript-eslint/naming-convention -- `comprised_of`, `blocked_by`: the todo schema's YAML keys */
/**
 * Todos named from other quests (xqref1): a quest's todo list mixes its own work with todos and groups that other
 * quests hold and run — tom_uam's dependency group is held in tom_core's todo file as a reference entry and walked by
 * tom_core's `default` run. This module says which is which, derived like `blocking` and `part_of`, never stored:
 *
 * - **The coverage a window publishes** ({@link queueCoverageOf}): every unfinished queue item with the todos it names,
 *   qualified `<quest>/<id>` — a TODO / GROUP item's walk, a `<prefix>*` walk, `todoIdPattern`, the todo running now,
 *   a process item's todo — with its run, status and what it waits for. Written into the window's state file with the
 *   heartbeat (handlers/windowActivity-handler.ts, `queueTodos`), read by every other window.
 * - **The markers** ({@link crossQuestMarkers}): for each todo of quest A, the other quests naming it — a reference
 *   entry (`ref`), a group's `comprised_of`, `blocked_by`, `dependencies`, a partner placement — and, through the
 *   group, every member of a group so named; and the other quests' live queue items covering it (an item over B's
 *   reference entry covers A's group and its members, a walk's running member is named).
 * - **The check before queueing here** ({@link crossQuestConflicts}): the other quests' items that already cover a
 *   group, a todo or a walk about to be queued in A — the todo panel asks, tomAi_addQueueItem warns.
 *
 * Pure: the todo files, the placements and the window states are read by services/crossQuestTodosLive.ts.
 */

import { parseTodoWalk } from './queueStep3Utils';

/** A queue item, as far as the coverage reads it (PromptQueueManager's QueuedPrompt). */
export interface CoverageSourceItem {
    id: string;
    status: string;
    run?: string;
    processRun?: { run?: string };
    repeatCount?: number | string;
    repeatTodoId?: string;
    todoIdPattern?: string;
    process?: { id?: string; todo?: string };
    processHold?: { kind: string; text: string };
    waitingFor?: { reason: string; until?: string };
    originalText?: string;
}

/** What a window publishes of one unfinished item: the todos it names, qualified `<quest>/<id>`. */
export interface CoveredQueueItem {
    id: string;
    run: string;
    status: string;
    /** The todos and groups it names. */
    refs: string[];
    /** The id prefixes its `<prefix>*` walk goes over, qualified `<quest>/<prefix>`. */
    prefixes?: string[];
    /** The todo it runs now (a walk's current member). */
    current?: string;
    /** What it waits for. */
    waits?: string;
}

/** Statuses whose items no longer cover anything. */
const FINISHED = new Set(['sent', 'cancelled']);

const qualify = (ref: string, quest: string): string => (ref.includes('/') ? ref : `${quest}/${ref}`);

/** The coverage of a window of quest `windowQuest`: its unfinished items that name a todo (see the module comment). */
export function queueCoverageOf(items: readonly CoverageSourceItem[], windowQuest: string): CoveredQueueItem[] {
    const out: CoveredQueueItem[] = [];
    for (const item of items) {
        if (FINISHED.has(item.status)) { continue; }
        const refs: string[] = [];
        const prefixes: string[] = [];
        const addRef = (ref: string | undefined): void => {
            const r = ref?.trim();
            if (!r) { return; }
            if (r.endsWith('*')) { const p = qualify(r.slice(0, -1), windowQuest); if (!prefixes.includes(p)) { prefixes.push(p); } return; }
            const q = qualify(r, windowQuest);
            if (!refs.includes(q)) { refs.push(q); }
        };
        const walk = parseTodoWalk(item.repeatCount);
        if (walk?.kind === 'prefix') { addRef(`${walk.prefix}*`); } else if (walk) { addRef(`${walk.quest || windowQuest}/${walk.id}`); }
        for (const part of (item.todoIdPattern ?? '').split(',')) { addRef(part); }
        addRef(item.process?.todo);
        const current = item.repeatTodoId?.trim() ? qualify(item.repeatTodoId.trim(), windowQuest) : undefined;
        if (!refs.length && !prefixes.length && !current) { continue; }
        const waits = item.processHold ? `${item.processHold.kind}: ${item.processHold.text}` : item.waitingFor ? `waits: ${item.waitingFor.reason}` : undefined;
        out.push({
            id: item.id,
            run: item.processRun?.run || item.run || 'default',
            status: item.status,
            refs,
            ...(prefixes.length ? { prefixes } : {}),
            ...(current ? { current } : {}),
            ...(waits ? { waits } : {}),
        });
    }
    return out;
}

/** A todo as the markers read it. */
export interface CrossQuestTodo {
    id: string;
    status?: string;
    ref?: string;
    comprised_of?: string[];
    blocked_by?: string[];
    dependencies?: string[];
}

/** How another quest names a todo. */
export type CrossQuestHow = 'ref' | 'comprised_of' | 'blocked_by' | 'dependencies' | 'placement' | 'member';

/** One other quest naming a todo: the quest, how, its todo that names it, and for a member the group it came through. */
export interface CrossQuestReference {
    quest: string;
    how: CrossQuestHow;
    todo: string;
    via?: string;
}

/** Another quest's live queue item covering a todo. */
export interface CrossQuestQueued {
    quest: string;
    run: string;
    item: string;
    status: string;
    waits?: string;
    /** The item runs this todo now. */
    running?: boolean;
}

/** A todo's marker: who names it, and where it is queued elsewhere. */
export interface CrossQuestMarker {
    from: CrossQuestReference[];
    queued: CrossQuestQueued[];
}

/** A window as the markers read it: its quest, whether its heartbeat is alive, and its coverage. */
export interface CrossQuestWindow {
    windowId: string;
    quest: string;
    alive: boolean;
    items: readonly CoveredQueueItem[];
}

/** The groups of `todos` with their members in the quest (qualified own ids stripped to plain). */
function groupsOf(quest: string, todos: readonly CrossQuestTodo[]): Map<string, string[]> {
    const own = `${quest}/`;
    const map = new Map<string, string[]>();
    for (const t of todos) {
        if (!t.comprised_of?.length) { continue; }
        map.set(t.id, t.comprised_of.map((r) => (r.startsWith(own) ? r.slice(own.length) : r)).filter((r) => !r.includes('/')));
    }
    return map;
}

/** `id` and every member below it (groups in groups), in order, each once. */
function withMembers(id: string, groups: ReadonlyMap<string, readonly string[]>): string[] {
    const out: string[] = [];
    const visit = (x: string): void => {
        if (out.includes(x)) { return; }
        out.push(x);
        for (const m of groups.get(x) ?? []) { visit(m); }
    };
    visit(id);
    return out;
}

/**
 * The markers of quest `quest`'s todos (`ownTodos`, its live files): from the other quests' live todos (`others`), the
 * quest's partner placements and the other quests' alive windows (see the module comment). Only todos with a marker.
 */
export function crossQuestMarkers(
    quest: string,
    ownTodos: readonly CrossQuestTodo[],
    others: ReadonlyArray<{ quest: string; todos: readonly CrossQuestTodo[] }>,
    placements: ReadonlyArray<{ member: string; partner: string }>,
    windows: readonly CrossQuestWindow[],
): Map<string, CrossQuestMarker> {
    const own = `${quest}/`;
    const ownIds = new Set(ownTodos.map((t) => t.id));
    const groups = groupsOf(quest, ownTodos);
    const markers = new Map<string, CrossQuestMarker>();
    const marker = (id: string): CrossQuestMarker => {
        let m = markers.get(id);
        if (!m) { m = { from: [], queued: [] }; markers.set(id, m); }
        return m;
    };
    const addFrom = (id: string, r: CrossQuestReference): void => {
        const from = marker(id).from;
        if (!from.some((f) => f.quest === r.quest && f.how === r.how && f.todo === r.todo && f.via === r.via)) { from.push(r); }
    };
    // Another quest's todo `<B>/<X>` standing for this quest's todos: its reference entry, or its group's members here.
    const standsFor = new Map<string, string[]>();
    const direct: Array<{ id: string; r: CrossQuestReference }> = [];
    for (const other of others) {
        if (other.quest === quest) { continue; }
        for (const t of other.todos) {
            const key = `${other.quest}/${t.id}`;
            if (t.ref?.startsWith(own)) {
                const target = t.ref.slice(own.length);
                direct.push({ id: target, r: { quest: other.quest, how: 'ref', todo: t.id } });
                standsFor.set(key, [...(standsFor.get(key) ?? []), target]);
            }
            for (const how of ['comprised_of', 'blocked_by', 'dependencies'] as const) {
                for (const ref of t[how] ?? []) {
                    if (!ref.startsWith(own)) { continue; }
                    const target = ref.slice(own.length);
                    direct.push({ id: target, r: { quest: other.quest, how, todo: t.id } });
                    if (how === 'comprised_of') { standsFor.set(key, [...(standsFor.get(key) ?? []), target]); }
                }
            }
        }
    }
    for (const d of direct) { addFrom(d.id, d.r); }
    for (const p of placements) { if (p.partner !== quest) { addFrom(p.member, { quest: p.partner, how: 'placement', todo: p.member }); } }
    // The members of a group another quest names, through the group (and the members of member groups).
    for (const d of direct) {
        if (d.r.how !== 'ref' && d.r.how !== 'comprised_of') { continue; }
        const visit = (group: string, seen: Set<string>): void => {
            for (const m of groups.get(group) ?? []) {
                if (seen.has(m)) { continue; }
                seen.add(m);
                addFrom(m, { quest: d.r.quest, how: 'member', todo: d.r.how === 'ref' ? d.r.todo : d.id, via: group });
                visit(m, seen);
            }
        };
        visit(d.id, new Set([d.id]));
    }
    // Where it is queued: every unfinished item of another quest's alive window.
    const resolve = (ref: string): string[] => (ref.startsWith(own) ? [ref.slice(own.length)] : standsFor.get(ref) ?? []);
    for (const w of windows) {
        if (!w.alive || w.quest === quest) { continue; }
        for (const item of w.items) {
            const covered = new Map<string, CrossQuestQueued>();
            const cover = (id: string, running = false): void => {
                if (!ownIds.has(id)) { return; }
                const entry = covered.get(id) ?? { quest: w.quest, run: item.run, item: item.id, status: item.status, ...(item.waits ? { waits: item.waits } : {}) };
                if (running) { entry.running = true; }
                covered.set(id, entry);
            };
            for (const ref of item.refs) { for (const id of resolve(ref)) { for (const x of withMembers(id, groups)) { cover(x); } } }
            for (const p of item.prefixes ?? []) {
                if (!p.startsWith(own)) { continue; }
                const prefix = p.slice(own.length);
                for (const t of ownTodos) { if (t.id.startsWith(prefix)) { cover(t.id); } }
            }
            if (item.current) { for (const id of resolve(item.current)) { cover(id, true); } }
            for (const [id, entry] of covered) { marker(id).queued.push(entry); }
        }
    }
    return markers;
}

/** What is about to be queued here: a group, todos, or a `<prefix>*` walk over this quest's ids. */
export interface QueueRequest {
    group?: string;
    todos?: readonly string[];
    prefix?: string;
}

/**
 * What a queue item of quest `quest` queues, from its walk value (`todo:<q>/<id>`, `group:<q>/<id>`, `<prefix>*`) and
 * `todoIdPattern`: this quest's todos only (another quest's refs are that quest's to check). Undefined: nothing.
 */
export function queueRequestOf(repeatCount: number | string | undefined, todoIdPattern: string | undefined, quest: string): QueueRequest | undefined {
    const own = `${quest}/`;
    const local = (ref: string): string | undefined => (ref.startsWith(own) ? ref.slice(own.length) : ref.includes('/') ? undefined : ref);
    const todos: string[] = [];
    let group: string | undefined;
    let prefix: string | undefined;
    const walk = parseTodoWalk(repeatCount);
    if (walk?.kind === 'prefix') { prefix = local(walk.prefix); } else if (walk && (!walk.quest || walk.quest === quest)) { if (walk.kind === 'group') { group = walk.id; } else { todos.push(walk.id); } }
    for (const part of (todoIdPattern ?? '').split(',').map((p) => p.trim()).filter(Boolean)) {
        if (part.endsWith('*')) { prefix = prefix ?? local(part.slice(0, -1)); continue; }
        const id = local(part);
        if (id && id !== group && !todos.includes(id)) { todos.push(id); }
    }
    if (!group && !todos.length && !prefix) { return undefined; }
    return { ...(group ? { group } : {}), ...(todos.length ? { todos } : {}), ...(prefix ? { prefix } : {}) };
}

/** The other quests' items already covering what `request` queues (each item once). */
export function crossQuestConflicts(markers: ReadonlyMap<string, CrossQuestMarker>, ownTodos: readonly CrossQuestTodo[], request: QueueRequest): Array<Omit<CrossQuestQueued, 'running'>> {
    const groups = new Map<string, string[]>();
    for (const t of ownTodos) { if (t.comprised_of?.length) { groups.set(t.id, t.comprised_of.filter((r) => !r.includes('/'))); } }
    const ids = new Set<string>();
    for (const id of [...(request.group ? [request.group] : []), ...(request.todos ?? [])]) { for (const x of withMembers(id, groups)) { ids.add(x); } }
    if (request.prefix) { for (const t of ownTodos) { if (t.id.startsWith(request.prefix)) { for (const x of withMembers(t.id, groups)) { ids.add(x); } } } }
    const hits = new Map<string, Omit<CrossQuestQueued, 'running'>>();
    for (const id of ids) {
        for (const q of markers.get(id)?.queued ?? []) {
            const key = `${q.quest}|${q.item}`;
            if (!hits.has(key)) { hits.set(key, { quest: q.quest, run: q.run, item: q.item, status: q.status, ...(q.waits ? { waits: q.waits } : {}) }); }
        }
    }
    return [...hits.values()];
}

const HOW_TEXT: Record<CrossQuestHow, (r: CrossQuestReference) => string> = {
    ref: () => 'reference entry',
    comprised_of: (r) => `in its group ${r.todo}`,
    blocked_by: (r) => `blocks its ${r.todo}`,
    dependencies: (r) => `a dependency of its ${r.todo}`,
    placement: () => 'partner placement',
    member: (r) => `member of ${r.via}`,
};

/** One queued entry in words: `tom_core/default: item i1 SENDING, running it now (lease-wait: …)`. */
function queuedText(q: CrossQuestQueued): string {
    return `${q.quest}/${q.run}: item ${q.item} ${q.status.toUpperCase()}${q.running ? ', running it now' : ''}${q.waits ? ` (${q.waits})` : ''}`;
}

/** A marker in one line, as the todo panel's chip title and the tools' notes read it. */
export function crossQuestMarkerText(m: CrossQuestMarker): string {
    const byQuest = new Map<string, string[]>();
    for (const r of m.from) { byQuest.set(r.quest, [...(byQuest.get(r.quest) ?? []), HOW_TEXT[r.how](r)]); }
    const from = [...byQuest].map(([quest, hows]) => `${quest} (${hows.join(', ')})`).join('; ');
    const queued = m.queued.map(queuedText).join('; ');
    if (from && queued) { return `Named from ${from} · queued in ${queued}`; }
    return from ? `Named from ${from}` : `Queued in ${queued}`;
}

/** The warning before queueing twice: the other quests' items named. */
export function crossQuestConflictText(hits: ReadonlyArray<Omit<CrossQuestQueued, 'running'>>): string {
    const items = hits.map((q) => `${q.quest}/${q.run} item ${q.item} (${q.status.toUpperCase()}${q.waits ? `, ${q.waits}` : ''})`).join('; ');
    return `Another quest already has it queued: ${items}. Queueing it here starts a second walk over the same todos.`;
}
